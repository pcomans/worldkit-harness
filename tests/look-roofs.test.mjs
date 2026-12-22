import test from "node:test";
import assert from "node:assert/strict";
import * as roofs from "../pipeline/lib/roof-shapes.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { lookFacade, fitRecord } from "../pipeline/lib/look-facade.mjs";
import { look, massing } from "./fixtures/look-outlines.mjs";

const rect = [[0, 0], [24, 0], [24, 10], [0, 10]];
const key = "w900300";
function choose(shape, axis = "cannot_tell", options = {}) {
  const ring = options.ring ?? rect;
  const overrides = { ...options.answers, roof_shape: { pick: [shape] }, ridge_axis: { pick: [axis] } };
  const model = readLook(look({ fit: fitRecord(ring), overrides }), "test");
  const choice = roofs.chooseRoof({ key, tags: options.tags ?? {}, m: options.m, digest: "test" });
  const { roof, decision } = roofs.chooseLookRoof({ key, footprint: [[ring]], height: 6, levels: 2, look: model, choice, ...options });
  const out = lookFacade(model, massing({ outline: ring, height: 6, levels: 2 }), { gable: roof });
  return { roof, decision, out };
}

for (const shape of ["gabled", "hipped", "skillion"]) test("photo " + shape + " has a closed coloured cap without losing the upper floor", () => {
  const { roof, decision, out } = choose(shape);
  assert.equal(decision.drawn, shape);
  assert.equal(decision.shape_by, "photo");
  assert.equal(decision.pitch_by, "guess");
  assert.ok(roof.rise_m > 0 && roof.rise_m <= 1.2);
  assert.equal(out.report.storeys.length, 2);
  assert.ok(out.report.honoured.some((x) => x.param === "roof_shape" && x.value === shape));
  assert.equal(Math.max(...out.solids.flatMap((s) => s.vertices.map((p) => p[2]))), 6);
  assert.ok(out.report.checked.near);
});

test("explicit flat roofs, changed outlines and members keep priority", () => {
  for (const opt of [{ tags: { "roof:shape": "flat" } }, { m: { outline_digest: "test", shape: "flat" } }, { parts: true }, { changed: true }]) {
    assert.equal(choose("gabled", "long_axis", opt).roof, null);
  }
  for (const pick of ["complex", "other", "flat", "cannot_tell"]) assert.equal(choose(pick).roof, null);
});

test("a ridge across a building runs the short way", () => {
  const { roof, out } = choose("gabled", "short_axis");
  assert.ok(Math.abs(roofs.roofHeightAt(roof.planes, 12, 0)) < 1e-6);
  assert.ok(roofs.roofHeightAt(roof.planes, 0, 5) < 0);
  assert.ok(out.report.honoured.some((x) => x.param === "ridge_axis" && x.value === "short_axis"));
});

test("a photographed stepped gable follows the two offset ridges and respects a mapped or measured roof", () => {
  const ring = [[0, 0], [8, 0], [19, 0], [19, 3], [34, 3], [34, 13], [18, 13], [18, 10], [0, 10]];
  const { roof, decision, out } = choose("stepped_gable", "long_axis", { ring });
  assert.equal(decision.drawn, "stepped_gable");
  assert.equal(decision.wings, 2);
  assert.ok(roof.planes.facets.length);
  assert.ok(out.report.checked.near);
  assert.ok(out.report.honoured.some(x => x.param === "roof_shape" && x.value === "stepped_gable"));
  assert.equal(out.report.storeys.length, 2);
  assert.equal(Math.max(...out.solids.flatMap(s => s.vertices.map(p => p[2]))), 6);
  for (const opt of [{ tags: { "roof:shape": "flat" } }, { m: { outline_digest: "test", shape: "flat" } }]) {
    assert.equal(choose("stepped_gable", "long_axis", { ring, ...opt }).roof, null);
  }
});

test("an unconfirmed roof step is reported and keeps the ordinary gable", () => {
  const ring = [[0, 0], [19, 0], [19, 3], [34, 3], [34, 13], [0, 13]];
  const { decision, out } = choose("stepped_gable", "long_axis", { ring });
  assert.equal(decision.drawn, "gabled");
  assert.match(decision.text, /step/);
  assert.ok(out.report.not_drawn.some(x => x.param === "roof_shape" && x.value === "stepped_gable"));
});

test("a measured gable keeps its pitch and offset over a contrary photo", () => {
  const m = { outline_digest: "test", shape: "gabled", pitch_deg: 20, ridge_offset_m: 0.5 };
  const { roof, decision } = choose("flat", "cannot_tell", { m, measurement: m });
  assert.equal(decision.shape_by, "survey");
  assert.equal(decision.pitch_by, "survey");
  assert.equal(decision.pitch_deg, 20);
  assert.ok(Math.abs(roof.rise_m - 5.5 * Math.tan(Math.PI / 9)) < 1e-8);
});

