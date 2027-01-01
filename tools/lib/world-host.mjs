// Content addressing is a transport layer over the existing implicit grid.
// The private acquisition receipt never leaves this machine.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, member } from "../../pipeline/lib/file-inventory.mjs";
import { FORMAT_VERSION } from "../../pipeline/lib/tiles3d-write.mjs";
import { isRoot, subtreeUri, tileOfUri } from "../../pipeline/lib/quad-grid.mjs";

const channel = "channels/v1.json";
const VERSION = 2; // of the channel and the release. player/src/release.rs reads no other.
const encode = data => Buffer.from(JSON.stringify(data));
const hash = /^[a-f0-9]{64}$/u;
// Every world has these pages, and one for each root of a widened band it has tiles in.
const hemispheres = [subtreeUri(0,0,0),subtreeUri(0,1,0)];
function add(objects, bytes, read = () => bytes) {
  const id = digest(bytes);
  objects.set(id,read);
  return id;
}

// Each immutable page owns its native availability bytes, its tile inventory with
// their street maps, and just the hashes of its direct descendants. Write children first.
export function planWorld(objects,pages,manifest) {
  const roots = {};
  for (const level of [14,7,0]) {
    for (const [path,page] of pages) {
      const {L,x,y} = tileOfUri(path) ?? {};
      if (L !== level) continue;
      const id = add(objects,encode({subtree:page.bytes.toString("base64"),tiles:page.tiles,streets:page.streets,children:page.children ?? {}}));
      if (isRoot(L,y)) roots[path] = id;
      else {
        const parent = pages.get(subtreeUri(L-7,x>>7,y>>7));
        (parent.children ??= {})[path] = id;
      }
    }
  }
  if (!hemispheres.every(path => roots[path])) throw Error("Missing hemisphere");
  const bytes = encode({version:VERSION,...manifest,roots});
  return {objects,id:digest(bytes),bytes};
}

const MAPS = ["basecolor","normal","roughness"];
const BAKE = fileURLToPath(new URL("../bake",import.meta.url));

/** Compresses `jobs`, each {kind, png, ktx2}, for the graphics card (tools/bake). */
function bakeTextures(jobs) {
  if (jobs.length) execFileSync("cargo",["run","--quiet","--locked"],
    {cwd:BAKE,input:JSON.stringify(jobs),stdio:["pipe","inherit","inherit"]});
}

/** A KTX2 picture without its largest level, or the same where it is small already: a phone draws too few
 * dots for that level and has no memory for it. The levels lie in the file from the smallest up. */
export function forPhones(ktx2) {
  const word = at => ktx2.readUInt32LE(at);
  const width = word(20), levels = word(40), index = 80;
  if (width<1024 || levels<2) return ktx2;
  const small = Buffer.from(ktx2.subarray(0,Number(ktx2.readBigUInt64LE(index))));
  if (small.length<=Number(ktx2.readBigUInt64LE(index+24))) throw Error("The largest level is not the last in the file");
  small.writeUInt32LE(width/2,20);
  small.writeUInt32LE(Math.max(1,word(24)/2),24);
  small.writeUInt32LE(levels-1,40);
  small.copyWithin(index,index+24,index+24*levels);
  small.fill(0,index+24*(levels-1),index+24*levels);
  return small;
}

// A material's textures, compressed into `textures`, and what the player needs to draw them.
function swatches(ids,assets,textures,files,objects) {
  const jobs = [], found = {};
  for (const id of ids) {
    if (!/^[a-zA-Z0-9_.-]+$/u.test(id)) throw Error("Invalid swatch "+id);
    const dir = "textures/swatches/"+id;
    const info = JSON.parse(readFileSync(member(assets,dir+"/texture.json")));
    if (info.swatch !== id || info.format !== "worldkit/swatch-texture" || info.version !== 1 || !(info.tile_m>0))
      throw Error("Invalid swatch "+id);
    found[id] = {tile_m:info.tile_m};
    for (const kind of MAPS) {
      const source = dir+"/"+kind+".png";
      if (!hash.test(files[source])) throw Error("Unverified file "+source);
      jobs.push({kind,png:member(assets,source),ktx2:join(textures,id+"."+kind+".ktx2")});
    }
  }
  bakeTextures(jobs);
  for (const id of ids) for (const kind of MAPS) {
    const file = join(textures,id+"."+kind+".ktx2");
    const whole = readFileSync(file);
    found[id][kind] = add(objects,whole,()=>readFileSync(file));
    (found[id].small ??= {})[kind] = add(objects,forPhones(whole),()=>forPhones(readFileSync(file)));
  }
  return found;
}

