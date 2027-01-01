//! Decodes a world tile (docs/TILES3D_FORMAT.md) into meshes and colliders, off the main thread.

pub(crate) mod fence;

use std::sync::Arc;

use bevy::{
    asset::{AssetLoader, LoadContext, RenderAssetUsages, io::Reader},
    camera::primitives::Aabb,
    math::Vec3A,
    mesh::{
        AttributeQuantization, Indices, MeshAttributeCompressionFlags, MeshCompressionArgs, MeshVertexAttribute,
        PrimitiveTopology, VertexAttributeValues,
    },
    platform::collections::{HashMap, HashSet},
    prelude::*,
    shape::{Aabb2d, Aabb3d},
};
use bevy_3d_tiles_prepare::meshopt::decode_buffer_view;
use bevy_rapier3d::prelude::Collider;
use meshopt_rs::simplify::simplify;
use rapier3d::geometry::{SharedShape, TriMeshFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::street::{FURNISHED, INFERRED_CLIFF, LINED, SHORE};
use crate::{
    geo::{COARSEST, FINEST, TileId},
    plan::Plan,
    release::Error,
    verge::{Cover, Triangle},
    work::{Job, plain},
};

/// What a surface is made of. Equal surfaces share one material across the world.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Surface {
    pub name: String,
    /// Linear RGB, roughness and metalness, in 1/65535ths.
    pub values: [u16; 5],
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StreetObject {
    #[serde(default)]
    pub facade: Option<crate::facade::Facade>,
    pub kind: usize,
    pub variant: usize,
    pub model: usize,
    /// What of it is a guess, a bit each (docs/CHUNK_FORMAT.md).
    pub flags: u8,
    /// 65536ths of a turn clockwise from north.
    pub heading: u32,
    pub scale: f32,
    /// East fraction, height in metres, south fraction.
    pub at: [f32; 3],
}

/// Architectural lights live with the near tile. Like buildings their
/// horizontal coordinates can extend beyond the tile that owns them.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Fixture {
    pub at: [f32; 3],
    pub rgb: [u8; 3],
    pub energy: f32,
    pub range_m: f32,
    pub cone_deg: Option<f32>,
}

fn fixtures(extras: &Value, id: TileId) -> Result<Vec<Fixture>, Error> {
    let Some(value) = extras.get("lights") else {
        return Ok(vec![]);
    };
    let lights: Vec<Fixture> = serde_json::from_value(value.clone()).map_err(|e| format!("{id:?}: lights: {e}"))?;
    if id.level != FINEST || lights.is_empty() {
        return Err(format!("{id:?}: lights require a nonempty array on a finest tile").into());
    }
    for (i, light) in lights.iter().enumerate() {
        let positive = |n: f32| n.is_finite() && n > 0.0;
        if !light.at.iter().all(|n| n.is_finite())
            || !positive(light.energy)
            || !positive(light.range_m)
            || light.cone_deg.is_some_and(|a| !positive(a) || a >= 90.0)
            || value[i].get("cone_deg").is_some_and(Value::is_null)
        {
            return Err(format!("{id:?}: invalid position, energy, range or cone at lights[{i}]").into());
        }
    }
    Ok(lights)
}

/// A decoded tile, in metres east, up and south of its north-west corner.
#[derive(Asset, TypePath)]
pub struct Tile {
    pub id: TileId,
    #[cfg(not(target_arch = "wasm32"))]
    pub inspection: Option<crate::film::Geometry>,
    /// Each with the box it fills, so that Bevy need not go through its points again.
    pub parts: Vec<(Handle<Mesh>, Aabb, Surface)>,
    pub colliders: Vec<Collider>,
    pub fixtures: Vec<Fixture>,
    pub objects: Vec<StreetObject>,
    /// The open ground, for standing things on it.
    pub ground: Arc<Vec<Triangle>>,
    /// The tops of its piers and bridges, for things with no ground under them. Only where things stand.
    pub decks: Vec<[Vec3; 3]>,
    /// The drop from the edge of the land into the sea.
    pub shore: Arc<Vec<[Vec3; 3]>>,
    /// Of each object, where a street tree there would have its square of soil. Only in the finest tiles.
    pub wells: Vec<Option<Transform>>,
    /// The grass, ivy and shrubs that can grow on it.
    pub grass: Vec<crate::verge::Patch>,
    /// All it draws, of a tile so wide that its lowest point does not say how high the ground is in it.
    pub relief: Arc<Vec<[Vec3; 3]>>,
    /// The heights of its lowest point and its highest.
    pub floor: f32,
    pub top: f32,
}

#[derive(Default, TypePath)]
pub struct TileLoader {
    #[cfg(not(target_arch = "wasm32"))]
    pub inspect_camera: bool,
    /// Whether things will stand and grow on the ground, and tall steep banks get rock faces.
    pub streets: bool,
}

fn tree_well(ground: &[Triangle], at: Vec2, height: f32) -> Option<Transform> {
    crate::street::well_at(ground, at).filter(|well| (height - well.translation.y).abs() < WALK_M)
}

fn terrace_patches(decks: &mut [Triangle], size: Vec2, plan: Plan) -> Vec<crate::verge::Patch> {
    // A raised pad can mask a lawn. Another storey has an independent garden.
    let height = |face: &Triangle| face.0[0].y;
    decks.sort_by(|a, b| height(a).total_cmp(&height(b)));
    let mut patches = Vec::new();
    let mut remaining = &decks[..];
    while let Some(first) = remaining.first() {
        let end = remaining.partition_point(|t| height(t) - height(first) < WALK_M);
        patches.extend(crate::verge::patches(&remaining[..end], &[], size, plan));
        remaining = &remaining[end..];
    }
    patches
}

impl AssetLoader for TileLoader {
    type Asset = Tile;
    type Settings = ();
    type Error = Error;

    async fn load(&self, reader: &mut dyn Reader, _: &(), ctx: &mut LoadContext<'_>) -> Result<Tile, Error> {
        let mut bytes = Vec::new();
        reader.read_to_end(&mut bytes).await?;
        let tile = if self.streets {
            crate::work::run::<Unpack<true>>(bytes).await?
        } else {
            crate::work::run::<Unpack<false>>(bytes).await?
        };
        let (id, parts) = (tile.id, tile.parts);
        let ground: Vec<Triangle> = tile.ground.into_iter().zip(tile.covers).collect();
        #[cfg(not(target_arch = "wasm32"))]
        let inspection = self.inspect_camera.then(|| {
            crate::film::Geometry::new(parts.iter().map(|p| {
                let near = p.mesh.near.iter().map(|i| u32::from(*i));
                (
                    &p.surface,
                    p.mesh.points(),
                    near.chain(p.mesh.far.iter().copied()).collect(),
                )
            }))
        });
        let parts: Vec<_> = parts
            .into_iter()
            .enumerate()
            .map(|(i, Drawn { surface, bounds, mesh })| {
                let bounds = Aabb::from_min_max(bounds[0], bounds[1]);
                let mesh = mesh.mesh();
                (ctx.add_labeled_asset(format!("part{i}"), mesh), bounds, surface)
            })
            .collect();
        let floor = parts.iter().map(|(_, bounds, _)| bounds.min().y).reduce(f32::min);
        let top = parts.iter().map(|(_, bounds, _)| bounds.max().y).reduce(f32::max);
        Ok(Tile {
            id,
            #[cfg(not(target_arch = "wasm32"))]
            inspection,
            ground: ground.into(),
            decks: tile.decks,
            shore: tile.shore.into(),
            relief: tile.relief.into(),
            grass: tile.grass,
            wells: tile.wells.into_iter().map(|w| w.map(|well| well.0)).collect(),
            floor: floor.unwrap_or_default(),
            top: top.unwrap_or_default(),
            parts,
            colliders: tile.colliders.into_iter().map(Collider::from).collect(),
            fixtures: tile.fixtures,
            objects: tile.objects,
        })
    }

