//! What helps to find faults in the world: numbers, tile outlines, holes and false colours.

use bevy::{color::palettes::css, prelude::*};

use crate::{
    day::Day,
    geo::Frame,
    options::{Options, Place},
    props::Props,
    release::Release,
    stream::{REACH, StreamSet, Streaming, Viewer, World_, finer_within},
    walker::Walker,
};

/// What is shown now. Nothing of it is kept from one run to the next.
#[derive(Resource, Clone, Debug, PartialEq)]
pub struct Debug {
    pub text: bool,
    pub camera: bool,
    pub tiles: bool,
    pub holes: bool,
    /// In false colours: a plain ball for trees of unknown kind, and orange for what the build inferred.
    pub unknown: bool,
    /// Screen-space reflections on smooth architecture for this session.
    pub reflections: bool,
    /// How fast the jetpack flies, m/s.
    pub flight: f32,
}

impl Default for Debug {
    fn default() -> Self {
        Self {
            text: false,
            camera: false,
            tiles: false,
            holes: false,
            unknown: false,
            reflections: false,
            flight: crate::walker::JET,
        }
    }
}

impl Debug {
    /// `text,camera,tiles,holes,unknown,reflections`, any of them.
    pub fn parse(list: &str) -> Result<Self, String> {
        let mut debug = Self::default();
        for name in list.split(',').map(str::trim) {
            *match name {
                "text" => &mut debug.text,
                "camera" => &mut debug.camera,
                "tiles" => &mut debug.tiles,
                "holes" => &mut debug.holes,
                "reflections" => &mut debug.reflections,
                "unknown" => &mut debug.unknown,
                _ => {
                    return Err(format!(
                        "{name:?} is none of text, camera, tiles, holes, unknown and reflections"
                    ));
                }
            } = true;
        }
        if debug.reflections && !crate::graphics::reflections::available() {
            warn!("Screen-space reflections are disabled on iPhone Safari");
            debug.reflections = false;
        }
        Ok(debug)
    }
}

pub fn plugin(app: &mut App) {
    app.add_systems(Startup, setup)
        .add_systems(Update, (keys, write))
        // Before all that adds to a tile, which may go here.
        .add_systems(PreUpdate, unknown)
        .add_systems(Update, (tiles, holes).after(StreamSet));
}

#[derive(Component)]
struct Words;

/// Lies under all ground.
#[derive(Component)]
struct Under;

fn setup(
    mut commands: Commands,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut gizmos: ResMut<GizmoConfigStore>,
) {
    // Outlines show through the ground.
    gizmos.config_mut::<DefaultGizmoConfigGroup>().0.depth_bias = -1.0;
    commands.spawn((
        Words,
        Text::default(),
        // The line for the camera is one long word.
        TextLayout::linebreak(LineBreak::WordOrCharacter),
        TextFont {
            font_size: FontSize::Px(15.0),
            ..default()
        },
        Node {
            position_type: PositionType::Absolute,
            top: px(12),
            left: px(12),
            // Beside a phone's Menu button.
            max_width: percent(75),
            padding: UiRect::axes(px(10), px(7)),
            border_radius: BorderRadius::all(px(5)),
            ..default()
        },
        BackgroundColor(Color::srgba(0.0, 0.0, 0.0, 0.65)),
        Visibility::Hidden,
    ));
    commands.spawn((
        Under,
        Mesh3d(meshes.add(Plane3d::default().mesh().size(REACH * 2.0, REACH * 2.0))),
        MeshMaterial3d(materials.add(StandardMaterial {
            base_color: css::LIME.into(),
            unlit: true,
            ..default()
        })),
        bevy::light::NotShadowCaster,
        Visibility::Hidden,
    ));
}

/// The letters only while the text is up, so that nobody finds them by accident.
fn keys(keys: Res<ButtonInput<KeyCode>>, options: Res<Options>, mut debug: ResMut<Debug>) {
    if options.scripted() {
        return;
    }
    if keys.just_pressed(KeyCode::F3) {
        debug.text = !debug.text;
    }
    if debug.text && keys.just_pressed(KeyCode::KeyL) {
        debug.tiles = !debug.tiles;
    }
    if debug.text && keys.just_pressed(KeyCode::KeyP) {
        debug.holes = !debug.holes;
    }
}

