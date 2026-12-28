//! Phone streaming policy. Count allocated mesh blocks and image assets together.
const MIB: u64 = 1 << 20;
const RESIDENT: u64 = 620 * MIB;

#[derive(Default)]
pub struct Budget {
    steps: u8,
    used: u64,
    changed: f32,
    pub full: bool,
}

impl Budget {
    pub fn update(&mut self, used: u64, loading: usize, now: f32) {
        // Reserve one mesh block for each tile in flight until the renderer can count it.
        self.used = used;
        self.full = !self.admit(loading + 1);
        if self.full && (self.steps == 0 || now - self.changed >= 0.5) {
            self.steps = (self.steps + 1).min(4);
            self.changed = now;
        } else if self.steps > 0 && used + 64 * MIB < RESIDENT && loading == 0 && now - self.changed >= 2. {
            self.steps -= 1;
            self.changed = now;
        }
    }

    pub fn admit(&self, count: usize) -> bool {
        self.used + count as u64 * (4 * MIB) <= RESIDENT
    }

    pub fn keep_children(&self, refined: bool, parent_ready: bool) -> bool {
        self.steps > 0 && refined && !parent_ready
    }

    pub fn reach(&self, requested: f32, floor: f32) -> f32 {
        (requested * [1., 0.75, 0.5, 0.25, 0.][self.steps as usize]).max(floor)
    }
}

#[cfg(target_arch = "wasm32")]
static USED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

pub fn resident() -> u64 {
    #[cfg(target_arch = "wasm32")]
    return USED.load(std::sync::atomic::Ordering::Relaxed) as u64
        + crate::upload::phone::waiting() as u64
        + heap_overrun(heap::peak());
    #[cfg(not(target_arch = "wasm32"))]
    0
}

// The render world owns both. Count shared images once and include empty space in mesh blocks.
#[cfg(target_arch = "wasm32")]
pub fn measure(
    meshes: bevy::prelude::Res<bevy::render::mesh::allocator::MeshAllocator>,
    images: bevy::prelude::Res<bevy::render::render_asset::RenderAssets<bevy::render::texture::GpuImage>>,
) {
    let mut bytes = meshes.slabs_size();
    for (_, image) in images.iter() {
        let d = &image.texture_descriptor;
        for level in 0..d.mip_level_count {
            bytes += d.format.theoretical_memory_footprint(d.mip_level_size(level).unwrap()) * d.sample_count as u64;
        }
    }
    USED.store(bytes.min(u32::MAX as u64) as u32, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_uploads_count_and_pressure_never_takes_the_ground() {
        let mut b = Budget::default();
        b.update(RESIDENT - MIB, 2, 1.);
        assert!(b.full);
        assert!(b.reach(1200., 200.) < 1200.);
        for i in 2..20 {
            b.update(RESIDENT, 0, i as f32);
        }
        assert_eq!(b.reach(1200., 200.), 200.);
    }

    #[test]
    fn wait_for_eviction_and_real_headroom_before_restoring_detail() {
        let mut b = Budget::default();
        b.update(RESIDENT, 0, 1.);
        b.update(RESIDENT, 0, 1.01);
        assert_eq!(b.steps, 1);
        b.update(RESIDENT - 4 * MIB, 0, 4.);
        assert_eq!(b.steps, 1);
        b.update(0, 1, 6.);
        assert_eq!(b.steps, 1);
        b.update(0, 0, 9.);
        assert_eq!(b.steps, 0);
    }
}

#[test]
fn heap_overrun_reduces_room_for_detail_in_the_same_frame() {
    let mut b = Budget::default();
    b.update(RESIDENT - 8 * MIB, 0, 1.);
    assert!(!b.full);
    assert!(!b.admit(3));
    assert!(b.admit(2));
    b.update(RESIDENT - 8 * MIB + heap_overrun(360 * MIB), 0, 2.);
    assert!(b.full);
    assert_eq!(heap_overrun(200 * MIB), 0);
}

#[cfg(any(test, target_arch = "wasm32"))]
fn heap_overrun(peak: u64) -> u64 {
    peak.saturating_sub(350 * MIB)
}

// The initial reservation in work.rs gives the heap space to grow without copying. Only
// count actual allocations after that, and keep the high-water mark when they are freed.
#[cfg(target_arch = "wasm32")]
pub mod heap {
    use std::{
        alloc::{GlobalAlloc, Layout, System},
        sync::atomic::{AtomicUsize, Ordering::Relaxed},
    };

    static LIVE: AtomicUsize = AtomicUsize::new(0);
    static PEAK: AtomicUsize = AtomicUsize::new(0);

    pub fn begin() {
        PEAK.store(LIVE.load(Relaxed), Relaxed);
    }

    pub fn peak() -> u64 {
        PEAK.load(Relaxed) as u64
    }

    struct Count;
    #[global_allocator]
    static COUNT: Count = Count;

    fn record(ptr: *mut u8, old: usize, new: usize) -> *mut u8 {
        if !ptr.is_null() {
            if new > old {
                let extra = new - old;
                PEAK.fetch_max(LIVE.fetch_add(extra, Relaxed) + extra, Relaxed);
            } else {
                LIVE.fetch_sub(old - new, Relaxed);
            }
        }
        ptr
    }

    // SAFETY: every operation forwards its arguments unchanged to System. Accounting
    // allocates nothing and changes neither the pointer nor the allocation's layout.
    unsafe impl GlobalAlloc for Count {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            record(unsafe { System.alloc(l) }, 0, l.size())
        }
        unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 {
            record(unsafe { System.alloc_zeroed(l) }, 0, l.size())
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            LIVE.fetch_sub(l.size(), Relaxed);
            unsafe { System.dealloc(p, l) }
        }
        unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
            record(unsafe { System.realloc(p, l, n) }, l.size(), n)
        }
    }
}

