//! [Study] Rock armour: the boulders of mapped breakwaters and revetments, one mesh a tile.
//!
//! Flat, hard-edged quarry faces, each stone its own grey, and
//! darker toward the foot, where its neighbours keep the light off.

use bevy::{
    asset::RenderAssetUsages,
    image::{
        ImageAddressMode, ImageFormat, ImageFormatSetting, ImageLoaderSettings, ImageSampler, ImageSamplerDescriptor,
    },
    math::DVec2,
    mesh::{Indices, PrimitiveTopology},
    platform::collections::HashMap,
    prelude::*,
    render::render_resource::TextureFormat,
    tasks::{AsyncComputeTaskPool, Task, block_on, poll_once},
};

use crate::{
    geo::{FINEST, TileId},
    street::ground_at,
    tile::Tile,
    verge::Triangle,
};

/// Tiles down to this level have stones, the coarser only the larger ones.
const COARSEST: u8 = 15;
/// Metres that one repeat of the texture covers.
const TEXTURE_M: f32 = 1.7;
/// Metres out for one down: how steep an armoured bank is commonly laid.
const BANK: f32 = 1.5;
/// The lightest a stone gets. Its colours are kept as parts of this, so that they fit in fewer bits.
const PALEST: f32 = 1.5;
/// The faces a stone is cut to.
const CUTS: usize = 11;

/// Degrees east and north, and the longest side in metres.
pub type Stone = (f64, f64, f32);

pub struct Rocks {
    stones: HashMap<TileId, Vec<Stone>>,
    material: Handle<StandardMaterial>,
}

impl Rocks {
    pub fn new(list: Vec<Stone>, server: &AssetServer, materials: &mut Assets<StandardMaterial>) -> Self {
        let mut stones: HashMap<TileId, Vec<Stone>> = default();
        for stone in list {
            for level in COARSEST..=FINEST {
                if stone.2 > smallest(level) {
                    let id = TileId::containing(level, DVec2::new(stone.0, stone.1));
                    stones.entry(id).or_default().push(stone);
                }
            }
        }
        let texture = server
            .load_builder()
            .with_settings(|s: &mut ImageLoaderSettings| {
                s.format = ImageFormatSetting::Format(ImageFormat::Ktx2);
                s.texture_format = Some(TextureFormat::Rgba8UnormSrgb);
                s.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
                    address_mode_u: ImageAddressMode::Repeat,
                    address_mode_v: ImageAddressMode::Repeat,
                    ..ImageSamplerDescriptor::linear()
                });
            })
            .load("streets://boulder.webp");
        Self {
            stones,
            material: materials.add(StandardMaterial {
                base_color: Color::linear_rgb(PALEST, PALEST, PALEST),
                base_color_texture: Some(texture),
                perceptual_roughness: 0.92,
                reflectance: 0.3,
                ..default()
            }),
        }
    }

    pub fn pile(&self, commands: &mut Commands, visual: Entity, tile: &Tile) {
        let Some(stones) = self.stones.get(&tile.id) else {
            return;
        };
        let (corner, size) = (tile.id.corner(), tile.id.size_m());
        let placed: Vec<_> = stones
            .iter()
            .map(|(lon, lat, side)| {
                let at = (DVec2::new(lon - corner.x, corner.y - lat) / tile.id.side_deg() * size).as_vec2();
                (at, *side)
            })
            .collect();
        let (ground, shore, level) = (tile.ground.clone(), tile.shore.clone(), tile.id.level);
        // A phone has not the memory for the finest: a shore of them took a third of what a page may have.
        let detail = match level {
            FINEST if crate::touch::fingers() => 1,
            FINEST => 2,
            _ => 0,
        };
        let cut = AsyncComputeTaskPool::get().spawn(async move { pile(&placed, &ground, &shore, detail) });
        commands.spawn((Heap(cut), MeshMaterial3d(self.material.clone()), ChildOf(visual)));
    }
}

/// A tile's stones, being cut on another thread.
#[derive(Component)]
#[require(Transform, Visibility)]
pub struct Heap(Task<Option<Mesh>>);

pub fn heap(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut heaps: Query<(Entity, &mut Heap)>) {
    for (entity, mut heap) in &mut heaps {
        let Some(cut) = block_on(poll_once(&mut heap.0)) else {
            continue;
        };
        let mut entity = commands.entity(entity);
        entity.remove::<Heap>();
        if let Some(mesh) = cut {
            entity.insert(Mesh3d(meshes.add(mesh)));
        }
    }
}

fn smallest(level: u8) -> f32 {
    match FINEST - level {
        0 => 0.0,
        1 => 1.0,
        2 => 1.3,
        _ => 1.6,
    }
}

