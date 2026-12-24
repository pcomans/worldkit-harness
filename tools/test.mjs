// [Tests and the machine] Whole npm test: every tests/**/*.test.mjs.
//
// Whole `npm test` (package.json: after its lock step): every
// tests/**/*.test.mjs and nothing else. With --skip-timed
// (`npm test -- --skip-timed`) all but the timed ones
// (tools/lib/timed-tests.mjs), named before and after the run.

import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { globSync, mkdtempDisposableSync } from "node:fs";

import { TIMED_NODE, leftOutLine } from "./lib/timed-tests.mjs";
import { installProblem } from "./world-assets.mjs";

/** `s` as a regex source matching only exactly it. */
const exactly = (s) => `^${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

function main() {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--skip-timed")) {
    process.stderr.write(`usage: npm test [-- --skip-timed] (unknown argument ${args.find((a) => a !== "--skip-timed")})\n`);
    process.exit(2);
  }
  const files = globSync("tests/**/*.test.mjs").sort();
  if (files.length === 0) {
    process.stderr.write(`no test file under ${process.cwd()}/tests\n`);
    process.exit(1);
  }
  const left = args.length > 0 ? TIMED_NODE : [];
  const say = () => left.length > 0 && console.log(`${leftOutLine(left.length)}\n${left.map((t) => `  ${t.file}: ${t.name}`).join("\n")}`);
  say();
  // Tests read the pinned models and textures, which Git does not hold here.
  const problem = installProblem(process.cwd());
  if (problem) {
    process.stderr.write(`${problem}: run node tools/world-assets.mjs install (docs/PRACTICES.md, Setup)\n`);
    process.exit(2);
  }
  process.env.WK_INPUTS_REMOTE = ""; // no test reaches this machine's own backup
  using cache = mkdtempDisposableSync(join(tmpdir(), "worldkit-suite-"));
  const env = { ...process.env, WK_CACHE_ROOT: cache.path, WK_CACHE_REMOTE: "", WK_WORLD_ROOT: "",
    // The test files already run side by side, one per core.
    WK_BUILD_WORKERS: "2" };
  const r = spawnSync(process.execPath, ["--test", ...left.map((t) => `--test-skip-pattern=${exactly(t.name)}`), ...files], { env, stdio: "inherit" });
  say();
  if (r.error) {
    process.stderr.write(`node --test did not run: ${r.error.message}\n`);
    process.exit(1);
  }
  process.exit(r.status ?? 1);
}

main();
