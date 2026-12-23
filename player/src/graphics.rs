//! What the person can trade between looks and speed, kept from one run to the next.

use bevy::{
    anti_alias::contrast_adaptive_sharpening::ContrastAdaptiveSharpening,
    camera::RenderTarget,
    light::{CascadeShadowConfig, CascadeShadowConfigBuilder, DirectionalLightShadowMap},
    prelude::*,
    render::render_resource::TextureFormat,
    settings::{ReflectSettingsGroup, SaveSettingsDeferred, SettingsGroup, SettingsPlugin},
    window::PrimaryWindow,
};

use crate::options::Options;

#[derive(Resource, SettingsGroup, Reflect, Clone, PartialEq, Debug)]
#[reflect(Resource, SettingsGroup, Default)]
#[settings_group(group = "graphics")]
pub struct Graphics {
    /// How much of the window's width and height the world is drawn at, in percent.
    pub resolution: u32,
    pub shadows: Shadows,
    /// The most frames a second; 0 for as many as the screen shows.
    pub frame_limit: u32,
    pub show_frame_rate: bool,
}

#[derive(Reflect, Clone, Copy, PartialEq, Debug)]
pub enum Shadows {
    Off,
    Low,
    Medium,
    High,
}

impl Default for Graphics {
    fn default() -> Self {
        Self {
            // On the web a sharp screen has more dots than a frame has time for. An address that names
            // a size or asks for a picture means every dot.
            #[cfg(target_arch = "wasm32")]
            resolution: match web_sys::window() {
                Some(page)
                    if page.device_pixel_ratio() > 1.0
                        && !crate::options::asked().any(|a| a == "--size" || a == "--shot") =>
                {
                    67
                }
                _ => 100,
            },
            #[cfg(not(target_arch = "wasm32"))]
            resolution: 100,
            shadows: Shadows::Medium,
            frame_limit: 0,
            show_frame_rate: false,
        }
    }
}

/// Before the other plugins, so that the choices are there when they start. A scripted run neither
/// reads nor changes what the person chose.
pub struct GraphicsPlugin {
    pub options: Options,
}

impl Plugin for GraphicsPlugin {
    fn build(&self, app: &mut App) {
        if self.options.scripted() {
            app.insert_resource(self.options.graphics.clone().unwrap_or_default());
        } else {
            app.add_plugins(SettingsPlugin::new("build.worldkit.player"));
            let mut graphics = app.world_mut().get_resource_or_init::<Graphics>();
            if !(25..=100).contains(&graphics.resolution) || !matches!(graphics.frame_limit, 0 | 10..=240) {
                warn!("the saved graphics settings are out of range and start over: {graphics:?}");
                *graphics = default();
            }
        }
        app.add_systems(Startup, overlay)
            .add_systems(Update, (keep, shadows, picture, rate));
        #[cfg(not(target_arch = "wasm32"))]
        app.add_systems(Last, limit);
    }
}

fn keep(graphics: Res<Graphics>, options: Res<Options>, mut commands: Commands) {
    if graphics.is_changed() && !graphics.is_added() && !options.scripted() {
        commands.queue(SaveSettingsDeferred(std::time::Duration::from_millis(300)));
    }
}

fn shadows(
    graphics: Res<Graphics>,
    mut map: ResMut<DirectionalLightShadowMap>,
    sun: Option<Single<(&mut DirectionalLight, &mut CascadeShadowConfig)>>,
    mut now: Local<Option<Shadows>>,
) {
    let Some(sun) = sun else { return };
    if *now == Some(graphics.shadows) {
        return;
    }
    *now = Some(graphics.shadows);
    let (mut light, mut cascades) = sun.into_inner();
    light.shadow_maps_enabled = graphics.shadows != Shadows::Off;
    // Cascades, how far the first and the last reach, and texels across each.
    let (num_cascades, first_cascade_far_bound, maximum_distance, size) = match graphics.shadows {
        Shadows::Off | Shadows::Low => (2, 20.0, 120.0, 2048),
        Shadows::Medium => (3, 15.0, 300.0, 2048),
        Shadows::High => (4, 12.0, 500.0, 4096),
    };
    map.size = size;
    *cascades = CascadeShadowConfigBuilder {
        num_cascades,
        first_cascade_far_bound,
        maximum_distance,
        ..default()
    }
    .build();
}

