//! The plan that patterns on the ground are laid out on: its textures, and the noise that says where it
//! is worn, stained and overgrown.
//!
//! A place on it is metres from the corner of its region, a level-10 tile or a wider one itself: measured from further off, an
//! f32 loses the detail of a texture. Every pattern fits a whole number of times into a region, and the
//! cells of a noise are counted on from region to region, so none is cut off where the next begins.
//!
//! Degrees of longitude shrink toward the poles and a pattern's repeats do not, so east to west the plan is
//! stretched, by a tenth at most. Where that no longer does, at 33, 45, 54 and 60.47 degrees and
//! further on, its scale changes and patterns start anew. They do so on the date line too.

use bevy::{math::DVec2, prelude::*, render::render_resource::ShaderType};

use crate::geo::{TileId, metres_per_degree};

const REGION: u8 = 10;
/// The plan's metres in a degree of latitude, which on the Earth has up to half a hundredth more or less.
const NORTH: f64 = 111_132.0;
/// The fourth change of scale is at this side of a region.
const FOURTH: f64 = 60.46875;

/// Where a tile lies on the plan. The same struct as in street.wesl.
#[derive(ShaderType, Clone, Copy, Debug)]
pub struct Plan {
    /// Its region, counted east and south.
    region: IVec2,
    /// What a region measures on the plan.
    size: Vec2,
    /// The tile's north-west corner in the region.
    corner: Vec2,
    /// The plan's metres in one of the tile's,
    scale: Vec2,
    /// and in one of the region's, taken as a whole.
    stretch: Vec2,
}

impl Default for Plan {
    /// For what lies in no tile.
    fn default() -> Self {
        Self {
            region: IVec2::ZERO,
            size: Vec2::splat(20_000.0),
            corner: Vec2::ZERO,
            scale: Vec2::ONE,
            stretch: Vec2::ONE,
        }
    }
}

impl Plan {
    pub fn of(id: TileId) -> Self {
        let region = Self::region(id);
        let sides = region.sides_deg();
        let equator = metres_per_degree(0.0).x;
        let shrunk = |lat| metres_per_degree(lat).x / equator;
        let step = shrunk(FOURTH).powf(0.25);
        let steps = (shrunk(region.corner().y - sides.y / 2.0).ln() / step.ln()).floor();
        let size = DVec2::new(equator * step.powf(steps + 0.5), NORTH) * sides;
        let from = (id.corner() - region.corner()) * DVec2::new(1.0, -1.0) / sides;
        Self {
            region: IVec2::new(region.x as i32, -(region.y as i32)),
            size: size.as_vec2(),
            corner: (from * size).as_vec2(),
            scale: (size / sides * id.sides_deg() / id.size_m()).as_vec2(),
            stretch: (size / region.size_m()).as_vec2(),
        }
    }

    /// The tile that a place on the plan is measured from.
    pub fn region(id: TileId) -> TileId {
        id.ancestor(id.level.min(REGION))
    }

    /// A place on the plan, from metres east and south of the tile's corner.
    pub fn at(self, p: Vec2) -> Vec2 {
        self.corner + p * self.scale
    }

    /// How often a pattern of about this size fits into a region.
    fn laps(self, size: Vec2) -> Vec2 {
        (self.size / size).round()
    }

    /// A place on the plan in cells of a noise, and how many cells lie before its region.
    fn cells(self, p: Vec2, laps: Vec2) -> (Vec2, IVec2) {
        (p * laps / self.size, self.region * laps.as_ivec2())
    }

    /// The same for a noise in space, whose cells have this size.
    pub fn cells_in_space(self, p: Vec3, size: Vec3) -> (Vec3, IVec3) {
        let (q, before) = self.cells(p.xz(), self.laps(size.xz()));
        (Vec3::new(q.x, p.y / size.y, q.y), IVec3::new(before.x, 0, before.y))
    }

    /// Smooth noise at a place on the plan, from 0 to 1, one bump to about `size` metres. Another `shift`
    /// gives another noise. The same sum as in street.wesl, as are `stains`, `bumps` and `hash`.
    pub fn noise(self, p: Vec2, size: f32, shift: i32) -> f32 {
        self.noise_of(p, self.laps(Vec2::splat(size)), shift)
    }

    /// Patchy at several sizes at once.
    pub fn stains(self, p: Vec2, size: f32, shift: i32) -> f32 {
        let laps = self.laps(Vec2::splat(size));
        // Rounded so that no tenth of a lap lies where the graphics card might round the other way.
        let finer = |times: f32| (laps * times + 0.75).floor();
        self.noise_of(p, laps, shift) * 0.5
            + self.noise_of(p, finer(2.7), shift + 17) * 0.3
            + self.noise_of(p, finer(7.1), shift + 5) * 0.2
    }

