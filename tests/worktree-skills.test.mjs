import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

const installer = resolve("tools/lib/worktree-skills.mjs");
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "skills test "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q");
  const hook = join(root, ".git/hooks/post-checkout");
  const install = () => execFileSync(process.execPath, [installer], { cwd: root, stdio: "pipe" });
  const content = "# Example\n";
  const computedHash = createHash("sha256").update(["SKILL.md", String(content.length), content].join("\0")).digest("hex");
  const lock = JSON.stringify({ version: 2, skills: { example: { computedHash } } });
  const folder = ".agents/skills/example";
  mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, folder, "SKILL.md"), content);
  writeFileSync(join(root, "skills-lock.json"), lock);
  const dst = join(root, "new checkout");
  mkdirSync(dst);
  writeFileSync(join(dst, "skills-lock.json"), lock);
  const run = (old = "0".repeat(40), flag = "1") => spawnSync(hook, [old, "a".repeat(40), flag], { cwd: dst, encoding: "utf8" });
  return { root, dst, hook, install, run, file: join(dst, folder, "SKILL.md"), content };
}

test("new checkout restores locked skills offline while preserving existing files", t => {
  const { install, run, file, content } = fixture(t);
  install();
  install();
  assert.equal(run("a".repeat(40)).status, 0);
  assert.equal(run(undefined, "0").status, 0);
  assert.ok(!existsSync(file));
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(file, "utf8"), content);
  writeFileSync(file, "edited");
  assert.equal(run().status, 0);
  assert.equal(readFileSync(file, "utf8"), "edited");
});

test("installer leaves a pre-existing hook alone", t => {
  const { install, hook } = fixture(t);
  writeFileSync(hook, "existing hook");
  assert.throws(install, /post-checkout/);
  assert.equal(readFileSync(hook, "utf8"), "existing hook");
});

test("changed source or redirected destination gives a warning and leaves checkout usable", t => {
  const { install, run, root, dst, file, content } = fixture(t);
  install();
  const src = join(root, ".agents/skills/example/SKILL.md");
  writeFileSync(src, "modified");
  const r = run();
  assert.equal(r.status, 0);
  assert.match(r.stderr, /hash/i);
  assert.ok(!existsSync(file));
  writeFileSync(src, content);
  const other = join(root, "other");
  mkdirSync(other);
  symlinkSync(other, join(dst, ".agents"));
  assert.match(run().stderr, /directory|symlink/i);
  assert.ok(!existsSync(join(other, "skills")));
});
