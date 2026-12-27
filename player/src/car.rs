//! The car: Rapier's own vehicle, a body to look at, and F to get in and out. It is the nearest car
//! parked in the street, or a red one of our own where none is.

use bevy::{asset::RenderAssetUsages, camera::visibility::VisibilityRange, mesh::PrimitiveTopology, prelude::*};
use bevy_rapier3d::{control::WheelTuning, prelude::*};

use crate::{
    geo::Frame,
    menu::Screen,
    options::Options,
    release::Page,
    stream::{Carried, Ground, StreamSet, Streaming},
    street::{CAR_M, Parked, Study, Taken, within},
    walker::{HALF_HEIGHT, Look, Walker},
};

const MASS: f32 = 1300.0;
const TOP_SPEED: f32 = 55.0;
/// What the tyres and brakes can do, m/s².
const PULL: f32 = 9.0;
const BRAKE: f32 = 14.0;
/// The front tyres hold a little better than the rear; a locked wheel hardly holds at all.
const GRIP: [f32; 2] = [1.6, 1.5];
const LOCKED: f32 = 0.35;
/// The body's origin over the road when the car stands.
const RIDE: f32 = 0.62;
/// A car nearer than this is got into where it stands; a farther one comes to the person.
const BESIDE: f32 = 6.0;
/// How far off a car parked in the street may come from.
const NEAR: f32 = 40.0;

/// What sets one kind of car apart, in metres. The origin of a car is `RIDE` over the road.
#[derive(Component, Clone, Copy, Debug)]
struct Shape {
    wheel: f32,
    /// From the middle of the car to a wheel, and to the front and the rear axle.
    side: f32,
    front: f32,
    rear: f32,
    /// Wide, high and long.
    size: Vec3,
    /// Driver hip position in the model, measured from the road.
    hips: Vec3,
}

pub const DEFAULT_KIND: &str = "car-hatchback";
const RED: Shape = shape(0.34, 0.78, -1.35, 1.35, [1.78, 1.48, 4.4], [-0.35, 0.67, 0.21]);

/// The kinds that park in the street.
const KINDS: [(&str, Shape); 9] = [
    (
        "car-crossover",
        shape(0.36, 0.78, -1.41, 1.35, [1.87, 1.715, 4.62], [-0.374, 0.745, 0.115]),
    ),
    (
        "car-suv",
        shape(0.375, 0.815, -1.51, 1.39, [1.95, 1.813, 4.98], [-0.390, 0.805, 0.005]),
    ),
    (
        "car-sedan",
        shape(0.335, 0.767, -1.46, 1.36, [1.83, 1.46, 4.82], [-0.366, 0.635, 0.085]),
    ),
    (
        "car-fastback",
        shape(0.34, 0.772, -1.51, 1.37, [1.85, 1.455, 4.72], [-0.370, 0.62, -0.065]),
    ),
    (
        "car-hatchback",
        shape(0.32, 0.752, -1.29, 1.39, [1.79, 1.48, 4.38], [-0.358, 0.645, 0.245]),
    ),
    (
        "car-wagon",
        shape(0.345, 0.772, -1.49, 1.26, [1.84, 1.635, 4.86], [-0.368, 0.695, 0.145]),
    ),
    (
        "car-pickup",
        shape(0.40, 0.83, -1.95, 1.73, [2.00, 1.97, 5.86], [-0.400, 0.955, -0.105]),
    ),
    (
        "car-utility",
        shape(0.40, 0.845, -2.12, 1.56, [2.03, 1.97, 6.20], [-0.406, 0.955, -0.275]),
    ),
    (
        "car-van",
        shape(0.37, 0.857, -1.985, 1.675, [2.02, 2.65, 5.93], [-0.404, 0.995, -0.91]),
    ),
];

const fn shape(wheel: f32, side: f32, front: f32, rear: f32, size: [f32; 3], hips: [f32; 3]) -> Shape {
    Shape {
        wheel,
        side,
        front,
        rear,
        size: Vec3::from_array(size),
        hips: Vec3::from_array(hips),
    }
}

impl Shape {
    fn axles(&self) -> f32 {
        self.rear - self.front
    }

    fn wheels(&self) -> Vec<VehicleWheel> {
        [
            (-self.side, self.front),
            (self.side, self.front),
            (-self.side, self.rear),
            (self.side, self.rear),
        ]
        .map(|(x, z)| {
            let top = Vec3::new(x, self.wheel - 0.29, z);
            // A wheel rolls towards normal × axle: along -Z, which is ahead.
            VehicleWheel::new(top, -Vec3::Y, Vec3::X, 0.41, self.wheel, tuning(1.0, GRIP[0]))
        })
        .into()
    }
}

/// How far the thumb on the stick steers, -1 to 1 and to the left as a car's wheels turn. None
/// without a thumb there.
#[derive(Resource, Default)]
pub struct Lean(pub Option<f32>);

pub fn plugin(app: &mut App) {
    app.init_resource::<Lean>()
        .add_systems(
            Update,
            (get_in_or_out.run_if(resource_exists::<crate::finish::Finishes>), drive)
                .chain()
                .run_if(in_state(Screen::Playing))
                .before(StreamSet)
                .after(crate::walker::walk)
                .before(crate::walker::animate),
        )
        .add_systems(
            PostUpdate,
            (put_on_wheels, ride)
                .chain()
                .after(PhysicsSet::Writeback)
                .before(crate::walker::follow),
        );
}

#[derive(Component)]
pub struct Car;

#[derive(Component)]
struct WheelOf(usize);

/// `pace` is the time a frame takes in physics steps of 1/60 s. Rapier pushes a vehicle once a
/// frame, by one step's worth, however many steps the frame then runs.
fn tuning(pace: f32, grip: f32) -> WheelTuning {
    WheelTuning {
        suspension_stiffness: 28.0 * pace,
        suspension_compression: 2.7 * pace,
        suspension_damping: 3.6 * pace,
        max_suspension_travel: 0.2,
        side_friction_stiffness: 1.0,
        friction_slip: grip,
        max_suspension_force: 30_000.0 * pace,
    }
}

/// The car to get into.
#[derive(Debug, PartialEq)]
enum Choice {
    Own,
    Parked(Entity),
    New,
}

