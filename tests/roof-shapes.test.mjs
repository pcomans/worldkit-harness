// Sloped roofs (PHP-361; docs/HEIGHTS.md, Roof shapes): the lidar's reading
// of a roof's shape from its cells (gabled, hipped, skillion, flat, or none
// with its reason), the build's choice (the map's roof:shape wins, else the
// survey's, else flat, each listed), and the roof's planes on any outline
// (OSM2World's method: a ridge on the outline's long axis, the roof falling
// with the distance from it).

import assert from "node:assert/strict";
import test from "node:test";

import {
  AXIS_MAX_DEG, DEFAULT_PITCH_DEG, MIN_ROOF_CELLS, ROOF_SHAPES_FORMAT, ROOF_METHOD_VERSION, ROOF_SHAPES_VERSION,
  chooseRoof, longAxis, measureRoofShape, roofHeightAt, roofPlanes, validateRoofShapes,
} from "../pipeline/lib/roof-shapes.mjs";

const rad = (d) => (d * Math.PI) / 180;
const rot = ([x, y], t) => [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
// A rectangle L x W centred on (100, 200), its long side at `deg` from east (an open ring, as the build gives them).
const rect = (L, W, deg) => [[[[-L / 2, -W / 2], [L / 2, -W / 2], [L / 2, W / 2], [-L / 2, W / 2]].map((p) => rot(p, rad(deg))).map(([x, y]) => [x + 100, y + 200])]];
// The cells (1 m, middle inside the outline shrunk 1 m) of a rectangle with roof(u, v) (u along, v across), plus a little noise.
function cells(L, W, deg, roof) {
  const out = [];
  for (let e = 60; e < 140; e += 1) for (let n = 160; n < 240; n += 1) {
    const [u, v] = rot([e + 0.5 - 100, n + 0.5 - 200], -rad(deg));
    if (Math.abs(u) < L / 2 - 1 && Math.abs(v) < W / 2 - 1) out.push({ e: e + 0.5, n: n + 0.5, z: roof(u, v) + (((e * 7 + n * 13) % 10) - 4.5) * 0.01 });
  }
  return out;
}
const t30 = Math.tan(rad(30));

test("the long axis: a rectangle's long side, whatever its turn; its centre and sizes", () => {
  const a = longAxis(rect(20, 8, 35));
  assert.ok(Math.abs(a.bearing_deg - (90 - 35)) < 0.01, JSON.stringify(a));
  assert.ok(Math.abs(a.L - 20) < 1e-6 && Math.abs(a.W - 8) < 1e-6);
  assert.ok(Math.hypot(a.centre[0] - 100, a.centre[1] - 200) < 1e-6);
});

test("the reading: a gable, a hip, a skillion and a flat roof each read as what they are; the pitch and ridge measured", () => {
  const g = measureRoofShape(cells(20, 8, 35, (u, v) => 12 - t30 * Math.abs(v)), rect(20, 8, 35));
  assert.equal(g.shape, "gabled", JSON.stringify(g));
  assert.ok(Math.abs(g.pitch_deg - 30) < 1.5 && typeof g.ridge_vs_axis_deg === "number" && g.ridge_vs_axis_deg <= 2, JSON.stringify(g));
  assert.ok(Math.abs(g.ridge_m - 12) < 0.2, `ridge ${g.ridge_m}`);
  const h = measureRoofShape(cells(20, 8, 35, (u, v) => 12 - t30 * Math.max(Math.abs(v), Math.abs(u) - 6)), rect(20, 8, 35));
  assert.equal(h.shape, "hipped", JSON.stringify(h));
  const s = measureRoofShape(cells(14, 8, 0, (u, v) => 6 + Math.tan(rad(12)) * v), rect(14, 8, 0));
  assert.equal(s.shape, "skillion", JSON.stringify(s));
  // It rises north, so it faces (falls towards) the south: bearing 180.
  assert.ok(Math.abs(s.downhill_bearing_deg - 180) < 2 && Math.abs(s.pitch_deg - 12) < 1, JSON.stringify(s));
  const f = measureRoofShape(cells(20, 12, 10, () => 9), rect(20, 12, 10));
  assert.equal(f.shape, "flat", JSON.stringify(f));
});

test("the ridge's place across the long axis is read: a gable whose ridge lies 2 m off the outline's middle reads gabled at that offset, and is drawn there; a guess draws it in the middle", () => {
  const g = measureRoofShape(cells(20, 12, 20, (u, v) => 10 - t30 * Math.abs(v - 2)), rect(20, 12, 20));
  assert.equal(g.shape, "gabled", JSON.stringify(g));
  assert.ok(Math.abs(g.ridge_offset_m - 2) < 0.3, `offset ${g.ridge_offset_m}`);
  const c = chooseRoof({ key: "w1", tags: { building: "yes" }, m: { ...g, source_key: "w1", outline_digest: "sha256:aa" }, digest: "sha256:aa" });
  assert.deepEqual([c.ridge_offset_m, c.ridge_offset_by], [g.ridge_offset_m, "survey"]);
  const planes = roofPlanes(c, rect(20, 12, 20));
  const at = rot([0, g.ridge_offset_m], rad(20));
  assert.ok(Math.abs(roofHeightAt(planes.planes, 100 + at[0], 200 + at[1])) < 1e-9, "the ridge drawn at its offset");
  const guess = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "gabled" }, m: null, digest: "sha256:aa" });
  assert.deepEqual([guess.ridge_offset_m, guess.ridge_offset_by], [0, "guess"]);
});

