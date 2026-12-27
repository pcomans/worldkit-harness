// The ground an edit can change, named before the solve (ground-scope.mjs),
// against the ground two builds make: the made-up place with an edit in its
// map or its survey, read and graded by the build's own steps.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { groundScope } from "../pipeline/lib/ground-scope.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { createPlanLattice } from "../pipeline/lib/quad-grid.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { ribbonParts } from "../pipeline/lib/geometry.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";
import { coveredElevation, coveredReads, coveredStretches } from "../pipeline/lib/covered.mjs";
import { terrainScopes } from "../pipeline/terrain-scope.mjs";
import { SLICE_EXTENT, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { hill, writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";

const rect = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]];
const settings = { gridM: 1, surveyM: 1, noiseM: 0.02, limits: DEFAULT_LIMITS };
const lattice = createPlanLattice(createProjection({ lon: 10, lat: 20 }));
const hills = (i, j) => Math.round((20 + 0.02 * i + 1.5 * Math.sin(i / 23) + Math.cos(j / 19) + 7 * Math.exp(-((i - 303) ** 2) / 3) * (j < -20 && j > -100)) * 1000) / 1000;
const pond = [rect(150, 60, 330, 90)];
const roads = [
  { source_key: "w1", road_class: "primary", width_m: 10, line: [[-300, 0], [100, 4], [500, 0]] },
  { source_key: "w2", road_class: "residential", width_m: 6, line: [[-100, 2], [-100, 140]] },
  { source_key: "w3", road_class: "residential", width_m: 6, line: [[140, 3.6], [140, 75]] },
  // Along the flank of a sharp ridge: metres of cut and fill, whose brush
  // runs its whole reach.
  { source_key: "w5", road_class: "residential", width_m: 6, line: [[300, 2], [300, -110]] },
];
// The survey's height at a place, on the mesher's triangles.
const surveyOf = (height) => (x, y) => {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  const [a, b, c] = u >= v ? [[1 - u, i, j], [u - v, i + 1, j], [v, i + 1, j + 1]] : [[1 - v, i, j], [v - u, i, j + 1], [u, i + 1, j + 1]];
  return [a, b, c].reduce((sum, [w, p, q]) => sum + (w ? w * height(p, q) : 0), 0);
};
// A place's inputs as the grading step gives them, and the ground of them.
function place({ ways = roads, height = hills, buildings = [[rect(-60, 8, -40, 20)]], water = [{ source_key: "w7", shape: pond }], clip = [rect(-280, -150, 480, 150)], stamp = "survey", pieces = [], ends = [], elevation = surveyOf(height), groundOf = () => null } = {}) {
  const inputs = {
    ways, settings, origin: [10, 20], groundOf, terrainHashes: [stamp], surface: { vertexElevation: height }, lattice, buildings, pieces,
    fieldArgs: { gridM: 1, clip, sea: [], water, ends, roads: ways.flatMap(({ line, width_m, source_key }) => ribbonParts(line, width_m, source_key).flat()), lines: Object.fromEntries(ways.map((way) => [way.source_key, way.line])) },
  };
  const ground = () => gradedField({ ...inputs.fieldArgs, buildings, surface: inputs.surface, fit: fitWays(ways, elevation, settings) });
  return { inputs, ground };
}
// A road under a wide deck askew: from one end of the covered stretch to the
// other the fit reads the grade between the two, off the survey there.
const deck = { source_key: "d1", line: [[182, -30], [382, 30]] };
const underDeck = (height, stamp) => {
  const ways = [{ source_key: "w1", road_class: "primary", width_m: 10, line: [[-300, 0], [500, 0]] }];
  const survey = surveyOf(height);
  const stretches = coveredStretches(ways, [deck], { ways: new Map([["d1", "bridge"]]) }, () => 44, survey, settings.limits).get("w1");
  const reads = [stretches, coveredReads(ways[0].line, stretches, 10, 1, survey)];
  return place({ ways, height, stamp, buildings: [], water: [], elevation: coveredElevation(ways[0].line, stretches, survey), groundOf: () => reads });
};
const without = (key) => roads.filter(({ source_key }) => source_key !== key);
const base = place();
const covered = underDeck(hills, "survey");
const grounds = new Map();
const groundBefore = (from) => {
  if (!grounds.has(from)) grounds.set(from, from.ground());
  return grounds.get(from);
};

