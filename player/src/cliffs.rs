//! [Study] Cliffs: gives tall steep banks the ledges and broken faces a one-metre survey rounds off.
//!
//! This stands in for a step of the world build. It works from the surveyed ground alone, moves
//! nothing further than `MOST_M`, and leaves the foot, the top and a tile's sides where they were,
//! so that the ground still meets whatever is next to it. The ledges are inferred.

use bevy::{platform::collections::HashMap, prelude::*};

use crate::{geo::Bend, plan::Plan};

/// Steeper than this (the upward part of the normal) a bank holds no soil.
const STEEP: f32 = 0.78;
/// A bank lower than this may be a garden wall or a terrace.
const TALL_M: f32 = 10.0;
/// A bank this near a road, a deck, a wall or a building was cut or filled for it, and is smooth.
const GRADED_M: f32 = 20.0;
/// Edges longer than this are halved, seen from near.
const FINE_M: f32 = 0.6;
/// The furthest a point moves.
const MOST_M: f32 = 1.1;

type Key = IVec3;
type Corner = (Vec3, f32);

fn key(p: Vec3) -> Key {
    (p * 1000.0).round().as_ivec3()
}

fn hash(p: IVec3) -> f32 {
    let mut h = (p.x as u32).wrapping_mul(0x8da6_b343)
        ^ (p.y as u32).wrapping_mul(0xd816_3841)
        ^ (p.z as u32).wrapping_mul(0xcb1a_b31f);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    ((h ^ (h >> 15)) >> 8) as f32 / (1u32 << 24) as f32
}

/// One bump to about `size` metres.
fn noise(plan: Plan, p: Vec3, size: Vec3) -> f32 {
    let (p, before) = plan.cells_in_space(p, size);
    let (i, f) = (p.floor().as_ivec3() + before, p - p.floor());
    let u = f * f * (3.0 - 2.0 * f);
    let row = |y, z| hash(i + IVec3::new(0, y, z)).lerp(hash(i + IVec3::new(1, y, z)), u.x);
    row(0, 0).lerp(row(1, 0), u.y).lerp(row(0, 1).lerp(row(1, 1), u.y), u.z)
}

/// How far the rock stands out of the surveyed face, in metres, at a place on the plan.
fn relief(plan: Plan, p: Vec3) -> f32 {
    let noise = |p, size: f32| noise(plan, p, Vec3::splat(size));
    // Beds a few metres thick, not quite level: each juts at its top and is cut back under it.
    let bed = (p.y + 1.6 * noise(p, 11.0)) / 2.3;
    let jut = bed.fract_gl().powi(2) - 0.35;
    // Blocks broken out along the joints.
    let bent = p + 1.2 * (noise(p, 2.9) - 0.5);
    let block = (2.6 * (self::noise(plan, bent, Vec3::new(2.4, 1.6, 2.4)) - 0.5)).clamp(-0.5, 0.5);
    let rough = noise(p, 0.7) - 0.5;
    (0.75 * jut + 0.6 * block + 0.3 * rough).clamp(-MOST_M, MOST_M)
}

/// How much the corners between faces are rounded off by shading alone.
const ROUND: f32 = 0.7;

