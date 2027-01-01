//! The WorldKit player: a published world, or one just built, streamed around you.

mod arriving;
mod car;
mod cliffs;
mod clusters;
mod day;
mod debug;
mod facade;
#[cfg(not(target_arch = "wasm32"))]
mod film;
mod finish;
#[cfg(not(target_arch = "wasm32"))]
mod folder;
mod geo;
mod graphics;
mod haze;
mod jetpack;
mod look;
mod memory;
mod menu;
mod mips;
mod opening;
mod options;
#[cfg(target_arch = "wasm32")]
mod pace;
mod plan;
mod props;
mod release;
mod rocks;
mod shadow_bounds;
mod shot;
mod stream;
mod street;
mod structures;
mod texture;
mod threads;
mod tile;
mod toast;
mod touch;
mod tour;
mod travel;
mod upload;
mod verge;
mod walker;
mod water;
mod work;

use bevy::{
    asset::LoadState,
    asset::io::{AssetSource, AssetSourceBuilder, AssetSourceId, web::WebAssetPlugin},
    camera::visibility::VisibilitySystems,
    prelude::*,
    render::renderer::RenderAdapterInfo,
    window::{PresentMode, WindowLevel, WindowResolution},
    winit::WinitSettings,
};
use bevy_rapier3d::prelude::*;

use release::{Page, Release};
use stream::{Ground, World_};
use touch::fingers;

fn main() -> AppExit {
    // A page's worker starts the same program, and then only calls `work::browser::work`.
    #[cfg(target_arch = "wasm32")]
    if web_sys::window().is_none() {
        return AppExit::Success;
    }
    #[cfg(target_arch = "wasm32")]
    work::browser::claim_memory();
    let options = match options::Options::read(options::asked()) {
        Ok(o) => o,
        Err(problem) => {
            if cfg!(target_arch = "wasm32") {
                // The page shows what a panic says.
                panic!("{problem}");
            }
            eprintln!("{problem}");
            return AppExit::from_code(2);
        }
    };
    let streets = options.streets;
    let mut app = App::new();
    let mut own = AssetSource::get_default_reader(own_files());
    app.register_asset_source(
        AssetSourceId::Default,
        AssetSourceBuilder::new(move || Box::new(mips::Prepared::models(own()))),
    );
    let plugins = DefaultPlugins
        .set(threads::pools())
        .set(WindowPlugin {
            primary_window: Some(Window {
                title: "WorldKit".into(),
                canvas: Some("#world".into()),
                fit_canvas_to_parent: options.size.is_none(),
                resolution: match options.size {
                    Some(size) => WindowResolution::new(size.x, size.y).with_scale_factor_override(1.0),
                    None => graphics::first_size().into(),
                },
                // The system stops drawing a covered window, so scripted ones stay on top.
                window_level: if options.scripted() {
                    WindowLevel::AlwaysOnTop
                } else {
                    WindowLevel::Normal
                },
                present_mode: if options.scripted() {
                    PresentMode::AutoNoVsync
                } else {
                    PresentMode::AutoVsync
                },
                ..default()
            }),
            ..default()
        })
        .set(WebAssetPlugin {
            silence_startup_warning: true,
        });
    // Web builds ship the avatar and streets without Bevy sidecars, and the
    // world reader has none either. Avoid a 404 before loading the avatar.
    #[cfg(target_arch = "wasm32")]
    let plugins = plugins.set(bevy::asset::AssetPlugin {
        meta_check: bevy::asset::AssetMetaCheck::Never,
        ..default()
    });
    // Some keyboards also advertise as gamepads. Opening them during the
    // unused controller scan triggers macOS's Input Monitoring prompt.
    #[cfg(target_os = "macos")]
    let plugins = plugins.disable::<bevy::gilrs::GilrsPlugin>();
    let plugins = if options.film.is_some() {
        plugins
            .set(WindowPlugin {
                primary_window: None,
                exit_condition: bevy::window::ExitCondition::DontExit,
                ..default()
            })
            .disable::<bevy::winit::WinitPlugin>()
            .set(bevy::render::RenderPlugin {
                synchronous_pipeline_compilation: true,
                ..default()
            })
    } else {
        plugins
    };
    app.add_plugins((
        graphics::GraphicsPlugin {
            options: options.clone(),
        },
        release::WorldSourcePlugin {
            world: options.world.clone(),
        },
        street::StreetSourcePlugin { streets },
        plugins,
        RapierPhysicsPlugin::<NoUserData>::default(),
    ))
    .insert_resource(STEP)
    .insert_resource(geo::Frame::at(default()))
    // Scripted runs keep their pace behind other windows.
    .insert_resource(if options.scripted() {
        WinitSettings::continuous()
    } else {
        WinitSettings::game()
    })
    .insert_resource(options.clone())
    .init_resource::<props::Props>()
    .init_asset::<Release>()
    .init_asset::<Page>()
    .init_asset::<tile::Tile>()
    .init_asset_loader::<release::ReleaseLoader>()
    .init_asset_loader::<release::PageLoader>()
    .register_asset_loader(tile::TileLoader {
        streets,
        #[cfg(not(target_arch = "wasm32"))]
        inspect_camera: options.film.is_some() && options.debug.camera,
    })
    .add_plugins((
        threads::plugin,
        haze::plugin,
        look::plugin,
        day::plugin,
        stream::plugin,
        street::plugin,
        water::plugin,
        texture::plugin,
    ))
    .insert_resource(options.debug.clone())
    .add_systems(PreStartup, |adapter: Res<RenderAdapterInfo>| {
        check_adapter(adapter.device_type, &adapter.name)
    })
    .add_systems(Startup, open)
    .add_systems(
        Update,
        (
            opened,
            props::arrive,
            (structures::select, clusters::select).chain().after(stream::StreamSet),
        ),
    )
    .add_systems(
        PostUpdate,
        structures::admit_rooms
            .after(VisibilitySystems::UpdateFrusta)
            .before(VisibilitySystems::VisibilityPropagate),
    )
    .add_systems(
        PostUpdate,
        structures::occlude.after(VisibilitySystems::CheckVisibility),
    )
    .add_systems(PostUpdate, props::bound.before(VisibilitySystems::CalculateBounds));
    if options.film.is_some() {
        #[cfg(not(target_arch = "wasm32"))]
        if let Err(problem) = film::install(&mut app, &options) {
            eprintln!("--film: {problem}");
            return AppExit::from_code(2);
        }
    } else {
        app.add_plugins((walker::plugin, travel::plugin, car::plugin, menu::plugin, debug::plugin, touch::plugin))
            .add_plugins((toast::plugin, opening::plugin, arriving::plugin))
            .add_systems(Startup, notice)
            .init_resource::<tour::Demo>()
            .add_systems(
                PreUpdate,
                (tour::hand_over, tour::play, tour::steer)
                    .chain()
                    .after(bevy::input::InputSystems),
            )
            .add_systems(Update, (say, shot::take));
    }
    // A page has no exit code, and shows what a panic says.
    #[cfg(target_arch = "wasm32")]
    app.add_plugins((pace::plugin, graphics::lean))
        .add_systems(Last, |mut exits: MessageReader<AppExit>| {
            if exits.read().any(AppExit::is_error) {
                panic!("the browser's console says why");
            }
        })
        .insert_resource(bevy::render::error_handler::RenderErrorHandler(|error, _, _| {
            panic!("this browser refused to draw: {}", error.description)
        }));
    app.run()
}

