// tools/main-build.mjs, the always-built main (the owner, 2026-12-09): the
// joined build of origin/main of the harness and the places, kept in a store
// keyed by its inputs. Made-up harness and places repositories (each a clone
// of an "upstream" one, so origin/main moves when upstream commits), a
// made-up data folder and a fake build-slice.mjs in the made-up harness
// that writes a few files and exits as FAKE_BUILD says. The command run is
// the plain build (no machine lock: the tests must not wait on this
// machine's load); the lock's command line is checked on its own.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempDisposableSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { blockIn, BUILD_ARGS, buildingCode, HEAP, dataDigest, dataFiles, inputKey, landKey, keepNewest, lockedBuild, lookup, mainBuild, readStore, toolchainNow } from "../tools/main-build.mjs";
import { squarePath } from "../pipeline/lib/quad-grid.mjs";
import { readGenerated, writeDerivedFiles } from "../pipeline/lib/world-tree.mjs";
import { pinOf } from "../tools/world-assets.mjs";
import { ownEnv } from "./own-env.mjs";

const ROOT = new URL("../", import.meta.url).pathname;
const KEY = /^[0-9a-f]{64}$/;

// The fake build: <place.json> <out> [flags]. FAKE_BUILD: ok (exit 0),
// fails-checks (its files, exit 1 with the build's verdict as its last
// line), crash (one file, exit 3), nothing (no file, exit 0), sleep (waits
// until the file FAKE_BUILD_GO is there, then ok), change-data (writes
// FAKE_BUILD_DATA, a data file, then ok). Each run appends its arguments
// to FAKE_BUILD_RUNS.
const FAKE_BUILD = `
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const [place, out, ...flags] = process.argv.slice(2);
appendFileSync(process.env.FAKE_BUILD_RUNS, JSON.stringify({ place, out, flags }) + "\\n");
const how = process.env.FAKE_BUILD ?? "ok";
if (how === "pin" && process.env.WK_WORLD_ROOT !== dirname(dirname(place))) process.exit(3);
if (how === "pin") {
  mkdirSync(join(out,"assets"),{recursive:true});
  writeFileSync(join(out,"assets","materials.json"),"demo");
}
if (how === "nothing") process.exit(0);
// Asleep at most 60 s, and never once the test's folder is gone: a failed test leaves no build behind.
if (how === "sleep") for (let i = 0; !existsSync(process.env.FAKE_BUILD_GO); i++) {
  if (i > 1200 || !existsSync(dirname(process.env.FAKE_BUILD_GO))) process.exit(9);
  await new Promise((r) => setTimeout(r, 50));
}
if (how === "change-data") writeFileSync(process.env.FAKE_BUILD_DATA, "changed while building");
mkdirSync(join(out, "tiles"), { recursive: true });
writeFileSync(join(out, "tiles", "tileset.json"), "{}");
if (how === "crash") { console.error("RangeError: made-up crash"); process.exit(3); }
writeFileSync(join(out, "stats.json"), JSON.stringify({ seconds: { all: Math.random() } }));
if (how === "fails-checks") { console.log("the build fails: 2 reasons (above)"); process.exit(1); }
console.log("built");
`;

const TOOLS = { node: "v0.0.0-made-up", osmium: "osmium version 0.0.0-made-up" };

/** A made-up world: upstream and clone repositories for the harness and the
 * places, a data folder, a store, and helpers to move main, run and look up. */
function world(placesFiles = {}) {
  const root = mkdtempSync(join(tmpdir(), "worldkit-main-build-"));
  // No maintenance: a commit starts it in the background, where it packs the files the next clone is copying.
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "maintenance.auto=false", ...a], { cwd, encoding: "utf8" }).trim();
  const repo = (name, files) => {
    const up = join(root, `${name}-up`);
    mkdirSync(up);
    git(up, "init", "-q");
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(join(up, rel, ".."), { recursive: true });
      writeFileSync(join(up, rel), body);
    }
    git(up, "add", "-A");
    git(up, "commit", "-q", "-m", "first");
    git(root, "clone", "-q", up, join(root, name));
    return up;
  };
  const harnessUp = repo("harness", {
    "package.json": JSON.stringify({ name: "made-up", private: true, type: "module" }),
    "package-lock.json": JSON.stringify({ name: "made-up", lockfileVersion: 3, requires: true, packages: { "": { name: "made-up" } } }),
    "pipeline/build-slice.mjs": FAKE_BUILD,
    "assets.lock.json": JSON.stringify({ commit: "a".repeat(40), files: {} }),
  });
  const placesUp = repo("places", { "made-up-place/place.json": JSON.stringify({ id: "made-up-place", osm: "data/map.osm.pbf", origin: { lon: -30, lat: 40 }, world: "world" }), "README.md": "made-up", ...placesFiles });
  const data = join(root, "data");
  mkdirSync(join(data, "cloud", "tiles"), { recursive: true });
  writeFileSync(join(data, "map.osm.pbf"), "made-up map");
  writeFileSync(join(data, "terrain.tif"), "made-up terrain");
  writeFileSync(join(data, "cloud", "tiles", "0-0-0.laz"), "made-up points");
  const store = join(root, "store");
  const runs = join(root, "runs.log");
  const go = join(root, "go");
  const commit = (up, rel, body) => {
    writeFileSync(join(up, rel), body);
    git(up, "add", "-A");
    git(up, "commit", "-q", "-m", `change ${rel}`);
    return git(up, "rev-parse", "HEAD");
  };
  const where = { harness: join(root, "harness"), places: join(root, "places"), place: "made-up-place", data, store };
  const lines = [];
  const run = (how = "ok", extra = {}) => {
    lines.length = 0;
    return mainBuild({
      ...where,
      toolchain: TOOLS,
      env: ownEnv({ FAKE_BUILD: how, FAKE_BUILD_RUNS: runs, FAKE_BUILD_GO: go, FAKE_BUILD_DATA: join(data, "cloud", "tiles", "0-0-0.laz") }),
      command: (src, placeJson, out, flags) => [process.execPath, join(src, "pipeline/build-slice.mjs"), placeJson, out, ...flags],
      say: (l) => lines.push(l),
      ...extra,
    });
  };
  const find = (extra = {}) => lookup({ ...where, toolchain: TOOLS, ...extra });
  const builds = () => (existsSync(runs) ? readFileSync(runs, "utf8").trim().split("\n").filter(Boolean).length : 0);
  /** Waits until the fake build has started `n` builds in all. */
  const started = async (n) => {
    for (let i = 0; i < 400 && builds() < n; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(builds(), n, "the fake build started");
  };
  return { root, harnessUp, placesUp, data, store, go, commit, run, find, lines, builds, started, done: () => rmSync(root, { recursive: true, force: true }) };
}

