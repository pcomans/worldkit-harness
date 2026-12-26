import {digest, fileDigest} from "../pipeline/lib/file-inventory.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, statSync, readlinkSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stageCache, solveFile } from "../pipeline/lib/solve-cache.mjs";
import { temporaryDir } from "./helpers.mjs";

const place = {id:"made-up", origin:{lon:2, lat:1}};
test("a cold checkout restores verified solver results from an isolated rclone remote", t => {
  const scratch = temporaryDir(), remote = temporaryDir();
  t.mock.property(process, "env", {...process.env, WK_CACHE_ROOT:scratch, WK_CACHE_REMOTE:remote});
  const use = x => stageCache(place, "roads", {x}).read;
  const first = use(1)(() => new Float64Array([8]));
  const file = solveFile(place, "roads", stageCache(place,"roads",{x:1}).key);
  rmSync(file);
  assert.deepEqual(use(1)(() => assert.fail("recomputed")), first);
  assert.equal(use(2)(() => 9), 9);
  assert.deepEqual(use(1)(() => assert.fail("lost earlier result")), first);
  const path = join(remote, "solutions", "roads", stageCache(place, "roads", {x:1}).key);
  writeFileSync(path, "bad");
  rmSync(file);
  assert.throws(() => use(1)(() => 0), /corrupt|checksum/iu);
});

async function acquire(dir, map, raster = "same", fail = false) {
  const { stageDownload } = await import("../pipeline/lib/shared-cache.mjs");
  const recipe = join(dir,"place.json");
  if (!map) throw Error("test needs a map");
  return stageDownload(recipe, async path => {
    const root = join(path,".."), data = join(root,"data");
    writeFileSync(path, JSON.stringify({id:place.id,osm:"data/map.osm.pbf",terrain:"data/terrain.tif"}));
    writeFileSync(join(root,"sources.json"),JSON.stringify({map}));
    writeFileSync(join(data,"map.osm.pbf"),map);
    if (fail) throw Error("interrupted");
    writeFileSync(join(data,"terrain.tif"),raster);
    return {"map.osm.pbf":digest(map),"terrain.tif":digest(raster)};
  });
}

test("two revisions coexist, sharing only identical files, and a failed fetch keeps the previous pin", async t => {
  const {ensureDownloads} = await import("../pipeline/lib/shared-cache.mjs");
  const local = temporaryDir(), a = temporaryDir(), b = temporaryDir();
  t.mock.property(process, "env", {...process.env, WK_CACHE_ROOT:local, WK_CACHE_REMOTE:""});
  const first = await acquire(a,"31"), second = await acquire(b,"37");
  const file = (dir,name="map.osm.pbf") => join(dir,"data",name);
  assert.notEqual(first,second);
  assert.equal(readlinkSync(join(a,"data")),join(local,"snapshots",first,"data"));
  assert.equal(statSync(file(a,"terrain.tif")).ino,statSync(file(b,"terrain.tif")).ino);
  assert.notEqual(statSync(file(a)).ino,statSync(file(b)).ino);
  await assert.rejects(acquire(a,"99","other",true),/interrupted/);
  assert.equal(ensureDownloads(join(a,"place.json")),first);
  assert.equal(readFileSync(file(a),"utf8"),"31");
  assert.equal(readFileSync(file(b),"utf8"),"37");
  assert.equal(await acquire(a,"37"),second);
  assert.equal(realpathSync(join(a,"data")),realpathSync(join(b,"data")));
  assert.equal(readFileSync(join(local,"snapshots",first,"data/map.osm.pbf"),"utf8"),"31");
});

test("a pinned snapshot restores missing objects only, refusing a same-size replacement", async t => {
  const {ensureDownloads} = await import("../pipeline/lib/shared-cache.mjs");
  const local = temporaryDir(), remote = temporaryDir(), dir = temporaryDir();
  t.mock.property(process, "env", {...process.env, WK_CACHE_ROOT:local, WK_CACHE_REMOTE:remote});
  const id = await acquire(dir,"31");
  const recipe = join(dir,"place.json"), file = join(dir,"data/map.osm.pbf");
  rmSync(join(local,"snapshots"),{recursive:true});
  rmSync(join(local,"objects",digest("31")));
  rmSync(join(remote,"objects",digest("same")));
  assert.equal(ensureDownloads(recipe),id);
  // Linked already: another command at work on the same checkout is not in its way.
  mkdirSync(join(dir,".promoting-downloads"));
  assert.equal(ensureDownloads(recipe),id);
  rmSync(join(dir,".promoting-downloads"),{recursive:true});
  assert.equal(readFileSync(file,"utf8"),"31");
  rmSync(file);
  writeFileSync(file,"37");
  assert.throws(() => ensureDownloads(recipe),/map.osm.pbf/);
  assert.equal(readFileSync(file,"utf8"),"37");
});