    fn extensions(&self) -> &[&str] {
        &["tile"]
    }
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Well(#[serde(with = "crate::verge::Pose")] Transform);

/// A tile out of its file, not yet in Bevy's hands.
#[derive(Serialize, Deserialize)]
pub struct Unpacked {
    id: TileId,
    parts: Vec<Drawn>,
    /// The open ground, and the kind of each triangle.
    #[serde(with = "plain")]
    ground: Vec<[Vec3; 3]>,
    covers: Vec<Cover>,
    #[serde(with = "plain")]
    decks: Vec<[Vec3; 3]>,
    grass: Vec<crate::verge::Patch>,
    wells: Vec<Option<Well>>,
    #[serde(with = "plain")]
    shore: Vec<[Vec3; 3]>,
    #[serde(with = "plain")]
    relief: Vec<[Vec3; 3]>,
    colliders: Vec<SharedShape>,
    fixtures: Vec<Fixture>,
    objects: Vec<StreetObject>,
}

/// One surface, as it goes to the graphics card.
#[derive(Serialize, Deserialize)]
struct Drawn {
    surface: Surface,
    bounds: [Vec3; 2],
    mesh: Packed,
}

/// `STREETS`: things will stand and grow on the ground, and tall steep banks get rock faces.
pub struct Unpack<const STREETS: bool>;

impl<const STREETS: bool> Job for Unpack<STREETS> {
    const NAME: &str = if STREETS { "tile" } else { "tile without streets" };
    type Made = Unpacked;

    fn run(bytes: &[u8]) -> Result<Unpacked, Error> {
        let mut glb = Glb::open(bytes)?;
        let extras = glb.json["asset"]["extras"].take();
        let address: Vec<u32> = extras["tile"]
            .as_str()
            .unwrap_or_default()
            .split('/')
            .filter_map(|n| n.parse().ok())
            .collect();
        let &[level, x, y] = &address[..] else {
            return Err("the tile does not say its address".into());
        };
        let id = TileId {
            level: level as u8,
            x,
            y,
        };
        glb.bend = id.bend();
        let alone = extras["alone"] == true;
        let mut parts: HashMap<Surface, Part> = default();
        let mut gardens = HashMap::new();
        let mut decks = vec![];
        for node in glb.list("nodes") {
            if node["name"].as_str().is_some_and(|n| n.ends_with("_0")) {
                for primitive in glb.item("meshes", &node["mesh"])?["primitives"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    let terrace = node["name"] == "pieces_0"
                        && glb.item("materials", &primitive["material"])?["name"]
                            .as_str()
                            .is_some_and(crate::street::is_ground);
                    glb.draw(node, primitive, if terrace { &mut gardens } else { &mut parts })?;
                    if STREETS && id.level >= FURNISHED && node["name"] == "decks_0" {
                        decks.extend(glb.tops(node, primitive)?);
                    }
                }
            }
        }
        let ground = open_ground(&parts);
        inferred(&mut parts, &ground);
        // Ground textures carry on from tile to tile, so all ground of a kind can share one material.
        let plan = Plan::of(id);
        for (_, part) in parts.iter_mut().filter(|(s, _)| crate::street::is_ground(&s.name)) {
            part.lay(plan);
        }
        let mut parts: Vec<_> = parts.into_iter().collect();
        let mut terraces = if STREETS && id.level == FINEST {
            open_ground(&gardens)
        } else {
            vec![]
        };
        let (mut ground, mut shore, mut built) = (vec![], vec![], vec![]);
        if STREETS {
            // First, so that all that stands and grows does so on the rock.
            cliffs(&mut parts, id);
            ground = open_ground(parts.iter().map(|(s, p)| (s, p)));
            shore = parts
                .iter()
                .filter(|(s, _)| s.name == SHORE)
                .flat_map(|(_, p)| {
                    let corners = p.indices.as_chunks::<3>().0.iter();
                    corners.map(|t| t.map(|i| p.positions[i as usize]))
                })
                .collect();
            if id.level == FINEST {
                let solid = |s: &Surface| !crate::street::is_ground(&s.name) && !crate::street::is_water(&s.name);
                let solids = parts.iter().filter(|(s, _)| solid(s)).flat_map(|(_, p)| {
                    let corners = p.indices.as_chunks::<3>().0.iter();
                    corners.map(|t| t.map(|i| p.positions[i as usize]))
                });
                built = crate::verge::built_over(solids.chain(terraces.iter().map(|t| t.0)), id.size_m().as_vec2());
            }
        }
        for (surface, mut part) in gardens {
            part.lay(plan);
            parts.push((surface, part));
        }
        let relief = if id.level < COARSEST {
            let faces = |p: &Part| Vec::from_iter(p.indices.as_chunks::<3>().0.iter().map(|t| t.map(|i| p.positions[i as usize])));
            parts.iter().flat_map(|(_, part)| faces(part)).collect()
        } else {
            vec![]
        };
        // Bare land, all there is of its place, is as solid as it looks.
        let bare = if alone {
            let (mut points, mut triangles) = (vec![], vec![]);
            for (_, part) in &parts {
                let first = points.len() as u32;
                points.extend(&part.positions);
                triangles.extend(part.indices.as_chunks::<3>().0.iter().map(|t| t.map(|i| first + i)));
            }
            Some(solid(points, triangles)?)
        } else {
            None
        };
        // Each lets go of its corners as it is packed, before the solids take their room.
        let all = parts.iter().flat_map(|(_, part)| &part.positions);
        let tile = Aabb::enclosing(all).unwrap_or_default();
        let tile = [tile.min().into(), tile.max().into()];
        let parts = parts
            .into_iter()
            .map(|(surface, part)| {
                let bounds = Aabb::enclosing(&part.positions).unwrap_or_default();
                Drawn {
                    surface,
                    bounds: [bounds.min().into(), bounds.max().into()],
                    mesh: Packed::for_drawing(part.mesh(tile)),
                }
            })
            .collect();
        let mut colliders = Vec::from_iter(bare);
        for node in glb.list("nodes").filter(|_| id.level == FINEST) {
            let geometry = &node["extensions"]["KHR_physics_rigid_bodies"]["collider"]["geometry"];
            if !geometry.is_null() {
                colliders.extend(glb.collider(glb.item("nodes", &geometry["node"])?, geometry["convexHull"] == true)?);
            }
        }
        // What stands in the tile stands on its ground: in the file by the part of its sides.
        let place = |at: &mut [f32; 3]| {
            let size = id.size_m().as_vec2();
            let p = glb.bend.place(Vec3::new(at[0] * size.x, at[1], at[2] * size.y));
            *at = [p.x / size.x, p.y, p.z / size.y];
        };
        let mut objects: Vec<StreetObject> = if extras["objects"].is_null() {
            vec![]
        } else {
            serde_json::from_value(extras["objects"].clone())?
        };
        for object in &mut objects {
            place(&mut object.at);
            if let Some(facade) = &object.facade {
                if object.variant != 0 || object.model != 0 || object.scale != 1. || object.heading > 65535 {
                    return Err(format!("tile {id:?}: invalid facade placement").into());
                }
                facade.validate()?;
            }
        }
        // The dense height grid and separate roof gardens are temporary.
        // Finish planting before handing a tile to the browser's main thread.
        let (mut grass, mut wells) = default();
        if STREETS && id.level == FINEST {
            let size = id.size_m().as_vec2();
            grass = crate::verge::patches(&ground, &built, size, plan);
            grass.extend(terrace_patches(&mut terraces, size, plan));
            wells = objects
                .iter()
                .map(|o| tree_well(&ground, Vec2::new(o.at[0], o.at[2]) * size, o.at[1]).map(Well))
                .collect();
        }
        let (ground, covers) = ground.into_iter().unzip();
        let mut fixtures = fixtures(&extras, id)?;
        for light in &mut fixtures {
            place(&mut light.at);
        }
        Ok(Unpacked {
            id,
            parts,
            ground,
            covers,
            decks,
            grass,
            wells,
            shore,
            relief,
            colliders,
            fixtures,
            objects,
        })
    }
}

/// Tops of kerbs and sidewalks the build inferred.
pub const INFERRED_WALK: &str = "inferred_walk";
/// Other concrete the build inferred: kerb faces, barriers, columns and girders.
pub const INFERRED_CONCRETE: &str = "inferred_concrete";
/// The build marks what it inferred in this orange (255, 128, 0), here in linear light.
pub const INFERRED: [f32; 3] = [1.0, 0.21586, 0.0];
/// A walk is at most this far above the ground it lies on.
const WALK_M: f32 = 0.5;

/// Takes the inferred solids out of the coloured ones, so that they are drawn as the concrete they
/// stand for and things can stand on the walks.
fn inferred(parts: &mut HashMap<Surface, Part>, ground: &[Triangle]) {
    // Most tiles have nothing inferred, and a wide one has many squares.
    let ground = std::cell::LazyCell::new(|| crate::street::GroundGrid::new(ground));
    let mut taken = [Part::default(), Part::default()];
    for part in parts.values_mut().filter(|p| !p.colours.is_empty()) {
        let marked = |i: &u32| {
            let colour = part.colours[*i as usize];
            INFERRED.iter().zip(colour).all(|(a, b)| (a - b).abs() < 0.002)
        };
        let (out, rest): (Vec<[u32; 3]>, Vec<[u32; 3]>) = part
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .partition(|t| t.iter().all(marked));
        if out.is_empty() {
            continue;
        }
        // Vertices can belong to more than one destination. Reuse each
        // source index only within the same part and finish.
        let mut mapping = vec![[u32::MAX; 2]; part.positions.len()];
        for corners in out {
            let at = corners.map(|i| part.positions[i as usize]);
            let middle = (at[0] + at[1] + at[2]) / 3.0;
            let level = corners.iter().all(|i| part.normals[*i as usize].y > 0.8);
            let walk = level && ground.at(middle.xz()).is_some_and(|g| (middle.y - g.0).abs() < WALK_M);
            let destination = usize::from(!walk);
            let to = &mut taken[destination];
            for i in corners.map(|i| i as usize) {
                let slot = &mut mapping[i][destination];
                if *slot != u32::MAX {
                    to.indices.push(*slot);
                    continue;
                }
                *slot = to.positions.len() as u32;
                to.indices.push(*slot);
                to.positions.push(part.positions[i]);
                to.normals.push(part.normals[i]);
                to.uvs.push(part.uvs[i]);
                to.tangents.push(part.tangents[i]);
            }
        }
        part.indices = rest.into_flattened();
    }
    parts.retain(|_, p| !p.indices.is_empty());
    for (name, part) in [INFERRED_WALK, INFERRED_CONCRETE].into_iter().zip(taken) {
        if !part.indices.is_empty() {
            let values = [0.18, 0.173, 0.158, 0.88, 0.0].map(|v: f32| (v * 65535.0) as u16);
            parts.insert(
                Surface {
                    name: name.into(),
                    values,
                },
                part,
            );
        }
    }
}

/// Gives what was inferred its orange back, under a name that no material claims. Of a wood only its
/// outline is known, and all that lies and grows on its floor is inferred. Of yards and land laid
/// open only the use is known, and what they are made of is inferred. Of a lined slope only how smooth
/// it is is known.
pub fn mark(surface: &mut Surface) {
    let inferred = [
        INFERRED_WALK,
        INFERRED_CONCRETE,
        INFERRED_CLIFF,
        "area_wood",
        "area_yard",
        "area_bare",
        "area_concrete",
    ];
    if inferred.contains(&surface.name.as_str()) {
        let [r, g, b] = INFERRED;
        *surface = Surface {
            name: "inferred".into(),
            values: [r, g, b, 0.9, 0.0].map(|v| (v * 65535.0) as u16),
        };
    }
    // Its steep parts alone, which the material finds.
    if surface.name == "terrain" {
        surface.name = crate::street::MARKED_TERRAIN.into();
    }
}

/// Breaks up the tall steep banks of open ground.
fn cliffs(parts: &mut Vec<(Surface, Part)>, id: TileId) {
    let open = |s: &Surface| {
        matches!(
            crate::street::cover(&s.name),
            Some(
                Cover::Unknown
                    | Cover::Soil
                    | Cover::Bare
                    | Cover::Wood
                    | Cover::Scrub
                    | Cover::Marsh
                    | Cover::Rough
                    | Cover::Meadow
                    | Cover::Lawn
            )
        )
    };
    // Whatever was built: roads and paving, and also decks, walls and buildings. To two metres. A lining
    // stands on its own face alone, and the bank beside it stays what it is.
    let built: HashSet<[i32; 4]> = parts
        .iter()
        .filter(|(s, _)| !open(s) && !crate::street::is_water(&s.name) && s.name != LINED)
        .flat_map(|(_, p)| {
            let corners = p.indices.as_chunks::<3>().0.iter();
            corners.map(|t| {
                let [a, b, c] = t.map(|i| p.positions[i as usize].xz() / 2.0);
                let (low, high) = (a.min(b).min(c).floor(), a.max(b).max(c).ceil());
                [low.x, low.y, high.x, high.y].map(|v| v as i32)
            })
        })
        .collect();
    let built: Vec<Rect> = built
        .into_iter()
        .map(|r| {
            let [x, z, right, bottom] = r.map(|v| v as f32 * 2.0);
            Rect::new(x, z, right, bottom)
        })
        .collect();
    let plan = Plan::of(id);
    let mut faces = Part::default();
    // Roots hold the soil of a wood and of scrub, however steep: the map says what grows there, and it is
    // not rock. What the map calls rock is drawn as rock already. Bare land would break into millions of faces.
    let settled = ["area_wood", "area_scrub", "area_rock", crate::street::BARE_LAND];
    for (_, part) in parts
        .iter_mut()
        .filter(|(s, _)| open(s) && !settled.contains(&s.name.as_str()))
    {
        let size = id.size_m().as_vec2();
        let (rest, rock) = crate::cliffs::carve(
            &part.positions,
            &part.indices,
            &built,
            plan,
            (size, id.bend()),
            (FINEST - id.level).saturating_sub(1),
        );
        part.indices = rest;
        for face in rock {
            for (p, normal) in face {
                faces.indices.push(faces.positions.len() as u32);
                faces.positions.push(p);
                faces.normals.push(normal);
                faces.uvs.push(p.xz());
                faces.tangents.push(Vec4::new(1.0, 0.0, 0.0, 1.0));
            }
        }
    }
    if !faces.indices.is_empty() {
        let surface = Surface {
            name: INFERRED_CLIFF.into(),
            // Dry, pale brown rock.
            values: [0.24, 0.20, 0.15, 0.93, 0.0].map(|v: f32| (v * 65535.0) as u16),
        };
        if crate::street::is_ground(&surface.name) {
            faces.lay(plan);
        }
        parts.push((surface, faces));
    }
}

/// The triangles of every surface that things can stand on.
fn open_ground<'a>(parts: impl IntoIterator<Item = (&'a Surface, &'a Part)>) -> Vec<Triangle> {
    parts
        .into_iter()
        // Nothing stands on a wall.
        .filter(|(s, _)| s.name != SHORE)
        .filter_map(|(s, p)| Some((crate::street::cover(&s.name)?, p)))
        .flat_map(|(cover, p)| {
            let corners = p.indices.as_chunks::<3>().0.iter();
            corners.map(move |t| (t.map(|i| p.positions[i as usize]), cover))
        })
        .collect()
}

/// The triangles of one surface, gathered over the tile so it is one draw.
#[derive(Default)]
struct Part {
    positions: Vec<Vec3>,
    normals: Vec<Vec3>,
    uvs: Vec<Vec2>,
    tangents: Vec<Vec4>,
    colours: Vec<[f32; 4]>,
    indices: Vec<u32>,
}

impl Part {
    /// Lays the texture from above. A bank is textured from its side elsewhere, which on ground
    /// would tear every triangle with one steep corner.
    fn lay(&mut self, plan: Plan) {
        self.uvs = self.positions.iter().map(|p| plan.at(p.xz())).collect();
        self.tangents.fill(Vec4::new(1.0, 0.0, 0.0, 1.0));
    }

