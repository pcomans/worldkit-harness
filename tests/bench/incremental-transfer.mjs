// Gate 1. All fixtures, inventory and local caches belong to this invocation.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { inventory } from "../../pipeline/lib/file-inventory.mjs";
import { compare } from "./incremental-analysis.mjs";
import { EAST_CELL } from "../fixtures/world-place.mjs";
import { fixture, build } from "./incremental.mjs";
import { transferMs, verifyWork, verifyRegional } from "./fixture-transfer.mjs";

refuseUnlessLocked();
const paint = process.argv[2] === "--paint";
const regional = paint || process.argv[2] === "--regional";
assert.equal(process.argv.length,regional ? 3 : 2);
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH),"transfer-"));
console.log(root);
const run = (edit,name,mode) => {
  fixture(join(root,name,"input"),edit);
  const cache = name+"-cache";
  assert.ok(!existsSync(join(root,cache)));
  const trial = regional ? (mode==="read" ? "regional-read" : "regional") : (mode==="read" ? "transfer" : "");
  const b = build(root,name,cache,mode==="clean",mode==="clean" ? false : "finish",trial);
  return {...b,name};
};
const diagnostics = name => buildDiagnostics(join(root,name));
function parity(a,b) {
  assert.deepEqual(diagnostics(a.name),diagnostics(b.name));
  for (const key of ["inputs","generated","files","evidence"]) assert.deepEqual(a[key],b[key],key);
  for (const path of Object.keys(a.files)) {
    const file = r=>readFileSync(join(root,r.name,"out/tiles",path));
    assert.ok(file(a).equals(file(b)),path);
  }
}
const baseline = run("baseline","baseline","clean");
const seed = run("baseline","seed","seed");
parity(seed,baseline);
const producer = join(root,"seed-cache/solutions");
const catalog = inventory(producer);
const index = JSON.stringify(catalog);
const indexBytes = Buffer.byteLength(index);
writeFileSync(join(root,"catalog.json"),index,{flag:"wx"});
if (regional) assert.equal(Object.keys(catalog).length,6);
const report = {regional, indexBytes, entries:Object.keys(catalog).length, rows:[]};
if (paint) {
  // Invalid input must be rejected by the ordinary resolver before any
  // task can be restored. Compare the refusal, excluding stack traces.
  const refused = mode => {
    const name = "invalid-"+mode;
    assert.throws(()=>run("invalid",name,mode));
    const log = diagnostics(name);
    const reason = log.filter(line=>line.includes("invalid-paint"));
    assert.ok(reason.length>0,log.slice(-10).join("\n"));
    assert.ok(!existsSync(join(root,name+"-cache","solutions")));
    return reason;
  };
  assert.deepEqual(refused("read"),refused("clean"));
}
const edits = paint ? ["multi","resize","remove"] : ["baseline","finish","edge"];
for (let i=0; i<3; ++i) {
  for (let j=0; j<edits.length; ++j) {
    const edit = edits[(i+j)%edits.length], name=edit+"-"+i;
    // Rotate the three arms independently of the order of edits. Each
    // arm runs first, second and last exactly once per edit.
    const modes = ["clean","empty","read"];
    const samples = {};
    for (let slot=0; slot<3; ++slot) {
      const mode = modes[(i+edits.indexOf(edit)+slot)%3];
      samples[mode] = run(edit,name+"-"+mode,mode);
    }
    const {read:a,clean:b,empty} = samples;
    parity(a,b);
    parity(empty,b);
    assert.equal(empty.timing.calls.meshTile,45);
    assert.equal(empty.computed.stage.length,45);
    assert.equal(empty.computed.glb.length,45);
    for (const stage of ["roads","field","automatic"]) assert.equal(empty.timing.calls["compute."+stage],1);
    if (edit==="baseline") parity(a,baseline);
    if (paint) {
      assert.notDeepEqual(a.files,baseline.files);
      if (edit==="multi") {
        assert.deepEqual(compare(baseline.inputs,a.inputs),
          ["w310","w330"].map(id=>"world/"+EAST_CELL+"/buildings/"+id+"/look.json"));
        assert.deepEqual(a.keys,seed.keys);
        assert.deepEqual(a.ground,seed.ground);
      }
    }
    assert.deepEqual(inventory(producer),catalog);
    const {requests,timing} = a;
    const hits = requests.filter(r=>r.bytes>0);
    const byStage = {};
    for (const {stage,bytes} of hits) {
      const item = byStage[stage] ??= {objects:0,bytes:0};
      item.objects++;
      item.bytes+=bytes;
    }
    const ids = new Set(requests.map(r=>r.key+"."+r.stage));
    assert.equal(ids.size,requests.length);
    assert.equal(hits.length,[...ids].filter(id=>Object.hasOwn(catalog,id)).length);
    if (!regional) assert.ok(hits.length>0);
    assert.equal(timing.calls.writeTile,45);
    assert.ok(a.checkedPairs>0);
    for (const step of ["checkRoads","checkDrive","writeWorldTree","reviewIssues","writeStats","buildResult"])
      assert.equal(timing.calls[step],1,step);
    const misses = requests.filter(r=>!r.bytes);
    if (regional) verifyRegional(a,edit);
    else {
      assert.equal(misses.length,{baseline:0,finish:10,edge:27}[edit]);
      verifyWork(a,edit);
    }
    if (!regional && edit==="edge") {
      assert.equal(misses.filter(r=>r.stage==="window").length,9);
      assert.equal(hits.filter(r=>r.stage==="window").length,36);
    }
    const row = { edit, i, order:Object.keys(samples), cleanMs:b.elapsedMs, emptyMs:empty.elapsedMs, consumerMs:a.elapsedMs, objects:hits.length, byStage,
      bytes:hits.reduce((n,r)=>n+r.bytes,indexBytes), copyMs:hits.reduce((n,r)=>n+r.copyMs,0),
      misses:misses.length, fastMs:a.elapsedMs+transferMs(indexBytes,requests,100,10),
      slowMs:a.elapsedMs+transferMs(indexBytes,requests,20,50) };
    report.rows.push(row);
    console.log(edit,i,"clean, empty, consumer (ms)",...[b,empty,a].map(x=>Math.round(x.elapsedMs)));
    writeFileSync(join(root,"report.json"),JSON.stringify(report,null,2));
  }
}
