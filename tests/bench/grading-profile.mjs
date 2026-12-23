// Gate 0. Only generated two-cell inputs, in a fresh scratch directory.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { fixture, build } from "./incremental.mjs";

refuseUnlessLocked();
process.env.WK_PROFILE_GRADING = "1";
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH), "grading-"));
console.log(root);
const rows = [];
const refs = new Map();
for (let trial = 0; trial < 3; trial++) {
  for (const name of ["cleanEdge","clean","cold","warm","edge","revert"]) {
    const edit = name === "edge" || name === "cleanEdge" ? "edge" : "baseline";
    const id = trial + "-" + name;
    fixture(join(root,id,"input"),edit);
    const r = build(root,id,name.startsWith("clean") ? id+"-cache" : trial+"-cache",name.startsWith("clean"));
    const {inputs,generated,files,evidence,elapsedMs,timing,keys} = r;
    const output = {inputs,generated,files,evidence};
    if (!refs.has(edit)) refs.set(edit,output);
    assert.deepEqual(output,refs.get(edit));
    if (timing) {
      const miss = name === "cold" || name === "edge";
      for (const stage of ["roads","field","automatic"]) {
        assert.equal(timing.calls["cache."+stage],1);
        assert.equal(timing.calls["compute."+stage] ?? 0,Number(miss));
      }
      for (const phase of ["drawPart","placeRuns","assembly","sampling","minimumDegreeOrder","cholesky","constrainedSolve","raise","lower"])
        assert.equal((timing.total[phase] ?? 0)>0,miss,phase);
      if (name === "edge") assert.notDeepEqual(files,refs.get("baseline").files);
    }
    rows.push({trial,name,elapsedMs,timing,keys});
    console.log(id,Math.round(elapsedMs));
  }
}
// Repeat the uninstrumented baseline with its own populated cache.
for (let trial = 0; trial < 3; trial++) {
  const id = trial+"-ordinaryWarm";
  fixture(join(root,id,"input"),"baseline");
  const {inputs,generated,files,evidence,elapsedMs} = build(root,id,trial+"-clean-cache",true);
  assert.deepEqual({inputs,generated,files,evidence},refs.get("baseline"));
  const log = readFileSync(join(root,id,"build.log"),"utf8");
  const runs = rows.filter(row => row.trial === trial);
  const baseline = runs.find(row => row.name === "cold").keys;
  const edited = runs.find(row => row.name === "edge").keys;
  for (const row of runs) {
    if (row.name === "warm" || row.name === "revert") assert.deepEqual(row.keys,baseline);
  }
  for (const stage of ["roads","field","automatic"]) {
    assert.notEqual(edited[stage],baseline[stage]);
    assert.ok(log.includes("Reused "+stage+" solution "+baseline[stage].slice(0,12)));
  }
  rows.push({trial,name:"ordinaryWarm",elapsedMs});
  console.log(id,Math.round(elapsedMs));
}
writeFileSync(join(root,"grading.json"),JSON.stringify({node:process.version,rows},null,2),{flag:"wx"});
