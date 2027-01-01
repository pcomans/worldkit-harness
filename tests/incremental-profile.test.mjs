import test from "node:test";
import assert from "node:assert/strict";
import { timeline, predict, compare } from "./bench/incremental-analysis.mjs";

test("nested solve and compression time is counted once, including exceptions", () => {
  let now = 0;
  const t = timeline(() => now);
  t.run("roads", () => {
    now += 3;
    t.run("solve", () => { now += 4; });
    assert.throws(() => t.run("compress", () => { now++; throw Error("stop"); }), /stop/);
    now += 2;
  });
  assert.deepEqual(t.self, { roads: 5, solve: 4, compress: 1 });
  assert.equal(t.total.roads, 10);
});

test("a finish can touch its owner and ancestors, broader changes escalate", () => {
  const costs = {"18/9/8": 4, "17/4/4": 3, "18/1/1": 8};
  const finish = predict("finish", "18/9/8", costs);
  assert.deepEqual(finish.tiles, ["17/4/4","18/9/8"]);
  assert.equal(finish.tileMs, 7);
  assert.equal(predict("unchanged", "18/9/8", costs).tileMs, 0);
  for (const kind of ["footprint", "delete", "other"])
    assert.equal(predict(kind, "18/9/8", costs).tileMs, 15);
  assert.throws(() => predict("finish", "18/2/3", costs), /owner/);
});

test("detect changed, removed, new and unexpected served bytes", () => {
  const a = {"a.glb":"a","old":"b","unchanged":"c"};
  const b = {"a.glb":"b","new":"a","unchanged":"c"};
  assert.deepEqual(compare(a,b), ["a.glb","new","old"]);
  assert.deepEqual(compare(a,a), []);
});

test("forecasts cover served metadata and flag unexpected additions", () => {
  const files = {"tileset.json":"a","w/s/0/0/0.subtree":"b","library.json":"c","w/t/18/9/100008.glb":"d"};
  const edit = predict("finish", "18/9/100008", {"18/9/100008":5}, files);
  assert.deepEqual(edit.files, Object.keys(files).sort());
  assert.deepEqual(predict("unchanged","18/9/100008",{"18/9/100008":5},files).files, []);
  const changed = compare(files, {...files, "library.json":"e", "extra.json":"f"});
  assert.deepEqual(changed.filter(name => !edit.files.includes(name)), ["extra.json"]);
});

test("a second input or structural edit expands a finish forecast", async () => {
  const { classify } = await import("./bench/incremental-analysis.mjs");
  const path = "world/buildings/w3/look.json";
  const first = {parts:[{answers:{wall_colour:{body:{pick:["red"]}}}}]};
  const second = structuredClone(first);
  second.parts[0].answers.wall_colour.body.pick = ["grey"];
  assert.equal(classify([], path, first, first), "unchanged");
  assert.equal(classify([path], path, first, second), "finish");
  assert.equal(classify([path, "map.osm"], path, first, second), "regional");
  second.height = 10;
  assert.equal(classify([path], path, first, second), "regional");
});

test("a step that waits is timed until it settles, its inner steps apart", async () => {
  let now = 0;
  const t = timeline(() => now);
  await t.run("build", async () => {
    now += 1;
    await null;
    t.run("write", () => { now += 4; });
    await assert.rejects(t.run("mesh", async () => { await null; now += 2; throw Error("stop"); }), /stop/);
  });
  assert.deepEqual(t.self, { build: 1, write: 4, mesh: 2 });
});
