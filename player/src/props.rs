//! Street objects and trees: one shared model per kind, placed by the tiles.

use std::f32::consts::TAU;

use bevy::{
    asset::RenderAssetUsages,
    camera::{
        primitives::{Aabb, MeshAabb},
        visibility::{NoAutoAabb, RenderLayers, VisibilityRange},
    },
    gltf::{Gltf, GltfMesh},
    light::NotShadowCaster,
    mesh::{Indices, PrimitiveTopology, VertexAttributeValues, skinning::SkinnedMesh},
    platform::collections::HashMap,
    prelude::*,
    render::render_resource::TextureFormat,
};
use bevy_rapier3d::prelude::Collider;
use serde::Deserialize;

use crate::{
    geo::FINEST,
    look::SHADOW_ONLY,
    release::{Error, Release, ahead, object, simplest},
    stream::RETRY_S,
    street::within,
    tile::{Tile, pack},
};

/// Full bark is tens of thousands of triangles. Beyond this use the fitted stem.
const BARK_REACH: f32 = 25.0;
/// Every leaf up close. Beyond, one in so many, each as much larger, drawn as far as given.
const LEAF_REACH: f32 = 30.0;
const THINNED: [(usize, f32); 2] = [(4, 80.0), (16, f32::MAX)];

#[derive(Deserialize)]
struct Library {
    kinds: Vec<Kind>,
}

#[derive(Deserialize)]
struct Kind {
    index: usize,
    draw_m: f32,
    /// The tile levels that carry it, counted from the finest.
    levels: Vec<u8>,
    shadow: bool,
    variants: Vec<Variant>,
}

#[derive(Default, Deserialize)]
struct ModelConfig {
    #[serde(default)]
    family: String,
    layout: Option<u32>,
}

#[derive(Deserialize)]
struct Variant {
    #[serde(default)]
    config: ModelConfig,
    index: usize,
    name: String,
    solid: Option<Solid>,
    collision: Option<Shape>,
    #[serde(default)]
    models: Vec<TreeModel>,
    #[serde(default)]
    lods: Vec<crate::structures::Level>,
    #[serde(default)]
    colliders: Vec<Shape>,
    /// A landmark's. Its tile holds what it collides with.
    bounds_m: Option<[Vec3; 2]>,
}

#[derive(Deserialize)]
struct TreeModel {
    bytes: u64,
    file: String,
    height_m: f32,
    collision: Option<Shape>,
}

#[derive(Deserialize)]
struct Solid {
    positions: Vec<[f32; 3]>,
    groups: Vec<Group>,
}

#[derive(Deserialize)]
struct Group {
    colour: String,
    roughness: Option<f32>,
    metallic: Option<f32>,
    triangles: Vec<[usize; 3]>,
}

#[derive(Clone, Deserialize)]
#[serde(tag = "shape", rename_all = "lowercase")]
enum Shape {
    Capsule {
        radius_m: f32,
        height_m: f32,
        centre_m: Vec3,
    },
    Cylinder {
        radius_m: f32,
        height_m: f32,
        centre_m: Vec3,
    },
    Box {
        size_m: Vec3,
        centre_m: Vec3,
    },
}

impl Shape {
    fn collider(&self, scale: f32) -> (Collider, Vec3) {
        match *self {
            Self::Capsule {
                radius_m: r,
                height_m: h,
                centre_m,
            } => (Collider::capsule_y((h / 2.0 - r) * scale, r * scale), centre_m * scale),
            Self::Cylinder {
                radius_m: r,
                height_m: h,
                centre_m,
            } => (Collider::cylinder(h / 2.0 * scale, r * scale), centre_m * scale),
            Self::Box { size_m: s, centre_m } => {
                let half = s / 2.0 * scale;
                (Collider::cuboid(half.x, half.y, half.z), centre_m * scale)
            }
        }
    }
}

struct Model {
    parts: Vec<(Handle<Mesh>, Handle<StandardMaterial>)>,
    draw_m: f32,
    shadow: bool,
    collision: Option<Shape>,
}

enum Source {
    Solid(Model),
    Structure(Vec<(f32, String)>, [Vec3; 2], Vec<Shape>, bool, bool),
    /// A tree file, fetched when the first one is placed.
    Tree {
        file: Option<String>,
        asked: bool,
        /// Filled when the file arrives: the bark, and the crown with fewer leaves each time.
        bark: Handle<Mesh>,
        stem: Handle<Mesh>,
        crowns: [Handle<Mesh>; 3],
        /// A tree of unknown kind has plain colours, which claim no species.
        /// Those of the bark, the leaves, and the simplified trunk farther off.
        colours: [Handle<StandardMaterial>; 3],
        known: bool,
        height_m: f32,
        draw_m: f32,
        shadow: bool,
        collision: Option<Shape>,
    },
}

const DRAWN: RenderAssetUsages = RenderAssetUsages::RENDER_WORLD;

/// What a tree of unknown kind looks like in play: plain, green and close to the stand-in's height.
const GENERIC: &str = "brisbane_box/";

/// The bit of an object's flags that says its place is a guess (docs/TILES3D_FORMAT.md).
const PLACE_GUESSED: u8 = 8;

#[derive(Resource, Default)]
pub struct Props(
    HashMap<(usize, usize, usize), Source>,
    /// The same low-poly profile, fitted once per model when its crown arrives.
    bevy::mesh::CylinderMeshBuilder,
    /// Those that arrive stay: most are in use within minutes.
    Vec<Coming>,
    /// The trees shown for those of unknown kind; none to show the plain stand-in.
    Vec<(usize, usize, usize)>,
    /// In false colours: with the plain stand-ins, and with what was inferred in the build's orange.
    pub bool,
    /// For each kind, the coarsest tile level that carries it and how far it is drawn, in metres.
    pub Vec<(u8, f32)>,
    /// The affordable size standing in for a tree. Touch uses one per species to save memory.
    HashMap<(usize, usize, usize), usize>,
    /// In false colours: the orange of a tree that stands where a rule planted it.
    Option<Handle<StandardMaterial>>,
);

/// A tree file on its way.
struct Coming {
    key: (usize, usize, usize),
    file: Handle<Gltf>,
    /// When the last try failed.
    failed: Option<f32>,
    /// It stands around the start, which is not shown without it.
    opening: bool,
}

