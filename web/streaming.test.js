import test from "node:test";
import assert from "node:assert/strict";
import { select, visible, frameAt, placement, makeTree } from "./streaming.js";
import { tileAt, childTiles, tileId } from "../pipeline/lib/quad-grid.mjs";

const frame = frameAt(0, 0);
const top = { L: 14, ...tileAt(14, 0, 0) };
const descendants = (t) => [t, ...(t.L === 18 ? [] : childTiles(t.L, t.x, t.y).flatMap(descendants))];
const nodes = makeTree(descendants(top));
const root = nodes.get(tileId(14, top.x, top.y));
const focus = (x, ahead = x, previous = new Map()) =>
  select(nodes, frame, { x, z: 0 }, { x: ahead, z: 0 }, previous, 440);

test("the camera and its predicted position refine by distance to a rectangle", () => {
  assert.equal(focus(-1800).size, 1);
  assert.equal(focus(-1801, -1700).size, 5);
  assert.equal(focus(-1900, -1900, focus(-1700)).size, 5);
  assert.equal(focus(-2026, -2026, focus(-1700)).size, 1);
  assert.equal(focus(-225).has(root.children[0].children[0].children[0].children[0].id), false);
  assert.ok(focus(-224).has(root.children[0].children[0].children[0].children[0].id));
  assert.equal(focus(-10200, -10200, focus(-9800)).size, 1);
  assert.equal(focus(-10440, -10440, focus(-9800)).size, 0);
});
test("parents cover incomplete sibling sets, then retire together", () => {
  const plan = focus(-1700);
  const built = new Set([root.id, ...root.children.slice(1).map((t) => t.id)]);
  assert.deepEqual([...visible(plan, built)], [root.id]);
  built.add(root.children[0].id);
  assert.deepEqual(visible(plan, built), new Set(root.children.map((t) => t.id)));
  assert.deepEqual([...visible(focus(-2100), built)], [root.id]);
});
test("a cell with missing children is refused", () => {
  assert.throws(() => makeTree(descendants(top).slice(1)), /parent/);
  assert.throws(() => makeTree(descendants(top).slice(0, -1)), /incomplete/);
});
test("a frame crossing the date line uses the nearby copy of the tile", () => {
  const t = { L: 18, ...tileAt(18, -179.9999, 0) };
  assert.ok(Math.abs(placement(frameAt(0, 179.9999), t).x) < 100);
});

test("unknown ground covers absent cells but never a built one", () => {
  const cell = root.children[0].children[0];
  const sparse = makeTree([root, root.children[0], ...descendants(cell)]);
  const runs = [];
  select(sparse, frame, { x: 0, z: 0 }, { x: 0, z: 0 }, new Map(), 440, runs);
  function covers(t) {
    const r = placement(frame, t);
    const x = r.x + r.width / 2,
      z = r.z + r.depth / 2;
    return runs.filter((q) => x >= q.x && x < q.x + q.width && z >= q.z && z < q.z + q.depth).length;
  }
  assert.equal(covers(cell), 0);
  assert.equal(covers({ ...cell, x: cell.x + 1 }), 1);
  assert.equal(covers({ ...root, x: root.x - 1 }), 1);
});

test("a moving frame carries the previous focus through a boost crossing", async () => {
  const { predict } = await import("./streaming.js");
  const old = frameAt(30, 15),
    start = old.coords({ x: 1996, z: 0 }),
    end = old.coords({ x: 2004.5, z: 0 });
  const next = frameAt(end.lat, end.lon);
  const p = next.position(end.lat, end.lon);
  const ahead = predict(next, p, start, 0.1);
  assert.ok(Math.abs(ahead.x - p.x - 170) < 0.001);
});

test("prediction ignores abrupt jumps", async () => {
  const { predict } = await import("./streaming.js");
  const prior = frame.coords({ x: 0, z: 0 });
  assert.equal(predict(frame, { x: 300, z: 0 }, prior, 0.1).x, 300);
});

test("open water keeps its own address and covers its rectangle with a double-sided skirt", async () => {
  const { waterPart } = await import("./water.js");
  const { waterRecipe } = await import("../pipeline/lib/open-water.mjs");
  const world = { water_level_m: -1.23456, level_skirt_m: [0.55, 0.55, 1.2, 1.2, 2.4] };
  const page = { available: (d, x, y) => d === 2 && x === 1 && y === 2 };
  const recipe = waterRecipe(page, 4, 5, 9, world);
  assert.deepEqual(recipe, { height: -1.2346, skirt: 0.55 });
  assert.throws(() => waterRecipe(page, 0, 0, 0, world), /Invalid open water/);
  const tree = makeTree(descendants(top).map(t => t.L === 18 ? { ...t, openWater: recipe } : t));
  const tile = [...tree.values()].find(t => t.openWater);
  const { position, normal, index } = waterPart(tile);
  assert.equal(index.length, 18 * 3);
  const heights = new Set(position.filter((_, i) => i % 3 === 1));
  assert.deepEqual(heights, new Set([Math.fround(recipe.height), Math.fround(recipe.height - recipe.skirt)]));
  assert.deepEqual(Array.from(normal.slice(0, 3)), [0, 1, 0]);
  for (let k = 0; k < index.length; k += 3) {
    const [a,b,c] = index.slice(k,k+3).map(i => i*3);
    const u = position.slice(b,b+3).map((p,i) => p-position[a+i]);
    const v = position.slice(c,c+3).map((p,i) => p-position[a+i]);
    const n = normal.slice(a,a+3);
    assert(n[0]*(u[1]*v[2]-u[2]*v[1]) + n[1]*(u[2]*v[0]-u[0]*v[2]) + n[2]*(u[0]*v[1]-u[1]*v[0]) > 0);
  }
});
