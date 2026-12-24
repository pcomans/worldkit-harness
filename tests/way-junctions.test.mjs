// Junctions of real kinds (docs/GRADING.md, Ways that share ground): the
// shapes ways take where they meet on real places, each over a range of
// angles, widths, limits and grids. Every requirement is measured on the
// fitted surface (fit.heightAt, fit.surfaceAt, fit.mesh) or by the check on
// the drawn ribbon, never on the model's unknowns.

import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { atFault, measureRibbon } from "../pipeline/lib/way-check.mjs";
import { fitWays as fitPlace } from "../pipeline/lib/way-fit.mjs";
import { QUANTUM_M, THINNEST_M } from "../pipeline/lib/way-geometry.mjs";
import { gradeTarget } from "../pipeline/lib/way-lines.mjs";
import { SPAN_M, minimumSpacing } from "../pipeline/lib/way-ribbon.mjs";
import { boxPoints, cracks, disagreement, doubleCover, drawnTwice, frame, keysOf, lerp, nonConforming, polar, quantised, rounded, spacingBroken as stepUnder, sweep, thinnest, uncovered, unchanged, walk } from "./way-helpers.mjs";

const SURVEY = { surveyM: 0.25, noiseM: 0.02 };
const settings = (gridM = 1, limits = {}) => ({ gridM, limits: { ...DEFAULT_LIMITS, ...limits }, ...SURVEY });
const way = (source_key, road_class, width_m, line) => ({ source_key, line, width_m, road_class });

const check = (fit, limits = DEFAULT_LIMITS) => measureRibbon(fit.mesh(), limits, SURVEY);

// Fixtures about drawing one run, moved clear of the grid lines where long
// runs are cut into spans (way-spans.mjs): the ways and their ground.
const CLEAR_M = 100;
const clear = (ways, ground) => [ways.map((w) => ({ ...w, line: w.line.map(([x, y]) => [x + CLEAR_M, y + CLEAR_M]) })), (x, y) => ground(x - CLEAR_M, y - CLEAR_M)];

// Every fit here is held to the spacing invariant: no step of any line of
// the drawn mesh shorter than the minimum spacing.
const spacingBroken = [];
function fitWays(ways, ground, s) {
  const fit = fitPlace(ways, ground, s);
  const under = stepUnder(fit.mesh(), minimumSpacing(s.gridM));
  if (under) spacingBroken.push(`${ways.map((w) => w.source_key).join(",")} at grid ${s.gridM}: a step of ${under.step.toFixed(4)} m at ${under.side}, under ${under.floor} m`);
  return fit;
}
test.after(() => assert.deepEqual(spacingBroken, [], "the spacing invariant"));

// The largest |surface − ground| along a polyline every 5 cm.
function departure(fit, key, ground, points) {
  let worst = 0;
  for (const p of points) {
    const h = fit.heightAt(key, p);
    worst = Math.max(worst, h == null ? Infinity : Math.abs(h - ground(...p)));
  }
  return worst;
}
const along = (a, b, from, to) => {
  const out = [];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let s = from; s <= to; s += 0.05) out.push(lerp(a, b, s / length));
  return out;
};


