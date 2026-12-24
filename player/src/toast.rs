//! A short message on the screen when something could not be loaded.

use std::collections::{BTreeMap, HashMap};

use bevy::{
    asset::{AssetPath, UntypedAssetLoadFailedEvent},
    prelude::*,
};

use crate::stream::RETRY_S;

/// Asking again takes up to ten seconds to fail: what is still missing stays up without a break, and
/// what came after all goes.
const STAYS_S: f32 = RETRY_S + 10.0;

/// What could not be loaded, and until when to say so.
#[derive(Resource, Default)]
struct Failed {
    files: HashMap<AssetPath<'static>, f32>,
    /// A file came and lacks something.
    parts: Option<f32>,
}

#[derive(Component)]
struct Toast;

#[derive(Component)]
struct Words;

pub fn plugin(app: &mut App) {
    app.init_resource::<Failed>()
        .add_observer(
            |_: On<crate::IncompleteScene>, mut failed: ResMut<Failed>, time: Res<Time<Real>>| {
                failed.parts = Some(time.elapsed_secs() + STAYS_S);
            },
        )
        .add_systems(Startup, spawn)
        .add_systems(Update, show);
}

fn spawn(mut commands: Commands) {
    commands
        .spawn((
            Toast,
            Visibility::Hidden,
            GlobalZIndex(2),
            Node {
                position_type: PositionType::Absolute,
                top: px(12),
                width: percent(100),
                justify_content: JustifyContent::Center,
                ..default()
            },
        ))
        .with_child((
            Node {
                max_width: percent(60),
                padding: UiRect::axes(px(12), px(7)),
                border_radius: BorderRadius::all(px(6)),
                ..default()
            },
            BackgroundColor(Color::srgba(0.45, 0.12, 0.08, 0.9)),
            children![(
                Words,
                Text::default(),
                TextFont {
                    font_size: FontSize::Px(14.0),
                    ..default()
                },
            )],
        ));
}

fn show(
    mut losses: MessageReader<UntypedAssetLoadFailedEvent>,
    mut failed: ResMut<Failed>,
    mut visible: Single<&mut Visibility, With<Toast>>,
    mut words: Single<&mut Text, With<Words>>,
    time: Res<Time<Real>>,
) {
    let now = time.elapsed_secs();
    for loss in losses.read() {
        failed.files.insert(loss.path.clone(), now + STAYS_S);
    }
    if failed.files.is_empty() && failed.parts.is_none() && **visible == Visibility::Hidden {
        return;
    }
    failed.files.retain(|_, until| now < *until);
    failed.parts = failed.parts.filter(|until| now < *until);
    let line = line(&failed);
    visible.set_if_neq(if line.is_empty() {
        Visibility::Hidden
    } else {
        Visibility::Inherited
    });
    words.set_if_neq(Text(line));
}

fn line(failed: &Failed) -> String {
    let mut counts = BTreeMap::new();
    for path in failed.files.keys() {
        let kind = match path.path().extension().and_then(|e| e.to_str()) {
            Some("tile" | "page") => "map piece",
            Some(crate::texture::MAP) => "texture",
            Some("glb") => "model",
            _ => "file",
        };
        *counts.entry(kind).or_insert(0) += 1;
    }
    let mut what: Vec<_> = counts
        .into_iter()
        .map(|(kind, n)| format!("{n} {kind}{}", if n == 1 { "" } else { "s" }))
        .collect();
    if failed.parts.is_some() {
        what.push("part of the scene".into());
    }
    if what.is_empty() {
        return String::new();
    }
    format!("Could not load {}", what.join(", "))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use bevy::time::TimeUpdateStrategy;

    use super::*;

    fn says(app: &mut App) -> Option<String> {
        let world = app.world_mut();
        let visible = *world
            .query_filtered::<&Visibility, With<Toast>>()
            .single(world)
            .unwrap();
        let words = world.query_filtered::<&Text, With<Words>>().single(world).unwrap();
        (visible != Visibility::Hidden).then(|| words.0.clone())
    }

    fn pass(app: &mut App, seconds: f32) {
        app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f32(seconds)));
        app.update();
        app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::ZERO));
    }

    /// Asks for files that are not there, until each has failed.
    fn lose(app: &mut App, paths: &[&'static str]) {
        let server = app.world().resource::<AssetServer>().clone();
        let asked: Vec<Handle<Image>> = paths.iter().map(|path| server.load(*path)).collect();
        for _ in 0..5000 {
            if asked.iter().all(|file| server.load_state(file).is_failed()) {
                break;
            }
            std::thread::sleep(Duration::from_millis(1));
            app.update();
        }
        app.update();
    }

    #[test]
    fn says_what_is_missing_for_as_long_as_it_is() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default()))
            .init_asset::<Image>()
            .add_plugins(plugin);
        pass(&mut app, 1.0);
        assert_eq!(says(&mut app), None);
        lose(&mut app, &["none/a.tile", "none/b.tile", "none/c.map"]);
        app.world_mut().trigger(crate::IncompleteScene);
        app.update();
        assert_eq!(
            says(&mut app).as_deref(),
            Some("Could not load 2 map pieces, 1 texture, part of the scene")
        );
        // One of them is asked for again in time, and fails again. The rest came.
        pass(&mut app, STAYS_S - 1.0);
        lose(&mut app, &["none/a.tile"]);
        pass(&mut app, 2.0);
        assert_eq!(says(&mut app).as_deref(), Some("Could not load 1 map piece"));
        pass(&mut app, STAYS_S);
        assert_eq!(says(&mut app), None);
    }
}
