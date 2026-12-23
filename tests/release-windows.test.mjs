import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempDisposableSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { digest, fileDigest } from "../pipeline/lib/file-inventory.mjs";
import { writeArchive } from "../pipeline/lib/solution-archive.mjs";
import { inputKey } from "../tools/main-build.mjs";
import { signCapture, checkPackage, requireHost } from "../tools/lib/release-windows.mjs";
const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const pin={url:"https://demo.public.blob.vercel-storage.com/build-cache/v1/",minimum:1,
  publicKey:publicKey.export({type:"spki",format:"pem"})};
function fixture(t) {
  const tmp=mkdtempDisposableSync(join(tmpdir(),"mesh-release-"));
  t.after(()=>tmp.remove());
  const receipt={harness:"a".repeat(40),places:"b".repeat(40),place:"demo",data:{sha256:digest("survey")},toolchain:{},flags:["--grade"],
    verdict:"",release:{assets:"c".repeat(40),downloads:digest("downloads"),files:{}}};
  receipt.key=inputKey(receipt);
  const root=join(tmp.path,receipt.key), dir=join(root,"meshes"), out=join(tmp.path,"signed");
  mkdirSync(dir,{recursive:true});
  const windows=["18/32/48","18/33/48"].map(name=>{
    const key=digest(name),file=join(dir,key+".window");
    writeArchive(file,key,"window",undefined,{vertices:[],triangles:[],worst:0,worstOf:new Map()});
    return {name,key,sha:fileDigest(file),source:"computed"};
  });
  const build={runtime:digest("runtime"),failures:[],windows};
  const write=()=>{
    writeFileSync(join(dir,"inventory.json"),JSON.stringify(build));
    receipt.meshInventory=fileDigest(join(dir,"inventory.json"));
    writeFileSync(join(root,"complete.json"),JSON.stringify(receipt));
    return {receipt:fileDigest(join(root,"complete.json")),expires:Date.now()+60000,
      areas:[{generation:1,windows:windows.map(({name,key,sha})=>({name,key,sha}))}]};
  };
  return {root,dir,out,receipt,build,write};
}
test("only reviewed whole areas from a successful fresh release can be signed",t=>{
  const {root,dir,out,build,receipt,write}=fixture(t);
  const sign=approval=>signCapture(root,approval,out,privateKey,pin);
  const partial=write();partial.areas[0].windows.pop();
  assert.throws(()=>sign(partial),/area/);
  build.windows[0].source="local";
  assert.throws(()=>sign(write()),/computed/);
  build.windows[0].source="computed";
  receipt.verdict="failed";
  assert.throws(()=>sign(write()),/successful/);
  receipt.verdict="";
  const approved=write();
  assert.throws(()=>sign({...approved,receipt:digest("different")}),/receipt/);
  writeFileSync(join(dir,build.windows[0].key+".window"),"corrupt");
  assert.throws(()=>sign(approved),/digest/);
});
test("signed package is bound to the joined receipt, exact files, host and trusted key",t=>{
  const {root,out,write,receipt}=fixture(t);
  const approved=write();
  assert.throws(()=>signCapture(root,approved,out,privateKey,null),/pin/);
  signCapture(root,approved,out,privateKey,pin);
  assert.equal(checkPackage(root,out,pin).files.size,2);
  assert.throws(()=>requireHost(pin,"https://other.public.blob.vercel-storage.com/object"),/host/);
  assert.throws(()=>checkPackage(root,out,{...pin,publicKey:generateKeyPairSync("ed25519").publicKey.export({format:"pem",type:"spki"})}),/signature/);
  receipt.finished="different";write();
  assert.throws(()=>checkPackage(root,out,pin),/receipt/);
  delete receipt.finished;write();
  writeFileSync(join(out,"private.txt"),"private");
  assert.throws(()=>checkPackage(root,out,pin),/Unexpected/);
});

test("documented signing arguments reach trust verification, preview and meshes cannot mix",async t=>{
  const {root,out,write}=fixture(t);
  const {spawnSync}=await import("node:child_process");
  const approval=join(root,"approved.json");
  writeFileSync(approval,JSON.stringify(write()));
  // Supply only a disposable verification key. Do not rely on whether
  // this checkout already has a release pin.
  const hook=join(root,"pin.mjs");
  const target=new URL("../pipeline/lib/window-source.mjs",import.meta.url).href;
  writeFileSync(hook,`import {registerHooks} from "node:module";
    registerHooks({load(url,context,next){
      if(url!==${JSON.stringify(target)}) return next(url,context);
      return {shortCircuit:true,format:"module",source:${JSON.stringify("export const source="+JSON.stringify(pin))}};
    }});`);
  const run=(...args)=>spawnSync(process.execPath,["--import",hook,"tools/world-release.mjs",...args],{
    input:privateKey.export({type:"pkcs8",format:"pem"}),encoding:"utf8",env:{PATH:process.env.PATH}});
  const args=run("sign-meshes",root,approval,out);
  assert.equal(args.status,0,args.stderr);
  assert.equal(checkPackage(root,out,pin).files.size,2);
  const mixed=run("publish",root,"store","game","new","--preview=example","--meshes="+out);
  assert.match(mixed.stderr,/either --preview/);
});

test("the signing job also refuses a general Vercel token",async()=>{
  const {spawnSync}=await import("node:child_process");
  const result=spawnSync(process.execPath,["tools/world-release.mjs","sign-meshes","fixture","approval","out"],{
    input:"",encoding:"utf8",env:{PATH:process.env.PATH,VERCEL_TOKEN:"synthetic"}});
  assert.match(result.stderr,/must not receive upload credentials/);
});
