import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { temporaryDir } from "./helpers.mjs";
import { readWallPurposes, reportPurposes } from "../pipeline/walls/purposes.mjs";

const place = { id: "test", origin: { lon: 1, lat: 2 } };
const part = (x, role = "R00") => ({
  role, support: "local ground", height: "Mapped dimension", contact: "none",
  basis: role === "R00" ? "Unknown" : "Mapped use", reason: "test",
  constraint: "Keep the entrance open.", length: 2, trace: [[x, 2, x + 2, 2, 1, 3]],
});
function report(decisions = [], parts = [part(0), part(3), part(8, "R05")], partial = false, height_m) {
  const runs = { w5: { kind: "wall", tags: {}, height_m, parts } };
  const coverage = { w5: { outside_m: partial ? 4 : 0 } };
  const purposes = reportPurposes({ place, coverage, runs, decisions, partial });
  return { parts: coverage.w5.purposes, purposes };
}

function decision(p) {
  return {
    way: "w5", span: p.span, evidence:p.evidence, purpose: "planting_edge", confidence: "medium",
    model: "test/model", request_sha256: "a".repeat(64), best_view: "N",
    observation: "A raised bed runs the length of this edge.", limitation: "The path is partly hidden.",
  };
}

test("a reviewed purpose follows the same span across a cell cut and never replaces physical evidence", () => {
  const { parts } = report();
  assert.deepEqual(parts.map(p => p.purpose), ["unknown", "unknown", "screen"]);
  const review = decision(parts[1]);
  const result = report([review]);
  assert.equal(result.purposes.unknown, 1);
  assert.equal(result.purposes.reviewed, 1);
  assert.deepEqual(result.parts.map(p => p.purpose), ["unknown", "planting_edge", "screen"]);
  assert.deepEqual(result.parts[1], {
    ...parts[1], purpose: review.purpose, basis: "Photo review", reason: review.observation,
    rule: { basis: parts[1].basis, reason: parts[1].reason }, review,
  });
  const cut = report([review], [part(3)], true);
  assert.deepEqual(cut.parts, [result.parts[1]]);
  const clipped = report([review], [part(3.5)], true);
  assert.equal(clipped.parts[0].purpose, "unknown");
  assert.deepEqual(clipped.purposes.unmatched, [review.span]);
  const changed = report([review], [part(3.5)]);
  assert.equal(changed.parts[0].purpose, "unknown");
  assert.deepEqual(changed.purposes.stale, [{ way: "w5", span: review.span, reason: "span changed or removed" }]);
  const known = report([review], [part(3, "R05")]);
  assert.equal(known.parts[0].purpose, "screen");
  assert.equal(known.purposes.stale[0].reason, "classified by rule");
  assert.throws(() => report([{ ...review, way: "w6" }]), /w6/);
});

test("a new mapped rise retires a label even with identical plan coordinates", () => {
  const original = report([], [part(0)], false, 0.45);
  const label = decision(original.parts[0]);
  const taller = report([label], [part(0)], false, 3);
  assert.notEqual(taller.parts[0].span, label.span);
  assert.equal(taller.purposes.reviewed, 0);
  assert.equal(taller.purposes.unknown, 1);
  assert.equal(taller.purposes.stale[0].span, label.span);
});

test("the world tree refuses wrong, duplicate and invalid decisions by name", () => {
  const root = temporaryDir();
  const file = join(root, "wall-purposes.json");
  const review = decision(report().parts[0]);
  const read = (decisions, fields) => {
    writeFileSync(file, JSON.stringify({ format: "world-harness/wall-purposes", version: 3, decisions, ...fields }));
    return readWallPurposes(root, place);
  };
  assert.deepEqual(readWallPurposes(root, place), []);
  assert.deepEqual(read([review]), [review]);
  assert.deepEqual(readWallPurposes(root,{id:"overlapping"}),[review]);
  assert.throws(()=>read([review],{version:2}),/version 3/);
  assert.throws(() => read([review], { place: "elsewhere" }), /wall-purposes.json.*place/);
  assert.throws(() => read([review, review]), /duplicate.*w5/i);
  for (const bad of [{ purpose: "x" }, { purpose: "unknown" }, { span: "" }, { request_sha256: "no" }, { height: 9 }])
    assert.throws(() => read([{ ...review, ...bad }]), /wall-purposes.json.*w5/);
});

test("a photo approval follows the same geographic span between independent frames", async () => {
  const {createProjection} = await import("../pipeline/lib/projection.mjs");
  const original = createProjection(place.origin);
  const other = {id:"other",origin:{lon:1.01,lat:2.02}};
  const projected = createProjection(other.origin);
  const transform = point => projected.toPlan(original.toLonLat(point)).map(v => Number(v.toFixed(4)));
  const review = decision(report([], [part(39)]).parts[0]);
  const segment = part(39);
  segment.trace = [[...transform([39,2]),...transform([41,2]),1,3]];
  const run = () => reportPurposes({place:other,coverage:{w5:{}},runs:{w5:{kind:"wall",tags:{},parts:[segment]}},decisions:[review]});
  assert.equal(run().reviewed,1);
  segment.trace[0][2] += 0.1;
  assert.equal(run().stale.length,1);
});
