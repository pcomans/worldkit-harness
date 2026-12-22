import assert from "node:assert/strict";
import test from "node:test";
import { CATALOGUE, readLook } from "../pipeline/lib/look-file.mjs";
import { migrateAll, migrateLook } from "../pipeline/migrations/catalogue-1.5-to-1.6.mjs";
import { look } from "./fixtures/look-outlines.mjs";

const date = "2026-12-14";
const quote = "Two panes meet at a vertical bar.";
const old = () => {
  const l = look({ fit: { outline: { lengths_m: [30,18,30,18], turns_deg: [90,90,90,90], e0_bearing_deg: 70 } },
    overrides: { window_panes: { pick: ["few_lights"], better_option: quote } } });
  l.written.catalogue = "1.5";
  return l;
};

test("the new roof rule carries every answer and only appends provenance", () => {
  const before = old();
  const result = migrateLook(before, { date });
  assert.equal(readLook(result, "converted").catalogue, CATALOGUE.version);
  const expected = old();
  expected.written.migrations = [{ by: "catalogue-1.5-to-1.6", from: "1.5", to: "1.6", date }];
  assert.deepEqual(result, expected);
  assert.deepEqual(before, old());
  assert.throws(() => readLook(before, "old"), /catalogue 1\.5, the kit's is 1\.6/);
  assert.throws(() => migrateLook(result, { date }), /1\.6 is not 1\.5/);
  assert.throws(() => migrateLook(before, {}), /date/);
  assert.throws(() => migrateAll([], { date, readings: [{}] }), /readings/);
});

test("a conflicting old observation stops conversion without guessing a correction", () => {
  const bad = old();
  bad.parts[0].answers.roof_shape.pick = ["flat"];
  bad.parts[0].answers.roof_material.pick = ["tile"];
  const entries = [{ label: "first", look: old() }, { label: "second", look: bad }];
  const before = structuredClone(entries);
  assert.throws(() => migrateAll(entries, { date }), /second.*roof_shape=flat.*roof_material=tile/);
  assert.deepEqual(entries, before);
});
