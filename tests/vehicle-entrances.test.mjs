import test from "node:test";
import assert from "node:assert/strict";
import { planVehicleEntrances } from "../pipeline/steps/plan-vehicle-entrances.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const door = { source_key: "n1", point: [0, 0], tags: { amenity: "parking_entrance" } };
const lane = { source_key: "w2", line: [[20, 0], [0, 0]], tags: { highway: "service", oneway: "yes" } };
// A building over the entrance, a metre behind the road's end.
const house = { drawn: [[[[-9, -4], [-1, -4], [-1, 4], [-9, 4]]]] };
const planned = (node = door, way = lane, extra = {}, more = []) => planVehicleEntrances({
  features: [node, way, ...more], roads: [{ feature: way, road_class: "vehicle", width_m: 5 }],
  buildings: [], openings: [], height: (x, y) => x * 0.15 + y * 0.03, inPlace: () => true, garages: new Set(), ...extra,
});
function plan(node, way, { buildings = [], ...extra } = {}, more) {
  const { gates, left } = planned(node, way, { ...extra, buildings: [house, ...buildings] }, more);
  assert.deepEqual([left, gates.filter((gate) => gate.open)], [[], []]);
  return gates;
}
const closed = ({ solids }) => {
  for (const s of solids) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap((g) => g.triangles) }), []);
};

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

// A ramp that comes down 3 m to its end; the ground behind stands `deep` over it.
const cutInto = (deep) => (x) => (x < 0 ? deep : x * 0.15);
const heights = (solid) => [Math.min(...solid.positions.map((p) => p[1])), Math.max(...solid.positions.map((p) => p[1]))];
const coloured = (gate, colour) => gate.solids.filter((s) => s.groups.some((g) => `#${g.colour.map((v) => v.toString(16).padStart(2, "0")).join("")}` === colour));

test("with no building over it a ramp ends in a dark opening under a guard wall, not in a door", () => {
  for (const [deep, opening] of [[5, 2.65], [2.6, 2.35 - 0.1425], [1.5, 2.1]]) {
    const { gates: [gate, ...rest], left } = planned(door, lane, { height: cutInto(deep) });
    assert.deepEqual([gate.open, rest.length, left], [true, 0, []]);
    closed(gate);
    assert.equal(coloured(gate, "#515c65").length + coloured(gate, "#303a42").length, 0, "a roller door in the open");
    assert.ok(Math.abs(gate.report.opening_m - opening) < 0.002, `${deep}: ${gate.report.opening_m}`);
    assert.ok(Math.abs(heights(coloured(gate, "#16191b")[0])[1] - 0.95 * 0.15 - gate.report.opening_m) < 0.002);
    assert.match(gate.report.invented, /dark opening/u);
    // The beam goes up to the ground behind, and on over it as high as a guard: no more.
    assert.ok(Math.abs(Math.max(...gate.solids.map((s) => heights(s)[1])) - (deep + 1.05)) < 1e-3);
  }
});

test("a building within 2 m behind the entrance stands over it, one farther off does not", () => {
  const behind = (m) => ({ drawn: [[[[-20, -4], [-m, -4], [-m, 4], [-20, 4]]]] });
  const openAt = (m) => planned(door, lane, { height: cutInto(3), buildings: [behind(m)] }).gates.map((g) => g.open);
  assert.deepEqual([openAt(1.5), openAt(3)], [[false], [true]]);
  // Nor does a neighbour whose side wall only reaches into the road's guessed width behind its end.
  const beside = { drawn: [[[[-3, 2.4], [0.1, 2.4], [0.1, 8], [-3, 8]]]] };
  assert.deepEqual(planned(door, lane, { height: cutInto(3), buildings: [beside] }).gates.map((g) => g.open), [true]);
});

test("where the ground behind is too low for an opening nothing is drawn, and the entrance is listed", () => {
  const { gates, left } = planned(door, lane, { height: cutInto(1.2) });
  assert.deepEqual([gates, left.map(({ entrance, way }) => [entrance, way])], [[], [["n1", "w2"]]]);
  assert.match(left[0].why, /too low for an opening/u);
});

test("an opening is set into its bank: ground that rises only farther back, or only to the side, leaves none", () => {
  const drawn = (rise) => planned(door, lane, { height: (x, y) => (x < 0 ? rise(-x, y) : x * 0.15) }).gates.length;
  assert.equal(drawn((back) => Math.min(3, back * 0.4)), 1, "a bank that stands 1.2 m high 3 m back");
  assert.equal(drawn((back) => Math.min(3, back * 0.36)), 0, "one that stands 1.08 m high there, and higher behind");
  assert.equal(drawn((back, y) => (y > 1 ? 3 : 0.3)), 0, "a bank behind one side alone");
});

test("the guard stands on the ground right behind the opening, not on a hill farther back", () => {
  const { gates: [gate] } = planned(door, lane, { height: (x) => (x < 0 ? 3 - 0.5 * x : x * 0.15) });
  assert.ok(Math.abs(Math.max(...gate.solids.map((s) => heights(s)[1])) - (3.5 + 1.05)) < 1e-3);
});

test("over a garage a roof covers the ground that climbs to the street behind the opening, flush with the street", () => {
  const climbing = { height: (x) => (x < 0 ? Math.min(4, -2.2 * x) : x * 0.15) };
  const reach = (gate) => gate.solids.filter((s) => Math.min(...s.positions.map((p) => p[0])) < -1.9);
  const [bank, garage] = [new Set(), new Set(["w2"])].map((garages) => planned(door, lane, { ...climbing, garages }).gates[0]);
  assert.deepEqual([reach(bank).length, reach(garage).length], [0, 1]);
  closed(garage);
  const [bottom, top] = heights(reach(garage)[0]);
  assert.ok(Math.abs(top - (4 - 0.05)) < 1e-3 && bottom < 0, `${bottom} to ${top}`);
  assert.match(garage.report.invented, /roof/u);
  // None past the place's edge.
  assert.equal(reach(planned(door, lane, { ...climbing, garages: new Set(["w2"]), inPlace: ([x]) => x > -1.5 }).gates[0]).length, 0);
  // The guard stands on the roof.
  assert.ok(Math.abs(Math.max(...garage.solids.map((s) => heights(s)[1])) - (4 + 1.05)) < 1e-3);
});

test("a bank that starts at the road's very edge does not lift the ramp's foot", () => {
  const { gates: [gate], left } = planned(door, lane, { height: (x, y) => (x < 0 || Math.abs(y) >= 2.5 ? 4 : x * 0.15) });
  assert.deepEqual([gate?.report.opening_m, left], [2.65, []]);
});

test("from behind, an opening on low ground shows concrete and not its dark inside", () => {
  const { gates: [gate] } = planned(door, lane, { height: cutInto(1.5) });
  const back = (solid) => Math.min(...solid.positions.map((p) => p[0]));
  assert.ok(back(coloured(gate, "#16191b")[0]) > Math.min(...gate.solids.map(back)));
  assert.ok(coloured(gate, "#b3afa6").some((s) => back(s) < 0.21 && heights(s)[0] < 1 && Math.max(...s.positions.map((p) => p[2])) > 1.5 && Math.min(...s.positions.map((p) => p[2])) < -1.5));
});