/// Where armour lies seaward of the surveyed land: on a bank from the land's edge down to the foot
/// of its drop into the sea. None beyond the bank. The bank is inferred, the map's outline is not.
fn on_bank(shore: &[[Vec3; 3]], at: Vec2) -> Option<(f32, Vec3)> {
    let mut nearest: Option<(f32, Vec3)> = None;
    let mut foot = f32::MAX;
    for face in shore {
        for k in 0..3 {
            let (a, b) = (face[k], face[(k + 1) % 3]);
            foot = foot.min(a.y);
            let along = b.xz() - a.xz();
            let t = (at - a.xz()).dot(along) / along.length_squared().max(1e-9);
            let p = a.lerp(
                b,
                if along.length_squared() < 1e-6 {
                    0.0
                } else {
                    t.clamp(0.0, 1.0)
                },
            );
            let far = p.xz().distance(at);
            // The top and the foot of the wall are one line in plan: the top counts.
            if nearest.is_none_or(|(d, q)| far < d - 1e-3 || (far < d + 1e-3 && p.y > q.y)) {
                nearest = Some((far, p));
            }
        }
    }
    let (far, top) = nearest?;
    let height = top.y - far / BANK;
    let out = (at - top.xz()).normalize_or_zero();
    (height > foot).then(|| (height, Vec3::new(out.x, BANK, out.y).normalize()))
}

