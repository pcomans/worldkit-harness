//! A mapped fence box remains solid for collision. Draw its centre plane once,
//! so looking through the wire never shows two offset weaves.
use super::{Error, HashMap, Part, Surface};
use bevy::prelude::*;

pub const WIRE: &str = "chain_link_wire";

pub const BARBED: &str = "barbed";
pub const SCREEN: &str = "screen";
pub const BANNER: &str = "banner";

pub fn sheet(name: &str) -> Option<&'static str> {
    match name {
        "fence_chain_link" => Some(WIRE),
        "fence_screened" => Some(SCREEN),
        "fence_barbed" => Some(BARBED),
        "fence_banner" => Some(BANNER),
        _ => None,
    }
}

pub(super) fn draw(
    finish: &str,
    positions: &[Vec3],
    indices: &[u32],
    surface: Surface,
    parts: &mut HashMap<Surface, Part>,
) -> Result<(), Error> {
    if indices.is_empty() || indices.len() % 36 != 0 {
        return Err("chain-link requires complete fence boxes".into());
    }
    let mut posts = parts.remove(&surface).unwrap_or_default();
    let mesh = parts
        .entry(Surface {
            name: finish.into(),
            ..surface.clone()
        })
        .or_default();
    // Two triangles per end face. Compression can rotate each triangle's indices.
    let end = |face: &[u32]| -> Result<_, Error> {
        let mut low = Vec3::INFINITY;
        let mut high = Vec3::NEG_INFINITY;
        for &i in face {
            let &p = positions.get(i as usize).ok_or("chain-link vertex out of range")?;
            low = low.min(p);
            high = high.max(p);
        }
        let size = high - low;
        if !size.is_finite() || size.y <= 0.0 {
            return Err("invalid chain-link end face".into());
        }
        Ok(((low + high) * 0.5, size.y * 0.5, size.xz().length() * 0.5))
    };
    let mut last = None;
    for span in indices.chunks_exact(36) {
        let (a, ha, radius) = end(&span[..6])?;
        let (b, hb, _) = end(&span[6..12])?;
        let delta = b - a;
        let along = (delta * vec3(1., 0., 1.))
            .try_normalize()
            .ok_or("upright chain-link span")?;
        // The collision box reaches half its thickness past each joint.
        let overhang = delta * (radius / delta.length()).min(0.45);
        let (a, b) = (a + overhang, b - overhang);
        let [foot, far, high, top] = [a - Vec3::Y * ha, b - Vec3::Y * hb, b + Vec3::Y * hb, a + Vec3::Y * ha];
        let width = (b - a).xz().length();
        let i = mesh.positions.len() as u32;
        for (p, u) in [(foot, 0.), (far, width), (high, width), (top, 0.)] {
            mesh.positions.push(p);
            mesh.normals.push(along.cross(Vec3::Y));
            mesh.tangents.push(along.extend(1.0));
            // Follow the rails on a slope. Keep the strand count constant along a span.
            let v = if p == foot || p == far { ha + hb } else { 0. };
            mesh.uvs.push(vec2(u, v));
        }
        mesh.indices.extend([i, i + 1, i + 2, i, i + 2, i + 3]);

        tube(&mut posts, top - Vec3::Y * 0.04, high - Vec3::Y * 0.04, 0.018);
        let bays = (width / 2.8).ceil() as u32;
        for k in 0..=bays {
            if k == 0 && last.is_some_and(|p: Vec3| p.distance(top) < 0.015) {
                continue;
            }
            let t = k as f32 / bays as f32;
            tube(&mut posts, foot.lerp(far, t), top.lerp(high, t), 0.026);
        }
        last = Some(high);
    }
    parts.insert(surface, posts);
    Ok(())
}

/// A hollow steel tube, open at the ends.
fn tube(part: &mut Part, start: Vec3, end: Vec3, radius: f32) {
    const SIDES: u32 = 8;
    let axis = (end - start).normalize();
    let u = axis.any_orthonormal_vector();
    let v = axis.cross(u);
    let first = part.positions.len() as u32;
    for k in 0..=SIDES {
        let (s, c) = (std::f32::consts::TAU * k as f32 / SIDES as f32).sin_cos();
        let normal = u * c + v * s;
        for p in [start, end] {
            part.positions.push(p + radius * normal);
            part.normals.push(normal);
            part.tangents.push(axis.extend(1.));
            part.uvs.push(vec2(
                p.distance(start),
                -std::f32::consts::TAU * radius * k as f32 / SIDES as f32,
            ));
        }
        let i = first + 2 * k;
        if k == SIDES {
            break;
        }
        let j = i + 2;
        part.indices.extend([i, j, i + 1, j, j + 1, i + 1]);
    }
}
