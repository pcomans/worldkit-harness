// What a stopped build has finished, read back by the next run of the same
// build (pipeline/lib/checkpoints.mjs, steps/tile-checkpoint.mjs).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { checkpoints } from "../pipeline/lib/checkpoints.mjs";
import { groundCheck } from "../pipeline/lib/ground-check.mjs";
import { restoreTiles, saveTiles } from "../pipeline/steps/tile-checkpoint.mjs";
import { capture } from "../pipeline/walls/transfer/scene.mjs";
import { temporaryDir } from "./helpers.mjs";

test("a finished step is read back, an unfinished one is made again, and a build with no folder saves nothing", async () => {
  const dir = join(temporaryDir(), "key");
  let made = 0;
  const make = async () => ({ at: [1, NaN, -0], n: new Map([["a", ++made]]) });
  const first = await checkpoints(dir).value("gate", make);
  assert.deepEqual(await checkpoints(dir).value("gate", make), first);
  assert.equal(made, 1);
  assert.throws(() => checkpoints(dir).save("tiles", () => { throw Error("stopped"); }), /stopped/);
  assert.equal(checkpoints(dir).saved("tiles"), null);
  await checkpoints("").value("gate", make);
  await checkpoints(undefined).value("gate", make);
  assert.equal(made, 3);
});

// A build's writer, wall fit and objects as the steps before the tiles leave them.
function parts() {
  const scene = join(temporaryDir(), "scene");
  mkdirSync(scene);
  const checks = [0, 1, 2, 3, 4].map(() => groundCheck());
  const farGround = [];
  return {
    scene,
    writer: { worldTiles: [], statsRows: [], waterCandidates: new Map(), beyondBound: [], meshSeconds: [], farGround, worst: [0, 0, 0, 0, 0], keptOffSides: [0, 0, 0, 0, 0], levelSeconds: {}, checks },
    fit: { recorder: capture(scene), partition: new Map(), ids: new WeakMap() },
    objects: { judged: { counts: { bench: { drawn: 2, listed: {} } } } },
  };
}

test("restored tiles leave the build as making them did", () => {
  const made = parts();
  const { writer, fit, objects } = made;
  const square = { vertices: [[0, 0], [8, 0], [8, 8], [0, 8]].map((point) => ({ point, height: 1.5 })), triangles: [{ key: "grass", corners: [0, 1, 2] }, { key: "grass", corners: [0, 2, 3] }] };
  const start = { name: "18/1/2", bounds: [0, 0, 8, 8], ...square, pieces: [{ heightAt: () => 0 }] };
  for (const [k, id] of [[0, [18, 1, 2]], [1, [18, 1, 3]], [2, [15, 0, 0]]]) {
    const [L, x, y] = id;
    const glb = Buffer.from(`tile ${k}`.repeat(k + 1));
    writer.worldTiles.push({ L, x, y, glb });
    writer.statsRows.push({ name: id.join("/"), level: L === 18 ? 0 : 3, bytes: glb.length });
    fit.recorder.tile({ L, x, y }, { parts: [k] }, [{ source_key: "w1" }], glb);
  }
  writer.waterCandidates.set("18/1/3", writer.worldTiles[1].glb);
  writer.beyondBound.push("level 0, tile 18/1/2");
  writer.worst[3] = 0.4;
  writer.levelSeconds.levels_0_1_2 = 7;
  writer.farGround.push({ level: 3, ground: { name: "15/0/0 l3", bounds: [[0, 0, 8, 8]], ...square } });
  fit.partition.set("18-1-2", { name: "18/1/2", bounds: [0, 0, 8, 8], openings: undefined });
  fit.ids.set(start, "18-1-2");
  objects.judged.counts = { bench: { drawn: 1, listed: { on_water: 1 } } };
  const nearTiles = { startQuarters: new Map([["A", [start]], ["B", [start]]]), objectsDrawn: [{ id: "n1" }], objectsListed: [{ id: "n2" }], objectsTagsNotRead: [] };

  const dir = join(temporaryDir(), "key");
  checkpoints(dir).save("tiles", (folder) => saveTiles(folder, { writer, fit, nearTiles, objects }));
  const again = parts();
  const back = restoreTiles(checkpoints(dir).saved("tiles"), again);

  for (const name of ["worldTiles", "statsRows", "waterCandidates", "beyondBound", "farGround", "worst", "keptOffSides", "levelSeconds"]) assert.deepEqual(again.writer[name], writer[name], name);
  assert.equal(again.writer.waterCandidates.get("18/1/3"), again.writer.worldTiles[1].glb);
  assert.deepEqual(again.fit.partition, fit.partition);
  assert.deepEqual(again.objects, objects);
  assert.deepEqual([back.objectsDrawn, back.objectsListed, back.objectsTagsNotRead], [nearTiles.objectsDrawn, nearTiles.objectsListed, []]);
  // One tile in two start cells is one ground, which the wall fit then replaces in both.
  const [a] = back.startQuarters.get("A");
  assert.equal(back.startQuarters.get("B")[0], a);
  assert.equal(again.fit.ids.get(a), "18-1-2");
  assert.deepEqual([a.vertices, a.triangles, a.bounds], [start.vertices, start.triangles, start.bounds]);
  assert.deepEqual(readdirSync(again.scene).sort(), readdirSync(made.scene).sort());
  for (const name of readdirSync(made.scene)) assert.deepEqual(readFileSync(join(again.scene, name)), readFileSync(join(made.scene, name)));
});