/** What to upload for the packed release at `root`. Its compressed textures are written to
 * `textures`, a folder that must last until the upload is over. */
export function hostedPlan(root,textures,validate) {
  const objects = new Map(), pages = new Map(), streamed = {}, used = new Set();
  const packed = JSON.parse(readFileSync(member(root,"release.json")));
  const file = (group,path) => {
    const read = () => readFileSync(member(join(root,group),path));
    const id = packed.files[group][path];
    if (!hash.test(id)) throw Error("Unverified file "+path);
    objects.set(id,read);
    return id;
  };
  const {materials} = JSON.parse(readFileSync(member(join(root,"assets"),"materials.json")));
  validate(root,packed.files,{
    page(path,bytes) { pages.set(path,{bytes,tiles:{},streets:{}}); },
    tile(page,path,tile,kinds) {
      for (const mesh of tile.meshes ?? []) for (const prim of mesh.primitives) {
        if (prim.material === undefined) continue; // collision-only primitives
        const name = tile.materials[prim.material].name;
        const id = name.startsWith("swatch_") ? name.slice(7) : materials[name]?.swatch;
        if (id) used.add(id);
      }
      for (const obj of tile.asset.extras?.objects ?? []) {
        const v = kinds.get(obj.kind)[obj.variant];
        const tree = v.models?.[obj.model];
        const paths = tree ? ["trees/" + tree.file] : (v.lods ?? []).map(m => "models/structures/" + m.file);
        for (const name of paths) streamed[name] ??= file("assets",name);
      }
      pages.get(page).tiles[path] = file("tiles",path);
      const {L,x,y} = tileOfUri(path);
      const map = `streets/${L}_${x}_${y}`;
      if (packed.files.assets[map+".webp"])
        pages.get(page).streets[path] = {paint:file("assets",map+".webp"),direction:file("assets",map+".dir.png"),detail:file("assets",map+".detail.png")};
    }
  });
  // What stands on the streets. A world whose streets nobody painted has no lists.
  const streets = Object.fromEntries(["objects","rocks"].filter(list => packed.files.assets[`streets/${list}.json`])
    .map(list => [list,file("assets",`streets/${list}.json`)]));
  // A parked car, a blade of grass and a post can use a swatch without its
  // name appearing on a tile primitive. Include those shared maps by digest.
  for (const path of Object.keys(packed.files.assets)) {
    const finish = /^textures\/swatches\/(finish\.[a-z0-9_]+)\/texture\.json$/u.exec(path);
    if (finish) used.add(finish[1]);
  }
  const models = {};
  for (const path of Object.keys(packed.files.assets).sort()) {
    const car = /^models\/cars\/(car-[a-z0-9-]+-hero)(-wheel)?\.glb$/u.exec(path);
    if (!car) continue;
    const sibling = `models/cars/${car[1]}${car[2] ? "" : "-wheel"}.glb`;
    if (!packed.files.assets[sibling]) throw Error("Missing car model " + sibling);
    models[path.slice("models/cars/".length)] = file("assets",path);
  }
  // The player can supply a hatchback even in a world with no parked cars.
  const kinds = new Set(["car-hatchback"]);
  if (streets.objects) {
    for (const {kind} of JSON.parse(objects.get(streets.objects)())) if (kind.startsWith("car-")) kinds.add(kind);
  }
  for (const kind of kinds) for (const suffix of ["hero", "hero-wheel"]) {
    const name = `${kind}-${suffix}.glb`;
    if (!models[name]) throw Error("Missing car model models/cars/"+name);
  }
  streets.models = models;
  const assets = {models:streamed,streets,swatches:swatches([...used].sort(),join(root,"assets"),textures,packed.files.assets,objects)};
  return planWorld(objects,pages,{
    tileset:file("tiles","tileset.json"),library:file("tiles","library.json"),assets:add(objects,encode(assets)),
    harness:packed.harness,world:packed.world,assetRevision:packed.assets,trees:packed.trees,preview:packed.preview
  });
}