/// Splits steep faces from the rest of a surface. Returns the rest, and the
/// faces of the cliffs with their normals.
/// `built` is where anything built lies in plan.
/// `plan` is where the tile lies, so that relief carries on, and `size` its sides.
/// The sides lie where `bend` puts them, as the positions do.
/// `coarser` counts how often the detail is halved, for a tile seen from further off.
pub fn carve(
    positions: &[Vec3],
    indices: &[u32],
    built: &[Rect],
    plan: Plan,
    (size, bend): (Vec2, Bend),
    coarser: u8,
) -> (Vec<u32>, Vec<[(Vec3, Vec3); 3]>) {
    let triangles = indices.as_chunks::<3>().0;
    let corners = |t: &[u32; 3]| t.map(|i| positions[i as usize]);
    let steep: Vec<bool> = triangles
        .iter()
        .map(|t| {
            let [a, b, c] = corners(t);
            let n = (b - a).cross(c - a);
            n.length_squared() > 1e-10 && n.normalize().y.abs() < STEEP
        })
        .collect();
    // Steep faces that touch are one bank.
    let mut bank: HashMap<Key, usize> = default();
    let mut parent: Vec<usize> = (0..triangles.len()).collect();
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    for (i, t) in triangles.iter().enumerate().filter(|(i, _)| steep[*i]) {
        for p in corners(t) {
            let other = *bank.entry(key(p)).or_insert(i);
            let (a, b) = (root(&mut parent, i), root(&mut parent, other));
            parent[a] = b;
        }
    }
    let mut span: HashMap<usize, (f32, f32)> = default();
    for (i, t) in triangles.iter().enumerate().filter(|(i, _)| steep[*i]) {
        let of = span.entry(root(&mut parent, i)).or_insert((f32::MAX, f32::MIN));
        for p in corners(t) {
            *of = (of.0.min(p.y), of.1.max(p.y));
        }
    }
    let wild = |i: usize| {
        let [a, b, c] = corners(&triangles[i]);
        let at = ((a + b + c) / 3.0).xz();
        built
            .iter()
            .all(|r| at.distance_squared(at.clamp(r.min, r.max)) > GRADED_M * GRADED_M)
    };
    let cliff: Vec<bool> = (0..triangles.len())
        .map(|i| steep[i] && span[&root(&mut parent, i)].1 - span[&root(&mut parent, i)].0 >= TALL_M && wild(i))
        .collect();

    // A point moves only where all the ground round it is cliff: nothing comes apart. Which way is
    // out is the mean over the faces that meet there.
    let mut out: HashMap<Key, Vec3> = default();
    let mut held: HashMap<Key, bool> = default();
    let mut edges: HashMap<(Key, Key), usize> = default();
    for (i, t) in triangles.iter().enumerate() {
        let at = corners(t);
        let n = (at[1] - at[0]).cross(at[2] - at[0]);
        let n = if n.y < 0.0 { -n } else { n };
        for k in 0..3 {
            let p = at[k];
            *out.entry(key(p)).or_default() += n;
            let east = bend.place(Vec3::new(size.x, p.y, p.z)).x;
            let [north, south] = [0.0, size.y].map(|z| bend.place(Vec3::new(p.x, p.y, z)).z);
            let side = p.x < 0.01 || p.z < north + 0.01 || p.x > east - 0.01 || p.z > south - 0.01;
            *held.entry(key(p)).or_default() |= !cliff[i] || side;
            let (a, b) = (key(p), key(at[(k + 1) % 3]));
            let edge = if a.to_array() < b.to_array() { (a, b) } else { (b, a) };
            *edges.entry(edge).or_default() += 1;
        }
    }
    // The open sides of this surface, where another kind of ground begins.
    for ((a, b), _) in edges.iter().filter(|(_, n)| **n == 1) {
        held.insert(*a, true);
        held.insert(*b, true);
    }

    let fine = FINE_M * 2f32.powi(coarser.into());
    let mut rest = Vec::new();
    let mut rock = Vec::new();
    for (i, t) in triangles.iter().enumerate() {
        if !cliff[i] {
            rest.extend(t);
            continue;
        }
        let at = corners(t);
        let ways = at.map(|p| Vec3::new(out[&key(p)].x, 0.0, out[&key(p)].z).normalize_or_zero());
        let free = at.map(|p| if held[&key(p)] { 0.0 } else { 1.0 });
        // Halving an edge depends on that edge alone, so both faces beside it agree.
        let mut left = vec![[0, 1, 2].map(|k| ((at[k], free[k]), ways[k]))];
        while let Some(face) = left.pop() {
            let long = [0, 1, 2].map(|k| face[k].0.0.distance(face[(k + 1) % 3].0.0) > fine);
            let half = |k: usize| {
                let (((p, w), d), ((q, v), e)) = (face[k], face[(k + 1) % 3]);
                (((p + q) / 2.0, (w + v) / 2.0), (d + e) / 2.0)
            };
            match long.iter().filter(|l| **l).count() {
                0 => rock.push(face.map(|((p, w), d): (Corner, Vec3)| {
                    let at = plan.at(p.xz());
                    p + d * w * relief(plan, Vec3::new(at.x, p.y, at.y))
                })),
                3 => {
                    let m = [half(0), half(1), half(2)];
                    left.extend([
                        [face[0], m[0], m[2]],
                        [m[0], face[1], m[1]],
                        [m[2], m[1], face[2]],
                        [m[0], m[1], m[2]],
                    ]);
                }
                n => {
                    // Cut across from one long edge. The other is cut on the next pass.
                    let k = if n == 1 {
                        long.iter().position(|l| *l).unwrap()
                    } else {
                        (0..3)
                            .filter(|k| long[*k])
                            .max_by(|a, b| {
                                let span = |k: usize| face[k].0.0.distance(face[(k + 1) % 3].0.0);
                                span(*a).total_cmp(&span(*b))
                            })
                            .unwrap()
                    };
                    let m = half(k);
                    left.push([face[k], m, face[(k + 2) % 3]]);
                    left.push([m, face[(k + 1) % 3], face[(k + 2) % 3]]);
                }
            }
        }
    }
    let across = |t: &[Vec3; 3]| (t[1] - t[0]).cross(t[2] - t[0]);
    let mut round: HashMap<Key, Vec3> = default();
    for t in &rock {
        for p in t {
            *round.entry(key(*p)).or_default() += across(t);
        }
    }
    let faces = rock.iter().map(|t| {
        let flat = across(t).normalize_or(Vec3::Y);
        t.map(|p| {
            let smooth = round[&key(p)].normalize_or(flat);
            (p, flat.lerp(smooth, ROUND).normalize_or(flat))
        })
    });
    (rest, faces.collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A bank along x: flat, then rising `tall` metres over eight, then flat.
    fn bank(tall: f32) -> (Vec<Vec3>, Vec<u32>) {
        let height = |z: f32| ((z - 8.0) / 8.0).clamp(0.0, 1.0) * tall;
        let mut positions = Vec::new();
        let mut indices = Vec::new();
        for z in 0..=12u32 {
            for x in 0..=12u32 {
                let z = z as f32 * 2.0;
                positions.push(Vec3::new(x as f32 * 2.0, height(z), z));
            }
        }
        for z in 0..12 {
            for x in 0..12 {
                let a = z * 13 + x;
                indices.extend([a, a + 13, a + 1, a + 1, a + 13, a + 14]);
            }
        }
        (positions, indices)
    }

    #[test]
    fn a_cliff_breaks_up_without_coming_apart() {
        let (positions, indices) = bank(12.0);
        let (rest, rock) = carve(
            &positions,
            &indices,
            &[],
            Plan::default(),
            (Vec2::splat(24.0), Bend::default()),
            0,
        );
        let rock: Vec<[Vec3; 3]> = rock.iter().map(|t| t.map(|(p, _)| p)).collect();
        assert!(rock.len() > 500);
        let flat = rest.as_chunks::<3>().0.iter().map(|t| t.map(|i| positions[i as usize]));
        let mut open: HashMap<(Key, Key), i32> = default();
        for t in flat.chain(rock.iter().copied()) {
            for k in 0..3 {
                let (a, b) = (key(t[k]), key(t[(k + 1) % 3]));
                let edge = if a.to_array() < b.to_array() { (a, b) } else { (b, a) };
                *open.entry(edge).or_default() += 1;
            }
        }
        let side = |k: &Key| k.x == 0 || k.z == 0 || k.x == 24_000 || k.z == 24_000;
        let torn = open.iter().filter(|((a, b), n)| **n != 2 && !(side(a) && side(b)));
        // Flat ground keeps its long edge at the top and the foot. Points along it do not move.
        for ((a, b), _) in torn {
            for p in [a, b] {
                let (y, z) = (p.y as f32 / 1000.0, p.z as f32 / 1000.0);
                assert!(
                    (y - ((z - 8.0) / 8.0).clamp(0.0, 1.0) * 12.0).abs() < 0.01,
                    "torn at {p}"
                );
            }
            assert!(a.z == b.z && (a.z == 8000 || a.z == 16000), "torn between {a} and {b}");
        }
        let moved = rock
            .iter()
            .flatten()
            .map(|p| (p.y - ((p.z - 8.0) / 8.0) * 12.0).abs() * 8.0 / 12.0);
        let most = moved.fold(0.0, f32::max);
        assert!(most > 0.4 && most <= MOST_M + 0.01, "moved {most} m");
    }

    #[test]
    fn a_cliff_stays_where_it_meets_the_next_tile_at_any_latitude() {
        for lat in [-75.0, 0.0, 38.0, 60.5, 83.9] {
            let id = crate::geo::TileId::containing(14, bevy::math::DVec2::new(20.0, lat));
            let (size, bend) = (id.size_m().as_vec2(), id.bend());
            // A bank from side to side of the tile, and one turned to end at the other two.
            for turned in [false, true] {
                let (mut positions, mut indices) = bank(12.0);
                let side = |p: &Vec3| p.x == 0.0 || p.x == 24.0 || p.z == 0.0 || p.z == 24.0;
                let sides: Vec<bool> = positions.iter().map(side).collect();
                for p in &mut positions {
                    let at = if turned { p.zyx() } else { *p } / 24.0;
                    *p = bend.place(Vec3::new(at.x * size.x, p.y * size.x / 24.0, at.z * size.y));
                }
                // The skirt under each side, so that no side is open.
                for t in indices.clone().as_chunks::<3>().0 {
                    for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                        let (p, q) = (positions[a as usize], positions[b as usize]);
                        let middle = (p.xz() + q.xz()) / 2.0 / size;
                        let near = middle.min(1.0 - middle).min_element() < 0.01;
                        if sides[a as usize] && sides[b as usize] && near {
                            let low = positions.len() as u32;
                            positions.extend([p - Vec3::Y * 5.0, q - Vec3::Y * 5.0]);
                            indices.extend([a, low, b, b, low, low + 1]);
                        }
                    }
                }
                let (_, rock) = carve(&positions, &indices, &[], Plan::default(), (size, bend), 7);
                let rock: std::collections::HashSet<Key> = rock.iter().flatten().map(|(p, _)| key(*p)).collect();
                let held = (0..sides.len()).filter(|i| sides[*i]);
                // The corners of the bank's own faces, away from its top and foot.
                let amid = |p: &Vec3| (0.4..0.6).contains(&(if turned { p.x / size.x } else { p.z / size.y }));
                let held: Vec<Vec3> = held.map(|i| positions[i]).filter(amid).collect();
                assert!(held.len() >= 2);
                for p in held {
                    assert!(rock.contains(&key(p)), "{lat}, turned {turned}: {p} moved");
                }
            }
        }
    }

    #[test]
    fn a_low_bank_is_left_alone() {
        // As steep as the cliff above, and four metres tall.
        let (mut positions, indices) = bank(12.0);
        positions.iter_mut().for_each(|p| *p /= 3.0);
        assert!(
            carve(
                &positions,
                &indices,
                &[],
                Plan::default(),
                (Vec2::splat(8.0), Bend::default()),
                0
            )
            .1
            .is_empty()
        );
    }

    #[test]
    fn a_bank_beside_a_road_stays_as_it_was_graded() {
        let (positions, indices) = bank(12.0);
        let far = (Vec2::splat(24.0), Bend::default());
        let road = |z: f32| [Rect::from_corners(Vec2::new(0.0, z), Vec2::new(24.0, z + 7.0))];
        assert!(
            carve(&positions, &indices, &road(20.0), Plan::default(), far, 0)
                .1
                .is_empty()
        );
        assert!(
            !carve(&positions, &indices, &road(60.0), Plan::default(), far, 0)
                .1
                .is_empty()
        );
    }
}
