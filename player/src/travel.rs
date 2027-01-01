//! The way to another place: up until both places are in view, across, and down again. The farther
//! they lie apart the higher it goes, from a few hundred metres within a city to the whole Earth.

use bevy::{math::DVec2, prelude::*, time::Real};
use bevy_rapier3d::prelude::*;

use crate::{
    geo::{EARTH_M, Frame},
    options::Place,
    release::Page,
    stream::{Carried, Ground, REACH, StreamSet, Streaming, Viewer},
    walker::{self, GoTo, Look},
};

/// How much of the way is made by moving across and how much by going up: the view that seems smoothest to
/// most people (van Wijk and Nuij, 2003).
const RHO: f64 = 1.4;
/// Seconds for the shortest way, and for each step of the path's own length on top.
const AT_LEAST_S: f64 = 1.6;
const STEP_S: f64 = 0.2;
/// The Earth turns below no faster than this, degrees a second. Between continents the flight takes longer for it.
const TURN: f64 = 40.0;
/// The path is worked out for no less height above the ground than this, metres.
const LOW: f64 = 30.0;
/// It waits here for the ground to arrive, but not for longer than this.
const WAITS_AT: f64 = 250.0;
const WAITS_S: f32 = 20.0;

/// The flight that is on, if one is.
#[derive(Resource, Default)]
pub struct Travel(Option<Trip>);

struct Trip {
    to: Place,
    from: End,
    until: End,
    /// How far along, in seconds, and how long it has waited.
    at: f64,
    waited: f32,
}

/// Where the camera is at one end of a flight.
#[derive(Clone, Copy)]
struct End {
    lonlat: DVec2,
    /// Metres above the ground there, and the height of that.
    above: f64,
    ground: f64,
    yaw: f32,
    pitch: f32,
}

pub fn plugin(app: &mut App) {
    app.init_resource::<Travel>()
        .add_systems(Update, (depart, fly).chain().before(walker::enter).before(StreamSet));
}

pub fn under_way(travel: Res<Travel>) -> bool {
    travel.on()
}

impl Travel {
    pub fn on(&self) -> bool {
        self.0.is_some()
    }
}

/// Takes what the menu asks for, unless the way there leads higher than this world is made to be seen from.
fn depart(
    mut travel: ResMut<Travel>,
    mut go: ResMut<GoTo>,
    streaming: Res<Streaming>,
    viewer: Res<Viewer>,
    look: Res<Look>,
    frame: Res<Frame>,
    camera: Single<&Transform, (With<Camera3d>, With<Carried>)>,
) {
    let (Some(to), true) = (go.0, streaming.around()) else {
        return;
    };
    let (lonlat, height) = frame.to_earth(camera.translation);
    let ground = viewer.floor as f64;
    let from = End {
        lonlat,
        above: (height - ground).max(2.0),
        ground,
        yaw: look.yaw,
        pitch: look.pitch,
    };
    let trip = Trip::new(from, to);
    if streaming.whole || trip.path().highest() < REACH as f64 / 2.0 {
        travel.0 = Some(trip);
        go.0 = None;
    }
}

fn fly(
    mut travel: ResMut<Travel>,
    mut go: ResMut<GoTo>,
    mut viewer: ResMut<Viewer>,
    mut camera: Single<&mut Transform, (With<Camera3d>, With<Carried>)>,
    (streaming, pages): (Res<Streaming>, Res<Assets<Page>>),
    frame: Res<Frame>,
    context: ReadRapierContext,
    time: Res<Time<Real>>,
    (keys, buttons, touches): (Res<ButtonInput<KeyCode>>, Res<ButtonInput<MouseButton>>, Res<Touches>),
) {
    let Some(trip) = &mut travel.0 else { return };
    let dt = time.delta_secs().min(0.05);
    let path = trip.path();
    let pressed = keys.get_just_pressed().next().is_some()
        || buttons.get_just_pressed().next().is_some()
        || touches.any_just_pressed();
    let (at, above) = path.at(trip.part());
    if at > 0.999 {
        let there = frame.to_scene(trip.to.lonlat, 0.0);
        let solid = streaming.ground(trip.to.lonlat, &pages) != Ground::Coming;
        // The lowest ground of the tile below until what one will stand on is there.
        let down = Ray3d::new(there + Vec3::Y * 9_500.0, Dir3::NEG_Y);
        let hit =
            context.single().ok().filter(|_| solid).and_then(|world| {
                world.cast_ray(down.origin, *down.direction, 12_000.0, true, QueryFilter::only_fixed())
            });
        let ground = hit.map_or(viewer.floor, |(_, far)| down.origin.y - far) as f64;
        trip.until.ground += (ground - trip.until.ground) * (1.0 - (-6.0 * dt as f64).exp());
        if let Some(height) = trip.to.height {
            trip.until.above = (height as f64 - trip.until.ground).max(2.0);
        }
        if !solid && above < WAITS_AT && trip.waited < WAITS_S {
            trip.waited += dt;
        } else {
            trip.advance(dt as f64);
        }
    } else {
        trip.advance(dt as f64);
    }
    if trip.at >= path.seconds() || (pressed && trip.at > 0.3) {
        go.0 = Some(trip.to);
        travel.0 = None;
        return;
    }
    let view = trip.view();
    camera.translation = frame.to_scene(view.lonlat, view.ground + view.above);
    camera.rotation =
        frame.orientation(view.lonlat) * Quat::from_rotation_y(view.yaw) * Quat::from_rotation_x(view.pitch);
    viewer.position = camera.translation;
    viewer.velocity = Vec3::ZERO;
}

