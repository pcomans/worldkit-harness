//! Group compatible static parts within each tile. The desktop web renderer
//! patches changed ranges after upload. Touch has its own paced upload queue.
pub fn enabled() -> bool {
    cfg!(target_arch = "wasm32") && !crate::touch::fingers()
}
mod rebuild;
use crate::stream::{RETRY_S, VICINITY};
use bevy::{
    asset::RenderAssetUsages,
    gltf::{Gltf, GltfLoaderSettings, GltfMesh},
    mesh::{Indices, PrimitiveTopology, VertexAttributeValues},
    platform::collections::HashMap,
    prelude::*,
};
#[derive(Default, Component)]
pub struct TileModels {
    models: Vec<Model>,
    cells: Vec<Cell>,
    index: HashMap<IVec2, usize>,
    pub loading: bool,
    pub late: bool,
}
struct Model {
    levels: Vec<(f32, String)>,
    bounds: [Vec3; 2],
}
struct Placement {
    model: usize,
    at: Transform,
    inv: bevy::math::Affine3A,
    raw: Vec<Entity>,
    shown: Option<usize>,
}
#[derive(Default)]
struct Cell {
    places: Vec<Placement>,
    draws: HashMap<usize, Resident>,
    dirty: Vec<usize>,
    last: Vec3,
    safe: f32,
}
impl TileModels {
    pub fn is_empty(&self) -> bool {
        self.cells.is_empty()
    }
    pub fn add(&mut self, levels: &[(f32, String)], bounds: [Vec3; 2], at: Transform, farther: f32) {
        let model = self
            .models
            .iter()
            .position(|m| {
                m.levels[0].1 == levels[0].1
                    && m.bounds == bounds
                    && m.levels.len() == levels.len()
                    && m.levels
                        .iter()
                        .zip(levels)
                        .all(|(a, b)| a.1 == b.1 && a.0 == b.0 * farther)
            })
            .unwrap_or_else(|| {
                self.models.push(Model {
                    levels: levels.iter().map(|(d, p)| (d * farther, p.clone())).collect(),
                    bounds,
                });
                self.models.len() - 1
            });
        let grid = (at.translation.xz() / 96.).floor().as_ivec2();
        let i = *self.index.entry(grid).or_insert_with(|| {
            self.cells.push(default());
            self.cells.len() - 1
        });
        self.cells[i].places.push(Placement {
            model,
            at,
            inv: at.compute_affine().inverse(),
            raw: vec![],
            shown: None,
        });
        self.loading = true;
    }
}
const WIDTH: usize = 64;
#[derive(Default)]
struct Slots(std::collections::HashMap<[u32; 2], usize>);
impl Slots {
    fn find(&mut self, pair: [f32; 2]) -> Option<[f32; 2]> {
        let next = self.0.len();
        let index = match self.0.entry(pair.map(f32::to_bits)) {
            std::collections::hash_map::Entry::Occupied(e) => *e.get(),
            std::collections::hash_map::Entry::Vacant(e) if next < WIDTH * WIDTH => *e.insert(next),
            _ => return None,
        };
        Some([index % WIDTH, index / WIDTH].map(|i| (i as f32 + 0.5) / WIDTH as f32))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coordinates_are_stable_for_new_finishes() {
        let mut slots = Slots::default();
        let pair = [0.712345, 0.11234];
        let uv = slots.find(pair).unwrap();
        for i in 1..WIDTH * WIDTH {
            let other = slots.find([i as f32 / (WIDTH * WIDTH) as f32, 0.25]).unwrap();
            assert_eq!(
                other,
                [
                    ((i % WIDTH) as f32 + 0.5) / WIDTH as f32,
                    ((i / WIDTH) as f32 + 0.5) / WIDTH as f32
                ]
            );
        }
        assert!(slots.find([1., 1.]).is_none());
        assert_eq!(slots.find(pair), Some(uv));
    }
}

struct Shape {
    uv: [f32; 2],
    positions: Vec<Vec3>,
    normals: Vec<Vec3>,
    indices: Vec<u32>,
    paint: usize,
    color: [f32; 4],
}
struct File {
    handle: Handle<Gltf>,
    raw: Vec<crate::facade::Draw>,
    parts: Vec<Shape>,
    failed: Option<f32>,
}
#[derive(Default)]
pub struct Catalog {
    slots: Slots,
    atlas: Option<Handle<Image>>,
    files: HashMap<String, File>,
    materials: Vec<(String, Handle<StandardMaterial>)>,
}
#[test]
fn grouped_files_live_until_the_last_tile_leaves() {
    let mut cache = Catalog::default();
    let mut first = TileModels::default();
    let mut second = TileModels::default();
    for name in ["shared", "first", "second"] {
        cache.files.insert(
            name.into(),
            File {
                handle: default(),
                raw: vec![],
                parts: vec![],
                failed: None,
            },
        );
    }
    for (tile, name) in [(&mut first, "first"), (&mut second, "second")] {
        tile.add(
            &[(10., name.into()), (50., "shared".into())],
            default(),
            Transform::IDENTITY,
            1.,
        );
    }
    cache.retain_tiles([&first, &second]);
    assert_eq!(cache.files.len(), 3);
    cache.retain_tiles([&second]);
    assert_eq!(cache.files.len(), 2);
    assert!(cache.files.contains_key("shared") && cache.files.contains_key("second"));
    cache.retain_tiles([]);
    assert!(cache.files.is_empty());
}

impl Catalog {
    fn retain_tiles<'a>(&mut self, tiles: impl IntoIterator<Item = &'a TileModels>) {
        let paths: bevy::platform::collections::HashSet<&str> = tiles
            .into_iter()
            .flat_map(|tile| &tile.models)
            .flat_map(|model| model.levels.iter().map(|(_, path)| path.as_str()))
            .collect();
        self.files.retain(|path, _| paths.contains(path.as_str()));
    }