/// Fills in a tree when its file arrives. The parts are taken out of the file, and the file let go:
/// asking Bevy for them one by one would load it again for each.
pub fn arrive(
    mut props: ResMut<Props>,
    time: Res<Time<Real>>,
    server: Res<AssetServer>,
    files: Res<Assets<Gltf>>,
    gltf_meshes: Res<Assets<GltfMesh>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) -> Result {
    let Props(sources, profile, coming, ..) = &mut *props;
    let mut result = Ok(());
    coming.retain_mut(|tree| {
        let (key, handle, failed) = (&tree.key, &mut tree.file, &mut tree.failed);
        let Some(Source::Tree {
            file: Some(file),
            bark,
            stem,
            collision,
            crowns,
            colours,
            known,
            ..
        }) = sources.get_mut(key)
        else {
            return false;
        };
        if server.is_loaded_with_dependencies(&*handle) {
            let mut fill = || -> Result {
                let gltf = files.get(&*handle).ok_or("it is gone")?;
                let mut mesh = |i: usize| {
                    let part = gltf.meshes.get(i).and_then(|m| gltf_meshes.get(m))?;
                    meshes.remove(&part.primitives.first()?.mesh)
                };
                let (mut trunk, mut crown) = (mesh(0).ok_or("it has no bark")?, mesh(1).ok_or("it has no leaves")?);
                // From here on it is only drawn: the graphics card's copy is enough.
                (trunk.asset_usage, crown.asset_usage) = (DRAWN, DRAWN);
                if let Some(Shape::Cylinder { radius_m, .. }) = collision {
                    meshes.insert(&*stem, pack(far_trunk(*profile, &crown, *radius_m)?))?;
                }
                for (handle, level) in crowns[1..].iter().zip(thinned(&crown)?) {
                    meshes.insert(handle, pack(level))?;
                }
                meshes.insert(&*bark, pack(trunk))?;
                meshes.insert(&crowns[0], pack(crown))?;
                for (i, colour) in colours.iter().enumerate().filter(|_| *known) {
                    let mut material = server
                        .get_handle(format!("{file}#Material{}/std", i % 2))
                        .and_then(|h| materials.get(&h))
                        .ok_or("it lacks a material")?
                        .clone();
                    if i == 1 {
                        // Files ask for blended leaves; cut out, they cast shadows and need no sorting.
                        material.alpha_mode = AlphaMode::Mask(0.4);
                        material.diffuse_transmission = 0.25;
                    }
                    if i == 2 {
                        // The cylinder covers the whole UV square, including the gaps in the
                        // trunk atlas. Keep the species colour on a repeating bark texture.
                        let atlas = material.base_color_texture.as_ref().ok_or("its bark has no texture")?;
                        let tint = mean_colour(images.get(atlas).ok_or("its bark is gone")?)?.to_linear();
                        let mut trunk = materials.get_mut(colour).ok_or("missing far bark material")?;
                        let c = trunk.base_color.to_linear();
                        trunk.base_color =
                            Color::linear_rgb(c.red * tint.red, c.green * tint.green, c.blue * tint.blue);
                        continue;
                    }
                    materials.insert(colour, material)?;
                }
                for colour in &gltf.materials {
                    let material = colour
                        .path()
                        .and_then(|p| server.get_handle(format!("{p}/std")))
                        .and_then(|h| materials.get(&h))
                        .ok_or("it lacks a material")?;
                    let maps = [
                        &material.base_color_texture,
                        &material.normal_map_texture,
                        &material.metallic_roughness_texture,
                        &material.occlusion_texture,
                    ];
                    for map in maps.into_iter().flatten() {
                        images.get_mut(map).ok_or("it lacks a texture")?.asset_usage = DRAWN;
                    }
                }
                Ok(())
            };
            if let Err(e) = fill() {
                result = Err(format!("tree file {file}: {e}").into());
            }
            return false;
        }
        let now = time.elapsed_secs();
        match *failed {
            None if server.load_state(&*handle).is_failed() => {
                error!("tree file {file} could not be loaded; asking again in {RETRY_S} s");
                *failed = Some(now);
            }
            Some(at) if now - at > RETRY_S => {
                *handle = server.load(file.clone());
                *failed = None;
            }
            _ => {}
        }
        true
    });
    result
}

/// Gives everything that stands still its box, worked out once for each mesh. Bevy would go through
/// a crown's points again for every tree that has it.
pub fn bound(
    mut commands: Commands,
    mut known: Local<HashMap<AssetId<Mesh>, Aabb>>,
    meshes: Res<Assets<Mesh>>,
    new: Query<(Entity, &Mesh3d), (Without<Aabb>, Without<SkinnedMesh>)>,
) {
    for (entity, mesh) in &new {
        let id = mesh.id();
        let Some(bounds) = known.get(&id).copied().or_else(|| meshes.get(id)?.get_aabb()) else {
            continue;
        };
        known.insert(id, bounds);
        commands.entity(entity).try_insert((bounds, NoAutoAabb));
    }
    known.retain(|id, _| meshes.contains(*id));
}

/// The colour of an image as a whole, without the black gaps between the patches of a bark. Every
/// eighth row of blocks stands for all: unpacking a whole bark holds up the picture.
fn mean_colour(image: &Image) -> Result<Color> {
    let data = image.data.as_ref().ok_or("an image has no data")?;
    let bark = match image.texture_descriptor.format {
        TextureFormat::Bc1RgbaUnormSrgb => texpresso::Format::Bc1,
        TextureFormat::Bc3RgbaUnormSrgb => texpresso::Format::Bc3,
        other => return Err(format!("bark in {other:?} has no colours to read").into()),
    };
    let (w, h) = (image.width() as usize, image.height() as usize);
    let row = bark.compressed_size(w, 4);
    let linear: [f32; 256] = std::array::from_fn(|v| Color::srgb_u8(v as u8, 0, 0).to_linear().red);
    let mut plain = vec![0; w * 4 * 4];
    let (mut sum, mut n) = (Vec3::ZERO, 0.0);
    for blocks in data[..bark.compressed_size(w, h)].chunks_exact(row).step_by(8) {
        bark.decompress(blocks, w, 4, &mut plain);
        for [r, g, b, _] in plain.as_chunks::<4>().0 {
            if r.max(g).max(b) > &16 {
                sum += Vec3::from([r, g, b].map(|v| linear[*v as usize]));
                n += 1.0;
            }
        }
    }
    let [r, g, b] = (sum / f32::max(n, 1.0)).to_array();
    Ok(Color::linear_rgb(r, g, b))
}

fn trunk_profile() -> bevy::mesh::CylinderMeshBuilder {
    Cylinder::new(1.0, 1.0)
        .mesh()
        .resolution(6)
        .segments(2)
        .anchor(bevy::mesh::CylinderAnchor::Bottom)
}

/// Reach inside the crown even when the lowest leaves hang far below the
/// branches. Fit in model space so heading and scale apply to both parts.
fn far_trunk(profile: bevy::mesh::CylinderMeshBuilder, crown: &Mesh, radius: f32) -> Result<Mesh> {
    let Some(VertexAttributeValues::Float32x3(leaves)) = crown.attribute(Mesh::ATTRIBUTE_POSITION) else {
        return Err("a crown has no positions".into());
    };
    if leaves.is_empty() {
        return Err("a crown is empty".into());
    }
    let centre = leaves.iter().map(|&p| Vec3::from(p)).sum::<Vec3>() / leaves.len() as f32;
    let top = leaves.iter().map(|p| p[1]).fold(centre.y, f32::max);
    let mut stem = profile.build();
    let Some(VertexAttributeValues::Float32x3(points)) = stem.attribute_mut(Mesh::ATTRIBUTE_POSITION) else {
        return Err("a trunk has no positions".into());
    };
    for [x, y, z] in points {
        let t = *y;
        let r = radius * (1.0 - 0.65 * t * t);
        *x = *x * r + centre.x * t;
        *z = *z * r + centre.z * t;
        *y = t * centre.y.midpoint(top);
    }
    stem.compute_normals();
    stem.asset_usage = DRAWN;
    Ok(stem)
}