    /// Positions are rounded within the box of a mesh. Two corners that no triangle uses give all surfaces
    /// of a tile the same box: rounded differently, their edges would no longer meet.
    fn mesh(mut self, tile: [Vec3; 2]) -> Mesh {
        let uv = self.uvs[0];
        self.positions.extend(tile);
        self.normals.extend([Vec3::Y; 2]);
        self.uvs.extend([uv; 2]);
        self.tangents.extend([Vec4::X; 2]);
        if !self.colours.is_empty() {
            self.colours.extend([[1.0; 4]; 2]);
        }
        let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, self.positions)
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, self.normals)
            .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, self.uvs)
            .with_inserted_attribute(Mesh::ATTRIBUTE_TANGENT, self.tangents)
            .with_inserted_indices(Indices::U32(self.indices));
        if !self.colours.is_empty() {
            mesh.insert_attribute(Mesh::ATTRIBUTE_COLOR, self.colours);
        }
        pack(mesh)
    }
}

/// Less than half the size for nothing that shows.
pub fn pack(mut mesh: Mesh) -> Mesh {
    let small = MeshCompressionArgs {
        compress_indices: true,
        // As fine as a tile has them.
        quantize_attributes: (&[(Mesh::ATTRIBUTE_COLOR.id, AttributeQuantization::Unorm16)]).into(),
        compress_attributes: MeshAttributeCompressionFlags::COMPRESS_POSITION
            | MeshAttributeCompressionFlags::COMPRESS_NORMAL
            | MeshAttributeCompressionFlags::COMPRESS_TANGENT
            | MeshAttributeCompressionFlags::COMPRESS_UV0,
    };
    mesh.compress_mesh(&small)
        .expect("a mesh has the numbers it was made with");
    mesh
}

/// Where the corners of a mesh that `pack` made are.
#[cfg(test)]
pub fn unpacked(mesh: &Mesh) -> Vec<Vec3> {
    let Some(VertexAttributeValues::Snorm16x4(points)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        panic!("its positions are not packed")
    };
    let Aabb3d { min, max } = mesh.final_aabb.unwrap();
    placed(points, [min.into(), max.into()])
}

