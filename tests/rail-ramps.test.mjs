// Where a railway in a cutting goes underground (plan-rail-ramps.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { planBankWalls } from "../pipeline/lib/bank-walls.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { unsolvedSpots } from "../pipeline/lib/unsolved.mjs";
import { cuttingRoads, planRailRamps, railSpots } from "../pipeline/steps/plan-rail-ramps.mjs";

// Two tracks 8 m apart come up out of a tunnel at x = 0 and reach the street at x = 100.
const rail = (key, y, tags = {}) => ({ source_key: key, line: [[0, y], [50, y], [100, y]], tags: { railway: "light_rail", cutting: "yes", ...tags } });
const tunnel = (key, y) => ({ source_key: key, line: [[-60, y], [0, y]], tags: { railway: "light_rail", tunnel: "yes", layer: "-2" } });
const features = [rail("w1", 0), rail("w2", 8), tunnel("w3", 0), tunnel("w4", 8)];
// The street lies at 5 m; the trench is 14 m wide and 5 m deep at the tunnel.
const height = (x, y) => (x < 0 || x > 100 || y < -3 || y > 11 ? 5 : x / 20);
const plan = (rest = {}) => planRailRamps({ features, height, inPlace: () => true, buildings: [], roads: [], openings: [], ...rest });
const across = (solid, axis) => solid.positions.map((p) => p[axis]);

test("two tracks in one trench get one closed, dark tunnel mouth from side to side", () => {
  const { mouths, refused } = plan();
  assert.equal(mouths.length, 1, JSON.stringify(refused));
  const [{ report, solids, footprint }] = mouths;
  assert.deepEqual(report.ways, ["w1", "w2"]);
  assert.ok(Math.abs(report.depth_m - 5) < 0.2);
  for (const solid of solids) assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) }), []);
  const z = solids.flatMap((s) => across(s, 2)), y = solids.flatMap((s) => across(s, 1));
  assert.ok(Math.min(...z) <= -11 && Math.max(...z) >= 3, `${Math.min(...z)} ${Math.max(...z)}`);
  assert.ok(Math.min(...y) < 0 && Math.max(...y) > 5);
  // It stands at the tunnel's end, off the track in the open.
  assert.ok(footprint[0].every(([x]) => x < 1.5));
});

test("the way's direction does not matter", () => {
  const turned = features.map((f) => ({ ...f, line: f.line.toReversed() }));
  assert.deepEqual(plan({ features: turned }).mouths[0].footprint, plan().mouths[0].footprint);
});

test("the mouth stands where the ground closes, also some metres from the mapped joint", () => {
  const { mouths } = plan({ height: (x, y) => height(x - 12, y) });
  assert.equal(mouths.length, 1);
  assert.ok(mouths[0].footprint[0].every(([x]) => x > 7 && x < 13.5), JSON.stringify(mouths[0].footprint));
});

// A 5 m deep ramp's floor whose lowest point lies `low` metres out from the joint, climbing back over `climb`.
const ramp = ({ low = 0, climb = 1, half = 5, middle = 0, flat = 0 }) => (x, y, street = 5) => {
  const bank = Math.max(0, Math.min(1, (Math.abs(y - middle) - half + 2) / 2));
  const floor = x < low ? Math.max(0, 1 - (low - x) / climb) : x < low + flat ? 1 : Math.max(0, 1 - (x - low - flat) / 70);
  return street - 5 * floor * (1 - bank);
};
const single = [rail("w1", 0), tunnel("w3", 0)];
const front = (m) => Math.max(...m.footprint[0].map(([x]) => x));

test("the mouth stands at the inner end of the lowest floor: far from the joint, along a level floor, on a sloping street", () => {
  const one = (h) => { const { mouths, refused } = plan({ features: single, height: h }); assert.equal(mouths.length, 1, JSON.stringify(refused)); return mouths[0]; };
  for (const low of [24, 32, 40]) {
    const m = one(ramp({ low, climb: 16 }));
    assert.ok(Math.abs(front(m) - low) < 3 && m.report.depth_m > 4.5, `${low}: ${front(m)} ${m.report.depth_m}`);
  }
  assert.ok(Math.abs(front(one(ramp({ flat: 28 })))) < 3);
  for (const fall of [0.03, 0.06]) {
    const m = one((x, y) => ramp({ low: 24, climb: 16 })(x, y, 5 + fall * x));
    assert.ok(Math.abs(front(m) - 24) < 4, `${fall}: ${front(m)}`);
    // Its cover goes down with the street.
    const lid = m.solids[0].positions;
    assert.ok(Math.max(...lid.map((q) => q[1])) < 5 + fall * Math.max(...lid.map((q) => q[0])) + 0.3);
  }
  const m = one((x, y) => ramp({})(x, y, 5 + 0.05 * Math.abs(y)));
  assert.ok(m.report.width_m < 12, `${m.report.width_m}`);
});