#[test]
fn keep_the_fine_tiles_until_the_coarser_replacement_is_ready() {
    let mut b = Budget::default();
    b.update(RESIDENT, 0, 1.);
    assert!(b.keep_children(true, false));
    assert!(!b.keep_children(false, false));
    assert!(!b.keep_children(true, true));
}

#[cfg(any(test, target_arch = "wasm32"))]
pub mod uploads {
    use std::collections::VecDeque;

    pub const PER_FRAME: usize = 8 << 20;

    pub const DEDICATED: usize = 512 << 10;

    pub fn widen_indices(count: usize) -> bool {
        count % 2 == 1 && count >= DEDICATED / 2 - 1
    }

    #[test]
    fn dedicated_index_buffers_have_a_whole_number_of_words() {
        // Bevy chooses a slab by padded length, then maps only the exact bytes.
        let boundary = DEDICATED / 2;
        assert!(!widen_indices(boundary - 3));
        assert!(widen_indices(boundary - 1));
        assert!(!widen_indices(boundary));
        assert!(widen_indices(boundary + 1));
    }

    // Streamed meshes and images share one queue. A large item must eventually get a turn.
    pub fn take<T>(waiting: &mut VecDeque<(usize, T)>, mut send: impl FnMut(T)) {
        let mut left = PER_FRAME;
        while let Some(&(size, _)) = waiting.front() {
            if size > left && left != PER_FRAME {
                break;
            }
            left = left.saturating_sub(size);
            let (_, item) = waiting.pop_front().unwrap();
            send(item);
        }
    }

    #[test]
    fn a_burst_is_spread_across_frames_in_arrival_order() {
        let mut waiting = VecDeque::from([(PER_FRAME - 1, "mesh"), (1, "map"), (1, "tree")]);
        let mut sent = Vec::new();
        take(&mut waiting, |id| sent.push(id));
        assert_eq!(sent, ["mesh", "map"]);
        take(&mut waiting, |id| sent.push(id));
        assert_eq!(sent, ["mesh", "map", "tree"]);
    }

    #[test]
    fn an_oversize_item_goes_alone_without_starving_or_wrapping() {
        let mut waiting = VecDeque::from([(1, 1), (usize::MAX, 2), (2, 3)]);
        for expected in 1..=3 {
            let mut sent = Vec::new();
            take(&mut waiting, |id| sent.push(id));
            assert_eq!(sent, [expected]);
        }
        assert!(waiting.is_empty());
    }
}
