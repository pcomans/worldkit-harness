//! The end of the built world: it fades into the sky's horizon, so that the edge of what is known looks
//! neither like a cliff nor like land.
//!
//! The pass that draws the sky does it (`AtmosphereEdge`, in our fork of Bevy): what is drawn takes the
//! horizon's colour the nearer it lies to a place that does not exist, and where nothing is drawn below
//! the horizon there is only that colour. Nothing hangs in the air, whatever the slope.

use bevy::{
    asset::RenderAssetUsages,
    pbr::{AtmosphereEdge, AtmosphereMode, AtmosphereSettings},
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat},
};

use crate::{
    geo::{COARSEST, Frame, TileId},
    stream::{StreamSet, Streaming},
};

/// What exists is asked at this level (about 240 x 300 m): finer gaps are holes, not the edge.
const LEVEL: u8 = 16;
/// The haze closes over this distance.
const WIDTH: f32 = 220.0;
/// From this height, metres, the air is worked out for each pixel.
const HIGH: f32 = 2_500.0;
/// So far off land is seen from below that, metres, where the world has no end.
const FAR: f32 = 100_000.0;
/// Cells along a block.
const CELLS: u32 = 1 << (LEVEL - COARSEST);

/// The blocks around the viewer that exist, in cells: rows from north to south.
#[derive(Resource, Default)]
pub struct Haze {
    /// The block in the middle, and how many lie on each side of it.
    middle: Option<TileId>,
    beside: UVec2,
    cells: Vec<u8>,
    known: usize,
    changed: bool,
}

const NOTHING: u8 = 0;
/// Something, with nothing less than `WIDTH` away.
const EDGE: u8 = 128;
const INSIDE: u8 = 255;

pub fn plugin(app: &mut App) {
    app.init_resource::<Haze>().add_systems(Update, show.after(StreamSet));
}

impl Haze {
    /// Looks again at what exists in the blocks up to `beside` the one in the `middle`, if another
    /// number of them is `known` now. `exists` does not know while a block's page is on its way.
    pub fn look(&mut self, middle: TileId, beside: UVec2, known: usize, exists: impl Fn(TileId) -> Option<bool>) {
        if self.middle == Some(middle) && self.known == known {
            return;
        }
        let size = (beside * 2 + 1) * CELLS;
        let first = (
            (middle.x as i64 - beside.x as i64) * CELLS as i64,
            (middle.y as i64 + 1 + beside.y as i64) * CELLS as i64 - 1,
        );
        // Cells as wide as those in the middle, though a row can be of tiles of another width.
        let (rows, wide) = (1i64 << LEVEL, middle.span());
        let mut cells: Vec<u8> = (0..size.y)
            .flat_map(|j| (0..size.x).map(move |i| (i, j)))
            .map(|(i, j)| {
                let y = first.1 - j as i64;
                // Beyond a pole lies no edge.
                let there = !(0..rows).contains(&y) || {
                    let row = TileId {
                        level: LEVEL,
                        x: 0,
                        y: y as u32,
                    };
                    let west = ((first.0 + i as i64) * wide as i64).rem_euclid(2 * rows) as u32;
                    (west / row.span()..(west + wide).div_ceil(row.span()))
                        .all(|x| exists(TileId { x, ..row }).unwrap_or(true))
                };
                if there { INSIDE } else { NOTHING }
            })
            .collect();
        // Away from the equator a cell is narrower than the haze.
        let span = (WIDTH / cell(middle)).ceil().as_uvec2();
        let at = |i: u32, j: u32| (j * size.x + i) as usize;
        for j in 0..size.y {
            for i in 0..size.x {
                let (left, right) = (i.saturating_sub(span.x), (i + span.x).min(size.x - 1));
                let (top, bottom) = (j.saturating_sub(span.y), (j + span.y).min(size.y - 1));
                if cells[at(i, j)] == INSIDE
                    && (top..=bottom).any(|y| (left..=right).any(|x| cells[at(x, y)] == NOTHING))
                {
                    cells[at(i, j)] = EDGE;
                }
            }
        }
        *self = Self {
            middle: Some(middle),
            beside,
            cells,
            known,
            changed: true,
        };
    }

    /// The scene's east and south where the cells begin, and the size of one.
    fn place(&self, frame: &Frame) -> Option<(Vec2, Vec2)> {
        let middle = self.middle?;
        let cell = cell(middle);
        // From the block the viewer is in, where metres have to be right.
        let corner = frame.to_scene(middle.corner(), 0.0).xz();
        Some((corner - (self.beside * CELLS).as_vec2() * cell, cell))
    }

    /// Metres in plan from a place in the scene to the nearest that is known not to exist.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn to_edge(&self, frame: &Frame, at: Vec3) -> Option<f32> {
        let (origin, cell) = self.place(frame)?;
        let columns = (self.beside.x * 2 + 1) * CELLS;
        let nothing = self.cells.iter().enumerate().filter(|(_, c)| **c == NOTHING);
        nothing
            .map(|(k, _)| {
                let low = origin + UVec2::new(k as u32 % columns, k as u32 / columns).as_vec2() * cell;
                at.xz().distance(at.xz().clamp(low, low + cell))
            })
            .reduce(f32::min)
    }
}