const record = (dir) => JSON.parse(readFileSync(join(dir, "complete.json"), "utf8"));

test("the key: the same inputs give the same key; each input changed gives another", () => {
  const base = { harness: "a".repeat(40), place: "p", shared: "b", look: "h", onLand: {}, data: { files: 1, sha256: "c" }, toolchain: TOOLS, flags: ["--grade"] };
  const k = inputKey(base);
  assert.match(k, KEY);
  assert.equal(inputKey({ ...base }), k);
  for (const changed of [{ harness: "d".repeat(40) }, { shared: "e" }, { look: "e" }, { onLand: { w1: { cells: ["16/1/1"], sha256: "f" } } }, { place: "q" }, { data: { files: 1, sha256: "f" } }, { toolchain: { ...TOOLS, node: "v1" } }, { toolchain: { ...TOOLS, osmium: "osmium version 9" } }, { flags: [] }, { flags: ["--grade=0.02"] }]) {
    assert.notEqual(inputKey({ ...base, ...changed }), k, JSON.stringify(changed));
  }
});

test("the land's key: what stands on it and how that looks leave it, every other input changes it", (t) => {
  const w = world();
  t.after(w.done);
  const key = (changes) => landKey({ harness: "HEAD", place: "p", shared: "b", look: "h", onLand: {}, data: { sha256: "c" }, toolchain: TOOLS, flags: [], ...changes }, w.harnessUp);
  const base = key();
  for (const same of [{ look: "e" }, { onLand: { w1: { cells: [], sha256: "f" } } }]) assert.equal(key(same), base);
  for (const other of [{ shared: "e" }, { place: "q" }, { data: { sha256: "f" } }, { toolchain: { node: "v1" } }, { flags: ["--grade"] }]) assert.notEqual(key(other), base);
  w.commit(w.harnessUp, "AGENTS.md", "new instructions");
  assert.equal(key(), base);
  mkdirSync(join(w.harnessUp, "pipeline/kit"), { recursive: true });
  w.commit(w.harnessUp, "pipeline/kit/palette.json", "{}");
  assert.equal(key(), base, "the buildings' colors");
  w.commit(w.harnessUp, "pipeline/fit.py", "# new solver");
  assert.notEqual(key(), base);
});

test("the land's key leaves out the code that only the buildings read, and no other", (t) => {
  const w = world();
  t.after(w.done);
  const key = () => landKey({ harness: "HEAD", place: "p", shared: "b", look: "h", onLand: {}, data: { sha256: "c" }, toolchain: TOOLS, flags: [] }, w.harnessUp);
  const code = {
    "build-world.mjs": 'import { land } from "./build-land.mjs";\nimport { look } from "./lib/look.mjs";\n',
    "build-land.mjs": 'import {\n  both,\n} from "./lib/both.mjs";\nnew Worker(new URL("./worker.mjs", import.meta.url));\n',
    "lib/look.mjs": 'import { both } from "./both.mjs";\nimport "./color.mjs";\nimport "./steps.mjs";\n',
    "walls/fit.mjs": 'await import(process.env.R + "/pipeline/lib/steps.mjs");\n', // As Python starts it.
    ...Object.fromEntries(["lib/both.mjs", "lib/color.mjs", "lib/steps.mjs", "lib/saved-land.mjs", "worker.mjs", "derive.mjs"].map((name) => [name, ""])),
  };
  for (const folder of ["lib", "walls"]) mkdirSync(join(w.harnessUp, "pipeline", folder));
  for (const [name, body] of Object.entries(code)) w.commit(w.harnessUp, `pipeline/${name}`, body);
  let before = key();
  const counts = Object.keys(code).filter((name) => {
    w.commit(w.harnessUp, `pipeline/${name}`, `${code[name]}// changed\n`);
    const was = before;
    before = key();
    return before !== was;
  });
  assert.deepEqual(counts, Object.keys(code).filter((name) => name !== "lib/look.mjs" && name !== "lib/color.mjs"));
});

test("in this repository the guessed looks are the buildings' own code, and the ground's steps and workers are not", () => {
  const own = buildingCode("HEAD");
  assert.ok(own.has("pipeline/lib/inferred-look.mjs") && own.has("pipeline/steps/shape-buildings.mjs"));
  for (const land of ["build-world", "build-land", "tile-worker", "solve-place", "lib/saved-land", "lib/tile-meshes", "steps/read-site", "steps/grade-ground"]) {
    assert.ok(existsSync(new URL(`../pipeline/${land}.mjs`, import.meta.url)), land);
    assert.ok(!own.has(`pipeline/${land}.mjs`), land);
  }
});

