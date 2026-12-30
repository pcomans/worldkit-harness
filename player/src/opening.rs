//! What stands before the world until there is ground to stand on: pictures in turn, the keys, and how far
//! along it is. The rest of the world goes on arriving behind it and after it.
//!
//! In a browser the page itself draws it (web/index.html), since most of the wait can pass before
//! this program runs. It is told from here how far along things are, so both open at the same moment.

use bevy::{input::InputSystems, prelude::*};

use crate::{
    look::Programs,
    options::Options,
    props::Props,
    stream::{Ground, Streaming},
    structures,
    walker::Walker,
};

/// Never wait longer than this: what is still missing says so in the world.
const AT_MOST_S: f32 = 90.0;
/// A tab left in the background draws nothing and loads little. Such a frame counts for no more than this.
const FRAME_AT_MOST_S: f32 = 0.25;
/// The first frames with everything in view ask for programs of their own.
const STEADY: u32 = 5;
/// Leave the end of the bar for the street and its rendering programs.
const INDEX: f32 = 0.1;
const STREET: f32 = 0.1;

/// How far along the start is.
#[derive(Resource, Default, Debug, PartialEq)]
pub struct Opening {
    part: f32,
    pub over: bool,
}

pub fn plugin(app: &mut App) {
    let scripted = app.world().resource::<Options>().scripted();
    app.insert_resource(Opening {
        over: scripted,
        ..default()
    })
    .add_systems(PreUpdate, hold_keys.after(InputSystems).run_if(waiting))
    .add_systems(Update, advance.after(structures::select).run_if(waiting));
    #[cfg(not(target_arch = "wasm32"))]
    if !scripted {
        app.add_plugins(drawn::plugin);
    }
    #[cfg(target_arch = "wasm32")]
    app.add_systems(PostUpdate, page::tell);
}

fn waiting(opening: Res<Opening>) -> bool {
    !opening.over
}

/// Nobody walks off unseen. The menu listens to the keyboard itself and can be opened.
fn hold_keys(mut keys: ResMut<ButtonInput<KeyCode>>) {
    keys.reset_all();
}

fn advance(
    mut opening: ResMut<Opening>,
    streaming: Res<Streaming>,
    walker: Single<&Walker>,
    programs: Res<Programs>,
    buildings: Query<&structures::Instance>,
    props: Res<Props>,
    mut street: Local<u32>,
    time: Res<Time<Real>>,
    mut waited: Local<f32>,
) {
    *waited = longer(*waited, time.delta_secs());
    let stands = !matches!(walker.held, Some(Ground::Coming | Ground::Solid));
    let waits = buildings.iter().any(structures::Instance::holds_opening) || props.holds_opening();
    // The first tile can stand a frame before selection requests its
    // buildings. Give their draws time to reach the renderer, too.
    *street = if streaming.around() && stands && !waits {
        *street + 1
    } else {
        0
    };
    let ready = *street >= STEADY && programs.steady() >= STEADY;
    let next = opening.next(streaming.near(), ready || *waited > AT_MOST_S);
    opening.set_if_neq(next);
}

fn longer(waited: f32, frame: f32) -> f32 {
    waited + frame.min(FRAME_AT_MOST_S)
}

impl Opening {
    /// The bar never goes back, though finding one tile can show that others are needed.
    fn next(&self, near: Option<(usize, usize)>, over: bool) -> Self {
        let part = match near {
            _ if over => 1.0,
            Some((stand, all)) => INDEX + (1.0 - INDEX - STREET) * stand as f32 / all.max(1) as f32,
            None => 0.0,
        };
        Self {
            part: part.max(self.part),
            over,
        }
    }
}

