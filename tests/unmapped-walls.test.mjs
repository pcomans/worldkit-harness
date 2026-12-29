// Walls the map lacks, found from the survey's laser hits (unmapped-walls.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { deckWays } from "../pipeline/lib/decks.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { hidesGround, wallDistance } from "../pipeline/lib/ground-at-buildings.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { FACES, STEEP_M, findUnmappedWalls, groundAtFaces, steepSpots, steepSquares, takenByMap } from "../pipeline/lib/unmapped-walls.mjs";

const RECT = [0, 0, 60, 40];
/** What the laser hit of some ground, every 40 cm; ground(x, y): its height, or null where nothing came back. */
function hitsOf(ground) {
  const hits = [];
  for (let x = -3.9; x < 64; x += 0.4) for (let y = -3.9; y < 44; y += 0.4) { const z = ground(x, y); if (z != null) hits.push(x, y, z); }
  return Float32Array.from(hits);
}
/** The survey's grid between those hits: a step smeared over 2 m; nothing known is water, at 0. */
const smeared = (ground) => (x, y) => [-1, -0.5, 0, 0.5, 1].flatMap((a) => [-1, -0.5, 0, 0.5, 1].map((b) => ground(x + a, y + b) ?? 0)).reduce((sum, z) => sum + z, 0) / 25;
const find = (ground, features = [], pieces = [], grid = smeared(ground)) => findUnmappedWalls({ spots: steepSpots([RECT], grid), heightAt: grid, hits: hitsOf(ground), all: hitsOf(ground),
  toBuilding: wallDistance(features.filter(hidesGround).map((f) => f.area), FACES.run_on_m), taken: takenByMap(features, deckWays(features, findStructures(features)), pieces) });
const metres = ({ walls }) => walls.reduce((sum, w) => sum + w.found.length_m, 0);
/** A terrace 5 m over the yard south of it, from x = 5 to 55, its slope beside it gentle. */
const terrace = (x, y) => (y > 20 && x > 5 && x < 55 ? 8 : 3 + 0.05 * x);
const mapped = (tags, shape) => ({ source_key: "w1", tags, line: null, area: null, point: null, ...shape });

test("where level ground stands over level ground with nothing between, there is a wall, its upper ground on its left", () => {
  const { walls } = find((x, y) => (y > 20.3 ? 8 : 3));
  assert.ok(Math.abs(walls.reduce((sum, w) => sum + w.found.length_m, 0) - 60) < 1.5);
  for (const { source_key, tags, line, found } of walls) {
    assert.match(source_key, /^w-[1-9]\d*$/u);
    assert.deepEqual(tags, { barrier: "retaining_wall" });
    assert.ok(Math.abs(found.height_m - 5) < 0.3, `${found.height_m} m high`);
    for (const [, y] of line) assert.ok(Math.abs(y - 20.3) < 0.5, `at ${y}`);
    assert.ok(line.at(-1)[0] > line[0][0], "drawn east, the terrace to the north");
  }
  assert.equal(new Set(walls.map((w) => w.source_key)).size, walls.length);
});

test("a wall that goes round is cut at fixed squares, end to end", () => {
  const pit = (x, y) => (x > 12 && x < 48 && y > 9 && y < 27 ? 2 : 7), { walls } = find(pit);
  assert.equal(walls.length, 2);
  const [starts, ends] = [walls.map((w) => String(w.line[0])).sort(), walls.map((w) => String(w.line.at(-1))).sort()];
  assert.deepEqual(starts, ends);
  assert.ok(Math.abs(metres({ walls }) - 108) < 6, `${metres({ walls })} m round`);
});

test("what is no wall is left as it is, and why is said", () => {
  const cases = {
    "no gap": (x, y) => Math.max(3, Math.min(8, 3 + (y - 17))), // a bank of earth at 45°
    slope: (x, y) => (y > 20 ? 8 + 1.1 * (y - 20) : 3 - 1.1 * (20 - y)), // a cliff, steep over and under its face
    low: (x, y) => (y > 20 ? 4.3 : 3),
    // A face just under 3 m long: the terrace over it runs out in banks at both its ends.
    short: (x, y) => (y > 20 ? 8 - Math.min(5, Math.max(0, 28 - x, x - 31)) : 3),
    "few hits": (x, y) => (y > 22.6 ? 8 : y < 17.4 ? 3 : null),
    "far apart": (x, y) => (y > 21.2 ? 8 : y < 19 ? 3 : null), // nothing known between a foot and a crest 2 m off
  };
  assert.deepEqual(find((x, y) => (y > 20 ? 4 : null)).walls, [], "a quay, with water under it");
  for (const [why, ground] of Object.entries(cases)) {
    const { walls, left } = find(ground);
    assert.deepEqual(walls, [], why);
    assert.ok(left[why] > 0, `${why}: ${JSON.stringify(left)}`);
  }
});

