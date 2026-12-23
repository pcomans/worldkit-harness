// The Kimi fan-out of a looks batch (PHP-369) on a fake fx: no model call. The fake reads the task text for the building and
// run, writes that run's check.json as FAKE_FX_MODE says, and logs its arguments and whether the gateway key was passed.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fanOut, providerFault } from "../tools/lib/looks-fanout.mjs";
import { FAKE_FX } from "./looks-fakes.mjs";

function setup(mode, n) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-looks-fanout-"));
  const fx = join(dir, "fake-fx.mjs");
  writeFileSync(fx, FAKE_FX); chmodSync(fx, 0o755);
  const batch = join(dir, "batch");
  const ids = Array.from({ length: n }, (_, i) => `t${i + 1}`);
  for (const id of ids) { mkdirSync(join(batch, "bundles", id), { recursive: true }); writeFileSync(join(batch, "bundles", id, "manifest.json"), "{}"); }
  process.env.FAKE_FX_MODE = mode; process.env.FAKE_FX_LOG = join(dir, "fx.log"); writeFileSync(process.env.FAKE_FX_LOG, "");
  process.env.AI_GATEWAY_API_KEY = "must-not-reach-the-agent";
  return { batch, fx, ids, calls: () => readFileSync(process.env.FAKE_FX_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}
const go = (s, over = {}) => fanOut({ batch: s.batch, harness: join(import.meta.dirname, ".."), fx: s.fx, model: "vendor/kimi-test", tag: "k", ids: s.ids, ...over });

test("every call asks Token Pass only, strictly, for the one model, with the gateway key removed", async () => {
  const s = setup("valid", 3);
  const { results, fault } = await go(s);
  assert.equal(fault, null);
  assert.equal(results.length, 3);
  for (const c of s.calls()) {
    const a = c.args.join(" ");
    assert.match(a, /--provider gateway --model vendor\/kimi-test --provider-order token-pass --provider-strict --effort high/);
    assert.equal(c.gatewayKey, false);
    assert.match(c.task, /recognizable/);
  }
  assert.ok(results.every((r) => r.valid && r.provider === "token-pass" && r.usage.input_tokens === 100 && r.shows_building === "yes"));
});

test("an invalid first run is retried once in a second run, and the second decides", async () => {
  const s = setup("invalid-first", 2);
  const { results, fault } = await go(s);
  assert.equal(fault, null);
  assert.deepEqual(s.calls().map((c) => c.run).sort(), ["run-fx-k", "run-fx-k", "run-fx-k-2", "run-fx-k-2"]);
  assert.ok(results.every((r) => r.valid && r.run === "run-fx-k-2"));
});

test("invalid twice is a bad answer, not a provider fault: returned invalid, no third run, no fault", async () => {
  const s = setup("invalid-twice", 2);
  const { results, fault } = await go(s);
  assert.equal(fault, null);
  assert.equal(s.calls().length, 4);
  assert.ok(results.every((r) => !r.valid && /shows_building/.test(r.problems[0])));
});

test("a provider other than token-pass is a fault: the queue stops, nothing else is tried", async () => {
  const s = setup("other-provider", 20);
  const { fault, results } = await go(s);
  assert.match(fault, /resolved provider "some-other", not token-pass/);
  assert.ok(s.calls().length <= 5, `${s.calls().length} calls after the first fault (5 in flight at most)`);
  assert.ok(results.length <= 5);
  assert.ok(s.calls().every((c) => c.args.includes("token-pass") && !c.args.includes("--provider-fallback")));
});

test("an fx error (credits, sign-in) is a fault with its text, and is not retried as a bad answer", async () => {
  const s = setup("fx-error", 20);
  const { fault } = await go(s);
  assert.match(fault, /Token Pass: credits exhausted/);
  assert.ok(s.calls().length <= 5);
  assert.ok(!s.calls().some((c) => c.run.endsWith("-2")));
});

test("a bundle without manifest.json is refused before any agent starts", async () => {
  const s = setup("valid", 2);
  s.ids.push("t9");
  await assert.rejects(go(s), /no manifest\.json in bundles\/ t9: nothing run/);
  assert.equal(s.calls().length, 0);
});

test("providerFault: an error, a non-zero exit or another provider each; a clean token-pass run none", () => {
  assert.equal(providerFault({ error: null, exit: 0, provider: "token-pass" }), null);
  assert.match(providerFault({ error: "x", exit: 0, provider: "token-pass" }), /fx error: x/);
  assert.match(providerFault({ error: null, exit: 1, provider: "token-pass" }), /fx exit 1/);
  assert.match(providerFault({ error: null, exit: 0, provider: null }), /not token-pass/);
});

test("a rerun does not ask again for a building whose run is already valid, and returns its recorded result", async () => {
  const s = setup("valid", 3);
  await go(s);
  const first = s.calls().length;
  const { results, fault } = await go(s);
  assert.equal(fault, null);
  assert.equal(s.calls().length, first, "no agent started");
  assert.equal(results.length, 3);
  assert.ok(results.every((r) => r.valid && r.usage.input_tokens === 100 && r.provider === "token-pass" && r.shows_building === "yes"));
});

test("a rerun asks again for a building whose recorded runs are both invalid", async () => {
  const s = setup("invalid-twice", 2);
  await go(s);
  process.env.FAKE_FX_MODE = "valid";
  const { results } = await go(s);
  assert.equal(s.calls().length, 4 + 2);
  assert.ok(results.every((r) => r.valid));
});

test("a rerun does not trust a recorded valid run that was not answered by token-pass: it asks again", async () => {
  const s = setup("other-provider", 2);
  await go(s); // fx answered as some-other; the checks are valid, the fault stops the queue
  const asked = s.calls().length;
  process.env.FAKE_FX_MODE = "valid";
  const { results, fault } = await go(s);
  assert.equal(fault, null);
  assert.ok(s.calls().length > asked, "asked again");
  assert.ok(results.every((r) => r.provider === "token-pass" && !r.resumed));
});

test("a crash of fx with no error text names its exit code and its stderr, not Token Pass", async () => {
  const s = setup("crash", 3);
  const { fault } = await go(s);
  assert.match(fault, /fx exit 3: ENOSPC: no space left on device/);
  assert.doesNotMatch(fault, /Token Pass/i);
});
