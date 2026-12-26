//! [Study] What grows and lies beside the street: blades of grass near the viewer, and the open
//! square of soil a street tree stands in.
//!
//! The grass is opaque blades, lush and dry tufts, darker at
//! the root, thinner over worn ground, and fewer and wider with distance so that the lawn's own
//! texture takes over unseen.

use std::f32::consts::{FRAC_PI_2, TAU};

use bevy::{
    asset::RenderAssetUsages,
    camera::visibility::VisibilityRange,
    light::NotShadowCaster,
    mesh::{Indices, PrimitiveTopology},
    platform::collections::HashMap,
    prelude::*,
};

use serde::{Deserialize, Serialize};

use crate::stream::Viewer;

/// Blades one by one to here, then fewer and wider ones, then the texture alone.
const NEAR_M: f32 = 13.0;
const FAR_M: f32 = 46.0;
const VARIANTS: usize = 4;
const GROWN_PER_FRAME: usize = 500;

/// The kinds of open ground that matter to what stands on them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Cover {
    Road,
    Paved,
    Lawn,
    Rough,
    Soil,
    /// The map does not say.
    Unknown,
}

pub type Triangle = ([Vec3; 3], Cover);

/// A square metre of grass, where it stands.
#[derive(Clone)]
pub struct Patch {
    place: Transform,
    rough: bool,
    variant: usize,
}