/// The nearest one, and how far off it is. One's own comes from anywhere, a parked one only from near by.
fn nearest(from: Vec3, own: Option<Vec3>, parked: impl Iterator<Item = (Entity, Vec3)>) -> (Choice, f32) {
    let parked = parked
        .map(|(car, at)| (Choice::Parked(car), at.distance(from)))
        .filter(|(_, far)| *far < NEAR);
    own.map(|at| (Choice::Own, at.distance(from)))
        .into_iter()
        .chain(parked)
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .unwrap_or((Choice::New, f32::MAX))
}

fn get_in_or_out(
    mut commands: Commands,
    keys: Res<ButtonInput<KeyCode>>,
    look: Res<Look>,
    context: ReadRapierContext,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    walker: Single<(Entity, &mut Walker, &mut Transform), Without<Car>>,
    car: Option<Single<(Entity, &Shape, &mut Transform, &mut Velocity), With<Car>>>,
    parked: Query<(Entity, &Parked, &GlobalTransform, &InheritedVisibility)>,
    study: Option<Res<Study>>,
    mut taken: ResMut<Taken>,
    finishes: Res<crate::finish::Finishes>,
) {
    if !keys.just_pressed(KeyCode::KeyF) {
        return;
    }
    let (person, mut walker, mut at) = walker.into_inner();
    if walker.driving {
        let Some(car) = car else { return };
        walker.driving = false;
        commands.entity(person).remove::<ColliderDisabled>();
        at.translation = way_out(&context, person, car.0, car.1, &car.2);
        return;
    }
    if walker.held.is_some() {
        return;
    }
    let mut car = car.map(Single::into_inner);
    let model = |kind: &str| {
        let shape = KINDS.iter().find(|(name, _)| *name == kind)?.1;
        let study = study.as_ref()?;
        let [body, wheel] = ["body", "wheel"].map(|part| study.parts(&format!("{kind}-{part}")));
        (!body.is_empty() && !wheel.is_empty()).then_some((shape, body, wheel))
    };
    // Of the tiles that show a car, the one that is drawn has it on the ground one sees.
    let ready = parked
        .iter()
        .filter(|(_, p, _, seen)| seen.get() && model(&p.kind).is_some())
        .map(|(car, _, at, _)| (car, at.translation()));
    let (choice, far) = nearest(at.translation, car.as_ref().map(|c| c.2.translation), ready);
    let own = car.as_ref().map(|c| c.0);
    // A car needs ground: without any below, F does nothing.
    let here = |shape: &Shape| beside(&context, person, own, &at, &look, shape);
    match choice {
        Choice::Own => {
            let Some((_, shape, place, velocity)) = &mut car else {
                return;
            };
            let upright = (place.rotation * Vec3::Y).y > 0.7;
            if !upright || far > BESIDE {
                let Some(here) = here(shape) else { return };
                **place = here;
                **velocity = Velocity::zero();
            }
        }
        Choice::Parked(chosen) => {
            let Ok((_, parked, stands, _)) = parked.get(chosen) else {
                return;
            };
            let Some((shape, body, wheel)) = model(&parked.kind) else {
                return;
            };
            let place = if far > BESIDE {
                let Some(here) = here(&shape) else { return };
                here
            } else {
                let stands = stands.compute_transform();
                stands.with_translation(stands.translation + stands.rotation * Vec3::Y * (RIDE + 0.02))
            };
            // One car at a time: the last one driven is left behind for good.
            if let Some(own) = own {
                commands.entity(own).despawn();
            }
            taken.0.insert(parked.id);
            drive_off(
                &mut commands,
                shape,
                place,
                &parked.kind,
                parked.paint.clone(),
                body,
                wheel,
            );
        }
        Choice::New => {
            if study.is_some() {
                let Some((shape, body, wheel)) = model(DEFAULT_KIND) else {
                    return;
                };
                let Some(place) = here(&shape) else { return };
                let paint = materials.add(finishes.tint(
                    "paint",
                    StandardMaterial {
                        base_color: Color::linear_rgb(0.23, 0.012, 0.012),
                        metallic: 0.28,
                        perceptual_roughness: 0.31,
                        ..default()
                    },
                ));
                drive_off(&mut commands, shape, place, DEFAULT_KIND, Some(paint), body, wheel);
            } else {
                let Some(place) = here(&RED) else { return };
                build(&mut commands, &mut meshes, &mut materials, place, &finishes);
            }
        }
    }
    walker.driving = true;
    commands.entity(person).insert(ColliderDisabled);
}

/// Wheel centres are model specific. Ahead is -Z, so each fan of spray
/// trails its axle towards the rear. The world's paint carries fine droplets.
pub fn road_spray(mesh: &mut Mesh, model: &str) {
    let shape = KINDS
        .iter()
        .find(|(name, _)| model == *name || model.strip_prefix(*name).is_some_and(|s| s.starts_with('-')))
        .expect("known car")
        .1;
    let Some(bevy::mesh::VertexAttributeValues::Float32x3(points)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        panic!("car body has no positions")
    };
    let colours: Vec<_> = points
        .iter()
        .map(|&[x, height, z]| {
            let sill = ((0.68 - height) / 0.54).clamp(0., 1.);
            let side = (x.abs() / shape.side).min(1.);
            let plume = |axle: f32| {
                let behind = (z - axle) / shape.wheel;
                let rise = height / shape.wheel - 1.15;
                (-0.38_f32 * (behind - 1.2).powi(2) - 0.8 * rise * rise).exp()
            };
            let dust = 0.67 * sill + 0.68 * side * plume(shape.front).max(plume(shape.rear));
            [1. - 0.23 * dust, 1. - 0.31 * dust, 1. - 0.41 * dust, 1.]
        })
        .collect();
    mesh.insert_attribute(Mesh::ATTRIBUTE_COLOR, colours);
}