/// Keeps one leaf in so many, each enlarged to cover for those left out.
fn thinned(mesh: &Mesh) -> Result<[Mesh; THINNED.len()]> {
    let indices: Vec<usize> = mesh.indices().ok_or("a crown has no triangles")?.iter().collect();
    let Some(VertexAttributeValues::Float32x3(points)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        return Err("a crown has no positions".into());
    };
    let (triangles, tail) = indices.as_chunks::<3>();
    if !tail.is_empty() {
        return Err("a crown has an incomplete triangle".into());
    }
    if indices.iter().any(|&i| i >= points.len()) {
        return Err("a crown triangle points outside its vertices".into());
    }
    // A leaf is whatever its triangles join together.
    let mut leaf: Vec<usize> = (0..points.len()).collect();
    fn root(leaf: &mut [usize], mut i: usize) -> usize {
        while leaf[i] != i {
            leaf[i] = leaf[leaf[i]];
            i = leaf[i];
        }
        i
    }
    for t in triangles {
        for other in [t[1], t[2]] {
            let (a, b) = (root(&mut leaf, t[0]), root(&mut leaf, other));
            leaf[a.max(b)] = a.min(b);
        }
    }
    // Each root is the lowest source index in its leaf. Resolve all paths
    // before reusing this table for dense leaf numbers in source order.
    for i in 0..leaf.len() {
        leaf[i] = root(&mut leaf, i);
    }
    let mut leaves = Vec::new();
    for (i, &point) in points.iter().enumerate() {
        let id = if leaf[i] == i {
            leaves.push((Vec3::ZERO, 0.0f32));
            leaves.len() - 1
        } else {
            leaf[leaf[i]]
        };
        leaf[i] = id;
        leaves[id].0 += Vec3::from(point);
        leaves[id].1 += 1.0;
    }
    // Fewer pieces are no crown of leaves, or cost little as they are.
    if leaves.len() < 1000 {
        return Ok(THINNED.map(|_| mesh.clone()));
    }
    // Both distances use the same centres and the same limit on growth.
    for (centre, n) in &mut leaves {
        *centre /= *n;
    }
    let n = points.len() as f32;
    let middle = points.iter().map(|p| Vec3::from(*p)).sum::<Vec3>() / n;
    let crown = points.iter().map(|p| middle.distance(Vec3::from(*p))).sum::<f32>() / n;
    let size = points
        .iter()
        .zip(&leaf)
        .map(|(&p, &id)| leaves[id].0.distance(Vec3::from(p)))
        .sum::<f32>()
        / n;
    let limit = ((crown * 0.4 / size).powi(2) as usize).max(1);
    let mut remap = vec![u32::MAX; points.len()];
    Ok(THINNED.map(|(one_in, _)| {
        let stride = one_in.min(limit);
        let grow = (stride as f32).sqrt();
        let mut kept = Vec::with_capacity(indices.len() / stride);
        let mut source = Vec::with_capacity(points.len() / stride);
        remap.fill(u32::MAX);
        for t in triangles {
            if leaf[t[0]] % stride != 0 {
                continue;
            }
            for &i in t {
                if remap[i] == u32::MAX {
                    remap[i] = source.len() as u32;
                    source.push(i as u32);
                }
                kept.push(remap[i]);
            }
        }
        // Gather every attribute once per retained source vertex. Sharing an
        // index preserves seams and avoids hashing expanded triangle corners.
        let mut level = mesh.clone();
        let Some(VertexAttributeValues::Float32x3(out)) = level.attribute_mut(Mesh::ATTRIBUTE_POSITION) else {
            unreachable!("checked above")
        };
        for &i in &source {
            let i = i as usize;
            let centre = leaves[leaf[i]].0;
            out[i] = (centre + (Vec3::from(points[i]) - centre) * grow).into();
        }
        level.insert_indices(Indices::U32(source));
        level.duplicate_vertices();
        level.insert_indices(Indices::U32(kept));
        level
    }))
}

// One download limit on all platforms. At 10 MiB the phone worker charges 184 of its 200 MiB.
const MODEL_BYTES: u64 = 10 << 20;

fn affordable(file: &str, bytes: u64) -> bool {
    if bytes > MODEL_BYTES {
        warn!("skipping {file}: {bytes} bytes exceeds the {MODEL_BYTES} byte model budget");
        return false;
    }
    true
}

impl Variant {
    fn structure_levels(
        &self,
        draw_m: f32,
        hashes: &HashMap<String, String>,
    ) -> Result<Option<Vec<(f32, String)>>, Error> {
        if self.config.family == "facade" && self.config.layout != Some(8) {
            return Err(format!("{} requires facade layout 8", self.name).into());
        }
        let mut levels = Vec::new();
        let mut published = 0;
        let mut last = 0.;
        for level in &self.lods {
            if level.until_m <= last || level.until_m > draw_m {
                return Err(format!("invalid distance levels for {}", self.name).into());
            }
            last = level.until_m;
            if let Some(hash) = hashes.get(&format!("models/structures/{}", level.file)) {
                published += 1;
                // Remove only this range boundary. The next affordable level now reaches closer.
                if affordable(&level.file, level.bytes) {
                    let mut file = object(hash, "glb");
                    if self.config.family == "facade" {
                        file = ahead(&file);
                    }
                    levels.push((level.until_m, file));
                }
            }
        }
        if self.config.family != "facade"
            && let [_, .., (_, file)] = &mut levels[..]
        {
            *file = simplest(file);
        }
        // As for trees, the hosted index omits unplaced variants.
        if published == 0 {
            return Ok(None);
        }
        if published != self.lods.len()
            || self.colliders.is_empty() != (self.bounds_m.is_some() || self.config.family == "facade")
        {
            return Err(format!("incomplete structure {}", self.name).into());
        }
        Ok(Some(levels))
    }
}

