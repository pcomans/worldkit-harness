//! How the world looks: sun, sky, air, camera and the materials of its surfaces.

use bevy::{
    anti_alias::taa::TemporalAntiAliasing,
    asset::AssetId,
    camera::visibility::RenderLayers,
    camera::{Exposure, primitives::Aabb, visibility::NoAutoAabb},
    core_pipeline::tonemapping::Tonemapping,
    ecs::system::SystemParam,
    light::{
        Atmosphere, AtmosphereEnvironmentMapLight, CascadeShadowConfigBuilder, SunDisk, atmosphere::ScatteringMedium,
        light_consts::lux,
    },
    pbr::{AtmosphereSettings, ContactShadows, ScreenSpaceAmbientOcclusion},
    platform::collections::HashMap,
    post_process::bloom::Bloom,
    prelude::*,
    render::view::{ColorGrading, ColorGradingGlobal},
};
use bevy_rapier3d::prelude::Collider;

use crate::{
    release::{Release, object},
    stream::REACH,
    tile::Surface,
    water::Water,
};

pub fn plugin(app: &mut App) {
    app.init_resource::<Palette>()
        .insert_resource(GlobalAmbientLight {
            // What sunlit ground and walls throw back. Lit by the sky alone, shade is far too blue.
            color: Color::srgb(1.0, 0.9, 0.76),
            brightness: 13_000.0,
            ..default()
        })
        .add_systems(Startup, sky)
        .add_systems(Update, keep_sky_light);
}

/// The layer of things the sun sees and the camera does not.
pub const SHADOW_ONLY: usize = 1;

/// An early afternoon in September, when the street photographs this look is matched to were taken.
const SUN_AZIMUTH_DEG: f32 = 195.0;
const SUN_HEIGHT_DEG: f32 = 52.0;

fn sky(mut commands: Commands, mut media: ResMut<Assets<ScatteringMedium>>) {
    commands.spawn(Atmosphere {
        // What windows reflect below the horizon: streets, not open land.
        ground_albedo: Vec3::new(0.10, 0.115, 0.14),
        ..Atmosphere::earth(media.add(ScatteringMedium::earth(256, 256)))
    });
    let (azimuth, height) = (SUN_AZIMUTH_DEG.to_radians(), SUN_HEIGHT_DEG.to_radians());
    let to_sun = Vec3::new(
        azimuth.sin() * height.cos(),
        height.sin(),
        -azimuth.cos() * height.cos(),
    );
    commands.spawn((
        DirectionalLight {
            illuminance: lux::RAW_SUNLIGHT,
            shadow_maps_enabled: true,
            contact_shadows_enabled: true,
            ..default()
        },
        SunDisk::EARTH,
        RenderLayers::from_layers(&[0, SHADOW_ONLY]),
        Transform::from_translation(to_sun).looking_at(Vec3::ZERO, Vec3::Y),
        CascadeShadowConfigBuilder {
            num_cascades: 3,
            first_cascade_far_bound: 15.0,
            maximum_distance: 300.0,
            ..default()
        }
        .build(),
    ));
}

/// Everything a camera needs to see the world as intended.
pub fn camera() -> impl Bundle {
    (
        Camera3d::default(),
        Projection::Perspective(PerspectiveProjection {
            fov: 70f32.to_radians(),
            near: 0.1,
            far: REACH * 2.0,
            ..default()
        }),
        AtmosphereSettings {
            aerial_view_lut_max_distance: REACH,
            ..default()
        },
        // Among buildings about a third of the sky is in view.
        AtmosphereEnvironmentMapLight {
            intensity: 0.35,
            ..default()
        },
        Exposure { ev100: 13.1 },
        // Keeps the materials' own colours. The white balance makes sunlit pavement grey, as a camera's does.
        Tonemapping::KhronosPbrNeutral,
        ColorGrading {
            global: ColorGradingGlobal {
                temperature: -0.028,
                tint: 0.026,
                ..default()
            },
            ..default()
        },
        Bloom {
            intensity: 0.03,
            ..Bloom::NATURAL
        },
        Msaa::Off,
        TemporalAntiAliasing::default(),
        ScreenSpaceAmbientOcclusion::default(),
        ContactShadows::default(),
    )
}

/// Materials in use, so that equal surfaces share one. A material leaves with its last tile.
#[derive(Resource, Default)]
struct Palette {
    known: HashMap<Surface, AssetId<StandardMaterial>>,
    water: Option<(Handle<Mesh>, Handle<StandardMaterial>)>,
}

#[derive(SystemParam)]
pub struct Surfaces<'w> {
    palette: ResMut<'w, Palette>,
    materials: ResMut<'w, Assets<StandardMaterial>>,
    pub meshes: ResMut<'w, Assets<Mesh>>,
}

