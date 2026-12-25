// A portal's room (docs/STRUCTURES.md, A portal's room; PHP-363, PHP-372):
// the stacked roads' space in front of a tube's face taken out of the
// ground, walled and floored, on the made-up place TF3
// (tests/fixtures/structures/tunnel-fixtures.mjs). TF1's and TF2's portals,
// with no ground in their rooms, have none (tests/tube-build.test.mjs,
// TF1-04 and TF2-07).

import assert from "node:assert/strict";
import test from "node:test";

import { ROOM_MIN_OVER_M, inShellPlan, roomSolids } from "../pipeline/lib/tube.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { THROUGH_GROUND_M } from "../pipeline/lib/road-limits.mjs";
import { TF2_PROFILE_Z, TF3, TF3_EXIT } from "./fixtures/structures/tunnel-fixtures.mjs";
import { builds, groundAt, once, refused, sample } from "./fixtures/structures/tube-readers.mjs";

// Share the stacked approach with a low shoulder beyond the hill.
const tf3 = once(() => builds(TF3({ shoulder: true }), { lattice: "D" }));
const tf3Fork = once(() => builds(TF3({ lowerFork: true }), { lattice: "D" }));
const LOWER_TOP = TF2_PROFILE_Z;

test("TF3-01: the room clears the whole opening and the low shoulder, preserving the flanks", { timeout: 900_000 }, async () => {
  const b = await tf3();
  const rooms = b.todo.structures[0].parts[0].rooms;
  assert.deepEqual(rooms.map((r) => [r.end, r.levels, r.ends]), [["start", ["w940012", "w940002"], "open"]]);
  assert.ok(Math.abs(rooms[0].out_m[0] - 1) <= 1e-3, JSON.stringify(rooms[0]));
  for (let x = -1.25; x >= -27.25; x -= 0.5) {
    for (let y = -5.75; y <= 5.75; y += 0.5) {
      assert.deepEqual(groundAt(b, [x, y]).filter((g) => g.z > LOWER_TOP + THROUGH_GROUND_M), [], `ground over the floor at ${x}, ${y}`);
    }
  }
  assert.ok(groundAt(b, [-12, 10]).some((g) => Math.abs(g.z - 14) < 0.01));
});

test("TF3-02: the room walled on both sides over the ground, floored beside the lower slab; nothing of it on either road", { timeout: 900_000 }, async () => {
  const b = await tf3();
  for (const y of [6.4, -6.4]) {
    const top = sample(b, [-10, y])[0];
    assert.ok(top.kind === "deck" && top.facing === "up" && top.z >= 14 + 0.05 && top.z <= 14 + 0.2, `the wall at y ${y}: ${JSON.stringify(top)}`);
  }
  // The floor beside the lower slab (its edge at y 3.5), a shoulder 0.05 m under its top.
  const floor = sample(b, [-10, 5]).filter((x) => x.z < 5);
  assert.ok(floor.length && floor[0].kind === "deck" && Math.abs(floor[0].z - (LOWER_TOP - 0.05)) < 1e-3, JSON.stringify(floor));
  // Over each road its own slab and nothing else: the upper's top at 10 the highest surface (no wall's lip on it), the lower's top under it.
  for (let y = -4.25; y <= 4.25; y += 0.5) {
    const s = sample(b, [-10, y]);
    assert.ok(Math.abs(s[0].z - 10) < 0.06 && s[0].kind === "deck", `y ${y}: ${JSON.stringify(s[0])}`);
    const lower = s.filter((x) => x.facing === "up" && x.z < 5)[0];
    if (y <= 3.25) assert.ok(lower && Math.abs(lower.z - LOWER_TOP) < 0.06, `y ${y}: ${JSON.stringify(s)}`);
  }
});

test("TF3-04: in the shell in plan only square across the frame between its ends, within H", () => {
  const tube = { frame: { line: [[0, 0], [100, 0]] }, ends: [0, 100], H: 6.8 };
  assert.equal(inShellPlan(tube, [50, 2]), true);
  assert.equal(inShellPlan(tube, [50, 7]), false);
  for (const p of [[-0.5, 2], [-1, 0], [100.5, -3], [101, 0]]) assert.equal(inShellPlan(tube, p), false, JSON.stringify(p));
});

test("TF3-05: a level's deck forking inside the room: the room follows the way straight on, both levels in every row, no wall across the lower road", { timeout: 900_000 }, async () => {
  const b = await tf3Fork();
  const rooms = b.todo.structures[0].parts[0].rooms;
  assert.deepEqual(rooms.map((r) => [r.levels, r.ends]), [[["w940012", "w940002"], "open"]], JSON.stringify(rooms));
  assert.ok(rooms[0].out_m[1] >= 24 && rooms[0].out_m[1] <= 24 + 3, JSON.stringify(rooms[0]));
  // Over the lower road straight on (w940014, y -1, its slab y -4 to 2) past the fork at x -12: nothing drawn facing up
  // between its top and the upper's, and no ground over its top.
  for (let x = -12.25; x >= -23.75; x -= 0.5) {
    for (let y = -3.75; y <= 1.75; y += 0.5) {
      const over = sample(b, [x, y]).filter((s) => s.facing === "up" && s.z > LOWER_TOP + 0.2 && s.z < 10 - 0.01);
      assert.deepEqual(over, [], `${x}, ${y}: something drawn over the lower road: ${JSON.stringify(over)}`);
      assert.deepEqual(groundAt(b, [x, y]).filter((g) => g.z > LOWER_TOP + ROOM_MIN_OVER_M), [], `${x}, ${y}: ground over the lower road`);
    }
  }
});

