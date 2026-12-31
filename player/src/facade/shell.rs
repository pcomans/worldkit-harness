//! Distant levels use one opaque finish, with colour from the Blender
//! material and optional vertex paint. A shell can have hundreds of
//! individually transformed pieces. Submit one packed mesh for the whole
//! building, keeping all the original roof triangles and apertures.
use super::{Draw, HashMap};
use bevy::{
    asset::RenderAssetUsages,
    mesh::{PrimitiveTopology, VertexAttributeValues},
    prelude::*,
};

#[derive(Default)]
pub(super) struct Shell {
    shapes: HashMap<AssetId<Mesh>, Mesh>,
    colours: HashMap<AssetId<StandardMaterial>, [f32; 4]>,
    paint: Option<Handle<StandardMaterial>>,
}

impl Shell {
    pub(super) fn register(
        &mut self,
        id: AssetId<Mesh>,
        source: &Mesh,
        material: AssetId<StandardMaterial>,
        materials: &mut Assets<StandardMaterial>,
    ) -> Result {
        let m = materials.get(material).ok_or("missing distant paint")?;
        if m.alpha_mode != AlphaMode::Opaque
            || m.base_color_texture.is_some()
            || m.normal_map_texture.is_some()
            || m.metallic_roughness_texture.is_some()
            || m.emissive_texture.is_some()
            || m.occlusion_texture.is_some()
            || m.emissive != LinearRgba::BLACK
            || m.double_sided
            || m.unlit
        {
            return Err("the distant building kit must use opaque paint".into());
        }
        self.colours.insert(material, m.base_color.to_linear().to_f32_array());
        if let Some(paint) = &self.paint {
            let other = materials.get(paint).ok_or("missing shared paint")?;
            if m.perceptual_roughness != other.perceptual_roughness
                || m.metallic != other.metallic
                || m.reflectance != other.reflectance
                || m.cull_mode != other.cull_mode
            {
                return Err("incompatible finishes in distant building kit".into());
            }
        } else {
            let mut white = m.clone();
            white.base_color = Color::WHITE;
            self.paint = Some(materials.add(white));
        }
        if source.primitive_topology() != PrimitiveTopology::TriangleList
            || source.indices().is_none()
            || !matches!(
                source.attribute(Mesh::ATTRIBUTE_POSITION),
                Some(VertexAttributeValues::Float32x3(_))
            )
            || !matches!(
                source.attribute(Mesh::ATTRIBUTE_NORMAL),
                Some(VertexAttributeValues::Float32x3(_))
            )
            || !matches!(
                source.attribute(Mesh::ATTRIBUTE_COLOR),
                None | Some(VertexAttributeValues::Float32x4(_))
            )
        {
            return Err("invalid distant building mesh".into());
        }
        self.shapes.insert(id, source.clone());
        Ok(())
    }

    pub(super) fn join(&self, draws: &[Draw], meshes: &mut Assets<Mesh>) -> Result<Draw> {
        let mut shell: Option<Mesh> = None;
        for (id, material, at) in draws {
            let source = self.shapes.get(&id.id()).ok_or("missing distant building mesh")?;
            let mut shape = source.clone().try_transformed_by(*at)?;
            let colour = self.colours.get(&material.id()).ok_or("missing distant paint")?;
            if let Some(VertexAttributeValues::Float32x4(vertices)) = shape.attribute_mut(Mesh::ATTRIBUTE_COLOR) {
                for vertex in vertices {
                    *vertex = (Vec4::from(*vertex) * Vec4::from(*colour)).to_array();
                }
            } else {
                shape.insert_attribute(Mesh::ATTRIBUTE_COLOR, vec![*colour; shape.count_vertices()]);
            }
            if let Some(whole) = &mut shell {
                whole.merge(&shape)?;
            } else {
                shell = Some(shape);
            }
        }
        let mut shell = crate::tile::pack(shell.ok_or("empty building shell")?);
        shell.asset_usage = RenderAssetUsages::RENDER_WORLD;
        let paint = self.paint.clone().ok_or("missing shared paint")?;
        Ok((meshes.add(shell), paint, Transform::IDENTITY))
    }
}

use crate::work::plain;
use bevy::mesh::Indices;
use serde::{Deserialize, Serialize};

#[derive(Default, Serialize, Deserialize)]
struct Source {
    #[serde(with = "plain")]
    positions: Vec<[f32; 3]>,
    #[serde(with = "plain")]
    normals: Vec<[f32; 3]>,
    #[serde(with = "plain")]
    uv: Vec<[f32; 2]>,
    #[serde(with = "plain")]
    tangents: Vec<[f32; 4]>,
    #[serde(with = "plain")]
    colours: Vec<[f32; 4]>,
    #[serde(with = "plain")]
    short: Vec<u16>,
    #[serde(with = "plain")]
    long: Vec<u32>,
}