const edits = {
  "the survey raised at one end of a road's stretch under a deck": [underDeck((i, j) => hills(i, j) + (Math.hypot(i - 206, j - 4) < 1.5 ? 0.3 : 0), "end"), covered],
  "the survey raised beside a road": place({ stamp: "raised", height: (i, j) => hills(i, j) + (Math.hypot(i + 200, j - 3) < 8 ? 0.4 : 0) }),
  "a road taken away": place({ ways: without("w2") }),
  "a road added": place({ ways: [...roads, { source_key: "w4", road_class: "residential", width_m: 6, line: [[-200, 1], [-200, -120]] }] }),
  "the road on the ridge taken away": place({ ways: without("w5") }),
  "a garage's door at a road's end": place({ ends: [{ way: "w5", polygon: rect(299, -70, 317, -50) }] }),
  "a building in the ridge road's bank": place({ buildings: [[rect(-60, 8, -40, 20)], [rect(310, -70, 312, -50)]] }),
  "a building beside a road": place({ buildings: [[rect(-60, 8, -40, 20)], [rect(-160, 5, -140, 30)]] }),
  "the survey lowered at one end of a pond": place({ stamp: "lowered", height: (i, j) => hills(i, j) - (Math.hypot(i - 330, j - 75) < 4 ? 0.3 : 0) }),
  "the outline drawn in": place({ clip: [rect(-240, -150, 480, 150)] }),
};
for (const [label, of] of Object.entries(edits)) {
  const [edited, from] = Array.isArray(of) ? of : [of, base];
  test(`${label}: the ground changes inside the boxes named before the solve, and nowhere else by a bit`, () => {
    const { boxes, reach, cells } = groundScope(from.inputs, edited.inputs);
    const before = groundBefore(from);
    const after = edited.ground();
    const named = ([x, y]) => boxes.some(([x0, y0, x1, y1]) => x >= x0 - reach && x <= x1 + reach && y >= y0 - reach && y <= y1 + reach);
    let [moved, kept] = [0, 0];
    const changed = new Set();
    for (let i = -640; i <= 1040; i += 1) for (let j = -360; j <= 360; j += 1) {
      const p = [i / 2, j / 2];
      const same = before.vertexElevation(i, j) === after.vertexElevation(i, j) && before.moveAt(p) === after.moveAt(p) && (i % 2 || j % 2 || before.coarse.vertexElevation(i / 2, j / 2) === after.coarse.vertexElevation(i / 2, j / 2)) && JSON.stringify(before.causeAt(p)) === JSON.stringify(after.causeAt(p));
      if (!same) {
        const { x, y } = lattice.at(16, p);
        changed.add(`16/${x}/${y}`);
      }
      if (named(p)) moved += same ? 0 : 1;
      else {
        kept += 1;
        assert.ok(same, `${label}: the ground at ${p} changed outside`);
      }
    }
    assert.ok(moved > 0, "the edit changed nothing");
    assert.ok(kept > 100000, `${kept} vertices kept`);
    for (const cell of changed) assert.ok(cells.includes(cell), `${label}: ${cell} changed and is not named`);
  });
}

test("nothing edited names nothing; changed grading settings are refused", () => {
  assert.deepEqual(groundScope(base.inputs, place().inputs).cells, []);
  const looser = { ...base.inputs, settings: { ...settings, limits: { ...DEFAULT_LIMITS, grade_change: 1 } } };
  assert.throws(() => groundScope(base.inputs, looser), /settings or origin/);
});

test("two edited places against their base: each one's cells, and those both can change", async (t) => {
  const dir = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: join(dir, "scratch") });
  t.mock.method(console, "log", () => {});
  const write = (name, options) => writeSliceSynthetic(join(dir, name), options);
  const files = [write("base"), write("wider", { osm: (text) => text.replace('<nd ref="9002"/>', '<nd ref="9002"/><tag k="width" v="7"/>') }), write("raised")];
  writeTerrain(JSON.parse(readFileSync(files[2])).terrain, (x, y) => hill(x, y) + (Math.hypot(x, y) < 60 ? 1 : 0), { extent: SLICE_EXTENT });
  const { edits: [wider, raised], shared } = await terrainScopes(files[0], files.slice(1));
  assert.ok(wider.cells.length && raised.cells.length);
  assert.ok(wider.sections.some((name) => name.startsWith("w209@")));
  assert.deepEqual(shared.map(({ cells }) => cells), [wider.cells.filter((id) => raised.cells.includes(id))].filter((cells) => cells.length));
});