test("two worktrees share both solver revisions despite separate scratch", t => {
  const root = temporaryDir();
  t.mock.property(process,"env",{...process.env, WK_CACHE_ROOT:root, WK_SCRATCH:temporaryDir(), WK_CACHE_REMOTE:""});
  const use = n => stageCache(place,"roads",{n}).read;
  use(1)(() => 11);
  process.env.WK_SCRATCH = temporaryDir();
  use(2)(() => 22);
  assert.equal(use(1)(() => assert.fail("recomputed in checkout B")),11);
  process.env.WK_SCRATCH = temporaryDir();
  assert.equal(use(2)(() => assert.fail("recomputed in checkout A")),22);
});

test("wall ledger must match the survey acquisition even if a fitted file is internally consistent", async () => {
  const { checkSurveyNodes } = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir(), recipe = join(dir,"place.json");
  writeFileSync(join(dir,"sources.json"), JSON.stringify({point_cloud:{folder:"data/point-cloud"}}));
  const files = {"point-cloud/ept-data/0-1-1-0.laz":"a".repeat(64)};
  const pin = JSON.stringify({files,sources:fileDigest(join(dir,"sources.json"))});
  writeFileSync(join(dir,"downloads.lock.json"), pin);
  assert.throws(() => checkSurveyNodes(recipe, {"0-1-1-0":"b".repeat(64)}, digest(pin)), /0-1-1-0/);
  checkSurveyNodes(recipe, {"0-1-1-0":"a".repeat(64)}, digest(pin));
});

test("a changed download lock cannot bless a different wall fit under the original key", async () => {
  const { checkSurveyNodes } = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir();
  writeFileSync(join(dir, "sources.json"), JSON.stringify({point_cloud:{folder:"data/point-cloud"}}));
  writeFileSync(join(dir,"downloads.lock.json"), JSON.stringify({files:{"point-cloud/ept-data/0.laz":"a".repeat(64)}}));
  assert.throws(() => checkSurveyNodes(join(dir,"place.json"), {0:"a".repeat(64)}, "b".repeat(64)), /manifest changed/);
});

test("an existing standalone data folder is preserved", async t => {
  const dir = temporaryDir();
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  mkdirSync(join(dir,"data"));
  writeFileSync(join(dir,"data/private"),"keep");
  await assert.rejects(acquire(dir,"31"),/Preserve/);
  assert.equal(readFileSync(join(dir,"data/private"),"utf8"),"keep");
});

test("recover the object index from a surviving snapshot without a network transfer", async t => {
  const {ensureDownloads} = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir(), root = temporaryDir();
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:root,WK_CACHE_REMOTE:""});
  const id = await acquire(dir,"new");
  const obj = join(root,"objects",digest("new"));
  rmSync(obj);
  assert.equal(ensureDownloads(join(dir,"place.json")),id);
  assert.equal(statSync(obj).ino,statSync(join(dir,"data/map.osm.pbf")).ino);
});

test("an edit during a fetch survives promotion", async t => {
  const {stageDownload} = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir();
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  await acquire(dir,"abc");
  const path = join(dir,"place.json");
  const before = readFileSync(join(dir,"downloads.lock.json"),"utf8");
  await assert.rejects(stageDownload(path, async staged => {
    writeFileSync(path,"edited");
    writeFileSync(join(staged,"../data/map.osm.pbf"),"def");
    writeFileSync(join(staged,"../data/terrain.tif"),"same");
    return {"map.osm.pbf":digest("def"),"terrain.tif":digest("same")};
  }),/changed during fetch/);
  assert.equal(readFileSync(path,"utf8"),"edited");
  assert.equal(readFileSync(join(dir,"downloads.lock.json"),"utf8"),before);
});

test("a snapshot refuses extra survey nodes even if named inputs are intact", async t => {
  const {ensureDownloads} = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir();
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  await acquire(dir,"map");
  mkdirSync(join(dir,"data/point-cloud/ept-data"),{recursive:true});
  writeFileSync(join(dir,"data/point-cloud/ept-data/unknown.laz"),"extra");
  assert.throws(() => ensureDownloads(join(dir,"place.json")),/unknown.laz/);
});