test("a wall runs straight on to a building where no hit on the way speaks against it", () => {
  const house = (west, south = 5) => mapped({ building: "yes" }, { area: rectangle(west, south, 58, 35) }), step = (y) => (y > 20.3 ? 8 : 3), LAST = 45.8;
  const east = (ground, features = [house(49)]) => { const { walls } = find(ground, features, [], smeared((x, y) => step(y))); return { x: Math.max(...walls.flatMap((w) => w.line.map((p) => p[0]))), on: walls.reduce((sum, w) => sum + w.found.run_on_m, 0) }; };
  const unseen = (x, y) => (x > LAST ? null : step(y));
  for (const [west, features] of [[49, []], [50, []], [49, [mapped({ highway: "footway" }, { line: [[0, 17], [60, 17]] })]]]) {
    const { x, on } = east(unseen, [house(west), ...features]);
    assert.ok(Math.abs(x - west) < 0.05 && on > 0.5 && on < 2.5, `ends at ${x}, ran on ${on}`);
  }
  const short = {
    "no building there": [unseen, []],
    "the building lies too far on": [unseen, [house(50.5)]],
    "it passes the building's corner": [unseen, [house(48.2, 21.5)]],
    "a path along the house": [unseen, [house(49), mapped({ highway: "footway" }, { line: [[48.5, 0], [48.5, 40]] })]],
    "a passage between the wall and the house": [(x, y) => (x > LAST ? 3 : step(y))],
    "a terrace that goes on before the house": [(x, y) => (x > LAST ? 8 : step(y))],
  };
  for (const [why, given] of Object.entries(short)) { const { x, on } = east(...given); assert.ok(x < 48.6 && on === 0, `${why}: ends at ${x}, ran on ${on}`); }
});

test("the floor inside a house says nothing about a wall that meets it at an angle", () => {
  // The terrace is level with the floor; the wall runs north-east, its upper ground to the north-west.
  const house = mapped({ building: "yes" }, { area: rectangle(48, -5, 65, 45) }), step = (x, y) => (y > x - 20.3 ? 8 : 3);
  for (const floor of [null, 3, 8]) {
    const { walls } = find((x, y) => (x > 48 ? floor : x > 46.2 ? null : step(x, y)), [house], [], smeared(step));
    const x = Math.max(...walls.flatMap((w) => w.line.map((p) => p[0])));
    assert.ok(Math.abs(x - 48) < 0.05, `floor ${floor}: ends at ${x}`);
  }
});

/** The ground beside the faces found, or some `walls`: truth(x, y) is hit where seen(x, y), and the survey's grid is `grid`, its pixels missing (and read as the water's) where missing(x, y). */
function drawnAgain({ truth, seen, grid, missing = () => false, features = [], gone = [], walls = null }) {
  const hits = hitsOf((x, y) => (seen(x, y) ? truth(x, y) : null)), side = 0.5, width = 136, height = 96, cells = new Map(), written = [[]], middle = (c, r) => [-4 + (c + 0.5) * side, 44 - (r + 0.5) * side];
  const survey = { left: -4, top: 44, dx: side, dy: side, width, height, value: (c, r) => cells.get(r * width + c) ?? grid(...middle(c, r)), correct: (c, r, z) => !missing(...middle(c, r)) && !!cells.set(r * width + c, z) };
  walls ??= findUnmappedWalls({ spots: steepSpots([RECT], grid), heightAt: grid, hits, all: hits, toBuilding: wallDistance(features.filter(hidesGround).map((f) => f.area), FACES.run_on_m), taken: takenByMap(features, [], []) }).walls;
  const same = (p) => p, done = groundAtFaces({ raster: { grids: [survey] }, written, projection: { toPlan: same, toLonLat: same }, walls, hits, features, gone });
  assert.equal(written[0].length, 3 * cells.size);
  for (let k = 0; k < written[0].length; k += 3) assert.equal(cells.get(written[0][k + 1] * width + written[0][k]), written[0][k + 2]);
  const cell = (x, y) => [Math.floor((x + 4) / side), Math.floor((44 - y) / side)];
  return { ...done, at: (x, y) => survey.value(...cell(x, y)), was: (x, y) => grid(...middle(...cell(x, y))) };
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 0.5, `${what}: ${a}, not ${b}`);
/** A terrace over a yard, its edge at y = 20.3, that the laser did not see from y = 17.3 to 23.3 between two lines; the survey's grid there is a ramp. */
const EDGE = { truth: (x, y) => (y > 20.3 ? 8 : 3) };
const unseen = (from, to) => ({ ...EDGE, seen: (x, y) => x < from || x > to || y < 17.3 || y > 23.3, grid: (x, y) => (x < from || x > to ? smeared(EDGE.truth)(x, y) : 3 + 5 * Math.max(0, Math.min(1, (y - 17.3) / 6))) });
const HOUSE = mapped({ building: "yes" }, { area: rectangle(48, 5, 58, 35) });