test("the reading refuses to guess: too few cells, a ridge across the long axis, a row of cross ridges: no shape, each with its reason", () => {
  const few = measureRoofShape(cells(6, 5, 0, (u, v) => 5 - t30 * Math.abs(v)), rect(6, 5, 0));
  assert.deepEqual([few.shape, few.why], ["none", "few_cells"], JSON.stringify(few));
  assert.ok(few.roof_cells < MIN_ROOF_CELLS);
  const across = measureRoofShape(cells(20, 12, 0, (u) => 10 - t30 * Math.abs(u)), rect(20, 12, 0));
  assert.deepEqual([across.shape, across.why], ["none", "off_axis"], JSON.stringify(across));
  assert.ok(across.ridge_vs_axis_deg > AXIS_MAX_DEG);
  // Three units, each with its own ridge across the row (the PHP-289 townhouses): no single shape.
  const row = measureRoofShape(cells(36, 10, 0, (u) => 10 - t30 * Math.abs(((u + 18) % 12) - 6)), rect(36, 10, 0));
  assert.deepEqual([row.shape, row.why], ["none", "no_single_shape"], JSON.stringify(row));
});

// A narrow outline's roof cells after the 1 m inset: `rows` rows of 60 cell
// middles (derive-heights.mjs roofCells), all at one height, from (e0, n0).
const strip = (e0, n0, rows) => Array.from({ length: rows * 60 }, (_, k) => ({ e: e0 + (k % 60) + 0.5, n: n0 + Math.floor(k / 60) + 0.5, z: 5 }));
const stripOutline = (e0, n0, rows) => [[[[e0 - 1, n0 - 1], [e0 + 61, n0 - 1], [e0 + 61, n0 + rows + 1], [e0 - 1, n0 + rows + 1], [e0 - 1, n0 - 1]]]];
// Near the plan's origin, further north, and as far out as a projected grid's coordinates run.
const PLACES = [[0, 2], [0, 250], [700_000, 5_000_000]];

test("roof cells on one line fix no plane: not read, with that reason, wherever the building stands; never a throw, never a flat roof with a plane error of 0", () => {
  for (const [e0, n0] of PLACES) {
    const one = measureRoofShape(strip(e0, n0, 1), stripOutline(e0, n0, 1));
    assert.deepEqual([one.shape, one.why, one.roof_cells, one.rms_m], ["none", "cells_on_one_line", 60, null], `at ${e0}, ${n0}: ${JSON.stringify(one)}`);
    // A line of cells running diagonally (a narrow outline at 45 degrees).
    const diagonal = Array.from({ length: 40 }, (_, k) => ({ e: e0 + k + 0.5, n: n0 + k + 0.5, z: 5 }));
    const d = measureRoofShape(diagonal, [[[[e0 - 1, n0], [e0, n0 - 1], [e0 + 41, n0 + 40], [e0 + 40, n0 + 41]]]]);
    assert.deepEqual([d.shape, d.why], ["none", "cells_on_one_line"], `diagonal at ${e0}, ${n0}: ${JSON.stringify(d)}`);
  }
  // The file takes the reason, and the build draws the roof flat, saying why.
  const [e0, n0] = PLACES[0];
  const entry = { source_key: "w1", outline_digest: "sha256:0123456789abcdef0123456789abcdef", cells: 60, ...measureRoofShape(strip(e0, n0, 1), stripOutline(e0, n0, 1)) };
  validateRoofShapes({ format: ROOF_SHAPES_FORMAT, version: ROOF_SHAPES_VERSION, place: "p", square: "849VQJ", survey: { id: "S", flown: "2024-05-02", vertical_datum: "NAVD88", credit: "c" }, method: { version: ROOF_METHOD_VERSION, text: "t" }, buildings: [entry] }, "f");
  const chosen = chooseRoof({ key: "w1", tags: { building: "yes" }, m: entry, digest: entry.outline_digest });
  assert.deepEqual([chosen.shape, chosen.shape_by, chosen.reason], ["flat", "none", "cells_on_one_line"]);
  assert.match(chosen.text, /^w1: drawn flat: its roof cells lie on or near one line/u);
});

test("two rows of roof cells fix a plane: a level strip reads flat, the same wherever the building stands", () => {
  const read = PLACES.map(([e0, n0]) => measureRoofShape(strip(e0, n0, 2), stripOutline(e0, n0, 2)));
  for (const [k, two] of read.entries()) {
    assert.deepEqual([two.shape, two.why, two.roof_cells, two.rms_m.flat, two.rms_m.plane], ["flat", null, 120, 0, 0], `at ${PLACES[k]}: ${JSON.stringify(two)}`);
  }
  // A strip leaning 12 degrees along its length: the one plane is read as steep, to the same numbers, at every place.
  const lean = PLACES.map(([e0, n0]) => measureRoofShape(strip(e0, n0, 2).map((p) => ({ ...p, z: 5 + Math.tan(rad(12)) * (p.e - e0) })), stripOutline(e0, n0, 2)));
  for (const [k, l] of lean.entries()) {
    assert.deepEqual([l.shape, l.pitch_deg, l.downhill_bearing_deg, l.rms_m.plane], ["skillion", 12, 270, 0], `at ${PLACES[k]}: ${JSON.stringify(l)}`);
  }
});