/// The separate rolling wheels turn about X. Map tread around the circumference
/// with an integral number of repeats and darken the recesses behind the spokes.
pub fn wheel_finish(mesh: &mut Mesh, tyre: bool) {
    if tyre {
        mesh.duplicate_vertices();
    }
    let Some(bevy::mesh::VertexAttributeValues::Float32x3(points)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        panic!("wheel has no positions")
    };
    if tyre {
        const WRAP: f32 = 8. * 0.28;
        let mut uv: Vec<_> = points
            .iter()
            .map(|&[x, y, z]| [x + 0.14, y.atan2(z) * (WRAP / std::f32::consts::TAU)])
            .collect();
        // Unwrap the triangles crossing the cut at +/- pi.
        for tri in uv.chunks_exact_mut(3) {
            if tri.iter().any(|v| (v[1] - tri[0][1]).abs() > WRAP * 0.5) {
                for v in tri {
                    if v[1] < 0. {
                        v[1] += WRAP;
                    }
                }
            }
        }
        mesh.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv);
    } else {
        let tint: Vec<_> = points
            .iter()
            .map(|&[x, y, z]| {
                let dust = (1. - x.abs() / 0.11).clamp(0., 1.) * (1. - 2. * y.hypot(z)).clamp(0., 1.);
                [1. - 0.53 * dust, 1. - 0.63 * dust, 1. - 0.72 * dust, 1.]
            })
            .collect();
        mesh.insert_attribute(Mesh::ATTRIBUTE_COLOR, tint);
    }
}

#[derive(Component)]
pub struct Near;

/// Keep one switch for the chassis and all four wheels. Their individual origins
/// differ enough for a distance range per part to show a car missing a wheel.
#[derive(Component)]
pub struct Detail {
    kind: String,
    paint: Option<Handle<StandardMaterial>>,
    shown: Option<Entity>,
}

impl Detail {
    pub fn new(kind: &str, paint: Option<Handle<StandardMaterial>>) -> Self {
        Self {
            kind: kind.to_owned(),
            paint,
            shown: None,
        }
    }
}

pub(crate) fn detail(
    mut commands: Commands,
    mut study: ResMut<Study>,
    server: Res<AssetServer>,
    viewer: Res<crate::stream::Viewer>,
    cars: Query<(Entity, &GlobalTransform, &Children, Has<Car>, &mut Detail)>,
    near: Query<(), With<Near>>,
) {
    for (entity, at, children, driven, mut detail) in cars {
        let distance = at.translation().distance(viewer.position);
        let show = driven || distance < if detail.shown.is_some() { 10.0 } else { 9.0 };
        if show == detail.shown.is_some() {
            if !show && distance < 25.0 {
                study.request_car(&server, &detail.kind);
            }
            continue;
        }
        if show {
            study.request_car(&server, &detail.kind);
            let body = study.parts(&format!("{}-hero", detail.kind));
            let wheel = study.parts(&format!("{}-hero-wheel", detail.kind));
            if body.is_empty() || wheel.is_empty() {
                continue;
            }
            let shape = KINDS
                .iter()
                .find(|(name, _)| *name == detail.kind)
                .expect("known car")
                .1;
            let look = |(mesh, material, own): &(Handle<Mesh>, Handle<StandardMaterial>, bool)| {
                let material = detail.paint.as_ref().filter(|_| *own).unwrap_or(material);
                (Mesh3d(mesh.clone()), MeshMaterial3d(material.clone()), as_parked())
            };
            let root = commands
                .spawn((Transform::default(), Visibility::default(), ChildOf(entity)))
                .id();
            for part in body {
                let y = if driven { -RIDE } else { 0. };
                commands.spawn((look(part), Transform::from_xyz(0., y, 0.), ChildOf(root)));
            }
            for (i, w) in shape.wheels().iter().enumerate() {
                let mut pose = w.local_transform();
                if !driven {
                    pose.translation.y = shape.wheel;
                }
                let mut hub = commands.spawn((pose, Visibility::default(), ChildOf(root)));
                if driven {
                    hub.insert(WheelOf(i));
                }
                let turn = if i % 2 == 0 { std::f32::consts::PI } else { 0. };
                hub.with_children(|hub| {
                    for part in wheel {
                        hub.spawn((look(part), Transform::from_rotation(Quat::from_rotation_y(turn))));
                    }
                });
            }
            detail.shown = Some(root);
        } else if let Some(root) = detail.shown.take() {
            commands.entity(root).despawn();
        }
        for child in children.iter().filter(|child| near.contains(*child)) {
            commands.entity(child).insert(if show {
                Visibility::Hidden
            } else {
                Visibility::Inherited
            });
        }
    }
}

type Parts = [(Handle<Mesh>, Handle<StandardMaterial>, bool)];

/// A car is seen as far as the parked ones are. Drawn in any other way it would need shaders of its own,
/// which hold up the game for seconds as one gets in.
fn as_parked() -> VisibilityRange {
    within(0.0, CAR_M)
}

/// The parked car again, now as one that drives.
fn drive_off(
    commands: &mut Commands,
    shape: Shape,
    place: Transform,
    kind: &str,
    paint: Option<Handle<StandardMaterial>>,
    body: &Parts,
    wheel: &Parts,
) {
    let look = |(mesh, material, own): &(Handle<Mesh>, Handle<StandardMaterial>, bool)| {
        let material = paint.as_ref().filter(|_| *own).unwrap_or(material);
        (Mesh3d(mesh.clone()), MeshMaterial3d(material.clone()), as_parked())
    };
    commands
        .spawn((
            Car,
            Carried,
            place,
            Visibility::default(),
            chassis(shape),
            Detail::new(kind, paint.clone()),
        ))
        .with_children(|car| {
            for shell in shells(&shape) {
                car.spawn(shell);
            }
            for part in body {
                car.spawn((Near, look(part), Transform::from_xyz(0.0, -RIDE, 0.0)));
            }
            for (i, w) in shape.wheels().iter().enumerate() {
                // The model is a wheel of the right side.
                let turn = if i % 2 == 0 { std::f32::consts::PI } else { 0.0 };
                car.spawn((Near, WheelOf(i), w.local_transform(), Visibility::default()))
                    .with_children(|hub| {
                        for part in wheel {
                            hub.spawn((look(part), Transform::from_rotation(Quat::from_rotation_y(turn))));
                        }
                    });
            }
        });
}

