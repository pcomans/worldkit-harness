import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { meshSession } from "../pipeline/lib/contributor-mesh.mjs";
import { digest, fileDigest } from "../pipeline/lib/file-inventory.mjs";
import { signWindows } from "../pipeline/lib/window-bundles.mjs";

// Run the real session and signed reader. Only the curl subprocess and
// monotonic clock are simulated. Each window belongs to a different area.
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pin = { url: "http://127.0.0.1:1/", minimum: 1, publicKey: publicKey.export({ type: "spki", format: "pem" }) };
const windows = Array.from({ length: 20 }, (_, i) => ({
  name: "14/" + i + "/1", key: digest("key-" + i), bytes: Buffer.from("window-" + i),
}));
const files = signWindows(windows, { privateKey, generation: 1, expires: Date.now() + 600000, runtime: fileDigest(process.execPath) });

function fixture(t, reply) {
  const root = mkdtempDisposableSync(join(tmpdir(), "transfer-"));
  t.after(() => root.remove());
  t.mock.property(process, "env", { ...process.env, WK_CACHE_ROOT: root.path });
  const requests = [], notices = [];
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const mock = t.mock.method(childProcess, "spawnSync", (cmd, args, options) => {
    assert.equal(cmd, "curl");
    const path = args.at(-1).slice(pin.url.length);
    requests.push(path);
    const { ms, status = 200, data = files.get(path) } = reply(path);
    const limit = Math.min(Number(args[args.indexOf("--max-time") + 1]) * 1000, options.timeout);
    clock += Math.min(ms, limit);
    if (ms > limit) return { status: 28, stdout: Buffer.from("partial200") };
    return { status: 0, stdout: Buffer.concat([data ?? Buffer.alloc(0), Buffer.from(String(status))]) };
  });
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  const read = meshSession(pin, "on", message => notices.push(message));
  return { requests, notices, read };
}

test("verified hits continue across areas beyond three seconds of successful transfer", t => {
  const { read, requests } = fixture(t, () => ({ ms: 1000 }));
  for (const w of windows) assert.deepEqual(read(w.name, w.key), w.bytes);
  assert.equal(requests.length, 40);
});

test("a signed bundle can take longer than its index to download", t => {
  const { read } = fixture(t, path => ({ ms: path.startsWith("objects/") ? 2500 : 100 }));
  const w = windows[0];
  assert.deepEqual(read(w.name, w.key), w.bytes);
});

test("alternating hits do not replenish time spent on missing indexes", t => {
  const { read, requests } = fixture(t, path =>
    /indexes\/14-[02468]-1$/.test(path) ? { ms: 1000, status: 404, data: null } : { ms: 500 });
  for (const [i, w] of windows.entries()) {
    assert.deepEqual(read(w.name, w.key), i === 1 || i === 3 ? w.bytes : undefined);
  }
  assert.equal(requests.length, 7);
});

test("a stalled bundle stops all subsequent requests for this build", t => {
  const { read, requests, notices } = fixture(t, path => ({ ms: path.startsWith("objects/") ? 60000 : 100 }));
  for (const w of windows) assert.equal(read(w.name, w.key), undefined);
  assert.equal(requests.length, 2);
  assert.ok(notices.some(line => line.includes("unavailable")));
});

test("a retained hit cannot refund time spent on a missing remote index", t => {
  let published = true;
  const { read, requests } = fixture(t, () => published ? { ms: 10 } : { ms: 1000, status: 404, data: null });
  for (const w of windows) assert.deepEqual(read(w.name, w.key), w.bytes);
  published = false;
  requests.length = 0;
  const reread = meshSession(pin, "on", () => {});
  for (const w of windows) assert.deepEqual(reread(w.name, w.key), w.bytes);
  assert.equal(requests.length, 3);
});

test("signed indexes without matching keys spend the miss allowance", t => {
  const { read, requests, notices } = fixture(t, () => ({ ms: 1000 }));
  for (const w of windows) assert.equal(read(w.name, digest("other")), undefined);
  assert.deepEqual(requests, ["indexes/14-0-1", "indexes/14-1-1", "indexes/14-2-1"]);
  assert.equal(notices.filter(line => line.includes("miss budget exhausted")).length, 1);
});
