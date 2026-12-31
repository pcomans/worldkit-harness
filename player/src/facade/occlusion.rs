//! A window or a gap between buildings must never hide the scene beyond.
//! Use only solid, opaque walls. Four planes through the eye and a wall
//! edge enclose its shadow in the camera view. The wall itself supplies
//! a fifth plane, separating objects in front from those behind.
use super::Facade;
use bevy::{camera::primitives::Aabb, prelude::*};

struct Wall {
    normal: Vec3,
    distance: f32,
    sides: [Vec3; 4],
    span: [usize; 2],
    area: f32,
}

impl Wall {
    fn covers(&self, center: Vec3, half: Vec3) -> bool {
        // Test the nearest corner of the box against each plane. A box
        // straddling an edge stays in view, even by a single corner.
        self.normal.dot(center) > self.distance + self.normal.abs().dot(half)
            && self.sides.iter().all(|n| n.dot(center) > n.abs().dot(half))
    }
}

// Bound the work independently of the horizon. An omitted wall can
// only reduce the savings. Each bit is a candidate in a horizontal sector.
const WORDS: usize = 2;
const BITS: usize = u64::BITS as usize;
const LIMIT: usize = WORDS * BITS;

pub(crate) struct Walls {
    eye: Vec3,
    forward: Vec3,
    near: f32,
    list: Vec<Wall>,
    sectors: [[u64; WORDS]; LIMIT],
}

impl Walls {
    pub fn new(camera: &GlobalTransform, near: f32) -> Self {
        Self {
            eye: camera.translation(),
            forward: *camera.forward(),
            near,
            list: Vec::new(),
            sectors: [[0; WORDS]; LIMIT],
        }
    }

    // A coarse horizontal index for the exact plane tests. Only the
    // centre needs a lookup. The wall must cover it to cover the box.
    fn sector(&self, p: Vec3) -> usize {
        let x = self.forward.x * p.z - self.forward.z * p.x;
        let z = self.forward.x * p.x + self.forward.z * p.z;
        let t = x / (x.abs() + z.max(0.001));
        (((t + 1.) * (LIMIT as f32 * 0.5)) as usize).min(LIMIT - 1)
    }

    pub fn add(&mut self, f: &Facade, level: usize, at: &GlobalTransform) {
        for v in &f.volumes {
            // The plain walls in Volume::layout are 6 cm deep. Stay
            // inside those slabs, away from packed edges and wall ends.
            let height = v.top - v.bottom - 0.16;
            if height < 1.5 {
                continue;
            }
            let up = at.affine().transform_vector3(Vec3::Y * height);
            let mut fronts = v.fronts.iter().peekable();
            for (i, &a) in v.outline.iter().enumerate() {
                if level < 3 && fronts.next_if(|front| front.edge == i).is_some() {
                    continue;
                }
                let b = v.outline[v.next(i)];
                let edge = b - a;
                if edge.length_squared() < 4. {
                    continue;
                }
                let dir = edge.normalize();
                let point = |p: Vec2| {
                    let p = p + dir.perp() * 0.03;
                    at.transform_point(Vec3::new(p.x, v.bottom + 0.08, -p.y)) - self.eye
                };
                let mut p = point(a + dir * 0.08);
                let mut q = point(b - dir * 0.08);
                // Trim the whole upright to the near plane. This also
                // excludes a camera on or inside the plane of a wall.
                let min = self.near + 0.10 - up.dot(self.forward).min(0.);
                let a = p.dot(self.forward) - min;
                let b = q.dot(self.forward) - min;
                if a <= 0. && b <= 0. {
                    continue;
                }
                if a < 0. {
                    p = p.lerp(q, a / (a - b));
                } else if b < 0. {
                    q = q.lerp(p, b / (b - a));
                }
                let mid = (p + q + up) * 0.5;
                let normal = (q - p).cross(up);
                let distance = normal.dot(p);
                let area = distance.abs() / mid.length().powi(3);
                if area < 0.003 {
                    continue;
                }
                let normal = normal.normalize() * distance.signum();
                let distance = normal.dot(p);
                if distance < 0.25 {
                    continue;
                }
                let points = [p, q, q + up, p + up];
                let sides = std::array::from_fn(|k| {
                    let plane = points[k].cross(points[(k + 1) % 4]).normalize();
                    if plane.dot(mid) < 0. { -plane } else { plane }
                });
                let mut span = [self.sector(p), self.sector(q)];
                span.sort_unstable();
                self.list.push(Wall {
                    normal,
                    distance,
                    sides,
                    span,
                    area,
                });
            }
        }
    }

    pub fn index(&mut self) -> bool {
        if self.list.len() > LIMIT {
            self.list
                .select_nth_unstable_by(LIMIT, |a, b| b.area.total_cmp(&a.area));
            self.list.truncate(LIMIT);
        }
        // Try walls with the largest apparent area first. Each set bit
        // still requires the exact five-plane containment test.
        self.list.sort_unstable_by(|a, b| b.area.total_cmp(&a.area));
        for (i, wall) in self.list.iter().enumerate() {
            for m in &mut self.sectors[wall.span[0]..=wall.span[1]] {
                m[i / BITS] |= 1u64 << (i % BITS);
            }
        }
        !self.list.is_empty()
    }

    pub fn hidden(&self, bounds: &Aabb, at: &GlobalTransform) -> bool {
        let frame = at.affine();
        let center = Vec3::from(frame.transform_point3a(bounds.center)) - self.eye;
        let masks = self.sectors[self.sector(center)];
        if masks == [0; WORDS] {
            return false;
        }
        let half = Vec3::from(frame.matrix3.abs() * bounds.half_extents) + 0.075;
        for (word, mut mask) in masks.into_iter().enumerate() {
            while mask != 0 {
                let wall = &self.list[word * BITS + mask.trailing_zeros() as usize];
                if wall.covers(center, half) {
                    return true;
                }
                mask &= mask - 1;
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_smaller_wall_after_the_first_sixty_four_still_culls() {
        let mut walls = Walls::new(&GlobalTransform::IDENTITY, 0.1);
        let bounds = Aabb::from_min_max(Vec3::splat(-0.2), Vec3::splat(0.2));
        let target = GlobalTransform::from_xyz(0., 0., -30.);
        let sector = walls.sector(target.translation());
        // The larger walls lie beyond the target. Only the last one can cover it.
        for i in 0..65 {
            walls.list.push(Wall {
                normal: Vec3::NEG_Z,
                distance: if i == 64 { 20. } else { 40. },
                sides: [Vec3::X, Vec3::Y, Vec3::NEG_X, Vec3::NEG_Y].map(|n| (n - Vec3::Z).normalize()),
                span: [sector; 2],
                area: if i == 64 { 0.1 } else { 0.2 },
            });
        }
        assert!(walls.index());
        assert!(walls.hidden(&bounds, &target));
        assert!(!walls.hidden(&bounds, &GlobalTransform::from_xyz(0., 0., -20.)));
    }
}