test("a block (--block): passed to the build, in the key and the record; the lookup needs the same", async () => {
  const w = world();
  try {
    const whole = await w.run("ok");
    const built = await w.run("ok", { block: "14/6/2" });
    assert.equal(built.state, "built");
    assert.notEqual(built.key, whole.key);
    assert.deepEqual(record(built.dir).flags, [...BUILD_ARGS, "--block=14/6/2"]);
    assert.match(w.find({ block: "14/6/2" }), new RegExp(`^${join(built.dir, "out")}\\t`));
    assert.throws(() => w.find({ block: "14/6/3" }), /never built/);
  } finally {
    w.done();
  }
});

// A made-up tree or hydrant list as its derive step writes it.
function cellList(kind, square, entries, survey = "made up") {
  using dir = mkdtempDisposableSync(join(tmpdir(), "list-"));
  writeDerivedFiles(kind, dir.path, [{ square, survey, [kind]: entries }], { placeSquares: new Set() });
  return readFileSync(join(dir.path, squarePath(square), `${kind}.json`), "utf8");
}
const treeList = (...list) => cellList("trees", ...list);

test("an edit to a building or a tree asks for the blocks that hold it to be built again, no others: each is given those in its cells and those round it", async () => {
  // Blocks side by side, [13653, 11833] and the next but one; buildings by the cells they stand in.
  const [near, far] = ["14/13653/11833", "14/13655/11833"];
  const cell = (dx) => `16/${4 * 13653 + dx}/${4 * 11833 + 1}`;
  const folder = (square, key) => `made-up-place/world/${square}/buildings/${key}`;
  const [inNear, inRing, spanning, inFar] = [folder(cell(1), "w1"), folder(cell(4), "w2"), folder(`15/${2 * 13653 + 1}/${2 * 11833}`, "w3"), folder(cell(9), "w4")];
  const coverage = JSON.stringify([cell(2), cell(3)]);
  const trees = (square) => `made-up-place/world/selections/made-up-place/${square}/trees.json`;
  const hydrants = trees(cell(6)).replace("trees.json", "hydrants.json");
  const w = world({ ...Object.fromEntries([inNear, inRing, spanning, inFar].map((f) => [`${f}/look.json`, "{}"])), [`${spanning}/coverage.json`]: coverage, [trees(cell(5))]: treeList(cell(5), ["oak"]), [trees(cell(6))]: treeList(cell(6), ["elm"]), [hydrants]: cellList("hydrants", cell(6), ["pillar"]), "made-up-place/world/wall-purposes.json": "{}" });
  try {
    const both = async () => [await w.run("ok", { block: near }), await w.run("ok", { block: far })];
    const first = await both();
    assert.deepEqual(first.map((r) => r.state), ["built", "built"]);
    const given = (r) => [inNear, inRing, spanning, inFar].filter((f) => existsSync(join(r.dir, "places", f, "look.json")));
    assert.deepEqual(first.map(given), [[inNear, inRing, spanning], [inFar]]);
    w.commit(w.placesUp, `${inFar}/look.json`, '{"made":"up"}');
    assert.deepEqual((await both()).map((r) => r.state), ["reused", "built"]);
    w.commit(w.placesUp, `${spanning}/look.json`, '{"made":"up"}');
    assert.deepEqual((await both()).map((r) => r.state), ["built", "reused"]);
    // A tree on its cell's border may be drawn in the next one, so the lists just past the ring count too.
    w.commit(w.placesUp, trees(cell(6)), treeList(cell(6), ["fir"]));
    const planted = await both();
    assert.deepEqual(planted.map((r) => r.state), ["reused", "built"]);
    // Of the other lists a block gets all but what they list: that they are there, and of which survey.
    const lists = (r) => [cell(5), cell(6)].map((c) => readGenerated(join(r.dir, "places", trees(c)))).map((l) => [l.survey, l.trees]);
    assert.deepEqual(planted.map(lists), [[["made up", ["oak"]], ["made up", []]], [["made up", []], ["made up", ["fir"]]]]);
    assert.deepEqual(planted.map((r) => readGenerated(join(r.dir, "places", hydrants)).hydrants), [[], ["pillar"]]);
    w.commit(w.placesUp, trees(cell(6)), treeList(cell(6), ["fir"], "another"));
    assert.deepEqual((await both()).map((r) => r.state), ["built", "built"]);
    // Everything else is every block's.
    const places = w.commit(w.placesUp, "made-up-place/world/wall-purposes.json", '{"made":"up"}');
    const last = await both();
    assert.deepEqual(last.map((r) => r.state), ["built", "built"]);
    const asked = { harness: record(last[0].dir).harness, repo: join(w.root, "places"), places, place: "made-up-place" };
    assert.equal(blockIn(w.store, { ...asked, block: near }), last[0].dir);
    assert.equal(blockIn(w.store, { ...asked, harness: "f".repeat(40), block: near }), undefined);
  } finally {
    w.done();
  }
});

test("a start cell (--start): passed to the build after the recipe's flags, in the key and the record; the lookup needs the same", async () => {
  const w = world();
  try {
    const plain = await w.run();
    assert.equal(plain.state, "built", w.lines.join("\n"));
    const started = await w.run("ok", { start: "MADEUP23+" });
    assert.equal(started.state, "built", w.lines.join("\n"));
    assert.notEqual(started.key, plain.key, "another build, not the one without a start cell");
    const flags = [...BUILD_ARGS, "--start=MADEUP23+"];
    const last = readFileSync(join(w.root, "runs.log"), "utf8").trim().split("\n").pop();
    assert.deepEqual(JSON.parse(last).flags, flags, "the build was given the start cell");
    assert.deepEqual(record(started.dir).flags, flags);
    assert.match(w.find({ start: "MADEUP23+" }), new RegExp(`^${join(started.dir, "out")}\\t`));
    assert.match(w.find(), new RegExp(`^${join(plain.dir, "out")}\\t`));
    assert.throws(() => w.find({ start: "MADEUP99+" }), /never built/);
  } finally {
    w.done();
  }
});

