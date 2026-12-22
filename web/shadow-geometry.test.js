import test from "node:test";
import assert from "node:assert/strict";
import { shadowGeometry } from "./shadow-geometry.js";

test("a tile casts one shadow with the original triangles and winding across material boundaries", () => {
  const parts = [
    { position: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0), index: Uint32Array.of(0, 2, 1, 0, 3, 2) },
    { position: Float32Array.of(5, 0, 2, 6, 0, 2, 6, 1, 2), index: Uint32Array.of(1, 2, 0) },
  ];
  const batched = shadowGeometry(parts);
  assert.deepEqual([...batched.index], [0, 2, 1, 0, 3, 2, 5, 6, 4]);
  assert.deepEqual(
    [...batched.position],
    parts.flatMap((p) => [...p.position]),
  );
  assert.deepEqual([...parts[1].index], [1, 2, 0]);
});

test("large tile indices never wrap at the 16-bit boundary", () => {
  const parts = [
    { position: new Float32Array(65536 * 3), index: Uint32Array.of(1, 2, 65535) },
    { position: new Float32Array(9), index: Uint32Array.of(0, 1, 2) },
  ];
  assert.equal(shadowGeometry(parts).index[5], 65538);
});