test("a track climbing into its tunnel keeps its open cutting, and a street sloping across it is closed from side to side", () => {
  for (const climb of [0.01, 0.03]) {
    const height = (x, y) => (x < 0 || Math.abs(y) > 4 ? 6 : climb * Math.max(0, 40 - x) + Math.max(0, x - 40) / 10);
    const { mouths, refused } = plan({ features: single, height });
    assert.equal(mouths.length, 1, JSON.stringify(refused));
    assert.ok(Math.abs(front(mouths[0])) < 2.5, `${climb}: ${front(mouths[0])}`);
  }
  const { mouths } = plan({ features: single, height: (x, y) => (x < 0 || Math.abs(y) > 6 ? 6 + 0.25 * y : x / 20) });
  assert.ok(mouths[0].report.width_m >= 12, `${mouths[0].report.width_m}`);
});

test("staggered tracks each get a mouth over their own half of the trench", () => {
  const [a, b] = [ramp({ low: 12 }), ramp({ middle: 10 })];
  // One trench 20 m wide; the first track's half of it closes 12 m earlier.
  const both = (x, y) => (y < 5 ? (x < 12 ? 5 : y < -3 ? a(x, y) : x / 20) : (x < 0 ? 5 : y > 13 ? b(x, y) : x / 20));
  const { mouths } = plan({ features: [rail("w1", 0), rail("w2", 10), tunnel("w3", 0), tunnel("w4", 10)], height: both });
  assert.equal(mouths.length, 2);
  for (const [k, [x, lo, hi]] of [[12, -6, 6], [0, 4, 16]].entries()) {
    assert.ok(Math.abs(front(mouths[k]) - x) < 2.5);
    assert.ok(mouths[k].footprint[0].every(([, y]) => y >= lo && y <= hi), JSON.stringify(mouths[k].footprint));
  }
});

test("a cutting that joins no tunnel, a shallow one and one under a building get no mouth, and are listed", () => {
  assert.deepEqual(plan({ features: features.slice(0, 2) }), { mouths: [], refused: [] });
  const shallow = plan({ height: (x, y) => height(x, y) / 5 + 4 });
  assert.equal(shallow.mouths.length, 0);
  assert.match(shallow.refused[0].why, /deep/);
  const under = plan({ buildings: [{ drawn: [[[[-20, -20], [20, -20], [20, 20], [-20, 20]]]] }] });
  assert.equal(under.mouths.length, 0);
  assert.match(under.refused[0].why, /building/);
});

test("a road over the tunnel leaves its mouth, and gets no cover through it; a road at the mouth refuses it", () => {
  const road = (x0, x1) => [{ parts: [[[[[x0, -20], [x1, -20], [x1, 20], [x0, 20]]]]] }];
  const height = ramp({ low: 24, climb: 16 });
  const { mouths } = plan({ features: single, height, roads: road(5, 16) });
  assert.equal(mouths.length, 1);
  for (const solid of mouths[0].solids) assert.ok(across(solid, 0).every((x) => x >= 16), `${across(solid, 0)}`);
  assert.ok(mouths[0].footprint[0].every(([x]) => x >= 16));
  assert.match(plan({ features: single, height, roads: road(20, 30) }).refused[0].why, /road/);
});

test("the cutting's sides get the walls a road's banks get, open at the tunnel", () => {
  const [mouth] = plan().mouths;
  const walls = planBankWalls({ roads: cuttingRoads(features), height, survey: height, inPlace: () => true, obstacles: [[mouth.footprint]], barriers: [], rails: [] });
  assert.deepEqual(walls.map((w) => w.report.way).sort(), ["w1", "w2"]);
  assert.ok(walls.every((w) => w.report.length_m > 60));
  assert.deepEqual(cuttingRoads([rail("w1", 0, { cutting: "no" }), tunnel("w3", 0)]), []);
});

test("a ramp left without its tunnel mouth fails the build, and one with a mouth does not", () => {
  const refused = plan({ features: single, height: () => 5 });
  const [spot, ...rest] = railSpots(refused, single, () => false);
  assert.deepEqual([spot.id, spot.at, rest.length], ["tunnel_mouth:w1:start", [0, 0], 0]);
  const failing = (decisions, onPiece = false) => unsolvedSpots(railSpots(refused, single, () => onPiece), decisions, 2).failing;
  const [failed] = failing({});
  assert.match(failed.failing, /without a tunnel mouth: .*deep/);
  assert.deepEqual(failing({ [spot.id]: failed.to_accept }), []); // as the build prints it
  assert.deepEqual(failing({}, true), []); // a hand-made piece stands there
  assert.deepEqual(railSpots(plan(), features, () => false), []);
});
