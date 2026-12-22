import assert from "node:assert/strict";
import test from "node:test";
import * as parts from "../pipeline/lib/building-parts.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";

const rectangle = (x, y, w, h) => [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]];
const plan = [rectangle(10, 20, 12, 5)];
const bands = [{ lo_m: 0, hi_m: 4.7, plan: [rectangle(13, 22, 0.4, 0.4), rectangle(19, 22, 0.4, 0.4)] }, { lo_m: 4.7, hi_m: 5, plan }];
const measurement = { shape: "skillion", pitch_deg: 10, downhill_bearing_deg: 0, outline_digest: "abc", rms_m: { plane: 0.04 } };
const surface = { gridM: 1, vertexElevation: () => 10 };
const slope = (options = {}) => parts.canopySlope({ measurement, digest: "abc", bands, foot: 10, high: 10, surface, ...options });
const triples = (a) => Array.from({ length: a.length / 3 }, (_, i) => Array.from(a.slice(3 * i, 3 * i + 3)));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} vs ${b}`);

test("a measured canopy keeps its high edge, slab thickness and four-corner post contacts at every level and in near collision", () => {
  const canopy = slope();
  const tan = Math.tan(Math.PI / 18);
  near(canopy.rise_m, 5 * tan);
  const record = { source_key: "w1", footprint: plan, base_elevation_m: 10, bands, canopy };
  for (let level = 0; level <= 4; level++) {
    const settings = { vertical_tolerance_m: 0.1, min_building_m2: 0, building_tolerance_m: 3 };
    const boxes = parts.paintBoxes(record, level < 2 ? parts.bandedNearBoxes(record, 0.1) : parts.bandedShells(record, settings, []));
    assert.equal(boxes.length, 3);
    const stage = tileStage({ vertices: [], triangles: [], palette: [], buildings: boxes, barriers: [], pieces: [], decks: [], objects: [] }, { level, rect: [0, 0, 40000, 40000], skirt_m: 0.55, name: "canopy" });
    for (const [i, b] of boxes.entries()) {
      const slab = i === 2;
      const part = stage.parts.find((p) => p.node === "buildings" && p.group === i);
      const points = triples(part.positions);
      const collision = stage.collision?.convex.filter((p) => p.group === i).flatMap((p) => triples(p.points)) ?? [];
      assert.equal(collision.length, level === 0 ? 8 : 0);
      assert.ok(points.length);
      for (const [x, y, z] of [...points, ...collision]) {
        const drop = (-z - 20) * tan;
        near(y, slab ? (y + drop > 14.85 ? 15 : 14.7) - drop : y < 11 ? b.base_elevation_m : 14.7 - drop);
        assert.ok(points.some(([a, h, c]) => a === x && h === y && c === z));
      }
      for (const [x, y, z] of triples(part.normals)) {
        if (y > 0 || (slab && y < 0)) near(z / y, -tan);
        else near(z * z + x * x + y * y, 1);
      }
    }
  }
});

test("canopy slope rejects stale, incomplete, noisy, holed and low-clearance roofs, including an interior high point", () => {
  for (const patch of [{ outline_digest: "old" }, { shape: "flat" }, { downhill_bearing_deg: null }, { pitch_deg: 90 }, { rms_m: { plane: 0.52 } }]) {
    assert.equal(slope({ measurement: { ...measurement, ...patch } }), null);
  }
  assert.equal(slope({ bands: [bands[0]] }), null);
  assert.equal(slope({ bands: [bands[0], { ...bands[1], plan: [[...plan[0], ...rectangle(12, 21, 1, 1)]] }] }), null);
  assert.equal(slope({ high: 12 }), null);
  assert.equal(slope({ surface: { ...surface, vertexElevation: (x, y) => x === 16 && y === 23 ? 13 : 10 } }), null);
});
