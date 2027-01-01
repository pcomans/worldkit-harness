//! How the world looks: the camera and the materials of its surfaces. The light is in day.rs.

use bevy::{
    anti_alias::{fxaa::Fxaa, taa::TemporalAntiAliasing},
    asset::AssetId,
    camera::{ShadowLodOrigin, primitives::Aabb, visibility::NoAutoAabb},
    core_pipeline::{
        prepass::{DeferredPrepass, DepthPrepass},
        tonemapping::Tonemapping,
    },
    ecs::system::SystemParam,
    material::OpaqueRendererMethod,
    mesh::VertexAttributeValues,
    pbr::{AtmosphereSettings, ContactShadows, ScreenSpaceAmbientOcclusion, ScreenSpaceReflections},
    platform::collections::HashMap,
    post_process::bloom::Bloom,
    prelude::*,
    render::{
        Render, RenderApp,
        render_resource::PipelineCache,
        view::{ColorGrading, ColorGradingGlobal, ColorGradingSection},
    },
};
use bevy_rapier3d::prelude::Collider;
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
};

use crate::{
    geo::{Bend, TileId},
    release::{Release, object},
    stream::REACH,
    tile::{Surface, fence},
    water::Water,
};

pub fn plugin(app: &mut App) {
    app.init_resource::<Palette>()
        .add_systems(PreUpdate, reflections)
        .add_systems(Update, fade_fixtures);
    let drawn = Programs::default();
    app.insert_resource(drawn.clone());
    app.sub_app_mut(RenderApp)
        .insert_resource(drawn)
        .add_systems(Render, count_ready);
}

/// The layer of things the sun sees and the camera does not.
pub const SHADOW_ONLY: usize = 1;

const DEEPER: ColorGradingSection = ColorGradingSection {
    saturation: 1.0,
    contrast: 1.0,
    gamma: 0.77,
    gain: 1.0,
    lift: 0.0,
};

