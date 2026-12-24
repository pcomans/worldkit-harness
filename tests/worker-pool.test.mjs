// The build's workers (pipeline/lib/worker-pool.mjs): the same result for
// any number of them and any order they finish in, and a build that stops,
// naming the tile, when one fails or dies.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { workerCount, workerPool } from "../pipeline/lib/worker-pool.mjs";
import { START_CELL, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { temporaryDir } from "./helpers.mjs";

const script = new URL("./fixtures/pool-worker.mjs", import.meta.url);
const taken = async (pool, tasks) => {
  const seen = [];
  await pool.inOrder(tasks.length, (k) => ({ name: `tile ${k}`, data: { k }, ...tasks[k] }), (k, value) => seen.push([k, value]));
  return seen;
};

test("results are taken in the order asked for, whichever worker finishes first", async () => {
  // Every earlier task outlasts the later ones beside it.
  const tasks = Array.from({ length: 12 }, (_, k) => ({ task: "echo", data: { k, ms: k % 4 === 0 ? 60 : 0 } }));
  for (const size of [1, 4]) {
    await using pool = workerPool({ size, script });
    assert.deepEqual(await taken(pool, tasks), tasks.map((_, k) => [k, k]), `${size} workers`);
  }
});

test("the first failure in the tiles' order is the one reported, though a later tile failed sooner", async () => {
  const tasks = [{ task: "echo" }, { task: "fail", data: { ms: 80, why: "broken" } }, { task: "fail", data: { why: "broken" } }, { task: "echo" }];
  for (const size of [1, 4]) {
    await using pool = workerPool({ size, script });
    await assert.rejects(taken(pool, tasks), /^Error: tile 1: broken$/u, `${size} workers`);
  }
});

test("a failed task's lines are said before its failure", async (t) => {
  await using pool = workerPool({ size: 1, script });
  const said = t.mock.method(console, "log", () => {});
  await assert.rejects(taken(pool, [{ task: "fail", data: { why: "broken", log: [["log", "a hint"]] } }]), /^Error: tile 0: broken$/u);
  assert.deepEqual(said.mock.calls.map((call) => call.arguments), [["a hint"]]);
});

test("a worker that dies or runs out of memory stops the build and names its tile", async () => {
  for (const [task, why] of [["die", /^Error: tile 1: its worker stopped: exit 3$/u], ["exhaust", /^Error: tile 1: its worker stopped: .*memory/u]]) {
    await using pool = workerPool({ size: 2, script, limits: { maxOldGenerationSizeMb: 32 } });
    await assert.rejects(taken(pool, [{ task: "echo" }, { task }, { task: "echo" }]), why);
  }
});

test("an answer that arrives after the pool is closed is dropped", async () => {
  for (const task of ["echo", "fail", "ask"]) {
    const pool = workerPool({ size: 1, script, answer: () => 1 });
    await taken(pool, [{ task: "echo" }]);
    // Sent, answered while this thread is held, and closed before it is read.
    pool.inOrder(1, () => ({ name: "tile 1", task, data: { why: "broken" } }), () => assert.fail("taken")).catch(() => {});
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    await pool[Symbol.asyncDispose]();
  }
});

test("a task can ask the build's own thread, and a refusal there is the build's", async () => {
  await using pool = workerPool({ size: 2, script, answer: ({ k }) => `answer ${k}` });
  assert.deepEqual(await taken(pool, [{ task: "ask" }, { task: "ask" }]), [[0, "answer 0"], [1, "answer 1"]]);
  await using refusing = workerPool({ size: 1, script, answer() { throw new Error("no such window"); } });
  await assert.rejects(taken(refusing, [{ task: "ask" }]), /^Error: tile 0: no such window$/u);
});

test("the number of workers is one per core, or the whole number asked for", () => {
  assert.equal(workerCount("3"), 3);
  for (const wrong of ["0", "-1", "2.5", "all"]) assert.throws(() => workerCount(wrong), /WK_BUILD_WORKERS/u);
});

test("a place builds to the same bytes with one worker and with four", () => {
  const root = temporaryDir();
  const place = writeSliceSynthetic(join(root, "place"));
  const built = [1, 4].map((workers) => {
    const out = join(root, `out-${workers}`);
    // Each from an empty cache: every tile is meshed, none read back.
    const r = spawnSync(process.execPath, ["pipeline/build-slice.mjs", place, out, "--grade", `--start=${START_CELL}`], {
      cwd: join(import.meta.dirname, ".."), encoding: "utf8",
      env: { ...process.env, WK_BUILD_WORKERS: String(workers), WK_CACHE_ROOT: join(root, `cache-${workers}`), WK_CACHE_REMOTE: "" },
    });
    assert.equal(r.status, 0, r.stderr);
    const files = globSync("tiles/**/*", { cwd: out, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
    assert.ok(files.length > 20);
    return {
      tiles: Object.fromEntries(files.map((f) => [f.slice(out.length), createHash("sha256").update(readFileSync(f)).digest("hex")]).sort()),
      ground: readFileSync(join(out, "ground-check.json"), "utf8"),
      rows: JSON.parse(readFileSync(join(out, "stats.json"))).tiles.map(({ quarter_seconds: _, ...row }) => row),
      windows: r.stdout.match(/(Saved|Reused) window solution \w+/gu),
    };
  });
  assert.deepEqual(built[1], built[0]);
});