test("the toolchain: node's version and osmium's first line", () => {
  const t = toolchainNow();
  assert.equal(t.node, process.version);
  assert.match(t.osmium, /^osmium version \d/);
});

test("the data's digest: every file's bytes, nested ones too; refused when missing or empty", () => {
  const w = world(), digest = () => dataDigest(dataFiles(w.data));
  try {
    const d0 = digest();
    // Written out: another way to take it gives every build another key and leaves its saved land behind.
    assert.deepEqual(d0, { files: 3, sha256: "fecececf51f80ca582a8dbdf8a115fe7412c57ce81c28f71ef01c6fab8b3e3ab" });
    writeFileSync(join(w.data, "terrain.tif"), "made-up terraiN");
    const d1 = digest();
    assert.notEqual(d1.sha256, d0.sha256, "a file's bytes, same size");
    writeFileSync(join(w.data, "cloud", "tiles", "0-0-0.laz"), "made-up pointS");
    const d2 = digest();
    assert.notEqual(d2.sha256, d1.sha256, "a nested file's bytes, same size");
    writeFileSync(join(w.data, "cloud", "tiles", "0-0-1.laz"), "more points");
    const d3 = digest();
    assert.equal(d3.files, 4);
    assert.notEqual(d3.sha256, d2.sha256, "a nested file added");
    assert.throws(() => dataFiles(join(w.root, "no-such")), /no-such.*not there/);
    mkdirSync(join(w.root, "empty"));
    assert.throws(() => dataFiles(join(w.root, "empty")), /empty.*no file/);
  } finally {
    w.done();
  }
});

test("data read once is read again only where it was touched, whatever its size and date say", () => {
  const w = world();
  try {
    const tile = join(w.data, "cloud", "tiles", "0-0-0.laz");
    utimesSync(tile, 1e9, 1e9); // whole seconds: a date that can be put back exactly
    const first = dataFiles(w.data);
    // The digest a file is given when it is not read tells the two apart.
    const again = () => [...dataFiles(w.data, (name, stamp) => (first.get(name)?.stamp === stamp ? "not read" : undefined))].filter(([, f]) => f.sha !== "not read").map(([name, f]) => [name, f.sha]);
    assert.deepEqual(again(), []);
    writeFileSync(tile, "made-up pointS");
    utimesSync(tile, 1e9, 1e9);
    assert.deepEqual(again(), [["cloud/tiles/0-0-0.laz", createHash("sha256").update("made-up pointS").digest("hex")]]);
    writeFileSync(join(w.data, "more.laz"), "more");
    assert.deepEqual(again().map(([name]) => name), ["cloud/tiles/0-0-0.laz", "more.laz"]);
  } finally {
    w.done();
  }
});

test("pinned data: the key is that of its bytes, and data changed during the build is seen", async (t) => {
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const bytes = { "map.osm.pbf": "made-up map", "terrain.tif": "made-up terrain" };
  const files = Object.fromEntries(Object.entries(bytes).map(([name, text]) => [name, sha(text)]));
  const w = world({
    "made-up-place/place.json": JSON.stringify({ id: "made-up-place", osm: "data/map.osm.pbf", terrain: "data/terrain.tif", origin: { lon: -30, lat: 40 }, world: "world" }),
    "made-up-place/sources.json": "{}",
    "made-up-place/downloads.lock.json": JSON.stringify({ sources: sha("{}"), files }),
  });
  try {
    const cache = join(w.root, "cache");
    t.mock.property(process, "env", { ...process.env, WK_CACHE_ROOT: cache, WK_CACHE_REMOTE: "" });
    mkdirSync(join(cache, "objects"), { recursive: true });
    for (const text of Object.values(bytes)) writeFileSync(join(cache, "objects", sha(text)), text);
    const built = await w.run();
    assert.equal(built.state, "built", w.lines.join("\n"));
    rmSync(join(w.data, "cloud"), { recursive: true }); // what is left there are the same two files
    assert.deepEqual(record(built.dir).data, dataDigest(dataFiles(w.data)));
    w.commit(w.placesUp, "README.md", "another commit");
    w.commit(w.harnessUp, "README.md", "another build");
    const env = ownEnv({ FAKE_BUILD: "change-data", FAKE_BUILD_RUNS: join(w.root, "runs.log"), FAKE_BUILD_DATA: join(cache, "objects", files["terrain.tif"]) });
    assert.match((await w.run("change-data", { env })).why, /data.*changed during the build/);
  } finally {
    w.done();
  }
});

test("built once, then reused: a second run with the same inputs builds nothing; the lookup names it", async () => {
  const w = world();
  try {
    const first = await w.run();
    assert.equal(first.state, "built", w.lines.join("\n"));
    assert.equal(first.dir, join(w.store, first.key), "the folder named by the whole key");
    assert.equal(w.builds(), 1);
    const c = record(first.dir);
    assert.equal(c.key, first.key);
    assert.equal(c.verdict, "");
    assert.ok(c.bytes > 0, "its size on disk");
    assert.deepEqual(c.toolchain, TOOLS);
    assert.deepEqual(JSON.parse(readFileSync(join(w.root, "runs.log"), "utf8").trim()).flags, BUILD_ARGS);
    assert.ok(!existsSync(join(first.dir, "run.json")), "the claim released after the rename");
    const second = await w.run();
    assert.equal(second.state, "reused", w.lines.join("\n"));
    assert.equal(second.dir, first.dir);
    assert.equal(w.builds(), 1, "nothing built again");
    assert.match(w.lines.join("\n"), /REUSED/);
    assert.match(w.find(), new RegExp(`^${join(first.dir, "out")}\\t${first.key}\\t`));
  } finally {
    w.done();
  }
});

