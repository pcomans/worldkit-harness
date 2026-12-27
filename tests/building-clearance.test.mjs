import assert from "node:assert/strict";
import test from "node:test";
import { checkBuildingClearance } from "../pipeline/lib/building-clearance.mjs";

const piece = {
  way: "w42",
  n: 0,
  floor_m: [2, 3],
  clearance_m: 4,
  ribbon: [
    [
      [
        [0, 0],
        [4, 0],
        [4, 6],
        [0, 6],
      ],
    ],
  ],
};
function block(x, X, bottom, top) {
  const positions = [bottom, top].flatMap((h) => [
    [x, h, 1],
    [X, h, 1],
    [X, h, -7],
    [x, h, -7],
  ]);
  const triangles = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
  ];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    triangles.push([i, j, j + 4], [i, j + 4, i + 4]);
  }
  return { positions, groups: [{ triangles }] };
}
const span = block(-2, 6, 7, 12);
test("full clearance over the high end, under the low end and alongside", () => {
  for (const near of [span, block(-1, 5, 0, 2), block(4.1, 5, 0, 9)]) {
    checkBuildingClearance("w9", { near, far: span }, [piece]);
  }
});
test("a pier, a low underside or a solid enclosing the whole opening blocks either form", () => {
  for (const bad of [block(2, 2.05, 0, 9), block(-2, 6, 6.99, 8), block(-2, 6, 1, 9)]) {
    for (const form of ["near", "far"]) {
      assert.throws(
        () => checkBuildingClearance("w9", { near: span, far: span, [form]: bad }, [piece]),
        new RegExp("w9.*" + form + ".*w42"),
      );
    }
  }
});
test("a building with its own model is held to the passage by its near form; a form asked for and missing fails", () => {
  checkBuildingClearance("w9", { near: span, far: null }, [piece], ["near"]);
  assert.throws(() => checkBuildingClearance("w9", { near: block(2, 2.05, 0, 9), far: null }, [piece], ["near"]), /near.*w42/);
  assert.throws(() => checkBuildingClearance("w9", { near: span, far: null }, [piece]), /w9: no far form/);
});
test("missing passage heights fail closed", () => {
  assert.throws(() => checkBuildingClearance("w9", { near: span, far: span }, [{ ...piece, floor_m: null }]), /ground/);
});

test("a horizontal beam covering the ribbon without an edge in it fails", () => {
  const low = block(-20, 20, 5, 9);
  for (const p of low.positions) p[2] *= 10;
  assert.throws(() => checkBuildingClearance("w9", { near: low, far: span }, [piece]), /near.*w42/);
});

test("sloped undersides are tested only where they cross the corridor", () => {
  const slope = block(-8, 8, 5, 10);
  for (const p of slope.positions) p[1] += (p[0] + 8) * 0.4;
  checkBuildingClearance("w9", { near: slope, far: span }, [piece]);
  for (const p of slope.positions) p[1] -= 2;
  assert.throws(() => checkBuildingClearance("w9", { near: slope, far: span }, [piece]), /near.*w42/);
});

test("an overhead slab with a diagonal through the probe counts as one shell", () => {
  const slab = block(-1, 7, 8, 9);
  // Different triangulations on top and bottom. The first corner (0,0)
  // lies on the bottom diagonal only.
  slab.groups[0].triangles.splice(2, 2, [4, 5, 7], [5, 6, 7]);
  checkBuildingClearance("w9", { near: slab, far: span }, [piece]);
});
