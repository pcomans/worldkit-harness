//! Esc stops the world and opens the menu.

use bevy::{
    input::keyboard::KeyboardInput,
    input_focus::{
        AutoFocus, InputFocus, InputFocusVisible,
        tab_navigation::{NavAction, TabGroup, TabIndex, TabNavigation, TabNavigationPlugin},
    },
    picking::hover::Hovered,
    prelude::*,
    ui_widgets::{
        Activate, Button, Slider, SliderRange, SliderStep, SliderThumb, SliderValue, TrackClick, ValueChange,
    },
    window::{CursorGrabMode, CursorOptions},
};
use bevy_rapier3d::prelude::RapierConfiguration;

use crate::{
    day::{Day, HOURS},
    debug::{self, Debug},
    geo::Frame,
    graphics::{Graphics, Shadows},
    options::{Options, Place},
    release::Release,
    stream::World_,
    tour::Demo,
    walker::{self, GoTo},
};

#[derive(States, Default, Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Screen {
    #[default]
    Playing,
    Paused,
    Places,
    Group,
    Time,
    Controls,
    Graphics,
    Detail,
    Debug,
    Credits,
}

const ACCENT: Color = Color::srgb(0.61, 0.86, 1.0);
const PANEL: Color = Color::srgb(0.07, 0.10, 0.12);
const PLAIN: Color = Color::srgb(0.13, 0.19, 0.23);
const HOVER: Color = Color::srgb(0.20, 0.31, 0.38);
const QUIET: Color = Color::srgb(0.6, 0.68, 0.73);
const CHOSEN: Color = Color::srgb(0.16, 0.42, 0.56);

pub fn plugin(app: &mut App) {
    app.init_state::<Screen>()
        .add_plugins(TabNavigationPlugin)
        .add_observer(act)
        .add_observer(set_time)
        .add_systems(Update, (keys, dress, fit, show_time))
        .add_systems(OnExit(Screen::Playing), (stop_world, stop))
        .add_systems(OnEnter(Screen::Playing), go_on)
        .add_systems(OnEnter(Screen::Paused), paused)
        .init_resource::<Group>()
        .add_systems(OnEnter(Screen::Places), places)
        .add_systems(OnEnter(Screen::Group), group)
        .add_systems(OnEnter(Screen::Time), time_of_day)
        .add_systems(OnEnter(Screen::Controls), controls)
        .add_systems(OnEnter(Screen::Graphics), graphics)
        .add_systems(OnEnter(Screen::Detail), detail)
        .add_systems(OnEnter(Screen::Debug), debug)
        .add_systems(OnEnter(Screen::Credits), credits);
    #[cfg(target_arch = "wasm32")]
    app.add_systems(Update, let_go);
}

/// While a page holds the mouse, the browser keeps Esc for itself and only lets the mouse go.
#[cfg(target_arch = "wasm32")]
fn let_go(screen: Res<State<Screen>>, mut next: ResMut<NextState<Screen>>, mut held: Local<bool>) {
    let holds = web_sys::window()
        .and_then(|page| page.document())
        .is_some_and(|page| page.pointer_lock_element().is_some());
    if *held && !holds && *screen.get() == Screen::Playing {
        next.set(Screen::Paused);
    }
    *held = holds;
}

fn keys(
    keys: Res<ButtonInput<KeyCode>>,
    mut typed: MessageReader<KeyboardInput>,
    screen: Res<State<Screen>>,
    mut next: ResMut<NextState<Screen>>,
    around: TabNavigation,
    mut focus: ResMut<InputFocus>,
    mut visible: ResMut<InputFocusVisible>,
) {
    // Held down, a key repeats, and a browser keeps the first press to itself.
    if typed
        .read()
        .any(|key| key.key_code == KeyCode::Escape && key.state.is_pressed() && !key.repeat)
    {
        next.set(match screen.get() {
            Screen::Paused => Screen::Playing,
            Screen::Group => Screen::Places,
            _ => Screen::Paused,
        });
    }
    if *screen.get() == Screen::Playing {
        return;
    }
    // Left and right move the slider.
    let sliding = *screen.get() == Screen::Time;
    let turn = if keys.just_pressed(KeyCode::ArrowDown) || !sliding && keys.just_pressed(KeyCode::ArrowRight) {
        NavAction::Next
    } else if keys.just_pressed(KeyCode::ArrowUp) || !sliding && keys.just_pressed(KeyCode::ArrowLeft) {
        NavAction::Previous
    } else {
        return;
    };
    if let Ok(button) = around.navigate(&focus, turn) {
        focus.set(button, bevy::input_focus::FocusCause::Navigated);
        visible.0 = true;
    }
}

