// Made-up places for the structure files' tests (docs/STRUCTURES.md;
// tests/structure-build.test.mjs). Open sea at about 30° N, 140° W (no real
// place, no real way): the origin is chosen so that named tile sides fall at
// exact plan x values:
// - lattice A: a quarter side at x = 100 that is not a cell side (the cell
//   sides beside it at about -20.5 and 220.5), a quarter row from y = -50;
// - lattice B: a quarter side at x = 37 that is an x2 block's side (so a
//   cell side too), the same quarter row;
// - lattices C and D: a T1 (and T0) tile side at x = 63 and x = 100 (the
//   tunnel cases' TF1 and TF2).
// A fixture is data: { ways: { key: { tags, nodes } }, ground(x, y),
// profiles: { key: (s) => z } (every station measured), structures: [body],
// landmarks: [key], clip: [x0, y0, x1, y1] }. A roadway's line_digest
// "<digest>" is filled with the map's digest of its way as the build reads
// it; any other value is written as it is.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { lineDigest, pointAt } from "../../../pipeline/lib/decks.mjs";
import { readOsmFeatures } from "../../../pipeline/lib/osm.mjs";
import { createProjection, metresPerDegree } from "../../../pipeline/lib/projection.mjs";
import { cellsTouched, deckProfileFolderOf, squareOfPoints, squarePath } from "../../../pipeline/lib/world-tree.mjs";
import { writeTerrain } from "../synthetic/terrain.mjs";
import { markMadeUp } from "../made-up.mjs";

// The made-up sides: the quarter row's south side at y = -50 on latitude
// 30.01 (a cell side, not a 2-digit one); a quarter side on longitude
// -139.98875 (lattice A, between cell sides) or an x2 block's side on
// -139.995 (lattice B).
const SOUTH = { lat: 30.01, y: -50 };
// C and D: a T1 tile side (so a T0 one too: tile 17/29135/87388's west
// side, quad-grid.mjs tileBounds) at x 63 and at x 100 (the tunnel cases).
const T1_SIDE_LON = -139.98916625976562;
const SIDES = { A: { lon: -139.98875, x: 100 }, B: { lon: -139.995, x: 37 }, C: { lon: T1_SIDE_LON, x: 63 }, D: { lon: T1_SIDE_LON, x: 100 } };
export function originOf(lattice = "A") {
  // The metres a degree north are the origin's own (projection.mjs): a few
  // rounds of the fixed point settle it to the last bit.
  let lat = SOUTH.lat;
  for (let k = 0; k < 4; k += 1) lat = SOUTH.lat - SOUTH.y / metresPerDegree(lat)[1];
  const { lon, x } = SIDES[lattice];
  return { lon: lon - x / metresPerDegree(lat)[0], lat };
}

const json = (value) => `${JSON.stringify(value, null, 1)}\n`;

