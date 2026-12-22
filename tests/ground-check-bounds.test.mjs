// The whole-ground check's bounds (pipeline/lib/ground-check.mjs): an edge
// is keyed by its two vertex numbers, so the key must name exactly one edge
// for every vertex number the check takes, and a level past what it can
// hold is refused by name, never counted wrong. The vertex numbers are
// injected: a level of 2^22 vertices takes 4 GB to build.

import assert from "node:assert/strict";
import { test } from "node:test";

import { EDGE_LIMIT, VERTEX_LIMIT, edgeEnds, edgeKey, groundCheck, groundCheckFailures } from "../pipeline/lib/ground-check.mjs";

const M22 = 2 ** 22;

test("two different edges keep two keys, each naming its own ends: about 2^22 vertices (the old key's limit) and up to the check's", () => {
  // Under a · 2^22 + b, the edge 0 to 2^22 + 5 and the edge 1 to 5 had one
  // key: two open edges could pass as one shared edge, and an edge read
  // back named vertices it does not have.
  assert.notEqual(edgeKey(0, M22 + 5), edgeKey(1, 5));
  assert.notEqual(edgeKey(7, M22 * 2 + 9), edgeKey(9, 9 + 2));
  const ends = [0, 1, 5, M22 - 2, M22 - 1, M22, M22 + 1, M22 + 2, VERTEX_LIMIT - 2, VERTEX_LIMIT - 1];
  const keys = new Map();
  for (const a of ends) {
    for (const b of ends) {
      if (a >= b) continue;
      const key = edgeKey(a, b);
      assert.equal(edgeKey(b, a), key, `${a} ${b}: one key either way`);
      assert.ok(Number.isSafeInteger(key), `${a} ${b}: key ${key} exact`);
      assert.deepEqual(edgeEnds(key), [a, b], `${a} ${b}: read back`);
      assert.ok(!keys.has(key), `${a} ${b} and ${keys.get(key)}: one key`);
      keys.set(key, `${a} ${b}`);
    }
  }
});

test("the check takes a level up to its limits and refuses the vertex or edge past each by name, as it comes", () => {
  // Two triangles sharing an edge: 4 vertices, 5 edges.
  const tile = { name: "t9", bounds: [0, 0, 1000, 1000], vertices: [[0, 0], [1000, 0], [1000, 1000], [0, 1000]].map((point) => ({ point, height: 0 })), triangles: [[0, 1, 2], [0, 2, 3]].map((corners) => ({ corners })) };
  const run = (limits) => {
    const check = groundCheck(limits);
    check.add(tile);
    return groundCheckFailures(check.result());
  };
  assert.deepEqual(run({ vertexLimit: 4, edgeLimit: 5 }), []);
  assert.throws(() => run({ vertexLimit: 3 }), { message: "ground check: 4 vertices in one level (at tile t9), over the 3 one check can hold (a Map's entries; the edge key's vertex numbers); refused, not checked" });
  assert.throws(() => run({ edgeLimit: 4 }), { message: "ground check: 5 edges in one level (at tile t9), over the 4 one check can hold (a Map's entries; the edge key's vertex numbers); refused, not checked" });
  // An edge counted again is not a new one: 5 edges hold 4 triangles over the same two.
  const again = groundCheck({ edgeLimit: 5 });
  again.add(tile);
  again.add(tile);
  assert.equal(again.result().over_shared_edges, 1);
  // No limit past what the check can hold; the default is that.
  assert.throws(() => groundCheck({ vertexLimit: VERTEX_LIMIT + 1 }), /over what it can hold/);
  assert.throws(() => groundCheck({ edgeLimit: EDGE_LIMIT + 1 }), /over what it can hold/);
  // The edges' limit is V8's on a Map's entries (measured on node 26.13:
  // the 2^24 + 1st entry throws), the vertices' that of their own Map of
  // positions, and the largest vertex number taken still keys exactly.
  assert.equal(EDGE_LIMIT, 2 ** 24);
  assert.equal(VERTEX_LIMIT, 2 ** 24);
  assert.deepEqual(edgeEnds(edgeKey(VERTEX_LIMIT - 1, VERTEX_LIMIT - 2)), [VERTEX_LIMIT - 2, VERTEX_LIMIT - 1]);
});
