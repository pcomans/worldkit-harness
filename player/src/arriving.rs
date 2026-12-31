//! A small sign in a corner while buildings close by are still on their way, so that a plain or missing one
//! is not taken for a fault: "Loading buildings", beside two that stand, with their windows, and the
//! outline of a third. It blinks softly.

use std::{f32::consts::TAU, time::Duration};

use bevy::{prelude::*, time::common_conditions::on_real_timer};

use crate::{
    opening::Opening,
    options::Options,
    stream::{Streaming, Viewer},
    structures::Instance,
    touch::{Clear, FREE, fingers},
};

/// How often to look around.
const LOOK: Duration = Duration::from_millis(250);
/// What comes sooner than this is no news.
const LATE_S: f32 = 1.0;
/// On a drive one place is there and the next is not: the mark stays through such gaps.
const QUIET_S: f32 = 1.5;
const FADE_S: f32 = 0.5;
/// From bright to bright: slow enough to play on beside it.
const BLINK_S: f32 = 1.6;
/// What the blink leaves of the words and the buildings. The plate behind them stays.
const DIM: f32 = 0.3;

#[derive(Resource, Default)]
struct Mark {
    up: bool,
    /// When things last were as the mark says.
    agreed: f32,
}

impl Mark {
    fn look(&mut self, arriving: bool, now: f32) {
        if arriving == self.up {
            self.agreed = now;
        } else if now - self.agreed >= if self.up { QUIET_S } else { LATE_S } {
            self.up = arriving;
            self.agreed = now;
        }
    }
}

/// A piece of the mark, once it is fully there.
#[derive(Component)]
struct Ink {
    fill: Color,
    edge: Color,
    blinks: bool,
}

impl Ink {
    fn new(fill: Color) -> Self {
        Self {
            fill,
            edge: Color::NONE,
            blinks: true,
        }
    }
}

pub fn plugin(app: &mut App) {
    // Pictures and films show the world alone.
    if app.world().resource::<Options>().scripted() {
        return;
    }
    app.init_resource::<Mark>()
        .add_systems(Startup, draw)
        .add_systems(Update, (look.run_if(on_real_timer(LOOK)), fade).chain());
}

fn draw(mut commands: Commands) {
    // With a keyboard, under the frame rate.
    let corner = if fingers() { FREE } else { Vec2::new(16.0, 40.0) };
    let plate = commands
        .spawn((
            Ink {
                blinks: false,
                ..Ink::new(Color::srgba(0.0, 0.0, 0.0, 0.65))
            },
            Node {
                position_type: PositionType::Absolute,
                right: px(corner.x),
                top: px(corner.y),
                padding: UiRect::axes(px(10), px(8)),
                column_gap: px(3),
                align_items: AlignItems::End,
                border_radius: BorderRadius::all(px(6)),
                ..default()
            },
        ))
        .id();
    commands.spawn(Clear).add_child(plate);
    // Windows tell those that stand from bars in a chart.
    for (height, fill, rows) in [(18, Color::WHITE, 2), (30, Color::WHITE, 4), (24, Color::NONE, 0)] {
        let building = commands
            .spawn((
                Ink {
                    edge: Color::WHITE,
                    ..Ink::new(fill)
                },
                Node {
                    width: px(14),
                    height: px(height),
                    border: UiRect::all(px(1.5)),
                    ..default()
                },
                ChildOf(plate),
            ))
            .id();
        for (row, left) in (0..rows).flat_map(|row| [(row, 1.5), (row, 6.5)]) {
            commands.spawn((
                Ink::new(Color::srgba(0.0, 0.0, 0.0, 0.75)),
                Node {
                    position_type: PositionType::Absolute,
                    left: px(left),
                    top: px(2.0 + 6.0 * row as f32),
                    width: px(3),
                    height: px(3),
                    ..default()
                },
                ChildOf(building),
            ));
        }
    }
    commands.spawn((
        Ink::new(Color::WHITE),
        Text::new("Loading\nbuildings"),
        TextFont {
            font_size: FontSize::Px(14.0),
            ..default()
        },
        TextColor(Color::NONE),
        Node {
            margin: UiRect::left(px(7)),
            ..default()
        },
        ChildOf(plate),
    ));
}

fn look(
    mut mark: ResMut<Mark>,
    opening: Res<Opening>,
    streaming: Res<Streaming>,
    viewer: Res<Viewer>,
    clusters: Query<(&crate::clusters::TileModels, &InheritedVisibility)>,
    buildings: Query<(&Instance, &GlobalTransform, &InheritedVisibility)>,
    time: Res<Time<Real>>,
) {
    let arriving = opening.over
        && (streaming.arriving()
            || clusters.iter().any(|(c, v)| c.late && v.get())
            || buildings
                .iter()
                .any(|(building, at, seen)| building.arriving(at, viewer.position) && seen.get()));
    mark.look(arriving, time.elapsed_secs());
}

fn fade(
    mark: Res<Mark>,
    time: Res<Time<Real>>,
    mut shown: Local<f32>,
    mut lit: Local<f32>,
    mut pieces: Query<(&Ink, &mut BackgroundColor, &mut BorderColor, Option<&mut TextColor>)>,
) {
    if !mark.up && *shown == 0.0 {
        return;
    }
    // Each time it comes up it starts bright.
    *lit = if *shown == 0.0 { 0.0 } else { *lit + time.delta_secs() };
    let step = time.delta_secs() / FADE_S;
    *shown += (f32::from(mark.up) - *shown).clamp(-step, step);
    let blink = DIM.lerp(1.0, 0.5 + 0.5 * (*lit * TAU / BLINK_S).cos());
    for (ink, mut ground, mut border, words) in &mut pieces {
        let part = *shown * if ink.blinks { blink } else { 1.0 };
        let part = |color: Color| color.with_alpha(color.alpha() * part);
        if let Some(mut words) = words {
            words.0 = part(ink.fill);
        } else {
            ground.0 = part(ink.fill);
        }
        *border = BorderColor::all(part(ink.edge));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// How the mark changed, and when, over looks at these times.
    fn changes(looks: impl Iterator<Item = (f32, bool)>) -> Vec<(f32, bool)> {
        let mut mark = Mark::default();
        let mut out = Vec::new();
        for (now, arriving) in looks {
            let was = mark.up;
            mark.look(arriving, now);
            if mark.up != was {
                out.push((now, mark.up));
            }
        }
        out
    }

    fn every_look(until: f32, arriving: impl Fn(f32) -> bool) -> Vec<(f32, bool)> {
        let looks = (0..(until * 4.0) as u32).map(|i| i as f32 / 4.0);
        changes(looks.map(|now| (now, arriving(now))))
    }

    #[test]
    fn a_short_load_goes_unmentioned_and_a_long_one_does_not() {
        assert_eq!(every_look(20.0, |now| (10.0..10.75).contains(&now)), []);
        let long = every_look(20.0, |now| (10.0..15.0).contains(&now));
        assert_eq!(long, [(10.75, true), (16.25, false)]);
    }

    #[test]
    fn it_does_not_flicker_on_a_drive() {
        // One place after the other: there for a second, then missing for two.
        let drive = every_look(60.0, |now| now < 40.0 && now % 3.0 >= 1.0);
        assert_eq!(drive.len(), 2, "{drive:?}");
        // Each comes in time.
        assert_eq!(every_look(60.0, |now| now % 3.0 >= 2.5), []);
    }
}
