//! Shared finishes from the world's swatch index. Loading the index asks for no pixels.
//! The first material using a map holds its handle, just like a building swatch.
use crate::release::{Error, Release, Swatch, object};
use bevy::{mesh::VertexAttributeValues, prelude::*};

#[derive(Resource)]
pub struct Finishes {
    server: AssetServer,
    sets: bevy::platform::collections::HashMap<String, Swatch>,
}

impl Finishes {
    pub fn new(release: &Release, server: &AssetServer) -> Result<Self, Error> {
        let mut sets = bevy::platform::collections::HashMap::default();
        for name in [
            "concrete", "wall", "hedge", "fence", "zinc", "wire", "paint", "glass", "rubber", "polymer", "wood",
            "grass", "lens", "mineral", "bark", "cloth", "skin", "screen", "barbed", "banner", "street", "tyre",
        ] {
            let id = format!("finish.{name}");
            let set = release
                .swatches
                .get(&id)
                .ok_or_else(|| format!("the world lacks the {id} texture set"))?;
            if !(set.tile_m.is_finite() && set.tile_m > 0.0) {
                return Err(format!("invalid tile size for {id}").into());
            }
            sets.insert(name.to_owned(), set.clone());
        }
        Ok(Self {
            server: server.clone(),
            sets,
        })
    }

    pub fn street_atlas(&self) -> Handle<Image> {
        self.server
            .load(object(&self.sets["street"].maps.basecolor, crate::texture::MAP))
    }

    /// A model's own paint or vertex colours modulate a neutral detail map.
    /// The shared grayscale maps are centred at sRGB 208 (linear 0.631).
    pub fn tint(&self, name: &str, mut paint: StandardMaterial) -> StandardMaterial {
        let mut c = paint.base_color.to_linear();
        c.red /= 0.631;
        c.green /= 0.631;
        c.blue /= 0.631;
        paint.base_color = c.into();
        self.maps(name, paint, false)
    }

    fn maps(&self, name: &str, mut paint: StandardMaterial, tangents: bool) -> StandardMaterial {
        let set = &self.sets[name];
        let map = |hash: &str| Some(self.server.load(object(hash, crate::texture::MAP)));
        paint.base_color_texture = map(&set.maps.basecolor);
        paint.uv_transform = bevy::math::Affine2::from_scale(Vec2::splat(1. / set.tile_m));
        if tangents {
            paint.normal_map_texture = map(&set.maps.normal);
        }
        // World roughness maps carry no metalness. Keep metal and its finish from the model.
        if paint.metallic == 0.0 && !paint.unlit {
            paint.metallic_roughness_texture = map(&set.maps.roughness);
            paint.perceptual_roughness = 1.;
        }
        paint
    }

    pub fn surface(&self, name: &str, mut paint: StandardMaterial) -> StandardMaterial {
        use crate::tile::fence;
        let finish = match name {
            "wall" => "wall",
            "retaining_wall" => "concrete",
            "hedge" => "hedge",
            "fence" => "fence",
            fence::WIRE | fence::BARBED | fence::SCREEN | fence::BANNER => {
                if name != fence::BANNER {
                    paint.alpha_mode = AlphaMode::Blend;
                }
                if matches!(name, fence::SCREEN | fence::BANNER) {
                    paint.metallic = 0.;
                }
                paint.cull_mode = None;
                paint.double_sided = true;
                if name == fence::WIRE { "wire" } else { name }
            }
            n if n == "guard_rail" || fence::sheet(n).is_some() => return self.tint("zinc", paint),
            "glass" | "glass_clear" => return self.tint("glass", paint),
            "piece" => {
                return self.tint(
                    if paint.metallic > 0.3 {
                        "zinc"
                    } else if paint.perceptual_roughness > 0.75 {
                        "mineral"
                    } else {
                        "polymer"
                    },
                    paint,
                );
            }
            _ => return paint,
        };
        paint.base_color = Color::WHITE;
        self.maps(finish, paint, true)
    }
}

/// Lay a repeating map in metres on a model that has only positions and normals.
pub fn project(mesh: &mut Mesh) {
    let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        panic!("model has no positions")
    };
    let Some(VertexAttributeValues::Float32x3(n)) = mesh.attribute(Mesh::ATTRIBUTE_NORMAL) else {
        panic!("model has no normals")
    };
    let uv: Vec<_> = p
        .iter()
        .zip(n)
        .map(|(p, n)| crate::tile::mapping(Vec3::from(*p), Vec3::from(*n)).0.to_array())
        .collect();
    mesh.insert_attribute(Mesh::ATTRIBUTE_UV_0, uv);
}