/// Tiles take their colours when they are placed, so all are placed again.
fn unknown(
    mut commands: Commands,
    mut debug: ResMut<Debug>,
    finishes: Option<Res<crate::finish::Finishes>>,
    props: Option<Res<Props>>,
    world: Option<Res<World_>>,
    releases: Res<Assets<Release>>,
    mut streaming: ResMut<Streaming>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let (Some(props), Some(release)) = (props, world.and_then(|w| releases.get(&w.0))) else {
        return;
    };
    if props.4 == debug.unknown {
        return;
    }
    let Some(finishes) = finishes else { return };
    match Props::read(release, &mut meshes, &mut materials, debug.unknown, &finishes) {
        Ok(props) => {
            commands.insert_resource(props);
            streaming.start_over(&mut commands);
        }
        Err(e) => {
            error!("the colours stay as they are: {e}");
            debug.unknown = props.4;
        }
    }
}

fn color(level: u8) -> Color {
    Color::hsl(level as f32 * 67.0 % 360.0, 1.0, 0.6)
}

fn tiles(debug: Res<Debug>, streaming: Res<Streaming>, frame: Res<Frame>, mut gizmos: Gizmos) {
    if !debug.tiles {
        return;
    }
    for (id, floor) in streaming.drawn() {
        let (place, bend, size) = (frame.tile(id), id.bend(), id.size_m().as_vec2());
        // A little inside, so that neighbours are told apart.
        let (near, far) = (size * 0.01, size * 0.99);
        let corners = [
            (near.x, near.y),
            (far.x, near.y),
            (far.x, far.y),
            (near.x, far.y),
            (near.x, near.y),
        ]
        .map(|(x, z)| place * bend.place(Vec3::new(x, floor + 1.0, z)));
        gizmos.linestrip(corners, color(id.level));
    }
}

fn holes(debug: Res<Debug>, viewer: Res<Viewer>, under: Single<(&mut Transform, &mut Visibility), With<Under>>) {
    let (mut at, mut shown) = under.into_inner();
    shown.set_if_neq(if debug.holes {
        Visibility::Visible
    } else {
        Visibility::Hidden
    });
    at.translation = Vec3::new(viewer.position.x, viewer.lowest - 1.0, viewer.position.z);
}

/// Where the camera is and looks.
pub fn view(frame: &Frame, camera: &Transform) -> Place {
    let (lonlat, height) = frame.to_earth(camera.translation);
    let look = frame.orientation(lonlat).inverse() * camera.forward();
    Place {
        lonlat,
        height: Some(height as f32),
        heading_deg: look.x.atan2(-look.z).to_degrees().rem_euclid(360.0),
        pitch_deg: look.y.clamp(-1.0, 1.0).asin().to_degrees(),
    }
}

/// The view as `--at` takes it.
fn command(p: &Place) -> String {
    format!(
        "{:.7},{:.7},{:.2},{:.1},{:.1}",
        p.lonlat.y,
        p.lonlat.x,
        p.height.unwrap_or_default(),
        p.heading_deg,
        p.pitch_deg
    )
}

pub fn street_view(p: &Place) -> String {
    format!(
        "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={:.7},{:.7}&heading={:.0}&pitch={:.0}",
        p.lonlat.y, p.lonlat.x, p.heading_deg, p.pitch_deg
    )
}

/// Tilt is 0 straight down and 90 level. Google documents no form for this address.
pub fn google_earth(p: &Place) -> String {
    format!(
        "https://earth.google.com/web/@{:.7},{:.7},{:.1}a,0d,60y,{:.0}h,{:.0}t,0r",
        p.lonlat.y,
        p.lonlat.x,
        p.height.unwrap_or_default(),
        p.heading_deg,
        90.0 + p.pitch_deg
    )
}

/// Opens an address beside the game.
pub fn browse(address: &str) {
    #[cfg(target_arch = "wasm32")]
    let opened = web_sys::window()
        .and_then(|page| page.open_with_url_and_target(address, "_blank").ok())
        .flatten()
        .is_some();
    #[cfg(not(target_arch = "wasm32"))]
    let opened = std::process::Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" })
        .arg(address)
        .spawn()
        .is_ok();
    if !opened {
        error!("could not open {address}");
    }
}