async function activate(store,plan,expected,write,beforeActivation) {
  const current = await store.read(channel);
  const previous = current ? JSON.parse(current.bytes).release : "new";
  if (previous !== expected || (current && !current.etag)) throw Error("Channel changed. Expected "+expected+", got "+previous);
  async function ensure(key,id,read) {
    let found = await store.read(key,id);
    if (!found && write) {
      const bytes = read();
      if (digest(bytes)!==id) throw Error("Local digest changed for "+key);
      await store.write(key,bytes);
      found = await store.read(key,id);
    }
    if (!found) throw Error("missing "+key);
    if (found.verified!==id && digest(found.bytes)!==id) throw Error("Remote digest mismatch "+key);
  }
  const entries = plan.objects.entries();
  async function worker() {
    for (const [id,read] of entries) await ensure("objects/"+id,id,read);
  }
  await Promise.all(Array.from({length:6},worker));
  await ensure("releases/"+plan.id+".json",plan.id,()=>plan.bytes);
  if (beforeActivation) await beforeActivation();
  if (previous!==plan.id) await store.write(channel,encode({version:VERSION,release:plan.id}),current?.etag);
  return plan.id;
}

export const upload = (store,plan,expected,beforeActivation) => activate(store,plan,expected,true,beforeActivation);
export const switchChannel = (store,plan,expected) => activate(store,plan,expected,false);

// Walk the immutable graph, never a mutable local checkout. Recheck every reachable object before switching back.
export async function rollback(store,id,expected) {
  async function verified(key,sha) {
    if (!hash.test(sha)) throw Error("Invalid release or object ID");
    const item = await store.read(key);
    if (!item || digest(item.bytes)!==sha) throw Error("Missing or corrupt "+key);
    return item.bytes;
  }
  const bytes = await verified("releases/"+id+".json",id);
  const manifest = JSON.parse(bytes);
  if (manifest.version!==VERSION || !hemispheres.every(path => manifest.roots[path])) throw Error("Unknown hosted release");
  const objects = new Map();
  function requireObject(sha) {
    if (!hash.test(sha)) throw Error("Invalid dependency digest");
    objects.set(sha,null);
  }
  const document = async sha => JSON.parse(await verified("objects/"+sha,sha));
  const format = (await document(manifest.tileset)).metadata?.properties?.format_version;
  if (format !== FORMAT_VERSION) throw Error(`Release ${id} has tile format ${format}, expected ${FORMAT_VERSION}`);
  requireObject(manifest.library);
  const assets = await document(manifest.assets);
  if (!assets.streets) throw Error("Release "+id+" is from before worlds brought their streets. Players refuse it.");
  Object.values(assets.models).forEach(requireObject);
  const {models = {}, ...lists} = assets.streets;
  Object.values(lists).forEach(requireObject);
  Object.values(models).forEach(requireObject);
  for (const [name,set] of Object.entries(assets.swatches)) {
    if (!set.small) throw Error(`Release ${id} has no small maps of ${name}, which phones need`);
    for (const kind of MAPS) for (const maps of [set,set.small]) requireObject(maps[kind]);
  }
  const pages = new Set(Object.values(manifest.roots));
  for (const sha of pages) {
    const page = await document(sha);
    for (const child of Object.values(page.children)) pages.add(child);
    Object.values(page.tiles).forEach(requireObject);
    for (const map of Object.values(page.streets)) Object.values(map).forEach(requireObject);
  }
  return switchChannel(store,{id,objects,bytes},expected);
}

