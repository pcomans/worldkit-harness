// Long roads fitted in sections (docs/GRADING.md, Spans and joints): what an
// edit can change is known before the solve, nothing else changes, the edit
// is made in full, and edits solved apart compose.
import { passageGround } from "../pipeline/lib/passages.mjs";
import { passageGroundOf, roadGround, surveyHeightOf } from "../pipeline/lib/road-ground.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { fingerprint } from "../pipeline/lib/solve-cache.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { atFault, measureRibbon } from "../pipeline/lib/way-check.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";
import { planWays } from "../pipeline/lib/way-order.mjs";
import { joinRuns } from "../pipeline/lib/way-ribbon.mjs";
import { roadScope } from "../pipeline/lib/way-scope.mjs";
import { cutRuns } from "../pipeline/lib/way-spans.mjs";

const settings = { gridM: 1, surveyM: 1, noiseM: 0.02, limits: DEFAULT_LIMITS };
const way = (source_key, road_class, line, width_m = 6) => ({ source_key, road_class, width_m, line });
const plan = (roads) => planWays(roads, settings.gridM, settings.limits.grade_change_base_m);
// A main road 1.5 km long with streets across it, a second way joining it
// end to end, and a lane between two of the streets.
const roads = [
  way("w1", "primary", [[-400, 3], [100, 3], [420, 40]], 10),
  way("w2", "primary", [[420, 40], [1100, 40]], 10),
  ...[-300, -120, 60, 330, 700, 900].map((x, i) => way(`w${10 + i}`, "residential", [[x, -90], [x, x > 420 ? 40 : x > 100 ? 3 + ((x - 100) * 37) / 320 : 3], [x + 8, 130]])),
  way("w30", "service", [[-300, -60], [-120, -60]], 4),
];
const hills = (x, y) => 20 + 0.02 * x + 2 * Math.sin(x / 70) + Math.cos(y / 40);
const bump = (at, height, radius = 14) => (x, y) => {
  const d = Math.hypot(x - at[0], y - at[1]) / radius;
  return d < 1 ? height * (1 - d * d) ** 2 : 0;
};
const boxOfBump = ([x, y], radius = 14) => [x - radius, y - radius, x + radius, y + radius];
const raised = (...bumps) => (x, y) => bumps.reduce((sum, f) => sum + f(x, y), hills(x, y));

// Each section's result, by its name; and a store the sections are kept in.
function solve(input, ground, store = null) {
  const results = new Map();
  const solved = [];
  const fit = fitWays(input, ground, settings, {
    reuse(inputs, work) {
      const given = inputs();
      const key = fingerprint(given);
      if (!store?.has(key)) {
        solved.push(given.name);
        const result = work();
        store?.set(key, structuredClone(result));
        results.set(given.name, fingerprint(result));
        return result;
      }
      results.set(given.name, fingerprint(store.get(key)));
      return structuredClone(store.get(key));
    },
  });
  return { fit, results, solved };
}
const differ = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name));
const same = (a, b) => {
  const [p, q] = [a.fit.mesh(), b.fit.mesh()];
  for (const list of ["x", "y", "z", "triangles", "triangleWay"]) assert.deepEqual(p[list], q[list], list);
  assert.deepEqual(a.fit.unbuilt, b.fit.unbuilt);
  assert.deepEqual(a.fit.conflicts, b.fit.conflicts);
};

test("a long road is cut where its own line says: roads it hosts and roads elsewhere move no cut", () => {
  const cuts = (input) => plan(input).names.filter((name) => /^w[12]@/.test(name));
  const alone = cuts(roads.slice(0, 2));
  assert.ok(alone.length >= 8, `${alone.length} sections`);
  assert.deepEqual(cuts(roads), alone);
  assert.deepEqual(cuts([...roads, way("w0", "motorway", [[-400, 500], [1100, 500]], 12)]), alone);
  assert.deepEqual(cuts(roads.toReversed()), alone);
});

test("a run is cut at the same places, each read the same way, whichever way round it is walked", () => {
  // Streets at even steps either side of a cut line leave two places as good as each other.
  const main = [way("w1", "primary", [[0, 0], [1800, 0]]), way("w2", "primary", [[2600, 60], [1800, 0]])];
  const streets = Array.from({ length: 12 }, (_, k) => way(`v${10 + k}`, "motorway", [[128 + 256 * Math.floor(k / 2) + (k % 2 ? 20 : -20), -50], [128 + 256 * Math.floor(k / 2) + (k % 2 ? 20 : -20), 0]]));
  const ways = [...main, ...streets, way("v1", "motorway", [[256, -50], [256, 0]]), way("v2", "motorway", [[768, -50], [768, 0]])];
  const joined = joinRuns(ways);
  const turned = { ...joined, runs: joined.runs.map((run) => ({ ...run, parts: run.parts.toReversed().map((part) => ({ ...part, reversed: !part.reversed })) })) };
  const joints = (runs) => {
    const cut = cutRuns(ways, runs);
    return cut.joints.map(({ middle, context }) => ({ middle, context: context.map(({ way: k, reversed }) => [cut.ways[k].source_key, cut.ways[k].line, reversed]) })).sort((a, b) => a.middle[0] - b.middle[0]);
  };
  const cuts = joints(joined);
  assert.ok(cuts.length >= 4, `${cuts.length} cuts`);
  assert.deepEqual(joints(turned), cuts);
});

