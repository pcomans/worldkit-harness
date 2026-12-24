//! Offline rendering. Only a completed readback releases the next frame.
//! The store and its retries run on real time. The scene runs on film time.
mod encoder;
mod inspect;
mod route;

use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};

use bevy::{
    app::ScheduleRunnerPlugin,
    asset::UntypedAssetLoadFailedEvent,
    camera::RenderTarget,
    light::AtmosphereEnvironmentMapLight,
    math::DVec2,
    prelude::*,
    render::{
        render_resource::TextureFormat,
        view::screenshot::{Screenshot, ScreenshotCaptured},
    },
    time::TimeSystems,
};

use crate::{
    geo::Frame,
    look,
    options::Options,
    shot::Scene,
    stream::{Streaming, Viewer},
    street::Undressed,
};
use encoder::Encoder;
pub use inspect::Geometry;
use route::Route;

#[derive(Resource)]
struct Film {
    route: Route,
    encoder: Encoder,
    size: UVec2,
    detail_m: f32,
    target: Handle<Image>,
    index: u32,
    phase: Phase,
    since: Instant,
}

enum Phase {
    Move,
    Settle(u32),
    Readback,
    Finished,
}

const FORMAT: TextureFormat = TextureFormat::Rgba8UnormSrgb;

pub fn install(app: &mut App, options: &Options) -> Result<(), String> {
    let file = options.film.as_ref().unwrap();
    let json = fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
    let route = Route::read(&json, options.fps.unwrap_or(30)).map_err(|e| format!("{file}: {e}"))?;
    let size = options.size.unwrap_or(UVec2::new(1920, 1080));
    let path = Path::new(options.output.as_ref().unwrap());
    let encoder =
        Encoder::start(path, size.x, size.y, route.fps).map_err(|e| format!("ffmpeg for {}: {e}", path.display()))?;
    let target = app
        .world_mut()
        .resource_mut::<Assets<Image>>()
        .add(Image::new_target_texture(size.x, size.y, FORMAT, None));
    let start = route.sample(0);
    app.insert_resource(Frame::at(DVec2::new(start.lon, start.lat)));

    app.world_mut().resource_mut::<Time<Virtual>>().pause();
    info!(
        "film: {} frames at {} fps, {}x{} to {}",
        route.frames,
        route.fps,
        size.x,
        size.y,
        path.display()
    );
    app.insert_resource(Film {
        route,
        encoder,
        size,
        detail_m: options.film_detail_m.unwrap_or_default(),
        target,
        index: 0,
        phase: Phase::Move,
        since: Instant::now(),
    })
    .add_plugins(ScheduleRunnerPlugin::run_loop(Duration::ZERO))
    // Bevy registers required camera components when the render plugins finish.
    .add_systems(Startup, |mut commands: Commands, film: Res<Film>| {
        look::spawn_camera(&mut commands, RenderTarget::Image(film.target.clone().into()));
    })
    .add_systems(First, position.after(TimeSystems))
    .add_systems(PostUpdate, aim.before(TransformSystems::Propagate))
    .add_observer(|_: On<crate::IncompleteScene>, mut exit: MessageWriter<AppExit>| {
        error!("film: stopping because the scene is incomplete");
        exit.write(AppExit::error());
    })
    .add_systems(Last, capture);
    Ok(())
}

fn position(
    mut film: ResMut<Film>,
    frame: Res<Frame>,
    mut viewer: ResMut<Viewer>,
    camera: Single<&Projection, With<Camera3d>>,
    mut clock: ResMut<Time<Virtual>>,
    mut time: ResMut<Time>,
) {
    if !matches!(film.phase, Phase::Move) {
        return;
    }
    let key = film.route.sample(film.index);
    viewer.detail_m = film.detail_m;
    viewer.position = frame.to_scene(DVec2::new(key.lon, key.lat), key.height);
    if let Projection::Perspective(lens) = *camera {
        viewer.sharpness = film.size.y as f32 / (2. * (lens.fov / 2.).tan());
    }
    // Round the absolute timestamp once, avoiding accumulated nanosecond drift.
    clock.advance_to(Duration::from_secs_f64(film.index as f64 / film.route.fps as f64));
    *time = clock.as_generic();
    film.phase = Phase::Settle(0);
    film.since = Instant::now();
}