function osmText(ways, projection) {
  const nodes = [];
  const index = new Map();
  const ref = (p) => {
    const key = `${p[0]},${p[1]}`;
    if (!index.has(key)) {
      index.set(key, nodes.length + 1);
      nodes.push(p);
    }
    return index.get(key);
  };
  const list = Object.entries(ways).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, w]) => ({ id: key.slice(1), refs: w.nodes.map(ref), tags: w.tags }));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- A made-up place for the structure files' tests: hand-written, not real map data. -->",
    '<osm version="0.6" generator="hand-written">',
    // Nine decimals: a made-up node lands on its plan metres to well under a millimetre.
    ...nodes.map((p, k) => {
      const [lon, lat] = projection.toLonLat(p).map((v) => v.toFixed(9));
      return `  <node id="${k + 1}" lat="${lat}" lon="${lon}"/>`;
    }),
    ...list.flatMap((w) => [`  <way id="${w.id}">`, ...w.refs.map((r) => `    <nd ref="${r}"/>`), ...Object.entries(w.tags).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`), "  </way>"]),
    "</osm>",
    "",
  ].join("\n");
}

/**
 * Writes the fixture into dir: place.json, place.osm, terrain.tif and its
 * world tree (dir/world). Returns { place, root, lines (key → the line as
 * the build reads it), projection, squares (structure id → its folder) }.
 */
// centred: the raster's pixel centres on the 2 m grid's vertices (its edges
// a metre off them), so a vertex reads the fixture's ground there exactly,
// not the mean of the four pixels round it (the tunnel fixtures' steps at
// a portal stand where the case says).
export function writeStructurePlace(dir, fixture, { lattice = "A", centred = false } = {}) {
  mkdirSync(dir, { recursive: true });
  const origin = originOf(lattice);
  const projection = createProjection(origin);
  const [x0, y0, x1, y1] = fixture.clip ?? [-15, -45, 215, 85];
  const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => projection.toLonLat(p).map((v) => Number(v.toFixed(9))));
  writeFileSync(join(dir, "place.json"), json({ id: "structure-test", display_name: "Made-up structure place", origin, clip_polygon: ring, osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 2, water_level_m: "none", world: "world" }));
  markMadeUp(dir, "tests/fixtures/structures/structure-place.mjs");
  writeFileSync(join(dir, "place.osm"), osmText(fixture.ways, projection));
  // The raster: the T2 cells the build builds whole (lattice A: plan x -73 m to 457 m; B: -63 m to 467 m) and 10 m round them.
  writeTerrain(join(dir, "terrain.tif"), fixture.ground, { origin, extent: centred ? { halfEastM: 481, halfNorthM: 301, pixelM: 2 } : { halfEastM: 480, halfNorthM: 300, pixelM: 2 } });
  const lines = new Map([...readOsmFeatures(join(dir, "place.osm"), projection)].filter((f) => f.line).map((f) => [f.source_key, f.line]));
  const root = join(dir, "world");
  mkdirSync(root, { recursive: true });
  mkdirSync(join(root, "selections", "structure-test"),{recursive:true});
  writeFileSync(join(root, "selections", "structure-test", "frame.json"), json({ format: "world-harness/world-frame", version: 1, place: "structure-test", origin, note: "made up" }));
  const inPlace = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
  // The hand profiles: every station measured, at the fixture's heights.
  for (const [key, z] of Object.entries(fixture.profiles ?? {})) {
    const line = lines.get(key);
    let length = 0;
    for (let k = 1; k < line.length; k += 1) length += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
    const s = [];
    for (let at = 0; at < length - 1e-9; at += 2) s.push(at);
    s.push(Math.round(length * 1000) / 1000);
    const body = { format: "world-harness/deck-profile", version: 1, way: key, line_digest: lineDigest(line), sources: ["made up for the tests"], stations: s.map((at) => [at, Math.round(z(at) * 1000) / 1000, "measured", "made up"]) };
    const inside = line.filter(inPlace);
    const folder = join(root, deckProfileFolderOf(squareOfPoints(projection, line), key));
    mkdirSync(folder, { recursive: true });
    const coverage = cellsTouched(projection,{lines:[line]});
    writeFileSync(join(folder,"frame.json"),json({format:"world-harness/world-frame",version:1,origin}));
    if (coverage.length>1) writeFileSync(join(folder,"coverage.json"),json(coverage));
    writeFileSync(join(folder, "profile.json"), json(body));
  }
  for (const key of fixture.landmarks ?? []) {
    const inside = lines.get(key);
    const folder = join(root, squarePath(squareOfPoints(projection, inside)), "spots", `deck.${key}`);
    mkdirSync(folder, { recursive: true });
    const coverage = cellsTouched(projection,{lines:[inside]});
    if (coverage.length>1) writeFileSync(join(folder,"coverage.json"),json(coverage));
    writeFileSync(join(folder, "decision.json"), json({ spot: `deck:${key}`, decision: "landmark", reason: "made up", date: "2026-01-20" }));
  }
  const squares = {};
  for (const input of fixture.structures ?? []) {
    const body = structuredClone(input);
    for (const r of body.roadways ?? []) for (const w of r.ways ?? []) {
      if (w.line_digest === "<digest>") w.line_digest = lines.has(w.key) ? lineDigest(lines.get(w.key)) : "sha256:00000000000000000000000000000000";
      // A range ending at the made-up way's end names its end station as
      // the map is read back (its nodes a few millimetres off their metres).
      const nodes = fixture.ways[w.key]?.nodes;
      if (w.s && nodes && lines.has(w.key)) {
        const length = (line) => line.slice(1).reduce((n, q, k) => n + Math.hypot(q[0] - line[k][0], q[1] - line[k][1]), 0);
        if (Math.abs(w.s[1] - length(nodes)) < 1e-9) w.s = [w.s[0], Math.round(length(lines.get(w.key)) * 1000) / 1000];
      }
    }
    const spans = (body.roadways ?? []).flatMap(r => (r.ways ?? []).map(w => {
      const line = lines.get(w.key) ?? [];
      if (!w.s || !line.length) return line;
      const S = [0];
      for (let i=1; i<line.length; i++) S.push(S.at(-1)+Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]));
      const [a,b] = w.s;
      return [pointAt(line,S,a).p,...line.filter((_,i)=>S[i]>a && S[i]<b),pointAt(line,S,Math.min(b,S.at(-1))).p];
    }));
    const points = spans.flat();
    const square = input.square ?? squareOfPoints(projection, points.length ? points : [[0, 0]]);
    const folder = join(root, squarePath(square), "structures", input.folder ?? body.id);
    mkdirSync(folder, { recursive: true });
    delete body.square;
    delete body.folder;
    const coverage = cellsTouched(projection,{lines:spans});
    writeFileSync(join(folder,"frame.json"),json({format:"world-harness/world-frame",version:1,origin}));
    if (coverage.length>1 && !input.square) writeFileSync(join(folder,"coverage.json"),json(coverage));
    writeFileSync(join(folder, "structure.json"), json(body));
    squares[body.id] = folder;
  }
  return { place: join(dir, "place.json"), root, lines, projection, squares };
}