pub fn stop_world(mut time: ResMut<Time<Virtual>>, mut physics: Query<&mut RapierConfiguration>) {
    time.pause();
    // A vehicle is pushed every frame, whether or not time passes.
    for mut physics in &mut physics {
        physics.physics_pipeline_active = false;
    }
}

fn stop(mut cursor: Single<&mut CursorOptions>) {
    cursor.grab_mode = CursorGrabMode::None;
    cursor.visible = true;
}

fn go_on(
    mut time: ResMut<Time<Virtual>>,
    mut physics: Query<&mut RapierConfiguration>,
    mut cursor: Single<&mut CursorOptions>,
    mut keys: ResMut<ButtonInput<KeyCode>>,
    options: Res<Options>,
) {
    // Not when the player has only just started.
    if !time.is_paused() {
        return;
    }
    time.unpause();
    // The key that chose Resume is not meant for the person.
    keys.reset_all();
    for mut physics in &mut physics {
        physics.physics_pipeline_active = true;
    }
    // A scripted run leaves the mouse to whoever is at the computer, and a phone has none to hold.
    if !options.scripted() && !crate::touch::fingers() {
        cursor.grab_mode = CursorGrabMode::Locked;
        cursor.visible = false;
    }
}

fn paused(mut commands: Commands) {
    let panel = page(&mut commands, Screen::Paused, "Paused");
    button(&mut commands, panel, "Resume", Does::Go(Screen::Playing)).insert(AutoFocus);
    button(&mut commands, panel, "Teleport", Does::Go(Screen::Places));
    button(&mut commands, panel, "Time of day", Does::Go(Screen::Time));
    button(&mut commands, panel, "Controls", Does::Go(Screen::Controls));
    button(&mut commands, panel, "Graphics", Does::Go(Screen::Graphics));
    button(&mut commands, panel, "Debug", Does::Go(Screen::Debug));
    button(&mut commands, panel, "Credits", Does::Go(Screen::Credits));
    button(
        &mut commands,
        panel,
        "worldkit.build",
        Does::Browse(|_| "https://worldkit.build".into()),
    );
    // A browser tab is closed, not quit.
    #[cfg(not(target_arch = "wasm32"))]
    button(&mut commands, panel, "Quit", Does::Quit);
}

fn places(mut commands: Commands, options: Res<Options>, world: Option<Res<World_>>, releases: Res<Assets<Release>>) {
    let panel = page(&mut commands, Screen::Places, "Teleport");
    if let Some(release) = world.and_then(|w| releases.get(&w.0)) {
        if options.first_place().is_none() {
            button(&mut commands, panel, "Start", Does::Teleport(release.start()));
        }
        for (i, listed) in options.places.iter().enumerate() {
            match &listed.group {
                None => button(&mut commands, panel, &listed.name, Does::Teleport(listed.place)),
                // Once for each heading, at its first place.
                Some(group) if options.places[..i].iter().all(|p| p.group != listed.group) => {
                    button(&mut commands, panel, group, Does::Open(i))
                }
                Some(_) => continue,
            };
        }
    } else {
        words(&mut commands, panel, "The world is still opening.", 17.0, Color::WHITE);
    }
    button(&mut commands, panel, "Back", Does::Go(Screen::Paused)).insert(AutoFocus);
}

