// A building file whose triangles the tiles' rounding (plan to the
// millimetre, heights to 0.1 mm: pipeline/lib/tile-meshes.mjs) would leave
// with no area is refused where it becomes the tiles' pieces, naming the
// building, the form (near or far), the part and where
// (building-draw.mjs buildingFileSolids); no point is moved to save it
// (PHP-222, the owner 2026-12-02: nothing moves points afterwards). Points
// stated as one, or kept apart, are drawn, and the tile writer takes them.
// Every id, coordinate and number here is made up.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { T_LEVELS, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { readSwatchLibrary, tileMaterials } from "../pipeline/lib/swatch-library.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb } from "../pipeline/lib/tiles3d-write.mjs";
import { placed } from "./fixtures/building-files.mjs";

// The tiles' material table as the build writes it: the game's and each textured swatch's (swatch-library.mjs tileMaterials).
const MATERIALS = tileMaterials(JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials, PALETTE, readSwatchLibrary(PALETTE));

// A made-up T0 tile and its parent at T1, the place's origin at the T0
// tile's middle, so a building near plan 0, 0 lies inside both.
const X0 = 2 ** 18 + 123_456;
const Y0 = 2 ** 17 + 45_678;
const B0 = tileBounds(T_LEVELS[0], X0, Y0);
const projection = createProjection({ lon: (B0.west + B0.east) / 2, lat: (B0.south + B0.north) / 2 });
const tileOf = (level) => {
  const [L, x, y] = [T_LEVELS[level], X0 >> level, Y0 >> level];
  const b = tileBounds(L, x, y);
  const rectMm = [projection.toPlan([b.west, 0])[0], projection.toPlan([0, b.south])[1], projection.toPlan([b.east, 0])[0], projection.toPlan([0, b.north])[1]].map((v) => Math.round(v * 1000));
  return { L, x, y, rectMm };
};

// A rectangle's file (fit record for an outline placed at `degrees`:
// counter-clockwise, every turn a left quarter) and what the map holds now.
const rectangleFile = (key, [w, d], degrees, volumes) => ({
  format: "worldkit/building",
  version: 1,
  key: { map_id: key, snapshot: "2026-05-01" },
  written: { model: "made-up-model-3", date: "2026-05-02", description: `description of ${key} (made up)` },
  fit: {
    outline: { lengths_m: [w, d, w, d], turns_deg: [90, 90, 90, 90], e0_bearing_deg: (90 - degrees + 360) % 360, ev: "measured: the map's outline at the snapshot" },
    members: [],
    stands_on: "ground",
    base: { elevation_m: 4.2, ev: "measured: survey ground (made up)" },
  },
  frame: { origin: "e0.start", u_along: ["e0"] },
  volumes,
});
const nowOf = (key, [w, d], degrees) => ({ map_id: key, snapshot: "2026-05-01", outline: placed([[0, 0], [w, 0], [w, d], [0, d]], degrees, [3, -2]), members: [], stands_on: "ground" });
const box = ([u0, v0, z0], [u1, v1, z1]) => ({
  vertices: [[u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], [u0, v0, z1], [u1, v0, z1], [u1, v1, z1], [u0, v1, z1]],
  triangles: [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]],
});
const prism = (id, polygon, z) => ({ id, kind: "prism", plan: { polygon }, z, ev: "seen: photo p1 (made up)" });
const hall = (z = [0, 9]) => ({ id: "hall", kind: "prism", plan: { footprint: { u: [null, null], v: [null, null] } }, z, ev: "measured: survey roof (made up)" });

