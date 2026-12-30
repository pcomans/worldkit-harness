//! Shares a page's only thread between loading and drawing: loading work waits its turn, and what
//! does not fit in this frame waits for the next. The native player loads on other threads.

use crate::stream::Streaming;
use bevy::{platform::time::Instant, prelude::*};
use std::{
    future::poll_fn,
    sync::Mutex,
    task::{Poll, Waker},
    time::Duration,
};

/// Loading work a frame may start. The last piece can run over.
const SHARE: Duration = Duration::from_millis(6);

/// Whether the opening street is on screen, and who waits for it.
static SHOWN: Mutex<(bool, Vec<Waker>)> = Mutex::new((false, Vec::new()));

static SPENT: Mutex<(Duration, Vec<Waker>)> = Mutex::new((Duration::ZERO, Vec::new()));

pub fn plugin(app: &mut App) {
    app.add_systems(
        Last,
        |streaming: Res<Streaming>, opening: Res<crate::opening::Opening>, mut told: Local<bool>| {
            if !*told && streaming.around() && opening.over {
                *told = true;
                let waiting = {
                    let mut shown = SHOWN.lock().unwrap();
                    shown.0 = true;
                    std::mem::take(&mut shown.1)
                };
                waiting.into_iter().for_each(Waker::wake);
            }
        },
    );
    app.add_systems(First, || {
        let waiting = {
            let mut spent = SPENT.lock().unwrap();
            spent.0 = Duration::ZERO;
            std::mem::take(&mut spent.1)
        };
        waiting.into_iter().for_each(Waker::wake);
    });
}

/// Farther tiles share the same connection as the models that hold the opening.
pub fn is_shown() -> bool {
    SHOWN.lock().unwrap().0
}

/// Wait for the first street, including its buildings and trees, before requesting what stands farther off.
pub async fn shown() {
    poll_fn(|cx| {
        let mut shown = SHOWN.lock().unwrap();
        if shown.0 {
            return Poll::Ready(());
        }
        shown.1.push(cx.waker().clone());
        Poll::Pending
    })
    .await;
}

/// Waits until this frame has time left. What is done until the answer is dropped counts.
pub async fn turn() -> Work {
    poll_fn(|cx| {
        let mut spent = SPENT.lock().unwrap();
        // Keep further results outside WASM while a full frame of uploads is waiting.
        if spent.0 < SHARE && crate::upload::phone::waiting() < crate::memory::uploads::PER_FRAME {
            return Poll::Ready(());
        }
        spent.1.push(cx.waker().clone());
        Poll::Pending
    })
    .await;
    Work(Instant::now())
}

pub struct Work(Instant);

impl Drop for Work {
    fn drop(&mut self) {
        SPENT.lock().unwrap().0 += self.0.elapsed();
    }
}
