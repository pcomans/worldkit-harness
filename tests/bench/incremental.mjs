// Phase 0. Fixed, made-up inputs only. See docs/INCREMENTAL_BUILDS.md.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { inventory } from "../../pipeline/lib/file-inventory.mjs";
import { contentUri, parseTileId, tileAt, tileId } from "../../pipeline/lib/quad-grid.mjs";
import { fitRecord } from "../../pipeline/lib/look-facade.mjs";
import { lookSet } from "../fixtures/look-set.mjs";
import { EAST_CELL, LOOK_RINGS, LOOK_WAYS, PROJECTION, writeWorldPlace } from "../fixtures/world-place.mjs";
import { classify, compare, predict } from "./incremental-analysis.mjs";

const json = file => JSON.parse(readFileSync(file, "utf8"));
const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + "\n", {flag:"wx"});
const sum = obj => Object.values(obj).reduce((a,b) => a+b, 0);

export function fixture(dir, edit, {ripple = false} = {}) {
  const lookFiles = lookSet();
  let lookWays = structuredClone(LOOK_WAYS);
  if (edit === "finish") lookFiles.w300.parts[0].answers.wall_colour.body.pick = ["charcoal"];
  if (["multi","resize","remove","invalid"].includes(edit)) {
    lookFiles.w310.parts[1].answers.wall_colour.body.pick = ["green"];
    lookFiles.w310.parts[2].answers.wall_colour.body.pick = ["white"];
    lookFiles.w330.parts[0].answers.wall_colour.body.pick = ["navy"];
  }
  if (edit === "invalid") lookFiles.w330.parts[0].answers.wall_colour.body.pick = ["invalid-paint"];
  if (edit === "footprint" || edit === "resize") {
    const ring = LOOK_RINGS.w300.map(([x,y]) => [x === 84 ? 86 : x, y]);
    lookWays.find(w => w.id === 300).points = [...ring, ring[0]];
    lookFiles.w300.fit.outline = fitRecord(ring).outline;
  }
  if (edit === "delete" || edit === "remove") {
    delete lookFiles.w300;
    lookWays = lookWays.filter(w => w.id !== 300);
  }
  return writeWorldPlace(dir, {buildingFile:"drawn", looks:"set", lookFiles, lookWays, ripple, edgeLift:edit === "edge"}).place;
}

function evidence(out) {
  const read = file => json(join(out, file + ".json"));
  const stats = read("stats"), fit = read("fit");
  delete stats.seconds;
  delete stats.peak_resident_mb;
  for (const tile of stats.tiles) delete tile.quarter_seconds;
  delete fit.seconds;
  delete fit.field.seconds;
  return { stats, fit, ground:read("ground-check"), todo:read("todo"), world:read("world") };
}

export function build(root, edit, cache, control = false, rehearse = false, trial = "", publicPolicy, expectedStatus = 0) {
  const cwd = join(root, edit);
  const place = join(cwd, "input", "place.json");
  const out = join(cwd, "out");
  const script = resolve(import.meta.dirname, control ? "../../pipeline/build-slice.mjs" : "incremental-profile.mjs");
  const inputs = inventory(join(cwd,"input"));
  const start = performance.now();
  const entry = trial === "bundle" ? resolve(import.meta.dirname,"bundle-child.mjs") : script;
  const run = spawnSync(process.execPath, [entry, place, out, ...(control ? ["--grade"] : []), "--start=" + EAST_CELL], {
    cwd, encoding: "utf8", maxBuffer: 8 << 20,
    env: {...process.env, WK_PUBLIC_BUILD_CACHE:publicPolicy, WK_MESH_TRIAL:trial, WK_REHEARSE:rehearse === "finish" ? "finish" : rehearse ? "1" : "", WK_SCRATCH:cwd, WK_CACHE_ROOT:join(root, cache), WK_CACHE_REMOTE:"", WK_WORLD_ROOT:"", WK_ASSETS:""},
  });
  const elapsedMs = performance.now() - start;
  writeFileSync(join(cwd,"build.log"), run.stdout + run.stderr);
  if (run.error) throw run.error;
  assert.equal(run.status, expectedStatus, edit + ": " + (run.stdout + run.stderr).slice(-1200));
  const result = { inputs, generated: inventory(join(cwd,"input/world/selections")), files:inventory(join(out, "tiles")), evidence:evidence(out), elapsedMs };
  if (control) return result;
  const profile = json(join(cwd, "profile.json"));
  assert.deepEqual(profile.verdict.failures, []);
  const { self, total } = profile.timing;
  // A road section is looked up only when the roads round it are solved.
  delete profile.keys.run;
  assert.deepEqual(Object.keys(profile.keys).sort(), ["automatic","field","roads"]);
  for (const phase of ["pinInputs",rehearse === "finish" ? "terrainCache" : rehearse ? "meshCache" : "meshTile","writeTile","measureTiles","checkRoads","writeWorldTree","writeStats","buildResult"])
    assert.ok(total[phase] > 0, "Missing timing for " + phase);
  const attributed = profile.startupMs + sum(self) - self.build;
  const coverage = attributed / elapsedMs;
  if (!rehearse) assert.ok(coverage >= 0.95 && coverage <= 1, edit + " unexplained wall time: " + (elapsedMs - attributed));
  assert.ok(Math.abs(sum(self) - total.build) < 0.01);
  assert.deepEqual(Object.keys(profile.writes).sort(), result.evidence.stats.tiles.map(t => t.name).sort());
  return {...result, ...profile, coverage};
}