// (a) Blocks on a hall's roof: the attic's side typed 0.05 mm east of the
// lantern's (as a modeller rounding two copies of one point leaves it),
// and a dormer whose corner lies 1.56 mm from the attic's (apart by more
// than a millimetre square's diagonal). (a') The lantern states the
// attic's own number: one point.
const roof = (lanternU) => rectangleFile("w900700", [30, 12], 37, [
  hall(),
  prism("attic", [[4, 3], [12.00005, 3], [12.00005, 9], [4, 9]], [9, 11]),
  prism("lantern", [[lanternU, 4], [17, 4], [17, 8], [lanternU, 8]], [9, 12.5]),
  prism("dormer", [[1, 3.001], [3.9988, 3.001], [3.9988, 8], [1, 8]], [9, 10]),
]);
// (b) A hall and a free solid (a bay over open air, far "bounds") whose
// west side lies 0.03 mm inside the hall's east side: drawn as given near,
// unioned afar. (b') The bay's side at the hall's own 14.
const bay = (west) => rectangleFile("w900800", [22, 14], -112, [
  { id: "hall", kind: "prism", plan: { polygon: [[0, 0], [14, 0], [14, 14], [0, 14]] }, z: [0, 8], ev: "measured: survey roof (made up)" },
  { id: "bay", kind: "solid", ...box([west, 3, 1.5], [21, 11, 6]), ev: "seen: photo p2 (made up)" },
]);
// (c) A free solid sharing an edge with the prisms' union (legal; every
// real file has one): a tank on the hall's roof across its whole depth,
// its bottom west edge the roof's own west edge, point for point.
const tank = () => rectangleFile("w900900", [18, 10], 61, [
  hall([0, 7]),
  { id: "tank", kind: "solid", ...box([0, 0, 7], [3, 10, 9.5]), ev: "seen: photo p3 (made up)" },
]);
// (d) Two wings side by side whose tops differ by `step` m: the tiles
// round heights to 0.1 mm.
const wings = (step) => rectangleFile("w901000", [24, 10], -23, [
  prism("west", [[0, 0], [12, 0], [12, 10], [0, 10]], [0, 9]),
  prism("east", [[12, 0], [24, 0], [24, 10], [12, 10]], [0, 9 + step]),
]);

const drawn = (file, now) => {
  const building = readBuildingFile(file, "made-up.json");
  return buildingFileSolids(file, building, fitCheck(building, now));
};
// The solid in its tile at `level`, as the build stages and writes it.
const write = (solid, level) => {
  const { L, x, y, rectMm } = tileOf(level);
  const stage = tileStage({ palette: [], vertices: [], triangles: [], buildings: [], barriers: [], pieces: [solid], decks: [], objects: [] }, { level, rect: rectMm, skirt_m: 0.5, name: "made-up" });
  return tileGlb(stage, { L, x, y, rectMm, projection, materials: MATERIALS });
};
const takes = (solids) => {
  assert.ok(write(solids.near, 0).length > 0);
  assert.ok(write(solids.far, 1).length > 0);
};

