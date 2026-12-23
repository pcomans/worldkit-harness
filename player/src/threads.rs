//! Tells macOS which threads draw the frame. Left alone they wait their turn with everything
//! else on the machine, and a frame is as late as the last of them.

use bevy::{
    app::{TaskPoolOptions, TaskPoolPlugin},
    prelude::*,
    render::{Render, RenderApp},
};

pub fn pools() -> TaskPoolPlugin {
    let mut task_pool_options = TaskPoolOptions::default();
    task_pool_options.compute.on_thread_spawn = Some(std::sync::Arc::new(hurry));
    TaskPoolPlugin { task_pool_options }
}

/// The thread that runs the renderer is no pool's: it speaks for itself, from within.
pub fn plugin(app: &mut App) {
    if let Some(render) = app.get_sub_app_mut(RenderApp) {
        let mut done = false;
        render.add_systems(Render, move |_: &mut World| {
            if !std::mem::replace(&mut done, true) {
                hurry();
            }
        });
    }
}

fn hurry() {
    #[cfg(target_os = "macos")]
    // SAFETY: it only sets the class of the calling thread.
    let failed = unsafe { libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_USER_INTERACTIVE, 0) };
    #[cfg(target_os = "macos")]
    if failed != 0 {
        warn!("macOS refused a thread its priority: error {failed}");
    }
}
