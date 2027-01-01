//! The person: walking, running, the jetpack, and the camera behind them.

use std::f32::consts::{PI, TAU};

use bevy::{
    animation::{AnimationTargetId, animated_field, animation_curves::AnimationCurve},
    input::mouse::AccumulatedMouseMotion,
    prelude::*,
    window::{CursorGrabMode, CursorOptions, PrimaryWindow},
};
use bevy_rapier3d::prelude::*;

use crate::{
    car::Car,
    debug::Debug,
    geo::Frame,
    graphics::Graphics,
    jetpack::{self, Flight},
    look,
    menu::Screen,
    opening::Opening,
    options::{Options, Place},
    release::{Page, Release},
    stream::{Carried, Ground, StreamSet, Streaming, Viewer, World_},
    travel,
};

pub const HALF_HEIGHT: f32 = 0.9;
const RADIUS: f32 = 0.3;
const WALK: f32 = 4.0;
const RUN: f32 = 7.0;
/// The jetpack, m/s, unless the Debug menu says otherwise.
pub const JET: f32 = 30.0;
/// So far over the ground one stays where nothing is built to land on.
const HOVER_M: f32 = 30.0;
const GRAVITY: f32 = 14.0;

/// Where the menu wants the person next.
#[derive(Resource, Default)]
pub struct GoTo(pub Option<Place>);

pub fn plugin(app: &mut App) {
    app.add_plugins(jetpack::plugin)
        .init_resource::<Look>()
        .init_resource::<GoTo>()
        .add_systems(Startup, spawn)
        .add_systems(
            Update,
            (
                enter,
                dress,
                (turn, walk)
                    .chain()
                    .run_if(in_state(Screen::Playing))
                    .run_if(not(travel::under_way)),
                animate,
                ApplyDeferred,
            )
                .chain()
                .before(StreamSet),
        )
        // Physics moves the person after Update. A camera placed before that trails by a frame's
        // travel, and the person shakes against it as frame times vary.
        .add_systems(
            PostUpdate,
            follow
                .run_if(not(travel::under_way))
                .after(PhysicsSet::Writeback)
                .before(TransformSystems::Propagate),
        );
}

#[derive(Component)]
pub struct Walker {
    pub velocity: Vec3,
    pub driving: bool,
    flying: bool,
    entered: bool,
    /// Waiting for ground to arrive before gravity applies.
    pub held: Option<Ground>,
    /// To be put on the ground, at whatever height that is found.
    landing: bool,
}

#[derive(Resource, Default)]
pub struct Look {
    pub yaw: f32,
    pub pitch: f32,
    /// A fixed view for screenshots: no person in it.
    fixed: bool,
    /// The camera is against the person's back: do not draw the inside of their head.
    close: bool,
    /// Seconds since the person last turned the view.
    pub idle_s: f32,
}

impl Look {
    /// Turns the view by so many radians to the right and down.
    pub fn drag(&mut self, by: Vec2) {
        self.idle_s = 0.0;
        self.yaw -= by.x;
        self.pitch = (self.pitch - by.y).clamp(-1.5, 1.5);
    }
}

#[derive(Component)]
pub(crate) struct Body;

/// Held for good: asking for a file nobody holds loads it again, and replaces what came from it.
#[derive(Resource)]
struct Avatar(Handle<Gltf>);

fn spawn(mut commands: Commands, server: Res<AssetServer>) {
    commands.insert_resource(Avatar(server.load("avatar.glb")));
    look::spawn_camera(&mut commands, Carried);
    commands
        .spawn((
            Walker {
                velocity: Vec3::ZERO,
                driving: false,
                flying: false,
                entered: false,
                held: Some(Ground::Coming),
                landing: false,
            },
            Carried,
            Transform::default(),
            Visibility::default(),
            Collider::capsule_y(HALF_HEIGHT - RADIUS, RADIUS),
            KinematicCharacterController {
                offset: CharacterLength::Absolute(0.02),
                autostep: Some(CharacterAutostep {
                    max_height: CharacterLength::Absolute(0.35),
                    min_width: CharacterLength::Absolute(0.2),
                    include_dynamic_bodies: false,
                }),
                snap_to_ground: Some(CharacterLength::Absolute(0.3)),
                max_slope_climb_angle: 50f32.to_radians(),
                ..default()
            },
        ))
        .with_child((
            Body,
            Flight::default(),
            Transform::from_xyz(0.0, -HALF_HEIGHT, 0.0),
            Visibility::default(),
        ));
}