test("each input moved builds anew: harness main, places main, the data, the toolchain", async () => {
  const w = world();
  try {
    const keys = new Set([(await w.run()).key]);
    const sha = w.commit(w.harnessUp, "pipeline/other.mjs", "// changed");
    const h = await w.run();
    assert.equal(h.state, "built", w.lines.join("\n"));
    assert.equal(record(h.dir).harness, sha, "origin/main fetched");
    keys.add(h.key);
    w.commit(w.placesUp, "README.md", "changed");
    assert.equal((await w.run()).state, "reused", "a file outside the place is given to no build");
    const docs = w.commit(w.placesUp, "made-up-place/notes.md", "changed");
    const updated = await w.run();
    assert.equal(updated.state, "built", w.lines.join("\n"));
    assert.equal(record(updated.dir).places, docs);
    assert.equal(record(updated.dir).harness, sha);
    assert.equal(record(updated.dir).key, updated.key);
    assert.deepEqual(readFileSync(join(updated.dir, "out/tiles/tileset.json")), readFileSync(join(h.dir, "out/tiles/tileset.json")));
    keys.add(updated.key);
    writeFileSync(join(w.data, "map.osm.pbf"), "made-up maP");
    keys.add((await w.run()).key);
    keys.add((await w.run("ok", { toolchain: { ...TOOLS, osmium: "osmium version 9" } })).key);
    assert.equal(keys.size, 5);
    assert.equal(w.builds(), 5);
  } finally {
    w.done();
  }
});

