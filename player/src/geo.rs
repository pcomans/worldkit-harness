//! The halving grid (WorldCRS84Quad) and the local frame the scene is drawn in.
//!
//! The Earth is addressed in f64 degrees. The scene is metres east, up and south
//! of a moving origin on the ellipsoid, so f32 stays precise anywhere on the planet.

use bevy::{
    math::{DMat3, DVec2, DVec3},
    prelude::*,
};

/// The finest level (about 60 x 76 m), the only one with collision.
pub const FINEST: u8 = 18;
/// The coarsest level with content (about 1 x 1.2 km).
pub const COARSEST: u8 = 14;

const A: f64 = 6_378_137.0;
const F: f64 = 1.0 / 298.257_223_563;
const E2: f64 = F * (2.0 - F);

/// Metres per degree east and north on WGS84 at a latitude.
pub fn metres_per_degree(lat: f64) -> DVec2 {
    let (sin, cos) = lat.to_radians().sin_cos();
    let w = 1.0 - E2 * sin * sin;
    DVec2::new(A / w.sqrt() * cos, A * (1.0 - E2) / (w * w.sqrt())) * 1f64.to_radians()
}

fn wrap(lon: f64) -> f64 {
    (lon + 180.0).rem_euclid(360.0) - 180.0
}

/// A grid address: x east from 180° W, y north from 90° S.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
pub struct TileId {
    pub level: u8,
    pub x: u32,
    pub y: u32,
}

impl TileId {
    pub fn side_deg(self) -> f64 {
        180.0 / (1u64 << self.level) as f64
    }

    /// North-west corner as (lon, lat).
    pub fn corner(self) -> DVec2 {
        let s = self.side_deg();
        DVec2::new(self.x as f64 * s - 180.0, (self.y + 1) as f64 * s - 90.0)
    }

    /// Width and height in metres at the tile's middle latitude: the frame its vertices are stored in.
    pub fn size_m(self) -> DVec2 {
        let s = self.side_deg();
        metres_per_degree((self.y as f64 + 0.5) * s - 90.0) * s
    }

    pub fn containing(level: u8, lonlat: DVec2) -> Self {
        let n = (1u64 << level) as f64;
        Self {
            level,
            x: ((wrap(lonlat.x) + 180.0) * n / 180.0) as u32,
            y: ((lonlat.y + 90.0) * n / 180.0).clamp(0.0, n - 1.0) as u32,
        }
    }

    pub fn ancestor(self, level: u8) -> Self {
        let up = self.level - level;
        Self {
            level,
            x: self.x >> up,
            y: self.y >> up,
        }
    }

    pub fn children(self) -> [Self; 4] {
        [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(i, j)| Self {
            level: self.level + 1,
            x: self.x * 2 + i,
            y: self.y * 2 + j,
        })
    }

    /// `w/t/14/5232/11639`: where the tree keeps this tile's file of a kind, `t`ile or `s`ubtree.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn uri(self, kind: char) -> String {
        let half = 1 << self.level;
        let (side, x) = if self.x < half {
            ('w', self.x)
        } else {
            ('e', self.x - half)
        };
        format!("{side}/{kind}/{}/{x}/{}", self.level, self.y)
    }

    /// `w/t/14/5232/11639.glb`: a hemisphere root and the address inside it.
    pub fn from_uri(uri: &str) -> Option<Self> {
        let mut parts = uri.split(['/', '.']);
        let east = match parts.next()? {
            "w" => 0,
            "e" => 1,
            _ => return None,
        };
        parts.next()?;
        let level: u8 = parts.next()?.parse().ok()?;
        let x: u32 = parts.next()?.parse().ok()?;
        Some(Self {
            level,
            x: x + (east << level),
            y: parts.next()?.parse().ok()?,
        })
    }
}

/// Axes at a point of the ellipsoid as columns: east, up, south.
fn axes(lonlat: DVec2) -> DMat3 {
    let ((sin_lon, cos_lon), (sin_lat, cos_lat)) = (lonlat.x.to_radians().sin_cos(), lonlat.y.to_radians().sin_cos());
    DMat3::from_cols(
        DVec3::new(-sin_lon, cos_lon, 0.0),
        DVec3::new(cos_lat * cos_lon, cos_lat * sin_lon, sin_lat),
        DVec3::new(sin_lat * cos_lon, sin_lat * sin_lon, -cos_lat),
    )
}