impl Props {
    pub fn read(
        release: &Release,
        meshes: &mut Assets<Mesh>,
        materials: &mut Assets<StandardMaterial>,
        show_unknown: bool,
        finishes: &crate::finish::Finishes,
    ) -> Result<Self, Error> {
        let library: Library = serde_json::from_value(release.library.clone())?;
        let mut plain = |kind, r, g, b| {
            materials.add(finishes.tint(
                kind,
                StandardMaterial {
                    base_color: Color::srgb(r, g, b),
                    perceptual_roughness: 0.95,
                    ..default()
                },
            ))
        };
        let (plain_bark, plain_green) = (plain("bark", 0.32, 0.27, 0.22), plain("grass", 0.27, 0.38, 0.17));
        let [r, g, b] = crate::tile::INFERRED;
        let orange = show_unknown.then(|| {
            materials.add(StandardMaterial {
                base_color: Color::linear_rgb(r, g, b),
                ..default()
            })
        });
        let far_bark = finishes.tint("bark", StandardMaterial::default());
        let mut out = HashMap::default();
        let mut generic = Vec::new();
        let mut any_unknown = false;
        let mut one_size = HashMap::new();
        let mut reaches = Vec::new();
        for kind in library.kinds {
            let last = kind.levels.iter().max().ok_or("a kind of object is in no tile level")?;
            reaches.push((FINEST - last, kind.draw_m));
            for variant in kind.variants {
                let structure = variant.structure_levels(kind.draw_m, &release.model_hashes)?;
                if let Some(solid) = variant.solid {
                    let parts = solid
                        .groups
                        .iter()
                        .map(|g| {
                            // On wood benches the uncoated slats share a model with painted supports.
                            let finish = match (g.metallic, g.roughness) {
                                (Some(m), _) if m > 0.3 => "zinc",
                                (_, Some(r)) if r <= 0.2 => "lens",
                                (_, None) if variant.name.ends_with("_wood") => "wood",
                                (_, None) => "mineral",
                                _ => "paint",
                            };
                            Ok((
                                meshes.add(solid_mesh(&solid.positions, g)),
                                materials.add(finishes.tint(
                                    finish,
                                    StandardMaterial {
                                        base_color: Srgba::hex(&g.colour)?.into(),
                                        perceptual_roughness: g.roughness.unwrap_or(1.0),
                                        metallic: g.metallic.unwrap_or(0.0),
                                        ..default()
                                    },
                                )),
                            ))
                        })
                        .collect::<Result<_, Error>>()?;
                    out.insert(
                        (kind.index, variant.index, 0),
                        Source::Solid(Model {
                            parts,
                            draw_m: kind.draw_m,
                            shadow: kind.shadow,
                            collision: variant.collision,
                        }),
                    );
                }
                if let Some(levels) = structure {
                    out.insert(
                        (kind.index, variant.index, 0),
                        Source::Structure(
                            levels,
                            variant.bounds_m.unwrap_or_default(),
                            variant.colliders,
                            variant.config.family == "facade",
                            crate::clusters::enabled()
                                && variant.bounds_m.is_some()
                                && variant.config.family == "landmark"
                                && variant.lods.len() == 4
                                && variant.lods.last().is_some_and(|l| l.bytes <= 4500),
                        ),
                    );
                }
                let sizes = variant.models.iter().enumerate().filter(|(_, m)| {
                    m.bytes <= MODEL_BYTES && release.model_hashes.contains_key(&format!("trees/{}", m.file))
                });
                let typical = middle(sizes.map(|(i, m)| (i, m.height_m)).collect());
                for (i, model) in variant.models.into_iter().enumerate() {
                    // A release publishes only the models it places; placing another is reported below.
                    let Some(hash) = release.model_hashes.get(&format!("trees/{}", model.file)).cloned() else {
                        continue;
                    };
                    let fits = affordable(&model.file, model.bytes);
                    if let Some(size) = typical
                        && (crate::touch::fingers() || !fits)
                    {
                        one_size.insert((kind.index, variant.index, i), size);
                    }
                    if fits && model.file.starts_with(GENERIC) && !show_unknown {
                        generic.push((kind.index, variant.index, i));
                    }
                    let known = !model.file.starts_with("unknown/");
                    any_unknown |= !known;
                    out.insert(
                        (kind.index, variant.index, i),
                        Source::Tree {
                            file: fits.then(|| object(&hash, "glb")),
                            asked: false,
                            bark: meshes.reserve_handle(),
                            stem: meshes.reserve_handle(),
                            crowns: std::array::from_fn(|_| meshes.reserve_handle()),
                            colours: if known {
                                [
                                    materials.reserve_handle(),
                                    materials.reserve_handle(),
                                    materials.add(far_bark.clone()),
                                ]
                            } else {
                                [plain_bark.clone(), plain_green.clone(), plain_bark.clone()]
                            },
                            known,
                            height_m: model.height_m,
                            draw_m: kind.draw_m,
                            shadow: kind.shadow,
                            collision: model.collision,
                        },
                    );
                }
            }
        }
        if any_unknown && generic.is_empty() && !show_unknown {
            return Err(format!("the release has no {GENERIC} tree to show for trees of unknown kind").into());
        }
        Ok(Self(
            out,
            trunk_profile(),
            default(),
            generic,
            show_unknown,
            reaches,
            one_size,
            orange,
        ))
    }

    /// How tall a placed object is if it is a tree.
    pub fn tree_height(&self, o: &crate::tile::StreetObject) -> Option<f32> {
        match self.0.get(&(o.kind, o.variant, o.model))? {
            Source::Tree { height_m, .. } => Some(height_m * o.scale),
            Source::Solid(_) | Source::Structure(..) => None,
        }
    }

    /// The model shown for a placed one, and how many times its size.
    fn shown(&self, placed: (usize, usize, usize), heading: usize) -> ((usize, usize, usize), f32) {
        let height = |key| match self.0.get(&key) {
            Some(Source::Tree { height_m, known, .. }) => Some((*height_m, *known)),
            _ => None,
        };
        let Some((wanted, known)) = height(placed) else {
            return (placed, 1.0);
        };
        let mut key = placed;
        if !known && !self.3.is_empty() {
            key = self.3[heading % self.3.len()];
        }
        if let Some(one) = self.6.get(&key) {
            key.2 = *one;
        }
        (key, wanted / height(key).expect("a tree file gives a tree").0)
    }

    /// How many tree files are still on their way.
    pub fn coming(&self) -> usize {
        self.2.len()
    }

    /// Whether a tree around the start is on its way. One that failed is not waited for.
    pub fn holds_opening(&self) -> bool {
        self.2.iter().any(|c| c.opening && c.failed.is_none())
    }

