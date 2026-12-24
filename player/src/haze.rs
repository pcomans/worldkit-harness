//! The end of the built world: it fades into haze, so that the edge of what is known looks
//! neither like a cliff nor like land.
//!
//! A tile on the edge carries its own haze, so haze comes, goes and moves with it. Beyond the
//! edge, one sheet of the same haze follows the viewer.

use bevy::{
    asset::RenderAssetUsages,
    light::{NotShadowCaster, NotShadowReceiver},
    mesh::{Indices, PrimitiveTopology},
    prelude::*,
};

use crate::{
    geo::TileId,
    stream::{REACH, StreamSet, Viewer},
};

/// What exists is asked at this level (about 240 x 300 m): finer gaps are holes, not the edge.
const LEVEL: u8 = 16;
/// The haze closes over this distance.
const WIDTH: f32 = 220.0;
/// Sheets this high above the tile's lowest ground, seen together as one bank.
const SHEETS: [f32; 5] = [1.5, 6.0, 13.0, 24.0, 40.0];
const STEP: f32 = 40.0;
/// The sheet beyond the edge lies this far below the lowest ground loaded.
const DEPTH: f32 = 60.0;

#[derive(Resource)]
pub struct Haze(Handle<StandardMaterial>);

#[derive(Component)]
struct Beyond;

#[derive(Component)]
pub struct Bank;

pub fn plugin(app: &mut App) {
    app.add_systems(Startup, beyond)
        .add_systems(Update, follow.after(StreamSet));
}

fn beyond(mut commands: Commands, mut meshes: ResMut<Assets<Mesh>>, mut materials: ResMut<Assets<StandardMaterial>>) {
    let material = materials.add(StandardMaterial {
        // The colour of the low sky. Unlit, so that sheets at any depth match: the sky model
        // lets no sun below sea level.
        base_color: Color::srgb(0.83, 0.87, 0.90),
        unlit: true,
        alpha_mode: AlphaMode::Blend,
        cull_mode: None,
        ..default()
    });
    let mut sheet = Sheets::default();
    const AROUND: u32 = 48;
    // Solid as far as the world is drawn, then thinning out into the sky's own horizon.
    for (radius, alpha) in [(REACH, 1.0), (REACH * 1.9, 0.0)] {
        for i in 0..AROUND {
            let angle = i as f32 / AROUND as f32 * std::f32::consts::TAU;
            sheet.vertex(Vec3::new(angle.cos() * radius, 0.0, angle.sin() * radius), alpha);
        }
    }
    let middle = sheet.vertex(Vec3::ZERO, 1.0);
    for i in 0..AROUND {
        let next = (i + 1) % AROUND;
        sheet.indices.extend([middle, next, i]);
        sheet
            .indices
            .extend([i, next, AROUND + i, AROUND + i, next, AROUND + next]);
    }
    commands.spawn((
        Beyond,
        Mesh3d(meshes.add(sheet.mesh())),
        MeshMaterial3d(material.clone()),
        Transform::default(),
        NotShadowCaster,
        NotShadowReceiver,
    ));
    commands.insert_resource(Haze(material));
}

fn follow(viewer: Res<Viewer>, mut sheet: Single<&mut Transform, With<Beyond>>) {
    sheet.translation = Vec3::new(viewer.position.x, viewer.lowest - DEPTH, viewer.position.z);
}

impl Haze {
    /// Gives a tile the haze of the edge it lies on, if it does.
    pub fn spawn(
        &self,
        commands: &mut Commands,
        meshes: &mut Assets<Mesh>,
        visual: Entity,
        id: TileId,
        floor: f32,
        exists: impl Fn(TileId) -> bool,
    ) {
        if let Some(mesh) = bank(id, floor, exists) {
            commands.spawn((
                Bank,
                Mesh3d(meshes.add(mesh)),
                MeshMaterial3d(self.0.clone()),
                NotShadowCaster,
                NotShadowReceiver,
                ChildOf(visual),
            ));
        }
    }
}

#[derive(Default)]
struct Sheets {
    positions: Vec<Vec3>,
    colours: Vec<[f32; 4]>,
    indices: Vec<u32>,
}

impl Sheets {
    fn vertex(&mut self, at: Vec3, alpha: f32) -> u32 {
        self.positions.push(at);
        self.colours.push([1.0, 1.0, 1.0, alpha]);
        self.positions.len() as u32 - 1
    }

    fn mesh(self) -> Mesh {
        let normals = vec![Vec3::Y; self.positions.len()];
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, self.positions)
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
            .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, self.colours)
            .with_inserted_indices(Indices::U32(self.indices))
    }
}