/** The folder of the store a world is kept in, as its public address names it: "" or "name/". */
export function worldFolder(address) {
  const path = /^https:\/\/[^/?#]+\/((?:[\w.-]+\/)*)channels\/v1\.json$/u.exec(address ?? "");
  if (!path) throw Error("WK_WORLD_CHANNEL names no world, an https URL ending in /channels/v1.json: "+address);
  return path[1];
}

// A world is tens of thousands of requests. When the store says there were too
// many it also says how long to wait: wait and ask again, ten times at most.
export async function patiently(request, RateLimited, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  for (let left=10;;left--) {
    try { return await request(); }
    catch (error) {
      if (!(error instanceof RateLimited) || left===0) throw error;
      await wait(error.retryAfter*1000);
    }
  }
}

// Retry only idempotent reads. A machine waking from sleep can time out
// either while fetching headers or partway through the response body.
export async function publicRead(read, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  for (let attempt=0;;attempt++) {
    try { return await read(); }
    catch (error) {
      if (error.name!=="TimeoutError" || attempt>=3) throw error;
      await wait(500*2**attempt);
    }
  }
}

export async function blobStore(prefix,receipts) {
  const {head,put,BlobNotFoundError,BlobServiceRateLimited} = await import("@vercel/blob");
  mkdirSync(receipts,{recursive:true});
  return {
    async read(path,id) {
      let meta;
      try { meta = await publicRead(()=>patiently(()=>head(prefix+path),BlobServiceRateLimited)); }
      catch (error) {
        if (error instanceof BlobNotFoundError) return null;
        throw error;
      }
      const receipt = id && meta.etag && join(receipts,digest(meta.url+" "+meta.etag));
      if (receipt && existsSync(receipt) && readFileSync(receipt,"utf8")===id)
        return {verified:id};
      // Avoid negative CDN cache entries from probes for a missing path.
      // Public readback deliberately carries no publisher credentials.
      for (let attempt=0;attempt<4;attempt++) {
        const url = new URL(meta.url);
        if (path===channel || attempt) url.searchParams.set("verify",crypto.randomUUID());
        const bytes = await publicRead(async () => {
          const res = await fetch(url,{headers:{"accept-encoding":"identity"},redirect:"error",signal:AbortSignal.timeout(60000)});
          if (res.ok && res.headers.get("etag")===meta.etag) return Buffer.from(await res.arrayBuffer());
          await res.body?.cancel();
          return null;
        });
        if (bytes) {
          if (receipt && digest(bytes)===id) writeFileSync(receipt,id);
          return {bytes,etag:meta.etag};
        }
        await new Promise(resolve=>setTimeout(resolve,500*2**attempt));
      }
      throw Error("Public verification failed for "+path);
    },
    async write(path,bytes,etag) {
      const result = await patiently(()=>put(prefix+path,bytes,{access:"public",addRandomSuffix:false,
        contentType:path.endsWith(".json")?"application/json":"application/octet-stream",
        cacheControlMaxAge:path===channel || path.startsWith("indexes/") ? 60 : 31536000,allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{})}),BlobServiceRateLimited);
      if (path===channel) {
        console.log(result.url);
        const deadline = Date.now()+90000;
        while (Date.now()<deadline) {
          const url = new URL(result.url);
          url.searchParams.set("session",crypto.randomUUID());
          const res = await fetch(url,{redirect:"error",signal:AbortSignal.timeout(10000)});
          if (res.ok && bytes.equals(Buffer.from(await res.arrayBuffer()))) return;
          await new Promise(resolve=>setTimeout(resolve,3000));
        }
        throw Error("Channel write accepted but public activation not confirmed. Check the current release before retrying.");
      }
    }
  };
}