/// Goes to the place asked for once the release says where the world begins.
/// Takes the person somewhere: to the start once the world is open, and wherever the menu says after that.
pub fn enter(
    world: Option<Res<World_>>,
    releases: Res<Assets<Release>>,
    options: Res<Options>,
    mut go: ResMut<GoTo>,
    mut frame: ResMut<Frame>,
    mut look: ResMut<Look>,
    walker: Single<(Entity, &mut Walker, &mut Transform)>,
    mut body: Single<&mut Transform, (With<Body>, Without<Walker>)>,
    mut commands: Commands,
) {
    let (person, mut walker, mut transform) = walker.into_inner();
    let Some(release) = world.and_then(|w| releases.get(&w.0)) else {
        return;
    };
    let place = if walker.entered {
        let Some(place) = go.0.take() else { return };
        place
    } else {
        let place = options.start(release);
        *frame = Frame::at(place.lonlat);
        place
    };
    if std::mem::take(&mut walker.driving) {
        commands.entity(person).remove::<ColliderDisabled>();
    }
    walker.velocity = Vec3::ZERO;
    walker.flying = false;
    walker.landing = place.height.is_none();
    look.yaw = -place.heading_deg.to_radians();
    look.pitch = place.pitch_deg.to_radians();
    // The avatar faces +Z, the camera -Z.
    body.rotation = Quat::from_rotation_y(look.yaw + PI);
    look.fixed = options.shot.is_some() && options.at.is_some_and(|p| p.height.is_some());
    // Without a height, wait high up and come down on whatever is there.
    transform.translation = frame.to_scene(place.lonlat, place.height.unwrap_or(400.0) as f64)
        + Vec3::Y * if look.fixed { 0.0 } else { HALF_HEIGHT };
    walker.entered = true;
    walker.held = Some(Ground::Coming);
}

fn turn(
    motion: Res<AccumulatedMouseMotion>,
    buttons: Res<ButtonInput<MouseButton>>,
    mut cursor: Single<&mut CursorOptions>,
    mut look: ResMut<Look>,
    opening: Res<Opening>,
    time: Res<Time>,
) {
    look.idle_s += time.delta_secs();
    if opening.over && buttons.just_pressed(MouseButton::Left) {
        cursor.grab_mode = CursorGrabMode::Locked;
        cursor.visible = false;
    }
    if cursor.grab_mode == CursorGrabMode::Locked && motion.delta != Vec2::ZERO {
        look.drag(motion.delta * 0.0025);
    }
}

