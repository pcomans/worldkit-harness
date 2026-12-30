//! How the world looks: sun, sky, air, camera and the materials of its surfaces.

use bevy::{
    anti_alias::{fxaa::Fxaa, taa::TemporalAntiAliasing},
    asset::AssetId,
    camera::visibility::RenderLayers,
    camera::{Exposure, ShadowLodOrigin, primitives::Aabb, visibility::NoAutoAabb},
    core_pipeline::tonemapping::Tonemapping,
    ecs::system::SystemParam,
    light::{
        Atmosphere, AtmosphereEnvironmentMapLight, CascadeShadowConfigBuilder, SunDisk, atmosphere::ScatteringMedium,
        light_consts::lux,
    },
    material::OpaqueRendererMethod,
    pbr::{AtmosphereSettings, ContactShadows, ScreenSpaceAmbientOcclusion, ScreenSpaceReflections},
    platform::collections::HashMap,
    post_process::bloom::Bloom,
    prelude::*,
    render::{
        Render, RenderApp,
        render_resource::PipelineCache,
        view::{ColorGrading, ColorGradingGlobal},
    },
};
use bevy_rapier3d::prelude::Collider;
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
};

use crate::{
    release::{Release, object},
    stream::REACH,
    tile::{Surface, fence},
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
        .add_systems(PreUpdate, reflections)
        .add_systems(Update, (keep_sky_light, fade_fixtures));
    let drawn = Programs::default();
    app.insert_resource(drawn.clone());
    app.sub_app_mut(RenderApp)
        .insert_resource(drawn)
        .add_systems(Render, count_ready);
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

/// A camera with all it needs to see the world as intended, and what its owner adds.
pub fn spawn_camera(commands: &mut Commands, own: impl Bundle) {
    let mut camera = commands.spawn((
        own,
        Camera3d::default(),
        ShadowLodOrigin,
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
    ));
    // Smooth edges, and shade where things meet. Both read depth and motion, for which everything is
    // drawn once more with programs of its own: on a phone each of those holds up the picture for two
    // seconds when it is first needed. There edges are smoothed on the finished picture alone.
    if crate::touch::fingers() {
        camera.insert(Fxaa::default());
    } else {
        camera.insert((
            TemporalAntiAliasing::default(),
            ScreenSpaceAmbientOcclusion::default(),
            ContactShadows::default(),
        ));
    }
}

/// Materials in use, so that equal surfaces share one. A material leaves with its last tile.
#[derive(Resource, Default)]
struct Palette {
    known: HashMap<Surface, AssetId<StandardMaterial>>,
    deferred: bool,
    water: Option<(Handle<Mesh>, Handle<StandardMaterial>)>,
}

#[derive(SystemParam)]
pub struct Surfaces<'w> {
    palette: ResMut<'w, Palette>,
    finishes: Res<'w, crate::finish::Finishes>,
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
            let mut paint = self
                .finishes
                .surface(&surface.name, material(surface, release, server, commands));
            if self.palette.deferred && architecture(surface) {
                paint.opaque_render_method = OpaqueRendererMethod::Deferred;
            }
            let made = self.materials.add(paint);
            self.palette.known.insert(surface.clone(), made.id());
            made
        });
        let mut entity = commands.spawn((
            Mesh3d(mesh.clone()),
            MeshMaterial3d(material),
            bounds,
            NoAutoAabb,
            ChildOf(visual),
        ));
        if matches!(surface.name.as_str(), fence::WIRE | fence::BARBED) {
            // The opaque frame casts shadows. The sheet would cast a solid wall.
            entity.insert(bevy::light::NotShadowCaster);
        }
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

// SSR runs between the deferred and forward passes. Draw opaque building
// finishes together so a window can reflect the wall across the passage.
// Transparent panes, water, foliage and street shaders stay forward.
pub fn architecture(surface: &Surface) -> bool {
    matches!(surface.name.as_str(), "glass" | "piece" | "building") || surface.name.starts_with("swatch_")
}