test("the seams hold the limits, leave nothing undrawn, and lie where the whole run would", () => {
  const { fit } = solve(roads.slice(0, 2), hills);
  assert.ok(fit.stats.joints >= 3);
  assert.deepEqual(fit.unbuilt, []);
  assert.deepEqual(atFault(measureRibbon(fit.mesh(), settings.limits, settings).failures, []), []);
  // Smooth ground the limits do not touch: a seam moves nothing off it.
  for (let x = -395; x < 100; x += 0.7) assert.ok(Math.abs(fit.heightAt("w1", [x, 3]) - hills(x, 3)) < 0.02, `${x}`);
});

test("an edit changes only the sections named before the solve, and is made in full", () => {
  const before = solve(roads, hills);
  const layout = plan(roads);
  for (const at of [[-250, 3], [420, 40], [700, -30], [-200, -60]]) {
    const after = solve(roads, raised(bump(at, 0.3)));
    const scope = roadScope(layout, layout, { survey: [boxOfBump(at)] }, settings.surveyM);
    const changed = differ(before.results, after.results);
    assert.ok(changed.length > 0, "the edit reached no road");
    for (const name of changed) assert.ok(scope.has(name), `${name} changed, ${at}`);
    assert.ok(scope.size < layout.names.length / 2, `${scope.size} of ${layout.names.length} named`);
    // The road rises by the ground's rise averaged over its fit, no less
    // than it does with the road fitted in one piece.
    const rise = after.fit.surfaceAt(at) - before.fit.surfaceAt(at);
    assert.ok(rise > 0.27 && rise < 0.33, `${at}: ${rise}`);
  }
});

test("an edit on a seam moves the joint and both spans over it", () => {
  const layout = plan(roads);
  const joint = [...layout.joints.keys()].find((r) => layout.names[r].startsWith("w1@"));
  const { line } = layout.ways[layout.joined.runs[joint].parts[0].way];
  const at = [(line[0][0] + line.at(-1)[0]) / 2, (line[0][1] + line.at(-1)[1]) / 2];
  const [before, after] = [solve(roads, hills), solve(roads, raised(bump(at, 0.3)))];
  assert.ok(after.fit.heightAt("w1", at) - before.fit.heightAt("w1", at) > 0.27);
  const changed = differ(before.results, after.results);
  assert.ok(changed.includes(layout.names[joint]));
  assert.equal(changed.filter((name) => name.startsWith("w1@")).length, 3);
  assert.deepEqual(atFault(measureRibbon(after.fit.mesh(), settings.limits, settings).failures, after.fit.conflicts), []);
});

test("edits solved apart compose: the same ground bit for bit in any order, nothing solved twice", () => {
  const [a, b] = [bump([-250, 3], 0.3), bump([900, -20], -0.4)];
  const store = new Map();
  solve(roads, hills, store);
  const first = solve(roads, raised(a), store);
  const second = solve(roads, raised(b), store);
  assert.ok(first.solved.length > 0 && second.solved.length > 0);
  const both = solve(roads, raised(a, b), store);
  assert.deepEqual(both.solved, []);
  same(both, solve(roads, raised(a, b)));
  // The other way round, from an empty store.
  const other = new Map();
  for (const ground of [raised(b), raised(a)]) solve(roads, ground, other);
  const reversed = solve(roads, raised(a, b), other);
  assert.deepEqual(reversed.solved, []);
  same(reversed, both);
});

test("a solve cut short keeps the sections it finished: the next one solves the rest, to the same ground", () => {
  const store = new Map();
  let left = 7;
  const interrupted = { has: (key) => store.has(key), get: (key) => store.get(key), set(key, value) {
    if (left-- === 0) throw Error("stopped");
    store.set(key, value);
  } };
  assert.throws(() => solve(roads, hills, interrupted), /stopped/);
  assert.equal(store.size, 7);
  const resumed = solve(roads, hills, store);
  assert.equal(resumed.solved.length, plan(roads).names.length - 7);
  same(resumed, solve(roads, hills));
});

