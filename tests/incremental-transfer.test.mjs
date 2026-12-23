import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempDisposableSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { fixtureReader, transferMs } from "./bench/fixture-transfer.mjs";

test("the fixture consumer copies exact hits only and never installs a changed object", () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "fixture-transfer-"));
  const key = "a".repeat(64), name = key + ".roads";
  const path = join(root.path, name), target = join(root.path,"new");
  const catalog = { [name]:digest("original") };
  const { restore, requests } = fixtureReader(root.path, catalog);
  writeFileSync(path,"original");
  assert.equal(restore("field", key, target), false);
  assert.ok(!existsSync(target));
  assert.equal(restore("roads", key, target), true);
  assert.equal(readFileSync(target,"utf8"),"original");
  assert.throws(()=>restore("roads", key, target),/EEXIST/);
  assert.deepEqual(requests.map(({stage,bytes})=>[stage,bytes]), [["field",0],["roads",8]]);
  writeFileSync(path,"modified");
  assert.equal(readFileSync(target,"utf8"),"original");
  const other = target+"2";
  assert.throws(()=>restore("roads", key, other), /digest/);
  assert.ok(!existsSync(other));
  assert.throws(()=>restore("roads", "../file", other),/address/);
});

test("a local index avoids a network request on every absent candidate", () => {
  const calls = [{bytes:125000},{bytes:0},{bytes:250000}];
  assert.equal(transferMs(125000,calls,10,30),490);
  assert.equal(transferMs(10,[],1,50),50.08);
  assert.throws(()=>transferMs(10,calls,0,30),/bandwidth/);
});

test("a benchmark hit cannot hide extra computation even when output bytes agree", async () => {
  const {verifyWork} = await import("./bench/fixture-transfer.mjs");
  const profile = {requests:[{stage:"field",bytes:33}], timing:{calls:{}},
    meshMisses:[],computed:{terrain:[],stage:[],glb:[]}};
  verifyWork(profile,"baseline");
  profile.timing.calls["compute.field"]=1;
  assert.throws(()=>verifyWork(profile,"baseline"),/count for field/);
});

test("regional transfer saves six tasks after paint and misses all six after a survey edit", async () => {
  const {verifyRegional} = await import("./bench/fixture-transfer.mjs");
  const requests = ["roads","field","automatic","terrain","terrain","terrain"].map(stage=>({stage,bytes:2}));
  const calls = {tileStage:45,tileGlb:45};
  const profile = {requests,timing:{calls},computed:{terrain:[],stage:Array(45),glb:Array(45)}};
  verifyRegional(profile,"finish");
  assert.throws(()=>verifyRegional(profile,"edge"),/Unexpected/);
  for(const r of requests) r.bytes=0;
  calls.meshTile=45;
  profile.computed.terrain=[1,3,4];
  for(const name of ["roads","field","automatic"]) calls["compute."+name]=1;
  verifyRegional(profile,"edge");
  requests.push({stage:"stage",bytes:1});
  assert.throws(()=>verifyRegional(profile,"edge"),/Unexpected/);
});

test("price only observed window hits and reject ambiguous abbreviated keys", async () => {
  const { usedWindows } = await import("./bench/fixture-transfer.mjs");
  const first = "a".repeat(64), second = "b".repeat(64);
  const requests = [{key:first,stage:"window",bytes:51},{key:second,stage:"window",bytes:17}];
  const log = "Reused window solution "+second.slice(0,12)+"\nSaved window solution cccccccccccc\n";
  const cold = [second+".window","c".repeat(64)+".window"];
  assert.deepEqual(usedWindows(requests,log,cold), [requests[1]]);
  assert.throws(()=>usedWindows(requests,log,[first+".window"]), /unexpected/i);
  assert.throws(()=>usedWindows([...requests,{...requests[1],key:"b".repeat(63)+"c"}],log,cold), /ambiguous/i);
  assert.throws(()=>usedWindows(requests,log+log,cold), /unexpected/i);
  assert.throws(()=>usedWindows(requests,"",cold), /unexpected/i);
});

test("a cold control must save every expected window even if both builds omit the same task", async () => {
  const { verifyColdWindows } = await import("./bench/fixture-transfer.mjs");
  const keys = Array.from({length:45},(_,i)=>i.toString(16).padStart(12,"0")+"c".repeat(52)+".window");
  const log = keys.map(key=>"Saved window solution "+key.slice(0,12)+"\n").join("");
  assert.throws(()=>verifyColdWindows(log.slice(0,-35),keys.slice(0,44)), /45/);
  assert.throws(()=>verifyColdWindows(log.replace("Saved","Reused"),keys), /Unexpected/);
  verifyColdWindows(log,keys);
});

test("a faster median cannot hide a majority of slow paired edits", async () => {
  const { windowSavings } = await import("./bench/fixture-transfer.mjs");
  const rows = [[100,110],[200,90],[50,60]].map(([cold,read],trial)=>({
    trial,kind:"plain",edit:"edge",cold,read,fast:read+1,slow:read+10
  }));
  const result = windowSavings(rows);
  assert.equal(result.read.ms,90);
  assert.equal(result.read.pairedRatio,1.1);
  assert.equal(result.read.slower,2);
  assert.equal(result.read.passes,false);
  assert.throws(()=>windowSavings(rows.slice(0,2)),/three/);
  assert.throws(()=>windowSavings([...rows.slice(0,2),rows[1]]),/three/);
});