impl Trip {
    fn new(from: End, to: Place) -> Self {
        let (yaw, pitch) = (-to.heading_deg.to_radians(), to.pitch_deg.to_radians());
        // The camera ends up behind the person's shoulder.
        let back = Quat::from_rotation_y(yaw) * Quat::from_rotation_x(pitch) * Vec3::Z * 5.5;
        let degree = crate::geo::metres_per_degree(to.lonlat.y);
        let until = End {
            lonlat: to.lonlat + DVec2::new(back.x as f64, -back.z as f64) / degree,
            above: to
                .height
                .map_or((2.0 + back.y as f64).max(1.0), |height| (height as f64).max(2.0)),
            ground: 0.0,
            yaw,
            pitch,
        };
        Self {
            to,
            from,
            until,
            at: 0.0,
            waited: 0.0,
        }
    }

    fn path(&self) -> Path {
        let far = angle(self.from.lonlat, self.until.lonlat) * EARTH_M;
        Path::new(self.from.above, self.until.above, far)
    }

    /// How far along, from 0 to 1: it sets off and arrives gently.
    fn part(&self) -> f64 {
        self.part_at(self.at)
    }

    fn part_at(&self, at: f64) -> f64 {
        let t = (at / self.path().seconds()).clamp(0.0, 1.0);
        t * t * (3.0 - 2.0 * t)
    }

    fn advance(&mut self, dt: f64) {
        let path = self.path();
        let across = |at: f64| path.at(self.part_at(at)).0 * (path.far / EARTH_M).to_degrees();
        let turn = (across(self.at + dt) - across(self.at)).abs();
        self.at += dt * (TURN * dt / turn.max(1e-9)).min(1.0);
    }

    fn view(&self) -> End {
        let (from, until) = (&self.from, &self.until);
        let (across, above) = self.path().at(self.part());
        // It looks down once it is well above where it set off, and up again only as it arrives.
        let level = |low: f64| 1.0 - smooth((above / low.max(LOW)).ln() / 10f64.ln());
        let (leaves, arrives) = (level(from.above), level(until.above));
        let down = -1.5;
        let pitch = if across < 0.5 {
            down + (from.pitch - down) * leaves as f32
        } else {
            down + (until.pitch - down) * arrives as f32
        };
        let turn =
            (until.yaw - from.yaw + std::f32::consts::PI).rem_euclid(std::f32::consts::TAU) - std::f32::consts::PI;
        End {
            lonlat: between(from.lonlat, until.lonlat, across),
            above,
            ground: from.ground + (until.ground - from.ground) * across,
            yaw: from.yaw + turn * smooth(across) as f32,
            pitch,
        }
    }
}

