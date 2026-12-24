// Compare the ordinary CLI to cold builds and an uncached mesher control.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, constants, cpSync, mkdirSync, mkdtempSync, mkdtempDisposableSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { pathToFileURL } from "node:url";
import { inventory } from "../../pipeline/lib/file-inventory.mjs";
import { windowSavings, buildDiagnostics, verifyColdWindows, fixtureReader, transferMs, usedWindows } from "./fixture-transfer.mjs";
import { build, fixture } from "./incremental.mjs";

refuseUnlessLocked();
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH),"local-windows-"));
console.log(root);
function run(edit, cache, hits) {
  const name = edit+"-"+cache;
  fixture(join(root,name,"input"),edit);
  const result = build(root,name,cache,true);
  const log = readFileSync(join(root,name,"build.log"),"utf8");
  const calls = [...log.matchAll(/(Saved|Reused) window solution ([a-f0-9]{12})/g)];
  assert.equal(calls.length,45);
  assert.equal(new Set(calls.map(m=>m[2])).size,45);
  assert.equal(calls.filter(m=>m[1]==="Reused").length,hits);
  if (edit === "multi" && cache === "warm") {
    for (const stage of ["roads","field","automatic"]) assert.ok(log.includes("Reused "+stage+" solution"));
  }
  console.log(name, hits, Math.round(result.elapsedMs));
  return result;
}
const transfer = process.argv[2] === "--transfer";
assert.equal(process.argv.length, transfer ? 3 : 2);
if (transfer) await compareCheckouts();
else local();

function local() {
  const base = run("baseline","warm",0);
  for (const [edit,hits] of [["multi",45],["edge",36],["revert",45]]) {
    const actual = run(edit,"warm",hits);
    const clean = edit==="revert" ? base : run(edit,"cold-"+edit,0);
    const compare = other => {
      for (const key of ["inputs","files","generated","evidence"]) assert.deepEqual(actual[key],other[key],key);
    };
    compare(clean);
    if (edit === "edge") {
      fixture(join(root,"raw","input"),edit);
      const raw = build(root,"raw","uncached");
      assert.equal(raw.timing.calls.meshTile,45);
      assert.doesNotMatch(readFileSync(join(root,"raw","build.log"),"utf8"), /window solution/);
      compare(raw);
    }
  }
}

// This checkout's code and installed assets at `dir`, a repository of its own with nothing committed.
function copyOfCheckout(dir) {
  const own=new URL("../../",import.meta.url).pathname;
  for (const name of ["tools","pipeline","tests","assets","player/streets","package.json","package-lock.json","assets.lock.json",".gitignore"])
    cpSync(join(own,name),join(dir,name),{recursive:true,mode:constants.COPYFILE_FICLONE,
      filter:path=>!/(^|\/)(node_modules|target)(\/|$)/.test(path.slice(own.length))});
  symlinkSync(realpathSync(join(own,"node_modules")),join(dir,"node_modules"));
  execFileSync("git",["init","-q"],{cwd:dir});
  return dir;
}

