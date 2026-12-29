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

/// The parts of a building across the street, one mesh for each material. Those
/// that cast a shadow stay apart from those that don't.
#[derive(Default)]
pub(super) struct Joined(Vec<(Handle<StandardMaterial>, bool, Mesh)>);

impl Joined {
    pub(super) fn add(&mut self, shape: Mesh, material: &Handle<StandardMaterial>, shadow: bool) -> Result {
        let same = |mesh: &Mesh| mesh.attributes().map(|(a, _)| a.id).eq(shape.attributes().map(|(a, _)| a.id));
        if let Some((_, _, whole)) = self
            .0
            .iter_mut()
            .find(|(m, s, mesh)| m == material && *s == shadow && same(mesh))
        {
            whole.merge(&shape)?;
        } else {
            self.0.push((material.clone(), shadow, shape));
        }
        Ok(())
    }

    pub(super) fn finish(&mut self, draws: &mut Vec<Draw>, shadows: &mut Vec<bool>, meshes: &mut Assets<Mesh>) {
        for (material, shadow, mesh) in self.0.drain(..) {
            let mut mesh = crate::tile::pack(mesh);
            mesh.asset_usage = RenderAssetUsages::RENDER_WORLD;
            draws.push((meshes.add(mesh), material, Transform::IDENTITY));
            shadows.push(shadow);
        }
    }
}
