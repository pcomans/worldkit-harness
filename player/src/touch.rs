//! Playing with thumbs: a stick, a few buttons, and a drag anywhere else to look around. They press
//! the keys a keyboard would, so the rest of the game knows only keys. Steering alone also asks how
//! far the thumb leans: a key turns the wheels all the way.

use bevy::{input::touch::TouchInput, prelude::*};

use crate::{car::Lean, menu::Screen, walker::Look};

/// The stick's middle, from the left and bottom edges, and how far it moves.
const STICK: Vec2 = Vec2::new(92.0, 104.0);
const THROW: f32 = 58.0;
const KNOB: f32 = 26.0;
/// How far a drag turns the view, radians a pixel.
const TURN: f32 = 0.006;
const BUTTON: f32 = 58.0;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Does {
    Stick,
    Press(KeyCode),
    Menu,
}

/// Each button's middle: from the right and bottom edges, or from the right and top one.
const BUTTONS: [(&str, Does, Vec2, bool); 4] = [
    ("Up", Does::Press(KeyCode::Space), Vec2::new(52.0, 138.0), false),
    ("Down", Does::Press(KeyCode::KeyC), Vec2::new(52.0, 66.0), false),
    ("Car", Does::Press(KeyCode::KeyF), Vec2::new(124.0, 66.0), false),
    ("Menu", Does::Menu, Vec2::new(46.0, 46.0), true),
];
/// Free of all of them, from the right and top edges: under the Menu button.
pub const FREE: Vec2 = Vec2::new(23.0, 85.0);

/// Fills the screen, less what a phone's camera and round corners cover.
#[derive(Component)]
#[require(Node = everywhere())]
pub struct Clear;

fn everywhere() -> Node {
    Node {
        position_type: PositionType::Absolute,
        width: percent(100),
        height: percent(100),
        ..default()
    }
}

#[derive(Component)]
struct Pad;

#[derive(Component)]
struct Knob;

/// Is it played by touch?
#[cfg(not(target_arch = "wasm32"))]
pub fn fingers() -> bool {
    false
}

/// Is it played by touch? The page asks the browser, once. Its workers cannot, and are told.
#[cfg(target_arch = "wasm32")]
pub fn fingers() -> bool {
    *FINGERS.get_or_init(|| {
        web_sys::window()
            .and_then(|page| page.match_media("(pointer: coarse)").ok().flatten())
            .is_some_and(|fingers| fingers.matches())
    })
}

#[cfg(target_arch = "wasm32")]
pub static FINGERS: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

/// The part of the window nothing of the device covers.
#[cfg(not(target_arch = "wasm32"))]
fn clear(window: &Window) -> Rect {
    Rect::from_corners(Vec2::ZERO, window.size())
}

/// The part of the window nothing of the device covers. Only the page's styles know it.
#[cfg(target_arch = "wasm32")]
fn clear(_: &Window) -> Rect {
    let page = web_sys::window().unwrap().document().unwrap();
    let clear = page.get_element_by_id("clear").unwrap().get_bounding_client_rect();
    let at = |x: f64, y: f64| Vec2::new(x as f32, y as f32);
    Rect::from_corners(at(clear.left(), clear.top()), at(clear.right(), clear.bottom()))
}

fn fit(window: Single<&Window>, mut nodes: Query<&mut Node, With<Clear>>) {
    let clear = clear(&window);
    for mut node in &mut nodes {
        node.set_if_neq(Node {
            left: px(clear.min.x),
            top: px(clear.min.y),
            width: px(clear.width()),
            height: px(clear.height()),
            ..everywhere()
        });
    }
}

pub fn plugin(app: &mut App) {
    if !fingers() {
        return;
    }
    app.add_systems(Startup, draw)
        .add_systems(Update, fit)
        .add_systems(
            PreUpdate,
            play.after(crate::tour::hand_over)
                .before(crate::tour::play)
                .run_if(in_state(Screen::Playing)),
        )
        .add_systems(
            OnEnter(Screen::Playing),
            |mut pad: Query<&mut Visibility, With<Pad>>| {
                pad.iter_mut().for_each(|mut v| *v = Visibility::Inherited);
            },
        )
        .add_systems(OnExit(Screen::Playing), |mut pad: Query<&mut Visibility, With<Pad>>| {
            pad.iter_mut().for_each(|mut v| *v = Visibility::Hidden);
        });
}

