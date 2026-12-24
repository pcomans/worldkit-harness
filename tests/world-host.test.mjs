import assert from "node:assert/strict";
import { test } from "node:test";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { planWorld, upload, switchChannel, worldFolder } from "../tools/lib/world-host.mjs";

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
      add(side === "e" ? change : "unchanged");
  }
  return planWorld(objects,pages,{tileset:add("tileset"),library:add("library"),assets:add(JSON.stringify({trees:{},swatches:{}}))});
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

test("a concurrent winner keeps the channel",async()=>{
  const store=memory(), a=build("a"), b=build("b");
  await upload(store,a,"new");
  const write=store.write;
  store.write=async function(key,...args) {
    if(key==="channels/v1.json") this.data.set(key,Buffer.from("concurrent"));
    return write.call(this,key,...args);
  };
  await assert.rejects(upload(store,b,a.id),/conflict/);
  assert.equal(store.data.get("channels/v1.json").toString(),"concurrent");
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

test("a world is published to the folder its public address names", () => {
  assert.equal(worldFolder("https://store.test/channels/v1.json"), "");
  assert.equal(worldFolder("https://store.test/a/b2/channels/v1.json"), "a/b2/");
  for (const wrong of [undefined, "", "http://store.test/channels/v1.json", "https://store.test/a/", "https://store.test/a/channels/v1.json?x"])
    assert.throws(() => worldFolder(wrong), /WK_WORLD_CHANNEL/);
});