/// The avatar's files: beside the page, inside the Mac app, or in the repository when run from there.
fn own_files() -> String {
    if cfg!(target_arch = "wasm32") {
        return "assets".into();
    }
    let program = std::env::current_exe().unwrap_or_default();
    let inside = program.with_file_name("../Resources/player");
    if program.to_string_lossy().contains(".app/Contents/MacOS/") {
        return inside.to_string_lossy().into_owned();
    }
    concat!(env!("CARGO_MANIFEST_DIR"), "/assets").into()
}

/// Play can continue after reporting missing content. A film must not publish it.
#[derive(Event)]
struct IncompleteScene;

#[derive(Resource)]
struct Channel(Handle<Release>);

/// Physics runs at its own pace, and what moves is drawn in between.
const STEP: TimestepMode = TimestepMode::Interpolated {
    dt: 1.0 / 60.0,
    time_scale: 1.0,
    substeps: 1,
};

fn open(mut commands: Commands, server: Res<AssetServer>) {
    commands.insert_resource(Channel(server.load("world://channels/v1.json")));
}

/// Starts streaming once the release is known.
fn opened(
    mut commands: Commands,
    channel: Option<Res<Channel>>,
    releases: Res<Assets<Release>>,
    server: Res<AssetServer>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    options: Res<options::Options>,
    mut exit: MessageWriter<AppExit>,
) {
    let Some(channel) = channel else { return };
    if let LoadState::Failed(e) = server.load_state(&channel.0) {
        error!("the world cannot be opened: {e}");
        exit.write(AppExit::error());
        commands.remove_resource::<Channel>();
    }
    let Some(release) = releases.get(&channel.0) else {
        return;
    };
    info!("release {}", release.id);
    let library = finish::Finishes::new(release, &server).and_then(|finishes| {
        let props = props::Props::read(release, &mut meshes, &mut materials, options.debug.unknown, &finishes)?;
        commands.insert_resource(finishes);
        Ok(props)
    });
    match library {
        Ok(props) => {
            commands.insert_resource(props);
            commands.insert_resource(World_(channel.0.clone()));
            if let Err(e) = release::opened(&options.world) {
                warn!("this world will not open without the store: {e}");
            }
        }
        Err(e) => {
            error!("the object library cannot be read: {e}");
            exit.write(AppExit::error());
        }
    }
    commands.remove_resource::<Channel>();
}