fn draw(mut commands: Commands) {
    let round = |size: f32| Node {
        position_type: PositionType::Absolute,
        width: px(size),
        height: px(size),
        border: UiRect::all(px(2)),
        border_radius: BorderRadius::MAX,
        justify_content: JustifyContent::Center,
        align_items: AlignItems::Center,
        ..default()
    };
    let (glass, rim) = (Color::srgba(0.0, 0.0, 0.0, 0.25), Color::srgba(1.0, 1.0, 1.0, 0.55));
    let mut stick = round(THROW * 2.0);
    (stick.left, stick.bottom) = (px(STICK.x - THROW), px(STICK.y - THROW));
    let pad = commands.spawn((Pad, Clear)).id();
    commands
        .spawn((stick, BackgroundColor(glass), BorderColor::all(rim), ChildOf(pad)))
        .with_child((Knob, round(KNOB * 2.0), BackgroundColor(rim), UiTransform::IDENTITY));
    for (name, _, middle, top) in BUTTONS {
        let mut node = round(BUTTON);
        node.right = px(middle.x - BUTTON / 2.0);
        *(if top { &mut node.top } else { &mut node.bottom }) = px(middle.y - BUTTON / 2.0);
        commands
            .spawn((node, BackgroundColor(glass), BorderColor::all(rim), ChildOf(pad)))
            .with_child((
                Text::new(name),
                TextFont {
                    font_size: FontSize::Px(14.0),
                    ..default()
                },
            ));
    }
}

/// What a finger that comes down here, in the clear part of the window, is for, unless it looks around.
fn under(at: Vec2, window: Vec2) -> Option<Does> {
    if at.distance(Vec2::new(STICK.x, window.y - STICK.y)) < THROW * 1.4 {
        return Some(Does::Stick);
    }
    BUTTONS
        .iter()
        .find(|(_, _, middle, top)| {
            let y = if *top { middle.y } else { window.y - middle.y };
            at.distance(Vec2::new(window.x - middle.x, y)) < BUTTON * 0.6
        })
        .map(|(_, does, ..)| *does)
}

/// The keys for a push of the stick, as parts of its throw. Pushed all the way it runs.
fn keys_of(push: Vec2) -> impl Iterator<Item = KeyCode> {
    let far = push.length();
    let along = push.normalize_or_zero();
    let on = far > 0.25;
    [
        (along.x > 0.38, KeyCode::KeyD),
        (along.x < -0.38, KeyCode::KeyA),
        (along.y > 0.38, KeyCode::KeyS),
        (along.y < -0.38, KeyCode::KeyW),
        (far > 0.95, KeyCode::ShiftLeft),
    ]
    .into_iter()
    .filter_map(move |(held, key)| (on && held).then_some(key))
}

/// Gentle near the middle, where a thumb meant for straight on wanders, and all the way at the end.
fn lean_of(push: Vec2) -> f32 {
    let x = push.x.clamp(-1.0, 1.0);
    -x * x.abs()
}

fn play(
    touches: Res<Touches>,
    mut news: MessageReader<TouchInput>,
    window: Single<&Window>,
    mut keys: ResMut<ButtonInput<KeyCode>>,
    mut look: ResMut<Look>,
    mut next: ResMut<NextState<Screen>>,
    mut knob: Single<&mut UiTransform, With<Knob>>,
    mut lean: ResMut<Lean>,
    mut held: Local<Vec<KeyCode>>,
) {
    // Bevy keeps how far a finger last moved until something new happens to any finger: taken every
    // frame, a finger at rest would go on turning the view.
    let moved = news.read().count() > 0;
    let clear = clear(&window);
    let size = clear.size();
    let (mut now, mut push) = (Vec::new(), Vec2::ZERO);
    lean.0 = None;
    for touch in touches.iter() {
        // A finger keeps the job it came down for, wherever it goes.
        match under(touch.start_position() - clear.min, size) {
            Some(Does::Stick) => {
                push = (touch.position() - clear.min - Vec2::new(STICK.x, size.y - STICK.y)) / THROW;
                now.extend(keys_of(push));
                lean.0 = Some(lean_of(push));
            }
            Some(Does::Press(key)) => now.push(key),
            Some(Does::Menu) if touches.just_pressed(touch.id()) => next.set(Screen::Paused),
            Some(Does::Menu) => {}
            None if moved && touch.delta() != Vec2::ZERO => look.drag(touch.delta() * TURN),
            None => {}
        }
    }
    let at = push.clamp_length_max(1.0) * THROW;
    knob.translation = Val2::px(at.x, at.y);
    for key in held.iter().filter(|key| !now.contains(key)) {
        keys.release(*key);
    }
    for key in &now {
        keys.press(*key);
    }
    *held = now;
}