pub fn walk(
    time: Res<Time>,
    keys: Res<ButtonInput<KeyCode>>,
    viewer: Res<Viewer>,
    look: Res<Look>,
    debug: Res<Debug>,
    frame: Res<Frame>,
    streaming: Res<Streaming>,
    pages: Res<Assets<Page>>,
    context: ReadRapierContext,
    walker: Single<(
        Entity,
        &mut Walker,
        &mut Transform,
        &mut KinematicCharacterController,
        Option<&KinematicCharacterControllerOutput>,
    )>,
) {
    let (entity, mut walker, mut transform, mut controller, output) = walker.into_inner();
    if !walker.entered || look.fixed {
        return;
    }
    if walker.driving {
        walker.flying = false;
        controller.translation = None;
        return;
    }
    let dt = time.delta_secs().min(0.05);
    let axis = |plus, minus| keys.pressed(plus) as i32 as f32 - keys.pressed(minus) as i32 as f32;
    let ahead = Quat::from_rotation_y(look.yaw);
    let input = Vec3::new(
        axis(KeyCode::KeyD, KeyCode::KeyA),
        0.0,
        axis(KeyCode::KeyS, KeyCode::KeyW),
    )
    .normalize_or_zero();
    let grounded = output.is_some_and(|o| o.grounded);
    // What the last move really achieved: a wall takes the speed that ran into it.
    if let Some(o) = output
        && o.desired_translation.length_squared() > 1e-8
    {
        let share = o.effective_translation.dot(o.desired_translation) / o.desired_translation.length_squared();
        if share < 0.5 && walker.velocity.length() > RUN {
            walker.velocity *= share.max(0.0);
        }
    }

    // Never fall through ground that has not arrived. In the open air there is nothing to wait for.
    let below = streaming.ground(frame.to_earth(transform.translation).0, &pages);
    let rapier = context.single().ok();
    let only_solids = QueryFilter::default().exclude_collider(entity);
    let floor = |from: Vec3| {
        rapier
            .as_ref()
            .and_then(|r| r.cast_ray(from, -Vec3::Y, 1e7, true, only_solids))
            .map(|(_, d)| from.y - d)
    };
    if walker.held.is_some() {
        if below == Ground::Solid
            // Someone who stood here already stays under what is overhead.
            && let Some(y) = (!walker.landing)
                .then(|| floor(transform.translation + Vec3::Y * HALF_HEIGHT))
                .flatten()
                .or_else(|| floor(transform.translation + Vec3::Y * 2000.0))
        {
            if std::mem::take(&mut walker.landing) || transform.translation.y < y + HALF_HEIGHT {
                transform.translation.y = y + HALF_HEIGHT + 0.05;
            }
            walker.held = None;
        } else {
            walker.held = Some(below);
            if below != Ground::Unknown {
                controller.translation = None;
                return;
            }
            // Nothing to come down on here, and flying on must not end in a drop.
            walker.landing = false;
        }
    }

    // Space takes off. Flight ends only by coming down onto something, so brushing a roof
    // or a ledge does not end it.
    let up = axis(KeyCode::Space, KeyCode::KeyC);
    let aim = ahead * Quat::from_rotation_x(look.pitch) * input + Vec3::Y * up;
    walker.flying = up > 0.0 || walker.flying && !(grounded && aim.y < -0.3);
    // A great speed is shed as quickly as a small one, in the air and after coming down.
    let brake = walker.velocity.length() * 1.5;
    let (target, rate) = if walker.flying {
        (aim.clamp_length_max(1.0) * debug.flight, brake.max(debug.flight * 1.5))
    } else {
        let speed = if keys.pressed(KeyCode::ShiftLeft) { RUN } else { WALK };
        (ahead * input * speed + Vec3::Y * walker.velocity.y, brake.max(60.0))
    };
    let mut velocity = walker.velocity.move_towards(target, rate * dt);
    if !walker.flying {
        velocity.y = if grounded {
            -1.0
        } else {
            (walker.velocity.y - GRAVITY * dt).max(-55.0)
        };
    }

    // Missing ground stops a descent, not the flight over it.
    let next = transform.translation + velocity * 0.5;
    if matches!(
        streaming.ground(frame.to_earth(next).0, &pages),
        Ground::Coming | Ground::Failed
    ) && transform.translation.y < viewer.floor + 150.0
    {
        velocity = Vec3::new(0.0, velocity.y.max(0.0), 0.0);
        walker.held = Some(Ground::Coming);
    }
    let under = viewer.floor + HOVER_M - transform.translation.y;
    let mut lift = 0.0;
    if below == Ground::Unknown && under > 0.0 {
        // Hover, also where what is drawn rises.
        velocity.y = velocity.y.max(0.0);
        lift = under * 4.0;
    }
    walker.velocity = velocity;
    controller.snap_to_ground = (!walker.flying).then_some(CharacterLength::Absolute(0.3));
    controller.translation = Some((velocity + Vec3::Y * lift) * dt);
}