test("TF3-06: the way forking off crosses the room's side wall: no wall stands on its road", { timeout: 900_000 }, async () => {
  const b = await tf3Fork();
  let crossed = 0;
  for (let k = 1; k < TF3_EXIT.length; k += 1) {
    const [a, c] = [TF3_EXIT[k - 1], TF3_EXIT[k]];
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    for (let s = 0.25; s < l; s += 0.25) for (const u of [-2.5, 0, 2.5]) {
      const p = [a[0] + (s * (c[0] - a[0]) - u * (c[1] - a[1])) / l, a[1] + (s * (c[1] - a[1]) + u * (c[0] - a[0])) / l];
      if (p[1] > -6 || p[1] < -7) continue; // the side wall's strip
      crossed += 1;
      const over = sample(b, p).filter((x) => x.facing === "up" && x.z > LOWER_TOP + THROUGH_GROUND_M && x.z < 10 - 0.01);
      assert.deepEqual(over, [], `${p}: something drawn over the road forking off: ${JSON.stringify(over)}`);
    }
  }
  assert.ok(crossed > 0, "the road crosses the wall");
  // Beside the road the wall still holds the ground's edge (at 3): no slit under it.
  for (let x = -8.25; x >= -23.5; x -= 0.25) for (const y of [-6.25, -6.5, -6.75]) {
    const top = sample(b, [x, y]).filter((s) => s.facing === "up" && s.z < 10 - 0.01)[0];
    assert.ok(top.z >= LOWER_TOP - 0.1, `a slit beside the road at ${x}, ${y}: ${JSON.stringify(top)}`);
  }
});

test("TF3-07: a submillimetre bump in the end wall stays closed after rounding", () => {
  const rows = [0, 1].map((x) => ({
    p: [x, 0], d: [1, 0], n: [0, 1], uL: -1, uR: 1, floor: 0,
    walls: [-1.5, 1].map((a) => ({ a, b: a + 0.5, bottom: 0, top: 1 })),
  }));
  // The raised point rounds onto the line between its neighbours.
  const profile = [[-1, 1], [-0.5, 1], [0.5, 1.00004], [1, 1]];
  const room = { rows, wall: 0.5, crossWalls: [{ row: rows[1], bottom: 0, profile }] };
  const solids = roomSolids(room, [128, 128, 128], [200, 200, 200]);
  assert.equal(solids.length, 4, "floor, two side walls, one end wall");
  const end = solids[3];
  assert.deepEqual(closedSolidFaults({ positions: end.positions, triangles: end.groups.flatMap((g) => g.triangles) }), []);
});

test("TF3-09: ground over a level's slab past the end of the room's line is refused by name, never walled across", { timeout: 900_000 }, async () => {
  await refused(TF3({ lowerLong: true }), ["the slab of w940012 (the deck w940011 continuing it)", "past its end wall", "its road would run into the ground past the room's end wall"], { lattice: "D" });
});

// Two ways turning alike at a fork in the room (TF3 lowerTie): no way is
// straight on, so the decks followed stop at the fork, and the lower's slab
// ends inside the room: refused (the fork's tie rule; without it the first
// way listed is followed, whichever the map lists first).
test("TF3-10: a fork in the room with two ways turning alike stops the decks followed: the level's slab ends inside the room, refused", { timeout: 900_000 }, async () => {
  await refused(TF3({ lowerTie: true }), ["the drawn slab of w940012 (and the decks continuing it, w940011) ends inside the room of the roads leaving the face"], { lattice: "D" });
});

test("TF3-12: a skew approach clears the face and the full width of the wider lower slab", { timeout: 900_000 }, async () => {
  const b = await builds(TF3({ wideLower: true, bent: true }), { lattice: "D" });
  // The lower slab extends south of the opening from x = -6.
  const bad = [];
  for (let x = -6.25; x >= -23.75; x -= 0.5) {
    for (let y = -7.75; y <= -6.25; y += 0.5) {
      const over = groundAt(b, [x, y]).filter((g) => g.z > LOWER_TOP + THROUGH_GROUND_M);
      if (over.length) bad.push(`${x}, ${y}: ${over.map((g) => g.z.toFixed(2)).join(", ")}`);
    }
  }
  // A first row square to the turning road would leave a wedge against the face.
  for (let x = -1.01; x >= -1.61; x -= 0.02) {
    for (let y = -5.75; y <= 5.75; y += 0.25) {
      const over = groundAt(b, [x, y]).filter((g) => g.z > LOWER_TOP + ROOM_MIN_OVER_M);
      if (over.length) bad.push(`${x.toFixed(2)}, ${y}: ${over.map((g) => g.z.toFixed(2)).join(", ")}`);
    }
  }
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} points with ground over the wide slab or against the face`);
});