test("a build failing its own checks (exit 1, its verdict, files written) is complete, its verdict recorded", async () => {
  const w = world();
  try {
    const r = await w.run("fails-checks");
    assert.equal(r.state, "built", w.lines.join("\n"));
    assert.equal(record(r.dir).verdict, "the build fails: 2 reasons (above)");
    assert.equal((await w.run("fails-checks")).state, "reused");
    assert.match(w.find(), /verdict="the build fails: 2 reasons/);
  } finally {
    w.done();
  }
});

test("a build that crashed or wrote nothing is never complete, the lookup says why, and it is built again", async () => {
  const w = world();
  try {
    const crash = await w.run("crash");
    assert.equal(crash.state, "failed");
    assert.match(crash.why, /exit 3.*RangeError: made-up crash/);
    assert.ok(!existsSync(join(w.store, crash.key)), "no complete build of the key");
    assert.match(w.lines.join("\n"), /NOT COMPLETE.*exit 3/);
    assert.throws(() => w.find(), /NOT COMPLETE.*exit 3.*RangeError/);
    const nothing = await w.run("nothing");
    assert.equal(nothing.state, "failed");
    assert.match(nothing.why, /no files/);
    assert.throws(() => w.find(), /NOT COMPLETE.*no files/, "the newest failure");
    assert.equal((await w.run()).state, "built", "built again, not reused");
    assert.equal(w.builds(), 3);
    assert.ok(w.find());
  } finally {
    w.done();
  }
});

test("a run that died is not reused: the lookup says so, the next run builds again", async () => {
  const w = world();
  try {
    const r = await w.run("crash");
    // As if the run had died mid-build: no failed.json, a claim whose process runs no more (its pid now another process).
    rmSync(join(r.dir, "failed.json"));
    writeFileSync(join(r.dir, "run.json"), JSON.stringify({ procs: [{ pid: process.pid, start: "a start long gone" }] }));
    assert.throws(() => w.find(), /NOT COMPLETE.*died/);
    const again = await w.run();
    assert.equal(again.state, "built", w.lines.join("\n"));
    assert.equal(again.key, r.key);
    assert.equal(w.builds(), 2);
  } finally {
    w.done();
  }
});

test("a build in progress (its fake build asleep): another run builds nothing, the lookup refuses; then it completes", async () => {
  const w = world();
  try {
    const first = w.run("sleep");
    await w.started(1);
    const lines = [];
    const second = await mainBuild({ harness: join(w.root, "harness"), places: join(w.root, "places"), place: "made-up-place", data: w.data, store: w.store, toolchain: TOOLS, say: (l) => lines.push(l), command: () => assert.fail("built while another run builds") });
    assert.equal(second.state, "in-progress", lines.join("\n"));
    assert.throws(() => w.find(), /IN PROGRESS/);
    writeFileSync(w.go, "");
    const r = await first;
    assert.equal(r.state, "built", w.lines.join("\n"));
    assert.equal(w.builds(), 1);
    assert.ok(w.find());
  } finally {
    w.done();
  }
});

test("a run that loses the rename (the key completed meanwhile) discards its copy", async () => {
  const w = world();
  try {
    const first = w.run("sleep");
    await w.started(1);
    const runDir = readdirSync(w.store).find((n) => n.includes("."));
    const key = runDir.split(".")[0];
    // Another run completed the key meanwhile.
    mkdirSync(join(w.store, key, "out"), { recursive: true });
    writeFileSync(join(w.store, key, "out", "made-up"), "theirs");
    writeFileSync(join(w.store, key, "complete.json"), JSON.stringify({ key, started: new Date().toISOString(), verdict: "", harness: "h", places: "p" }));
    writeFileSync(w.go, "");
    const r = await first;
    assert.equal(r.state, "discarded", w.lines.join("\n"));
    assert.ok(!existsSync(join(w.store, runDir)), "its copy gone");
    assert.equal(readFileSync(join(w.store, key, "out", "made-up"), "utf8"), "theirs", "the winner's kept");
  } finally {
    w.done();
  }
});

test("the data changed during the build: not complete, saying so", async () => {
  const w = world();
  try {
    const r = await w.run("change-data");
    assert.equal(r.state, "failed", w.lines.join("\n"));
    assert.match(r.why, /data.*changed during the build/);
    assert.throws(() => w.find(), /never built|NOT COMPLETE/);
  } finally {
    w.done();
  }
});

test("places main holding the place's data folder itself is not built, saying why", async () => {
  const w = world({ "made-up-place/data/stray.txt": "made-up" });
  try {
    const r = await w.run();
    assert.equal(r.state, "failed");
    assert.match(r.why, /holds made-up-place\/data itself/);
    assert.equal(w.builds(), 0);
  } finally {
    w.done();
  }
});

test("keep-N: only the newest N complete builds stay, with their sizes; failed and dead runs go, never a live one", async () => {
  const w = world();
  try {
    const failed = await w.run("crash");
    const keys = [];
    for (let i = 0; i < 4; i++) {
      w.commit(w.harnessUp, "pipeline/other.mjs", `// change ${i}`);
      keys.push((await w.run("ok", { keep: 3 })).key);
    }
    assert.ok(!existsSync(failed.dir), "the failed run removed");
    const kept = readStore(w.store).filter((e) => e.state === "complete").map((e) => e.key);
    assert.deepEqual(kept.sort(), keys.slice(1).sort(), "the oldest removed");
    assert.match(w.lines.join("\n"), new RegExp(`REMOVED ${keys[0]}`));
    assert.match(w.lines.join("\n"), /KEPT .* MB/);
    assert.ok(readdirSync(w.store).every((n) => !n.startsWith(keys[0])), "nothing of it left");
    assert.ok(existsSync(join(w.data, "map.osm.pbf")) && existsSync(join(w.data, "cloud", "tiles", "0-0-0.laz")), "the data folder, linked from each build, untouched");
    // A run in progress on another key: kept.
    const live = join(w.store, `${"0".repeat(64)}.${process.pid}`);
    mkdirSync(live);
    const start = execFileSync("ps", ["-o", "lstart=", "-p", String(process.pid)], { encoding: "utf8" }).trim();
    writeFileSync(join(live, "run.json"), JSON.stringify({ procs: [{ pid: process.pid, start }] }));
    writeFileSync(join(live, "inputs.json"), JSON.stringify({ key: "0".repeat(64), started: "2000-01-01T00:00:00.000Z" }));
    assert.equal(keepNewest(w.store, 3).length, 0, "nothing more to remove");
    assert.ok(existsSync(live));
  } finally {
    w.done();
  }
});

test("the claim is held through the rename: at the rename the run is still in progress", async () => {
  const w = world();
  try {
    const seen = [];
    const r = await w.run("ok", {
      say: (l) => {
        w.lines.push(l);
        const m = l.match(/^RENAMING (\S+) to /);
        if (m) seen.push({ claim: existsSync(join(m[1], "run.json")), state: readStore(w.store).find((e) => e.dir === m[1])?.state });
      },
    });
    assert.equal(r.state, "built", w.lines.join("\n"));
    assert.deepEqual(seen, [{ claim: true, state: "building" }], "said once, the claim live");
    assert.ok(!existsSync(join(r.dir, "run.json")), "released after it");
  } finally {
    w.done();
  }
});

test("keep-N renames a complete build out of its key before deleting it: a delete stopped partway leaves no <key>/", async () => {
  const w = world();
  try {
    const old = await w.run();
    w.commit(w.harnessUp, "pipeline/other.mjs", "// changed");
    const kept = await w.run();
    const stuck = join(old.dir, "out", "tiles");
    chmodSync(stuck, 0o555);
    try {
      assert.throws(() => keepNewest(w.store, 1), /EACCES|ENOTEMPTY|permission/i, "the delete stopped, loudly");
      assert.ok(!existsSync(old.dir), "no <key>/ left of it");
      const e = readStore(w.store).filter((x) => x.key === old.key);
      assert.deepEqual(e.map((x) => x.state), ["unfinished"], "what is left reads as a run that did not finish");
      assert.match(w.find(), new RegExp(`^${join(kept.dir, "out")}\\t`), "the store still read, main's build named");
    } finally {
      for (const n of readdirSync(w.store)) if (existsSync(join(w.store, n, "out", "tiles"))) chmodSync(join(w.store, n, "out", "tiles"), 0o755);
    }
    keepNewest(w.store, 1);
    assert.deepEqual(readStore(w.store).map((x) => x.key), [kept.key], "removed on the next pass");
  } finally {
    w.done();
  }
});

test("the lookup: never the build of another main; --for with --places-sha names a branch's base build, else refuses", async () => {
  const w = world();
  try {
    assert.throws(() => w.find(), /never built/);
    const old = await w.run();
    const oldSha = record(old.dir).harness;
    const oldPlaces = record(old.dir).places;
    w.commit(w.harnessUp, "pipeline/other.mjs", "// changed");
    assert.throws(() => w.find(), /never built/, "main moved, not built: no fallback to the older build");
    assert.throws(() => w.find({ forHarness: oldSha }), /--for needs --places-sha/, "the places commit never guessed");
    assert.match(w.find({ forHarness: oldSha.slice(0, 10), placesSha: oldPlaces }), new RegExp(`^${join(old.dir, "out")}\\t`));
    assert.throws(() => w.find({ forHarness: oldSha, placesSha: "f".repeat(40) }), /never built|not a commit/);
    const newSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: w.harnessUp, encoding: "utf8" }).trim();
    execFileSync("git", ["fetch", "-q", "origin"], { cwd: join(w.root, "harness") });
    assert.throws(() => w.find({ forHarness: newSha, placesSha: oldPlaces }), /never built/);
    assert.throws(() => w.find({ forHarness: "no-such-commit", placesSha: oldPlaces }), /not a commit/);
    writeFileSync(join(w.data, "map.osm.pbf"), "made-up maP");
    assert.throws(() => w.find({ forHarness: oldSha, placesSha: oldPlaces }), /never built/, "the data changed since: that build no longer matches");
  } finally {
    w.done();
  }
});

