// The suspect finder's fault injector on a world tree's T0 tiles
// (tests/fixtures/inject-tiles.mjs): a made-up one-tile tree
// (tests/fixtures/one-tile-tree.mjs) changed, then read back by the
// tests' reader: what each op moves, and nothing else.
import assert from "node:assert/strict";
import test from "node:test";

import { injectFaults } from "./fixtures/inject-tiles.mjs";
import { treeTiles } from "./reader.mjs";
import { PROJECTION, oneTileTree } from "./fixtures/one-tile-tree.mjs";

const near = (a, b, tol = 0.002) => Math.abs(a - b) < tol;

test("raise, float, height and shift_barrier: each moves what it names, by its amount, read back by the build's reader; nothing else", () => {
  const { out, done } = oneTileTree();
  try {
    const [before] = treeTiles(out, { projection: PROJECTION });
    const ground = before.triangles.filter((t) => !t.skirt).flatMap((t) => t.points);
    const [x, z] = [ground[0][0], ground[0][2]];
    const [box, yard] = before.buildings;
    const middle = (b) => [b.rings[0].reduce((s, p) => s + p[0], 0) / 4, b.rings[0].reduce((s, p) => s + p[1], 0) / 4];
    const fence = before.barriers[0].plan;
    const result = injectFaults(out, [
      { op: "raise", x, z, r: 0.5, dh: 1.5 },
      { op: "float", x: middle(box)[0], z: middle(box)[1], dh: 2 },
      { op: "height", x: middle(yard)[0], z: middle(yard)[1], dh: -1 },
      { op: "shift_barrier", x: fence[0][0], z: fence[0][1], r: 0.5, dx: 0.7 },
    ], PROJECTION);
    assert.ok(result.every((f) => f.moved > 0), JSON.stringify(result.map((f) => f.moved)));
    assert.deepEqual(result.slice(1, 3).map((f) => f.moved), [1, 1]);
    const [after] = treeTiles(out, { projection: PROJECTION });
    const heightAt = (tile, px, pz) => tile.triangles.filter((t) => !t.skirt).flatMap((t) => t.points).find((p) => near(p[0], px) && near(p[2], pz))[1];
    assert.ok(near(heightAt(after, x, z) - heightAt(before, x, z), 1.5), "the ground raised");
    const far = ground.find((p) => Math.hypot(p[0] - x, p[2] - z) > 10);
    assert.ok(near(heightAt(after, far[0], far[2]), far[1]), "the ground elsewhere as it was");
    assert.ok(near(after.buildings[0].base_m, box.base_m + 2) && near(after.buildings[0].top_m, box.top_m + 2), "floated");
    assert.ok(near(after.buildings[1].base_m, yard.base_m) && near(after.buildings[1].top_m, yard.top_m - 1), "lower");
    assert.ok(after.barriers[0].plan.some((p) => near(p[0], fence[0][0] + 0.7) && near(p[1], fence[0][1])), "the fence's corner moved east");
    assert.throws(() => injectFaults(out, [{ op: "sink" }], PROJECTION), /op "sink" is not raise, float, height or shift_barrier/u);
  } finally {
    done();
  }
});