test("a row of roof cells and a few beside it: the few alone would set the roof's fall across the row, so it is not read; with enough beside it, it is", () => {
  // A row of 60 and `beside` cells in the next row, those `up` metres over the row.
  const rowAnd = (e0, n0, beside, up) => [...strip(e0, n0, 1), ...Array.from({ length: beside }, (_, k) => ({ e: e0 + 7 * k + 0.5, n: n0 + 1.5, z: 5 + up }))];
  for (const [e0, n0] of [...PLACES, [32_000_000, 9_900_000]]) {
    for (const [beside, up] of [[1, 1], [3, 1], [3, 0], [8, 0], [8, 1]]) {
      const r = measureRoofShape(rowAnd(e0, n0, beside, up), stripOutline(e0, n0, 2));
      assert.deepEqual([r.shape, r.why, r.roof_cells, r.rms_m], ["none", "cells_on_one_line", 60 + beside, null], `${beside} beside, ${up} m up, at ${e0}, ${n0}: ${JSON.stringify(r)}`);
    }
    // A cell far off the row is still one cell: one 3 m off, three 2 m off, a stub of four at the row's end, all a metre up.
    const far = { "one 3 m off": [[30.5, 3.5]], "three 2 m off": [[10.5, 2.5], [30.5, 2.5], [50.5, 2.5]], "a stub of four": [[0.5, 1.5], [0.5, 2.5], [0.5, 3.5], [0.5, 4.5]] };
    for (const [name, at] of Object.entries(far)) {
      const r = measureRoofShape([...strip(e0, n0, 1), ...at.map(([de, dn]) => ({ e: e0 + de, n: n0 + dn, z: 6 }))], stripOutline(e0, n0, 5));
      assert.deepEqual([r.shape, r.why, r.rms_m], ["none", "cells_on_one_line", null], `${name}, at ${e0}, ${n0}: ${JSON.stringify(r)}`);
    }
    // Enough beside the row: read. Level reads flat; the second row a metre up is no flat roof.
    const level = measureRoofShape([...strip(e0, n0, 1), ...strip(e0, n0 + 1, 1).slice(0, 20)], stripOutline(e0, n0, 2));
    assert.deepEqual([level.shape, level.why, level.roof_cells], ["flat", null, 80], `20 beside at ${e0}, ${n0}: ${JSON.stringify(level)}`);
    // Two short rows, 17 cells each: just enough.
    const short = measureRoofShape(strip(e0, n0, 2).filter((p) => p.e - e0 < 17), stripOutline(e0, n0, 2));
    assert.deepEqual([short.shape, short.why, short.roof_cells], ["flat", null, 34], `two rows of 17 at ${e0}, ${n0}: ${JSON.stringify(short)}`);
    const shorter = measureRoofShape(strip(e0, n0, 2).filter((p) => p.e - e0 < 16), stripOutline(e0, n0, 2));
    assert.deepEqual([shorter.shape, shorter.why, shorter.roof_cells], ["none", "cells_on_one_line", 32], `two rows of 16 at ${e0}, ${n0}: ${JSON.stringify(shorter)}`);
  }
});

test("a ridge's direction is read only from a sloped free gable: a level roof has none, with or without noise, and reads the same wherever the building stands", () => {
  // Dead level: every direction fits alike, so a direction would be rounding noise.
  // Nor is there a gable to fit, free or along the axis: a fall of rounding's size is no fall.
  for (const rows of [2, 4, 9]) {
    const level = PLACES.map(([e0, n0]) => measureRoofShape(strip(e0, n0, rows), stripOutline(e0, n0, rows)));
    for (const [k, l] of level.entries()) {
      assert.deepEqual([l.shape, l.ridge_vs_axis_deg, l.rms_m.gable, l.rms_m.free], ["flat", null, null, null], `${rows} rows at ${PLACES[k]}: ${JSON.stringify(l)}`);
      assert.deepEqual(l, level[0], `${rows} rows at ${PLACES[k]}: not the reading at ${PLACES[0]}`);
    }
  }
  // Level with a centimetre of noise: its best "ridge" follows the noise, not a roof.
  const noisy = measureRoofShape(cells(20, 12, 10, () => 9), rect(20, 12, 10));
  assert.deepEqual([noisy.shape, noisy.ridge_vs_axis_deg], ["flat", null], JSON.stringify(noisy));
  // A sloped free gable still says where its ridge runs: along the axis, or across it (off_axis).
  const gable = measureRoofShape(cells(20, 8, 35, (u, v) => 12 - t30 * Math.abs(v)), rect(20, 8, 35));
  assert.ok(gable.shape === "gabled" && typeof gable.ridge_vs_axis_deg === "number" && gable.ridge_vs_axis_deg <= 2, JSON.stringify(gable));
  const across = measureRoofShape(cells(20, 12, 0, (u) => 10 - t30 * Math.abs(u)), rect(20, 12, 0));
  assert.ok(across.why === "off_axis" && across.ridge_vs_axis_deg > AXIS_MAX_DEG, JSON.stringify(across));
});

test("the one plane is fitted from the cells' own middle: a rippled lean-to reads to the same numbers wherever the building stands", () => {
  // 14 by 8 m, rising north at 12 degrees, with 2 cm of ripple: the plane's error is the ripple's, not the place's.
  const leanTo = (e0, n0) => {
    const out = [];
    for (let i = 0; i < 12; i += 1) for (let j = 0; j < 6; j += 1) out.push({ e: e0 + i + 0.5, n: n0 + j + 0.5, z: 6 + Math.tan(rad(12)) * j + (((i * 7 + j * 13) % 10) - 4.5) * 0.004 });
    return out;
  };
  const outline = (e0, n0) => [[[[e0 - 1, n0 - 1], [e0 + 13, n0 - 1], [e0 + 13, n0 + 7], [e0 - 1, n0 + 7]]]];
  const read = [...PLACES, [32_000_000, 9_900_000]].map(([e0, n0]) => measureRoofShape(leanTo(e0, n0), outline(e0, n0)));
  const numbers = (r) => [r.shape, r.pitch_deg, r.downhill_bearing_deg, r.rms_m.plane, r.ridge_m, r.eave_m];
  assert.equal(read[0].shape, "skillion", JSON.stringify(read[0]));
  assert.ok(read[0].rms_m.plane > 0 && read[0].rms_m.plane < 0.02, JSON.stringify(read[0]));
  for (const r of read) assert.deepEqual(numbers(r), numbers(read[0]), JSON.stringify(r));
  // And to every other field.
  for (const r of read) assert.deepEqual(r, read[0], JSON.stringify(r));
});

