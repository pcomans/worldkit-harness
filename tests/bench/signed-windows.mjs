// Disposable synthetic rehearsal. No public endpoint, accounts, shared
// machine cache, or publisher credentials. Run under the machine lock.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { fileDigest, inventory, member } from "../../pipeline/lib/file-inventory.mjs";
import { build, fixture } from "./incremental.mjs";
import { buildDiagnostics } from "./fixture-transfer.mjs";
import { trustId } from "../../pipeline/lib/window-bundles.mjs";
import { signApprovedArea, uploadWindows } from "../../tools/lib/window-publisher.mjs";

refuseUnlessLocked();
const dense = process.argv[2]==="--dense";
const faults = process.argv[2]==="--faults";
assert.equal(process.argv.length,dense || faults ? 3 : 2);
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH),"signed-"));
console.log(root);
const log = join(root,"server.jsonl");
writeFileSync(log,"");
const rows = file => readFileSync(file,"utf8").split("\n").filter(Boolean).map(line=>JSON.parse(line));
const runtime = fileDigest(process.execPath);
const solutions = cache => join(root,cache,"solutions");
function run(name,edit,config,cache=name+"-cache",policy) {
  const dir = join(root,name);
  fixture(join(dir,"input"),edit,{ripple:dense});
  if (edit==="strict") {
    const path = join(dir,"input/place.json");
    const place = JSON.parse(readFileSync(path));
    place.grading = {...place.grading,drivable_crossfall:0.001};
    writeFileSync(path,JSON.stringify(place));
  }
  if (config) writeFileSync(join(dir,"fixture.json"),JSON.stringify(config));
  const before = rows(log).length;
  const result = build(root,name,cache,true,false,config?"bundle":"",policy,edit==="strict"?1:0);
  const events = config ? rows(join(dir,"events.jsonl")) : [];
  const requests = rows(log).slice(before);
  const hits = events.filter(e=>e.bytes);
  const used = hits.reduce((n,e)=>n+e.bytes,0);
  const transferred = requests.reduce((n,r)=>n+r.bytes,0);
  const payload = requests.filter(r=>r.path.startsWith("objects/")).reduce((n,r)=>n+r.bytes,0);
  const summary = {name,ms:Math.round(result.elapsedMs),hits:hits.length,requests:requests.length,
    transferred,used,unused:payload ? payload-used : 0};
  console.log(JSON.stringify(summary));
  const lines=buildDiagnostics(dir);
  const diagnostics=lines.filter(line=>!line.startsWith("WK_PUBLIC_BUILD_CACHE=") &&
    !/^Contributor mesh [0-9/]+ (hit|miss)$/.test(line) &&
    line!=="Window service unavailable, computing missing meshes locally");
  return {result,events,requests,summary,diagnostics,lines};
}
function parity(a,b) {
  for (const field of ["inputs","generated","files","evidence"])
    assert.deepEqual(a.result[field],b.result[field],field);
  assert.deepEqual(a.diagnostics,b.diagnostics);
}
const seed = run("seed","baseline",{seed:true});
parity(seed,run("baseline","baseline"));
const store = solutions("seed-cache");
assert.equal(seed.events.length,45);
assert.equal(new Set(seed.events.map(e=>e.key)).size,45);
assert.deepEqual(seed.events.map(e=>e.key+".window").sort(),readdirSync(store).filter(f=>f.endsWith(".window")).sort());
const entries = seed.events.map(({name,key,runtime:producer,bytes})=>{
  assert.equal(producer,runtime);
  assert.equal(bytes,0);
  return {name,key,sha:fileDigest(member(store,key+".window"))};
});
const {privateKey,publicKey} = generateKeyPairSync("ed25519");
const signed = signApprovedArea(store,{runtime,failures:[],windows:seed.events},entries,{runtime,privateKey,generation:1,expires:Date.now()+3600000});
const files = new Map();
await uploadWindows({
  async read(path) { if (files.has(path)) return {bytes:files.get(path)}; },
  async write(path,bytes) { assert(!files.has(path)); files.set(path,bytes); }
},signed,publicKey);
const fault = new Int32Array(new SharedArrayBuffer(4));
const server = new Worker(new URL("./bundle-server.mjs",import.meta.url),{workerData:{files,log,fault}});
try {
  const [port] = await once(server,"message");
  const config = {port,publicKey:publicKey.export({type:"spki",format:"pem"})};
  const report = [];
  if (faults) {
    const strict = run("strict-cold","strict");
    const restored = run("strict-reader","strict",config);
    parity(strict,restored);
    assert.equal(restored.summary.hits,45);
    const failed = restored.result.evidence.fit.gate.undrivable;
    assert.ok(failed.some(f=>f.measure==="crossfall"));
    assert.ok(restored.diagnostics.some(line=>line.startsWith("the build fails:")));
    console.log("Identical undrivable readings",failed.length);
    Atomics.store(fault,0,1);
    const outage = run("outage","baseline",config);
    parity(seed,outage);
    assert.deepEqual(outage.requests.map(r=>r.status),[503]);
    assert.ok(outage.lines.some(line=>line.includes("unavailable")));
    assert.equal(outage.summary.hits,0);
    assert.equal(readdirSync(solutions("outage-cache")).filter(name=>name.endsWith(".window")).length,45);
    report.push(strict.summary,restored.summary,outage.summary);
    for (const [mode,name,pattern] of [
      [2,"bad-index",/Wrong window index signature/],
      [3,"bad-object",/Wrong window bundle digest/],
      [4,"truncated",/Incomplete signed cache response/],
    ]) {
      Atomics.store(fault,0,mode);
      const before = rows(log).length;
      assert.throws(()=>run(name,"baseline",config),assert.AssertionError);
      const output = readFileSync(join(root,name,"build.log"),"utf8");
      assert.match(output,pattern);
      assert.doesNotMatch(output,/(Saved|Reused) window solution/);
      assert.equal(rows(log).length-before,mode===2 ? 1 : 2);
      const imports = inventory(join(root,name+"-cache","public-windows",trustId(publicKey)));
      const trusted = [...files].filter(([key])=>key.startsWith("indexes/"));
      assert.deepEqual(Object.keys(imports),mode===2 ? [] : trusted.map(([key])=>key.slice(8)+"/1").sort());
      if (mode!==2) for (const [key,bytes] of trusted)
        assert.deepEqual(readFileSync(join(root,name+"-cache","public-windows",trustId(publicKey),key.slice(8),"1")),bytes);
      assert.equal(readdirSync(solutions(name+"-cache")).filter(path=>path.endsWith(".window")).length,0);
      console.log(name,"rejected");
    }
    Atomics.store(fault,0,0);
    const recovered = run("recovered","baseline",config,"truncated-cache");
    parity(seed,recovered);
    assert.equal(recovered.summary.hits,45);
    report.push(recovered.summary);
  } else for (const [edit,expected] of dense ? [["multi",45]] : [["multi",45],["edge",36]]) {
    const cold = run(edit+"-cold",edit);
    const cache = edit+"-reader";
    const trial = run(edit+"-trial",edit,config,cache);
    parity(cold,trial);
    assert(trial.lines.includes("WK_PUBLIC_BUILD_CACHE=on"));
    assert.equal(trial.summary.hits,expected);
    assert.equal(readdirSync(solutions(cache)).filter(f=>f.endsWith(".window")).length,45-expected);
    assert.ok(trial.requests.length>0 && trial.requests.length<expected);
    for (const {path,method,status} of trial.requests) {
      assert.ok(files.has(path));
      assert.equal(method,"GET");
      assert.equal(status,200);
    }
    assert.equal(new Set(trial.requests.map(r=>r.path)).size,trial.requests.length);
    const offline = run(edit+"-offline",edit,config,cache,"off");
    parity(cold,offline);
    assert(offline.lines.includes("WK_PUBLIC_BUILD_CACHE=off"));
    assert.equal(offline.requests.length,0);
    assert.equal(offline.summary.hits,expected);
    report.push(cold.summary,trial.summary,offline.summary);
    if (dense) {
      const pairs = [[cold,trial]];
      for (const i of [1,2]) {
        const empty = () => run("cold-"+i,edit);
        const read = () => run("transfer-"+i,edit,config);
        const pair = i===1 ? [read(),empty()].reverse() : [empty(),read()];
        const [control,imported] = pair;
        parity(cold,control);
        parity(control,imported);
        assert.equal(imported.summary.hits,expected);
        assert.deepEqual(imported.requests,trial.requests);
        pairs.push(pair);
        report.push(control.summary,imported.summary);
      }
      const median = f=>pairs.map(f).sort((a,b)=>a-b)[1];
      console.log("Dense medians",{
        cold:median(([a])=>a.summary.ms),imported:median(([,b])=>b.summary.ms),
        ratio:median(([a,b])=>b.summary.ms/a.summary.ms)
      });
    } else if (edit==="multi") {
      const disabled = run("disabled",edit,config,"disabled-cache","off");
      assert.equal(disabled.requests.length,0);
      assert.equal(disabled.summary.hits,0);
      assert.equal(readdirSync(solutions("disabled-cache")).filter(f=>f.endsWith(".window")).length,45);
      parity(cold,disabled);
      report.push(disabled.summary);
    }
  }
  writeFileSync(join(root,"report.json"),JSON.stringify(report,null,2));
} finally {
  await server.terminate();
}
