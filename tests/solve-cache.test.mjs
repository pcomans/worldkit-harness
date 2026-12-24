import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { stageCache, solveFile } from "../pipeline/lib/solve-cache.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { temporaryDir } from "./helpers.mjs";

const place = { id: "made-up", origin: { lon: 3, lat: 9 } };
const unexpected = () => assert.fail("ran the solver again");

test("cached data is complete, private to its place and exact inputs, and retained across revisions", t => {
  const scratch = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: scratch });
  const use = (inputs, p = place) => stageCache(p, "roads", inputs).read;
  const first = { ways: [10, 20], grade: 0.1 };
  const data = { count: 2, values: new Float32Array([1.2, 0.5, NaN]), by: new Map([["a", Infinity]]) };
  assert.deepEqual(use(first)(() => data), data);
  const copy = use({ ...first })(unexpected);
  assert.deepEqual(copy, data);
  copy.values[0] = 0;
  assert.deepEqual(use(first)(unexpected), data);
  assert.throws(() => use({ ...first, ways: [20, 10] })(() => { throw Error("interrupted"); }), /interrupted/);
  assert.deepEqual(use(first)(unexpected), data);
  assert.equal(use(first, { ...place, id: "elsewhere" })(() => 5), 5);
  assert.equal(use({ ...first, grade: 0.2 })(() => 3), 3);
  assert.deepEqual(use(first)(unexpected), data);
  const path = solveFile(place, "roads", stageCache(place, "roads", first).key);
  const damaged = readFileSync(path);
  damaged[damaged.length - 2] ^= 1;
  writeFileSync(path, damaged);
  assert.throws(() => use(first)(unexpected), /corrupt.*roads|roads.*corrupt/i);
  assert.equal(readdirSync(scratch).length, 1);
});

test("fresh and restored road and terrain queries agree including attribution, coarse levels and controls", t => {
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: temporaryDir() });
  const ways = [{ source_key: "w1", width_m: 6, road_class: "service", line: [[-14, 0], [0, 0], [14, 0]] }];
  const ground = (x, y) => 5 + 0.01 * x + (Math.abs(y) < 1 ? 0.4 : 0.03 * y);
  const settings = { gridM: 1, surveyM: 1, noiseM: 0.02, limits: DEFAULT_LIMITS };
  const roads = stageCache(place, "roads", { ways, settings });
  const fit = fitWays(ways, ground, settings, { whole: roads.read });
  const again = fitWays(ways, unexpected, settings, { whole: roads.read });
  assert.deepEqual(again.mesh(), fit.mesh());
  const square = (x, y) => [[[-x, -y], [x, -y], [x, y], [-x, y]]];
  const spec = {
    surface: { vertexElevation: ground }, fit, gridM: 1, lines: { w1: ways[0].line },
    roads: [square(14, 3)], clip: [square(18, 12)],
  };
  const field = stageCache(place, "field", { roads: roads.key });
  const fresh = gradedField(spec, field.read);
  const cold = gradedField({ ...spec, fit: again }, field.read);
  assert.ok(fresh.stats.anchors_on_fit > 0);
  for (const k of ["stats", "waters", "pieces"]) assert.deepEqual(cold[k], fresh[k]);
  for (let x = -20; x <= 20; x++) for (let y = -12; y <= 12; y++) {
    assert.equal(again.heightAt("w1", [x, y]), fit.heightAt("w1", [x, y]));
    assert.equal(again.surfaceAt([x, y]), fit.surfaceAt([x, y]));
    for (const k of ["kindAt", "moveAt", "causeAt"]) assert.deepEqual(cold[k]([x, y]), fresh[k]([x, y]));
    assert.equal(cold.vertexElevation(x, y), fresh.vertexElevation(x, y));
    assert.equal(cold.coarse.vertexElevation(x, y), fresh.coarse.vertexElevation(x, y));
  }
  const compare = a => a.judged(() => 0.1).movedPatches(0.01);
  assert.deepEqual(compare(cold), compare(fresh));
});

test("numeric cache keys survive a fresh heap with the same coordinates", () => {
  const doubles = [1, 2.5];
  doubles[1] = 2;
  const key = point => stageCache(place, "roads", { line: [[1, 2], point] }).key;
  assert.equal(key(doubles), key([1, 2]));
  assert.notEqual(key(doubles), key([1, 2.000000000000001]));
  const passage = height => stageCache(place, "roads", new Map([["w1", { height }]])).key;
  assert.notEqual(passage(2), passage(3));
});

test("a running builder never labels loaded code with a later edit", async t => {
  const root = temporaryDir(), lib = join(root, "pipeline/lib");
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: root });
  mkdirSync(lib, { recursive: true });
  mkdirSync(join(root, "tools/lib"), { recursive: true });
  writeFileSync(join(root, "package-lock.json"), "{}");
  writeFileSync(join(root, "tools/lib/point-cloud-fetch.mjs"), "");
  const graph = new URL("../pipeline/lib/solver-sources.mjs", import.meta.url);
  writeFileSync(join(lib, "solver-sources.mjs"), `export * from ${JSON.stringify(graph.href)};`);
  const copy = join(lib, "solve-cache.mjs");
  for (const name of ["solve-cache","solution-archive","shared-cache","file-inventory"]) copyFileSync(new URL(`../pipeline/lib/${name}.mjs`, import.meta.url), join(lib, name + ".mjs"));
  // Keep the real recipe loader outside the isolated solver source tree.
  const loader = new URL("../pipeline/lib/place.mjs", import.meta.url);
  writeFileSync(join(lib, "place.mjs"), `export { loadPlace } from ${JSON.stringify(loader.href)};`);
  const solver = join(lib, "way-fit.mjs");
  writeFileSync(solver, "// original");
  const cache = await import(pathToFileURL(copy));
  const roads = cache.stageCache(place, "roads", {});
  assert.throws(() => roads.read(() => {
    writeFileSync(solver, "// edited");
    return 1;
  }), /solver.*changed/i);
  assert.equal(existsSync(cache.solveFile(place, "roads", roads.key)), false);
  assert.throws(() => cache.stageCache(place, "field", {}), /solver.*changed/i);
  assert.throws(() => cache.solverVersion("walls"), /solver.*changed/i);
});