test("the choice: the map's roof:shape wins, else the survey's, else flat; every flat roof with a reason, every value read or guessed", () => {
  const read = { source_key: "w1", outline_digest: "sha256:aa", shape: "gabled", why: null, pitch_deg: 25, downhill_bearing_deg: null, ridge_m: 9, eave_m: 7 };
  const now = { digest: "sha256:aa" };
  const survey = chooseRoof({ key: "w1", tags: { building: "yes" }, m: read, ...now });
  assert.deepEqual([survey.shape, survey.shape_by, survey.pitch_deg, survey.pitch_by], ["gabled", "survey", 25, "survey"]);
  const mapFlat = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "flat" }, m: read, ...now });
  assert.deepEqual([mapFlat.shape, mapFlat.shape_by, mapFlat.reason], ["flat", "map", "map_flat"]);
  const mapGable = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "gabled" }, m: { ...read, shape: "flat", pitch_deg: null }, ...now });
  assert.deepEqual([mapGable.shape, mapGable.shape_by, mapGable.pitch_deg, mapGable.pitch_by], ["gabled", "map", DEFAULT_PITCH_DEG, "guess"]);
  const mapGableRead = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "gabled" }, m: read, ...now });
  assert.deepEqual([mapGableRead.pitch_deg, mapGableRead.pitch_by], [25, "survey"]);
  const dome = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "dome" }, m: read, ...now });
  assert.deepEqual([dome.shape, dome.reason], ["flat", "map_shape_not_drawn"]);
  const none = chooseRoof({ key: "w1", tags: { building: "yes" }, m: null, ...now });
  assert.deepEqual([none.shape, none.reason], ["flat", "not_measured"]);
  const unread = chooseRoof({ key: "w1", tags: { building: "yes" }, m: { ...read, shape: "none", why: "few_cells", pitch_deg: null }, ...now });
  assert.deepEqual([unread.shape, unread.reason], ["flat", "few_cells"]);
  const moved = chooseRoof({ key: "w1", tags: { building: "yes" }, m: read, digest: "sha256:bb" });
  assert.deepEqual([moved.shape, moved.reason], ["flat", "outline_changed"]);
  // Only gables are drawn (PHP-361: gables first; hips and skillions wait): a hip or a skillion, read or tagged, is drawn flat, said (not as a gable).
  const hipRead = chooseRoof({ key: "w1", tags: { building: "yes" }, m: { ...read, shape: "hipped" }, ...now });
  assert.deepEqual([hipRead.shape, hipRead.shape_by, hipRead.reason], ["flat", "survey", "hipped_not_drawn"]);
  const hipTagged = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "hipped" }, m: read, ...now });
  assert.deepEqual([hipTagged.shape, hipTagged.shape_by, hipTagged.reason], ["flat", "map", "hipped_not_drawn"]);
  const skillRead = chooseRoof({ key: "w1", tags: { building: "yes" }, m: { ...read, shape: "skillion", downhill_bearing_deg: 90, pitch_deg: 10 }, ...now });
  assert.deepEqual([skillRead.shape, skillRead.shape_by, skillRead.reason], ["flat", "survey", "skillion_not_drawn"]);
  const skillTagged = chooseRoof({ key: "w1", tags: { building: "yes", "roof:shape": "skillion", "roof:direction": "270" }, m: null, ...now });
  assert.deepEqual([skillTagged.shape, skillTagged.shape_by, skillTagged.reason], ["flat", "map", "skillion_not_drawn"]);
  for (const c of [survey, mapFlat, mapGable, dome, none, unread, moved, hipRead, hipTagged, skillRead, skillTagged]) assert.ok(typeof c.text === "string" && c.text.startsWith("w1: "), JSON.stringify(c));
});

test("the planes: a gable on the long axis is the ridge at the top, falling at its pitch to the eaves, on any outline; a hip or a skillion has none", () => {
  const fp = rect(20, 8, 35);
  const g = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m: 0 }, fp);
  assert.equal(g.planes.length, 2);
  assert.ok(Math.abs(roofHeightAt(g.planes, 100, 200)) < 1e-9, "the ridge at the top");
  assert.ok(Math.abs(g.rise_m - 4 * t30) < 1e-9, `rise ${g.rise_m}`);
  for (const [e, n] of fp[0][0]) assert.ok(Math.abs(roofHeightAt(g.planes, e, n) + 4 * t30) < 1e-9, "every eave at the rise");
  // Along the ridge the height does not change: a point 8 m along the long axis.
  const along = rot([8, 0], rad(35));
  assert.ok(Math.abs(roofHeightAt(g.planes, 100 + along[0], 200 + along[1])) < 1e-9);
  // Only a gable has planes: a hip or a skillion is refused by name (chooseRoof never draws one).
  assert.throws(() => roofPlanes({ shape: "hipped", pitch_deg: 30 }, fp), /roofPlanes: a hipped roof has no planes/u);
  assert.throws(() => roofPlanes({ shape: "skillion", pitch_deg: 10, downhill_bearing_deg: 180 }, fp), /roofPlanes: a skillion roof has no planes/u);
  // An L outline: the ridge still on its long axis, the height a field over all of it.
  const L = [[[[0, 0], [30, 0], [30, 8], [8, 8], [8, 20], [0, 20], [0, 0]]]];
  const l = roofPlanes({ shape: "gabled", pitch_deg: 20, ridge_offset_m: 0 }, L);
  assert.ok(l.rise_m > 0 && l.planes.length === 2);
});