test("a service road joining a street: the street is untouched, the service road starts on its edge and takes the change of grade within its limit, with no seam", () => {
  const failures = [];
  let index = 0;
  for (const deg of sweep([90, 60, 30], [1])) {
    for (const [rise, streetGrade, limit] of [[0.08, 0, 0.1], [0.15, 0.05, 0.1], [0.15, -0.04, 0.05], [0.25, 0.02, 0.2]]) {
      const gridM = [0.5, 1, 2][index++ % 3];
      const f = frame(41);
      const sine = Math.sin((deg * Math.PI) / 180);
      const ground = f.ground((u, v) => 10 + streetGrade * u - 0.02 * v + (rise * Math.max(0, v - 3)) / sine);
      const end = polar(deg, 30);
      const street = way("w1", "residential", 6, [f.at(-40, 0), f.at(0, 0), f.at(40, 0)]);
      const service = way("w2", "service", 4, [f.at(0, 0), f.at(...end)]);
      const s = settings(gridM, { grade_change: limit });
      const fit = fitWays([street, service], ground, s);
      const alone = fitWays([street], ground, s);
      const label = `${deg}°, rise ${rise}, street ${streetGrade}, limit ${limit}, grid ${gridM}`;
      const result = measureRibbon(fit.mesh(), s.limits, SURVEY);
      if (fit.conflicts.length || fit.unbuilt.length || result.failures.length) failures.push(`${label}: ${fit.conflicts.length} conflicts, ${fit.unbuilt.length} unbuilt, failing ${keysOf(result.failures)}`);
      failures.push(...unchanged(fit, alone, ["w1"], boxPoints(f.at, [-38, 38], [-2.99, 2.99])).map((line) => `${label}: ${line}`));
      if (doubleCover(fit, "w1", "w2", boxPoints(f.at, [-10, 10], [-3, 6], 0.23))) failures.push(`${label}: the junction is drawn twice`);
      for (const d of [-1.99, 0, 1.99]) {
        const offset = [-d * Math.sin((deg * Math.PI) / 180), d * Math.cos((deg * Math.PI) / 180)];
        const { step, gaps } = walk(fit, f.at(offset[0] - end[0] / 60, offset[1] - end[1] / 60), f.at(end[0] * 0.5 + offset[0], end[1] * 0.5 + offset[1]));
        if (step > 0.001 || gaps) failures.push(`${label}: along the service road ${d} m off its centre, a step of ${step.toFixed(4)} m, ${gaps} gaps`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("a residential street hooking into a tertiary at a shallow angle: the tertiary is untouched, the street is clipped at its edge along the whole wedge, with no seam, no gap and no failure", () => {
  const failures = [];
  let index = 0;
  for (const deg of sweep([5, 10, 17, 30], [0, 2])) {
    for (const limit of sweep([0.05, 0.1, 0.2], [1])) {
      const gridM = [0.5, 1, 2][index++ % 3];
      const f = frame(-7);
      const ground = f.ground((u, v) => 10 + 0.04 * u - 0.02 * v + 0.05 * Math.max(0, v - 5));
      const length = 100;
      const end = polar(deg, length);
      const tertiary = way("w1", "tertiary", 8, [f.at(-80, 0), f.at(0, 0), f.at(110, 0)]);
      const street = way("w2", "residential", 6, [f.at(0, 0), f.at(...end)]);
      const s = settings(gridM, { grade_change: limit });
      const fit = fitWays([tertiary, street], ground, s);
      const alone = fitWays([tertiary], ground, s);
      const label = `${deg}°, limit ${limit}, grid ${gridM}`;
      const result = measureRibbon(fit.mesh(), s.limits, SURVEY);
      if (fit.conflicts.length || fit.unbuilt.length || result.failures.length) failures.push(`${label}: ${fit.conflicts.length} conflicts, ${fit.unbuilt.length} unbuilt, failing ${keysOf(result.failures)}`);
      failures.push(...unchanged(fit, alone, ["w1"], boxPoints(f.at, [-78, 98], [-3.99, 3.99], 0.71)).map((line) => `${label}: ${line}`));
      const tan = Math.tan((deg * Math.PI) / 180);
      // Where the street's far edge leaves the tertiary.
      const wedge = (4 + 3 / Math.cos((deg * Math.PI) / 180)) / tan;
      if (doubleCover(fit, "w1", "w2", boxPoints(f.at, [0, wedge], [0, 8], 0.29))) failures.push(`${label}: the wedge is drawn twice`);
      for (let u = 1.3; u < Math.min(wedge, 70); u += wedge / 9) {
        const top = u * tan + 3 / Math.cos((deg * Math.PI) / 180) - 0.01;
        if (top < 4.05) continue;
        const { step, gaps } = walk(fit, f.at(u, 0), f.at(u, top));
        if (step > 0.001 || gaps) failures.push(`${label}: across the wedge at ${u.toFixed(1)} m, a step of ${step.toFixed(4)} m, ${gaps} gaps`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("a parking aisle curling inside its host, as a hook turning back within its width and as a loop: the part outside the host is built, and the turn left out is listed whole, the part its host covers included; nothing is reported", () => {
  const failures = [];
  const f = frame(29);
  const ground = f.ground((u, v) => 10 + 0.02 * u + 0.03 * v + 0.2 * Math.sin(u / 9));
  const host = way("w1", "service", 6, [f.at(-40, 0), f.at(40, 0)]);
  const loop = [];
  for (let i = 0; i < 24; i += 1) loop.push(f.at(...polar(-90 + 15 * i, 9).map((value, k) => value + [3, 8.5][k])));
  loop.push(loop[0]);
  const shapes = {
    hook: [f.at(-12, 16), f.at(-6, 9), f.at(-2.5, 3.5), f.at(-1, 0.5), f.at(0.3, -0.6), f.at(1.2, 0.5)],
    loop,
  };
  for (const [label, line] of Object.entries(shapes)) {
    for (const gridM of [0.5, 2]) {
      const aisle = way("w2", "service:parking_aisle", 4, line);
      const fit = fitWays([host, aisle], ground, settings(gridM));
      const alone = fitWays([host], ground, settings(gridM));
      const result = check(fit);
      const name = `${label}, grid ${gridM}`;
      if (fit.conflicts.length || fit.unbuilt.some((u) => !u.reason.startsWith("turns back")) || result.failures.length) failures.push(`${name}: ${fit.conflicts.length} conflicts, ${JSON.stringify(fit.unbuilt)} unbuilt, failing ${keysOf(result.failures)}`);
      if (uncovered(fit, [host, aisle]).length) failures.push(`${name}: not drawn nor listed: ${JSON.stringify(uncovered(fit, [host, aisle]))}`);
      failures.push(...unchanged(fit, alone, ["w1"], boxPoints(f.at, [-38, 38], [-2.99, 2.99])).map((line) => `${name}: ${line}`));
      if (doubleCover(fit, "w1", "w2", boxPoints(f.at, [-15, 15], [-3, 8], 0.19))) failures.push(`${name}: drawn twice`);
      const outside = [];
      for (const [p, q] of line.slice(1).map((point, k) => [line[k], point])) for (const point of along(p, q, 0, Math.hypot(q[0] - p[0], q[1] - p[1]))) if (f.back(...point)[1] > 6) outside.push(point);
      const listed = (p) => fit.unbuilt.some((u) => Math.hypot(u.at[0] - p[0], u.at[1] - p[1]) < 2);
      if (outside.some((p) => fit.heightAt("w2", p) == null && !listed(p))) failures.push(`${name}: the aisle outside its host is not all built or listed`);
    }
  }
  assert.deepEqual(failures, []);
});

test("two streets of the same class crossing, whichever key comes first: the lower key owns the crossing, which is drawn once, with no seam and no failure", () => {
  const failures = [];
  for (const deg of [90, 60, 40]) {
    for (const limit of [0.05, 0.1]) {
      // Along each street, a change of grade of 0.08 four metres either side
      // of the other, and none across either: the same for both.
      const lineA = [[-40, 0], [0, 0], [40, 0]].map(([u, v]) => [u + 0.37, v - 0.21]);
      const b = polar(deg, 40);
      const lineB = [[-b[0], -b[1]], [0, 0], b].map(([u, v]) => [u + 0.37, v - 0.21]);
      const across = (p, line) => {
        const [a, c] = [line[0], line[2]];
        const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
        return ((p[0] - a[0]) * (c[1] - a[1]) - (p[1] - a[1]) * (c[0] - a[0])) / length;
      };
      const ground = (x, y) => 10 + 0.08 * Math.max(0, Math.abs(across([x, y], lineA)) - 4) + 0.08 * Math.max(0, Math.abs(across([x, y], lineB)) - 4);
      const s = settings(1, { grade_change: limit });
      const label = `${deg}°, limit ${limit}`;
      const results = [["w1", "w2"], ["w2", "w1"]].map(([ka, kb]) => fitWays([way(ka, "residential", 6, lineA), way(kb, "residential", 6, lineB)], ground, s));
      for (const fit of results) {
        const result = measureRibbon(fit.mesh(), s.limits, SURVEY);
        if (fit.conflicts.length || fit.unbuilt.length || result.failures.length) failures.push(`${label}: ${fit.conflicts.length} conflicts, ${fit.unbuilt.length} unbuilt, failing ${keysOf(result.failures)}`);
        const near = boxPoints((u, v) => [u, v], [-8, 8], [-8, 8], 0.23);
        if (doubleCover(fit, "w1", "w2", near)) failures.push(`${label}: the crossing is drawn twice`);
        for (const [p, q] of [[lineA[0], lineA[2]], [lineB[0], lineB[2]]]) {
          for (const d of [-2.99, 0, 2.99]) {
            const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
            const n = [(-(q[1] - p[1]) / length) * d, ((q[0] - p[0]) / length) * d];
            const { step, gaps } = walk(fit, lerp([p[0] + n[0], p[1] + n[1]], [q[0] + n[0], q[1] + n[1]], 0.35), lerp([p[0] + n[0], p[1] + n[1]], [q[0] + n[0], q[1] + n[1]], 0.65));
            if (step > 0.001 || gaps) failures.push(`${label}: walking ${d} m off a centre line, a step of ${step.toFixed(4)} m, ${gaps} gaps`);
          }
        }
      }
      for (const fit of results) if (fit.junctions.length !== 1 || fit.junctions[0].kind !== "key" || fit.junctions[0].ways.join() !== "w1,w2") failures.push(`${label}: ${JSON.stringify(fit.junctions)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("stations are never closer than the minimum spacing along any line of a ribbon, where a way meets another at any angle", () => {
  const failures = [];
  for (const deg of [90, 50, 17, 8]) {
    for (const gridM of [0.5, 1, 2]) {
      const f = frame(13);
      const ground = f.ground((u, v) => 10 + 0.03 * u + 0.02 * v);
      const end = polar(deg, 20);
      const fit = fitPlace([way("w1", "residential", 6, [f.at(-40, 0), f.at(0, 0), f.at(40, 0)]), way("w2", "service", 3, [f.at(-end[0], -end[1]), f.at(0, 0), f.at(...end)])], ground, settings(gridM));
      const under = stepUnder(fit.mesh(), minimumSpacing(gridM));
      if (under) failures.push(`${deg}°, grid ${gridM}: points ${under.step.toFixed(4)} m apart at ${under.side}, under ${under.floor} m`);
    }
  }
  assert.deepEqual(failures, []);
});

test("a way meeting its host at 10–80°, on ground that passes: square end, no seam, nothing drawn twice, the host bit for bit as without it, the way on its ground, and the fit and the check agree", () => {
  const failures = [];
  let index = 0;
  for (const deg of sweep([10, 25, 45, 80], [0, 2])) {
    for (const [cls, width] of [["residential", 6], ["service", 3]]) {
      const gridM = [0.5, 1, 2][index++ % 3];
      const f = frame(-31);
      // A tertiary falling 2 % across; beyond its edges the ground falls
      // 1 % or 3 %, so a way leaving it changes grade by at most 0.01.
      const ground = f.ground((u, v) => 10 + 0.03 * u - 0.02 * v - 0.01 * Math.max(0, Math.abs(v) - 4) * Math.sign(v));
      const end = polar(deg, 40);
      const host = way("w1", "tertiary", 8, [f.at(-70, 0), f.at(0, 0), f.at(70, 0)]);
      const lower = way("w2", cls, width, [f.at(0, 0), f.at(...end)]);
      const s = settings(gridM);
      const fit = fitWays([host, lower], ground, s);
      const alone = fitWays([host], ground, s);
      const result = check(fit);
      const label = `${cls} at ${deg}°, grid ${gridM}`;
      const differ = disagreement(fit, result);
      if (differ || fit.conflicts.length || result.failures.length) failures.push(`${label}: ${differ ?? ""} ${fit.conflicts.length} conflicts, failing ${keysOf(result.failures)}`);
      failures.push(...unchanged(fit, alone, ["w1"], boxPoints(f.at, [-60, 60], [-3.99, 3.99], 0.53)).map((line) => `${label}: ${line}`));
      const near = boxPoints(f.at, [-5, 45], [-4, 12], 0.29);
      if (doubleCover(fit, "w1", "w2", near)) failures.push(`${label}: drawn twice`);
      const moved = Math.max(0, ...near.map((p) => fit.heightAt("w2", p)).flatMap((h, i) => (h == null ? [] : [Math.abs(h - ground(...near[i]))])));
      if (moved > 0.001) failures.push(`${label}: the way moved ${moved.toFixed(4)} m on ground that passes`);
      const along = polar(deg, 1);
      for (const d of [-0.49 * width, 0, 0.49 * width]) {
        const offset = [-d * along[1], d * along[0]];
        const { step, gaps } = walk(fit, f.at(offset[0], offset[1]), f.at(30 * along[0] + offset[0], 30 * along[1] + offset[1]));
        if (step > 0.001 || gaps) failures.push(`${label}: along the way ${d.toFixed(2)} m off its centre, a step of ${step.toFixed(4)} m, ${gaps} gaps`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("three streets of one class, 6, 8 or 10 m wide, each ending on the next (an ownership cycle), on rolling ground: each drawn whole, each junction drawn once with no seam or crack, and the fit and the check agree", () => {
  const failures = [];
  const cases = [0.5, 1, 2].flatMap((gridM) => [6, 8, 10].map((width) => [gridM, width]));
  for (const [gridM, width] of sweep(cases, [0, 4, 8])) {
    // A triangle of nodes; each street starts at one node and runs on
    // through the next.
    const nodes = [[0.3, -0.2], [30.3, -0.2], [15.3, 25.8]];
    const ways = nodes.map((a, i) => {
      const b = nodes[(i + 1) % 3];
      const beyond = [b[0] + (b[0] - a[0]) * 0.8, b[1] + (b[1] - a[1]) * 0.8];
      return way(`w${i + 1}`, "residential", width, [a, b, beyond]);
    });
    const ground = (x, y) => 10 + 0.02 * x + 0.01 * y + 0.1 * Math.sin(x / 11) * Math.cos(y / 9);
    const label = `grid ${gridM}, width ${width}`;
    const { fit, faults } = junctionFaults(label, ways, ground, settings(gridM));
    failures.push(...faults);
    if (!fit) continue;
    // Up to 529ab57 w3's own ground cracked 0.2–1.0 mm wide by its first
    // node, where w1's end corner lies within THINNEST_M of w3's middle
    // line, and w3's first segment was listed.
    if (fit.unbuilt.length) failures.push(`${label}: ${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
    for (let i = 0; i < 3; i += 1) {
      const [a, b] = [ways[i].source_key, ways[(i + 2) % 3].source_key];
      const n = nodes[i];
      const near = boxPoints((u, v) => [n[0] + u, n[1] + v], [-8, 8], [-8, 8], 0.23);
      if (doubleCover(fit, a, b, near)) failures.push(`${label}: ${a} and ${b} both drawn at node ${i}`);
      for (const [dx, dy] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]]) {
        for (const off of [-2, 0, 2]) {
          const { step } = walk(fit, [n[0] - 9 * dx - off * dy, n[1] - 9 * dy + off * dx], [n[0] + 9 * dx - off * dy, n[1] + 9 * dy + off * dx]);
          if (step > 0.001) failures.push(`${label}: across node ${i} (${dx}, ${dy}, ${off}), a step of ${step.toFixed(4)} m`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("two streets of one class, each of two ways, each ending on the other's middle: the cycle is cut at a joint, so each street owns the ground where the other ends on it, with no seam, and the fit and the check agree", () => {
  const failures = [];
  for (const gridM of [0.5, 1, 2]) {
    // Street A runs east through (10, 0) and ends at (40, 0); street B runs
    // north through (40, 0) and turns back west and south to end at (10, 0).
    const ways = [
      way("w1", "residential", 6, [[-30, 0], [10, 0], [20, 0]]),
      way("w2", "residential", 6, [[20, 0], [40, 0]]),
      way("w3", "residential", 6, [[40, -30], [40, 0], [40, 30]]),
      way("w4", "residential", 6, [[40, 30], [10, 30], [10, 0]]),
    ];
    const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
    const fit = fitWays(ways, ground, settings(gridM));
    const result = check(fit);
    const differ = disagreement(fit, result);
    if (differ || fit.conflicts.length || result.failures.length) failures.push(`grid ${gridM}: ${differ ?? ""} ${fit.conflicts.length} conflicts, failing ${keysOf(result.failures)}`);
    // Across each street where the other ends on it, the street itself.
    for (const [owner, points] of [[["w1", "w2"], [[10, -2.9], [10, 0], [10, 2.9], [8, 2.9], [12, 2.9]]], [["w3", "w4"], [[37.1, 0], [40, 0], [42.9, 0], [37.1, 2], [37.1, -2]]]]) {
      for (const p of points) if (!owner.some((key) => fit.heightAt(key, p) != null && fit.heightAt(key, p) === fit.surfaceAt(p))) failures.push(`grid ${gridM}: ${p} is not ${owner.join(" or ")}'s`);
    }
    for (const [a, b] of [[[-10, -2.9], [35, -2.9]], [[-10, 2.9], [35, 2.9]], [[42.9, -20], [42.9, 25]], [[37.1, -20], [37.1, 25]]]) {
      const { step } = walk(fit, a, b);
      if (step > 0.001) failures.push(`grid ${gridM}: from ${a} to ${b}, a step of ${step.toFixed(4)} m`);
    }
  }
  assert.deepEqual(failures, []);
});

test("a cycle cut at a joint (street B's two ways meet 0.005° to 1° off straight, or at 80–95° with widths 10 and 6 m): both pieces end on the corner a joined run draws there, so no crack or sliver opens between them", () => {
  const failures = [];
  // [interior angle at the joint, the two ways' widths, grid]: nearly
  // straight, and turning with the wider way first or second.
  const turning = [80, 85, 90, 95].flatMap((deg) => [[10, 6], [8, 6], [6, 10]].flatMap((widths) => [0.5, 1, 2].map((gridM) => [deg, widths, gridM])));
  const cases = [...[0.005, 0.014, 0.1, 1].map((deg) => [180 - deg, [6, 6], 1]), ...sweep(turning, [0, 15, 19, 21, 28])];
  for (const [deg, [w3, w4], gridM] of cases) {
    // As above, but street B's second way leaves the joint at (40, 30) at
    // the angle and turns back to end at (10, 0).
    const out = [-Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];
    const turn = [40 + 22 * out[0], 30 + 22 * out[1]];
    const ways = [
      way("w1", "residential", 6, [[-30, 0], [10, 0], [20, 0]]),
      way("w2", "residential", 6, [[20, 0], [40, 0]]),
      way("w3", "residential", w3, [[40, -30], [40, 0], [40, 30]]),
      way("w4", "residential", w4, [[40, 30], turn, ...(turn[1] > 20 ? [[10, turn[1]]] : []), [10, 0]]),
    ];
    const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
    const label = `${deg}°, widths ${w3}/${w4}, grid ${gridM}`;
    const { fit, faults } = junctionFaults(label, ...clear(ways, ground), settings(gridM));
    failures.push(...faults);
    if (fit && !fit.junctions.some((j) => j.ways.join() === "w3,w4" && j.kind === "key")) failures.push(`${label}: the joint is not cut`);
  }
  assert.deepEqual(failures, []);
});

// Ground that cannot be drawn cleanly (docs/GRADING.md, Ground that cannot
// be drawn): the fixtures in which review found it, a street B of two ways
// w3 and w4 turning at (40, 30) by the interior angle `deg`, as above
// ("cut": ending on w1, the cycle cut at the joint) or alone ("joined"),
// and a 10 m way ending on a 6 m host at 40–50°. Each builds; the way at
// fault is listed in `unbuilt` with the reason; w1 and w2 are drawn and
// not listed, every way drawn but where it is listed; and what is drawn
// holds every junction check.
function streetB(deg, w3, w4, mode) {
  const out = [-Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180)];
  const turn = [40 + 22 * out[0], 30 + 22 * out[1]];
  const B = [way("w3", "residential", w3, [[40, -30], [40, 0], [40, 30]])];
  if (mode === "joined") return [...B, way("w4", "residential", w4, [[40, 30], turn, [turn[0] + 20 * out[0], turn[1] + 20 * out[1]]])];
  return [way("w1", "residential", 6, [[-30, 0], [10, 0], [20, 0]]), way("w2", "residential", 6, [[20, 0], [40, 0]]), ...B, way("w4", "residential", w4, [[40, 30], turn, ...(turn[1] > 20 ? [[10, turn[1]]] : []), [10, 0]])];
}
// The 10 m way from (10, 0) out to 47.6 m · (cos, sin) of about 40° or 50°
// (39.66°, 50.34°).
const tail = (deg) => [way("w1", "residential", 6, [[-30, 0], [10, 0], [40, 0]]), way("w4", "residential", 10, [deg === 40 ? [57.58, 39.45] : [49.45, 47.58], [10, 0]])];
function listedAtFault(cases, reason, whole = ["w1", "w2"]) {
  const failures = [];
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  for (const [label, ways, gridM, key] of cases) {
    const { fit, faults } = junctionFaults(label, ...clear(ways, ground), settings(gridM));
    failures.push(...faults);
    if (!fit) continue;
    if (!fit.unbuilt.some((u) => u.source_key === key && u.reason === reason)) failures.push(`${label}: ${key} is not listed as "${reason}" (${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ") || "nothing listed"})`);
    const drawn = new Set(fit.mesh().triangleWay);
    for (const { source_key } of ways) {
      const listed = fit.unbuilt.some((u) => u.source_key === source_key);
      if (whole.includes(source_key) && listed) failures.push(`${label}: ${source_key} is listed`);
      if (!listed && !drawn.has(source_key)) failures.push(`${label}: ${source_key} is not drawn`);
    }
  }
  return failures;
}

test("a corner of ways of different widths (10 and 6 m) whose ribbon draws a triangle thinner than the shipped millimetre allows, at 126.87–126.91°, 143.14° and 161.08°: listed, never a stopped build", () => {
  const cases = [[126.87, "joined"], [126.89, "cut"], [126.91, "joined"], [143.14, "joined"], [161.08, "joined"], [161.08, "cut"]].map(([deg, mode]) => [`${mode} ${deg}°, widths 10/6, grid 0.5`, streetB(deg, 10, 6, mode), 0.5, "w3"]);
  assert.deepEqual(listedAtFault(sweep(cases, [0, 4]), "a triangle of its ground is too thin to draw"), []);
});

test("a step of a line under its floor (at a corner of 20° with widths 10/6 or 8/6; a 10 m way ending on a 6 m host at 50°): listed, never shipped", () => {
  const cases = [
    ["joined 20°, widths 10/6, grid 1", streetB(20, 10, 6, "joined"), 1, "w3"],
    ["joined 20°, widths 8/6, grid 0.5", streetB(20, 8, 6, "joined"), 0.5, "w3"],
    ["cut 50°, widths 6/10, grid 1", streetB(50, 6, 10, "cut"), 1, "w4"],
    ...[0.5, 1, 2].map((gridM) => [`10 m ending on 6 m at 50°, grid ${gridM}`, tail(50), gridM, "w4"]),
  ];
  assert.deepEqual(listedAtFault(sweep(cases, [0, 4]), "a step of its ground is under the minimum"), []);
});

test("a crack where a cut joint of widths 6/10 turns by 126.89–161.08°, or where a 10 m way ends on a 6 m host at 40°: listed, never shipped", () => {
  const within = [126.89, 126.91, 143.14, 161.08].map((deg) => [`cut ${deg}°, widths 6/10, grid 0.5`, streetB(deg, 6, 10, "cut"), 0.5, "w4"]);
  assert.deepEqual(listedAtFault(sweep(within, [1, 3]), "leaves a crack in its ground"), []);
  const host = [["cut 40°, widths 6/10, grid 0.5", streetB(40, 6, 10, "cut"), 0.5, "w4"], ["10 m ending on 6 m at 40°, grid 0.5", tail(40), 0.5, "w4"]];
  assert.deepEqual(listedAtFault(host, "leaves a crack in its ground"), []);
});

// A secondary 8 m wide ending at 29.05° on a 3.5 m residential that runs
// on through its end (grid 0.5): the residential's edge meets the
// secondary's end within millimetres of its corner, and is drawn to that
// corner (way-clip.mjs, onHostEdge), so its line there lies further from
// its drawn ground than the outline's reach.
const ending = (x0) => [way("w1", "residential", 3.5, [[-50.3, 0.2], [50.3, 0.2]]), way("w2", "secondary", 8, [[x0, 0.2], [x0 + 40 * Math.cos((29.05 * Math.PI) / 180), 0.2 + 40 * Math.sin((29.05 * Math.PI) / 180)]])];

test("ground the fit finds it cannot fit (a 3.5 m way cut from a 12 m one at 9.23°, its corner drawn beyond its mapped width where no survey is read; a line of a 3.5 m way off its drawn ground where a secondary ends on it at 29.05°): listed, never a stopped build", () => {
  // Up to 529ab57 each stopped the build: "a free point of the way fit
  // ... lies on no sampled triangle", "a travel line of a way's ribbon ...
  // lies on nothing drawn".
  const unread = [0.5, 1, 2].map((gridM) => [`cut 9.23°, widths 12/3.5, grid ${gridM}`, streetB(9.23, 12, 3.5, "cut"), gridM, "w4"]);
  assert.deepEqual(listedAtFault(sweep(unread, [1]), "a point of its ground lies where no survey is read"), []);
  const off = [0, 0.1].map((x0) => [`a secondary ending at 29.05° from ${x0}, grid 0.5`, ending(x0), 0.5, "w1"]);
  assert.deepEqual(listedAtFault(sweep(off, [0]), "a line of its ground lies on nothing drawn", ["w2"]), []);
});

test("a fault in one cell leaves out a stretch of a few cells around it, not the segments it lies on: a 10 m way ending on a 6 m host at 40° or 50°, a cut joint at 40°", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  // [label, ways, grid, the way at fault, at most this much of it listed]
  // (up to 529ab57, all of it: 61.8, 61.8, 20.6 and 100.6 m).
  const cases = [
    ["10 m ending on 6 m at 40°, grid 0.5", tail(40), 0.5, "w4", 2],
    ...[0.5, 1, 2].map((gridM) => [`10 m ending on 6 m at 50°, grid ${gridM}`, tail(50), gridM, "w4", 2]),
    ["cut 40°, widths 6/10, grid 0.5", streetB(40, 6, 10, "cut"), 0.5, "w4", 2],
  ];
  const failures = [];
  for (const [label, ways, gridM, key, most] of sweep(cases, [0, 2, 4])) {
    const { fit, faults } = junctionFaults(label, ways, ground, settings(gridM));
    failures.push(...faults);
    if (!fit) continue;
    const length = fit.unbuilt.filter((u) => u.source_key === key).reduce((sum, u) => sum + u.to_m - u.from_m, 0);
    if (!(length > 0 && length <= most)) failures.push(`${label}: ${length.toFixed(1)} m of ${key} listed`);
    const others = fit.unbuilt.filter((u) => u.source_key !== key);
    if (others.length) failures.push(`${label}: ${others.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});

test("a 13.5 m way leaving an 11 m one at 7.94°, its end within the minimum step of the host's edge: the stretch of its end left undrawn is listed with that reason (up to 529ab57, found only as left uncovered once the place was drawn)", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  const d = [Math.cos((7.94 * Math.PI) / 180), Math.sin((7.94 * Math.PI) / 180)];
  const ways = [way("w1", "secondary", 11, [[-50.3, 0.2], [0.1, 0.2], [50.3, 0.2]]), way("w2", "secondary", 13.5, [[0.1, 0.2], [0.1 + 40 * d[0], 0.2 + 40 * d[1]]])];
  const cases = [0.5, 1, 2].map((gridM) => [`grid ${gridM}`, ways, gridM, "w2"]);
  assert.deepEqual(listedAtFault(sweep(cases, [1]), "ends within the minimum step of a host's edge", ["w1"]), []);
});

test("a cut joint of widths 6/14 at 120° and 130°: drawn whole, nothing listed, every junction check held", () => {
  const failures = [];
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  for (const [deg, gridM] of sweep([120, 130].flatMap((deg) => [0.5, 1, 2].map((gridM) => [deg, gridM])), [1, 4])) {
    const label = `${deg}°, widths 6/14, grid ${gridM}`;
    const { fit, faults } = junctionFaults(label, ...clear(streetB(deg, 6, 14, "cut"), ground), settings(gridM));
    failures.push(...faults);
    if (fit && fit.unbuilt.length) failures.push(`${label}: ${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
    if (fit && !fit.junctions.some((j) => j.ways.join() === "w3,w4" && j.kind === "key")) failures.push(`${label}: the joint is not cut`);
  }
  assert.deepEqual(failures, []);
});

// ---------------------------------------------------------------------------
// Coverage, mouths and held roads (docs/GRADING.md, Ways that share ground).

// What every junction fixture must hold: every point of every way's centre
// line drawn or listed as unbuilt; no triangle as thin as THINNEST_M, with
// no exception; the fit and the check agree, and the check fails nothing
// the fit does not report, on the fitted heights, on them rounded to the
// millimetres the place ships, and on the whole mesh so rounded (plan and
// heights: no triangle flattened or flipped, nothing thrown); no step of a
// drawn line under the minimum spacing (a lane's under half of it); the
// triangles of each run and its hosts conform; no ground drawn by two
// ways that share ground or a node beyond a sliver (way-helpers,
// drawnTwice; two ways whose ribbons overlap with neither, such as a lower
// way ending on its host by the host's mouth on a third, are left to the
// check's `overlap`, and a lower way drawn over its host's fold is a known
// fault not yet closed: Known limits); and no crack (way-helpers,
// cracks): just outside every edge of the drawn mesh, no ground left
// uncovered with drawn ground again within 5 mm. The steps and the cracks
// are read again on the whole mesh rounded to millimetres, the mesh that
// ships (the fit's own last reading of it stops the build on a fault).
function junctionFaults(label, ways, ground, s) {
  let fit;
  try {
    fit = fitPlace(ways, ground, s);
  } catch (error) {
    return { faults: [`${label}: the build stopped: ${error.message.slice(0, 160)}`] };
  }
  const faults = [];
  const result = measureRibbon(fit.mesh(), s.limits, SURVEY);
  for (const gap of uncovered(fit, ways)) faults.push(`${label}: ${gap.key} not drawn nor listed from ${gap.from_m.toFixed(2)} to ${gap.to_m.toFixed(2)} m at ${gap.at.map((v) => v.toFixed(1))}`);
  const thin = thinnest(fit, ways.map((w) => w.source_key));
  if (!(thin.value > THINNEST_M)) faults.push(`${label}: a triangle of ${thin.way} ${thin.value} m thick at ${thin.at.map((v) => v.toFixed(1))}`);
  const differ = disagreement(fit, result);
  if (differ) faults.push(`${label}: ${differ}`);
  const unreported = atFault(result.failures, fit.conflicts);
  if (unreported.length) faults.push(`${label}: the check fails ${keysOf(unreported)} unreported`);
  const shipped = atFault(measureRibbon(rounded(fit.mesh(), QUANTUM_M), s.limits, SURVEY).failures, fit.conflicts);
  if (shipped.length) faults.push(`${label}: rounded to millimetres the check fails ${keysOf(shipped)} unreported (${shipped[0].measure} ${shipped[0].value})`);
  const whole = quantised(fit.mesh(), QUANTUM_M);
  if (whole.degenerate) faults.push(`${label}: rounded to millimetres, ${whole.degenerate} triangles flatten or flip`);
  try {
    const failing = atFault(measureRibbon(whole.mesh, s.limits, SURVEY).failures, fit.conflicts);
    if (failing.length) faults.push(`${label}: the whole mesh rounded to millimetres fails ${keysOf(failing)} unreported (${failing[0].measure} ${failing[0].value})`);
  } catch (error) {
    faults.push(`${label}: the check on the whole mesh rounded to millimetres threw: ${error.message}`);
  }
  for (const fault of nonConforming(fit.mesh()).slice(0, 3)) faults.push(`${label}: ${fault}`);
  for (const twice of drawnTwice(fit.mesh()).filter(({ ways: pair, fold }) => !fold && meetHere(fit, ways, pair))) faults.push(`${label}: ${twice.area_m2.toFixed(3)} m² drawn twice, by ${twice.ways.join(" and ")}, at ${twice.at.map((v) => v.toFixed(2))}`);
  for (const [name, mesh, slack] of [["", fit.mesh(), 1e-9], [" rounded to millimetres", whole.mesh, THINNEST_M]]) {
    for (const crack of cracks(mesh, ways, undefined, slack).slice(0, 3)) faults.push(`${label}:${name} a crack ${(crack.gap_m * 1000).toFixed(3)} mm wide between ${crack.way} and ${crack.other} at ${crack.at.map((v) => v.toFixed(2))}`);
    if (mesh.lines) {
      const under = stepUnder(mesh, minimumSpacing(s.gridM), slack);
      if (under) faults.push(`${label}:${name} a step of ${under.step.toFixed(4)} m at ${under.side}, under ${under.floor} m`);
    } else faults.push(`${label}: the mesh does not name its lines`);
  }
  return { fit, result, faults };
}

// Whether two ways (keys) share ground (fit.junctions) or a node of their
// lines.
function meetHere(fit, ways, [a, b]) {
  if (fit.junctions.some((j) => j.ways.includes(a) && j.ways.includes(b))) return true;
  const [A, B] = [a, b].map((key) => ways.find((w) => w.source_key === key).line);
  return A.some((p) => B.some((q) => p[0] === q[0] && p[1] === q[1]));
}

const ROLLING = (x, y) => 5 + 0.03 * x + 0.3 * Math.sin(x / 23) * Math.cos(y / 31);

test("a road leaving another at a shallow angle (3–10°): every point of its centre line drawn or listed, no needle at its mouth, the fit and the check agree", () => {
  const failures = [];
  let index = 0;
  for (const fr of sweep([17, 40], [0])) {
    for (const deg of sweep([3, 5, 7, 10], [0, 2])) {
      for (const [hc, lc, hw, lw] of [["residential", "residential", 6, 6], ["tertiary", "residential", 8, 6], ["residential", "service", 6, 3]]) {
        const f = frame(fr);
        const gridM = [0.5, 1, 2][index++ % 3];
        const len = [40, 60, 100][index % 3];
        const ways = [way("w1", hc, hw, [f.at(-60, 0), f.at(0, 0), f.at(120, 0)]), way("w2", lc, lw, [f.at(0, 0), f.at(...polar(deg, len))])];
        failures.push(...junctionFaults(`${lc} off ${hc} at ${deg}°, ${len} m, frame ${fr}°, grid ${gridM}`, ways, ROLLING, settings(gridM)).faults);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("roundabouts: arms ending on a ring of 24 or 48 segments, the ring one way or four, of a higher class or the same: every centre line drawn or listed, no needle, the fit and the check agree", () => {
  const failures = [];
  const f = frame(17);
  for (const R of sweep([12, 15, 20], [0])) {
    for (const n of [24, 48]) {
      for (const [ringClass, split] of [["tertiary", false], ["tertiary", true], ["residential", false]]) {
        const ring = Array.from({ length: n + 1 }, (_, k) => f.at(...polar((360 * k) / n, R)));
        ring[n] = ring[0];
        const rings = split ? [0, 1, 2, 3].map((q) => way(`r${q}`, ringClass, 8, ring.slice((q * n) / 4, ((q + 1) * n) / 4 + 1))) : [way("r0", ringClass, 8, ring)];
        const arms = [0, 90, 180, 270].map((d, i) => way(`a${i}`, "residential", 7, [ring[(d / 360) * n], f.at(...polar(d, 70))]));
        arms.push(way("a4", "residential", 7, [f.at(...polar(37, R + 4)), f.at(...polar(37, 70))]));
        failures.push(...junctionFaults(`R ${R}, ${n} segments, ${ringClass}${split ? " in four ways" : ""}`, [...rings, ...arms], ROLLING, settings(1)).faults);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("a turning loop tighter than its width (two ways of one class, 6 m wide round a 5 m loop, as the trial place has): drawn where its ribbon can be, the corners it cuts listed, every centre line point drawn or listed", () => {
  const failures = [];
  for (const deg of [0, 41]) {
    const f = frame(deg, [-120.37, 280.21]);
    const at = (x, y) => f.at(x + 120, y - 280);
    const ways = [
      way("l1", "residential", 6, [at(125.58, -275.32), at(120.72, -278.03), at(119.36, -282.12), at(123.83, -283.46), at(128.56, -281.16)]),
      way("l2", "residential", 6, [at(128.56, -281.16), at(132.56, -275.33), at(125.58, -275.32)]),
      way("a", "residential", 6, [at(119.36, -282.12), at(94.2, -295.34)]),
      way("b", "residential", 6, [at(185.76, -247.09), at(132.56, -275.33)]),
    ];
    const { fit, faults } = junctionFaults(`loop at ${deg}°`, ways, ROLLING, settings(1));
    failures.push(...faults);
    if (fit && !fit.unbuilt.some((u) => u.reason === "turns tighter than its width")) failures.push(`loop at ${deg}°: the corners it cuts are not listed`);
  }
  assert.deepEqual(failures, []);
});

test("same-class nodes of three, four and five ways at even and skewed angles, and a dual carriageway with a road across it: every centre line drawn or listed, no needle, no seam, the fit and the check agree", () => {
  const failures = [];
  const f = frame(17);
  const arms = (degs) => degs.map((d, i) => way(`w${i + 1}`, "residential", 7, [f.at(0, 0), f.at(...polar(d, 60))]));
  for (const degs of sweep([[0, 120, 240], [0, 100, 200], [0, 90, 180, 270], [0, 70, 180, 250], [0, 72, 144, 216, 288]], [1, 3, 4])) {
    for (const gridM of sweep([0.5, 1, 2], [1])) {
      const ways = arms(degs);
      const label = `arms at ${degs.join(", ")}°, grid ${gridM}`;
      const { fit, faults } = junctionFaults(label, ways, ROLLING, settings(gridM));
      failures.push(...faults);
      if (!fit) continue;
      for (const d of degs) {
        const { step, gaps } = walk(fit, f.at(...polar(d, 30)), f.at(...polar(d + 180, 30)));
        if (step > 0.001 || gaps) failures.push(`${label}: across the node from ${d}°, a step of ${step.toFixed(4)} m, ${gaps} gaps`);
      }
    }
  }
  // Two one-way carriageways 8 m apart joining into one road at each end,
  // a median raised 0.15 m between them, and a residential road across.
  const dual = (x, y) => {
    const [u, v] = f.back(x, y);
    return ROLLING(x, y) + (Math.abs(v) < 1 && Math.abs(u) < 50 ? 0.15 : 0);
  };
  const ways = [
    way("n", "secondary", 6, [f.at(-90, 0), f.at(-60, 0), f.at(-40, 4), f.at(40, 4), f.at(60, 0)]),
    way("s", "secondary", 6, [f.at(60, 0), f.at(40, -4), f.at(-40, -4), f.at(-60, 0)]),
    way("e", "secondary", 7, [f.at(60, 0), f.at(100, 0)]),
    way("x", "residential", 6, [f.at(5, -40), f.at(5, -4), f.at(5, 4), f.at(5, 40)]),
  ];
  for (const gridM of sweep([0.5, 1, 2], [1])) failures.push(...junctionFaults(`dual carriageway, grid ${gridM}`, ways, dual, settings(gridM)).faults);
  assert.deepEqual(failures, []);
});

// The most height a road held level at both ends can gain between its
// hosts' edges, along a line through `s` (each point's place along it, the
// first and last on the hosts' edges, level beyond them): an independent
// linear programme on its heights, the change of grade over every chord b
// from `least` to `base` within limit(b), read at every corner where it can
// be largest (s the middle of two points, or a point and b its distance
// from another, `least` or `base`, or a point ± least or ± base), solved by
// the simplex method with Bland's rule from the origin.
function mostGain(s, limit, least, base) {
  const n = s.length;
  // Heights h_j = p_j − m_j at points 1 … n − 1 (h_0 = 0); h beyond the
  // ends level.
  const columns = 2 * (n - 1);
  const heightOf = (x) => {
    const a = new Array(n).fill(0);
    if (x <= s[0]) return a;
    if (x >= s[n - 1]) {
      a[n - 1] = 1;
      return a;
    }
    let i = 0;
    while (s[i + 1] < x) i += 1;
    const t = (x - s[i]) / (s[i + 1] - s[i]);
    a[i] += 1 - t;
    a[i + 1] += t;
    return a;
  };
  const corners = [];
  for (let i = 0; i < n; i += 1) {
    for (const b of [least, base]) corners.push([s[i], b], [s[i] - b, b], [s[i] + b, b]);
    for (let j = i + 1; j < n; j += 1) {
      const d = s[j] - s[i];
      if (d <= 2 * base && j > i + 1) corners.push([(s[i] + s[j]) / 2, d / 2]);
      if (d <= base) corners.push([s[i], d], [s[j], d]);
    }
  }
  const rows = [];
  for (const [x, b] of corners) {
    if (x < s[0] || x > s[n - 1] || b < least || b > base) continue;
    const [up, mid, down] = [heightOf(x + b), heightOf(x), heightOf(x - b)];
    const c = up.map((v, j) => (v - 2 * mid[j] + down[j]) / b);
    for (const sign of [1, -1]) {
      const a = new Array(columns).fill(0);
      for (let j = 1; j < n; j += 1) [a[2 * (j - 1)], a[2 * (j - 1) + 1]] = [sign * c[j], -sign * c[j]];
      rows.push({ a, b: limit(b) });
    }
  }
  const gain = Array.from({ length: n - 1 }, (_, j) => (j === n - 2 ? 1 : 0));
  // Tableau: maximise Σ gain_j (p_j − m_j).
  const m = rows.length;
  const T = rows.map((row, r) => [...row.a, ...Array.from({ length: m }, (_, k) => (k === r ? 1 : 0)), row.b]);
  const cost = [...Array.from({ length: columns }, (_, c) => (c % 2 ? gain[c >> 1] : -gain[c >> 1])), ...new Array(m + 1).fill(0)];
  const basis = Array.from({ length: m }, (_, r) => columns + r);
  for (;;) {
    const enter = cost.findIndex((v, c) => c < columns + m && v < -1e-12);
    if (enter < 0) break;
    let leave = -1;
    for (let r = 0; r < m; r += 1) {
      if (T[r][enter] <= 1e-12) continue;
      // (A right side the arithmetic has left a hair below zero is zero.)
      const ratio = Math.max(0, T[r].at(-1)) / T[r][enter];
      const best = leave < 0 ? Infinity : Math.max(0, T[leave].at(-1)) / T[leave][enter];
      if (ratio < best - 1e-15 || (Math.abs(ratio - best) <= 1e-15 && basis[r] < basis[leave])) leave = r;
    }
    const pivot = T[leave][enter];
    T[leave] = T[leave].map((v) => v / pivot);
    for (let r = 0; r < m; r += 1) if (r !== leave && T[r][enter] !== 0) T[r] = T[r].map((v, c) => v - T[r][enter] * T[leave][c]);
    const factor = cost[enter];
    for (let c = 0; c < cost.length; c += 1) cost[c] -= factor * T[leave][c];
    basis[leave] = enter;
  }
  return cost.at(-1);
}

test("a road held between two level roads: feasible, fitted and passing; infeasible, drawn with the least slack and reported with it and its hosts, exactly as an independent linear programme decides; the build never stops, the hosts never move", () => {
  const failures = [];
  const f = frame(11);
  for (const gap of sweep([4.5, 6, 9, 12], [0, 2])) {
    for (const dh of sweep(Array.from({ length: 19 }, (_, k) => 0.3 + 0.15 * k), [2, 4, 6, 8])) {
      for (const extra of gap === 9 ? [0, 1.45 - 1.35] : [0]) {
        const rise = dh + extra;
        const ground = (x, y) => {
          const t = Math.min(1, Math.max(0, (f.back(x, y)[1] - 4) / gap));
          return 5 + rise * t * t * (3 - 2 * t);
        };
        const ways = [way("a", "tertiary", 8, [f.at(-50, 0), f.at(50, 0)]), way("b", "tertiary", 8, [f.at(-50, 8 + gap), f.at(50, 8 + gap)]), way("x", "service", 4, [f.at(0.3, 0), f.at(0.3, 8 + gap)])];
        const label = `${gap} m between the roads' edges, ${rise.toFixed(2)} m between them`;
        const { fit, result, faults } = junctionFaults(label, ways, ground, settings(1));
        failures.push(...faults);
        if (!fit) continue;
        const alone = fitPlace(ways.slice(0, 2), ground, settings(1));
        failures.push(...unchanged(fit, alone, ["a", "b"], [...boxPoints(f.at, [-45, 45], [-3.99, 3.99], 0.7), ...boxPoints(f.at, [-45, 45], [4.01 + gap, 11.99 + gap], 0.7)]).map((line) => `${label}: ${line}`));
        const held = fit.mesh().lines?.find((line) => line.way === "x" && line.side === 0 && line.onHost[0] && line.onHost.at(-1));
        if (!held) {
          failures.push(`${label}: no line of the road held at both ends`);
          continue;
        }
        const along = [0];
        for (let i = 1; i < held.points.length; i += 1) along.push(along[i - 1] + Math.hypot(fit.mesh().x[held.points[i]] - fit.mesh().x[held.points[i - 1]], fit.mesh().y[held.points[i]] - fit.mesh().y[held.points[i - 1]]));
        // What the fit's limits (each less its margin) allow, and what the
        // check's allow: between the two the fit may report a conflict.
        const [least, base] = [DEFAULT_LIMITS.grade_change_least_m, DEFAULT_LIMITS.grade_change_base_m];
        const fitted = mostGain(along, (b) => gradeTarget(DEFAULT_LIMITS.grade_change, b), least, base);
        const most = mostGain(along, () => DEFAULT_LIMITS.grade_change, least, base);
        const reported = fit.conflicts.filter((c) => c.source_key === "x");
        if (rise < fitted - 0.001 && reported.length) failures.push(`${label}: reported though up to ${fitted.toFixed(3)} m is possible`);
        if (rise > most + 0.001) {
          if (!reported.length) failures.push(`${label}: not reported though at most ${most.toFixed(3)} m is possible`);
          for (const c of reported) if (!(c.slack > 0) || [...c.hosts].sort().join() !== "a,b") failures.push(`${label}: reported ${JSON.stringify(c)}`);
        }
        if (result.failures.some((x) => x.source_key && x.source_key !== "x")) failures.push(`${label}: the check fails a host`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test("a 4 m service road held between two level roads 4.5 m apart rising 2.35–2.5 m resolves in well under a second, as a conflict reported with its slack and both hosts", () => {
  const failures = [];
  const f = frame(11);
  const ways = [way("a", "tertiary", 8, [f.at(-50, 0), f.at(50, 0)]), way("b", "tertiary", 8, [f.at(-50, 12.5), f.at(50, 12.5)]), way("x", "service", 4, [f.at(0.3, 0), f.at(0.3, 12.5)])];
  const groundOf = (rise) => (x, y) => {
    const t = Math.min(1, Math.max(0, (f.back(x, y)[1] - 4) / 4.5));
    return 5 + rise * t * t * (3 - 2 * t);
  };
  // The time of a fit, the least of three (a busy machine slows a run, never speeds it).
  const timed = (ground) => {
    let [best, fit] = [Infinity, null];
    for (let k = 0; k < 3; k += 1) {
      const start = performance.now();
      fit = fitWays(ways, ground, settings(1));
      best = Math.min(best, performance.now() - start);
    }
    return { ms: best, fit };
  };
  // The same three roads on level ground (no conflict), timed the same way on
  // the same machine now: a conflict that takes the fit many times as long as
  // that, past a second, is the slowdown this guards against.
  const level = timed(groundOf(0)).ms;
  const budget = Math.max(1000, 10 * level);
  for (const rise of [2.35, 2.4, 2.45, 2.5]) {
    const { ms, fit } = timed(groundOf(rise));
    const reported = fit.conflicts.filter((c) => c.source_key === "x");
    if (!(ms < budget) || !reported.length || reported.some((c) => !(c.slack > 0) || c.hosts.join() !== "a,b")) failures.push(`${rise} m: ${ms.toFixed(0)} ms (budget ${budget.toFixed(0)} ms, the level fit ${level.toFixed(0)} ms), ${JSON.stringify(reported[0])}`);
  }
  assert.deepEqual(failures, []);
});

test("the benchmark's row-house place (16 streets on a 25 % hill, 700 m): fitted without stopping, every junction check held", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { writeRowHousePlace, rowHouseElevation } = await import("./bench/row-house-place.mjs");
  const { loadPlace } = await import("../pipeline/lib/place.mjs");
  const { readOsmFeatures } = await import("../pipeline/lib/osm.mjs");
  const { createProjection } = await import("../pipeline/lib/projection.mjs");
  const { pavementWays } = await import("../pipeline/lib/pavement-ways.mjs");
  const dir = mkdtempSync(join(tmpdir(), "row-house-"));
  try {
    const place = loadPlace(writeRowHousePlace(dir, { terrainGridM: 1, chunkSizeM: 128, sizeM: 700, blocks: 7 }).path);
    const { ways } = pavementWays([...readOsmFeatures(place.osm, createProjection(place.origin))]);
    assert.deepEqual(junctionFaults("the row-house place", ways, rowHouseElevation, settings(1)).faults, []);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

// Random junctions (after the review of 529ab57, whose sweep of this kind
// found two inputs that stopped the build): T and crossing junctions, a
// way ending on another's centre line between its nodes, corners, Y nodes
// of three ways, three-street ownership cycles and street B (cut or
// joined), at random angles, widths 3–14 m, classes and grids, turned and
// moved off the axes. None may stop the build or ship a fault in what is
// drawn; what cannot be drawn is listed. A seeded generator (mulberry32),
// so every run draws the same cases.
function randomJunctions(seed, count) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const classes = ["residential", "residential", "tertiary", "service", "secondary"];
  const width = () => Math.round((3 + random() * 11) * 2) / 2;
  const angle = () => Math.round((5 + random() * 170) * 100) / 100;
  return Array.from({ length: count }, (_, index) => {
    const kind = pick(["T", "end on the centre line", "corner", "crossing", "Y", "cycle", "street B"]);
    const f = frame(random() * 360, [random() * 5, random() * 5]);
    const gridM = pick([0.5, 1, 2]);
    const [c1, c2, c3] = [pick(classes), pick(classes), pick(classes)];
    const [a, b, w1, w2, w3] = [angle(), angle(), width(), width(), width()];
    const label = `random ${index} (seed ${seed}): ${kind}, angles ${a}°/${b}°, widths ${w1}/${w2}/${w3}, ${c1}/${c2}/${c3}, grid ${gridM}`;
    let ways;
    if (kind === "T") ways = [way("w1", c1, w1, [f.at(-50, 0), f.at(0, 0), f.at(50, 0)]), way("w2", c2, w2, [f.at(0, 0), f.at(...polar(a, 40))])];
    else if (kind === "end on the centre line") {
      const x = (random() - 0.5) * 30;
      ways = [way("w1", c1, w1, [f.at(-50, 0), f.at(50, 0)]), way("w2", c2, w2, [f.at(x + polar(a, 40)[0], polar(a, 40)[1]), f.at(x, 0)])];
    } else if (kind === "corner") ways = [way("w1", c1, w1, [f.at(-40, 0), f.at(0, 0)]), way("w2", c2, w2, [f.at(0, 0), f.at(...polar(180 - a, 40))])];
    else if (kind === "crossing") ways = [way("w1", c1, w1, [f.at(-50, 0), f.at(0, 0), f.at(50, 0)]), way("w2", c2, w2, [f.at(...polar(a + 180, 40)), f.at(0, 0), f.at(...polar(a, 40))])];
    else if (kind === "Y") ways = [way("w1", c1, w1, [f.at(-40, 0), f.at(0, 0)]), way("w2", c2, w2, [f.at(0, 0), f.at(...polar(a, 40))]), way("w3", c3, w3, [f.at(0, 0), f.at(...polar(-b, 40))])];
    else if (kind === "cycle") {
      const nodes = [[0, 0], [25 + random() * 20, 0], [10 + random() * 20, 20 + random() * 20]];
      ways = nodes.map((p, i) => {
        const q = nodes[(i + 1) % 3];
        return way(`w${i + 1}`, "residential", w1, [f.at(...p), f.at(...q), f.at(q[0] + (q[0] - p[0]) * 0.8, q[1] + (q[1] - p[1]) * 0.8)]);
      });
    } else ways = streetB(a, w1, w2, pick(["cut", "joined"])).map((w) => ({ ...w, line: w.line.map((p) => f.at(...p)) }));
    return [label, ways, gridM];
  });
}

test("random junctions (300 in the sweep): none stops the build, none ships a fault in what is drawn", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  const failures = [];
  // Case 163, a Y of a 3.5 m tertiary, a 7.5 m residential and a 3.5 m
  // service road at 142°/66°, left a point inside an edge of the
  // tertiary's up to this round (the service road, hosted by the
  // residential only, split their shared edge on the residential's side).
  for (const [label, ways, gridM] of sweep(randomJunctions(20261112, 300), [0, 1, 2, 163])) failures.push(...junctionFaults(label, ways, ground, settings(gridM)).faults);
  assert.deepEqual(failures, []);
});

// The three faults the independent check of 63299d9 found with fresh
// seeds (its probe's own generator: seed 501 #17, seed 506 #30), and the
// 4 m tertiary ending on an 11 m service road within about 0.06° of a
// right angle.

test("a 4 m tertiary ending on an 11 m service road at 89.93–90.07°: drawn whole, nothing listed (up to 63299d9, a station of the service road's centre line under 1.41 mm from the tertiary's end edge was left beside it, the sliver between them dropped, and 2–5 m of the service road listed as a crack)", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  // The service road's way from (−50.3, 0.2) to (50.3, 0.2); the tertiary
  // ending on its middle at `deg` (its ground is the higher class's).
  const mouth = (deg) => [way("w1", "service", 11, [[-50.3, 0.2], [50.3, 0.2]]), way("w2", "tertiary", 4, [[40 * Math.cos((deg * Math.PI) / 180), 0.2 + 40 * Math.sin((deg * Math.PI) / 180)], [0, 0.2]])];
  const cases = [89.93, 89.95, 89.97, 89.99, 90.01, 90.03, 90.05, 90.07].flatMap((deg) => [0.5, 1, 2].map((gridM) => [deg, gridM]));
  const failures = [];
  for (const [deg, gridM] of sweep(cases, [4, 19])) {
    const label = `${deg}°, grid ${gridM}`;
    const { fit, faults } = junctionFaults(label, mouth(deg), ground, settings(gridM));
    failures.push(...faults);
    if (fit?.unbuilt.length) failures.push(`${label}: ${fit.unbuilt.map((u) => `${u.source_key} ${u.from_m.toFixed(2)}–${u.to_m.toFixed(2)} m: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});

test("a Y at 86°/103°, widths 3.5/13/8.5 m, grid 0.5: no step of a drawn line under its floor (up to 63299d9, a lane's line ending on a host's corner it was snapped to was measured where it met the host's edge, 0.55 m away, and a drawn step of 0.089 m, under the lane's 0.125 m, went unseen)", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  const node = [1.9247525930404663, 4.27346408367157];
  const ways = [way("w1", "tertiary", 3.5, [[40.85292363816854, -4.924225793751576], node]), way("w2", "tertiary", 13, [node, [-9.946025335268075, -33.92450224147174]]), way("w3", "tertiary", 8.5, [node, [19.449352068508883, 40.2302216297075]])];
  const failures = [];
  for (const gridM of sweep([0.5, 1, 2], [0])) failures.push(...junctionFaults(`grid ${gridM}`, ways, ground, settings(gridM)).faults);
  assert.deepEqual(failures, []);
});

test("a three-street cycle at 55–65°, width 12.5 m, grid 0.5: the check reads every line of the mesh as it ships (up to 63299d9, an edge line running 1.39 mm outside a host's corner it was snapped to ran 1.57 mm outside once rounded to millimetres, and the check threw)", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  const nodes = [[2.2290243208408356, 4.523661732673645], [27.58230530845933, 15.671822693313745], [2.9549571922976696, 33.56815778766991]];
  const failures = [];
  for (const [width, gridM] of sweep([[12.5, 0.5], [12, 0.5], [13, 0.5], [12.5, 1]], [0])) {
    const ways = nodes.map((a, i) => {
      const b = nodes[(i + 1) % 3];
      return way(`w${i + 1}`, "residential", width, [a, b, [b[0] + (b[0] - a[0]) * 0.8, b[1] + (b[1] - a[1]) * 0.8]]);
    });
    const { fit, faults } = junctionFaults(`width ${width}, grid ${gridM}`, ways, ground, settings(gridM));
    failures.push(...faults);
    if (fit?.unbuilt.length) failures.push(`width ${width}, grid ${gridM}: ${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});

test("an 8 m tertiary ending on an 8 m service road at 89.92–89.96° and 90.04–90.08°, grid 0.5: the build goes on, the service road's stretch at the mouth listed (at most 5 m), nothing faulty shipped", () => {
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  const mouth = (deg) => [way("w1", "service", 8, [[-50.3, 0.2], [50.3, 0.2]]), way("w2", "tertiary", 8, [[40 * Math.cos((deg * Math.PI) / 180), 0.2 + 40 * Math.sin((deg * Math.PI) / 180)], [0, 0.2]])];
  const failures = [];
  for (const deg of sweep([89.92, 89.94, 89.96, 90.04, 90.06, 90.08], [0])) {
    const { fit, faults } = junctionFaults(`${deg}°`, ...clear(mouth(deg), ground), settings(0.5));
    failures.push(...faults);
    if (!fit) continue;
    const length = fit.unbuilt.reduce((sum, u) => sum + u.to_m - u.from_m, 0);
    if (fit.unbuilt.some((u) => u.source_key !== "w1") || length > 5) failures.push(`${deg}°: ${fit.unbuilt.map((u) => `${u.source_key} ${u.from_m.toFixed(2)}–${u.to_m.toFixed(2)} m: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});

// The independent check of 953005a's comb probe (seed 1, case 3), cut to
// the host and the one lower way that sets it off: fitting the lower way
// clips the host's triangles, and up to 953005a only the lower way's own
// lines were read after it, so the host's grade change, 0.1000028 against
// 0.1, was found only by the last reading of the whole place. About 9 s,
// so in the sweep tier.
test("a 12 m tertiary on steep wavy ground with an 8 m residential way ending on it, grid 2: each run's reading covers its host's lines, so the lower way's stretch at fault is listed and nothing faulty ships (up to 953005a, the host's grade change failed unreported in the place as shipped)", () => {
  const ground = (x, y) => 10 + 0.03181280493736267 * x + 2.5115054845809937 * Math.sin(x / 5) * Math.cos(y / 6);
  const ways = [
    way("h", "tertiary", 12, [[59.785768296398366, -8.562632983000166], [20.369888213000078, -1.6097114450393561], [-19.376829344416645, 2.989824910063314], [-59.04576829639837, 8.142632983000164]]),
    way("l3", "residential", 8, [[-26.15005508453996, -15.755089878426222], [-7.502922951625103, 0.8967707748946003]]),
  ];
  const failures = [];
  for (const gridM of sweep([2], [])) {
    const { fit, faults } = junctionFaults(`grid ${gridM}`, ways, ground, settings(gridM));
    failures.push(...faults);
    if (fit?.unbuilt.some((u) => u.source_key !== "l3")) failures.push(`grid ${gridM}: ${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});

// The independent check of 831c0e0 (its adversarial chain generator, seed
// 8 #15 and seed 1 #6): a secondary g, a tertiary h ending on it, and a
// lower way r ending on h close to h's mouth on g, on steep wavy ground.
// Fitting r splits h's triangles at its end, and the split's cascade cuts
// g's triangles along the edge they share with h; g is neither r's host
// nor shares one with it, so up to 831c0e0 g's lines were never read
// after r and the place as shipped failed g's grade change, 0.1004 and
// 0.10003 against 0.1, which stopped the build. Each run's reading now
// covers every line over a triangle it drew or changed.
test("a chain of three ways on steep wavy ground, the lowest ending on the middle one at its mouth on the highest, grid 1: the build goes on, the lowest way's stretch at fault listed, nothing faulty shipped (up to 831c0e0, the split's cascade cut the highest way's triangles, its lines went unread, and the build stopped)", () => {
  const cases = [
    {
      ground: (x, y) => 10 + 0.04487112522125244 * x + 2.0429481863975525 * Math.sin(x / 7.097837686538696) * Math.cos(y / 6),
      ways: [
        way("g", "secondary", 12, [[42.94468753256221, -2.776841000977014], [-36.58574097074886, 5.878269748154138]]),
        way("h", "tertiary", 8, [[-16.299083524863693, -33.38616907019298], [3.1794732809066772, 1.550714373588562]]),
        way("r0", "residential", 7, [[22.348573291591528, -24.237195389518845], [-0.10680506271344481, -4.343578750882929]]),
      ],
    },
    {
      ground: (x, y) => 10 + 0.08954116344451904 * x + 1.9465577155351639 * Math.sin(x / 9.803208112716675) * Math.cos(y / 6),
      ways: [
        way("g", "secondary", 13.5, [[-25.69673094543149, -25.44391651109163], [28.04746243747403, 33.81451476767961]]),
        way("h", "tertiary", 6, [[-37.48850350408835, 14.437382556087], [1.1753657460212708, 4.185299128293991]]),
        way("r0", "service", 8, [[-4.1376205793315, 36.536993285155006], [-9.550411798599114, 7.029338494971842]]),
      ],
    },
    // Seed 5 #19 cut to three ways: the run's own cross-sections are read
    // as they ship too (a reading of only the triangles' points left out
    // those of a cross-section on no triangle, and read nothing there).
    {
      ground: (x, y) => 10 + 0.004465184211730957 * x + 1.3640671521425247 * Math.sin(x / 4.468955457210541) * Math.cos(y / 6),
      ways: [
        way("g", "secondary", 13, [[29.73031467141255, -26.61983702103802], [-21.14614194573506, 35.11820766846844]]),
        way("h", "tertiary", 7, [[-31.39438431227882, -13.819456317370438], [4.292086362838745, 4.24918532371521]]),
        way("r0", "residential", 6.5, [[9.089673196403366, -26.772734988818634], [-1.6628186974951777, 1.234119851945727]]),
      ],
    },
  ];
  const failures = [];
  for (const [k, { ground, ways }] of sweep(cases.entries().toArray(), [0, 2])) {
    const { fit, faults } = junctionFaults(`case ${k}`, ways, ground, settings(1));
    failures.push(...faults);
    if (fit?.unbuilt.some((u) => u.source_key !== "r0")) failures.push(`case ${k}: ${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});

// The independent check of 831c0e0 (star seed 1305 #27): a 12 m secondary
// and a 7 m tertiary starting at one node 135° apart, among three more
// ways. Each way's centre line meets the other's run only at that node,
// on the edge of each one's first cell, and the exact test of a point on
// an edge missed it by rounding: neither was the other's host, and both
// drew the same 6 m² at the node. Two, three and four ways of different
// classes starting at one node, and two ways of one class ending at a
// node with a third (so not joined), at 60–150°.
test("ways of different classes starting at one node, alone or with others, at 60–150°: the higher class owns the ground at the node, nothing is drawn twice (up to 831c0e0, a pair meeting only at the node shared no ground and both drew it)", () => {
  const failures = [];
  const ground = (x, y) => 10 + 0.02 * x - 0.01 * y + 0.05 * Math.sin(x / 9) * Math.cos(y / 7);
  const node = [4.987779259681702, 1.7535996437072754];
  const arm = (key, roadClass, width, deg, length = 40) => way(key, roadClass, width, [node, [node[0] + length * Math.cos((deg * Math.PI) / 180), node[1] + length * Math.sin((deg * Math.PI) / 180)]]);
  const cases = [
    ["the star of seed 1305 #27", [way("w1", "residential", 10.5, [node, [39.97858819313798, -11.274643225874742]]), way("w2", "secondary", 12, [node, [24.348551579636183, 35.91394845519575]]), way("w3", "residential", 4, [node, [-14.695743915162584, 29.19993941365019]]), way("w4", "tertiary", 7, [node, [-37.85142623188195, -10.316464074989709]]), way("w5", "residential", 7.5, [node, [3.650082974919569, -30.5328017047115]])], 0.5],
    ...[60, 90, 120, 135, 150].map((deg) => [`a secondary and a tertiary ${deg}° apart`, [arm("w1", "secondary", 12, 17), arm("w2", "tertiary", 7, 17 + deg)], 1]),
    ...[60, 90, 135].map((deg) => [`a secondary, a tertiary and a service road ${deg}° apart in turn`, [arm("w1", "secondary", 10, 31), arm("w2", "tertiary", 8, 31 + deg), arm("w3", "service", 5, 31 + 2 * deg)], 1]),
    ...[60, 90, 135].map((deg) => [`two residential ways and a tertiary ${deg}° apart in turn`, [arm("w1", "residential", 8, -11), arm("w2", "residential", 6, -11 + deg), arm("w3", "tertiary", 9, -11 + 2 * deg)], 1]),
    ...[60, 90].map((deg) => [`a secondary, a tertiary, a residential and a service road ${deg}° apart in turn`, [arm("w1", "secondary", 10, 5), arm("w2", "tertiary", 8, 5 + deg), arm("w3", "residential", 6, 5 + 2 * deg), arm("w4", "service", 5, 5 + 3 * deg)], 1]),
  ];
  for (const [label, ways, gridM] of sweep(cases, [0, 4, 7, 12])) {
    const { fit, faults } = junctionFaults(label, ways, ground, settings(gridM));
    failures.push(...faults);
    if (fit?.unbuilt.length) failures.push(`${label}: ${fit.unbuilt.map((u) => `${u.source_key}: ${u.reason}`).join("; ")}`);
  }
  assert.deepEqual(failures, []);
});


// The independent check of 831c0e0 (its adversarial generator, star seed 8
// #13): a 13.5 m and a 7 m tertiary joined at a node turn sharply enough
// that the inside of the turn folds, two layers of the run's own ground
// 0.26–0.46 m apart; a 4 m residential way starting at the node is held
// between them. Its drawing split the fold's triangles, and the tertiary's
// inner edge line, its heights unchanged, read 1.21 on the fitted heights
// (clean as shipped), while the fit named only the residential way's
// conflict, 1.35. Each run's reading now reads the fitted heights too, and
// the residential way's stretch there is taken back. About 10 s, so in the
// sweep tier.
test("a star whose joined tertiary folds at the node, a residential way held in the fold (star seed 8 #13), grid 1: the fit and the check agree on every reading, as fitted and as shipped (up to 831c0e0, the check failed the tertiary unreported while the fit named the residential way)", () => {
  const node = [4.829286336898804, 0.23806452751159668];
  const ground = (x, y) => 10 + 0.061829538345336915 * x + 2.1097883507609367 * Math.sin(x / 7.769602298736572) * Math.cos(y / 6);
  const ways = [
    way("w1", "residential", 4, [node, [-29.886233866924798, 3.8694472677307132]]),
    way("w2", "tertiary", 7, [node, [-15.042262815545167, -28.651523524762727]]),
    way("w3", "residential", 4, [node, [15.09628626449905, -27.242245707047672]]),
    way("w4", "service", 12.5, [node, [33.4395111852062, 21.430949017164675]]),
    way("w5", "tertiary", 13.5, [node, [-8.598225717040568, 36.336838696741104]]),
  ];
  const failures = [];
  for (const gridM of sweep([1], [])) failures.push(...junctionFaults(`grid ${gridM}`, ways, ground, settings(gridM)).faults);
  assert.deepEqual(failures, []);
});

// Adversarial chains: the generator of the independent check of 831c0e0
// (its probe adv.mjs, which found the cascade's path), its chain cases: a
// secondary g, a tertiary h ending on it at 40–140°, and one or two lower
// ways ending on h close to g's edge, on steep wavy ground (rising up to
// 12 %, waves of 0.5–3 m every 25–63 m), widths 3–14 m, grids 1 and 2,
// turned and moved off the axes. Its star and Y cases are drawn from the
// generator (so the seeds draw the same chains) but not fitted. Seeds 1
// and 8 up to case 20 hold two of the four chains that stopped the build
// at 831c0e0 (seed 1 #6, seed 8 #15).
function adversarialChains(seed, count) {
  let state = seed * 7907 + 11;
  const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const classes = ["residential", "tertiary", "service", "secondary"];
  const out = [];
  for (let index = 0; index < count; index += 1) {
    const [amp, slope, wave] = [0.5 + random() * 2.5, random() * 0.12, 4 + random() * 6];
    const ground = (x, y) => 10 + slope * x + amp * Math.sin(x / wave) * Math.cos(y / 6);
    const gridM = pick([1, 2]);
    const [turn, origin] = [random() * 360, [random() * 5, random() * 5]];
    const at = (p) => {
      const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      return [origin[0] + p[0] * c - p[1] * s, origin[1] + p[0] * s + p[1] * c];
    };
    const width = () => Math.round((3 + random() * 11) * 2) / 2;
    const kind = pick(["star", "chain", "chain2", "Y"]);
    if (kind === "star" || kind === "Y") {
      const n = kind === "Y" ? 3 : 4 + Math.floor(random() * 3);
      random();
      for (let k = 0; k < n; k += 1) [random(), pick(classes), width(), random()];
      continue;
    }
    const [wg, wh, a] = [width(), width(), 40 + random() * 100];
    const toward = polar(a, 1);
    const ways = [way("g", "secondary", wg, [at([-40, 0]), at([40, 0])]), way("h", "tertiary", wh, [at([toward[0] * 40, toward[1] * 40]), at([0, 0])])];
    for (let k = 0; k < (kind === "chain2" ? 2 : 1); k += 1) {
      const d = wg / 2 + (random() - 0.3) * 2 + k * 3;
      const p = [toward[0] * d, toward[1] * d];
      const b = a + (k % 2 ? -1 : 1) * (60 + random() * 60);
      const [roadClass, w] = [pick(["residential", "service"]), width()];
      ways.push(way(`r${k}`, roadClass, w, [at([p[0] + polar(b, 30)[0], p[1] + polar(b, 30)[1]]), at(p)]));
    }
    out.push([`chain ${index} (seed ${seed}): widths ${ways.map((w) => w.width_m).join("/")}, h at ${a.toFixed(1)}°, grid ${gridM}`, ways, ground, gridM]);
  }
  return out;
}

test("adversarial chains (seeds 1 and 8, cases 0–19, in the sweep): none stops the build, none ships a fault in what is drawn (up to 831c0e0, seed 1 #6 and seed 8 #15 stopped it)", () => {
  const failures = [];
  for (const [label, ways, ground, gridM] of sweep([...adversarialChains(1, 20), ...adversarialChains(8, 20)], [])) failures.push(...junctionFaults(label, ways, ground, settings(gridM)).faults);
  assert.deepEqual(failures, []);
});
