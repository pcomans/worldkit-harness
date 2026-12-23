//! Shares a page's only thread between loading and drawing: loading work waits its turn, and what
//! does not fit in this frame waits for the next. The native player loads on other threads.

use bevy::{platform::time::Instant, prelude::*};
use std::{
    future::poll_fn,
    sync::Mutex,
    task::{Poll, Waker},
    time::Duration,
};

/// Loading work a frame may start. The last piece can run over.
const SHARE: Duration = Duration::from_millis(6);

static SPENT: Mutex<(Duration, Vec<Waker>)> = Mutex::new((Duration::ZERO, Vec::new()));

pub fn plugin(app: &mut App) {
    app.add_systems(First, || {
        let waiting = {
            let mut spent = SPENT.lock().unwrap();
            spent.0 = Duration::ZERO;
            std::mem::take(&mut spent.1)
        };
        waiting.into_iter().for_each(Waker::wake);
    });
}

/// Waits until this frame has time left. What is done until the answer is dropped counts.
pub async fn turn() -> Work {
    poll_fn(|cx| {
        let mut spent = SPENT.lock().unwrap();
        if spent.0 < SHARE {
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