test("the roof-shapes file: its format checked; an entry of another method or with a field missing refused by name", () => {
  const body = {
    format: ROOF_SHAPES_FORMAT, version: ROOF_SHAPES_VERSION, place: "p", square: "849VQJ", survey: { id: "S", flown: "2024-05-02", vertical_datum: "NAVD88", credit: "c" },
    method: { version: ROOF_METHOD_VERSION, text: "t" },
    buildings: [{ source_key: "w1", outline_digest: "sha256:0123456789abcdef0123456789abcdef", cells: 50, roof_cells: 50, shape: "gabled", why: null, axis_bearing_deg: 55, ridge_vs_axis_deg: 1, ridge_offset_m: 0.5, pitch_deg: 25, downhill_bearing_deg: null, ridge_m: 9, eave_m: 7, rms_m: { flat: 1, plane: 0.9, gable: 0.1, hip: 0.3 } }],
  };
  assert.equal(validateRoofShapes(body, "f"), body);
  assert.throws(() => validateRoofShapes({ ...body, method: { version: ROOF_METHOD_VERSION + 1, text: "t" } }, "f"), /f: measured by method version/u);
  const { pitch_deg: _, ...short } = body.buildings[0];
  assert.throws(() => validateRoofShapes({ ...body, buildings: [short] }, "f"), /f buildings\[0\]: needs exactly/u);
  assert.throws(() => validateRoofShapes({ ...body, buildings: [{ ...body.buildings[0], shape: "dome" }] }, "f"), /shape/u);
});

// --- Drawn in a tile (pipeline/lib/tile-meshes.mjs tileStage) ---------------------

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { MIN_CORNER_M } from "../pipeline/lib/pieces.mjs";

const RECT_MM = [0, 0, 400_000, 400_000];
const stageOf = (buildings, level = 0) => tileStage({ vertices: [], triangles: [], palette: [], buildings, barriers: [], pieces: [], decks: [], objects: [] }, { level, rect: RECT_MM, skirt_m: 0.55, name: "made-up" });
const pointsOf = (part) => Array.from({ length: part.positions.length / 3 }, (_, k) => [part.positions[3 * k], part.positions[3 * k + 1], part.positions[3 * k + 2]]);
const PALETTE = JSON.parse(readFileSync(new URL("../pipeline/kit/palette.json", import.meta.url), "utf8"));
const planArea = (pts) => {
  let s = 0;
  for (let k = 0; k < pts.length; k += 3) {
    const [a, b, c] = [pts[k], pts[k + 1], pts[k + 2]];
    s += Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / 2;
  }
  return s;
};

test("a sloped roof in a tile: its slopes in the roof swatch over the whole outline, under the box's top; the gable ends in the wall's material up to the ridge; no flat roof; collision under the roof", () => {
  const fp = rect(20, 8, 35);
  const roof = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m: 0 }, fp);
  const stage = stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 9, roof }]);
  const parts = stage.parts.filter((p) => p.node === "buildings");
  const walls = parts.find((p) => p.feature === "building");
  const slopes = parts.find((p) => p.feature === `swatch_${PALETTE.roof_default}`);
  assert.ok(walls && slopes, JSON.stringify(parts.map((p) => p.feature)));
  assert.equal(parts.length, 2);
  const top = 19;
  const rise = 4 * t30;
  // The slopes: every point on the roof's planes (z = -north), covering the outline's 160 m2 once.
  const sp = pointsOf(slopes);
  for (const [x, y, z] of sp) assert.ok(Math.abs(y - (top + roofHeightAt(roof.planes, x, -z))) < 0.002, `a roof point at ${x}, ${y}, ${z}`);
  assert.ok(Math.abs(planArea(sp) - 160) < 0.05, `the slopes cover ${planArea(sp)} m2`);
  assert.ok(Math.max(...sp.map((p) => p[1])) <= top + 1e-6 && Math.min(...sp.map((p) => p[1])) >= top - rise - 0.002);
  // Every slope triangle faces up.
  for (let k = 1; k < slopes.normals.length; k += 3) assert.ok(slopes.normals[k] > 0.5, `a slope normal ${slopes.normals[k]}`);
  // The walls reach the ridge (the gable ends) and no higher; the long walls stop at the eaves.
  const wp = pointsOf(walls);
  assert.ok(Math.abs(Math.max(...wp.map((p) => p[1])) - top) < 0.002, "the gable ends reach the ridge");
  assert.ok(!wp.some((p) => p[1] > top - rise + 0.002 && Math.abs(roofHeightAt(roof.planes, p[0], -p[2])) > 0.01 && Math.abs(p[1] - (top + roofHeightAt(roof.planes, p[0], -p[2]))) > 0.002), "every wall top follows the roof");
  // No flat cap: nothing of the walls' material faces up (its walls, and its underside at the base where the level draws one).
  for (let k = 1; k < walls.normals.length; k += 3) assert.ok(walls.normals[k] < 1e-6, "nothing of the walls' part faces up");
  // Collision: every prism point under the roof over it, none over the ridge.
  const pts = stage.collision.convex.flatMap((c) => pointsOf({ positions: c.points }));
  assert.ok(pts.length > 0 && pts.every(([x, y, z]) => y <= top + 1e-6 && (y <= 10 + 1e-6 || Math.abs(y - (top + roofHeightAt(roof.planes, x, -z))) < 0.002)), "the prisms reach the roof, not the box's top");
});

test("a decorated gable uses the wall mix over its slopes at every far level", () => {
  const footprint = rect(20, 8, 35);
  const roof = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m: 0.8 }, footprint);
  for (const level of [1, 2, 3, 4]) {
    const stage = stageOf([{ footprint, base_elevation_m: 10, height_m: 9, colour: [51, 102, 153], roof }], level);
    const parts = stage.parts.filter((p) => p.node === "buildings");
    assert.ok(parts.every((p) => p.feature === "piece" && Math.abs(p.colors[0] - 0.2) < 1e-6));
    const slopes = parts.flatMap((p) => pointsOf(p).filter((_, i) => p.normals[3 * i + 1] > 0));
    assert.ok(Math.abs(planArea(slopes) - 160) < 0.05);
    for (const [x, y, z] of slopes) assert.ok(Math.abs(y - 19 - roofHeightAt(roof.planes, x, -z)) < 0.002);
  }
});