#[cfg(target_arch = "wasm32")]
mod page {
    use super::*;
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen]
    extern "C" {
        /// Tells the page how much is there, from 0 to 1, whether that will do, and which keys do what.
        #[wasm_bindgen(js_namespace = globalThis)]
        fn opening(part: f32, over: bool, keys: &str);
    }

    pub fn tell(now: Res<Opening>) {
        if now.is_changed() {
            opening(now.part, now.over, crate::on_foot());
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod drawn {
    use bevy::{
        asset::RenderAssetUsages,
        image::{CompressedImageFormats, ImageSampler, ImageType},
    };

    use super::*;

    const GROUND: Color = Color::srgb(0.043, 0.063, 0.086);
    const FADE_S: f32 = 0.6;
    /// How long each picture is seen. The page has the same.
    const EACH_S: f32 = 5.0;
    const PICTURES: &str = "opening";

    #[derive(Component)]
    struct Cover;

    /// Its children are the picture that is seen and, over it and clear until its turn, the one that follows.
    /// No more are held: each takes 8 MB.
    #[derive(Component)]
    pub struct Pictures {
        pub names: Vec<String>,
        pub next: usize,
        pub seen_s: f32,
    }

    #[derive(Component)]
    pub struct Picture;

    #[derive(Component)]
    struct Bar;

    pub fn plugin(app: &mut App) {
        app.add_systems(Startup, draw).add_systems(
            Update,
            (turn.run_if(waiting), fit, fill, fade).run_if(any_with_component::<Cover>),
        );
    }

    fn draw(
        mut commands: Commands,
        mut images: ResMut<Assets<Image>>,
        server: Res<AssetServer>,
        options: Res<Options>,
    ) {
        let wordmark = Image::from_buffer(
            include_bytes!("../icon/wordmark.png"),
            ImageType::Extension("png"),
            CompressedImageFormats::NONE,
            true,
            ImageSampler::linear(),
            RenderAssetUsages::RENDER_WORLD,
        );
        let words = |text: &str, size: f32, color: Color| {
            (
                Text::new(text),
                TextFont {
                    font_size: FontSize::Px(size),
                    ..default()
                },
                TextColor(color),
            )
        };
        let cover = commands
            .spawn((
                Cover,
                // Over the world and its notes, under the menu, which can already be opened.
                GlobalZIndex(1),
                BackgroundColor(GROUND),
                Node {
                    position_type: PositionType::Absolute,
                    width: percent(100),
                    height: percent(100),
                    overflow: Overflow::clip(),
                    ..default()
                },
            ))
            .id();
        // The pictures show the world the player was built for. Another has none, nor has a run from the repository.
        let folder = std::path::Path::new(&crate::own_files()).join(PICTURES);
        if options.places_here && folder.exists() {
            let mut names: Vec<_> = std::fs::read_dir(&folder)
                .expect("the opening pictures can be listed")
                .map(|file| file.expect("an opening picture").file_name())
                .map(|name| format!("{PICTURES}/{}", name.to_string_lossy()))
                .collect();
            names.sort();
            // A short wait shows only one or two: begin with any of them.
            let now = std::time::UNIX_EPOCH.elapsed().expect("a clock that is right");
            let first = now.subsec_micros() as usize % names.len();
            let shown = picture(&server, &names[first], 1.0);
            let next = (first + 1) % names.len();
            commands.spawn((
                Pictures {
                    names,
                    next,
                    seen_s: 0.0,
                },
                Node {
                    position_type: PositionType::Absolute,
                    ..default()
                },
                ChildOf(cover),
                children![shown],
            ));
        }
        // The wordmark is white, and so is many a skyline.
        commands.spawn((
            ChildOf(cover),
            Node {
                position_type: PositionType::Absolute,
                width: percent(100),
                height: percent(40),
                ..default()
            },
            BackgroundGradient::from(LinearGradient::to_bottom(vec![
                ColorStop::auto(GROUND.with_alpha(0.72)),
                ColorStop::auto(GROUND.with_alpha(0.0)),
            ])),
        ));
        commands.spawn((
            ChildOf(cover),
            Node {
                position_type: PositionType::Absolute,
                top: percent(12),
                width: percent(100),
                justify_content: JustifyContent::Center,
                ..default()
            },
            children![(
                ImageNode::new(images.add(wordmark.expect("the wordmark is a picture"))),
                Node {
                    width: percent(72),
                    max_width: px(720),
                    ..default()
                },
            )],
        ));
        commands.spawn((
            ChildOf(cover),
            Node {
                position_type: PositionType::Absolute,
                bottom: px(0),
                width: percent(100),
                padding: UiRect::new(px(28), px(28), px(18), px(22)),
                flex_direction: FlexDirection::Column,
                row_gap: px(10),
                ..default()
            },
            BackgroundColor(GROUND.with_alpha(0.72)),
            children![
                words("Loading the world", 18.0, Color::WHITE),
                words(crate::on_foot(), 15.0, Color::srgb(0.77, 0.81, 0.84)),
                (
                    Node {
                        width: percent(100),
                        height: px(4),
                        ..default()
                    },
                    BackgroundColor(Color::srgba(1.0, 1.0, 1.0, 0.25)),
                    children![(
                        Bar,
                        Node {
                            width: percent(0),
                            height: percent(100),
                            ..default()
                        },
                        BackgroundColor(Color::WHITE),
                    )],
                ),
            ],
        ));
    }

    pub fn picture(server: &AssetServer, name: &str, alpha: f32) -> impl Bundle {
        (
            Picture,
            ImageNode::new(server.load(name.to_owned())).with_color(Color::WHITE.with_alpha(alpha)),
            Node {
                position_type: PositionType::Absolute,
                ..default()
            },
        )
    }

    /// Each picture gives way to the next, once that is there.
    pub fn turn(
        mut commands: Commands,
        time: Res<Time<Real>>,
        server: Res<AssetServer>,
        images: Res<Assets<Image>>,
        pictures: Option<Single<(Entity, &mut Pictures, &Children)>>,
        mut shown: Query<&mut ImageNode, With<Picture>>,
    ) {
        let Some((entity, mut pictures, children)) = pictures.map(Single::into_inner) else {
            return;
        };
        let there = |image: &ImageNode| images.contains(&image.image);
        let &[seen, ref following @ ..] = &**children else {
            return;
        };
        if !shown.get(seen).is_ok_and(there) {
            return;
        }
        let Some(&following) = following.first() else {
            let name = &pictures.names[pictures.next];
            commands.spawn((picture(&server, name, 0.0), ChildOf(entity)));
            pictures.next = (pictures.next + 1) % pictures.names.len();
            pictures.seen_s = 0.0;
            return;
        };
        pictures.seen_s += time.delta_secs();
        let Ok(mut image) = shown.get_mut(following) else {
            return;
        };
        if pictures.seen_s < EACH_S || !there(&image) {
            return;
        }
        let alpha = image.color.alpha() + time.delta_secs().min(0.05) / FADE_S;
        image.color.set_alpha(alpha.min(1.0));
        if alpha >= 1.0 {
            commands.entity(seen).despawn();
        }
    }

    /// The picture fills the window and loses what does not fit.
    fn fit(
        window: Single<&Window>,
        images: Res<Assets<Image>>,
        mut picture: Query<(&ImageNode, &mut Node), With<Picture>>,
    ) {
        for (image, mut node) in &mut picture {
            let Some(size) = images.get(&image.image).map(|i| i.size_f32()) else {
                continue;
            };
            let (window, shown) = (window.size(), covering(size, window.size()));
            node.set_if_neq(Node {
                position_type: PositionType::Absolute,
                left: px((window.x - shown.x) / 2.0),
                top: px((window.y - shown.y) / 2.0),
                width: px(shown.x),
                height: px(shown.y),
                ..default()
            });
        }
    }

    pub fn covering(picture: Vec2, window: Vec2) -> Vec2 {
        picture * (window / picture).max_element()
    }

    /// Follows what is there, without jumps.
    fn fill(opening: Res<Opening>, time: Res<Time<Real>>, mut bar: Single<&mut Node, With<Bar>>) {
        let Val::Percent(shown) = bar.width else { return };
        let to = opening.part * 100.0;
        bar.width = percent(shown + (to - shown) * (1.0 - (-6.0 * time.delta_secs()).exp()));
    }

    fn fade(
        mut commands: Commands,
        opening: Res<Opening>,
        time: Res<Time<Real>>,
        cover: Single<Entity, With<Cover>>,
        children: Query<&Children>,
        mut parts: Query<(
            Option<&mut BackgroundColor>,
            Option<&mut ImageNode>,
            Option<&mut TextColor>,
            Option<&mut BackgroundGradient>,
        )>,
    ) {
        if !opening.over {
            return;
        }
        let step = time.delta_secs().min(0.05) / FADE_S;
        let mut left = 0.0_f32;
        for part in std::iter::once(*cover).chain(children.iter_descendants(*cover)) {
            let Ok((ground, image, text, mut shade)) = parts.get_mut(part) else {
                continue;
            };
            let mut dim = |color: &mut Color| {
                let alpha = (color.alpha() - step).max(0.0);
                color.set_alpha(alpha);
                left = left.max(alpha);
            };
            if let Some(mut ground) = ground {
                dim(&mut ground.0);
            }
            if let Some(mut image) = image {
                dim(&mut image.color);
            }
            if let Some(mut text) = text {
                dim(&mut text.0);
            }
            for gradient in shade.iter_mut().flat_map(|shade| &mut shade.0) {
                let Gradient::Linear(gradient) = gradient else { continue };
                gradient.stops.iter_mut().for_each(|stop| dim(&mut stop.color));
            }
        }
        if left == 0.0 {
            commands.entity(*cover).despawn();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bar_never_goes_back_and_ends_full() {
        let start = Opening::default().next(None, false);
        assert_eq!(start.part, 0.0);
        let some = start.next(Some((3, 4)), false);
        assert!(some.part > 0.5 && some.part < 1.0 && !some.over);
        // More turned out to be needed.
        assert_eq!(some.next(Some((3, 30)), false).part, some.part);
        let street = some.next(Some((4, 4)), false);
        assert!(street.part > some.part && street.part < 1. && !street.over);
        let end = some.next(Some((3, 30)), true);
        assert!(end.part == 1.0 && end.over);
    }

    #[test]
    fn keys_reach_the_game_only_once_it_is_seen() {
        use bevy::input::{ButtonState, InputPlugin, keyboard::KeyboardInput};
        let mut app = App::new();
        app.add_plugins(InputPlugin)
            .init_resource::<Opening>()
            .add_systems(PreUpdate, hold_keys.after(InputSystems).run_if(waiting));
        let mut pressed = |over| {
            app.world_mut().resource_mut::<Opening>().over = over;
            app.world_mut().write_message(KeyboardInput {
                key_code: KeyCode::KeyW,
                logical_key: bevy::input::keyboard::Key::Character("w".into()),
                state: ButtonState::Pressed,
                text: None,
                repeat: false,
                window: Entity::PLACEHOLDER,
            });
            app.update();
            app.world().resource::<ButtonInput<KeyCode>>().pressed(KeyCode::KeyW)
        };
        assert!(!pressed(false));
        assert!(pressed(true));
    }

    #[test]
    fn a_tab_in_the_background_does_not_use_up_the_patience() {
        assert!(longer(0.0, 10.0 * AT_MOST_S) < AT_MOST_S);
        let frames = (AT_MOST_S * 60.0) as u32 + 60;
        assert!((0..frames).fold(0.0, |waited, _| longer(waited, 1.0 / 60.0)) > AT_MOST_S);
    }

    #[test]
    fn a_picture_covers_a_window_of_any_shape() {
        for window in [
            Vec2::new(1600.0, 900.0),
            Vec2::new(400.0, 900.0),
            Vec2::new(2000.0, 300.0),
        ] {
            let shown = drawn::covering(Vec2::new(1920.0, 1080.0), window);
            assert!(shown.cmpge(window - 0.01).all());
            assert!((shown.x / shown.y - 16.0 / 9.0).abs() < 1e-4);
        }
    }

    #[test]
    fn the_pictures_take_turns_and_begin_again() {
        use bevy::{
            asset::io::{
                AssetSourceBuilder, AssetSourceId,
                memory::{Dir, MemoryAssetReader},
            },
            image::{CompressedImageFormats, ImageLoader},
        };
        use std::time::{Duration, Instant};
        let names = ["a.png", "b.png", "c.png"];
        let root = Dir::default();
        for name in names {
            root.insert_asset(name.as_ref(), include_bytes!("../icon/wordmark.png"));
        }
        let mut app = App::new();
        app.register_asset_source(
            AssetSourceId::Default,
            AssetSourceBuilder::new(move || Box::new(MemoryAssetReader { root: root.clone() })),
        )
        .add_plugins((TaskPoolPlugin::default(), AssetPlugin::default()))
        .init_asset::<Image>()
        .register_asset_loader(ImageLoader::new(CompressedImageFormats::NONE))
        .init_resource::<Time<Real>>()
        .add_systems(Update, drawn::turn);
        let first = drawn::picture(app.world().resource::<AssetServer>(), names[0], 1.0);
        app.world_mut().spawn((
            drawn::Pictures {
                names: names.map(String::from).to_vec(),
                next: 1,
                seen_s: 0.0,
            },
            children![first],
        ));
        // What is seen, each time that changes.
        let mut seen: Vec<String> = Vec::new();
        let began = Instant::now();
        while seen.len() < 5 {
            assert!(began.elapsed() < Duration::from_secs(20), "only saw {seen:?}");
            app.world_mut()
                .resource_mut::<Time<Real>>()
                .update_with_duration(Duration::from_millis(100));
            app.update();
            let mut shown = app.world_mut().query_filtered::<&ImageNode, With<drawn::Picture>>();
            let shown: Vec<_> = shown.iter(app.world()).cloned().collect();
            assert!(shown.len() <= 2, "holds {} pictures", shown.len());
            for image in shown.iter().filter(|image| image.color.alpha() == 1.0) {
                let name = image.image.path().unwrap().to_string();
                if shown.len() == 1 && seen.last() != Some(&name) {
                    seen.push(name);
                }
            }
            std::thread::yield_now();
        }
        assert_eq!(seen, ["a.png", "b.png", "c.png", "a.png", "b.png"]);
    }
}