/// The camera, and the tiles, follow the person.
pub fn follow(
    mut look: ResMut<Look>,
    mut viewer: ResMut<Viewer>,
    graphics: Res<Graphics>,
    window: Single<&Window, With<PrimaryWindow>>,
    context: ReadRapierContext,
    walker: Single<(Entity, &Walker, &Transform), Without<Camera3d>>,
    car: Option<Single<Entity, With<Car>>>,
    camera: Single<(&mut Transform, &Projection), (With<Camera3d>, Without<Walker>)>,
) {
    let (entity, walker, at) = walker.into_inner();
    let (mut camera, projection) = camera.into_inner();
    if let Projection::Perspective(lens) = projection {
        // By the window, not the picture stretched over it: a lower resolution costs no detail.
        viewer.sharpness = graphics.sharpness(window.physical_height(), lens.fov);
    }
    camera.rotation = Quat::from_rotation_y(look.yaw) * Quat::from_rotation_x(look.pitch);
    viewer.position = at.translation;
    if walker.held.is_some() && !look.fixed {
        // What is awaited is the ground, however high the wait.
        viewer.position.y = viewer.floor;
    }
    viewer.velocity = if walker.held.is_some() {
        Vec3::ZERO
    } else {
        walker.velocity
    };
    if look.fixed {
        camera.translation = at.translation;
        return;
    }
    let shoulder = at.translation + Vec3::Y * (2.0 - HALF_HEIGHT);
    let back = camera.rotation * Vec3::Z;
    let reach = 5.5 + walker.velocity.length() * 0.01;
    let mut filter = QueryFilter::default().exclude_collider(entity);
    filter.exclude_rigid_body = car.map(|c| *c);
    let clear = context
        .single()
        .ok()
        .and_then(|r| r.cast_ray(shoulder, back, reach + 0.3, true, filter))
        .map_or(reach, |(_, d)| (d - 0.3).max(0.2));
    camera.translation = shoulder + back * clear;
    look.close = clear < 0.8;
}

/// On the avatar's animation player.
#[derive(Component)]
pub(crate) struct Clips {
    drive: AnimationNodeIndex,
    idle: AnimationNodeIndex,
    /// With the speed each was made for, m/s.
    walk: (AnimationNodeIndex, f32),
    run: (AnimationNodeIndex, f32),
}

/// Puts the avatar on the person once it has arrived, then gives it clips of its own.
fn dress(
    mut commands: Commands,
    avatar: Res<Avatar>,
    gltfs: Res<Assets<Gltf>>,
    finishes: Option<Res<crate::finish::Finishes>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    server: Res<AssetServer>,
    bare: Option<Single<Entity, (With<Body>, Without<WorldAssetRoot>)>>,
    player: Option<Single<Entity, (With<AnimationPlayer>, Without<Clips>)>>,
    bones: Query<(&Name, &AnimationTargetId, &Transform)>,
    mut clips: ResMut<Assets<AnimationClip>>,
    mut graphs: ResMut<Assets<AnimationGraph>>,
) -> Result {
    let Some(gltf) = gltfs
        .get(&avatar.0)
        .filter(|_| server.is_loaded_with_dependencies(&avatar.0))
    else {
        return Ok(());
    };
    if let Some(body) = bare {
        let Some(finishes) = finishes else { return Ok(()) };
        // Keep the skin and clothing colours baked into the vertices and the shirt artwork.
        for (part, finish) in [("m019_body", "cloth"), ("m019_head", "skin")] {
            let mut material = gltf
                .named_materials
                .get(part)
                .and_then(|m| m.path())
                .and_then(|path| server.get_handle(format!("{path}/std")))
                .and_then(|handle| materials.get_mut(&handle))
                .ok_or_else(|| format!("the avatar lacks its {part} material"))?;
            if material.base_color_texture.is_none() {
                *material = finishes.tint(finish, material.clone());
            }
        }
        let scene = gltf.default_scene.clone().ok_or("the avatar has no scene")?;
        commands.entity(*body).insert(WorldAssetRoot(scene));
    }
    let Some(player) = player else { return Ok(()) };
    let hips = bones
        .iter()
        .find(|(name, ..)| name.as_str() == "Bip01 Pelvis")
        .map(|(_, id, _)| *id)
        .ok_or("the avatar has no hips")?;
    let clip = |name: &str| {
        gltf.named_animations
            .get(name)
            .and_then(|c| clips.get(c))
            .cloned()
            .ok_or(format!("the avatar has no clip {name:?}"))
    };
    let [idle, mut walk, mut run] = [clip("Idle")?, clip("Walk")?, clip("Run")?];
    let paces = (in_place(&mut walk, hips), in_place(&mut run, hips));
    // Build a still pose from the same skeleton before its first animated frame.
    let mut drive = AnimationClip::default();
    for (name, id, rest) in &bones {
        let Some(joint) = name.strip_prefix("Bip01 ") else {
            continue;
        };
        let constant = Interval::new(0., 1.).unwrap();
        drive.add_curve_to_target(
            *id,
            AnimatableCurve::new(
                animated_field!(Transform::rotation),
                ConstantCurve::new(constant, rest.rotation * seated(joint)),
            ),
        );
        drive.add_curve_to_target(
            *id,
            AnimatableCurve::new(
                animated_field!(Transform::translation),
                ConstantCurve::new(constant, rest.translation),
            ),
        );
    }
    let (graph, nodes) = AnimationGraph::from_clips([idle, walk, run, drive].map(|c| clips.add(c)));
    commands.entity(*player).insert((
        AnimationGraphHandle(graphs.add(graph)),
        AnimationTransitions::new(),
        Clips {
            idle: nodes[0],
            drive: nodes[3],
            walk: (nodes[1], paces.0),
            run: (nodes[2], paces.1),
        },
    ));
    Ok(())
}