test("a build past its budget: the lock's alarm is said by the run as well as kept in its error log", async () => {
  const w = world();
  try {
    const script = `console.error("OVER BUDGET: made up"); console.error("another line"); await import(process.argv[1]);`;
    const r = await w.run("ok", { command: (src, placeJson, out, flags) => [process.execPath, "--input-type=module", "-e", script, join(src, "pipeline/build-slice.mjs"), placeJson, out, ...flags] });
    assert.equal(r.state, "built", w.lines.join("\n"));
    assert.deepEqual(w.lines.filter((l) => /OVER BUDGET|another line/.test(l) && !l.startsWith("building")), ["OVER BUDGET: made up"]);
    assert.match(readFileSync(join(r.dir, "build.err.log"), "utf8"), /^OVER BUDGET: made up\nanother line\n/);
  } finally {
    w.done();
  }
});

test("the CLI refuses a wrong command", () => {
  for (const [args, why] of [[[], /no --store/], [["--store=/x"], /no --places/], [["--store=/x", "--places-sha=abc"], /--places-sha only with --for/], [["--store=/x", "--places=/p", "--place=q", "--data=/d"], /--budget-min/], [["--store=/x", "--places=/p", "--place=q", "--data=/d", "--for=abc"], /--for needs --places-sha/], [["--bogus"], /unknown/], [["--start="], /unknown or empty/]]) {
    const r = spawnSync(process.execPath, [join(ROOT, "tools/main-build.mjs"), ...args], { encoding: "utf8", env: ownEnv() });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, why);
  }
});

