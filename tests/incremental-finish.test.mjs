import assert from "node:assert/strict";
import test from "node:test";
import { lookSet } from "./fixtures/look-set.mjs";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { finishInputs, partition } from "./bench/finish-reuse.mjs";

test("only resolved paint picks are excluded from the terrain key", () => {
  using root = mkdtempDisposableSync(join(tmpdir(),"look-scope-"));
  const input = root.path;
  const folder = "world/16/1/2/buildings/w310";
  mkdirSync(join(input,folder),{recursive:true});
  const file = folder+"/look.json";
  const path = join(input,file);
  const files = {w310:path};
  const look = lookSet().w310;
  const records = new Map();
  function project() {
    const raw = JSON.stringify(look,null,1)+"\n";
    writeFileSync(path,raw);
    records.set("w310",{look:readLook(look,file)});
    const inventory = {[file]:digest(raw), "other":"retained"};
    const result = finishInputs(inventory,files,records,input);
    assert.equal(inventory[file],digest(raw));
    assert.equal(result.other,"retained");
    return result;
  }
  const base = project();
  look.parts[1].answers.wall_colour.body.pick = ["green"];
  look.parts[2].answers.wall_colour.body.pick = ["white"];
  assert.deepEqual(project(),base);
  look.parts[1].answers.wall_colour.body.pick = ["cannot_tell"];
  assert.notDeepEqual(project(),base);
  look.parts[1].answers.wall_colour.body.pick = ["green"];
  const compact = JSON.stringify(look);
  writeFileSync(path,compact);
  records.set("w310",{look:readLook(look,file)});
  const unprojected = {[file]:digest(compact)};
  assert.deepEqual(finishInputs(unprojected,files,records,input),unprojected);
  look.parts[1].answers.wall_colour.top.pick = ["green"];
  assert.notDeepEqual(project(),base);
  look.parts[1].answers.wall_colour.top.pick = ["same_as_body"];
  look.parts[1].answers.wall_material.body.pick = ["glass"];
  assert.notDeepEqual(project(),base);
  look.parts[1].answers.wall_material.body.pick = ["brick"];
  look.fit.outline.lengths_m[0]++;
  assert.notDeepEqual(project(),base);
  assert.throws(()=>finishInputs({[file]:"stale"},files,records,input),/changed/);
  assert.throws(()=>finishInputs({},files,records,input),/inventory/);
  assert.throws(()=>finishInputs({},files,new Map(),input),/resolved/);
});

test("partition replay preserves order, isolates callback mutations and refuses unknown modes", () => {
  let saved;
  const cache = (_,compute) => structuredClone(saved ??= compute());
  const calls = [];
  const receive = (k, data) => { calls.push([k,...data]); data.pop(); };
  const input = { onQuarter:receive, onGroup:receive };
  const cold = args => {
    args.onQuarter(1,[2]);
    args.onGroup(0,[4]);
    return {partition:null};
  };
  partition(cold,input,cache);
  partition(assert.fail,input,cache);
  assert.deepEqual(calls,[[1,2],[0,4],[1,2],[0,4]]);
  assert.throws(() => partition(cold,{...input,withPartition:true},cache),/partition/i);
});

test("a tower recolour cannot edit another building or a later fixture", () => {
  const buildings = lookSet();
  const baseline = structuredClone(buildings);
  buildings.w310.parts[2].answers.wall_colour.body.pick = ["white"];
  assert.deepEqual(buildings.w320,baseline.w320);
  assert.deepEqual(buildings.w370,baseline.w370);
  assert.deepEqual(lookSet(),baseline);
});

test("partition row progress runs only on actual computation and never enters a cache key", () => {
  const events = [];
  const options = {onProgress:(...args)=>events.push(args)};
  let stored;
  function read(parameters,compute) {
    assert.ok(!Object.hasOwn(parameters,"onProgress"));
    return stored ??= compute();
  }
  partition(({onProgress})=>{
    onProgress(128,200,5);
    return {partition:null};
  },options,read);
  partition(assert.fail,options,read);
  assert.deepEqual(events,[[128,200,5]]);
});
