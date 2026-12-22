// Large moves (ground-moves.mjs; docs/GRADING.md, Large moves): every patch
// of the graded field moved past the move limit off the survey is named
// with its size, put to what explains it, or to the nearest way.

import assert from "node:assert/strict";
import test from "node:test";

import { canonicalMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { ATTACH_M, attributeMoves } from "../pipeline/lib/ground-moves.mjs";
import { EXCESS_MARGIN, MATCH_M, unsolvedSpots, withCovers } from "../pipeline/lib/unsolved.mjs";
import { movesOverLimit } from "../pipeline/lib/way-check.mjs";

// A fit stand-in of strips along y = 0 ([x0, x1, z at y = −3, z at y = +3]
// per way), as gradedField reads one.
function fitOf(strips) {
  const [x, y, z, triangles, triangleWay] = [[], [], [], [], []];
  for (const [key, [x0, x1, low, high]] of Object.entries(strips)) {
    for (const P of [[[x0, -3, low], [x1, -3, low], [x1, 3, high]], [[x0, -3, low], [x1, 3, high], [x0, 3, high]]]) {
      for (const [a, b, c] of P) triangles.push(x.push(a) - 1) && y.push(b) && z.push(c);
      triangleWay.push(key);
    }
  }
  const at = (key, p) => {
    const [x0, x1, low, high] = strips[key];
    return p[0] >= x0 && p[0] <= x1 && Math.abs(p[1]) <= 3 ? low + ((p[1] + 3) / 6) * (high - low) : null;
  };
  return {
    ways: Object.keys(strips).map((key) => ({ source_key: key, width_m: 6 })),
    unbuilt: [],
    mesh: () => ({ x: Float64Array.from(x), y: Float64Array.from(y), z: Float64Array.from(z), triangles: Uint32Array.from(triangles), triangleWay }),
    heightAt: at,
    surfaceAt: (p) => Object.keys(strips).map((key) => at(key, p)).find((v) => v != null) ?? null,
  };
}
const square = canonicalMultiPolygon([[[[-60, -60], [160, -60], [160, 60], [-60, 60]]]], { round: true });
const rect = (x0, x1) => [[[x0, -3], [x1, -3], [x1, 3], [x0, 3]]];
const lines = { a: [[0, 0], [40, 0]], b: [[60, 0], [100, 0]] };
// On level ground at 10 m: road a raised 3 m, road b 0.5 m.
const fieldOf = (strips, roads = [rect(0, 40), rect(60, 100)]) => gradedField({ surface: { vertexElevation: () => 10 }, gridM: 1, fit: fitOf(strips), lines, roads, clip: square });
const named = Object.entries(lines).map(([key, line]) => ({ key, line }));

test("a patch moved past the limit that nothing explains is named by the nearest way, with its size; one under the limit is not", () => {
  const field = fieldOf({ a: [0, 40, 13, 13], b: [60, 100, 10.5, 10.5] });
  const { sizes, extra } = attributeMoves({ field, limit: 2, named });
  assert.equal(extra.length, 1, JSON.stringify(extra));
  assert.equal(extra[0].id, "ground_moved_too_far:a");
  assert.ok(Math.abs(extra[0].move_m - 3) < 1e-6 && extra[0].area_m2 > 240, JSON.stringify(extra[0]));
  assert.equal(sizes.size, 0);
});

// The case the centre-line check missed: a road tilted across, its centre
// line moved 1.5 m and its edge 3 m (a mapped width wider than the cut, its
// edge in the slope beside it). The move limit on the centre line passes;
// the patch at its edge is named.
test("a road's edge moved past the limit where its centre line is not: the centre-line check passes, the patch is named", () => {
  const strips = { a: [0, 40, 10, 13], b: [60, 100, 10, 10] };
  const field = fieldOf(strips);
  assert.deepEqual(movesOverLimit(fitOf(strips), lines, () => 10, 2), []);
  const { extra } = attributeMoves({ field, limit: 2, named });
  assert.equal(extra.length, 1, JSON.stringify(extra));
  assert.ok(extra[0].move_m >= 3 - 1e-6 && extra[0].move_m <= 3.5 && extra[0].at[1] > 2, JSON.stringify(extra[0]));
});

test("a patch is put to what explains it: a covered stretch takes its own road's ground; a road moved too far, a tunnel's mouth, a structure's end, a wall take a patch near them, with its size", () => {
  const field = fieldOf({ a: [0, 40, 13, 13], b: [60, 100, 10.5, 10.5] });
  // Covered: its own road's ground, its size the largest move there, the patch its.
  const covered = attributeMoves({ field, limit: 2, named, covered: [{ item: "road_under_structure:a:w9", key: "a", line: lines.a, from_m: 0, to_m: 40, half_m: 3 }] });
  assert.deepEqual(covered.extra, []);
  assert.ok(Math.abs(covered.sizes.get("road_under_structure:a:w9").move_m - 3) < 1e-6);
  assert.equal(covered.sizes.get("road_under_structure:a:w9").patches.length, 1);
  // A covered stretch of another way takes none of it.
  const other = attributeMoves({ field, limit: 2, named, covered: [{ item: "road_under_structure:b:w9", key: "b", line: lines.a, from_m: 0, to_m: 40, half_m: 3 }] });
  assert.deepEqual([other.extra.map((e) => e.id), other.sizes.get("road_under_structure:b:w9").patches.length], [["ground_moved_too_far:a"], 0]);
  // A neighbouring road's own move beside a covered stretch is not the stretch's.
  const both = fieldOf({ a: [0, 40, 13, 13], b: [0, 40, 10, 10] }, [rect(0, 40), [[[0, 9], [40, 9], [40, 15], [0, 15]]]]);
  const twoLines = { a: lines.a, b: [[0, 12], [40, 12]] };
  const fitB = attributeMoves({ field: both, limit: 2, named: Object.entries(twoLines).map(([key, line]) => ({ key, line })), ways: Object.entries(twoLines).map(([key, line]) => ({ key, line })),
    covered: [{ item: "road_under_structure:b:w9", key: "b", line: twoLines.b, from_m: 0, to_m: 40, half_m: 3 }] });
  assert.equal(fitB.sizes.get("road_under_structure:b:w9").patches.length, 0);
  assert.deepEqual(fitB.extra.map((e) => e.key), ["a"], JSON.stringify(fitB.extra));
  // Covering only part of the road leaves the rest a patch.
  const part = attributeMoves({ field, limit: 2, named, covered: [{ item: "c", key: "a", line: lines.a, from_m: 0, to_m: 15, half_m: 3 }] });
  assert.deepEqual([part.extra.length, part.sizes.get("c").patches.length], [1, 1]);
  assert.ok(part.sizes.get("c").patches[0].box[2] < 20 && part.extra[0].patches[0].box[0] > 12, JSON.stringify([part.sizes.get("c").patches[0].box, part.extra[0].patches[0].box]));
  // A road moved too far over the stretch.
  const road = attributeMoves({ field, limit: 2, named, roads: [{ item: "road_moved_too_far:a", line: lines.a, stretches: [[0, 40]], half_m: 3 }] });
  assert.deepEqual([road.extra, road.sizes.get("road_moved_too_far:a").patches.length], [[], 1]);
  // A tunnel's mouth at the road's end, a structure's end beyond it: the mouth first.
  const points = [{ item: "bridge_end:w7", kind: "bridge_end", points: [[40, 5]] }, { item: "tunnel_mouth:w6:end", kind: "tunnel_mouth", points: [[40, 0]] }];
  const mouth = attributeMoves({ field, limit: 2, named, points });
  assert.deepEqual(mouth.extra, []);
  assert.ok(Math.abs(mouth.sizes.get("tunnel_mouth:w6:end").move_m - 3) < 1e-6);
  // The structure's end gets the smaller moves near it, under the limit.
  assert.ok(Math.abs(mouth.sizes.get("bridge_end:w7").move_m) <= 2 && mouth.sizes.get("bridge_end:w7").patches.length === 0, JSON.stringify(mouth.sizes.get("bridge_end:w7")));
  // A wall beside it.
  const wall = attributeMoves({ field, limit: 2, named, walls: [{ item: "retaining_wall:w8", lines: [[[0, 8], [40, 8]]] }] });
  assert.deepEqual([wall.extra, wall.sizes.get("retaining_wall:w8").patches.length], [[], 1]);
  // A wall a few metres past the patch's edge, within ATTACH_M, takes it too.
  const beyond = attributeMoves({ field, limit: 2, named, walls: [{ item: "retaining_wall:w8", lines: [[[0, 16], [40, 16]]] }] });
  assert.deepEqual([beyond.extra, beyond.sizes.get("retaining_wall:w8").patches.length], [[], 1]);
  // Farther than ATTACH_M, nothing explains it.
  const far = attributeMoves({ field, limit: 2, named, points: [{ item: "tunnel_mouth:w6:end", kind: "tunnel_mouth", points: [[40, 30 + ATTACH_M]] }] });
  assert.equal(far.extra.length, 1);
});

test("two patches one way's move makes are one item of that way, each patch listed with its place, size, cause and largest one-cell step", () => {
  // Road a, raised to 13 m along its length, over a hump of 13 m between x = 12 and 28: two patches.
  const field = gradedField({ surface: { vertexElevation: (i) => (i >= 12 && i <= 28 ? 13 : 10) }, gridM: 1, fit: fitOf({ a: [0, 40, 13, 13] }), lines, roads: [rect(0, 40)], clip: square });
  const { extra } = attributeMoves({ field, limit: 2, named: [{ key: "a", line: lines.a }, { key: "z", line: [[0, 1], [40, 1]] }] });
  assert.deepEqual(extra.map((e) => [e.id, e.patches.length]), [["ground_moved_too_far:a", 2]]);
  const [one, two] = extra[0].patches;
  assert.ok(one.at[0] < 12 && two.at[0] > 28, JSON.stringify([one.at, two.at]));
  for (const p of [one, two]) {
    assert.deepEqual(p.by.map((b) => b.key), ["a"]);
    assert.ok(Math.abs(p.move_m - 3) < 1e-6);
    // The step from the raised road to the hump's foot: 3 m in one cell at x = 12 or 28.
    assert.ok(p.step_m >= 2.9 && p.step_m <= 3.0001, JSON.stringify(p));
    // Its excess: each vertex's move past the limit times the field cell, summed.
    let excess = 0;
    for (let v = 0; v < p.xy.length; v += 2) excess += (Math.abs(field.moveAt([p.xy[v], p.xy[v + 1]])) - 2) * field.gridM ** 2;
    assert.ok(excess > 0 && Math.abs(p.excess_m3 - excess) < 1e-6, JSON.stringify([p.excess_m3, excess]));
  }
});

// The reach within which a patch is put to a structure's point or a wall:
// 15 m from its nearest vertex (a few metres more or less is a different
// rule: the test holds the number).
test("a patch is put to a wall or a tunnel's mouth within 15 m of its nearest vertex, not one 15.5 m off", () => {
  const field = fieldOf({ a: [0, 40, 13, 13], b: [60, 100, 10.5, 10.5] });
  const [patch] = field.movedPatches(2);
  const top = patch.box[3];
  const wallAt = (d) => attributeMoves({ field, limit: 2, named, walls: [{ item: "retaining_wall:w8", lines: [[[-20, top + d], [60, top + d]]] }] });
  assert.equal(wallAt(14.5).sizes.get("retaining_wall:w8").patches.length, 1);
  assert.equal(wallAt(15.5).sizes.get("retaining_wall:w8").patches.length, 0);
  assert.equal(wallAt(15.5).extra.length, 1);
  const right = patch.box[2];
  const mouthAt = (d) => attributeMoves({ field, limit: 2, named, points: [{ item: "tunnel_mouth:w6:end", kind: "tunnel_mouth", points: [[right + d, 0]] }] });
  assert.equal(mouthAt(14.5).sizes.get("tunnel_mouth:w6:end").patches.length, 1);
  assert.equal(mouthAt(15.5).sizes.get("tunnel_mouth:w6:end").patches.length, 0);
  assert.equal(ATTACH_M, 15);
});

// The holes round H left (an independent review, 2026-11-14): a covered
// stretch took every move within its half width and 20 m nearer its way
// than any other (a pond filled 13 m beside it moving 6 m, never failing);
// an accept bound only to an item's largest move (a wall accepted at 4 m
// hid a new 3.5 m patch 100 m along it).
const listed = (item, patches) => ({ ...item, patches: patches.map((p) => withCovers({ at: p.at, move_m: p.move_m, area_m2: p.area_m2, excess_m3: p.excess_m3, box: p.box, by: p.by, step_m: p.step_m, step_at: p.step_at }, p.xy)) });
test("a covered stretch takes only its own road's ground: a pond flattened beside it is a patch of its own; its own cut past the limit fails until accepted", () => {
  const big = canonicalMultiPolygon([[[[-60, -60], [160, -60], [160, 80], [-60, 80]]]], { round: true });
  const line = { a: [[0, 0], [60, 0]] };
  const bowl = (i, j) => 10 - 6 * Math.exp(-(((i - 30) ** 2) + (j - 16) ** 2) / 6);
  const pond = canonicalMultiPolygon([[[[24, 10], [36, 10], [36, 22], [24, 22]]]], { round: true });
  const field = gradedField({ surface: { vertexElevation: bowl }, gridM: 1, fit: fitOf({ a: [0, 60, 10, 10] }), lines: line, roads: [[[[0, -3], [60, -3], [60, 3], [0, 3]]]], clip: big, water: [{ source_key: "w7", shape: pond }] });
  const names = [{ key: "a", line: line.a }, { key: "w7", line: pond[0][0] }];
  const cov = attributeMoves({ field, limit: 2, named: names, covered: [{ item: "road_under_structure:a:w9", key: "a", line: line.a, from_m: 10, to_m: 50, half_m: 3 }] });
  assert.deepEqual(cov.extra.map((e) => e.id), ["ground_moved_too_far:w7"], JSON.stringify(cov.extra));
  assert.ok(cov.extra[0].move_m > 4, JSON.stringify(cov.extra[0]));
  assert.deepEqual(cov.extra[0].patches.map((p) => p.by.map((b) => b.key)), [["w7"]]);
  assert.ok(Math.abs(cov.sizes.get("road_under_structure:a:w9").move_m) < 2, JSON.stringify(cov.sizes.get("road_under_structure:a:w9")));
  // A covered road cut 6 m into a crest under the deck: its own patch, failing until accepted.
  const crest = (i) => 10 + Math.max(0, 6 - 0.02 * (i - 30) ** 2);
  const cut = gradedField({ surface: { vertexElevation: crest }, gridM: 1, fit: fitOf({ a: [0, 60, 10, 10] }), lines: line, roads: [[[[0, -3], [60, -3], [60, 3], [0, 3]]]], clip: big });
  const under = attributeMoves({ field: cut, limit: 2, named: names, covered: [{ item: "road_under_structure:a:w9", key: "a", line: line.a, from_m: 10, to_m: 50, half_m: 3 }] });
  const size = under.sizes.get("road_under_structure:a:w9");
  assert.deepEqual([under.extra.length, size.patches.length], [0, 1]);
  const item = listed({ id: "road_under_structure:a:w9", kind: "road_under_structure", at: [30, 0], size_m: Math.abs(size.move_m) }, size.patches);
  assert.deepEqual(unsolvedSpots([item], {}, 2).failing.map((i) => i.id), ["road_under_structure:a:w9"]);
  const accept = unsolvedSpots([item], {}, 2).failing[0].to_accept;
  assert.deepEqual(unsolvedSpots([item], { "road_under_structure:a:w9": accept }, 2).failing, []);
});

const wallOf = (x1) => [{ item: "retaining_wall:w8", lines: [[[0, 8], [x1, 8]]] }];
const wideClip = canonicalMultiPolygon([[[[-60, -60], [200, -60], [200, 80], [-60, 80]]]], { round: true });
// The wall's item with its patches: the roads `spec` raised or lowered
// along y = 0 over ground(i, j) (level at 10 m unless given).
const wallItem = (spec, { ground = () => 10 } = {}) => {
  const keys = Object.keys(spec);
  const ln = Object.fromEntries(keys.map((k) => [k, [[spec[k][0], 0], [spec[k][1], 0]]]));
  const field = gradedField({ surface: { vertexElevation: ground }, gridM: 1, fit: fitOf(spec), lines: ln, roads: keys.map((k) => rect(spec[k][0], spec[k][1])), clip: wideClip });
  const r = attributeMoves({ field, limit: 2, named: keys.map((k) => ({ key: k, line: ln[k] })), walls: wallOf(160) });
  const size = r.sizes.get("retaining_wall:w8");
  return listed({ id: "retaining_wall:w8", kind: "retaining_wall", at: [0, 8], size_m: Math.round(Math.abs(size.move_m) * 1000) / 1000 }, size.patches);
};
const decide = (item) => ({ [item.id]: unsolvedSpots([item], {}, 2).failing[0].to_accept });
const why = (item, decisions) => unsolvedSpots([item], decisions, 2).failing.map((i) => i.failing).join(" | ");
// A hill of height h and width w at (cx, 0), cut by a level road.
const hill = (cx, h, w) => (i, j) => 10 + h * Math.exp(-((i - cx) ** 2 + j ** 2) / (w * w));

test("an accept covers exactly the patches it names: a new patch on the accepted item fails, as does one grown past its size; an identical rebuild holds", () => {
  const first = wallItem({ a: [0, 20, 14, 14] });
  assert.equal(first.patches.length, 1);
  const [{ to_accept: accept }] = unsolvedSpots([first], {}, 2).failing;
  const decisions = { "retaining_wall:w8": accept };
  assert.deepEqual(unsolvedSpots([first], decisions, 2).failing, []);
  // Rebuilt from the same inputs: the same patches to the bit, and the accept holds.
  const again = wallItem({ a: [0, 20, 14, 14] });
  assert.deepEqual(again, first);
  assert.deepEqual(unsolvedSpots([again], decisions, 2).failing, []);
  // A second road 80 m along the wall makes a new 3.5 m patch: below the accepted 4 m, and it fails, named.
  const two = wallItem({ a: [0, 20, 14, 14], b: [100, 120, 13.5, 13.5] });
  assert.equal(two.patches.length, 2);
  const failing = unsolvedSpots([two], decisions, 2).failing;
  assert.deepEqual(failing.map((i) => i.id), ["retaining_wall:w8"]);
  assert.match(failing[0].failing, /the patch at (99\.5|1\d\d(\.\d+)?), [-\d.]+ \(3\.5\d* m, [\d.]+ m²\) is not in the accept/u);
  // The accepted patch grown past its size (+0.1 m) fails; within it holds.
  const grown = wallItem({ a: [0, 20, 14.2, 14.2] });
  assert.match(unsolvedSpots([{ ...grown, size_m: accept.size_m }], decisions, 2).failing[0]?.failing ?? "", /past its accepted 4 m/u);
  const within = wallItem({ a: [0, 20, 14.05, 14.05] });
  assert.deepEqual(unsolvedSpots([{ ...within, size_m: accept.size_m }], decisions, 2).failing, []);
  // The accept's point moved off the patch (the patch gone elsewhere): the patch there is not the accept's.
  const moved = wallItem({ a: [60, 80, 14, 14] });
  assert.equal(unsolvedSpots([moved], decisions, 2).failing.length, 1);
});

// The holes round I left (an independent re-check, 2026-11-14): an accept
// bound a patch's place and peak move only, so a new road joining an
// accepted patch, the patch spread four times longer, or another road in
// its place all passed; and an accepted patch that matched nothing passed
// silently. Round J bound the area with a margin (half again and 2 m²)
// for survey noise; the build is deterministic, and the margin let the
// same road lengthened from 20 m to 32 m, or two accepted patches joined
// by 26 m of new fill, pass (round J's review, 2026-11-14). An accept now
// binds the patch's box, its excess and its causes.
test("an accepted patch binds its box: the road lengthened 2 m or more, spread four times longer, or joined to another road fails, named", () => {
  const first = wallItem({ a: [0, 20, 14, 14] });
  const decisions = decide(first);
  const [entry] = decisions["retaining_wall:w8"].patches;
  assert.deepEqual([entry.box, entry.excess_m3, entry.by], [first.patches[0].box, first.patches[0].excess_m3, ["a"]]);
  assert.equal(entry.area_m2, undefined);
  // The same road lengthened: 1 m stays within the box grown by MATCH_M; 2 m and more do not.
  assert.deepEqual(unsolvedSpots([wallItem({ a: [0, 21, 14, 14] })], decisions, 2).failing, []);
  for (const x1 of [22, 24, 26, 28, 32, 40, 80]) {
    const longer = wallItem({ a: [0, x1, 14, 14] });
    assert.equal(longer.patches.length, 1, `to ${x1} m`);
    assert.match(why(longer, decisions), /reaches outside its accepted box [-\d., ]+ grown by 1 m \(\d+ of its \d+ field vertices, up to [\d.]+ m beyond\)/u, `to ${x1} m`);
    assert.doesNotMatch(why(longer, decisions), /which the accept does not name/u, `to ${x1} m`);
  }
  // Road b raising the ground 3 m beside it: one patch, the same peak, new ground and a new cause.
  const joined = wallItem({ a: [0, 20, 14, 14], b: [20, 60, 13, 13] });
  assert.equal(joined.patches.length, 1);
  assert.ok(Math.abs(Math.abs(joined.patches[0].move_m) - entry.size_m) < 0.1, JSON.stringify(joined.patches[0]));
  assert.match(why(joined, decisions), /reaches outside its accepted box.*is made by b too, which the accept does not name/u);
  // Copying the new to_accept accepts the joined patch.
  assert.deepEqual(unsolvedSpots([joined], decide(joined), 2).failing, []);
});

test("two accepted patches joined by new fill between them fail: each vertex must lie in one of their boxes; nothing is summed into room for new ground", () => {
  const apart = wallItem({ a: [0, 20, 14, 14], b: [46, 66, 14, 14] });
  assert.equal(apart.patches.length, 2);
  const decisions = decide(apart);
  assert.deepEqual(unsolvedSpots([apart], decisions, 2).failing, []);
  // Road a lengthened to meet road b: one patch, both accepted points on it, 26 m of new 4 m fill between.
  const met = wallItem({ a: [0, 46, 14, 14], b: [46, 66, 14, 14] });
  assert.equal(met.patches.length, 1);
  assert.match(why(met, decisions), /reaches outside its accepted boxes [-\d., ]+; [-\d., ]+ grown by 1 m \(\d+ of its \d+ field vertices, up to [\d.]+ m beyond\)/u);
  assert.doesNotMatch(why(met, decisions), /not in the accept|lies on no patch/u);
  // A third road filling the gap: the same, and a new cause.
  const filled = wallItem({ a: [0, 20, 14, 14], c: [20, 46, 14, 14], b: [46, 66, 14, 14] });
  assert.equal(filled.patches.length, 1);
  assert.match(why(filled, decisions), /reaches outside its accepted boxes.*is made by c too/u);
  // Accepted as one patch, it holds.
  assert.deepEqual(unsolvedSpots([met], decide(met), 2).failing, []);
});

test("an accepted patch binds its causes and its stated fields: another road in its place fails, as does an entry without box, excess or causes", () => {
  const first = wallItem({ a: [0, 20, 14, 14] });
  const decisions = decide(first);
  const [entry] = decisions["retaining_wall:w8"].patches;
  // Another road in road a's place: the same patch, another cause.
  const replaced = wallItem({ z9: [0, 20, 14, 14] });
  assert.deepEqual([replaced.patches[0].box, replaced.patches[0].excess_m3], [entry.box, entry.excess_m3]);
  assert.match(why(replaced, decisions), /is made by z9 too, which the accept does not name/u);
  assert.doesNotMatch(why(replaced, decisions), /outside|past its accepted/u);
  for (const field of ["box", "excess_m3", "by"]) {
    const { [field]: _, ...rest } = entry;
    assert.match(why(first, { "retaining_wall:w8": { ...decisions["retaining_wall:w8"], patches: [rest] } }), /states no box, excess_m3 or by/u, field);
  }
  // A round-J entry (its area, no box or excess) says so too.
  assert.match(why(first, { "retaining_wall:w8": { ...decisions["retaining_wall:w8"], patches: [{ at: entry.at, size_m: entry.size_m, area_m2: first.patches[0].area_m2, by: ["a"] }] } }), /states no box, excess_m3 or by/u);
});

// A road from `from` to `to` (plan), `width` wide, level at `h`, as
// gradedField reads a fit: for a road across the grid.
function diagonalFit(key, from, to, width, h) {
  const d = [to[0] - from[0], to[1] - from[1]];
  const l = Math.hypot(...d);
  const n = [(-d[1] / l) * (width / 2), (d[0] / l) * (width / 2)];
  const corners = [[from[0] - n[0], from[1] - n[1]], [to[0] - n[0], to[1] - n[1]], [to[0] + n[0], to[1] + n[1]], [from[0] + n[0], from[1] + n[1]]];
  const heightAt = (k, p) => {
    if (k !== key) return null;
    const t = ((p[0] - from[0]) * d[0] + (p[1] - from[1]) * d[1]) / (l * l);
    const off = Math.abs(((p[0] - from[0]) * d[1] - (p[1] - from[1]) * d[0]) / l);
    return t >= 0 && t <= 1 && off <= width / 2 ? h : null;
  };
  return {
    fit: {
      ways: [{ source_key: key, width_m: width }],
      unbuilt: [],
      mesh: () => ({ x: Float64Array.from(corners.map((c) => c[0])), y: Float64Array.from(corners.map((c) => c[1])), z: Float64Array.from(corners.map(() => h)), triangles: Uint32Array.from([0, 1, 2, 0, 2, 3]), triangleWay: [key, key] }),
      heightAt,
      surfaceAt: (p) => heightAt(key, p),
    },
    polygon: [[...corners]],
  };
}

test("a road across the grid: its box covers ground its patch does not, and the excess binds it: the road widened inside its box fails; an identical rebuild holds", () => {
  const clip = canonicalMultiPolygon([[[[-40, -40], [100, -40], [100, 100], [-40, 100]]]], { round: true });
  const item = (width) => {
    const { fit, polygon } = diagonalFit("d", [0, 0], [60, 60], width, 14);
    const line = [[0, 0], [60, 60]];
    const field = gradedField({ surface: { vertexElevation: () => 10 }, gridM: 1, fit, lines: { d: line }, roads: [polygon], clip });
    const r = attributeMoves({ field, limit: 2, named: [{ key: "d", line }], walls: [{ item: "retaining_wall:w8", lines: [[[10, 0], [70, 60]]] }] });
    const size = r.sizes.get("retaining_wall:w8");
    return listed({ id: "retaining_wall:w8", kind: "retaining_wall", at: [10, 0], size_m: Math.round(Math.abs(size.move_m) * 1000) / 1000 }, size.patches);
  };
  const first = item(6);
  assert.equal(first.patches.length, 1);
  const [patch] = first.patches;
  const boxArea = (patch.box[2] - patch.box[0]) * (patch.box[3] - patch.box[1]);
  assert.ok(boxArea > 2 * patch.area_m2, JSON.stringify([boxArea, patch.area_m2]));
  const decisions = decide(first);
  assert.deepEqual(unsolvedSpots([item(6)], decisions, 2).failing, []);
  // Widened from 6 m to 8 m: its box grows less than MATCH_M a side; its excess by a tenth.
  const wider = item(8);
  assert.equal(wider.patches.length, 1);
  assert.ok(wider.patches[0].outside(decisions["retaining_wall:w8"].patches.map((e) => [e.box[0] - MATCH_M, e.box[1] - MATCH_M, e.box[2] + MATCH_M, e.box[3] + MATCH_M])) === null, JSON.stringify([wider.patches[0].box, patch.box]));
  assert.ok(wider.patches[0].excess_m3 > patch.excess_m3 * (1 + EXCESS_MARGIN), JSON.stringify([wider.patches[0].excess_m3, patch.excess_m3]));
  assert.match(why(wider, decisions), /moves [\d.]+ m³ past the limit, past its accepted [\d.]+ m³ \(by more than 5 %\)/u);
  assert.doesNotMatch(why(wider, decisions), /outside/u);
  assert.equal(EXCESS_MARGIN, 0.05);
});

test("a survey changed under an accepted patch: the same cut a little wider reaches past its box and fails, to be looked at again; the same survey holds", () => {
  const cut = (w) => wallItem({ a: [0, 40, 10, 10] }, { ground: hill(20, 4, w) });
  const accepted = cut(5);
  assert.equal(accepted.patches.length, 1);
  const decisions = decide(accepted);
  assert.deepEqual(unsolvedSpots([cut(5)], decisions, 2).failing, []);
  // The hill 6 m wide in a new survey: the cut's patch spreads past its box.
  assert.match(why(cut(6), decisions), /reaches outside its accepted box/u);
});

test("an accepted patch the build no longer finds fails the build, named, to be removed; so does one left on an item that no longer fails, and a decision whose spot is gone", () => {
  const both = wallItem({ a: [0, 20, 14, 14], b: [100, 120, 14, 14] });
  assert.equal(both.patches.length, 2);
  const decisions = decide(both);
  assert.deepEqual(unsolvedSpots([both], decisions, 2).failing, []);
  // Road b gone: its accepted patch matches nothing.
  const gone = wallItem({ a: [0, 20, 14, 14] });
  assert.match(why(gone, decisions), /the accepted patch at 1\d\d(\.\d+)?, [-\d.]+ \(4(\.\d+)? m\) lies on no patch the build finds: that problem is gone; remove the entry from the accept/u);
  // Its to_accept leaves it out, and passes.
  assert.deepEqual(unsolvedSpots([gone], decide(gone), 2).failing, []);
  // Both roads lowered to within the limit: nothing fails, but the accept's patches are left over.
  const fixed = wallItem({ a: [0, 20, 11, 11], b: [100, 120, 11, 11] });
  assert.deepEqual([fixed.patches.length, unsolvedSpots([fixed], {}, 2).failing.length], [0, 0]);
  const leftover = unsolvedSpots([fixed], decisions, 2).failing;
  assert.equal(leftover.length, 1);
  assert.match(leftover[0].failing, /no longer fails the build, but its accept names patches: the accepted patch at .* lies on no patch the build finds/u);
  assert.equal(leftover[0].to_accept, undefined);
  // A build that does not grade finds no moves: it only reports them.
  assert.deepEqual(unsolvedSpots([fixed], decisions, 2, { graded: false }).failing, []);
});

test("an accepted point holds on a patch moved 1 m, not on one moved 2 m (MATCH_M)", () => {
  const cut = (cx) => wallItem({ a: [0, 40, 10, 10] }, { ground: hill(cx, 2.4, 2) });
  const first = cut(20);
  assert.deepEqual(first.patches.map((p) => [p.at, p.area_m2]), [[[20, 0], 1.25]]);
  const decisions = decide(first);
  assert.deepEqual(unsolvedSpots([cut(21)], decisions, 2).failing, []);
  assert.match(why(cut(22), decisions), /lies on no patch the build finds.*is not in the accept/u);
  assert.equal(MATCH_M, 1);
});

test("an accepted point on two patches is the one whose largest move is nearer", () => {
  const row = (x0, x1) => Array.from({ length: (x1 - x0) * 2 + 1 }, (_, k) => [x0 + k / 2, 0]).flat();
  const item = { id: "retaining_wall:w8", kind: "retaining_wall", at: [0, 8], size_m: 4, patches: [
    withCovers({ at: [0, 0], move_m: 4, area_m2: 2.75, excess_m3: 2, box: [0, 0, 5, 0], by: [{ key: "a", move_m: 4 }] }, row(0, 5)),
    withCovers({ at: [10, 0], move_m: 3, area_m2: 2.25, excess_m3: 1.5, box: [6, 0, 10, 0], by: [{ key: "b", move_m: 3 }] }, row(6, 10)),
  ] };
  // [5.6, 0] lies within 1 m of both; the second's largest move (4.4 m off) is nearer than the first's (5.6 m).
  const accept = { decision: "accept", size_m: 4, patches: [{ at: [5.6, 0], size_m: 3, box: [6, 0, 10, 0], excess_m3: 1.5, by: ["b"] }, { at: [0, 0], size_m: 4, box: [0, 0, 5, 0], excess_m3: 2, by: ["a"] }] };
  assert.deepEqual(unsolvedSpots([item], { "retaining_wall:w8": accept }, 2).failing, []);
  // Given only that point, the first patch is not in the accept.
  assert.match(why(item, { "retaining_wall:w8": { ...accept, patches: [accept.patches[0]] } }), /the patch at 0, 0 \(4 m, 2.75 m²\) is not in the accept/u);
});

test("two accepted entries on one patch: its vertices inside their boxes together, its excess within their sum; a patch listed without its vertices is held by its box", () => {
  const row = (x0, x1) => Array.from({ length: (x1 - x0) * 2 + 1 }, (_, k) => [x0 + k / 2, 0]).flat();
  const patch = (x1, excess) => ({ at: [0, 0], move_m: 4, area_m2: (x1 * 2 + 1) * 0.25, excess_m3: excess, box: [0, 0, x1, 0], by: [{ key: "a", move_m: 4 }] });
  const item = (p) => ({ id: "retaining_wall:w8", kind: "retaining_wall", at: [0, 8], size_m: 4, patches: [p] });
  const accept = { decision: "accept", size_m: 4, patches: [{ at: [0, 0], size_m: 4, box: [0, 0, 5, 0], excess_m3: 5, by: ["a"] }, { at: [10, 0], size_m: 4, box: [6, 0, 10, 0], excess_m3: 5, by: ["a"] }] };
  const decisions = { "retaining_wall:w8": accept };
  // One patch from 0 to 10: each vertex inside one box grown by 1 m (the gap 5–6 too), its excess 10 the sum.
  assert.deepEqual(unsolvedSpots([item(withCovers(patch(10, 10), row(0, 10)))], decisions, 2).failing, []);
  assert.match(why(item(withCovers(patch(10, 10.6), row(0, 10))), decisions), /moves 10.6 m³ past the limit, past its accepted 10 m³/u);
  // Reaching 2 m past the second box.
  assert.match(why(item(withCovers(patch(12, 10), row(0, 12))), decisions), /reaches outside its accepted boxes 0, 0, 5, 0; 6, 0, 10, 0 grown by 1 m \(2 of its 25 field vertices, up to 1 m beyond\)/u);
  // Without its vertices (todo.json as written): its box must lie inside one accepted box grown by 1 m.
  const single = { ...accept, patches: [{ ...accept.patches[0], box: [0, 0, 10, 0], excess_m3: 10 }] };
  assert.deepEqual(unsolvedSpots([item(patch(10, 10))], { "retaining_wall:w8": single }, 2).failing, []);
  assert.deepEqual(unsolvedSpots([item(patch(11, 10))], { "retaining_wall:w8": single }, 2).failing, []);
  assert.match(why(item(patch(12, 10)), { "retaining_wall:w8": single }), /reaches outside its accepted box 0, 0, 10, 0 grown by 1 m \(its box, up to 1 m beyond\)/u);
});

test("a road's corner between two ways' fits is the nearer way's, whichever comes first by name", () => {
  for (const [near, far] of [["z", "a"], ["a", "z"]]) {
    const fit = fitOf({ [near]: [0, 19.9, 13, 13], [far]: [20.3, 40, 10, 10] });
    const field = gradedField({ surface: { vertexElevation: () => 10 }, gridM: 1, fit, lines: { [near]: [[0, 0], [19.9, 0]], [far]: [[20.3, 0], [40, 0]] }, roads: [rect(0, 40)], clip: square });
    // x = 20: on neither fit, 0.1 m from the near one's end, 0.3 m from the far one's.
    assert.deepEqual([0, 2.5].map((y) => field.causeAt([20, y])?.key), [near, near]);
    assert.equal(field.causeAt([20.5, 0])?.key, far);
  }
});

test("a patch is put to a wall's point diagonally off it within 15 m of its nearest vertex, not 15.5 m", () => {
  const field = fieldOf({ a: [0, 40, 13, 13], b: [60, 100, 10.5, 10.5] });
  const [patch] = field.movedPatches(2);
  // The patch's vertex farthest along (1, 1): every other vertex is farther from a point off it that way.
  let corner = [patch.xy[0], patch.xy[1]];
  for (let v = 0; v < patch.xy.length; v += 2) if (patch.xy[v] + patch.xy[v + 1] > corner[0] + corner[1]) corner = [patch.xy[v], patch.xy[v + 1]];
  const off = (d) => [corner[0] + d / Math.SQRT2, corner[1] + d / Math.SQRT2];
  const mouthAt = (d) => attributeMoves({ field, limit: 2, named, points: [{ item: "tunnel_mouth:w6:end", kind: "tunnel_mouth", points: [off(d)] }] }).sizes.get("tunnel_mouth:w6:end").patches.length;
  assert.deepEqual([mouthAt(14.5), mouthAt(15.5)], [1, 0]);
  // A wall's end there likewise.
  const wallAt = (d) => attributeMoves({ field, limit: 2, named, walls: [{ item: "retaining_wall:w8", lines: [[off(d), [off(d)[0] + 30, off(d)[1] + 30]]] }] }).sizes.get("retaining_wall:w8").patches.length;
  assert.deepEqual([wallAt(14.5), wallAt(15.5)], [1, 0]);
});