impl Source {
    fn read(mesh: &Mesh) -> Result<Self> {
        use VertexAttributeValues::*;
        let mut out = Self::default();
        if mesh.primitive_topology() != PrimitiveTopology::TriangleList {
            return Err("expected triangles in facade".into());
        }
        for (key, values) in mesh.attributes() {
            match values {
                Float32x3(v) if key.id == Mesh::ATTRIBUTE_POSITION.id => out.positions = v.clone(),
                Float32x3(v) if key.id == Mesh::ATTRIBUTE_NORMAL.id => out.normals = v.clone(),
                Float32x2(v) if key.id == Mesh::ATTRIBUTE_UV_0.id => out.uv = v.clone(),
                Float32x4(v) if key.id == Mesh::ATTRIBUTE_TANGENT.id => out.tangents = v.clone(),
                Float32x4(v) if key.id == Mesh::ATTRIBUTE_COLOR.id => out.colours = v.clone(),
                _ => return Err(format!("unsupported facade attribute {key:?}").into()),
            }
        }
        match mesh.indices() {
            Some(Indices::U16(v)) => out.short = v.clone(),
            Some(Indices::U32(v)) => out.long = v.clone(),
            None => return Err("missing facade indices".into()),
        }
        if out.positions.is_empty() || out.normals.is_empty() {
            return Err("missing facade vertices".into());
        }
        Ok(out)
    }
    fn mesh(self) -> Mesh {
        let mut m = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, self.positions)
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, self.normals);
        if !self.uv.is_empty() {
            m.insert_attribute(Mesh::ATTRIBUTE_UV_0, self.uv);
        }
        if !self.tangents.is_empty() {
            m.insert_attribute(Mesh::ATTRIBUTE_TANGENT, self.tangents);
        }
        if !self.colours.is_empty() {
            m.insert_attribute(Mesh::ATTRIBUTE_COLOR, self.colours);
        }
        m.insert_indices(if self.short.is_empty() {
            Indices::U32(self.long)
        } else {
            Indices::U16(self.short)
        });
        m
    }
    fn layout(&self) -> [bool; 3] {
        [!self.uv.is_empty(), !self.tangents.is_empty(), !self.colours.is_empty()]
    }
}

#[derive(Serialize, Deserialize)]
struct Use {
    source: usize,
    scale: Vec3,
    rotation: [f32; 4],
    translation: Vec3,
    wall: bool,
    cap: bool,
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Recipe {
    #[serde(skip)]
    pub(super) handles: Vec<AssetId<Mesh>>,
    #[serde(skip)]
    ids: HashMap<AssetId<Mesh>, usize>,
    sources: Vec<Source>,
    batches: Vec<Vec<Use>>,
}

impl Recipe {
    pub(super) fn assemble(self) -> Result<Vec<Mesh>> {
        let sources: Vec<_> = self.sources.into_iter().map(Source::mesh).collect();
        let mut result = Vec::with_capacity(self.batches.len());
        for batch in self.batches {
            let mut merged: Option<Mesh> = None;
            for u in batch {
                let at = Transform {
                    scale: u.scale,
                    rotation: Quat::from_array(u.rotation),
                    translation: u.translation,
                };
                let source = sources.get(u.source).ok_or("missing source in facade batch")?;
                let part = if u.wall {
                    super::wall_mesh(source, super::wall_bucket(at.scale))?
                } else {
                    source.clone()
                };
                let mut placed = part.try_transformed_by(at)?;
                if u.cap {
                    let Some(VertexAttributeValues::Float32x3(pos)) = placed.attribute(Mesh::ATTRIBUTE_POSITION) else {
                        return Err("roof needs positions".into());
                    };
                    let uv: Vec<[f32; 2]> = pos.iter().map(|p| [p[0], p[2]]).collect();
                    placed.insert_attribute(Mesh::ATTRIBUTE_TANGENT, vec![[1.0f32, 0.0, 0.0, -1.0]; uv.len()]);
                    placed.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv);
                }
                if let Some(mesh) = &mut merged {
                    mesh.merge(&placed)?;
                } else {
                    merged = Some(placed);
                }
            }
            result.push(crate::tile::pack(merged.ok_or("empty facade batch")?));
        }
        Ok(result)
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) struct Assemble;
#[cfg(any(test, target_arch = "wasm32"))]
impl crate::work::Job for Assemble {
    const NAME: &'static str = "facade";
    type Made = Vec<crate::tile::Packed>;
    fn run(bytes: &[u8]) -> Result<Self::Made, crate::release::Error> {
        let batch: Recipe = postcard::from_bytes(bytes)?;
        Ok(batch
            .assemble()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(crate::tile::Packed::of)
            .collect())
    }
}

struct Batch {
    material: Handle<StandardMaterial>,
    shadow: bool,
    layout: [bool; 3],
    parts: Vec<Use>,
}

#[derive(Default)]
pub(super) struct Joined(Vec<Batch>);

impl Joined {
    pub(super) fn add(
        &mut self,
        recipe: &mut Recipe,
        id: AssetId<Mesh>,
        source: &Mesh,
        at: Transform,
        wall: bool,
        cap: bool,
        material: &Handle<StandardMaterial>,
        shadow: bool,
    ) -> Result {
        let index = if let Some(i) = recipe.ids.get(&id) {
            *i
        } else {
            let i = recipe.sources.len();
            recipe.sources.push(Source::read(source)?);
            recipe.ids.insert(id, i);
            i
        };
        let mut layout = recipe.sources[index].layout();
        if cap {
            layout[0] = true;
            layout[1] = true;
        }
        let part = Use {
            source: index,
            scale: at.scale,
            rotation: at.rotation.to_array(),
            translation: at.translation,
            wall,
            cap,
        };
        if let Some(batch) = self
            .0
            .iter_mut()
            .find(|b| b.material == *material && b.shadow == shadow && b.layout == layout)
        {
            batch.parts.push(part);
        } else {
            self.0.push(Batch {
                material: material.clone(),
                shadow,
                layout,
                parts: vec![part],
            });
        }
        Ok(())
    }