fn smooth(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn upward(lonlat: DVec2) -> bevy::math::DVec3 {
    let ((a, b), (c, d)) = (lonlat.x.to_radians().sin_cos(), lonlat.y.to_radians().sin_cos());
    bevy::math::DVec3::new(d * b, d * a, c)
}

fn angle(a: DVec2, b: DVec2) -> f64 {
    let (a, b) = (upward(a), upward(b));
    a.cross(b).length().atan2(a.dot(b))
}

/// A place on the shortest way from one to another.
fn between(a: DVec2, b: DVec2, t: f64) -> DVec2 {
    let far = angle(a, b);
    if far < 1e-9 {
        return a + (b - a) * t;
    }
    let p = (upward(a) * ((1.0 - t) * far).sin() + upward(b) * (t * far).sin()) / far.sin().max(1e-9);
    DVec2::new(p.y.atan2(p.x), p.z.atan2(p.x.hypot(p.y))) * 1f64.to_degrees()
}

/// The path over flat ground: how far across, and how high.
struct Path {
    low: [f64; 2],
    part: [f64; 2],
    far: f64,
    begins: f64,
    length: f64,
}

impl Path {
    fn new(from: f64, until: f64, far: f64) -> Self {
        let low = [from.max(LOW), until.max(LOW)];
        let [a, b] = low;
        let (begins, length) = if far < 1.0 {
            (0.0, (b / a).ln().abs() / RHO)
        } else {
            let (r2, up) = (RHO * RHO, b * b - a * a);
            let start = |w: f64, sign: f64| {
                let v = (up + sign * r2 * r2 * far * far) / (2.0 * w * r2 * far);
                -v.asinh()
            };
            let (r0, r1) = (start(a, 1.0), start(b, -1.0));
            (r0, (r1 - r0) / RHO)
        };
        Self {
            low,
            part: [from / a, until / b],
            far,
            begins,
            length,
        }
    }

    fn seconds(&self) -> f64 {
        AT_LEAST_S + STEP_S * self.length
    }

    /// How much of the way across, 0 to 1, and how high above the ground, metres, at a part of it.
    fn at(&self, t: f64) -> (f64, f64) {
        let [a, b] = self.low;
        let (across, high) = if self.far < 1.0 {
            (t, a * (b / a).powf(t))
        } else {
            let r = self.begins + RHO * t * self.length;
            let across = a / (RHO * RHO) * (self.begins.cosh() * r.tanh() - self.begins.sinh());
            ((across / self.far).clamp(0.0, 1.0), a * self.begins.cosh() / r.cosh())
        };
        // Lower than `LOW` only right at an end.
        let near = |t: f64| t.powi(8);
        (
            across,
            high * self.part[0].powf(near(1.0 - t)) * self.part[1].powf(near(t)),
        )
    }

    fn highest(&self) -> f64 {
        (0..=64).map(|i| self.at(i as f64 / 64.0).1).fold(0.0, f64::max)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_way_begins_and_ends_where_it_should_and_goes_higher_the_farther_it_is() {
        let mut before = 0.0;
        for far in [300.0, 3_000.0, 300_000.0, 9_000_000.0] {
            let path = Path::new(4.0, 900.0, far);
            let ((a, low), (b, high)) = (path.at(0.0), path.at(1.0));
            assert!(a.abs() < 1e-6 && (b - 1.0).abs() < 1e-6, "{far}: {a} to {b}");
            assert!(
                (low - 4.0).abs() < 1e-6 && (high - 900.0).abs() < 1e-3,
                "{far}: {low}, {high}"
            );
            assert!(path.highest() > before, "{far}: {}", path.highest());
            before = path.highest();
            assert!((1.6..6.0).contains(&path.seconds()), "{far}: {}", path.seconds());
        }
        // Within a city a few kilometres up, between continents thousands.
        assert!((1_000.0..5_000.0).contains(&Path::new(4.0, 4.0, 4_000.0).highest()));
        assert!(before > 4_000_000.0);
    }

    #[test]
    fn the_earth_turns_slowly_enough_to_follow() {
        let flight = |to: DVec2| {
            let from = End {
                lonlat: DVec2::new(10.0, 20.0),
                above: 4.0,
                ground: 0.0,
                yaw: 0.0,
                pitch: 0.0,
            };
            let to = Place {
                lonlat: to,
                height: None,
                heading_deg: 0.0,
                pitch_deg: 0.0,
            };
            let mut trip = Trip::new(from, to);
            let (dt, mut frames, mut fastest) = (1.0 / 60.0, 0, 0.0f64);
            while trip.at < trip.path().seconds() {
                let before = trip.view().lonlat;
                trip.advance(dt);
                fastest = fastest.max(angle(before, trip.view().lonlat).to_degrees() / dt);
                frames += 1;
            }
            (fastest, frames as f64 * dt, trip.path().seconds())
        };
        let (fastest, took, _) = flight(DVec2::new(120.0, -10.0));
        assert!(fastest < TURN * 1.1, "{fastest} degrees a second");
        assert!((6.0..12.0).contains(&took), "{took} s");
        // Nothing is slower within a city.
        let (_, took, path) = flight(DVec2::new(10.05, 20.02));
        assert!((took - path).abs() < 0.05, "{took} s, {path} s");
    }

    #[test]
    fn it_takes_the_short_way_around_the_earth() {
        let half = between(DVec2::new(170.0, 0.0), DVec2::new(-170.0, 0.0), 0.5);
        assert!((half.x.abs() - 180.0).abs() < 1e-9 && half.y.abs() < 1e-9, "{half}");
        assert!((angle(DVec2::ZERO, DVec2::new(0.0, 90.0)).to_degrees() - 90.0).abs() < 1e-9);
    }
}