/// How worn the ground is, from 0 to 1, at a place in metres from the region's anchor.
/// The same sum as `worn_ground` in street.wesl, so that blades stand where the texture is green.
pub fn worn(p: Vec2) -> f32 {
    let q = p / 7.0;
    let n = noise(q) * 0.5 + noise(q * 2.7 + 17.0) * 0.3 + noise(q * 7.1 + 5.0) * 0.2;
    let t = ((n - 0.64) / 0.14).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

// After Dave Hoskins' "Hash without Sine", MIT: see LICENSE-ASSETS.md.
fn hash(p: Vec2) -> f32 {
    let q = (p * Vec2::new(0.1031, 0.1137)).fract_gl();
    let r = q + q.dot(q.yx() + 33.33);
    ((r.x + r.y) * r.x).fract_gl()
}

fn noise(p: Vec2) -> f32 {
    let i = p.floor();
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let row = |y: f32| hash(i + Vec2::new(0.0, y)).lerp(hash(i + Vec2::new(1.0, y)), u.x);
    row(0.0).lerp(row(1.0), u.y)
}

/// Lays square metres of grass over the lawns of a tile. One is laid only where its middle and
/// corners are all grass, so none hangs over a kerb.
pub fn patches(ground: &[Triangle], offset: Vec2) -> Vec<Patch> {
    // Half metres, from the tile's corner.
    let mut heights: HashMap<IVec2, (f32, Vec3, bool)> = default();
    for ([a, b, c], cover) in ground {
        let rough = match cover {
            Cover::Lawn => false,
            Cover::Rough => true,
            _ => continue,
        };
        let n = (b - a).cross(c - a);
        if n.y.abs() < 1e-6 {
            continue;
        }
        let up = (n * n.y.signum()).normalize();
        let (low, high) = (a.min(*b).min(*c).xz() * 2.0, a.max(*b).max(*c).xz() * 2.0);
        for x in low.x.ceil() as i32..=high.x.floor() as i32 {
            for z in low.y.ceil() as i32..=high.y.floor() as i32 {
                let at = Vec2::new(x as f32, z as f32) / 2.0;
                let side = |p: &Vec3, q: &Vec3| (q.xz() - p.xz()).perp_dot(at - p.xz()) * n.y.signum();
                if side(a, b) <= 1e-3 && side(b, c) <= 1e-3 && side(c, a) <= 1e-3 && up.y > 0.8 {
                    let y = a.y - ((at.x - a.x) * n.x + (at.y - a.z) * n.z) / n.y;
                    heights.insert(IVec2::new(x, z), (y, up, rough));
                }
            }
        }
    }
    let mut out = Vec::new();
    for (at, (y, up, rough)) in &heights {
        if at.x % 2 == 0 || at.y % 2 == 0 {
            continue;
        }
        let whole = [(-1, -1), (1, -1), (-1, 1), (1, 1)]
            .iter()
            .all(|(x, z)| heights.contains_key(&(*at + IVec2::new(*x, *z))));
        let place = at.as_vec2() / 2.0;
        let thin = worn(place + offset);
        if !whole || thin > 0.75 {
            continue;
        }
        let chance = hash(at.as_vec2() * 3.7);
        let tall = if *rough { 0.11 } else { 0.05 } * (0.8 + 0.5 * chance) * (1.0 - 0.6 * thin);
        out.push(Patch {
            place: Transform {
                translation: Vec3::new(place.x, y - 0.004, place.y),
                rotation: Quat::from_rotation_arc(Vec3::Y, *up)
                    * Quat::from_rotation_y((chance * 4.0).floor() * FRAC_PI_2),
                scale: Vec3::new(1.0, tall, 1.0),
            },
            rough: *rough,
            variant: (chance * 97.0) as usize % VARIANTS,
        });
    }
    out
}

/// The grass of a tile, and which of its square metres stand now.
#[derive(Component)]
pub struct Lawn(pub Vec<Patch>, HashMap<usize, [Entity; 2]>);

impl Lawn {
    pub fn new(patches: Vec<Patch>) -> Self {
        Self(patches, default())
    }
}

#[derive(Resource)]
pub struct Verge {
    pub pending: bool,
    /// By variant: many fine blades, and few wide ones.
    grass: Vec<[Handle<Mesh>; 2]>,
    /// Mown, and left to grow.
    greens: [Handle<StandardMaterial>; 2],
}

impl Verge {
    pub fn new(meshes: &mut Assets<Mesh>, mut add: impl FnMut(StandardMaterial) -> Handle<StandardMaterial>) -> Self {
        let mut green = |r, g, b| {
            add(StandardMaterial {
                base_color: Color::linear_rgb(r, g, b),
                perceptual_roughness: 0.85,
                reflectance: 0.2,
                // Both sides are lit from above, as the lawn is: turned round, half the blades are black.
                double_sided: false,
                cull_mode: None,
                ..default()
            })
        };
        Self {
            pending: false,
            greens: [green(0.066, 0.086, 0.029), green(0.086, 0.081, 0.040)],
            grass: (0..VARIANTS as u32)
                .map(|v| {
                    [
                        meshes.add(blades(v, 95, 5, 0.0042, true)),
                        meshes.add(blades(v, 95, 2, 0.011, false)),
                    ]
                })
                .collect(),
        }
    }
}

/// Grows the grass round the viewer and clears it behind.
pub fn grow(
    mut commands: Commands,
    verge: Option<ResMut<Verge>>,
    viewer: Res<Viewer>,
    mut lawns: Query<(Entity, &GlobalTransform, &mut Lawn)>,
) {
    let Some(mut verge) = verge else { return };
    verge.pending = false;
    let mut left = GROWN_PER_FRAME;
    for (tile, frame, mut lawn) in &mut lawns {
        let eye = frame.affine().inverse().transform_point3(viewer.position);
        // A tile is at most 80 m across.
        if lawn.1.is_empty() && (eye.x < -FAR_M || eye.z < -FAR_M || eye.x > 80.0 + FAR_M || eye.z > 80.0 + FAR_M) {
            continue;
        }
        let Lawn(patches, standing) = &mut *lawn;
        for (i, patch) in patches.iter().enumerate() {
            let away = patch.place.translation.distance(eye);
            if away > FAR_M * 1.25 {
                if let Some(gone) = standing.remove(&i) {
                    for e in gone {
                        commands.entity(e).despawn();
                    }
                }
            } else if away < FAR_M * 1.12 && !standing.contains_key(&i) {
                if left == 0 {
                    verge.pending = true;
                    continue;
                }
                left -= 1;
                let ranges = [(0.0, NEAR_M), (NEAR_M, FAR_M)];
                standing.insert(
                    i,
                    std::array::from_fn(|k| {
                        let (from, to) = ranges[k];
                        commands
                            .spawn((
                                Mesh3d(verge.grass[patch.variant][k].clone()),
                                MeshMaterial3d(verge.greens[patch.rough as usize].clone()),
                                patch.place,
                                VisibilityRange {
                                    start_margin: from..from * 1.15,
                                    end_margin: to..to * 1.15,
                                    use_aabb: false,
                                },
                                NotShadowCaster,
                                ChildOf(tile),
                            ))
                            .id()
                    }),
                );
            }
        }
    }
}

/// A square metre of tufts one unit tall. The colours vary about the material's own.
fn blades(seed: u32, tufts: u32, each: u32, half_width: f32, bent: bool) -> Mesh {
    let (mut points, mut normals, mut colours, mut indices) = (vec![], vec![], vec![], vec![]);
    let mut uv = Vec::new();
    let mut count = 0;
    let mut random = || {
        count += 1;
        hash(Vec2::new(seed as f32 * 57.0 + 3.0, count as f32 * 1.37))
    };
    for _ in 0..tufts {
        let tuft = Vec2::new(random() - 0.5, random() - 0.5);
        let (size, dry) = (0.6 + 0.6 * random() + 0.5 * random().powi(6), random());
        let hue = Vec3::new(0.86, 0.98, 0.94).lerp(Vec3::new(1.25, 1.08, 1.02), dry * dry);
        for _ in 0..each {
            let root = tuft + Vec2::from_angle(random() * TAU) * random() * 0.06;
            let (side, over) = (
                Vec2::from_angle(random() * TAU),
                Vec2::from_angle(random() * TAU) * 0.03 * random(),
            );
            let shade = 0.9 + 0.2 * random();
            let up = Vec3::new(over.x * 14.0, 1.0, over.y * 14.0).normalize();
            let first = points.len() as u32;
            // A blade is a triangle, or a bent strip of three.
            let rows: &[(f32, f32)] = if bent {
                &[(0.0, 1.0), (0.55, 0.8)]
            } else {
                &[(0.0, 1.0)]
            };
            for (t, wide) in rows.iter().copied().chain([(1.0, 0.0)]) {
                let middle = root + over * t * t;
                for way in if wide > 0.0 { &[-1.0, 1.0][..] } else { &[0.0] } {
                    let at = middle + side * half_width * wide * *way;
                    points.push([at.x, t * size, at.y]);
                    uv.push([root.x + way * half_width * wide, root.y - t * size * 0.12]);
                    normals.push(up.to_array());
                    let light = hue * shade * (0.75 + 0.35 * t);
                    colours.push([light.x, light.y, light.z, 1.0]);
                }
            }
            indices.extend(
                if bent {
                    &[0, 1, 2, 2, 1, 3, 2, 3, 4][..]
                } else {
                    &[0, 1, 2]
                }
                .iter()
                .map(|i| first + i),
            );
        }
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, points)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, colours)
        .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uv)
        .with_inserted_indices(Indices::U32(indices))
}

