// A deck's slab cut on a tile's sides (the owner, 2026-12-03,
// docs/TILES3D_DECISIONS.md D24): decks.mjs clipSolidToRect cuts a solid
// (positions [x, height, -north] metres, groups of triangles) to a plan
// rectangle (mm), as the ground is cut, so neighbouring tiles' pieces meet
// on the side at the same points and every point lies inside its tile.

import assert from "node:assert/strict";
import test from "node:test";

import { clipSolidToRect } from "../pipeline/lib/decks.mjs";
import { tilePoint } from "../pipeline/lib/tile-meshes.mjs";

// A slab 10 m long (x 0 to 10), 4 m wide (north -2 to 2), 0.5 m thick, its
// top sloping 0.1 m a metre; the top's quads split on a diagonal.
function slab() {
  const positions = [];
  const at = (x, n, top) => positions.push([x, (top ? 20 : 19.5) + 0.1 * x, -n]) - 1;
  const top = [];
  const bottom = [];
  for (let x = 0; x < 10; x += 2.5) {
    const [a, b, c, d] = [at(x, -2, true), at(x + 2.5, -2, true), at(x + 2.5, 2, true), at(x, 2, true)];
    top.push([a, b, c], [a, c, d]);
    const [e, f, g, h] = [at(x, -2, false), at(x + 2.5, -2, false), at(x + 2.5, 2, false), at(x, 2, false)];
    bottom.push([e, g, f], [e, h, g]);
  }
  // The sides: upright faces (no plan area) along the slab's south and north edges.
  const sides = [];
  for (let x = 0; x < 10; x += 2.5) for (const n of [-2, 2]) {
    const [a, b, c, d] = [at(x, n, false), at(x + 2.5, n, false), at(x + 2.5, n, true), at(x, n, true)];
    sides.push([a, b, c], [a, c, d]);
  }
  return { key: "w1", positions, groups: [{ colour: [92, 96, 112], triangles: top }, { colour: [80, 80, 80], triangles: bottom }, { colour: [70, 70, 70], triangles: sides }] };
}
const plan = (s) => s.groups.flatMap((g) => g.triangles.map((t) => t.map((v) => s.positions[v])));
// A triangle's area in 3D (the sides are upright: no plan area).
const area = ([a, b, c]) => {
  const [u, v] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k])];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
};

test("a slab cut on a side at x 3.7 m: each part inside its rectangle, the areas kept, the cut's points the same on both sides, no sliver", () => {
  const s = slab();
  const [west, east] = [clipSolidToRect(s, [-100000, -100000, 3700, 100000]), clipSolidToRect(s, [3700, -100000, 100000, 100000])];
  for (const [part, inside] of [[west, (p) => p[0] <= 3.7], [east, (p) => p[0] >= 3.7]]) {
    assert.equal(part.key, "w1");
    assert.deepEqual(part.groups.map((g) => g.colour), s.groups.map((g) => g.colour));
    for (const t of plan(part)) {
      for (const p of t) assert.ok(inside(p), `${p} outside`);
      assert.ok(area(t) > 1e-9, "a sliver");
    }
  }
  const sum = (x) => plan(x).reduce((a, t) => a + area(t), 0);
  assert.ok(Math.abs(sum(west) + sum(east) - sum(s)) < 1e-9, `${sum(west)} + ${sum(east)} against ${sum(s)}`);
  assert.equal(west.groups.length, 3, "the upright sides kept");
  const onCut = (part) => new Set(part.positions.filter((p) => p[0] === 3.7).map((p) => p.join()));
  const [a, b] = [onCut(west), onCut(east)];
  assert.ok(a.size >= 4, `cut points ${a.size}`);
  assert.deepEqual([...a].sort(), [...b].sort(), "the cut's points the same on both sides");
  // Heights on the cut: the slab's own there (planar triangles): the top's
  // and bottom's at x 3.7, and the upright sides' between them.
  const cut = west.positions.filter((q) => q[0] === 3.7);
  for (const p of cut) assert.ok(p[1] >= 19.87 - 1e-9 && p[1] <= 20.37 + 1e-9, `height ${p[1]}`);
  for (const h of [20.37, 19.87]) assert.ok(cut.some((p) => Math.abs(p[1] - h) < 1e-9 && Math.abs(-p[2]) < 1e-9 + 2 && Math.abs(Math.abs(p[2]) - 2) < 1e-9), `the edge at ${h}`);
});

test("a slab inside the rectangle comes back whole; one off it, null; a cut on a north side too", () => {
  const s = slab();
  const whole = clipSolidToRect(s, [-1000, -3000, 11000, 3000]);
  assert.deepEqual(plan(whole), plan(s));
  assert.equal(clipSolidToRect(s, [20000, -3000, 30000, 3000]), null);
  const north = clipSolidToRect(s, [-1000, 500, 11000, 3000]);
  for (const t of plan(north)) for (const p of t) assert.ok(-p[2] >= 0.5, `${p} south of the side`);
  // The top and bottom cut to 1.5 of their 4 m width; the south side gone, the north side whole.
  const groupArea = (x, k) => x.groups[k].triangles.reduce((a, t) => a + area(t.map((v) => x.positions[v])), 0);
  const tilt = Math.hypot(1, 0.1);
  assert.ok(Math.abs(groupArea(north, 0) - 10 * tilt * 1.5) < 1e-9, `top ${groupArea(north, 0)}`);
  assert.ok(Math.abs(groupArea(north, 2) - 10 * 0.5) < 1e-9, `sides ${groupArea(north, 2)}`);
});

// Found on the real test place's build after the ellipsoid frame
// (2026-12-05): a cut left a piece 0.6 mm wide whose points, as the tile
// stores them (tilePoint: plan to the whole millimetre), lie on one line;
// the stage gave it a zero normal and the writer refused the tile.
test("a cut leaving a piece narrower than the tile's millimetre: no triangle without area as the tile stores it", () => {
  // A triangle reaching 0.4 mm past the side at x 10 m: the cut leaves a
  // piece 0.2 mm wide by the side on this tile, and a crumb on the next.
  const s = { key: "w1", positions: [[0, 20, 0], [10.0004, 20, 0], [0, 20, 5]], groups: [{ colour: [92, 96, 112], triangles: [[0, 1, 2]] }] };
  const stored = (x) => x.groups.flatMap((g) => g.triangles.map((t) => t.map((v) => tilePoint(x.positions[v]))));
  const west = clipSolidToRect(s, [-1000, -6000, 10000, 1000]);
  assert.deepEqual(stored(west).filter((t) => area(t) === 0), []);
  assert.ok(Math.abs(stored(west).reduce((a, t) => a + area(t), 0) - 25) < 1e-3, "the slab's area kept on this tile");
  assert.equal(clipSolidToRect(s, [10000, -6000, 20000, 1000]), null, "the next tile's crumb has no area as stored");
});