test("a solver cannot read or promote under a stale input fingerprint", t => {
  const root = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: root });
  const inputs = { borders: [[1,2]] };
  const task = stageCache(place, "roads", inputs);
  assert.throws(() => task.read(() => { inputs.borders[0][1]++; return 3; }), /inputs changed/);
  assert.ok(!existsSync(solveFile(place, "roads", task.key)));
  inputs.borders[0][1] = 2;
  task.read(() => 2);
  inputs.borders.length = 0;
  assert.throws(() => task.read(unexpected), /inputs changed/);
});

test("a second writer verifies the winning result and never overwrites a conflict", t => {
  const root = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: root });
  const task = stageCache(place, "roads", {});
  assert.throws(() => task.read(() => {
    task.read(() => [1]);
    return [2];
  }), /Conflicting/);
  assert.throws(() => task.read(unexpected), /Conflicting/);
  const same = stageCache(place, "roads", { a: 1 });
  assert.deepEqual(same.read(() => same.read(() => [3])), [3]);
  assert.deepEqual(same.read(unexpected), [3]);
});

test("two writers with different iteration order conflict", t => {
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE:"", WK_CACHE_ROOT:temporaryDir() });
  const task = stageCache(place, "roads", {});
  assert.throws(() => task.read(() => {
    task.read(() => new Map([["a",1],["b",2]]));
    return new Map([["b",2],["a",1]]);
  }), /Conflicting/);
});

test("a process exiting after staging leaves no readable partial result", async t => {
  const { spawnSync } = await import("node:child_process");
  const root = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE:"", WK_CACHE_ROOT:root });
  const solver = new URL("../pipeline/lib/solve-cache.mjs",import.meta.url);
  const child = spawnSync(process.execPath, ["--input-type=module","-e",`
    import { syncBuiltinESMExports } from "node:module";
    import fs from "node:fs";
    import { stageCache } from ${JSON.stringify(solver.href)};
    fs.linkSync = from => process.exit(fs.statSync(from).size > 128 ? 42 : 43);
    syncBuiltinESMExports();
    stageCache(${JSON.stringify(place)}, "roads", {}).read(() => [1]);
  `], {encoding:"utf8", env:{...process.env, WK_CACHE_ROOT:root, WK_CACHE_REMOTE:""}});
  assert.equal(child.status,42,child.stderr);
  const task = stageCache(place, "roads", {});
  assert.equal(existsSync(solveFile(place,"roads",task.key)),false);
  assert.deepEqual(task.read(() => [2]), [2]);
});

test("mesh windows are shared locally and never consult the private solver remote", t => {
  const root = temporaryDir();
  // An invalid endpoint rejects any attempt to restore or publish.
  t.mock.property(process, "env", {...process.env, WK_CACHE_ROOT:root, WK_CACHE_REMOTE:"invalid"});
  const task = () => stageCache(place, "window", {tile:"18/1/1", height:2});
  const mesh = {vertices:[], triangles:[], worstOf:new Map([[5,0],[1,2]])};
  assert.deepEqual(task().read(() => mesh), mesh);
  assert.deepEqual([...task().read(() => assert.fail("unexpected recompute")).worstOf], [...mesh.worstOf]);
  const file = solveFile(place, "window", task().key);
  writeFileSync(file, "truncated");
  assert.throws(() => task().read(() => assert.fail("unexpected recompute")), /Corrupt window/);
});

test("a window refuses a source edited while the build runs, though its size and time are the old ones, and one added", async t => {
  const root = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: root });
  const lib = join(root, "pipeline", "lib");
  mkdirSync(lib, { recursive: true });
  mkdirSync(join(root, "tools", "lib"), { recursive: true });
  writeFileSync(join(root, "tools", "lib", "point-cloud-fetch.mjs"), "");
  writeFileSync(join(root, "package-lock.json"), "{}");
  for (const name of ["solver-sources", "solution-archive", "shared-cache"])
    writeFileSync(join(lib, name + ".mjs"), `export * from ${JSON.stringify(new URL(`../pipeline/lib/${name}.mjs`, import.meta.url).href)};`);
  copyFileSync(new URL("../pipeline/lib/solve-cache.mjs", import.meta.url), join(lib, "solve-cache.mjs"));
  const source = join(lib, "made-up.mjs");
  writeFileSync(source, "// one");
  const { stageCache: cache } = await import(pathToFileURL(join(lib, "solve-cache.mjs")));
  const task = () => cache(place, "window", { tile: "a" });
  assert.equal(task().read(() => 1), 1);
  const { atime, mtime } = statSync(source);
  writeFileSync(source, "// two");
  utimesSync(source, atime, mtime);
  assert.throws(task, /sources changed/u);
  writeFileSync(source, "// one");
  assert.equal(task().read(unexpected), 1);
  writeFileSync(join(lib, "added.mjs"), "");
  assert.throws(task, /sources changed/u);
});
