import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

async function pool(name, from = new URL("./workers.js", import.meta.url)) {
  const hands = [], sent = [];
  globalThis.Worker = class {
    constructor(address) { this.address = address; hands.push(this); }
    postMessage(data) { if (data.job) sent.push(this); }
    terminate() { clearTimeout(this.rest); }
    answer(data = {}) { this.onmessage({ data }); }
  };
  const { away, release } = await import(from + "?" + name);
  function tile(mib, job = "tile", first = false) {
    const key = {};
    const result = away({}, job, new Uint8Array(mib * (1 << 20)), true, key, first);
    return { result, drop: () => release(key) };
  }
  return { hands, sent, tile };
}

test("the opening kit takes the next turn, in order and within the same memory budget", async () => {
  const { hands, sent, tile } = await pool("first");
  const tree = tile(1, "model"), ground = tile(1);
  const near = tile(10, "model", true), block = tile(2, "model", true);
  hands.forEach(h => h.answer());
  assert.equal(sent[0].task.bytes.byteLength, 10 << 20);
  sent[0].answer({ made: [] });
  await near.result;
  assert.equal(sent.length, 1);
  near.drop();
  assert.equal(sent[1].task.bytes.byteLength, 2 << 20);
  assert.equal(sent[2].task.job, "tile");
  sent[1].answer({ made: [] });
  await block.result;
  block.drop();
  assert.equal(sent[3].task.job, "model");
  sent[2].answer({ made: [] });
  sent[3].answer({ made: [] });
  await Promise.all([ground.result, tree.result]);
  ground.drop();
  tree.drop();
  hands.forEach(h => h.terminate());
});

test("a big tile keeps its reservation through handoff", async () => {
  const { hands, sent, tile } = await pool("large");
  const first = tile(5), second = tile(1);
  hands.forEach(h => h.answer());
  assert.equal(sent.length, 1);
  sent[0].answer({ made: [], full: false });
  await first.result;
  assert.equal(sent.length, 1);
  first.drop();
  assert.equal(sent.length, 2);
  sent[1].answer({ made: [], full: true });
  await second.result;
  second.drop();
  hands.forEach(h => h.terminate());
});

test("two ordinary tiles fit, a dropped queued job never runs, and failures return space", async () => {
  const { hands, sent, tile } = await pool("small");
  const a = tile(1), b = tile(1), c = tile(5), d = tile(5);
  hands.forEach(h => h.answer());
  assert.equal(sent.length, 2);
  c.drop();
  sent[0].answer({ why: "broken" });
  await assert.rejects(a.result, /broken/);
  a.drop();
  assert.equal(sent.length, 2);
  b.drop();
  assert.equal(sent.length, 2, "running work still occupies memory");
  sent[1].answer({ made: [] });
  assert.equal(sent.length, 3);
  sent[2].answer({ made: [], full: true });
  await d.result;
  d.drop();
  hands.forEach(h => h.terminate());
});

test("a job too large for the pool frees its input and reports why", async () => {
  const { hands } = await pool("failed");
  const { away, release } = await import("./workers.js?failed");
  const input = new Uint8Array(6 << 20), ticket = {};
  await assert.rejects(away({}, "tile", input, true, ticket), /worker budget/);
  assert.equal(hands.length, 0);
  assert.equal(input.byteLength, 0);
  release(ticket);
});

test("two mid-sized tiles can exceed the budget together", async () => {
  const { hands, sent, tile } = await pool("medium");
  const a = tile(1.5), b = tile(1.75);
  hands.forEach(h => h.answer());
  assert.equal(sent.length, 1);
  sent[0].answer({ made: [] });
  await a.result;
  a.drop();
  assert.equal(sent.length, 2);
  sent[1].answer({ made: [] });
  await b.result;
  b.drop();
  hands.forEach(h => h.terminate());
});

test("a worker is of the same build as the program that hires it", async () => {
  const build = realpathSync(mkdtempSync(join(tmpdir(), "program-")));
  const web = join(build, "snippets/player-1/web");
  mkdirSync(web, { recursive: true });
  writeFileSync(join(build, "package.json"), '{"type":"module"}');
  copyFileSync(new URL("./workers.js", import.meta.url), join(web, "workers.js"));
  const { hands, tile } = await pool("build", pathToFileURL(join(web, "workers.js")));
  tile(1).drop();
  assert.equal(hands[0].address.href, pathToFileURL(join(build, "worker.js")).href);
  hands.forEach(h => h.terminate());
  rmSync(build, { recursive: true });
});
