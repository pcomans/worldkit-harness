// A front for a building nobody has looked at (pipeline/lib/inferred-look.mjs). Made-up buildings only.
import assert from "node:assert/strict";
import test from "node:test";
import { donorOf, inferredLook, mayHaveFront, plainAnswers } from "../pipeline/lib/inferred-look.mjs";
import { prepareLook } from "../pipeline/lib/look-facade.mjs";

const ring = [[0, 0], [12, 0], [12, 20], [0, 20]];
const shape = { ring, stands_on: "ground" };
const house = { key: "w900100", at: [0, 0], height_m: 10, area_m2: 240 };
const dressed = (key, x, height_m, area_m2, colour) => {
  const answers = plainAnswers({ key, height_m, area_m2 });
  answers.wall_colour.body.pick = [colour];
  return { key, at: [x, 0], height_m, area_m2, answers, snapshot: "2026-01-15", written: { model: "made-up-model", date: "2026-01-20", catalogue: "1.6", run_record: `sha256:${"3b1c4a09".repeat(8)}` } };
};
const draw = (look, height_m) => prepareLook(look, { map_id: look.key.map_id, snapshot: "unknown", outline: ring, courtyards: [], base: { elevation_m: 3, ev: "measured: x" }, height: { m: height_m, ev: "measured: x" }, levels: null, members: [], stands_on: "ground", neighbours: [], streets: [{ id: "w1", line: [[-20, -8], [40, -8]] }] }, {});

test("it borrows from a near building of its height and size, never a tower's, a hall's or a far one's", () => {
  const set = [dressed("w1", 20, 60, 240, "navy"), dressed("w2", 30, 10, 5000, "black"), dressed("w3", 400, 10, 240, "green"), dressed("w4", 90, 12, 300, "red_brick")];
  assert.equal(donorOf(house, ring, set).key, "w4");
  assert.equal(inferredLook(house, shape, set).from, "w4");
  assert.equal(donorOf(house, ring, set.slice(0, 3)), null);
});

test("buildings side by side do not all take the one nearest look, and the same building always takes the same", () => {
  const set = ["w1", "w2", "w3"].map((k, i) => dressed(k, 20 + i, 10, 240, "white"));
  const taken = Array.from({ length: 30 }, (_, i) => donorOf({ ...house, key: `w9${i}` }, ring, set).key);
  assert.equal(new Set(taken).size, 3);
  assert.deepEqual(taken, Array.from({ length: 30 }, (_, i) => donorOf({ ...house, key: `w9${i}` }, ring, [...set].reverse()).key));
});

test("with nobody to borrow from, a house, a hall and a tower are each drawn with windows, as a guess", () => {
  for (const [height_m, area_m2] of [[4, 100], [10, 240], [9, 4000], [80, 900]]) {
    const { look, from } = inferredLook({ ...house, height_m, area_m2 }, shape, []);
    assert.equal(from, null);
    const { generated } = draw(look, height_m);
    assert.ok(generated.report.checked.near > 100, `${height_m} m: ${generated.report.checked.near} triangles`);
  }
});

test("no storey is drawn much taller than a storey, from the lowest building up", () => {
  for (let height_m = 3.5; height_m <= 12; height_m += 0.25) {
    const { generated } = draw(inferredLook({ ...house, height_m }, shape, []).look, height_m);
    const tallest = Math.max(...generated.report.storeys.map(({ z }) => z[1] - z[0]));
    assert.ok(tallest <= 5.5, `${height_m} m: a storey of ${tallest} m`);
  }
});

test("a chimney, a tank or a garage gets no windows; a house does", () => {
  for (const building of ["chimney", "cooling_tower", "tank", "lighthouse", "windmill", "glasshouse", "garage"]) assert.equal(mayHaveFront({ building }), false, building);
  assert.equal(mayHaveFront({ building: "house" }), true);
});

test("few neighbours in a row borrow from one building where many are dressed", () => {
  const dressed = Array.from({ length: 20 }, (_, k) => ({ key: `w${900 + k}`, at: [10 * k, 30], height_m: 10, area_m2: 150 }));
  const row = Array.from({ length: 200 }, (_, k) => donorOf({ key: `w${1000 + k}`, at: [100, 0], height_m: 10, area_m2: 150 }, ring.map(([x, y]) => [100 + x, y]), dressed).key);
  const same = row.slice(1).filter((key, k) => key === row[k]).length;
  assert.ok(same < 30, `${same} of 199 neighbours share a donor`);
});