/// Where a person stands once out: on the first side with room and ground, or else on the roof.
fn way_out(context: &ReadRapierContext, person: Entity, car: Entity, shape: &Shape, at: &Transform) -> Vec3 {
    let roof = at.translation + Vec3::Y * (shape.size.y + 0.72);
    let (side, end) = (shape.size.x / 2.0 + 0.81, shape.size.z / 2.0 + 1.0);
    let Ok(rapier) = context.single() else { return roof };
    let filter = QueryFilter::default().exclude_collider(person).exclude_rigid_body(car);
    // Level, however the car lies.
    let ahead = (at.rotation * Vec3::NEG_Z).with_y(0.0).normalize_or(Vec3::NEG_Z);
    let left = Vec3::Y.cross(ahead);
    let from = at.translation + Vec3::Y * 0.6;
    for (side, away) in [(left, side), (-left, side), (-ahead, end), (ahead, end)] {
        if rapier.cast_ray(from, side, away + 0.4, true, filter).is_some() {
            continue;
        }
        let out = from + side * away;
        if let Some((_, d)) = rapier.cast_ray(out + Vec3::Y * 0.6, -Vec3::Y, 3.0, true, filter) {
            return out + Vec3::Y * (0.6 - d + HALF_HEIGHT + 0.05);
        }
    }
    roof
}

/// On the ground by the person, facing where they look, or else across, at the nearest spot with room for a car.
fn beside(
    context: &ReadRapierContext,
    person: Entity,
    car: Option<Entity>,
    at: &Transform,
    look: &Look,
    shape: &Shape,
) -> Option<Transform> {
    let mut filter = QueryFilter::default().exclude_collider(person);
    filter.exclude_rigid_body = car;
    room(&context.single().ok()?, filter, at.translation, look.yaw, shape)
}

fn room(rapier: &RapierContext, filter: QueryFilter, from: Vec3, yaw: f32, shape: &Shape) -> Option<Transform> {
    // Over kerbs and slopes, under the roof.
    let (wide, long) = (shape.size.x / 2.0 + 0.06, shape.size.z / 2.0 + 0.1);
    let bulk = Collider::cuboid(wide, 0.35, long);
    let rings = [(0.0, 1), (1.5, 8), (3.0, 12), (4.5, 16), (6.0, 20)];
    let spots: Vec<Vec3> = rings
        .iter()
        .flat_map(|&(far, n)| {
            (0..n).map(move |i| {
                Quat::from_rotation_y(yaw + std::f32::consts::TAU * i as f32 / n as f32) * Vec3::NEG_Z * far
            })
        })
        // Nothing may stand between: the car does not appear behind a wall.
        .filter(|aside| *aside == Vec3::ZERO || rapier.cast_ray(from, *aside, 1.0, true, filter).is_none())
        .filter_map(|aside| {
            let (_, d) = rapier.cast_ray(from + aside, -Vec3::Y, 3000.0, true, filter)?;
            Some(from + aside - Vec3::Y * d)
        })
        .collect();
    // Best with open road before it, facing as they look; facing something will do.
    let across = std::f32::consts::FRAC_PI_2;
    for open in [10.0, 0.0] {
        for facing in [0.0, across, -across].map(|turn| Quat::from_rotation_y(yaw + turn)) {
            for ground in &spots {
                // The road under the front and the back says how the car lies.
                let height = |along: f32| {
                    let above = ground + facing * Vec3::NEG_Z * along + Vec3::Y * 1.5;
                    let (_, d) = rapier.cast_ray(above, -Vec3::Y, 3.0, true, filter)?;
                    Some(above.y - d)
                };
                let (Some(front), Some(back)) = (height(long - 0.3), height(0.3 - long)) else {
                    continue;
                };
                let climb = (front - back) / (2.0 * long - 0.6);
                if climb.abs() > 0.5 {
                    continue;
                }
                let facing = facing * Quat::from_rotation_x(climb.atan());
                let middle = ground + Vec3::Y * 0.8;
                let mut free = rapier
                    .cast_ray(middle, facing * Vec3::NEG_Z, long + open, true, filter)
                    .is_none();
                rapier.intersect_shape(middle, facing, bulk.raw.as_ref(), filter, |_, _| {
                    free = false;
                    false
                });
                if free {
                    let place = Transform::from_translation(middle + Vec3::Y * (RIDE + 0.15 - 0.8));
                    return Some(place.with_rotation(facing));
                }
            }
        }
    }
    None
}

fn drive(
    mut commands: Commands,
    keys: Res<ButtonInput<KeyCode>>,
    lean: Res<Lean>,
    time: Res<Time>,
    frame: Res<Frame>,
    streaming: Res<Streaming>,
    pages: Res<Assets<Page>>,
    mut walker: Single<&mut Walker>,
    car: Option<Single<(Entity, &Shape, &mut RayCastVehicleController, &Transform, &mut Velocity)>>,
) {
    let Some(car) = car else { return };
    let (entity, shape, mut vehicle, at, mut velocity) = car.into_inner();

    // Never fall through ground that has not arrived: stand still until it has.
    let ground = [at.translation, at.translation + velocity.linear * 0.4]
        .map(|p| streaming.ground(frame.to_earth(p).0, &pages))
        .into_iter()
        .find(|g| *g != Ground::Solid);
    if let Some(ground) = ground {
        commands.entity(entity).insert(RigidBodyDisabled);
        *velocity = Velocity::zero();
        if ground == Ground::Unknown {
            // Off the map: only getting out helps, so say so but do not wait.
            commands.entity(entity).remove::<RigidBodyDisabled>();
        }
    } else {
        commands.entity(entity).remove::<RigidBodyDisabled>();
    }
    if walker.driving {
        walker.held = ground;
    }

    let axis = |plus, minus| keys.pressed(plus) as i32 as f32 - keys.pressed(minus) as i32 as f32;
    let (pedal, turn, hand) = if walker.driving {
        (
            axis(KeyCode::KeyW, KeyCode::KeyS),
            lean.0.unwrap_or_else(|| axis(KeyCode::KeyA, KeyCode::KeyD)),
            keys.pressed(KeyCode::Space),
        )
    } else {
        (0.0, 0.0, true)
    };
    handle(
        &mut vehicle,
        &mut velocity,
        shape.axles(),
        at.rotation,
        Hands { pedal, turn, hand },
        time.delta_secs(),
    );
}

