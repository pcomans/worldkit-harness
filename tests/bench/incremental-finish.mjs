import assert from "node:assert/strict";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { createTerrainSurface } from "../../pipeline/lib/terrain-surface.mjs";
import { loadTerrainRaster, readTerrainGrid } from "../../pipeline/lib/terrain-raster.mjs";
import { affected, boundedSurvey, checkEdges, surveyDelta } from "./locality.mjs";
import { createPlanLattice, contentUri, parseTileId, tileAt, tileId } from "../../pipeline/lib/quad-grid.mjs";
import { EAST_CELL, WEST_CELL, PROJECTION } from "../fixtures/world-place.mjs";
import { shadowCost, windowOverhead } from "./cache-overhead.mjs";
import { fixture, build } from "./incremental.mjs";
import { compare, predict } from "./incremental-analysis.mjs";

refuseUnlessLocked();
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH),"finish-"));
console.log(root);
const report = {};
function run(edit, clean = false, trial = "", suffix = "") {
  const name = edit+(clean ? "-clean" : trial ? "-"+trial : "")+suffix;
  fixture(join(root,name,"input"),edit);
  // Only verified results seed a new run. Speculative entries stay
  // private to that run, even when the clean oracle subsequently rejects it.
  const cache = name+"-cache";
  if (!clean && edit !== "baseline") cpSync(join(root,edit==="revert" ? "finish-cache" : "baseline-cache"),join(root,cache),{recursive:true});
  if (name === "edge") {
    const grid = revision => readTerrainGrid(join(root,revision,"input/terrain.tif"));
    const points = surveyDelta(grid("baseline"),grid(name),PROJECTION);
    const lattice = createPlanLattice(PROJECTION);
    const cells = Object.fromEntries(Object.keys(base.writes).map(id=>{
      const {L,x,y} = parseTileId(id);
      return [id,lattice.rect(L,x,y)];
    }));
    // One metre of bilinear support plus one metre for the survey grid.
    // No bound on the regional road solve is inferred from this margin.
    report.survey = {samples:points.length,...affected(cells,points,[],2000)};
    report.survey.boundedSamples = checkOverlap(join(root,name,"input/terrain.tif"),cells);
    writeFileSync(join(root,"survey-forecast.json"),JSON.stringify(report.survey));
    assert.ok(report.survey.direct.includes(WEST_CELL));
    assert.ok(!report.survey.direct.includes(EAST_CELL));
    assert.ok(report.survey.read.includes(EAST_CELL));
  }
  const b = build(root,name,cache,clean,!clean && "finish",trial);
  const calls = b.timing?.calls;
  if (!clean) {
    for (const step of ["shapeBuildings","meshWallTerrain","checkRoads","checkDrive","writeWorldTree","reviewIssues","writeStats","buildResult"])
      assert.equal(calls[step],1,step);
    assert.ok(b.checkedPairs>0);
    assert.equal(calls.refuseDifferingSides,1);
    assert.equal(calls.writeTile,45);
    assert.equal(calls.terrainCache,3);
  }
  report[name] = { ms:Math.round(b.elapsedMs), meshes:calls && (calls.meshTile ?? 0), partitions:b.computed?.terrain,
    misses:b.meshMisses?.length, shadowMissMs:b.timing?.total.shadowMiss, meshMs:b.timing?.total.meshTile, windowMs:b.timing?.total.meshWindow, stages:b.computed?.stage.length, encoded:b.computed?.glb.length,
    solves:calls && ["roads","field","automatic"].filter(s => calls["compute."+s]) };
  if (calls) {
    const t=b.timing.total;
    const sum=metric=>["window","terrain","stage","glb"].reduce((n,s)=>n+(t[metric+"."+s]??0),0);
    report[name].cost = {source:t["sources.window"],key:t["key.window"],descriptor:t.descriptor,
      load:t["load.window"],decode:t["decode.window"],overhead:windowOverhead(t),
      allSource:sum("sources"),allKey:sum("key")};
  }
  console.log(name,JSON.stringify(report[name]));
  return b;
}
function full(name) {
  const r = report[name];
  assert.deepEqual(r.solves,["roads","field","automatic"]);
  assert.deepEqual(r.partitions,[1,3,4]);
  if (name !== "edge") assert.equal(r.meshes,45);
  if (name !== "edge") for (const key of ["stages","encoded"]) assert.equal(r[key],45,key);
}
function parity(actual,clean) {
  for (const key of ["inputs","files","generated","evidence"]) assert.deepEqual(actual[key],clean[key],key);
}
const control = run("baseline",true);
parity(control,run("repeat",true));
const base = run("baseline");
full("baseline");
assert.deepEqual(Object.keys(base.meshKeys).sort(),Object.keys(base.writes).sort());
assert.equal(base.meshMisses.length,45);
parity(base,control);
const {x,y} = tileAt(18,...PROJECTION.toLonLat([75,73]));
const forecast = predict("finish",tileId(18,x,y),base.writes,base.files);
writeFileSync(join(root,"forecast.json"),JSON.stringify(forecast));
const finish = run("finish");
assert.deepEqual(finish.keys,base.keys);
assert.deepEqual(finish.ground,base.ground);
assert.deepEqual(report.finish.solves,[]);
assert.equal(report.finish.meshes,0);
assert.equal(finish.timing.calls.packedRows ?? 0,0);
assert.deepEqual(finish.computed.terrain,[]);
for (const stage of ["stage","glb"]) assert.deepEqual(finish.computed[stage].sort(),forecast.tiles);
const changed = compare(base.files,finish.files);
assert.deepEqual(changed,forecast.files.filter(path=>path.endsWith(".glb")));
parity(finish,run("finish",true));
const restored = run("revert");
parity(restored,base);
assert.deepEqual(restored.computed,{terrain:[],stage:[],glb:[]});
assert.deepEqual(report.revert.solves,[]);
assert.equal(report.revert.meshes,0);
const edgeClean = run("edge",true);
const shadow = run("edge",false,"shadow");
parity(shadow,edgeClean);
assert.equal(report["edge-shadow"].meshes,45);
assert.deepEqual(Object.keys(shadow.meshKeys).sort(),Object.keys(base.meshKeys).sort());
const expected = compare(base.meshKeys,shadow.meshKeys);
assert.deepEqual(shadow.meshMisses.sort(),expected);
assert.equal(shadow.timing.calls.shadowMiss,expected.length);
assert.ok(expected.length>0 && expected.length<45);
report.expectedWindows = expected;
assert.deepEqual(Object.keys(shadow.shadowWindows).sort(), Object.keys(shadow.meshKeys).sort());
report.shadowCost = shadowCost(shadow.shadowWindows, expected);
console.log("shadowCost", JSON.stringify(report.shadowCost));
function reference(suffix) {
  const control = run("edge",false,"reference",suffix);
  assert.equal(control.timing.calls.meshTile,45);
  parity(control,edgeClean);
}
function compareCache(b) {
  assert.equal(Object.keys(b.taskKeys).length,138);
  assert.deepEqual(b.taskKeys,shadow.taskKeys);
  assert.deepEqual(b.computed,shadow.computed);
  assert.deepEqual([...b.meshMisses].sort(),expected);
  assert.equal(b.timing.calls.meshTile,expected.length);
  for (const stage of ["window","stage","glb","terrain"]) {
    const count=stage==="terrain"?3:45;
    assert.equal(b.timing.calls["sources."+stage],count*2);
    assert.equal(b.timing.calls["key."+stage],count*3);
    assert.equal(b.timing.calls["load."+stage],count);
  }
  assert.equal(b.timing.calls["decode.window"],45-expected.length);
  parity(b,edgeClean);
}
function original(suffix) {
  compareCache(run("edge",false,"original",suffix));
}
reference("");
original("");
for (const edit of ["edge","footprint"]) {
  const actual = run(edit);
  full(edit);
  const changedGround = compare(base.ground,actual.ground);
  console.log(edit,"changed ground",changedGround);
  if (edit === "edge") {
    compareCache(actual);
    assert.deepEqual(actual.meshKeys,shadow.meshKeys);
    assert.deepEqual(actual.meshMisses.sort(),expected);
    assert.equal(report.edge.meshes,expected.length);
    for (const id of changedGround) assert.ok(expected.includes(id),id);
    const files = compare(base.files,actual.files);
    assert.ok(actual.boundaries[WEST_CELL][2].length>0);
    assert.notDeepEqual(actual.boundaries[WEST_CELL][2],base.boundaries[WEST_CELL][2]);
    const mixed = {...actual.boundaries,[EAST_CELL]:base.boundaries[EAST_CELL]};
    assert.throws(()=>checkEdges(mixed,Object.keys(actual.writes)),/mismatch/);
    report.survey.changed = changedGround;
    const shipped = ids => ids.map(id=>{
      const {L,x,y} = parseTileId(id);
      return contentUri(L,x,y);
    });
    assert.deepEqual(files,shipped(changedGround).sort());
    report.survey.missed = changedGround.filter(id=>!report.survey.read.includes(id));
    report.survey.checkedPairs = actual.checkedPairs;
    assert.deepEqual(report.survey.missed,[]);
    assert.ok(changedGround.length>0 && changedGround.length<45);
    for (const key of ["stage","glb"]) assert.deepEqual(actual.computed[key].sort(),changedGround);
    // Fault injection: simulate an incomplete key returning the previous
    // GLB for one changed address. The independent byte oracle must reject it.
    const path = files.find(f=>f.endsWith(".glb"));
    assert.ok(path && base.files[path]);
    const stale = {...actual, files:{...actual.files,[path]:base.files[path]}};
    assert.throws(()=>parity(stale,actual),/files/);
    for (const cell of [EAST_CELL,WEST_CELL]) {
      const {x,y} = parseTileId(cell);
      for (const L of [16,17,18]) {
        const scale = 2 ** (L-16);
        const onSide = changedGround.map(parseTileId).filter(t => t.L === L &&
          Math.floor(t.x/scale) === x && Math.floor(t.y/scale) === y);
        assert.ok(onSide.some(t => files.includes(contentUri(t.L,t.x,t.y))),cell+" at "+L);
      }
    }
    assert.equal(actual.evidence.ground.length,5);
    for (const check of actual.evidence.ground) {
      assert.equal(check.open_edges,0);
      assert.equal(check.t_junctions,0);
      assert.deepEqual(check.failures,[]);
    }
  }
  if (edit==="footprint") {
    const all = predict("regional",tileId(18,x,y),base.writes,base.files);
    assert.ok(compare(base.files,actual.files).every(f=>all.files.includes(f)));
  }
  parity(actual,edit==="edge" ? edgeClean : run(edit,true));
}
// Alternate the order of the pair. Neither run inherits another edit.
for (const suffix of ["-2","-3"]) {
  if (suffix==="-3") { reference(suffix); original(suffix); }
  const edit=run("edge",false,"",suffix);
  compareCache(edit);
  assert.deepEqual(edit.meshMisses.sort(),expected);
  assert.equal(edit.timing.calls.meshTile,expected.length);
  parity(edit,edgeClean);
  if (suffix==="-2") { original(suffix); reference(suffix); }
}
writeFileSync(join(root,"report.json"),JSON.stringify(report,null,2));

// Exercise bounded raw sampling on both sides of the shared cell line.
// Output points are inside the owning rectangle or on its boundary.
function checkOverlap(path, cells) {
  const raster = loadTerrainRaster(path);
  const surface = createTerrainSurface({raster,projection:PROJECTION,gridM:1});
  let count = 0;
  for (const id of [WEST_CELL,EAST_CELL]) {
    const rect = cells[id];
    const [w,s,e,n] = rect.map(x=>x/1000);
    const positions = [];
    for (let i=0;i<=32;i++) for (let j=0;j<=32;j++)
      positions.push([w+(e-w)*i/32,s+(n-s)*j/32]);
    const sample = () => positions.map(([x,y])=>surface.elevationAt(x,y));
    const reference = sample();
    assert.throws(()=>boundedSurvey(raster,PROJECTION,rect,0,sample),/outside/);
    assert.deepEqual(boundedSurvey(raster,PROJECTION,rect,2000,sample),reference);
    count += reference.length;
  }
  return count;
}
