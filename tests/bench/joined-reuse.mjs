// Exercise the real joined-build receipt around the synthetic reuse probe.
// Both Git remotes are local. The harness fixture pins the working producer
// by digest and uses the existing installation, without copying game assets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { mainBuild } from "../../tools/main-build.mjs";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { inventory } from "../../pipeline/lib/file-inventory.mjs";
import { EAST_CELL } from "../fixtures/world-place.mjs";
import { fixture } from "./incremental.mjs";
import { scope } from "./reuse-scope.mjs";

refuseUnlessLocked();
const root = mkdtempSync(join(resolve(process.env.WK_SCRATCH), "joined-reuse-"));
console.log(root);
const git = (cwd, ...args) => execFileSync("git", ["-c","user.name=fixture","-c","user.email=test@example.invalid",
  "-c","commit.gpgSign=false",...args], {cwd,encoding:"utf8"}).trim();
function commit(dir) {
  git(dir,"add","-A");
  git(dir,"commit","-qm","fixture");
  return git(dir,"rev-parse","HEAD");
}
function repository(name, populate) {
  const upstream = join(root,name+"-upstream"), local = join(root,name);
  mkdirSync(upstream);
  git(upstream,"init","-q","-b","main");
  populate(upstream);
  const sha = commit(upstream);
  git(root,"clone","-q",upstream,local);
  return {local,upstream,sha};
}
const world = repository("world",dir => fixture(join(dir,"input"),"baseline"));
const expected = scope(["--grade","--start="+EAST_CELL],undefined,join(world.upstream,"input"));
const harness = repository("harness",dir => {
  writeFileSync(join(dir,"scope"),expected);
  writeFileSync(join(dir,"package.json"),'{"name":"synthetic","private":true}');
  writeFileSync(join(dir,"package-lock.json"),'{"name":"synthetic","lockfileVersion":3,"packages":{"":{"name":"synthetic"}}}');
});
const data = join(root,"data");
mkdirSync(data);
writeFileSync(join(data,"marker"),"synthetic");
const options = {
  harness:harness.local, places:world.local, place:"input", store:join(root,"store"), data, start:EAST_CELL,
  toolchain:{node:process.version,osmium:"unused"},
  env:{...process.env,WK_SCRATCH:root,WK_CACHE_ROOT:join(root,"cache"),WK_CACHE_REMOTE:"",WK_REHEARSE:"1",WK_ASSETS:""},
  command(src, place, out, flags) {
    assert.equal(readFileSync(join(src,"scope"),"utf8"),expected);
    // This recipe keeps its synthetic raster and map directly in the archive.
    cpSync(dirname(place),join(src,"input"),{recursive:true,filter:p => p !== join(dirname(place),"data")});
    assert.equal(flags[0],"--grade");
    return [process.execPath,join(import.meta.dirname,"incremental-profile.mjs"),join(src,"input/place.json"),out,...flags.slice(1)];
  },
};
const json = path => JSON.parse(readFileSync(path,"utf8"));
async function checked(revision) {
  const result = await mainBuild(options);
  assert.equal(result.state,"built",result.why);
  const receipt = json(join(result.dir,"complete.json"));
  assert.equal(receipt.key,result.key);
  assert.equal(receipt.harness,harness.sha);
  assert.equal(receipt.places,revision);
  assert.equal(receipt.verdict,"");
  const profile = json(join(result.dir,"src/profile.json"));
  assert.equal(profile.rehearsal,expected);
  assert.equal(profile.ordinal,45);
  return {key:result.key, calls:profile.timing.calls, tiles:inventory(join(result.dir,"out/tiles")), verdict:profile.verdict};
}
const first = await checked(world.sha);
assert.equal(first.calls.meshTile,45);
assert.equal((await mainBuild(options)).state,"reused");
writeFileSync(join(world.upstream,"README.md"),"metadata only");
const next = await checked(commit(world.upstream));
assert.notEqual(first.key,next.key);
for (const fn of ["meshTile","compute.automatic","compute.roads","compute.field"]) {
  assert.ok(first.calls[fn]);
  assert.equal(next.calls[fn] ?? 0,0);
}
assert.deepEqual(first.tiles,next.tiles);
assert.deepEqual(first.verdict,next.verdict);
console.log("Fresh metadata receipt, identical tiles and verdict, zero new solves and meshes.");