/// A cell in metres.
fn cell(block: TileId) -> Vec2 {
    block.size_m().as_vec2() / CELLS as f32
}

fn show(
    mut haze: ResMut<Haze>,
    frame: Res<Frame>,
    mut images: ResMut<Assets<Image>>,
    mut cameras: Query<(&mut AtmosphereSettings, &Transform)>,
    streaming: Res<Streaming>,
) {
    for (mut sky, at) in &mut cameras {
        // The tables reach as far as the view from the ground does, and no farther up than the air.
        let high = at.translation.y > HIGH;
        let method = if high {
            AtmosphereMode::Raymarched
        } else {
            AtmosphereMode::LookupTexture
        };
        if sky.rendering_method as u32 != method as u32 {
            sky.rendering_method = method;
        }
        if streaming.whole && sky.edge.is_some() {
            sky.edge = None;
        }
        if streaming.whole && sky.aerial_view_lut_max_distance != FAR {
            sky.aerial_view_lut_max_distance = FAR;
        }
    }
    if streaming.whole {
        return;
    }
    let Some((origin, texel)) = haze.place(&frame) else {
        return;
    };
    for (mut sky, _) in &mut cameras {
        let mask = match &sky.edge {
            Some(edge) if !haze.changed => edge.mask.clone(),
            _ => {
                let size = (haze.beside * 2 + 1) * CELLS;
                images.add(Image::new(
                    Extent3d {
                        width: size.x,
                        height: size.y,
                        depth_or_array_layers: 1,
                    },
                    TextureDimension::D2,
                    haze.cells.clone(),
                    TextureFormat::R8Unorm,
                    RenderAssetUsages::RENDER_WORLD,
                ))
            }
        };
        sky.edge = Some(AtmosphereEdge {
            mask,
            origin,
            texel,
            width: WIDTH,
        });
    }
    haze.changed = false;
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::math::DVec2;

    #[test]
    fn haze_begins_where_what_exists_ends_at_every_latitude() {
        for lat in [0.1, 38.0, 70.0] {
            let place = DVec2::new(20.0, lat);
            let middle = TileId::containing(COARSEST, place);
            let frame = Frame::at(place);
            // The block to the west exists, and nothing beyond it.
            let exists = |t: TileId| Some(t.x >= (middle.x - 1) * CELLS);
            let mut haze = Haze::default();
            haze.look(middle, UVec2::new(3, 2), 35, exists);
            let corner = middle.corner();
            for metres in [5.0, 100.0, 400.0] {
                let east = metres / middle.size_m().x * middle.sides_deg().x;
                let at = frame.to_scene(corner + DVec2::new(east, -middle.sides_deg().y / 2.0), 0.0);
                let away = haze.to_edge(&frame, at).unwrap();
                let expected = (middle.size_m().x + metres) as f32;
                assert!((away - expected).abs() < 2.0, "{lat}: {away} for {expected}");
            }
            // The shader looks for the edge only from cells that say it is near.
            let row = &haze.cells[..28];
            let near = (WIDTH / cell(middle).x).ceil() as usize;
            assert!(row[..8].iter().all(|c| *c == NOTHING));
            assert!(row[8..8 + near].iter().all(|c| *c == EDGE), "{lat}: {row:?}");
            assert!(row[8 + near..].iter().all(|c| *c == INSIDE), "{lat}: {row:?}");
        }
    }

    #[test]
    fn the_haze_reads_rows_of_tiles_of_another_width() {
        // On either side of the line where tiles widen, a world that ends two blocks to the west.
        for lat in [60.4688, 60.4687] {
            let place = DVec2::new(20.0, lat);
            let middle = TileId::containing(COARSEST, place);
            let edge = middle.corner().x - 2.0 * middle.sides_deg().x;
            let mut haze = Haze::default();
            haze.look(middle, UVec2::new(3, 2), 1, |t| {
                assert!(t.x < t.columns());
                Some(t.corner().x >= edge - 1e-9)
            });
            for row in haze.cells.chunks(28) {
                assert!(
                    row[..4].iter().all(|c| *c == NOTHING) && row[4..].iter().all(|c| *c != NOTHING),
                    "{row:?}"
                );
            }
        }
    }

    #[test]
    fn a_block_on_its_way_is_no_edge() {
        let place = DVec2::new(20.0, 10.0);
        let middle = TileId::containing(COARSEST, place);
        let mut haze = Haze::default();
        haze.look(middle, UVec2::ONE, 1, |_| None);
        assert_eq!(haze.to_edge(&Frame::at(place), Vec3::ZERO), None);
        haze.look(middle, UVec2::ONE, 2, |t| Some(t.ancestor(COARSEST) == middle));
        assert!(haze.to_edge(&Frame::at(place), Vec3::ZERO).unwrap() < 1300.0);
    }
}
