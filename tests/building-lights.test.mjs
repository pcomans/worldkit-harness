import assert from "node:assert/strict";
import test from "node:test";
import { readBuildingFile, fitCheck } from "../pipeline/lib/building-file.mjs";
import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { blockWithTower, blockNow } from "./fixtures/building-files.mjs";

const lamp = { at: [10, 2, 7], rgb: [255, 226, 200], energy: 3, range_m: 8, ev: "inferred: downlight" };
function draw(lights) {
  const raw = blockWithTower();
  if (lights !== undefined) raw.lights = lights;
  const parsed = readBuildingFile(raw, "block");
  const fit = fitCheck(parsed, blockNow());
  return [parsed, buildingFileSolids(raw, parsed, fit)];
}

test("architectural lights follow the fitted building frame once, at T0 only", () => {
  const [parsed, { near, far }] = draw([lamp, { ...lamp, cone_deg: 55 }]);
  assert.equal(parsed.marks.get("lights[0].at.1").mark, "inferred");
  assert.deepEqual(near.lights[0].at, [507.66, 19.5, 293.268]);
  assert.equal(near.lights[1].cone_deg, 55);
  assert.equal(far.lights, undefined);
  assert.equal(draw()[1].near.lights, undefined);
});

test("malformed lights fail by path", () => {
  for (const patch of [{at:[1,2]}, {at:[1,2,NaN]}, {range_m:0}, {energy:-1}, {cone_deg:90}, {rgb:[256,0,0]}, {ev:""}, {unknown:true}]) {
    assert.throws(() => draw([{...lamp,...patch}]), /block: lights\[0\]/);
  }
});