test("decorated hips and single slopes honour the survey and map", () => {
  const m = { outline_digest: "test", shape: "skillion", pitch_deg: 4, downhill_bearing_deg: 90 };
  const { roof, decision } = choose("flat", "cannot_tell", { m, measurement: m });
  assert.equal(decision.drawn, "skillion");
  assert.equal(decision.pitch_by, "survey");
  for (const [x, , z] of roof.planes.facets.flat()) assert.ok(Math.abs(z + x * Math.tan(Math.PI / 45)) < 1e-8);
  const hip = choose("flat", "cannot_tell", { tags: { "roof:shape": "hipped" }, m, measurement: m });
  assert.equal(hip.decision.drawn, "hipped");
  assert.equal(hip.decision.shape_by, "map");
  assert.equal(hip.decision.pitch_by, "guess");
  assert.equal(hip.roof.planes.facets.length, 6);
});

test("a slope too tall for the building is reported as an estimate", () => {
  const m = { outline_digest: "test", shape: "gabled", pitch_deg: 50, ridge_offset_m: 0 };
  const { decision, out } = choose("gabled", "long_axis", { m, measurement: m });
  assert.equal(decision.pitch_by, "guess");
  assert.equal(out.report.storeys.length, 2);
});

test("a low eave keeps two known window rows without raising the roof", () => {
  for (const [pitch_deg, rows] of [[19, 2], [23, 1]]) {
    const m = { outline_digest: "test", shape: "gabled", pitch_deg, ridge_offset_m: 0 };
    const { roof, decision, out } = choose("gabled", "long_axis", { m, measurement: m });
    assert.equal(decision.pitch_deg, pitch_deg);
    assert.equal(out.report.storeys.length, rows);
    assert.equal(Math.max(...out.solids.flatMap((s) => s.vertices.map((p) => p[2]))), 6);
    if (rows === 2) {
      assert.ok(out.report.openings.some((o) => o.storey === 1));
      const guess = massing({ outline: rect, height: 6, levels: 2, heightEv: "guess: default height" });
      const model = readLook(look({ fit: fitRecord(rect) }), "test");
      assert.equal(lookFacade(model, guess, { gable: roof }).report.storeys.length, 1);
    }
  }
});

const clay = { roof_material: { pick: ["tile"] }, roof_colour: { pick: ["terracotta_orange"] } };
test("a compound tile roof turns with the wings and keeps its peak and two rows", () => {
  const ring = [[0, 0], [36, 0], [36, 9], [10, 9], [10, 26], [0, 26]];
  const { roof, decision, out } = choose("complex", "cannot_tell", { ring, answers: clay });
  assert.equal(decision.drawn, "complex");
  assert.equal(decision.ridges_by, "guess");
  assert.match(decision.text, /ridge layout \(guess\)/u);
  assert.equal(decision.pitch_by, "guess");
  assert.equal(out.report.storeys.length, 2);
  const vertices = roof.planes.facets.flat();
  assert.equal(Math.max(...vertices.map(p => p[2])), 0);
  for (const face of roof.planes.facets) assert.ok(new Set(face.map(p => p[2])).size > 1);
  for (const axis of [0, 1]) assert.ok(vertices.some(p => p[axis] > 15 && p[2] > -roof.rise_m));
  assert.ok(out.report.checked.near);
});

test("the picker cannot submit clay tiles on a flat roof", () => {
  assert.throws(() => choose("flat", "cannot_tell", { answers: clay }),
    /answers.roof_material.*roof_shape=flat.*roof_material=tile.*slope.*cannot_tell/u);
  assert.doesNotThrow(() => choose("cannot_tell", "cannot_tell", { answers: clay }));
});

test("a flat cap reports skipped clay tile and does not paint it on the slab", () => {
  const { out } = choose("complex", "cannot_tell", { answers: clay, tags: { "roof:shape": "flat" } });
  assert.ok(out.report.not_drawn.some(x => x.param === "roof_material" && /flat/.test(x.reason)));
  assert.ok(!out.report.honoured.some(x => x.param === "roof_colour"));
  assert.ok(!JSON.stringify(out.solids).includes(out.look.roof.swatch));
});

test("even on a pitched building, a horizontal cap facet cannot get clay tiles", () => {
  const input = look({ fit: fitRecord(rect), overrides: { ...clay, roof_shape: { pick: ["complex"] } } });
  const model = readLook(input, "mixed");
  const [a, b, c, d] = rect.map(p => [...p, -1]);
  const peak = [16, 4, 0];
  const gable = { shape: "complex", rise_m: 1, planes: { facets: [[a, b, peak], [b, c, peak], [c, a, peak], [a, c, d]] } };
  const out = lookFacade(model, massing({ outline: rect, height: 6, levels: 2 }), { gable });
  const cap = out.solids.find(s => s.id === "gable");
  const tiles = cap.ranges.find(r => r.swatch === model.roof.swatch);
  assert.equal(tiles.ranges.reduce((n, [, count]) => n + count, 0), 3);
});