test("a flat box draws as before; a coloured near box with a sloped roof, or a roof whose eaves fall under 2 m over its base, is refused by name", () => {
  const fp = rect(20, 8, 35);
  const flat = stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 9 }]).parts.filter((p) => p.node === "buildings");
  assert.deepEqual(flat.map((p) => p.feature), ["building"]);
  const roof = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m: 0 }, fp);
  assert.throws(() => stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 9, colour: [1, 2, 3], roof }]), /made-up: building 0: a sloped roof on a box with its own colour/u);
  assert.throws(() => stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 3, roof }]), /made-up: building 0: its sloped roof's eaves .* under 2 m over its base/u);
});

test("a ridge crossing a wall within MIN_CORNER_M of its corner meets the wall at that corner: no wall piece shorter than MIN_CORNER_M (a tile's 16-bit positions fold a shorter one to a line), the roof still over the whole outline and meeting the walls", () => {
  // A 20 by 8 m outline (an open ring, as the build gives them) with a 1 by 2 m notch in its north wall; the ridge read 2 mm north of the notch's floor, so it crosses the notch's two side walls 2 mm from their corners; and read on the notch's floor itself.
  const fp = [[[[0, 0], [20, 0], [20, 8], [10, 8], [10, 6], [9, 6], [9, 8], [0, 8]].map(([e, n]) => [e + 100, n + 200])]];
  for (const ridge_offset_m of [2.002, 2]) {
    const roof = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m }, fp);
    const stage = stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 9, roof }]);
    const parts = stage.parts.filter((p) => p.node === "buildings");
    const walls = parts.find((p) => p.feature === "building");
    const slopes = parts.find((p) => p.feature === `swatch_${PALETTE.roof_default}`);
    const wp = pointsOf(walls);
    // The walls' upright triangles (their normals level; the part also holds the underside the level draws).
    for (let k = 0; k < wp.length; k += 3) {
      if (Math.abs(walls.normals[3 * k + 1]) > 1e-6) continue;
      const plan = [...new Map(wp.slice(k, k + 3).map(([x, , z]) => [`${x},${z}`, [x, z]])).values()];
      assert.equal(plan.length, 2, `a wall triangle on ${plan.length} plan points: ${JSON.stringify(wp.slice(k, k + 3))}`);
      const length = Math.hypot(plan[1][0] - plan[0][0], plan[1][1] - plan[0][1]);
      assert.ok(length >= MIN_CORNER_M, `a wall piece ${length} m long, under ${MIN_CORNER_M} m: ${JSON.stringify(plan)}`);
    }
    const sp = pointsOf(slopes);
    assert.ok(Math.abs(planArea(sp) - (160 - 2)) < 0.05, `the slopes cover ${planArea(sp)} m2`);
    // Every slope corner is one of the walls' points, at the walls' height there (the two meet vertex to vertex).
    const wallTops = new Map();
    for (const [x, y, z] of wp) if (y > 10 + 1e-6) wallTops.set(`${x},${z}`, y);
    for (const [x, y, z] of sp) {
      if (wallTops.has(`${x},${z}`)) assert.ok(Math.abs(wallTops.get(`${x},${z}`) - y) < 1e-9, `the slope at ${y} where the wall's top is ${wallTops.get(`${x},${z}`)}`);
      else assert.fail(`a slope corner at ${x}, ${y}, ${z} is none of the walls' points`);
    }
  }
});

// --- End to end on a made-up place ---------------------------------------------------

import { execFile } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { COVERAGE, fitRecord, lookFacade } from "../pipeline/lib/look-facade.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { L_SHAPE, look, massing } from "./fixtures/look-outlines.mjs";
import { readGenerated } from "../pipeline/lib/world-tree.mjs";
import { ORIGIN } from "./fixtures/world-place.mjs";
import { writeSlopedPlace } from "./fixtures/sloped-place.mjs";
import { EAST_CELL, SLOPED_BUILDINGS, squareDir } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});

test("a gable checks mapped levels at the eave, independent of its internal seat", () => {
  const footprint = rect(42, 14.5, 0);
  const outline = footprint[0][0];
  const read = readLook(look({ fit: fitRecord(outline) }), "made-up/look.json");
  const gable = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m: 0 }, footprint);
  const draw = (height) => lookFacade(read, massing({ outline, height, levels: 7 }), { gable });
  // At 21 m the eave clears 7 x 2.4 m by less than the 5 cm seat.
  const { report, solids } = draw(21);
  assert.equal(report.storeys.length, 7);
  assert.equal(new Set(report.openings.map((o) => o.storey)).size, 7);
  assert.equal(report.marks.storey_m.value, Number(((21 - gable.rise_m) / 7).toFixed(4)));
  assert.equal(Math.max(...solids.flatMap((s) => s.vertices.map((v) => v[2]))), 21);
  assert.ok(report.storeys.at(-1).z[1] < 21 - gable.rise_m);
  for (const eave of [16.79, 42.01]) {
    assert.ok(draw(eave + gable.rise_m).report.listed.some((item) => item.what === "levels"));
  }
});