// A seed producer, a contributor and an independent cold control. All
// three use the same installed npm bytes but different source paths.
async function compareCheckouts() {
  using copies = mkdtempDisposableSync(join(root,"copies-"));
  async function checkout(name) {
    const path = copyOfCheckout(join(copies.path,name));
    return import(pathToFileURL(join(path,"tests/bench/incremental.mjs")));
  }
  const contributor = await checkout("contributor");
  const control = await checkout("control");
  const execute = (cli, name, edit, ripple) => {
    cli.fixture(join(root,name,"input"),edit,{ripple});
    const result = cli.build(root,name,name+"-cache",true);
    const log = readFileSync(join(root,name,"build.log"),"utf8");
    for (const stage of ["roads","field","automatic"]) assert.ok(log.includes("Saved "+stage+" solution"));
    const store = join(root,name+"-cache","solutions");
    const files = inventory(store);
    const windows = Object.keys(files).filter(path => path.endsWith(".window"));
    if (cli === control || cli.build === build) verifyColdWindows(log,windows);
    return {...result,log,store,windows,filesInCache:files,diagnostics:buildDiagnostics(join(root,name))};
  };
  function parity(a,b) {
    assert.deepEqual(a.diagnostics,b.diagnostics);
    for (const key of ["inputs","generated","files","evidence"]) assert.deepEqual(a[key],b[key],key);
  }
  const report = [];
  for (const ripple of [false,true]) {
    const kind = ripple ? "ripple" : "plain";
    const seed = execute({fixture,build},kind+"-seed","baseline",ripple);
    parity(seed,execute(control,kind+"-verify","baseline",ripple));
    assert.equal(seed.windows.length,45);
    const catalog = Object.fromEntries(seed.windows.map(file=>[file,seed.filesInCache[file]]));
    const index = Buffer.byteLength(JSON.stringify(catalog));
    const prepare = name => {
      const store = join(root,name+"-cache","solutions");
      mkdirSync(store,{recursive:true,mode:0o700});
      const reader = fixtureReader(seed.store,catalog);
      for (const file of seed.windows) assert.ok(reader.restore("window",file.slice(0,-7),join(store,file)));
      return reader.requests;
    };
    for (const edit of (ripple ? ["multi"] : ["multi","edge"])) {
      for (let trial=0;trial<3;trial++) {
        const name = [kind,edit,trial].join("-");
        const requests = prepare(name);
        const cold = () => execute(control,name+"-cold",edit,ripple);
        const read = () => execute(contributor,name,edit,ripple);
        let a, b;
        if (trial%2) { a = cold(); b = read(); }
        else { b = read(); a = cold(); }
        parity(a,b);
        const used = usedWindows(requests,b.log,a.windows);
        assert.equal(used.length,edit==="multi"?45:36);
        assert.deepEqual(b.windows,[...new Set([...seed.windows,...a.windows])].sort());
        const copy = used.reduce((sum,r)=>sum+r.copyMs,0);
        const preload = requests.reduce((sum,r)=>sum+r.copyMs,0);
        const row = {kind,edit,trial,preload,cli:b.elapsedMs,hits:used.length,bytes:used.reduce((sum,r)=>sum+r.bytes,0),
          cold:a.elapsedMs, read:b.elapsedMs+copy, index, copy,
          fast:b.elapsedMs+copy+transferMs(index,used,100,10),
          slow:b.elapsedMs+copy+transferMs(index,used,20,50)};
        report.push(row);
        console.log(JSON.stringify(row));
        writeFileSync(join(root,"transfer.json"),JSON.stringify(report,null,2));
      }
      console.log(kind, edit, windowSavings(report.slice(-3)));
    }
    if (!ripple) {
      // A valid archive under the wrong name still has a valid stored checksum.
      prepare("swapped");
      const store = join(root,"swapped-cache","solutions");
      for (const file of seed.windows)
        writeFileSync(join(store,file),readFileSync(join(seed.store,seed.windows[(seed.windows.indexOf(file)+1)%seed.windows.length])));
      assert.throws(()=>execute(contributor,"swapped","multi",false),/Wrong solution key/);
    }
  }
  appendFileSync(join(copies.path,"contributor/pipeline/lib/far-mesh.mjs"),"\n// changed producer\n");
  const name = "changed-source";
  const store = join(root,name+"-cache","solutions");
  mkdirSync(store,{recursive:true,mode:0o700});
  const source = join(root,"plain-seed-cache","solutions");
  const reader = fixtureReader(source,inventory(source));
  for (const file of Object.keys(inventory(source)).filter(path=>path.endsWith(".window")))
    assert.ok(reader.restore("window",file.slice(0,-7),join(store,file)));
  const changed = execute(contributor,name,"multi",false);
  assert.equal((changed.log.match(/Saved window solution/g)??[]).length,45);
  assert.equal(changed.windows.length,90);
  parity(changed,execute(control,"unchanged-source","multi",false));
}
