//! [Study] What grows and lies beside the street: blades of grass near the viewer, ivy and shrubs in
//! woods, bushes in scrub, and the open square of soil a street tree stands in.
//!
//! The grass is opaque blades, lush and dry tufts, darker at
//! the root, thinner over worn ground, and fewer and wider with distance so that the lawn's own
//! texture takes over unseen.
//!
//! The map says where woods and scrub are, and nothing of where in them a plant stands: the ivy, shrubs
//! and bushes are inferred. So is the brush on slopes too steep to mow, which no map tells of, and that
//! ground the map says nothing about is planted where it is too steep to be paved.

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
/// The same for shrubs, which stand higher.
const SHRUB_NEAR_M: f32 = 24.0;
const SHRUB_FAR_M: f32 = 110.0;
/// The chance of a shrub on a square metre of a wood, and of scrub, before they crowd in thickets.
const SHRUBS: f32 = 0.06;
const BUSHES: f32 = 0.06;
/// The same on a slope left to brush, where one stands against the next.
const BRUSH: f32 = 0.32;
/// How far a slope is left to itself (`unmown`) where ivy covers it, and where shrubs do.
const IVY: f32 = 0.15;
const BRUSH_FROM: f32 = 0.5;
/// The upward part of the normal of the steepest ground that ivy and shrubs hold on to.
const STEEPEST: f32 = 0.45;
/// The grass of a garden, in linear light.
const GARDEN: [f32; 3] = [0.066, 0.074, 0.030];
/// The model of the ivy and the shrubs (tools/street-study/undergrowth.py).
pub const UNDERGROWTH: &str = "undergrowth";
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
    /// Land laid open: a building site, a cleared plot.
    Bare,
    Wood,
    Scrub,
    Marsh,
    /// Long dry grass.
    Meadow,
    /// Made even, for play: nothing grows on it.
    Kept,
    /// The map does not say.
    Unknown,
}

pub type Triangle = ([Vec3; 3], Cover);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
enum Growth {
    Mown,
    Rough,
    Dry,
    /// Long grass that is inferred: in gardens the map says nothing about, and as weeds on bare land.
    Garden,
    Ivy,
    Shrub,
}

impl Growth {
    /// Drawn in full to the first distance, and simpler to the second.
    fn reach(self) -> (f32, f32) {
        match self {
            Growth::Shrub => (SHRUB_NEAR_M, SHRUB_FAR_M),
            _ => (NEAR_M, FAR_M),
        }
    }
}

// Keep every transform component when returning placements from a tile worker.
#[derive(Serialize, Deserialize)]
#[serde(remote = "Transform")]
pub(crate) struct Pose {
    translation: Vec3,
    rotation: Quat,
    scale: Vec3,
}

/// A square metre of grass or ivy, or a shrub, where it stands.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Patch {
    #[serde(with = "Pose")]
    place: Transform,
    growth: Growth,
    variant: usize,
}

