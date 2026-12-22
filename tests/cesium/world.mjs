// Made-up world trees for the translated Cesium tests (PHP-241): whole
// cells' tile lists and a world written by the build's writer
// (pipeline/lib/tiles3d-write.mjs) into a scratch folder. No real place:
// cells are wherever a test puts them, on edge-case lines (the 180° line,
// the prime meridian between the two roots, the equator, near the poles).
// Licence and sources: tests/cesium/support.mjs.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { writeWorld } from "../../pipeline/lib/tiles3d-write.mjs";

/** Grid level of a cell (T2). */
export const CELL_L = 16;

/** The 23 tiles a whole cell (16, cx, cy) brings: its T4, T3, itself, 4 T1, 16 T0. */
export function cellTiles(cx, cy) {
  const out = [];
  for (let L = 14; L <= 18; L += 1) {
    const shift = L - CELL_L;
    if (shift <= 0) out.push({ L, x: cx >> -shift, y: cy >> -shift });
    else for (let dy = 0; dy < 2 ** shift; dy += 1) for (let dx = 0; dx < 2 ** shift; dx += 1) out.push({ L, x: cx * 2 ** shift + dx, y: cy * 2 ** shift + dy });
  }
  return out;
}

/** The tiles of several cells, each tile once. */
export function cellsTiles(cells) {
  const seen = new Map();
  for (const [cx, cy] of cells) for (const t of cellTiles(cx, cy)) seen.set(`${t.L}/${t.x}/${t.y}`, t);
  return [...seen.values()];
}

export const METADATA = Object.freeze({
  water_level_m: 0,
  level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6],
  level_skirt_m: [0.5, 1, 2, 4, 8],
  draw_hysteresis_m: 440,
  starts: [{ name: "made-up start", lat: 0.001, lon: 0.001, height_m: 10, heading_deg: 0 }],
});

const scratch = [];
/** A fresh scratch folder (removed by cleanup()). */
export function scratchDir(tag) {
  const d = mkdtempSync(join(tmpdir(), `worldkit-cesium-${tag}-`));
  scratch.push(d);
  return d;
}
export function cleanup() {
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true });
}

/**
 * A world of the given cells written by the writer; tile GLBs are stand-in
 * bytes (writeWorld writes them as given). Returns { dir, tileset, read(rel) }.
 */
export function writeCells(tag, cells, metadata = METADATA) {
  const dir = join(scratchDir(tag), "world");
  const tiles = cellsTiles(cells).map((t) => ({ ...t, glb: Buffer.from(`made-up tile ${t.L}/${t.x}/${t.y}`) }));
  writeWorld({ out: dir, tiles, metadata });
  return { dir, tileset: JSON.parse(readFileSync(join(dir, "tileset.json"), "utf8")), read: (rel) => readFileSync(join(dir, rel)) };
}
