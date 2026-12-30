import test from "node:test";
import assert from "node:assert/strict";
import { upperFace } from "./face.mjs";
test("the upper plane alone receives a roof finish", () => {
  const p = [
    [0, 8, 0],
    [0, 8, 1],
    [1, 8, 0],
  ];
  assert(upperFace(p, 8));
  assert(!upperFace(p, 10));
  assert(!upperFace(p.toReversed(), 8));
  assert(!upperFace([p[0], p[1], [1, 8.014, 0]], 8));
});