/// The camera's white balance, and more depth and colour than the tone curve leaves.
pub fn grading() -> ColorGrading {
    // Bevy wants the white point as steps away from its own white, D65.
    let white = crate::day::white();
    ColorGrading {
        global: ColorGradingGlobal {
            temperature: 0.31272 - white.x,
            tint: white.y - 0.32903,
            post_saturation: 1.15,
            ..default()
        },
        shadows: DEEPER,
        midtones: DEEPER,
        highlights: DEEPER,
    }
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
            // Past the far side of the Earth: it only says what is left out.
            far: 1e8,
            ..default()
        }),
        AtmosphereSettings {
            aerial_view_lut_max_distance: REACH,
            ..default()
        },
        // Goes smoothly to white, so that a low sun glows. One that keeps the materials' own colours to the end
        // draws bands and a flat white patch around it. This takes back some of the colour and the depth of shade.
        Tonemapping::TonyMcMapface,
        grading(),
        Bloom {
            intensity: 0.04,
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
    /// Flat water by a tile's level and row.
    water: HashMap<(u8, u32), Handle<Mesh>>,
    still: Option<Handle<StandardMaterial>>,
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
        id: TileId,
        level: f32,
        solid: bool,
        moving: Option<Handle<Water>>,
    ) {
        let (meshes, materials) = (&mut self.meshes, &mut self.materials);
        let size = id.size_m().as_vec2();
        // All tiles of a row have one shape, and are drawn together.
        let mesh = self
            .palette
            .water
            .entry((id.level, id.y))
            .or_insert_with(|| meshes.add(sheet(size, id.bend())))
            .clone();
        let material = self.palette.still.get_or_insert_with(|| materials.add(water())).clone();
        let centre = Vec3::new(size.x / 2.0, level, size.y / 2.0);
        let mut sheet = commands.spawn((Mesh3d(mesh), Transform::from_xyz(0.0, level, 0.0), ChildOf(visual)));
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

/// A flat square as large as a tile, with its corners where the tile's are.
fn sheet(size: Vec2, bend: Bend) -> Mesh {
    let mut mesh = Plane3d::default().mesh().size(size.x, size.y).build();
    let corners = match mesh.attribute(Mesh::ATTRIBUTE_POSITION) {
        Some(VertexAttributeValues::Float32x3(at)) => at.clone(),
        _ => unreachable!("a plane has corners"),
    };
    let half = Vec3::new(size.x / 2.0, 0.0, size.y / 2.0);
    let placed: Vec<Vec3> = corners
        .into_iter()
        .map(|at| bend.place(Vec3::from(at) + half))
        .collect();
    mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, placed);
    mesh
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
    camera: Single<(Entity, Has<ScreenSpaceReflections>, Has<DepthPrepass>), With<Camera3d>>,
    mut keep_depth: Local<bool>,
    mut palette: ResMut<Palette>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let (entity, enabled, depth) = *camera;
    if enabled == debug.reflections {
        return;
    }
    // Switch the existing buildings and those still streaming in together with the camera.
    // Deferred materials would disappear without their prepass. Leaving it on instead costs
    // another full set of depth and surface textures at every resolution.
    palette.deferred = debug.reflections;
    let method = if debug.reflections {
        *keep_depth = depth;
        commands.entity(entity).insert(ScreenSpaceReflections {
            // Backed windows are at 0.06. Fade out before matte stone and brick.
            min_perceptual_roughness: 0.01..0.05,
            max_perceptual_roughness: 0.44..0.54,
            ..default()
        });
        OpaqueRendererMethod::Deferred
    } else {
        commands
            .entity(entity)
            .remove::<(ScreenSpaceReflections, DeferredPrepass)>();
        // Temporal antialiasing and ambient occlusion need depth even without reflections.
        if !*keep_depth {
            commands.entity(entity).remove::<DepthPrepass>();
        }
        OpaqueRendererMethod::Auto
    };
    for (surface, id) in &palette.known {
        if architecture(surface)
            && let Some(mut paint) = materials.get_mut(*id)
        {
            paint.opaque_render_method = method;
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
    #[cfg(test)]
    pub fn draw(&self, frames: u32) {
        self.drawn.fetch_add(frames, Relaxed);
    }

    pub fn drawn(&self) -> u32 {
        self.drawn.load(Relaxed)
    }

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

/// The world specifies relative energy. Scale for the camera at midday; as the sun sinks, it shows them brighter,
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

#[test]
fn reflections_release_only_the_passes_they_added() {
    for depth in [false, true] {
        let mut app = App::new();
        app.init_resource::<crate::debug::Debug>()
            .init_resource::<Palette>()
            .init_resource::<Assets<StandardMaterial>>()
            .add_systems(PreUpdate, reflections);
        let world = app.world_mut();
        let camera = world.spawn(Camera3d::default()).id();
        if depth {
            world.entity_mut(camera).insert(DepthPrepass);
        }
        let wall = world
            .resource_mut::<Assets<StandardMaterial>>()
            .add(StandardMaterial::default());
        let surface = Surface {
            name: "building".into(),
            values: [0; 5],
        };
        world.resource_mut::<Palette>().known.insert(surface, wall.id());
        for on in [true, false, true, false] {
            app.world_mut().resource_mut::<crate::debug::Debug>().reflections = on;
            app.update();
            let world = app.world();
            let camera = world.entity(camera);
            assert_eq!(camera.contains::<ScreenSpaceReflections>(), on);
            assert_eq!(camera.contains::<DeferredPrepass>(), on);
            assert_eq!(camera.contains::<DepthPrepass>(), depth || on);
            assert_eq!(world.resource::<Palette>().deferred, on);
            let paint = world.resource::<Assets<StandardMaterial>>().get(&wall).unwrap();
            assert_eq!(
                paint.opaque_render_method,
                if on {
                    OpaqueRendererMethod::Deferred
                } else {
                    OpaqueRendererMethod::Auto
                }
            );
        }
    }
}
