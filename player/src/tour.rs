//! `--tour <folder>`: plays the game through its real keys and reports, stage by stage,
//! how smoothly it ran and where the person ended up. Leaves a picture of each stage.
//!
//! The demo in the Debug menu plays and reports the same way, from place to place until somebody
//! takes over. The tour keeps to straight lines, so that two runs compare; the demo looks where it goes.

use bevy::{
    input::{
        keyboard::KeyboardInput,
        touch::{TouchInput, TouchPhase},
    },
    math::DVec2,
    prelude::*,
    render::view::screenshot::{Screenshot, save_to_disk},
};
use bevy_rapier3d::prelude::{
    Collider, KinematicCharacterControllerOutput, QueryFilter, ReadRapierContext, ShapeCastOptions, Velocity,
};

use crate::{
    car::{Car, Lean},
    geo::Frame,
    options::{Listed, Options, Place},
    stream::Streaming,
    travel::Travel,
    walker::{GoTo, Look, Walker},
};

/// How many places the demo has been to, while it plays. It goes round the list of them.
#[derive(Resource, Default)]
pub struct Demo(pub Option<usize>);

struct Stage {
    name: &'static str,
    seconds: f32,
    keys: &'static [KeyCode],
    /// None turns back to the place it all began.
    turn_deg: Option<f32>,
    pitch_deg: f32,
}

const fn stage(name: &'static str, seconds: f32, keys: &'static [KeyCode], turn_deg: f32, pitch_deg: f32) -> Stage {
    Stage {
        name,
        seconds,
        keys,
        turn_deg: Some(turn_deg),
        pitch_deg,
    }
}