test("pitched_roof agrees with a chosen gable but cannot supply one on its own", () => {
  const file = look({ fit: fitRecord(L_SHAPE), overrides: { roofline: { pick: ["pitched_roof"] }, roof_shape: { pick: ["gabled"] }, ridge_axis: { pick: ["long_axis"] } } });
  const read = readLook(file, "made-up/look.json");
  const box = massing({ outline: L_SHAPE, height: 22 });
  const pitched = (p) => p.param === "roofline" && p.value === "pitched_roof";
  const flat = lookFacade(read, box);
  assert.ok(flat.report.not_drawn.some(pitched));
  const gable = roofPlanes({ shape: "gabled", pitch_deg: 23, ridge_offset_m: 1.2 }, [[L_SHAPE]]);
  const out = lookFacade(read, box, { gable });
  assert.ok(out.report.honoured.some(pitched));
  for (const param of ["roof_shape", "ridge_axis"]) {
    assert.ok(flat.report.not_drawn.some((p) => p.param === param));
    assert.ok(out.report.honoured.some((p) => p.param === param));
  }
  file.parts[0].answers.ridge_axis.pick = ["short_axis"];
  const conflict = lookFacade(readLook(file, "made-up/look.json"), box, { gable });
  assert.ok(conflict.report.not_drawn.some((p) => p.param === "ridge_axis" && p.reason.includes("long-axis")));
  assert.ok(COVERAGE["roofline.pitched_roof"].drawn);
  assert.equal(out.report.marks.height_m.value, 22);
  assert.match(out.report.marks.gable_seat_m.ev, /^guess:/u);
  assert.ok(out.report.storeys.every(({ z }) => z[1] <= 22 - gable.rise_m));
});

test("a decorated survey gable keeps its ridge, pitch, walls and chosen roof material", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeSlopedPlace(dir);
  const derived = await run("derive-roof-shapes.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(derived.code, 0, derived.output);
  const d = join(squareDir(root, EAST_CELL), "buildings", "w350");
  mkdirSync(d, { recursive: true });
  const ring = [[30, 150], [50, 150], [50, 158], [30, 158]];
  const overrides = { roof_material: { pick: ["metal"] }, roof_colour: { pick: ["charcoal"] }, roofline: { pick: ["pitched_roof"] } };
  writeFileSync(join(d, "look.json"), JSON.stringify(look({ mapId: "w350", fit: fitRecord(ring), overrides })));
  const out = join(dir, "out");
  const built = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  const roof = todo.roof_shapes.buildings.find((r) => r.source_key === "w350");
  assert.equal(roof.drawn, "gabled", roof.text);
  assert.equal(roof.pitch_by, "survey");
  const projection = createProjection(ORIGIN);
  const inFootprint = ([x, , z]) => x > 29 && x < 51 && -z > 149 && -z < 159;
  const near = treeTiles(out, { projection }).flatMap((t) => t.pieces.flatMap((p) => p.triangles.filter((tri) => tri.points.every(inFootprint))));
  const slopes = near.filter((t) => t.material === `swatch_${PALETTE.roof.metal.charcoal}`).flatMap((t) => t.points);
  assert.ok(Math.abs(planArea(slopes) - 160) < 1, `roof coverage ${planArea(slopes)} m²`);
  const top = Math.max(...slopes.map((p) => p[1]));
  const bottom = Math.min(...near.flatMap((t) => t.points.map((p) => p[1])));
  assert.ok(Math.abs(top - bottom - roof.rise_m - roof.eave_over_base_m) < 0.03, JSON.stringify({ top, bottom, roof }));
  const { planes } = roofPlanes(roof, [[ring]]);
  for (const [x, y, z] of slopes) assert.ok(Math.abs(y - top - roofHeightAt(planes, x, -z)) < 0.03);
  for (const tri of near) for (const [x, y, z] of tri.points) assert.ok(y <= top + roofHeightAt(planes, x, -z) + 0.03);
  const far = treeTiles(out, { T: 1, projection }).flatMap((t) => t.buildings).filter((b) => b.rings[0].every(([x, z]) => inFootprint([x, 0, z])));
  assert.equal(far.length, 1);
  assert.ok(far[0].triangles.every((t) => t.material === "piece" && t.colour));
  const upper = far[0].triangles.flatMap((t) => t.points).filter((p) => p[1] > far[0].base_m + 0.1);
  assert.ok(upper.some((p) => p[1] < far[0].top_m - 1));
  for (const [x, y, z] of upper) assert.ok(Math.abs(y - far[0].top_m - roofHeightAt(planes, x, -z)) < 0.03);
});

