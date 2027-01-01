//! The halving grid and the local frame the scene is drawn in.
//!
//! The Earth is addressed in f64 degrees. The scene is metres east, up and south
//! of a moving origin on the ellipsoid, so f32 stays precise anywhere on the planet.

use bevy::{
    math::{DMat3, DVec2, DVec3},
    prelude::*,
};

/// The Earth's mean radius, metres.
pub const EARTH_M: f64 = 6_371_000.0;
/// The finest level (about 60 x 76 m), the only one with collision.
pub const FINEST: u8 = 18;
/// The coarsest level near which one walks (about 1 x 1.2 km). Coarser ones are for a view from high up.
pub const COARSEST: u8 = 14;

/// As the meridians draw together the grid's tiles widen (docs/TILES3D_FORMAT.md, The grid): on lines of
/// this level, whose widened tiles are roots of the world's tree beside the two hemispheres,
const BAND: u8 = 7;
/// at so many of its rows from the equator (60.47, 75.94 and 82.97 degrees), to twice the width each time.
const WIDENS: [u32; 3] = [43, 54, 59];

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

/// How many of the narrowest tiles of a level those of a row are wide.
fn span(level: u8, y: u32) -> u32 {
    if level < BAND {
        return 1;
    }
    let (row, half) = (y >> (level - BAND), 1 << (BAND - 1));
    let out = if row < half { half - 1 - row } else { row - half };
    1 << WIDENS.iter().filter(|from| out >= **from).count()
}

/// A grid address: x east from 180° W in its own row, y north from 90° S.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, serde::Serialize, serde::Deserialize)]
pub struct TileId {
    pub level: u8,
    pub x: u32,
    pub y: u32,
}

impl TileId {
    /// Width and height in degrees.
    pub fn sides_deg(self) -> DVec2 {
        DVec2::new(self.span() as f64, 1.0) * 180.0 / (1u64 << self.level) as f64
    }

    /// How many of the narrowest tiles of its level it is wide.
    pub fn span(self) -> u32 {
        span(self.level, self.y)
    }

    /// How many tiles its row has.
    pub fn columns(self) -> u32 {
        (2 << self.level) / self.span()
    }

    /// North-west corner as (lon, lat).
    pub fn corner(self) -> DVec2 {
        DVec2::new(self.x as f64, (self.y + 1) as f64) * self.sides_deg() - DVec2::new(180.0, 90.0)
    }

    /// Width and height in metres at the tile's middle latitude: the frame its vertices are stored in.
    pub fn size_m(self) -> DVec2 {
        let sides = self.sides_deg();
        metres_per_degree(self.corner().y - sides.y / 2.0) * sides
    }

    /// Where the tile's vertices lie on the Earth.
    pub fn bend(self) -> Bend {
        let (sides, size) = (self.sides_deg() * 1f64.to_radians(), self.size_m());
        // Radians of longitude and latitude in a metre of the file.
        let turn = sides / size;
        let (sin, cos) = self.corner().y.to_radians().sin_cos();
        let round = A / (1.0 - E2 * sin * sin).sqrt() * cos;
        Bend {
            east: (round * turn.x) as f32,
            widens: (sin * turn.x) as f32,
            leans: (DVec2::new(cos, 1.0) * turn).as_vec2(),
            north: (sin * round * turn.x * turn.x / 2.0) as f32,
            sinks: (DVec2::new(cos * round * turn.x * turn.x, turn.y) / 2.0).as_vec2(),
            wide: (self.level < COARSEST).then_some(self),
        }
    }

    /// Longitude and latitude of a place in the tile's file.
    fn lonlat(self, p: Vec3) -> DVec2 {
        self.corner() + p.xz().as_dvec2() / self.size_m() * self.sides_deg() * DVec2::new(1.0, -1.0)
    }

    /// The place in it that is nearest to another, by longitude and latitude.
    pub fn nearest(self, to: DVec2) -> DVec2 {
        let (corner, sides) = (self.corner(), self.sides_deg());
        let middle = corner.x + sides.x / 2.0;
        let east = wrap(to.x - middle).clamp(-sides.x / 2.0, sides.x / 2.0);
        DVec2::new(wrap(middle + east), to.y.clamp(corner.y - sides.y, corner.y))
    }