    fn prepare(
        &mut self,
        path: &str,
        server: &AssetServer,
        files: &Assets<Gltf>,
        meshes: &Assets<GltfMesh>,
        geometry: &Assets<Mesh>,
        materials: &mut Assets<StandardMaterial>,
        images: &mut Assets<Image>,
        now: f32,
    ) -> Result<bool> {
        if !self.files.contains_key(path) {
            let handle = server
                .load_builder()
                .with_settings(|s: &mut GltfLoaderSettings| {
                    s.load_meshes = RenderAssetUsages::default();
                    s.load_materials = RenderAssetUsages::default();
                })
                .load(path.to_owned());
            self.files.insert(
                path.to_owned(),
                File {
                    handle,
                    parts: vec![],
                    raw: vec![],
                    failed: None,
                },
            );
        }
        let source = self.files.get_mut(path).unwrap();
        if !source.parts.is_empty() || !source.raw.is_empty() {
            return Ok(true);
        }
        if !server.is_loaded_with_dependencies(&source.handle) {
            if server.load_state(&source.handle).is_failed() {
                let since = source.failed.get_or_insert_with(|| {
                    error!("failed to load structure {path}, retrying in {RETRY_S}s");
                    now
                });
                if now - *since > RETRY_S {
                    server.reload(path.to_string());
                    source.failed = None;
                }
            }
            return Ok(false);
        }
        let file = files.get(&source.handle).ok_or("missing static model")?;
        let [mesh] = file.meshes.as_slice() else {
            return Err(format!("{path}: expected one mesh").into());
        };
        let parts = &meshes.get(mesh).ok_or("missing model geometry")?.primitives;
        if parts.is_empty() || parts.len() != file.materials.len() {
            return Err(format!("{path}: wrong number of parts").into());
        }
        for (j, part) in parts.iter().enumerate() {
            let h: Handle<StandardMaterial> = server
                .get_handle(format!("{path}#Material{j}/std"))
                .ok_or("missing static paint")?;
            let mut m = materials.get(&h).ok_or("absent material")?.clone();
            if m.alpha_mode != AlphaMode::Opaque
                || m.base_color_texture.is_some()
                || m.normal_map_texture.is_some()
                || m.metallic_roughness_texture.is_some()
                || m.occlusion_texture.is_some()
                || m.emissive_texture.is_some()
                || m.unlit
                || m.double_sided
                || m.emissive != LinearRgba::BLACK
                || m.specular_transmission != 0.
                || m.diffuse_transmission != 0.
                || !geometry.get(&part.mesh).is_some_and(|mesh| {
                    mesh.attributes().count() == 2
                        && mesh.primitive_topology() == PrimitiveTopology::TriangleList
                        && mesh.indices().is_some()
                        && matches!(
                            mesh.attribute(Mesh::ATTRIBUTE_POSITION),
                            Some(VertexAttributeValues::Float32x3(_))
                        )
                        && matches!(
                            mesh.attribute(Mesh::ATTRIBUTE_NORMAL),
                            Some(VertexAttributeValues::Float32x3(_))
                        )
                })
            {
                source.raw.push((part.mesh.clone(), h, Transform::IDENTITY));
                continue;
            }
            let color = m.base_color.to_linear().to_f32_array();
            m.base_color = Color::WHITE;
            let pair = [m.perceptual_roughness, m.metallic];
            let count = self.slots.0.len();
            let Some(uv) = self.slots.find(pair) else {
                source.raw.push((part.mesh.clone(), h, Transform::IDENTITY));
                continue;
            };
            if count != self.slots.0.len() {
                use bevy::render::render_resource::{Extent3d, TextureDimension, TextureFormat};
                let atlas = self.atlas.get_or_insert_with(|| {
                    let mut image = Image::new(
                        Extent3d {
                            width: WIDTH as u32,
                            height: WIDTH as u32,
                            depth_or_array_layers: 1,
                        },
                        TextureDimension::D2,
                        vec![0; WIDTH * WIDTH * 8],
                        TextureFormat::Rgba16Float,
                        RenderAssetUsages::default(),
                    );
                    image.sampler = bevy::image::ImageSampler::nearest();
                    images.add(image)
                });
                let mut image = images.get_mut(&*atlas).unwrap();
                let data = image.data.as_mut().unwrap();
                for (offset, v) in [0., pair[0], pair[1], 1.].into_iter().enumerate() {
                    let i = count * 8 + offset * 2;
                    data[i..i + 2].copy_from_slice(&half::f16::from_f32(v).to_le_bytes());
                }
                for (_, handle) in &self.materials {
                    materials.get_mut(handle).unwrap().metallic_roughness_texture = Some(atlas.clone());
                }
            }
            m.metallic_roughness_texture = self.atlas.clone();
            m.perceptual_roughness = 1.;
            m.metallic = 1.;
            let signature = format!("{:?}", m);
            let paint = self
                .materials
                .iter()
                .position(|(key, _)| key == &signature)
                .unwrap_or_else(|| {
                    self.materials.push((signature, materials.add(m)));
                    self.materials.len() - 1
                });
            let mesh = geometry.get(&part.mesh).ok_or("missing static part")?;
            if mesh.attributes().count() != 2 || mesh.primitive_topology() != PrimitiveTopology::TriangleList {
                return Err(format!("{path}: unexpected static layout").into());
            }
            let Some(VertexAttributeValues::Float32x3(pos)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
                return Err("missing static positions".into());
            };
            let Some(VertexAttributeValues::Float32x3(norm)) = mesh.attribute(Mesh::ATTRIBUTE_NORMAL) else {
                return Err("missing static normals".into());
            };
            let indices = mesh
                .indices()
                .ok_or("missing static indices")?
                .iter()
                .map(|i| i as u32)
                .collect();
            source.parts.push(Shape {
                uv,
                positions: pos.iter().copied().map(Vec3::from).collect(),
                normals: norm.iter().copied().map(Vec3::from).collect(),
                indices,
                color,
                paint,
            });
        }
        Ok(true)
    }
}

