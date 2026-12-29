// The building file's reader, validator and fit check (docs/BUILDINGS.md),
// on two made-up files of different kinds (tests/fixtures/building-files.mjs).

import assert from "node:assert/strict";
import test from "node:test";

import { fitRecord } from "../pipeline/lib/look-facade.mjs";
import { OVERHANG_M, buildingPlans, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { BLOCK_UV, L_UV, blockNow, blockWithTower, lNow, lWithGallery, placed } from "./fixtures/building-files.mjs";

const refused = (file, pattern) => assert.throws(() => readBuildingFile(file, "made-up.json"), (error) => {
  assert.match(error.message, /^made-up\.json: /, "the refusal names the file");
  assert.match(error.message, pattern);
  return true;
});

test("both made-up files are read; every number carries its mark", () => {
  for (const file of [blockWithTower(), lWithGallery()]) {
    const building = readBuildingFile(file, "made-up.json");
    assert.equal(building.key.map_id, file.key.map_id);
    assert.ok(building.marks.size > 0);
    for (const [path, mark] of building.marks) assert.ok(["measured", "seen", "inferred", "plain", "guess"].includes(mark.mark), `${path}: ${mark.mark}`);
  }
  const marks = readBuildingFile(blockWithTower(), "a").marks;
  assert.equal(marks.get("volumes[1].z.1").mark, "seen", "ev_by wins over ev");
  assert.equal(marks.get("volumes[1].z.0").mark, "measured");
  assert.equal(marks.get("volumes[2].stages[2].plan.rect.0").mark, "inferred", "an ev_by prefix covers the numbers under it");
  assert.equal(marks.get("fit.base.elevation_m").mark, "measured");
});

test("a landmark's model may be named after a street number, and is refused with any other sign", () => {
  assert.equal(readBuildingFile({ ...blockWithTower(), model: "12-made-up-street" }, "a").model, "12-made-up-street");
  for (const model of ["-made-up", "Made-up", "made/up"]) refused({ ...blockWithTower(), model }, /model: expected the name/);
});

test("refused: a number with no evidence mark, naming its path", () => {
  const file = blockWithTower();
  delete file.volumes[2].stages[1].ev;
  refused(file, /volumes\[2\]\.stages\[1\]\.plan\.rect\.0: a number with no evidence mark/);
  const partly = blockWithTower();
  partly.volumes[0] = { ...partly.volumes[0], ev_by: { plan: "measured: the map", "z.1": "measured: survey roof" } };
  delete partly.volumes[0].ev;
  refused(partly, /volumes\[0\]\.z\.0: a number with no evidence mark/);
});

test("refused: a mark outside the closed set, a mark without its note, an ev_by naming no number", () => {
  const word = blockWithTower();
  word.volumes[0].ev = "estimated: from a photo";
  refused(word, /volumes\[0\]\.ev: "estimated" is not an evidence mark \(measured, seen, inferred, plain, guess\)/);
  const bare = blockWithTower();
  bare.volumes[0].ev = "measured";
  refused(bare, /volumes\[0\]\.ev: .*note/);
  const stray = blockWithTower();
  stray.volumes[0].ev_by = { "z.2": "guess: none" };
  refused(stray, /volumes\[0\]\.ev_by\["z\.2"\]: names no number/);
});

test("refused: an unknown field, failing closed, naming it", () => {
  const file = blockWithTower();
  file.volumes[0].shade = "#808080";
  refused(file, /volumes\[0\]\.shade: unknown field/);
  const top = lWithGallery();
  top.notes = "x";
  refused(top, /notes: unknown field/);
});

test("refused: an unknown field at every level of the file, naming its path", () => {
  const regular = () => {
    const file = blockWithTower();
    file.volumes[2].stages[4].plan = { regular: { sides: 8, d: 5 } };
    return file;
  };
  const cases = [
    ["volumes[2].stages[1].shade", (f) => (f.volumes[2].stages[1].shade = "red")],
    ["volumes[2].stages[1].parts", (f) => (f.volumes[2].stages[1].parts = [])],
    ["volumes[2].stages[1].plan.rim", (f) => (f.volumes[2].stages[1].plan.rim = 1)],
    ["volumes[2].stages[4].plan.regular.turn", (f) => (f.volumes[2].stages[4].plan.regular.turn = 10), regular],
    ["volumes[0].plan.footprint.w", (f) => (f.volumes[0].plan.footprint.w = [0, 1])],
    ["fit.datum", (f) => (f.fit.datum = 3)],
    ["fit.outline.digest", (f) => (f.fit.outline.digest = "x")],
    ["fit.base.datum", (f) => (f.fit.base.datum = "NAVD")],
    ["key.version", (f) => (f.key.version = 3)],
    ["written.review", (f) => (f.written.review = "r1")],
    ["frame.v_along", (f) => (f.frame.v_along = ["e1"])],
  ];
  for (const [path, edit, make = blockWithTower] of cases) {
    const file = make();
    edit(file);
    refused(file, new RegExp(`^made-up\\.json: ${path.replace(/[.[\]]/gu, "\\$&")}: unknown field$`));
  }
});

test("refused: what later branches add, naming the unsupported field or kind", () => {
  const gable = blockWithTower();
  gable.volumes[0].kind = "gable";
  refused(gable, /volumes\[0\]\.kind: "gable" is not supported by this version.*NOT YET BUILT/);
  const roof = lWithGallery();
  roof.volumes[0].roof = { kind: "ranges" };
  refused(roof, /volumes\[0\]\.roof: not supported by this version.*NOT YET BUILT/);
  const faces = lWithGallery();
  faces.faces = {};
  refused(faces, /faces: not supported by this version.*NOT YET BUILT/);
});

test("refused: another format version; one version is read", () => {
  const file = blockWithTower();
  file.version = 2;
  refused(file, /version: 2 is not read: this harness reads version 1 only/);
});

test("refused: NaN, negative and upside-down heights", () => {
  const nan = blockWithTower();
  nan.volumes[0].z = [Number.NaN, 9];
  refused(nan, /volumes\[0\]\.z\.0: not a finite number/);
  const below = lWithGallery();
  below.volumes[2].z = [-1, 6];
  refused(below, /volumes\[2\]\.z: .*below the base/);
  const stage = blockWithTower();
  stage.volumes[2].stages[0].z = [-2, 30];
  refused(stage, /volumes\[2\]\.stages\[0\]\.z: .*below the base/);
  const flipped = lWithGallery();
  flipped.volumes[0].z = [7, 3];
  refused(flipped, /volumes\[0\]\.z: .*not above its bottom/);
});

test("refused: a stack whose stages leave a gap or overlap", () => {
  const file = blockWithTower();
  file.volumes[2].stages[2].z = [34.5, 35];
  refused(file, /volumes\[2\]\.stages\[2\]\.z: starts at 34\.5, not where the stage below ends \(34\)/);
});

test("refused: a volume reaching outside the footprint beyond the stated overhang", () => {
  const file = lWithGallery();
  file.volumes[2].plan.polygon = [[15, 15], [40, 15], [40, 18], [15, 18]];
  const building = readBuildingFile(file, "made-up.json");
  assert.throws(() => buildingPlans(building, fitCheck(building, lNow())), new RegExp(`w900200: volumes\\[2\\] \\(gallery\\): its plan reaches 3 m outside the footprint, more than the ${OVERHANG_M} m overhang`));
});

test("refused: a stack stage wider than the overhang allows (a cornice is allowed, within it)", () => {
  const file = blockWithTower();
  file.volumes[2].centre = [20, 4.2]; // the shaft's front 0.8 m, the cornice's 1.8 m in front of the block
  const building = readBuildingFile(file, "made-up.json");
  assert.throws(() => buildingPlans(building, fitCheck(building, blockNow())), /w900100: volumes\[2\]\.stages\[2\] \(tower\/cornice\): its plan reaches 1\.8 m outside the footprint, more than the 1\.5 m overhang/);
});

test("refused: a frame whose u edges are not parallel, naming the edge", () => {
  const file = blockWithTower();
  file.frame.u_along = ["e0", "e5"];
  const building = readBuildingFile(file, "made-up.json");
  assert.throws(() => buildingPlans(building, fitCheck(building, blockNow())), /w900100: frame\.u_along: e5 turns 90° from e0 \(more than 5°\)/);
});

// The fit check.

const fit = (now, file = blockWithTower()) => fitCheck(readBuildingFile(file, "made-up.json"), now);

test("fit: the outline it was fitted to fits, with nothing to report", () => {
  for (const [file, now] of [[blockWithTower(), blockNow()], [lWithGallery(), lNow()]]) {
    const result = fit(now, file);
    assert.deepEqual(result.failures, []);
    assert.equal(result.fits, true);
    assert.deepEqual(result.reports, []);
    assert.deepEqual(result.outline, now.outline);
  }
});

test("fit: another start vertex, or the other direction, of the same shape fits and is reported", () => {
  const now = blockNow();
  now.outline = [...now.outline.slice(3), ...now.outline.slice(0, 3)];
  const shifted = fit(now);
  assert.equal(shifted.fits, true, shifted.failures.join("; "));
  assert.deepEqual(shifted.reports, ["w900100: the outline starts at another vertex: the file's e0 starts at the map's vertex 5"]);
  assert.deepEqual(shifted.outline, blockNow().outline, "the outline handed on is in the file's order");
  const back = blockNow();
  back.outline = [...back.outline].reverse();
  const reversed = fit(back);
  assert.equal(reversed.fits, true, reversed.failures.join("; "));
  assert.match(reversed.reports.join("\n"), /runs the other way/);
  assert.deepEqual(reversed.outline, blockNow().outline);
});

test("fit: a vertex inserted on a straight edge fits and is reported", () => {
  const now = blockNow();
  const [a, b] = [now.outline[6], now.outline[7]];
  now.outline.splice(7, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  const result = fit(now);
  assert.equal(result.fits, true, result.failures.join("; "));
  assert.deepEqual(result.reports, ["w900100: the map's vertex 7 lies on the file's edge e6 (0 m off it): taken as part of that edge"]);
  assert.deepEqual(result.outline, blockNow().outline);
});

test("fit: a vertex inserted off the edge's line by more than the tolerance is stale", () => {
  const now = lNow();
  const [a, b] = [L_UV[2], L_UV[3]];
  now.outline.splice(3, 0, placed([[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.2]], -70, [-250, 830])[0]);
  const result = fit(now, lWithGallery());
  assert.equal(result.fits, false);
  assert.match(result.failures.join("\n"), /w900200 \(snapshot 2026-02-01\) is stale: the map's outline has 7 edges, the file was fitted to 6/);
});

test("fit: an edge moved by more than the tolerance is stale, naming the edge", () => {
  const moved = BLOCK_UV.map((p) => [...p]);
  moved[2][1] -= 0.3; // the centre block's front, 0.3 m further out
  moved[3][1] -= 0.3;
  const now = blockNow();
  now.outline = placed(moved, 30, [500, -300]);
  const result = fit(now);
  assert.equal(result.fits, false);
  assert.match(result.failures[0], /w900100 \(snapshot 2026-01-15\) is stale: e1 is 8\.3 m, the file says 8 m \(tolerance 0\.05 m\)/);
  assert.match(result.failures[0], /e3 is 8\.3 m/);
});

test("fit: an edge moved within the tolerance fits", () => {
  const moved = BLOCK_UV.map((p) => [...p]);
  moved[2][1] -= 0.03;
  moved[3][1] -= 0.03;
  const now = blockNow();
  now.outline = placed(moved, 30, [500, -300]);
  assert.equal(fit(now).fits, true);
});

// A made-up building on a ring given in plan, its record worked out from
// the ring itself (lengths, turns, e0's bearing).
const onRing = (ring, bearing) => {
  const n = ring.length;
  const vector = (k) => [ring[(k + 1) % n][0] - ring[k][0], ring[(k + 1) % n][1] - ring[k][1]];
  const lengths = ring.map((p, k) => Math.hypot(...vector(k)));
  const turns = ring.map((p, k) => {
    const [a, b] = [vector((k + n - 1) % n), vector(k)];
    return (Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI;
  });
  const file = { ...lWithGallery(), key: { map_id: "w900300", snapshot: "2026-02-01" }, frame: { origin: "e0.start", u_along: ["e0"] } };
  file.fit = { ...file.fit, outline: { lengths_m: lengths, turns_deg: turns, e0_bearing_deg: bearing, ev: "measured: map" } };
  file.volumes = [{ id: "box", kind: "prism", plan: { footprint: { u: [null, null], v: [null, null] } }, z: [0, 5], ev: "measured: survey" }];
  return file;
};
const ringNow = (outline) => ({ map_id: "w900300", snapshot: "2026-02-01", outline, members: [], stands_on: "w900290" });
const turnedBy = (ring, k) => [...ring.slice(k), ...ring.slice(0, k)];

test("fit: a symmetric outline re-indexed by each of its symmetries fits, its e0 found by the recorded bearing, never drawn turned", () => {
  for (const ring of [[[0, 0], [20, 0], [20, 10], [0, 10]], [[0, 0], [10, 0], [10, 10], [0, 10]]]) {
    const file = onRing(ring, 90); // e0 runs east
    for (let k = 0; k < ring.length; k += 1) {
      for (const reversed of [false, true]) {
        const map = reversed ? [...turnedBy(ring, k)].reverse() : turnedBy(ring, k);
        const result = fit(ringNow(map), file);
        assert.equal(result.fits, true, `${ring.length} corners, turned by ${k}${reversed ? ", reversed" : ""}: ${result.failures.join("; ")}`);
        assert.deepEqual(result.outline, ring, `turned by ${k}${reversed ? ", reversed" : ""}: e0 is the edge running east`);
        assert.equal(result.reports.length, k === 0 && !reversed ? 0 : 1, result.reports.join("; "));
      }
    }
  }
});

test("fit: no start with e0 at the recorded bearing is stale; two starts within the tolerance are stale; the bearing is required", () => {
  const box = [[0, 0], [20, 0], [20, 10], [0, 10]];
  assert.match(fit(ringNow(box), onRing(box, 30)).failures.join("\n"), /w900300 \(snapshot 2026-02-01\) is stale: the map's outline matches the file's in shape, but no start has e0 at the recorded bearing 30° \(within 20°\): e0 runs at 90°, 270°/);
  const twelve = Array.from({ length: 12 }, (_, k) => [10 * Math.cos((k * Math.PI) / 6), 10 * Math.sin((k * Math.PI) / 6)]);
  const between = onRing(twelve, 0); // the e0s run at 15° and 345° from north, among others
  assert.match(fit(ringNow(twelve), between).failures.join("\n"), /is stale: 2 starts of the map's outline have e0 within 20° of the recorded bearing 0°/);
  const bare = onRing(box, 90);
  delete bare.fit.outline.e0_bearing_deg;
  refused(bare, /fit\.outline\.e0_bearing_deg: missing/);
  refused(onRing(box, 360), /fit\.outline\.e0_bearing_deg: 360° is not a bearing/);
});

// A 6 x 5 m building with a 6 cm jog in its front wall, as two places of
// different origins read it: the same corners a fraction of a millimetre
// apart, each rounded to the plan's millimetre.
const JOG = [[0, 0], [3, 0], [3, 0.06], [6, 0.06], [6, 5], [0, 5]];
const inPlace = (ring, [x, y]) => placed(ring, 20, [x, y]).map((p) => p.map((c) => Math.round(c * 1000) / 1000));
test("fit: only one start of a round building agrees to map rounding across two origins", () => {
  const ring = Array.from({ length: 24 }, (_, i) => [12 * Math.cos(i * Math.PI / 12), 12 * Math.sin(i * Math.PI / 12)]);
  const here = inPlace(ring, [501.0002, 127.0004]);
  const there = inPlace(ring, [-300.0002, 90.0009]);
  const file = onRing(here, 0);
  Object.assign(file.fit.outline, fitRecord(here).outline);
  for (const map of [here, there]) {
    for (const order of [map, turnedBy(map, 7), [...map].reverse()]) {
      const result = fit(ringNow(order), file);
      assert.deepEqual(result.failures, []);
      assert.deepEqual(result.outline, map);
    }
  }
  const turned = placed(there, 1, [0, 0]);
  const grown = there.map(([x, y]) => [x * 1.003, y * 1.003]);
  const dented = structuredClone(there);
  dented[12][0] += 0.012;
  for (const changed of [turned, grown, dented]) {
    assert.match(fit(ringNow(changed), file).failures.join(" "), /which edge is e0/);
  }
});

const turnAt = (ring, k) => {
  const at = (i) => ring[(i + ring.length) % ring.length];
  const heading = (i) => Math.atan2(at(i + 1)[1] - at(i)[1], at(i + 1)[0] - at(i)[0]);
  return ((heading(k) - heading(k - 1)) * 180) / Math.PI;
};

test("fit: a wall of a few centimetres, turned only by the plan's rounding between two origins, fits", () => {
  const [here, there] = [inPlace(JOG, [500.0009, -299.9995]), inPlace(JOG, [500.0004, -299.9996])];
  assert.ok(Math.abs(turnAt(here, 2) - turnAt(there, 2)) > 0.5, "the two origins round the jog to turns over 0.5° apart");
  assert.deepEqual(fit(ringNow(there), onRing(here, 70)).failures, []);
});

test("fit: a wall of a few centimetres turned by more than the rounding is stale, and a longer wall keeps the 0.5° bound", () => {
  const here = inPlace(JOG, [500, -300]);
  const tilted = JOG.map((p) => [...p]);
  tilted[2][0] += 0.01; // the 6 cm jog, 9° off square
  assert.match(fit(ringNow(inPlace(tilted, [500, -300])), onRing(here, 70)).failures[0], /the turn at the start of e1 is .*the turn at the start of e2 is/);
  const leaning = JOG.map((p) => [...p]);
  leaning[3][1] += 0.04; // a 3 m wall, 0.76° off
  assert.match(fit(ringNow(inPlace(leaning, [500, -300])), onRing(here, 70)).failures[0], /the turn at the start of e3 is .* \(tolerance 0\.5°\)/);
});

test("fit: a wall of a few centimetres that grew and leaned is stale: rounding cannot turn the longer wall that far", () => {
  const grown = JOG.map((p) => [...p]);
  grown[2] = [3 + 0.105 * Math.sin((2.7 * Math.PI) / 180), 0.105 * Math.cos((2.7 * Math.PI) / 180)]; // the jog 10.5 cm, 2.7° off square
  grown[3][1] = grown[2][1];
  const result = fit(ringNow(placed(grown, 20, [500, -300])), onRing(placed(JOG, 20, [500, -300]), 70));
  assert.equal(result.fits, false);
  assert.match(result.failures[0], /the turn at the start of e1 is/);
});

test("fit: a nearly round outline of short edges, unchanged, still fits: the rounding allowance gives it no second start", () => {
  const n = 20;
  let heading = 0;
  let at = [0, 0];
  const round = [];
  for (let k = 0; k < n; k += 1) {
    round.push(at);
    at = [at[0] + 0.187 * Math.cos((heading * Math.PI) / 180), at[1] + 0.187 * Math.sin((heading * Math.PI) / 180)];
    heading += 18 + (k % 2 ? 0.85 : -0.85);
  }
  assert.deepEqual(fit(ringNow(round), onRing(round, 90)).failures, []);
});

test("fit: a map ring given with its closing point repeated is refused as malformed, not matched", () => {
  const now = blockNow();
  now.outline.push([...now.outline[0]]);
  assert.throws(() => fit(now), /w900100: the map's outline given to the fit check repeats its first point at its end/);
});

test("fit: a new member inside the outline does not fail it, and is reported as replaced", () => {
  const now = blockNow();
  now.members = ["w900101", "w900102", "w900199"];
  const result = fit(now);
  assert.equal(result.fits, true);
  assert.deepEqual(result.reports, ["w900100: the map's member w900199 is not named in the file: the file replaces it (not drawn)"]);
});

test("fit: a member the file names that is gone is stale, naming it", () => {
  const now = blockNow();
  now.members = ["w900101"];
  const result = fit(now);
  assert.equal(result.fits, false);
  assert.match(result.failures.join("\n"), /w900100 \(snapshot 2026-01-15\) is stale: the member w900102 the file takes over is not in the map/);
});

test("fit: standing on something else, or another building's id, is stale", () => {
  const now = lNow();
  now.stands_on = "ground";
  assert.match(fit(now, lWithGallery()).failures.join("\n"), /stands on ground, the file was fitted standing on w900290/);
  const other = blockNow();
  other.map_id = "w900999";
  assert.match(fit(other).failures.join("\n"), /the file is for w900100, the map's building is w900999/);
});

test("fit: what the map holds, given malformed, is refused, not checked", () => {
  const building = readBuildingFile(blockWithTower(), "made-up.json");
  const { members, ...noMembers } = blockNow();
  assert.ok(members);
  assert.throws(() => fitCheck(building, noMembers), /w900100: what the map holds now, given to the fit check, is not/);
  assert.throws(() => fitCheck(building, { ...blockNow(), outline: [[0, 0], [1, Number.NaN], [1, 1]] }), /w900100: the map's outline given to the fit check is not a ring/);
});

test("fit: a newer snapshot with the same geometry fits and is reported", () => {
  const now = blockNow();
  now.snapshot = "2026-04-01";
  const result = fit(now);
  assert.equal(result.fits, true);
  assert.deepEqual(result.reports, ["w900100: fitted to the map of 2026-01-15, the map is of 2026-04-01: its outline and members still fit"]);
});

test("the example in docs/BUILDINGS.md is a valid file that fits and draws, in its swatches", async () => {
  const { readFileSync } = await import("node:fs");
  const { buildingMassing } = await import("../pipeline/lib/building-massing.mjs");
  const { closedSolidFaults } = await import("../pipeline/lib/solid-checks.mjs");
  const text = readFileSync(new URL("../docs/BUILDINGS.md", import.meta.url), "utf8");
  const example = /```json\n([\s\S]*?)\n```/u.exec(text);
  assert.ok(example, "docs/BUILDINGS.md holds a json example");
  const building = readBuildingFile(JSON.parse(example[1]), "docs/BUILDINGS.md");
  const result = fitCheck(building, blockNow());
  assert.equal(result.fits, true, result.failures.join("; "));
  const massing = buildingMassing(building, result);
  assert.deepEqual(closedSolidFaults(massing), []);
  // Its swatches as drawn: per part, the swatches of its triangles (the gallery names none: massing.default).
  const drawn = {};
  massing.source.forEach((s, k) => (drawn[s] ??= new Set()).add(massing.swatch[k]));
  assert.deepEqual(Object.fromEntries(Object.entries(drawn).map(([s, c]) => [s, [...c].sort()])), {
    range: ["stone_terracotta.2"], gallery: ["massing.default"], "tower/shaft": ["stone_terracotta.1"], "tower/cornice": ["stone_terracotta.1"], "tower/lantern": ["painted_smooth.9"], finial: ["glass.3", "metal_sheet.3"],
  });
  // The finial's part "tip" is its triangles 2 to 5, the rest the finial's own swatch.
  assert.deepEqual(massing.swatch.filter((c, k) => massing.source[k] === "finial"), ["metal_sheet.3", "metal_sheet.3", "glass.3", "glass.3", "glass.3", "glass.3"]);
});

test("refused: a plan whose corners lie within the overhang but whose edge reaches beyond it says so", () => {
  // A triangle across the L's notch: its corners within 1.5 m of the
  // footprint, its long edge passing 2.5 m from the inner corner.
  const file = lWithGallery();
  file.volumes[2].plan.polygon = [[40, 15.5], [15.5, 35], [15.5, 15.5]];
  const building = readBuildingFile(file, "made-up.json");
  assert.throws(() => buildingPlans(building, fitCheck(building, lNow())), /w900200: volumes\[2\] \(gallery\): its plan reaches between its corners \(which lie within it\) farther outside the footprint, more than the 1\.5 m overhang/);
});