/// Positions as Bevy packs them, back in metres.
#[cfg(not(target_arch = "wasm32"))]
fn placed(points: &[[i16; 4]], [min, max]: [Vec3; 2]) -> Vec<Vec3> {
    points
        .iter()
        .map(|p| {
            let at = Vec3::from([p[0], p[1], p[2]].map(|v| v as f32 / 32767.0));
            (min + max) / 2.0 + at * (max - min) / 2.0
        })
        .collect()
}

/// The numbers of a mesh that `pack` made, on their way from a worker.
#[derive(Default, Serialize, Deserialize)]
pub(crate) struct Packed {
    /// What the positions and the texture coordinates are fractions of.
    corners: [Vec3; 2],
    uv_range: [Vec2; 2],
    #[serde(with = "plain")]
    positions: Vec<[i16; 4]>,
    #[serde(with = "plain")]
    normals: Vec<[i16; 2]>,
    #[serde(with = "plain")]
    uvs: Vec<[u16; 2]>,
    #[serde(with = "plain")]
    tangents: Vec<[i16; 2]>,
    #[serde(with = "plain")]
    colours: Vec<[u16; 4]>,
    /// One of these is empty.
    #[serde(with = "plain")]
    near: Vec<u16>,
    #[serde(with = "plain")]
    far: Vec<u32>,
}

impl Packed {
    // Compact only after quantization, retaining the two end anchors and
    // the original bounds, UV ranges, index order and per-corner attributes.
    fn retain_used(&mut self) {
        let n = self.positions.len();
        let mut map = vec![u32::MAX; n];
        map[n - 2..].fill(0);
        for &i in &self.near {
            map[i as usize] = 0;
        }
        for &i in &self.far {
            map[i as usize] = 0;
        }
        let mut end = 0usize;
        for (i, key) in map.iter_mut().enumerate() {
            if *key != 0 {
                continue;
            }
            *key = end as u32;
            if i != end {
                self.positions[end] = self.positions[i];
                self.normals[end] = self.normals[i];
                self.uvs[end] = self.uvs[i];
                self.tangents[end] = self.tangents[i];
                self.colours[end] = self.colours[i];
            }
            end += 1;
        }
        if end == n {
            return;
        }
        self.positions.truncate(end);
        self.normals.truncate(end);
        self.uvs.truncate(end);
        self.tangents.truncate(end);
        self.colours.truncate(end);
        for i in &mut self.near {
            *i = map[*i as usize] as u16;
        }
        for i in &mut self.far {
            *i = map[*i as usize];
        }
        if !self.far.is_empty() && end <= 65535 {
            self.near = self.far.drain(..).map(|i| i as u16).collect();
        }
    }

    /// Where the corners of its triangles are, without the two that only tell the box.
    #[cfg(not(target_arch = "wasm32"))]
    fn points(&self) -> Vec<Vec3> {
        placed(&self.positions[..self.positions.len() - 2], self.corners)
    }

    pub(crate) fn of(mut mesh: Mesh) -> Self {
        use VertexAttributeValues::*;
        let corners = mesh.final_aabb.unwrap();
        let uvs = if mesh.contains_attribute(Mesh::ATTRIBUTE_UV_0) {
            mesh.final_uv_ranges[0].expect("packed UVs must have bounds")
        } else {
            Aabb2d {
                min: Vec2::ZERO,
                max: Vec2::ZERO,
            }
        };
        let mut packed = Self {
            corners: [corners.min.into(), corners.max.into()],
            uv_range: [uvs.min, uvs.max],
            ..default()
        };
        match mesh.remove_indices() {
            Some(Indices::U16(i)) => packed.near = i,
            Some(Indices::U32(i)) => packed.far = i,
            None => unreachable!("a tile's mesh has indices"),
        }
        let mut take = |a: MeshVertexAttribute| mesh.remove_attribute(a);
        if let Some(Snorm16x4(v)) = take(Mesh::ATTRIBUTE_POSITION) {
            packed.positions = v;
        }
        if let Some(Snorm16x2(v)) = take(Mesh::ATTRIBUTE_NORMAL) {
            packed.normals = v;
        }
        if let Some(Unorm16x2(v)) = take(Mesh::ATTRIBUTE_UV_0) {
            packed.uvs = v;
        }
        if let Some(Snorm16x2(v)) = take(Mesh::ATTRIBUTE_TANGENT) {
            packed.tangents = v;
        }
        if let Some(Unorm16x4(v)) = take(Mesh::ATTRIBUTE_COLOR) {
            packed.colours = v;
        }
        packed
    }
    fn for_drawing(mesh: Mesh) -> Self {
        let mut packed = Self::of(mesh);
        if !packed.colours.is_empty() {
            packed.retain_used();
        }
        packed
    }

    pub(crate) fn mesh(self) -> Mesh {
        use VertexAttributeValues::*;
        // Bevy marks a mesh as packed only where it packs one, so one without a triangle is.
        let mut seed = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, vec![Vec3::ZERO, Vec3::ONE])
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, vec![Vec3::Y; 2])
            .with_inserted_indices(Indices::U16(vec![]));
        if !self.uvs.is_empty() {
            seed.insert_attribute(Mesh::ATTRIBUTE_UV_0, vec![Vec2::ZERO, Vec2::ONE]);
        }
        if !self.tangents.is_empty() {
            seed.insert_attribute(Mesh::ATTRIBUTE_TANGENT, vec![Vec4::X; 2]);
        }
        let mut mesh = pack(seed);
        let [min, max] = self.corners.map(Vec3A::from);
        mesh.final_aabb = Some(Aabb3d { min, max });
        let [min, max] = self.uv_range;
        mesh.final_uv_ranges[0] = (!self.uvs.is_empty()).then_some(Aabb2d { min, max });
        let mut put = |attribute, values: VertexAttributeValues| {
            let format = (&values).into();
            mesh.insert_attribute(MeshVertexAttribute { format, ..attribute }, values);
        };
        put(Mesh::ATTRIBUTE_POSITION, Snorm16x4(self.positions));
        put(Mesh::ATTRIBUTE_NORMAL, Snorm16x2(self.normals));
        if !self.uvs.is_empty() {
            put(Mesh::ATTRIBUTE_UV_0, Unorm16x2(self.uvs));
        }
        if !self.tangents.is_empty() {
            put(Mesh::ATTRIBUTE_TANGENT, Snorm16x2(self.tangents));
        }
        if !self.colours.is_empty() {
            put(Mesh::ATTRIBUTE_COLOR, Unorm16x4(self.colours));
        }
        mesh.insert_indices(if self.far.is_empty() {
            Indices::U16(self.near)
        } else {
            Indices::U32(self.far)
        });
        mesh
    }
}

/// Texture coordinates in metres and their tangent: along a wall, or over the plan of a level surface.
pub(crate) fn mapping(p: Vec3, n: Vec3) -> (Vec2, Vec4) {
    if n.y.abs() < std::f32::consts::FRAC_1_SQRT_2 {
        let flat = Vec2::new(n.x, n.z).normalize_or_zero();
        let right = Vec3::new(flat.y, 0.0, -flat.x);
        (Vec2::new(p.dot(right), -p.y), right.extend(1.0))
    } else {
        (p.xz(), Vec3::X.extend(n.y.signum()))
    }
}

pub struct Glb<'a> {
    pub json: Value,
    pub bin: &'a [u8],
    /// How its positions lie on the Earth: for a tile.
    pub bend: crate::geo::Bend,
}

fn vec3(v: &Value) -> Result<Vec3, Error> {
    Ok(serde_json::from_value::<[f32; 3]>(v.clone())?.into())
}

