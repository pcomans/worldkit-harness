// The land's tiles and what is put on them (pipeline/lib/land-tiles.mjs): a
// made-up tile, 100 m wide, on a slope, a road across it between two lawns.
import assert from "node:assert/strict";
import test from "node:test";

import { area, orient } from "../pipeline/lib/geometry.mjs";
import { groundCheck, groundCheckFailures } from "../pipeline/lib/ground-check.mjs";
import { painted, readLand, standObjects, withBuildings, writeLand } from "../pipeline/lib/land-tiles.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { checkedSurface } from "../pipeline/walls/ground.mjs";
import { temporaryDir } from "./helpers.mjs";

const rect = [0, 0, 100_000, 100_000];
const heightAt = (x, y) => 5 + x / 10 - y / 20;
const square = (w, s, e, n) => [[[[w, s], [e, s], [e, n], [w, n]]]];
const drawn = (buildings, ground) => tileStage({ palette: [], vertices: [], triangles: [], barriers: [], pieces: [], decks: [], objects: [], ...ground, buildings }, { level: 0, rect, skirt_m: 0.55, name: "made up" });

function land(buildings = [], heightOf = heightAt) {
  const vertices = [], triangles = [];
  for (const [w, e, key] of [[0, 40, "terrain"], [40, 50, "road:residential"], [50, 100, "terrain"]]) {
    const base = vertices.length;
    for (const [x, y] of [[w, 0], [e, 0], [e, 100], [w, 100]]) vertices.push({ point: [x * 1000, y * 1000], height: heightOf(x, y) });
    triangles.push({ key, corners: [base, base + 1, base + 2] }, { key, corners: [base, base + 2, base + 3] });
  }
  return drawn(buildings, { palette: [{ key: "terrain", material: "terrain" }, { key: "road:residential", material: "road_vehicle" }], vertices, triangles });
}

/** What a tile's ground says: per palette key its plan area, and how far a point of it stands off the slope at most. */
function ground(stage) {
  const said = new Map();
  let off = 0;
  for (const part of stage.parts.filter((p) => p.node === "ground" && !p.skirt)) {
    const [key] = stage.palette[part.feature];
    const at = [...part.indices].map((v) => part.positions.subarray(3 * v, 3 * v + 3));
    for (const [x, y, z] of at) off = Math.max(off, Math.abs(y - heightAt(x, -z)));
    for (let t = 0; t < at.length; t += 3) {
      const turn = orient(...at.slice(t, t + 3).map(([x, , z]) => [x, -z]));
      assert.ok(turn < 0, "a ground triangle faces down");
      said.set(key, (said.get(key) ?? 0) - turn / 2);
    }
  }
  return { areas: Object.fromEntries([...said].map(([key, m2]) => [key, Math.round(m2 * 100) / 100])), off };
}

const pad = (key, shape, material = "area_paved") => ({ feature: { source_key: key }, material, shape });

test("a building's pad paints the lawn it lies on, never the road, and the ground keeps its shape", () => {
  const before = land();
  assert.deepEqual(ground(before).areas, { terrain: 9000, "road:residential": 1000 });
  const lines = pad("w1-lines", square(30, 20, 32, 40)), wide = pad("w1-pad", square(25, 15, 60, 45));
  const after = painted(before, [lines, wide]);
  const { areas, off } = ground(after);
  // The lines lie on the pad; the road crosses it, unpainted.
  assert.deepEqual(areas, { terrain: 9000 - 25 * 30, "road:residential": 1000, "area:w1-lines": area(lines.shape), "area:w1-pad": 25 * 30 - area(lines.shape) });
  assert.ok(off < 1e-4, `the painted ground stands ${off} m off the slope`);
  assert.deepEqual(after.parts.filter((p) => p.skirt), before.parts.filter((p) => p.skirt));
});

