import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { writeArchive } from "../pipeline/lib/solution-archive.mjs";
import { meshSession } from "../pipeline/lib/contributor-mesh.mjs";
import { signWindows } from "../pipeline/lib/window-bundles.mjs";
import { uploadWindows } from "../tools/lib/window-publisher.mjs";

const {privateKey,publicKey} = generateKeyPairSync("ed25519");
const key=digest("task"), name="18/32/48", runtime=digest("node");
function plan(generation=1) {
  using dir=mkdtempDisposableSync(join(tmpdir(),"window-"));
  const file=join(dir.path,"mesh");
  writeArchive(file,key,"window",undefined,{triangles:[0,1,2]});
  const bytes=readFileSync(file);
  return signWindows([{name,key,bytes}],{runtime,privateKey,generation,expires:Date.now()+60000});
}
function memory() {
  const data=new Map(), writes=[];
  return {data,writes,read:async path=>data.get(path),async write(path,bytes,etag) {
    assert.equal(etag,data.get(path)?.etag);
    writes.push(path);
    data.set(path,{bytes,etag:digest(bytes)});
  }};
}
test("only authenticated inventory reaches storage, immutable objects first",async()=>{
  const store=memory(), files=plan();
  await uploadWindows(store,files,publicKey);
  assert.match(store.writes[0],/^objects\//);
  assert.equal(store.writes[2],"indexes/14-2-3");
  await uploadWindows(store,files,publicKey);
  assert.equal(store.writes.length,3);
  await uploadWindows(store,plan(2),publicKey);
  assert.equal(store.writes.length,5);
  await assert.rejects(uploadWindows(store,files,publicKey),/rollback/);
  files.set("private/notes",Buffer.from("never"));
  await assert.rejects(uploadWindows(memory(),files,publicKey),/inventory/);
});
test("a damaged object, untrusted key or failed readback cannot activate an index",async()=>{
  const files=plan(), store=memory();
  await assert.rejects(uploadWindows(store,files,generateKeyPairSync("ed25519").publicKey),/signature/);
  const object=[...files.keys()].find(k=>k.startsWith("objects/"));
  const altered=new Map(files).set(object,Buffer.from("wrong"));
  await assert.rejects(uploadWindows(store,altered,publicKey),/digest/);
  assert.equal(store.writes.length,0);
  store.read=async()=>null;
  await assert.rejects(uploadWindows(store,files,publicKey),/verification/);
  assert.deepEqual(store.writes,[object]);
});
test("no configured source makes no requests and invalid policy is rejected",()=>{
  const notices=[];
  assert.equal(meshSession(null,"on",msg=>notices.push(msg)),undefined);
  assert.match(notices[0],/unconfigured/);
  assert.throws(()=>meshSession(null,"maybe"),/WK_PUBLIC_BUILD_CACHE/);
});

test("a returning key cannot change after skipping a generation",async()=>{
  const store=memory();
  const release=(generation,key,text)=>signWindows([{name,key,bytes:Buffer.from(text)}],
    {runtime,privateKey,generation,expires:Date.now()+60000});
  await uploadWindows(store,release(1,key,"first"),publicKey);
  await uploadWindows(store,release(2,digest("changed"),"second"),publicKey);
  await assert.rejects(uploadWindows(store,release(3,key,"different"),publicKey),/conflict/);
  await assert.rejects(uploadWindows(store,release(4,key,"first"),publicKey),/generation/);
});

test("a self-imposed timeout discards partial bytes, explicit truncation stops",async()=>{
  const { responseBytes }=await import("../pipeline/lib/contributor-mesh.mjs");
  const stdout=Buffer.from("partial200");
  assert.equal(responseBytes({status:28,stdout}),undefined);
  assert.throws(()=>responseBytes({status:18,stdout}),/Incomplete/);
});

test("key rotation isolates retained pages and host paths",async()=>{
  const { trustId }=await import("../pipeline/lib/window-bundles.mjs");
  assert.notEqual(trustId(publicKey),trustId(generateKeyPairSync("ed25519").publicKey));
});

test("protected signing refuses unapproved bytes, cache hits, private fields and failed builds",async()=>{
  const { signApprovedArea }=await import("../tools/lib/window-publisher.mjs");
  using dir=mkdtempDisposableSync(join(tmpdir(),"window-"));
  const mesh={vertices:[],triangles:[],worst:0,worstOf:new Map()};
  const options={runtime,privateKey,generation:1,expires:Date.now()+60000};
  const file=join(dir.path,key+".window");
  writeArchive(file,key,"window",undefined,mesh);
  const approved={name,key,sha:digest(readFileSync(file))};
  const build={failures:[],runtime,windows:[{name,key,source:"computed"}]};
  const sign=(b=build,a=approved)=>signApprovedArea(dir.path,b,[a],options);
  assert.equal(sign().size,2);
  assert.throws(()=>sign({...build,failures:["failed"]}),/successful/);
  assert.throws(()=>sign({...build,windows:[{name,key,source:"local"}]}),/computed/);
  assert.throws(()=>sign(build,{...approved,sha:digest("wrong")}),/approved/);
  const other=digest("other");
  const bad=join(dir.path,other+".window");
  writeArchive(bad,other,"window",undefined,{...mesh,notes:"private"});
  assert.throws(()=>sign({...build,windows:[{name,key:other,source:"computed"}]},
    {name,key:other,sha:digest(readFileSync(bad))}),/geometry/);
});

test("a failed pointer update can advance past the expired signed page",async t=>{
  const store=memory();
  const write=store.write.bind(store);
  store.write=async (path,...args)=>{
    if(path.startsWith("indexes/")) throw Error("Interrupted");
    await write(path,...args);
  };
  const first=plan();
  await assert.rejects(uploadWindows(store,first,publicKey),/Interrupted/);
  assert.equal(store.data.size,2);
  store.write=write;
  const now=Date.now();
  t.mock.method(Date,"now",()=>now+70000);
  await assert.rejects(uploadWindows(store,first,publicKey),/Expired/);
  await uploadWindows(store,plan(2),publicKey);
  assert(store.data.has("indexes/14-2-3"));
});

test("sparse geometry cannot smuggle a private property through the signer",async()=>{
  const { signApprovedArea }=await import("../tools/lib/window-publisher.mjs");
  using dir=mkdtempDisposableSync(join(tmpdir(),"window-"));
  const file=join(dir.path,key+".window");
  const vertices=Object.assign(Array(1),{notes:"private"});
  writeArchive(file,key,"window",undefined,{vertices,triangles:[],worst:0,worstOf:new Map()});
  const build={failures:[],runtime,windows:[{name,key,source:"computed"}]};
  assert.throws(()=>signApprovedArea(dir.path,build,[{name,key,sha:digest(readFileSync(file))}],
    {runtime,privateKey,generation:1,expires:Date.now()+60000}),/geometry/);
});
