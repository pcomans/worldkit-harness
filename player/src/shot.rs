//! `--shot out.png`: one view, timed and drawn once the world around it has settled.

use bevy::{
    ecs::system::SystemParam,
    prelude::*,
    render::view::screenshot::{Screenshot, ScreenshotCaptured, save_to_disk},
    window::WindowOccluded,
};

use crate::{
    options::Options, props::Props, rocks::Heap, stream::Streaming, street::Study, verge::Verge, walker::Walker,
};

mod timing;
use timing::{SETTLE, TIMED, Timing};

// Meshes can be in the scene before the referenced textures and props arrive.
#[derive(SystemParam)]
pub struct Scene<'w, 's> {
    pub props: Res<'w, Props>,
    study: Option<Res<'w, Study>>,
    verge: Option<Res<'w, Verge>>,
    clusters: Query<'w, 's, &'static crate::clusters::TileModels>,
    structures: Query<'w, 's, &'static crate::structures::Instance>,
    heaps: Query<'w, 's, (), With<Heap>>,
    server: Res<'w, AssetServer>,
    materials: Res<'w, Assets<StandardMaterial>>,
    drawn: Query<
        'w,
        's,
        (
            &'static Mesh3d,
            Option<&'static MeshMaterial3d<StandardMaterial>>,
            &'static ViewVisibility,
        ),
    >,
}

impl Scene<'_, '_> {
    pub fn arriving(&self) -> bool {
        self.props.coming() > 0
            || self.clusters.iter().any(|m| m.loading)
            || self.structures.iter().any(|s| s.loading())
            || self.study.as_ref().is_some_and(|s| s.coming())
            || self.verge.as_ref().is_some_and(|v| v.pending)
            || !self.heaps.is_empty()
            || self.drawn.iter().any(|(mesh, material, _)| {
                self.server.load_state(&mesh.0).is_loading()
                    || material.is_some_and(|m| self.server.load_state(&m.0).is_loading())
            })
            || self.materials.iter().any(|(_, m)| {
                [
                    &m.base_color_texture,
                    &m.normal_map_texture,
                    &m.metallic_roughness_texture,
                ]
                .into_iter()
                .flatten()
                .any(|texture| self.server.load_state(texture).is_loading())
            })
    }
}

pub fn take(
    mut commands: Commands,
    options: Res<Options>,
    streaming: Res<Streaming>,
    time: Res<Time<Real>>,
    scene: Scene,
    walker: Single<&Walker>,
    mut covered: MessageReader<WindowOccluded>,
    mut hidden: Local<bool>,
    mut marks: Local<[Option<f32>; 2]>,
    mut timing: Local<Timing>,
) {
    let Some(path) = &options.shot else { return };
    let ready = streaming.settled() && (timing.quiet > SETTLE || !scene.arriving());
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
    // The system stops drawing a covered window: such frames measure nothing and come out black.
    for change in covered.read() {
        *hidden = change.occluded;
        warn!(
            "the window is {}",
            if *hidden { "covered: waiting" } else { "in view again" }
        );
    }
    let timed_out = timing.timed_out;
    let capture = timing.advance(
        ready,
        time.elapsed_secs() > options.shot_timeout_s,
        *hidden,
        time.delta_secs() * 1000.0,
    );
    if !timed_out && timing.timed_out {
        error!(
            "the view did not settle by {since:.2} s: streaming settled={}, {} missing tiles, {} pending trees, assets arriving={}",
            streaming.settled(),
            streaming.missing(),
            scene.props.coming(),
            scene.arriving()
        );
    }
    if timing.quiet == 1 && !timing.timed_out {
        info!("load: trees and textures too at {since:.2} s");
    }
    if capture {
        let failed = timing.timed_out;
        let frames = &mut timing.frames;
        let mean = frames.iter().sum::<f32>() / frames.len() as f32;
        frames.sort_by(f32::total_cmp);
        info!(
            "frame time: mean {mean:.1} ms, 95% {:.1}, worst {:.1}, {} parts drawn",
            frames[TIMED * 95 / 100],
            frames[TIMED - 1],
            scene.drawn.iter().filter(|d| d.2.get()).count()
        );
        commands
            .spawn(Screenshot::primary_window())
            .observe(save_to_disk(path.clone()))
            .observe(move |_: On<ScreenshotCaptured>, mut exit: MessageWriter<AppExit>| {
                exit.write(if failed { AppExit::error() } else { AppExit::Success });
            });
    }
}