fn capture(
    mut commands: Commands,
    mut film: ResMut<Film>,
    streaming: Res<Streaming>,
    scene: Scene,
    inspector: inspect::Inspector,
    sky: Query<(), With<AtmosphereEnvironmentMapLight>>,
    mut camera: Single<&mut Camera, With<Camera3d>>,
    undressed: Query<(), With<Undressed>>,
    mut failures: MessageReader<UntypedAssetLoadFailedEvent>,
    mut exit: MessageWriter<AppExit>,
) {
    if matches!(film.phase, Phase::Finished) {
        return;
    }
    if let Some(failure) = failures.read().next() {
        error!("film frame {}: {} failed: {}", film.index, failure.path, failure.error);
        exit.write(AppExit::error());
        return;
    }
    if film.since.elapsed() > Duration::from_secs(180) {
        error!(
            "film frame {} timed out with {} missing tiles, {} pending trees, readback: {}",
            film.index,
            streaming.missing(),
            scene.props.coming(),
            matches!(film.phase, Phase::Readback)
        );
        exit.write(AppExit::error());
        return;
    }
    let Phase::Settle(quiet) = film.phase else { return };
    let lighting_ready = sky_ready(film.index, !sky.is_empty());
    let loading = !streaming.settled() || !undressed.is_empty() || scene.arriving();
    // Let the sky get its light first. On a large initial cut, keep streaming
    // without drawing partial worlds. Warm up the full view before recording.
    if film.index == 0 && film.detail_m > 0.0 {
        let active = !lighting_ready || !loading;
        if active != camera.is_active {
            info!(
                "film: initial view active {active}, {} tiles loaded",
                streaming.loaded()
            );
            camera.is_active = active;
        }
    }
    if !lighting_ready || loading {
        film.phase = Phase::Settle(0);
        return;
    }
    if !streaming.has_view() {
        error!("film frame {}: no world tiles within reach of the camera", film.index);
        exit.write(AppExit::error());
        return;
    }
    // Allow the first view to warm up and new entities to reach the render world.
    if quiet < if film.index == 0 { 12 } else { 2 } {
        film.phase = Phase::Settle(quiet + 1);
        return;
    }
    inspector.report(&film);
    if film.index.is_multiple_of(film.route.fps) {
        info!(
            "film: frame {} detail radius {} m, {} finest tiles drawn",
            film.index, film.detail_m, streaming.finest_drawn
        );
    }
    film.phase = Phase::Readback;
    commands.spawn(Screenshot::image(film.target.clone())).observe(encode);
}

fn encode(frame: On<ScreenshotCaptured>, mut film: ResMut<Film>, mut exit: MessageWriter<AppExit>) {
    let image = &frame.image;
    let Some(bytes) = image.data.as_deref().filter(|b| {
        image.texture_descriptor.format == FORMAT
            && image.size() == film.size
            && b.len() == film.size.x as usize * film.size.y as usize * 4
    }) else {
        error!(
            "film frame {}: unexpected readback {:?}",
            film.index, image.texture_descriptor
        );
        exit.write(AppExit::error());
        return;
    };
    if let Err(e) = film.encoder.write(bytes) {
        error!("film frame {}: ffmpeg: {e}", film.index);
        exit.write(AppExit::error());
        return;
    }
    film.index += 1;
    if film.index == film.route.frames {
        film.phase = Phase::Finished;
        match film.encoder.finish() {
            Ok(()) => {
                info!("film: wrote {} frames", film.index);
                exit.write(AppExit::Success);
            }
            Err(e) => {
                error!("film: could not finish MP4: {e}");
                exit.write(AppExit::error());
            }
        }
    } else {
        film.phase = Phase::Move;
        if film.index.is_multiple_of(film.route.fps) {
            info!("film: {}/{} frames", film.index, film.route.frames);
        }
    }
}

// Streaming can change the origin on this very frame.
fn aim(film: Res<Film>, frame: Res<Frame>, viewer: Res<Viewer>, mut camera: Single<&mut Transform, With<Camera3d>>) {
    if matches!(film.phase, Phase::Settle(0)) {
        camera.translation = viewer.position;
        camera.rotation = rotation(&frame, &film.route.sample(film.index));
    }
}

fn rotation(frame: &Frame, key: &route::Key) -> Quat {
    frame.orientation(DVec2::new(key.lon, key.lat))
        * Quat::from_rotation_y(-key.heading.to_radians() as f32)
        * Quat::from_rotation_x(key.pitch.to_radians() as f32)
}

#[test]
fn north_is_local_to_the_lens_even_far_from_the_scene_origin() {
    let frame = Frame::at(DVec2::new(1., 80.));
    let route = Route::read(
        r#"[
        {"seconds":0,"lat":80,"lon":1.1,"height":80,"heading":0,"pitch":0},
        {"seconds":1,"lat":80,"lon":1.2,"height":80,"heading":0,"pitch":0}
    ]"#,
        30,
    )
    .unwrap();
    let key = route.sample(0);
    let at = DVec2::new(key.lon, key.lat);
    let north = (frame.to_scene(at + DVec2::Y * 0.001, key.height) - frame.to_scene(at, key.height)).normalize();
    assert!((rotation(&frame, &key) * Vec3::NEG_Z - north).length() < 0.00002);
}

#[test]
fn the_first_frame_waits_for_sky_light_to_stop_changing() {
    assert!(!sky_ready(0, true));
    assert!(sky_ready(0, false));
}
fn sky_ready(index: u32, updating: bool) -> bool {
    index != 0 || !updating
}