#[cfg(test)]
mod tests {
    use bevy::{
        input::{InputPlugin, InputSystems, touch::TouchPhase},
        state::app::StatesPlugin,
    };

    use super::*;

    #[test]
    fn a_drag_turns_as_far_as_the_finger_went_and_rests_when_it_does() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, StatesPlugin, InputPlugin))
            .init_state::<Screen>()
            .init_resource::<Look>()
            .init_resource::<Lean>()
            .add_systems(PreUpdate, play.after(InputSystems));
        let window = app.world_mut().spawn(Window::default()).id();
        app.world_mut().spawn((Knob, UiTransform::default()));
        let mut finger = |phase, x: f32| {
            app.world_mut().write_message(TouchInput {
                phase,
                position: Vec2::new(x, 200.0),
                window,
                force: None,
                id: 1,
            });
            // More frames than news, as on a fast screen.
            (0..3).for_each(|_| app.update());
        };
        finger(TouchPhase::Started, 600.0);
        finger(TouchPhase::Moved, 640.0);
        finger(TouchPhase::Moved, 700.0);
        let yaw = app.world().resource::<Look>().yaw;
        assert!((yaw + 100.0 * TURN).abs() < 1e-4, "turned by {yaw}");
    }

    #[test]
    fn the_wheels_turn_as_far_as_the_thumb_leans() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, StatesPlugin, InputPlugin))
            .init_state::<Screen>()
            .init_resource::<Look>()
            .init_resource::<Lean>()
            .add_systems(PreUpdate, play.after(InputSystems));
        let window = app.world_mut().spawn(Window::default()).id();
        let middle = Vec2::new(STICK.x, Window::default().height() - STICK.y);
        app.world_mut().spawn((Knob, UiTransform::default()));
        let mut lean = |phase, push: Vec2| {
            app.world_mut().write_message(TouchInput {
                phase,
                position: middle + push * THROW,
                window,
                force: None,
                id: 1,
            });
            app.update();
            app.world().resource::<Lean>().0
        };
        lean(TouchPhase::Started, Vec2::ZERO);
        let little = lean(TouchPhase::Moved, Vec2::new(0.4, -0.8)).expect("a thumb is there");
        assert!((-0.3..-0.05).contains(&little), "a little to the right steers {little}");
        assert_eq!(lean(TouchPhase::Moved, Vec2::new(-1.3, -0.2)), Some(1.0));
        assert_eq!(lean(TouchPhase::Ended, Vec2::ZERO), None);
    }

    #[test]
    fn the_stick_walks_all_eight_ways_and_runs_at_its_end() {
        let keys = |x: f32, y: f32| keys_of(Vec2::new(x, y)).collect::<Vec<_>>();
        assert_eq!(keys(0.0, -0.6), [KeyCode::KeyW]);
        assert_eq!(keys(0.5, -0.5), [KeyCode::KeyD, KeyCode::KeyW]);
        assert_eq!(keys(-0.1, 1.2), [KeyCode::KeyS, KeyCode::ShiftLeft]);
        assert!(keys(0.1, 0.1).is_empty(), "a resting thumb goes nowhere");
    }

    #[test]
    fn every_control_can_be_reached_upright_and_sideways() {
        for window in [
            Vec2::new(402.0, 714.0),
            Vec2::new(756.0, 352.0),
            Vec2::new(375.0, 548.0),
        ] {
            assert_eq!(under(Vec2::new(STICK.x, window.y - STICK.y), window), Some(Does::Stick));
            for (name, does, middle, top) in BUTTONS {
                let y = if top { middle.y } else { window.y - middle.y };
                let at = Vec2::new(window.x - middle.x, y);
                assert_eq!(under(at, window), Some(does), "{name} at {window}");
            }
            assert_eq!(under(window / 2.0, window), None, "the middle looks around");
        }
    }
}