/// Metres along and across the kerb.
const WELL: Vec2 = Vec2::new(1.35, 1.1);

/// The soil of a tree well: a low mound inside its edging, textured in metres.
pub fn well_soil(variant: usize) -> Mesh {
    const N: u32 = 10;
    let shift = Vec2::new(variant as f32 * 1.7, variant as f32 * 0.9);
    let height = |p: Vec2| {
        let rim = 1.0 - (p.x.abs() / WELL.x).max(p.y.abs() / WELL.y) * 2.0;
        0.014
            + 0.04 * rim.clamp(0.0, 1.0).sqrt()
            + 0.02 * (noise(p * 9.0 + shift * 31.0 + 90.0) - 0.4) * (rim * 5.0).min(1.0)
    };
    let (mut points, mut normals, mut uvs, mut indices) = (vec![], vec![], vec![], vec![]);
    for j in 0..=N {
        for i in 0..=N {
            let p = (Vec2::new(i as f32, j as f32) / N as f32 - 0.5) * WELL;
            let slope = |d: Vec2| (height(p + d) - height(p - d)) / 0.04;
            points.push([p.x, height(p), p.y]);
            normals.push(
                Vec3::new(-slope(Vec2::X * 0.02), 1.0, -slope(Vec2::Y * 0.02))
                    .normalize()
                    .to_array(),
            );
            uvs.push((p + shift).to_array());
            if i < N && j < N {
                let a = j * (N + 1) + i;
                indices.extend([a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2]);
            }
        }
    }
    let tangents = vec![[1.0f32, 0.0, 0.0, 1.0]; points.len()];
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, points)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uvs)
        .with_inserted_attribute(Mesh::ATTRIBUTE_TANGENT, tangents)
        .with_inserted_indices(Indices::U32(indices))
}

