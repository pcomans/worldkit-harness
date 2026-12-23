// Synthetic geography, installed pinned assets, two local upstreams and
// an in-memory publisher. The machine lock surrounds both builds.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { digest, fileDigest, inventory } from "../../pipeline/lib/file-inventory.mjs";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { lockedBuild, mainBuild } from "../../tools/main-build.mjs";
import { checkPackage, signCapture } from "../../tools/lib/release-windows.mjs";
import { uploadWindows } from "../../tools/lib/window-publisher.mjs";
import { EAST_CELL } from "../fixtures/world-place.mjs";
import { fixture } from "./incremental.mjs";

refuseUnlessLocked();
const repo=resolve(import.meta.dirname,"../..");
using work=mkdtempDisposableSync(join(resolve(process.env.WK_SCRATCH),"mesh-release-"));
const root=work.path;
process.env.WK_CACHE_ROOT=join(root,"cache");
process.env.WK_CACHE_REMOTE="";
process.env.WK_PUBLIC_BUILD_CACHE="off";
process.env.npm_config_offline="true";
const objects=join(root,"cache/objects");
mkdirSync(objects,{recursive:true});
const git=(cwd,...args)=>execFileSync("git",["-c","user.name=fixture","-c","user.email=test@example.invalid",
  "-c","commit.gpgSign=false",...args],{cwd,encoding:"utf8"}).trim();
function clone(name,prepare) {
  const dir=join(root,name+"-up"), local=join(root,name);
  mkdirSync(dir);
  git(dir,"init","-q","-b","main");
  prepare(dir);
  git(dir,"add","-f",".");
  git(dir,"commit","-qm","fixture");
  git(root,"clone","-q",dir,local);
  return local;
}
const harness=clone("builder",dir=>{
  for (const path of git(repo,"ls-files","--","package.json","package-lock.json","pipeline","game","tools").split("\n")) {
    mkdirSync(dirname(join(dir,path)),{recursive:true});
    copyFileSync(join(repo,path),join(dir,path));
  }
});
const bin="game/addons/meshopt_decoder/bin";
cpSync(join(repo,bin),join(harness,bin),{recursive:true});
const places=clone("world",dir=>{
  const input=join(dir,"input");
  fixture(input,"baseline");
  copyFileSync(join(repo,"assets.lock.json"),join(dir,"assets.lock.json"));
  const place=JSON.parse(readFileSync(join(input,"place.json")));
  const files={};
  for (const field of ["terrain","osm"]) {
    const name=place[field], file=join(input,name);
    files[name]=fileDigest(file);
    renameSync(file,join(objects,files[name]));
    place[field]="data/"+name;
  }
  writeFileSync(join(input,"place.json"),JSON.stringify(place));
  writeFileSync(join(input,"sources.json"),"{}");
  writeFileSync(join(input,"downloads.lock.json"),JSON.stringify({sources:digest("{}"),files}));
});
async function run(captureMeshes) {
  const options={harness,places,place:"input",start:EAST_CELL,data:objects,captureMeshes,
    store:join(root,captureMeshes?"capture":"ordinary"),
    command(src,p,out,flags) {
      const cmd=lockedBuild(src,p,out,"fixture",flags,captureMeshes);
      return cmd.slice(cmd.indexOf("--")+1);
    }};
  const result=await mainBuild(options);
  if (result.state==="failed") {
    const log=join(result.dir,"build.err.log");
    if (existsSync(log)) console.error(readFileSync(log,"utf8").slice(-1500));
  }
  assert.equal(result.state,"built",result.why);
  if (captureMeshes) await assert.rejects(mainBuild(options),/fresh empty store/);
  return result.dir;
}
const ordinary=await run(false);
const previous=inventory(join(root,"cache/solutions"));
const joined=await run(true);
assert.deepEqual(inventory(join(root,"cache/solutions")),previous);
assert.deepEqual(inventory(join(joined,"out/tiles")),inventory(join(ordinary,"out/tiles")));
assert(!existsSync(join(ordinary,"meshes")));
const {windows}=JSON.parse(readFileSync(join(joined,"meshes/inventory.json")));
assert.equal(windows.length,45);
assert(windows.every(w=>w.source==="computed"));
const approval={receipt:fileDigest(join(joined,"complete.json")),expires:Date.now()+60000,
  areas:[{generation:1,windows:windows.map(({name,key,sha})=>({name,key,sha}))}]};
const {publicKey,privateKey}=generateKeyPairSync("ed25519");
const pin={url:"https://demo.public.blob.vercel-storage.com/build-cache/v1/",minimum:1,publicKey:publicKey.export({type:"spki",format:"pem"})};
const out=join(root,"signed");
signCapture(joined,approval,out,privateKey,pin);
const remote=new Map();
await checkPackage(joined,out,pin).upload((files,key)=>uploadWindows({
  async read(path) { return remote.get(path); },
  async write(path,bytes) { remote.set(path,{bytes,etag:digest(bytes)}); }
},files,key));
assert.equal(remote.size,3);
console.log("Identical tiles, 45 computed meshes, ordinary cache unchanged, three synthetic writes.");
