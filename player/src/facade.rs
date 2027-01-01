//! A kit is shared by all buildings using a given Blender file. The map
//! stores a footprint in local (X, depth), starting along a street wall.
//! Depth is -Z in Bevy. Distances along each wall follow the perimeter.
// A draw list can interleave shared handles with reserved worker slots.
fn targets<T: PartialEq>(all: impl IntoIterator<Item = T>, assembled: Vec<T>) -> Result<Vec<T>, &'static str> {
    let mut all = all.into_iter();
    for expected in &assembled {
        if !all.any(|id| id == *expected) {
            return Err("worker mesh absent from facade draws");
        }
    }
    Ok(assembled)
}
#[cfg(test)]
#[test]
fn grouped_results_only_replace_their_reserved_meshes() {
    let all = [10, 21, 22, 12, 23];
    assert_eq!(targets(all, vec![21, 22, 23]).unwrap(), [21, 22, 23]);
    assert_eq!(targets(all, vec![]).unwrap(), Vec::<i32>::new());
    assert_eq!(targets(all, all.to_vec()).unwrap(), all);
    assert!(targets(all, vec![22, 21]).is_err());
}

mod layout;
pub(crate) mod occlusion;
mod paint;
pub(crate) mod shell;

use bevy::{
    asset::{RenderAssetUsages, StrongHandle},
    camera::primitives::{Aabb, Frustum, MeshAabb},
    gltf::{Gltf, GltfPrimitive},
    mesh::VertexAttributeValues,
    prelude::*,
};
use bevy_rapier3d::prelude::Collider;
use layout::Part;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Weak},
};
use unicode_segmentation::UnicodeSegmentation;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Facade {
    pub(crate) key: String,
    block: u16,
    volumes: Vec<Volume>,
    floors: u8,
    seed: u16,
    style: String,
    finish: String,
    cuteness: f32,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Volume {
    bottom: f32,
    top: f32,
    outline: Vec<Vec2>,
    holes: Vec<usize>,
    roof: Vec<u32>,
    windows: Vec<usize>,
    sides: Vec<Side>,
    fronts: Vec<Front>,
}

/// A wall away from the street, free above `foot`.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Side {
    edge: usize,
    foot: f32,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Front {
    edge: usize,
    depth: f32,
    display: Option<[usize; 2]>,
    gallery: Option<[f32; 2]>,
    start: f32,
    end: f32,
    grade: Vec<f32>,
    shops: Vec<Shop>,
    suites: Vec<Suite>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Shop {
    end: f32,
    tenant: Tenant,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Suite {
    level: Option<f32>,
    tenant: Tenant,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Tenant {
    family: String,
    stock: Vec<String>,
    name: String,
    // The browser worker uses postcard, where even a missing translation
    // must occupy its slot. JSON inputs may omit the field.
    #[serde(default)]
    secondary: Option<String>,
    seed: u16,
}

impl Tenant {
    fn valid(&self) -> bool {
        !self.family.is_empty()
            && !self
                .secondary
                .as_ref()
                .is_some_and(|s| s.trim().is_empty() || self.name.trim().is_empty())
            && (1..=4).contains(&self.stock.len())
            && self.stock.iter().all(|stock| !stock.is_empty())
    }
}

// Single-scalar letters retain their typeface. All faces share a joined
// grapheme as one positioned outline with one advance, even on a curved sign.
fn sign_letter(name: &str) -> Result<Option<(String, f32)>> {
    let (face, code, joined) = if let Some(label) = name.strip_prefix("letter") {
        let (face, code) = label.split_once('-').ok_or("missing sign font")?;
        if !matches!(face, "shared" | "sans" | "slab" | "narrow") {
            return Err(format!("invalid sign font {face}").into());
        }
        (face, code, false)
    } else if let Some(code) = name.strip_prefix("cluster-") {
        ("shared", code, true)
    } else {
        return Ok(None);
    };
    let (sequence, advance) = code.rsplit_once('-').ok_or("invalid letter")?;
    let advance: u32 = advance.parse()?;
    let mut glyph = String::new();
    for scalar in sequence.split('.') {
        glyph.push(char::from_u32(scalar.parse()?).ok_or("bad sign character")?);
    }
    if advance == 0 || joined != sequence.contains('.') || glyph.graphemes(true).count() != 1 {
        return Err(format!("invalid sign glyph {name}").into());
    }
    Ok(Some((format!("{face}/{glyph}"), advance as f32 / 1000.)))
}

fn sign_face(seed: u16) -> &'static str {
    ["sans", "slab", "narrow"][usize::from(seed >> 8) % 3]
}

pub type Draw = (Handle<Mesh>, Handle<StandardMaterial>, Transform);

/// A conservative bound enclosing all door and window openings of one
/// occupied room. The opaque facade itself masks the gaps between panes.
#[derive(Component, Debug, Clone, Copy)]
pub struct Portal {
    frame: Transform,
    aperture: Aabb,
}

impl Portal {
    pub fn visible(&self, building: &GlobalTransform, eye: Vec3, frustum: Option<&Frustum>) -> bool {
        let frame = building.mul_transform(self.frame);
        // A close-up can put the lens on the glass. Keep the room until
        // the eye crosses the face, even with a long camera near clip.
        (eye - frame.translation()).dot(*frame.back()) >= -0.12
            && frustum.is_none_or(|view| view.intersects_obb(&self.aperture, &frame.affine(), false, true))
    }
}

#[derive(Debug)]
pub struct Prepared {
    #[cfg(target_arch = "wasm32")]
    targets: Vec<AssetId<Mesh>>,
    #[cfg(target_arch = "wasm32")]
    task: Option<bevy::tasks::Task<Result<Vec<crate::tile::Packed>, crate::release::Error>>>,
    pub draws: Vec<Draw>,
    /// Which of the draws cast a shadow, in their order.
    pub shadows: Vec<bool>,
    pub rooms: Vec<(std::ops::Range<usize>, Portal)>,
}

#[cfg(target_arch = "wasm32")]
impl Prepared {
    pub fn assembled(&mut self, meshes: &mut Assets<Mesh>) -> Result<bool> {
        use bevy::tasks::{block_on, poll_once};
        let Some(task) = &mut self.task else { return Ok(true) };
        let Some(done) = block_on(poll_once(task)) else {
            return Ok(false);
        };
        let parts = done?;
        if parts.len() != self.targets.len() {
            return Err("wrong number of facade meshes".into());
        }
        for (handle, part) in self.targets.drain(..).zip(parts) {
            meshes.insert(handle, part.mesh())?;
        }
        self.task = None;
        Ok(true)
    }
}

impl Facade {
    // Reject a malformed component before indexing the footprint, computing
    // a collision mesh or allocating any window instances.
    pub fn validate(&self) -> Result<(), String> {
        let bad = || format!("invalid facade {}", self.key);
        let id = self.key.strip_prefix(['w', 'r']).unwrap_or_default();
        if id.is_empty()
            || id.starts_with('0')
            || !id.bytes().all(|c| c.is_ascii_digit())
            || !(1..=128).contains(&self.volumes.len())
            || self.volumes.iter().map(|v| v.outline.len()).sum::<usize>() > 2048
            || self.volumes.iter().all(|v| v.fronts.is_empty())
            || !(1..=128).contains(&self.floors)
            || !(0.0..=1.).contains(&self.cuteness)
            || !matches!(
                self.style.as_str(),
                "victorian" | "edwardian" | "modern" | "commercial" | "deco" | "classical" | "timber"
            )
            || !matches!(self.finish.as_str(), "auto" | "brick" | "plaster" | "chalk" | "slate")
        {
            return Err(bad().into());
        }
        for (index, v) in self.volumes.iter().enumerate() {
            v.validate(&self.key, index)?;
        }
        Ok(())
    }

    pub fn bounds(&self) -> [Vec3; 2] {
        let mut min = Vec3::splat(f32::INFINITY);
        let mut max = Vec3::splat(f32::NEG_INFINITY);
        for v in &self.volumes {
            for p in &v.outline {
                min = min.min(Vec3::new(p.x, v.bottom, -p.y));
                max = max.max(Vec3::new(p.x, v.top, -p.y));
            }
        }
        [min, max]
    }

    // One collision mesh for all of the mapped volumes. Keep the actual
    // holes, passage ceilings and setbacks when the display LOD changes.
    pub fn collider(&self) -> Result<Collider> {
        let mut vertices = Vec::new();
        let mut faces = Vec::new();
        for v in &self.volumes {
            let offset = vertices.len() as u32;
            let n = v.outline.len() as u32;
            for y in [v.bottom, v.top] {
                vertices.extend(v.outline.iter().map(|p| Vec3::new(p.x, y, -p.y)));
            }
            for index in 0..n {
                let i = index + offset;
                let j = v.next(index as usize) as u32 + offset;
                faces.extend([[i, j, j + n], [i, j + n, i + n]]);
            }
            for t in v.roof.chunks_exact(3) {
                let [a, b, c] = [0, 1, 2].map(|i| offset + t[i]);
                faces.extend([[a + n, b + n, c + n], [c, b, a]]);
            }
        }
        Collider::trimesh(vertices, faces).map_err(|e| format!("{}: invalid facade collider: {e}", self.key).into())
    }
}

impl Volume {
    fn validate(&self, key: &str, index: usize) -> Result<(), String> {
        let n = self.outline.len();
        let bad = || format!("invalid facade {key} volume {index}");
        if !(3..=256).contains(&n)
            || self
                .outline
                .iter()
                .any(|p| !p.is_finite() || p.abs().max_element() > 512.)
            || !(-128.0..=512.).contains(&self.bottom)
            || !(self.bottom + 0.009..=512.).contains(&self.top)
            || self.fronts.len() > n
        {
            return Err(bad());
        }
        let mut start = 0;
        for &end in self.holes.iter().chain(std::iter::once(&n)) {
            if end < start + 3 || end > n {
                return Err(bad().into());
            }
            start = end;
        }
        if self.roof.is_empty()
            || self.roof.len() % 3 != 0
            || self.roof.len() > 3 * (n + 2 * self.holes.len() - 2)
            || self.roof.iter().any(|&i| i as usize >= n)
            || (0..n).any(|i| self.outline[i].distance(self.outline[self.next(i)]) < 0.0009)
        {
            return Err(bad().into());
        }
        // The writer rounds local coordinates to millimetres. Sum signed
        // areas at that same precision so narrow court triangles survive
        // the worker's f32 round trip without a building-size tolerance.
        let mm = |i: usize| (self.outline[i] * 1000.).round().as_i64vec2();
        let mut expected = 0;
        let mut start = 0;
        for &end in self.holes.iter().chain(std::iter::once(&n)) {
            let area: i64 = (start..end).map(|i| mm(i).perp_dot(mm(self.next(i)))).sum();
            if (start == 0 && area <= 0) || (start > 0 && area >= 0) {
                return Err(bad());
            }
            expected += area;
            start = end;
        }
        let mut actual = 0;
        for tri in self.roof.chunks_exact(3) {
            let [a, b, c] = [0, 1, 2].map(|i| mm(tri[i] as usize));
            let area = (b - a).perp_dot(c - a);
            if area <= 0 {
                return Err(bad());
            }
            actual += area;
        }
        if actual != expected {
            return Err(bad());
        }
        let outer = self.holes.first().copied().unwrap_or(n);
        if self.windows.iter().any(|&k| k >= outer) || self.windows.windows(2).any(|w| w[0] >= w[1]) {
            return Err(bad());
        }
        if self.sides.windows(2).any(|s| s[0].edge >= s[1].edge)
            || self.sides.iter().any(|s| {
                s.edge >= outer || self.windows.binary_search(&s.edge).is_ok() || !(0.0..=self.top).contains(&s.foot)
            })
        {
            return Err(bad());
        }
        let mut next = 0;
        for front in &self.fronts {
            let i = front.edge;
            if i < next
                || i >= outer
                || self.bottom > 0.
                || self.windows.binary_search(&i).is_err()
                || !front.start.is_finite()
                || !front.end.is_finite()
                || front.start < 0.
                || !(front.depth == 0.26 || front.depth == 0.48 || front.depth == 1.35)
                || front.end - front.start < if front.depth == 1.35 { 2.398 } else { 0.518 }
                || front.end > self.outline[i].distance(self.outline[self.next(i)]) + 0.003
                || !(2..=256).contains(&front.grade.len())
                || front
                    .grade
                    .iter()
                    .any(|y| !(self.bottom.max(-1.5)..=self.top - 2.449).contains(y))
            {
                return Err(bad().into());
            }
            if let Some([start, end]) = front.gallery
                && (!start.is_finite()
                    || !end.is_finite()
                    || start < front.start
                    || end > front.end
                    || end - start < 1.999)
            {
                return Err(bad());
            }
            if let Some([owner, index]) = front.display
                && (!front.shops.is_empty()
                    || !front.suites.is_empty()
                    || self
                        .fronts
                        .get(owner)
                        .and_then(|front| front.shops.get(index))
                        .is_none())
            {
                return Err(bad());
            }
            let compact = front.end - front.start < 2.398;
            if compact && front.shops.len() + usize::from(!front.suites.is_empty()) > 1 {
                return Err(bad());
            }
            let minimum = if compact { 1.058 } else { 2.398 };
            let mut x = front.start;
            for shop in &front.shops {
                if !shop.end.is_finite() || shop.end - x < minimum || shop.end > front.end || !shop.tenant.valid() {
                    return Err(bad());
                }
                x = shop.end;
            }
            if front.suites.is_empty() {
                if !front.shops.is_empty() && x != front.end {
                    return Err(bad());
                }
            } else if front.end - x < minimum
                || front
                    .suites
                    .iter()
                    .any(|suite| suite.level.is_some_and(|level| !level.is_finite()) || !suite.tenant.valid())
            {
                return Err(bad());
            }
            next = i + 1;
        }
        Ok(())
    }

    fn next(&self, i: usize) -> usize {
        if i + 1 == self.outline.len() || self.holes.contains(&(i + 1)) {
            self.holes.iter().copied().rev().find(|start| *start <= i).unwrap_or(0)
        } else {
            i + 1
        }
    }
}

// Quantize only the texture repeat, never the building. Four steps per
// octave limit scale error to 9% while adjacent bays share the same mesh.
fn wall_bucket(scale: Vec3) -> [i8; 3] {
    scale.to_array().map(|v| (v.log2() * 4.).round() as i8)
}

fn wall_scale(bucket: [i8; 3]) -> Vec3 {
    bucket.map(|v| (v as f32 / 4.).exp2()).into()
}

// Blender's dominant-plane projection, after conversion to Y-up.
fn face_repeat(scale: Vec3, normal: Vec3) -> Vec2 {
    if normal.x.abs() > 0.5 {
        Vec2::new(scale.z, scale.y)
    } else if normal.y.abs() > 0.5 {
        Vec2::new(scale.x, scale.z)
    } else {
        Vec2::new(scale.x, scale.y)
    }
}

fn wall_mesh(source: &Mesh, bucket: [i8; 3]) -> Result<Mesh> {
    let mut mesh = source.clone();
    let Some(VertexAttributeValues::Float32x3(normals)) = source.attribute(Mesh::ATTRIBUTE_NORMAL) else {
        return Err("wall missing normals".into());
    };
    let Some(VertexAttributeValues::Float32x2(uvs)) = mesh.attribute_mut(Mesh::ATTRIBUTE_UV_0) else {
        return Err("wall missing texture coordinates".into());
    };
    let scale = wall_scale(bucket);
    for (uv, n) in uvs.iter_mut().zip(normals) {
        *uv = (Vec2::from(*uv) * face_repeat(scale, Vec3::from(*n))).into();
    }
    Ok(mesh)
}

// Visible instances own the strong handles. Keep only a short queue
// of recently made sizes alive between tiles. Weak entries let another
// block reuse an older visible wall without pinning a city's worth.
#[derive(Default)]
struct WallRepeats {
    cached: HashMap<(AssetId<Mesh>, [i8; 3]), Weak<StrongHandle>>,
    recent: VecDeque<Handle<Mesh>>,
    since_sweep: usize,
}

impl WallRepeats {
    fn get_or_add(
        &mut self,
        id: AssetId<Mesh>,
        source: &Mesh,
        bucket: [i8; 3],
        meshes: &mut Assets<Mesh>,
    ) -> Result<Handle<Mesh>> {
        let key = (id, bucket);
        if let Some(handle) = self.cached.get(&key).and_then(Weak::upgrade) {
            return Ok(Handle::Strong(handle));
        }
        let mut wall = crate::tile::pack(wall_mesh(source, bucket)?);
        wall.asset_usage = RenderAssetUsages::RENDER_WORLD;
        let handle = meshes.add(wall);
        let Handle::Strong(strong) = &handle else {
            return Err("expected a live wall mesh".into());
        };
        self.cached.insert(key, Arc::downgrade(strong));
        if self.recent.len() == 128 {
            self.recent.pop_front();
        }
        self.recent.push_back(handle.clone());
        self.since_sweep += 1;
        if self.since_sweep == 256 {
            self.cached.retain(|_, weak| weak.strong_count() > 0);
            self.since_sweep = 0;
        }
        Ok(handle)
    }
}

struct Piece {
    mesh: Handle<Mesh>,
    material: Handle<StandardMaterial>,
    tintable: bool,
    queued: bool,
    group: bool,
    /// Its sides before it is placed.
    size: Vec3,
}

/// Does a part of this size cast a shadow worth drawing? Each one is drawn again
/// for every cascade. Walls and roofs do, and what stands out from the wall: bays,
/// awnings, canopies. Windows and trim lie in the wall, whose shadow they share.
fn casts(size: Vec3) -> bool {
    let mut sides = size.abs().to_array();
    sides.sort_by(f32::total_cmp);
    let [thick, width, length] = sides;
    (width >= 2.8 && length >= 2.8) || (thick >= 0.45 && width >= 0.6 && length >= 1.2)
}

// One lookup per content-addressed level, shared even across tile
// boundaries. Mesh and material handles stay identical for Bevy batching.
pub struct Kit {
    _file: Handle<Gltf>,
    cap: Option<Handle<StandardMaterial>>,
    level: u8,
    pieces: HashMap<String, Vec<Piece>>,
    paints: paint::Paints,
    advances: HashMap<String, f32>,
    walls: HashMap<AssetId<Mesh>, Mesh>,
    repeats: WallRepeats,
    shell: shell::Shell,
}

// Material names encode the part as well as its paint. Many parts in a
// Blender kit have exactly the same finish. Share the runtime handle for
// those paints, including when the layout joins pieces by material.
#[derive(Default)]
struct Finishes<'a>(HashMap<&'a str, Vec<Handle<StandardMaterial>>>);

impl<'a> Finishes<'a> {
    fn shared(
        &mut self,
        paint: &'a str,
        handle: Handle<StandardMaterial>,
        materials: &Assets<StandardMaterial>,
    ) -> Result<Handle<StandardMaterial>> {
        let m = materials.get(&handle).ok_or("missing building finish")?;
        // Blended parts have individual sort positions. Keep them separate.
        if !matches!(m.alpha_mode, AlphaMode::Opaque | AlphaMode::Mask(_)) {
            return Ok(handle);
        }
        let group = self.0.entry(paint).or_default();
        for other in group.iter() {
            let old = materials.get(other).ok_or("missing shared building finish")?;
            // Bevy omits cull_mode from reflection. Only an exact match
            // including textures, UV transforms and both sides can share.
            if old.cull_mode == m.cull_mode && old.reflect_partial_eq(m) == Some(true) {
                return Ok(other.clone());
            }
        }
        group.push(handle.clone());
        Ok(handle)
    }
}

fn upper_cap(transform: &Transform, top: f32) -> bool {
    (transform.translation.y - top).abs() < 0.001 && (transform.rotation * Vec3::Y).y > 0.99
}

impl Kit {
    pub fn skyline(&self) -> bool {
        self.level == 3
    }

    pub fn read(
        handle: Handle<Gltf>,
        file: &Gltf,
        parts: &[GltfPrimitive],
        server: &AssetServer,
        path: &str,
        meshes: &Assets<Mesh>,
        materials: &mut Assets<StandardMaterial>,
        cap: Option<&crate::release::Swatch>,
    ) -> Result<Self> {
        let cap = cap.map(|s| {
            let map = |hash: &str| Some(server.load(crate::release::object(hash, crate::texture::MAP)));
            materials.add(StandardMaterial {
                base_color_texture: map(&s.maps.basecolor),
                normal_map_texture: map(&s.maps.normal),
                metallic_roughness_texture: map(&s.maps.roughness),
                metallic: 0.0,
                perceptual_roughness: 1.0,
                uv_transform: bevy::math::Affine2::from_scale(Vec2::splat(1.0 / s.tile_m)),
                ..default()
            })
        });
        let mut kit = Self {
            _file: handle,
            cap,
            level: 255,
            pieces: default(),
            paints: default(),
            advances: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
        };
        let labels: HashMap<_, _> = file.named_materials.iter().map(|(k, v)| (v.id(), k.as_ref())).collect();
        let mut finishes = Finishes::default();
        for (j, part) in parts.iter().enumerate() {
            let label = labels
                .get(&file.materials[j].id())
                .ok_or("unnamed building component")?;
            let (name, role) = label.split_once(':').ok_or("invalid building component")?;
            let level = role
                .chars()
                .last()
                .and_then(|c| c.to_digit(10))
                .ok_or("missing component level")? as u8;
            if level > 3 || (j != 0 && level != kit.level) {
                return Err("inconsistent building component level".into());
            }
            kit.level = level;
            let material: Handle<StandardMaterial> = server
                .get_handle(format!("{path}#Material{j}/std"))
                .ok_or("missing kit material")?;
            let paint = &role[..role.len() - 1];
            let material = if level < 2 {
                finishes.shared(paint, material, materials)?
            } else {
                material
            };
            let glyph = sign_letter(name)?;
            let letter = glyph.is_some();
            if letter {
                kit.paints
                    .materials
                    .entry(format!("ink-{paint}"))
                    .or_insert_with(|| material.clone());
            } else if name.starts_with("cloth-") || name.starts_with("trim-") {
                kit.paints.materials.insert(name.to_owned(), material.clone());
            }
            let key = if let Some((glyph, advance)) = glyph {
                if kit.advances.insert(glyph.clone(), advance).is_some() {
                    return Err(format!("duplicate sign glyph {glyph}").into());
                }
                glyph
            } else {
                name.to_owned()
            };
            let mesh = meshes.get(&part.mesh).ok_or("missing building mesh")?;
            if level < 2
                && matches!(
                    name,
                    "plaster"
                        | "slate"
                        | "chalk"
                        | "iron"
                        | "peach"
                        | "tile"
                        | "brick"
                        | "trim"
                        | "boardMist"
                        | "boardSand"
                        | "boardGrey"
                        | "boardPine"
                )
            {
                kit.walls.insert(part.mesh.id(), mesh.clone());
                kit.paints.materials.insert(name.into(), material.clone());
            }
            if level >= 2 {
                kit.shell
                    .register(part.mesh.id(), mesh, material.id(), materials)
                    .map_err(|e| format!("{path} {label}: {e}"))?;
            }
            kit.pieces.entry(key).or_default().push(Piece {
                mesh: part.mesh.clone(),
                group: crate::clusters::enabled()
                    && level == 0
                    && mesh.count_vertices() <= 256
                    && matches!(
                        materials.get(&material).ok_or("missing part finish")?.alpha_mode,
                        AlphaMode::Opaque | AlphaMode::Mask(_)
                    ),
                material,
                tintable: letter || paint == "canvas" || name == "trim",
                queued: false,
                size: mesh.get_aabb().map_or(Vec3::ZERO, |b| Vec3::from(b.half_extents) * 2.),
            });
        }
        if kit.level < 2 {
            kit.paints.prepare(materials)?;
        }
        Ok(kit)
    }

    fn lettering(&self, sign: &layout::Sign, parts: &mut Vec<Part>) -> Result<()> {
        let face = sign_face(sign.seed);
        let mut pen = 0.;
        let mut letters = Vec::new();
        let mut spaces = Vec::new();
        let normalized = icu_normalizer::ComposingNormalizer::new_nfc().normalize(sign.text);
        for c in normalized.graphemes(true) {
            // Bidirectional formatting marks carry no ink and occupy no space.
            let initial = c.chars().next().unwrap();
            if matches!(initial as u32, 0x061c | 0x200e | 0x200f | 0x202a..=0x202e | 0x2066..=0x2069) {
                continue;
            }
            if c.chars().all(char::is_whitespace) {
                spaces.push((letters.len(), pen));
                pen += 0.31;
                continue;
            }
            let mut glyph = format!("{face}/{c}");
            if !self.advances.contains_key(&glyph) {
                glyph = format!("shared/{c}");
            }
            let advance = *self
                .advances
                .get(&glyph)
                .ok_or_else(|| format!("missing sign character {glyph}"))?;
            letters.push((glyph, pen, advance));
            // Extra tracking would break the Bengali headline between syllables.
            pen += advance
                + if (0x0980..=0x09ff).contains(&(initial as u32)) {
                    0.
                } else {
                    0.035
                };
        }
        if letters.is_empty() {
            return Ok(());
        }
        if sign.setting == layout::Setting::Column {
            let step = sign.height / letters.len() as f32;
            let em = sign.width.min(step * 0.9);
            for (i, (key, _, advance)) in letters.into_iter().enumerate() {
                let y = sign.height / 2. - (i as f32 + 0.5) * step;
                parts.push(sign.glyph(key.as_str(), -advance * em * 0.5, y - 0.34 * em, advance * em, em));
            }
            return Ok(());
        }
        let mut lines = vec![(0, letters.len(), 0., pen)];
        let mut em = (sign.width / pen).min(sign.height);
        // Keep long names legible by wrapping at the most balanced word
        // boundary, only where two lines give a larger letter height.
        for (k, left) in spaces {
            if sign.setting == layout::Setting::Arc || k == 0 || k == letters.len() {
                continue;
            }
            let right = letters[k].1;
            let fit = (sign.width / left.max(pen - right)).min(sign.height * 0.49);
            if fit > em * 1.05 {
                lines = vec![(0, k, 0., left), (k, letters.len(), right, pen - right)];
                em = fit;
            }
        }
        let top = (lines.len() - 1) as f32 * 0.52;
        for (line, (start, end, offset, width)) in lines.into_iter().enumerate() {
            for (key, x, advance) in &letters[start..end] {
                parts.push(sign.glyph(
                    key,
                    (x - offset - width / 2.) * em,
                    (top - line as f32 * 1.04 - 0.34) * em,
                    advance * em,
                    em,
                ));
            }
        }
        Ok(())
    }

    pub fn prepare(&mut self, f: &Facade, meshes: &mut Assets<Mesh>) -> Result<Prepared> {
        let layout::Layout {
            parts: mut layout,
            signs,
            mut rooms,
        } = f.layout(self.level);
        for sign in &signs {
            let first = layout.len();
            self.lettering(sign, &mut layout)
                .map_err(|e| format!("{}: {e}", f.key))?;
            let ink = self.paints.lettering(sign).map_err(|e| format!("{}: {e}", f.key))?;
            for glyph in &mut layout[first..] {
                glyph.paint = Some(ink);
            }
        }
        let top = f.volumes.iter().map(|v| v.top).fold(f32::NEG_INFINITY, f32::max);
        let mut draws = Vec::with_capacity(layout.len());
        let mut shadows = Vec::with_capacity(layout.len());
        // The layout can return to an exterior material after every room.
        // Keep one exterior batch open and finish each portal independently.
        let mut recipe = shell::Recipe::default();
        let mut outside = shell::Joined::default();
        let mut room = shell::Joined::default();
        // One Blender piece can contribute several material draws.
        // Translate the disjoint part ranges once, while flattening them.
        let mut current = 0;
        let mut start = 0;
        for (
            index,
            Part {
                key,
                at: transform,
                paint,
            },
        ) in layout.into_iter().enumerate()
        {
            if rooms.get(current).is_some_and(|(s, _)| s.start == index) {
                start = draws.len();
            }
            // A gap between two strips of a roof would let the sun through.
            let roof = matches!(key.as_str(), "roofL" | "roofR");
            for part in self
                .pieces
                .get_mut(&key)
                .ok_or_else(|| format!("missing {key} at level {}", self.level))?
            {
                let mesh = &part.mesh;
                let material = if let Some(color) = paint.filter(|_| part.tintable) {
                    self.paints
                        .materials
                        .get(color)
                        .ok_or_else(|| format!("missing {color} at level {}", self.level))?
                } else {
                    &part.material
                };
                // The sun reaches into a room, but the shadows in there are not worth their price.
                let inside = rooms.get(current).is_some_and(|(s, _)| s.start <= index);
                let shadow = !inside && (roof || casts(part.size * transform.scale));
                // Across the street a part is too small to be drawn on its own.
                // A soffit and a cap can share a triangle. Keep both on the CPU
                // path so queuing the soffit never consumes the cap's source.
                let project = roof && self.level < 2 && self.cap.is_some();
                if self.level == 1 || project || part.group {
                    let source = meshes
                        .get(mesh)
                        .ok_or_else(|| format!("missing mesh for {key} at level {}", self.level))?;
                    let joined = if inside { &mut room } else { &mut outside };
                    let cap = self.cap.as_ref().filter(|_| project && upper_cap(&transform, top));
                    joined.add(
                        &mut recipe,
                        mesh.id(),
                        source,
                        transform,
                        self.walls.contains_key(&mesh.id()),
                        cap.is_some(),
                        cap.unwrap_or(material),
                        shadow,
                    )?;
                    continue;
                }
                let mesh = if let Some(source) = self.walls.get(&mesh.id()) {
                    self.repeats
                        .get_or_add(mesh.id(), source, wall_bucket(transform.scale), meshes)?
                } else {
                    // Keep the original handle for batching. The render world takes
                    // ownership after this first use, so later placements only clone
                    // the handle. The two far levels only draw the joined shell.
                    if self.level < 2 && !part.queued {
                        let mut source = meshes
                            .get_mut(mesh)
                            .ok_or_else(|| format!("missing mesh for {key} at level {}", self.level))?;
                        *source = crate::tile::pack(source.clone());
                        source.asset_usage = RenderAssetUsages::RENDER_WORLD;
                        part.queued = true;
                    }
                    mesh.clone()
                };
                shadows.push(shadow);
                draws.push((mesh, material.clone(), transform));
            }
            if let Some((span, _)) = rooms.get_mut(current)
                && span.end == index + 1
            {
                room.finish(&mut recipe, &mut draws, &mut shadows, meshes);
                *span = start..draws.len();
                current += 1;
            }
        }
        outside.finish(&mut recipe, &mut draws, &mut shadows, meshes);
        debug_assert_eq!(current, rooms.len());
        if self.level >= 2 {
            if !rooms.is_empty() || !signs.is_empty() {
                return Err(format!("{}: unexpected room or sign in distant kit", f.key).into());
            }
            let shell = self.shell.join(&draws, meshes).map_err(|e| format!("{}: {e}", f.key))?;
            draws = vec![shell];
            shadows = vec![true];
        }
        let targets = targets(draws.iter().map(|d| d.0.id()), std::mem::take(&mut recipe.handles))?;
        #[cfg(target_arch = "wasm32")]
        let task = if !targets.is_empty() {
            let bytes = postcard::to_stdvec(&recipe)?;
            let near = self.level == 0;
            Some(bevy::tasks::AsyncComputeTaskPool::get().spawn(crate::work::submit::<shell::Assemble>(bytes, near)))
        } else {
            None
        };
        #[cfg(not(target_arch = "wasm32"))]
        for (handle, mesh) in targets.into_iter().zip(recipe.assemble()?) {
            meshes.insert(handle, mesh)?;
        }
        Ok(Prepared {
            draws,
            shadows,
            rooms,
            #[cfg(target_arch = "wasm32")]
            task,
            #[cfg(target_arch = "wasm32")]
            targets,
        })
    }
}
#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn roof_finish_excludes_soffits_and_lower_volumes() {
        let top = Transform::from_xyz(0., 8., 0.);
        assert!(upper_cap(&top, 8.));
        assert!(!upper_cap(&top, 10.));
        assert!(!upper_cap(
            &top.with_rotation(Quat::from_rotation_z(std::f32::consts::PI)),
            8.
        ));
    }

    #[test]
    fn wall_repeat_tracks_all_three_dimensions_and_shares_similar_spans() {
        let size = Vec3::new(10., 3., 1.3);
        let bucket = wall_bucket(size);
        assert_eq!(bucket, wall_bucket(size + Vec3::X * 0.01));
        let scale = wall_scale(bucket);
        for (normal, expected) in [(Vec3::X, [1.3, 3.]), (Vec3::Y, [10., 1.3]), (Vec3::Z, [10., 3.])] {
            let repeats = face_repeat(scale, normal);
            assert!((repeats / Vec2::from(expected) - Vec2::ONE).abs().max_element() < 0.1);
        }
    }

    #[test]
    fn the_same_visible_wall_keeps_its_handle_through_a_city_of_different_lots() {
        let mut meshes = Assets::<Mesh>::default();
        let mut cache = WallRepeats::default();
        let wall = Mesh::from(Cuboid::default());
        let key = AssetId::<Mesh>::default();
        let first = cache.get_or_add(key, &wall, [0; 3], &mut meshes).unwrap();
        for i in 1..2100 {
            let bucket = [(i % 31) as i8, (i / 31) as i8, 1];
            cache.get_or_add(key, &wall, bucket, &mut meshes).unwrap();
        }
        let again = cache.get_or_add(key, &wall, [0; 3], &mut meshes).unwrap();
        assert_eq!(first.id(), again.id(), "visible instances must keep batching together");
        assert!(cache.cached.len() <= 512, "unused meshes accumulated");
    }

    pub(crate) fn sample() -> serde_json::Value {
        serde_json::json!({
            "key":"w7","block":14, "floors":3,"seed":4,"style":"victorian","finish":"auto","cuteness":0.1,
            "volumes":[{"bottom":-0.25,"top":11,"windows":[0],"sides":[],"outline":[[-5,0],[5,0],[5,12],[-5,12]],"holes":[],"roof":[0,1,2,2,3,0],
            "fronts":[{"edge":0,"depth":1.35,"start":0,"end":10,"grade":[0,0.5,1],"suites":[],"shops":[
                {"end":4.5,"tenant":{"name":"Test","family":"restaurant","stock":["thai","restaurant0"],"seed":4}},
                {"end":10,"tenant":{"name":"Pages","family":"shop","stock":["books","shop1"],"seed":257}}
            ]}]}]
        })
    }

    #[test]
    fn street_level_windows_share_a_floor_on_both_slopes() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        f.volumes[0].fronts[0].shops.clear();
        for grade in [vec![0., 0.5, 1.], vec![1., 0.5, 0.]] {
            f.volumes[0].fronts[0].grade = grade;
            for level in 0..3 {
                let l = f.layout(level);
                let mut windows: Vec<_> = l
                    .parts
                    .iter()
                    .filter(|p| p.key == "pair" && p.at.translation.y < 4.)
                    .collect();
                assert_eq!(windows.len(), 3);
                let first = windows.pop().unwrap();
                assert!(first.at.translation.y > 1.);
                assert!(
                    windows
                        .iter()
                        .all(|p| p.at.translation.y == first.at.translation.y && p.at.scale.y == first.at.scale.y)
                );
            }
        }
    }

    #[test]
    fn street_level_downhill_windows_only_fill_exposed_bays() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.shops.clear();
        front.grade = vec![0., 4.];
        let layout = f.layout(0);
        let lower: Vec<_> = layout
            .parts
            .iter()
            .filter(|p| p.key == "pair" && p.at.translation.y < 4.)
            .collect();
        assert_eq!(lower.len(), 1);
        assert!(lower[0].at.translation.x < -2.5);
    }

    #[test]
    fn street_level_threshold_clears_a_crest_inside_the_door() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.shops.clear();
        front.grade = vec![0., 0., 0., 0., 0., 0.1, 0.3, 0.1, 0., 0., 0.];
        for level in 0..3 {
            let l = f.layout(level);
            let door = l.parts.iter().find(|p| p.key == "portal").unwrap();
            assert!(door.at.translation.y > 0.3);
            let support = l
                .parts
                .iter()
                .find(|p| p.key == "plaster" && (p.at.scale.x - 1.65).abs() < 0.001)
                .unwrap();
            let top = support.at.translation.y + support.at.scale.y;
            assert!(top > 0.3);
            let gap = door.at.translation.y - top;
            if level < 2 {
                assert!((0.005..0.012).contains(&gap));
            } else {
                assert!(gap.abs() < 0.001);
            }
            assert!(l.parts.iter().any(|p| p.key == "chalk"
                && p.at.scale.x == 10.
                && p.at.translation.y > 3.
                && p.at.translation.y < 3.4));
        }
    }

    #[test]
    fn street_level_shop_sign_uses_the_facade_as_its_background() {
        let mut f = single_business("cafe", &["espresso", "cafe1"]);
        f.finish = "slate".into();
        f.volumes[0].top = 13.;
        f.volumes[0].fronts[0].shops[0].tenant.seed = 4;
        for level in 0..2 {
            let l = f.layout(level);
            assert!(
                l.parts
                    .iter()
                    .any(|p| p.key == "slate" && (p.at.translation.z - 0.086).abs() < 0.001)
            );
            assert!(l.signs.iter().any(|s| matches!(s.ink, layout::Ink::Over("slate"))));
        }
    }

    #[test]
    fn only_the_tile_in_view_asks_for_a_shared_building() {
        use crate::structures::{Instance, select};
        use bevy::gltf::GltfMesh;
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), TransformPlugin))
            .init_asset::<Gltf>()
            .init_asset::<GltfMesh>()
            .init_asset::<Mesh>()
            .init_asset::<StandardMaterial>()
            .init_asset::<Image>()
            .init_resource::<crate::look::Programs>()
            .add_systems(Update, select);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        let facade: Facade = serde_json::from_value(sample()).unwrap();
        let levels = [
            (35., "close.glb".to_owned()),
            (95., "near.glb".to_owned()),
            (2000., "street.glb".to_owned()),
        ];
        let pair = [Visibility::Inherited, Visibility::Hidden].map(|visible| {
            let tile = app.world_mut().spawn((visible, Transform::IDENTITY)).id();
            let building = Instance::new(&levels, facade.bounds(), 1.).with_facade(Some(facade.clone()));
            (
                tile,
                app.world_mut()
                    .spawn((building, Transform::IDENTITY, ChildOf(tile)))
                    .id(),
            )
        });
        let waiting = |app: &App| pair.map(|(_, b)| app.world().get::<Instance>(b).unwrap().loading());
        app.update();
        app.update();
        assert_eq!(waiting(&app), [true, false]);
        app.world_mut().entity_mut(pair[0].0).insert(Visibility::Hidden);
        app.world_mut().entity_mut(pair[1].0).insert(Visibility::Inherited);
        app.update();
        assert_eq!(waiting(&app), [false, true]);
        let blocking = |app: &App| pair.map(|(_, b)| app.world().get::<Instance>(b).unwrap().holds_opening());
        assert_eq!(blocking(&app), [false, true]);
        for (distance, holds) in [(75., true), (130., false)] {
            app.world_mut()
                .entity_mut(pair[1].0)
                .insert(Transform::from_xyz(0., 0., distance));
            app.update();
            app.update();
            assert_eq!(waiting(&app), [false, true]);
            assert_eq!(blocking(&app), [false, holds]);
        }
    }

    #[test]
    fn walls_roofs_and_what_stands_out_cast_shadows_and_small_parts_do_not() {
        for (what, size, shadow) in [
            ("wall", [11., 4., 0.06], true),
            ("bay", [2.8, 1.75, 0.66], true),
            ("awning", [4.3, 0.95, 0.71], true),
            ("mirrored bay", [-2.8, 1.75, 0.66], true),
            ("window", [2.5, 1.7, 0.17], false),
            ("cornice strip", [8., 0.19, 0.13], false),
            ("letter", [0.3, 0.4, 0.05], false),
        ] {
            assert_eq!(casts(Vec3::from(size)), shadow, "{what}");
        }
    }

    #[test]
    fn matching_blender_finishes_share_a_material_without_losing_texture_or_culling() {
        let mut materials = Assets::default();
        let mut images = Assets::<Image>::default();
        let paint = StandardMaterial {
            base_color_texture: Some(images.add(Image::default())),
            normal_map_texture: Some(images.add(Image::default())),
            ..default()
        };
        let mut other = paint.clone();
        other.normal_map_texture = Some(images.add(Image::default()));
        let mut back = paint.clone();
        back.cull_mode = None;
        let mut glossy = paint.clone();
        glossy.perceptual_roughness = 0.2;
        let mut finishes = Finishes::default();
        let mut add = |value| {
            let handle = materials.add(value);
            finishes.shared("iron", handle, &materials).unwrap()
        };
        let first = add(paint.clone());
        assert_ne!(add(other), first);
        assert_ne!(add(glossy), first);
        assert_ne!(add(back), first);
        let mut glass = paint.clone();
        glass.alpha_mode = AlphaMode::Blend;
        assert_ne!(add(glass.clone()), add(glass));
        assert_eq!(add(paint), first);
    }

    #[test]
    fn close_parts_upload_once_as_needed_and_keep_their_shared_handles() {
        let mut f = single_business("cafe", &["espresso"]);
        f.volumes[0].fronts[0].shops[0].tenant.name.clear();
        let mut meshes = Assets::<Mesh>::default();
        let mut source = Mesh::from(Cuboid::default());
        source.asset_usage = RenderAssetUsages::MAIN_WORLD;
        let mut kit = Kit {
            _file: default(),
            cap: None,
            level: 0,
            pieces: default(),
            paints: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
            advances: default(),
        };
        let mut piece = || Piece {
            mesh: meshes.add(source.clone()),
            material: default(),
            tintable: false,
            queued: false,
            group: false,
            size: Vec3::ONE,
        };
        for name in f.layout(0).parts.into_iter().map(|p| p.key) {
            kit.pieces.entry(name).or_insert_with(|| vec![piece()]);
        }
        let spare = piece();
        let spare_id = spare.mesh.id();
        kit.pieces.insert("unused".to_owned(), vec![spare]);
        let n = meshes.len();
        let before = kit.prepare(&f, &mut meshes).unwrap();
        let again = kit.prepare(&f, &mut meshes).unwrap();
        assert_eq!(before.draws, again.draws);
        assert_eq!(before.shadows.len(), before.draws.len());
        assert!(before.shadows.contains(&true));
        assert!(!before.rooms.is_empty());
        for (inside, _) in &before.rooms {
            assert!(
                !before.shadows[inside.clone()].contains(&true),
                "a shadow inside a room"
            );
        }
        assert_eq!(meshes.len(), n);
        assert_eq!(meshes.get(spare_id).unwrap().asset_usage, RenderAssetUsages::MAIN_WORLD);
        for (mesh, _, _) in &before.draws {
            let m = meshes.get(mesh).unwrap();
            assert_eq!(m.asset_usage, RenderAssetUsages::RENDER_WORLD);
            assert_eq!(crate::tile::unpacked(m).len(), source.count_vertices());
        }
    }

    #[test]
    fn across_the_street_every_part_is_in_place_in_one_mesh_per_material() {
        let mut f = single_business("cafe", &["espresso"]);
        f.volumes[0].fronts[0].shops[0].tenant.name.clear();
        let mut meshes = Assets::<Mesh>::default();
        let mut materials = Assets::<StandardMaterial>::default();
        let paints = [(); 2].map(|_| materials.add(StandardMaterial::default()));
        let mut source = Mesh::from(Cuboid::default());
        source.asset_usage = RenderAssetUsages::MAIN_WORLD;
        let mut kit = Kit {
            _file: default(),
            cap: None,
            level: 1,
            pieces: default(),
            paints: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
            advances: default(),
        };
        let layout = f.layout(1);
        for (i, part) in layout.parts.iter().enumerate() {
            kit.pieces.entry(part.key.to_string()).or_insert_with(|| {
                vec![Piece {
                    mesh: meshes.add(source.clone()),
                    material: paints[i % 2].clone(),
                    tintable: false,
                    queued: false,
                    group: false,
                    size: Vec3::ONE,
                }]
            });
        }
        let made = kit.prepare(&f, &mut meshes).unwrap();
        assert_eq!(made.rooms.len(), layout.rooms.len());
        assert_eq!(made.shadows.len(), made.draws.len());
        // Outside: two materials, with a shadow and without. In a room there is none.
        assert!(made.draws.len() <= 4 + 2 * made.rooms.len(), "{}", made.draws.len());
        let corners = |parts: &[Part]| -> Vec<Vec3> {
            let one = source.attribute(Mesh::ATTRIBUTE_POSITION).unwrap().as_float3().unwrap();
            parts
                .iter()
                .flat_map(|p| one.iter().map(|v| p.at.transform_point(Vec3::from(*v))))
                .collect()
        };
        let placed = |draws: &[Draw]| -> Vec<Vec3> {
            draws
                .iter()
                .flat_map(|(mesh, _, at)| {
                    assert_eq!(*at, Transform::IDENTITY);
                    crate::tile::unpacked(meshes.get(mesh).unwrap())
                })
                .collect()
        };
        let check = |mut want: Vec<Vec3>, mut have: Vec<Vec3>| {
            assert_eq!(want.len(), have.len());
            while let Some(v) = want.pop() {
                let i = have
                    .iter()
                    .position(|h| h.distance(v) < 0.01)
                    .expect("a corner is missing");
                have.swap_remove(i);
            }
        };
        check(corners(&layout.parts), placed(&made.draws));
        for ((parts, _), (draws, _)) in layout.rooms.iter().zip(&made.rooms) {
            check(
                corners(&layout.parts[parts.clone()]),
                placed(&made.draws[draws.clone()]),
            );
        }
    }

    #[test]
    fn distant_paint_keeps_the_blender_vertices_and_their_colours_in_one_draw() {
        let facade: Facade = serde_json::from_value(sample()).unwrap();
        let mut meshes = Assets::<Mesh>::default();
        let mut materials = Assets::<StandardMaterial>::default();
        for level in [2, 3] {
            let mut kit = Kit {
                _file: default(),
                cap: None,
                level,
                pieces: default(),
                paints: default(),
                walls: default(),
                repeats: default(),
                shell: default(),
                advances: default(),
            };
            let mut source = Mesh::from(Cuboid::default());
            source.remove_attribute(Mesh::ATTRIBUTE_UV_0);
            let count = source.count_vertices();
            source.insert_attribute(Mesh::ATTRIBUTE_COLOR, vec![[0.5, 1., 1., 1.]; count]);
            let model = meshes.add(source);
            let mut expected = Vec::new();
            let mut colours = Vec::new();
            for (i, part) in facade.layout(level).parts.into_iter().enumerate() {
                let pieces = kit.pieces.entry(part.key).or_default();
                if pieces.is_empty() {
                    let material = materials.add(StandardMaterial::from(Color::linear_rgb(
                        1.,
                        if i == 0 { 0.25 } else { 0.75 },
                        0.,
                    )));
                    kit.shell
                        .register(model.id(), meshes.get(&model).unwrap(), material.id(), &mut materials)
                        .unwrap();
                    pieces.push(Piece {
                        mesh: model.clone(),
                        material,
                        tintable: false,
                        queued: false,
                        group: false,
                        size: Vec3::ONE,
                    });
                }
                let color = materials.get(&pieces[0].material).unwrap().base_color.to_linear();
                let Some(VertexAttributeValues::Float32x3(v)) =
                    meshes.get(&model).unwrap().attribute(Mesh::ATTRIBUTE_POSITION)
                else {
                    panic!()
                };
                expected.extend(v.iter().map(|&v| part.at.transform_point(Vec3::from(v))));
                colours.extend(std::iter::repeat_n([0.5, color.green, 0., 1.], count));
            }
            let baked = kit.prepare(&facade, &mut meshes).unwrap();
            assert_eq!(baked.draws.len(), 1);
            assert!(baked.rooms.is_empty());
            let (mesh, paint, placement) = &baked.draws[0];
            assert_eq!(*placement, Transform::IDENTITY);
            assert_eq!(materials.get(paint).unwrap().base_color, Color::WHITE);
            let mesh = meshes.get(mesh).unwrap();
            assert_eq!(mesh.asset_usage, RenderAssetUsages::RENDER_WORLD);
            let vertices = crate::tile::unpacked(mesh);
            assert_eq!(vertices.len(), expected.len());
            assert!(vertices.iter().zip(expected).all(|(v, e)| v.distance(e) < 0.001));
            let Some(VertexAttributeValues::Unorm16x4(values)) = mesh.attribute(Mesh::ATTRIBUTE_COLOR) else {
                panic!()
            };
            assert_eq!(values.len(), colours.len());
            for (value, colour) in values.iter().zip(colours) {
                assert!(
                    (Vec4::from(value.map(|n| n as f32 / 65535.)) - Vec4::from(colour))
                        .abs()
                        .max_element()
                        < 0.00002
                );
            }
        }
    }

    #[test]
    fn side_windows_continue_the_street_rows_above_the_neighbor() {
        let mut value = sample();
        value["floors"] = serde_json::json!(10);
        value["volumes"][0]["top"] = serde_json::json!(33);
        let rows = |sides: serde_json::Value| {
            let mut value = value.clone();
            value["volumes"][0]["sides"] = sides;
            let f: Facade = serde_json::from_value(value).unwrap();
            f.validate().unwrap();
            let mut heights: Vec<_> = f
                .layout(0)
                .parts
                .iter()
                .filter(|p| ["pier1", "pier3"].contains(&p.key.as_ref()) && p.at.translation.x > 4.9)
                .map(|p| p.at.translation.y)
                .collect();
            heights.sort_by(f32::total_cmp);
            heights
        };
        assert!(rows(serde_json::json!([])).is_empty());
        let free = rows(serde_json::json!([{"edge":1,"foot":0}]));
        let above = rows(serde_json::json!([{"edge":1,"foot":14}]));
        assert!(free[0] < 6. && above[0] >= 14. && above[0] < 18., "{free:?} {above:?}");
        assert!(rows(serde_json::json!([{"edge":1,"foot":32}])).is_empty());
    }

    #[test]
    fn collision_and_rendering_follow_the_mapped_passage_and_setback() {
        let mut value = sample();
        let tower = serde_json::json!({
            "outline":[[0,1],[4,1],[4,11],[0,11]],"holes":[],"roof":[0,1,2,2,3,0],
            "fronts":[],"windows":[0],"sides":[],"bottom":11,"top":164
        });
        let mut link = tower.clone();
        link["bottom"] = serde_json::json!(4);
        link["top"] = serde_json::json!(11);
        link["outline"] = serde_json::json!([[-5, 0], [9, 0], [9, 12], [-5, 12]]);
        value["volumes"][0]["top"] = serde_json::json!(4);
        value["volumes"]
            .as_array_mut()
            .expect("wire volumes")
            .extend([link, tower]);
        value["floors"] = serde_json::json!(47);
        let f: Facade = serde_json::from_value(value.clone()).unwrap();
        f.validate().unwrap();
        let [lo, hi] = f.bounds();
        assert_eq!(lo, Vec3::new(-5., -0.25, -12.));
        assert_eq!(hi, Vec3::new(9., 164., 0.));
        let collider = f.collider().unwrap();
        let through = |h| {
            collider.cast_ray(
                Vec3::ZERO,
                Quat::IDENTITY,
                Vec3::new(7., h, 2.),
                Vec3::NEG_Z,
                16.,
                false,
            )
        };
        assert_eq!(through(2.), None);
        assert_eq!(through(8.), Some(2.));
        assert_eq!(through(42.), None);
        assert_eq!(
            collider.cast_ray(Vec3::ZERO, Quat::IDENTITY, Vec3::new(7., 2., -6.), Vec3::Y, 3., false),
            Some(2.)
        );
        for level in 0..4 {
            let layout = f.layout(level);
            assert!(
                layout
                    .parts
                    .iter()
                    .any(|p| p.key == "roofL" && p.at.translation.y == 164.)
            );
            assert!(
                layout
                    .parts
                    .iter()
                    .any(|p| p.key == "roofL" && p.at.translation.y == 4.)
            );
            assert!(layout.parts.iter().all(|p| p.at.scale.min_element() > 0.));
        }
        for (field, bad) in [
            ("top", serde_json::json!(0)),
            ("bottom", serde_json::json!(165)),
            ("windows", serde_json::json!([4])),
            ("sides", serde_json::json!([{"edge":0,"foot":0}])),
            ("sides", serde_json::json!([{"edge":4,"foot":0}])),
            ("sides", serde_json::json!([{"edge":1,"foot":165}])),
        ] {
            let mut broken = value.clone();
            broken["volumes"][2][field] = bad;
            let f: Facade = serde_json::from_value(broken).unwrap();
            assert!(f.validate().is_err());
        }
    }

    #[test]
    fn worker_round_trip_preserves_mixed_signs() {
        let mut input = sample();
        input["volumes"][0]["fronts"][0]["shops"][1]["tenant"]["secondary"] = serde_json::json!("書店");
        let facade: Facade = serde_json::from_value(input).unwrap();
        let encoded = postcard::to_stdvec(&facade).unwrap();
        let decoded: Facade = postcard::from_bytes(&encoded).unwrap();
        assert_eq!(
            serde_json::to_value(decoded).unwrap(),
            serde_json::to_value(facade).unwrap()
        );
    }

    #[test]
    fn list_upper_suites_in_the_directory_and_keep_their_windows_clear() {
        let mut input = sample();
        let front = &mut input["volumes"][0]["fronts"][0];
        front["shops"] = serde_json::json!([]);
        front["suites"] = serde_json::json!([
            {"level":1,"tenant":{"name":"Above","seed":1,"family":"office","stock":["clinic"]}},
            {"level":-1,"tenant":{"name":"Below","seed":2,"family":"shop","stock":["records"]}},
            {"level":null,"tenant":{"name":"Indoor","seed":3,"family":"bakery","stock":["pastries"]}}
        ]);
        let f: Facade = serde_json::from_value(input).unwrap();
        f.validate().unwrap();
        let layout = f.layout(0);
        assert!(layout.parts.iter().any(|part| part.key == "directory"));
        for name in ["Above", "Below", "Indoor"] {
            assert!(
                layout
                    .signs
                    .iter()
                    .any(|s| s.text == name && s.pose.translation.y < 2.5)
            );
        }
        for level in 0..=1 {
            let scene = f.layout(level);
            assert!(!scene.parts.iter().any(|p| p.key == "signRail"));
            assert!(scene.signs.iter().all(|s| s.pose.translation.y < 2.5));
            assert_eq!(
                scene.signs.iter().filter(|s| s.text == "Above").count(),
                usize::from(level == 0)
            );
        }
        assert!(
            layout
                .parts
                .iter()
                .any(|p| p.key == "stock-clinic" && p.at.translation.y > 4.)
        );
        assert!(
            !layout
                .signs
                .iter()
                .any(|s| s.text == "Below" && s.pose.translation.y > 2.5)
        );
        assert!(f.layout(2).signs.is_empty());
        let encoded = postcard::to_stdvec(&f).unwrap();
        let decoded: Facade = postcard::from_bytes(&encoded).unwrap();
        decoded.validate().unwrap();
    }

    #[test]
    fn step_individual_tenants_and_leave_the_upper_architecture_alone() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        // A shallow arcade with an independent doorway for each shop.
        f.volumes[0].outline[2].y = 3.;
        f.volumes[0].outline[3].y = 3.;
        let near = f.layout(0).parts;
        let names = |level| {
            f.layout(level)
                .parts
                .into_iter()
                .map(|part| part.key)
                .collect::<Vec<_>>()
        };
        assert_eq!([0, 256, 512].map(sign_face), ["sans", "slab", "narrow"]);
        for key in ["stock-thai", "stock-books", "baySolo"] {
            assert!(names(0).contains(&key.to_string()), "{key}");
        }
        let doors: Vec<_> = near
            .iter()
            .filter(|part| matches!(part.key.as_str(), "splay2" | "shallow2" | "lightDoor"))
            .collect();
        assert_eq!(doors.len(), 2);
        assert!(doors[0].at.translation.x < 0. && doors[1].at.translation.x > 0.);
        assert!(doors[0].at.translation.y < doors[1].at.translation.y);
        assert!(!names(2).iter().any(|p| p.starts_with("stock-")));
        assert!(names(3).len() < near.len());
        let mut copy = serde_json::to_value(&f).unwrap();
        copy["volumes"][0]["fronts"][0]["shops"] = serde_json::json!([]);
        let apart: Facade = serde_json::from_value(copy).unwrap();
        let bays = |o: &Facade| {
            o.layout(0)
                .parts
                .into_iter()
                .filter(|part| part.key == "baySolo")
                .collect::<Vec<_>>()
        };
        assert_eq!(bays(&f), bays(&apart));
    }

    #[test]
    fn refused_roofs_must_be_detected_in_the_player_too() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        for roof in [vec![0, 1, 2], vec![0, 1, 1, 2, 3, 0], vec![2, 1, 0, 0, 3, 2]] {
            f.volumes[0].roof = roof;
            assert!(f.validate().is_err());
        }
    }

    #[test]
    fn projected_trim_meets_on_the_corner_and_stops_at_plain_walls() {
        let mut value = sample();
        value["volumes"][0]["windows"] = serde_json::json!([0, 3]);
        value["volumes"][0]["fronts"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "edge":3,"start":0.,"end":10.65,"depth":1.35,"shops":[],"suites":[],
                "grade":[0.,0.],"display":[0,0]
            }));
        let f: Facade = serde_json::from_value(value).unwrap();
        f.validate().unwrap();
        for level in 0..3 {
            let layout = f.layout(level);
            let crown: Vec<_> = layout.parts.iter().filter(|p| p.key == "crownLR").collect();
            assert_eq!(crown.len(), 2);
            let depth = [0.652, 0.58, 0.17][level as usize];
            let end = |i: usize, u: f32| crown[i].at.transform_point(Vec3::new(u, 0., depth));
            assert!(end(0, 0.).distance(end(1, 1.)) < 0.001, "open cornice at level {level}");
            assert!((end(0, 1.).x - 5.).abs() < 0.001);
            assert!((end(1, 0.).z + 12.).abs() < 0.001);
        }
    }

    #[test]
    fn flush_display_posts_keep_the_recess_inside_the_shell() {
        let mut input = sample();
        let front = &mut input["volumes"][0]["fronts"][0];
        front["depth"] = serde_json::json!(0.26);
        front["end"] = serde_json::json!(1.12);
        front["shops"] = serde_json::json!([{
            "end":1.12,"tenant":{"name":"Books","family":"shop","stock":["books"],"seed":7}
        }]);
        let f: Facade = serde_json::from_value(input).unwrap();
        f.validate().unwrap();
        let placed = f.layout(0);
        let entry = placed.parts.iter().find(|p| p.key == "lightDoor").unwrap();
        assert!((entry.at.scale.z - 0.26 / 1.35).abs() < 0.0001);
    }

    #[test]
    fn short_fronts_share_a_display_and_keep_one_entrance() {
        let mut value = sample();
        let front = &mut value["volumes"][0]["fronts"][0];
        front["end"] = serde_json::json!(1.42);
        front["depth"] = serde_json::json!(0.48);
        front["shops"] = serde_json::json!([{
          "tenant":{"family":"shop","stock":["books","shop1"],"name":"Pages","seed":1},"end":1.42
        }]);
        let return_front = serde_json::json!({
          "edge":1,"start":0.5,"end":11.5,"depth":1.35,"shops":[],"suites":[],
          "grade":[0.,0.],"display":[0,0]
        });
        value["volumes"][0]["windows"] = serde_json::json!([0, 1]);
        value["volumes"][0]["fronts"].as_array_mut().unwrap().push(return_front);
        let f: Facade = serde_json::from_value(value.clone()).unwrap();
        f.validate().unwrap();
        let placed = f.layout(0);
        let doors = placed
            .parts
            .iter()
            .filter(|p| matches!(p.key.as_str(), "lightDoor" | "splay2" | "shallow2" | "portal"))
            .count();
        assert_eq!(doors, 1);
        assert!(
            placed
                .parts
                .iter()
                .any(|p| p.key == "stock-books" && p.at.translation.x > 4.)
        );
        assert!(placed.parts.iter().all(|p| p.at.scale.min_element() > 0.));
        assert!(placed.signs.iter().any(|s| s.text == "Pages"));
        value["volumes"][0]["fronts"][1]["display"] = serde_json::json!([1, 0]);
        let f: Facade = serde_json::from_value(value).unwrap();
        assert!(f.validate().is_err());
    }

    #[test]
    fn reject_unsafe_or_incomplete_layout_before_drawing() {
        for path in [
            "/floors",
            "/volumes/0/fronts/0/edge",
            "/volumes/0/roof/2",
            "/volumes/0/fronts/0/shops/0/end",
            "/volumes/0/fronts/0/grade",
            "/volumes/0/fronts/0/shops/0/tenant/stock",
            "/volumes/0/outline",
            "/volumes/0/holes",
        ] {
            let mut copy = sample();
            let value = copy.pointer_mut(path).unwrap();
            *value = match path {
                "/floors" => serde_json::json!(0),
                "/volumes/0/holes" => serde_json::json!([1]),
                _ if value.is_array() => serde_json::json!([]),
                _ => serde_json::json!(100),
            };
            let f: Facade = serde_json::from_value(copy).unwrap();
            assert!(f.validate().is_err(), "{path}");
        }
        let f: Facade = serde_json::from_value(sample()).unwrap();
        f.validate().unwrap();
    }

    #[test]
    fn short_panels_share_one_name_along_the_curve() {
        let mut value = sample();
        let v = &mut value["volumes"][0];
        v["outline"] = serde_json::json!([[-3, 0.6], [-1, 0], [1, 0], [3, 0.6], [3, 8], [-3, 8]]);
        v["windows"] = serde_json::json!([0, 1, 2]);
        v["roof"] = serde_json::json!([0, 1, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5]);
        v["fronts"] = serde_json::json!([
            {"edge":0,"depth":0.48,"start":0,"end":2,"grade":[0,0],"display":[1,0],"shops":[],"suites":[]},
            {"edge":1,"depth":0.48,"start":0.08,"end":1.92,"grade":[0,0],"shops":[
                {"end":1.92,"tenant":{"name":"AAAAAAAAAAAA","family":"shop","stock":["books"],"seed":4}}],"suites":[]},
            {"edge":2,"depth":0.48,"start":0.08,"end":2,"grade":[0,0],"display":[1,0],"shops":[],"suites":[]}
        ]);
        let f: Facade = serde_json::from_value(value).unwrap();
        f.validate().unwrap();
        let kit = Kit {
            _file: default(),
            cap: None,
            level: 0,
            pieces: default(),
            paints: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
            advances: [("sans/A".to_owned(), 0.65)].into_iter().collect(),
        };
        for level in 0..=1 {
            let layout = f.layout(level);
            assert_eq!(layout.signs.len(), 1);
            let mut letters = Vec::new();
            kit.lettering(&layout.signs[0], &mut letters).unwrap();
            assert_eq!(letters.len(), 12);
            assert!(letters[0].at.scale.x > 0.48, "unused adjacent panels");
            assert!(letters[0].at.translation.x < -2.);
            assert!(letters[11].at.translation.x > 1.6);
            assert!(letters[0].at.rotation.y < -0.1 && letters[11].at.rotation.y > 0.1);
            assert!(letters[6].at.rotation.y.abs() < 0.001);
        }
    }

    #[test]
    fn missing_glyph_is_reported_by_name_before_drawing_an_incomplete_shop() {
        let f: Facade = serde_json::from_value(sample()).unwrap();
        let mut kit = Kit {
            _file: default(),
            cap: None,
            level: 0,
            pieces: default(),
            paints: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
            advances: default(),
        };
        let mut meshes = Assets::<Mesh>::default();
        let err = kit.prepare(&f, &mut meshes).unwrap_err().to_string();
        assert!(err.contains(&f.key) && err.contains("missing sign character"), "{err}");
    }

    #[test]
    fn a_sign_places_each_joined_grapheme_once_and_keeps_the_original_name() {
        let mut value = sample();
        let name = "কিস্তু\u{200e}";
        value["volumes"][0]["fronts"][0]["shops"][0]["tenant"]["name"] = serde_json::json!(name);
        let f: Facade = serde_json::from_value(value).unwrap();
        let kit = Kit {
            _file: default(),
            cap: None,
            level: 0,
            pieces: default(),
            paints: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
            advances: [("shared/কি".to_owned(), 0.72), ("shared/স্তু".to_owned(), 0.9)]
                .into_iter()
                .collect(),
        };
        let mut letters = Vec::new();
        kit.lettering(&f.layout(0).signs[0], &mut letters).unwrap();
        assert_eq!(letters.len(), 2);
        assert_eq!(letters[0].key, "shared/কি");
        assert_eq!(letters[1].key, "shared/স্তু");
        let spacing = letters[0].at.translation.distance(letters[1].at.translation);
        // The joining headline must touch across adjacent Bengali glyphs.
        assert!((spacing / letters[0].at.scale.x - 0.72).abs() < 0.0001);
        let (key, advance) = sign_letter("cluster-2453.2495-720").unwrap().unwrap();
        assert_eq!(key, letters[0].key);
        assert_eq!(advance, 0.72);
        for label in [
            "cluster-65.66-720",
            "cluster-65-500",
            "lettershared-2453.2495-720",
            "cluster-2453.55296-700",
        ] {
            assert!(sign_letter(label).is_err(), "{label}");
        }
        assert_eq!(f.volumes[0].fronts[0].shops[0].tenant.name, name);
    }

    #[test]
    fn a_sign_can_share_supplemental_letters_without_rewriting_the_mapped_name() {
        let mut value = sample();
        value["volumes"][0]["fronts"][0]["shops"][0]["tenant"]["name"] = serde_json::json!("Cafe\u{301} 店");
        let f: Facade = serde_json::from_value(value.clone()).unwrap();
        let kit = Kit {
            _file: default(),
            cap: None,
            level: 0,
            pieces: default(),
            paints: default(),
            walls: default(),
            repeats: default(),
            shell: default(),
            advances: ["sans/C", "sans/a", "sans/f", "sans/é", "shared/店"]
                .into_iter()
                .map(|k| (k.to_owned(), 0.6))
                .collect(),
        };
        let mut letters = Vec::new();
        kit.lettering(&f.layout(0).signs[0], &mut letters).unwrap();
        assert_eq!(letters.len(), 5);
        assert_eq!(letters[4].key, "shared/店");
        assert_eq!(f.volumes[0].fronts[0].shops[0].tenant.name, "Cafe\u{301} 店");
        // Exercise the shared fascia here. The projecting variant
        // needs a separate copy of the second script on each side.
        value["volumes"][0]["fronts"][0]["shops"][0]["tenant"]["seed"] = serde_json::json!(8);
        value["volumes"][0]["fronts"][0]["shops"][0]["tenant"]["secondary"] = serde_json::json!("書店");
        let f: Facade = serde_json::from_value(value).unwrap();
        assert_eq!(f.layout(1).signs.len(), 3);
        let pair = f.layout(1);
        assert_eq!(pair.signs[0].text, "書店");
        assert_eq!(pair.signs[1].text, f.volumes[0].fronts[0].shops[0].tenant.name);
        assert!(pair.signs[0].pose.translation.y > pair.signs[1].pose.translation.y);
        assert!(f.layout(2).signs.is_empty());
    }

    #[test]
    fn block_paint_stays_related_at_every_visible_level() {
        let mut value = sample();
        value["block"] = serde_json::json!(0);
        let mut f: Facade = serde_json::from_value(value).unwrap();
        for block in 0..6 {
            f.block = block;
            let mut hues = std::collections::HashSet::new();
            for n in 0..27 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = 13 * n;
                let layout = f.layout(n as u8 % 3);
                for paint in layout.parts.iter().filter_map(|p| p.paint) {
                    if paint.starts_with("trim-") {
                        hues.insert(paint);
                    }
                }
            }
            assert_eq!(hues.len(), 3, "block {block}");
            assert!(hues.iter().all(|h| h.starts_with(
                [
                    "trim-ink",
                    "trim-spruce",
                    "trim-earth",
                    "trim-marine",
                    "trim-oxblood",
                    "trim-stone"
                ][block as usize]
            )));
        }
    }

    #[test]
    fn two_scripts_can_use_the_canvas_or_a_projecting_sign_without_changing_the_name() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let v = &mut f.volumes[0];
        v.top = 13.;
        let front = &mut v.fronts[0];
        front.shops.truncate(1);
        front.shops[0].end = 10.;
        front.grade.fill(0.);
        let t = &mut front.shops[0].tenant;
        t.name = "Long Garden Dining House".into();
        t.secondary = Some("小苑茶室".into());
        let (mut blade, mut hood, mut gold) = (false, false, false);
        for seed in 0..72 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            for level in [0, 1] {
                let scene = f.layout(level);
                assert!(scene.signs.iter().any(|s| s.text == "Long Garden Dining House"));
                let copy: Vec<_> = scene.signs.iter().filter(|s| s.text == "小苑茶室").collect();
                assert!(!copy.is_empty());
                if let Some(m) = scene.parts.iter().find(|p| p.key == "lantern") {
                    blade = true;
                    assert!(m.at.translation.y - 0.75 * m.at.scale.y > 2.13);
                    assert_eq!(copy.len(), 2);
                    let primary = scene
                        .signs
                        .iter()
                        .find(|s| s.text == "Long Garden Dining House")
                        .unwrap();
                    assert!(
                        (m.at.translation.x - primary.pose.translation.x).abs() - primary.width / 2. > 0.76,
                        "a blade must clear the other name on approach"
                    );
                    assert!(copy[0].pose.rotation.y * copy[1].pose.rotation.y < 0.);
                    assert!(copy.iter().all(|s| s.height > 2. * s.width));
                }
                if let Some(m) = scene.parts.iter().find(|p| p.key == "tent") {
                    hood = true;
                    assert!(m.at.translation.y - 1.16 > 2.13);
                    assert!(m.paint.unwrap().starts_with("cloth-"));
                    let face = scene.signs.iter().find(|s| s.pose.rotation.x != 0.).unwrap();
                    let normal = face.pose.rotation * Vec3::Z;
                    assert!(normal.z > 0.79, "the print disappears at street level");
                    assert!(normal.y > 0.52, "canvas must slant upwards");
                    assert!(
                        (normal.dot(Vec3::new(0., -0.78, 0.50))).abs() < 0.001,
                        "lettering follows the cloth"
                    );
                    assert!(scene.signs.iter().all(|s| s.pose.translation.z > 0.5));
                }
                if copy[0].pose.translation.z < 0. {
                    gold = true;
                    assert!(
                        scene
                            .parts
                            .iter()
                            .any(|p| matches!(p.key.as_str(), "wide4-2" | "roomGlass"))
                    );
                }
            }
        }
        assert!(blade && hood && gold, "blade {blade} tent {hood} window {gold}");
    }

    #[test]
    fn a_period_tower_keeps_its_stonework_at_a_setback_and_the_glass_house_does_not() {
        let mut input = sample();
        input["floors"] = serde_json::json!(15);
        let mut upper = input["volumes"][0].clone();
        upper["bottom"] = serde_json::json!(11.);
        upper["top"] = serde_json::json!(56.);
        upper["fronts"] = serde_json::json!([]);
        input["volumes"].as_array_mut().unwrap().push(upper);
        for (style, treatment) in [("deco", "fluted"), ("classical", "arcade"), ("modern", "ribbon")] {
            let mut f: Facade = serde_json::from_value(input.clone()).unwrap();
            f.style = style.into();
            f.validate().unwrap();
            for level in [0, 1, 2] {
                let scene = f.layout(level);
                let floors: Vec<_> = scene.parts.iter().filter(|p| p.key.starts_with(treatment)).collect();
                assert!(floors.iter().any(|p| p.at.translation.y >= 11.), "{style} upper");
                assert!(floors.iter().any(|p| p.at.translation.y < 11.), "{style} lower");
                if style != "modern" {
                    assert!(scene.parts.iter().any(|p| p.key == "belt" && p.at.translation.y > 50.));
                    assert!(!scene.parts.iter().any(|p| p.key.starts_with("grid")));
                }
            }
        }
    }

    #[test]
    fn a_long_storefront_has_display_groups_and_a_sign_near_the_door() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let v = &mut f.volumes[0];
        v.outline[1].x = 67.;
        v.outline[2].x = 67.;
        let front = &mut v.fronts[0];
        front.shops.truncate(1);
        front.shops[0].end = 72.;
        front.end = 72.;
        front.grade.fill(0.);
        front.shops[0].tenant.seed = 5;
        for level in [0, 1] {
            let scene = f.layout(level);
            let stock: Vec<_> = scene.parts.iter().filter(|p| p.key.starts_with("stock-")).collect();
            assert!((12..42).contains(&stock.len()), "items {}", stock.len());
            let glass = scene.parts.iter().filter(|p| p.key.ends_with("4-2")).count();
            assert!(glass >= 19);
            let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
            assert!(count("stock-thai") >= 6 && count("stock-restaurant0") >= 4);
            assert!(count("shopPier") >= 4);
            assert!(count("screen") >= 2 && count("screen") < glass / 2);
            assert_eq!(scene.signs.len(), 1);
            assert!(scene.signs[0].pose.translation.x < 7., "sign should mark the entry");
        }
    }

    #[test]
    fn a_dense_arcade_still_gets_individual_signs() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.shops[0].end = 2.85;
        front.grade.fill(0.);
        let mut heights = Vec::new();
        for seed in 0..30 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let scene = f.layout(0);
            let sign = scene.signs.iter().find(|s| s.text == "Test").unwrap();
            assert!(sign.width <= 2.85);
            if !heights
                .iter()
                .any(|h: &f32| (*h - sign.pose.translation.y).abs() < 0.02)
            {
                heights.push(sign.pose.translation.y);
            }
        }
        assert!(heights.len() >= 3, "{heights:?}");
    }

    #[test]
    fn a_block_shares_its_canvas_but_lettering_can_weather_differently() {
        let mut f = single_business("cafe", &["espresso", "cafe1"]);
        f.volumes[0].top = 13.;
        let mut paints = paint::Paints::default();
        let mut materials = Assets::<StandardMaterial>::default();
        for (key, color) in [
            ("ink-chalk", Color::srgb(0.87, 0.86, 0.82)),
            ("ink-iron", Color::srgb(0.13, 0.14, 0.15)),
            ("ink-honey", Color::srgb(0.94, 0.69, 0.26)),
            ("ink-wine", Color::srgb(0.50, 0.17, 0.20)),
            ("cloth-ink", Color::srgb(0.23, 0.24, 0.24)),
            ("cloth-stone", Color::srgb(0.84, 0.79, 0.72)),
        ] {
            paints
                .materials
                .insert(key.into(), materials.add(StandardMaterial::from(color)));
        }
        paints.prepare(&mut materials).unwrap();
        let mut inks = std::collections::HashSet::new();
        f.block = 0;
        for seed in (0..600).step_by(12) {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let scene = f.layout(0);
            let sign = &scene.signs[0];
            let tent = scene.parts.iter().find(|p| p.key == "tent").unwrap();
            assert_eq!(tent.paint, Some("cloth-ink"));
            let ink = paints.lettering(sign).unwrap();
            inks.insert(ink);
            let brightness = |name: &str| {
                materials
                    .get(&paints.materials[name])
                    .unwrap()
                    .base_color
                    .to_linear()
                    .green
            };
            assert!(brightness(ink) > 0.17);
            assert_eq!(paints.lettering(&f.layout(1).signs[0]).unwrap(), ink);
            f.block = 5;
            let pale = f.layout(0);
            let on_pale = paints.lettering(&pale.signs[0]).unwrap();
            assert!(brightness(on_pale) < 0.21);
            let ratio = (brightness("cloth-stone") + 0.05) / (brightness(on_pale) + 0.05);
            assert!(ratio >= 4.25, "faint {on_pale} lettering on pale canvas at {ratio}");
            f.block = 0;
        }
        assert!(inks.len() >= 3, "all canvas lettering uses {inks:?}");
    }

    #[test]
    fn lettering_on_canvas_is_printed_and_does_not_fill_the_whole_fascia() {
        let mut f = single_business("cafe", &["espresso", "cafe1"]);
        f.volumes[0].top = 13.;
        for level in [0, 1] {
            for (seed, key, max_height) in [(0, "tent", 0.54), (2, "valance", 0.25), (4, "trim", 0.56)] {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                let scene = f.layout(level);
                let sign = scene.signs.iter().find(|s| s.text == "Test").unwrap();
                let support = scene.parts.iter().find(|p| p.key == key).unwrap();
                let letter = sign.glyph("sans/T", 0., 0., 0.2, 0.5);
                if key == "trim" {
                    assert_eq!(letter.at.scale.z, 0.5);
                } else {
                    // The shared high-detail glyphs have a 55 mm relief per em.
                    assert!(letter.at.scale.z * 0.055 < 0.001, "raised letters on {key}");
                    let z = if key == "tent" {
                        0.38 + 0.385 * 0.50 / 0.78
                    } else {
                        1.02
                    };
                    let gap = letter.at.translation.z - support.at.translation.z - z;
                    assert!((0.002..0.006).contains(&gap), "{key} clearance {gap}");
                }
                assert!(sign.height <= max_height, "oversized lettering on {key}");
            }
        }
    }

    #[test]
    fn signage_fits_the_shop_and_varies_across_the_street() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.shops.truncate(1);
        front.shops[0].end = 10.;
        front.grade.fill(0.);
        let mut kinds = std::collections::HashSet::new();
        for seed in 0..90 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let scene = f.layout(0);
            let at = |part: &str| scene.parts.iter().find(|p| p.key == part);
            let name = |s: &&layout::Sign| s.text == "Test";
            let first = scene.signs.iter().find(name).unwrap();
            for k in ["valance", "hanging", "decal", "frameBoard"] {
                if at(k).is_some() {
                    kinds.insert(k);
                }
            }
            if let Some(canopy) = at("valance") {
                assert!((first.pose.translation.z - canopy.at.translation.z - 1.02).abs() < 0.02);
                assert!(first.pose.translation.y - 0.22 > 2.12);
            }
            if at("decal").is_some() {
                assert!(at("wide4-2").is_some() || at("roomGlass").is_some());
                assert!(
                    scene
                        .signs
                        .iter()
                        .any(|s| s.pose.translation.z < 0. && s.pose.translation.y < 2.5)
                );
            }
            if at("hanging").is_some() {
                let blades: Vec<_> = scene.signs.iter().filter(|s| s.pose.rotation.y.abs() > 0.65).collect();
                assert_eq!(blades.len(), 2);
                assert!(blades[0].pose.rotation.y * blades[1].pose.rotation.y < 0.);
                assert!(blades.iter().all(|s| s.text == "Test"));
            }
            assert_eq!(scene.signs.len(), f.layout(1).signs.len());
        }
        assert_eq!(kinds.len(), 4);
    }

    #[test]
    fn distant_display_reuses_a_window_bank_and_keeps_the_wall_finish() {
        let f: Facade = serde_json::from_value(sample()).unwrap();
        let far = f.layout(2);
        assert_eq!(far.parts.iter().filter(|p| p.key == "streetBay").count(), 2);
        assert_eq!(
            far.parts
                .iter()
                .filter(|p| p.key == "chalk" && (p.at.translation.z - 0.045).abs() < 0.001)
                .count(),
            2
        );
        assert!(far.parts.iter().all(|p| !matches!(
            p.key.as_str(),
            "lightDoor" | "splay2" | "wood4-2" | "wide4-2" | "steel4-2"
        )));
        assert!(far.signs.is_empty());
        for l in [0, 1, 3] {
            assert!(!f.layout(l).parts.iter().any(|p| p.key == "streetBay"));
        }
    }

    fn single_business(category: &str, goods: &[&str]) -> Facade {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.grade.fill(0.);
        front.shops.truncate(1);
        let shop = &mut front.shops[0];
        shop.end = 10.;
        shop.tenant.family = category.into();
        shop.tenant.stock = goods.iter().map(|s| s.to_string()).collect();
        f.validate().unwrap();
        f
    }

    #[test]
    fn a_window_well_never_shares_its_floor_or_ceiling_with_the_wall() {
        for lobby in [false, true] {
            let mut f = single_business("office", &["office0", "office1"]);
            let v = &mut f.volumes[0];
            if lobby {
                v.fronts[0].shops.clear();
                v.fronts[0].suites = serde_json::from_value(serde_json::json!([{
                    "level":1,"tenant":{"name":"Sky","family":"office","seed":1,"stock":["office0"]}
                }]))
                .unwrap();
            }
            for depth in [1.35, 0.48, 0.26] {
                f.volumes[0].fronts[0].depth = depth;
                f.volumes[0].outline[2].y = 3.;
                f.volumes[0].outline[3].y = 3.;
                f.validate().unwrap();
                for level in [0, 1] {
                    let l = f.layout(level);
                    let mut bays = 0;
                    for p in &l.parts {
                        let height = match p.key.as_str() {
                            "wide4-2" | "wood4-2" | "steel4-2" => 2.59,
                            "shallow2" | "splay2" | "lightDoor" => 3.13,
                            _ => continue,
                        };
                        let x = p.at.translation.x;
                        let floor = p.at.translation.y;
                        let ceiling = floor + p.at.scale.y * height;
                        let mut found = false;
                        for wall in &l.parts {
                            if wall.at.translation.z.abs() > 0.13
                                || wall.at.rotation != p.at.rotation
                                || !matches!(wall.key.as_str(), "trim" | "plaster" | "chalk" | "tile")
                                || !(wall.at.translation.x..wall.at.translation.x + wall.at.scale.x).contains(&x)
                            {
                                continue;
                            }
                            let y = wall.at.translation.y;
                            if y < floor {
                                let clearance = floor - (y + wall.at.scale.y);
                                assert!(
                                    (0.005..0.025).contains(&clearance),
                                    "floor over {} at {clearance}",
                                    wall.key
                                );
                                found = true;
                            } else if y < ceiling + 0.05 {
                                assert!(y - ceiling > 0.005, "ceiling against {}", wall.key);
                            }
                        }
                        assert!(found);
                        bays += 1;
                    }
                    assert!(bays >= 3);
                }
            }
        }
    }

    #[test]
    fn shop_posts_stand_clear_of_the_room_panelling_and_return_wall_caps() {
        // The ends of perpendicular walls and the timber linings of a
        // through room both reach the building line. Project far enough
        // past both, but keep the display frame and its sill in front.
        for depth in [0.26, 1.35] {
            let mut f = single_business("shop", &["shop0", "shop1"]);
            f.volumes[0].fronts[0].depth = depth;
            f.validate().unwrap();
            for level in [0, 1] {
                let l = f.layout(level);
                assert_eq!(l.rooms.len(), 1);
                assert_eq!(l.parts.iter().any(|p| p.key == "roomShell"), depth > 1.);
                let posts: Vec<_> = l
                    .parts
                    .iter()
                    .filter(|p| p.key == "trim" && p.at.scale.y > 2. && p.at.scale.x < 0.25)
                    .collect();
                assert!(posts.len() >= 3);
                for p in posts {
                    let face = p.at.translation.z;
                    assert!((0.006..0.035).contains(&face), "post at {face} m");
                    assert!((face - p.at.scale.z + 0.13).abs() < 0.001, "keep the back of the post");
                }
            }
        }
    }

    #[test]
    fn one_window_can_share_a_deep_floor_with_its_door() {
        for (kind, stock) in [
            ("cafe", &["bubble_tea", "orders"][..]),
            ("cafe", &["juice", "orders", "pickup"]),
            ("restaurant", &["spit", "orders"]),
            ("shop", &["books", "postcards"]),
            ("office", &["desks"]),
            ("bank", &["bank1", "bank0"]),
        ] {
            for width in [3.7, 4.3, 4.8, 5.4] {
                let mut f = single_business(kind, stock);
                let v = &mut f.volumes[0];
                v.outline[1].x = width - 5.;
                v.outline[2].x = width - 5.;
                v.fronts[0].end = width;
                v.fronts[0].shops[0].end = width;
                for seed in 0..5 {
                    f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                    f.validate().unwrap();
                    for level in [0, 1] {
                        let l = f.layout(level);
                        let count = |k: &str| l.parts.iter().filter(|p| p.key == k).count();
                        assert_eq!(count("roomShell"), 1, "{stock:?} {width}");
                        assert_eq!(count("roomDoor"), 1);
                        assert_eq!(count("roomGlass"), 1);
                        let room = &l.parts[l.rooms[0].0.clone()];
                        let shell = room.iter().find(|p| p.key == "roomShell").unwrap().at;
                        let door = l.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
                        for p in room {
                            let dz = p.at.translation.z;
                            let x = p.at.translation.x;
                            assert!((x - shell.translation.x).abs() < 3.5 * shell.scale.x, "{}", p.key);
                            if matches!(p.key.as_str(), "stock-juice" | "roomInfuser" | "stock-bank0") {
                                assert!(dz < -2.);
                            }
                            if matches!(p.key.as_str(), "roomChair" | "roomBentwood" | "roomPerch") {
                                assert!((x - door.translation.x).abs() > 0.825 * door.scale.x + 0.2);
                            }
                        }
                        if stock.contains(&"orders") {
                            assert_eq!(count("stock-orders"), 1);
                        }
                        if stock[0] == "juice" {
                            assert_eq!(count("stock-juice"), 1);
                        }
                        if stock[0] == "bubble_tea" {
                            assert_eq!(count("roomInfuser"), 1);
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn lined_windows_cull_their_contents_together_and_keep_exterior_parts_visible() {
        for (kind, stock) in [
            ("cafe", &["juice", "orders", "pickup"][..]),
            ("shop", &["books", "postcards"]),
            ("office", &["desks"]),
            ("bank", &["bank0", "bank1"]),
            ("bar", &["pumps", "bar1"]),
        ] {
            let mut f = single_business(kind, stock);
            f.volumes[0].outline[2].y = 2.8;
            f.volumes[0].outline[3].y = 2.8;
            for shared in [false, true] {
                if shared {
                    let edge = &mut f.volumes[0].fronts[0];
                    edge.suites.push(Suite {
                        level: Some(0.),
                        tenant: edge.shops.remove(0).tenant,
                    });
                }
                f.validate().unwrap();
                for level in [0, 1] {
                    let l = f.layout(level);
                    assert_eq!(l.rooms.len(), 1, "{kind} shared={shared}");
                    let (span, opening) = &l.rooms[0];
                    assert!(opening.visible(&GlobalTransform::IDENTITY, Vec3::new(1., 1., 4.), None));
                    assert!(!opening.visible(&GlobalTransform::IDENTITY, Vec3::new(1., 1., -4.), None));
                    assert!(!l.parts[span.clone()].is_empty());
                    for (i, p) in l.parts.iter().enumerate() {
                        assert!(!matches!(
                            p.key.as_str(),
                            "stock-juice" | "stock-pumps" | "stock-bank0" | "roomShell"
                        ));
                        if p.key.starts_with("stock-") || p.key.starts_with("back") {
                            assert!(span.contains(&i), "{}", p.key);
                        }
                        if matches!(
                            p.key.as_str(),
                            "wide4-2"
                                | "steel4-2"
                                | "wood4-2"
                                | "lamp"
                                | "lightDoor"
                                | "privacy"
                                | "gate"
                                | "scroll"
                                | "decal"
                                | "tent"
                        ) {
                            assert!(!span.contains(&i), "{}", p.key);
                        }
                    }
                }
                assert!(f.layout(2).rooms.is_empty());
            }
        }
    }

    #[test]
    fn a_single_dessert_window_shows_the_product_with_the_till_next_to_it() {
        for (kind, goods, width) in [
            ("bakery", "bakery0", 3.85),
            ("cafe", "pastries", 4.5),
            ("cafe", "scoops", 5.35),
        ] {
            let mut f = single_business(kind, &[goods, "orders"]);
            let v = &mut f.volumes[0];
            v.outline[2].y = 3.;
            v.outline[3].y = 3.;
            v.outline[1].x = width - 5.;
            v.outline[2].x = width - 5.;
            v.fronts[0].end = width;
            v.fronts[0].shops[0].end = width;
            for seed in 0..5 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                f.validate().unwrap();
                for level in [0, 1] {
                    let view = f.layout(level);
                    assert_eq!(view.rooms.len(), 1);
                    assert!(!view.parts.iter().any(|p| p.key == "roomShell"));
                    let one = |key: &str| {
                        let mut matches = view.parts.iter().filter(|p| p.key == key);
                        let found = matches.next().unwrap_or_else(|| panic!("missing {key}"));
                        assert!(matches.next().is_none(), "duplicate {key}");
                        found.at
                    };
                    let display = one(&format!("stock-{goods}"));
                    let counter = one("stock-orders");
                    let glass = one("wide4-2");
                    let span = glass.scale.x * 2.54;
                    for part in [display, counter] {
                        assert!((part.translation.x - glass.translation.x).abs() + 0.6 * part.scale.x < span / 2.);
                    }
                    assert!(
                        (counter.translation.x - display.translation.x).abs()
                            > 0.6 * (display.scale.x + counter.scale.x)
                    );
                    assert_eq!(counter.translation.y, display.translation.y);
                }
            }
        }
    }

    #[test]
    fn even_older_drink_shops_keep_appliances_off_the_glass() {
        for (kind, prep) in [("juice", "stock-juice"), ("bubble_tea", "roomInfuser")] {
            for depth in [2.6, 10.] {
                let mut f = single_business("cafe", &[kind, "cafe1"]);
                f.volumes[0].outline[2].y = depth;
                f.volumes[0].outline[3].y = depth;
                f.validate().unwrap();
                for level in [0, 1] {
                    let l = f.layout(level);
                    let n = |key: &str| l.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(n("stock-orders"), 1);
                    assert_eq!(n(prep), usize::from(depth > 3.));
                    assert!(
                        !l.parts
                            .iter()
                            .any(|p| (p.key == prep || p.key == format!("stock-{kind}")) && p.at.translation.z > -2.)
                    );
                }
            }
        }
    }

    #[test]
    fn wide_drink_pickup_has_a_short_service_line_and_a_standing_area() {
        let mut f = single_business("cafe", &["juice", "orders", "pickup"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 15.;
        v.outline[2].x = 15.;
        v.fronts[0].end = 20.;
        v.fronts[0].shops[0].end = 20.;
        for seed in 0..7 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            f.validate().unwrap();
            for level in [0, 1] {
                let l = f.layout(level);
                let n = |key: &str| l.parts.iter().filter(|p| p.key == key).count();
                let x = |key: &str| l.parts.iter().find(|p| p.key == key).unwrap().at.translation.x;
                assert!((1.25..2.1).contains(&(x("roomHandoff") - x("stock-orders")).abs()));
                assert_eq!(n("roomCase") + n("roomChair") + n("roomPerch") + n("roomBooth"), 0);
                assert_eq!(n("roomCooler"), 1);
                assert_eq!(n("roomLedge"), 1);
                assert!(n("backHearth") <= 1 && n("backGallery") <= 1);
                assert!((x("roomLedge") - x("roomDoor")).abs() > 2.);
            }
        }
    }

    #[test]
    fn drink_pickup_serves_from_a_single_work_area_behind_the_queue() {
        for (goods, prep) in [("bubble_tea", "roomInfuser"), ("juice", "stock-juice")] {
            let mut f = single_business("cafe", &[goods, "orders", "pickup"]);
            let v = &mut f.volumes[0];
            v.outline[1].x = 2.;
            v.outline[2].x = 2.;
            v.fronts[0].end = 7.;
            v.fronts[0].shops[0].end = 7.;
            for seed in 0..5 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                f.validate().unwrap();
                for level in [0, 1] {
                    let view = f.layout(level);
                    assert_eq!(view.rooms.len(), 1);
                    for key in [prep, "stock-orders", "roomHandoff"] {
                        let mut pieces = view.parts.iter().enumerate().filter(|(_, p)| p.key == key);
                        let (i, piece) = pieces.next().unwrap_or_else(|| panic!("missing {key}"));
                        assert!(view.rooms[0].0.contains(&i));
                        assert!(piece.at.translation.z < -2., "{key} is in the window");
                        assert!(pieces.next().is_none());
                    }
                    let count = |key: &str| view.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(count("roomPerch") + count("roomRound"), 0);
                    if level == 0 {
                        assert!(count("roomColdCup") >= 2);
                    }
                }
            }
        }
    }

    #[test]
    fn a_second_shop_front_opens_into_one_furnished_room_without_a_second_counter() {
        for (family, stock) in [
            ("cafe", &["tea", "cafe1"][..]),
            ("cafe", &["juice", "orders", "pickup"]),
            ("shop", &["books", "postcards"]),
            ("bank", &["bank0", "bank1"]),
        ] {
            let mut f = single_business(family, stock);
            let v = &mut f.volumes[0];
            v.outline[1].x = 14.;
            v.outline[2] = Vec2::new(14., 17.);
            v.outline[3].y = 17.;
            v.fronts[0].end = 19.;
            v.fronts[0].shops[0].end = 19.;
            v.fronts[0].grade = vec![0.32, 0.];
            v.windows.push(1);
            v.fronts.push(Front {
                edge: 1,
                start: 1.36,
                end: 17.,
                depth: 1.35,
                grade: vec![0., 0.29],
                display: Some([0, 0]),
                gallery: None,
                shops: vec![],
                suites: vec![],
            });
            for seed in 0..5 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                f.validate().unwrap();
                for level in [0, 1] {
                    let l = f.layout(level);
                    let count = |key: &str| l.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(count("roomShell"), 2, "{family} seed {seed}");
                    assert_eq!(count("roomDoor"), 1);
                    let (range, _) = l
                        .rooms
                        .iter()
                        .find(|(range, portal)| {
                            portal.frame.back().x > 0.99 && l.parts[range.clone()].iter().any(|p| p.key == "roomShell")
                        })
                        .unwrap();
                    let side = &l.parts[range.clone()];
                    assert!(side.len() > 4);
                    assert!(!side.iter().any(|p| matches!(
                        p.key.as_str(),
                        "stock-orders"
                            | "stock-juice"
                            | "stock-tea"
                            | "stock-reception"
                            | "stock-bank0"
                            | "roomInfuser"
                    )));
                    if stock[0] == "tea" {
                        assert!(side.iter().any(|p| p.key == "roomBentwood"));
                        assert!(side.iter().any(|p| p.key == "roomRound" && p.at.translation.x > 12.));
                        assert!(side.iter().any(|p| p.key == "roomFamily" && p.at.translation.x < 11.));
                        assert_eq!(count("roomInfuser"), 1);
                        assert_eq!(count("stock-cafe1"), 0);
                        assert_eq!(count("roomCaddy") + count("roomBooth") + count("backLunch"), 0);
                        assert!(side.iter().any(|p| p.key == "roomBentwood" && p.at.translation.x < 11.));
                    }
                    if stock[0] == "juice" {
                        assert_eq!(count("stock-juice"), 1);
                        assert_eq!(count("stock-orders"), 1);
                        assert_eq!(count("roomRound") + count("roomChair") + count("roomBentwood"), 0);
                    }
                }
            }
        }
    }

    #[test]
    fn a_deep_counter_reserves_its_floor_even_when_it_reaches_the_opposite_street() {
        let mut f = single_business("cafe", &["espresso", "orders"]);
        let v = &mut f.volumes[0];
        v.windows.push(2);
        v.fronts.push(Front {
            edge: 2,
            start: 1.36,
            end: 8.64,
            depth: 1.35,
            grade: vec![0.; 2],
            display: Some([0, 0]),
            gallery: None,
            shops: vec![],
            suites: vec![],
        });
        for depth in [5.1, 5.54, 5.8, 7., 9.8, 14.] {
            f.volumes[0].outline[2].y = depth;
            f.volumes[0].outline[3].y = depth;
            f.validate().unwrap();
            for level in [0, 1] {
                let layout = f.layout(level);
                let shells = layout
                    .parts
                    .iter()
                    .filter(|p| p.key == "roomShell")
                    .map(|p| p.at.scale.z * 5.8)
                    .collect::<Vec<_>>();
                // A 5.1 m building cannot take a 3.7 m room plus a
                // 1.35 m well and the intervening partition.
                let expected = if depth < 5.2 {
                    0
                } else if depth < 9.6 {
                    1
                } else {
                    2
                };
                assert_eq!(shells.len(), expected, "footprint depth {depth}");
                assert!(shells.iter().sum::<f32>() < depth);
            }
        }
    }

    #[test]
    fn a_corner_entrance_moves_inland_when_its_first_bays_are_occupied() {
        let mut f = single_business("cafe", &["juice", "orders", "pickup"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 17.;
        v.outline[2].x = 17.;
        v.fronts[0].start = 1.36;
        v.fronts[0].end = 22.;
        v.fronts[0].shops[0].end = 22.;
        v.windows.push(3);
        v.fronts.push(Front {
            edge: 3,
            start: 0.,
            end: 10.64,
            depth: 1.35,
            grade: vec![0.; 2],
            display: None,
            gallery: None,
            shops: v.fronts[0].shops.clone(),
            suites: vec![],
        });
        v.fronts[1].shops[0].end = 10.64;
        v.fronts[1].shops[0].tenant.family = "office".into();
        v.fronts[1].shops[0].tenant.stock = vec!["desks".into()];
        for seed in 0..5 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            f.validate().unwrap();
            for level in [0, 1] {
                let l = f.layout(level);
                let mut prep = l.parts.iter().enumerate().filter(|(_, p)| p.key == "stock-juice");
                let (i, p) = prep.next().unwrap();
                assert!(l.rooms.iter().any(|(range, _)| range.contains(&i)));
                assert!(p.at.translation.z < -2.);
                assert!(p.at.translation.x > 0.8);
                assert!(prep.next().is_none());
            }
        }
    }

    #[test]
    fn espresso_equipment_belongs_in_one_work_area_out_of_the_windows() {
        for (family, goods) in [
            ("cafe", &["espresso", "cafe1", "pastries"][..]),
            ("cafe", &["cafe0", "cafe1", "bakery1"]),
            ("cafe", &["espresso", "orders"]),
            ("cafe", &["espresso", "orders", "pickup"]),
            ("restaurant", &["brunch", "espresso", "pastries"]),
            ("restaurant", &["brunch", "orders", "restaurant0"]),
        ] {
            for width in [3.6, 10.0] {
                let mut f = single_business(family, goods);
                let v = &mut f.volumes[0];
                v.outline[1].x = width - 5.;
                v.outline[2].x = width - 5.;
                v.fronts[0].end = width;
                v.fronts[0].shops[0].end = width;
                v.windows.push(1);
                v.fronts.push(Front {
                    edge: 1,
                    // The return can start inside the first metre of a
                    // shallow kiosk or behind a full-depth café room.
                    start: if width < 5. { 0.08 } else { 6.1 },
                    end: 10.,
                    depth: 0.48,
                    grade: vec![0.; 2],
                    display: Some([0, 0]),
                    gallery: None,
                    shops: vec![],
                    suites: vec![],
                });
                f.validate().unwrap();
                for seed in 0..12 {
                    f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                    for level in [0, 1] {
                        let layout = f.layout(level);
                        let keys = |p: &&layout::Part| {
                            matches!(p.key.as_str(), "stock-espresso" | "stock-cafe0" | "roomEspresso")
                        };
                        let machines: Vec<_> = layout.parts.iter().enumerate().filter(|(_, p)| keys(p)).collect();
                        assert!(machines.len() <= 1, "{goods:?} repeats on side panes");
                        for (i, part) in &machines {
                            assert!(layout.rooms.iter().any(|(r, _)| r.contains(i)));
                            assert!(part.at.translation.z < -2.0);
                        }
                        let count = |key: &str| layout.parts.iter().filter(|p| p.key == key).count();
                        if width == 3.6 {
                            assert!(!layout.parts.iter().any(|p| p.key == "roomShell"));
                            assert!(layout.rooms.iter().all(|(span, _)| !span.is_empty()));
                            if goods.contains(&"pickup") {
                                assert!(count("roomHandoff") + count("stock-orders") == 1);
                                assert_eq!(count("roomRound") + count("roomPerch"), 0);
                            } else {
                                assert!(
                                    count("roomRound") + count("roomLedge") > 0,
                                    "no window seating for {goods:?}"
                                );
                            }
                        } else if family == "cafe" {
                            assert_eq!(machines.len(), 1, "the back counter still serves coffee");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn cafe_service_has_one_counter_and_the_aisle_stays_clear() {
        for (stock, equipment) in [
            ("bubble_tea", "roomInfuser"),
            ("juice", "stock-juice"),
            ("pastries", "roomEspresso"),
            ("espresso", "roomEspresso"),
            ("scoops", "roomDip"),
        ] {
            for seated in [false, true] {
                let mut goods = vec![stock, "orders"];
                if !seated {
                    goods.push("pickup");
                }
                let mut f = single_business("cafe", &goods);
                for seed in 0..12 {
                    f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                    for level in [0, 1] {
                        let plan = f.layout(level);
                        let door = plan.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
                        let room = &plan.parts[plan.rooms[0].0.clone()];
                        let count = |k: &str| room.iter().filter(|p| p.key == k).count();
                        assert_eq!(count("stock-orders"), 1);
                        assert_eq!(count("backCafe"), 1);
                        if equipment == "roomDip" {
                            let cases = if seated { 3 } else { 1 };
                            assert_eq!(count("roomDip"), cases);
                            assert_eq!(count("roomCones"), 1);
                            assert_eq!(count("roomCase"), 0);
                        } else {
                            assert_eq!(count(equipment), 1);
                            let cold = matches!(stock, "juice" | "bubble_tea");
                            assert_eq!(count("roomCase"), usize::from(!cold));
                            assert_eq!(count("roomDip"), 0);
                        }
                        assert_eq!(
                            count("roomCooler"),
                            usize::from(matches!(stock, "juice" | "bubble_tea"))
                        );
                        assert_eq!(count("roomRack") + count("roomFamily"), 0);
                        assert_eq!(count("roomLedge") > 0, seated);
                        assert_eq!(count("roomPerch"), 2 * count("roomLedge"));
                        assert_eq!(count("roomHandoff"), usize::from(!seated));
                        for p in room {
                            let at = p.at.translation;
                            match p.key.as_str() {
                                "roomLedge" | "roomPerch" | "roomBentwood" | "roomRound" => {
                                    assert!(seated);
                                    let edge = if p.key == "roomLedge" { 0.84 } else { 0.31 };
                                    assert!((at.x - door.translation.x).abs() > 0.825 * door.scale.x + edge);
                                }
                                "roomInfuser" | "stock-juice" | "roomEspresso" => assert!(at.z < -4.5),
                                "roomDip" | "roomCase" | "roomCooler" | "stock-orders" => assert!(at.z < -2.0),
                                "stock-pickup" | "stock-bubble_tea" | "stock-scoops" => panic!("duplicated display"),
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_corner_obstruction_only_costs_the_affected_windows() {
        let mut f = single_business("cafe", &["scoops", "orders"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 15.;
        v.outline[2].x = 15.;
        v.outline[3].x = 1.;
        let front = &mut v.fronts[0];
        front.end = 20.;
        front.shops[0].end = 20.;
        front.shops[0].tenant.seed = 2; // Door at the clear end
        f.validate().unwrap();
        for level in [0, 1] {
            let view = f.layout(level);
            let count = |key: &str| view.parts.iter().filter(|p| p.key == key).count();
            assert_eq!(view.rooms.len(), 2, "a full room and a shallow window");
            assert_eq!(count("roomShell"), 1);
            assert_eq!(count("roomGlass"), 6);
            assert_eq!(count("wide4-2"), 1);
            assert_eq!(count("roomDip"), 3);
            assert_eq!(count("roomCones"), 1);
            assert_eq!(count("stock-orders"), 1);
            let shell = view.parts.iter().find(|p| p.key == "roomShell").unwrap().at;
            // The only wall on this side moves half a metre inward per metre of depth.
            let left = shell.translation.x - 3.5 * shell.scale.x;
            assert!(left > -5. + 0.5 * 5.8 * shell.scale.z);
            let doorway = view.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
            assert!(doorway.translation.x + doorway.scale.x * 0.825 < left + 7. * shell.scale.x);
        }
        // A door inferred at the obstructed end moves with the room.
        f.volumes[0].fronts[0].shops[0].tenant.seed = 0;
        let moved = f.layout(0);
        let at = |key: &str| moved.parts.iter().find(|p| p.key == key).unwrap().at;
        let room = at("roomShell");
        let door = at("roomDoor");
        assert!(door.translation.x - door.scale.x * 0.825 > room.translation.x - 3.5 * room.scale.x);
        assert_eq!(moved.parts.iter().filter(|p| p.key == "roomGlass").count(), 6);
    }

    #[test]
    fn a_shallow_cafe_has_one_service_point_and_usable_window_bays() {
        for seated in [true, false] {
            let mut stock = vec!["bubble_tea", "orders"];
            if !seated {
                stock.push("pickup");
            }
            let mut f = single_business("cafe", &stock);
            f.volumes[0].outline[2].y = 2.8;
            f.volumes[0].outline[3].y = 2.8;
            for seed in 0..10 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                for level in [0, 1] {
                    let view = f.layout(level);
                    let count = |key: &str| view.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(view.rooms.len(), 1);
                    assert!(!view.parts.iter().any(|p| p.key == "roomShell"));
                    assert_eq!(count("roomInfuser"), 0);
                    assert_eq!(count("stock-orders"), 1);
                    assert_eq!(count("backCafe"), 1);
                    assert_eq!(count("roomRound"), usize::from(seated));
                    assert_eq!(count("roomBentwood"), 2 * usize::from(seated));
                    assert_eq!(count("roomHandoff"), usize::from(!seated));
                }
            }
            // Two windows split by a central door must use opposite bays.
            let v = &mut f.volumes[0];
            v.outline[1].x = 2.;
            v.outline[2].x = 2.;
            v.fronts[0].end = 7.;
            v.fronts[0].shops[0].end = 7.;
            v.fronts[0].shops[0].tenant.seed = 4;
            f.validate().unwrap();
            let view = f.layout(0);
            let unit = |k: &str| view.parts.iter().find(|p| p.key == k).unwrap().at.translation.x;
            let side = if seated { "roomRound" } else { "roomHandoff" };
            assert!((unit("stock-orders") - unit(side)).abs() > 3.);
            f.volumes[0].fronts[0].depth = 0.48;
            assert!(f.layout(0).parts.iter().all(|p| !matches!(
                p.key.as_str(),
                "roomRound" | "roomBentwood" | "roomHandoff" | "pottedFig"
            )));
        }
    }

    #[test]
    fn dipping_cabinets_share_a_guard_and_have_room_for_the_queue() {
        for seed in 0..5 {
            let mut f = single_business("cafe", &["scoops", "orders"]);
            let v = &mut f.volumes[0];
            v.outline[1].x = 13.;
            v.outline[2].x = 13.;
            let front = &mut v.fronts[0];
            front.end = 18.;
            front.shops[0].end = 18.;
            front.shops[0].tenant.seed = seed;
            for level in [0, 1] {
                let view = f.layout(level);
                let room = &view.parts[view.rooms[0].0.clone()];
                let count = |key: &str| room.iter().filter(|p| p.key == key).count();
                assert_eq!(count("roomDip"), 3);
                assert_eq!(count("roomCones"), 1);
                assert_eq!(count("roomPerch"), 2);
                assert_eq!(count("stock-orders"), 1);
                assert_eq!(count("roomRound") + count("roomBentwood") + count("roomCup"), 0);
                let mut prev = room.iter().find(|p| p.key == "stock-orders").unwrap().at.translation;
                prev.z -= 0.506;
                for dip in room.iter().filter(|p| p.key == "roomDip") {
                    let pos = dip.at.translation;
                    assert!(((pos.x - prev.x).abs() - 1.203).abs() < 0.001);
                    assert!((prev.z - pos.z).abs() < 0.001);
                    assert!(pos.z < -2.6 && pos.z > -3.6 && pos.x > -4.2 && pos.x < 12.2);
                    prev = pos;
                }
            }
        }
    }

    #[test]
    fn the_sill_does_not_fill_the_floor_under_a_window_ledge() {
        let f = single_business("cafe", &["bubble_tea", "orders"]);
        let view = f.layout(0);
        let room = &view.parts[view.rooms[0].0.clone()];
        assert!(room.iter().any(|p| p.key == "roomColdCup"));
        assert!(!room.iter().any(|p| p.key == "roomCup"));
        for (i, _) in view.parts.iter().enumerate().filter(|(_, p)| p.key == "roomGlass") {
            let sill = &view.parts[i - 1];
            assert!(sill.at.scale.z < 0.21);
        }
    }

    #[test]
    fn casual_dining_has_a_single_rear_register_and_an_approach_from_the_door() {
        for stock in [&["indian", "orders"][..], &["orders"], &["spit", "orders", "pickup"]] {
            let mut f = single_business("restaurant", stock);
            for seed in 0..13 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                for level in [0, 1] {
                    let plan = f.layout(level);
                    assert_eq!(plan.rooms.len(), 1);
                    let door = plan.parts.iter().find(|p| p.key == "roomDoor").unwrap();
                    let pieces = &plan.parts[plan.rooms[0].0.clone()];
                    let count = |key: &str| pieces.iter().filter(|p| p.key == key).count();
                    assert_eq!(count("stock-orders"), 1);
                    assert_eq!(count("backCafe"), 1);
                    assert_eq!(count("roomMat"), 1);
                    assert_eq!(count("roomCooler") + count("roomCase"), 1);
                    let seated = !stock.contains(&"pickup");
                    assert_eq!(count("roomFamily") > 0, seated);
                    assert_eq!(count("roomCaddy") > 0, seated && level == 0);
                    assert_eq!(count("roomTumbler") > 0, seated && level == 0);
                    for part in pieces {
                        let at = part.at.translation;
                        match part.key.as_str() {
                            "stock-orders" | "roomCooler" | "roomCase" => assert!(at.z < -2.0),
                            "roomChair" | "roomBooth" | "roomFamily" | "roomBentwood" | "roomTable" => {
                                assert!(seated);
                                let dx = (at.x - door.at.translation.x).abs();
                                let half = match part.key.as_str() {
                                    "roomBooth" => 0.77,
                                    "roomFamily" => 0.675,
                                    "roomTable" => 0.405,
                                    _ => 0.275,
                                };
                                assert!(dx >= door.at.scale.x * 0.825 + half, "{} {seed}", part.key);
                            }
                            "roomHost" | "roomService" | "roomPosy" | "roomBottle" | "backDining" => {
                                panic!("unsuitable fixture {}", part.key)
                            }
                            key if key.starts_with("stock-") => panic!("repeated window stock {key}"),
                            _ => (),
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn takeaway_keeps_the_queue_clear_with_a_shelf_and_drinks_in_view() {
        for seed in 0..15 {
            let mut f = single_business("restaurant", &["sandwich", "orders", "pickup"]);
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            for level in [0, 1] {
                let plan = f.layout(level);
                let door = plan.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
                let one = |key: &str| {
                    let mut hits = plan.parts.iter().filter(|p| p.key == key);
                    let part = hits.next().unwrap_or_else(|| panic!("missing {key}"));
                    assert!(hits.next().is_none(), "duplicate {key}");
                    part.at.translation
                };
                let prep = one("roomCase");
                let fridge = one("roomCooler");
                let shelf = one("roomHandoff");
                let rack = one("roomRack");
                assert!((prep.x - fridge.x).abs() > 2.3);
                assert!((prep.x - shelf.x).abs() > 1.5);
                assert!((shelf.x - door.translation.x).abs() >= 0.825 * door.scale.x + 0.74);
                assert!((rack.x - door.translation.x).abs() >= 0.825 * door.scale.x + 0.48);
                assert!((-2.1..-0.6).contains(&rack.z));
                assert!(shelf.z < -1.46);
                assert_eq!(
                    plan.parts.iter().filter(|p| p.key == "roomNotice").count(),
                    usize::from(level == 0)
                );
                assert!(!plan.parts.iter().any(|p| p.key == "roomCurtain"));
            }
        }
    }

    #[test]
    fn shallow_order_windows_share_one_counter_and_keep_the_corner_free() {
        let mut f = single_business("restaurant", &["burgers", "orders", "pickup"]);
        f.volumes[0].fronts[0].depth = 0.48;
        for level in [0, 1] {
            let plan = f.layout(level);
            assert_eq!(plan.rooms.len(), 1);
            assert!(!plan.parts.iter().any(|p| p.key == "roomShell"));
            assert_eq!(plan.parts.iter().filter(|p| p.key == "stock-orders").count(), 1);
            assert!(
                plan.parts
                    .iter()
                    .all(|p| p.key != "stock-pickup" && p.key != "stock-burgers")
            );
        }
    }

    #[test]
    fn cloth_is_cut_at_one_counter_with_aisles_between_fabric_racks() {
        for level in [0, 1] {
            let f = single_business("shop", &["rolls", "bolts", "cutting"]);
            let plan = f.layout(level);
            let where_is = |key: &str| {
                plan.parts
                    .iter()
                    .filter(|p| p.key == key)
                    .map(|p| p.at.translation)
                    .collect::<Vec<_>>()
            };
            let door = where_is("roomDoor")[0];
            let counters = where_is("stock-cutting");
            assert_eq!(counters.len(), 1);
            assert!(counters[0].z < -2.);
            let bolts = where_is("stock-bolts");
            assert!(bolts.iter().any(|p| p.z < -2.));
            assert!(!where_is("stock-rolls").is_empty());
            assert!(where_is("backAtelier").is_empty());
            for p in bolts.iter().chain(&counters) {
                assert!((p.x - door.x).abs() > 1.25, "racks leave the entrance clear");
            }
        }
    }

    #[test]
    fn workstations_belong_behind_a_small_waiting_area_and_product_display() {
        for stock in ["beauty", "salon", "hairdresser0", "nails"] {
            let mut f = single_business("hairdresser", &[stock, "hairdresser1"]);
            for shallow in [false, true] {
                if shallow {
                    f.volumes[0].outline[2].y = 2.1;
                    f.volumes[0].outline[3].y = 2.1;
                }
                for level in [0, 1] {
                    let view = f.layout(level);
                    let positions = |name: &str| {
                        view.parts
                            .iter()
                            .filter(|p| p.key == name)
                            .map(|p| p.at.translation.z)
                            .collect::<Vec<_>>()
                    };
                    assert_eq!(view.rooms.len(), 1);
                    assert_eq!(positions("roomShell").is_empty(), shallow);
                    assert!(positions("stock-beauty").iter().any(|z| *z > -1.51));
                    assert!(positions("roomChair").len() + positions("roomBentwood").len() <= 2);
                    if stock != "beauty" {
                        let chairs = positions(&format!("stock-{stock}"));
                        assert_eq!(chairs.is_empty(), shallow);
                        assert!(chairs.iter().all(|z| *z < -2.));
                    }
                }
            }
        }
    }

    #[test]
    fn a_small_dining_room_has_room_for_a_host_and_a_second_column_of_tables() {
        let mut f = single_business("restaurant", &["banquet", "restaurant0"]);
        let v = &mut f.volumes[0];
        v.outline[0].x = -3.3;
        v.outline[3].x = -3.3;
        v.outline[1].x = 3.3;
        v.outline[2].x = 3.3;
        v.fronts[0].end = 6.6;
        v.fronts[0].shops[0].end = 6.6;
        v.fronts[0].shops[0].tenant.seed = 2;
        f.validate().unwrap();
        for level in [0, 1] {
            let scene = f.layout(level);
            let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
            assert_eq!(count("roomHost"), 1);
            assert_eq!(count("roomRound") + count("roomTable"), 4);
        }
    }

    #[test]
    fn blades_mark_their_own_entry_and_clear_the_shared_wall() {
        let mut f = single_business("hairdresser", &["hairdresser0"]);
        let mut count = 0;
        for seed in (0..u16::MAX).step_by(199) {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let plan = f.layout(0);
            if let Some(blade) = plan.parts.iter().find(|p| p.key == "blade-hairdresser") {
                let door = plan.parts.iter().find(|p| p.key == "roomDoor").unwrap();
                let head = door.at.translation.y + 3.13 * door.at.scale.y;
                assert!(blade.at.translation.y + blade.at.scale.y * 0.36 <= head);
                assert!(blade.at.translation.y - blade.at.scale.y * 0.305 >= 2.1);
                let offset = (blade.at.translation.x - door.at.translation.x).abs();
                assert!(offset > 0.46 && offset < 1.25, "{offset}");
                assert!(blade.at.translation.x.abs() < 4., "the wall spans -5 to 5");
                count += 1;
            }
        }
        assert!(count > 0);
        f.volumes[0].top = 9.;
        for seed in (0..u16::MAX).step_by(199) {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            assert!(!f.layout(0).parts.iter().any(|p| p.key.starts_with("blade-")));
        }
    }

    #[test]
    fn drinks_service_leaves_an_aisle_and_keeps_place_settings_out_of_pubs() {
        for primary in ["bar0", "pumps"] {
            let f = single_business("bar", &[primary, "bar1", "bottles"]);
            for level in [0, 1] {
                let plan = f.layout(level);
                let count = |name: &str| plan.parts.iter().filter(|part| part.key == name).count();
                assert_eq!(count("stock-pumps"), 1);
                assert!(count("roomRound") > 0);
                assert_eq!(count("roomService") + count("roomPosy"), 0);
                assert!(count("roomCurtain") > 0);
                let door = plan.parts.iter().find(|part| part.key == "roomDoor").unwrap();
                for p in plan
                    .parts
                    .iter()
                    .filter(|p| matches!(p.key.as_str(), "stock-pumps" | "stock-bar0" | "stock-bar1"))
                {
                    let delta = door.at.rotation.inverse() * (p.at.translation - door.at.translation);
                    assert!(delta.x.abs() > 1.4, "bar in the entrance {delta:?}");
                }
            }
        }
    }

    #[test]
    fn a_low_lintel_keeps_door_height_and_space_for_the_room_before_signage() {
        let mut f = single_business("bar", &["pumps", "bar1", "bottles"]);
        f.floors = 1;
        f.style = "commercial".into();
        f.volumes[0].top = 3.17;
        let front = &mut f.volumes[0].fronts[0];
        front.grade = vec![0., 0.36, 0.72];
        front.shops[0].tenant.seed = 3;
        f.validate().unwrap();
        for level in [0, 1] {
            let layout = f.layout(level);
            assert_eq!(layout.rooms.len(), 1, "the high door should open onto a full room");
            let door = layout.parts.iter().find(|p| p.key == "roomDoor").unwrap();
            assert!(3.13 * door.at.scale.y >= 2.24);
            assert!(layout.signs.iter().any(|s| s.text == "Test" && s.height > 0.06));
            assert!(
                layout
                    .parts
                    .iter()
                    .filter(|p| p.key == "stock-pumps")
                    .any(|p| p.at.translation.z < -2.)
            );
        }
    }

    #[test]
    fn a_single_resale_window_pairs_two_items_when_they_fit() {
        for (goods, private) in [
            (&["jewels", "guitar", "camera", "phones"][..], true),
            (&["clothing1", "books", "lamps", "sofa"][..], false),
        ] {
            for (width, count) in [(3.6, 1), (5.3, 2)] {
                let mut f = single_business("shop", goods);
                let v = &mut f.volumes[0];
                v.outline[1].x = width - 5.;
                v.outline[2].x = width - 5.;
                v.fronts[0].end = width;
                v.fronts[0].shops[0].end = width;
                v.outline[2].y = 3.5;
                v.outline[3].y = 3.5;
                for seed in 0..12 {
                    f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                    f.validate().unwrap();
                    for level in [0, 1] {
                        let view = f.layout(level);
                        assert_eq!(view.rooms.len(), 1);
                        assert!(!view.parts.iter().any(|p| p.key == "roomShell"));
                        let goods_in_glass: Vec<_> =
                            view.parts.iter().filter(|p| p.key.starts_with("stock-")).collect();
                        assert_eq!(goods_in_glass.len(), count, "{goods:?} at {width}, seed {seed}");
                        for (i, part) in goods_in_glass.iter().enumerate() {
                            assert_eq!(part.key, format!("stock-{}", goods[i]));
                            assert!(part.at.scale.x > 0.7);
                        }
                        if count == 2 {
                            let a = goods_in_glass[0].at;
                            let b = goods_in_glass[1].at;
                            assert!(b.translation.x - a.translation.x > 0.6 * (a.scale.x + b.scale.x));
                        }
                        if private && count == 2 {
                            assert!(view.parts.iter().any(|p| p.key == "backSlats"));
                            assert_eq!(view.parts.iter().any(|p| p.key == "gate"), level == 0);
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_single_resale_window_can_share_a_room_with_the_entrance() {
        let goods = ["jewels", "guitar", "camera", "phones"];
        let mut f = single_business("shop", &goods);
        let v = &mut f.volumes[0];
        v.outline[1].x = 0.3;
        v.outline[2].x = 0.3;
        v.fronts[0].end = 5.3;
        v.fronts[0].shops[0].end = 5.3;
        for seed in 0..12 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            f.validate().unwrap();
            for level in [0, 1] {
                let view = f.layout(level);
                assert_eq!(view.rooms.len(), 1, "seed {seed}");
                let part = |key: &str| view.parts.iter().find(|p| p.key == key).unwrap().at;
                assert_eq!(view.parts.iter().filter(|p| p.key == "roomGlass").count(), 1);
                assert_eq!(view.parts.iter().any(|p| p.key == "gate"), level == 0);
                let entry = part("roomDoor").translation;
                let mat = part("roomMat").translation;
                assert!((mat.x - entry.x).abs() < 0.01);
                assert!(part("stock-checkout").translation.z < -3.);
                for product in ["stock-jewels", "stock-guitar"] {
                    let item = part(product).translation;
                    assert!(item.z > -1.3 && (item.x - entry.x).abs() > 1.52, "{product} at {item}");
                }
                assert_eq!(view.parts.iter().filter(|p| p.key == "stock-guitar").count(), 1);
                assert!(
                    !view.parts.iter().any(|p| p.key == "stock-camera"),
                    "leave an aisle behind the display instead of a portrait tripod and softbox"
                );
            }
            let far = f.layout(2);
            assert!(far.rooms.is_empty() && !far.parts.iter().any(|p| p.key.starts_with("stock-")));
        }
    }

    #[test]
    fn a_long_shop_keeps_an_aisle_and_a_till_even_when_only_part_of_it_fits_a_room() {
        for goods in [
            &["editions", "books", "records"][..],
            &["clothing1", "books", "lamps", "sofa"],
            &["jewels", "guitar", "camera", "phones"],
        ] {
            let mut f = single_business("shop", goods);
            let v = &mut f.volumes[0];
            v.outline[1].x = 22.;
            v.outline[2].x = 22.;
            v.fronts[0].end = 27.;
            v.fronts[0].shops[0].end = 27.;
            v.fronts[0].grade = vec![0., 0.25, 0.50];
            for seed in 0..12 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                f.validate().unwrap();
                for level in [0, 1] {
                    let scene = f.layout(level);
                    let lined = scene
                        .parts
                        .iter()
                        .any(|p| matches!(p.key.as_str(), "wide4-2" | "steel4-2" | "wood4-2"));
                    assert_eq!(scene.rooms.len(), 1 + usize::from(lined), "seed {seed}");
                    assert_eq!(scene.parts.iter().filter(|p| p.key == "roomShell").count(), 1);
                    let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(count("screen"), 0, "no dead windows");
                    assert_eq!(count("stock-checkout"), 1);
                    assert_eq!(count("roomMat"), 1);
                    for key in goods {
                        assert!(count(&format!("stock-{key}")) > 0, "seed {seed} lacks {key}");
                    }
                    let door = scene.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
                    let interior = &scene.parts[scene.rooms[0].0.clone()];
                    for p in interior.iter().filter(|p| p.key.starts_with("stock-")) {
                        let pos = p.at.translation;
                        if p.key == "stock-checkout" {
                            assert!(pos.z < -2. && pos.z >= -4., "standing room behind the till");
                        }
                        if pos.z > -2. {
                            assert!((pos.x - door.translation.x).abs() >= door.scale.x * 0.825 + 0.62);
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn shallow_shop_windows_use_the_full_assortment_and_avoid_a_wall_of_the_same_rack() {
        let mut f = single_business("shop", &["editions", "books", "records"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 15.;
        v.outline[2].x = 15.;
        v.outline[2].y = 3.;
        v.outline[3].y = 3.;
        v.fronts[0].end = 20.;
        v.fronts[0].shops[0].end = 20.;
        f.validate().unwrap();
        for level in [0, 1] {
            let scene = f.layout(level);
            assert_eq!(scene.rooms.len(), 1);
            assert!(!scene.parts.iter().any(|p| p.key == "roomShell"));
            let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
            assert_eq!(count("screen"), 0);
            assert!(count("backShop") > 0 && count("backSlats") > 0);
            let stock: Vec<_> = scene.parts.iter().filter(|p| p.key.starts_with("stock-")).collect();
            assert!(stock.len() >= 6);
            for run in stock.windows(3) {
                assert_ne!(run[0].key, run[1].key);
                assert_ne!(run[0].key, run[2].key);
                assert_ne!(run[1].key, run[2].key);
            }
        }
        let f = single_business("shop", &["accessories", "beauty"]);
        let scene = f.layout(0);
        let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
        assert!(count("roomGlass") >= 2);
        assert_eq!(count("privacy"), count("roomGlass"));
    }

    #[test]
    fn retail_racks_leave_a_clear_strip_in_front_and_a_checkout_at_the_back() {
        for (family, stock) in [
            ("shop", ["books", "paper"]),
            ("bar", ["bottles", "bar1"]),
            ("bakery", ["bakery0", "pastries"]),
        ] {
            let f = single_business(family, &stock);
            for level in [0, 1] {
                let layout = f.layout(level);
                let (span, _) = &layout.rooms[0];
                let contents = &layout.parts[span.clone()];
                let primary = format!("stock-{}", stock[0]);
                assert!(
                    contents
                        .iter()
                        .any(|p| p.key == primary && p.at.translation.z <= -0.76 && p.at.translation.z > -1.2),
                    "street rack {family}"
                );
                if family == "bar" {
                    assert!(
                        contents
                            .iter()
                            .any(|p| p.key == "stock-coldcase" && p.at.translation.z < -2.)
                    );
                    assert!(contents.iter().any(|p| p.key == "stock-checkout"));
                }
            }
        }
    }

    #[test]
    fn glazed_tile_is_an_occasional_low_accent_even_on_a_slope() {
        let mut f = single_business("bar", &["pumps", "bar1", "bottles"]);
        f.cuteness = 0.8;
        let mut tiled = 0;
        for seed in 0..96 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let has_tile = |f: &Facade| f.layout(0).parts.iter().any(|p| p.key == "tile");
            f.volumes[0].fronts[0].grade = vec![0., 0., 0.];
            if has_tile(&f) {
                tiled += 1;
            }
            f.volumes[0].fronts[0].grade = vec![0., 0.5, 1.];
            for level in [0, 1] {
                let layout = f.layout(level);
                for panel in layout.parts.iter().filter(|p| p.key == "tile") {
                    assert!(panel.at.scale.y <= 0.68, "tall blue plinth at {seed}: {:?}", panel.at);
                }
            }
        }
        assert!((1..=24).contains(&tiled), "{tiled} of 96 pub fronts are tiled");
    }

    #[test]
    fn shallow_pub_bays_keep_the_back_bar_off_the_glass() {
        let mut f = single_business("bar", &["pumps", "bar1", "bottles"]);
        f.volumes[0].outline[2].y = 2.1;
        f.volumes[0].outline[3].y = 2.1;
        f.validate().unwrap();
        for level in [0, 1] {
            let layout = f.layout(level);
            assert_eq!(layout.rooms.len(), 1);
            assert!(!layout.parts.iter().any(|p| p.key == "roomShell"));
            assert!(!layout.parts.iter().any(|p| p.key == "backCellar"));
            assert!(layout.parts.iter().any(|p| p.key == "roomCurtain"));
        }
    }

    #[test]
    fn a_cleaners_collection_window_can_wrap_a_short_entry() {
        let mut f = single_business("laundry", &["clothing1", "checkout"]);
        let v = &mut f.volumes[0];
        let door = &mut v.fronts[0];
        door.end = 1.56;
        door.depth = 0.48;
        door.grade = vec![0., 0.];
        door.shops[0].end = door.end;
        v.windows = vec![0, 1];
        v.fronts.push(
            serde_json::from_value(serde_json::json!({
                "edge":1,"start":0.5,"end":4.2,"depth":1.35,"grade":[0.,0.],"shops":[],"suites":[],"display":[0,0]
            }))
            .unwrap(),
        );
        f.validate().unwrap();
        for level in [0, 1] {
            let layout = f.layout(level);
            assert_eq!(layout.parts.iter().filter(|p| p.key == "stock-clothing1").count(), 1);
            assert_eq!(layout.signs.len(), 1);
        }
    }

    #[test]
    fn a_cleaner_has_one_collection_counter_and_finished_orders_behind_it() {
        let f = single_business("laundry", &["clothing1", "checkout"]);
        for level in [0, 1] {
            let layout = f.layout(level);
            let locate = |name: &str| {
                layout
                    .parts
                    .iter()
                    .filter(|p| p.key == name)
                    .map(|p| p.at.translation)
                    .collect::<Vec<_>>()
            };
            let rails = locate("stock-clothing1");
            let desks = locate("stock-checkout");
            assert_eq!(desks.len(), 1);
            assert!(!rails.is_empty() && rails.iter().all(|p| p.z < desks[0].z - 0.65));
            assert!(desks[0].z < -1.1);
            assert!(locate("roomChair").len() <= 2);
            assert!(locate("stock-laundry0").is_empty());
        }
    }

    #[test]
    fn laundromats_keep_machines_inside_and_the_window_clear_on_a_shallow_lot() {
        for level in [0, 1] {
            let mut f = single_business("laundry", &["laundry0", "laundry1"]);
            let layout = f.layout(level);
            let machines = layout
                .parts
                .iter()
                .filter(|p| p.key.starts_with("stock-laundry"))
                .collect::<Vec<_>>();
            assert!(machines.len() >= 2);
            assert!(machines.iter().all(|p| p.at.translation.z < -2.));
            f.volumes[0].fronts[0].depth = 0.48;
            let shallow = f.layout(level);
            assert!(!shallow.parts.iter().any(|p| p.key.starts_with("stock-laundry")));
            assert!(shallow.parts.iter().any(|p| p.key == "privacy"));
        }
    }

    #[test]
    fn a_high_entry_can_serve_a_level_room_on_a_grade() {
        let mut f = single_business("bar", &["pumps", "bar1", "bottles"]);
        let front = &mut f.volumes[0].fronts[0];
        front.grade = vec![0., 0.36, 0.72];
        front.shops[0].tenant.seed = 3;
        for level in [0, 1] {
            let layout = f.layout(level);
            assert_eq!(layout.rooms.len(), 1);
            let at = |name: &str| layout.parts.iter().find(|p| p.key == name).unwrap().at.translation;
            let floor = at("roomShell").y;
            assert!((floor - 0.75).abs() < 0.001);
            assert!((0.0..=0.20).contains(&(floor - at("roomDoor").y)));
            let door = layout.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
            let sill = door.translation.y + 0.016 * door.scale.y;
            assert!((floor + 0.003..floor + 0.020).contains(&sill));
            let panes: Vec<_> = layout.parts.iter().filter(|p| p.key == "roomGlass").collect();
            assert!(panes.len() >= 2);
            assert!(panes.iter().all(|p| (p.at.translation.y - floor - 0.36).abs() < 0.001));
            assert!(at("stock-pumps").z < -2.);
        }
    }

    #[test]
    fn a_low_entry_or_shallow_return_has_seating_at_the_window_and_no_taps() {
        let mut f = single_business("bar", &["pumps", "bar1", "bottles"]);
        let front = &mut f.volumes[0].fronts[0];
        front.grade = vec![0., 0.36, 0.72];
        front.shops[0].tenant.seed = 0;
        for level in [0, 1] {
            let layout = f.layout(level);
            assert_eq!(layout.rooms.len(), 1);
            assert!(
                !layout.parts.iter().any(|p| p.key == "roomShell"),
                "no step up from a low door"
            );
            assert!(layout.parts.iter().any(|p| p.key == "roomRound"));
            assert!(layout.parts.iter().any(|p| p.key == "roomBentwood"));
            assert!(layout.parts.iter().any(|p| p.key == "roomCurtain"));
            assert!(!layout.parts.iter().any(|p| matches!(
                p.key.as_str(),
                "stock-pumps" | "stock-bar0" | "stock-bar1" | "stock-bottles"
            )));
        }
        f.volumes[0].fronts[0].depth = 0.48;
        for level in [0, 1] {
            let layout = f.layout(level);
            assert!(layout.parts.iter().any(|p| p.key == "roomCurtain"));
            assert!(
                !layout
                    .parts
                    .iter()
                    .any(|p| matches!(p.key.as_str(), "stock-pumps" | "roomRound" | "roomBentwood"))
            );
        }
    }

    #[test]
    fn drink_retail_keeps_bottle_shelves_instead_of_installing_a_pub() {
        let f = single_business("bar", &["bottles", "bar1", "grocery1"]);
        for level in [0, 1] {
            let layout = f.layout(level);
            assert!(layout.parts.iter().any(|p| p.key == "stock-bottles"));
            assert!(!layout.parts.iter().any(|p| matches!(
                p.key.as_str(),
                "roomBooth" | "roomTable" | "roomService" | "stock-pumps" | "stock-bar1"
            )));
        }
    }

    #[test]
    fn tour_sales_have_an_open_desk_and_brochures_even_in_shallow_bays() {
        for depth in [2.1, 10.] {
            let mut f = single_business("office", &["booth", "postcards", "listings"]);
            f.volumes[0].outline[2].y = depth;
            f.volumes[0].outline[3].y = depth;
            f.validate().unwrap();
            for level in [0, 1] {
                let plan = f.layout(level);
                let count = |key: &str| plan.parts.iter().filter(|part| part.key == key).count();
                assert_eq!(count("backStage") + count("stock-booth") + count("stock-listings"), 0);
                assert_eq!(count("stock-reception"), 1);
                assert!(count("stock-postcards") >= 1);
                if depth < 3.7 {
                    assert_eq!(count("lightDoor"), 1);
                }
            }
        }
    }

    #[test]
    fn a_tour_office_never_fills_the_entry_with_stock() {
        let mut f = single_business("office", &["booth", "postcards", "listings"]);
        let v = &mut f.volumes[0];
        v.outline[2].y = 2.1;
        v.outline[3].y = 2.1;
        for seed in 0..55 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let layout = f.layout(0);
            assert!(layout.parts.iter().any(|p| p.key == "lightDoor"));
            assert!(
                !layout
                    .parts
                    .iter()
                    .any(|p| matches!(p.key.as_str(), "shallow2" | "splay2"))
            );
        }
    }

    #[test]
    fn coworking_opens_work_bays_beside_the_lobby() {
        let mut f = single_business("office", &["shared", "desks", "plants"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 12.;
        v.outline[2] = Vec2::new(12., 2.1);
        v.outline[3].y = 2.1;
        v.fronts[0].end = 17.;
        v.fronts[0].shops[0].end = 17.;
        f.validate().unwrap();
        for level in [0, 1] {
            let layout = f.layout(level);
            let count = |key: &str| layout.parts.iter().filter(|p| p.key == key).count();
            assert_eq!(count("screen"), 0);
            assert!(count("stock-shared") >= 1);
            assert_eq!(count("stock-reception"), 1);
        }
    }

    #[test]
    fn only_visible_openings_admit_a_dining_room() {
        use bevy::camera::CameraProjection;
        let f = single_business("cafe", &["espresso"]);
        let layout = f.layout(0);
        assert_eq!(layout.rooms.len(), 1);
        let (span, portal) = &layout.rooms[0];
        let contents = &layout.parts[span.clone()];
        assert!(contents.iter().any(|p| p.key == "roomShell"));
        assert!(
            !contents
                .iter()
                .any(|p| matches!(p.key.as_str(), "roomGlass" | "roomDoor"))
        );
        let building =
            GlobalTransform::from(Transform::from_xyz(3., 1., -6.).with_rotation(Quat::from_rotation_y(1.14)));
        let visible = |x: f32, z: f32, look_x: f32| {
            let eye = building.transform_point(Vec3::new(x, 1.6, z));
            let gaze = building.transform_point(Vec3::new(look_x, 1.6, 0.));
            let view = GlobalTransform::from(Transform::from_translation(eye).looking_at(gaze, Vec3::Y));
            let frustum = PerspectiveProjection::default().compute_frustum(&view);
            portal.visible(&building, eye, Some(&frustum))
        };
        assert!(visible(1., 4., 0.));
        assert!(visible(-9., 2., -3.));
        assert!(!visible(-12., 2., -12.));
        assert!(!visible(0., -8., 0.));
        assert!(f.layout(2).rooms.is_empty());
    }

    #[test]
    fn retail_preserves_window_goods_while_services_put_work_behind_a_waiting_area() {
        for (family, goods) in [
            ("shop", ["books", "postcards"]),
            ("bakery", ["bakery0", "pastries"]),
            ("grocery", ["produce", "checkout"]),
            ("clothing", ["shoes", "accessories"]),
            ("pharmacy", ["glasses", "phones"]),
        ] {
            let f = single_business(family, &goods);
            for level in [0, 1] {
                let layout = f.layout(level);
                assert_eq!(layout.rooms.len(), 1, "{family}");
                let (range, _) = &layout.rooms[0];
                let props = &layout.parts[range.clone()];
                let matches = |s: &str| {
                    props
                        .iter()
                        .filter(|p| p.key == format!("stock-{s}"))
                        .map(|p| p.at.translation.z)
                        .collect::<Vec<_>>()
                };
                assert!(
                    matches(goods[0]).iter().any(|&z| z < 0. && z > -1.2),
                    "{family} street display"
                );
                assert!(matches(goods[1]).iter().any(|&z| z < -2.), "{family} interior");
                assert!(
                    !props
                        .iter()
                        .any(|p| matches!(p.key.as_str(), "roomService" | "roomBooth"))
                );
            }
        }
        for (family, work) in [
            ("office", "desks"),
            ("bank", "bank0"),
            ("hairdresser", "salon"),
            ("gym", "gym0"),
            ("laundry", "laundry0"),
        ] {
            let f = single_business(family, &[work]);
            let layout = f.layout(0);
            assert_eq!(layout.rooms.len(), 1, "{work}");
            assert!(
                layout
                    .parts
                    .iter()
                    .any(|p| p.key == format!("stock-{work}") && p.at.translation.z < -2.),
                "{work}"
            );
            assert!(
                !layout
                    .parts
                    .iter()
                    .any(|p| p.key == format!("stock-{work}") && p.at.translation.z > -2.),
                "{work}"
            );
            assert!(layout.parts.iter().any(|p| p.key == "roomChair"), "{work}");
        }
    }

    #[test]
    fn a_room_never_places_its_front_row_in_the_entrance() {
        for family in ["shop", "restaurant", "office"] {
            let mut f = single_business(family, &[if family == "office" { "desks" } else { "books" }]);
            for seed in 0..13 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                let layout = f.layout(0);
                let door = layout.parts.iter().find(|p| p.key == "roomDoor").unwrap();
                for part in layout.parts.iter().filter(|p| {
                    p.at.translation.z > -2.
                        && matches!(
                            p.key.as_str(),
                            "roomChair"
                                | "roomBentwood"
                                | "roomHost"
                                | "stock-books"
                                | "roomTable"
                                | "roomRound"
                                | "pottedSnake"
                        )
                }) {
                    let dx = (part.at.translation.x - door.at.translation.x).abs();
                    let r = match part.key.as_str() {
                        "roomHost" => 0.337,
                        "stock-books" => 0.62,
                        "roomTable" | "roomRound" => 0.408,
                        _ => 0.275,
                    };
                    assert!(
                        dx >= door.at.scale.x * 0.825 + r,
                        "{} at {} from door, seed {seed}",
                        part.key,
                        dx
                    );
                }
            }
        }
    }

    #[test]
    fn a_shared_entry_does_not_clone_the_reception_desk_between_windows() {
        let mut f = single_business("office", &["consult"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 53.;
        v.outline[2].x = 53.;
        v.top = 17.;
        let edge = &mut v.fronts[0];
        edge.end = 58.;
        let tenant = edge.shops.pop().unwrap().tenant;
        edge.suites.push(Suite {
            level: Some(2.),
            tenant,
        });
        edge.grade = vec![0., 3., 6.];
        for level in [0, 1] {
            let layout = f.layout(level);
            let count = |key: &str| layout.parts.iter().filter(|p| p.key == key).count();
            assert_eq!(count("stock-reception"), 1);
            assert!(count("screen") >= 4);
            assert!(count("stock-plants") <= 2);
            // A low-end clerestory occupies the relief below the first
            // continuous storey, with enough headroom above the doorway.
            assert!(layout.parts.iter().any(|p| matches!(p.key.as_str(), "pair" | "trio")
                && p.at.translation.x < 6.
                && (3.2..8.).contains(&p.at.translation.y)));
            assert!(layout.parts.iter().all(|p| p.at.scale.min_element() > 0.));
        }
    }

    #[test]
    fn a_deep_shop_under_multiple_storeys_leaves_an_independent_street_entry() {
        for (family, goods) in [("shop", "books"), ("cafe", "espresso")] {
            let mut f = single_business(family, &[goods]);
            let v = &mut f.volumes[0];
            v.outline[1].x = 13.;
            v.outline[2].x = 13.;
            v.fronts[0].end = 18.;
            v.fronts[0].shops[0].end = 18.;
            f.validate().unwrap();
            for level in [0, 1] {
                let scene = f.layout(level);
                let door = scene
                    .parts
                    .iter()
                    .find(|p| p.key == "lightDoor")
                    .expect("upper units have access");
                assert!((11.6..12.4).contains(&door.at.translation.x));
                assert_eq!(scene.rooms.len(), 1);
                assert_eq!(scene.parts.iter().filter(|p| p.key == "roomDoor").count(), 1);
                let shell = scene.parts.iter().find(|p| p.key == "roomShell").unwrap().at;
                assert!(shell.translation.x + 3.5 * shell.scale.x < door.at.translation.x - door.at.scale.x * 0.825);
                assert_eq!(scene.signs.len(), 1);
                assert!(scene.signs[0].pose.translation.x + scene.signs[0].width / 2. < door.at.translation.x);
            }
            f.floors = 1;
            assert!(!f.layout(0).parts.iter().any(|p| p.key == "lightDoor"));
        }
    }

    #[test]
    fn a_bank_has_one_staff_counter_and_only_an_indoor_machine_faces_the_queue() {
        for (stock, atm) in [
            (&["bank1", "bank0"][..], 1),
            (&["bank1", "reception"], 0),
            (&["bank0", "bank1"], 0),
        ] {
            let mut f = single_business("bank", stock);
            for seed in 0..12 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                for level in [0, 1] {
                    let scene = f.layout(level);
                    let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(scene.rooms.len(), 1);
                    assert_eq!(count("stock-bank0"), atm);
                    assert_eq!(count("stock-reception"), 1);
                    assert_eq!(count("roomMat"), 1);
                    assert!(count("privacy") >= 1);
                    assert!(count("roomChair") <= 4);
                    let desk = scene.parts.iter().find(|p| p.key == "stock-reception").unwrap().at;
                    assert!(desk.translation.z < -2.);
                    let inside = &scene.parts[scene.rooms[0].0.clone()];
                    if atm == 1 {
                        let machine = inside.iter().find(|p| p.key == "stock-bank0").unwrap().at;
                        assert!(machine.translation.z < -2.);
                        assert!((machine.translation.x - desk.translation.x).abs() > 1.8);
                    }
                }
            }
        }
    }

    #[test]
    fn a_currency_exchange_has_one_pass_through_and_no_wall_of_machines() {
        let f = single_business("bank", &["bank1", "booth"]);
        for level in [0, 1] {
            let scene = f.layout(level);
            let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
            assert_eq!(count("stock-booth"), 1);
            assert_eq!(count("stock-bank0") + count("stock-reception"), 0);
            assert!(count("roomChair") <= 2);
        }
    }

    #[test]
    fn a_bank_never_offers_a_cash_machine_behind_a_sealed_window() {
        for stock in [["bank0", "bank1"], ["bank1", "bank0"]] {
            let mut f = single_business("bank", &stock);
            let v = &mut f.volumes[0];
            v.outline[1].x = 15.;
            v.outline[2] = Vec2::new(15., 3.);
            v.outline[3].y = 3.;
            v.fronts[0].end = 20.;
            v.fronts[0].shops[0].end = 20.;
            f.validate().unwrap();
            for level in [0, 1] {
                let scene = f.layout(level);
                assert_eq!(scene.rooms.len(), 1);
                assert!(!scene.parts.iter().any(|p| p.key == "roomShell"));
                let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
                assert_eq!(count("stock-bank0"), 0);
                assert_eq!(count("stock-bank1"), 1);
                assert!(count("privacy") >= 1);
            }
        }
    }

    #[test]
    fn a_clinic_has_one_reception_area_in_view_of_the_entrance() {
        for trade in ["waiting", "clinic", "consult", "vet", "rehab"] {
            let mut f = single_business("office", &[trade, "reception"]);
            let v = &mut f.volumes[0];
            v.outline[1].x = 14.;
            v.outline[2].x = 14.;
            v.fronts[0].end = 19.;
            v.fronts[0].shops[0].end = 19.;
            for seed in 0..6 {
                f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
                for level in [0, 1] {
                    let scene = f.layout(level);
                    let count = |key: &str| scene.parts.iter().filter(|p| p.key == key).count();
                    assert_eq!(scene.rooms.len(), 1);
                    assert_eq!(count("stock-reception") + count("stock-vet"), 1);
                    assert!(count("backGallery") <= 1, "the same print in every pane");
                    assert!(count("roomChair") > 0 && count("roomMat") == 1);
                    assert_eq!(count("privacy"), count("roomGlass"));
                    let door = scene.parts.iter().find(|p| p.key == "roomDoor").unwrap().at;
                    let desk = scene
                        .parts
                        .iter()
                        .find(|p| matches!(p.key.as_str(), "stock-reception" | "stock-vet"))
                        .unwrap()
                        .at;
                    assert!((desk.translation.x - door.translation.x).abs() < 3.2);
                    assert!(
                        (-4.1..-2.2).contains(&desk.translation.z),
                        "space in front of and behind staff"
                    );
                    assert_eq!(
                        scene
                            .parts
                            .iter()
                            .filter(|p| p.key == "privacy" && p.at.scale.y < 0.67)
                            .count(),
                        1
                    );
                    assert!(
                        !scene
                            .parts
                            .iter()
                            .any(|p| matches!(p.key.as_str(), "stock-clinic" | "stock-rehab" | "stock-consult"))
                    );
                }
            }
        }
    }

    #[test]
    fn an_office_has_one_check_in_area_in_a_long_wall() {
        let mut f = single_business("office", &["waiting", "reception", "plants"]);
        let v = &mut f.volumes[0];
        v.outline[1].x = 53.;
        v.outline[2].x = 53.;
        v.fronts[0].shops[0].end = 58.;
        v.fronts[0].end = 58.;
        for level in [0, 1] {
            let layout = f.layout(level);
            let count = |key: &str| layout.parts.iter().filter(|p| p.key == key).count();
            assert!(count("privacy") >= 4);
            assert!(count("stock-waiting") >= 1 && count("stock-waiting") <= 2);
            assert!(count("stock-reception") <= 1);
            assert!(count("screen") >= 4);
        }
    }

    #[test]
    fn furnishings_can_be_repeated_reoriented_and_cleared_for_service() {
        for use_case in ["cafe", "restaurant", "bar"] {
            let f = single_business(use_case, &["supper"]);
            for level in [0, 1] {
                let layout = f.layout(level);
                let keys = |key: &str| layout.parts.iter().filter(|p| p.key == key).count();
                let tables = keys("roomTable") + keys("roomRound");
                let chairs = keys("roomChair") + keys("roomBentwood");
                assert!(tables >= 2 && chairs >= tables);
                assert!(keys("pottedPalm") + keys("pottedFig") > 0);
                assert!(keys("roomPendant") > 0);
                assert_eq!(keys("roomCable"), keys("roomPendant"));
                assert_eq!(keys("roomService") + keys("roomCup") > 0, level == 0);
                assert_eq!(
                    keys("roomBottle"),
                    if level == 0 && use_case == "bar" { tables } else { 0 }
                );
                if level == 0 {
                    for item in layout
                        .parts
                        .iter()
                        .filter(|p| matches!(p.key.as_str(), "roomService" | "roomBottle" | "roomCup" | "roomPosy"))
                    {
                        assert!(layout.parts.iter().any(|table| {
                            let d = item.at.translation - table.at.translation;
                            matches!(table.key.as_str(), "roomTable" | "roomRound")
                                && d.xz().length() <= 0.29
                                && (d.y - 0.758).abs() < 1e-4
                        }));
                    }
                }
            }
        }
        let vet = single_business("office", &["vet", "waiting"]);
        let waiting = vet.layout(0);
        for item in ["roomShell", "privacy", "stock-vet", "roomChair"] {
            assert!(waiting.parts.iter().any(|p| p.key == item), "{item}");
        }
        assert!(
            !waiting
                .parts
                .iter()
                .any(|p| matches!(p.key.as_str(), "roomBottle" | "roomService" | "roomBooth"))
        );
    }

    #[test]
    fn diners_share_one_room_through_all_windows_but_no_other_building() {
        let dining = single_business("restaurant", &["pasta", "restaurant0"]);
        for level in 0..4 {
            let layout = dining.layout(level);
            let count = |name| layout.parts.iter().filter(|p| p.key == name).count();
            assert_eq!(count("roomShell"), usize::from(level < 2));
            if level < 2 {
                assert!(count("roomGlass") >= 2);
                assert!(
                    layout
                        .parts
                        .iter()
                        .any(|p| p.key.starts_with("back") && p.at.translation.z < -3.)
                );
                assert!(count("roomTable") + count("roomRound") >= 2);
                assert_eq!(count("roomDoor"), 1);
                assert_eq!(count("stock-pasta"), 0);
            } else {
                assert!(!layout.parts.iter().any(|p| p.key.starts_with("room")));
            }
        }
        for hazard in 0..4 {
            let mut tight = dining.clone();
            let volume = &mut tight.volumes[0];
            match hazard {
                0 => {
                    volume.holes.push(4);
                    volume
                        .outline
                        .extend([[-1., 2.], [-1., 5.], [2., 5.], [2., 2.]].map(Vec2::from));
                }
                1 => {
                    volume.outline[2].y = 2.1;
                    volume.outline[3].y = 2.1;
                }
                2 => volume.fronts[0].depth = 0.48,
                _ => volume.fronts[0].grade[1] = 1.5,
            }
            assert!(
                !tight.layout(0).parts.iter().any(|p| p.key.starts_with("room")),
                "hazard {hazard}"
            );
        }
    }

    #[test]
    fn private_venues_filter_the_street_view_and_retail_keeps_the_merchandise() {
        for level in [0, 1] {
            let venue = single_business("bar", &["nightlife", "flyers"]);
            let club = venue.layout(level);
            assert!(club.parts.iter().any(|p| p.key == "venueDoor"));
            assert!(club.parts.iter().any(|p| p.key == "venueBay"));
            assert_eq!(club.parts.iter().filter(|p| p.key == "stock-nightlife").count(), 1);
            assert!(!club.parts.iter().any(|p| matches!(
                p.key.as_str(),
                "roomShell" | "menu" | "stock-decks" | "stock-stage" | "stock-bottles"
            )));
            let service = single_business("office", &["waiting", "plants"]);
            assert!(service.layout(level).parts.iter().any(|p| p.key == "privacy"));
            let store = single_business("shop", &["books", "plants"]);
            assert!(store.layout(level).parts.iter().any(|p| p.key == "stock-books"));
            assert!(
                !store
                    .layout(level)
                    .parts
                    .iter()
                    .any(|p| matches!(p.key.as_str(), "privacy" | "venueBay" | "venueDoor"))
            );
        }
    }

    #[test]
    fn a_central_display_is_visible_through_the_single_light() {
        for seed in 0..24 {
            let mut value = sample();
            value["volumes"][0]["fronts"][0]["shops"] = serde_json::json!([{
                "end":10,"tenant":{"name":"Oak","family":"office","stock":["vet","waiting"],"seed":seed}
            }]);
            // Exercise a display well even when some windows on a slope
            // could share a deeper room in a larger building.
            value["volumes"][0]["outline"] = serde_json::json!([[-5, 0], [5, 0], [5, 3], [-5, 3]]);
            let f: Facade = serde_json::from_value(value).unwrap();
            for level in [0, 1] {
                let layout = f.layout(level);
                let mut seen = false;
                for display in layout.parts.iter().filter(|p| p.key == "stock-vet") {
                    let same = |key: &str| {
                        layout
                            .parts
                            .iter()
                            .any(|p| p.key == key && p.at.translation.distance(display.at.translation) < 0.1)
                    };
                    assert!(same("wide4-2"), "a mullion cuts through the display at seed {seed}");
                    assert!(!same("gate"), "a grille hides the display at seed {seed}");
                    seen = true;
                }
                assert!(seen);
            }
        }
    }

    #[test]
    fn display_walls_match_the_trade_and_leave_room_for_hero_pieces() {
        for (trade, stock, wall) in [
            ("clothing", "clothing0", "backAtelier"),
            ("clothing", "shoes", "backAtelier"),
            ("shop", "motors", "backWorkshop"),
            ("shop", "guitar", "backWorkshop"),
            ("shop", "herbal", "backGallery"),
            ("office", "cinema", "backStage"),
            ("office", "rehab", "backStudio"),
            ("office", "waiting", "backStudio"),
            ("office", "archive", "backStudy"),
            ("office", "consult", "backStudy"),
            ("office", "drafts", "backWorkshop"),
            ("bar", "pumps", "backGallery"),
            ("shop", "camera", "backGallery"),
            ("shop", "postcards", "backShop"),
            ("restaurant", "banchan", "backDining"),
            ("grocery", "coldcase", "backShop"),
            ("restaurant", "spit", "backKitchen"),
            ("restaurant", "grill", "backKitchen"),
            ("shop", "books", "backShop"),
        ] {
            let mut value = sample();
            value["volumes"][0]["fronts"][0]["shops"] = serde_json::json!([{
                "end":10,"tenant":{"name":"Small","family":trade,"stock":[stock],"seed":4}
            }]);
            // Exercise a display well even when some windows on a slope
            // could share a deeper room in a larger building.
            value["volumes"][0]["outline"] = serde_json::json!([[-5, 0], [5, 0], [5, 3], [-5, 3]]);
            let f: Facade = serde_json::from_value(value).unwrap();
            for level in [0, 1] {
                let layout = f.layout(level);
                let count = |key: &str| layout.parts.iter().filter(|p| p.key == key).count();
                assert!(count(wall) > 0, "{stock} missing {wall}");
                if wall != "backShop" {
                    assert_eq!(count("backShop"), 0);
                }
                if [
                    "herbal", "motors", "cinema", "rehab", "waiting", "archive", "consult", "drafts", "pumps",
                    "camera", "coldcase", "spit",
                ]
                .contains(&stock)
                {
                    let displays = if stock == "pumps" {
                        assert_eq!(count("stock-pumps"), 0, "no taps in a window");
                        assert_eq!(count("backCellar"), 0, "no back bar against the glass");
                        layout
                            .parts
                            .iter()
                            .filter(|part| {
                                matches!(part.key.as_str(), "roomRound" | "pottedSnake") && part.at.translation.z < 0.
                            })
                            .count()
                    } else {
                        count(&format!("stock-{stock}"))
                    };
                    let windows = count("wide4-2") + count("wood4-2") + count("steel4-2");
                    assert!(windows > 0);
                    assert_eq!(displays, windows, "{stock} must have one focal display per pane");
                    let alternate = match wall {
                        "backStage" => "backDrapes",
                        "backKitchen" => "backHearth",

                        "backShop" => "backShop",
                        _ => "backSlats",
                    };
                    if alternate == wall {
                        assert_eq!(count(wall), windows, "{stock}");
                    } else {
                        assert_eq!(count(wall), windows.div_ceil(2), "{stock} main");
                        assert_eq!(count(alternate), windows / 2, "{stock} alternate");
                    }
                }
            }
            assert!(!f.layout(2).parts.iter().any(|p| p.key.starts_with("back")));
        }
    }

    #[test]
    fn a_supported_gallery_stays_on_its_wall_and_leaves_the_tenant_alone() {
        let mut v = sample();
        v["style"] = serde_json::json!("timber");
        v["floors"] = serde_json::json!(2);
        let floor = &mut v["volumes"][0];
        floor["top"] = serde_json::json!(6.);
        floor["bottom"] = serde_json::json!(0.);
        floor["fronts"][0]["grade"] = serde_json::json!([0., 0., 0.]);
        floor["fronts"][0]["gallery"] = serde_json::json!([2., 9.2]);
        let mut f: Facade = serde_json::from_value(v).unwrap();
        f.validate().unwrap();
        for level in [0, 1, 2, 3] {
            let layout = f.layout(level);
            let pieces = |name: &str| layout.parts.iter().filter(|p| p.key == name).count();
            assert!(layout.parts.iter().any(|p| p.key.starts_with("board")));
            if level < 3 {
                assert_eq!(pieces("timberRail"), 3);
                assert_eq!(pieces("timberEnd"), 2);
                assert!(pieces("timberEave") > 0 && pieces("loftPair") + pieces("loftBlind") > 0);
                for piece in layout.parts.iter().filter(|p| p.key == "timberRail") {
                    let x = piece.at.translation.x + 5.;
                    assert!(x >= 1.999 && x + 2.4 * piece.at.scale.x <= 9.201);
                    assert!(piece.at.translation.y - 0.34 > 2.45);
                }
            } else {
                assert_eq!(
                    pieces("timberRail")
                        + pieces("timberEave")
                        + pieces("loftPair")
                        + pieces("loftBlind")
                        + pieces("loftVent"),
                    0
                );
            }
            if level < 2 {
                assert!(layout.signs.iter().any(|s| s.text == "Pages"));
                assert!(layout.signs.iter().any(|s| s.text == "Test"));
            }
        }
        let mut tall = f.clone();
        tall.volumes[0].top = 12.;
        for level in [0, 1, 2] {
            let layout = tall.layout(level);
            assert!(layout.parts.iter().any(|p| p.key == "loftVent"));
            for part in layout
                .parts
                .iter()
                .filter(|p| p.key == "loftPair" || p.key == "loftBlind")
            {
                assert!(part.at.scale.y * 3.12 <= 3.81);
            }
        }
        let first = &mut f.volumes[0].fronts[0];
        first.shops.truncate(1);
        first.suites.push(Suite {
            level: Some(1.),
            tenant: first.shops[0].tenant.clone(),
        });
        let room = f.layout(0);
        assert!(room.parts.iter().any(|p| p.key == "loftRoom"));
        for bad in [[-1., 6.], [7., 3.], [4., 11.], [2., 2.06], [3., f32::NAN]] {
            f.volumes[0].fronts[0].gallery = Some(bad);
            assert!(f.validate().is_err());
        }
    }

    #[test]
    fn a_short_upper_storey_keeps_its_windows_on_a_moderate_grade() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        f.floors = 2;
        f.style = "commercial".into();
        f.finish = "brick".into();
        f.volumes[0].top = 6.;
        f.volumes[0].fronts[0].grade = vec![0.5, 0.74, 0.68];
        for level in [0, 1, 2] {
            let layout = f.layout(level);
            assert!(layout.parts.iter().any(|p| p.key == "sash"));
            for part in &layout.parts {
                if matches!(part.key.as_str(), "splay2" | "shallow2" | "lightDoor") {
                    assert!(part.at.scale.y * 3.13 > 2.04);
                }
            }
        }
        f.volumes[0].top = 5.;
        assert!(!f.layout(0).parts.iter().any(|p| p.key == "sash"));
    }

    #[test]
    fn repair_bays_and_ticket_marquees_fit_each_tenant_without_changing_the_building() {
        let mut value = sample();
        let front = &mut value["volumes"][0]["fronts"][0];
        front["grade"] = serde_json::json!([0., 0.03, 0.06]);
        front["shops"] = serde_json::json!([{
            "end":10,"tenant":{"name":"West Side","family":"shop","stock":["motors","workbench"],"seed":4}
        }]);
        let f: Facade = serde_json::from_value(value.clone()).unwrap();
        for level in [0, 1] {
            let layout = f.layout(level);
            let bays = layout
                .parts
                .iter()
                .filter(|part| part.key == "garageBay")
                .collect::<Vec<_>>();
            assert!(!bays.is_empty());
            for bay in bays {
                assert!(bay.at.scale.x * 3.4 >= 2.61);
                assert!(bay.at.scale.y * 2.8 >= 2.08);
            }
            assert!(layout.parts.iter().any(|part| part.key == "stock-motors"));
            assert_eq!(layout.signs.len(), 1);
        }
        let mut retail = f.clone();
        retail.volumes[0].fronts[0].shops[0].tenant.stock[1] = "reception".into();
        assert!(!retail.layout(0).parts.iter().any(|part| part.key.starts_with("garage")));
        let mut steep = f.clone();
        steep.volumes[0].fronts[0].grade = vec![0., 0.5, 1.];
        assert!(!steep.layout(0).parts.iter().any(|part| part.key.starts_with("garage")));
        // A local hump in a grade sample can sit between the two ends and midpoint.
        let mut hump = f.clone();
        let front = &mut hump.volumes[0].fronts[0];
        front.grade = vec![0., 0., 0., 0.38, 0., 0., 0., 0.38, 0., 0., 0.];
        assert!(!hump.layout(0).parts.iter().any(|part| part.key.starts_with("garage")));
        let mut theatre = f.clone();
        let t = &mut theatre.volumes[0].fronts[0].shops[0].tenant;
        t.stock = vec!["cinema".into(), "reception".into()];
        t.family = "office".into();
        for level in [0, 1, 2] {
            let scene = theatre.layout(level);
            let marquee = scene
                .parts
                .iter()
                .filter(|part| part.key == "ticketCanopy")
                .collect::<Vec<_>>();
            assert_eq!(marquee.len(), 1);
            assert!(marquee[0].at.translation.y > 2.15);
            assert!(marquee[0].at.scale.x * 4. <= 10.);
            if level < 2 {
                assert_eq!(scene.signs.len(), 1);
                assert_eq!(scene.signs[0].text, "West Side");
                assert!(scene.signs[0].pose.translation.z > 1.);
                assert!(scene.parts.iter().any(|part| part.key == "stock-cinema"));
            } else {
                assert!(scene.signs.is_empty());
            }
        }
        let mut live = theatre.clone();
        live.volumes[0].fronts[0].shops[0].tenant.stock = vec!["playbills".into(), "booth".into()];
        for level in [0, 1, 2] {
            let layout = live.layout(level);
            assert_eq!(layout.parts.iter().filter(|p| p.key == "ticketCanopy").count(), 1);
            assert_eq!(layout.parts.iter().any(|p| p.key == "stock-playbills"), level < 2);
        }
        let mut low = theatre.clone();
        low.floors = 1;
        low.volumes[0].top = 2.57;
        let scene = low.layout(0);
        assert!(!scene.parts.iter().any(|part| part.key == "ticketCanopy"));
        assert_eq!(scene.signs.len(), 1);
    }

    #[test]
    fn a_workshop_uses_its_level_bays_even_if_one_is_next_to_the_door() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.shops.truncate(1);
        let t = &mut front.shops[0].tenant;
        t.family = "shop".into();
        t.stock = vec!["motors".into(), "workbench".into()];
        // One level bay, then a slope under the other half of the building.
        front.grade = vec![0., 0.01, 0.03, 0.32, 0.55];
        front.shops[0].end = 8.;
        for level in [0, 1] {
            let layout = f.layout(level);
            let bays: Vec<_> = layout.parts.iter().filter(|p| p.key.starts_with("garage")).collect();
            assert_eq!(bays.len(), 1);
            assert!(bays[0].at.translation.x < 0.);
            assert_eq!(layout.signs.len(), 1);
        }

        let room = &mut f.volumes[0];
        room.outline[1][0] = 22.;
        room.outline[2][0] = 22.;
        let front = &mut room.fronts[0];
        front.end = 27.;
        front.shops[0].end = 27.;
        front.grade = vec![0., 0., 0.];
        let mut previous = Vec::new();
        for level in [0, 1, 2] {
            let layout = f.layout(level);
            let doors: Vec<_> = layout
                .parts
                .iter()
                .filter(|p| p.key.starts_with("garage"))
                .map(|p| p.key.clone())
                .collect();
            if level == 2 {
                assert!(doors.is_empty());
                continue;
            }
            assert!(doors.iter().any(|k| k == "garageLift"));
            assert!(doors.iter().any(|k| k == "garageRoll"));
            assert!(doors.iter().any(|k| k == "garageBay"));
            assert!(doors.windows(2).all(|pair| pair[0] != pair[1]));
            if level == 1 {
                assert_eq!(previous, doors);
            }
            previous = doors;
        }
    }

    #[test]
    fn adjacent_display_windows_do_not_repeat_a_row_of_identical_pictures() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        let front = &mut f.volumes[0].fronts[0];
        front.shops.truncate(1);
        front.shops[0].end = 10.;
        let t = &mut front.shops[0].tenant;
        t.family = "shop".into();
        t.stock = vec!["herbal".into(), "plants".into()];
        for level in [0, 1] {
            let l = f.layout(level);
            let backs = l
                .parts
                .iter()
                .filter(|p| p.key.starts_with("back"))
                .map(|p| p.key.as_str())
                .collect::<Vec<_>>();
            assert!(
                backs.contains(&"backGallery") && backs.contains(&"backSlats"),
                "{backs:?}"
            );
            assert!(!backs.windows(2).any(|b| b[0] == b[1]), "{backs:?}");
        }
    }

    #[test]
    fn a_wide_shop_repeats_its_specialty_and_varies_supporting_fixtures() {
        let mut value = sample();
        value["volumes"][0]["fronts"][0]["shops"] = serde_json::json!([{
            "end":10,"tenant":{"name":"Soles","family":"clothing","stock":["shoes","clothing1","accessories"],"seed":4}
        }]);
        let f: Facade = serde_json::from_value(value).unwrap();
        let layout = f.layout(0);
        let stock = layout
            .parts
            .iter()
            .filter(|part| part.key.starts_with("stock-"))
            .map(|part| part.key.as_str())
            .collect::<Vec<_>>();
        assert!(stock.iter().filter(|&&k| k == "stock-shoes").count() >= 2, "{stock:?}");
        assert!(stock.contains(&"stock-accessories"));
    }

    #[test]
    fn a_row_of_bay_windows_clears_the_top_of_the_signs() {
        let f: Facade = serde_json::from_value(sample()).unwrap();
        let layout = f.layout(0);
        let bay = layout.parts.iter().find(|part| part.key == "baySolo").unwrap().at;
        let bottom = bay.translation.y - 0.27 * bay.scale.y;
        for s in layout.signs {
            assert!(s.pose.translation.y + s.height * 0.5 < bottom);
        }
    }

    #[test]
    fn high_cuteness_keeps_tenants_distinct_and_lays_out_a_second_display_layer() {
        let mut f: Facade = serde_json::from_value(sample()).unwrap();
        f.cuteness = 1.;
        f.volumes[0].outline[2].y = 3.;
        f.volumes[0].outline[3].y = 3.;
        f.style = "modern".into();
        let mut canopies = std::collections::HashSet::new();
        let mut entrances = std::collections::HashSet::new();
        for seed in 0..140 {
            f.volumes[0].fronts[0].shops[0].tenant.seed = seed;
            let near = f.layout(0);
            let has = |key| near.parts.iter().any(|part| part.key == key);
            assert!(has("backDining") && has("backShop"));
            for key in ["marquee", "stripe3", "hood", "awning"] {
                if has(key) {
                    canopies.insert(key);
                }
            }
            for key in ["shallow2", "splay2", "lightDoor"] {
                if has(key) {
                    entrances.insert(key);
                }
            }
            assert!(has("shadeTrio"));
            assert!(!f.layout(2).parts.iter().any(|part| part.key.starts_with("back")));
        }
        assert_eq!(canopies.len(), 4);
        assert_eq!(entrances.len(), 3);
    }

    #[test]
    fn triangular_roof_parts_cover_the_mapped_area_at_every_level() {
        let f: Facade = serde_json::from_value(sample()).unwrap();
        for level in 0..4 {
            let area: f32 = f
                .layout(level)
                .parts
                .iter()
                .filter(|part| matches!(part.key.as_str(), "roofL" | "roofR"))
                .map(|part| 0.5 * part.at.scale.x * part.at.scale.z)
                .sum();
            assert!((area - 120.).abs() < 0.001, "level {level} covers {area}");
        }
    }
}