test("two edits of one section are both in the result, whichever was solved first", () => {
  const [a, b] = [bump([-250, 3], 0.3), bump([-215, 3], -0.3)];
  const store = new Map();
  const base = solve(roads, hills, store);
  const [one, two] = [solve(roads, raised(a), store), solve(roads, raised(b), store)];
  assert.ok(one.solved.some((name) => two.solved.includes(name)));
  const both = solve(roads, raised(a, b), store);
  assert.ok(both.solved.length > 0, "neither edit's own result holds the other");
  assert.ok(both.fit.surfaceAt([-250, 3]) - base.fit.surfaceAt([-250, 3]) > 0.25);
  assert.ok(both.fit.surfaceAt([-215, 3]) - base.fit.surfaceAt([-215, 3]) < -0.25);
  same(both, solve(roads, raised(a, b)));
});

test("a road added, removed or widened names every section it changes", () => {
  const before = solve(roads, hills);
  const cases = {
    added: [...roads, way("w40", "residential", [[800, 40], [800, 120]])],
    removed: roads.filter(({ source_key }) => source_key !== "w12"),
    widened: roads.map((road) => (road.source_key === "w13" ? { ...road, width_m: 8 } : road)),
    "a higher road across": [...roads, way("w41", "motorway", [[200, -200], [200, 200]], 12)],
  };
  for (const [label, edited] of Object.entries(cases)) {
    const after = solve(edited, hills);
    const scope = roadScope(plan(roads), plan(edited), {}, settings.surveyM);
    const changed = differ(before.results, after.results);
    assert.ok(changed.length > 0, label);
    for (const name of changed) assert.ok(scope.has(name), `${label}: ${name}`);
    assert.ok(scope.size < before.results.size / 2, `${label}: ${scope.size}`);
  }
});

test("the map edited at one end of a long road leaves the sections beyond it as they were", () => {
  const long = [way("w1", "primary", [[-300, 0], [-280, 0], [1100, 9]], 10), way("w10", "residential", [[1000, 9 * 1280 / 1380], [1000, 140]])];
  const y = (9 * 380) / 1380;
  const before = solve(long, hills);
  const cases = {
    "its first vertex moved": [{ ...long[0], line: [[-300, 3], ...long[0].line.slice(1)] }, long[1]],
    "a street put on a new node of it": [{ ...long[0], line: [[-300, 0], [-280, 0], [100, y], [1100, 9]] }, long[1], way("w11", "residential", [[100, y], [100, 120]])],
  };
  for (const [label, edited] of Object.entries(cases)) {
    const after = solve(edited, hills);
    const scope = roadScope(plan(long), plan(edited), {}, settings.surveyM);
    const changed = differ(before.results, after.results);
    assert.ok(changed.length > 0, label);
    for (const name of changed) assert.ok(scope.has(name), `${label}: ${name}`);
    for (const name of plan(long).names) if (name.startsWith("w10@")) assert.ok(!scope.has(name), `${label}: ${name} named`);
    for (const [name, box] of scope) assert.ok(box[0] < 700, `${label}: ${name} named`);
  }
});

test("a vertex put on a straight road, which moves nothing, still names the section that reads it", () => {
  const straight = [way("w1", "primary", [[0, 0], [200, 0]], 10)];
  const split = [{ ...straight[0], line: [[0, 0], [100, 0], [200, 0]] }];
  const digests = (input) => {
    const out = new Map();
    fitWays(input, hills, settings, { reuse: (inputs, work) => { const given = inputs(); out.set(given.name, fingerprint(given)); return work(); } });
    return out;
  };
  const changed = differ(digests(straight), digests(split));
  const scope = roadScope(plan(straight), plan(split), {}, settings.surveyM);
  assert.ok(changed.length > 0);
  for (const name of changed) assert.ok(scope.has(name), name);
});

test("a closed road cut all round, and streets that meet a road at a seam, are drawn whole and hold the limits", () => {
  const ring = Array.from({ length: 73 }, (_, i) => [300 * Math.cos((i * Math.PI) / 36), 300 * Math.sin((i * Math.PI) / 36)]);
  ring[72] = ring[0];
  const main = way("w1", "primary", [[-300, 0], [700, 0]], 10);
  const cases = {
    ring: [way("w1", "residential", ring)],
    "a street ending on the seam": [main, way("w2", "residential", [[256, 0], [256, 120]])],
    "a crossing by the seam": [{ ...main, line: [[-300, 0], [262, 0], [700, 0]] }, way("w2", "residential", [[262, -120], [262, 0], [262, 120]])],
    "a street askew through the seam": [main, way("w2", "residential", [[200, -60], [256, 0], [312, 60]])],
  };
  for (const [label, input] of Object.entries(cases)) {
    const { fit } = solve(input, hills);
    assert.ok(fit.stats.joints >= 2, label);
    assert.deepEqual(fit.unbuilt, [], label);
    assert.deepEqual(measureRibbon(fit.mesh(), settings.limits, settings).failures, [], label);
  }
});