test("a stopped run leaves its checkpoints, and a complete one its land, to runs that differ only in what stands on it", async () => {
  const hero = "made-up-place/world/16/54614/47331/buildings/w200/building.json";
  const trees = "made-up-place/world/selections/made-up-place/16/54614/47331/trees.json";
  const w = world({ [hero]: "{}", [trees]: treeList("16/54614/47331", []) });
  try {
    // Saves one step, then stops the first time; the next run lists what it was given.
    const script = `
      import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
      const dir = process.env.WK_CHECKPOINTS;
      const given = existsSync(dir) ? readdirSync(dir) : [];
      appendFileSync(${JSON.stringify(join(w.root, "given.log"))}, JSON.stringify(given) + "\\n");
      if (!given.includes("land")) mkdirSync(dir + "/tiles", { recursive: true });
      if (process.env.FAKE_BUILD === "stop") { mkdirSync(dir + "/.tiles-cut"); process.exit(3); }
      if (process.env.FAKE_BUILD === "ok") mkdirSync(dir + "/land", { recursive: true });
      if (process.env.FAKE_BUILD === "change-data") writeFileSync(process.env.FAKE_BUILD_DATA, "changed while building");
      mkdirSync(process.argv.at(-1), { recursive: true });
      writeFileSync(process.argv.at(-1) + "/world.json", "{}");
      console.log("Wrote 1 tiles for 1 grid cells");
    `.replaceAll("\\\\n", "\\n");
    const command = (_src, _place, out) => [process.execPath, "--input-type=module", "-e", script, out];
    const given = () => readFileSync(join(w.root, "given.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const lands = () => readdirSync(join(w.store, "checkpoints"));
    const stopped = await w.run("stop", { command });
    assert.equal(stopped.state, "failed");
    const [first] = lands();
    // Other inputs: its own folder, and the stopped run's is gone.
    const other = await w.run("stop", { command, start: "MADEUP23+" });
    assert.notEqual(other.key, stopped.key);
    assert.equal(lands().length, 1);
    assert.notEqual(lands()[0], first);
    const built = await w.run("ok", { command, start: "MADEUP23+" });
    assert.equal(built.state, "built", w.lines.join("\n"));
    assert.ok(w.lines.some((l) => /^GOING ON from tiles:/.test(l)));
    assert.deepEqual(given(), [[], [], ["tiles"]]);
    // Another hero on the same land.
    const [land] = lands();
    w.commit(w.placesUp, hero, '{"taller":true}');
    const swapped = await w.run("ok", { command, start: "MADEUP23+" });
    assert.notEqual(swapped.key, built.key);
    assert.deepEqual(given().at(-1), ["land"]);
    assert.deepEqual(lands(), [land]);
    // Other trees on it too, and other lamps by the recipe.
    const recipe = JSON.parse(readFileSync(join(w.placesUp, "made-up-place/place.json"), "utf8"));
    let last = swapped.key;
    for (const [path, text] of [[trees, treeList("16/54614/47331", ["oak"])], ["made-up-place/place.json", JSON.stringify({ ...recipe, object_palette: [{ name: "made up" }] })],
      ["made-up-place/place.json", JSON.stringify({ ...recipe, object_palette: [{ name: "made up" }], paint_shares: { white: 3 } })],
      ["made-up-place/place.json", JSON.stringify({ ...recipe, object_palette: [{ name: "made up" }], paint_shares: { white: 3 }, building_cuteness: 0 })]]) {
      w.commit(w.placesUp, path, text);
      const { key } = await w.run("ok", { command, start: "MADEUP23+" });
      assert.notEqual(key, last, path);
      assert.deepEqual([given().at(-1), lands()], [["land"], [land]], path);
      last = key;
    }
    // A new species and its models change the harness commit too.
    mkdirSync(join(w.harnessUp, "pipeline/lib"));
    w.commit(w.harnessUp, "pipeline/lib/tree-species.mjs", "export const TREE_ASSETS = [];");
    w.commit(w.harnessUp, "assets.lock.json", JSON.stringify({ commit: "b".repeat(40), files: {} }));
    const models = await w.run("ok", { command, start: "MADEUP23+" });
    assert.equal(models.state, "built", w.lines.join("\n"));
    assert.notEqual(models.key, last);
    assert.deepEqual(given().at(-1), ["land"], "changing the model catalogue must reuse ground");
    assert.deepEqual(lands(), [land]);
    // Data that changed under a run that only read the land: the land was made of what its key says.
    w.commit(w.placesUp, hero, '{"taller":false}');
    const tile = join(w.data, "cloud", "tiles", "0-0-0.laz"), was = readFileSync(tile);
    const read = await w.run("change-data", { command, start: "MADEUP23+" });
    assert.match(read.why, /changed during the build/);
    assert.deepEqual([given().at(-1), lands()], [["land"], [land]]);
    writeFileSync(tile, was);
    // Under one that made it: what it saved may be of either.
    const changed = await w.run("change-data", { command });
    assert.match(changed.why, /changed during the build/);
    assert.deepEqual(lands(), [land]);
    writeFileSync(tile, was);
    w.commit(w.harnessUp, "pipeline/lib/ground.mjs", "// changed");
    const ground = await w.run("ok", { command, start: "MADEUP23+" });
    assert.equal(ground.state, "built", w.lines.join("\n"));
    assert.deepEqual(given().at(-1), [], "changed land code must build fresh ground");
  } finally {
    w.done();
  }
});

test("the real command: the joined build under the machine lock, its heap and flags", () => {
  const argv = lockedBuild("/src", "/p/place.json", "/o", "abcdef0123456789", 60);
  assert.deepEqual(argv.slice(1, 7), [join(ROOT, "tools/machine-lock.mjs"), "run", "--name=main-build-abcdef0123456789", "--budget-min=60", "--max-wait-min=300", "--max-load-wait-min=300"]);
  assert.deepEqual(argv.slice(7), ["--", process.execPath, HEAP, "/src/pipeline/build-slice.mjs", "/p/place.json", "/o", ...BUILD_ARGS]);
  const [, megabytes] = /^--max-old-space-size=(\d+)$/u.exec(HEAP);
  assert.ok(megabytes * 2 ** 20 > totalmem() / 2 && megabytes * 2 ** 20 < totalmem());
  assert.deepEqual(BUILD_ARGS, ["--grade"]);
  assert.deepEqual(lockedBuild("/src", "/p/place.json", "/o", "abcdef0123456789", 60, [...BUILD_ARGS, "--start=MADEUP23+"]).slice(-2), ["--grade", "--start=MADEUP23+"]);
});

test("the joined build fingerprints the wall environment before reusing a surveyed result", async () => {
  const w = world({ "made-up-place/sources.json": JSON.stringify({point_cloud:{nodes:1}}) });
  try {
    const build = version => w.run("ok", { wallToolchain: () => ["python", {solver: version}] });
    const first = await build("one");
    assert.equal((await build("one")).state, "reused");
    const next = await build("two");
    assert.notEqual(next.key, first.key);
    assert.equal(next.state, "built");
  } finally { w.done(); }
});

test("the archived world controls assets, even with a different ambient project", async () => {
  const w = world({"assets.lock.json":JSON.stringify({commit:"c".repeat(40)})});
  try {
    const result = await w.run("pin", { env: { ...process.env, WK_WORLD_ROOT:w.root, FAKE_BUILD:"pin", FAKE_BUILD_RUNS:w.go } });
    assert.equal(result.state, "built");
    const proof = record(result.dir).release;
    assert.equal(proof.assets,"c".repeat(40));
    assert.match(proof.files.assets["materials.json"],KEY);
    assert.match(proof.files.tiles["tileset.json"],KEY);
  } finally { w.done(); }
});

test("a world with no pin is built with the assets the harness commit pins; without them the build fails, saying why", async () => {
  const w = world();
  try {
    const repo = join(w.root, "assets");
    mkdirSync(join(repo, "trees/pine"), { recursive: true });
    writeFileSync(join(repo, "trees/pine/0.glb"), "a tree");
    const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "assets");
    w.commit(w.harnessUp, "assets.lock.json", JSON.stringify(pinOf(repo)));
    const env = ownEnv({ FAKE_BUILD: "ok", FAKE_BUILD_RUNS: w.go, WK_ASSETS: "" });
    const none = await w.run("ok", { env });
    assert.equal(none.state, "failed");
    assert.match(none.why, /the assets of harness commit [0-9a-f]{40}: Set WK_ASSETS/);
    const built = await w.run("ok", { env: { ...env, WK_ASSETS: repo } });
    assert.equal(built.state, "built");
    assert.equal(readFileSync(join(built.dir, "src/assets/trees/pine/0.glb"), "utf8"), "a tree");
  } finally { w.done(); }
});

test("a joined build cannot ignore an orphaned snapshot pin and use unrelated local data", async () => {
  const w = world({"made-up-place/downloads.lock.json":"{}"});
  try {
    await assert.rejects(w.run(),/sources.json/);
    assert.equal(w.builds(),0);
  } finally { w.done(); }
});

test("mesh capture refuses ordinary unpinned runs and keeps the locked build entry separate", async () => {
  const w = world();
  try {
    await assert.rejects(w.run("ok", {captureMeshes:true}), /pinned downloads/);
    assert.equal(w.builds(),0);
    assert.ok(lockedBuild("/src","/place","/out","test",60,BUILD_ARGS,true).includes("/src/tools/lib/capture-windows.mjs"));
  } finally { w.done(); }
});

test("capture rejects upload credentials before starting a build",async()=>{
  await assert.rejects(mainBuild({captureMeshes:true,env:{BLOB_READ_WRITE_TOKEN:"synthetic"},
    harness:"no-such-checkout"}),/upload credentials/);
});
