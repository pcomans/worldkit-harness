// The trees of mapped woods (docs/CHUNK_FORMAT.md, Planted trees; pipeline/lib/planted-trees.mjs),
// on made-up plan geometry. The build's use of them is in tests/update-world.test.mjs.

import assert from "node:assert/strict";
import test from "node:test";

import { distanceToLine } from "../pipeline/lib/geometry.mjs";
import { objectKind } from "../pipeline/lib/object-kinds.mjs";
import { SPACING_M, plantWoods, squareTree, woodVariant } from "../pipeline/lib/planted-trees.mjs";
import { FLAGS, drawnAs } from "../pipeline/lib/street-objects.mjs";

const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const wood = (shape, tags = {}) => ({ material: "area_wood", feature: { source_key: "w1", tags: { natural: "wood", ...tags } }, shape });
const everywhere = box(-1e4, -1e4, 1e4, 1e4);
const model = (crown_radius_m) => ({ crown_radius_m, dbh_cm: crown_radius_m * 10, height_m: 10 });
const treeModels = new Map([["blue_gum", [model(3), model(12)]], ["monterey_pine", [model(3), model(12)]], ["unknown", [model(2.5)]]]);
const shares = { blue_gum: 3, monterey_pine: 1 };
const plant = (given = {}) => plantWoods({
  areas: [wood(box(-200, -200, 200, 200))], within: { min_x: -200, min_y: -200, max_x: 200, max_y: 200 }, inBuild: () => true,
  buildings: [], taken: [], lines: [], standing: [], palette: [{ name: "made-up", shape: everywhere, choices: { wood: shares } }], treeModels, ...given,
});
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const off = (p, shape) => distanceToLine(p, [...shape[0][0], shape[0][0][0]]);

test("a wood has one tree to a square of the grid, not in rows, none nearer another than 3 m", () => {
  const trees = plant();
  assert.ok(Math.abs(trees.length / 16 - 83) < 2, `${trees.length / 16} to the hectare`);
  assert.equal(new Set(trees.map((t) => t.id)).size, trees.length);
  const near = trees.map((t) => Math.min(...trees.filter((o) => o !== t).map((o) => apart(o.at, t.at))));
  assert.ok(Math.min(...near) >= 3, `${Math.min(...near)}`);
  // Off the squares' middles every way alike.
  for (const axis of [0, 1]) {
    const across = trees.map((t) => t.at[axis] / SPACING_M - Math.floor(t.at[axis] / SPACING_M));
    assert.ok(Math.abs(across.reduce((a, b) => a + b) / across.length - 0.5) < 0.02);
    assert.ok(Math.min(...across) < 0.15 && Math.max(...across) > 0.85);
    for (const third of [0, 1, 2]) assert.ok(across.filter((v) => Math.min(2, Math.floor(((v - 0.136) / 0.728) * 3)) === third).length > trees.length / 4);
  }
});

test("blocks built apart plant the same trees as the whole, and each of them once", () => {
  const whole = plant();
  const halves = [[-200, 13], [13, 200]].flatMap(([west, east]) => plant({ within: { min_x: west, min_y: -200, max_x: east, max_y: 200 }, inBuild: ([x]) => x >= west && x < east }));
  const byId = (list) => list.toSorted((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(byId(halves), byId(whole));
});

test("a trunk keeps off roads, walls and known trees, and leaves smaller mapped areas free", () => {
  const road = box(-200, 20, 200, 26), pitch = box(50, 50, 120, 120), known = squareTree([5, 5]).at, wall = [[-200, -50], [200, -45]];
  const trees = plant({ taken: [{ shape: road }], lines: [wall], standing: [known], areas: [{ material: "area_leisure", feature: { source_key: "w2", tags: {} }, shape: pitch }, wood(box(-200, -200, 200, 200))] });
  assert.ok(trees.length > 1000);
  for (const { at } of trees) {
    assert.ok(at[1] < 18.5 || at[1] > 27.5, `${at}`);
    assert.ok(distanceToLine(at, wall) >= 1.5 && apart(at, known) >= 4);
    assert.ok(!(at[0] > 50 && at[0] < 120 && at[1] > 50 && at[1] < 120), `${at}`);
  }
});

test("a crown has room beside a building: a smaller tree there, or none", () => {
  const house = box(-40, -40, 40, 40);
  const trees = plant({ buildings: [{ shape: house }] });
  const beside = trees.filter((t) => off(t.at, house) < 9.6);
  assert.ok(beside.length > 20 && beside.every((t) => t.planted.model === 0));
  assert.ok(trees.every((t) => Math.abs(t.at[0]) > 40 || Math.abs(t.at[1]) > 40));
  assert.ok(Math.min(...trees.map((t) => off(t.at, house))) >= 2.4);
  assert.ok(trees.filter((t) => t.planted.model === 1).length > 500);
});

test("kinds stand as often as the place says, by the leaves the map gives the wood; with nothing said the unknown stand-in", () => {
  const share = (trees, kind) => trees.filter((t) => t.planted.variant === kind).length / trees.length;
  assert.ok(Math.abs(share(plant(), "blue_gum") - 0.75) < 0.04);
  const of = (leaf_type) => plant({ areas: [wood(box(-200, -200, 200, 200), { leaf_type })] });
  assert.equal(share(of("needleleaved"), "monterey_pine"), 1);
  assert.equal(share(of("broadleaved"), "blue_gum"), 1);
  assert.equal(share(plant({ palette: [] }), "unknown"), 1);
  assert.equal(woodVariant("planted:1,1", { blue_gum: 1 }, "needleleaved"), "unknown");
});

test("a planted tree is drawn as a guess in all but the ground it stands on", () => {
  const p = plant()[0];
  const drawn = drawnAs(objectKind(p.tags), p, { palette: [], treeModels });
  assert.deepEqual(drawn.evidence, { position: "guess", height: "the drawn ground", heading: "guess", form: "guess", size: "guess" });
  assert.equal(drawn.flags, FLAGS.position_guess | FLAGS.heading_guess | FLAGS.form_guess | FLAGS.size_guess);
  assert.deepEqual([drawn.variant, drawn.model_index, drawn.wood], [p.planted.variant, p.planted.model, "w1"]);
});