test("the survey's ramp over a face becomes the level ground on either side, up to the house the wall meets", () => {
  const { at, was, moved, most_m } = drawnAgain({ ...unseen(45, 48), features: [HOUSE] });
  assert.ok(moved > 40 && most_m > 2, `${moved} pixels, ${most_m} m`);
  for (let x = 20.25; x < 48; x += 0.5) for (let y = 15.25; y < 26; y += 0.5) if (Math.abs(y - 20.3) > 0.8) near(at(x, y), y > 20.3 ? 8 : 3, `${x}, ${y}, was ${was(x, y)}`);
  assert.equal(at(48.75, 20.75), was(48.75, 20.75), "inside the house");
  // A pixel the survey lacks stays missing, and is not among the corrected ones (drawnAgain() asks).
  assert.ok(drawnAgain({ ...unseen(45, 48), features: [HOUSE], missing: (x) => x > 30 }).moved < moved);
});

test("ground beside a face that is no ramp over it stays as surveyed, not made level with the nearest ramp's foot", () => {
  // The yard falls along the wall, and a stretch of it was not hit; the grid has it right.
  const truth = (x, y) => (y > 20.3 ? 12 : 3 + 0.15 * x), wide = drawnAgain({ truth, seen: (x, y) => y > 20.3 || y < 12 || Math.abs(x - 30) > 5, grid: smeared(truth) });
  for (let x = 25.25; x < 35; x += 0.5) for (let y = 13.25; y < 19; y += 0.5) assert.equal(wide.at(x, y), wide.was(x, y), `${x}, ${y}`);
  // Nor is a pit in the yard a ramp to the terrace.
  const dug = (x, y) => (Math.abs(x - 30) < 1.5 && Math.abs(y - 18) < 0.8 ? 0 : EDGE.truth(x, y)), pit = drawnAgain({ truth: EDGE.truth, seen: (x, y) => dug(x, y) !== 0, grid: dug });
  assert.equal(pit.at(30.25, 18.25), 0);
});

test("a ramp takes no height from behind a mapped wall or a house, and stays past a free end and on a gone building's site", () => {
  const wall = (to) => [{ line: [[0, 20.3], [to, 20.3]] }];
  // A yard 3 m wide under the terrace, not hit, over a street at 0.
  const street = { truth: (x, y) => (y > 20.3 ? 8 : y > 17.3 ? 3 : 0), seen: (x, y) => y > 23.3 || y < 17.3, grid: (x, y) => (y > 23.3 ? 8 : y < 17.3 ? 0 : (8 * (y - 17.3)) / 6), walls: wall(60) };
  const low = (features) => drawnAgain({ ...street, features }).at(30.25, 18.75), kept = street.grid(30.25, 18.75);
  assert.ok(low([]) < 0.1 && kept > 1.5, "the fixture: the street is seen from the yard");
  assert.equal(low([mapped({ barrier: "retaining_wall" }, { line: [[-5, 17.4], [65, 17.4]] })]), kept, "a mapped wall");
  assert.equal(low([mapped({ barrier: "wall", area: "yes" }, { area: rectangle(-5, 17.1, 65, 17.4) })]), kept, "a mapped wall drawn as an area");
  assert.equal(low([mapped({ building: "yes" }, { area: rectangle(-5, 16.5, 65, 17.4) })]), kept, "a house");
  // The wall ends free at 47; past it the ground is seen, at 3.
  const { grid } = unseen(0, 60), free = drawnAgain({ truth: (x, y) => (y > 20.3 && x < 47 ? 8 : 3), seen: (x, y) => x > 47.2 || y < 17.3 || y > 24, grid, walls: wall(47) });
  for (let y = 18.25; y < 23; y += 0.5) assert.equal(free.at(47.75, y), free.was(47.75, y), "past the end");
  const site = (gone) => drawnAgain({ ...unseen(0, 60), walls: wall(60), gone }).at(30.25, 19.25);
  near(site([]), 3, "no site");
  assert.equal(site([rectangle(20, 10, 40, 20)]), grid(30.25, 19.25), "a gone building's site");
});