/// The sawn edge of the paving round a well, a little proud of it.
pub fn well_edge() -> Mesh {
    let bar = |size: Vec2, at: Vec2| {
        Mesh::from(Cuboid::new(size.x, 0.06, size.y)).translated_by(Vec3::new(at.x, -0.008, at.y))
    };
    let wide = 0.05;
    let mut mesh = bar(Vec2::new(WELL.x + wide, wide), Vec2::new(0.0, WELL.y / 2.0));
    for other in [
        bar(Vec2::new(WELL.x + wide, wide), Vec2::new(0.0, -WELL.y / 2.0)),
        bar(Vec2::new(wide, WELL.y - wide), Vec2::new(WELL.x / 2.0, 0.0)),
        bar(Vec2::new(wide, WELL.y - wide), Vec2::new(-WELL.x / 2.0, 0.0)),
    ] {
        mesh.merge(&other).expect("boxes have the same attributes");
    }
    mesh
}

/// Two stakes and a tie, as young street trees have.
pub fn stakes() -> Mesh {
    let mut mesh = Mesh::from(Cylinder::new(0.028, 1.75)).translated_by(Vec3::new(0.34, 0.87, 0.0));
    mesh.merge(&Mesh::from(Cylinder::new(0.028, 1.75)).translated_by(Vec3::new(-0.34, 0.87, 0.0)))
        .expect("cylinders have the same attributes");
    mesh.merge(&Mesh::from(Cuboid::new(0.68, 0.045, 0.012)).translated_by(Vec3::new(0.0, 1.45, 0.03)))
        .expect("shapes have the same attributes");
    mesh
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lawn(cover: Cover) -> Vec<Triangle> {
        let p = |x: f32, z: f32| Vec3::new(x, 2.0, z);
        vec![
            ([p(0.0, 0.0), p(0.0, 80.0), p(80.0, 0.0)], cover),
            ([p(80.0, 80.0), p(80.0, 0.0), p(0.0, 80.0)], cover),
        ]
    }

    #[test]
    fn grass_is_pending_until_the_last_nearby_patch_has_grown() {
        let mut app = App::new();
        let verge = Verge::new(&mut Assets::default(), |_| Handle::default());
        app.insert_resource(verge)
            .init_resource::<Viewer>()
            .add_systems(Update, grow);
        let lawn = Lawn::new(patches(&lawn(Cover::Lawn), Vec2::ZERO));
        let tile = app.world_mut().spawn((GlobalTransform::IDENTITY, lawn)).id();
        app.world_mut().resource_mut::<Viewer>().position = Vec3::new(40., 65., 40.);
        app.update();
        assert!(!app.world().resource::<Verge>().pending);
        app.world_mut().resource_mut::<Viewer>().position.y = 10.;
        app.update();
        assert_eq!(app.world().get::<Lawn>(tile).unwrap().1.len(), GROWN_PER_FRAME);
        assert!(app.world().resource::<Verge>().pending);
        for _ in 0..6400 / GROWN_PER_FRAME + 1 {
            app.update();
        }
        assert!(!app.world().resource::<Verge>().pending);
        assert!(app.world().get::<Lawn>(tile).unwrap().1.len() > GROWN_PER_FRAME);
    }

    #[test]
    fn grass_keeps_to_the_lawn_and_off_worn_ground() {
        let grown = patches(&lawn(Cover::Lawn), Vec2::ZERO);
        assert!(
            grown.len() > 3200 && grown.len() < 6300,
            "{} of 6400 square metres",
            grown.len()
        );
        for patch in &grown {
            let at = patch.place.translation;
            assert!(at.x >= 0.5 && at.x <= 79.5 && at.z >= 0.5 && at.z <= 79.5 && (at.y - 2.0).abs() < 0.01);
        }
        assert!(patches(&lawn(Cover::Paved), Vec2::ZERO).is_empty());
    }
}
