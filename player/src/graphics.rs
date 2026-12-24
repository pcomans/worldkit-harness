//! What the person can trade between looks and speed, kept from one run to the next.

use bevy::{
    anti_alias::contrast_adaptive_sharpening::ContrastAdaptiveSharpening,
    camera::RenderTarget,
    light::{CascadeShadowConfig, CascadeShadowConfigBuilder, DirectionalLightShadowMap, PointLightShadowMap},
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
            resolution: first_resolution(),
            shadows: Shadows::Medium,
            frame_limit: 0,
            show_frame_rate: false,
        }
    }
}

/// The most of a window with this many dots that comes to about as many as a 1920 x 1080 screen has:
/// more than that a browser on a laptop does not draw in time. One of the menu's choices.
#[cfg(any(target_arch = "wasm32", test))]
fn in_time(dots: f64) -> u32 {
    let drawn = |percent: u32| dots * (percent as f64 / 100.0).powi(2);
    [100, 75, 67].into_iter().find(|p| drawn(*p) <= 2.3e6).unwrap_or(50)
}

#[cfg(not(target_arch = "wasm32"))]
fn first_resolution() -> u32 {
    100
}

/// An address that names a size or asks for a picture means every dot.
#[cfg(target_arch = "wasm32")]
fn first_resolution() -> u32 {
    if crate::options::asked().any(|a| a == "--size" || a == "--shot") {
        return 100;
    }
    // A phone's dots are too small to see, and its memory is short.
    if crate::touch::fingers() {
        return 50;
    }
    let (width, height) = first_size();
    let page = web_sys::window().expect("the player runs in a page");
    in_time(width as f64 * height as f64 * page.device_pixel_ratio().powi(2))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn first_size() -> (u32, u32) {
    (1600, 900)
}

/// The page's own size. The canvas takes it anyway, but only after everything the picture needs has
/// been made once at the first size.
#[cfg(target_arch = "wasm32")]
pub fn first_size() -> (u32, u32) {
    let page = web_sys::window().expect("the player runs in a page");
    let long = |side: Result<wasm_bindgen::JsValue, _>| side.ok().and_then(|n| n.as_f64()).unwrap_or(0.0) as u32;
    (long(page.inner_width()).max(1), long(page.inner_height()).max(1))
}

/// Keeps meshes in blocks that never grow. Bevy grows a block by copying it to a larger one, and a
/// browser frees the old one only when it next collects garbage, which it does not hurry to do: on an
/// iPhone there was more in blocks left behind than in use, until the page was ended for it.
/// Nor are they small: Bevy keeps 4 MB of books for each, whatever its size.
#[cfg(target_arch = "wasm32")]
pub fn lean(app: &mut App) {
    use bevy::render::{RenderApp, mesh::allocator::MeshAllocatorSettings};
    const BLOCK: u64 = 16 << 20;
    let mut settings = MeshAllocatorSettings::default();
    (settings.min_slab_size, settings.max_slab_size) = (BLOCK, BLOCK);
    app.sub_app_mut(RenderApp).insert_resource(settings);
}

/// Before the other plugins, so that the choices are there when they start. A scripted run neither
/// reads nor changes what the person chose.
pub struct GraphicsPlugin {
    pub options: Options,
}

impl Plugin for GraphicsPlugin {
    fn build(&self, app: &mut App) {
        // The sun is the only light with shadows. Bevy keeps 24 MB for those of others all the same.
        app.insert_resource(PointLightShadowMap { size: 16 });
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
        if self.options.film.is_some() {
            app.add_systems(Update, shadows);
            return;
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
    let fingers = crate::touch::fingers();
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
            // The menu's button has the right corner.
            left: if fingers { px(28) } else { auto() },
            right: if fingers { auto() } else { px(16) },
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

#[cfg(test)]
mod tests {
    #[test]
    fn a_window_is_drawn_at_about_as_many_dots_as_a_common_screen_has() {
        let sizes = [
            (1280, 720),
            (1920, 1080),
            (2560, 1440),
            (2880, 1700),
            (3456, 2000),
            (7680, 4320),
        ];
        let drawn = sizes.map(|(w, h)| super::in_time(w as f64 * h as f64));
        assert_eq!(drawn, [100, 100, 75, 67, 50, 50]);
    }
}