/// Takes the forward travel out of a clip's hips, keeping their sway, so that only the person
/// moves the body. Returns the speed it was made for, in metres a second.
fn in_place(clip: &mut AnimationClip, hips: AnimationTargetId) -> f32 {
    let length = clip.duration();
    let at = |clip: &AnimationClip, t| {
        clip.sample_clamped(animated_field!(Transform::translation), hips, t)
            .unwrap_or_default()
    };
    let (start, travel) = (at(clip, 0.0), at(clip, length) - at(clip, 0.0));
    let steps = (length * 60.0).ceil() as u32;
    let keys: Vec<_> = (0..=steps)
        .map(|i| i as f32 / steps as f32)
        .map(|share| (share * length, at(clip, share * length) - travel * share))
        .collect();
    debug_assert!(keys.last().is_some_and(|(_, p)| p.distance(start) < 1e-2));
    let moved = AnimatableCurve::new(
        animated_field!(Transform::translation),
        AnimatableKeyframeCurve::new(keys).expect("a clip has a length"),
    );
    let id = moved.evaluator_id();
    if let Some(curves) = clip.curves_for_target_mut(hips) {
        curves.retain(|c| c.0.evaluator_id() != id);
    }
    clip.add_curve_to_target(hips, moved);
    // The avatar's bones are in centimetres.
    travel.length() * 0.01 / length
}

/// Bend the hips and knees toward the pedals and bring the hands to the rim.
/// The left and right limbs have mirrored local axes on the avatar.
fn seated(joint: &str) -> Quat {
    let Some((side, limb)) = joint.split_once(' ') else {
        return Quat::IDENTITY;
    };
    let sign = if side == "L" { 1.0 } else { -1.0 };
    let z = |degrees: f32| Quat::from_rotation_z(degrees.to_radians());
    let y = |degrees: f32| Quat::from_rotation_y((sign * degrees).to_radians());
    match limb {
        "Thigh" => z(94.) * y(-12.),
        "Calf" => z(-66.),
        "Foot" => z(-18.),
        "UpperArm" => y(27.) * z(-46.),
        "Forearm" => z(-37.),
        finger if finger.starts_with("Finger") && !finger.starts_with("Finger0") => z(32.),
        _ => Quat::IDENTITY,
    }
}