#[derive(Component)]
struct Notice;

fn notice(mut commands: Commands) {
    commands.spawn(touch::Clear).with_child((
        Notice,
        Text::default(),
        TextShadow {
            offset: Vec2::splat(1.5),
            color: Color::BLACK,
        },
        TextFont {
            font_size: FontSize::Px(18.0),
            ..default()
        },
        Node {
            position_type: PositionType::Absolute,
            // Clear of the thumbs' controls.
            bottom: px(if fingers() { 212 } else { 28 }),
            left: px(28),
            right: px(28),
            ..default()
        },
    ));
}

/// Which keys do what at the start.
fn on_foot() -> &'static str {
    if fingers() {
        "Drag to look around"
    } else {
        "W A S D  walk     Shift  run     Space / C  fly up / down     F  car     Esc  menu"
    }
}

/// What holds the player. Past the last ground to stand on, a world seen from space goes on, only coarser: one
/// can fly there, so nothing is said, but a car stops.
fn why_held(held: Option<Ground>, driving: bool, whole: bool) -> Option<&'static str> {
    match held? {
        Ground::Coming | Ground::Solid => Some("The ground here is still arriving..."),
        Ground::Failed => Some("This piece of the world could not be fetched. Trying again..."),
        Ground::Unknown if !whole => Some("The map ends here."),
        Ground::Unknown => driving.then_some("The car can't go any farther here. Get out to fly on."),
    }
}

#[test]
fn the_map_ends_only_where_no_land_goes_on() {
    let past = |driving, whole| why_held(Some(Ground::Unknown), driving, whole);
    assert_eq!(past(false, true), None, "flying on over coarser land");
    assert!(past(true, true).is_some_and(|why| why.contains("car")));
    assert_eq!(
        [false, true].map(|driving| past(driving, false)),
        [Some("The map ends here."); 2]
    );
    assert!(why_held(Some(Ground::Failed), false, true).is_some());
}

/// Says why the player is being held, or for a while which keys do what.
fn say(
    mut notice: Single<&mut Text, With<Notice>>,
    walker: Single<&walker::Walker>,
    options: Res<options::Options>,
    demo: Res<tour::Demo>,
    opening: Res<opening::Opening>,
    streaming: Res<stream::Streaming>,
    time: Res<Time>,
    mut shown: Local<(bool, bool, f32)>,
) {
    if !opening.over {
        return;
    }
    let now = (walker.driving, demo.0.is_some());
    if (shown.0, shown.1) != now {
        *shown = (now.0, now.1, 0.0);
    }
    let line = match why_held(walker.held, walker.driving, streaming.whole) {
        _ if options.shot.is_some() => "",
        Some(why) => why,
        None => {
            shown.2 += time.delta_secs();
            match shown.0 {
                _ if shown.2 > 15.0 => "",
                _ if shown.1 => "Touch the screen or a key to take over",
                true if !fingers() => "W A S D  drive     Space  handbrake     F  get out     Esc  menu",
                _ => on_foot(),
            }
        }
    };
    if notice.0 != line {
        notice.0 = line.into();
    }
}

// WebGPU can withhold the GPU model. Reject the adapter type wgpu identifies as software.
fn check_adapter(kind: wgpu_types::DeviceType, name: &str) -> Result {
    if kind == wgpu_types::DeviceType::Cpu {
        return Err(format!("WorldKit requires a GPU. The selected adapter '{name}' uses CPU rendering. Check the graphics driver and GPU access.").into());
    }
    Ok(())
}

#[test]
fn software_rendering_is_refused_by_device_type() {
    use wgpu_types::DeviceType;
    let message = check_adapter(DeviceType::Cpu, "test adapter").unwrap_err().to_string();
    assert!(message.contains("test adapter") && message.contains("GPU"));
    for kind in [
        DeviceType::IntegratedGpu,
        DeviceType::DiscreteGpu,
        DeviceType::VirtualGpu,
        DeviceType::Other,
    ] {
        check_adapter(kind, "test adapter").unwrap();
    }
}
