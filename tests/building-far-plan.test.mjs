// A free solid's far form "plan" (docs/BUILDINGS.md, Volumes, solid): a
// prism over the solid's own outline seen from above (derived from its
// triangles: no ring in the file), from its lowest to its highest vertex,
// drawn at tile levels T1 to T4 in the one union with the prisms and stacks.
// On made-up buildings of several parts (a podium and a tower, three stepped
// tiers, a round part, an L, a wedge whose part's box leaves the footprint,
// a part raised over open air, a tier wider than the one below): the far
// form keeps each part's own plan at its own heights, the union draws no
// hidden face, and a plan that is several polygons, has a hole, or leaves
// the footprint is refused by name. Every id, coordinate and number here is
// made up.

import assert from "node:assert/strict";
import test from "node:test";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { buildingPlans, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { closedSolidFaults, coplanarOverlapFaults } from "../pipeline/lib/solid-checks.mjs";
import { boxesSolid, placed } from "./fixtures/building-files.mjs";

const BASE_M = 7;

// A ring [u, v] (counter-clockwise) raised from z0 to z1 as a closed mesh
// facing outward: a fan below and above from its corner `apex` (any corner
// of a convex ring; for a concave one a corner it is star-shaped from), two
// triangles a side.
function raised(ring, z0, z1, apex = 0) {
  const n = ring.length;
  const vertices = [...ring.map(([u, v]) => [u, v, z0]), ...ring.map(([u, v]) => [u, v, z1])];
  const triangles = [];
  for (let k = 1; k < n - 1; k += 1) {
    const [a, i, j] = [apex, (apex + k) % n, (apex + k + 1) % n];
    triangles.push([a, j, i], [n + a, n + i, n + j]);
  }
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    triangles.push([i, j, n + j], [i, n + j, n + i]);
  }
  return { vertices, triangles };
}
// A ring round a court (both rings counter-clockwise, the court's of four
// corners, each matched to the outer's corner k) raised from z0 to z1: a
// closed mesh, its walls round the court facing into it.
function annulus(outer, inner, z0, z1) {
  const vertices = [...outer, ...inner].map(([u, v]) => [u, v, z0]).concat([...outer, ...inner].map(([u, v]) => [u, v, z1]));
  const triangles = [];
  for (let k = 0; k < 4; k += 1) {
    const j = (k + 1) % 4;
    const [o0, o1, i0, i1] = [k, j, 4 + k, 4 + j];
    triangles.push([o0, i1, o1], [o0, i0, i1], [8 + o0, 8 + o1, 8 + i1], [8 + o0, 8 + i1, 8 + i0]);
    triangles.push([o0, o1, 8 + o1], [o0, 8 + o1, 8 + o0], [i1, i0, 8 + i0], [i1, 8 + i0, 8 + i1]);
  }
  return { vertices, triangles };
}
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const regular = (sides, [cu, cv], d) => Array.from({ length: sides }, (_, i) => [cu + (d / 2) * Math.cos(((2 * i + 1) * Math.PI) / sides), cv + (d / 2) * Math.sin(((2 * i + 1) * Math.PI) / sides)]);
const ringArea = (ring) => ring.reduce((sum, p, k) => sum + p[0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * p[1], 0) / 2;

// A file for an outline given in its own frame (u along e0 from its start),
// placed in plan turned and moved, with its fit record computed from the
// placed ring; and what the map holds now for it.
function building(id, outlineUV, volumes, degrees = 23, at = [310, -140]) {
  const plan = placed(outlineUV, degrees, at);
  const n = plan.length;
  const vector = (k) => [plan[(k + 1) % n][0] - plan[k][0], plan[(k + 1) % n][1] - plan[k][1]];
  const lengths = plan.map((p, k) => Math.round(Math.hypot(...vector(k)) * 1e6) / 1e6);
  const turns = plan.map((p, k) => {
    const [a, b] = [vector((k + n - 1) % n), vector(k)];
    return Math.round((Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI * 1e6) / 1e6;
  });
  const bearing = ((((Math.atan2(vector(0)[0], vector(0)[1]) * 180) / Math.PI) % 360) + 360) % 360;
  const raw = {
    format: "worldkit/building", version: 1,
    key: { map_id: id, snapshot: "2026-05-01" },
    written: { model: "made-up-model-9", date: "2026-05-02", description: `description of ${id}, revision 1 (made up)` },
    fit: {
      outline: { lengths_m: lengths, turns_deg: turns, e0_bearing_deg: Math.round(bearing * 1e6) / 1e6, ev: "measured: the map's outline (made up)" },
      members: [], stands_on: "ground",
      base: { elevation_m: BASE_M, ev: "measured: survey ground (made up)" },
    },
    frame: { origin: "e0.start", u_along: ["e0"] },
    volumes,
  };
  const now = { map_id: id, snapshot: "2026-05-01", outline: plan, members: [], stands_on: "ground" };
  return { raw, now };
}
const part = (id, ring, z0, z1, far, { apex = 0, ...extra } = {}) => ({ id, kind: "solid", ...raised(ring, z0, z1, apex), far, ev: "seen: photo p1 (made up)", ...extra });
const read = ({ raw }) => readBuildingFile(raw, "made-up.json");
const drawn = ({ raw, now }) => {
  const b = read({ raw });
  return buildingFileSolids(raw, b, fitCheck(b, now));
};

// The area of the far form's horizontal faces at a height above the base
// facing up (or down), world [x, y, z] metres; and the solid's own checks.
function flatArea(solid, height, up = true) {
  let sum = 0;
  for (const group of solid.groups) {
    for (const t of group.triangles) {
      const [a, b, c] = t.map((k) => solid.positions[k]);
      if (![a, b, c].every((p) => Math.abs(p[1] - BASE_M - height) < 1e-6)) continue;
      // The normal's y: (b - a) x (c - a), its y component.
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      if (up ? ny > 0 : ny < 0) sum += Math.abs(ny) / 2;
    }
  }
  return sum;
}
const asMesh = (solid) => ({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) });
const sound = (solid) => {
  assert.deepEqual(closedSolidFaults(asMesh(solid)), [], "the far form is closed and faces outward");
  assert.deepEqual(coplanarOverlapFaults(asMesh(solid)), [], "no two faces of the far form overlap in one plane");
};
// How near a drawn area must be to the plan's (float noise only: every case here is drawn exactly to it).
const AREA_M2 = 1e-6;
const near = (a, b, tol, why) => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);

