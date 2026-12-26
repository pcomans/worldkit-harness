//! A material's maps: published ones compressed for the graphics card, a build's own as they are.

use bevy::{
    asset::{AssetLoadFailedEvent, AssetLoader, AssetPath, LoadContext, RenderAssetUsages, io::Reader},
    image::{CompressedImageFormats, ImageAddressMode, ImageSampler, ImageSamplerDescriptor, ktx2_buffer_to_image},
    prelude::*,
};

use crate::stream::RETRY_S;

/// The name a map ends in. It is read here and not by Bevy's own reader, which must be told what the
/// file already says and forgets it when it loads a file again.
pub const MAP: &str = "map";

/// A KTX2 file that repeats over a surface.
#[derive(TypePath)]
struct Map;

impl AssetLoader for Map {
    type Asset = Image;
    type Settings = ();
    type Error = BevyError;

    async fn load(&self, file: &mut dyn Reader, _: &(), _: &mut LoadContext<'_>) -> Result<Image, BevyError> {
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).await?;
        let format = ktx2::Reader::new(&bytes)?.header().format;
        // A colour is stored bent to the eye, other maps are not.
        let colour = matches!(
            format,
            Some(ktx2::Format::BC1_RGBA_SRGB_BLOCK | ktx2::Format::BC3_SRGB_BLOCK | ktx2::Format::R8G8B8A8_SRGB)
        );
        let mut image = ktx2_buffer_to_image(&bytes, CompressedImageFormats::BC, colour)?;
        image.asset_usage = RenderAssetUsages::RENDER_WORLD;
        image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
            address_mode_u: ImageAddressMode::Repeat,
            address_mode_v: ImageAddressMode::Repeat,
            anisotropy_clamp: 8,
            ..ImageSamplerDescriptor::linear()
        });
        Ok(image)
    }

    fn extensions(&self) -> &[&str] {
        &[MAP]
    }
}

pub fn plugin(app: &mut App) {
    app.register_asset_loader(Map).add_systems(Update, ask_again);
}

/// A wall is not drawn while its texture is missing, so one that failed is asked for again.
fn ask_again(
    mut failed: MessageReader<AssetLoadFailedEvent<Image>>,
    mut waiting: Local<Vec<(AssetPath<'static>, f32)>>,
    time: Res<Time<Real>>,
    server: Res<AssetServer>,
) {
    let now = time.elapsed_secs();
    for e in failed.read() {
        // Bevy tries twice, and says so twice.
        if !waiting.iter().any(|(path, _)| *path == e.path) {
            waiting.push((e.path.clone(), now));
        }
    }
    waiting.retain(|(path, at)| {
        let wait = now - at < RETRY_S;
        if !wait {
            // Only what is still in use is loaded again.
            server.reload(path);
        }
        wait
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{
        asset::io::{
            AssetSourceBuilder, AssetSourceId,
            memory::{Dir, MemoryAssetReader},
        },
        render::render_resource::TextureFormat,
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
        .add_plugins(plugin);
        let server = app.world().resource::<AssetServer>().clone();
        let wall: Handle<Image> = server.load("wall.map");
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

        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(4, 4)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let file = crate::mips::picture(png.get_ref(), crate::mips::Form::Plain).unwrap();
        dir.insert_asset("wall.map".as_ref(), file);
        assert!(wait(&|| server.load_state(&wall).is_loaded()));
        let image = app.world().resource::<Assets<Image>>().get(&wall).unwrap();
        assert_eq!(image.texture_descriptor.format, TextureFormat::Rgba8Unorm);
        assert!(
            matches!(&image.sampler, ImageSampler::Descriptor(s) if matches!(s.address_mode_u, ImageAddressMode::Repeat)),
            "it still repeats"
        );
    }
}