function pathOf(id) {
  const {L,x,y} = parseTileId(id);
  return contentUri(L,x,y);
}

function benchmark() {
  refuseUnlessLocked();
  const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH), "incremental-"));
  console.log(root);
  const edits = ["unchanged", "finish", "footprint", "delete"];
  for (const name of ["control", "baseline", ...edits]) fixture(join(root, name, "input"), name);
  const control = build(root, "control", "control-cache", true);
  const base = build(root, "baseline", "baseline-cache");
  for (const phase of ["factor","constrainedSolve","compute.roads","compute.field","compute.automatic"])
    assert.ok(base.timing.total[phase] > 0, "Missing cold timing for " + phase);
  assert.deepEqual(control.inputs, base.inputs);
  assert.deepEqual(compare(control.files, base.files), []);
  assert.deepEqual(control.evidence, base.evidence);
  // The centre of the isolated rectangular building, in plan metres.
  const {x,y} = tileAt(18, ...PROJECTION.toLonLat([75,73]));
  const owner = tileId(18,x,y);
  const costs = Object.fromEntries(Object.entries(base.writes).map(([id,ms]) => [id, ms + base.meshes[id]]));
  const lookPath = "world/" + EAST_CELL + "/buildings/w300/look.json";
  const before = json(join(root, "baseline", "input", lookPath));
  const forecasts = {};
  for (const edit of edits) {
    const input = join(root, edit, "input");
    const files = inventory(input);
    const changed = compare(base.inputs, files);
    const kind = classify(changed, lookPath, before, files[lookPath] && json(join(input, lookPath)));
    assert.equal(kind, ["footprint","delete"].includes(edit) ? "regional" : edit);
    forecasts[edit] = { kind, changed, ...predict(kind, owner, costs, base.files) };
  }
  save(join(root,"predictions.json"), forecasts);
  const {total} = base.timing;
  const meshMs = total.meshNear + total.meshFar - total.probeGround;
  const sharedMs = meshMs - sum(costs);
  const checksMs = total.checkRoads + total.writeStats + total.buildResult + total.checkDrive;
  const indexMs = total.writeWorldTree;
  const report = { node:process.version, harness:execFileSync("git", ["rev-parse","HEAD"], {cwd:import.meta.dirname, encoding:"utf8"}).trim(),
    inputs:base.inputs, meshMs, sharedMs, checksMs, indexMs, retainedMs:sharedMs + checksMs + indexMs,
    controlMs:control.elapsedMs, baselineMs:base.elapsedMs, coverage:base.coverage,
    owner, individualTileMs:sum(costs), phases:base.timing.self, edits:{} };
  for (const edit of edits) {
    const test = build(root, edit, edit === "unchanged" ? "baseline-cache" : edit + "-cache");
    const changed = compare(base.files, test.files);
    const forecast = forecasts[edit];
    const predicted = new Set(forecast.files);
    const missed = changed.filter(file => !predicted.has(file));
    const changedGround = compare(base.ground, test.ground);
    const changedKeys = compare(base.keys, test.keys);
    report.edits[edit] = { elapsedMs:test.elapsedMs, coverage:test.coverage, changedKeys, changedGround, changed,
      predictedTiles:forecast.tiles.length, predictedMs:forecast.tileMs,
      fractionOfMesh:forecast.tileMs/meshMs, withSharedFraction:(forecast.tileMs+sharedMs)/meshMs, missed };
    console.log(edit, JSON.stringify(report.edits[edit]));
    assert.deepEqual(missed, []);
    if (edit === "finish" || edit === "unchanged") assert.deepEqual(changedGround, []);
    else assert.deepEqual(changedKeys, ["automatic", "field"]);
    if (edit === "unchanged") {
      assert.deepEqual(test.inputs, base.inputs);
      assert.deepEqual(changed, []);
      assert.deepEqual(test.evidence, base.evidence);
      assert.deepEqual(test.verdict, base.verdict);
      assert.deepEqual(changedKeys, []);
      for (const stage of Object.keys(base.keys)) {
        assert.ok(base.timing.calls["compute." + stage]);
        assert.ok(test.timing.calls["cache." + stage]);
        assert.ok(!test.timing.calls["compute." + stage]);
      }
    } else {
      assert.ok(changed.includes(pathOf(owner)), edit + " did not change the owner");
      if (edit === "finish") assert.deepEqual(changedKeys, []);
    }
  }
  save(join(root,"report.json"), report);
}
if (import.meta.main) benchmark();
