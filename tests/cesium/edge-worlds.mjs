// The made-up edge worlds' names and cells (PHP-241), alone: read
// without loading the writer, and by tests/cesium/make-worlds.mjs, which
// writes them. Grid level 16 cells
// [cx, cy] (y from the south); the start in the middle of its cell. No real
// place. Licence and sources: tests/cesium/support.mjs.

const COLS = 2 ** 17;
const ROWS = 2 ** 16;
const ROW = 40000; // a made-up row near 39.7° N
const ROW_MIN = 2185; // the built band (game/scripts/tiles3d/earth_frame.gd)
const ROW_MAX = 63351;

/** name -> { cells: [[cx, cy]], start: [cx, cy] }. */
export const EDGE_WORLDS = Object.freeze({
  180: { cells: [[COLS - 2, ROW], [COLS - 1, ROW], [0, ROW], [1, ROW]], start: [COLS - 1, ROW] },
  meridian: { cells: [[COLS / 2 - 1, ROW], [COLS / 2, ROW]], start: [COLS / 2, ROW] },
  equator: { cells: [[50000, ROWS / 2 - 1], [50000, ROWS / 2]], start: [50000, ROWS / 2 - 1] },
  "north-band": { cells: [[70000, ROW_MAX - 2], [70000, ROW_MAX - 1]], start: [70000, ROW_MAX - 1] },
  "south-band": { cells: [[90000, ROW_MIN], [90000, ROW_MIN + 1]], start: [90000, ROW_MIN] },
  "180-equator": { cells: [[COLS - 1, ROWS / 2 - 1], [0, ROWS / 2 - 1], [COLS - 1, ROWS / 2], [0, ROWS / 2]], start: [0, ROWS / 2] },
});
