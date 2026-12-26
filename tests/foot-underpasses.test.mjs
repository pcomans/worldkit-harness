// A short foot tunnel through a bank, built to be walked through (plan-foot-underpasses.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { pointInRing } from "../pipeline/lib/geometry.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { blendAprons } from "../pipeline/steps/plan-entrances.mjs";
import { noteFootUnderpasses, planFootUnderpasses } from "../pipeline/steps/plan-foot-underpasses.mjs";
import { START_ROAD } from "./fixtures/structures/fixtures.mjs";
import { builds, sample } from "./fixtures/structures/tube-readers.mjs";

// A road runs north on a bank 3.5 m high, 12 m wide on top, its sides 2 m wide. A path runs east under it.
const bank = (high, foot = 5) => (x) => foot + high * Math.max(0, Math.min(1, (8 - Math.abs(x)) / 2));
const way = (key, line, tags) => ({ source_key: key, line, tags });
const tunnel = (line = [[-8, 0], [8, 0]], tags = {}) => way("w1", line, { highway: "footway", tunnel: "yes", layer: "-1", ...tags });
const paths = [way("w2", [[-40, 0], [-8, 0]], { highway: "footway" }), way("w3", [[8, 0], [40, 0]], { highway: "footway" })];
const road = { feature: way("w4", [[0, -50], [0, 50]], { highway: "secondary", bridge: "yes" }), road_class: "vehicle", parts: [[[[[-3, -50], [3, -50], [3, 50], [-3, 50]]]]] };
const plan = ({ features = [tunnel(), ...paths, road.feature], height = bank(3.5), ...rest } = {}) => planFootUnderpasses({
  features, height, inPlace: () => true, taken: [], roads: [road],
  structures: { ways: new Map(features.filter((f) => f.tags.tunnel || f.tags.bridge).map((f) => [f.source_key, f.tags.tunnel ? "tunnel" : "bridge"])) }, ...rest,
});
const only = (planned) => { assert.equal(planned.underpasses.length, 1, JSON.stringify(planned.refused)); return planned.underpasses[0]; };
const why = (options) => { const { underpasses, refused } = plan(options); assert.equal(underpasses.length, 0); return refused[0].why; };
/** The heights at which the solids are entered and left on a vertical line. */
const cuts = (solids, [px, py]) => solids.flatMap(({ positions, groups }) => groups.flatMap(({ triangles }) => triangles).flatMap((t) => {
  const [a, b, c] = t.map((i) => positions[i]), d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
  if (Math.abs(d) < 1e-9) return [];
  const u = ((px - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (-py - a[2])) / d, v = ((b[0] - a[0]) * (-py - a[2]) - (px - a[0]) * (b[2] - a[2])) / d;
  return u >= 0 && v >= 0 && u + v <= 1 ? [a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1])] : [];
})).sort((p, q) => p - q);

test("a path under a road on a bank gets a clear way through, its floor level with the ground at both ends", () => {
  const u = only(plan());
  for (const s of u.solids) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap((g) => g.triangles) }), []);
  for (let x = -7.9; x < 8; x += 0.37) for (const y of [-1.43, 0.01, 1.43]) {
    const at = cuts(u.solids, [x, y]), floor = at.filter((z) => z < 5.5).at(-1), ceiling = at.find((z) => z > 5.5);
    assert.ok(Math.abs(floor - 5) < 0.05, `floor ${floor} at ${x}`);
    assert.ok(ceiling - floor >= 2.399, `ceiling ${ceiling} at ${x}`);
  }
});

test("the ground is opened at the two ends alone, and no farther than the portal hides", () => {
  const u = only(plan());
  const opened = (x, y) => u.openings.some((o) => pointInRing([x, y], o.polygon[0]));
  assert.equal(u.openings.length, 2);
  for (let x = -5.9; x < 6; x += 0.2) assert.ok(!opened(x, 0), `opened at ${x}`);
  for (const o of u.openings) for (const [x, y] of o.polygon[0]) {
    const top = cuts(u.solids, [x - Math.sign(x) * 0.02 * (Math.abs(x) < 7.5 ? -1 : 1), y * 0.98]).at(-1);
    assert.ok(top > bank(3.5)(x), `the ground at ${x}, ${y} stands over the portal`);
  }
});

test("a bank too low for the way through and its roof is left as it is, and says so", () => {
  assert.match(why({ height: bank(2.6) }), /at its ends does not lie 2.7 m under/);
});

test("the way's direction does not matter, nor a slope the path can climb", () => {
  const turned = only(plan({ features: [tunnel([[8, 0], [-8, 0]]), ...paths, road.feature] }));
  assert.equal(turned.report.length_m, only(plan()).report.length_m);
  const sloped = only(plan({ height: (x) => bank(4)(x) + x * 0.03 }));
  assert.ok(sloped.report.floor_m[1] > sloped.report.floor_m[0] + 0.4);
});

test("a path that dips to the way in, or stairs down to it, get their way through", () => {
  const dips = (x) => bank(3.5)(x) + 0.12 * Math.max(0, Math.abs(x) - 8);
  assert.ok(only(plan({ height: dips })).report.floor_m.every((h) => Math.abs(h - 5) < 0.05));
  only(plan({ features: [tunnel(), paths[0], way("w3", [[8, 0], [12, 0]], { highway: "steps" }), road.feature] }));
});