#[derive(Default)]
struct Batch {
    vertices: Vec<[f32; 12]>,
    idx: Vec<u32>,
    bounds: Option<(Vec3, Vec3)>,
}
impl Batch {
    fn add(&mut self, s: &Shape, t: Transform) {
        let offset = self.vertices.len() as u32;
        let a = t.compute_affine();
        let (mut lo, mut hi) = self.bounds.unwrap_or((Vec3::INFINITY, Vec3::NEG_INFINITY));
        let [u, v] = s.uv;
        let [r, g, b, alpha] = s.color;
        assert_eq!(s.positions.len(), s.normals.len());
        self.vertices.reserve(s.positions.len());
        for (&p, &n) in s.positions.iter().zip(&s.normals) {
            let pt = a.transform_point3(p);
            lo = lo.min(pt);
            hi = hi.max(pt);
            let norm = t.rotation * n;
            self.vertices
                .push([pt.x, pt.y, pt.z, norm.x, norm.y, norm.z, u, v, r, g, b, alpha]);
        }
        self.bounds = Some((lo, hi));
        self.idx.extend(s.indices.iter().map(|i| i + offset));
    }
    fn finish(self) -> Mesh {
        let (lo, hi) = self.bounds.unwrap();
        Mesh::packed_pbr_stream(self.vertices, Indices::U32(self.idx), lo.into(), hi.into())
    }
}
mod ranges;
use bevy::camera::primitives::Aabb;
#[cfg(target_arch = "wasm32")]
use bevy::render::{
    ExtractSchedule, MainWorld, Render, RenderApp, RenderSystems,
    mesh::{MeshMetadata, allocator::MeshAllocator},
    renderer::RenderQueue,
};
use ranges::assign;
struct Part {
    level: usize,
    base: usize,
    len: usize,
    lo: Vec3,
    hi: Vec3,
}
struct Resident {
    entity: Entity,
    id: AssetId<Mesh>,
    vc: usize,
    ic: usize,
    slots: Vec<Option<Part>>,
}
#[derive(Resource, Default)]
pub struct Updates(Vec<Update>);
#[cfg_attr(not(target_arch = "wasm32"), expect(dead_code))]
struct Update {
    id: AssetId<Mesh>,
    vc: usize,
    vertices: Vec<(usize, Vec<[f32; 12]>)>,
    indices: Vec<u32>,
    aabb: Aabb,
}
#[cfg(target_arch = "wasm32")]
pub fn register(app: &mut App) {
    app.init_resource::<Updates>();
    app.sub_app_mut(RenderApp)
        .init_resource::<Updates>()
        .add_systems(ExtractSchedule, extract_updates)
        .add_systems(Render, apply_updates.in_set(RenderSystems::PrepareResources));
}
#[cfg(target_arch = "wasm32")]
fn extract_updates(mut world: ResMut<MainWorld>, mut changes: ResMut<Updates>) {
    assert!(changes.0.is_empty());
    std::mem::swap(&mut changes.0, &mut world.resource_mut::<Updates>().0);
}
#[cfg(target_arch = "wasm32")]
fn apply_updates(mut changes: ResMut<Updates>, allocator: Res<MeshAllocator>, queue: Res<RenderQueue>) {
    for u in changes.0.drain(..) {
        let v = allocator
            .mesh_vertex_slice(&u.id)
            .expect("persistent vertex allocation");
        let i = allocator.mesh_index_slice(&u.id).expect("persistent index allocation");
        let m = allocator.mesh_metadata_slice(&u.id).expect("persistent metadata");
        assert_eq!(v.range.len(), u.vc);
        assert_eq!(i.range.len(), u.indices.len());
        for (at, data) in u.vertices {
            assert!(at + data.len() <= u.vc);
            queue.write_buffer(
                v.buffer,
                48 * (v.range.start as u64 + at as u64),
                bytemuck::cast_slice(&data),
            );
        }
        queue.write_buffer(i.buffer, 4 * i.range.start as u64, bytemuck::cast_slice(&u.indices));
        let meta = MeshMetadata {
            aabb_center: u.aabb.center.into(),
            aabb_half_extents: u.aabb.half_extents.into(),
            uv_channels_min_and_extents: [Vec4::new(0., 0., 1., 1.); 2],
            ..default()
        };
        queue.write_buffer(
            m.buffer,
            size_of::<MeshMetadata>() as u64 * m.range.start as u64,
            bytemuck::bytes_of(&meta),
        );
    }
}
fn rebuild_cell(
    cell: &mut Cell,
    models: &[Model],
    cache: &Catalog,
    tile: Entity,
    commands: &mut Commands,
    geometry: &mut Assets<Mesh>,
    updates: &mut Updates,
) {
    for paint in cell.dirty.drain(..) {
        let prev = cell.draws.get(&paint);
        let mut sizes = Vec::with_capacity(cell.places.len());
        let mut parts = Vec::with_capacity(cell.places.len());
        let mut nv = 0;
        let mut ni = 0;
        for (j, p) in cell.places.iter().enumerate() {
            let list: &[Shape] = match p.shown {
                Some(i) => &cache.files[&models[p.model].levels[i].1].parts,
                None => &[],
            };
            let mut count = 0;
            for s in list.iter().filter(|s| s.paint == paint) {
                count += s.positions.len();
                ni += s.indices.len();
            }
            nv += count;
            let old = prev
                .and_then(|r| r.slots[j].as_ref())
                .filter(|s| Some(s.level) == p.shown);
            sizes.push((count, old.map(|s| (s.base, s.len))));
            parts.push(list);
        }
        if nv == 0 {
            if let Some(r) = cell.draws.remove(&paint) {
                commands.entity(r.entity).despawn();
            }
            continue;
        }
        let plan = prev
            .filter(|r| r.ic >= ni && r.vc >= nv && r.ic * 2 <= ni * 3 && r.vc <= nv * 2)
            .and_then(|r| assign(&sizes, r.vc));
        let reuse = plan.is_some();
        let (vc, ic) = if reuse {
            let r = prev.unwrap();
            (r.vc, r.ic)
        } else {
            (nv + nv / 5, ni + 3 * (ni / 36))
        };
        let mut indices = Vec::with_capacity(ic);
        let mut vertices = Vec::new();
        let mut full = Batch::default();
        let mut slots = Vec::with_capacity(sizes.len());
        let (mut lo, mut hi) = (Vec3::INFINITY, Vec3::NEG_INFINITY);
        for (j, list) in parts.into_iter().enumerate() {
            let (len, old) = sizes[j];
            if len == 0 {
                slots.push(None);
                continue;
            }
            let p = &cell.places[j];
            let base = plan.as_ref().map_or(full.vertices.len(), |x| x[j]);
            let mut piece = Batch::default();
            let (a, b) = if reuse && old.is_some() {
                let saved = prev.unwrap().slots[j].as_ref().unwrap();
                let mut start = base as u32;
                for s in list.iter().filter(|s| s.paint == paint) {
                    indices.extend(s.indices.iter().map(|i| i + start));
                    start += s.positions.len() as u32;
                }
                (saved.lo, saved.hi)
            } else {
                for s in list.iter().filter(|s| s.paint == paint) {
                    piece.add(s, p.at);
                }
                indices.extend(piece.idx.iter().map(|i| i + base as u32));
                if reuse {
                    vertices.push((base, piece.vertices));
                } else {
                    full.vertices.extend(piece.vertices);
                }
                piece.bounds.unwrap()
            };
            lo = lo.min(a);
            hi = hi.max(b);
            slots.push(Some(Part {
                level: p.shown.unwrap(),
                base,
                len,
                lo: a,
                hi: b,
            }));
        }
        assert_eq!(indices.len(), ni);
        indices.resize(ic, indices[0]);
        let aabb = Aabb::from_min_max(lo, hi);
        if reuse {
            let r = cell.draws.get_mut(&paint).unwrap();
            r.slots = slots;
            commands.entity(r.entity).insert(aabb);
            updates.0.push(Update {
                id: r.id,
                vc,
                vertices,
                indices,
                aabb,
            });
        } else {
            assert_eq!(full.vertices.len(), nv);
            full.vertices.resize(vc, full.vertices[0]);
            full.bounds = Some((lo, hi));
            full.idx = indices;
            let mesh = Mesh3d(geometry.add(full.finish()));
            let id = mesh.id();
            let entity = if let Some(r) = prev {
                commands.entity(r.entity).insert((mesh, aabb));
                r.entity
            } else {
                commands
                    .spawn((
                        mesh,
                        aabb,
                        MeshMaterial3d(cache.materials[paint].1.clone()),
                        Transform::IDENTITY,
                        ChildOf(tile),
                    ))
                    .id()
            };
            cell.draws.insert(
                paint,
                Resident {
                    entity,
                    id,
                    vc,
                    ic,
                    slots,
                },
            );
        }
    }
}