    /// Metres east and south of the tile's corner to a place in it.
    pub fn plan(self, lonlat: DVec2) -> Vec2 {
        let from = (lonlat - self.corner()) * DVec2::new(1.0, -1.0);
        let flat = (from / self.sides_deg() * self.size_m()).as_vec2();
        self.bend().place(Vec3::new(flat.x, 0.0, flat.y)).xz()
    }

    pub fn containing(level: u8, lonlat: DVec2) -> Self {
        let n = (1u64 << level) as f64;
        let y = ((lonlat.y + 90.0) * n / 180.0).clamp(0.0, n - 1.0) as u32;
        Self {
            level,
            x: ((wrap(lonlat.x) + 180.0) * n / 180.0) as u32 / span(level, y),
            y,
        }
    }

    /// The level of the root over it in the world's tree: a hemisphere, or a widened tile.
    pub fn root_level(self) -> u8 {
        if self.span() > 1 { BAND } else { 0 }
    }

    /// The root over it in the world's tree, where the pages on the way to it begin.
    pub fn root(self) -> Self {
        self.ancestor(self.root_level())
    }

    pub fn ancestor(self, level: u8) -> Self {
        assert!(level >= self.root_level(), "{self:?} has no ancestor at level {level}");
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

    /// `w/t/14/5232/11639`: where the tree keeps this tile's file of a kind, `t`ile or `s`ubtree. Under a
    /// widened root, `7/36/107/t/7/0/5`: the root's address and the tile's inside it.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn uri(self, kind: char) -> String {
        if self.root_level() == BAND {
            let (root, level) = (self.ancestor(BAND), self.level - BAND);
            let (x, y) = (self.x - (root.x << level), self.y - (root.y << level));
            return format!("{BAND}/{}/{}/{kind}/{level}/{x}/{y}", root.x, root.y);
        }
        let half = 1 << self.level;
        let (side, x) = if self.x < half {
            ('w', self.x)
        } else {
            ('e', self.x - half)
        };
        format!("{side}/{kind}/{}/{x}/{}", self.level, self.y)
    }

    /// `w/t/14/5232/11639.glb`: a root and the address inside it. None for what is not in the tree.
    pub fn from_uri(uri: &str) -> Option<Self> {
        let (path, _) = uri.rsplit_once('.')?;
        let parts: Vec<&str> = path.split('/').collect();
        let (root, address) = parts.split_at_checked(parts.len().checked_sub(4)?)?;
        let number = |s: &str| s.parse::<u32>().ok();
        let (level, x, y) = (number(address[1])?, number(address[2])?, number(address[3])?);
        let (root, over) = match root {
            ["w"] => (Self { level: 0, x: 0, y: 0 }, 0),
            ["e"] => (Self { level: 0, x: 1, y: 0 }, 0),
            [band, x, y] if number(band)? == BAND as u32 => {
                let (x, y) = (number(x)?, number(y)?);
                (Self { level: BAND, x, y }, BAND)
            }
            _ => return None,
        };
        let inside = level <= (FINEST - over) as u32 && x < 1 << level && y < 1 << level;
        if !inside || root.y >= 1 << over {
            return None;
        }
        let id = Self {
            level: over + level as u8,
            x: (root.x << level) + x,
            y: (root.y << level) + y,
        };
        (id.root_level() == over && id.x < id.columns()).then_some(id)
    }
}

/// How a tile's file, a flat rectangle as wide at its north side as at its south, lies on the Earth. There
/// the meridians draw together toward the pole, a parallel curves and the ground falls away: near the
/// equator by centimetres across the widest tile, where tiles are widened by metres. Placed so, each
/// vertex is where its longitude, latitude and height are, and tiles of all widths meet on their sides.
#[derive(Clone, Copy, Debug)]
pub struct Bend {
    east: f32,
    widens: f32,
    leans: Vec2,
    north: f32,
    sinks: Vec2,
    /// A tile so wide that each place in it has to be worked out.
    wide: Option<TileId>,
}

impl Default for Bend {
    /// None: for what is no tile.
    fn default() -> Self {
        Self {
            east: 1.0,
            widens: 0.0,
            leans: Vec2::ZERO,
            north: 0.0,
            sinks: Vec2::ZERO,
            wide: None,
        }
    }
}

