import assert from "node:assert/strict";
import { test } from "node:test";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { planWorld, upload, switchChannel } from "../tools/lib/world-host.mjs";

function memory() {
  const data = new Map(), writes = [];
  return {data, writes, async read(key) {
    const bytes = data.get(key);
    return bytes ? {bytes,etag:digest(bytes)} : null;
  }, async write(key,bytes,etag) {
    if ((await this.read(key))?.etag !== etag) throw Error("conflict");
    writes.push(key);
    data.set(key,bytes);
  }};
}

function build(change) {
  const objects = new Map();
  const add = bytes => {
    const id = digest(bytes);
    objects.set(id,()=>Buffer.from(bytes));
    return id;
  };
  const pages = new Map();
  for (const side of ["w","e"]) {
    for (const level of [0,7,14]) pages.set(side+"/s/"+level+"/0/0.subtree",
      {bytes:Buffer.from("availability"), tiles:{}});
    pages.get(side+"/s/14/0/0.subtree").tiles[side+"/t/14/0/0.glb"] =
      {hash:add(side === "e" ? change : "unchanged"), assets:[]};
  }
  return planWorld(objects,pages,{materials:digest("player"),tileset:add("tileset"),library:add("library"),assets:add(JSON.stringify({trees:{},swatches:{}}))});
}

test("a changed tile writes only its branch, release and channel. Rollback reuses all bytes", async()=>{
  const store = memory(), a = build("a"), b = build("b");
  await upload(store,a,"new");
  store.writes.length=0;
  await upload(store,b,a.id);
  assert.equal(store.writes.length,6);
  assert.ok(!store.writes.includes("objects/"+digest("unchanged")));
  await assert.rejects(upload(store,a,a.id),/changed/);
  await switchChannel(store,a,b.id);
  assert.equal(JSON.parse(store.data.get("channels/v1.json")).release,a.id);
});

test("failed uploads, corrupt immutable objects and concurrent publication never replace a good release",async()=>{
  const store=memory(), a=build("a"), b=build("b");
  await upload(store,a,"new");
  const current=()=>JSON.parse(store.data.get("channels/v1.json")).release;
  const key="objects/"+digest("b");
  store.data.set(key,Buffer.from("wrong"));
  await assert.rejects(upload(store,b,a.id),/digest/);
  assert.equal(current(),a.id);
  store.data.delete(key);
  const original=store.write;
  store.write=async function(name,...args) {
    if(name===key) throw Error("interrupted");
    return original.call(this,name,...args);
  };
  await assert.rejects(upload(store,b,a.id),/interrupted/);
  assert.equal(current(),a.id);
  store.write=original;
  await assert.rejects(switchChannel(store,b,a.id),/missing/);
  assert.equal(current(),a.id);
});

test("refuse a different material contract and preserve a concurrent winner",async()=>{
  const store=memory(), a=build("a"), b=build("b");
  await upload(store,a,"new");
  const bytes=Buffer.from(JSON.stringify({...JSON.parse(b.bytes),materials:digest("different")}));
  await assert.rejects(upload(store,{...b,bytes,id:digest(bytes)},a.id),/Incompatible/);
  const write=store.write;
  store.write=async function(key,...args) {
    if(key==="channels/v1.json") this.data.set(key,Buffer.from("concurrent"));
    return write.call(this,key,...args);
  };
  await assert.rejects(upload(store,b,a.id),/conflict/);
  assert.equal(store.data.get("channels/v1.json").toString(),"concurrent");
});

test("a staged player has a public start URL and animated character without world content",async()=>{
  const {stagePlayer}=await import("../tools/world-release.mjs");
  const {existsSync,readFileSync,mkdtempDisposableSync}=await import("node:fs");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  using tmp=mkdtempDisposableSync(join(tmpdir(),"hosted-"));
  const url="https://example.org/world/channels/v1.json";
  const out=join(tmp.path,"player");
  assert.throws(()=>stagePlayer("game",out,url+"?key=secret"),/channel/);
  stagePlayer("game",out,url);
  for (const file of ["avatar.glb","avatar_wordmark.png"]) {
    for (const suffix of ["", ".import"]) {
      const path = join("textures/player", file + suffix);
      assert.deepEqual(readFileSync(join(out,path)), readFileSync(join("game",path)));
    }
  }
  assert.ok(readFileSync(join(out,"project.godot"),"utf8").includes(url));
  for(const dir of ["trees","textures/swatches",".godot","tiles","tests"]) assert.ok(!existsSync(join(out,dir)));
});

test("rollback by immutable release ID rechecks dependencies without a local project",async()=>{
  const {rollback}=await import("../tools/lib/world-host.mjs");
  const store=memory(),a=build("a"),b=build("b");
  await upload(store,a,"new");
  await upload(store,b,a.id);
  await rollback(store,a.id,b.id);
  assert.equal(JSON.parse(store.data.get("channels/v1.json")).release,a.id);
  store.data.delete("objects/"+digest("b"));
  await assert.rejects(rollback(store,b.id,a.id),/missing/);
  assert.equal(JSON.parse(store.data.get("channels/v1.json")).release,a.id);
});

test("signed meshes finish before channel activation, never on a stale channel",async()=>{
  const store=memory(), plan=build("A");
  let calls=0;
  const fail=async()=>{calls++;throw Error("mesh verification failed")};
  await assert.rejects(upload(store,plan,"new",fail),/mesh verification/);
  assert.equal(calls,1);
  assert(!store.data.has("channels/v1.json"));
  await upload(store,plan,"new",async()=>{calls++;});
  assert.equal(calls,2);
  await assert.rejects(upload(store,plan,"new",fail),/changed/);
  assert.equal(calls,2);
});
