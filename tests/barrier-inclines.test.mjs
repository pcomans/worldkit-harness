import test from "node:test";
import assert from "node:assert/strict";
import { barrierInclines } from "../pipeline/lib/barrier-inclines.mjs";

test("a single steep climb with no zigzag is flagged even without visible ground", () => {
  const r = barrierInclines([[0, 0, 1], [0.1, 0, 1.3], [0.2, 0, 1.6], [2, 0, 2]], 0.4, () => null);
  assert.equal(r.climbs.length, 1);
  assert.equal(r.climbs[0].rise_m, 0.6);
  assert.equal(r.missing_m, 2);
  assert.deepEqual(r.banks, []);
});

test("a steep bank beside a horizontal top is independent, and reports uphill exposure", () => {
  const r = barrierInclines([[0, 0, 1], [0, 3, 1]], 0.4, (x) => 3 * x);
  assert.deepEqual(r.climbs, []);
  assert.equal(r.banks.length, 1);
  assert.equal(r.banks[0].length_m, 3);
  assert.equal(r.banks[0].exposed_m, 0.4);
  assert.ok(r.banks[0].angle_deg > 71);
});

test("short opposite rises do not accumulate, and missing ground splits a bank", () => {
  const r = barrierInclines([[0, 0, 1], [0.1, 0, 1.3], [0.2, 0, 1], [3, 0, 2]], 0.4,
    (x, y) => x > 1 && x < 2 ? null : 3 * y);
  assert.deepEqual(r.climbs, []);
  assert.deepEqual(r.banks, []);
  assert.ok(r.missing_m > 0);
});

test("a downhill wall on a moderate cross slope flags only the descent", () => {
  const r = barrierInclines([[0, 0, 5], [1, 0, 2], [3, 0, 1]], 0.4, (x, y) => y);
  assert.equal(r.climbs[0].rise_m, 3);
  assert.deepEqual(r.banks, []);
});

test("a climb spanning a closed line's start is measured once", () => {
  const ps = [[0, 0, 1], [0.1, 0, 1.3], [0, 4, 1], [-0.1, 0, 0.7], [0, 0, 1]];
  const r = barrierInclines(ps, 0.4, () => 0);
  assert.deepEqual(r.climbs.map(c => c.rise_m), [0.6]);
});