/// The haze over a tile, in its own metres, or none when it is not on the edge.
fn bank(id: TileId, floor: f32, exists: impl Fn(TileId) -> bool) -> Option<Mesh> {
    let size = id.size_m().as_vec2();
    let n = (size / STEP).ceil().max(Vec2::ONE).as_uvec2();
    let at = |i: u32, j: u32| UVec2::new(i, j).as_vec2() / n.as_vec2();
    let nearness: Vec<f32> = (0..=n.y)
        .flat_map(|j| (0..=n.x).map(move |i| (i, j)))
        .map(|(i, j)| 1.0 - (to_edge(id, at(i, j), &exists) / WIDTH).min(1.0))
        .collect();
    if nearness.iter().all(|a| *a <= 0.0) {
        return None;
    }
    let mut sheets = Sheets::default();
    for (k, height) in SHEETS.iter().enumerate() {
        // The higher the sheet, the nearer the edge it begins: the bank rises towards it.
        let from = k as f32 / SHEETS.len() as f32 * 0.6;
        let first = sheets.positions.len() as u32;
        for j in 0..=n.y {
            for i in 0..=n.x {
                let near = nearness[(j * (n.x + 1) + i) as usize];
                let alpha = ((near - from) / (1.0 - from)).clamp(0.0, 1.0);
                let p = at(i, j) * size;
                sheets.vertex(Vec3::new(p.x, floor + height, p.y), alpha * alpha * (3.0 - 2.0 * alpha));
            }
        }
        for j in 0..n.y {
            for i in 0..n.x {
                let a = first + j * (n.x + 1) + i;
                let quad = [a, a + n.x + 1, a + 1, a + 1, a + n.x + 1, a + n.x + 2];
                if quad.iter().any(|v| sheets.colours[*v as usize][3] > 0.0) {
                    sheets.indices.extend(quad);
                }
            }
        }
    }
    Some(sheets.mesh())
}

/// Metres from a spot in a tile (0 to 1 east and south) to the nearest place that does not exist,
/// or at least `WIDTH`.
fn to_edge(id: TileId, spot: Vec2, exists: &impl Fn(TileId) -> bool) -> f32 {
    let scale = 2f64.powi(LEVEL as i32 - id.level as i32);
    let east = (id.x as f64 + spot.x as f64) * scale;
    let north = (id.y as f64 + 1.0 - spot.y as f64) * scale;
    let columns = 1i64 << (LEVEL + 1);
    let mut nearest = f32::MAX;
    // Away from the equator a cell is narrower than the haze.
    let cell = id.size_m() / scale;
    let (across, up) = (
        (WIDTH as f64 / cell.x).ceil() as i64,
        (WIDTH as f64 / cell.y).ceil() as i64,
    );
    for y in north.floor() as i64 - up..=north.floor() as i64 + up {
        for x in east.floor() as i64 - across..=east.floor() as i64 + across {
            if y < 0 || y >= columns / 2 {
                continue;
            }
            let cell = TileId {
                level: LEVEL,
                x: x.rem_euclid(columns) as u32,
                y: y as u32,
            };
            if !exists(cell) {
                let off = |v: f64, low: i64| v - v.clamp(low as f64, low as f64 + 1.0);
                let away = bevy::math::DVec2::new(off(east, x), off(north, y)) * cell.size_m();
                nearest = nearest.min(away.length() as f32);
            }
        }
    }
    nearest
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn haze_closes_towards_what_does_not_exist_at_every_level() {
        // Nothing exists west of this column.
        let first = 40_000;
        let exists = |t: TileId| t.x >= first;
        let tile = |level: u8, x: u32, row: u32| TileId {
            level,
            x: x >> (LEVEL - level.min(LEVEL)) << level.saturating_sub(LEVEL),
            y: (row >> (LEVEL - level.min(LEVEL))) << level.saturating_sub(LEVEL),
        };
        // One row near 20 degrees north, one near 70.
        for (level, row) in [
            (14, 40_000),
            (16, 40_000),
            (18, 40_000),
            (14, 58_300),
            (16, 58_300),
            (18, 58_300),
        ] {
            let id = tile(level, first, row);
            assert_eq!(to_edge(id, Vec2::new(0.0, 0.5), &exists), 0.0, "level {level}");
            let width = id.size_m().x as f32;
            let middle = to_edge(id, Vec2::splat(0.5), &exists);
            assert!(
                middle > WIDTH || (middle - width / 2.0).abs() < 0.5,
                "level {level}: {middle}"
            );
            assert!(bank(id, 0.0, exists).is_some());
            assert!(bank(tile(level, first + 8, row), 0.0, exists).is_none());
        }
    }
}