    /// `farther`: how many times the usual distance things are drawn to. `opening`: the tile is one the
    /// start is not shown without.
    pub fn spawn(
        &mut self,
        commands: &mut Commands,
        root: Entity,
        visual: Entity,
        tile: &Tile,
        server: &AssetServer,
        farther: f32,
        opening: bool,
    ) {
        let within = |near: f32, far: f32| within(near * farther, far * farther);
        let size = tile.id.size_m().as_vec2();
        let mut cluster = crate::clusters::TileModels::default();
        for o in &tile.objects {
            let (key, larger) = self.shown((o.kind, o.variant, o.model), o.heading as usize);
            let scale = o.scale * larger;
            let Some(source) = self.0.get_mut(&key) else {
                error!(
                    "tile {:?} places object {}/{}/{}, which the release does not have",
                    tile.id, o.kind, o.variant, o.model
                );
                commands.trigger(crate::IncompleteScene);
                continue;
            };
            let at = Vec3::new(o.at[0] * size.x, o.at[1], o.at[2] * size.y);
            let turn = Quat::from_rotation_y(-(o.heading as f32) / 65536.0 * TAU);
            let place = Transform {
                translation: at,
                rotation: turn,
                scale: Vec3::splat(scale),
            };
            let part = |commands: &mut Commands,
                        mesh: &Handle<Mesh>,
                        material: &Handle<StandardMaterial>,
                        range: VisibilityRange,
                        place: Transform,
                        shadow: bool| {
                let mut e = commands.spawn((
                    Mesh3d(mesh.clone()),
                    MeshMaterial3d(material.clone()),
                    range,
                    place,
                    ChildOf(visual),
                ));
                if !shadow {
                    e.insert(NotShadowCaster);
                }
                e.id()
            };
            let collision = match source {
                Source::Structure(levels, bounds, boxes, kit, compact) => {
                    if *kit != o.facade.is_some() {
                        error!("tile {:?} mismatched building kit", tile.id);
                        commands.trigger(crate::IncompleteScene);
                        continue;
                    }
                    let bounds = o.facade.as_ref().map_or(*bounds, crate::facade::Facade::bounds);
                    if levels.is_empty() {
                        commands.trigger(crate::IncompleteScene);
                    } else if *compact {
                        cluster.add(levels, bounds, place, farther);
                    } else {
                        commands.spawn((
                            crate::structures::Instance::new(levels, bounds, farther).with_facade(o.facade.clone()),
                            place,
                            Visibility::default(),
                            ChildOf(visual),
                        ));
                    }
                    if tile.id.level == FINEST {
                        if let Some(facade) = &o.facade {
                            match facade.collider() {
                                Ok(collider) => {
                                    commands.spawn((collider, place, ChildOf(root)));
                                }
                                Err(err) => {
                                    error!("tile {:?}: {err}", tile.id);
                                    commands.trigger(crate::IncompleteScene);
                                }
                            }
                        }
                        for shape in boxes {
                            let (collider, centre) = shape.collider(scale);
                            commands.spawn((
                                collider,
                                Transform::from_translation(at + turn * centre).with_rotation(turn),
                                ChildOf(root),
                            ));
                        }
                    }
                    continue;
                }
                Source::Solid(model) => {
                    for (mesh, material) in &model.parts {
                        part(commands, mesh, material, within(0.0, model.draw_m), place, model.shadow);
                    }
                    &model.collision
                }
                Source::Tree {
                    file: None, collision, ..
                } => {
                    commands.trigger(crate::IncompleteScene);
                    collision
                }
                Source::Tree {
                    file: Some(file),
                    asked,
                    bark,
                    stem,
                    crowns,
                    colours,
                    known: _,
                    height_m: _,
                    draw_m,
                    shadow,
                    collision,
                } => {
                    let guessed = self.7.as_ref().filter(|_| o.flags & PLACE_GUESSED != 0);
                    let [brown, leaves, trunk] = colours.each_ref().map(|own| guessed.unwrap_or(own));
                    if !*asked {
                        *asked = true;
                        if opening {
                            *file = ahead(file);
                        }
                        self.2.push(Coming {
                            key,
                            file: server.load(file.clone()),
                            failed: None,
                            opening,
                        });
                    }
                    part(commands, bark, brown, within(0.0, BARK_REACH), place, *shadow);
                    // The far crown's shadow is as good, for a quarter of the leaves.
                    part(commands, &crowns[0], leaves, within(0.0, LEAF_REACH), place, false);
                    if *shadow {
                        let shade = part(commands, &crowns[1], leaves, within(0.0, LEAF_REACH), place, true);
                        commands.entity(shade).insert(RenderLayers::layer(SHADOW_ONLY));
                    }
                    let mut from = LEAF_REACH;
                    for (crown, (_, reach)) in crowns[1..].iter().zip(THINNED) {
                        let to = reach.min(*draw_m);
                        if from < to {
                            part(commands, crown, leaves, within(from, to), place, *shadow);
                        }
                        from = to;
                    }
                    if let Some(Shape::Cylinder { .. }) = collision {
                        part(commands, stem, trunk, within(BARK_REACH, *draw_m), place, *shadow);
                    }
                    collision
                }
            };
            if tile.id.level == FINEST
                && let Some(shape) = collision
            {
                let (collider, centre) = shape.collider(scale);
                commands.spawn((
                    collider,
                    Transform::from_translation(at + turn * centre).with_rotation(turn),
                    ChildOf(root),
                ));
            }
        }
        if !cluster.is_empty() {
            commands.entity(visual).insert(cluster);
        }
    }
}

/// The one of middle height.
fn middle(mut heights: Vec<(usize, f32)>) -> Option<usize> {
    heights.sort_by(|a, b| a.1.total_cmp(&b.1));
    heights.get(heights.len() / 2).map(|(i, _)| *i)
}