/// What the driver asks for: -1 to 1 along and to the left, and the handbrake.
struct Hands {
    pedal: f32,
    turn: f32,
    hand: bool,
}

fn handle(
    vehicle: &mut RayCastVehicleController,
    velocity: &mut Velocity,
    axles: f32,
    facing: Quat,
    hands: Hands,
    dt: f32,
) {
    let Hands { pedal, turn, hand } = hands;
    let speed = velocity.linear.dot(facing * Vec3::NEG_Z);
    let braking = pedal * speed < -0.5;
    let limit = if pedal < 0.0 { 12.0 } else { TOP_SPEED };
    let engine = if braking {
        0.0
    } else {
        pedal * MASS * PULL * (1.0 - (speed.abs() / limit).powi(2)).max(0.0)
    };
    let pace = (dt * 60.0).clamp(0.1, 4.0);
    // Per wheel and frame.
    let share = MASS / 4.0 / 60.0 * pace;
    let brake = if braking {
        BRAKE * share
    } else if pedal == 0.0 {
        0.8 * share
    } else {
        0.0
    };
    // As tight as the wheels go when slow, and never tighter than the tyres hold when fast.
    let most = (axles * 9.0 / speed.powi(2).max(1.0)).atan().min(0.6);
    // The wheels turn in more gently the faster the car, and straighten quickly.
    let fast = (speed.abs() / 35.0).min(1.0);
    let target = turn * most;
    for (i, wheel) in vehicle.wheels.iter_mut().enumerate() {
        let (front, locked) = (i < 2, hand && i >= 2);
        if front {
            let inwards = target.abs() > wheel.steering.abs() && target * wheel.steering >= 0.0;
            let rate = if inwards { 3.5 - 2.5 * fast } else { 5.0 };
            wheel.steering = wheel.steering.move_towards(target, rate * dt);
        }
        wheel.tuning = tuning(pace, GRIP[!front as usize] * if locked { LOCKED } else { 1.0 });
        wheel.engine_force = if locked { 0.0 } else { engine / 4.0 * pace };
        wheel.brake = if locked { BRAKE * share } else { brake };
    }
    // Turning faster than it is steered, the car is spinning: rein it in, unless that is asked for.
    let on_ground = vehicle.wheels.iter().filter(|w| w.state.is_in_contact).count();
    if !hand && on_ground >= 3 {
        let up = facing * Vec3::Y;
        let wanted = speed * vehicle.wheels[0].steering.tan() / axles;
        let turning = velocity.angular.dot(up);
        if turning.abs() > wanted.abs() && turning * (turning - wanted) > 0.0 {
            velocity.angular -= up * (turning - wanted) * (1.0 - (-1.6 * dt).exp());
        }
    }
}

/// The person goes where the car goes; the wheels turn.
fn ride(
    walker: Single<(&mut Walker, &mut Transform), Without<Car>>,
    mut look: ResMut<Look>,
    time: Res<Time>,
    options: Res<Options>,
    car: Option<Single<(&Transform, &Velocity, Option<&RayCastVehicleController>, &Shape), With<Car>>>,
    mut body: Single<&mut Transform, (With<crate::walker::Body>, Without<Walker>, Without<Car>)>,
    mut wheels: Query<(&WheelOf, &mut Transform), (Without<Car>, Without<Walker>, Without<crate::walker::Body>)>,
) {
    let Some(car) = car else { return };
    let (at, velocity, vehicle, shape) = car.into_inner();
    // The driver is seated immediately, even before physics fits the wheels.
    if let Some(vehicle) = vehicle {
        for (wheel, mut place) in &mut wheels {
            *place = vehicle.wheels[wheel.0].local_transform();
        }
    }
    let (mut walker, mut person) = walker.into_inner();
    if !walker.driving {
        return;
    }
    person.translation = at.translation + Vec3::Y * 0.3;
    walker.velocity = velocity.linear;
    // Keep the camera on the chassis centre. The avatar alone rides in the left seat,
    // including suspension roll and pitch. Its origin is at its feet, facing +Z.
    const SCALE: f32 = 0.82;
    const PELVIS: f32 = 0.895;
    body.scale = Vec3::splat(SCALE);
    body.rotation = at.rotation * Quat::from_rotation_y(std::f32::consts::PI);
    body.translation = at.rotation * (shape.hips - Vec3::Y * (RIDE + PELVIS * SCALE)) - Vec3::Y * 0.3;
    // The view swings round behind the car as it moves, unless the person is looking about.
    let ahead = at.rotation * Vec3::NEG_Z;
    let speed = velocity.linear.dot(ahead);
    if speed > 2.0 && (look.idle_s > 1.0 || options.tour.is_some()) {
        let behind = (-ahead.x).atan2(-ahead.z);
        let off = (behind - look.yaw + std::f32::consts::PI).rem_euclid(std::f32::consts::TAU) - std::f32::consts::PI;
        look.yaw += off * (1.0 - (-3.0 * time.delta_secs()).exp());
    }
}

/// Rapier weighs a new car in its first step, but wheels push before the step. Without a weight their
/// push is not a number, and stays so: a car gets its wheels once it has begun to fall.
fn put_on_wheels(mut commands: Commands, cars: Query<(Entity, &Shape, &Velocity), Without<RayCastVehicleController>>) {
    for (car, shape, velocity) in &cars {
        if velocity.linear != Vec3::ZERO {
            commands
                .entity(car)
                .insert(RayCastVehicleController::new(shape.wheels()));
        }
    }
}

fn chassis(shape: Shape) -> impl Bundle {
    (
        shape,
        RigidBody::Dynamic,
        TransformInterpolation::default(),
        Velocity::zero(),
        Ccd::enabled(),
        // Asleep, it would not notice reverse gear.
        Sleeping::disabled(),
        Damping {
            linear_damping: 0.02,
            angular_damping: 0.6,
        },
        // Low, so that it leans in a turn rather than rolling over, and as heavy on each axle.
        AdditionalMassProperties::MassProperties(MassProperties {
            local_center_of_mass: Vec3::new(0.0, -0.22, (shape.front + shape.rear) / 2.0),
            mass: MASS,
            principal_inertia: Vec3::new(2000.0, 2200.0, 600.0),
            ..default()
        }),
    )
}

