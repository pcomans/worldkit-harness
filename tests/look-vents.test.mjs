import assert from "node:assert/strict";
import test from "node:test";
import { pointInRing } from "../pipeline/lib/geometry.mjs";
import { farSurfaces, fitRecord, lookFacade, toBuildingFile } from "../pipeline/lib/look-facade.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { chooseLookRoof, chooseRoof } from "../pipeline/lib/roof-shapes.mjs";
import { box, look, massing } from "./fixtures/look-outlines.mjs";

function draw(features, shape = "flat", courts = [], neighbours = []) {
  const outline = shape === "stepped_gable" ?
    [[0, 0], [19, 0], [19, 3], [34, 3], [34, 13], [18, 13], [18, 10], [0, 10]] : box(0, 0, 24, 10);
  const fit = fitRecord(outline, courts);
  const input = look({ fit, overrides: { rooftop_features: { pick: features }, roof_shape: { pick: [shape] } } });
  if (fit.courtyards) input.fit.courtyards = fit.courtyards;
  const model = readLook(input, "test");
  const key = model.key.map_id;
  const choice = chooseRoof({ key, tags: {}, digest: "test" });
  const { roof } = chooseLookRoof({ key, footprint: [[outline, ...courts]], height: 6, levels: 2, look: model, choice });
  return lookFacade(model, { ...massing({ outline, height: 6, levels: 2, neighbours }), courtyards: courts }, { gable: roof });
}

for (const shape of ["flat", "gabled", "stepped_gable", "hipped", "skillion"]) test(`vents sit on the ${shape} surface, leaving the roof and far appearance intact`, () => {
  const plain = draw(["equipment"], shape);
  const out = draw(["vents", "equipment"], shape);
  const vent = out.solids.find(s => s.id === "vents");
  assert.ok(vent);
  assert.ok(out.report.honoured.some(x => x.param === "roof_shape" && x.value === shape));
  assert.deepEqual(out.solids.filter(s => s !== vent), plain.solids);
  assert.deepEqual(farSurfaces(out), farSurfaces(plain));
  assert.equal(toBuildingFile(out).volumes.find(v => v.id === "vents").far, "none");
  assert.equal(out.report.triangles, plain.report.triangles + vent.triangles.length);
  assert.ok(out.report.checked.near);
  assert.ok(out.report.honoured.some(x => x.param === "rooftop_features" && x.value === "vents"));
  assert.ok(out.report.not_drawn.some(x => x.value === "equipment"));
  assert.match(out.report.marks.vent_count.ev, /^guess:/u);
  assert.ok(out.report.marks.vent_count.value > 0);
  // At each shaft vertex the base penetrates the real roof plane and the top is clear.
  const surface = plain.solids.flatMap(s => s.triangles.map(t => t.map(i => s.vertices[i])));
  const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const byPlan = new Map();
  for (const p of vent.vertices) {
    const id = p.slice(0, 2).join();
    if (!byPlan.has(id)) byPlan.set(id, []);
    byPlan.get(id).push(p[2]);
  }
  let supported = 0;
  for (const [xy, heights] of byPlan) {
    const p = xy.split(",").map(Number);
    const z = Math.max(...surface.map(([a,b,c]) => {
      const area = cross(a,b,c);
      const weights = [cross(b,c,p), cross(c,a,p), cross(a,b,p)];
      if (area <= 0 || Math.min(...weights) < -1e-6) return -Infinity;
      return weights.reduce((s,w,i) => s + w * [a,b,c][i][2], 0) / area;
    }));
    assert.ok(Number.isFinite(z));
    assert.ok(Math.max(...heights) > z);
    if (Math.min(...heights) < z) supported++;
  }
  assert.ok(supported >= 6 * out.report.marks.vent_count.value);
});

test("vent positions avoid courtyards, and a roof covered by a higher part gets no vent", () => {
  const hole = box(2, 2, 22, 8);
  const out = draw(["vents"], "flat", [hole]);
  const vent = out.solids.find(s => s.id === "vents");
  assert.ok(vent && vent.vertices.every(p => !pointInRing(p, hole)));
  const covered = draw(["vents"], "flat", [], [{id: "upper", sibling: true, outline: box(0,0,24,10), bottom_m: 16, top_m: 23}]);
  assert.ok(!covered.solids.some(s => s.id === "vents"));
  assert.ok(covered.report.not_drawn.some(x => x.value === "vents" && /exposed/u.test(x.reason)));
});