// (a) A podium 30 x 30 m, 8 m tall, the whole building (far footprint), and
// a tower on it to 40 m whose plan is a square turned 45° of a third of the
// footprint's area (300 m²).
const SQUARE = rect(0, 0, 30, 30);
const HALF_DIAGONAL = Math.sqrt(300) / Math.SQRT2;
const DIAMOND = [[15, 15 - HALF_DIAGONAL], [15 + HALF_DIAGONAL, 15], [15, 15 + HALF_DIAGONAL], [15 - HALF_DIAGONAL, 15]];
const podiumAndTower = (towerFar = "plan") => building("w910100", SQUARE, [
  part("podium", SQUARE, 0, 8, "footprint", { swatch: "stone_terracotta.2" }),
  part("tower", DIAMOND, 8, 40, towerFar, { swatch: "metal_sheet.2" }),
]);

test("far plan: read with no other field, and listed as the solid's far form", () => {
  const file = podiumAndTower();
  const b = read(file);
  assert.equal(buildingPlans(b, fitCheck(b, file.now))[1].far, "plan");
  assert.equal([...b.marks.keys()].filter((at) => at.startsWith("volumes[1].") && !at.startsWith("volumes[1].vertices.")).length, 0, "no number but the vertices");
});

test("far plan: a tower a third of its podium's footprint stands afar as its own plan, not as the podium's footprint", () => {
  const solids = drawn(podiumAndTower());
  assert.ok(Math.abs(ringArea(DIAMOND) - 300) < 1e-9);
  // The tower's roof is its own 300 m², and the podium's roof the 600 m² it leaves: the 300 m² under the tower is not drawn.
  near(flatArea(solids.far, 40), 300, AREA_M2, "the tower's roof afar");
  near(flatArea(solids.far, 8), 600, AREA_M2, "the podium's roof afar, less the tower");
  near(flatArea(solids.far, 0, false), 900, AREA_M2, "the underside afar");
  sound(solids.far);
  assert.deepEqual([...solids.colours.far].sort(), ["#85888a", "#cdbba8"], "each part afar in its own swatch's colour (metal_sheet.2, stone_terracotta.2)");
  // The same tower at far "footprint" swells to its podium's size: the case "plan" exists for.
  const swollen = drawn(podiumAndTower("footprint"));
  near(flatArea(swollen.far, 40), 900, AREA_M2, "the footprint stand-in's roof");
});

test("far plan: three stepped tiers each stand afar as their own plan, every hidden top left out, the far form sound", () => {
  const tiers = building("w910200", rect(0, 0, 40, 24), [
    part("tier-1", rect(0, 0, 40, 24), 0, 12, "plan"),
    part("tier-2", rect(5, 4, 35, 20), 12, 24, "plan"),
    part("tier-3", rect(12, 7, 28, 17), 24, 33, "plan"),
  ]);
  const { far } = drawn(tiers);
  near(flatArea(far, 12), 40 * 24 - 30 * 16, AREA_M2, "tier 1's roof less tier 2");
  near(flatArea(far, 24), 30 * 16 - 16 * 10, AREA_M2, "tier 2's roof less tier 3");
  near(flatArea(far, 33), 16 * 10, AREA_M2, "tier 3's roof");
  near(flatArea(far, 0, false), 40 * 24, AREA_M2, "the underside");
  sound(far);
});