fn shells(shape: &Shape) -> [impl Bundle + use<>; 2] {
    let Vec3 { x, y, z } = shape.size / 2.0;
    let cabin = y - 0.49;
    [
        (Collider::round_cuboid(x - 0.1, 0.2, z - 0.1, 0.1), 0.04, 0.0),
        (Collider::cuboid(x - 0.29, cabin, z * 0.32), 0.33 + cabin, 0.4),
    ]
    .map(|(shape, y, z)| {
        (
            shape,
            ColliderMassProperties::Mass(0.0),
            Friction::coefficient(0.3),
            Transform::from_xyz(0.0, y, z),
        )
    })
}

fn build(
    commands: &mut Commands,
    meshes: &mut Assets<Mesh>,
    materials: &mut Assets<StandardMaterial>,
    place: Transform,
    finishes: &crate::finish::Finishes,
) {
    // No clear coat: its shader takes seconds to compile, on the spot.
    let mut material = |kind, r, g, b, roughness, metallic| {
        materials.add(finishes.tint(
            kind,
            StandardMaterial {
                base_color: Color::linear_rgb(r, g, b),
                perceptual_roughness: roughness,
                metallic,
                ..default()
            },
        ))
    };
    let paint = material("paint", 0.23, 0.012, 0.012, 0.5, 0.0);
    let glass = material("glass", 0.01, 0.012, 0.014, 0.05, 0.0);
    let black = material("rubber", 0.012, 0.012, 0.013, 0.8, 0.0);
    let metal = material("zinc", 0.45, 0.46, 0.48, 0.3, 0.9);
    let white = material("lens", 0.85, 0.87, 0.9, 0.15, 0.0);
    let red = material("lens", 0.35, 0.01, 0.01, 0.2, 0.0);
    // The simple car in a world without street models also needs a clear cabin.
    let mut window = materials.get_mut(&glass).expect("new cabin material");
    window.alpha_mode = AlphaMode::Blend;
    window.base_color.set_alpha(0.26);
    // Along the car from the front: how far, from and to what height, and half as wide below and above.
    let body = meshes.add(loft(&[
        [-2.22, -0.18, 0.02, 0.72, 0.68],
        [-2.12, -0.30, 0.12, 0.84, 0.76],
        [-1.35, -0.32, 0.24, 0.88, 0.82],
        [-0.75, -0.32, 0.32, 0.89, 0.83],
        [1.45, -0.32, 0.37, 0.89, 0.82],
        [2.05, -0.28, 0.36, 0.86, 0.78],
        [2.20, -0.12, 0.28, 0.78, 0.72],
    ]));
    let cabin = meshes.add(loft(&[
        [-0.85, 0.25, 0.29, 0.76, 0.74],
        [-0.05, 0.30, 0.80, 0.80, 0.60],
        [0.85, 0.32, 0.82, 0.80, 0.60],
        [1.70, 0.33, 0.38, 0.76, 0.72],
    ]));
    let roof = meshes.add(loft(&[
        [-0.10, 0.77, 0.80, 0.63, 0.58],
        [0.05, 0.78, 0.84, 0.63, 0.57],
        [0.75, 0.80, 0.86, 0.63, 0.57],
        [0.92, 0.77, 0.81, 0.63, 0.58],
    ]));
    let block = |x: f32, y: f32, z: f32| Cuboid::new(x, y, z);
    let lamp = meshes.add(block(0.34, 0.09, 0.08));
    let strip = meshes.add(block(1.5, 0.12, 0.06));
    let disc = |r: f32, w: f32| {
        Cylinder::new(r, w)
            .mesh()
            .resolution(28)
            .build()
            .rotated_by(Quat::from_rotation_z(std::f32::consts::FRAC_PI_2))
    };
    let (tyre, hub) = (meshes.add(disc(RED.wheel, 0.24)), meshes.add(disc(0.22, 0.25)));
    let arch = meshes.add(disc(0.41, 1.785));
    let spoke = meshes.add(block(0.255, 0.05, 0.4));

    commands
        .spawn((Car, Carried, place, Visibility::default(), chassis(RED)))
        .with_children(|car| {
            for shell in shells(&RED) {
                car.spawn(shell);
            }
            let mut part = |mesh: &Handle<Mesh>, material: &Handle<StandardMaterial>, x, y, z| {
                car.spawn((
                    Mesh3d(mesh.clone()),
                    MeshMaterial3d(material.clone()),
                    as_parked(),
                    Transform::from_xyz(x, y, z),
                ));
            };
            part(&body, &paint, 0.0, 0.0, 0.0);
            part(&cabin, &glass, 0.0, 0.0, 0.0);
            part(&roof, &paint, 0.0, 0.0, 0.0);
            part(&strip, &black, 0.0, -0.16, -2.18);
            part(&strip, &black, 0.0, -0.18, 2.15);
            for side in [-1.0, 1.0] {
                part(&lamp, &white, side * 0.56, 0.03, -2.16);
                part(&lamp, &red, side * 0.58, 0.2, 2.17);
            }
            for end in [-1.0, 1.0] {
                part(&arch, &black, 0.0, -0.26, end * RED.axles() / 2.0);
            }
            for (i, wheel) in RED.wheels().iter().enumerate() {
                car.spawn((WheelOf(i), wheel.local_transform(), Visibility::default()))
                    .with_children(|w| {
                        for (mesh, material, turn) in [
                            (&tyre, &black, 0.0),
                            (&hub, &black, 0.0),
                            (&spoke, &metal, 0.0),
                            (&spoke, &metal, std::f32::consts::FRAC_PI_3),
                            (&spoke, &metal, -std::f32::consts::FRAC_PI_3),
                        ] {
                            w.spawn((
                                Mesh3d(mesh.clone()),
                                MeshMaterial3d(material.clone()),
                                as_parked(),
                                Transform::from_rotation(Quat::from_rotation_x(turn)),
                            ));
                        }
                    });
            }
        });
}

