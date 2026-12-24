/// Frames drawn after the last tile lands, for temporal effects and exposure to settle.
pub const SETTLE: usize = 120;
/// Frames then timed.
pub const TIMED: usize = 240;

#[derive(Default)]
pub struct Timing {
    pub quiet: usize,
    pub frames: Vec<f32>,
    pub timed_out: bool,
}

impl Timing {
    pub fn advance(&mut self, ready: bool, past_deadline: bool, hidden: bool, frame_ms: f32) -> bool {
        // A late arrival cannot undo a missed deadline. Slow rendering alone never misses it.
        self.timed_out |= past_deadline && !ready;
        if hidden || (!ready && !self.timed_out) {
            self.quiet = 0;
            self.frames.clear();
            return false;
        }
        self.quiet += 1;
        if self.quiet > SETTLE && self.frames.len() < TIMED {
            self.frames.push(frame_ms);
        }
        self.quiet == SETTLE + TIMED + 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slow_frames_after_loading_do_not_time_out_the_shot() {
        let mut shot = Timing::default();
        assert!(!shot.advance(false, false, false, 10.));
        for i in 0..=SETTLE + TIMED {
            let seconds = 73. + i as f32 * 1.3;
            assert_eq!(shot.advance(true, seconds > 90., false, 1300.), i == SETTLE + TIMED);
        }
        assert_eq!(shot.frames.len(), TIMED);
        assert!(!shot.timed_out);
    }

    #[test]
    fn missing_scene_at_deadline_still_gets_a_diagnostic_shot() {
        let mut shot = Timing::default();
        for _ in 0..500 {
            assert!(!shot.advance(false, false, false, 10.));
        }
        assert!(!shot.timed_out);
        for i in 0..=SETTLE + TIMED {
            assert_eq!(shot.advance(false, true, false, 10.), i == SETTLE + TIMED);
            assert!(shot.timed_out);
        }
    }

    #[test]
    fn interrupted_sample_restarts_after_the_scene_settles_again() {
        let mut shot = Timing::default();
        for _ in 0..SETTLE + 5 {
            assert!(!shot.advance(true, false, false, 10.));
        }
        assert!(!shot.advance(false, false, false, 10.));
        assert!(shot.frames.is_empty());
    }
}