pub(crate) fn animate(
    time: Res<Time>,
    look: Res<Look>,
    walker: Single<(&Walker, Option<&KinematicCharacterControllerOutput>, &mut Visibility)>,
    body: Single<(&mut Transform, &mut Flight), With<Body>>,
    avatar: Option<Single<(&mut AnimationPlayer, &mut AnimationTransitions, &Clips)>>,
    mut pack: Query<&mut Visibility, (With<jetpack::Pack>, Without<Walker>)>,
    mut aloft_s: Local<f32>,
) {
    let (walker, output, mut visibility) = walker.into_inner();
    for mut gear in &mut pack {
        gear.set_if_neq(if walker.driving {
            Visibility::Hidden
        } else {
            Visibility::Inherited
        });
    }
    visibility.set_if_neq(if look.fixed || (look.close && !walker.driving) {
        Visibility::Hidden
    } else {
        Visibility::Inherited
    });
    let (mut body, mut flight) = body.into_inner();
    if walker.driving {
        *aloft_s = 0.;
        *flight = Flight::default();
        if let Some(avatar) = avatar {
            let (mut player, mut transitions, clips) = avatar.into_inner();
            if transitions.get_main_animation() != Some(clips.drive) {
                player.stop_all();
                *transitions = AnimationTransitions::new();
                transitions
                    .play(&mut player, clips.drive, std::time::Duration::ZERO)
                    .repeat();
            }
        }
        return;
    }
    body.scale = Vec3::ONE;
    let across = Vec3::new(walker.velocity.x, 0.0, walker.velocity.z);
    let speed = across.length();
    // A step or a kerb leaves the ground for a frame or two: that is not flight.
    *aloft_s = if output.is_none_or(|o| o.grounded) {
        0.0
    } else {
        *aloft_s + time.delta_secs()
    };
    let aloft = *aloft_s > 0.12;
    let dt = time.delta_secs();
    let toward = |now: &mut f32, target: f32, rate: f32| *now += (target - *now) * (1.0 - (-rate * dt).exp());
    toward(&mut flight.aloft, aloft as u8 as f32, 8.0);
    if !aloft && flight.aloft < 0.01 {
        flight.aloft = 0.0;
    }
    toward(&mut flight.ahead, (speed / JET).min(1.0), 4.0);
    // Enough to hang in the air, more to climb or race, and little on the way down.
    let push = if walker.flying {
        (0.45 + 0.55 * (speed.max(walker.velocity.y) / JET) + 0.4 * (walker.velocity.y / JET).min(0.0)).clamp(0.1, 1.0)
    } else {
        0.0
    };
    toward(&mut flight.thrust, push, 12.0);

    // The avatar faces +Z.
    let faces = body.rotation * Vec3::Z;
    let now = faces.x.atan2(faces.z);
    let heading = if speed > 0.3 { across.x.atan2(across.z) } else { now };
    let turn = (heading - now + PI).rem_euclid(TAU) - PI;
    let (lean, bank) = if aloft {
        // Into the turn.
        ((speed / JET).min(1.0) * 55.0, (-turn * 0.5).clamp(-0.5, 0.5))
    } else {
        (((speed - WALK) / (RUN - WALK)).clamp(0.0, 1.0) * 8.0, 0.0)
    };
    let stance =
        Quat::from_rotation_y(heading) * Quat::from_rotation_z(bank) * Quat::from_rotation_x(lean.to_radians());
    let rate = if aloft { 5.0 } else { 10.0 };
    body.rotation = body.rotation.slerp(stance, 1.0 - (-rate * dt).exp());
    // On the ground the body tips about its feet, and in the air about the pack that carries it.
    let pivot = Vec3::Y * 1.05 * flight.aloft;
    body.translation = Vec3::NEG_Y * HALF_HEIGHT + pivot - body.rotation * pivot;
    let Some(avatar) = avatar else { return };
    let (mut player, mut transitions, clips) = avatar.into_inner();
    let (clip, rate) = match speed {
        // The jetpack bends the body from here.
        _ if aloft => (clips.idle, 1.0),
        // Beyond the clip's own pace, part of the speed comes from longer strides, as it does for real runners.
        s if s > 2.2 => (clips.run.0, (s / clips.run.1).min((s / clips.run.1).powf(0.7))),
        s if s > 0.3 => (clips.walk.0, s / clips.walk.1),
        _ => (clips.idle, 1.0),
    };
    if transitions.get_main_animation() == Some(clips.drive) {
        player.stop_all();
        *transitions = AnimationTransitions::new();
    }
    if transitions.get_main_animation() != Some(clip) {
        transitions
            .play(&mut player, clip, std::time::Duration::from_millis(180))
            .repeat();
    }
    if let Some(active) = player.animation_mut(clip) {
        active.set_speed(rate);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_driver_stays_visible_and_returns_to_standing_on_exit() {
        let mut app = App::new();
        app.init_resource::<Time>()
            .init_resource::<Look>()
            .add_systems(Update, animate);
        let person = app
            .world_mut()
            .spawn((
                Walker {
                    velocity: Vec3::ZERO,
                    driving: true,
                    flying: false,
                    entered: true,
                    held: None,
                    landing: false,
                },
                Visibility::Hidden,
            ))
            .id();
        let body = app
            .world_mut()
            .spawn((Body, Flight::default(), Transform::from_scale(Vec3::splat(0.82))))
            .id();
        let gear = app.world_mut().spawn((jetpack::Pack, Visibility::Inherited)).id();
        app.update();
        assert_eq!(app.world().get::<Visibility>(person), Some(&Visibility::Inherited));
        assert_eq!(app.world().get::<Visibility>(gear), Some(&Visibility::Hidden));
        app.world_mut().get_mut::<Walker>(person).unwrap().driving = false;
        app.update();
        assert_eq!(app.world().get::<Visibility>(gear), Some(&Visibility::Inherited));
        assert_eq!(app.world().get::<Transform>(body).unwrap().scale, Vec3::ONE);
        assert_eq!(
            app.world().get::<Transform>(body).unwrap().translation,
            Vec3::NEG_Y * HALF_HEIGHT
        );
    }

    #[test]
    fn the_jetpack_flies_as_fast_as_the_debug_menu_says_and_soon_slows_down() {
        let mut app = App::new();
        app.add_plugins((
            MinimalPlugins,
            TransformPlugin,
            AssetPlugin::default(),
            bevy::mesh::MeshPlugin,
            RapierPhysicsPlugin::<NoUserData>::default(),
        ))
        .init_asset::<Page>()
        .init_resource::<ButtonInput<KeyCode>>()
        .init_resource::<Viewer>()
        .init_resource::<Look>()
        .init_resource::<Debug>()
        .init_resource::<Streaming>()
        .insert_resource(Frame::at(bevy::math::DVec2::ZERO))
        .insert_resource(crate::STEP)
        .insert_resource(bevy::time::TimeUpdateStrategy::ManualDuration(
            std::time::Duration::from_secs_f32(1.0 / 60.0),
        ))
        .add_systems(Update, walk);
        app.finish();
        app.cleanup();
        let person = app
            .world_mut()
            .spawn((
                Walker {
                    velocity: Vec3::ZERO,
                    driving: false,
                    flying: true,
                    entered: true,
                    held: None,
                    landing: false,
                },
                Transform::from_xyz(0.0, 1000.0, 0.0),
                Collider::capsule_y(HALF_HEIGHT - RADIUS, RADIUS),
                RigidBody::KinematicPositionBased,
                KinematicCharacterController::default(),
            ))
            .id();
        app.world_mut()
            .resource_mut::<ButtonInput<KeyCode>>()
            .press(KeyCode::KeyW);
        let mut after = |speed: f32, seconds: u32| {
            app.world_mut().resource_mut::<Debug>().flight = speed;
            for _ in 0..seconds * 60 {
                app.update();
            }
            app.world().get::<Walker>(person).unwrap().velocity.length()
        };
        assert!((after(JET, 2) - JET).abs() < 0.1);
        assert!((after(1000.0, 2) - 1000.0).abs() < 0.1);
        assert!((after(JET, 3) - JET).abs() < 0.1);
    }

    #[test]
    fn a_walk_in_place_ends_where_it_began_and_keeps_its_sway() {
        let hips = AnimationTargetId::from_name(&Name::new("hips"));
        let mut clip = AnimationClip::default();
        let keys = [
            (0.0, Vec3::ZERO),
            (1.0, Vec3::new(75.0, 4.0, 0.0)),
            (2.0, Vec3::new(150.0, 0.0, 0.0)),
        ];
        clip.add_curve_to_target(
            hips,
            AnimatableCurve::new(
                animated_field!(Transform::translation),
                AnimatableKeyframeCurve::new(keys).unwrap(),
            ),
        );
        assert!((in_place(&mut clip, hips) - 0.75).abs() < 1e-5);
        for (t, want) in [(0.0, 0.0), (1.0, 4.0), (2.0, 0.0)] {
            let p = clip
                .sample_clamped(animated_field!(Transform::translation), hips, t)
                .unwrap();
            assert!(p.distance(Vec3::Y * want) < 1e-3, "{t}: {p}");
        }
    }
}
