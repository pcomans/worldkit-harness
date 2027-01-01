import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { FORMAT_VERSION } from "../pipeline/lib/tiles3d-write.mjs";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { temporaryDir } from "./helpers.mjs";
import { forPhones, hostedPlan, patiently, planWorld, rollback, upload, switchChannel, worldFolder } from "../tools/lib/world-host.mjs";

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

const tileset = (format = FORMAT_VERSION) => JSON.stringify({metadata:{properties:{format_version:format}}});

// A page at each level of a hemisphere, over its south-west corner north of the equator.
const PAGES = ["/s/0/0/0.subtree", "/s/7/0/64.subtree", "/s/14/0/8192.subtree"];

function build(change, swatches = () => ({}), streets = { streets: {} }, format) {
  const objects = new Map();
  const add = bytes => {
    const id = digest(bytes);
    objects.set(id,()=>Buffer.from(bytes));
    return id;
  };
  const pages = new Map();
  for (const side of ["w","e"]) {
    for (const page of PAGES) pages.set(side+page,
      {bytes:Buffer.from("availability"), tiles:{}, streets:{}});
    pages.get(side+PAGES[2]).tiles[side+"/t/14/0/8192.glb"] =
      add(side === "e" ? change : "unchanged");
  }
  return planWorld(objects,pages,{tileset:add(tileset(format)),library:add("library"),assets:add(JSON.stringify({models:{},swatches:swatches(add),...streets}))});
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

test("a release goes back only with every map, the phones' too", async()=>{
  const maps = (add,size) => ({basecolor:add("b"+size),normal:add("n"+size),roughness:add("r"+size)});
  const store = memory();
  const whole = build("a",add=>({brick:{tile_m:2,...maps(add,""),small:maps(add,"-small")}}));
  const old = build("b",add=>({brick:{tile_m:2,...maps(add,"")}}));
  await upload(store,old,"new");
  await upload(store,whole,old.id);
  await assert.rejects(rollback(store,old.id,whole.id),/no small maps of brick/);
  assert.equal(await rollback(store,whole.id,whole.id),whole.id);
  store.data.delete("objects/"+digest("n-small"));
  await assert.rejects(rollback(store,whole.id,whole.id),/missing/);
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

test("rollback refuses a different tile format before changing the channel", async () => {
  const store = memory(), old = build("old", undefined, undefined, FORMAT_VERSION - 1), next = build("next");
  await upload(store, old, "new");
  await upload(store, next, old.id);
  await assert.rejects(rollback(store, old.id, next.id), /tile format/);
  assert.equal(JSON.parse(store.data.get("channels/v1.json")).release, next.id);
});

test("no rollback to a world from before worlds brought their streets", async () => {
  const store = memory(), old = build("old", undefined, {}), next = build("next");
  await upload(store, old, "new");
  await upload(store, next, old.id);
  await assert.rejects(rollback(store, old.id, next.id), /before worlds brought their streets/);
});

test("a world is published with its streets, each map on the page of its tile, and rolls back only with all of them", async () => {
  const root = temporaryDir(), files = { assets: {}, tiles: {} };
  const put = (group, name, bytes = name) => {
    const path = join(root, group, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    files[group][name] = digest(bytes);
  };
  put("assets", "materials.json", '{"materials":{}}');
  // East tile 18/5/131078 is column 2^18 + 5 of the grid. The other map's tile is not in this world.
  const hero = "models/cars/car-example-hero.glb";
  const wheel = "models/cars/car-example-hero-wheel.glb";
  put("assets", hero);
  const tree = "trees/example/0.glb";
  const lods = [0,1,2,3].map(i => ({file:"shelter-" + i + ".glb"}));
  const levels = lods.map(m => "models/structures/" + m.file);
  const unused = "models/structures/other-0.glb";
  for (const path of [tree, ...levels, unused]) put("assets", path);
  const kinds = new Map([[1,[{models:[{file:"example/0.glb"}]}]], [2,[{lods},{lods:[{file:"other-0.glb"}]}]]]);
  const objects = [1,2].map(kind => ({kind,variant:0,model:0}));
  const map = "streets/18_262149_131078";
  for (const name of [map + ".webp", map + ".dir.png", map + ".detail.png", "streets/18_1_1.webp"]) put("assets", name);
  put("assets", "streets/objects.json", JSON.stringify([{kind:"car-example"}, {kind:"bench"}]));
  const tiles = ["e/t/18/5/131078.glb", "e/t/18/5/131079.glb"];
  put("tiles", "tileset.json", tileset());
  for (const name of ["library.json", ...tiles]) put("tiles", name);
  writeFileSync(join(root, "release.json"), JSON.stringify({ files }));
  const prepare = () => hostedPlan(root, temporaryDir(), (_root, _files, observer) => {
    for (const side of ["w", "e"]) for (const page of PAGES) observer.page(side + page, Buffer.from(side + page));
    for (const tile of tiles) observer.tile("e" + PAGES[2], tile, { asset: { extras: { objects } } }, kinds);
  });
  assert.throws(prepare, /car-example-hero-wheel.glb/u);
  put("assets", wheel);
  writeFileSync(join(root, "release.json"), JSON.stringify({ files }));
  assert.throws(prepare, /car-hatchback-hero.glb/u);
  const fallback = ["car-hatchback-hero.glb", "car-hatchback-hero-wheel.glb"];
  for (const file of fallback) put("assets", "models/cars/" + file);
  put("assets", "streets/objects.json", JSON.stringify([{kind:"car-missing"}]));
  writeFileSync(join(root, "release.json"), JSON.stringify({ files }));
  assert.throws(prepare, /car-missing-hero.glb/u);
  put("assets", "streets/objects.json", JSON.stringify([{kind:"car-example"}, {kind:"bench"}]));
  writeFileSync(join(root, "release.json"), JSON.stringify({ files }));
  const plan = prepare();
  const read = id => JSON.parse(plan.objects.get(id)());
  const manifest = JSON.parse(plan.bytes);
  const down = id => { const page = read(id); return Object.values(page.children).length ? down(Object.values(page.children)[0]) : page; };
  const sha = name => files.assets[name];
  assert.deepEqual(down(manifest.roots["e/s/0/0/0.subtree"]).streets, { [tiles[0]]: { paint: sha(map + ".webp"), direction: sha(map + ".dir.png"), detail: sha(map + ".detail.png") } });
  assert.deepEqual(read(manifest.assets).models, Object.fromEntries([tree,...levels].map(path => [path,sha(path)])));
  assert.ok(!plan.objects.has(sha(unused)));
  assert.deepEqual(read(manifest.assets).streets, { objects: sha("streets/objects.json"), models: {
    "car-example-hero.glb": sha(hero), "car-example-hero-wheel.glb": sha(wheel),
    ...Object.fromEntries(fallback.map(file => [file, sha("models/cars/" + file)])),
  } });
  assert.ok(!plan.objects.has(sha("streets/18_1_1.webp")));
  const store = memory(), next = build("next");
  await upload(store, plan, "new");
  await upload(store, next, plan.id);
  for (const name of [map + ".dir.png", map + ".detail.png", "streets/objects.json", hero, wheel, tree, ...levels]) {
    const key = "objects/" + sha(name), bytes = store.data.get(key);
    store.data.delete(key);
    await assert.rejects(rollback(store, plan.id, next.id), /missing/, name);
    store.data.set(key, bytes);
  }
  await rollback(store, plan.id, next.id);
});

test("a phone's picture is the same file without its largest level", () => {
  const picture = (width, levels) => {
    const bytes = Buffer.alloc(80 + 24 * levels.length), at = level => 80 + 24 * level;
    [[20, width], [24, width / 2], [40, levels.length]].forEach(([where, value]) => bytes.writeUInt32LE(value, where));
    const parts = [bytes];
    let end = bytes.length;
    for (let level = levels.length - 1; level >= 0; level--) {
      bytes.writeBigUInt64LE(BigInt(end), at(level));
      bytes.writeBigUInt64LE(BigInt(levels[level].length), at(level) + 8);
      parts.push(Buffer.from(levels[level]));
      end += levels[level].length;
    }
    return Buffer.concat(parts);
  };
  const read = ktx2 => ({ size: [20, 24].map(at => ktx2.readUInt32LE(at)), levels: Array.from({ length: ktx2.readUInt32LE(40) }, (_, level) => {
    const [from, length] = [0, 8].map(at => Number(ktx2.readBigUInt64LE(80 + 24 * level + at)));
    return ktx2.toString("utf8", from, from + length);
  }) });
  const small = forPhones(picture(1024, ["the largest", "middle", "tip"]));
  assert.deepEqual(read(small), { size: [512, 256], levels: ["middle", "tip"] });
  assert.ok(!small.includes("the largest"));
  const already = picture(512, ["middle", "tip"]);
  assert.equal(forPhones(already), already);
});

test("a store that asks for patience is asked again after the wait it names, and other faults stop at once", async () => {
  class RateLimited extends Error { retryAfter = 60; }
  const waits = [];
  const wait = async (ms) => waits.push(ms);
  let calls = 0;
  assert.equal(await patiently(async () => { if (++calls < 3) throw new RateLimited(); return "found"; }, RateLimited, wait), "found");
  assert.deepEqual(waits, [60000, 60000]);
  await assert.rejects(patiently(async () => { throw new RateLimited(); }, RateLimited, wait), RateLimited);
  assert.equal(waits.length, 12);
  await assert.rejects(patiently(async () => { throw Error("gone"); }, RateLimited, wait), /gone/);
  assert.equal(waits.length, 12);
});

test("a timed-out verification read retries without accepting a partial body", async () => {
  const { publicRead } = await import("../tools/lib/world-host.mjs");
  let calls = 0;
  const timeout = new DOMException("slow", "TimeoutError");
  const result = await publicRead(async () => {
    if (++calls < 3) throw timeout;
    return Buffer.from("whole");
  }, async () => {});
  assert.equal(result.toString(), "whole");
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(publicRead(async () => { calls++; throw timeout; }, async () => {}), { name: "TimeoutError" });
  assert.equal(calls, 4);
  await assert.rejects(publicRead(async () => { calls++; throw Error("digest mismatch"); }), /digest mismatch/);
  assert.equal(calls, 5);
});
