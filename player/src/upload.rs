//! Pace new, streamed mesh and image data before Bevy allocates its mesh buffers.
//! Bevy's RenderAssetBytesPerFrame check comes after the mesh writes.
use bevy::{platform::collections::HashSet, prelude::*};

/// The main world can use these on the next frame. Only installed on touch browsers.
#[derive(Resource, Default)]
pub struct Submitted {
    pub meshes: HashSet<AssetId<Mesh>>,
    pub images: HashSet<AssetId<Image>>,
}

#[cfg(target_arch = "wasm32")]
pub mod phone {
    use super::*;
    use crate::memory::uploads;
    use bevy::{
        asset::RenderAssetUsages,
        render::{
            MainWorld,
            mesh::RenderMesh,
            render_asset::{ExtractedAssets, RenderAsset},
            texture::GpuImage,
        },
    };
    use std::{
        collections::VecDeque,
        sync::atomic::{AtomicUsize, Ordering::Relaxed},
    };

    static WAITING: AtomicUsize = AtomicUsize::new(0);

    pub fn waiting() -> usize {
        WAITING.load(Relaxed)
    }

    pub enum Item {
        Geometry(AssetId<Mesh>, Mesh),
        Picture(AssetId<Image>, Image),
    }

    type Queue = VecDeque<(usize, Item)>;

    // Move the payload, including its "added" event. Leave render targets, shared
    // main-world assets and changes to already visible objects on their original frame.
    fn enqueue<A: RenderAsset>(
        assets: &mut ExtractedAssets<A>,
        submitted: &mut HashSet<AssetId<A::SourceAsset>>,
        queue: &mut Queue,
        item: fn(AssetId<A::SourceAsset>, A::SourceAsset) -> Item,
    ) {
        for id in &assets.removed {
            submitted.remove(id);
        }
        for (id, asset) in assets.extracted.extract_if(.., |(id, asset)| {
            !submitted.contains(id)
                && !assets.modified.contains(id)
                && A::asset_usage(asset) == RenderAssetUsages::RENDER_WORLD
                && A::byte_len(asset).is_some_and(|size| size > 0)
        }) {
            assets.added.remove(&id);
            queue.push_back((A::byte_len(&asset).unwrap(), item(id, asset)));
        }
    }

    pub fn pace(
        mut main: ResMut<MainWorld>,
        mut meshes: ResMut<ExtractedAssets<RenderMesh>>,
        mut images: ResMut<ExtractedAssets<GpuImage>>,
        mut queue: Local<Queue>,
    ) {
        let mut submitted = main.resource_mut::<Submitted>();
        // Dedicated buffers are mapped at creation. WebGPU requires a multiple of four
        // bytes there. Widen only the odd u16 arrays that would otherwise fail to map.
        use bevy::mesh::{Indices, PrimitiveTopology};
        for (_, mesh) in &mut meshes.extracted {
            if let Some(Indices::U16(indices)) = mesh.indices()
                && uploads::widen_indices(indices.len())
            {
                let strip = matches!(
                    mesh.primitive_topology(),
                    PrimitiveTopology::LineStrip | PrimitiveTopology::TriangleStrip
                );
                let wide = indices
                    .iter()
                    .map(|&i| if strip && i == u16::MAX { u32::MAX } else { u32::from(i) });
                mesh.insert_indices(Indices::U32(wide.collect()));
            }
        }
        // An unused asset may have left the view while waiting. A newer extraction
        // of the same ID supersedes the old contents, even on remove and re-add.
        queue.retain(|(_, item)| match item {
            Item::Geometry(id, _) => !meshes.removed.contains(id) && !meshes.added.contains(id),
            Item::Picture(id, _) => !images.removed.contains(id) && !images.added.contains(id),
        });
        enqueue(&mut images, &mut submitted.images, &mut queue, Item::Picture);
        enqueue(&mut meshes, &mut submitted.meshes, &mut queue, Item::Geometry);
        uploads::take(&mut queue, |item| match item {
            Item::Geometry(id, mesh) => {
                meshes.added.insert(id);
                meshes.extracted.push((id, mesh));
            }
            Item::Picture(id, image) => {
                images.added.insert(id);
                images.extracted.push((id, image));
            }
        });
        submitted.meshes.extend(meshes.added.iter().copied());
        submitted.images.extend(images.added.iter().copied());
        WAITING.store(queue.iter().map(|(size, _)| size).sum(), Relaxed);
    }
}
