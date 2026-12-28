import test from "node:test";
import assert from "node:assert/strict";

async function pool(name) {
  const hands = [], sent = [];
  globalThis.document = { baseURI: "https://example.invalid/" };
  globalThis.Worker = class {
    constructor() { hands.push(this); }
    postMessage(data) { if (data.job) sent.push(this); }
    terminate() { clearTimeout(this.rest); }
    answer(data = {}) { this.onmessage({ data }); }
  };
  const { away, release } = await import("./workers.js?" + name);
  function tile(mib) {
    const key = {};
    const result = away({}, "tile", new Uint8Array(mib * (1 << 20)), true, key);
    return { result, drop: () => release(key) };
  }
  return { hands, sent, tile };
}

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