test("where the survey has no height, a spot is left as it is, and that is said", () => {
  const ground = (x, y) => (y > 20 ? 8 : 3), heightAt = smeared(ground), holed = (x, y) => (Math.abs(x - 30) < 0.3 ? null : heightAt(x, y));
  const { walls, left } = findUnmappedWalls({ spots: steepSpots([RECT], heightAt), heightAt: holed, hits: hitsOf(ground), all: hitsOf(ground), taken: () => false, toBuilding: () => Infinity });
  assert.ok(left["no survey"] > 0);
  assert.ok(walls.length > 1 && walls.every(({ line }) => line.every(([x]) => Math.abs(x - 30) > 0.3)));
});

test("what the map says is there needs no wall", () => {
  // The terrace's long side, off its corners.
  const along20 = (features, pieces) => find(terrace, features, pieces).walls.filter(({ line }) => Math.max(...line.map(([x]) => x)) > 9 && Math.min(...line.map(([x]) => x)) < 51).length;
  assert.ok(along20([]) > 0);
  const along = (y) => ({ line: [[-5, y], [65, y]] });
  const explained = {
    "a mapped wall 2 m off": mapped({ barrier: "wall" }, along(18)),
    "a mapped retaining wall": mapped({ barrier: "retaining_wall" }, along(20)),
    "a pier": mapped({ man_made: "pier" }, { area: rectangle(-5, 20, 65, 45) }),
    "a pond's edge": mapped({ natural: "water" }, { area: rectangle(-5, -5, 65, 19) }),
    "a building over it": mapped({ building: "yes" }, { area: rectangle(-5, 15, 65, 25) }),
    "a road along it": mapped({ highway: "residential" }, along(20)),
    "the shore": mapped({ natural: "coastline" }, along(18)),
    "a cliff": mapped({ natural: "cliff" }, along(18)),
    "a foot bridge": mapped({ highway: "footway", bridge: "yes", layer: "1" }, along(17.5)),
  };
  for (const [what, feature] of Object.entries(explained)) assert.equal(along20([feature]), 0, what);
  for (const feature of [mapped({ barrier: "wall" }, along(15)), mapped({ barrier: "fence" }, along(20)), mapped({ highway: "footway" }, along(20.5)), mapped({ highway: "residential", tunnel: "yes", layer: "-1" }, along(20))]) assert.ok(metres(find(terrace, [feature])) > 45, JSON.stringify(feature.tags));
  assert.equal(along20([], [rectangle(-5, 15, 65, 25)]), 0, "a hand-made piece");
  // A path up through the terrace's edge leaves its own width open, and no more.
  const over = find(terrace, [mapped({ highway: "footway", width: "3" }, { line: [[30, -5], [30, 45]] })]), without = find(terrace);
  assert.ok(over.walls.every((w) => w.line.every(([x]) => Math.abs(x - 30) > 1)));
  assert.ok(metres(without) - metres(over) > 2 && metres(without) - metres(over) < 6);
});

test("hits are asked for where the grid drops, and round it as far as they are read", () => {
  const squares = steepSquares(steepSpots([RECT], smeared((x, y) => (y > 20 ? 8 : 3)))), rows = squares.filter((_, k) => k % 2);
  assert.ok(Math.min(...rows) * STEEP_M <= 20 - 3 && (Math.max(...rows) + 1) * STEEP_M >= 20 + 3);
  assert.ok(Math.min(...rows) * STEEP_M > 20 - 11 && (Math.max(...rows) + 1) * STEEP_M < 20 + 11);
  assert.deepEqual(steepSpots([RECT], () => 3), []);
});