fn write(
    debug: Res<Debug>,
    time: Res<Time<Real>>,
    streaming: Res<Streaming>,
    (frame, viewer): (Res<Frame>, Res<Viewer>),
    world: Option<Res<World_>>,
    releases: Res<Assets<Release>>,
    walker: Single<(&Walker, &Transform), Without<Camera3d>>,
    (camera, day): (Single<&Transform, With<Camera3d>>, Res<Day>),
    meshes: Query<&ViewVisibility, With<Mesh3d>>,
    words: Single<(&mut Text, &mut Visibility), With<Words>>,
    // Frames, their seconds and the longest, since the last writing.
    mut counted: Local<(u32, f32, f32)>,
) {
    let (mut text, mut shown) = words.into_inner();
    let on = debug.text || debug.camera;
    shown.set_if_neq(if on { Visibility::Visible } else { Visibility::Hidden });
    let step = time.delta_secs();
    *counted = (counted.0 + 1, counted.1 + step, counted.2.max(step));
    if !on || (counted.1 < 0.25 && !debug.is_changed()) {
        return;
    }
    let (frames, seconds, longest) = std::mem::take(&mut *counted);
    let mut lines = Vec::new();
    if debug.text {
        let release = world
            .and_then(|w| releases.get(&w.0))
            .map_or("opening", |r| r.id.as_str());
        lines.push(format!("world {}", release.get(..16).unwrap_or(release)));
        lines.push(format!(
            "{:.0} fps   {:.1} ms, longest {:.1}   {} parts drawn",
            frames as f32 / seconds.max(1e-6),
            seconds * 1000.0 / frames as f32,
            longest * 1000.0,
            meshes.iter().filter(|seen| seen.get()).count()
        ));
        let mut levels = std::collections::BTreeMap::<u8, usize>::new();
        for (id, _) in streaming.drawn() {
            *levels.entry(id.level).or_default() += 1;
        }
        lines.push(format!(
            "tiles {} drawn, {} kept, {} still to come, {} failed",
            levels.values().sum::<usize>(),
            streaming.loaded(),
            streaming.missing(),
            streaming.failed()
        ));
        let levels: Vec<_> = levels.iter().map(|(level, n)| format!("{level}: {n}")).collect();
        lines.push(format!("by level   {}", levels.join("   ")));
        let within: Vec<_> = finer_within(&viewer).map(|m| format!("{m:.0}")).collect();
        lines.push(format!("finer within {} m", within.join(", ")));
        let (walker, at) = *walker;
        let (lonlat, height) = frame.to_earth(at.translation);
        lines.push(format!(
            "you {:.6}, {:.6}   {height:.1} m high   {:.1} m/s across{}",
            lonlat.y,
            lonlat.x,
            walker.velocity.xz().length(),
            walker
                .held
                .map_or(String::new(), |why| format!("   held, ground {why:?}"))
        ));
        lines.push("F3 this text   L tile outlines   P holes".into());
    }
    if debug.camera {
        lines.push(format!(
            "{}{}{}{}",
            if cfg!(target_arch = "wasm32") { "?at=" } else { "--at " },
            command(&view(&frame, *camera)),
            if cfg!(target_arch = "wasm32") {
                "&time="
            } else {
                " --time "
            },
            *day
        ));
    }
    text.0 = lines.join("\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::math::DVec2;

    #[test]
    fn a_view_is_told_as_it_was_asked_for() {
        // Away from where the scene touches the Earth, north and up lean.
        let frame = Frame::at(DVec2::new(10.0, 20.0));
        let there = DVec2::new(10.012, 20.009);
        for (heading, pitch) in [(0.0f32, 0.0f32), (90.0, -30.0), (275.0, 12.0)] {
            let mut camera = Transform::from_translation(frame.to_scene(there, 35.0));
            camera.rotation = frame.orientation(there)
                * Quat::from_rotation_y(-heading.to_radians())
                * Quat::from_rotation_x(pitch.to_radians());
            let found = view(&frame, &camera);
            assert!((found.lonlat - there).length() < 1e-6, "{found:?}");
            assert!((found.height.unwrap() - 35.0).abs() < 0.05, "{found:?}");
            assert!(
                ((found.heading_deg - heading + 180.0).rem_euclid(360.0) - 180.0).abs() < 0.01,
                "{found:?}"
            );
            assert!((found.pitch_deg - pitch).abs() < 0.01, "{found:?}");
        }
    }

    #[test]
    fn a_list_of_what_to_show_is_read_and_a_mistake_is_named() {
        let debug = Debug::parse("text, holes, reflections").unwrap();
        assert!(debug.reflections && !Debug::default().reflections);
        assert!(debug.text && debug.holes && !debug.tiles && !debug.unknown);
        assert!(Debug::parse("text,hole").unwrap_err().contains("\"hole\""));
    }
}
