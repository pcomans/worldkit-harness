// Every npm package directory sets min-release-age=2 (the owner,
// 2026-12-03): when npm picks a version (install <package>, update, npx) it
// takes only one published more than 2 days ago, so a freshly poisoned
// release gets two days to be noticed. npm ci picks nothing; it installs the
// tracked lockfile as it is.
// npm reads a project's .npmrc only beside its own package.json, so each
// package directory carries one; this test finds every tracked package.json
// and asks npm itself what it will use there.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const packages = execFileSync("git", ["ls-files", "-z", "package.json", "**/package.json"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);

// npm's own environment setting would hide what the files say.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "npm_config_min_release_age"));

test("every npm package directory sets min-release-age=2", () => {
  assert.ok(packages.length > 0, "no tracked package.json found");
  for (const p of packages) {
    const cwd = join(ROOT, dirname(p));
    const got = execFileSync("npm", ["config", "get", "min-release-age"], { cwd, encoding: "utf8", env: ENV }).trim();
    assert.equal(got, "2", `${p}: npm would use min-release-age ${got}`);
  }
});