/// A closed skin over four-cornered sections, each `[z, low, high, half width low, half width high]`.
fn loft(sections: &[[f32; 5]]) -> Mesh {
    let rings: Vec<[Vec3; 4]> = sections
        .iter()
        .map(|&[z, low, high, a, b]| {
            [
                Vec3::new(-a, low, z),
                Vec3::new(a, low, z),
                Vec3::new(b, high, z),
                Vec3::new(-b, high, z),
            ]
        })
        .collect();
    let mut corners = Vec::new();
    let mut quad = |a: Vec3, b: Vec3, c: Vec3, d: Vec3| corners.extend([a, b, c, a, c, d]);
    for pair in rings.windows(2) {
        for i in 0..4 {
            let j = (i + 1) % 4;
            quad(pair[0][i], pair[0][j], pair[1][j], pair[1][i]);
        }
    }
    let (front, back) = (rings[0], rings[rings.len() - 1]);
    quad(front[3], front[2], front[1], front[0]);
    quad(back[0], back[1], back[2], back[3]);
    let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, corners)
        .with_computed_flat_normals();
    crate::finish::project(&mut mesh);
    mesh
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_loft_faces_outwards() {
        let mesh = loft(&[[-1.0, -1.0, 1.0, 1.0, 0.8], [1.0, -1.0, 1.0, 1.0, 0.8]]);
        let Some(bevy::mesh::VertexAttributeValues::Float32x2(uv)) = mesh.attribute(Mesh::ATTRIBUTE_UV_0) else {
            panic!("missing paint coordinates")
        };
        for triangle in uv.as_chunks::<3>().0 {
            let [a, b, c] = triangle.map(Vec2::from);
            assert!((b - a).perp_dot(c - a).abs() > 0.00001, "paint must cover the face");
        }
        let points = mesh.attribute(Mesh::ATTRIBUTE_POSITION).unwrap().as_float3().unwrap();
        for t in points.as_chunks::<3>().0 {
            let [a, b, c] = t.map(Vec3::from);
            assert!((b - a).cross(c - a).dot(a + b + c) > 0.0, "{t:?}");
        }
    }

    /// A flat field, a car on it, and a driver.
    struct Track {
        app: App,
        car: Entity,
        dt: f32,
    }

    impl Track {
        fn new(fps: f32) -> Self {
            Self::with(fps, RED)
        }

        fn with(fps: f32, shape: Shape) -> Self {
            let mut app = App::new();
            let dt = 1.0 / fps;
            app.add_plugins((
                MinimalPlugins,
                TransformPlugin,
                AssetPlugin::default(),
                bevy::mesh::MeshPlugin,
                RapierPhysicsPlugin::<NoUserData>::default(),
            ))
            .add_systems(PostUpdate, put_on_wheels.after(PhysicsSet::Writeback))
            .insert_resource(crate::STEP)
            .insert_resource(bevy::time::TimeUpdateStrategy::ManualDuration(
                std::time::Duration::from_secs_f32(dt),
            ));
            app.world_mut().spawn((
                Collider::cuboid(3000.0, 1.0, 3000.0),
                Transform::from_xyz(0.0, -1.0, 0.0),
            ));
            app.finish();
            app.cleanup();
            // The game has long been running when a car comes.
            app.update();
            app.update();
            let car = app
                .world_mut()
                .spawn((
                    chassis(shape),
                    Transform::from_xyz(0.0, RIDE, 0.0),
                    Visibility::default(),
                ))
                .with_children(|c| {
                    for shell in shells(&shape) {
                        c.spawn(shell);
                    }
                })
                .id();
            let mut track = Self { app, car, dt };
            track.until(9.0, (0.0, 0.0, false), |t| t.time() > 2.0);
            track
        }

        fn time(&self) -> f32 {
            self.app.world().resource::<Time>().elapsed_secs()
        }
        fn place(&self) -> Transform {
            *self.app.world().get::<Transform>(self.car).unwrap()
        }
        fn velocity(&self) -> Velocity {
            *self.app.world().get::<Velocity>(self.car).unwrap()
        }
        fn speed(&self) -> f32 {
            self.velocity().linear.length()
        }
        fn up(&self) -> f32 {
            (self.place().rotation * Vec3::Y).y
        }

        /// Drives until `done`, and gives the seconds and metres it took; panics after `most` seconds.
        fn until(&mut self, most: f32, hands: (f32, f32, bool), done: impl Fn(&Self) -> bool) -> (f32, f32) {
            let (start, from) = (self.time(), self.place().translation);
            while !done(self) {
                assert!(self.time() - start < most, "still going at {} m/s", self.speed());
                let (dt, facing) = (self.dt, self.place().rotation);
                let axles = self.app.world().get::<Shape>(self.car).unwrap().axles();
                let mut car = self.app.world_mut().entity_mut(self.car);
                let wheeled = car.get_components_mut::<(&mut RayCastVehicleController, &mut Velocity)>();
                let hands = Hands {
                    pedal: hands.0,
                    turn: hands.1,
                    hand: hands.2,
                };
                if let Ok((mut vehicle, mut velocity)) = wheeled {
                    handle(&mut vehicle, &mut velocity, axles, facing, hands, dt);
                }
                self.app.update();
            }
            (self.time() - start, self.place().translation.distance(from))
        }
    }

    #[test]
    fn the_car_handles_well_at_any_frame_rate() {
        let red = [20.0, 40.0, 60.0, 120.0].map(|fps| ("red", RED, fps));
        for (name, shape, fps) in red.into_iter().chain(KINDS.map(|(name, shape)| (name, shape, 50.0))) {
            let mut track = Track::with(fps, shape);
            let stands = track.place().translation.y;
            let (pull, _) = track.until(20.0, (1.0, 0.0, false), |t| t.speed() > 27.8);
            let (_, stop) = track.until(20.0, (-1.0, 0.0, false), |t| t.speed() < 1.0);
            track.until(20.0, (1.0, 0.0, false), |t| t.speed() > 20.0);
            let end = track.time() + 2.0;
            track.until(9.0, (0.3, 1.0, false), |t| t.time() > end);
            let (turns, leans) = (track.velocity().angular.y, track.up().acos().to_degrees());
            track.until(30.0, (0.0, 0.0, false), |t| t.velocity().angular.length() < 0.02);
            track.until(30.0, (1.0, 0.0, false), |t| t.speed() > 15.0);
            let before = track.place().rotation;
            let end = track.time() + 1.2;
            track.until(9.0, (0.0, 1.0, true), |t| t.time() > end);
            let slides = before.angle_between(track.place().rotation).to_degrees();
            println!(
                "{name} at {fps} fps: stands {stands:.2} m, 100 km/h in {pull:.1} s, stops in {stop:.0} m, \
                 turns {turns:.2} rad/s leaning {leans:.1} deg, handbrake turns {slides:.0} deg"
            );
            assert!((stands - RIDE).abs() < 0.06, "stands at {stands}");
            assert!((3.0..4.6).contains(&pull), "100 km/h in {pull} s");
            assert!((22.0..36.0).contains(&stop), "stops in {stop} m");
            assert!((0.3..0.7).contains(&turns), "turns at {turns} rad/s");
            assert!(leans < 6.0, "leans {leans} degrees");
            assert!(
                (50.0..200.0).contains(&slides),
                "the handbrake turns it {slides} degrees"
            );
        }
    }

    #[test]
    fn a_car_appears_only_where_it_fits() {
        let mut track = Track::new(60.0);
        let world = track.app.world_mut();
        // The person stands 1 m in front of a long wall, back to it.
        world.spawn((Collider::cuboid(30.0, 5.0, 0.5), Transform::from_xyz(100.0, 5.0, 1.5)));
        track.app.update();
        track.app.update();
        let world = track.app.world_mut();
        let mut context = bevy::ecs::system::SystemState::<ReadRapierContext>::new(world);
        let context = context.get(world).unwrap();
        let rapier = context.single().unwrap();
        let place = room(
            &rapier,
            QueryFilter::default(),
            Vec3::new(100.0, HALF_HEIGHT, 0.0),
            0.0,
            &RED,
        )
        .unwrap();
        let back = place.translation + place.rotation * Vec3::Z * 2.2;
        assert!(
            back.z < 1.0 && place.translation.z < 0.2,
            "in or behind the wall: {place:?}"
        );
        assert!(
            place.translation.distance(Vec3::new(100.0, 0.0, 0.0)) < 3.5,
            "far off: {place:?}"
        );
        assert!(
            (place.rotation * Vec3::NEG_Z).z < -0.9,
            "not facing as they look: {place:?}"
        );
        // Looking at the wall from near by, the car comes along it, not into it.
        let turned = std::f32::consts::PI;
        let place = room(
            &rapier,
            QueryFilter::default(),
            Vec3::new(100.0, HALF_HEIGHT, -2.0),
            turned,
            &RED,
        )
        .unwrap();
        assert!(
            (place.rotation * Vec3::NEG_Z).z.abs() < 0.1,
            "facing the wall: {place:?}"
        );
    }

    #[test]
    fn a_paused_car_keeps_its_speed() {
        let mut track = Track::new(60.0);
        track.until(20.0, (1.0, 0.0, false), |t| t.speed() > 10.0);
        let world = track.app.world_mut();
        world.run_system_cached(crate::menu::stop_world).unwrap();
        let (speed, at) = (track.speed(), track.place().translation);
        for _ in 0..60 {
            track.app.update();
        }
        assert_eq!((track.speed(), track.place().translation), (speed, at));
    }

    #[test]
    fn on_a_hill_a_car_still_faces_as_they_look() {
        let mut track = Track::new(60.0);
        // A street that climbs 18 % to the north, clear of the flat ground.
        let slope = 0.18f32.atan();
        track.app.world_mut().spawn((
            Collider::cuboid(40.0, 0.5, 40.0),
            Transform::from_xyz(300.0, 30.0, 0.0).with_rotation(Quat::from_rotation_x(slope)),
        ));
        track.app.update();
        track.app.update();
        let world = track.app.world_mut();
        let mut context = bevy::ecs::system::SystemState::<ReadRapierContext>::new(world);
        let context = context.get(world).unwrap();
        let rapier = context.single().unwrap();
        for yaw in [0.0, std::f32::consts::PI] {
            let from = Vec3::new(300.0, 30.6 + HALF_HEIGHT, 0.0);
            let place = room(&rapier, QueryFilter::default(), from, yaw, &RED).unwrap();
            let ahead = place.rotation * Vec3::NEG_Z;
            assert!(
                ahead.dot(Quat::from_rotation_y(yaw) * Vec3::NEG_Z) > 0.95,
                "looking {yaw}: {place:?}"
            );
            assert!(
                (ahead.y.abs() - slope.sin()).abs() < 0.03,
                "not along the slope: {place:?}"
            );
        }
    }

    #[test]
    fn the_nearest_car_is_the_one_to_get_into() {
        let [close, far, gone] = [1, 2, 3].map(|i| Entity::from_raw_u32(i).unwrap());
        let at = |x: f32| Vec3::X * x;
        let cars = [(far, at(20.0)), (close, at(4.0)), (gone, at(90.0))];
        let choose = |own, cars: &[(Entity, Vec3)]| nearest(Vec3::ZERO, own, cars.iter().copied()).0;
        assert_eq!(choose(None, &cars), Choice::Parked(close));
        assert_eq!(choose(Some(at(3.0)), &cars), Choice::Own);
        assert_eq!(choose(Some(at(30.0)), &cars), Choice::Parked(close));
        // One's own car comes from anywhere, a stranger's does not.
        assert_eq!(choose(Some(at(500.0)), &cars[2..]), Choice::Own);
        assert_eq!(choose(None, &cars[2..]), Choice::New);
    }

    #[test]
    fn the_wheels_of_a_car_that_stood_on_the_road_turn() {
        let mut track = Track::new(60.0);
        track.until(9.0, (1.0, 0.0, false), |t| t.speed() > 5.0);
        for wheel in &track
            .app
            .world()
            .get::<RayCastVehicleController>(track.car)
            .unwrap()
            .wheels
        {
            assert!(wheel.state.rotation.abs() > 1.0, "turned by {}", wheel.state.rotation);
        }
    }
}
