//! `--tour <folder>`: plays the game through its real keys and reports, stage by stage,
//! how smoothly it ran and where the person ended up. Leaves a picture of each stage.

use bevy::{
    math::DVec2,
    prelude::*,
    render::view::screenshot::{Screenshot, save_to_disk},
};
use bevy_rapier3d::prelude::KinematicCharacterControllerOutput;

use crate::{
    geo::Frame,
    options::Options,
    stream::Streaming,
    walker::{Look, Walker},
};

struct Stage {
    name: &'static str,
    seconds: f32,
    keys: &'static [KeyCode],
    turn_deg: f32,
    pitch_deg: f32,
}

const fn stage(name: &'static str, seconds: f32, keys: &'static [KeyCode], turn_deg: f32, pitch_deg: f32) -> Stage {
    Stage {
        name,
        seconds,
        keys,
        turn_deg,
        pitch_deg,
    }
}

use KeyCode::{KeyA, KeyC, KeyF, KeyS, KeyW, ShiftLeft, Space};
const STAGES: &[Stage] = &[
    stage("stand", 3.0, &[], 0.0, -5.0),
    stage("walk", 5.0, &[KeyW], 0.0, -5.0),
    stage("run", 4.0, &[KeyW, ShiftLeft], 0.0, -5.0),
    // Whatever is in the way of a straight line must stop it, and let go again.
    stage("run at the walls", 5.0, &[KeyW, ShiftLeft], 90.0, -5.0),
    stage("run away again", 3.0, &[KeyW, ShiftLeft], 180.0, -5.0),
    stage("get in the car", 2.0, &[KeyF], 180.0, -8.0),
    stage("drive", 7.0, &[KeyW], 0.0, 0.0),
    stage("turn", 3.0, &[KeyW, KeyA], 0.0, 0.0),
    stage("brake", 3.0, &[KeyS], 0.0, 0.0),
    stage("get out", 1.5, &[KeyF], 0.0, 0.0),
    stage("rise", 5.0, &[Space], 0.0, -15.0),
    stage("fly", 8.0, &[KeyW], 90.0, -3.0),
    stage("fly back", 8.0, &[KeyW], 180.0, 0.0),
    stage("come down", 10.0, &[KeyC], 0.0, -30.0),
];
/// Frames right after a picture or a turn are not counted.
const SKIP_S: f32 = 0.5;

#[derive(Default)]
pub struct Progress {
    next: usize,
    /// When the stage began.
    since: Option<f32>,
    turned: bool,
    /// A place on the Earth, because the scene's origin moves.
    from: DVec2,
    frames: Vec<f32>,
    held_s: f32,
    missing: usize,
    lowest: f32,
}

pub fn play(
    mut commands: Commands,
    options: Res<Options>,
    time: Res<Time<Real>>,
    mut keys: ResMut<ButtonInput<KeyCode>>,
    mut look: ResMut<Look>,
    streaming: Res<Streaming>,
    frame: Res<Frame>,
    walker: Single<(&Walker, &Transform, Option<&KinematicCharacterControllerOutput>)>,
    mut run: Local<Progress>,
    mut exit: MessageWriter<AppExit>,
) {
    let Some(folder) = &options.tour else { return };
    let (walker, at, output) = *walker;
    let now = time.elapsed_secs();
    let Some(stage) = STAGES.get(run.next) else {
        // One last frame lets the final picture reach the disk.
        if run.since.is_some_and(|s| now - s > 2.0) {
            exit.write(AppExit::Success);
        }
        return;
    };
    let Some(since) = run.since else {
        if walker.held.is_none() && streaming.settled() {
            info!("tour: on the ground after {now:.1} s");
            begin(&mut run, now, at.translation.y, frame.to_earth(at.translation).0);
        } else if now > 90.0 {
            error!("tour: never reached the ground");
            exit.write(AppExit::error());
        }
        return;
    };
    let dt = time.delta_secs();
    let elapsed = now - since;
    if !std::mem::replace(&mut run.turned, true) {
        look.yaw -= stage.turn_deg.to_radians();
        look.pitch = stage.pitch_deg.to_radians();
        keys.release_all();
    }
    for key in stage.keys {
        keys.press(*key);
    }
    if elapsed > SKIP_S {
        run.frames.push(dt * 1000.0);
    }
    run.held_s += if walker.held.is_some() { dt } else { 0.0 };
    run.missing = run.missing.max(streaming.missing());
    run.lowest = run.lowest.min(at.translation.y);
    if elapsed < stage.seconds {
        return;
    }
    run.frames.sort_by(f32::total_cmp);
    let part = |share: f32| {
        run.frames
            .get(((run.frames.len() as f32 * share) as usize).min(run.frames.len().saturating_sub(1)))
            .copied()
            .unwrap_or(0.0)
    };
    info!(
        "tour: {:<17} {:4} frames  median {:5.1} ms  95% {:5.1}  99% {:5.1}  worst {:6.1} | moved {:6.0} m, height {:6.1} (lowest {:6.1}), {}, held {:.1} s, {} missing at worst, {} tiles",
        stage.name,
        run.frames.len(),
        part(0.5),
        part(0.95),
        part(0.99),
        part(1.0),
        (at.translation - frame.to_scene(run.from, 0.0)).xz().length(),
        at.translation.y,
        run.lowest,
        if output.is_some_and(|o| o.grounded) {
            "on the ground"
        } else {
            "in the air"
        },
        run.held_s,
        run.missing,
        streaming.loaded(),
    );
    let picture = format!("{folder}/{:02}-{}.png", run.next, stage.name.replace(' ', "-"));
    commands
        .spawn(Screenshot::primary_window())
        .observe(save_to_disk(picture));
    keys.release_all();
    let next = run.next + 1;
    *run = Progress { next, ..default() };
    begin(&mut run, now, at.translation.y, frame.to_earth(at.translation).0);
}

fn begin(run: &mut Progress, now: f32, height: f32, from: DVec2) {
    run.since = Some(now);
    run.from = from;
    run.lowest = height;
}
