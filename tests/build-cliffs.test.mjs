// Ground stretched into cliffs read off a finished build (build-cliffs.mjs):
// a made-up T0 tile written as the build writes it, with a step in its
// ground the survey does not have, read back against a flat survey; the
// spot's place, size, the drawn road near it, the build's items and pieces
// near it, and the record beside todo.json. A build without tiles or
// without todo.json is refused. Made-up tiles only.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { buildCliffs, cliffLines } from "../pipeline/lib/build-cliffs.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { contentUri, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb } from "../pipeline/lib/tiles3d-write.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;

// A made-up T0 tile (grid level 18) in the east root, north of the equator,
// and a projection at its middle.
const [L, X, Y] = [18, 2 ** 18 + 98_765, 2 ** 17 + 27_648];
const bounds = tileBounds(L, X, Y);
const projection = createProjection({ lon: (bounds.west + bounds.east) / 2, lat: (bounds.south + bounds.north) / 2 });
const rect = [Math.round(projection.toPlan([bounds.west, 0])[0] * 1000), Math.round(projection.toPlan([0, bounds.south])[1] * 1000), Math.round(projection.toPlan([bounds.east, 0])[0] * 1000), Math.round(projection.toPlan([0, bounds.north])[1] * 1000)];
const [w, s, e, n] = rect;
const mx = Math.round((w + e) / 2);
const my = (s + n) / 2000;

// Its ground: flat at 10 m west of mx; a strip 0.5 m wide east of it (a
// paved area) rising to the high ground, 13 m at the south side and 14 m at
// the north (so the worst step is at the north side); the high ground is a
// vehicle road. West of it a building 8 m tall stands over a gap in the
// ground from 5 to 15 m east of the tile's west side, the whole tile's
// height, and a fence stands on the flat ground; neither is ground.
function ground() {
  const xs = [w, w + 5000, w + 15000, mx, mx + 500, e];
  const vertices = [];
  for (const north of [s, n]) for (const [c, east] of xs.entries()) vertices.push({ point: [east, north], height: c < 4 ? 10 : north === s ? 13 : 14 });
  const keys = ["terrain", null, "terrain", "area:w9", "road:vehicle"];
  const triangles = keys.flatMap((key, c) => (key ? [{ key, corners: [c, c + 1, 6 + c + 1] }, { key, corners: [c, 6 + c + 1, 6 + c] }] : []));
  return {
    vertices, triangles,
    palette: [{ key: "terrain", material: "terrain" }, { key: "area:w9", material: "area_paved" }, { key: "road:vehicle", material: "road_vehicle" }],
    buildings: [{ footprint: [[[[w / 1000 + 5, s / 1000], [w / 1000 + 15, s / 1000], [w / 1000 + 15, n / 1000], [w / 1000 + 5, n / 1000]]]], base_elevation_m: 10, height_m: 8 }],
    barriers: [{ barrier_class: "fence", height_m: 1.5, thickness_m: 0.1, lines: [[[w / 1000 + 18, 10, 10 - my], [w / 1000 + 20, 10, 10 - my]]] }],
    pieces: [], decks: [], objects: [],
  };
}

// A build's output folder: the tile at its place in the world tree, and todo.json.
function buildOut({ tile = true, todo = { items: [], pieces: [] } } = {}) {
  const out = mkdtempSync(join(tmpdir(), "worldkit-build-cliffs-"));
  if (tile) {
    const path = join(out, "tiles", contentUri(L, X, Y));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, tileGlb(tileStage(ground(), { level: 0, rect, skirt_m: 0.5, name: `${L}/${X}/${Y}` }), { L, x: X, y: Y, rectMm: rect, projection, materials: MATERIALS }));
  }
  if (todo) writeFileSync(join(out, "todo.json"), JSON.stringify(todo));
  return out;
}
const flatSurvey = { vertexElevation: () => 10 };

