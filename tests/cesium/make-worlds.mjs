// Made-up edge worlds for the translated Cesium tests' loader sections
// (PHP-241, game/tests/cesium_earth_test.gd): whole cells of flat ground on
// the edge lines (across 180°, across the prime meridian between the two
// roots, across the equator, on the built band's edges near 84° N and S),
// written by the build's writer (pipeline/lib/tiles3d-write.mjs: tileGlb,
// meshopt-compressed, and writeWorld), so the Earth loader reads exactly
// the contract's files. No real place.
//
//   node tests/cesium/make-worlds.mjs --out=<an empty or missing directory>
//
// Writes <out>/<name>/tileset.json per world in EDGE_WORLDS
// (tests/cesium/edge-worlds.mjs). Each tile is
// staged under a projection centred on that tile: the ground is flat, so
// any projection gives the same tile. Licence and sources:
// tests/cesium/support.mjs.

import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { tileBounds } from "../../pipeline/lib/quad-grid.mjs";
import { tileGlb, writeWorld } from "../../pipeline/lib/tiles3d-write.mjs";
import { EDGE_WORLDS } from "./edge-worlds.mjs";
import { cellsTiles } from "./world.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../../game/materials.json", import.meta.url), "utf8")).materials;
const COLS = 2 ** 17;
const HEIGHT_M = 12.5;
const SKIRT_M = [0.5, 1, 2, 4, 8];

const CELL_DEG = 360 / COLS;
const middle = ([cx, cy]) => ({ lat: (cy + 0.5) * CELL_DEG - 90, lon: (cx + 0.5) * CELL_DEG - 180 });

/** A flat stage tile over `rect` (plan mm): a fan of ground and a skirt on every side, Godot's clockwise fronts. */
export function flatTile(T, [w, s, e, n], height = HEIGHT_M) {
  const P = (eMm, nMm, h = height) => [eMm / 1000, h, -nMm / 1000];
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const ring = [[w, s], [mx, s], [e, s], [e, my], [e, n], [mx, n], [w, n], [w, my]];
  const ground = { node: "ground", feature: 0, group: -1, positions: [], normals: [], indices: [] };
  const skirt = { node: "ground", feature: 0, group: -1, positions: [], normals: [], indices: [], skirt: true };
  const tri = (part, a, b, c) => {
    const base = part.positions.length / 3;
    for (const p of [a, b, c]) part.positions.push(...p), part.normals.push(0, 1, 0);
    part.indices.push(base, base + 2, base + 1);
  };
  for (let i = 0; i < ring.length; i += 1) tri(ground, P(mx, my), P(...ring[i]), P(...ring[(i + 1) % ring.length]));
  const d = height - SKIRT_M[T];
  for (const [a, b] of [[[w, s], [e, s]], [[e, s], [e, n]], [[e, n], [w, n]], [[w, n], [w, s]]]) {
    tri(skirt, P(...a), P(...a, d), P(...b));
    tri(skirt, P(...b), P(...a, d), P(...b, d));
  }
  return { level: T, palette: [["area:grass", "area_grass"]], parts: [ground, skirt], ...(T === 0 ? { collision: { convex: [] } } : {}) };
}

/** Tile (L, x, y) of flat ground at `height` (m), staged under a projection centred on it: its GLB bytes. */
export function glbOf(L, x, y, height = HEIGHT_M) {
  const b = tileBounds(L, x, y);
  const projection = createProjection({ lon: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 });
  const rectMm = [projection.toPlan([b.west, 0])[0], projection.toPlan([0, b.south])[1], projection.toPlan([b.east, 0])[0], projection.toPlan([0, b.north])[1]].map((v) => Math.round(v * 1000));
  return tileGlb(flatTile(18 - L, rectMm, height), { L, x, y, rectMm, projection, materials: MATERIALS });
}

export function writeEdgeWorld(out, name) {
  const w = EDGE_WORLDS[name];
  if (!w) throw new Error(`no edge world ${name}`);
  writeFlatWorld(out, w);
}

/** A world of whole flat cells { cells: [[cx, cy]], start: [cx, cy] } into `out`. */
export function writeFlatWorld(out, w) {
  const tiles = cellsTiles(w.cells).map((t) => ({ ...t, glb: glbOf(t.L, t.x, t.y) }));
  const m = middle(w.start);
  writeWorld({
    out,
    tiles,
    metadata: { water_level_m: 0, level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: SKIRT_M, draw_hysteresis_m: 440, starts: [{ name: `16/${w.start[0]}/${w.start[1]}`, lat: m.lat, lon: m.lon, height_m: HEIGHT_M + 2, heading_deg: 0 }] },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv.slice(2).find((a) => a.startsWith("--out="));
  if (!arg) throw new Error("usage: node tests/cesium/make-worlds.mjs --out=<an empty or missing directory>");
  const out = arg.slice("--out=".length);
  if (existsSync(out) && readdirSync(out).length > 0) throw new Error(`${out} is not empty: the worlds are written into an empty directory`);
  for (const name of Object.keys(EDGE_WORLDS)) {
    const dir = join(out, name);
    mkdirSync(dir, { recursive: true });
    writeEdgeWorld(dir, name);
    console.log(`edge world ${name}: ${dir}`);
  }
}
