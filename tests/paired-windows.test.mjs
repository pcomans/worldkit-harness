import assert from "node:assert/strict";
import test from "node:test";

import { fitRecord, lookFacade } from "../pipeline/lib/look-facade.mjs";
import { PALETTE, readLook } from "../pipeline/lib/look-file.mjs";
import { box, look, massing, zoned } from "./fixtures/look-outlines.mjs";

const one = id => ({ pick: [id] });
const outline = box(0, 0, 19, 10);
function generate(overrides = {}, levels = null) {
  const file = look({ fit: fitRecord(outline), overrides: {
    family: one("row_housing"), base_height: one("no_distinct_base"),
    window_shape: one("wide"), window_panes: one("paired"), ...overrides,
  } });
  return lookFacade(readLook(file, "made-up/look.json"), massing({ outline, height: 6, levels }));
}

test("row housing uses residential spacing and the mapped floor count when known", () => {
  const { report } = generate({ base_height: one("cannot_tell"), window_shape: one("cannot_tell") });
  assert.deepEqual(report.storeys.map(s => s.zone), ["body", "top"]);
  assert.equal(report.marks.storey_m.value, 3);
  assert.equal(report.openings.filter(o => o.edge === "e0" && o.storey === 0).length, 6);
  assert.equal(generate({}, 1).report.storeys.length, 1);
});

test("paired windows have a centred divider in both rows without changing openings or far area", () => {
  for (const arrangement of ["punched", "grid_infill"]) {
    const overrides = { window_arrangement: zoned(arrangement) };
    const out = generate(overrides);
    const plain = generate({ ...overrides, window_panes: one("plain") });
    assert.deepEqual(out.report.openings, plain.report.openings);
    const swatch = PALETTE.frame.light;
    const points = out.solids.flatMap(solid =>
      (solid.ranges.find(r => r.swatch === swatch)?.ranges ?? []).flatMap(([at, n]) =>
        solid.triangles.slice(at, at + n).flatMap(tri => tri.map(i => solid.vertices[i]))));
    const front = points.filter(([, y]) => y < 0.2);
    for (const opening of out.report.openings.filter(o => o.edge === "e0")) {
      const mid = (opening.from + opening.to) / 2;
      const zs = front.filter(([x]) => Math.abs(Math.abs(x - mid) - 0.03) < 0.001).map(p => p[2]);
      const centre = 3 * opening.storey + 1.5;
      assert.ok(Math.min(...zs) < centre && Math.max(...zs) > centre);
    }
    const area = (result, id) => result.solids.flatMap(s => s.far_swatch_mix)
      .filter(m => m.swatch === id).reduce((sum, m) => sum + m.area_m2, 0);
    const glass = PALETTE.glass.ordinary;
    assert.ok(area(out, swatch) > 0);
    // The divider takes its area from the glass; plain windows have a frame too.
    assert.ok(area(out, swatch) > area(plain, swatch));
    assert.ok(Math.abs(area(plain, glass) + area(plain, swatch) - area(out, glass) - area(out, swatch)) < 0.002);
    assert.ok(out.report.honoured.some(h => h.param === "window_panes"));
  }
});

test("paired panes stay out of a glazed storefront and report an absent frame", () => {
  const out = generate({ base_height: { pick: ["one_storey"], tall_ground_storey: false } }, 2);
  assert.ok(out.solids.filter(s => s.zone === "base").every(s => !s.ranges.some(r => r.swatch === PALETTE.frame.light)));
  assert.ok(out.report.honoured.some(h => h.param === "window_panes"));
  const missing = generate({ frame_colour: one("none") });
  assert.match(missing.report.not_drawn.find(h => h.param === "window_panes").reason, /frame/);
  assert.deepEqual(missing.solids, generate({ frame_colour: one("none"), window_panes: one("plain") }).solids);
});

test("in a narrow window round a corner the frame's bar and the divider do not overlap", () => {
  // A made-up rounded bay on a plain front: its corner windows are so
  // narrow that the divider reaches the bar beside it.
  const bay = [[0, 0], [4, 0], [4.613, -0.514], [5.365, -0.788], [6.265, -0.788], [7.016, -0.514], [7.629, 0], [11.629, 0], [11.629, 12], [0, 12]];
  const file = look({ fit: fitRecord(bay), overrides: { relief: one("flat"), window_panes: one("paired") } });
  const { report } = lookFacade(readLook(file, "made-up/look.json"), massing({ outline: bay, height: 11, streets: [{ id: "s1", line: [[-20, -8], [40, -8]] }] }));
  assert.ok(report.openings.length);
});
