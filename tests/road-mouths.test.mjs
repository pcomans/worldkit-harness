// Where a mapped road goes into a tunnel (plan-road-mouths.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { noteRoadMouths, planRoadMouths } from "../pipeline/steps/plan-road-mouths.mjs";

// A road and its sidewalk run west into a tunnel at x = 0, under a building.
const way = (key, y, from, to, tags) => ({ source_key: key, line: [[from, y], [to, y]], tags });
const pair = (key, y, highway) => [way(`${key}t`, y, -80, 0, { highway, tunnel: "yes", layer: "-1" }), way(key, y, 0, 60, { highway })];
const square = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const building = (...at) => ({ feature: { tags: { building: "yes" } }, drawn: square(...at) });
const house = building(-40, -10, 0, 14);
const roadOf = (f, half = 3.5) => ({ feature: f, road_class: "vehicle", parts: [square(Math.min(...f.line.map((p) => p[0])), f.line[0][1] - half, Math.max(...f.line.map((p) => p[0])), f.line[0][1] + half)] });
const plan = ({ features = [...pair("w1", 0, "primary"), ...pair("w2", 7, "footway")], buildings = [house], height = () => 5, ...rest } = {}) => planRoadMouths({
  features, buildings, height, inPlace: () => true, taken: [], structures: { ways: new Map(features.filter((f) => f.tags.tunnel || f.tags.bridge).map((f) => [f.source_key, f.tags.tunnel ? "tunnel" : "bridge"])) },
  roads: features.filter((f) => f.tags.highway === "primary" && !f.tags.tunnel).map((f) => roadOf(f)), ...rest,
});
const xs = (front) => front.footprint[0].map(([x]) => x), ys = (front) => front.footprint[0].map(([, y]) => y);

test("a road and its sidewalk that go under a building share one closed front on its face", () => {
  const { fronts, refused } = plan();
  assert.equal(fronts.length, 1, JSON.stringify(refused));
  assert.deepEqual(fronts[0].report.ways.toSorted(), ["w1t", "w2t"]);
  assert.ok(Math.abs(Math.min(...xs(fronts[0]))) <= 0.5 && Math.max(...xs(fronts[0])) <= 1.1, String(xs(fronts[0])));
  for (const s of fronts[0].solids) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap((g) => g.triangles) }), []);
  const y = fronts[0].solids.flatMap((s) => s.positions.map((p) => p[1]));
  assert.ok(Math.min(...y) < 5 && Math.max(...y) > 9.6);
});

test("the way's direction does not matter", () => {
  const turned = [...pair("w1", 0, "primary"), ...pair("w2", 7, "footway")].map((f) => ({ ...f, line: f.line.toReversed() }));
  assert.deepEqual(plan({ features: turned }).fronts[0].footprint, plan().fronts[0].footprint);
});

test("a hillside covers a road as a building does, also some metres into it", () => {
  const { fronts } = plan({ buildings: [], height: (x) => 5 + Math.max(0, -x - 4) });
  assert.equal(fronts.length, 1);
  assert.ok(Math.abs(Math.min(...xs(fronts[0])) + 6.5) < 0.7, String(xs(fronts[0])));
});

test("a road tunnel nothing covers gets no front and fails its spot, unless a piece stands there", () => {
  const planned = plan({ buildings: [] });
  assert.equal(planned.fronts.length, 0);
  const item = () => ({ kind: "tunnel_mouth", id: "tunnel_mouth:w1t:end", at: [0, 0], did: "left a gap" });
  const [open, pieced] = [item(), item()];
  noteRoadMouths([open], planned, () => false);
  noteRoadMouths([pieced], planned, () => true);
  assert.match(open.problem, /without a front/);
  assert.equal(pieced.problem, undefined);
});

test("a path alone, a building passage and a tunnel that goes on get no front", () => {
  assert.deepEqual(plan({ features: pair("w2", 7, "footway") }), { fronts: [], refused: [] });
  const passage = pair("w1", 0, "primary");
  passage[0].tags.tunnel = "building_passage";
  assert.deepEqual(plan({ features: passage }), { fronts: [], refused: [] });
  const on = [way("w1t", 0, -80, 0, { highway: "primary", tunnel: "yes" }), way("w3t", 0, 0, 60, { highway: "primary", tunnel: "yes" })];
  assert.deepEqual(plan({ features: on }).fronts, []);
});

test("a front keeps off a road that runs past it: the sidewalk's opening gives way, the road's does not", () => {
  const past = way("w9", 10, -60, 60, { highway: "primary" }), features = [...pair("w1", 0, "primary"), ...pair("w2", 7, "footway")];
  const clear = plan({ features, roads: [roadOf(features[1]), roadOf(past)] });
  assert.equal(clear.fronts.length, 1);
  assert.ok(Math.max(...ys(clear.fronts[0])) <= 6.51, String(ys(clear.fronts[0])));
  assert.match(plan({ features, roads: [roadOf(features[1]), roadOf({ ...past, line: [[-60, 5], [60, 5]] })] }).refused[0].why, /another road/);
});

test("a front does not stand in something else", () => {
  const { fronts, refused } = plan({ taken: [{ what: "the piece p1", shape: square(-1, -1, 2, 1) }] });
  assert.equal(fronts.length, 0);
  assert.match(refused[0].why, /the piece p1 is there/);
});

