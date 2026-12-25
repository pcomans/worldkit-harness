import { ribbonParts } from "../pipeline/lib/geometry.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { planVehicleEntrances } from "../pipeline/steps/plan-vehicle-entrances.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const door = { source_key: "n1", point: [0, 0], tags: { amenity: "parking_entrance" } };
const lane = { source_key: "w2", line: [[20, 0], [0, 0]], tags: { highway: "service", oneway: "yes" } };
function plan(node = door, way = lane, extra = {}, more = []) {
  return planVehicleEntrances({
    features: [node, way, ...more], roads: [{ feature: way, road_class: "vehicle", width_m: 5 }],
    buildings: [], openings: [], height: (x, y) => x * 0.15 + y * 0.03, inPlace: () => true, ...extra,
  });
}

test("a closed door spans the low end of either lane direction and leaves the approach clear", () => {
  const [gate] = plan();
  assert.deepEqual(plan(door, { ...lane, line: lane.line.toReversed() }), [gate]);
  assert.equal(gate.report.drop_m, 3);
  for (const solid of gate.solids) {
    assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap(g => g.triangles) }), []);
    for (const [x, , z] of solid.positions) assert.ok(x >= 0 && (x < 1 || Math.abs(z) >= 2));
  }
  const panel = gate.solids[0].positions;
  assert.ok(Math.min(...panel.map(p => p[1])) < -0.1 && Math.max(...panel.map(p => p[1])) > 2);
  assert.ok(Math.max(...panel.map(p => p[2])) >= 2 && Math.min(...panel.map(p => p[2])) <= -2);
});

test("service doors require a basement tag and unlevelled parking requires a descent", () => {
  const service = { ...door, tags: { entrance: "service", level: "-1", access: "private" } };
  assert.equal(plan(service).length, 1);
  assert.deepEqual(plan({ ...door, tags: { entrance: "service" } }), []);
  assert.deepEqual(plan(door, lane, { height: () => 3 }), []);
  assert.deepEqual(plan(door, lane, { height: x => -x * 0.15 }), []);
  assert.throws(() => plan(door, lane, { height: () => null }), /w2/);
});

test("through routes, ambiguous points, other openings and buildings remain clear", () => {
  const crossing = { ...lane, source_key: "w3", line: [[0, -8], [0, 0], [0, 8]] };
  const polygon = [[[0, -1], [2, -1], [2, 1], [0, 1]]];
  assert.deepEqual(plan(door, lane, {}, [crossing]), []);
  assert.deepEqual(plan(door, lane, {}, [door]), []);
  assert.deepEqual(plan(door, lane, { buildings: [{ drawn: [polygon] }] }), []);
  assert.deepEqual(plan(door, lane, { openings: [{ polygon }] }), []);
  assert.deepEqual(plan(door, { ...lane, tags: { ...lane.tags, tunnel: "building_passage" } }), []);
});

test("a building along one edge trims only that jamb, keeping the full centre clear", () => {
  const building = { drawn: [[[[0, -4], [20, -4], [20, -2.3], [0, -2.3]]]] };
  const [gate] = plan(door, lane, { buildings: [building] });
  assert.ok(gate);
  const z = gate.solids.flatMap(s => s.positions.map(p => p[2]));
  assert.ok(Math.max(...z) <= 2.3);
  assert.equal(Math.min(...z), -2.5);
});

test("an explicit basement remains mapped on a flat survey", () => {
  const service = { ...door, tags: { entrance: "service", level: "-1" } };
  assert.equal(plan(service, lane, { height: () => 5 }).length, 1);
});

test("a building passage stays open after passage classification", () => {
  assert.deepEqual(plan(door, { ...lane, passage: "building_passage" }), []);
});

const bank = (x, y) => x * 0.15 + Math.max(0, 3 - 0.2 * x) * Math.max(0, Math.min(1, (y - 2.5) / 3));

test("a raised bank gets one closed retaining face outside the lane, tapering out uphill", () => {
  const [plain] = plan();
  const [gate] = plan(door, lane, { height: bank });
  assert.equal(gate.report.retaining_walls?.length, 1);
  const added = gate.solids.slice(plain.solids.length);
  assert.ok(added.length);
  for (const s of added) {
    assert.equal(s.support, true);
    assert.equal(s.through, 2);
    assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap(g => g.triangles) }), []);
    for (const [x, , z] of s.positions) assert.ok(x <= 16 && z <= -2.5);
  }
  assert.deepEqual(plan(door, { ...lane, line: lane.line.toReversed() }, { height: bank }), [gate]);
  assert.equal(plain.report.retaining_walls, undefined);
});