test("far plan: a round part (a 24-sided ring) stands afar as its ring, not as its box", () => {
  const ROUND = regular(24, [15, 12], 14);
  const file = building("w910300", rect(0, 0, 30, 24), [part("base", rect(0, 0, 30, 24), 0, 6, "footprint"), part("drum", ROUND, 6, 20, "plan")]);
  const { far } = drawn(file);
  near(flatArea(far, 20), ringArea(ROUND), AREA_M2, "the drum's roof");
  assert.ok(ringArea(ROUND) < 14 * 14 - 40, "the ring is well under its box");
  near(flatArea(far, 6), 30 * 24 - ringArea(ROUND), AREA_M2, "the base's roof less the drum");
  sound(far);
});

test("far plan: a concave part (an L) stands afar as its L, not as its box", () => {
  // An L 20 m along u, 25 along v, its arms 10 m wide: 350 m², its box 500. Fanned from its inner corner (3).
  const L = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 25], [0, 25]];
  const file = building("w910350", rect(0, 0, 24, 28), [part("podium", rect(0, 0, 24, 28), 0, 5, "footprint"), part("wing", L, 5, 21, "plan", { apex: 3 })]);
  const { far } = drawn(file);
  near(flatArea(far, 21), 350, AREA_M2, "the L's roof");
  near(flatArea(far, 5), 24 * 28 - 350, AREA_M2, "the podium's roof less the L");
  sound(far);
});

test("far plan: the stand-in starts at the solid's lowest vertex, not the ground: a part raised over open air, a tier wider than the one below", () => {
  // A canopy 4 m up over open air on four posts (far "none"): afar its underside at 4 m, nothing at the ground.
  const posts = [[0, 0], [29, 0], [29, 19], [0, 19]].map(([u, v], k) => part(`post-${k}`, rect(u, v, u + 1, v + 1), 0, 4, "none"));
  const canopy = building("w910600", rect(0, 0, 30, 20), [part("canopy", rect(0, 0, 30, 20), 4, 6, "plan"), ...posts]);
  const { far } = drawn(canopy);
  near(flatArea(far, 6), 600, AREA_M2, "the canopy's roof");
  near(flatArea(far, 4, false), 600, AREA_M2, "the canopy's underside, 4 m up");
  assert.equal(flatArea(far, 0, false), 0, "nothing at the ground");
  sound(far);
  // A lower tier 26 x 16 m to 10 m, a wider one 30 x 20 m from 10 to 20 m: its underside past the lower one shows at 10 m.
  const tiers = building("w910610", rect(0, 0, 30, 20), [part("lower", rect(2, 2, 28, 18), 0, 10, "plan"), part("upper", rect(0, 0, 30, 20), 10, 20, "plan")]);
  const t = drawn(tiers).far;
  near(flatArea(t, 10, false), 600 - 26 * 16, AREA_M2, "the upper tier's underside past the lower one");
  near(flatArea(t, 10), 0, AREA_M2, "no roof at 10 m");
  near(flatArea(t, 0, false), 26 * 16, AREA_M2, "the lower tier's underside");
  sound(t);
});

// (b) A wedge: a right triangle 40 m a side; a lower part over the whole
// and an upper part, a smaller triangle in its right-angle corner. The upper
// part's box in the frame reaches its far corner (30, 30) 14.142 m outside
// the wedge's long side: refused at far "bounds", drawn at far "plan".
const WEDGE = [[0, 0], [40, 0], [0, 40]];
const wedge = (far) => building("w910400", WEDGE, [part("lower", WEDGE, 0, 5, "footprint"), part("upper", [[0, 0], [30, 0], [0, 30]], 5, 18, far)], -61, [-80, 220]);

test("far plan: a part whose box leaves the footprint (a wedge's upper part) is refused at far bounds, naming it, the far form and the reach; at far plan drawn as its triangle", () => {
  assert.throws(() => drawn(wedge("bounds")), /^Error: w910400: its far form \(tile levels T1 to T4\): w910400: volumes\[1\] \(upper\): its plan reaches 14\.142 m outside the footprint, more than the 1\.5 m overhang/u);
  const { far } = drawn(wedge("plan"));
  near(flatArea(far, 18), 450, AREA_M2, "the upper part's roof");
  near(flatArea(far, 5), 800 - 450, AREA_M2, "the lower part's roof less the upper");
  sound(far);
});

