import assert from "node:assert/strict";
import test from "node:test";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { forkedShelter } from "../tools/lib/forked-shelter.mjs";

const sample = {
  key: { map_id: "w999901", snapshot: "2026-01-01" },
  written: { model: "test", date: "2026-01-01", description: "A fictional station." },
  ring: [[0, 0], [12, 0], [12, 5], [9, 4.6], [6, 5], [3, 4.6], [0, 5]],
  bays: 2, top_m: 9, base: { elevation_m: 4, ev: "measured: model ground" },
  survey: { shape: "skillion", pitch_deg: Math.atan(0.2) * 180 / Math.PI, downhill_bearing_deg: 0 },
};

function check(input) {
  const raw = forkedShelter(input);
  const file = readBuildingFile(raw, "fictional");
  const fit = fitCheck(file, { ...input.key, outline: input.ring, members: [], stands_on: "ground" });
  assert.ok(fit.fits);
  const { near, far } = buildingFileSolids(raw, file, fit);
  for (const mesh of [near, far]) assert.equal(Math.max(...mesh.positions.map((p) => p[1])), input.top_m);
  return raw.volumes;
}

test("the sloping sheet retains its scallops, falls one metre north and stands on three forked posts", () => {
  const volumes = check(sample);
  const sheet = volumes[0];
  assert.equal(sheet.far, "footprint");
  assert.deepEqual(sheet.vertices.slice(sample.ring.length), sample.ring.map(([u, v]) => [u, v, 5 - v / 5]));
  assert.match(sheet.made_by, /^tools\/lib\/forked-shelter\.mjs sha256:[a-f0-9]{64}$/u);
  assert.equal(volumes.filter((p) => p.kind === "stack").length, 3);
  for (const part of ["rib", "front", "back"]) assert.equal(volumes.filter((p) => p.id.startsWith(part)).length, 3);
  assert.deepEqual(forkedShelter(sample).volumes, volumes);
});

test("a rotated flat cover on four posts keeps separate foot elevations", () => {
  const volumes = check({ ...sample, bays: 3, ring: [[20, 10], [20, 28], [15, 28], [15, 10]], survey: { shape: "flat" }, feet_m: [4, 4.2, 4.2, 4.2] });
  assert.deepEqual(volumes.filter((p) => p.kind === "stack").map((p) => p.stages[0].z[0]), [0, 0.2, 0.2, 0.2]);
  assert.deepEqual(volumes[0].vertices.slice(-4).map((v) => v[2]), [5, 5, 5, 5]);
});

test("the family refuses an unsupported survey, inadequate span or floating stations", () => {
  for (const survey of [{ shape: "hipped" }, { shape: "skillion" }, { ...sample.survey, pitch_deg: 60 }]) {
    assert.throws(() => forkedShelter({ ...sample, survey }), /slope|survey|clearance/u);
  }
  assert.throws(() => forkedShelter({ ...sample, bays: 0 }), /bays/u);
  assert.throws(() => forkedShelter({ ...sample, ring: [[0, 0], [12, 0], [12, 2], [0, 2]] }), /width/u);
  assert.throws(() => forkedShelter({ ...sample, feet_m: [4, 5] }), /feet/u);
  assert.throws(() => forkedShelter({ ...sample, feet_m: [4, 3, 4] }), /feet/u);
});