test("a mapped side wall, building, adjacent road, opening or flight of steps takes precedence over an inferred bank", () => {
  const wall = { tags: { barrier: "retaining_wall" }, line: [[-5, 4], [30, 4]] };
  const shape = [[[0, 3], [19, 3], [19, 5], [0, 5]]];
  for (const [opts, features] of [
    [{}, [wall]],
    [{ buildings: [{ drawn: [shape] }] }, []],
    [{ openings: [{ polygon: shape }] }, []],
    [{}, [{ source_key: "w5", tags: { highway: "steps", width: "2" }, line: [[8, 3], [8, 7]] }]], // a flight up the bank
    [{ roads: [{ feature: lane, width_m: 5, road_class: "vehicle" }, { feature: { tags: {} }, parts: [[shape]] }] }, []],
  ]) {
    const [gate] = plan(door, lane, { height: bank, ...opts }, features);
    assert.ok(gate);
    assert.equal(gate.report.retaining_walls, undefined);
  }
});

const longBank = (x, y) => x * 0.15 + Math.max(0, Math.min(1, (y - 2.5) / 3)) * Math.min(3, (20 - x) * 0.65);

test("a long straight crest and its cap are closed after triangulation", () => {
  const [gate] = plan(door, lane, { height: longBank });
  assert.equal(gate.report.retaining_walls.length, 1);
  for (const s of gate.solids)
    assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap(g => g.triangles) }), []);
});

test("a turning ramp keeps the incoming segment clear", () => {
  const turn = { ...lane, line: [[20, 10], ...lane.line] };
  const roads = [{ feature: turn, road_class: "vehicle", width_m: 5, parts: ribbonParts(turn.line, 5) }];
  const [gate] = plan(door, turn, { height: longBank, roads });
  assert.equal(gate.report.retaining_walls?.length, 1);
  for (const s of gate.solids) for (const [x] of s.positions) assert.ok(x < 17.5);
});

test("a door below the street has concrete up to the ground behind it, and one at the street does not", () => {
  // The ramp comes down 3 m to the door; the ground behind stands 5 m over the sill.
  const cut = (x) => (x < 0 ? 5 : x * 0.15);
  const topOf = (gate) => Math.max(...gate.solids.flatMap((s) => s.positions.map((p) => p[1])));
  const [deep] = plan(door, lane, { height: cut });
  assert.ok(topOf(deep) >= 5 && topOf(deep) < 5.5, `${topOf(deep)}`);
  for (const solid of deep.solids) assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) }), []);
  const [level] = plan(door, lane, { height: (x) => Math.max(0, x) * 0.15 });
  assert.ok(topOf(level) < 3.4, `${topOf(level)}`);
  // No ground is known a little behind the door: what is known counts.
  const [edge] = plan(door, lane, { height: (x) => (x < -3 ? null : cut(x)) });
  assert.equal(topOf(edge), topOf(deep));
});

// A quarter turn of 12 m radius from the door, then straight on: 1.05 m between the points of the curve.
const curve = [...Array.from({ length: 19 }, (_, k) => [12 * Math.sin((k * Math.PI) / 36), 12 - 12 * Math.cos((k * Math.PI) / 36)]), [12, 25]];
const along = (x, y) => (y < 12 && x < 12 ? 12 * Math.atan2(x, 12 - y) : 12 * (Math.PI / 2) + (y - 12));

test("a curved ramp drawn in short segments gets its door, measured along the road", () => {
  const way = { ...lane, line: curve };
  const [gate, ...rest] = plan(door, way, { height: (x, y) => 0.12 * along(x, y) });
  assert.ok(gate, "no door on the curved ramp");
  assert.equal(rest.length, 0);
  assert.ok(Math.abs(gate.report.drop_m - 0.12 * along(12, 25)) < 0.05, `drop ${gate.report.drop_m}`);
  assert.deepEqual(plan(door, { ...way, line: curve.toReversed() }, { height: (x, y) => 0.12 * along(x, y) }), [gate]);
  for (const s of gate.solids)
    assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap(g => g.triangles) }), []);
});

test("a curved entrance on level ground, a climb to the door and a stub under 8 m stay without a door", () => {
  const way = { ...lane, line: curve };
  assert.deepEqual(plan(door, way, { height: () => 3 }), []);
  assert.deepEqual(plan(door, way, { height: (x, y) => -0.12 * along(x, y) }), []);
  assert.deepEqual(plan(door, { ...lane, line: curve.slice(0, 7) }, { height: (x, y) => 0.24 * along(x, y) }), []);
});

test("a cliff at the door is no ramp, however long the level road above it", () => {
  assert.deepEqual(plan(door, { ...lane, line: curve }, { height: (x, y) => Math.min(6, 2 * along(x, y)) }), []);
});

test("a cliff under a gentle rise, a hill further on and a gently climbing street are no ramps", () => {
  const way = { ...lane, line: [[60, 0], [1, 0], [0, 0]] };
  for (const height of [(x) => Math.min(6, 2 * x) + 0.01 * x, (x) => 0.06 * Math.max(0, x - 30), (x) => 0.03 * x]) assert.deepEqual(plan(door, way, { height }), []);
  assert.equal(plan(door, way, { height: (x) => Math.min(3, 0.15 * x) }).length, 1);
});