pub fn select(
    updates: Option<ResMut<Updates>>,
    mut commands: Commands,
    cameras: Query<&GlobalTransform, With<Camera3d>>,
    mut tiles: Query<(Entity, &GlobalTransform, &Visibility, &mut TileModels)>,
    server: Res<AssetServer>,
    files: Res<Assets<Gltf>>,
    meshes: Res<Assets<GltfMesh>>,
    mut geometry: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    time: Res<Time>,
    mut cache: Local<Catalog>,
    mut removed: RemovedComponents<TileModels>,
    mut images: ResMut<Assets<Image>>,
) -> Result {
    let Some(mut updates) = updates else { return Ok(()) };
    // Include hidden tiles and every level. A pending request or a displayed
    // fallback can be shared by multiple tiles, even during a cut change.
    if !removed.is_empty() {
        removed.clear();
        cache.retain_tiles(tiles.iter().map(|(_, _, _, tile)| tile));
    }
    for (tile, world, visibility, mut state) in &mut tiles {
        if state.is_added() {
            continue;
        }
        let inv = world.affine().inverse();
        let eyes: Vec<_> = cameras.iter().map(|c| inv.transform_point3(c.translation())).collect();
        let TileModels {
            cells,
            models,
            loading,
            late,
            ..
        } = &mut *state;
        *loading = false;
        *late = false;
        for cell in cells {
            let hidden = matches!(visibility, Visibility::Hidden);
            if (cell.dirty.is_empty() || hidden) && eyes.len() == 1 && eyes[0].distance_squared(cell.last) < cell.safe {
                continue;
            }
            cell.safe = 0.;

            let mut gap = f32::INFINITY;
            for p in &mut cell.places {
                let model = &models[p.model];
                let levels = &model.levels;
                let distance = eyes
                    .iter()
                    .map(|&e| {
                        let q = p.inv.transform_point3(e);
                        q.distance(q.clamp(model.bounds[0], model.bounds[1]))
                    })
                    .fold(f32::INFINITY, f32::min);
                let wanted = p
                    .shown
                    .filter(|&i| distance <= levels[i].0 * 1.05 && (i == 0 || distance > levels[i - 1].0 * 0.95))
                    .or_else(|| levels.iter().position(|(d, _)| distance <= *d));
                if p.shown != wanted {
                    let mut next = wanted;
                    if let Some(i) = wanted
                        && !cache.prepare(
                            &levels[i].1,
                            &server,
                            &files,
                            &meshes,
                            &geometry,
                            &mut materials,
                            &mut images,
                            time.elapsed_secs(),
                        )?
                    {
                        *loading = true;
                        gap = 0.;
                        let far = levels.len() - 1;
                        next = p.shown;
                        if next.is_none()
                            && i != far
                            && cache.prepare(
                                &levels[far].1,
                                &server,
                                &files,
                                &meshes,
                                &geometry,
                                &mut materials,
                                &mut images,
                                time.elapsed_secs(),
                            )?
                        {
                            next = Some(far);
                        }
                        if distance < VICINITY
                            && next.is_none_or(|j| j > i + 1)
                            && cache.files[&levels[i].1].failed.is_none()
                        {
                            *late = true;
                        }
                    }
                    if rebuild::changed(levels, p.shown, next) {
                        for id in p.raw.drain(..) {
                            commands.entity(id).despawn();
                        }
                        if let Some(level) = next {
                            for (mesh, material, _) in &cache.files[&levels[level].1].raw {
                                p.raw.push(
                                    commands
                                        .spawn((
                                            Mesh3d(mesh.clone()),
                                            MeshMaterial3d(material.clone()),
                                            p.at,
                                            ChildOf(tile),
                                        ))
                                        .id(),
                                );
                            }
                        }
                        for level in [p.shown, next].into_iter().flatten() {
                            for part in &cache.files[&levels[level].1].parts {
                                if !cell.dirty.contains(&part.paint) {
                                    cell.dirty.push(part.paint);
                                }
                            }
                        }
                    }
                    p.shown = next;
                }
                let margin = if let Some(i) = p.shown {
                    let far = levels[i].0 * 1.05 - distance;
                    if i > 0 {
                        far.min(distance - levels[i - 1].0 * 0.95)
                    } else {
                        far
                    }
                } else {
                    distance - levels.last().unwrap().0
                };
                gap = gap.min(margin * p.at.scale.x.abs());
            }
            if eyes.len() == 1 {
                cell.last = eyes[0];
                cell.safe = (gap - 0.1).max(0.).powi(2);
            }
            if hidden || cell.dirty.is_empty() {
                continue;
            }
            rebuild_cell(cell, models, &cache, tile, &mut commands, &mut geometry, &mut updates);
        }
    }
    Ok(())
}