/// The drive ends wherever the road led, and the view is best where the place is.
const fn back(name: &'static str, seconds: f32, keys: &'static [KeyCode], pitch_deg: f32) -> Stage {
    Stage {
        name,
        seconds,
        keys,
        turn_deg: None,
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
const DEMO: &[Stage] = &[
    stage("walk", 6.0, &[KeyW], 0.0, -5.0),
    stage("run", 8.0, &[KeyW, ShiftLeft], 0.0, -5.0),
    stage("get in the car", 2.0, &[KeyF], 0.0, -8.0),
    stage("drive", 25.0, &[KeyW], 0.0, -8.0),
    stage("brake", 2.0, &[Space], 0.0, -8.0),
    stage("get out", 1.5, &[KeyF], 0.0, -8.0),
    stage("rise", 4.0, &[Space], 0.0, -15.0),
    back("fly", 12.0, &[KeyW], -4.0),
    stage("come down", 8.0, &[KeyC], 0.0, -20.0),
];
/// Frames right after a picture or a turn are not counted.
const SKIP_S: f32 = 0.5;

#[derive(Default)]
pub struct Progress {
    /// The place this is the demo's round at.
    round: Option<usize>,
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
    (mut demo, mut go, travel): (ResMut<Demo>, ResMut<GoTo>, Res<Travel>),
) {
    let stages = match (&options.tour, demo.0) {
        (Some(_), _) => STAGES,
        (None, Some(round)) => {
            if run.round != demo.0 {
                keys.release_all();
                *run = Progress {
                    round: demo.0,
                    ..default()
                };
                // Another world need not hold the places listed: there it plays on where it is.
                go.0 = options.places_here.then(|| place_of(round, &options.places)).flatten();
                return;
            }
            DEMO
        }
        (None, None) => {
            run.round = None;
            return;
        }
    };
    let (walker, at, output) = *walker;
    let now = time.elapsed_secs();
    let Some(stage) = stages.get(run.next) else {
        if let Some(round) = demo.0 {
            demo.0 = Some(round + 1);
            return;
        }
        // One last frame lets the final picture reach the disk.
        if run.since.is_some_and(|s| now - s > 2.0) {
            exit.write(AppExit::Success);
        }
        return;
    };
    let Some(since) = run.since else {
        if go.0.is_none() && !travel.on() && walker.held.is_none() && streaming.settled() {
            info!("tour: on the ground after {now:.1} s");
            begin(&mut run, now, at.translation.y, frame.to_earth(at.translation).0);
        } else if now > 90.0 && options.tour.is_some() {
            error!("tour: never reached the ground");
            exit.write(AppExit::error());
        }
        return;
    };
    let dt = time.delta_secs();
    let elapsed = now - since;
    if !std::mem::replace(&mut run.turned, true) {
        let place = demo.0.and_then(|round| place_of(round, &options.places));
        match (stage.turn_deg, place) {
            (Some(turn), _) => look.yaw -= turn.to_radians(),
            (None, Some(place)) => {
                let way = frame.to_scene(place.lonlat, 0.0) - at.translation;
                look.yaw = (-way.x).atan2(-way.z);
            }
            (None, None) => {}
        }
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
    if let Some(folder) = &options.tour {
        let picture = format!("{folder}/{:02}-{}.png", run.next, stage.name.replace(' ', "-"));
        commands
            .spawn(Screenshot::primary_window())
            .observe(save_to_disk(picture));
    }
    keys.release_all();
    let next = run.next + 1;
    *run = Progress {
        next,
        round: run.round,
        ..default()
    };
    begin(&mut run, now, at.translation.y, frame.to_earth(at.translation).0);
}

/// The demo stays among the places listed with the first.
fn place_of(round: usize, places: &[Listed]) -> Option<Place> {
    let with_first = places.iter().take_while(|listed| listed.group == places[0].group);
    places.get(round % with_first.count().max(1)).map(|listed| listed.place)
}

#[test]
fn the_demo_stays_among_the_places_under_the_first_heading() {
    let places = crate::options::named("[Town]\nMill: 10,20\nPier: 11,21\n[Far]\nPeak: 30,40").unwrap();
    let round = |n| place_of(n, &places);
    assert_eq!((round(1), round(2)), (Some(places[1].place), Some(places[0].place)));
    assert_eq!(place_of(0, &[]), None);
}

fn begin(run: &mut Progress, now: f32, height: f32, from: DVec2) {
    run.since = Some(now);
    run.from = from;
    run.lowest = height;
}

/// Whoever touches the screen or a key gets the controls.
pub fn hand_over(
    mut demo: ResMut<Demo>,
    mut keys: ResMut<ButtonInput<KeyCode>>,
    mut lean: ResMut<Lean>,
    mut typed: MessageReader<KeyboardInput>,
    mut touched: MessageReader<TouchInput>,
) {
    let typed: Vec<_> = typed.read().filter(|k| k.state.is_pressed() && !k.repeat).collect();
    let fingers = touched.read().filter(|t| t.phase == TouchPhase::Started).count();
    if demo.0.is_none() || typed.is_empty() && fingers == 0 {
        return;
    }
    demo.0 = None;
    lean.0 = None;
    keys.release_all();
    for key in typed {
        keys.press(key.key_code);
    }
}

/// How far the demo looks for its way: on foot, at the wheel and in the air.
const SIGHT: [f32; 3] = [12.0, 35.0, 70.0];

/// Where to turn, in radians to the left, and how far it is clear straight on. `clear` says how much
/// of what is in sight is clear that way, 0 to 1.
fn open_way(clear: impl Fn(f32) -> f32) -> (f32, f32) {
    let ahead = clear(0.0);
    let mut best = (0.0, ahead);
    for turn in [0.2f32, 0.4, 0.7, 1.1, 1.6] {
        for turn in [turn, -turn] {
            // Straight on is better, unless there is more room aside.
            let worth = clear(turn) - 0.25 * turn.abs();
            if worth > best.1 {
                best = (turn, worth);
            }
        }
    }
    (best.0, ahead)
}

/// Turns the demo toward open space, and backs its car away from what it ran into.
pub fn steer(
    demo: Res<Demo>,
    mut keys: ResMut<ButtonInput<KeyCode>>,
    mut look: ResMut<Look>,
    mut lean: ResMut<Lean>,
    time: Res<Time>,
    context: ReadRapierContext,
    walker: Single<(Entity, &Walker, &Transform)>,
    car: Option<Single<(Entity, &Transform, &Velocity), With<Car>>>,
    // Seconds without getting anywhere, or below zero the seconds left to back up.
    mut stuck: Local<f32>,
) {
    if demo.0.is_none() {
        return;
    }
    lean.0 = None;
    let (person, walker, at) = *walker;
    let Ok(rapier) = context.single() else { return };
    if walker.held.is_some() || !keys.pressed(KeyW) {
        *stuck = 0.0;
        return;
    }
    let mut filter = QueryFilter::default().exclude_collider(person);
    let look_out = |from: Vec3, facing: Quat, sight: f32, size: f32, filter: QueryFilter| {
        open_way(|turn| {
            let way = facing * Quat::from_rotation_y(turn) * Vec3::NEG_Z * sight;
            let options = ShapeCastOptions {
                max_time_of_impact: 1.0,
                ..default()
            };
            rapier
                .cast_shape(from, Quat::IDENTITY, way, &Collider::ball(size), options, filter)
                // A slope is no wall.
                .filter(|(_, hit)| hit.details.is_none_or(|d| d.normal1.y.abs() < 0.7))
                .map_or(1.0, |(_, hit)| hit.time_of_impact)
        })
    };
    let dt = time.delta_secs();
    let Some((car, place, velocity)) = car.filter(|_| walker.driving).map(Single::into_inner) else {
        let sight = SIGHT[if walker.velocity.length() > 10.0 { 2 } else { 0 }];
        let (turn, _) = look_out(at.translation, Quat::from_rotation_y(look.yaw), sight, 0.4, filter);
        look.yaw += turn.clamp(-1.5 * dt, 1.5 * dt);
        return;
    };
    filter = filter.exclude_rigid_body(car);
    let from = place.translation + place.rotation * Vec3::Y * 0.7;
    let (turn, ahead) = look_out(from, place.rotation, SIGHT[1], 0.9, filter);
    let speed = velocity.linear.dot(place.rotation * Vec3::NEG_Z);
    *stuck = if *stuck < 0.0 {
        (*stuck + dt).min(0.0)
    } else if speed.abs() > 0.7 {
        0.0
    } else {
        *stuck + dt
    };
    if *stuck > 1.5 {
        *stuck = -2.0;
    }
    if *stuck < 0.0 {
        // Backwards, the nose swings the other way.
        lean.0 = Some(if turn < 0.0 { 1.0 } else { -1.0 });
        keys.release(KeyW);
        keys.press(KeyS);
        return;
    }
    keys.release(KeyS);
    lean.0 = Some((turn * 1.5).clamp(-1.0, 1.0));
    if speed > (ahead * 16.0).max(5.0) {
        keys.release(KeyW);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_demo_goes_straight_on_until_there_is_more_room_aside() {
        assert_eq!(open_way(|_| 1.0), (0.0, 1.0), "an open field");
        let wall_on_the_right = |turn: f32| if turn < 0.3 { 0.2 } else { 1.0 };
        assert_eq!(open_way(wall_on_the_right), (0.4, 0.2));
        let wall_on_the_left = |turn: f32| if turn > -0.3 { 0.2 } else { 1.0 };
        assert_eq!(open_way(wall_on_the_left), (-0.4, 0.2));
        assert_eq!(
            open_way(|turn| 0.5 + 0.01 * turn).0,
            0.0,
            "hardly better is no reason to turn"
        );
    }

    #[test]
    fn the_demo_ends_when_somebody_takes_over_and_their_key_counts() {
        let mut app = App::new();
        app.add_message::<KeyboardInput>()
            .add_message::<TouchInput>()
            .init_resource::<ButtonInput<KeyCode>>()
            .insert_resource(Demo(Some(2)))
            .insert_resource(Lean(Some(0.4)))
            .add_systems(Update, hand_over);
        app.world_mut().resource_mut::<ButtonInput<KeyCode>>().press(KeyW);
        app.update();
        assert_eq!(app.world().resource::<Demo>().0, Some(2), "nobody touched anything");
        let window = app.world_mut().spawn_empty().id();
        app.world_mut().write_message(KeyboardInput {
            key_code: KeyA,
            logical_key: bevy::input::keyboard::Key::Character("a".into()),
            state: bevy::input::ButtonState::Pressed,
            text: None,
            repeat: false,
            window,
        });
        app.update();
        assert_eq!(app.world().resource::<Demo>().0, None);
        let keys = app.world().resource::<ButtonInput<KeyCode>>();
        assert!(keys.pressed(KeyA) && !keys.pressed(KeyW));
        assert_eq!(app.world().resource::<Lean>().0, None, "the wheels obey the keys again");
    }
}
