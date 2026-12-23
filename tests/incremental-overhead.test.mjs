import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempDisposableSync, renameSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { windowOverhead, sources, SourceFiles, bufferedHash, profileCache } from "./bench/cache-overhead.mjs";

test("every source check sees in-place edits, reversions, replacements, size and absence", () => {
  using dir=mkdtempDisposableSync(join(tmpdir(),"source-check-"));
  using files=new SourceFiles();
  const p=join(dir.path,"lib.mjs");
  for (const text of ["abc","abc","def","abc","ab","abcd","","abc"]) {
    writeFileSync(p,text);
    assert.equal(files.hash(p),digest(text));
  }
  writeFileSync(p+".new","xyz");
  renameSync(p+".new",p);
  assert.equal(files.hash(p),digest("xyz"));
  unlinkSync(p);
  assert.throws(()=>files.hash(p),/ENOENT/);
});

test("buffering preserves the ordered fingerprint token stream across flushes", () => {
  const original=createHash("sha256"), candidate=bufferedHash();
  for (const token of ["{","-0,",JSON.stringify("🌲".repeat(33000)),"]","u","1,","0,",JSON.stringify("\ud800"),"x".repeat(70000),"}"]) {
    original.update(token);
    candidate.update(token);
  }
  assert.equal(candidate.digest("hex"),original.digest("hex"));
});

test("the cache profiler refuses drift in the checked implementation",()=>{
  const source=readFileSync(new URL("../pipeline/lib/solve-cache.mjs",import.meta.url),"utf8");
  assert.throws(()=>profileCache(source+" "),/solve-cache/);
});

test("the profiled cache refuses changed inputs, edits, damaged entries and conflicts",async t=>{
  const {mkdirSync,existsSync}=await import("node:fs");
  const {pathToFileURL}=await import("node:url");
  using dir=mkdtempDisposableSync(join(tmpdir(),"source-trial-"));
  using handles=sources;
  const lib=join(dir.path,"pipeline","lib");
  mkdirSync(lib,{recursive:true});
  mkdirSync(join(dir.path,"tools/lib"),{recursive:true});
  writeFileSync(join(dir.path,"tools/lib/point-cloud-fetch.mjs"),"");
  writeFileSync(join(dir.path,"package-lock.json"),"{}");
  t.mock.property(process,"env",{...process.env,WK_CACHE_REMOTE:"",WK_CACHE_ROOT:dir.path,WK_MESH_TRIAL:""});
  const graph = new URL("../pipeline/lib/solver-sources.mjs", import.meta.url);
  writeFileSync(join(lib, "solver-sources.mjs"), `export * from ${JSON.stringify(graph.href)};`);
  const archive=new URL("../pipeline/lib/solution-archive.mjs",import.meta.url).href;
  writeFileSync(join(lib,"solution-archive.mjs"),"export * from "+JSON.stringify(archive));
  const shared=new URL("../pipeline/lib/shared-cache.mjs",import.meta.url).href;
  writeFileSync(join(lib,"shared-cache.mjs"),"export * from "+JSON.stringify(shared));
  const source=readFileSync(new URL("../pipeline/lib/solve-cache.mjs",import.meta.url),"utf8");
  const modulePath=join(lib,"solve-cache.mjs");
  const producer=join(lib,"fixture.mjs");
  writeFileSync(producer,"// original");
  writeFileSync(modulePath,profileCache(source));
  const {stageCache,solveFile}=await import(pathToFileURL(modulePath));
  const place={id:"fixture",origin:{lon:0,lat:0}};
  const task=inputs=>stageCache(place,"window",inputs);
  const file=entry=>solveFile(place,"window",entry.key);
  const inputs={points:[1,-0],labels:new Map([[1,"a"]])};
  const entry=task(inputs);
  assert.throws(()=>entry.read(()=>{ inputs.points[1]=0; return 1; }),/inputs changed/);
  assert.ok(!existsSync(file(entry)));
  inputs.points[1]=-0;
  assert.throws(()=>entry.read(()=>{writeFileSync(producer,"// modified");return 1;}),/sources changed/);
  assert.ok(!existsSync(file(entry)));
  assert.throws(()=>task(inputs),/sources changed/);
  writeFileSync(producer,"// original");
  const restored=task(inputs);
  assert.equal(restored.key,entry.key);
  restored.read(()=>1);
  writeFileSync(file(restored),"truncated");
  assert.throws(()=>restored.read(assert.fail),/Corrupt/);
  const other=task({id:2});
  assert.throws(()=>other.read(()=>{other.read(()=>1);return 2;}),/Conflicting/);
  assert.throws(()=>other.read(assert.fail),/Conflicting/);
});

test("overhead remains numeric when no meshes run",()=>{
  assert.equal(windowOverhead({}),0);
  assert.equal(windowOverhead({meshWindow:20}),20);
  assert.equal(windowOverhead({meshWindow:20,meshTile:12,shadowMiss:3}),5);
});

test("compare paired shadow hits, excluding misses and retaining expensive outliers", async () => {
  const { shadowCost } = await import("./bench/cache-overhead.mjs");
  const rows = {
    a:{level:0, descriptor:1, lookup:1, fresh:10},
    b:{level:0, descriptor:1, lookup:9, fresh:100},
    c:{level:1, descriptor:1, lookup:1, fresh:1},
    d:{level:1, descriptor:1, lookup:100, fresh:5},
  };
  const result = shadowCost(rows, ["d"]);
  assert.equal(result.hits, 3);
  assert.equal(result.medianRatio, 0.2);
  assert.equal(result.slower, 1);
  assert.equal(result.savedMs, 97);
  assert.equal(result.levels[0].medianRatio, (0.1+0.2)/2);
  assert.equal(result.levels[1].savedMs, -1);
  assert.throws(() => shadowCost(rows, ["missing"]), /miss/);
  assert.throws(() => shadowCost({}, []), /hits/);
  assert.throws(() => shadowCost({a:{...rows.a, fresh:0}}, []), /timing/);
});