/// How worn the ground is, from 0 to 1, at a place in metres from the region's anchor.
/// The same sum as `worn_ground` in street.wesl, so that blades stand where the texture is green.
pub fn worn(p: Vec2) -> f32 {
    let q = p / 7.0;
    let n = noise(q) * 0.5 + noise(q * 2.7 + 17.0) * 0.3 + noise(q * 7.1 + 5.0) * 0.2;
    let t = ((n - 0.70) / 0.12).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// How thickly the floor of a wood is grown over, from 0 to 1, as `worn` says it of grass.
/// The same sum as `overgrown` in street.wesl.
pub fn overgrown(p: Vec2) -> f32 {
    let q = p / 11.0 + 60.0;
    let n = noise(q) * 0.5 + noise(q * 2.7 + 17.0) * 0.3 + noise(q * 7.1 + 5.0) * 0.2;
    let t = ((n - 0.34) / 0.16).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// How far a slope is left to itself: `up` is the upward part of its normal. 0 is mown, which ends at about
/// 28 degrees; over `IVY` ivy covers it, over `BRUSH_FROM` shrubs too, and what is between is long grass.
/// Brush is half of it at 43 degrees and nearly all past 50, as laser heights over seven city
/// parks show; ivy and long grass are as low as a lawn to a laser. The same sum as `unmown` in street.wesl.
pub fn unmown(p: Vec2, up: f32) -> f32 {
    let q = p / 6.0 + 71.0;
    let n = noise(q) * 0.5 + noise(q * 2.7 + 17.0) * 0.3 + noise(q * 7.1 + 5.0) * 0.2;
    let t = ((up - 0.55) / 0.38).clamp(0.0, 1.0);
    let steep = 1.0 - t * t * (3.0 - 2.0 * t);
    if steep > 0.05 {
        (steep + 2.0 * (n - 0.5)).max(0.01)
    } else {
        0.0
    }
}

/// How far ground that the map says nothing about is planted, from 0 to 1: `up` is the upward part of its
/// normal, half of it at about 14 degrees. Over 435 ha of such ground in a hilly city an aerial photo shows 59 % of
/// what is steeper than that green, and earth on part of the rest; of what is level, 27 % is. Which of
/// it is a garden no map tells: it is inferred. The same sum as `planted` in street.wesl.
pub fn planted(p: Vec2, up: f32) -> f32 {
    let q = p / 3.0 + 113.0;
    let n = noise(q) * 0.5 + noise(q * 2.7 + 17.0) * 0.3 + noise(q * 7.1 + 5.0) * 0.2;
    let t = ((0.985 - up) / 0.034 + 0.8 * (n - 0.5)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// How far weeds have taken bare land, from 0 to 1: `up` is the upward part of its normal. They hold on in
/// tufts, over about 2 % of level ground and a fifth at 25 degrees, where nobody drives, and on no face. Inferred. The same sum as `weedy` in street.wesl.
pub fn weedy(p: Vec2, up: f32) -> f32 {
    let q = p / 6.0 + 151.0;
    let n = noise(q) * 0.5 + noise(q * 2.7 + 17.0) * 0.3 + noise(q * 7.1 + 5.0) * 0.2;
    let smooth = |t: f32| t.clamp(0.0, 1.0).powi(2) * (3.0 - 2.0 * t.clamp(0.0, 1.0));
    smooth((n + 1.6 * (1.0 - up).min(0.15) - 0.68) / 0.16) * smooth((up - 0.60) / 0.15)
}

/// From 0 to 1, by chance. In whole numbers, which every machine works out alike: the same sum as
/// `hash` in street.wesl.
fn hash(cell: IVec2) -> f32 {
    let of = cell.as_uvec2();
    let mut h = of.x.wrapping_mul(0x9e37_79b1) ^ of.y.wrapping_mul(0x85eb_ca77);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    ((h ^ (h >> 15)) >> 8) as f32 / 16_777_216.0
}

fn noise(p: Vec2) -> f32 {
    let (i, f) = (p.floor().as_ivec2(), p.fract_gl());
    let u = f * f * (3.0 - 2.0 * f);
    let row = |y: i32| hash(i + IVec2::new(0, y)).lerp(hash(i + IVec2::new(1, y)), u.x);
    row(0).lerp(row(1), u.y)
}

/// The half metres of the plan that a triangle covers, each with its height there. None if it is upright.
fn half_metres([a, b, c]: &[Vec3; 3], mut each: impl FnMut(IVec2, f32)) {
    let n = (b - a).cross(c - a);
    if n.y.abs() < 1e-6 {
        return;
    }
    let (low, high) = (a.min(*b).min(*c).xz() * 2.0, a.max(*b).max(*c).xz() * 2.0);
    for x in low.x.ceil() as i32..=high.x.floor() as i32 {
        for z in low.y.ceil() as i32..=high.y.floor() as i32 {
            let at = Vec2::new(x as f32, z as f32) / 2.0;
            let side = |p: &Vec3, q: &Vec3| (q.xz() - p.xz()).perp_dot(at - p.xz()) * n.y.signum();
            if side(a, b) <= 1e-3 && side(b, c) <= 1e-3 && side(c, a) <= 1e-3 {
                each(IVec2::new(x, z), a.y - ((at.x - a.x) * n.x + (at.y - a.z) * n.z) / n.y);
            }
        }
    }
}

/// Where a half metre of a tile of this size stands in `built_over`. None outside the tile.
fn index(cell: IVec2, size: Vec2) -> Option<usize> {
    let last = (size * 2.0).floor().as_ivec2();
    let inside = cell.cmpge(IVec2::ZERO).all() && cell.cmple(last).all();
    inside.then(|| (cell.y * (last.x + 1) + cell.x) as usize)
}

/// How high the highest thing built stands over each half metre of a tile: buildings, decks and walls.
/// Below everything where there is none.
pub fn built_over(built: impl IntoIterator<Item = [Vec3; 3]>, size: Vec2) -> Vec<f32> {
    let all = (size * 2.0).floor().as_ivec2() + 1;
    let mut heights = vec![f32::MIN; (all.x * all.y) as usize];
    for triangle in built {
        half_metres(&triangle, |cell, y| {
            if let Some(i) = index(cell, size) {
                heights[i] = heights[i].max(y);
            }
        });
    }
    heights
}

/// Lays square metres of grass over the lawns of a tile, and of ivy over its woods. One is laid only
/// where its middle and corners are all open ground, so that no blade hangs over a kerb and ivy only by
/// a leaf. What lies highest counts: a sidewalk can lie on a lawn, and what was built over it (`built_over`).
/// Shrubs keep off by their own width.
pub fn patches(ground: &[Triangle], built: &[f32], size: Vec2, offset: Vec2) -> Vec<Patch> {
    // Half metres, from the tile's corner.
    let mut tops: HashMap<IVec2, (f32, Vec3, Option<Growth>, Cover)> = default();
    for ([a, b, c], cover) in ground {
        // Grass leaves the steepest banks bare, ivy hardly any.
        let mown = matches!(cover, Cover::Lawn | Cover::Rough | Cover::Meadow | Cover::Unknown);
        let (growth, steepest) = match cover {
            Cover::Lawn => (Some(Growth::Mown), 0.8),
            Cover::Rough | Cover::Marsh => (Some(Growth::Rough), 0.8),
            Cover::Meadow => (Some(Growth::Dry), 0.7),
            Cover::Scrub => (Some(Growth::Dry), 0.45),
            Cover::Wood => (Some(Growth::Ivy), STEEPEST),
            _ => (None, 0.0),
        };
        let n = (b - a).cross(c - a);
        if n.y.abs() < 1e-6 {
            continue;
        }
        let up = (n * n.y.signum()).normalize();
        half_metres(&[*a, *b, *c], |cell, y| {
            let left = if mown && up.y > STEEPEST {
                unmown(cell.as_vec2() / 2.0 + offset, up.y)
            } else {
                0.0
            };
            let growth = match cover {
                _ if left > IVY => Some(Growth::Ivy),
                Cover::Lawn | Cover::Rough if left > 0.0 => Some(Growth::Rough),
                Cover::Unknown if up.y > 0.8 && planted(cell.as_vec2() / 2.0 + offset, up.y) > 0.5 => {
                    Some(Growth::Garden)
                }
                Cover::Bare if weedy(cell.as_vec2() / 2.0 + offset, up.y) > 0.5 => Some(Growth::Garden),
                _ => growth.filter(|_| up.y > steepest),
            };
            let top = (y, up, growth, *cover);
            let old = tops.entry(cell).or_insert(top);
            if y > old.0 {
                *old = top;
            }
        });
    }
    let heights: HashMap<IVec2, (f32, Vec3, Growth, Cover)> = tops
        .into_iter()
        .filter(|(at, top)| {
            index(*at, size)
                .and_then(|i| built.get(i))
                .is_none_or(|over| *over <= top.0)
        })
        .filter_map(|(at, (y, up, growth, cover))| Some((at, (y, up, growth?, cover))))
        .collect();
    let last = (size * 2.0).floor().as_ivec2();
    let mut out = Vec::new();
    for (at, (y, up, growth, cover)) in &heights {
        if at.x % 2 == 0 || at.y % 2 == 0 {
            continue;
        }
        // What lies past the tile's edge is taken to be as what lies at it.
        let open = |half_metres: i32| {
            [(-1, -1), (1, -1), (-1, 1), (1, 1)].iter().all(|(x, z)| {
                let corner = *at + IVec2::new(*x, *z) * half_metres;
                heights.contains_key(&corner.clamp(IVec2::ZERO, last))
            })
        };
        let place = at.as_vec2() / 2.0;
        let wood = *growth == Growth::Ivy;
        let sparse = 1.0 - overgrown(place + offset);
        let thin = if wood || *cover == Cover::Marsh {
            sparse
        } else {
            worn(place + offset)
        };
        if !open(1) {
            continue;
        }
        // By its place in the world: no two tiles grow the same, and none has to ask another.
        let spot = place + offset;
        let cell = (spot * 2.0).round().as_ivec2();
        let chance = hash(cell);
        let variant = (chance * 97.0) as usize % VARIANTS;
        // Shrubs crowd in thickets.
        let crowd = 0.2 + 5.0 * (noise(spot / 7.0 + 90.0) - 0.45).max(0.0) * (1.2 - sparse);
        let brush = wood && unmown(spot, up.y) > BRUSH_FROM;
        let shrubs = match cover {
            _ if brush => BRUSH * (1.0 - sparse),
            // Ground the map says nothing about has them wherever grass or ivy grows on it.
            Cover::Wood | Cover::Unknown => SHRUBS * crowd,
            Cover::Scrub => BUSHES * (crowd + 0.8) * (1.0 - sparse),
            _ => 0.0,
        };
        // Bushes are planted in beds too, which are narrow.
        if hash(cell + 31) < shrubs && open(if *cover == Cover::Scrub { 2 } else { 3 }) {
            out.push(Patch {
                place: Transform {
                    translation: Vec3::new(place.x, y - 0.1, place.y),
                    // Upright on a slope, its downhill side would hang in the air.
                    rotation: Quat::from_rotation_arc(Vec3::Y, Vec3::Y.lerp(*up, 0.8).normalize())
                        * Quat::from_rotation_y(chance * TAU),
                    scale: Vec3::splat(0.6 + 0.7 * hash(cell + 77)),
                },
                growth: Growth::Shrub,
                variant,
            });
        }
        // Ivy ends raggedly, and turned every way it hides that it is laid in squares.
        let (ragged, turn) = if wood {
            (0.5 * (chance - 0.5), chance * TAU)
        } else {
            (0.0, (chance * 4.0).floor() * FRAC_PI_2)
        };
        if thin + ragged > 0.75 {
            continue;
        }
        let tall = match growth {
            Growth::Mown => 0.05,
            Growth::Rough | Growth::Garden => 0.11,
            Growth::Dry => 0.17,
            _ => 1.0,
        } * (0.8 + 0.5 * chance)
            * (1.0 - 0.6 * thin);
        out.push(Patch {
            place: Transform {
                translation: Vec3::new(place.x, y - 0.004, place.y),
                rotation: Quat::from_rotation_arc(Vec3::Y, *up) * Quat::from_rotation_y(turn),
                scale: Vec3::new(1.0, tall, 1.0),
            },
            growth: *growth,
            variant,
        });
    }
    out
}

/// What grows on a tile, and which of it stands now.
#[derive(Component)]
pub struct Lawn {
    patches: Vec<Patch>,
    standing: HashMap<usize, [Entity; 2]>,
    /// How far off the farthest of it is seen.
    reach: f32,
}

impl Lawn {
    pub fn new(patches: Vec<Patch>) -> Self {
        let reach = patches.iter().map(|p| p.growth.reach().1).fold(0.0, f32::max);
        Self {
            patches,
            standing: default(),
            reach,
        }
    }
}

#[derive(Resource)]
pub struct Verge {
    pub pending: bool,
    /// Upright, and dry and leaning, each by variant: many fine blades, and few wide ones.
    grass: [Vec<[Handle<Mesh>; 2]>; 2],
    /// Mown, left to grow, dry, and in gardens.
    greens: [Handle<StandardMaterial>; 4],
    /// Ivy and then shrubs, by variant: near, and far. And their leaves. None until their model is here.
    undergrowth: Option<(Vec<Handle<Mesh>>, Handle<StandardMaterial>)>,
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
            undergrowth: None,
            greens: [
                green(0.066, 0.086, 0.029),
                green(0.086, 0.081, 0.040),
                green(0.150, 0.122, 0.064),
                green(GARDEN[0], GARDEN[1], GARDEN[2]),
            ],
            grass: [0.03, 0.16].map(|lean| {
                (0..VARIANTS as u32)
                    .map(|v| {
                        [
                            meshes.add(blades(v, 95, 5, 0.0042, true, lean)),
                            meshes.add(blades(v, 95, 2, 0.011, false, lean)),
                        ]
                    })
                    .collect()
            }),
        }
    }
}

/// Takes the ivy and shrubs from their model once it is here. In the false colours of the debug menu
/// they, and the grass of gardens, are the orange of all that is inferred.
pub fn plant(
    verge: Option<ResMut<Verge>>,
    study: Res<crate::street::Study>,
    debug: Res<crate::debug::Debug>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut picture: Local<Option<Handle<Image>>>,
    mut shown: Local<bool>,
) {
    let Some(mut verge) = verge else { return };
    if verge.undergrowth.is_none() {
        let parts = study.parts(UNDERGROWTH);
        // All of them have the same leaves.
        let Some((_, leaves, _)) = parts.first() else { return };
        assert_eq!(parts.len(), VARIANTS * 4, "the plants in {UNDERGROWTH}.glb");
        let Some(mut material) = materials.get_mut(leaves) else {
            return;
        };
        // Lit from the side its plant faces, whichever way a leaf is turned.
        (material.double_sided, material.cull_mode) = (false, None);
        material.diffuse_transmission = 0.15;
        (material.reflectance, material.perceptual_roughness) = (0.06, 0.95);
        *picture = material.base_color_texture.clone();
        *shown = false;
        verge.undergrowth = Some((parts.iter().map(|p| p.0.clone()).collect(), leaves.clone()));
    }
    if *shown == debug.unknown {
        return;
    }
    let Some(mut leaves) = verge.undergrowth.as_ref().and_then(|(_, l)| materials.get_mut(l)) else {
        return;
    };
    *shown = debug.unknown;
    let [r, g, b] = if *shown { crate::tile::INFERRED } else { [1.0; 3] };
    leaves.base_color = Color::linear_rgb(r, g, b);
    leaves.base_color_texture = picture.clone().filter(|_| !*shown);
    drop(leaves);
    if let Some(mut grass) = materials.get_mut(&verge.greens[Growth::Garden as usize]) {
        let [r, g, b] = if *shown { crate::tile::INFERRED } else { GARDEN };
        grass.base_color = Color::linear_rgb(r, g, b);
    }
}

/// Grows the grass and the undergrowth round the viewer and clears it behind.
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
        let far = lawn.reach;
        if lawn.standing.is_empty() && (eye.x < -far || eye.z < -far || eye.x > 80.0 + far || eye.z > 80.0 + far) {
            continue;
        }
        let Lawn { patches, standing, .. } = &mut *lawn;
        for (i, patch) in patches.iter().enumerate() {
            let away = patch.place.translation.distance(eye);
            let (near, far) = patch.growth.reach();
            if away > far * 1.25 {
                if let Some(gone) = standing.remove(&i) {
                    for e in gone {
                        commands.entity(e).despawn();
                    }
                }
            } else if away < far * 1.12 && !standing.contains_key(&i) {
                let looks = match patch.growth {
                    Growth::Mown | Growth::Rough | Growth::Dry | Growth::Garden => {
                        let green = &verge.greens[patch.growth as usize];
                        verge.grass[(patch.growth == Growth::Dry) as usize][patch.variant]
                            .each_ref()
                            .map(|mesh| (mesh.clone(), green.clone()))
                    }
                    Growth::Ivy | Growth::Shrub => {
                        // Unreadable, it was reported and is left out.
                        let Some((plants, leaves)) = &verge.undergrowth else {
                            continue;
                        };
                        let first = (patch.growth == Growth::Shrub) as usize * VARIANTS * 2 + patch.variant * 2;
                        [first, first + 1].map(|i| (plants[i].clone(), leaves.clone()))
                    }
                };
                if left == 0 {
                    verge.pending = true;
                    continue;
                }
                left -= 1;
                let ranges = [(0.0, near), (near, far)];
                standing.insert(
                    i,
                    std::array::from_fn(|k| {
                        let (from, to) = ranges[k];
                        let (mesh, material) = looks[k].clone();
                        commands
                            .spawn((
                                Mesh3d(mesh),
                                MeshMaterial3d(material),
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
fn blades(seed: u32, tufts: u32, each: u32, half_width: f32, bent: bool, lean: f32) -> Mesh {
    let (mut points, mut normals, mut colours, mut indices) = (vec![], vec![], vec![], vec![]);
    let mut uv = Vec::new();
    let mut count = 0;
    let mut random = || {
        count += 1;
        hash(IVec2::new(seed as i32, count))
    };
    for _ in 0..tufts {
        let tuft = Vec2::new(random() - 0.5, random() - 0.5);
        let (size, dry) = (0.6 + 0.6 * random() + 0.5 * random().powi(6), random());
        let hue = Vec3::new(0.86, 0.98, 0.94).lerp(Vec3::new(1.25, 1.08, 1.02), dry * dry);
        for _ in 0..each {
            let root = tuft + Vec2::from_angle(random() * TAU) * random() * 0.06;
            let (side, over) = (
                Vec2::from_angle(random() * TAU),
                Vec2::from_angle(random() * TAU) * lean * random(),
            );
            let shade = 0.9 + 0.2 * random();
            let up = Vec3::new(over.x * 0.42 / lean, 1.0, over.y * 0.42 / lean).normalize();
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
        let lawn = Lawn::new(patches(&lawn(Cover::Lawn), &[], Vec2::splat(80.0), Vec2::ZERO));
        let tile = app.world_mut().spawn((GlobalTransform::IDENTITY, lawn)).id();
        app.world_mut().resource_mut::<Viewer>().position = Vec3::new(40., 65., 40.);
        app.update();
        assert!(!app.world().resource::<Verge>().pending);
        app.world_mut().resource_mut::<Viewer>().position.y = 10.;
        app.update();
        assert_eq!(app.world().get::<Lawn>(tile).unwrap().standing.len(), GROWN_PER_FRAME);
        assert!(app.world().resource::<Verge>().pending);
        for _ in 0..6400 / GROWN_PER_FRAME + 1 {
            app.update();
        }
        assert!(!app.world().resource::<Verge>().pending);
        assert!(app.world().get::<Lawn>(tile).unwrap().standing.len() > GROWN_PER_FRAME);
    }

    #[test]
    fn grass_keeps_to_the_lawn_and_off_worn_ground() {
        let grown = patches(&lawn(Cover::Lawn), &[], Vec2::splat(80.0), Vec2::ZERO);
        assert!(
            grown.len() > 3200 && grown.len() < 6400,
            "{} of 6400 square metres",
            grown.len()
        );
        for patch in &grown {
            let at = patch.place.translation;
            assert!(at.x >= 0.5 && at.x <= 79.5 && at.z >= 0.5 && at.z <= 79.5 && (at.y - 2.0).abs() < 0.01);
            assert!(worn(at.xz()) <= 0.75, "grass on worn ground at {at}");
        }
        assert!(patches(&lawn(Cover::Paved), &[], Vec2::splat(80.0), Vec2::ZERO).is_empty());
    }

    #[test]
    fn nothing_grows_through_a_walk_that_lies_on_a_lawn() {
        // A slab ten centimetres thick across the whole tile, from 20 m to 23 m.
        let p = |x: f32, z: f32| Vec3::new(x, 2.1, z);
        let slab = [
            ([p(20.0, 0.0), p(20.0, 80.0), p(23.0, 0.0)], Cover::Paved),
            ([p(23.0, 80.0), p(23.0, 0.0), p(20.0, 80.0)], Cover::Paved),
        ];
        let ground = lawn(Cover::Lawn);
        for ground in [[&ground[..], &slab].concat(), [&slab, &ground[..]].concat()] {
            let grown = patches(&ground, &[], Vec2::splat(80.0), Vec2::ZERO);
            assert!(grown.len() > 3000, "{} of 6160 square metres", grown.len());
            for patch in &grown {
                let x = patch.place.translation.x;
                assert!(x <= 19.5 || x >= 23.5, "grass through the walk at {x}");
            }
        }
    }

    #[test]
    fn woods_are_overgrown_in_patches() {
        let grown = patches(&lawn(Cover::Wood), &[], Vec2::splat(80.0), Vec2::ZERO);
        let count = |growth| grown.iter().filter(|p| p.growth == growth).count();
        assert_eq!(count(Growth::Mown) + count(Growth::Rough), 0);
        let (ivy, shrubs) = (count(Growth::Ivy), count(Growth::Shrub));
        assert!(ivy > 1600 && ivy < 5900, "ivy on {ivy} of 6400 square metres");
        assert!(shrubs > 60 && shrubs < 600, "{shrubs} shrubs");
    }

    #[test]
    fn scrub_has_bushes_in_dry_grass_a_marsh_reeds_and_a_court_nothing() {
        let count = |cover, growth| {
            let grown = patches(&lawn(cover), &[], Vec2::splat(80.0), Vec2::ZERO);
            grown.iter().filter(|p| p.growth == growth).count()
        };
        let (bushes, shrubs) = (count(Cover::Scrub, Growth::Shrub), count(Cover::Wood, Growth::Shrub));
        assert!(
            bushes > shrubs && bushes < 2 * shrubs,
            "{bushes} bushes, {shrubs} shrubs in a wood"
        );
        assert!(count(Cover::Scrub, Growth::Dry) > 3200);
        assert_eq!(count(Cover::Scrub, Growth::Ivy), 0);
        assert!(count(Cover::Meadow, Growth::Dry) > 3200);
        assert_eq!(count(Cover::Meadow, Growth::Shrub), 0);
        let reeds = count(Cover::Marsh, Growth::Rough);
        assert!(reeds > 1600 && reeds < 5900, "reeds on {reeds} of 6400 square metres");
        assert!(patches(&lawn(Cover::Kept), &[], Vec2::splat(80.0), Vec2::ZERO).is_empty());
    }

    #[test]
    fn slopes_too_steep_to_mow_are_left_to_brush() {
        // Of open ground in seven parks, the share under brush at each angle, by laser.
        for (degrees, share) in [
            (5.0, 0.0),
            (22.0, 0.05),
            (32.0, 0.12),
            (37.0, 0.25),
            (45.0, 0.65),
            (55.0, 0.95),
        ] {
            let up = f32::to_radians(degrees).cos();
            let brush =
                (0..40_000).filter(|i| unmown(Vec2::new((i % 200) as f32, (i / 200) as f32) * 2.0, up) > BRUSH_FROM);
            let found = brush.count() as f32 / 40_000.0;
            assert!(
                (found - share).abs() < 0.06,
                "{found} at {degrees} degrees, not {share}"
            );
        }
        let count = |cover, degrees: f32, growth| {
            let mut ground = lawn(cover);
            for corner in ground.iter_mut().flat_map(|t| &mut t.0) {
                corner.y += corner.x * degrees.to_radians().tan();
            }
            let grown = patches(&ground, &[], Vec2::splat(80.0), Vec2::ZERO);
            grown.iter().filter(|p| p.growth == growth).count()
        };
        for cover in [Cover::Lawn, Cover::Rough, Cover::Unknown] {
            assert_eq!(count(cover, 5.0, Growth::Shrub), 0, "{cover:?}");
            assert!(count(cover, 50.0, Growth::Shrub) > 600, "{cover:?}");
        }
        // No steep lawn is bare paint: ivy or long grass, but where even they leave gaps.
        let low = |degrees| count(Cover::Lawn, degrees, Growth::Ivy) + count(Cover::Lawn, degrees, Growth::Rough);
        assert!(low(40.0) > 2500 && low(5.0) == 0, "{} and {}", low(40.0), low(5.0));
        assert!(count(Cover::Lawn, 50.0, Growth::Mown) == 0 && count(Cover::Unknown, 5.0, Growth::Ivy) == 0);
        // Ground the map says nothing about is planted from where nobody would pave it.
        let garden = |degrees| count(Cover::Unknown, degrees, Growth::Garden);
        assert_eq!((garden(5.0), garden(11.0)), (0, 0));
        assert!(garden(18.0) > 3200, "{}", garden(18.0));
        assert!(count(Cover::Unknown, 18.0, Growth::Shrub) > 50 && count(Cover::Unknown, 11.0, Growth::Shrub) == 0);
        // Too steep for grass, it is left to what grows on a bank.
        assert_eq!((garden(40.0), garden(80.0)), (0, 0));
        // Weeds hold on in patches of a building site, more of them on a bank, and none on an infield.
        let weeds = |cover, degrees| count(cover, degrees, Growth::Garden);
        let (level, bank) = (weeds(Cover::Bare, 0.0), weeds(Cover::Bare, 25.0));
        assert!((10..200).contains(&level) && bank > 5 * level, "{level} and {bank}");
        assert_eq!((weeds(Cover::Soil, 25.0), weeds(Cover::Bare, 60.0)), (0, 0));
        assert_eq!(count(Cover::Bare, 25.0, Growth::Shrub), 0);
        // A roof over the western half keeps all of it bare, and a cellar under the rest nothing.
        let mut ground = lawn(Cover::Unknown);
        for corner in ground.iter_mut().flat_map(|t| &mut t.0) {
            corner.y += corner.x * 50f32.to_radians().tan();
        }
        let floor = |from: f32, y: f32| {
            let p = |x: f32, z: f32| Vec3::new(from + x, y, z);
            [
                [p(0.0, 0.0), p(0.0, 80.0), p(40.0, 0.0)],
                [p(40.0, 80.0), p(40.0, 0.0), p(0.0, 80.0)],
            ]
        };
        let size = Vec2::splat(80.0);
        let built = built_over([floor(0.0, 60.0), floor(40.0, 1.0)].concat(), size);
        let grown = patches(&ground, &built, size, Vec2::ZERO);
        assert!(grown.len() > 1000, "{}", grown.len());
        for patch in &grown {
            let clear = if patch.growth == Growth::Shrub { 41.5 } else { 40.5 };
            assert!(
                patch.place.translation.x > clear,
                "{:?} under a roof",
                patch.place.translation
            );
        }
        assert!(count(Cover::Wood, 50.0, Growth::Shrub) > 3 * count(Cover::Wood, 5.0, Growth::Shrub));
        assert_eq!(
            count(Cover::Kept, 50.0, Growth::Shrub) + count(Cover::Soil, 50.0, Growth::Shrub),
            0
        );
    }

    #[test]
    fn shrubs_keep_off_the_edge_of_a_wood_but_not_off_that_of_a_tile() {
        // One tile that is all wood, and one whose wood ends ten metres short of its far edges.
        let nearest = |size: f32| {
            (0..40)
                .flat_map(|k| {
                    patches(
                        &lawn(Cover::Wood),
                        &[],
                        Vec2::splat(size),
                        Vec2::new(k as f32 * 80.0, 0.0),
                    )
                })
                .filter(|p| p.growth == Growth::Shrub)
                .map(|p| 80.0 - p.place.translation.x)
                .fold(f32::MAX, f32::min)
        };
        assert_eq!((nearest(80.0), nearest(90.0)), (0.5, 1.5));
    }
}