/// The heading whose places are shown, by the first of them in the list.
#[derive(Resource, Default)]
struct Group(usize);

fn group(mut commands: Commands, options: Res<Options>, opened: Res<Group>) {
    let heading = &options.places[opened.0].group;
    let panel = page(&mut commands, Screen::Group, heading.as_deref().unwrap_or_default());
    for listed in options.places.iter().filter(|p| p.group == *heading) {
        button(&mut commands, panel, &listed.name, Does::Teleport(listed.place));
    }
    button(&mut commands, panel, "Back", Does::Go(Screen::Places)).insert(AutoFocus);
}

const THUMB: f32 = 24.0;

#[derive(Component)]
struct Clock;

fn slider_range() -> SliderRange {
    SliderRange::new(*HOURS.start() as f32, *HOURS.end() as f32)
}

fn time_of_day(mut commands: Commands, day: Res<Day>) {
    let panel = page(&mut commands, Screen::Time, "Time of day");
    commands.spawn((
        Clock,
        Text::default(),
        TextFont {
            font_size: FontSize::Px(30.0),
            ..default()
        },
        TextLayout::justify(Justify::Center),
        TextColor(ACCENT),
        ChildOf(panel),
    ));
    let slider = commands
        .spawn((
            Slider {
                track_click: TrackClick::Snap,
                ..default()
            },
            SliderValue(day.0 as f32),
            slider_range(),
            // A quarter of an hour for each press of an arrow key.
            SliderStep(0.25),
            TabIndex(0),
            AutoFocus,
            Node {
                // Tall enough for a finger.
                height: px(42),
                align_items: AlignItems::Center,
                border: UiRect::all(px(2)),
                border_radius: BorderRadius::all(px(4)),
                ..default()
            },
            ChildOf(panel),
        ))
        .id();
    commands.spawn((
        Node {
            width: percent(100),
            height: px(6),
            border_radius: BorderRadius::all(px(3)),
            ..default()
        },
        BackgroundColor(HOVER),
        Pickable::IGNORE,
        ChildOf(slider),
    ));
    // The handle's left end stays on the track, whose right end is a handle's width further.
    let way = commands
        .spawn((
            Node {
                position_type: PositionType::Absolute,
                left: px(0),
                right: px(THUMB),
                height: px(THUMB),
                ..default()
            },
            Pickable::IGNORE,
            ChildOf(slider),
        ))
        .id();
    commands.spawn((
        SliderThumb,
        Node {
            position_type: PositionType::Absolute,
            width: px(THUMB),
            height: px(THUMB),
            border_radius: BorderRadius::MAX,
            ..default()
        },
        BackgroundColor(ACCENT),
        ChildOf(way),
    ));
    let ends = row(&mut commands, panel);
    words(&mut commands, ends, "Sunrise", 13.0, QUIET);
    words(&mut commands, ends, "Sunset", 13.0, QUIET);
    button(&mut commands, panel, "Back", Does::Go(Screen::Paused));
}

fn set_time(change: On<ValueChange<f32>>, mut commands: Commands, mut day: ResMut<Day>) {
    day.0 = change.value as f64;
    commands.entity(change.source).insert(SliderValue(change.value));
}

fn show_time(day: Res<Day>, mut clock: Query<&mut Text, With<Clock>>, mut thumb: Query<&mut Node, With<SliderThumb>>) {
    for mut text in &mut clock {
        text.set_if_neq(Text(day.to_string()));
    }
    for mut node in &mut thumb {
        let left = percent(slider_range().thumb_position(day.0 as f32) * 100.0);
        if node.left != left {
            node.left = left;
        }
    }
}