fn reflections(
    mut commands: Commands,
    debug: Res<crate::debug::Debug>,
    camera: Single<(Entity, Has<ScreenSpaceReflections>), With<Camera3d>>,
    mut palette: ResMut<Palette>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let (entity, enabled) = *camera;
    if enabled == debug.reflections {
        return;
    }
    if !debug.reflections {
        // Keep the G-buffer for materials already queued by the render world.
        // Removing their prepass would make them disappear.
        commands.entity(entity).remove::<ScreenSpaceReflections>();
        return;
    }
    commands.entity(entity).insert(ScreenSpaceReflections {
        // Backed windows are at 0.06. Fade out before matte stone and brick.
        min_perceptual_roughness: 0.01..0.05,
        max_perceptual_roughness: 0.44..0.54,
        ..default()
    });
    if !palette.deferred {
        for (surface, id) in &palette.known {
            if architecture(surface)
                && let Some(mut paint) = materials.get_mut(*id)
            {
                paint.opaque_render_method = OpaqueRendererMethod::Deferred;
            }
        }
        palette.deferred = true;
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

fn material(surface: &Surface, release: &Release, server: &AssetServer, commands: &mut Commands) -> StandardMaterial {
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
            commands.trigger(crate::IncompleteScene);
            return StandardMaterial {
                base_color: Color::srgb(1.0, 0.0, 1.0),
                ..plain
            };
        };
        let map = |hash: &str| Some(server.load(object(hash, crate::texture::MAP)));
        return StandardMaterial {
            base_color: Color::WHITE,
            base_color_texture: map(&swatch.maps.basecolor),
            normal_map_texture: map(&swatch.maps.normal),
            metallic_roughness_texture: map(&swatch.maps.roughness),
            perceptual_roughness: 1.0,
            metallic: 0.0,
            uv_transform: bevy::math::Affine2::from_scale(Vec2::splat(1.0 / swatch.tile_m)),
            ..default()
        };
    }
    match surface.name.as_str() {
        // The map says nothing about this ground: a neutral grey that claims nothing.
        "terrain" | crate::street::MARKED_TERRAIN => StandardMaterial {
            base_color: Color::srgb_u8(0x92, 0x8d, 0x82),
            ..plain
        },
        name if crate::street::is_water(name) => water(),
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

/// Frames drawn with every program built that was asked for, the sky's among them from the start:
/// in all, and since one was last waited for.
#[derive(Resource, Clone, Default)]
pub struct Programs {
    drawn: Arc<AtomicU32>,
    steady: Arc<AtomicU32>,
    /// Whether one that was asked for is not built yet. What needs it is left out until then.
    pub missing: Arc<AtomicBool>,
}

impl Programs {
    pub fn steady(&self) -> u32 {
        self.steady.load(Relaxed)
    }

    pub fn missing(&self) -> bool {
        // In a browser Bevy takes each for built at once: the page builds them and knows better.
        #[cfg(target_arch = "wasm32")]
        if page::unbuilt() > 0 {
            return true;
        }
        self.missing.load(Relaxed)
    }
}

#[cfg(target_arch = "wasm32")]
mod page {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    extern "C" {
        /// How many drawing programs the page still builds (web/index.html).
        #[wasm_bindgen(js_namespace = globalThis)]
        pub fn unbuilt() -> u32;
    }
}

fn count_ready(programs: Res<PipelineCache>, drawn: Res<Programs>) {
    let missing = programs.waiting_pipelines().next().is_some();
    drawn.missing.store(missing, Relaxed);
    if !missing {
        drawn.drawn.fetch_add(1, Relaxed);
        drawn.steady.fetch_add(1, Relaxed);
    } else {
        drawn.steady.store(0, Relaxed);
    }
}

/// Bevy works out the sky's light again every frame, at a third of the frame's cost here. The sun stands
/// still, so once is enough, when its programs are built. That takes long on a first launch.
fn keep_sky_light(
    mut commands: Commands,
    drawn: Res<Programs>,
    skies: Query<(Entity, &EnvironmentMapLight), With<AtmosphereEnvironmentMapLight>>,
) {
    if drawn.drawn.load(Relaxed) > 30 {
        for (sky, light) in &skies {
            commands
                .entity(sky)
                .remove::<AtmosphereEnvironmentMapLight>()
                .insert(light.clone());
        }
    }
}

/// The world specifies relative energy. Scale for the outdoor EV13 camera,
/// with a short throw and no shadow maps, as for the original fixtures.
#[derive(Component)]
struct Lamp(f32);

pub fn fixture(commands: &mut Commands, parent: Entity, spec: &crate::tile::Fixture, size: Vec2) {
    let [u, height, v] = spec.at;
    let [r, g, b] = spec.rgb;
    let color = Color::srgb_u8(r, g, b);
    let at = Transform::from_xyz(u * size.x, height, v * size.y);
    let lamp = Lamp(18_000.0 * spec.energy);
    if let Some(angle) = spec.cone_deg {
        commands.spawn((
            SpotLight {
                color,
                intensity: 0.0,
                range: spec.range_m,
                outer_angle: angle.to_radians(),
                inner_angle: angle.to_radians() * 0.55,
                ..default()
            },
            at.looking_to(Vec3::NEG_Y, Vec3::Z),
            lamp,
            ChildOf(parent),
        ));
    } else {
        commands.spawn((
            PointLight {
                color,
                intensity: 0.0,
                range: spec.range_m,
                ..default()
            },
            at,
            lamp,
            ChildOf(parent),
        ));
    }
}

fn fade_fixtures(
    camera: Single<&GlobalTransform, With<Camera3d>>,
    mut lights: Query<(
        &Lamp,
        &GlobalTransform,
        &mut Visibility,
        Option<&mut PointLight>,
        Option<&mut SpotLight>,
    )>,
) {
    for (lamp, at, mut visibility, point, spot) in &mut lights {
        let distance = camera.translation().distance(at.translation());
        let fade = ((80.0 - distance) / 30.0).clamp(0.0, 1.0);
        visibility.set_if_neq(if fade > 0.0 {
            Visibility::Inherited
        } else {
            Visibility::Hidden
        });
        let intensity = lamp.0 * fade;
        if let Some(mut point) = point
            && point.intensity != intensity
        {
            point.intensity = intensity;
        }
        if let Some(mut spot) = spot
            && spot.intensity != intensity
        {
            spot.intensity = intensity;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sky_is_worked_out_until_its_programs_are_built() {
        let mut app = App::new();
        app.init_resource::<Programs>().add_systems(Update, keep_sky_light);
        let light = EnvironmentMapLight {
            diffuse_map: default(),
            specular_map: default(),
            intensity: 1.0,
            rotation: Quat::IDENTITY,
            affects_lightmapped_mesh_diffuse: true,
        };
        let sky = app
            .world_mut()
            .spawn((AtmosphereEnvironmentMapLight::default(), light))
            .id();
        app.update();
        assert!(app.world().entity(sky).contains::<AtmosphereEnvironmentMapLight>());
        app.world().resource::<Programs>().drawn.store(31, Relaxed);
        app.update();
        assert!(!app.world().entity(sky).contains::<AtmosphereEnvironmentMapLight>());
        assert!(app.world().entity(sky).contains::<EnvironmentMapLight>());
    }
}