const face = (front) => Math.min(...xs(front));
test("the front stands where the tunnel's own cover starts, not at what lies across the road", () => {
  for (const [what, across] of [["a house opposite", building(9, -10, 11.5, 10)], ["a deep one", building(9, -10, 40, 10)], ["a canopy", { ...building(-2, -10, 11, 10), feature: { tags: { building: "roof" } } }]])
    assert.ok(Math.abs(face(plan({ buildings: [house, across] }).fronts[0])) <= 0.5, what);
  assert.ok(Math.abs(face(plan({ buildings: [building(-40, -10, 6, 14)] }).fronts[0]) - 6) <= 0.5, "a building that reaches out over the road");
});

test("roads side by side whose ends lie apart share the front of the outer one, in any order", () => {
  const far = [way("w5t", 10, -80, 5, { highway: "primary", tunnel: "yes" }), way("w5", 10, 5, 60, { highway: "primary" })], near = pair("w1", 0, "primary");
  const slanted = { feature: { tags: { building: "yes" } }, drawn: [[[[-40, -10], [-5, -10], [0, 0], [5, 10], [7, 14], [-40, 14]]]] };
  for (const features of [[...near, ...far], [...far, ...near]]) {
    const { fronts, refused } = plan({ features, buildings: [slanted] });
    assert.equal(fronts.length, 1, JSON.stringify(refused));
    assert.ok(Math.abs(face(fronts[0]) - 5) <= 0.6, String(face(fronts[0])));
  }
});

test("a tunnel that leads onto a bridge is left without a front, and one into another tunnel is no end", () => {
  const onto = (tags) => [way("w1t", 0, -80, 0, { highway: "primary", tunnel: "yes" }), way("w1", 0, 0, 60, { highway: "primary", ...tags })];
  assert.match(plan({ features: onto({ bridge: "yes" }) }).refused[0].why, /bridge/);
  const features = onto({});
  assert.deepEqual(plan({ features, structures: { ways: new Map([["w1t", "tunnel"], ["w1", "tube"]]) } }), { fronts: [], refused: [] });
});

test("an underground road that ends at stairs is no road end", () => {
  assert.deepEqual(plan({ features: [way("w1t", 0, -80, 0, { highway: "service", tunnel: "yes" }), way("w4", 0, 0, 9, { highway: "steps" })] }), { fronts: [], refused: [] });
});

test("openings of almost one height still make closed solids", () => {
  const features = [...pair("w1", 0, "primary"), ...pair("w5", 9, "primary")];
  const { fronts } = plan({ features, height: (x, y) => 5 + y * 3e-6 });
  assert.equal(fronts.length, 1);
  for (const s of fronts[0].solids) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap((g) => g.triangles) }), []);
});

test("the tunnel's own road does not block it where the map splits it", () => {
  const features = [way("w1t", 0, -80, 0, { highway: "primary", tunnel: "yes" }), way("w1", 0, 0, 5, { highway: "primary" }), way("w6", 0, 5, 60, { highway: "primary" })];
  assert.equal(plan({ features, buildings: [building(-40, -10, 6, 14)] }).fronts.length, 1);
});

test("the place's end is no cover, also below the sea", () => {
  assert.match(plan({ buildings: [], height: () => -3, inPlace: ([x]) => x > -6 }).refused[0].why, /starts to cover/);
});

test("tunnels with a lane between them each have their own front", () => {
  const lane = way("w7", 5.25, -60, 60, { highway: "service" });
  const two = [...pair("w1", 0, "primary"), ...pair("w5", 10.5, "primary"), lane], { fronts, refused } = plan({ features: two, roads: [roadOf(two[1]), roadOf(two[3]), roadOf(lane, 1)] });
  assert.deepEqual([fronts.map((f) => f.report.ways[0]).toSorted(), refused], [["w1t", "w5t"], []]);
  for (const f of fronts) assert.ok(Math.max(...ys(f)) <= 4.26 || Math.min(...ys(f)) >= 6.24, String(ys(f)));
  // A path's tunnel beyond the lane is left out.
  const path = [...pair("w1", 0, "primary"), ...pair("w2", 8, "footway"), lane];
  assert.deepEqual(plan({ features: path, roads: [roadOf(path[1]), roadOf(lane, 1)] }).fronts.map((f) => f.report.ways), [["w1t"]]);
});

test("a lane that leaves the road before the tunnel and runs back past it is not walled off", () => {
  const features = pair("w1", 0, "primary"), lane = { source_key: "w8", line: [[8, 0], [4, 5], [-60, 5]], tags: { highway: "service" } };
  const road = [{ ...features[1], line: [[0, 0], [8, 0], [60, 0]] }];
  assert.match(plan({ features: [features[0], ...road], roads: [roadOf(road[0]), { feature: lane, road_class: "vehicle", parts: [square(-60, 3, 6, 8)] }] }).refused[0].why, /another road/);
});

test("a front lies on its building's face, with no gap behind it", () => {
  for (const x of [-3, 0, 0.4, 3]) {
    const f = face(plan({ buildings: [building(-40, -10, x, 14)] }).fronts[0]);
    assert.ok(f <= x + 1e-9 && f > x - 0.11, `${x} ${f}`);
  }
});

test("a tunnel that comes out on a pedestrian street has a front", () => {
  assert.equal(plan({ features: [way("w1t", 0, -80, 0, { highway: "primary", tunnel: "yes" }), way("w4", 0, 0, 60, { highway: "pedestrian" })] }).fronts.length, 1);
});

test("only the end that has a front is said to have one", () => {
  const items = ["end", "start"].map((end) => ({ kind: "tunnel_mouth", id: `tunnel_mouth:w1t:${end}`, at: [0, 0], did: "left a gap" }));
  noteRoadMouths(items, plan(), () => false);
  assert.match(items[0].did, /front stands there/);
  assert.equal(items[1].did, "left a gap");
});