/// Earth-centred, Earth-fixed metres.
fn ecef(lonlat: DVec2, height: f64) -> DVec3 {
    let n = A / (1.0 - E2 * lonlat.y.to_radians().sin().powi(2)).sqrt();
    axes(lonlat).y_axis * DVec3::new(n + height, n + height, n * (1.0 - E2) + height)
}

/// Where the scene touches the Earth. Tiles keep their true places on the curved planet around it.
#[derive(Resource, Clone, Copy, Debug)]
pub struct Frame {
    origin: DVec3,
    axes: DMat3,
}

impl Frame {
    pub fn at(lonlat: DVec2) -> Self {
        Self {
            origin: ecef(lonlat, 0.0),
            axes: axes(lonlat),
        }
    }

    pub fn to_scene(&self, lonlat: DVec2, height: f64) -> Vec3 {
        (self.axes.transpose() * (ecef(lonlat, height) - self.origin)).as_vec3()
    }

    /// Longitude and latitude in degrees, and height in metres.
    pub fn to_earth(&self, p: Vec3) -> (DVec2, f64) {
        let e = self.origin + self.axes * p.as_dvec3();
        let across = e.xy().length();
        let mut lat = e.z.atan2(across * (1.0 - E2));
        for _ in 0..4 {
            let n = A / (1.0 - E2 * lat.sin().powi(2)).sqrt();
            lat = (e.z + E2 * n * lat.sin()).atan2(across);
        }
        let lonlat = DVec2::new(e.y.atan2(e.x), lat) * 1f64.to_degrees();
        (lonlat, (e - ecef(lonlat, 0.0)).dot(axes(lonlat).y_axis))
    }

    /// The local east, up and south axes at any point, expressed in this scene.
    pub fn orientation(&self, lonlat: DVec2) -> Quat {
        Quat::from_mat3(&(self.axes.transpose() * axes(lonlat)).as_mat3())
    }

    /// Places a tile's own frame: metres east, up and south of its north-west corner.
    pub fn tile(&self, id: TileId) -> Transform {
        Transform::from_translation(self.to_scene(id.corner(), 0.0)).with_rotation(self.orientation(id.corner()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neighbours_meet_and_positions_survive_a_move_of_origin() {
        for lat in [-60.0, 0.1, 38.0, 80.0] {
            let place = DVec2::new(179.999, lat);
            let frame = Frame::at(place);
            let id = TileId::containing(FINEST, place);
            let size = id.size_m().as_vec2();
            let far = frame.tile(id).transform_point(Vec3::new(size.x, 5.0, size.y));
            let truth = frame.to_scene(id.corner() + DVec2::new(1.0, -1.0) * id.side_deg(), 5.0);
            assert!((far - truth).length() < 0.005, "{far} {truth}");
            let moved = Frame::at(place + DVec2::new(0.02, 0.01));
            let p = DVec2::new(place.x + 0.003, lat - 0.002);
            let (back, height) = moved.to_earth(moved.to_scene(p, 5.0));
            assert!(wrap(back.x - p.x).abs() < 1e-7 && (back.y - p.y).abs() < 1e-7 && (height - 5.0).abs() < 1e-3);
        }
    }

    #[test]
    fn the_earth_curves_away() {
        let frame = Frame::at(DVec2::new(10.0, 0.0));
        // 0.1 degrees along the equator is 11.1 km: a drop of about 9.7 m.
        assert!((frame.to_scene(DVec2::new(10.1, 0.0), 0.0).y + 9.71).abs() < 0.05);
    }

    #[test]
    fn east_root_addresses_are_offset() {
        assert_eq!(
            TileId::from_uri("e/t/14/3/9.glb"),
            Some(TileId {
                level: 14,
                x: 16387,
                y: 9
            })
        );
        assert_eq!(
            TileId::from_uri("w/s/7/40/90.subtree"),
            Some(TileId { level: 7, x: 40, y: 90 })
        );
    }
}