test("a running build keeps the original survey and metadata across a refresh", async t => {
  const { buildInputs } = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir();
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  const first = await acquire(dir,"old");
  using input = buildInputs();
  const {placePath,downloadId} = input.pin(join(dir,"place.json"));
  await acquire(dir,"new");
  assert.equal(first,downloadId);
  assert.equal(readFileSync(join(placePath,"../data/map.osm.pbf"),"utf8"),"old");
  assert.equal(JSON.parse(readFileSync(join(placePath,"../sources.json"))).map,"old");
  assert.equal(readFileSync(join(dir,"data/map.osm.pbf"),"utf8"),"new");
});

test("derivation after a revision switch pins the selected files and keeps authored paths in the checkout", async t => {
  const {buildInputs} = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir(), path = join(dir,"place.json");
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  await acquire(dir,"old");
  const metadata = ["downloads.lock.json","sources.json"].map(name=>[name,readFileSync(join(dir,name))]);
  await acquire(dir,"new");
  for (const [name,bytes] of metadata) writeFileSync(join(dir,name),bytes);
  writeFileSync(path,JSON.stringify({...JSON.parse(readFileSync(path)),world:"../authored"}));
  using inputs=buildInputs();
  const pinned = inputs.recipe(path);
  const original = join(dir,"data/map.osm.pbf");
  assert.equal(pinned.place.world,join(dir,"../authored"));
  assert.equal(readFileSync(pinned.input(original),"utf8"),"old");
  await acquire(dir,"new");
  assert.equal(readFileSync(pinned.place.osm,"utf8"),"old");
  assert.equal(readFileSync(pinned.input(original),"utf8"),"old");
  assert.equal(readFileSync(original,"utf8"),"new");
});

test("rolling back to an unpinned recipe refuses a leftover managed data link", async t => {
  const {buildInputs} = await import("../pipeline/lib/shared-cache.mjs");
  const dir = temporaryDir(), path = join(dir,"place.json");
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  await acquire(dir,"new");
  rmSync(join(dir,"downloads.lock.json"));
  using inputs = buildInputs();
  assert.throws(() => inputs.pin(path), /downloads\.lock\.json.*snapshot/);
  rmSync(join(dir,"data"));
  mkdirSync(join(dir,"data"));
  assert.equal(inputs.pin(path).placePath,path);
});

test("publishing a snapshot compares a filtered listing without a remote lookup per object", async t => {
  const bin = temporaryDir(), remote = temporaryDir();
  const {execFileSync} = await import("node:child_process");
  const rclone = execFileSync("which", ["rclone"], {encoding:"utf8"}).trim();
  // Simulate a provider that rejects individual metadata requests during upload.
  writeFileSync(join(bin,"rclone"), `#!/bin/sh
if [ "$1" = copy ]; then
  for arg do
    if [ "$arg" = --no-traverse ]; then echo "individual HEAD refused" >&2; exit 7; fi
  done
fi
exec "$REAL_RCLONE" "$@"
`, {mode:0o755});
  const previous = {...process.env};
  t.after(() => {
    for (const key of ["PATH","REAL_RCLONE","WK_CACHE_ROOT","WK_CACHE_REMOTE"]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  Object.assign(process.env, {PATH:bin+":"+previous.PATH, REAL_RCLONE:rclone,
    WK_CACHE_ROOT:temporaryDir(), WK_CACHE_REMOTE:remote});
  await acquire(temporaryDir(), "first");
  const unrelated = digest("outside the selection");
  writeFileSync(join(process.env.WK_CACHE_ROOT, "objects", unrelated), "outside the selection");
  await acquire(temporaryDir(), "second");
  assert.throws(() => statSync(join(remote, "objects", unrelated)), {code:"ENOENT"});
  for (const body of ["first","second","same"])
    assert.equal(readFileSync(join(remote,"objects",digest(body)), "utf8"), body);
});

test("an empty remote prefix with a successful copy and no file is a solver miss", async t => {
  const {restoreSolution} = await import("../pipeline/lib/shared-cache.mjs");
  const remote = temporaryDir(), target = join(temporaryDir(), "incoming");
  t.mock.property(process, "env", {...process.env, WK_CACHE_REMOTE:remote});
  const key = digest("missing");
  mkdirSync(join(remote,"solutions","walls",key), {recursive:true});
  assert.equal(restoreSolution("walls",key,target),false);
  assert.throws(() => statSync(target), {code:"ENOENT"});
});