fn solid_mesh(positions: &[[f32; 3]], group: &Group) -> Mesh {
    let corners: Vec<_> = group.triangles.iter().flatten().map(|i| positions[*i]).collect();
    let indices = (0..corners.len() as u32).collect();
    let mut mesh = Mesh::new(
        PrimitiveTopology::TriangleList,
        RenderAssetUsages::RENDER_WORLD | RenderAssetUsages::MAIN_WORLD,
    )
    .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, corners)
    .with_inserted_indices(Indices::U32(indices))
    .with_duplicated_vertices()
    .with_computed_flat_normals();
    crate::finish::project(&mut mesh);
    mesh
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{
        asset::io::{
            AssetSourceBuilder, AssetSourceId,
            memory::{Dir, MemoryAssetReader},
        },
        image::{CompressedImageFormatSupport, CompressedImageFormats},
        render::{RenderPlugin, settings::WgpuSettings},
    };
    use serde_json::json;

    #[test]
    fn facade_layout_must_match_the_kit() {
        for layout in [
            None,
            Some(1),
            Some(2),
            Some(3),
            Some(4),
            Some(5),
            Some(6),
            Some(7),
            Some(8),
        ] {
            let kit: Variant = serde_json::from_value(json!({
                "index":0, "name":"street-front", "config":{"family":"facade","layout":layout},
                "lods":[{"file":"kit.glb","until_m":35,"bytes":512}]
            }))
            .unwrap();
            let hashes = HashMap::from([("models/structures/kit.glb".to_owned(), "a".repeat(64))]);
            assert_eq!(kit.structure_levels(2000., &hashes).is_ok(), layout == Some(8));
        }
    }

    #[test]
    fn the_opening_kit_gets_priority_with_the_same_underlying_object() {
        use bevy::asset::io::AssetReader;
        let kit: Variant = serde_json::from_value(json!({
            "index": 0, "name": "bay", "config": {"family":"facade","layout":8},
            "lods":[{"file":"bay.glb","until_m":35,"bytes":512}]
        }))
        .unwrap();
        let hashes = HashMap::from([("models/structures/bay.glb".to_owned(), "assets/models/bay".to_owned())]);
        let levels = kit.structure_levels(2000., &hashes).unwrap().unwrap();
        let path = levels[0].1.strip_prefix("world://").unwrap();
        assert_eq!(path, "ahead/assets/models/bay.glb");
        let dir = Dir::default();
        dir.insert_asset("assets/models/bay.glb".as_ref(), tree_file());
        let reader = crate::mips::Prepared::world(Box::new(MemoryAssetReader { root: dir }));
        for path in [path, "simplest/assets/models/bay.glb", "assets/models/bay.glb"] {
            bevy::tasks::block_on(reader.read(path.as_ref())).unwrap();
        }
    }

    #[test]
    fn oversize_levels_never_enter_the_load_or_retry_queue() {
        let limit = 10 * 1024 * 1024;
        let tower: Variant = serde_json::from_value(json!({
            "index": 0, "name": "tower", "bounds_m": [[0,0,0],[1,1,1]],
            "lods": [
                {"file":"near.glb","until_m":40,"bytes":limit + 1},
                {"file":"middle.glb","until_m":200,"bytes":limit},
                {"file":"far.glb","until_m":500,"bytes":limit + 2},
                {"file":"horizon.glb","until_m":2000,"bytes":500}
            ]
        }))
        .unwrap();
        let mut hashes = HashMap::default();
        assert!(tower.structure_levels(2000., &hashes).unwrap().is_none());
        for level in &tower.lods {
            hashes.insert(
                format!("models/structures/{}", level.file),
                level.file.trim_end_matches(".glb").to_owned(),
            );
        }
        let levels = tower.structure_levels(2000., &hashes).unwrap().unwrap();
        assert_eq!(
            levels,
            [
                (200., object("middle", "glb")),
                (2000., "world://simplest/horizon.glb".to_owned())
            ]
        );
        hashes.remove("models/structures/near.glb");
        assert!(tower.structure_levels(2000., &hashes).is_err());
    }

    #[test]
    fn distant_wood_reaches_a_high_offset_crown_and_keeps_its_foot() {
        let crown = Mesh::new(PrimitiveTopology::TriangleList, DRAWN).with_inserted_attribute(
            Mesh::ATTRIBUTE_POSITION,
            vec![[1.5f32, 8., -1.], [2.5, 8., -1.], [2., 10., -1.]],
        );
        let stem = far_trunk(trunk_profile(), &crown, 0.2).unwrap();
        let Some(VertexAttributeValues::Float32x3(p)) = stem.attribute(Mesh::ATTRIBUTE_POSITION) else {
            panic!()
        };
        let top = p.iter().map(|v| v[1]).fold(0., f32::max);
        assert_eq!(p.iter().map(|v| v[1]).fold(top, f32::min), 0.);
        assert!((8.0..10.0).contains(&top));
        for &[x, y, z] in p {
            if y == 0.0 {
                assert!((x.hypot(z) - 0.2).abs() < 1e-5);
            } else if y == top {
                assert!((x - 2.).hypot(z + 1.) < 0.2);
            }
        }
    }

    #[test]
    fn thinning_reports_a_partial_leaf_triangle() {
        let crown = Mesh::new(PrimitiveTopology::TriangleList, DRAWN)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, vec![[0.0; 3]; 4])
            .with_inserted_indices(Indices::U16(vec![0, 1, 2, 3]));
        assert!(thinned(&crown).is_err());
    }

    #[test]
    fn a_far_crown_has_a_quarter_of_the_leaves_and_the_same_cover() {
        let area = |m: &Mesh| {
            let Some(VertexAttributeValues::Float32x3(p)) = m.attribute(Mesh::ATTRIBUTE_POSITION) else {
                panic!()
            };
            let i: Vec<_> = m.indices().unwrap().iter().map(|i| Vec3::from(p[i])).collect();
            (
                i.len() / 3,
                i.as_chunks::<3>()
                    .0
                    .iter()
                    .map(|t| (t[1] - t[0]).cross(t[2] - t[0]).length() / 2.0)
                    .sum::<f32>(),
            )
        };
        // 2000 separate square leaves.
        let points: Vec<_> = (0..2000)
            .flat_map(|i| [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]].map(|[x, y]| [x + i as f32 * 3.0, y, 0.0]))
            .collect();
        let indices = (0..2000u32)
            .flat_map(|i| [0, 1, 2, 0, 2, 3].map(|c| c + i * 4))
            .collect();
        let near = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, points)
            .with_inserted_indices(Indices::U32(indices));
        let [far, last] = thinned(&near).unwrap();
        assert_eq!(area(&last).0, 250);
        assert!((area(&last).1 - area(&near).1).abs() < 1.0);
        assert_eq!(area(&far).0, 1000);
        assert!((area(&far).1 - area(&near).1).abs() < 1.0);
        assert_eq!(far.count_vertices(), 2000, "the points of the leaves left out go too");
    }

    #[test]
    fn the_middle_size_goes_by_height_not_by_place_in_the_list() {
        assert_eq!(middle(vec![(0, 4.4), (1, 10.1), (2, 3.9)]), Some(0));
        assert_eq!(middle(vec![(1, 6.0)]), Some(1));
        assert_eq!(middle(vec![]), None);
    }

    #[test]
    fn by_touch_one_size_stands_for_all_of_its_species() {
        let tree = |height_m, known| Source::Tree {
            file: default(),
            asked: false,
            bark: default(),
            stem: default(),
            crowns: default(),
            colours: default(),
            known,
            height_m,
            draw_m: 400.0,
            shadow: true,
            collision: None,
        };
        let mut props = Props::default();
        props.0.extend([
            ((16, 1, 0), tree(5.0, true)),
            ((16, 1, 1), tree(10.0, true)),
            ((16, 1, 2), tree(20.0, true)),
            ((16, 2, 0), tree(8.0, false)),
        ]);
        props.3 = vec![(16, 1, 0), (16, 1, 2)];
        assert_eq!(props.shown((16, 1, 2), 0), ((16, 1, 2), 1.0));
        assert_eq!(props.shown((16, 2, 0), 3), ((16, 1, 2), 0.4));
        props.6.insert((16, 1, 2), 1);
        assert_eq!(props.shown((16, 1, 2), 0), ((16, 1, 1), 2.0));
        assert_eq!(props.shown((16, 2, 0), 3), ((16, 1, 1), 0.8));
    }

    /// Trees of unknown kind are a plain ball of flat panels.
    #[test]
    fn a_far_crown_of_large_panels_stays_whole() {
        let ball = Sphere::new(2.0)
            .mesh()
            .uv(16, 10)
            .with_duplicated_vertices()
            .with_computed_flat_normals();
        let panels = ball.count_vertices();
        let ball = ball.with_inserted_indices(Indices::U32((0..panels as u32).collect()));
        let [_, far] = thinned(&ball).unwrap();
        assert_eq!(far.indices().unwrap().len(), panels);
    }

    /// A made-up tree: bark and leaves of 1024 squares each, the leaves blended as real files ask.
    fn tree_file() -> Vec<u8> {
        let mut webp = std::io::Cursor::new(vec![]);
        image::RgbaImage::from_fn(8, 8, |x, _| {
            image::Rgba(if x < 4 { [40, 80, 20, 255] } else { [0, 0, 0, 255] })
        })
        .write_to(&mut webp, image::ImageFormat::WebP)
        .unwrap();
        let corners = (0..1024).flat_map(|i| {
            [[0.0f32, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]].map(|[x, y]| [x + i as f32 * 3.0, y, 0.0])
        });
        let mut buffer: Vec<u8> = corners.flatten().flat_map(f32::to_le_bytes).collect();
        let points = buffer.len();
        buffer.extend(
            (0..1024u16)
                .flat_map(|i| [0, 1, 2, 0, 2, 3].map(|c| c + i * 4))
                .flat_map(u16::to_le_bytes),
        );
        let (drawn, webp) = (buffer.len(), webp.into_inner());
        buffer.extend(&webp);
        let mesh = |material| json!({"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 0}, "indices": 1, "material": material}]});
        let colour = json!({"baseColorTexture": {"index": 0}});
        let json = json!({
            "asset": {"version": "2.0"},
            "scene": 0,
            "scenes": [{"nodes": [0, 1]}],
            "nodes": [{"mesh": 0}, {"mesh": 1}],
            "meshes": [mesh(0), mesh(1)],
            "materials": [
                {"pbrMetallicRoughness": colour},
                {"pbrMetallicRoughness": colour, "alphaMode": "BLEND", "doubleSided": true},
            ],
            "textures": [{"source": 0}],
            "images": [{"bufferView": 2, "mimeType": "image/webp"}],
            "bufferViews": [
                {"buffer": 0, "byteLength": points},
                {"buffer": 0, "byteOffset": points, "byteLength": drawn - points},
                {"buffer": 0, "byteOffset": drawn, "byteLength": webp.len()},
            ],
            "accessors": [
                {"bufferView": 0, "componentType": 5126, "count": 4096, "type": "VEC3",
                 "min": [0, 0, 0], "max": [3070, 1, 0]},
                {"bufferView": 1, "componentType": 5123, "count": 6144, "type": "SCALAR"},
            ],
        });
        crate::mips::glb(json, buffer).unwrap()
    }

    fn model_app(path: &str, bytes: Vec<u8>) -> App {
        let dir = Dir::default();
        dir.insert_asset(path.as_ref(), bytes);
        app_with(dir)
    }

    fn app_with(dir: Dir) -> App {
        let mut app = App::new();
        app.register_asset_source(
            AssetSourceId::Default,
            AssetSourceBuilder::new(move || {
                Box::new(crate::mips::Prepared::models(Box::new(MemoryAssetReader {
                    root: dir.clone(),
                })))
            }),
        )
        .add_plugins((DefaultPlugins
            .set(RenderPlugin {
                render_creation: WgpuSettings {
                    backends: None,
                    ..default()
                }
                .into(),
                ..default()
            })
            .disable::<bevy::winit::WinitPlugin>()
            .disable::<bevy::log::LogPlugin>(),))
        .insert_resource(CompressedImageFormatSupport(CompressedImageFormats::BC))
        .init_resource::<Props>()
        .add_systems(Update, arrive);
        app.finish();
        app.cleanup();

        app
    }

    /// The two surfaces of the tree in one structure mesh, one primitive per material, or just the first.
    fn structure_file(surfaces: usize) -> Vec<u8> {
        let bytes = tree_file();
        let crate::tile::Glb { mut json, bin, .. } = crate::tile::Glb::open(&bytes).unwrap();
        let mut second = json["meshes"].as_array_mut().unwrap().pop().unwrap();
        let parts = json["meshes"][0]["primitives"].as_array_mut().unwrap();
        parts.push(second["primitives"][0].take());
        parts.truncate(surfaces);
        json["materials"].as_array_mut().unwrap().truncate(surfaces);
        json["nodes"].as_array_mut().unwrap().pop();
        json["scenes"][0]["nodes"] = json!([0]);
        crate::mips::glb(json, bin.to_vec()).unwrap()
    }

    #[test]
    fn the_simplest_version_stands_until_the_closer_one_comes() {
        let dir = Dir::default();
        dir.insert_asset("far.glb".as_ref(), structure_file(1));
        // The store has the closer one only later: until then every try for it fails.
        let mut app = app_with(dir.clone());
        app.init_resource::<crate::look::Programs>()
            .add_systems(Update, crate::structures::select);
        app.world_mut()
            .resource_mut::<Time<Virtual>>()
            .set_max_delta(std::time::Duration::MAX);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        let levels = [(40., "near.glb"), (200., "middle.glb"), (2000., "far.glb")].map(|(m, f)| (m, f.to_owned()));
        let level = crate::structures::Instance::new(&levels, default(), 1.);
        let tower = app.world_mut().spawn((level, Transform::default())).id();
        // How many parts each version seen now has.
        let children = |app: &App, id| -> Vec<Entity> {
            let all = app.world().get::<Children>(id);
            all.into_iter().flatten().copied().collect()
        };
        let drawn = |app: &App| -> Vec<usize> {
            let mut versions = children(app, tower);
            versions.retain(|id| app.world().get::<Transform>(*id).unwrap().scale == Vec3::ONE);
            versions
                .into_iter()
                .map(|version| children(app, version).len())
                .collect()
        };
        let until = |app: &mut App, parts, before: &[usize]| {
            for _ in 0..1000 {
                app.update();
                if drawn(app) == [parts] {
                    return;
                }
                assert_eq!(drawn(app), before, "one version at a time, and never none in between");
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            panic!("the version of {parts} parts never stood");
        };
        until(&mut app, 1, &[]);
        let building = |app: &App| app.world().get::<crate::structures::Instance>(tower).unwrap().loading();
        assert!(building(&app), "the closer one is still wanted");
        dir.insert_asset("near.glb".as_ref(), structure_file(2));
        let later = std::time::Duration::from_secs_f32(crate::stream::RETRY_S + 1.0);
        app.insert_resource(bevy::time::TimeUpdateStrategy::ManualDuration(later));
        // It is there, but a program that draws it is not built yet.
        let missing = app.world().resource::<crate::look::Programs>().missing.clone();
        missing.store(true, std::sync::atomic::Ordering::Relaxed);
        for _ in 0..1000 {
            app.update();
            assert_eq!(drawn(&app), [1], "what cannot be drawn yet replaces nothing");
            if children(&app, tower).len() == 2 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        for _ in 0..50 {
            app.update();
            assert_eq!((drawn(&app), children(&app, tower).len()), (vec![1], 2));
        }
        missing.store(false, std::sync::atomic::Ordering::Relaxed);
        until(&mut app, 2, &[1]);
        assert!(!building(&app));
        for _ in 0..5 {
            app.update();
        }
        assert_eq!(drawn(&app), [2]);
        let mut always = app.world_mut().query::<&bevy::camera::visibility::NoFrustumCulling>();
        assert_eq!(always.iter(app.world()).count(), 0, "out of view it is not drawn");
        let files = app.world().resource::<Assets<Gltf>>();
        assert_eq!(files.len(), 1, "what nobody sees any more is let go");
    }

    #[test]
    fn a_structure_waits_for_every_mesh_in_the_upload_queue() {
        let mut app = model_app("arch.glb", structure_file(2));
        app.init_resource::<crate::upload::Submitted>()
            .init_resource::<crate::look::Programs>()
            .add_systems(Update, crate::structures::select);
        app.world_mut().spawn((Camera3d::default(), Transform::default()));
        let level = crate::structures::Instance::new(&[(100., "arch.glb".to_owned())], default(), 1.);
        let arch = app.world_mut().spawn((level, Transform::default())).id();
        let loaded = |app: &App| app.world().resource::<Assets<GltfMesh>>().iter().next().is_some();
        for _ in 0..500 {
            app.update();
            if loaded(&app) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let (_, mesh) = app.world().resource::<Assets<GltfMesh>>().iter().next().unwrap();
        let ids = mesh.primitives.iter().map(|p| p.mesh.id()).collect::<Vec<_>>();
        assert_eq!(ids.len(), 2);
        for (i, id) in ids.into_iter().enumerate() {
            app.world_mut()
                .resource_mut::<crate::upload::Submitted>()
                .meshes
                .insert(id);
            app.update();
            assert_eq!(app.world().get::<Children>(arch).is_some(), i == 1);
        }
    }

    #[test]
    fn a_tree_arrives_whole_with_leaves_cut_out_and_smaller_textures() {
        let mut app = model_app("tree.glb", tree_file());
        let handle = app.world().resource::<AssetServer>().load("tree.glb");
        let meshes = app.world().resource::<Assets<Mesh>>();
        let (bark, stem, crowns) = (
            meshes.reserve_handle(),
            meshes.reserve_handle(),
            std::array::from_fn(|_| meshes.reserve_handle()),
        );
        let bark_map = app.world().resource::<Assets<Image>>().reserve_handle();
        let mut materials = app.world_mut().resource_mut::<Assets<StandardMaterial>>();
        let colours = [
            materials.reserve_handle(),
            materials.reserve_handle(),
            materials.add(StandardMaterial {
                base_color_texture: Some(bark_map.clone()),
                ..default()
            }),
        ];
        let tree = Source::Tree {
            file: Some("tree.glb".into()),
            asked: true,
            bark: bark.clone(),
            stem: stem.clone(),
            crowns: Clone::clone(&crowns),
            colours: colours.clone(),
            known: true,
            height_m: 8.0,
            draw_m: 100.0,
            shadow: true,
            collision: Some(Shape::Cylinder {
                radius_m: 0.2,
                height_m: 3.2,
                centre_m: Vec3::Y * 1.6,
            }),
        };
        let mut props = app.world_mut().resource_mut::<Props>();
        props.1 = trunk_profile();
        props.0.insert((0, 0, 0), tree);
        props.2.push(Coming {
            key: (0, 0, 0),
            file: handle,
            failed: None,
            opening: true,
        });
        assert!(props.holds_opening());

        let small_copies = |app: &App| {
            let leaves = app.world().resource::<Assets<StandardMaterial>>().get(&colours[1])?;
            let images = app.world().resource::<Assets<Image>>();
            Some(
                images
                    .get(leaves.base_color_texture.as_ref()?)?
                    .texture_descriptor
                    .mip_level_count,
            )
        };
        for _ in 0..500 {
            app.update();
            if small_copies(&app) == Some(4) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(small_copies(&app), Some(4), "8, 4, 2 and 1 texels wide");
        let leaves = app
            .world()
            .resource::<Assets<StandardMaterial>>()
            .get(&colours[1])
            .unwrap();
        assert_eq!(leaves.alpha_mode, AlphaMode::Mask(0.4));
        let map = leaves.base_color_texture.as_ref().unwrap();
        let map = app.world().resource::<Assets<Image>>().get(map).unwrap();
        assert_eq!(map.asset_usage, DRAWN, "the main memory keeps no copy");
        let trunk = app
            .world()
            .resource::<Assets<StandardMaterial>>()
            .get(&colours[2])
            .unwrap();
        let detailed = app
            .world()
            .resource::<Assets<StandardMaterial>>()
            .get(&colours[0])
            .unwrap();
        assert_eq!(trunk.base_color_texture, Some(bark_map));
        assert_ne!(trunk.base_color_texture, detailed.base_color_texture);
        assert_eq!(trunk.base_color.to_srgba().to_u8_array(), [40, 80, 20, 255]);
        let meshes = app.world().resource::<Assets<Mesh>>();
        assert!(meshes.get(&stem).unwrap().indices().unwrap().len() < 40 * 3);
        let squares = |h| meshes.get(h).unwrap().indices().unwrap().len() / 6;
        assert_eq!(
            (squares(&bark), crowns.each_ref().map(squares)),
            (1024, [1024, 256, 64])
        );
        for h in [&bark].into_iter().chain(&crowns) {
            assert_eq!(
                meshes.get(h).unwrap().get_vertex_size(),
                12,
                "8 bytes of position, 4 of normal"
            );
        }
        assert_eq!(app.world().resource::<Props>().coming(), 0);
        assert!(!app.world().resource::<Props>().holds_opening());
    }

    #[test]
    fn a_tree_around_the_start_goes_ahead_and_holds_the_cover_unless_it_fails() {
        for opening in [true, false] {
            let mut app = model_app("tree.glb", tree_file());
            let world = app.world_mut();
            let (root, visual) = (world.spawn_empty().id(), world.spawn_empty().id());
            let server = world.resource::<AssetServer>().clone();
            let mut props = Props::default();
            let tree = Source::Tree {
                // The store does not have it.
                file: Some(object("missing", "glb")),
                asked: false,
                bark: default(),
                stem: default(),
                crowns: default(),
                colours: default(),
                known: true,
                height_m: 8.0,
                draw_m: 100.0,
                shadow: true,
                collision: None,
            };
            props.0.insert((0, 0, 0), tree);
            let tree = crate::tile::StreetObject {
                facade: None,
                kind: 0,
                variant: 0,
                model: 0,
                flags: 0,
                heading: 0,
                scale: 1.0,
                at: [0.5, 0.0, 0.5],
            };
            let tile = Tile {
                id: crate::geo::TileId {
                    level: FINEST,
                    x: 0,
                    y: 0,
                },
                inspection: None,
                parts: vec![],
                colliders: vec![],
                fixtures: vec![],
                objects: vec![tree],
                ground: default(),
                decks: vec![],
                shore: default(),
                wells: vec![None],
                grass: vec![],
                relief: default(),
                floor: 0.0,
                top: 0.0,
            };
            props.spawn(&mut world.commands(), root, visual, &tile, &server, 1.0, opening);
            let asked = props.2[0].file.path().unwrap().to_string();
            assert_eq!(asked.contains("ahead/"), opening, "{asked}");
            assert_eq!(props.holds_opening(), opening);
            world.insert_resource(props);
            for _ in 0..500 {
                app.update();
                if app.world().resource::<Props>().2[0].failed.is_some() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            let props = app.world().resource::<Props>();
            assert_eq!((props.coming(), props.holds_opening()), (1, false));
        }
    }
}