impl<'a> Glb<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, Error> {
        let word = |o: usize| {
            bytes
                .get(o..o + 4)
                .map(|b| u32::from_le_bytes(b.try_into().unwrap()) as usize)
                .ok_or("tile is cut short")
        };
        if bytes.get(..4) != Some(b"glTF") {
            return Err("not a glTF binary".into());
        }
        let end = 20 + word(12)?;
        let json = serde_json::from_slice(bytes.get(20..end).ok_or("tile is cut short")?)?;
        let bin = bytes.get(end + 8..end + 8 + word(end)?).ok_or("tile is cut short")?;
        Ok(Self {
            json,
            bin,
            bend: default(),
        })
    }

    fn list(&self, kind: &str) -> impl Iterator<Item = &Value> {
        self.json[kind].as_array().into_iter().flatten()
    }

    fn item(&self, kind: &str, index: &Value) -> Result<&Value, Error> {
        index
            .as_u64()
            .and_then(|i| self.json[kind].get(i as usize))
            .ok_or_else(|| format!("{kind} {index} is missing").into())
    }

    /// An accessor's elements as `N` numbers each.
    fn read<T, const N: usize>(
        &self,
        accessor: &Value,
        component: u64,
        get: fn(&[u8]) -> T,
    ) -> Result<Vec<[T; N]>, Error> {
        let accessor = self.item("accessors", accessor)?;
        if accessor["componentType"] != component {
            return Err(format!(
                "accessor component type {} is not {component}",
                accessor["componentType"]
            )
            .into());
        }
        let view = self.item("bufferViews", &accessor["bufferView"])?;
        let packed = &view["extensions"]["EXT_meshopt_compression"];
        let source = if packed.is_null() { view } else { packed };
        let field = |v: &Value, k: &str| v[k].as_u64().unwrap_or(0) as usize;
        let raw = self
            .bin
            .get(field(source, "byteOffset")..field(source, "byteOffset") + field(source, "byteLength"))
            .ok_or("buffer view leaves the file")?;
        let decoded;
        let data = if packed.is_null() {
            raw
        } else {
            let filter = packed["filter"].as_str().unwrap_or("NONE");
            decoded = decode_buffer_view(
                packed["mode"].as_str().unwrap_or_default(),
                filter,
                field(packed, "count"),
                field(packed, "byteStride"),
                raw,
            )?;
            &decoded[..]
        };
        let size = match component {
            5120 | 5121 => 1,
            5123 => 2,
            _ => 4,
        };
        let stride = match (field(view, "byteStride"), packed.is_null()) {
            (0, false) => field(packed, "byteStride"),
            (0, true) => size * N,
            (stride, _) => stride,
        };
        let from = field(accessor, "byteOffset");
        (0..field(accessor, "count"))
            .map(|i| {
                let element = data
                    .get(from + i * stride..from + i * stride + size * N)
                    .ok_or("accessor leaves its buffer view")?;
                Ok(std::array::from_fn(|c| get(&element[c * size..])))
            })
            .collect()
    }

    fn indices(&self, accessor: &Value) -> Result<Vec<u32>, Error> {
        let flat = |v: Vec<[u32; 1]>| v.into_iter().flatten().collect();
        Ok(match self.item("accessors", accessor)?["componentType"].as_u64() {
            Some(5123) => flat(self.read(accessor, 5123, |b| u16_of(b) as u32)?),
            _ => flat(self.read(accessor, 5125, |b| u32::from_le_bytes(b[..4].try_into().unwrap()))?),
        })
    }

    fn positions(&self, node: &Value, primitive: &Value) -> Result<Vec<Vec3>, Error> {
        let flat = self.flat(node, primitive)?;
        Ok(flat.into_iter().map(|p| self.bend.place(p)).collect())
    }

    /// As they are in the file, before they are laid on the Earth.
    fn flat(&self, node: &Value, primitive: &Value) -> Result<Vec<Vec3>, Error> {
        let (t, s) = (vec3(&node["translation"])?, vec3(&node["scale"])?);
        let raw = self.read::<_, 3>(&primitive["attributes"]["POSITION"], 5123, |b| u16_of(b) as f32)?;
        Ok(raw.into_iter().map(|p| t + s * Vec3::from(p)).collect())
    }

    /// The triangles one can stand on: those that face up and are no steeper than a ramp or stairs.
    fn tops(&self, node: &Value, primitive: &Value) -> Result<Vec<[Vec3; 3]>, Error> {
        let positions = self.positions(node, primitive)?;
        let indices = self.indices(&primitive["indices"])?;
        let corners = indices.as_chunks::<3>().0.iter();
        Ok(corners
            .map(|t| t.map(|i| positions[i as usize]))
            .filter(|[a, b, c]| (b - a).cross(c - a).normalize_or_zero().y > 0.7)
            .collect())
    }

    fn draw(&self, node: &Value, primitive: &Value, parts: &mut HashMap<Surface, Part>) -> Result<(), Error> {
        let material = self.item("materials", &primitive["material"])?;
        let pbr = &material["pbrMetallicRoughness"];
        let unit = |v: &Value| (v.as_f64().unwrap_or(1.0) * 65535.0).round() as u16;
        let colour = &pbr["baseColorFactor"];
        let surface = Surface {
            name: material["name"].as_str().ok_or("a material has no name")?.to_owned(),
            values: [
                unit(&colour[0]),
                unit(&colour[1]),
                unit(&colour[2]),
                unit(&pbr["roughnessFactor"]),
                unit(&pbr["metallicFactor"]),
            ],
        };
        let flat = self.flat(node, primitive)?;
        let positions: Vec<_> = flat.iter().map(|p| self.bend.place(*p)).collect();
        let indices = self.indices(&primitive["indices"])?;
        if let Some(finish) = fence::sheet(&surface.name) {
            if node["name"] != "barriers_fence_0" {
                return Err("chain-link outside a fence node".into());
            }
            return fence::draw(finish, &positions, &indices, surface, parts);
        }
        // For horizontal swatches use one basis per mapped feature. Cancel
        // internal diagonals so the tessellation cannot set the grain.
        let mut basis = HashMap::<usize, Vec2>::default();
        let mut remap = Vec::new();
        if surface.name.starts_with("swatch_roof_flat") {
            // Material groups share the original accessors. Upload only referenced vertices.
            remap.resize(positions.len(), u32::MAX);
            for &index in &indices {
                *remap.get_mut(index as usize).ok_or("roof index outside mesh")? = 0;
            }
            let mut edges = HashSet::<(usize, usize)>::default();
            for t in indices.chunks_exact(3) {
                for j in 0..3 {
                    let a = t[j] as usize;
                    let b = t[(j + 1) % 3] as usize;
                    let edge = (a.min(b), a.max(b));
                    if !edges.insert(edge) {
                        edges.remove(&edge);
                    }
                }
            }
            let attr = &primitive["attributes"]["_FEATURE_ID_0"];
            let feature: Vec<_> = match self.item("accessors", attr)?["componentType"].as_u64() {
                Some(5121) => self.read::<_, 1>(attr, 5121, |b| b[0] as usize)?,
                Some(5123) => self.read::<_, 1>(attr, 5123, |b| u16_of(b) as usize)?,
                _ => return Err("unexpected roof feature width".into()),
            };
            if feature.len() != positions.len() {
                return Err("roof feature count differs from positions".into());
            }
            let mut longest = HashMap::<usize, (f32, Vec2)>::default();
            let mut boundary: Vec<_> = edges.into_iter().collect();
            boundary.sort_unstable();
            for (a, b) in boundary {
                let d = (positions[b] - positions[a]).xz();
                let m = longest.entry(feature[a][0]).or_insert((0.0, Vec2::X));
                if d.length_squared() > m.0 {
                    let axis = d.normalize();
                    *m = (d.length_squared(), if axis.x < 0.0 { -axis } else { axis });
                }
            }
            for (i, [f]) in feature.into_iter().enumerate() {
                if let Some((_, axis)) = longest.get(&f) {
                    basis.insert(i, *axis);
                }
            }
        }
        let part = parts.entry(surface).or_default();
        let first = part.positions.len() as u32;
        let scale = vec3(&node["scale"])?;
        for (i, (p, n)) in positions
            .iter()
            .zip(self.read::<_, 3>(&primitive["attributes"]["NORMAL"], 5120, |b| b[0] as i8 as f32)?)
            .enumerate()
        {
            if !remap.is_empty() {
                if remap[i] == u32::MAX {
                    continue;
                }
                remap[i] = part.positions.len() as u32 - first;
            }
            let normal = self.bend.turn(flat[i], (Vec3::from(n) / scale).normalize_or(Vec3::Y));
            let (uv, tangent) = if let Some(axis) = basis.get(&i)
                && normal.y > 0.99
            {
                (
                    Vec2::new(axis.dot(p.xz()), axis.perp_dot(p.xz())),
                    Vec4::new(axis.x, 0., axis.y, -1.),
                )
            } else {
                mapping(*p, normal)
            };
            part.positions.push(*p);
            part.normals.push(normal);
            part.uvs.push(uv);
            part.tangents.push(tangent);
        }

        let colours = &primitive["attributes"]["COLOR_0"];
        if !colours.is_null() {
            let colors = self.read::<_, 4>(colours, 5123, |b| u16_of(b) as f32 / 65535.0)?;
            part.colours
                .extend(colors.into_iter().enumerate().filter_map(|(i, color)| {
                    (remap.is_empty() || remap.get(i).is_some_and(|&v| v != u32::MAX)).then_some(color)
                }));
        }
        part.indices.extend(
            indices
                .into_iter()
                .map(|i| first + if remap.is_empty() { i } else { remap[i as usize] }),
        );
        Ok(())
    }

    /// A solid for `node`'s mesh: its triangles, or the hull of its points.
    fn collider(&self, node: &Value, hull: bool) -> Result<Option<SharedShape>, Error> {
        let (mut points, mut triangles) = (Vec::new(), Vec::new());
        let primitives = self.item("meshes", &node["mesh"])?["primitives"].as_array();
        let mut corners = 0;
        for primitive in primitives.into_iter().flatten() {
            let count = &self.item("accessors", &primitive["indices"])?["count"];
            corners += count.as_u64().ok_or("an accessor has no count")?;
        }
        for primitive in primitives.into_iter().flatten() {
            let first = points.len() as u32;
            let mut positions = self.positions(node, primitive)?;
            let mut indices = self.indices(&primitive["indices"])?;
            if !hull && corners > 3 * LARGE_SOLID {
                (positions, indices) = simpler(&positions, &indices);
            }
            if hull {
                points.extend(indices.iter().filter_map(|i| positions.get(*i as usize)));
            } else {
                points.extend(positions);
                triangles.extend(indices.as_chunks::<3>().0.iter().map(|t| t.map(|i| first + i)));
            }
        }
        if hull {
            // A sliver too thin to have a hull is too thin to stand on.
            return Ok(SharedShape::convex_hull(&points));
        }
        if triangles.is_empty() {
            return Ok(None);
        }
        Ok(Some(solid(points, triangles)?))
    }
}

