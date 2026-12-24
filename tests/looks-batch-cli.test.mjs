// The command's own refusals before anything runs (PHP-369): the environment, the model's price list, the places folder.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const CLI = join(import.meta.dirname, "../tools/looks-batch.mjs");
const run = (args, env = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-looks-cli-"));
  mkdirSync(join(dir, "batch"));
  const r = spawnSync("node", [CLI, join(dir, "batch"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  return { ...r, dir };
};

test("without WK_BB or the selected writer credentials the command refuses with exit 2 naming the variable, and runs nothing", () => {
  let r = run([], { WK_FX: "/x" });
  assert.equal(r.status, 2); assert.match(r.stderr, /WK_BB is not set/);
  r = run([], { WK_BB: "/x" });
  assert.equal(r.status, 2); assert.match(r.stderr, /AI_GATEWAY_API_KEY is not set/);
  r = run(["--model","moonshotai/kimi-k3.1-pro"], { WK_BB: "/x" });
  assert.equal(r.status, 2); assert.match(r.stderr, /WK_FX is not set/);
});

test("a model with no price list is refused (the cost is never guessed), before the plan is read", () => {
  const r = run(["--model", "vendor/unknown-model"], { WK_BB: "/x", AI_GATEWAY_API_KEY: "test" });
  assert.equal(r.status, 2); assert.match(r.stderr, /vendor\/unknown-model: no price list/);
});

test("local authoring requires capture only at preparation and an explicit run and writer on resume", () => {
  const prepare = run(["--prepare"], { WK_BB: "/x" });
  assert.equal(prepare.status, 2); assert.match(prepare.stderr, /--build-refusals is required/);
  const missing = run(["--from-run"]);
  assert.equal(missing.status, 2); assert.match(missing.stderr, /--from-run/);
  const resume = run(["--from-run", "run-local"]);
  assert.equal(resume.status, 2); assert.match(resume.stderr, /--model/);
});

test("--to-places with a folder that is not a places folder is refused before anything runs", () => {
  const r = run(["--to-places", join(tmpdir(), "worldkit-no-such-places")], { WK_BB: "/x", AI_GATEWAY_API_KEY: "test" });
  assert.equal(r.status, 2); assert.match(r.stderr, /not a places folder/);
});

test("without --build-refusals, or with a file that is not there, the command refuses before anything runs", () => {
  let r = run([], { WK_BB: "/x", AI_GATEWAY_API_KEY: "test" });
  assert.equal(r.status, 2); assert.match(r.stderr, /--build-refusals is required/);
  r = run(["--build-refusals", join(tmpdir(), "worldkit-no-such-build.log")], { WK_BB: "/x", AI_GATEWAY_API_KEY: "test" });
  assert.equal(r.status, 2); assert.match(r.stderr, /build refusals: .*no-such-build\.log/);
});

test("new looks use DeepSeek Flash and keep old runs separate", async () => {
  const { lookModel } = await import("../tools/lib/looks-model.mjs");
  const defaults = lookModel();
  assert.equal(defaults.model, "deepseek/deepseek-v4.1-flash");
  assert.equal(defaults.tag, "deepseek-v4.1-flash");
  assert.equal(defaults.prices.input, 0.3);
  assert.equal(defaults.prices.output, 1.2);
  assert.equal(defaults.prices.cache_read, 0.007);
  assert.equal(lookModel("moonshotai/kimi-k3.1-pro").tag, "kimi");
  assert.equal(lookModel(undefined, "trial").tag, "trial");
});
