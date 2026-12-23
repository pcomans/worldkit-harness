//! The WorldKit player: the published world, streamed around you.

mod car;
mod cliffs;
mod geo;
mod graphics;
mod haze;
mod look;
mod menu;
mod mips;
mod options;
#[cfg(target_arch = "wasm32")]
mod pace;
mod props;
mod release;
mod rocks;
mod shot;
mod stream;
mod street;
mod texture;
mod threads;
mod tile;
mod tour;
mod verge;
mod walker;
mod water;
mod work;

use bevy::{
    asset::LoadState,
    asset::io::{AssetSource, AssetSourceBuilder, AssetSourceId, web::WebAssetPlugin},
    camera::visibility::VisibilitySystems,
    prelude::*,
    window::{PresentMode, WindowLevel, WindowResolution},
    winit::WinitSettings,
};
use bevy_rapier3d::prelude::*;

use release::{Page, Release};
use stream::{Ground, World_};

fn main() -> AppExit {
    // A page's worker starts the same program, and then only calls `work::browser::work`.
    #[cfg(target_arch = "wasm32")]
    if web_sys::window().is_none() {
        return AppExit::Success;
    }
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
    let (streets, unknown) = (options.streets.is_some(), options.unknown);
    let mut app = App::new();
    let mut own = AssetSource::get_default_reader(own_files());
    app.register_asset_source(
        AssetSourceId::Default,
        AssetSourceBuilder::new(move || Box::new(mips::Prepared::models(own()))),
    );
    app.add_plugins((
        graphics::GraphicsPlugin {
            options: options.clone(),
        },
        release::WorldSourcePlugin {
            channel: options.channel.clone(),
        },
        street::StreetSourcePlugin {
            folder: options.streets.clone(),
        },
        DefaultPlugins
            .set(threads::pools())
            .set(WindowPlugin {
                primary_window: Some(Window {
                    title: "WorldKit Bevy".into(),
                    canvas: Some("#world".into()),
                    fit_canvas_to_parent: options.size.is_none(),
                    resolution: match options.size {
                        Some(size) => WindowResolution::new(size.x, size.y).with_scale_factor_override(1.0),
                        None => (1600, 900).into(),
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
            }),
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
    .insert_resource(options)
    .init_resource::<props::Props>()
    .init_asset::<Release>()
    .init_asset::<Page>()
    .init_asset::<tile::Tile>()
    .init_asset_loader::<release::ReleaseLoader>()
    .init_asset_loader::<release::PageLoader>()
    .register_asset_loader(tile::TileLoader { streets, unknown })
    .init_asset_loader::<texture::CtexLoader>()
    .add_plugins((
        threads::plugin,
        haze::plugin,
        look::plugin,
        stream::plugin,
        street::plugin,
        water::plugin,
        texture::plugin,
        walker::plugin,
        car::plugin,
        menu::plugin,
    ))
    .add_systems(Startup, (open, notice))
    .add_systems(PreUpdate, tour::play.after(bevy::input::InputSystems))
    .add_systems(Update, (opened, say, shot::take, props::arrive))
    .add_systems(PostUpdate, props::bound.before(VisibilitySystems::CalculateBounds));
    // A page has no exit code, and shows what a panic says.
    #[cfg(target_arch = "wasm32")]
    app.add_plugins(pace::plugin)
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
    concat!(env!("CARGO_MANIFEST_DIR"), "/../game/textures/player").into()
}

#[derive(Resource)]
struct Opening(Handle<Release>);

/// Physics runs at its own pace, and what moves is drawn in between.
const STEP: TimestepMode = TimestepMode::Interpolated {
    dt: 1.0 / 60.0,
    time_scale: 1.0,
    substeps: 1,
};

fn open(mut commands: Commands, server: Res<AssetServer>) {
    commands.insert_resource(Opening(server.load("world://channels/v1.json")));
}

/// Starts streaming once the release is known.
fn opened(
    mut commands: Commands,
    opening: Option<Res<Opening>>,
    releases: Res<Assets<Release>>,
    server: Res<AssetServer>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    options: Res<options::Options>,
    mut exit: MessageWriter<AppExit>,
) {
    let Some(opening) = opening else { return };
    if let LoadState::Failed(e) = server.load_state(&opening.0) {
        error!("the world cannot be opened: {e}");
        exit.write(AppExit::error());
        commands.remove_resource::<Opening>();
    }
    let Some(release) = releases.get(&opening.0) else {
        return;
    };
    info!("release {}", release.id);
    match props::Props::read(release, &mut meshes, &mut materials, options.unknown) {
        Ok(props) => {
            commands.insert_resource(props);
            commands.insert_resource(World_(opening.0.clone()));
            if let Err(e) = release::opened(&options.channel) {
                warn!("this world will not open without the store: {e}");
            }
        }
        Err(e) => {
            error!("the object library cannot be read: {e}");
            exit.write(AppExit::error());
        }
    }
    commands.remove_resource::<Opening>();
}

#[derive(Component)]
struct Notice;

fn notice(mut commands: Commands) {
    commands.spawn((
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
            bottom: px(28),
            left: px(28),
            ..default()
        },
    ));
}

/// Says why the player is being held, or for a while which keys do what.
fn say(
    mut notice: Single<&mut Text, With<Notice>>,
    walker: Single<&walker::Walker>,
    options: Res<options::Options>,
    time: Res<Time>,
    mut shown: Local<(bool, f32)>,
) {
    if shown.0 != walker.driving {
        *shown = (walker.driving, 0.0);
    }
    let line = match walker.held {
        _ if options.shot.is_some() => "",
        Some(Ground::Coming) | Some(Ground::Solid) => "The ground here is still arriving...",
        Some(Ground::Failed) => "This piece of the world could not be fetched. Trying again...",
        Some(Ground::Unknown) => "The map ends here.",
        None => {
            shown.1 += time.delta_secs();
            match shown.0 {
                _ if shown.1 > 15.0 => "",
                true => "W A S D  drive     Space  handbrake     F  get out     Esc  menu",
                false => "W A S D  walk     Shift  run     Space / C  fly up / down     F  car     Esc  menu",
            }
        }
    };
    if notice.0 != line {
        notice.0 = line.into();
    }
}