/// A solid of more triangles than this is simplified: each takes some 90 bytes for as long as its tile is near.
/// Ground, of up to 22,000 in the first world, has to stay as it is: simplified, it would no longer meet
/// the next tile's.
const LARGE_SOLID: u64 = 30_000;
/// About how far that may move its faces. Parts thinner than this may go.
const SOLID_ERROR_M: f32 = 0.05;

/// The same surface in fewer triangles. It takes some 130 bytes a triangle while it works, so a solid is
/// handed over one primitive at a time.
fn simpler(positions: &[Vec3], indices: &[u32]) -> (Vec<Vec3>, Vec<u32>) {
    // Only triangles that share their corners can be joined.
    let (mut corners, mut at) = (Vec::new(), HashMap::new());
    let shared: Vec<_> = indices
        .iter()
        .map(|i| {
            let corner = positions[*i as usize];
            *at.entry(corner.to_array().map(f32::to_bits)).or_insert_with(|| {
                corners.push(corner);
                corners.len() as u32 - 1
            })
        })
        .collect();
    let bounds = Aabb::enclosing(&corners).unwrap_or_default();
    let points: Vec<_> = corners.iter().map(|p| p.to_array()).collect();
    let mut fewer = vec![0; shared.len()];
    let error = SOLID_ERROR_M / (2.0 * bounds.half_extents.max_element());
    let count = simplify(&mut fewer, &shared, &points, 0, error);
    fewer.truncate(count);
    (corners, fewer)
}

/// A corner is drawn once for each face that meets there. A solid needs it once.
fn solid(points: Vec<Vec3>, triangles: Vec<[u32; 3]>) -> Result<SharedShape, Error> {
    SharedShape::trimesh_with_flags(points, triangles, TriMeshFlags::MERGE_DUPLICATE_VERTICES)
        .map_err(|e| format!("collision mesh: {e:?}").into())
}

