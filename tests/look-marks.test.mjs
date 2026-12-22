// The least-certain query (tools/look-marks.mjs; docs/LOOKS.md, Catalogue
// migrations): looks sorted by inferred + not_asked fields, a model's own
// cannot_tell counted apart from a migration's not_asked. Made-up looks: a
// catalogue 1.3 look (some carrying the marks the 1.1 -> 1.2 migration left)
// converted to 1.4 by the migration, whose roof is not asked.

import assert from "node:assert/strict";
import { test } from "node:test";

import { readLook } from "../pipeline/lib/look-file.mjs";
import { migrateLook } from "../pipeline/migrations/catalogue-1.5-to-1.6.mjs";
import { leastCertain, lookMarks } from "../tools/look-marks.mjs";
import { look } from "./fixtures/look-outlines.mjs";

const FIT = { outline: { lengths_m: [30, 18, 30, 18], turns_deg: [90, 90, 90, 90], e0_bearing_deg: 70 } };
const BY_1_2 = "catalogue-1.1-to-1.2";
// A 1.3 look; `base` the base_height answer, with the 1.1 -> 1.2 marks when given.
function old(mapId, base = null) {
  const l = look({ mapId, fit: FIT, overrides: { roof_colour: { pick: ["white"] }, roof_material: { pick: ["membrane"] }, rooftop_features: { pick: ["cannot_tell"] }, ...(base ? { base_height: base } : {}) } });
  l.written = { ...l.written, catalogue: base?.migrated ? "1.1" : "1.3", ...(base?.migrated ? { migrations: [{ from: "1.1", to: "1.2", by: BY_1_2, date: "2026-12-09" }, { from: "1.2", to: "1.3", by: "catalogue-1.2-to-1.3", date: "2026-12-10" }] } : {}) };
  const by = "catalogue-1.3-to-1.4";
  (l.written.migrations ??= []).push({ from: "1.3", to: "1.4", by, date: "2026-12-13" });
  for (const id of ["roof_shape", "ridge_axis"]) l.parts[0].answers[id] = { pick: ["cannot_tell"], migrated: { by, marks: { pick: "not_asked" }, was: {} } };
  l.written.migrations.push({ from: "1.4", to: "1.5", by: "catalogue-1.4-to-1.5", date: "2026-12-13" });
  return l;
}
const convert = (l) => readLook(migrateLook(l, { date: "2026-12-14", label: "x" }), "x");
const ROOF = ["roof_shape.pick", "ridge_axis.pick"];

test("LM1: per look the not_asked, inferred and model's cannot_tell fields, kept apart; sorted least certain first", () => {
  const plain = convert(old("w900301"));
  assert.deepEqual(lookMarks(plain), { not_asked: ROOF, inferred: [], cannot_tell: ["rooftop_features.pick"] });
  const notAsked = convert(old("w900302", { pick: ["cannot_tell"], migrated: { by: BY_1_2, marks: { pick: "not_asked" }, was: { pick: ["multi_storey"] } } }));
  assert.deepEqual(lookMarks(notAsked), { not_asked: ["base_height.pick", ...ROOF], inferred: [], cannot_tell: ["rooftop_features.pick"] });
  const inferred = convert(old("w900303", { pick: ["multi_storey"], storeys: 3, tall_ground_storey: "cannot_tell", migrated: { by: BY_1_2, marks: { pick: "inferred", storeys: "inferred", tall_ground_storey: "not_asked" }, from: "summary", quote: "a three-storey base", was: { pick: ["multi_storey"] } } }));
  assert.deepEqual(lookMarks(inferred), { not_asked: ["base_height.tall_ground_storey", ...ROOF], inferred: ["base_height.pick", "base_height.storeys"], cannot_tell: ["rooftop_features.pick"] });
  // X12 (review round 2): a field re-asked from a photo and still cannot_tell is the asker's own
  // cannot_tell (looked and could not tell), never counted as not asked. A roof re-asked the same.
  const reasked = migrateLook(old("w900304"), { date: "2026-12-14", label: "x" });
  const rc = reasked.parts[0].answers.ridge_axis;
  reasked.parts[0].answers.ridge_axis = { pick: ["cannot_tell"], migrated: { ...rc.migrated, marks: { pick: "asked" }, from: "aerial.jpg", quote: "the roof is in a tower's shadow", asked: { model: "made-up-asker", date: "2026-12-10" } } };
  assert.deepEqual(lookMarks(readLook(reasked, "x")), { not_asked: ["roof_shape.pick"], inferred: [], cannot_tell: ["rooftop_features.pick", "ridge_axis.pick"] });
  // A look written at 1.6: no marks, only its model's own cannot_tell (the fixture's roof).
  assert.deepEqual(lookMarks(readLook(look({ fit: FIT }), "y")), { not_asked: [], inferred: [], cannot_tell: ["roof_material.pick", "roof_colour.pick", ...ROOF] });
  assert.deepEqual(leastCertain([{ label: "a", read: plain }, { label: "b", read: notAsked }, { label: "c", read: inferred }]).map((r) => r.map_id), ["w900303", "w900302", "w900301"]);
});