    pub(super) fn finish(
        &mut self,
        recipe: &mut Recipe,
        draws: &mut Vec<Draw>,
        shadows: &mut Vec<bool>,
        meshes: &Assets<Mesh>,
    ) {
        for batch in self.0.drain(..) {
            draws.push((meshes.reserve_handle(), batch.material, Transform::IDENTITY));
            shadows.push(batch.shadow);
            recipe.handles.push(draws.last().unwrap().0.id());
            recipe.batches.push(batch.parts);
        }
    }
}

#[cfg(test)]
#[test]
fn worker_preserves_packed_layout_and_attributes() {
    use crate::work::Job;
    use bevy::mesh::MeshVertexBufferLayouts;
    for (uv, tangent) in [(false, false), (true, false), (true, true)] {
        let mut source = Mesh::from(Cuboid::default());
        if !uv {
            source.remove_attribute(Mesh::ATTRIBUTE_UV_0);
        }
        if tangent {
            source.generate_tangents().unwrap();
        }
        let n = source.count_vertices();
        source.insert_attribute(Mesh::ATTRIBUTE_COLOR, vec![[0.7, 0.5, 0.1, 1.0]; n]);
        let mut recipe = Recipe::default();
        let mut group = Joined::default();
        let mut meshes = Assets::<Mesh>::default();
        let mut reference: Option<Mesh> = None;
        for x in [0., 5., 10.] {
            let t = Transform::from_xyz(x, 0., 0.).with_scale(Vec3::new(1., 3., 0.5));
            let piece = if uv {
                super::wall_mesh(&source, super::wall_bucket(t.scale)).unwrap()
            } else {
                source.clone()
            };
            let transformed = piece.try_transformed_by(t).unwrap();
            if let Some(m) = &mut reference {
                m.merge(&transformed).unwrap();
            } else {
                reference = Some(transformed);
            }
            group
                .add(
                    &mut recipe,
                    AssetId::default(),
                    &source,
                    t,
                    uv,
                    false,
                    &Handle::default(),
                    true,
                )
                .unwrap();
        }
        group.finish(&mut recipe, &mut vec![], &mut vec![], &mut meshes);
        assert_eq!(recipe.sources.len(), 1);
        let ready = Assemble::run(&postcard::to_stdvec(&recipe).unwrap()).unwrap();
        assert_eq!(ready.len(), 1);
        let packed: Vec<crate::tile::Packed> = postcard::from_bytes(&postcard::to_stdvec(&ready).unwrap()).unwrap();
        let made = packed.into_iter().next().unwrap().mesh();
        let original = crate::tile::pack(reference.unwrap());
        assert_eq!(original.get_index_buffer_bytes(), made.get_index_buffer_bytes());
        assert_eq!(original.final_aabb, made.final_aabb);
        assert_eq!(original.final_uv_ranges, made.final_uv_ranges);
        for (a, v) in original.attributes() {
            assert_eq!(v.get_bytes(), made.attribute(a.id).unwrap().get_bytes());
        }
        let mut layouts = MeshVertexBufferLayouts::default();
        assert_eq!(
            original.get_mesh_vertex_buffer_layout(&mut layouts),
            made.get_mesh_vertex_buffer_layout(&mut layouts)
        );
    }
}