impl Bend {
    /// From the file's metres east, up and south of the tile's corner to those of `Frame::tile`.
    pub fn place(self, p: Vec3) -> Vec3 {
        if let Some(id) = self.wide {
            return Frame::at(id.corner()).to_scene(id.lonlat(p), p.y as f64);
        }
        let Vec3 { x, y, z } = p;
        Vec3::new(
            x * (self.east + self.widens * z + self.leans.x * y),
            y - self.sinks.x * x * x - self.sinks.y * z * z,
            z * (1.0 + self.leans.y * y) - self.north * x * x,
        )
    }

    /// A direction at a place in the file, as it is there on the Earth.
    pub fn turn(self, p: Vec3, normal: Vec3) -> Vec3 {
        let Some(id) = self.wide else { return normal };
        Frame::at(id.corner()).orientation(id.lonlat(p)) * normal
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
    fn the_grid_is_the_one_the_world_was_built_on() {
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/grid-cases.json")).unwrap();
        let cases = cases["tiles"].as_array().unwrap();
        assert!(cases.len() > 50);
        for case in cases {
            let number = |k: &str| case[k].as_f64().unwrap();
            let id = TileId::containing(number("level") as u8, DVec2::new(number("lon"), number("lat")));
            assert_eq!((id.x as f64, id.y as f64), (number("x"), number("y")), "{case}");
            let (corner, sides) = (id.corner(), id.sides_deg());
            let found = [corner.x, corner.y - sides.y, corner.x + sides.x, corner.y];
            // The JSON reader may be a last digit off.
            let same = |(found, side): (&f64, &str)| (found - number(side)).abs() < 1e-12;
            assert!(
                found.iter().zip(["west", "south", "east", "north"]).all(same),
                "{case}: {found:?}"
            );
            let file = case["file"].as_str().unwrap();
            assert_eq!(format!("{}.glb", id.uri('t')), file);
            assert_eq!(TileId::from_uri(file), Some(id));
        }
    }

    #[test]
    fn an_address_outside_the_tree_is_none() {
        // Off its root, under a hemisphere where tiles are widened, and under a root that is none.
        for uri in [
            "w/t/14/16384/9000.glb",
            "w/t/14/3/2.glb",
            "7/36/64/t/0/0/0.glb",
            "7/128/110/t/0/0/0.glb",
            "7/3/110/t/12/0/0.glb",
            "x/t/0/0/0.glb",
            "t/0/0/0.glb",
        ] {
            assert_eq!(TileId::from_uri(uri), None, "{uri}");
        }
    }

    #[test]
    fn a_tiles_vertices_lie_where_the_earth_has_them() {
        for lat in [-83.5, -76.0, -61.0, -20.0, 0.1, 38.0, 60.46, 60.48, 75.0, 76.0, 83.9] {
            for level in COARSEST..=FINEST {
                let id = TileId::containing(level, DVec2::new(179.999, lat));
                let (frame, size, bend) = (Frame::at(id.corner()), id.size_m().as_vec2(), id.bend());
                for part in [Vec2::ZERO, Vec2::X, Vec2::Y, Vec2::ONE, Vec2::new(0.5, 0.3)] {
                    for height in [-50.0, 0.0, 400.0] {
                        let place = id.corner() + part.as_dvec2() * DVec2::new(1.0, -1.0) * id.sides_deg();
                        let truth = frame.to_scene(place, height as f64);
                        let found = bend.place(Vec3::new(part.x * size.x, height, part.y * size.y));
                        assert!(
                            (found - truth).length() < 0.01,
                            "{id:?} {part} {height}: {found} for {truth}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn neighbours_meet_and_positions_survive_a_move_of_origin() {
        for lat in [-60.0, 0.1, 38.0, 80.0] {
            let place = DVec2::new(179.999, lat);
            let frame = Frame::at(place);
            let id = TileId::containing(FINEST, place);
            let size = id.size_m().as_vec2();
            let far = frame.tile(id).transform_point(Vec3::new(size.x, 5.0, size.y));
            let truth = frame.to_scene(id.corner() + DVec2::new(1.0, -1.0) * id.sides_deg(), 5.0);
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
            TileId::from_uri("e/t/14/3/9009.glb"),
            Some(TileId {
                level: 14,
                x: 16387,
                y: 9009
            })
        );
        assert_eq!(
            TileId::from_uri("w/s/7/40/90.subtree"),
            Some(TileId { level: 7, x: 40, y: 90 })
        );
    }
}
