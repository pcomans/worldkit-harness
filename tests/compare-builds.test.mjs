// tools/compare-builds.mjs, the byte comparison of two commits' builds:
// the made-up places built from two
// commits, every output file compared. Identical places pass; one byte
// changed, a place missing or empty on one side, a place that did not
// build, a file on one side only: each fails, naming the place and file.
// Only the named timing fields of fit.json and stats.json are left out.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { TIMINGS, buildResult, compareOutputs, judge, readPlaces } from "../tools/compare-builds.mjs";
import { ownEnv, ownLock } from "./own-env.mjs";

const ROOT = new URL("../", import.meta.url).pathname;

/** A made-up built place in `dir`: two tiles, world.json, fit.json and
 * stats.json with timings `t`; `edit(files)` changes the file map first. */
function writePlace(dir, t = 1, edit = (f) => f) {
  const files = edit({
    "t/2222XXXX.l0.bin": Buffer.from([1, 2, 3, 4]),
    "t/2222XXXX.l1.bin": Buffer.from([5, 6, 7]),
    "world.json": JSON.stringify({ format: "made-up", levels: [0, 1] }),
    "fit.json": JSON.stringify({ seconds: 1.5 * t, field: { seconds: 0.25 * t, cells: 4 }, gate: { worst_ways: ["w1"] } }),
    "stats.json": JSON.stringify({ cells: { full: 1 }, peak_resident_mb: 100 * t, seconds: { gate: 2 * t, sources: 0.1 * t }, tiles: [{ name: "a", triangles: 12, quarter_seconds: 0.5 * t }] }),
  });
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
}

/** `how(root)` writes made-up places under root/<name>/{base,head}; the
 * verdict on them, each side's build result from `sides` (default: passed). */