fn controls(mut commands: Commands) {
    let panel = page(&mut commands, Screen::Controls, "Controls");
    let touch: &[_] = &[
        ("Stick", "walk, or run at its edge"),
        ("Drag", "look around"),
        ("Up", "jetpack up, or handbrake"),
        ("Down", "jetpack down"),
        ("Car", "get in or out of a car"),
    ];
    let keyboard: &[_] = &[
        ("Click", "look around with the mouse"),
        ("W A S D", "walk"),
        ("Shift", "run"),
        ("Space", "jetpack up"),
        ("C", "jetpack down"),
        ("F", "get in or out of a car"),
        ("W S", "drive, brake and reverse"),
        ("A D", "steer"),
        ("Space", "handbrake"),
        ("F3", "debug text"),
        ("Esc", "menu, or back"),
    ];
    for (keys, does) in if crate::touch::fingers() { touch } else { keyboard } {
        let row = row(&mut commands, panel);
        words(&mut commands, row, keys, 17.0, ACCENT);
        words(&mut commands, row, does, 17.0, Color::WHITE);
    }
    button(&mut commands, panel, "Back", Does::Go(Screen::Paused)).insert(AutoFocus);
}

fn credits(mut commands: Commands) {
    let panel = page(&mut commands, Screen::Credits, "Credits");
    for line in [
        "Map data from OpenStreetMap contributors",
        "Open Database License 1.0",
        "openstreetmap.org/copyright",
        "",
        "USGS 3D Elevation Program",
        "DataSF, Bureau of Urban Forestry",
        "San Francisco Department of Emergency Management",
        "",
        // The font has no signs for copyright and trademark.
        "Land beyond the cities: produced using Copernicus",
        "WorldDEM(TM)-90 (c) DLR e.V. 2010-2014 and",
        "(c) Airbus Defence and Space GmbH 2014-2018",
        "provided under COPERNICUS by the European Union",
        "and ESA; all rights reserved",
        "The organisations in charge of the Copernicus",
        "programme by law or by delegation do not incur any",
        "liability for any use of the Copernicus WorldDEM(TM)-90",
        "",
        "WorldKit artwork, CC BY 4.0",
        "Microsoft Rocketbox, MIT",
        "Bevy, MIT or Apache 2.0",
        "Rapier, Apache 2.0",
    ] {
        words(&mut commands, panel, line, 17.0, Color::WHITE);
    }
    button(&mut commands, panel, "Back", Does::Go(Screen::Paused)).insert(AutoFocus);
}

/// What a button is for. A choice is lit when that is how things already are.
#[derive(Component, Clone, Copy)]
enum Does {
    Go(Screen),
    Teleport(Place),
    /// Shows the places under the heading that this one of the list has.
    Open(usize),
    Choose(fn(&mut Graphics)),
    Debug(fn(&mut Debug)),
    Demo,
    /// Opens an address, which can be that of the view.
    Browse(fn(&Place) -> String),
    #[cfg_attr(target_arch = "wasm32", expect(dead_code))]
    Quit,
}

fn act(
    pressed: On<Activate>,
    buttons: Query<&Does>,
    mut next: ResMut<NextState<Screen>>,
    mut graphics: ResMut<Graphics>,
    mut debug: ResMut<Debug>,
    frame: Res<Frame>,
    camera: Single<&Transform, With<Camera3d>>,
    (mut go, mut opened): (ResMut<GoTo>, ResMut<Group>),
    mut demo: ResMut<Demo>,
    mut exit: MessageWriter<AppExit>,
) {
    match buttons.get(pressed.entity) {
        Ok(Does::Go(to)) => next.set(*to),
        Ok(Does::Teleport(place)) => {
            go.0 = Some(*place);
            next.set(Screen::Playing);
        }
        Ok(Does::Open(first)) => {
            opened.0 = *first;
            next.set(Screen::Group);
        }
        Ok(Does::Demo) => {
            demo.0 = Some(0);
            next.set(Screen::Playing);
        }
        Ok(Does::Choose(choose)) => choose(&mut graphics),
        Ok(Does::Debug(choose)) => choose(&mut debug),
        Ok(Does::Browse(address)) => debug::browse(&address(&debug::view(&frame, *camera))),
        Ok(Does::Quit) => {
            exit.write(AppExit::Success);
        }
        Err(_) => {}
    }
}

