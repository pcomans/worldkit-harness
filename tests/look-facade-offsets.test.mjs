// Three small returns in made-up footprints. The offset rings can each
// be simple but cross each other, or the strip itself can fold back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkGenerated, fitRecord, lookFacade } from "../pipeline/lib/look-facade.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { look, massing, zoned } from "./fixtures/look-outlines.mjs";

function draw(outline, relief) {
  const overrides = {
    ground_frontage: { pick: ["ordinary_windows"] },
    relief: { pick: [relief] },
    roofline: { pick: ["plain_parapet"] },
    window_panes: { pick: ["cannot_tell"] },
    window_arrangement: zoned("grid_infill"),
  };
  const input = readLook(look({ fit: fitRecord(outline), overrides }), "made-up/look.json");
  const out = lookFacade(input, massing({ outline, height: 12, levels: 3 }));
  assert.deepEqual(out.report.checked, { near: out.report.triangles });
  assert.deepEqual(checkGenerated(out), out.report.checked);
  assert.deepEqual(out.massing.outline, outline);
  return out.report;
}

const step = (rise) => [[0, 0], [10, 0], [10, rise], [11, rise], [11, 9], [0, 9]];
const turn = [[0, 0], [10, 0], [10, 0.07], [10.01, 1], [10.41, 1], [10.41, 10], [0, 10]];
const tooth = [[0, 0], [10, 0], [9.97, -0.11], [10.05, -0.055], [10.12, 0], [20, 0], [20, 10], [0, 10]];

for (const [name, ring, relief, bays, reason] of [
  ["a recessed frame crossing its core", step(0.14), "vertical", 12, /closed inset/u],
  ["a recessed pier crossing the strip back", turn, "horizontal", 12, /pier set-back/u],
  ["a loop on the back of a narrow strip", tooth, "flat", 18, /back loop/u],
]) {
  test(`look facade offsets recover ${name} without closing a window run`, () => {
    for (const outline of [ring, [...ring.slice(2), ...ring.slice(0, 2)].map(([x, y]) => [42 - y, 13 + x])]) {
      const report = draw(outline, relief);
      assert.ok(report.listed.some((entry) => entry.what === "relief" && reason.test(entry.reason)));
      assert.ok(!report.listed.some((entry) => entry.what === "windows"));
      for (const storey of [0, 1, 2]) {
        const row = report.openings.filter((o) => o.storey === storey);
        assert.equal(row.length, bays);
        assert.ok(new Set(row.map((o) => o.edge)).size >= 4);
      }
    }
  });
}

test("a step with clearance keeps its prescribed offsets", () => {
  const report = draw(step(0.35), "vertical");
  assert.equal(report.openings.length, 33);
  assert.ok(!report.listed.some((entry) => entry.what === "relief"));
});

test("where the frame would cross the core beyond the local inset allowance, the walls that make it so have no windows, listed", () => {
  const report = draw(step(0.06), "vertical");
  const closed = report.listed.filter((entry) => entry.what === "windows").map((entry) => entry.reason);
  assert.ok(closed.length && closed.every((reason) => /^storeys [0-9, ]+: no windows on e[0-9]+/u.test(reason)), JSON.stringify(closed));
  assert.ok(report.openings.length > 0, "the other walls keep theirs");
});

test("a corner cut off by an arc, its two tips far sharper than its glass is deep, keeps the windows on its straight walls", () => {
  // From (24, 0) back to (0, 24) along a circle that leaves each wall at some 8 degrees.
  const [r, half] = [Math.hypot(12, 12) / Math.sin(0.65), 0.65];
  const middle = 12 + (r * Math.cos(half)) / Math.SQRT2;
  const arc = Array.from({ length: 11 }, (_, k) => 1.25 * Math.PI + half - (k + 1) * (half / 6)).map((t) => [middle + r * Math.cos(t), middle + r * Math.sin(t)]);
  const report = draw([[0, 0], [24, 0], ...arc, [0, 24]], "vertical");
  assert.deepEqual([...new Set(report.openings.map((o) => o.edge))].filter((e) => !["e0", "e13"].includes(e)), []);
  assert.ok(report.openings.length > 0);
});

test("a recessed pier turns onto the solid bevel at a party wall without folding back", () => {
  const outline = [[0, 0], [8.4, 0], [9, 0.02], [9.18, 0.11], [9.48, 0.41], [9.48, 14], [0, 14]];
  const neighbours = [{ id: "w2", outline: [outline[4], [20, 1], [20, 14], [9.48, 14]], top_m: 30 }];
  const overrides = {
    relief: { pick: ["horizontal"] }, ground_frontage: { pick: ["ordinary_windows"] },
    window_panes: { pick: ["cannot_tell"] }, roofline: { pick: ["plain_parapet"] },
  };
  const input = readLook(look({ fit: fitRecord(outline), overrides }), "made-up/look.json");
  const out = lookFacade(input, massing({ outline, height: 12, levels: 3, neighbours }));
  assert.deepEqual(checkGenerated(out), out.report.checked);
  assert.ok(out.report.listed.some(entry => entry.what === "relief" && entry.reason.includes("outer mitre")));
  assert.ok(out.report.openings.some(o => o.edge === "e0"));
});

test("an eave crossing a narrow mouth preserves the open well behind it", () => {
  const outline = [[0,0],[7,0],[7,1],[6,2],[6,5],[10,5],[10,2],[8,1],[8,0],[15,0],[15,12],[0,12]];
  const input = readLook(look({ fit: fitRecord(outline), overrides: { roofline: { pick: ["overhanging_eave"] } } }), "made-up/look.json");
  const out = lookFacade(input, massing({ outline, streets: [{ id:"s1", line:[[-12,-5],[30,-5]] }] }));
  assert.deepEqual(checkGenerated(out), out.report.checked);
  assert.ok(out.report.listed.some(entry => entry.what === "roofline" && entry.reason.includes("well")));
});
