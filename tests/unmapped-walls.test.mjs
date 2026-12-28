// Walls the map lacks, found from the survey's laser hits (unmapped-walls.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { deckWays } from "../pipeline/lib/decks.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { hidesGround, wallDistance } from "../pipeline/lib/ground-at-buildings.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { FACES, STEEP_M, findUnmappedWalls, steepSpots, steepSquares, takenByMap } from "../pipeline/lib/unmapped-walls.mjs";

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
