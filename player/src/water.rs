//! [Study] Moving water: wind waves on open water, ripples on ponds and pools.

use bevy::{
    asset::{RenderAssetUsages, embedded_asset},
    image::{CompressedImageFormats, ImageAddressMode, ImageSampler, ImageSamplerDescriptor, ImageType},
    pbr::{ExtendedMaterial, MaterialExtension},
    prelude::*,
    render::render_resource::{
        AsBindGroup, Extent3d, ShaderType, TextureDimension, TextureFormat, TextureViewDescriptor, TextureViewDimension,
    },
    shader::ShaderRef,
};

use crate::{
    geo::Frame,
    mips::plain_chain,
    release::{Error, Release},
    stream::{StreamSet, World_},
};

pub type Water = ExtendedMaterial<StandardMaterial, Waves>;

/// The wave texture holds this many moments a side, each this many texels across.
const SIDE: usize = 8;
const TEXELS: usize = 128;
/// Farther than this the viewer was moved, and did not travel: the waves may start afresh.
const JUMP_M: f32 = 50_000.0;

#[derive(Asset, AsBindGroup, TypePath, Clone, Debug)]
pub struct Waves {
    #[uniform(100)]
    place: Place,
    #[texture(101, dimension = "2d_array")]
    #[sampler(102)]
    waves: Handle<Image>,
}

#[derive(ShaderType, Clone, Debug, Default)]
struct Place {
    offset: Vec2,
    level: f32,
}

impl MaterialExtension for Waves {
    fn fragment_shader() -> ShaderRef {
        "embedded://worldkit_player/water.wesl".into()
    }
}

/// The one material of all water.
#[derive(Resource)]
pub struct Sea(pub Handle<Water>);

pub fn plugin(app: &mut App) {
    embedded_asset!(app, "water.wesl");
    app.add_plugins(MaterialPlugin::<Water>::default())
        .add_systems(Update, stay.after(StreamSet).run_if(resource_exists::<Sea>));
}

pub fn read(png: &[u8], images: &mut Assets<Image>, waters: &mut Assets<Water>) -> Result<Sea, Error> {
    let atlas = Image::from_buffer(
        png,
        ImageType::Extension("png"),
        CompressedImageFormats::NONE,
        false,
        ImageSampler::Default,
        RenderAssetUsages::RENDER_WORLD,
    )?;
    let across = SIDE * TEXELS;
    if (atlas.width() as usize, atlas.height() as usize) != (across, across) {
        return Err(format!("waves.png is not {across} texels square").into());
    }
    let texels = atlas.data.ok_or("waves.png is empty")?;
    if texels.len() != across * across * 4 {
        return Err("waves.png does not have four channels of 8 bits".into());
    }
    let (data, levels) = moments(&texels);
    let mut image = Image::new_uninit(
        Extent3d {
            width: TEXELS as u32,
            height: TEXELS as u32,
            depth_or_array_layers: (SIDE * SIDE) as u32,
        },
        TextureDimension::D2,
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    );
    image.data = Some(data);
    image.texture_descriptor.mip_level_count = levels;
    image.texture_view_descriptor = Some(TextureViewDescriptor {
        dimension: Some(TextureViewDimension::D2Array),
        ..default()
    });
    image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
        address_mode_u: ImageAddressMode::Repeat,
        address_mode_v: ImageAddressMode::Repeat,
        anisotropy_clamp: 4,
        ..ImageSamplerDescriptor::linear()
    });
    Ok(Sea(waters.add(ExtendedMaterial {
        base: StandardMaterial {
            // Water mirrors two parts in a hundred of what it faces.
            reflectance: 0.354,
            ..default()
        },
        extension: Waves {
            place: default(),
            waves: images.add(image),
        },
    })))
}

/// Cuts the sheet into its moments, row by row, each with its smaller copies.
fn moments(sheet: &[u8]) -> (Vec<u8>, u32) {
    let row = SIDE * TEXELS * 4;
    let mut all = Vec::with_capacity(sheet.len() * 4 / 3 + 4);
    let mut levels = 0;
    for moment in 0..SIDE * SIDE {
        let (x, y) = (moment % SIDE * TEXELS * 4, moment / SIDE * TEXELS);
        let one = (y..y + TEXELS)
            .flat_map(|y| &sheet[y * row + x..][..TEXELS * 4])
            .copied()
            .collect();
        let (texels, n) = plain_chain(one, TEXELS, TEXELS);
        all.extend(texels);
        levels = n;
    }
    (all, levels)
}

/// Keeps the waves where they are when the scene's origin moves.
fn stay(
    frame: Res<Frame>,
    world: Option<Res<World_>>,
    releases: Res<Assets<Release>>,
    sea: Res<Sea>,
    mut waters: ResMut<Assets<Water>>,
    mut last: Local<Option<(Frame, Place)>>,
) {
    let level = world.and_then(|w| releases.get(&w.0)?.water_level).unwrap_or_default();
    let (old, place) = last.get_or_insert((*frame, default()));
    if !frame.is_changed() && place.level == level {
        return;
    }
    place.offset += moved(old, &frame);
    place.level = level;
    *old = *frame;
    if let Some(mut water) = waters.get_mut(&sea.0) {
        water.extension.place = place.clone();
    }
}

/// Metres east and south from one frame's origin to another's.
fn moved(old: &Frame, new: &Frame) -> Vec2 {
    let by = old.to_scene(new.to_earth(Vec3::ZERO).0, 0.0).xz();
    if by.length() < JUMP_M { by } else { Vec2::ZERO }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::math::DVec2;

    #[test]
    fn a_wave_keeps_its_place_when_the_origin_moves() {
        let old = Frame::at(DVec2::new(10.0, 40.0));
        let new = Frame::at(DVec2::new(10.03, 40.02));
        let buoy = DVec2::new(10.02, 40.03);
        let before = old.to_scene(buoy, 0.0).xz();
        let after = new.to_scene(buoy, 0.0).xz() + moved(&old, &new);
        assert!(before.distance(after) < 1.5, "{before} {after}");
    }

    #[test]
    fn each_moment_is_cut_from_its_own_place_in_the_sheet() {
        let across = SIDE * TEXELS;
        let sheet: Vec<u8> = (0..across * across)
            .flat_map(|i| [(i / across / TEXELS * SIDE + i % across / TEXELS) as u8; 4])
            .collect();
        let (data, levels) = moments(&sheet);
        assert_eq!(levels, 8);
        let one = data.len() / 64;
        assert!(
            data.chunks(one)
                .enumerate()
                .all(|(i, m)| m.iter().all(|t| *t == i as u8))
        );
    }
}