    fn noise_of(self, p: Vec2, laps: Vec2, shift: i32) -> f32 {
        let (q, before) = self.cells(p, laps);
        bumps(q, before + shift)
    }
}

/// Smooth noise, from 0 to 1, one bump to the unit, its cells counted on from `before`.
pub fn bumps(p: Vec2, before: IVec2) -> f32 {
    let (i, f) = (p.floor().as_ivec2() + before, p.fract_gl());
    let u = f * f * (3.0 - 2.0 * f);
    let row = |y: i32| hash(i + IVec2::new(0, y)).lerp(hash(i + IVec2::new(1, y)), u.x);
    row(0).lerp(row(1), u.y)
}

/// From 0 to 1, by chance. In whole numbers, which every machine works out alike.
pub fn hash(cell: IVec2) -> f32 {
    let of = cell.as_uvec2();
    let mut h = of.x.wrapping_mul(0x9e37_79b1) ^ of.y.wrapping_mul(0x85eb_ca77);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    ((h ^ (h >> 15)) >> 8) as f32 / 16_777_216.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::{COARSEST, FINEST};

    #[test]
    fn a_tile_wider_than_a_region_is_one_itself() {
        for level in 0..REGION {
            let id = TileId::containing(level, DVec2::new(40.0, 30.0));
            let plan = Plan::of(id);
            assert_eq!((Plan::region(id), plan.corner), (id, Vec2::ZERO));
            let lies = plan.at(id.size_m().as_vec2()) / plan.size;
            assert!(lies.abs_diff_eq(Vec2::ONE, 1e-3), "{level}: {lies}");
        }
    }

    /// Tiles of a level on both sides of a region's east side and of its south side, with a place on that side in each.
    fn across(level: u8, lonlat: DVec2, part: f32) -> [[(Plan, Vec2); 2]; 2] {
        let region = TileId::containing(REGION, lonlat);
        let side = 1 << (level - REGION);
        let (x, y) = (region.x * side, region.y * side);
        let on = |x, y, part: Vec2| {
            let id = TileId { level, x, y };
            let plan = Plan::of(id);
            (plan, plan.at(part * id.size_m().as_vec2()))
        };
        [
            [
                on(x + side - 1, y + side / 3, Vec2::new(1.0, part)),
                on(x + side, y + side / 3, Vec2::new(0.0, part)),
            ],
            [
                on(x + side / 3, y, Vec2::new(part, 1.0)),
                on(x + side / 3, y - 1, Vec2::new(part, 0.0)),
            ],
        ]
    }

    #[test]
    fn patterns_carry_on_from_region_to_region() {
        let widened = [(25.0, 65.0), (20.0, 77.0), (-40.0, -84.0)];
        for lonlat in [(12.3, 40.2), (-122.4, 37.8), (-70.1, -20.3), (30.2, 58.1), (100.0, 0.1)]
            .into_iter()
            .chain(widened)
        {
            for level in [COARSEST, FINEST] {
                for part in [0.0, 0.21, 0.5, 0.83] {
                    for [(a, p), (b, q)] in across(level, lonlat.into(), part) {
                        assert!(a.region != b.region);
                        for size in [0.8, 3.0, 7.0, 11.0, 41.0] {
                            let (here, there) = (a.stains(p, size, 60), b.stains(q, size, 60));
                            assert!((here - there).abs() < 0.03, "{lonlat:?} {size}: {here} and {there}");
                            // A texture's repeats, straight and turned, as `snug` in street.wesl has them.
                            let laps = |plan: Plan| (plan.size / size / 5.0).round() * 5.0;
                            let [u, v] = [(a, p), (b, q)].map(|(plan, p)| p * laps(plan) / plan.size);
                            for way in [Vec2::X, Vec2::Y, Vec2::new(0.8, 0.6), Vec2::new(-0.6, 0.8)] {
                                let apart = (u - v).dot(way);
                                assert!((apart - apart.round()).abs() < 0.03, "{lonlat:?} {size}: {apart}");
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_region_is_stretched_by_a_tenth_at_most_and_keeps_its_detail() {
        let mut scales = 1;
        let mut last = None;
        for y in 512..1000 {
            let plan = Plan::of(TileId { level: REGION, x: 7, y });
            assert!((plan.stretch - 1.0).abs().max_element() < 0.1, "{y}: {}", plan.stretch);
            // A step of an f32 is two millimetres up to here.
            assert!(plan.size.max_element() < 32_768.0);
            scales += i32::from(y < 856 && last.is_some_and(|x| x != plan.size.x));
            last = Some(plan.size.x);
        }
        assert_eq!(scales, 4, "up to 60.47 degrees");
    }
}
