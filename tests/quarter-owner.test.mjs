import assert from "node:assert/strict";
import test from "node:test";
import { quarterOwner } from "../pipeline/lib/quarter-owner.mjs";

test("anchors belong to the east or north tile on a seam, or no tile if it is missing", () => {
  const sw = { rect: [-64000, -128000, 0, -64000] };
  const se = { rect: [0, -128000, 64000, -64000] };
  const nw = { rect: [-64000, -64000, 0, 0] };
  const ne = { rect: [0, -64000, 64000, 0] };
  const owner = quarterOwner([sw, se, nw, ne]);
  assert.equal(owner(-64, -128), sw);
  assert.equal(owner(0, -100), se);
  assert.equal(owner(-5, -64), nw);
  assert.equal(owner(0, -64), ne);
  assert.equal(owner(64, -64), undefined);
  assert.equal(owner(5, 0), undefined);
  assert.equal(quarterOwner([sw, se, nw])(0, -64), undefined);
  assert.equal(quarterOwner([])(0, 0), undefined);
});

test("lookup preserves selection order and exact metre-to-millimetre comparisons", () => {
  const quarters = Array.from({ length: 80 }, (_, i) => {
    const x = (i % 10 - 4) * 60811, y = (Math.floor(i / 10) - 4) * 75931;
    return { rect: [x, y, x + 60811, y + 75931] };
  });
  quarters.unshift({ rect: [-256001, -128000, -202003, -84000] });
  const owner = quarterOwner(quarters);
  const check = (x, y) => {
    const expected = quarters.find(({ rect: [x0, y0, x1, y1] }) =>
      x * 1000 >= x0 && x * 1000 < x1 && y * 1000 >= y0 && y * 1000 < y1);
    assert.equal(owner(x, y), expected, JSON.stringify([x, y]));
  };
  for (const { rect: [x0, y0, x1, y1] } of quarters) {
    for (const x of [x0, x1]) for (const y of [y0, y1]) {
      for (const d of [-1e-10, 0, 1e-10]) {
        check(x / 1000 + d, y / 1000);
        check(x / 1000, y / 1000 + d);
      }
    }
  }
  let seed = 1;
  const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 800;
  for (let i = 0; i < 4000; i++) check(next(), next());
});