test("a survey edit off every road names none, and an unknown road is refused", () => {
  const layout = plan(roads);
  assert.equal(roadScope(layout, layout, { survey: [boxOfBump([0, 5000])] }, 1).size, 0);
  assert.throws(() => roadScope(layout, layout, { roads: ["w99"] }, 1), /w99/);
  assert.ok([...roadScope(layout, layout, { roads: ["w30"] }, 1).keys()].some((name) => name.startsWith("w30@")));
});

test("a second carriageway yields to the joint on the ground they share as to the span beside it", () => {
  const pair = [way("w1", "tertiary", [[-300, 0], [300, 0]], 9.5), way("w2", "tertiary", [[-300, 7.6], [300, 7.6]], 6.5)];
  const layout = plan(pair);
  const { fit } = solve(pair, hills);
  assert.deepEqual(measureRibbon(fit.mesh(), settings.limits, settings).failures, []);
  assert.ok(layout.joints.size > 0);
});

test("separate height fits still need an overlap check across their drawn edges", () => {
  const pair = [way("w1", "residential", [[0, 0], [16, 0]], 4), way("w2", "residential", [[0, 3.75], [16, 3.75]], 4)];
  const failures = (input) => measureRibbon(fitWays(input, (x, y, key) => (key === "w1" ? 0 : 0.12), settings).mesh(), settings.limits, settings).failures;
  for (const road of pair) assert.deepEqual(failures([road]), []);
  const reports = failures(pair);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].measure, "overlap");
  assert.deepEqual(reports[0].ways.toSorted(), ["w1", "w2"]);
  assert(Math.abs(Math.abs(reports[0].value) - 0.12) < 1e-9);
});

test("the key of a road through a building passage holds the survey beside the passage, which it still reads", () => {
  const G = 1;
  const line = [[0.3, 0.2], [60.3, 0.7]];
  const way = { source_key: "w1", line, width_m: 6, road_class: "residential" };
  const inside = [[20.3, -10], [32.6, -10], [32.6, 10], [20.3, 10]];
  const settings = { gridM: G, limits: DEFAULT_LIMITS, surveyM: G, noiseM: 0.02 };
  const fitted = (raised) => {
    const survey = surveyHeightOf({ vertexElevation: (i, j) => 10 + 0.02 * i + 0.01 * j + 0.05 * Math.sin(i / 3) + (raised?.[0] === i && raised[1] === j ? 0.3 : 0) }, G);
    const { nodes } = passageGround([{ key: "w1", line }], [[inside]], survey).ways.get("w1");
    const ground = roadGround({ survey, lines: new Map([["w1", line]]), profiles: new Map(), passages: new Map([["w1", passageGroundOf([nodes])]]), covered: new Map() });
    const [keys, results] = [[], []];
    fitWays([way], ground, settings, { groundOf: () => [null, [nodes]], reuse: (inputs, solve) => {
      const result = solve();
      keys.push(fingerprint(inputs()));
      results.push(fingerprint(result));
      return result;
    } });
    return { key: keys.join(), result: results.join() };
  };
  const before = fitted(null);
  let moved = 0;
  // The survey's nodes by the passage's two mouths.
  for (const i of [20, 21, 32, 33]) for (let j = -3; j <= 4; j += 1) {
    const after = fitted([i, j]);
    if (after.result === before.result) continue;
    moved += 1;
    assert.notEqual(after.key, before.key, `node ${i}, ${j}`);
  }
  assert.ok(moved >= 7, `${moved} nodes move the road`);
});

// A block holds a road only as far as its ring: what the road is called past there must not move a cut inside.
test("which of two crossing roads gives way at a cut hangs on their ways at the crossing, not on how far each is followed", () => {
  const [street, far] = [way("w20", "residential", [[-300, 0], [270, 0], [600, 0]]), way("w10", "residential", [[270, -900], [270, -400]])];
  const across = way("w30", "residential", [[270, -400], [270, 0], [270, 400]]);
  const middles = (input) => {
    const ways = [...input].sort((a, b) => Number(a.source_key.slice(1)) - Number(b.source_key.slice(1)));
    const cut = cutRuns(ways, joinRuns(ways));
    return cut.joints.filter((joint) => cut.ways[joint.way].source_key === "w20").map(({ middle }) => middle);
  };
  assert.ok(middles([street, across]).length > 0);
  assert.deepEqual(middles([street, across, far]), middles([street, across]));
});
