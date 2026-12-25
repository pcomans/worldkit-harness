// A road reads the ground on its own side of a drop (own-side.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { ownSideDifference, ownSideElevation } from "../pipeline/lib/own-side.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { roadGround, surveyHeightOf } from "../pipeline/lib/road-ground.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";

const line = [[0, 0], [60, 0]];
// Level ground with a sheer 5 m drop along y = 2, inside a 6 m road's north half.
const cliff = (x, y) => (y > 2 ? -5 : 0);
const reading = (survey) => roadGround({ survey, lines: new Map([["w1", line]]), profiles: new Map(), passages: new Map(), covered: new Map() });
const settings = { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 };

test("past a drop the road's own side is read; a slope or a small step is read as it is", () => {
  const read = ownSideElevation(line, cliff);
  assert.deepEqual([read(30, 0), read(30, 1.5), read(30, 2.9), read(30, -2.9)], [0, 0, 0, 0]);
  const slope = (x, y) => 0.6 * y;
  assert.equal(ownSideElevation(line, slope)(30, 3), slope(30, 3));
  const kerb = (x, y) => (y > 2 ? 0.4 : 0);
  assert.equal(ownSideElevation(line, kerb)(30, 3), 0.4);
  assert.equal(ownSideElevation(line, (x, y) => (y > 1 ? null : 0))(30, 2), null);
});

test("a road whose edge reaches over a drop keeps its own level", () => {
  const centre = (elevation) => {
    const fit = fitWays([{ source_key: "w1", line, width_m: 6, road_class: "service" }], elevation, settings);
    const { x, y, z } = fit.mesh();
    return Math.max(...Array.from(z, (h, k) => (Math.abs(y[k]) < 0.01 && x[k] > 10 && x[k] < 50 ? Math.abs(h) : 0)));
  };
  assert.ok(centre((x, y) => cliff(x, y)) > 0.3, "the drop pulls the road when both sides are read");
  assert.ok(centre(reading(cliff)) < 0.05);
});

test("two surveys that differ only past the drop are two inputs to a saved road section", () => {
  const drop = (depth) => (x, y) => (y > 2 ? -depth : 0);
  const keyOf = (survey) => {
    const keys = [];
    fitWays([{ source_key: "w1", line, width_m: 5, road_class: "service" }], reading(survey), settings, { reuse: (inputs, solve) => { keys.push(JSON.stringify(inputs())); return solve(); } });
    return keys.join();
  };
  assert.equal(keyOf(drop(5)), keyOf(drop(5)));
  assert.notEqual(keyOf(drop(5)), keyOf(drop(1.45)));
});

test("another limb of a hairpin, moved, is another input to the section beside it", () => {
  // Two limbs 5.2 m apart, the ground between them 1.5 m lower along part of the first.
  const pit = surveyHeightOf({ vertexElevation: (i, j) => (j >= 2 && i >= 130 && i <= 150 ? -1.5 : 0) }, 1);
  const sections = (moved) => {
    const bent = [[0, 0], [420, 0], [440, 20], [420, 40], [180, 40], [170, 30], [170, 9.2], [160, 5.2 - moved], [120, 5.2 - moved], [110, 9.2], [110, 40]];
    const ground = roadGround({ survey: pit, lines: new Map([["w1", bent]]), profiles: new Map(), passages: new Map(), covered: new Map() });
    const found = new Map();
    fitWays([{ source_key: "w1", line: bent, width_m: 5, road_class: "service" }], ground, settings, { reuse: (inputs, solve) => { const key = JSON.stringify(inputs()), result = solve(); found.set(key, JSON.stringify(result)); return result; } });
    return found;
  };
  const [before, after] = [sections(0), sections(0.7)];
  for (const [key, result] of after) if (before.has(key)) assert.equal(result, before.get(key), "a saved section would be reused though its result changed");
});

test("where a road does not read the survey under its edge is measured, for the build's list", () => {
  const way = { line, width_m: 6 }, at = (p) => cliff(...p);
  const found = ownSideDifference(way, at, ownSideElevation(line, cliff));
  assert.equal(found.largest_m, 5);
  assert.ok(Math.abs(found.length_m - 60) < 1e-6 && found.at[1] === 3);
  assert.equal(ownSideDifference({ line, width_m: 3 }, at, ownSideElevation(line, cliff)).largest_m, 0);
});