/// A named row of buttons, with a line below on what they change.
fn choices(commands: &mut Commands, panel: Entity, name: &str, note: &str, choices: &[(&str, Does)]) {
    let row = row(commands, panel);
    words(commands, row, name, 17.0, Color::WHITE);
    let side = commands
        .spawn((
            Node {
                column_gap: px(6),
                ..default()
            },
            ChildOf(row),
        ))
        .id();
    for (title, does) in choices {
        button(commands, side, title, *does);
    }
    if !note.is_empty() {
        words(commands, panel, note, 13.0, QUIET);
    }
}

fn graphics(mut commands: Commands) {
    let panel = page(&mut commands, Screen::Graphics, "Graphics");
    choices(
        &mut commands,
        panel,
        "Resolution",
        "Fewer pixels draw faster. Words and menus stay sharp.",
        &[
            ("50%", Does::Choose(|g| g.resolution = 50)),
            ("67%", Does::Choose(|g| g.resolution = 67)),
            ("75%", Does::Choose(|g| g.resolution = 75)),
            ("100%", Does::Choose(|g| g.resolution = 100)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Shadows",
        "Higher is sharper. How far they reach is under Debug, Level of detail.",
        &[
            ("Off", Does::Choose(|g| g.shadows = Shadows::Off)),
            ("Low", Does::Choose(|g| g.shadows = Shadows::Low)),
            ("Medium", Does::Choose(|g| g.shadows = Shadows::Medium)),
            ("High", Does::Choose(|g| g.shadows = Shadows::High)),
        ],
    );
    if crate::graphics::reflections::available() {
        choices(
            &mut commands,
            panel,
            "Screen-space reflections",
            "Reflect nearby architecture this session. May lower the frame rate.",
            &[
                ("Off", Does::Debug(|d| d.reflections = false)),
                ("On", Does::Debug(|d| d.reflections = true)),
            ],
        );
    }
    // In a browser the page sets the pace.
    #[cfg(not(target_arch = "wasm32"))]
    choices(
        &mut commands,
        panel,
        "Frame limit",
        "A limit keeps the computer cooler and quieter.",
        &[
            ("30", Does::Choose(|g| g.frame_limit = 30)),
            ("60", Does::Choose(|g| g.frame_limit = 60)),
            ("None", Does::Choose(|g| g.frame_limit = 0)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Show frame rate",
        "",
        &[
            ("Off", Does::Choose(|g| g.show_frame_rate = false)),
            ("On", Does::Choose(|g| g.show_frame_rate = true)),
        ],
    );
    button(&mut commands, panel, "Back", Does::Go(Screen::Paused)).insert(AutoFocus);
}

fn detail(mut commands: Commands) {
    let panel = page(&mut commands, Screen::Detail, "Level of detail");
    choices(
        &mut commands,
        panel,
        "Detail",
        "How far away the finer tiles are used, all levels alike.",
        &[
            ("50%", Does::Choose(|g| g.detail = 50)),
            ("100%", Does::Choose(|g| g.detail = 100)),
            ("200%", Does::Choose(|g| g.detail = 200)),
            ("400%", Does::Choose(|g| g.detail = 400)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Full detail within",
        "Buildings keep their windows this far. Needs more memory.",
        &[
            ("200 m", Does::Choose(|g| g.full_detail_m = 200)),
            ("500 m", Does::Choose(|g| g.full_detail_m = 500)),
            ("1 km", Does::Choose(|g| g.full_detail_m = 1000)),
            ("2 km", Does::Choose(|g| g.full_detail_m = 2000)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Trees, cars and street objects",
        "How far they are drawn. Reloads the world around you.",
        &[
            ("1x", Does::Choose(|g| g.objects = 100)),
            ("2x", Does::Choose(|g| g.objects = 200)),
            ("4x", Does::Choose(|g| g.objects = 400)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Shadows within",
        "The farther they reach, the softer they get. Shadows, in Graphics, sharpens them.",
        &[
            ("120 m", Does::Choose(|g| g.shadows_m = 120)),
            ("300 m", Does::Choose(|g| g.shadows_m = 300)),
            ("600 m", Does::Choose(|g| g.shadows_m = 600)),
            ("1.2 km", Does::Choose(|g| g.shadows_m = 1200)),
        ],
    );
    button(&mut commands, panel, "Back", Does::Go(Screen::Debug)).insert(AutoFocus);
}

fn debug(mut commands: Commands) {
    let panel = page(&mut commands, Screen::Debug, "Debug");
    choices(
        &mut commands,
        panel,
        "Demo",
        "Walks, runs, drives and flies by itself, place after place, until you take over.",
        &[("Start", Does::Demo)],
    );
    choices(
        &mut commands,
        panel,
        "Debug text",
        "Speed, tiles and where you are. F3 while playing.",
        &[
            ("Off", Does::Debug(|d| d.text = false)),
            ("On", Does::Debug(|d| d.text = true)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Camera command",
        "Where the camera is, as the player takes it.",
        &[
            ("Off", Does::Debug(|d| d.camera = false)),
            ("On", Does::Debug(|d| d.camera = true)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Tile outlines",
        "Each level of detail has its own color.",
        &[
            ("Off", Does::Debug(|d| d.tiles = false)),
            ("On", Does::Debug(|d| d.tiles = true)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Highlight holes",
        "Bright green shows where the ground is missing.",
        &[
            ("Off", Does::Debug(|d| d.holes = false)),
            ("On", Does::Debug(|d| d.holes = true)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "False colors",
        "Marks unknown and guessed trees, and guessed ground. Reloads the world around you.",
        &[
            ("Off", Does::Debug(|d| d.unknown = false)),
            ("On", Does::Debug(|d| d.unknown = true)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Jetpack speed",
        "Meters a second. The world may load more slowly than you fly.",
        &[
            ("30", Does::Debug(|d| d.flight = walker::JET)),
            ("150", Does::Debug(|d| d.flight = 150.0)),
            ("300", Does::Debug(|d| d.flight = 300.0)),
            ("600", Does::Debug(|d| d.flight = 600.0)),
            ("1000", Does::Debug(|d| d.flight = 1000.0)),
        ],
    );
    choices(
        &mut commands,
        panel,
        "Open this view in",
        "",
        &[
            ("Street View", Does::Browse(debug::street_view)),
            ("Google Earth", Does::Browse(debug::google_earth)),
        ],
    );
    button(&mut commands, panel, "Level of detail", Does::Go(Screen::Detail));
    button(&mut commands, panel, "Back", Does::Go(Screen::Paused)).insert(AutoFocus);
}

/// A panel in the middle of the darkened world, gone when its screen is left.
fn page(commands: &mut Commands, screen: Screen, title: &str) -> Entity {
    // The time of day is chosen by what the world looks like. Its panel is narrow enough for a phone as it is:
    // a slider that is drawn smaller lags behind the finger. It keeps clear of the bar at a phone's bottom edge.
    let (at, below, shade, width) = if screen == Screen::Time {
        (AlignItems::End, 34, 0.0, 340)
    } else {
        (AlignItems::Center, 0, 0.55, 410)
    };
    let shade = commands
        .spawn((
            Node {
                position_type: PositionType::Absolute,
                width: percent(100),
                height: percent(100),
                align_items: at,
                justify_content: JustifyContent::Center,
                padding: UiRect::bottom(px(below)),
                ..default()
            },
            BackgroundColor(Color::srgba(0.01, 0.025, 0.04, shade)),
            GlobalZIndex(10),
            TabGroup::modal(),
            DespawnOnExit(screen),
        ))
        .id();
    let panel = commands
        .spawn((
            Node {
                flex_direction: FlexDirection::Column,
                align_items: AlignItems::Stretch,
                row_gap: px(7),
                min_width: px(width),
                flex_shrink: 0.0,
                padding: UiRect::all(px(22)),
                border_radius: BorderRadius::all(px(7)),
                ..default()
            },
            BackgroundColor(PANEL),
            Panel,
            UiTransform::IDENTITY,
            ChildOf(shade),
        ))
        .id();
    words(commands, panel, "W O R L D K I T", 13.0, ACCENT);
    words(commands, panel, title, 30.0, Color::WHITE);
    panel
}

#[derive(Component)]
struct Panel;

/// Draws a panel smaller where the window is too small for it, as on a phone.
fn fit(window: Single<&Window>, mut panels: Query<(&ComputedNode, &mut UiTransform), With<Panel>>) {
    for (panel, mut drawn) in &mut panels {
        let scale = shrink(panel.size(), window.physical_size().as_vec2());
        drawn.set_if_neq(UiTransform::from_scale(Vec2::splat(scale)));
    }
}

fn shrink(panel: Vec2, window: Vec2) -> f32 {
    // A new panel has no size before its first layout.
    (window * 0.96 / panel.max(Vec2::ONE)).min_element().min(1.0)
}

fn row(commands: &mut Commands, within: Entity) -> Entity {
    commands
        .spawn((
            Node {
                justify_content: JustifyContent::SpaceBetween,
                align_items: AlignItems::Center,
                column_gap: px(28),
                ..default()
            },
            ChildOf(within),
        ))
        .id()
}

fn words(commands: &mut Commands, within: Entity, text: &str, size: f32, color: Color) {
    commands.spawn((
        Text::new(text),
        TextFont {
            font_size: FontSize::Px(size),
            ..default()
        },
        TextLayout::justify(Justify::Center),
        TextColor(color),
        ChildOf(within),
    ));
}

fn button<'a>(commands: &'a mut Commands, within: Entity, title: &str, does: Does) -> EntityCommands<'a> {
    commands.spawn((
        does,
        Button,
        Hovered::default(),
        TabIndex(0),
        Node {
            min_height: px(42),
            padding: UiRect::axes(px(14), px(8)),
            align_items: AlignItems::Center,
            justify_content: JustifyContent::Center,
            border: UiRect::all(px(2)),
            border_radius: BorderRadius::all(px(7)),
            ..default()
        },
        BackgroundColor(PLAIN),
        BorderColor::all(Color::NONE),
        ChildOf(within),
        children![(
            Text::new(title),
            TextFont {
                font_size: FontSize::Px(17.0),
                ..default()
            },
        )],
    ))
}

fn dress(
    graphics: Res<Graphics>,
    debug: Res<Debug>,
    focus: Res<InputFocus>,
    visible: Res<InputFocusVisible>,
    mut buttons: Query<(&Hovered, &Does, &mut BackgroundColor), With<Button>>,
    mut edges: Query<(Entity, &mut BorderColor), Or<(With<Button>, With<Slider>)>>,
) {
    for (widget, mut edge) in &mut edges {
        let focused = visible.0 && focus.get() == Some(widget);
        edge.set_if_neq(BorderColor::all(if focused { ACCENT } else { Color::NONE }));
    }
    for (hovered, does, mut back) in &mut buttons {
        let chosen = match does {
            Does::Choose(choose) => {
                let mut then = graphics.clone();
                choose(&mut then);
                then == *graphics
            }
            Does::Debug(choose) => {
                let mut then = debug.clone();
                choose(&mut then);
                then == *debug
            }
            _ => false,
        };
        let color = match (chosen, hovered.get()) {
            (true, _) => CHOSEN,
            (false, true) => HOVER,
            (false, false) => PLAIN,
        };
        back.set_if_neq(BackgroundColor(color));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panel_shrinks_to_a_phone_and_never_grows() {
        let panel = Vec2::new(480.0, 640.0);
        assert_eq!(shrink(panel, Vec2::new(1600.0, 900.0)), 1.0);
        for phone in [Vec2::new(402.0, 714.0), Vec2::new(756.0, 352.0)] {
            let drawn = panel * shrink(panel, phone);
            assert!(drawn.cmple(phone).all(), "{drawn} on {phone}");
        }
    }
}
