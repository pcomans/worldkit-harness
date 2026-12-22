// What the map puts below the ground (PHP-324; docs/SHAPES.md, Buildings
// (h)): one rule answers whether a feature is below the ground, and why,
// classify.mjs belowGround(tags): location=underground, or a tunnel
// (tunnel other than no). What each kind does with the answer is its own:
// a building, barrier, steps or area the map puts underground is drawn as
// nothing and listed with why (todo.json below_ground); a road and any
// line in a tunnel keep their tunnel path as before (road types,
// structures). A negative layer or negative level values alone do not put
// a feature below the ground. Rule by rule on made-up tags, and end to end
// on the synthetic world-tree place.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import * as rules from "../pipeline/lib/classify.mjs";
import { EAST_CELL, PROJECTION, UNDERGROUND_WAYS, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

// Through the module, so the rule's tests run (and fail by what is drawn)
// where the rule is missing.
const { classify, roadTypeCounts } = rules;
const belowGround = (tags) => rules.belowGround?.(tags) ?? null;
const SQUARE = [[[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]];
const closed = (tags) => ({ source_key: "w1", tags, point: null, line: SQUARE[0][0], area: SQUARE });
const relation = (tags) => ({ source_key: "r1", tags, point: null, line: null, area: SQUARE });
const line = (tags) => ({ source_key: "w2", tags, point: null, line: [[0, 0], [30, 0]], area: null });
const point = (tags) => ({ source_key: "n1", tags, point: [0, 0], line: null, area: null });

test("a building the map puts underground is no building; a negative layer or negative levels alone leave it one", () => {
  const below = [
    { building: "train_station", location: "underground" },
    { building: "yes", location: "underground", layer: "-1", level: "-3;-2;-1" },
    // Underground with tags the area rules would draw: still nothing.
    { building: "yes", location: "underground", amenity: "parking" },
  ];
  for (const tags of below) {
    assert.equal(classify(closed(tags)), null, JSON.stringify(tags));
    assert.deepEqual(belowGround(tags), { underground: true, tunnel: false, why: "location=underground" }, JSON.stringify(tags));
  }
  const above = [
    { building: "yes" },
    { building: "yes", layer: "-1" },
    { building: "yes", layer: "-3" },
    { building: "yes", level: "-2;-1" },
    { building: "yes", level: "-1" },
    { building: "yes", min_level: "-2", max_level: "-1" },
    { building: "transportation", layer: "-1", min_level: "-2", "building:levels:underground": "2", "building:levels": "5", height: "30" },
    { building: "yes", location: "surface", layer: "-1" },
    { building: "yes", location: "roof" },
  ];
  for (const tags of above) {
    assert.deepEqual(classify(closed(tags)), { kind: "building" }, JSON.stringify(tags));
    assert.equal(belowGround(tags), null, JSON.stringify(tags));
  }
});

test("one rule, each kind its own use: a barrier, steps or area the map puts underground draws nothing; a road keeps its path; a tunnel is read as before; layer and level alone change nothing", () => {
  // Below the ground, drawn as nothing (as a tunnel's barrier and steps were).
  const nothing = [
    [line({ barrier: "fence", indoor: "yes", layer: "-1", level: "-1", location: "underground" }), { underground: true, tunnel: false, why: "location=underground" }],
    [line({ barrier: "wall", location: "underground" }), { underground: true, tunnel: false, why: "location=underground" }],
    [line({ highway: "steps", location: "underground" }), { underground: true, tunnel: false, why: "location=underground" }],
    [relation({ amenity: "parking", location: "underground" }), { underground: true, tunnel: false, why: "location=underground" }],
    [closed({ leisure: "park", location: "underground" }), { underground: true, tunnel: false, why: "location=underground" }],
    [relation({ highway: "pedestrian", location: "underground" }), { underground: true, tunnel: false, why: "location=underground" }],
    [line({ barrier: "fence", tunnel: "yes" }), { underground: false, tunnel: true, why: "tunnel=yes" }],
    [line({ highway: "steps", tunnel: "yes" }), { underground: false, tunnel: true, why: "tunnel=yes" }],
    [line({ highway: "service", tunnel: "yes" }), { underground: false, tunnel: true, why: "tunnel=yes" }],
    [line({ highway: "service", tunnel: "yes", location: "underground" }), { underground: true, tunnel: true, why: "location=underground tunnel=yes" }],
    [relation({ highway: "pedestrian", tunnel: "yes" }), { underground: false, tunnel: true, why: "tunnel=yes" }],
  ];
  for (const [feature, below] of nothing) {
    assert.equal(classify(feature), null, JSON.stringify(feature.tags));
    assert.deepEqual(belowGround(feature.tags), below, JSON.stringify(feature.tags));
  }
  // Drawn as before: a road the map puts underground without a tunnel keeps
  // the road's path (PHP-324: roads are not changed by this rule); a tunnel
  // tag on a building, an area or a point is not read, as before; layer and
  // level alone are not below the ground.
  const drawn = [
    [line({ highway: "footway", location: "underground" }), "road"],
    [closed({ building: "yes", tunnel: "yes" }), "building"],
    [closed({ leisure: "park", tunnel: "yes" }), "area"],
    [point({ natural: "tree", location: "underground" }), "tree"],
    [line({ barrier: "fence", layer: "-1" }), "barrier"],
    [line({ barrier: "fence", level: "-1" }), "barrier"],
    [line({ barrier: "fence", tunnel: "no" }), "barrier"],
    [line({ highway: "footway", layer: "-1" }), "road"],
    [closed({ leisure: "park", layer: "-1" }), "area"],
  ];
  for (const [feature, kind] of drawn) assert.equal(classify(feature)?.kind, kind, JSON.stringify(feature.tags));
  for (const tags of [{ barrier: "fence", layer: "-1" }, { level: "-1" }, { tunnel: "no" }, { location: "surface" }]) assert.equal(belowGround(tags), null, JSON.stringify(tags));
});

test("road types: a road area the map puts underground is counted as not drawn, by the one rule; a tunnel's ways and areas counted as before", () => {
  const counts = roadTypeCounts([relation({ highway: "pedestrian", location: "underground" }), relation({ highway: "pedestrian", tunnel: "yes" }), line({ highway: "footway", tunnel: "yes" }), line({ highway: "footway" })]);
  assert.deepEqual(counts.classified.footway, { ways: 2, tunnel: 1, ground: 1 });
  assert.deepEqual(counts.not_drawn.pedestrian, { [rules.AREA_NOT_DRAWN.tunnel]: 1, [rules.AREA_NOT_DRAWN.underground]: 1 });
});

const run = (args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
// Whether a building record of the T0 tiles stands over the plan point (x
// east, n north): its outer ring's plan box holds it.
function buildingAt(out, [x, n]) {
  return treeTiles(out, { projection: PROJECTION }).some((tile) => tile.buildings.some(({ rings }) => {
    const xs = rings[0].map((p) => p[0]);
    const zs = rings[0].map((p) => p[1]);
    return Math.min(...xs) <= x && x <= Math.max(...xs) && Math.min(...zs) <= -n && -n <= Math.max(...zs);
  }));
}
// Whether a barrier record of the T0 tiles runs along the east-west line at
// plan north n, from east x0 to x1: its plan box lies within 0.5 m of the
// line and spans most of its length.
function barrierAlong(out, n, x0, x1) {
  return treeTiles(out, { projection: PROJECTION }).some((tile) => tile.barriers.some(({ plan }) => {
    const xs = plan.map((p) => p[0]);
    const zs = plan.map((p) => p[1]);
    return zs.every((z) => Math.abs(z + n) < 0.5) && Math.min(...xs) < x0 + 1 && Math.max(...xs) > x1 - 1;
  }));
}
const middleOf = (id) => {
  const ring = UNDERGROUND_WAYS.find((w) => w.id === id).points.slice(0, -1);
  return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
};

test("end to end: the underground station and fence are not drawn and are listed whole in todo.json and on the console; the layer -1 and negative-level buildings and the plain fence are drawn; an underground outline off the place is not listed", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "a"), { underground: true });
  const out = join(dir, "a", "out");
  const built = await run([place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  assert.ok(!buildingAt(out, middleOf(600)), "w600, underground, is drawn");
  assert.ok(buildingAt(out, middleOf(601)), "w601, on layer -1, is not drawn");
  assert.ok(buildingAt(out, middleOf(602)), "w602, its levels below 0, is not drawn");
  assert.ok(!barrierAlong(out, 140, 120, 150), "w603, an underground fence, is drawn");
  assert.ok(barrierAlong(out, 150, 120, 150), "w605, a fence on the ground, is not drawn");
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  // Whole entries, where included (world x, z: a building's outline
  // centroid, a line's first point, each within 1 cm of the made-up plan
  // point: the map's points pass through longitude and latitude to 7
  // decimals). w604 lies off the place's land.
  const why = "location=underground: the map puts it below the ground; not drawn";
  const expected = [
    { key: "w600", kind: "building", tag: "location=underground", at: [108, -108], why },
    { key: "w603", kind: "barrier", tag: "location=underground", at: [120, -140], why },
  ];
  assert.deepEqual(todo.below_ground.map(({ at: _, ...rest }) => rest), expected.map(({ at: _, ...rest }) => rest));
  todo.below_ground.forEach(({ key, at }, k) => assert.ok(at.length === 2 && at.every((v, i) => Math.abs(v - expected[k].at[i]) < 0.01), `${key} at ${at}, not ${expected[k].at}`));
  // The base place's service road in a tunnel (w2) keeps its tunnel path, counted so and not listed (w5 is its bridge).
  assert.deepEqual(todo.road_types.classified.service, { ways: 2, tunnel: 1, deck: 1 });
  assert.match(built.output, /\nmap features below the ground, NOT DRAWN \(todo\.json below_ground; roads in road_types\): 2: building w600 \(location=underground\), barrier w603 \(location=underground\)\n/u);
});