/// Draws the menus, and the world's picture when that is smaller than the window.
#[derive(Component)]
struct Overlay;

#[derive(Component)]
struct Picture;

#[derive(Component)]
struct Rate;

fn overlay(mut commands: Commands) {
    commands.spawn((
        Overlay,
        Camera2d,
        Camera {
            is_active: false,
            order: 1,
            ..default()
        },
        Msaa::Off,
    ));
    commands.spawn((
        Picture,
        ImageNode::default(),
        Node {
            position_type: PositionType::Absolute,
            width: percent(100),
            height: percent(100),
            display: Display::None,
            ..default()
        },
        GlobalZIndex(-1),
    ));
    commands.spawn((
        Rate,
        Text::default(),
        TextFont {
            font_size: FontSize::Px(16.0),
            ..default()
        },
        TextShadow::default(),
        Node {
            position_type: PositionType::Absolute,
            top: px(12),
            right: px(16),
            ..default()
        },
    ));
}

/// Below full size the world is drawn into an image that is stretched over the window and sharpened;
/// menus and words stay at the window's own size.
fn picture(
    graphics: Res<Graphics>,
    window: Single<&Window, With<PrimaryWindow>>,
    world: Single<(Entity, &mut Camera, &mut RenderTarget, &mut Projection), (With<Camera3d>, Without<Overlay>)>,
    overlay: Single<(Entity, &mut Camera), With<Overlay>>,
    shown: Single<(&mut ImageNode, &mut Node), With<Picture>>,
    mut images: ResMut<Assets<Image>>,
    mut commands: Commands,
    mut now: Local<Option<UVec2>>,
) {
    let full = window.physical_size();
    let part = graphics.resolution;
    let size = if part == 100 {
        UVec2::ZERO
    } else {
        (full * part / 100).max(UVec2::ONE)
    };
    if full.min_element() == 0 || *now == Some(size) {
        return;
    }
    *now = Some(size);
    let (world, mut camera, mut target, mut projection) = world.into_inner();
    // Bevy measures a camera's target again when its projection changes, not when the target does.
    projection.set_changed();
    let (overlay, mut above) = overlay.into_inner();
    let (mut image, mut node) = shown.into_inner();
    let small = size != UVec2::ZERO;
    above.is_active = small;
    camera.order = if small { -1 } else { 0 };
    node.display = if small { Display::Flex } else { Display::None };
    if small {
        let format = TextureFormat::Bgra8UnormSrgb;
        image.image = images.add(Image::new_target_texture(size.x, size.y, format, None));
        *target = RenderTarget::Image(image.image.clone().into());
        commands.entity(world).insert(ContrastAdaptiveSharpening::default());
    } else {
        *target = RenderTarget::default();
        image.image = default();
        commands.entity(world).remove::<ContrastAdaptiveSharpening>();
    }
    let (of_menus, other) = if small { (overlay, world) } else { (world, overlay) };
    commands.entity(other).remove::<IsDefaultUiCamera>();
    commands.entity(of_menus).insert(IsDefaultUiCamera);
}

fn rate(
    graphics: Res<Graphics>,
    time: Res<Time<Real>>,
    mut text: Single<&mut Text, With<Rate>>,
    mut counted: Local<(u32, f32)>,
) {
    if !graphics.show_frame_rate {
        if !text.is_empty() {
            text.clear();
        }
        return;
    }
    counted.0 += 1;
    counted.1 += time.delta_secs();
    if counted.1 >= 0.5 {
        text.0 = format!("{:.0} fps", counted.0 as f32 / counted.1);
        *counted = default();
    }
}

/// Rests until the next frame is due, which keeps a laptop cool.
#[cfg(not(target_arch = "wasm32"))]
fn limit(graphics: Res<Graphics>, mut due: Local<Option<std::time::Instant>>) {
    use std::time::{Duration, Instant};
    if graphics.frame_limit == 0 {
        *due = None;
        return;
    }
    let step = Duration::from_secs_f64(1.0 / graphics.frame_limit as f64);
    let now = Instant::now();
    let next = due.unwrap_or(now);
    if next > now {
        std::thread::sleep(next - now);
    }
    // A frame that came late is not made up for.
    *due = Some(next.max(now) + step);
}