fn u16_of(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_overlapping_gardens_grow_independently_but_paving_masks_a_lawn() {
        let floor = |y, cover| ([Vec3::Y * y, Vec3::new(0., y, 10.), Vec3::new(10., y, 0.)], cover);
        let count = |faces: &mut [Triangle]| terrace_patches(faces, Vec2::splat(11.), Plan::default()).len();
        let lawn = floor(6., Cover::Lawn);
        let other = floor(16., Cover::Lawn);
        assert!(count(&mut [lawn]) > 0);
        assert_eq!(count(&mut [other, lawn]), count(&mut [other]) + count(&mut [lawn]));
        assert_eq!(count(&mut [lawn, floor(6.03, Cover::Paved)]), 0);
    }

    #[test]
    fn a_roof_tree_never_opens_the_sidewalk_below() {
        let ground = [
            ([Vec3::ZERO, Vec3::Z * 5., Vec3::X * 5.], Cover::Paved),
            ([Vec3::X * 5., Vec3::Z * 5., Vec3::new(5., 0., 5.)], Cover::Road),
        ];
        let at = Vec2::splat(2.);
        assert!(tree_well(&ground, at, 0.).is_some());
        assert!(tree_well(&ground, at, 12.).is_none());
    }

    #[test]
    fn chain_link_has_one_sheet_between_upright_posts_on_a_slope() {
        // Two vertical ends, 5 m apart and 1 m higher at the far end.
        let mut bytes = Vec::new();
        for x in [0u16, 500] {
            for (y, z) in [(0, 0), (0, 10), (160, 10), (160, 0)] {
                for v in [x, y + x / 5, z] {
                    bytes.extend(v.to_le_bytes());
                }
            }
        }
        bytes.extend([0, 0, 127].repeat(8));
        for i in [
            0u16, 1, 2, 2, 3, 0, 4, 6, 5, 7, 6, 4, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 3, 4, 3, 7, 4, 1, 5, 6, 1, 6,
            2,
        ] {
            bytes.extend(i.to_le_bytes());
        }
        let glb = Glb {
            bin: &bytes,
            json: serde_json::json!({
                "materials":[{"name":"fence_chain_link"}],
                "bufferViews":[{"byteOffset":0,"byteLength":48},{"byteOffset":48,"byteLength":24},{"byteOffset":72,"byteLength":72}],
                "accessors":[{"bufferView":0,"componentType":5123,"count":8},{"bufferView":1,"componentType":5120,"count":8},{"bufferView":2,"componentType":5123,"count":36}]
            }),
            bend: default(),
        };
        let node = serde_json::json!({"name":"barriers_fence_0","translation":[0,0,0],"scale":[0.01,0.01,0.01]});
        let primitive = serde_json::json!({"attributes":{"POSITION":0,"NORMAL":1},"indices":2,"material":0});
        let mut parts = HashMap::default();
        glb.draw(&node, &primitive, &mut parts).unwrap();
        assert_eq!(parts.len(), 2, "an opaque frame and transparent wire");
        let sheet = parts.values().find(|part| part.indices.len() == 6).unwrap();
        assert_eq!(sheet.positions.len(), 4);
        assert!(sheet.positions.iter().all(|p| (p.z - 0.05).abs() < 0.001));
        let top = sheet.positions.iter().map(|p| p.y).fold(0.0, f32::max);
        assert!((top - 2.6).abs() < 0.05);
        let frame = parts.values().find(|part| part.indices.len() > 6).unwrap();
        assert!(frame.positions.iter().any(|p| (p.x - 2.5).abs() < 0.04 && p.y < 0.6));
        for part in parts.values() {
            assert_eq!(part.positions.len(), part.uvs.len());
            assert_eq!(part.positions.len(), part.tangents.len());
            for tri in part.indices.as_chunks::<3>().0 {
                let [a, b, c] = tri.map(|i| part.positions[i as usize]);
                assert!((b - a).cross(c - a).dot(part.normals[tri[0] as usize]) > 0.0);
            }
        }
    }

    #[test]
    fn only_the_top_of_a_deck_can_be_stood_on() {
        // A slab 4 m square and half a metre thick: its top, its underside and one side.
        let mut bytes = Vec::new();
        for y in [350u16, 400] {
            for (x, z) in [(0, 0), (0, 400), (400, 400), (400, 0)] {
                bytes.extend([x, y, z].into_iter().flat_map(u16::to_le_bytes));
            }
        }
        for i in [4u16, 5, 6, 4, 6, 7, 0, 2, 1, 0, 3, 2, 0, 1, 5, 0, 5, 4] {
            bytes.extend(i.to_le_bytes());
        }
        let glb = Glb {
            bin: &bytes,
            json: serde_json::json!({
                "bufferViews":[{"byteOffset":0,"byteLength":48},{"byteOffset":48,"byteLength":36}],
                "accessors":[{"bufferView":0,"componentType":5123,"count":8},{"bufferView":1,"componentType":5123,"count":18}]
            }),
            bend: default(),
        };
        let node = serde_json::json!({"name":"decks_0","translation":[0,0,0],"scale":[0.01,0.01,0.01]});
        let primitive = serde_json::json!({"attributes":{"POSITION":0},"indices":1});
        let tops = glb.tops(&node, &primitive).unwrap();
        assert_eq!(tops.len(), 2);
        assert!(tops.iter().flatten().all(|p| (p.y - 4.0).abs() < 1e-3));
    }

    #[test]
    fn ground_with_one_steep_corner_keeps_its_texture_whole() {
        let mut part = Part::default();
        let up = [Vec3::Y, Vec3::Y, Vec3::new(0.8, 0.6, 0.0)];
        for (p, normal) in [Vec3::ZERO, Vec3::Z, Vec3::new(1.0, 1.0, 0.0)].into_iter().zip(up) {
            let (uv, tangent) = mapping(p, normal);
            part.positions.push(p);
            part.uvs.push(uv);
            part.tangents.push(tangent);
        }
        part.lay(Plan::default());
        for (p, uv) in part.positions.iter().zip(&part.uvs) {
            assert_eq!(*uv - part.uvs[0], p.xz());
        }
    }

    #[test]
    fn a_tall_steep_bank_is_rock_unless_trees_hold_its_soil() {
        // Sixteen metres up over eight, in the middle of open ground.
        let height = |z: f32| ((z - 24.0) / 8.0).clamp(0.0, 1.0) * 16.0;
        let bank = || {
            let mut part = Part::default();
            for (z, x) in (0..=28u32).flat_map(|z| (0..=28u32).map(move |x| (z, x))) {
                let (x, z) = (x as f32 * 2.0, z as f32 * 2.0);
                part.positions.push(Vec3::new(x, height(z), z));
            }
            for (z, x) in (0..28).flat_map(|z| (0..28).map(move |x| (z, x))) {
                let a = z * 29 + x;
                part.indices.extend([a, a + 29, a + 1, a + 1, a + 29, a + 30]);
            }
            part
        };
        // Along the foot of the bank, a strip of something else.
        let strip = || {
            let mut part = Part::default();
            part.positions = [[0.0, 22.0], [0.0, 24.0], [56.0, 22.0]]
                .map(|[x, z]| Vec3::new(x, 0.0, z))
                .to_vec();
            part.indices = vec![0, 1, 2];
            part
        };
        let rock_beside = |name: &str, foot: &str| {
            let surface = |name: &str| Surface {
                name: name.into(),
                values: [9000; 5],
            };
            let mut parts = vec![(surface(name), bank()), (surface(foot), strip())];
            let id = TileId {
                level: FINEST,
                x: 0,
                y: 0,
            };
            cliffs(&mut parts, id);
            parts.iter().any(|(s, _)| s.name == INFERRED_CLIFF)
        };
        let rock = |name: &str| rock_beside(name, name);
        assert!(rock("terrain"));
        assert!(rock("area_park"));
        assert!(!rock_beside("terrain", "area_paved"), "cut for what was built");
        assert!(
            rock_beside("terrain", "area_concrete"),
            "a lining changes only its own face"
        );
        for name in ["area_wood", "area_scrub", "area_rock", "area_court", "area_concrete"] {
            assert!(!rock(name), "{name}");
        }
    }

    #[test]
    fn a_mesh_is_less_than_half_its_size_and_surfaces_still_meet() {
        let corners = [
            Vec3::new(0.1, 0.2, 0.3),
            Vec3::new(511.7, 3.0, 0.7),
            Vec3::new(1.0, 99.9, 1023.3),
        ];
        let part = Part {
            positions: corners.to_vec(),
            normals: vec![Vec3::Y; 3],
            uvs: vec![Vec2::ZERO; 3],
            tangents: vec![Vec4::new(1.0, 0.0, 0.0, -1.0); 3],
            colours: vec![[0.25, 0.5, 0.75, 1.0]; 3],
            indices: vec![0, 1, 2],
        };
        let beside = Part {
            positions: vec![corners[1], corners[2], Vec3::new(900.0, 40.0, 5.0)],
            uvs: vec![Vec2::ZERO; 3],
            normals: vec![Vec3::Y; 3],
            tangents: vec![Vec4::X; 3],
            colours: vec![],
            indices: vec![0, 1, 2],
        };
        let tile = [Vec3::new(0.0, -5.0, 0.0), Vec3::new(1024.0, 120.0, 1024.0)];
        let (mesh, beside) = (part.mesh(tile), beside.mesh(tile));
        assert_eq!(mesh.get_vertex_size(), 28, "it was 64");
        assert!(matches!(mesh.indices(), Some(Indices::U16(_))));
        let kept = unpacked(&mesh);
        for (k, c) in kept.iter().zip(corners) {
            assert!((*k - c).length() < 0.02, "{k} was {c}");
        }
        assert_eq!(kept[1..3], unpacked(&beside)[..2], "the edge they share is one");
        assert_eq!(
            Packed::of(mesh).points(),
            kept[..3],
            "a film measures from the same corners"
        );
    }

    #[test]
    fn what_was_inferred_can_be_shown_in_orange() {
        let named = |name: &str| Surface {
            name: name.into(),
            values: [9000; 5],
        };
        for name in [
            INFERRED_WALK,
            INFERRED_CONCRETE,
            INFERRED_CLIFF,
            "area_wood",
            "area_yard",
            "area_bare",
            "area_concrete",
        ] {
            let mut surface = named(name);
            mark(&mut surface);
            assert_eq!(surface.values[..3], [65535, 14146, 0]);
            assert!(crate::street::cover(&surface.name).is_none(), "no material claims it");
        }
        let mut surface = named("road_vehicle");
        mark(&mut surface);
        assert_eq!(surface, named("road_vehicle"));
    }

    #[test]
    fn inferred_triangles_share_their_source_corners() {
        let piece = Part {
            positions: vec![Vec3::ZERO, Vec3::Z, Vec3::X, Vec3::X + Vec3::Z],
            normals: vec![Vec3::Y; 4],
            uvs: vec![Vec2::ZERO, Vec2::Y, Vec2::X, Vec2::ONE],
            tangents: vec![Vec4::X; 4],
            colours: vec![[1., 0.21586, 0., 1.]; 4],
            indices: vec![0, 1, 2, 2, 1, 3],
        };
        let mut parts = HashMap::default();
        parts.insert(
            Surface {
                name: "piece".into(),
                values: [0; 5],
            },
            piece,
        );
        inferred(&mut parts, &[]);
        let (surface, concrete) = parts.into_iter().next().unwrap();
        assert_eq!(surface.name, INFERRED_CONCRETE);
        assert_eq!(concrete.indices, [0, 1, 2, 2, 1, 3]);
        assert_eq!(concrete.positions.len(), 4);
        assert_eq!(concrete.uvs, [Vec2::ZERO, Vec2::Y, Vec2::X, Vec2::ONE]);
    }

    #[test]
    fn a_coloured_part_keeps_only_used_vertices_and_both_tile_anchors() {
        let part = Part {
            positions: vec![Vec3::ZERO, Vec3::X, Vec3::Y, Vec3::Z, Vec3::ONE],
            normals: vec![Vec3::Y; 5],
            uvs: vec![Vec2::ZERO, Vec2::X, Vec2::splat(42.), Vec2::Y, Vec2::ONE],
            tangents: vec![Vec4::X; 5],
            colours: (0..5).map(|i| [i as f32 / 4., 0., 0., 1.]).collect(),
            indices: vec![4, 1, 3],
        };
        let mesh = part.mesh([Vec3::splat(-2.), Vec3::splat(2.)]);
        let original = unpacked(&mesh);
        let packed = Packed::for_drawing(mesh);
        assert_eq!(packed.positions.len(), 5);
        assert_eq!(packed.near, [2, 0, 1]);
        assert_eq!(packed.uv_range, [Vec2::ZERO, Vec2::splat(42.)]);
        assert_eq!(packed.colours[2][0], u16::MAX);
        assert_eq!(
            unpacked(&packed.mesh()),
            [original[1], original[3], original[4], original[5], original[6]]
        );
    }

    #[test]
    fn an_inferred_walk_is_ground_and_its_kerb_is_not() {
        let solid = |name: &str, corners: [[f32; 3]; 3], normal: Vec3, colour: Option<[f32; 4]>| {
            let part = Part {
                positions: corners.map(Vec3::from).to_vec(),
                normals: vec![normal; 3],
                uvs: vec![Vec2::ZERO; 3],
                tangents: vec![Vec4::X; 3],
                colours: colour.map(|c| vec![c; 3]).unwrap_or_default(),
                indices: vec![0, 1, 2],
            };
            let values = [colour.map_or(0, |c| (c[1] * 100.0) as u16); 5];
            (
                Surface {
                    name: name.into(),
                    values,
                },
                part,
            )
        };
        let orange = Some([1.0, 0.21586, 0.0, 1.0]);
        let flat = |y: f32| [[0.0, y, 0.0], [0.0, y, 9.0], [9.0, y, 0.0]];
        let mut parts: HashMap<_, _> = [solid("terrain", flat(2.0), Vec3::Y, None)].into_iter().collect();
        let mut pieces = solid("piece", flat(2.15), Vec3::Y, orange);
        // A bridge's top, a kerb's face, and a solid of another colour.
        for (corners, normal, colour) in [
            (flat(8.0), Vec3::Y, orange.unwrap()),
            (
                [[0.0, 2.0, 0.0], [0.0, 2.15, 0.0], [0.0, 2.0, 9.0]],
                Vec3::X,
                orange.unwrap(),
            ),
            (flat(2.1), Vec3::Y, [0.5, 0.5, 0.5, 1.0]),
        ] {
            let first = pieces.1.positions.len() as u32;
            pieces.1.positions.extend(corners.map(Vec3::from));
            pieces.1.normals.extend([normal; 3]);
            pieces.1.uvs.extend([Vec2::ZERO; 3]);
            pieces.1.tangents.extend([Vec4::X; 3]);
            pieces.1.colours.extend([colour; 3]);
            pieces.1.indices.extend([first, first + 1, first + 2]);
        }
        parts.insert(pieces.0, pieces.1);
        let mapped = open_ground(&parts);
        inferred(&mut parts, &mapped);
        let count = |name: &str| {
            parts
                .iter()
                .filter(|(s, _)| s.name == name)
                .map(|(_, p)| p.indices.len() / 3)
                .sum::<usize>()
        };
        assert_eq!(
            [count(INFERRED_WALK), count(INFERRED_CONCRETE), count("piece")],
            [1, 2, 1]
        );
        let (height, ..) = crate::street::ground_at(&open_ground(&parts), Vec2::ONE).unwrap();
        assert_eq!(height, 2.15);
    }

    #[test]
    fn a_solid_has_each_corner_once() {
        let square = [Vec3::ZERO, Vec3::X, Vec3::Z, Vec3::Z, Vec3::X, Vec3::X + Vec3::Z];
        let solid = solid(square.to_vec(), vec![[0, 2, 1], [3, 5, 4]]).unwrap();
        assert_eq!(solid.as_trimesh().unwrap().vertices().len(), 4);
        assert_eq!(solid.as_trimesh().unwrap().indices().len(), 2);
    }

    #[test]
    fn a_simpler_solid_still_stands_where_it_stood() {
        // A floor of 10 cm squares, rough by 2 cm, that rises by 1 m half way.
        const SIDE: u32 = 100;
        let height = |x: u32, z: u32| if x > SIDE / 2 { 1.0 } else { 0.0 } + ((x * 7 + z * 13) % 3) as f32 * 0.01;
        let (mut points, mut indices) = (Vec::new(), Vec::new());
        for (x, z) in (0..SIDE).flat_map(|x| (0..SIDE).map(move |z| (x, z))) {
            let first = points.len() as u32;
            for (x, z) in [(x, z), (x, z + 1), (x + 1, z), (x + 1, z + 1)] {
                points.push(Vec3::new(x as f32 * 0.1, height(x, z), z as f32 * 0.1));
            }
            indices.extend([0, 1, 2, 2, 1, 3].map(|i| first + i));
        }
        let (points, indices) = simpler(&points, &indices);
        let count = indices.len() / 3;
        assert!(count < 2_000, "{count} triangles of 20,000 are left");
        let solid = solid(points, indices.as_chunks::<3>().0.to_vec()).unwrap();
        for (x, stands) in [(1.03, 0.01), (4.52, 0.01), (5.53, 1.01), (9.04, 1.01)] {
            for z in [0.51, 4.97, 9.42] {
                let down = rapier3d::parry::query::Ray::new(Vec3::new(x, 3.0, z), Vec3::NEG_Y);
                let found = 3.0 - solid.cast_local_ray(&down, 5.0, true).expect("no hole");
                assert!((found - stands).abs() < 0.06, "{found} at {x}, {z}");
            }
        }
    }

    #[test]
    fn a_bare_mountain_is_solid_as_drawn_and_has_no_ledges() {
        let file = include_bytes!("../../tests/fixtures/bare-mountain.glb");
        let tile = Unpack::<true>::run(file).unwrap();
        let triangles: usize = tile.ground.len();
        assert!(triangles < 1000, "{triangles} triangles");
        assert_eq!(tile.colliders.len(), 1);
        let solid = Collider::from(tile.colliders[0].clone());
        let [a, b, c] = tile.ground[tile.ground.len() / 2];
        let above = (a + b + c) / 3.0 + Vec3::Y * 100.0;
        let down = solid.cast_local_ray(above, Vec3::NEG_Y, 1000.0, true).unwrap();
        assert!((down - 100.0).abs() < 0.01, "{down}");

        // Ground of the city's own, as steep, has them.
        let text = br#""bare_land""#;
        let at = file.windows(text.len()).position(|w| w == text).unwrap();
        let mut built = file.to_vec();
        built[at..at + text.len()].copy_from_slice(br#""terrain"  "#);
        let tile = Unpack::<true>::run(&built).unwrap();
        assert!(tile.parts.iter().any(|part| part.surface.name == INFERRED_CLIFF));
    }

    #[test]
    fn a_tile_comes_back_from_a_worker_as_it_left() {
        let points = vec![Vec3::ZERO, Vec3::X, Vec3::Z, Vec3::new(1.0, 0.5, 1.0)];
        let id = TileId {
            level: FINEST,
            x: 1,
            y: 2,
        };
        let mut extras = serde_json::json!({"lights": [
            {"at":[-0.1, 3.0, 1.2], "rgb":[230, 200, 125], "energy":2, "range_m":4},
            {"at":[0.5, 1.0, 0.4], "rgb":[220, 150, 100], "energy":1.5, "range_m":6, "cone_deg":35}
        ]});
        // Off the origin: a box that got lost on the way would reach there.
        let corners = [Vec3::ONE, Vec3::splat(2.0)];
        let part = || Part {
            positions: points.iter().map(|p| *p + Vec3::ONE).collect(),
            normals: vec![Vec3::Y; 4],
            uvs: vec![Vec2::X; 4],
            tangents: vec![Vec4::X; 4],
            colours: vec![[0.25, 0.5, 0.75, 1.0]; 4],
            indices: vec![0, 2, 1],
        };
        let tile = Unpacked {
            id,
            fixtures: fixtures(&extras, id).unwrap(),
            parts: vec![Drawn {
                surface: Surface {
                    name: "slate".into(),
                    values: [1, 2, 3, 4, 5],
                },
                bounds: [Vec3::ZERO, Vec3::ONE],
                mesh: Packed::of(part().mesh(corners)),
            }],
            ground: vec![[Vec3::ZERO, Vec3::Z, Vec3::X]],
            covers: vec![Cover::Lawn],
            decks: vec![[Vec3::Y, Vec3::Y + Vec3::Z, Vec3::Y + Vec3::X]],
            grass: terrace_patches(
                &mut [([Vec3::Y, Vec3::Y + Vec3::Z * 10., Vec3::Y + Vec3::X * 10.], Cover::Lawn)],
                Vec2::splat(11.),
                Plan::default(),
            ),
            wells: vec![
                None,
                Some(Well(
                    Transform::from_xyz(1., 2., 3.).with_rotation(Quat::from_rotation_y(1.)),
                )),
            ],
            shore: vec![],
            relief: vec![[Vec3::ZERO, Vec3::Z, Vec3::Y]],
            colliders: vec![SharedShape::trimesh(points.clone(), vec![[0, 2, 1], [1, 2, 3]]).unwrap()],
            objects: vec![],
        };
        let mut back = crate::work::tests::sent(&tile);
        let drawn = back.parts.remove(0);
        assert_eq!((back.id, &drawn.surface), (tile.id, &tile.parts[0].surface));
        assert_eq!((&back.ground, &back.covers), (&tile.ground, &tile.covers));
        assert_eq!((back.decks, back.relief), (tile.decks.clone(), tile.relief.clone()));
        assert!(!tile.grass.is_empty());
        assert_eq!(back.grass, tile.grass);
        assert_eq!(back.wells, tile.wells);
        assert_eq!(back.fixtures[0].at, [-0.1, 3.0, 1.2]);
        assert_eq!(back.fixtures[0].cone_deg, None);
        assert_eq!(back.fixtures[1].cone_deg, Some(35.0));
        assert!(
            fixtures(
                &extras,
                TileId {
                    level: FINEST - 1,
                    ..id
                }
            )
            .is_err()
        );
        extras["lights"][1]["cone_deg"] = 90.into();
        assert!(fixtures(&extras, id).is_err());
        let (mesh, was) = (drawn.mesh.mesh(), part().mesh(corners));
        assert!(mesh == was, "it is drawn as it would have been without a worker");
        let (a, b) = (
            back.colliders[0].as_trimesh().unwrap(),
            tile.colliders[0].as_trimesh().unwrap(),
        );
        assert_eq!((a.vertices(), a.indices()), (b.vertices(), b.indices()));
        assert_eq!(a.local_aabb(), b.local_aabb());
    }

    #[test]
    fn a_mapped_surface_has_its_bitangent_up_the_image() {
        for (n, up) in [
            (Vec3::X, Vec3::Y),
            (Vec3::NEG_Z, Vec3::Y),
            (Vec3::Y, Vec3::NEG_Z),
            (Vec3::NEG_Y, Vec3::NEG_Z),
        ] {
            let (uv, t) = mapping(Vec3::ZERO, n);
            let bitangent = n.cross(t.xyz()) * t.w;
            assert!((bitangent - up).length() < 1e-6, "{n}: {bitangent}");
            // Moving up the image lowers v.
            assert!(mapping(up, n).0.y < uv.y);
        }
    }
}