test("painted ground stays closed, across the lawn's triangles and against the road beside it", () => {
  const faults = (stage) => {
    const check = groundCheck();
    check.add(checkedSurface(stage, { name: "made-up", bounds: rect }));
    return groundCheckFailures(check.result());
  };
  // A skirt hangs from the ground's own points along the tile's edge.
  const torn = (stage) => {
    const points = (skirt) => stage.parts.filter((p) => p.node === "ground" && !!p.skirt === skirt).flatMap((p) => Array.from({ length: p.positions.length / 3 }, (_, v) => p.positions.subarray(3 * v, 3 * v + 3).join()));
    const hung = new Set(points(true));
    return points(false).filter((p) => p.split(",").some((v, k) => k !== 1 && [0, 100].includes(Math.abs(v))) && !hung.has(p));
  };
  assert.deepEqual([faults(land()), torn(land())], [[], []]);
  const turned = [[[[21.3, 30.1], [35.7, 22.9], [44.2, 39.8], [29.8, 47]]]];
  for (const pads of [[pad("w1", square(25, 20, 32, 40))], [pad("w1", turned)], [pad("w1-lines", square(30, 20, 32, 40)), pad("w1", turned), pad("w2", square(60, 35, 75, 65))]]) {
    assert.deepEqual(faults(painted(land(), pads)), []);
  }
  // One that only touches: a corner on the lawn's diagonal, an edge along the road's or the tile's.
  for (const shape of [[[[[20, 50], [24, 50], [24, 54], [20, 54]]]], [[[[36, 20], [40, 20], [40, 30], [36, 30]]]], [[[[50, 20], [56, 20], [56, 30], [50, 30]]]], [[[[94, 20], [100, 20], [100, 30], [94, 30]]]]]) {
    const stage = painted(land(), [pad("w1", shape)]);
    assert.deepEqual([faults(stage), torn(stage)], [[], []], JSON.stringify(shape));
  }
  // Any way it lies: beside a triangle's side by less than a hair, or over the tile's edge.
  let seed = 7;
  const random = (low, high) => low + (high - low) * ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 300; k += 1) {
    const [x, y, turn, long, wide] = [random(-5, 105), random(-5, 105), random(0, 7), random(2, 14), random(2, 14)];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const box = pad("w1", [[[[0, 0], [long, 0], [long, wide], [0, wide]].map(([u, v]) => [x + c * u - s * v, y + s * u + c * v])]]);
    const stage = painted(land(), [box]);
    assert.deepEqual(faults(stage), [], JSON.stringify(box.shape));
    assert.deepEqual(torn(stage), [], JSON.stringify(box.shape));
  }
});

test("the land forgets the boxes its walls were fitted against, and takes the real ones on top", () => {
  const box = (height_m) => ({ footprint: square(70, 70, 80, 80), base_elevation_m: 5, height_m });
  const dir = temporaryDir(), tile = { L: 18, x: 3, y: 4 };
  writeLand(dir, { opts: { ...tile, rectMm: rect }, stage: land([box(12)]), barriers: [] });
  const bare = readLand(dir, tile).stage;
  assert.deepEqual(bare, { ...land(), buildings: 0 });
  assert.deepEqual(withBuildings(bare, rect, { buildings: [box(30)], pieces: [], objects: [], pads: [] }), land([box(30)]));
  assert.equal(withBuildings(bare, rect, { buildings: [], pieces: [], objects: [], pads: [] }), bare);
});

test("a tree on a steep slope stands deep enough for its roots to meet the ground downhill, nothing else does", () => {
  // The slope's climb to the metre -> how much deeper: its roots reach 1.3 m from the trunk and 0.3 m down.
  for (const [climb, sunk] of [[0.2, 0], [1, 1], [3, 2]]) {
    const dir = temporaryDir();
    const quarter = "18/83882/186123", [L, x, y] = quarter.split("/").map(Number), heightOf = (e) => 5 + e * climb;
    writeLand(dir, { opts: { L, x, y }, stage: land([], heightOf), barriers: [] });
    const object = { id: "n1", at: [20, 30], quarter, levels: [0], radius_m: 0.3 };
    const [tree, lamp] = standObjects({ dir, tile: { L: 17, x: x >> 1, y: y >> 1 }, objects: [{ ...object, kind: "tree" }, { ...object, kind: "street_lamp" }] }).map(({ heights }) => heights[0][1]);
    assert.ok(Math.abs(lamp - heightOf(20)) < 1e-3, `a lamp at ${lamp} m on a slope of ${climb}`);
    assert.ok(Math.abs(lamp - tree - sunk) < 1e-3, `a tree at ${tree} m, a lamp at ${lamp} m on a slope of ${climb}`);
  }
});