function verdict(names, how, sides = {}) {
  const root = mkdtempSync(join(tmpdir(), "worldkit-compare-builds-"));
  const ok = { why: "", verdict: "" };
  try {
    how(root);
    return judge(names.map((name) => ({ name, base: { dir: join(root, name, "base"), ...ok, ...sides.base }, head: { dir: join(root, name, "head"), ...ok, ...sides.head } })));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("two identical places, their timings different: identical, every file counted", () => {
  const v = verdict(["one", "two"], (r) => {
    for (const n of ["one", "two"]) {
      writePlace(join(r, n, "base"), 1);
      writePlace(join(r, n, "head"), 3);
    }
  });
  assert.equal(v.ok, true, v.lines.join("\n"));
  assert.match(v.lines.at(-1), /^IDENTICAL: 2 places, 10 files compared/);
});

test("one tile byte changed: not identical, naming the place and the file", () => {
  const v = verdict(["one"], (r) => {
    writePlace(join(r, "one", "base"));
    writePlace(join(r, "one", "head"), 1, (f) => ({ ...f, "t/2222XXXX.l1.bin": Buffer.from([5, 6, 8]) }));
  });
  assert.equal(v.ok, false);
  assert.ok(v.lines.includes("DIFFERS  one: t/2222XXXX.l1.bin"), v.lines.join("\n"));
  assert.match(v.lines.at(-1), /^NOT IDENTICAL: /);
});

test("a place missing on one side: not identical, naming it", () => {
  const v = verdict(["one", "two"], (r) => {
    writePlace(join(r, "one", "base"));
    writePlace(join(r, "one", "head"));
    writePlace(join(r, "two", "base"));
  });
  assert.equal(v.ok, false);
  assert.ok(v.lines.some((l) => /^NOT BUILT two \(head\): .*is not there/.test(l)), v.lines.join("\n"));
});

test("an empty place, a file on one side only, a place that did not build: each not identical", () => {
  const empty = verdict(["one"], (r) => {
    mkdirSync(join(r, "one", "base"), { recursive: true });
    mkdirSync(join(r, "one", "head"), { recursive: true });
  });
  assert.equal(empty.ok, false);
  assert.ok(empty.lines.some((l) => /^NOT BUILT one \(base\): no files/.test(l)), empty.lines.join("\n"));
  const extra = verdict(["one"], (r) => {
    writePlace(join(r, "one", "base"));
    writePlace(join(r, "one", "head"), 1, (f) => ({ ...f, "c/new.json": "{}" }));
  });
  assert.equal(extra.ok, false);
  assert.ok(extra.lines.includes("DIFFERS  one: c/new.json (only in head)"), extra.lines.join("\n"));
  const root = mkdtempSync(join(tmpdir(), "worldkit-compare-builds-"));
  try {
    writePlace(join(root, "base"));
    writePlace(join(root, "head"));
    const v = judge([{ name: "one", base: { dir: join(root, "base"), why: "", verdict: "" }, head: { dir: join(root, "head"), why: "exit 2", verdict: "" } }]);
    assert.equal(v.ok, false);
    assert.ok(v.lines.includes("NOT BUILT one (head): exit 2"), v.lines.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  assert.equal(judge([]).ok, false, "no place at all");
});

test("fit.json and stats.json: only the named timing fields are left out; any other field differing counts", () => {
  assert.deepEqual(Object.keys(TIMINGS), ["fit.json", "stats.json"]);
  for (const [file, edit] of [
    ["fit.json", (f) => ({ ...f, "fit.json": JSON.stringify({ seconds: 1.5, field: { seconds: 0.25, cells: 5 }, gate: { worst_ways: ["w1"] } }) })],
    ["stats.json", (f) => ({ ...f, "stats.json": JSON.stringify({ cells: { full: 1 }, peak_resident_mb: 100, seconds: { gate: 2, sources: 0.1 }, tiles: [{ name: "a", triangles: 13, quarter_seconds: 0.5 }] }) })],
    ["fit.json", (f) => ({ ...f, "fit.json": JSON.stringify({ seconds: 1.5, field: { seconds: 0.25, cells: 4 }, gate: { worst_ways: ["w2"] } }) })],
  ]) {
    const v = verdict(["one"], (r) => {
      writePlace(join(r, "one", "base"));
      writePlace(join(r, "one", "head"), 1, edit);
    });
    assert.equal(v.ok, false, file);
    assert.ok(v.lines.includes(`DIFFERS  one: ${file}`), v.lines.join("\n"));
  }
});

test("compareOutputs: the same tree twice has no difference", () => {
  const root = mkdtempSync(join(tmpdir(), "worldkit-compare-builds-"));
  try {
    writePlace(join(root, "a"));
    assert.deepEqual(compareOutputs(join(root, "a"), join(root, "a")), { files: 5, differ: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const FAILS = "the build fails: 3 reasons (above)";

test("buildResult: exit 0 built, no verdict; exit 1 built only when its last line is the build's verdict, exactly; else why not", () => {
  assert.deepEqual(buildResult(0, "anything\n"), { why: "", verdict: "" });
  assert.deepEqual(buildResult(1, `x\n${FAILS}\n`), { why: "", verdict: FAILS });
  assert.deepEqual(buildResult(1, "x\nthe build fails: 1 reason in the cells built (above)\n"), { why: "", verdict: "the build fails: 1 reason in the cells built (above)" });
  for (const last of ["  fails the build: the piece p1: x", "the build fails: badly", `x ${FAILS}`, `${FAILS} and more`, "the build fails: 3 reasons"]) {
    assert.match(buildResult(1, `y\n${last}\n`).why, /^exit 1, its last line not the build's verdict/, last);
  }
  assert.match(buildResult(1, "TypeError: boom\n    at x\n").why, /exit 1, its last line not the build's verdict: at x$/);
  assert.equal(buildResult(1, "", null, "file:///x.mjs:1\n  throw e;\nError: place file p: a field removed\n    at y\n\nNode.js v26\n").why, "exit 1, its last line not the build's verdict: Error: place file p: a field removed");
  assert.match(buildResult(2, "usage\n").why, /^exit 2/);
  assert.match(buildResult(null, "", "SIGKILL").why, /^killed by SIGKILL/);
});

test("a build failing its own checks: on one side only, or with another verdict, not identical; on both sides alike, identical but said per place", () => {
  const same = (r) => {
    writePlace(join(r, "one", "base"));
    writePlace(join(r, "one", "head"));
  };
  const headFails = verdict(["one"], same, { head: { verdict: FAILS } });
  assert.equal(headFails.ok, false);
  assert.ok(headFails.lines.includes(`DIFFERS  one: the build's verdict: base passed, head "${FAILS}"`), headFails.lines.join("\n"));
  const other = verdict(["one"], same, { base: { verdict: "the build fails: 2 reasons (above)" }, head: { verdict: FAILS } });
  assert.equal(other.ok, false);
  const both = verdict(["one"], same, { base: { verdict: FAILS }, head: { verdict: FAILS } });
  assert.equal(both.ok, true, both.lines.join("\n"));
  assert.ok(both.lines.includes(`FAILS ITS CHECKS one (both sides alike): ${FAILS}`), both.lines.join("\n"));
  assert.match(both.lines.at(-1), /^IDENTICAL: 1 places, .*; 1 place fails its own checks on both sides: one$/);
});

test("a dot-file is compared like any other", () => {
  const v = verdict(["one"], (r) => {
    writePlace(join(r, "one", "base"), 1, (f) => ({ ...f, ".hidden": "a" }));
    writePlace(join(r, "one", "head"), 1, (f) => ({ ...f, ".hidden": "b" }));
  });
  assert.equal(v.ok, false);
  assert.ok(v.lines.includes("DIFFERS  one: .hidden"), v.lines.join("\n"));
});

test("readPlaces: a list with no place, a place without a name, a duplicate name or an args that is not a list is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "worldkit-compare-builds-"));
  const list = (body) => {
    const f = join(root, "places.json");
    writeFileSync(f, JSON.stringify(body));
    return f;
  };
  try {
    assert.equal(readPlaces(list({ places: [{ name: "a", place: "/x/place.json", args: ["--grade"] }] })).length, 1);
    assert.throws(() => readPlaces(list({ places: [] })), /no place/);
    assert.throws(() => readPlaces(list({ places: [{ place: "/x/place.json", args: [] }] })), /name/);
    assert.throws(() => readPlaces(list({ places: [{ name: "a", place: "/x", args: [] }, { name: "a", place: "/y", args: [] }] })), /twice/);
    assert.throws(() => readPlaces(list({ places: [{ name: "a", place: "/x", args: "--grade" }] })), /args/);
    assert.throws(() => readPlaces(list({ places: [{ name: "a", place: "/x", args: [], extra: 1 }] })), /extra/);
    // A name is one plain path segment: never "..", a separator, or one of the trees' own folders.
    for (const name of ["..", ".", "...", "a/b", "../x", "a.b", "src-base", "src-head", "", "a b"]) {
      assert.throws(() => readPlaces(list({ places: [{ name, place: "/x", args: [] }] })), /name/, name);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the command, in a clone of this repository with a docs commit and then a tools commit on top: the same commit twice refused; a docs change builds and compares (IDENTICAL, exit 0); a place not there NOT BUILT", async () => {
  const root = mkdtempSync(join(tmpdir(), "worldkit-compare-builds-"));
  // compare-builds is heavy: it runs only under a lock, here this test's own (light: one made-up place).
  const own = await ownLock(root);
  try {
    const repo = join(root, "repo");
    execFileSync("git", ["clone", "-q", "--no-hardlinks", ROOT, repo]);
    const git = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, encoding: "utf8" });
    git("checkout", "-q", "--detach", execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim());
    // The tool as it is in this working tree (it may not be committed yet), untracked in the clone.
    for (const f of ["tools/compare-builds.mjs", "tools/machine-lock.mjs", "tools/world-assets.mjs"]) writeFileSync(join(repo, f), readFileSync(join(ROOT, f)));
    writeFileSync(join(repo, "docs/MADE-UP.md"), "a docs change\n");
    git("add", "docs/MADE-UP.md");
    git("commit", "-q", "-m", "docs");
    execFileSync(process.execPath, ["--input-type=module", "-e", `const w = await import(${JSON.stringify(join(ROOT, "tests/fixtures/world-place.mjs"))}); w.writeWorldPlace(${JSON.stringify(join(root, "src"))}, { buildingParts: true });`]);
    const places = join(root, "places.json");
    writeFileSync(places, JSON.stringify({ places: [{ name: "parts", place: join(root, "src/place.json"), args: ["--grade"] }] }));
    // Each side is given the assets its commit pins, so this test needs the worldkit-assets checkout too.
    const run = (base, head, out) => spawnSync(process.execPath, ["tools/compare-builds.mjs", `--base=${base}`, `--head=${head}`, `--places=${places}`, `--out=${join(root, out)}`], { cwd: repo, encoding: "utf8", timeout: 300000, env: ownEnv({ ...own.env, WK_ASSETS: process.env.WK_ASSETS ?? "" }) });
    const self = run("HEAD", "HEAD", "o0");
    assert.equal(self.status, 2, self.stdout + self.stderr);
    assert.match(self.stderr, /the same commit/);
    const r = run("HEAD~1", "HEAD", "o1");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^SAME     parts: \d+ files$/m);
    assert.match(r.stdout, /^IDENTICAL: 1 places, \d+ files compared/m);
    writeFileSync(places, JSON.stringify({ places: [{ name: "gone", place: join(root, "no/place.json"), args: [] }] }));
    const g = run("HEAD~1", "HEAD", "o2");
    assert.equal(g.status, 1, g.stdout + g.stderr);
    assert.match(g.stdout, /^NOT BUILT gone \(base\): /m);
    assert.match(g.stdout, /^NOT IDENTICAL: /m);
  } finally {
    own.release();
    rmSync(root, { recursive: true, force: true });
  }
});