test("a step in a tile's ground the survey does not have is one spot, with its place, size, what is drawn near and the build's items there", () => {
  // World x, z (z = -north): an item 1 m south of the strip's north end, one
  // by a patch of its own there, and one 100 m off; a piece reporting its
  // largest move by the strip, and one off.
  const [x0, zN] = [mx / 1000, -n / 1000];
  const todo = {
    items: [
      { id: "retaining_wall:w1", kind: "retaining_wall", at: [x0, zN + 1] },
      { id: "road_moved_too_far:w2", kind: "road_moved_too_far", at: [x0 + 100, zN], patches: [{ at: [x0, zN + 2] }] },
      { id: "bridge_end:w3", kind: "bridge_end", at: [x0 + 100, zN] },
    ],
    pieces: [
      { id: "near-piece", inside: { largest_move_at: [x0, zN + 3] } },
      { id: "far-piece", inside: { largest_move_at: [x0 - 100, zN] } },
    ],
  };
  const out = buildOut({ todo });
  const record = buildCliffs({ out, surface: flatSurvey, projection, gridM: 1 });
  assert.equal(record.tiles, 1);
  assert.ok(record.checked_edges > 1000, `read ${record.checked_edges} edges`);
  assert.equal(record.spots.length, 1);
  const [spot] = record.spots;
  // The face rises 3 to 4 m within 0.5 m: across one 0.5 m edge at least half of it.
  assert.ok(spot.excess_m >= 1.5 && spot.excess_m <= 4, `excess ${spot.excess_m}`);
  assert.ok(spot.move_m > 3.5 && spot.move_m <= 4, `move ${spot.move_m}`);
  // At the strip, at its north end (world x, z).
  assert.ok(Math.abs(spot.at[0] - (x0 + 0.25)) <= 0.5, `at ${spot.at}`);
  assert.ok(Math.abs(spot.at[1] - zN) <= 1, `at ${spot.at}`);
  assert.ok(spot.id.startsWith("ground_cliff:"), spot.id);
  assert.equal(spot.worst.ends.length, 2);
  // Nothing at the building or the fence: the one spot is the step's.
  assert.equal(spot.building_m, null);
  // The road drawn by it, at its nearest triangle's distance (its west edge,
  // x0 + 0.5); the items by their place or a patch; the piece by its own place.
  const road = spot.near.find((f) => f.key === "road:vehicle");
  assert.equal(road?.kind, "road", JSON.stringify(spot.near));
  assert.ok(Math.abs(road.distance_m - (x0 + 0.5 - spot.at[0])) <= 0.002, `road at ${road.distance_m} m, its edge ${x0 + 0.5 - spot.at[0]} m off`);
  // The paved strip the step stands in: 0 inside it.
  const strip = spot.near.find((f) => f.key === "area:w9");
  assert.ok(Math.abs(strip.distance_m - Math.max(0, x0 - spot.at[0], spot.at[0] - x0 - 0.5)) <= 0.002, `strip at ${strip.distance_m} m, spot at ${spot.at[0] - x0} m east of its west edge`);
  assert.deepEqual(spot.todo.map((t) => t.id), ["retaining_wall:w1", "road_moved_too_far:w2"]);
  assert.deepEqual(spot.pieces, ["near-piece"]);
  // Its picture's heights: the drawn ground and the survey within 10 m.
  assert.equal(spot.heights.drawn.length, 41);
  assert.equal(spot.heights.survey[20][20], 10);
  // Written beside todo.json, and printed.
  assert.ok(existsSync(join(out, "ground-cliffs.json")));
  assert.equal(JSON.parse(readFileSync(join(out, "ground-cliffs.json"), "utf8")).spots.length, 1);
  const lines = cliffLines(record);
  assert.match(lines[0], /^ground cliffs .*: 1 patches/);
  assert.match(lines[1], /retaining_wall:w1/);
  assert.match(lines[1], /near-piece/);
});

test("a build without T0 tiles, or without todo.json, is refused: the check did not run", () => {
  assert.throws(() => buildCliffs({ out: buildOut({ tile: false }), surface: flatSurvey, projection, gridM: 1 }), /no T0 tile/);
  assert.throws(() => buildCliffs({ out: buildOut({ todo: null }), surface: flatSurvey, projection, gridM: 1 }), /no todo\.json/);
});