test("a tunnel that bends, branches, goes on, or is long is left as it is", () => {
  assert.match(why({ features: [tunnel([[-8, 0], [0, 2], [8, 0]]), ...paths] }), /bends/);
  assert.match(why({ features: [tunnel([[-8, 0], [0, 0], [8, 0]]), ...paths, way("w5", [[0, 0], [0, 9]], { highway: "footway" })] }), /another way joins/);
  assert.match(why({ features: [tunnel(), paths[0], way("w3", [[8, 0], [40, 0]], { highway: "footway", tunnel: "yes" })] }), /no path or stairs in the open/);
  assert.match(why({ features: [tunnel([[-30, 0], [30, 0]])] }), /60 m long/);
  assert.deepEqual(plan({ features: [tunnel(undefined, { tunnel: "building_passage" }), ...paths] }), { underpasses: [], refused: [] });
});

test("a bank so gentle that the way in would be a long trench is left as it is", () => {
  assert.match(why({ features: [tunnel([[-18, 0], [18, 0]]), ...paths.map((p) => ({ ...p, line: p.line.map(([x, y]) => [Math.abs(x) === 8 ? x * 2.25 : x, y]) }))], height: (x) => 5 + 3.5 * Math.max(0, Math.min(1, (18 - Math.abs(x)) / 14)) }), /trench/);
});

test("where the map draws the tunnel longer than its bank, the path goes on to the portal", () => {
  const u = only(plan({ features: [tunnel([[-14, 0], [14, 0]]), ...paths.map((p) => ({ ...p, line: p.line.map(([x, y]) => [Math.abs(x) === 8 ? x * 1.75 : x, y]) }))] }));
  assert.ok(u.report.from_mapped_end_m.every((m) => m < -4));
  for (const [k, { pavement }] of u.aprons.entries()) for (const x of [8.5, 11, 13.9]) assert.ok(pointInRing([k ? x : -x, 0], pavement.polygon[0]), `no path at ${x}`);
});

test("an open end gives way to a road, a building or water there", () => {
  const near = { ...road, parts: [[[[[-9, -50], [9, -50], [9, 50], [-9, 50]]]]] };
  assert.match(why({ roads: [near] }), /the road w4 is at its start/);
  assert.match(why({ taken: [{ what: "the building w9", shape: [[[[7, -5], [12, -5], [12, 5], [7, 5]]]] }] }), /the building w9 is at its end/);
});

test("the ground in front of each end meets the floor", () => {
  const height = (x) => bank(3.5)(x) + 0.06 * Math.sin(x * 3), u = only(plan({ height }));
  for (const [k, { blend, pavement }] of u.aprons.entries()) {
    const vertices = [-1.45, 0, 1.45].map((across) => ({ point: [0, 1].map((i) => 1000 * (blend.origin[i] + across * blend.d[i])), height: 9 }));
    const far = { point: pavement.polygon[0].reduce((p, q) => (Math.abs(q[0]) > Math.abs(p[0]) ? q : p)).map((v) => v * 1000), height: 9 };
    blendAprons({ vertices: [...vertices, far], triangles: [] }, u.aprons);
    for (const v of vertices) assert.ok(Math.abs(v.height - u.report.floor_m[k]) < 0.001);
    assert.equal(far.height, 9);
  }
});

test("its ends are no gap in the list of unsolved spots", () => {
  const items = [{ kind: "tunnel_mouth", id: "tunnel_mouth:w1:start", did: "left a gap" }, { kind: "tunnel_mouth", id: "tunnel_mouth:w8:end", did: "left a gap" }];
  noteFootUnderpasses(items, plan());
  assert.deepEqual(items.map((i) => i.did), ["built an underpass to walk through", "left a gap"]);
});

test("built, one can walk through at every near level, across the side of a tile, and drive over it", { timeout: 900_000 }, async () => {
  // The west end lies on the side of a tile, at x = 63.
  const b = await builds({
    ways: {
      w1: { tags: { highway: "footway", tunnel: "yes", layer: "-1" }, nodes: [[62, 0], [78, 0]] },
      w2: { tags: { highway: "footway" }, nodes: [[10, 0], [62, 0]] }, w3: { tags: { highway: "footway" }, nodes: [[78, 0], [140, 0]] },
      w4: { tags: { highway: "secondary" }, nodes: [[70, -40], [70, 40]] }, w900094: START_ROAD,
    },
    ground: (x, y) => 10 + 3.5 * Math.max(0, Math.min(1, (8 - Math.abs(x - 70)) / 2, (55 - y) / 10)),
  }, { lattice: "C" });
  assert.deepEqual([b.todo.foot_underpasses.built.map((u) => u.way), b.todo.foot_underpasses.refused], [["w1"], []]);
  assert.ok(b.todo.items.filter((i) => i.kind === "tunnel_mouth").every((i) => /walk through/.test(i.did)));
  for (const level of [0, 1, 2]) for (const y of [-1.2, 0.01, 1.2]) {
    let before = null;
    for (let x = 52.03; x < 88; x += 0.29) {
      const all = sample(b, [x, y], level), floor = all.find((q) => q.facing === "up" && q.z < 11.2), over = all.filter((q) => q.z > (floor?.z ?? 0) + 0.02).at(-1);
      assert.ok(floor && Math.abs(floor.z - (before ?? 10)) < 0.1, `level ${level}: no floor at ${x}, ${y}: ${JSON.stringify(all)}`);
      assert.ok(!over || over.z - floor.z > 2.35, `level ${level}: ${over?.z} over the floor at ${x}, ${y}`);
      before = floor.z;
    }
    assert.ok(Math.abs(sample(b, [70, y], level)[0].z - 13.5) < 0.1);
  }
});