test("each slope lit and collided as its own plane, on an outline whose walls the ridge leaves and re-enters: every slope triangle's normal its face's, every collision piece's top on one plane, the pieces covering the outline once; also where the ridge runs through a corner", () => {
  // A 30 by 9 m outline with a notch in each long wall, the south one's tip at 3 m; a ridge 1.5 m south of the middle runs through that tip.
  const fp = [[[[0, 0], [12, 0], [14, 3], [16, 0], [30, 0], [30, 9], [18, 9], [15, 6], [12, 9], [0, 9]].map(([e, n]) => [e + 100, n + 200])]];
  const area = 30 * 9 - 6 - 9;
  for (const ridge_offset_m of [0, -1.5]) {
    const roof = roofPlanes({ shape: "gabled", pitch_deg: 30, ridge_offset_m }, fp);
    const stage = stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 9, roof }]);
    const slopes = stage.parts.find((p) => p.node === "buildings" && p.feature === `swatch_${PALETTE.roof_default}`);
    const sp = pointsOf(slopes);
    assert.ok(Math.abs(planArea(sp) - area) < 0.05, `offset ${ridge_offset_m}: the slopes cover ${planArea(sp)} m2, not ${area}`);
    for (let k = 0; k < sp.length; k += 3) {
      const [a, b, c] = sp.slice(k, k + 3);
      const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const len = Math.hypot(...n) * Math.sign(n[1]);
      const stored = [...slopes.normals.slice(3 * k, 3 * k + 3)];
      assert.ok(n.every((x, i) => Math.abs(x / len - stored[i]) < 1e-6), `offset ${ridge_offset_m}: a slope triangle facing ${n.map((x) => (x / len).toFixed(3))} lit as ${stored.map((x) => x.toFixed(3))}`);
    }
    let covered = 0;
    for (const c of stage.collision.convex) {
      const tops = pointsOf({ positions: c.points }).filter(([, y]) => y > 10 + 1e-6);
      const plane = roof.planes.find((pl) => tops.every(([x, y, z]) => Math.abs(19 + pl.a + pl.b * x - pl.c * z - y) < 1e-6));
      assert.ok(plane, `offset ${ridge_offset_m}: a collision piece's top on more than one plane, under the roof between its corners: ${JSON.stringify(tops)}`);
      const ring = tops.map(([x, , z]) => [x, z]);
      covered += Math.abs(ring.reduce((sum, p, k) => sum + p[0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * p[1], 0) / 2);
    }
    assert.ok(Math.abs(covered - area) < 0.05, `offset ${ridge_offset_m}: the collision covers ${covered} m2, not ${area}`);
  }
});
test("a wall that runs almost along the ridge, two of its corners within a hair of it, is on the ridge as a whole", () => {
  // Two wings that meet at a 2 m wall 1 mm past the middle at one end and 13 mm at the other: only the second end has a wall that crosses the ridge.
  const fp = [[[[0, 0], [20, 0], [20, 8], [10, 8], [10, 4.001], [8, 4.013], [8, 2], [0, 2]].map(([e, n]) => [e + 100, n + 200])]];
  const roof = { planes: [{ a: -102, b: 0, c: 0.5 }, { a: 102, b: 0, c: -0.5 }] };
  const area = 8 * 2 + 2 * 4.007 + 10 * 8;
  const slopes = stageOf([{ footprint: fp, base_elevation_m: 10, height_m: 9, roof }]).parts.find((p) => p.node === "buildings" && p.feature === `swatch_${PALETTE.roof_default}`);
  assert.ok(Math.abs(planArea(pointsOf(slopes)) - area) < 0.05, `the slopes cover ${planArea(pointsOf(slopes))} m2, not ${area}`);
});
test("end to end: derived from a point cloud into the tree, read by the build, drawn sloped where chosen, every flat roof listed with its reason", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, root, points, survey } = writeSlopedPlace(dir);
  const derived = await run("derive-roof-shapes.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(derived.code, 0, derived.output);
  const file = readGenerated(join(squareDir(join(root,"selections/world-test"), EAST_CELL), "roof-shapes.json"));
  assert.ok(file, "the roof-shapes file, intact");
  validateRoofShapes(file, "east");
  const read = Object.fromEntries(file.buildings.map((b) => [b.source_key, b]));
  assert.deepEqual(["w350", "w351", "w352", "w353", "w354", "w355", "w356"].map((k) => [k, read[k]?.shape, read[k]?.why]),
    [["w350", "gabled", null], ["w351", "hipped", null], ["w352", "skillion", null], ["w353", "gabled", null], ["w354", "none", "no_single_shape"], ["w355", "flat", null], ["w356", "none", "cells_on_one_line"]]);
  // The narrow one: a row of roof cells, more than enough of them, and nothing fitted. The others are read all the same.
  assert.ok(read.w356.roof_cells >= MIN_ROOF_CELLS && read.w356.rms_m === null, JSON.stringify(read.w356));
  assert.ok(Math.abs(read.w350.pitch_deg - 30) < 1.5 && Math.abs(read.w352.downhill_bearing_deg - 180) < 3, JSON.stringify([read.w350, read.w352]));
  assert.match(derived.output, /roof shapes read: .*gabled 2.*hipped 1.*skillion 1/u);

  const out = join(dir, "out");
  const built = await run("build-slice.mjs", [place, out, "--grade"]);
  assert.equal(built.code, 0, built.output.slice(-3000));
  assert.match(built.output, /roof shapes \(the survey's, SYNTHETIC_SURVEY_A; 1 roof-shapes file; todo\.json roof_shapes\): 2 drawn sloped \(gabled 2\)/u);
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  const chosen = Object.fromEntries(todo.roof_shapes.buildings.map((b) => [b.source_key, [b.shape, b.shape_by, b.reason, b.pitch_by]]));
  assert.deepEqual(["w350", "w351", "w352", "w353", "w354", "w355", "w356"].map((k) => chosen[k]), [
    ["gabled", "survey", "survey", "survey"], ["flat", "survey", "hipped_not_drawn", null], ["flat", "survey", "skillion_not_drawn", null],
    ["flat", "map", "map_flat", null], ["flat", "none", "no_single_shape", null], ["gabled", "map", "map", "guess"],
    ["flat", "none", "cells_on_one_line", null],
  ]);
  assert.match(built.output, /drawn flat \(.*cells_on_one_line 1/u);
  for (const b of todo.roof_shapes.buildings) assert.ok(typeof b.text === "string" && b.text.startsWith(`${b.source_key}: `), JSON.stringify(b));
  // Drawn: the sloped in the roof swatch, the rest with a flat top.
  const drawn = {};
  for (const tile of treeTiles(out, { projection: createProjection(ORIGIN) })) {
    for (const b of tile.buildings) {
      const [x, n] = [b.plan.reduce((s, p) => s + p[0], 0) / b.plan.length, -b.plan.reduce((s, p) => s + p[1], 0) / b.plan.length];
      const hit = SLOPED_BUILDINGS.find(({ box }) => x > box[0] && x < box[2] && n > box[1] && n < box[3]);
      if (hit) drawn[`w${hit.id}`] = b.triangles.some((t) => t.material === `swatch_${PALETTE.roof_default}`);
    }
  }
  assert.deepEqual(drawn, { w350: true, w351: false, w352: false, w353: false, w354: false, w355: true, w356: false });
});
