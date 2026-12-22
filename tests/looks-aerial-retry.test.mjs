import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { captureAerial } from "../tools/lib/looks-aerial.mjs";
import { FAKE_BB } from "./looks-fakes.mjs";

function fixture(t) {
  const batch = mkdtempSync(join(tmpdir(), "worldkit-aerial-"));
  t.after(() => rmSync(batch, { recursive: true, force: true }));
  const bb = join(batch, "fake-bb.mjs");
  writeFileSync(bb, FAKE_BB, { mode: 0o755 });
  process.env.FAKE_BB_LOG = join(batch, "opens.log");
  mkdirSync(join(batch, "plan/osm"), { recursive: true });
  writeFileSync(join(batch, "plan/batch.json"), JSON.stringify([{ id: "a", key: "w1" }]));
  writeFileSync(join(batch, "plan/osm/bld.geojsonseq"), JSON.stringify({
    properties: { "@type": "way", "@id": 1 },
    geometry: { type: "Polygon", coordinates: [[[2, 1], [2.001, 1], [2, 1.001], [2, 1]]] },
  }));
  const dir = join(batch, "captures/a");
  mkdirSync(dir, { recursive: true });
  return { jpg: join(dir, "aerial.jpg"), side: join(dir, "aerial.json"), async run(mode) {
    process.env.FAKE_BB_MODE = mode;
    const result = await captureAerial({ batch, bb, sessions: 1, settleMs: 0 });
    return result.per_session[0];
  } };
}

test("a rejected aerial gets both attempts and cannot reach the bundle as a kept photo", async (t) => {
  const { run, jpg, side } = fixture(t);
  const attempts = await run("small");
  assert.equal(attempts.loads, 2);
  assert.equal(attempts.failed, 2);
  assert.equal(attempts.kept, 0);
  assert.ok(!existsSync(jpg) && !existsSync(side));
});

test("an interrupted aerial is recaptured once and a complete pair is preserved on resume", async (t) => {
  const { run, jpg, side } = fixture(t);
  writeFileSync(jpg, Buffer.alloc(50000));
  assert.equal((await run("ok")).kept, 1);
  const image = readFileSync(jpg), metadata = readFileSync(side, "utf8");
  assert.equal(JSON.parse(metadata).bytes, image.length);
  assert.equal((await run("small")).loads, 0);
  assert.deepEqual(readFileSync(jpg), image);
  assert.equal(readFileSync(side, "utf8"), metadata);
});

test("a short cached aerial or a size mismatch cannot bypass recapture", async (t) => {
  const { run, jpg, side } = fixture(t);
  for (const bytes of [200, 50000]) {
    writeFileSync(jpg, Buffer.alloc(bytes));
    writeFileSync(side, JSON.stringify({ key: "w1", bytes: 200 }));
    assert.equal((await run("ok")).kept, 1);
    assert.equal(JSON.parse(readFileSync(side)).bytes, readFileSync(jpg).length);
  }
});

test("a different building's complete pair is refused without modifying it", async (t) => {
  const { run, jpg, side } = fixture(t);
  const image = Buffer.alloc(50000), metadata = JSON.stringify({ key: "w2", bytes: image.length });
  writeFileSync(jpg, image);
  writeFileSync(side, metadata);
  await assert.rejects(run("ok"), /w2.*w1/);
  assert.deepEqual(readFileSync(jpg), image);
  assert.equal(readFileSync(side, "utf8"), metadata);
});

test("an interrupted metadata write is saved with its image before retry", async (t) => {
  const { run, jpg, side } = fixture(t);
  const image = Buffer.alloc(50000, 42);
  writeFileSync(jpg, image);
  writeFileSync(side, '{"key":');
  assert.equal((await run("ok")).kept, 1);
  const dir = dirname(jpg);
  const saved = join(dir, readdirSync(dir).find(name => name.startsWith("incomplete-aerial-")));
  assert.deepEqual(readFileSync(join(saved, "aerial.jpg")), image);
  assert.equal(readFileSync(join(saved, "aerial.json"), "utf8"), '{"key":');
  assert.equal(JSON.parse(readFileSync(side)).key, "w1");
});