test("tile slivers (a): a side typed 0.05 mm off its neighbour's is refused in the near massing, naming the building, the part and where", () => {
  assert.throws(() => drawn(roof(12), nowOf("w900700", [30, 12], 37)),
    /^Error: w900700: its massing \(tile level T0\): \d+ triangles? with no area at the tiles' units \(plan to the millimetre, heights to 0\.1 mm\): (hall|attic|lantern) at u 12(\.\d+)?, v \d+(\.\d+)?, height \d+(\.\d+)? m \(world -?\d/u);
});

test("tile slivers (a'): the lantern stating the attic's own number is drawn, the dormer 1.56 mm off too, and the writer takes both forms", () => {
  takes(drawn(roof(12.00005), nowOf("w900700", [30, 12], 37)));
});

test("tile slivers (b): a free solid's far stand-in 0.03 mm inside a prism is refused in the far form (T1 to T4), its near form drawn", () => {
  assert.throws(() => drawn(bay(13.99997), nowOf("w900800", [22, 14], -112)),
    /^Error: w900800: its far form \(tile levels T1 to T4\): \d+ triangles? with no area at the tiles' units .*(hall|bay) at u 1[34](\.\d+)?, v/u);
});

test("tile slivers (b'): the bay's side at the hall's own 14 is drawn, and the writer takes both forms", () => {
  takes(drawn(bay(14), nowOf("w900800", [22, 14], -112)));
});

test("tile slivers (c): a free solid sharing an edge with the prisms' union is drawn", () => {
  takes(drawn(tank(), nowOf("w900900", [18, 10], 61)));
});

test("tile slivers (d): tops 0.03 mm apart are refused (heights round to 0.1 mm), naming a part; 0.2 mm apart are drawn", () => {
  assert.throws(() => drawn(wings(0.00003), nowOf("w901000", [24, 10], -23)),
    /^Error: w901000: its massing \(tile level T0\): \d+ triangles? with no area at the tiles' units .*(west|east) at u .*0\.1 mm in height/u);
  takes(drawn(wings(0.0002), nowOf("w901000", [24, 10], -23)));
});

// (e) Two solids stacked (far "plan": each stands in afar as its own
// outline), the upper's side a stretch of the lower's slanted side ending
// at a point the modeller worked out along it: one line in mathematics,
// not in floats. The far form's union takes two sides that lie within its
// own ARRANGEMENT_M of one line as one line, met at the points on it; it
// makes no point between them (a crossing worked out from two sides a
// hair off parallel can land anywhere along them). A seeded spread of such
// stacks, turned 10, 23 and 45 deg: none refused.
const raised = (ring, z0, z1) => {
  const n = ring.length;
  const vertices = [...ring.map(([u, v]) => [u, v, z0]), ...ring.map(([u, v]) => [u, v, z1])];
  const triangles = [];
  for (let k = 1; k < n - 1; k += 1) triangles.push([0, k + 1, k], [n, n + k, n + k + 1]);
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    triangles.push([i, j, n + j], [i, n + j, n + i]);
  }
  return { vertices, triangles };
};
const slantStack = (t, topU, degrees) => {
  const top = [topU, 23.4];
  const lower = [[0.3, 0.3], [39.5, 0.3], top, [0.3, 23.4]];
  const on = [39.5 + (top[0] - 39.5) * t, 0.3 + (top[1] - 0.3) * t];
  const upper = [[5, on[1]], on, top, [5, 23.4]];
  return drawn(rectangleFile("w901100", [40, 23.7], degrees, [
    { id: "low", kind: "solid", ...raised(lower, 0, 10), far: "plan", ev: "seen: photo p4 (made up)" },
    { id: "up", kind: "solid", ...raised(upper, 10, 30), far: "plan", ev: "seen: photo p4 (made up)" },
  ]), nowOf("w901100", [40, 23.7], degrees));
};

test("tile slivers (e): two far-plan solids stacked on one slanted side, turned 10, 23 and 45 deg, are drawn: the far union makes no point between two sides on one line", () => {
  let seed = 7;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const refused = [];
  let tried = 0;
  for (const degrees of [10, 23, 45]) {
    for (let k = 0; k < 400; k += 1) {
      const [t, topU] = [0.05 + 0.9 * next(), 30 + 9 * next()];
      tried += 1;
      try {
        slantStack(t, topU, degrees);
      } catch (error) {
        refused.push(`${degrees} deg, t ${t}, top u ${topU}: ${error.message.slice(0, 160)}`);
      }
    }
  }
  assert.equal(tried, 1200);
  assert.deepEqual(refused, [], `${refused.length} of ${tried} refused`);
});

// (f) The other half of that test: a short side (5.02 cm, just over the
// 5 cm a ring's corners must keep) whose ends lie within ARRANGEMENT_M of
// a long side's line, crossing it, at a slant that puts the long side's
// ends well off the short side's own line. The short side's solid comes
// first. Met at the points on them, never at a crossing worked out
// between them (which lands a fraction of a millimetre from a corner). A
// seeded spread, turned 10, 23 and 45 deg: none refused.
const crossingStack = (s, offA, offB, degrees) => {
  const [p0, top] = [[39.5, 0.3], [33.7, 23.4]];
  const length = Math.hypot(top[0] - p0[0], top[1] - p0[1]);
  const dir = [(top[0] - p0[0]) / length, (top[1] - p0[1]) / length];
  const n = [-dir[1], dir[0]];
  const a = [p0[0] + s * dir[0] + offA * n[0], p0[1] + s * dir[1] + offA * n[1]];
  const b = [a[0] + 0.0502 * dir[0] - (offA + offB) * n[0], a[1] + 0.0502 * dir[1] - (offA + offB) * n[1]];
  return drawn(rectangleFile("w901200", [40, 23.7], degrees, [
    { id: "up", kind: "solid", ...raised([[5, a[1]], a, b, top, [5, 23.4]], 10, 30), far: "plan", ev: "seen: photo p5 (made up)" },
    { id: "low", kind: "solid", ...raised([[0.3, 0.3], p0, top, [0.3, 23.4]], 0, 10), far: "plan", ev: "seen: photo p5 (made up)" },
  ]), nowOf("w901200", [40, 23.7], degrees));
};

test("tile slivers (f): a short side crossing a long one within a micrometre of its line, the short side's solid first, turned 10, 23 and 45 deg, is drawn: no point between them", () => {
  let seed = 11;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const refused = [];
  let tried = 0;
  for (const degrees of [10, 23, 45]) {
    for (let k = 0; k < 200; k += 1) {
      const [s, offA, offB] = [2 + 18 * next(), 1e-8 + 2e-8 * next(), 3e-7 + 6e-7 * next()];
      tried += 1;
      try {
        crossingStack(s, offA, offB, degrees);
      } catch (error) {
        refused.push(`${degrees} deg, s ${s}: ${error.message.slice(0, 160)}`);
      }
    }
  }
  assert.equal(tried, 600);
  assert.deepEqual(refused, [], `${refused.length} of ${tried} refused`);
});
