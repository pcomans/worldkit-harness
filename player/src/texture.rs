//! Published material textures: Godot's GST2 container around plain BC1, BC5 or WebP.

use bevy::{
    asset::{AssetLoadFailedEvent, AssetLoader, AssetPath, LoadContext, RenderAssetUsages, io::Reader},
    image::{ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor},
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat},
};

use crate::{
    release::Error,
    stream::RETRY_S,
    work::{Job, plain},
};
use serde::{Deserialize, Serialize};

#[derive(Default, TypePath)]
pub struct CtexLoader;

impl AssetLoader for CtexLoader {
    type Asset = Image;
    type Settings = ();
    type Error = Error;

    async fn load(&self, reader: &mut dyn Reader, _: &(), _: &mut LoadContext<'_>) -> Result<Image, Error> {
        let mut bytes = Vec::new();
        reader.read_to_end(&mut bytes).await?;
        decode(bytes).await
    }

    fn extensions(&self) -> &[&str] {
        &["ctex"]
    }
}

pub fn plugin(app: &mut App) {
    app.add_systems(Update, ask_again);
}

/// A wall is not drawn while its texture is missing, so one that failed is asked for again.
fn ask_again(
    mut failed: MessageReader<AssetLoadFailedEvent<Image>>,
    mut waiting: Local<Vec<(AssetPath<'static>, f32)>>,
    time: Res<Time<Real>>,
    server: Res<AssetServer>,
) {
    let now = time.elapsed_secs();
    waiting.extend(failed.read().map(|e| (e.path.clone(), now)));
    waiting.retain(|(path, at)| {
        let wait = now - at < RETRY_S;
        if !wait {
            // Only what is still in use is loaded again.
            server.reload(path);
        }
        wait
    });
}

async fn decode(bytes: Vec<u8>) -> Result<Image, Error> {
    if bytes.len() < 52 || &bytes[..4] != b"GST2" {
        return Err("not a GST2 texture".into());
    }
    let u16_at = |o: usize| u16::from_le_bytes([bytes[o], bytes[o + 1]]) as u32;
    let u32_at = |o: usize| u32::from_le_bytes(bytes[o..o + 4].try_into().unwrap());
    let (container, width, height, mips, pixel) = (u32_at(36), u16_at(40), u16_at(42), u32_at(44) + 1, u32_at(48));
    let (format, data) = match (container, pixel) {
        (0, 17) => (TextureFormat::Bc1RgbaUnormSrgb, bytes[52..].to_vec()),
        (0, 21) => (TextureFormat::Bc5RgUnorm, bytes[52..].to_vec()),
        (2, _) => (TextureFormat::Rg8Unorm, crate::work::run::<Roughness>(bytes).await?.0),
        other => return Err(format!("texture encoding {other:?} is not BC1, BC5 or WebP").into()),
    };
    let size = Extent3d {
        width,
        height,
        depth_or_array_layers: 1,
    };
    let mut image = Image::new_uninit(size, TextureDimension::D2, format, RenderAssetUsages::RENDER_WORLD);
    let expected: u32 = (0..mips)
        .map(|m| {
            let block = format.block_dimensions();
            (width >> m).max(1).div_ceil(block.0)
                * (height >> m).max(1).div_ceil(block.1)
                * format.block_copy_size(None).unwrap()
        })
        .sum();
    if data.len() != expected as usize {
        return Err(format!("texture has {} bytes, its {mips} mips need {expected}", data.len()).into());
    }
    image.data = Some(data);
    image.texture_descriptor.mip_level_count = mips;
    image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
        address_mode_u: ImageAddressMode::Repeat,
        address_mode_v: ImageAddressMode::Repeat,
        mag_filter: ImageFilterMode::Linear,
        min_filter: ImageFilterMode::Linear,
        mipmap_filter: ImageFilterMode::Linear,
        anisotropy_clamp: 8,
        ..default()
    });
    Ok(image)
}

#[derive(Serialize, Deserialize)]
pub struct Texels(#[serde(with = "plain")] pub Vec<u8>);

pub struct Roughness;

impl Job for Roughness {
    const NAME: &str = "roughness";
    type Made = Texels;

    fn run(bytes: &[u8]) -> Result<Texels, Error> {
        let mips = u32::from_le_bytes(bytes[44..48].try_into().unwrap()) + 1;
        Ok(Texels(roughness(&bytes[52..], mips)?))
    }
}

/// Each mip is a length and a WebP. Bevy reads a two-channel map as roughness, then metalness.
fn roughness(mut bytes: &[u8], mips: u32) -> Result<Vec<u8>, Error> {
    let mut out = Vec::new();
    for _ in 0..mips {
        let (len, rest) = bytes.split_first_chunk::<4>().ok_or("roughness texture is cut short")?;
        let (webp, rest) = rest
            .split_at_checked(u32::from_le_bytes(*len) as usize)
            .ok_or("roughness texture is cut short")?;
        let grey = image::load_from_memory_with_format(webp, image::ImageFormat::WebP)?.into_rgb8();
        out.extend(grey.pixels().flat_map(|p| [p.0[0], 0]));
        bytes = rest;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{
        asset::io::{
            AssetSourceBuilder, AssetSourceId,
            memory::{Dir, MemoryAssetReader},
        },
        time::{TimePlugin, TimeUpdateStrategy},
    };
    use std::time::Duration;

    #[test]
    fn a_texture_that_failed_is_asked_for_again() {
        let dir = Dir::default();
        let files = dir.clone();
        let mut app = App::new();
        app.register_asset_source(
            AssetSourceId::Default,
            AssetSourceBuilder::new(move || Box::new(MemoryAssetReader { root: files.clone() })),
        )
        .add_plugins((TaskPoolPlugin::default(), TimePlugin, AssetPlugin::default()))
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs(1)))
        .init_asset::<Image>()
        .init_asset_loader::<CtexLoader>()
        .add_plugins(plugin);
        let server = app.world().resource::<AssetServer>().clone();
        let wall: Handle<Image> = server.load("wall.ctex");
        let mut wait = |until: &dyn Fn() -> bool| {
            for _ in 0..500 {
                app.update();
                if until() {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(2));
            }
            false
        };
        assert!(
            wait(&|| server.load_state(&wall).is_failed()),
            "the file is not there yet"
        );

        let mut file = b"GST2".to_vec();
        file.resize(60, 0);
        file[40] = 4;
        file[42] = 4;
        file[48] = 17;
        dir.insert_asset("wall.ctex".as_ref(), file);
        assert!(wait(&|| server.load_state(&wall).is_loaded()));
    }
}