impl Surfaces<'_> {
    pub fn spawn(
        &mut self,
        commands: &mut Commands,
        visual: Entity,
        mesh: &Handle<Mesh>,
        bounds: Aabb,
        surface: &Surface,
        release: &Release,
        server: &AssetServer,
    ) {
        let kept = self
            .palette
            .known
            .get(surface)
            .and_then(|id| self.materials.get_strong_handle(*id));
        let material = kept.unwrap_or_else(|| {
            let made = self.materials.add(material(surface, release, server));
            self.palette.known.insert(surface.clone(), made.id());
            made
        });
        commands.spawn((
            Mesh3d(mesh.clone()),
            MeshMaterial3d(material),
            bounds,
            NoAutoAabb,
            ChildOf(visual),
        ));
    }

    /// A flat sheet over the whole tile. Its neighbours are level with it, so it needs no skirts.
    pub fn spawn_water(
        &mut self,
        commands: &mut Commands,
        root: Entity,
        visual: Entity,
        size: Vec2,
        level: f32,
        solid: bool,
        moving: Option<Handle<Water>>,
    ) {
        let (meshes, materials) = (&mut self.meshes, &mut self.materials);
        let (mesh, material) = self
            .palette
            .water
            .get_or_insert_with(|| {
                (
                    meshes.add(Plane3d::default().mesh().size(1.0, 1.0)),
                    materials.add(water()),
                )
            })
            .clone();
        let centre = Vec3::new(size.x / 2.0, level, size.y / 2.0);
        let mut sheet = commands.spawn((
            Mesh3d(mesh),
            Transform::from_translation(centre).with_scale(Vec3::new(size.x, 1.0, size.y)),
            ChildOf(visual),
        ));
        match moving {
            Some(water) => sheet.insert(MeshMaterial3d(water)),
            None => sheet.insert(MeshMaterial3d(material)),
        };
        if solid {
            commands.spawn((
                Collider::cuboid(size.x / 2.0, 0.5, size.y / 2.0),
                Transform::from_translation(centre - Vec3::Y * 0.5),
                ChildOf(root),
            ));
        }
    }
}

fn water() -> StandardMaterial {
    StandardMaterial {
        base_color: Color::linear_rgb(0.012, 0.035, 0.045),
        perceptual_roughness: 0.18,
        reflectance: 0.35,
        ..default()
    }
}

fn material(surface: &Surface, release: &Release, server: &AssetServer) -> StandardMaterial {
    let [r, g, b, roughness, metallic] = surface.values.map(|v| v as f32 / 65535.0);
    let plain = StandardMaterial {
        base_color: Color::linear_rgb(r, g, b),
        perceptual_roughness: roughness,
        metallic,
        ..default()
    };
    // A plain box wears the default façade material.
    let swatch = match surface.name.as_str() {
        "building" => Some("massing.default"),
        name => name.strip_prefix("swatch_"),
    };
    if let Some(name) = swatch {
        let Some(swatch) = release.swatches.get(name) else {
            error!("the release has no material {name}");
            return StandardMaterial {
                base_color: Color::srgb(1.0, 0.0, 1.0),
                ..plain
            };
        };
        let map = |hash: &str| Some(server.load(object(hash, "ctex")));
        return StandardMaterial {
            base_color: Color::WHITE,
            base_color_texture: map(&swatch.s3tc.basecolor),
            normal_map_texture: map(&swatch.s3tc.normal),
            metallic_roughness_texture: map(&swatch.s3tc.roughness),
            perceptual_roughness: 1.0,
            metallic: 0.0,
            uv_transform: bevy::math::Affine2::from_scale(Vec2::splat(1.0 / swatch.tile_m)),
            ..default()
        };
    }
    match surface.name.as_str() {
        // The map says nothing about this ground: a neutral grey that claims nothing.
        "terrain" => StandardMaterial {
            base_color: Color::srgb_u8(0x92, 0x8d, 0x82),
            ..plain
        },
        "water" => water(),
        // A pane over a dark room: what is seen is mostly what it reflects.
        "glass" => StandardMaterial {
            base_color: Color::linear_rgb(0.05, 0.06, 0.065),
            perceptual_roughness: 0.06,
            reflectance: 0.7,
            ..plain
        },
        "glass_clear" => StandardMaterial {
            base_color: Color::linear_rgba(0.6, 0.7, 0.7, 0.2),
            alpha_mode: AlphaMode::Blend,
            reflectance: 0.6,
            ..plain
        },
        _ => plain,
    }
}

/// Bevy works out the sky's light again every frame, at a third of the frame's cost here. The sun stands
/// still, so once is enough; the first seconds leave time for its shaders to load.
fn keep_sky_light(
    mut commands: Commands,
    time: Res<Time<Real>>,
    skies: Query<(Entity, &EnvironmentMapLight), With<AtmosphereEnvironmentMapLight>>,
) {
    if time.elapsed_secs() > 5.0 {
        for (sky, light) in &skies {
            commands
                .entity(sky)
                .remove::<AtmosphereEnvironmentMapLight>()
                .insert(light.clone());
        }
    }
}
