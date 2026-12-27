// The building file's free solid (docs/BUILDINGS.md, Solids): any closed
// mesh given as data, validated failing closed, drawn as given, never
// unioned; on a made-up wheel (tests/fixtures/building-files.mjs).

import assert from "node:assert/strict";
import test from "node:test";

import { BUILDING_TRIANGLES, FRONT_STEPS_M, SOLID_TRIANGLES, buildingPlans, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { buildingMassing } from "../pipeline/lib/building-massing.mjs";
import { closedSolidFaults, coplanarOverlapFaults, coplanarOverlaps, signedVolume } from "../pipeline/lib/solid-checks.mjs";
import { BLOCK_VOLUME_M3, WHEEL_BOXES, blockNow, blockWithTower, boxesSolid, wheelNow, wheelOnly } from "./fixtures/building-files.mjs";

const refused = (file, pattern) => assert.throws(() => readBuildingFile(file, "made-up.json"), pattern);
const massing = (file, now) => {
  const building = readBuildingFile(file, "made-up.json");
  return buildingMassing(building, fitCheck(building, now));
};

test("solid: a file of one free solid (a wheel) is read, and drawn as given: its triangles unchanged, its heights on the base", () => {
  const file = wheelOnly();
  const mesh = massing(file, wheelNow());
  const { vertices, triangles } = file.volumes[0];
  assert.deepEqual(mesh.triangles, triangles);
  assert.deepEqual(mesh.positions, vertices.map(([u, v, z]) => [u, v, 4 + z]));
  assert.deepEqual([...new Set(mesh.source)], ["wheel"]);
  assert.deepEqual(closedSolidFaults(mesh), []);
  assert.deepEqual(coplanarOverlapFaults(mesh), []);
  const boxes = WHEEL_BOXES.reduce((sum, [a, b]) => sum + (b[0] - a[0]) * (b[1] - a[1]) * (b[2] - a[2]), 0);
  assert.ok(Math.abs(signedVolume(mesh) - boxes) < 1e-9 * boxes);
  assert.deepEqual(mesh.report, { not_drawn: [], plain_adds_shape: [], solid_overlaps: [], faces_touching: [] });
  const plans = buildingPlans(readBuildingFile(file, "a"), fitCheck(readBuildingFile(file, "a"), wheelNow()));
  assert.equal(plans[0].far, "bounds");
  assert.equal(plans[0].made_by, file.volumes[0].made_by);
});

test("solid: each triangle carries the weakest mark of its corners: the guessed hub's triangles, and only they, are invented", () => {
  const mesh = massing(wheelOnly(), wheelNow());
  mesh.triangles.forEach((t, k) => assert.equal(mesh.state[k], t.every((i) => i < 8) ? "invented" : "measured", `triangle ${k}`));
  assert.equal(mesh.state.filter((s) => s === "invented").length, 12);
  const marks = readBuildingFile(wheelOnly(), "a").marks;
  assert.equal(marks.get("volumes[0].vertices.3.2").mark, "guess");
  assert.equal(marks.get("volumes[0].vertices.8.0").mark, "seen");
});

const change = (edit) => {
  const file = wheelOnly();
  edit(file.volumes[0], file);
  return file;
};

test("solid refused: an open mesh", () => {
  refused(change((s) => s.triangles.splice(20, 1)), /made-up\.json: volumes\[0\] \(wheel\): not a closed solid facing outward: an edge of 1 triangle/);
});

test("solid refused: a triangle turned over", () => {
  refused(change((s) => (s.triangles[20] = [s.triangles[20][0], s.triangles[20][2], s.triangles[20][1]])), /volumes\[0\] \(wheel\): not a closed solid facing outward: an edge run the same way by both its triangles/);
});

test("solid refused: one car of the wheel turned inside out (one shell of fourteen), though the whole volume is positive", () => {
  refused(change((s) => (s.triangles = s.triangles.map((t, k) => (k >= 12 && k < 24 ? [t[0], t[2], t[1]] : t)))), /volumes\[0\] \(wheel\): not a closed solid facing outward: inside out: shell 2 of 14 \(its first triangle 12, at [-0-9., ]+\): its volume is -8 m³/);
});

test("solid refused: the whole mesh turned inside out", () => {
  refused(change((s) => (s.triangles = s.triangles.map(([a, b, c]) => [a, c, b]))), /volumes\[0\] \(wheel\): not a closed solid facing outward: inside out/);
});

test("solid refused: an index out of range, a vertex in no triangle", () => {
  refused(change((s) => (s.triangles[5][1] = 999)), /volumes\[0\]\.triangles\.5\.1: 999 is not a vertex \(0 to 111\)/);
  refused(change((s) => s.vertices.push([1, 1, 1])), /volumes\[0\]\.vertices: vertex 112 is in no triangle/);
});

test("solid refused: a degenerate triangle, not dropped", () => {
  refused(change((s) => (s.triangles[5] = [s.triangles[5][0], s.triangles[5][0], s.triangles[5][1]])), /volumes\[0\] \(wheel\): not a closed solid facing outward: triangle 5 is degenerate/);
});

test("solid refused: two shells touching face to face inside one solid (coplanar overlap with itself)", () => {
  refused(change((s, file) => Object.assign(s, boxesSolid(WHEEL_BOXES.map((b, k) => (k === WHEEL_BOXES.length - 1 ? [b[0], [b[1][0], b[1][1], 10.5]] : b))), { ev_by: file.volumes[0].ev_by })), /volumes\[0\] \(wheel\): overlaps itself: 2 pairs of triangles overlap in one plane \(1 m² in all\)/);
});

test("solid refused: over the per-solid triangle limit", () => {
  refused(change((s) => (s.triangles = Array.from({ length: SOLID_TRIANGLES + 1 }, () => [0, 1, 2]))), new RegExp(`volumes\\[0\\]\\.triangles: ${SOLID_TRIANGLES + 1} triangles, over the ${SOLID_TRIANGLES} a solid may have \\(PROVISIONAL\\)`));
});

test("solid refused: a number that is not finite, a height below the base or over the top", () => {
  refused(change((s) => (s.vertices[9][0] = Number.NaN)), /volumes\[0\]\.vertices\.9\.0: not a finite number/);
  refused(change((s) => (s.vertices[9][2] = -0.5)), /volumes\[0\]\.vertices\.9\.2: -0\.5 m is below the base/);
  refused(change((s) => (s.vertices[9][2] = 1200)), /volumes\[0\]\.vertices\.9\.2: 1200 m is over 1000 m above the base/);
});

test("solid refused: an unmarked number, an unknown far stand-in, a script reference without its hash", () => {
  refused(change((s) => delete s.ev), /volumes\[0\]\.vertices\.8\.0: a number with no evidence mark/);
  refused(change((s) => (s.far = "box")), /volumes\[0\]\.far: "box" is not one of bounds, footprint/);
  refused(change((s) => (s.made_by = "wheel.mjs")), /volumes\[0\]\.made_by: "wheel\.mjs" is not "<the place's script> sha256:<its 64 hex digits>"/);
});

test("solid refused: outside the footprint beyond the overhang", () => {
  const file = change((s) => (s.vertices = s.vertices.map(([u, v, z]) => [u + 6, v, z]))); // its outermost car 1.659 m past the end
  const building = readBuildingFile(file, "made-up.json");
  assert.throws(() => buildingPlans(building, fitCheck(building, wheelNow())), /w900600: volumes\[0\] \(wheel\): its plan reaches 1\.659 m outside the footprint, more than the 1\.5 m overhang/);
});

test("solid: a file mixing a prism, a stack and a solid; the solid is not unioned, its meeting with another volume listed", () => {
  const file = blockWithTower();
  const statue = { id: "statue", kind: "solid", ...boxesSolid([[[20, 8, 9], [22, 10, 12]]]), ev: "seen: photo p6" };
  file.volumes.push(statue);
  const mesh = massing(file, blockNow());
  const part = (inside) => {
    const keep = mesh.triangles.filter((t, k) => (mesh.source[k] === "statue") === inside);
    return { positions: mesh.positions, triangles: keep };
  };
  assert.deepEqual(closedSolidFaults(part(false)), []);
  assert.ok(Math.abs(signedVolume(part(false)) - BLOCK_VOLUME_M3) <= 1e-6 * BLOCK_VOLUME_M3, "the union is unchanged by the solid");
  assert.deepEqual(part(true).triangles, statue.triangles.map((t) => t.map((k) => k + mesh.positions.length - 8)));
  assert.deepEqual(mesh.report.solid_overlaps, [{ solid: "statue", other: "range", plan_m2: 4, heights: [9, 9] }], "it stands on the roof: touching, listed");
  assert.deepEqual(mesh.report.faces_touching, [{ volumes: ["range", "statue"], area_m2: 4 }], "its underside against the roof, facing each other: listed");
  file.volumes[3] = { ...statue, ...boxesSolid([[[20, 8, 8], [22, 10, 12]]]) };
  assert.deepEqual(massing(file, blockNow()).report.solid_overlaps, [{ solid: "statue", other: "range", plan_m2: 4, heights: [8, 9] }], "sunk 1 m into the roof: listed with its size");
});

test("solid refused: flush with a prism's face, its faces in that plane facing the same way (they would flicker), naming both volumes", () => {
  const front = blockWithTower();
  front.volumes.push({ id: "porch", kind: "solid", ...boxesSolid([[[10, 0, 2], [15, 3, 12]]]), ev: "seen: photo p6" });
  assert.throws(() => massing(front, blockNow()), /w900100: range and porch have faces in one plane facing the same way \(35 m², the first at u [0-9.]+, v 0, height [0-9.]+ m\): drawn twice they would flicker/);
  const roof = blockWithTower();
  roof.volumes.push({ id: "plant", kind: "solid", ...boxesSolid([[[10, 5, 5], [15, 8, 9]]]), ev: "seen: photo p6" });
  assert.throws(() => massing(roof, blockNow()), /w900100: range and plant have faces in one plane facing the same way \(15 m²/);
  const two = wheelOnly();
  two.volumes.push({ id: "kiosk", kind: "solid", ...boxesSolid([[[1, 1, 0], [3, 3, 2.5]]]), ev: "seen: photo p7" }, { id: "sign", kind: "solid", ...boxesSolid([[[1, 1, 2.5], [3, 3, 3]]]), ev: "seen: photo p7" });
  assert.deepEqual(massing(two, wheelNow()).report.faces_touching, [{ volumes: ["kiosk", "sign"], area_m2: 4 }], "two solids stacked: touching, listed");
  two.volumes[2] = { ...two.volumes[2], ...boxesSolid([[[1, 1, 1], [3, 3, 2.5]]]) };
  assert.throws(() => massing(two, wheelNow()), /w900600: kiosk and sign have faces in one plane facing the same way/);
});

// The per-building limit, PROVISIONAL: 31,000 (the owner, 2026-12-09, for
// two re-asked bases at 30,244 and 28,900; before, 26,000). Made-up boxes,
// 12 triangles each, 13,920 a solid (under the 25,000 a solid may have).
test("solid: the per-building triangle limit is 31,000: a building of 27,840 is drawn, one of 41,760 refused", () => {
  const layer = (z) => Array.from({ length: 580 }, (_, k) => [[0.5 + 0.5 * (k % 58), 0.5 + 0.5 * Math.floor(k / 58), z], [0.7 + 0.5 * (k % 58), 0.7 + 0.5 * Math.floor(k / 58), z + 0.2]]);
  const solid = (id, z) => ({ id, kind: "solid", ...boxesSolid([...layer(z), ...layer(z + 1)]), ev: "guess: none" });
  const file = wheelOnly();
  file.volumes = [solid("low", 1), solid("high", 3)];
  assert.ok(file.volumes.every((v) => v.triangles.length === 13920 && v.triangles.length <= SOLID_TRIANGLES));
  assert.equal(massing(file, wheelNow()).triangles.length, 27840, "between 26,000 and 31,000: drawn");
  file.volumes.push(solid("top", 5));
  assert.throws(() => massing(file, wheelNow()), /w900600: its massing has 41760 triangles, over the 31000 a building may have \(PROVISIONAL\)/u);
});

test("hero building can exceed both triangle limits without disabling mesh checks", () => {
  const file = wheelOnly();
  const boxes = Array.from({ length: 2700 }, (_, k) => {
    const x = 0.5 + (k % 54) * 0.5, y = 0.5 + Math.floor(k / 54) % 10 * 0.5, z = 1 + Math.floor(k / 540);
    return [[x, y, z], [x + 0.2, y + 0.2, z + 0.2]];
  });
  file.volumes = [{ id: "detail", kind: "solid", ...boxesSolid(boxes), ev: "guess: fixture" }];
  refused(file, /over the 25000/);
  for (const bad of [false, 0, null, "off"]) refused({ ...file, geometry_budget: bad }, /geometry_budget.*unlimited/);
  file.geometry_budget = "unlimited";
  assert.equal(massing(file, wheelNow()).triangles.length, 32400);
  file.volumes[0].triangles.pop();
  refused(file, /closed|edge/);
});

test("the cross-volume check only compares faces from different sources", () => {
  const mesh = { positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2], [0, 1, 2], [0, 2, 1]] };
  const all = coplanarOverlaps(mesh);
  assert.equal(all.length, 3);
  assert.deepEqual(coplanarOverlaps(mesh, ["wall", "wall", "cap"]), all.filter((p) => p.b === 2));
});

test("a solid of front steps reaches the sidewalk; the same solid unmarked, one reaching farther and one seen from afar are refused", () => {
  const steps = (reach, extra) => {
    const file = blockWithTower();
    file.volumes.push({ id: "steps", kind: "solid", far: "none", ...boxesSolid([[[10, -reach, 0], [12, -0.01, 1.5]]]), ev: "seen: photo p6", ...extra });
    const building = readBuildingFile(file, "made-up.json");
    return buildingPlans(building, fitCheck(building, blockNow()));
  };
  assert.equal(steps(4.4, { front_steps: true }).at(-1).id, "steps");
  assert.throws(() => steps(4.4), /\(steps\): its plan reaches 4\.4 m outside the footprint, more than the 1\.5 m overhang/);
  assert.throws(() => steps(FRONT_STEPS_M + 0.5, { front_steps: true }), /more than the 6 m overhang/);
  assert.throws(() => steps(4.4, { front_steps: true, far: "bounds" }), /front_steps: not true on a solid with far "none"/);
});