test("far plan refused: a part's plan past the footprint by more than the overhang, at a corner or between corners, naming the file, the path and the solid", () => {
  const out = building("w910500", SQUARE, [part("podium", SQUARE, 0, 8, "footprint"), part("tower", rect(20, 10, 33, 20), 8, 40, "plan")]);
  assert.throws(() => drawn(out), /w910500: volumes\[1\] \(tower\): its plan reaches 3 m outside the footprint, more than the 1\.5 m overhang/u);
  // An L footprint; a part across its notch, every corner within the footprint: refused between its corners.
  const L = [[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]];
  const across = building("w910510", L, [part("base", L, 0, 4, "footprint", { apex: 3 }), part("bridge", [[0, 0], [30, 0], [30, 10], [0, 30]], 4, 9, "plan")]);
  assert.throws(() => drawn(across), /w910510: volumes\[1\] \(bridge\): its plan reaches between its corners \(which lie within it\) farther outside the footprint, more than the 1\.5 m overhang/u);
  // Within the overhang (1.2 m past the side), drawn.
  const eave = building("w910501", SQUARE, [part("podium", SQUARE, 0, 8, "footprint"), part("tower", rect(20, 10, 31.2, 20), 8, 40, "plan")]);
  near(flatArea(drawn(eave).far, 40), 11.2 * 10, AREA_M2, "the tower's roof");
});

test("far plan refused: a solid whose plan is not one outline (two polygons; a hole), naming it and what to do instead", () => {
  // Two separate boxes as one solid.
  const two = building("w910700", SQUARE, [{ id: "pair", kind: "solid", far: "plan", ev: "seen: photo p1 (made up)", ...boxesSolid([[[2, 2, 0], [10, 10, 9]], [[20, 20, 0], [28, 28, 9]]]) }, part("rest", SQUARE, 9, 10, "footprint")]);
  assert.throws(() => drawn(two), /w910700: volumes\[0\] \(pair\): far "plan" stands it in as its one outline seen from above, but its plan is 2 separate polygons: split it into one solid per part, or give it far "footprint" \(the whole building\) or "none" \(a detail\)/u);
  // A square ring round a 10 x 10 m court, as one solid.
  const court = building("w910710", SQUARE, [{ id: "court", kind: "solid", far: "plan", ev: "seen: photo p1 (made up)", ...annulus(rect(0, 0, 30, 30), rect(10, 10, 20, 20), 0, 12) }]);
  assert.throws(() => drawn(court), /w910710: volumes\[0\] \(court\): far "plan" stands it in as its one outline seen from above, but its plan is one polygon with 1 hole: split it/u);
  // The same court at far "footprint" (the whole building) is drawn.
  court.raw.volumes[0].far = "footprint";
  assert.ok(drawn(court).triangles.far > 0);
});

test("far plan: an older value refused as before, a stray field on a solid refused", () => {
  const file = podiumAndTower("plan!");
  assert.throws(() => read(file), /volumes\[1\]\.far: "plan!" is not one of bounds, footprint, plan, none/u);
  const stray = podiumAndTower();
  stray.raw.volumes[1].far_plan = DIAMOND;
  assert.throws(() => read(stray), /volumes\[1\]\.far_plan: unknown field/u);
});

// (h) The union of a solid's triangles may name one corner twice, a unit of
// the boolean library's grid apart (2^-36 m), where a point on an edge is
// off its line by the file's rounding. A gable whose ridge ends lie so, in
// the wall's own axes a hair off the frame's: its plan keeps each corner once.
test("a plan's corner the union names twice, a grid unit apart, is one corner", () => {
  const [left, right, mid] = [[2, 2], [15.9997, 2.0928], [8.9998, 2.0464]];
  const [backLeft, backRight, backMid] = [[1.9139, 14.9997], [15.9135, 15.0925], [8.9137, 15.0461]];
  const vertices = [
    [...left, 5], [...right, 5], [...right, 5.8], [...mid, 7], [...left, 5.8],
    [...backLeft, 5], [...backRight, 5], [...backRight, 5.8], [...backMid, 7], [...backLeft, 5.8],
  ];
  const triangles = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [5, 7, 6], [5, 8, 7], [5, 9, 8]];
  for (let k = 0; k < 5; k += 1) {
    const j = (k + 1) % 5;
    triangles.push([k, 5 + j, j], [k, 5 + k, 5 + j]);
  }
  const file = building("w900077", rect(0, 0, 18, 17), [
    { id: "gable", kind: "solid", vertices, triangles, far: "plan", ev: "seen: photo p1 (made up)" },
  ]);
  const b = read(file);
  const [plan] = buildingPlans(b, fitCheck(b, file.now)).map((p) => p.plan);
  const ring = plan[0][0];
  ring.forEach((p, k) => {
    const q = ring[(k + 1) % ring.length];
    assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) > 1, `corners ${k} and ${(k + 1) % ring.length} are two corners`);
  });
  sound(drawn(file).far);
});