#[derive(Default)]
pub struct Joined {
    paint: Catalog,
    models: HashMap<AssetId<Gltf>, Vec<crate::facade::Draw>>,
}
impl Joined {
    pub fn clean(&mut self, files: &Assets<Gltf>) {
        self.models.retain(|id, _| files.contains(*id));
    }
    pub fn get(
        &mut self,
        path: &str,
        handle: &Handle<Gltf>,
        server: &AssetServer,
        files: &Assets<Gltf>,
        meshes: &Assets<GltfMesh>,
        geometry: &mut Assets<Mesh>,
        materials: &mut Assets<StandardMaterial>,
        images: &mut Assets<Image>,
        now: f32,
    ) -> Result<Vec<crate::facade::Draw>> {
        if let Some(batch) = self.models.get(&handle.id()) {
            return Ok(batch.clone());
        }
        let cache = &mut self.paint;
        cache.files.insert(
            path.to_owned(),
            File {
                handle: handle.clone(),
                parts: vec![],
                raw: vec![],
                failed: None,
            },
        );
        if !cache.prepare(path, server, files, meshes, geometry, materials, images, now)? {
            return Err("landmark not ready after loading".into());
        }
        let mut batches: Vec<(usize, Batch)> = Vec::new();
        let file = cache.files.remove(path).unwrap();
        for shape in file.parts {
            if batches.last().is_none_or(|(k, _)| *k != shape.paint) {
                batches.push((shape.paint, Batch::default()));
            }
            batches.last_mut().unwrap().1.add(&shape, Transform::IDENTITY);
        }
        let draws: Vec<_> = batches
            .into_iter()
            .map(|(paint, batch)| {
                (
                    geometry.add(batch.finish()),
                    cache.materials[paint].1.clone(),
                    Transform::IDENTITY,
                )
            })
            .collect();
        let mut draws = draws;
        draws.extend(file.raw);
        self.models.insert(handle.id(), draws.clone());
        Ok(draws)
    }
}
