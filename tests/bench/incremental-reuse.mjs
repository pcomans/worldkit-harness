// Phase 1. Synthetic fixtures only. Every run has a fresh private cache.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inputKey } from "../../tools/main-build.mjs";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { inventory } from "../../pipeline/lib/file-inventory.mjs";
import { fixture, build } from "./incremental.mjs";

refuseUnlessLocked();
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH), "reuse-"));
console.log(root);
const results = {};
function run(name, cache, edit = "baseline", control = false) {
  fixture(join(root, name, "input"), edit);
  const b = build(root, name, cache, control, !control);
  const calls = b.timing?.calls ?? {};
  results[name] = { elapsedMs:b.elapsedMs, scope:b.rehearsal, meshes:calls.meshTile ?? 0,
    solves:["roads","field","automatic"].filter(s => calls["compute."+s]),
    meshCacheMs:b.timing?.total.meshCache, meshComputeMs:b.timing?.total.meshTile };
  console.log(name, JSON.stringify(results[name]));
  return b;
}
function parity(a,b) {
  assert.deepEqual(a.files,b.files);
  assert.deepEqual(a.generated,b.generated);
  assert.deepEqual(a.evidence,b.evidence);
  if (a.verdict) assert.deepEqual(a.verdict,b.verdict);
}
const reference = run("control","empty","baseline",true);
const cold = run("cold","local");
parity(reference,cold);
assert.equal(results.cold.meshes,45);
assert.equal(results.cold.solves.length,3);
const outer = harness => inputKey({harness,places:"fixture",place:"world-test",data:cold.inputs,toolchain:process.version,flags:["--grade"]});
assert.notEqual(outer("base"),outer("docs-only"));
function reused(name,cache) {
  const hit = run(name,cache);
  parity(cold,hit);
  assert.equal(hit.rehearsal,cold.rehearsal);
  assert.equal(hit.ordinal,45);
  assert.equal(results[name].meshes,0);
  assert.deepEqual(results[name].solves,[]);
}
reused("metadata","local");
const source = join(root,"local","solutions");
const before = performance.now();
cpSync(source,join(root,"copy","solutions"),{recursive:true});
const transferMs = performance.now()-before;
const files = Object.keys(inventory(source));
const bytes = files.reduce((n,f) => n+statSync(join(source,f)).size,0);
console.log({transferMs,bytes,objects:files.length});
reused("copied","copy");
const changed = run("edited","local","footprint");
assert.notEqual(changed.rehearsal,cold.rehearsal);
assert.equal(results.edited.meshes,45);
assert.equal(results.edited.solves.length,3);
parity(run("edited-control","fresh","footprint",true),changed);
writeFileSync(join(root,"report.json"),JSON.stringify({results,transferMs,bytes,objects:files.length},null,2));
