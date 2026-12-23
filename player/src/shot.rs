//! `--shot out.png`: one view, timed and drawn once the world around it has settled.

use bevy::{
    prelude::*,
    render::view::screenshot::{Screenshot, ScreenshotCaptured, save_to_disk},
    window::WindowOccluded,
};

use crate::{options::Options, props::Props, rocks::Heap, stream::Streaming, street::Study, walker::Walker};

/// Frames drawn after the last tile lands, for temporal effects and exposure to settle.
const SETTLE: usize = 120;
/// Frames then timed.
const TIMED: usize = 240;

pub fn take(
    mut commands: Commands,
    options: Res<Options>,
    streaming: Res<Streaming>,
    time: Res<Time<Real>>,
    server: Res<AssetServer>,
    drawn: Query<(&Mesh3d, Option<&MeshMaterial3d<StandardMaterial>>, &ViewVisibility)>,
    walker: Single<&Walker>,
    props: Res<Props>,
    study: Option<Res<Study>>,
    heaps: Query<(), With<Heap>>,
    mut covered: MessageReader<WindowOccluded>,
    mut hidden: Local<bool>,
    mut marks: Local<[Option<f32>; 2]>,
    mut quiet: Local<usize>,
    mut frames: Local<Vec<f32>>,
) {
    let Some(path) = &options.shot else { return };
    let waited = time.elapsed_secs() > options.shot_timeout_s;
    // Trees and textures arrive after the tiles that place them.
    let arriving = *quiet <= SETTLE
        && (props.coming() > 0
            || study.is_some_and(|s| s.coming())
            || !heaps.is_empty()
            || drawn.iter().any(|(mesh, material, _)| {
                server.load_state(&mesh.0).is_loading()
                    || material.is_some_and(|m| server.load_state(&m.0).is_loading())
            }));
    // Seconds from launch, for comparing how fast worlds load.
    let since = time.startup().elapsed().as_secs_f32();
    if walker.held.is_none() && marks[0].is_none() {
        marks[0] = Some(since);
        info!("load: ground under the player at {since:.2} s");
    }
    if streaming.settled() && marks[1].is_none() {
        marks[1] = Some(since);
        info!("load: all {} tiles at {since:.2} s", streaming.loaded());
    }
    if *quiet == 1 {
        info!("load: trees and textures too at {since:.2} s");
    }
    *quiet = if streaming.settled() && !arriving || waited {
        *quiet + 1
    } else {
        0
    };
    // The system stops drawing a covered window: such frames measure nothing and come out black.
    for change in covered.read() {
        *hidden = change.occluded;
        warn!(
            "the window is {}",
            if *hidden { "covered: waiting" } else { "in view again" }
        );
    }
    if *hidden {
        *quiet = 0;
        frames.clear();
    }
    if *quiet > SETTLE && frames.len() < TIMED {
        frames.push(time.delta_secs() * 1000.0);
    }
    if *quiet == SETTLE + TIMED + 1 {
        let mean = frames.iter().sum::<f32>() / frames.len() as f32;
        frames.sort_by(f32::total_cmp);
        info!(
            "frame time: mean {mean:.1} ms, 95% {:.1}, worst {:.1}, {} parts drawn",
            frames[TIMED * 95 / 100],
            frames[TIMED - 1],
            drawn.iter().filter(|d| d.2.get()).count()
        );
        if waited {
            error!(
                "the view did not settle: {} tiles and {} trees are still missing",
                streaming.missing(),
                props.coming()
            );
        }
        commands
            .spawn(Screenshot::primary_window())
            .observe(save_to_disk(path.clone()))
            .observe(|_: On<ScreenshotCaptured>, mut exit: MessageWriter<AppExit>| {
                exit.write(AppExit::Success);
            });
    }
}