/// One mesh of all the stones that have ground under them, or a bank. `detail` is how often the
/// ball they are cut from is divided.
fn pile(stones: &[(Vec2, f32)], ground: &[Triangle], shore: &[[Vec3; 3]], detail: u32) -> Option<Mesh> {
    let mut low = Vec2::MAX;
    let mut high = Vec2::MIN;
    for (at, _) in stones {
        (low, high) = (low.min(*at), high.max(*at));
    }
    // Most of a tile's ground is not under the armour.
    let near: Vec<Triangle> = ground
        .iter()
        .filter(|([a, b, c], _)| {
            let (from, to) = (a.min(*b).min(*c).xz(), a.max(*b).max(*c).xz());
            from.cmple(high).all() && to.cmpge(low).all()
        })
        .copied()
        .collect();
    let ball = Sphere::new(1.0).mesh().ico(detail).ok()?;
    let round: Vec<Vec3> = {
        let points = ball.attribute(Mesh::ATTRIBUTE_POSITION)?.as_float3()?;
        points.iter().map(|p| (*p).into()).collect()
    };
    let corners: Vec<usize> = ball.indices()?.iter().collect();
    let (mut points, mut normals, mut uvs, mut colours) = (vec![], vec![], vec![], vec![]);
    let mut indices: Vec<u32> = vec![];
    // Triangles of one flat face share their corners: a shore has millions.
    let mut made: HashMap<(usize, IVec3), u32> = default();
    for (at, side) in stones {
        let on_land = ground_at(&near, *at).map(|(height, up, _)| (height, up));
        let Some((height, up)) = on_land.or_else(|| on_bank(shore, *at)) else {
            continue;
        };
        let mut seed = at.x.to_bits() ^ at.y.to_bits().rotate_left(13) | 1;
        let mut random = || {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            (seed >> 8) as f32 / (1u32 << 24) as f32
        };
        // A block a little longer than wide, cut by planes at chance angles.
        let shape = Vec3::new(1.0, 0.62 + 0.25 * random(), 0.68 + 0.27 * random()) * *side / 2.0;
        let cuts: [(Vec3, f32); CUTS] = std::array::from_fn(|i| {
            // Spread evenly over the ball, then nudged.
            let y = 1.0 - (i as f32 + 0.5) * 2.0 / CUTS as f32;
            let turn = Quat::from_rotation_y(i as f32 * 2.4 + random());
            let way = turn * Vec3::new((1.0 - y * y).sqrt(), y + 0.5 * (random() - 0.5), 0.0);
            (way.normalize(), 0.68 + 0.2 * random())
        });
        let lie = Quat::from_rotation_arc(Vec3::Y, up)
            * Quat::from_euler(
                EulerRot::YXZ,
                random() * 6.3,
                0.7 * (random() - 0.5),
                0.7 * (random() - 0.5),
            );
        let middle = Vec3::new(at.x, height + side * 0.16, at.y);
        // Mostly mid grey, some charcoal, some brown, few pale.
        let tone = match (random() * 100.0) as u32 {
            0..28 => Vec3::new(0.42, 0.42, 0.43),
            28..46 => Vec3::new(0.80, 0.70, 0.56),
            46..54 => Vec3::new(1.25, 1.22, 1.14),
            _ => Vec3::new(0.72, 0.72, 0.70),
        } * (0.8 + 0.4 * random());
        let shift = Vec2::new(random(), random());
        let cut: Vec<Vec3> = round
            .iter()
            .map(|p| {
                let reach = cuts.iter().fold(1.0f32, |r, (way, far)| {
                    let toward = p.dot(*way);
                    if toward > 0.0 { r.min(far / toward) } else { r }
                });
                middle + lie * (p * reach * shape)
            })
            .collect();
        made.clear();
        for face in corners.as_chunks::<3>().0 {
            let corner = face.map(|i| cut[i]);
            let normal = (corner[1] - corner[0])
                .cross(corner[2] - corner[0])
                .normalize_or(Vec3::Y);
            // What lies under the ground or its neighbours is never seen.
            if normal.y < -0.75 {
                continue;
            }
            let flat = normal.abs();
            for (i, p) in face.iter().zip(corner) {
                let next = points.len() as u32;
                let index = *made.entry((*i, (normal * 50.0).round().as_ivec3())).or_insert(next);
                indices.push(index);
                if index != next {
                    continue;
                }
                points.push(p);
                normals.push(normal);
                uvs.push(
                    shift
                        + if flat.y >= flat.x && flat.y >= flat.z {
                            p.xz()
                        } else if flat.x > flat.z {
                            p.zy()
                        } else {
                            p.xy()
                        } / TEXTURE_M,
                );
                let lit = ((p.y - middle.y) / side + 0.35).clamp(0.0, 0.7) / 0.7;
                let c = tone * (0.22 + 0.78 * lit) / PALEST;
                colours.push([c.x, c.y, c.z, 1.0]);
            }
        }
    }
    (!points.is_empty()).then(|| {
        let mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, points)
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
            .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uvs)
            .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, colours)
            .with_inserted_indices(Indices::U32(indices));
        crate::tile::pack(mesh)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::verge::Cover;

    #[test]
    fn a_stone_rests_in_the_slope_and_none_floats_off_it() {
        // Falls one metre in two to the east, and ends ten metres out.
        let p = |x: f32, z: f32| Vec3::new(x, 5.0 - x / 2.0, z);
        let ground = [
            ([p(0.0, 0.0), p(0.0, 10.0), p(10.0, 0.0)], Cover::Unknown),
            ([p(10.0, 10.0), p(10.0, 0.0), p(0.0, 10.0)], Cover::Unknown),
        ];
        let mesh = pile(&[(Vec2::new(4.0, 5.0), 1.4)], &ground, &[], 2).unwrap();
        let points = mesh.attribute(Mesh::ATTRIBUTE_POSITION).unwrap().as_float3().unwrap();
        let over = |p: &[f32; 3]| p[1] - (5.0 - p[0] / 2.0);
        assert!(points.iter().any(|p| over(p) < 0.0), "it is sunk in the bank");
        assert!(points.iter().any(|p| over(p) > 0.4), "it stands out of the bank");
        assert!(
            points
                .iter()
                .all(|p| (p[0] - 4.0).abs() < 0.75 && (p[2] - 5.0).abs() < 0.75)
        );
        assert!(pile(&[(Vec2::new(14.0, 5.0), 1.4)], &ground, &[], 2).is_none());
    }

    #[test]
    fn a_shore_of_stones_stays_small() {
        let p = |x: f32, z: f32| Vec3::new(x, 2.0, z);
        let ground = [
            ([p(0.0, 0.0), p(0.0, 80.0), p(80.0, 0.0)], Cover::Unknown),
            ([p(80.0, 80.0), p(80.0, 0.0), p(0.0, 80.0)], Cover::Unknown),
        ];
        let stones: Vec<_> = (0..100)
            .map(|i| (Vec2::new((i % 10) as f32 * 7.0 + 3.0, (i / 10) as f32 * 7.0 + 3.0), 1.4))
            .collect();
        let each = |detail| {
            let mesh = pile(&stones, &ground, &[], detail).unwrap();
            let faces = mesh.indices().unwrap().len() / 3 / stones.len();
            (mesh.get_vertex_buffer_size() / stones.len(), faces)
        };
        // With corners of its own for every triangle, a stone took 22 KB, and a tile has up to 1700.
        let (bytes, faces) = each(2);
        assert!(bytes < 12_000, "a stone takes {bytes} bytes");
        assert!((130..=180).contains(&faces), "a stone has {faces} triangles");
        let (phone, faces) = each(1);
        assert!(phone * 3 < bytes * 2, "on a phone a stone takes {phone} bytes");
        assert!((50..=80).contains(&faces), "on a phone a stone has {faces} triangles");
    }

    #[test]
    fn armour_off_the_edge_of_the_land_runs_down_to_the_water() {
        // Land ends at x = 10, three metres up, over a wall to one metre under the sea.
        let p = |y: f32, z: f32| Vec3::new(10.0, y, z);
        let wall = [
            [p(3.0, 0.0), p(-1.0, 20.0), p(3.0, 20.0)],
            [p(3.0, 0.0), p(-1.0, 0.0), p(-1.0, 20.0)],
        ];
        let (height, up) = on_bank(&wall, Vec2::new(13.0, 8.0)).unwrap();
        assert!((height - 1.0).abs() < 1e-3, "{height}");
        assert!(up.x > 0.5 && up.y > 0.8, "it leans out to sea: {up}");
        assert!(
            on_bank(&wall, Vec2::new(16.5, 8.0)).is_none(),
            "past the foot of the bank"
        );
        assert!(pile(&[(Vec2::new(13.0, 8.0), 1.4)], &[], &wall, 2).is_some());
    }
}
