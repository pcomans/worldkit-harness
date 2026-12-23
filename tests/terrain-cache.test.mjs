import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { serialize } from "node:v8";
import { zstdCompressSync } from "node:zlib";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { stageCache, solveFile } from "../pipeline/lib/solve-cache.mjs";
import { temporaryDir } from "./helpers.mjs";

const place = { id:"test", origin:{lon:0, lat:0} };
function setup(t, stage="field", remote="") {
  t.mock.property(process, "env", {...process.env, WK_CACHE_REMOTE:remote, WK_CACHE_ROOT:temporaryDir()});
  const task = stageCache(place,stage,{grid:1});
  return {...task,file:solveFile(place,stage,task.key)};
}

function field(n) {
  const D = new Float32Array(n+2).subarray(1,n+1);
  if (n) { D[0]=-0; D[n-1]=3.5; }
  return {kind:new Uint8Array(n), D, inRoad:new Uint8Array(n), pieceOf:new Int16Array(n).fill(-1),
    owner:new Int32Array(n), owners:["test"], from:new Int32Array(n), stats:{vertices:n}, waters:[], steps:[[1,0,1]]};
}

test("field arrays cross a frame and preserve view offsets, types, signed zero and grid length",t=>{
  const task=setup(t);
  const n=2**21+3;
  const source=field(n);
  source.from[n-1]=17;
  task.read(()=>source,n);
  assert.deepEqual(task.read(assert.fail,n),source);
  assert.throws(()=>task.read(assert.fail,n-1),/vertex count/);
});

test("a wrong terrain array never becomes a local hit",t=>{
  const task=setup(t);
  for (const D of [new Float32Array(1),new Int32Array(2)]) {
    assert.throws(()=>task.read(()=>({...field(2),D}),2),/D/);
    assert.ok(!existsSync(task.file));
  }
});

test("reject old, truncated, oversized and trailing data even with a valid storage checksum",t=>{
  const task=setup(t);
  task.read(()=>field(2),2);
  const bytes=readFileSync(task.file).subarray(64);
  function reject(payload,reason) {
    writeFileSync(task.file,Buffer.concat([Buffer.from(digest(payload)),payload]));
    assert.throws(()=>task.read(assert.fail,2),reason);
  }
  reject(Buffer.concat([Buffer.from(task.key),zstdCompressSync(serialize(field(2)))]),/format/i);
  reject(bytes.subarray(0,-5),/corrupt/i);
  reject(Buffer.concat([bytes,Buffer.from([1])]),/corrupt/i);
  const wrongDigest=Buffer.from(bytes);
  wrongDigest[wrongDigest.length-1]^=1;
  reject(wrongDigest,/Decoded solution checksum/);
  const huge=Buffer.from(bytes);
  huge.writeUInt32LE(0xffffffff,76);
  reject(huge,/length/i);
});

test("an empty automatic field restores from an isolated remote and refuses remote corruption",t=>{
  const remote=temporaryDir(), task=setup(t,"automatic",remote);
  task.read(()=>field(0),0);
  rmSync(task.file);
  assert.deepEqual(task.read(assert.fail,0),field(0));
  rmSync(task.file);
  writeFileSync(join(remote,"solutions","automatic",task.key),"truncated");
  assert.throws(()=>task.read(assert.fail,0),/corrupt/i);
  assert.ok(!existsSync(task.file));
});

test("reject metadata that loses its prototype during serialization before publication",t=>{
  const task=setup(t);
  class Owner { id = 7; }
  const value=field(2);
  value.owners=[new Owner()];
  assert.throws(()=>task.read(()=>value,2),/verification/);
  assert.ok(!existsSync(task.file));
});

test("a competing field differing in just one column blocks further hits",t=>{
  const task=setup(t);
  assert.throws(()=>task.read(()=>{
    task.read(()=>field(3),3);
    const value=field(3);
    value.from[2]=42;
    return value;
  },3),/Conflicting/);
  assert.throws(()=>task.read(assert.fail,3),/Conflicting/);
});
