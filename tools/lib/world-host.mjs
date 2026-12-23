// Content addressing is a transport layer over the existing implicit grid.
// The packed player and private acquisition receipt never leave this machine.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { digest, member } from "../../pipeline/lib/file-inventory.mjs";

const channel = "channels/v1.json";
const encode = data => Buffer.from(JSON.stringify(data));
const hash = /^[a-f0-9]{64}$/u;
function add(objects, bytes, read = () => bytes) {
  const id = digest(bytes);
  objects.set(id,read);
  return id;
}

// Each immutable page owns its native availability bytes, its tile inventory
// and just the hashes of its direct descendants. Write children first.
export function planWorld(objects,pages,manifest) {
  const roots = {};
  for (const level of [14,7,0]) {
    for (const [path,page] of pages) {
      const [side,,l,x,y] = path.slice(0,-8).split("/");
      if (Number(l) !== level) continue;
      const id = add(objects,encode({subtree:page.bytes.toString("base64"),tiles:page.tiles,children:page.children ?? {}}));
      if (!level) roots[path] = id;
      else {
        const parent = pages.get(`${side}/s/${level-7}/${x>>7}/${y>>7}.subtree`);
        (parent.children ??= {})[path] = id;
      }
    }
  }
  if (Object.keys(roots).length !== 2) throw Error("Missing hemisphere");
  const bytes = encode({version:1,...manifest,roots});
  return {objects,id:digest(bytes),bytes};
}

// Only imported GPU textures matching the packed inputs belong in the public
// graph. Godot records MD5 in its import cache. Public identities use SHA-256.
function swatch(id, project, player, objects) {
  if (!/^[a-zA-Z0-9_.-]+$/u.test(id)) throw Error("Invalid swatch "+id);
  const dir = "textures/swatches/"+id;
  const info = JSON.parse(readFileSync(member(player,dir+"/texture.json")));
  const {tile_m,roughness_mean} = info;
  if (info.swatch !== id || info.format !== "worldkit/swatch-texture" || info.version !== 1 ||
      !(tile_m>0) || !(roughness_mean>=0 && roughness_mean<=1)) throw Error("Invalid swatch "+id);
  const result = {tile_m,roughness_mean,s3tc:{},etc2:{}};
  for (const name of ["basecolor","normal","roughness"]) {
    const source = dir+"/"+name+".png";
    const input = readFileSync(member(player,source));
    const config = readFileSync(member(player,source+".import"),"utf8");
    if (config !== readFileSync(member(project,source+".import"),"utf8")) throw Error("Different import settings "+source);
    const md = createHash("md5");
    let stem;
    for (const variant of name==="roughness"?[""]:["s3tc","etc2"]) {
      const path = config.split("\n").find(line=>line.startsWith(variant?"path."+variant+"=":"path="))?.split('"')[1];
      const match = path?.match(/^res:\/\/(\.godot\/imported\/[\w.]+-[a-f0-9]{32})(?:\.(s3tc|etc2))?\.ctex$/u);
      if (!match || (match[2]??"")!==variant || (stem && stem!==match[1])) throw Error("Missing "+variant+" import for "+source);
      stem = match[1];
      const file = member(project,path.slice(6));
      const bytes = readFileSync(file);
      if (bytes.toString("ascii",0,4)!=="GST2") throw Error("Invalid GPU texture "+file);
      md.update(bytes);
      const id = add(objects,bytes,()=>readFileSync(file));
      if (variant) result[variant][name] = id;
      else result.s3tc[name] = result.etc2[name] = id;
    }
    const receipt = readFileSync(member(project,stem+".md5"),"utf8");
    if (!receipt.includes('source_md5="'+createHash("md5").update(input).digest("hex")+'"') ||
        !receipt.includes('dest_md5="'+md.digest("hex")+'"')) throw Error("Stale Godot import "+source);
  }
  return result;
}

export function hostedPlan(root,project,validate) {
  const objects = new Map(), pages = new Map(), assets = {trees:{},swatches:{}};
  const player = join(root,"player");
  const packed = JSON.parse(readFileSync(member(root,"release.json")));
  const file = (group,path) => {
    const read = () => readFileSync(member(join(root,group),path));
    const id = packed.files[group][path];
    if (!hash.test(id)) throw Error("Unverified file "+path);
    objects.set(id,read);
    return id;
  };
  const materials = JSON.parse(readFileSync(member(player,"materials.json"))).materials;
  let far;
  validate(root,packed.files,{
    page(path,bytes) { pages.set(path,{bytes,tiles:{}}); },
    tile(page,path,tile,kinds) {
      const needs = new Set();
      for (const mesh of tile.meshes ?? []) for (const prim of mesh.primitives) {
        if (prim.material === undefined) continue; // collision-only primitives
        const name = tile.materials[prim.material].name;
        const id = name.startsWith("swatch_") ? name.slice(7) : materials[name]?.swatch;
        if (!id) continue;
        needs.add("swatches/"+id);
        if (!Object.hasOwn(assets.swatches,id)) assets.swatches[id] = swatch(id,project,player,objects);
      }
      for (const obj of tile.asset.extras?.objects ?? []) {
        const model = kinds.get(obj.kind)[obj.variant].models?.[obj.model];
        if (!model) continue;
        far ??= JSON.parse(readFileSync(member(player,"trees/far.json")));
        const record = far.models[model.file];
        if (record?.sha256!==model.sha256 || JSON.stringify(far.levels)!=="[[3,45],[8,110],[20,220]]" ||
            record.far?.length!==3) throw Error("Stale far levels "+model.file);
        needs.add("trees/"+model.file);
        assets.trees[model.file] = {hash:file("player","trees/"+model.file),far:record.far};
      }
      pages.get(page).tiles[path] = {hash:file("tiles",path),assets:[...needs].sort()};
    }
  });
  return planWorld(objects,pages,{
    tileset:file("tiles","tileset.json"),library:file("tiles","library.json"),
    assets:add(objects,encode(assets)), materials:packed.files.player["materials.json"],
    harness:packed.harness,world:packed.world,assetRevision:packed.assets,preview:packed.preview
  });
}

async function activate(store,plan,expected,write,beforeActivation) {
  const current = await store.read(channel);
  const previous = current ? JSON.parse(current.bytes).release : "new";
  if (previous !== expected || (current && !current.etag)) throw Error("Channel changed. Expected "+expected+", got "+previous);
  const {materials} = JSON.parse(plan.bytes);
  if (!hash.test(materials) || digest(plan.bytes)!==plan.id) throw Error("Invalid candidate manifest");
  if (current) {
    if (!hash.test(previous)) throw Error("Invalid active release");
    const active = await store.read("releases/"+previous+".json");
    if (!active || digest(active.bytes)!==previous || JSON.parse(active.bytes).materials!==materials)
      throw Error("Incompatible or damaged active player materials");
  }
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
  if (previous!==plan.id) await store.write(channel,encode({version:1,release:plan.id}),current?.etag);
  return plan.id;
}

export const upload = (store,plan,expected,beforeActivation) => activate(store,plan,expected,true,beforeActivation);
export const switchChannel = (store,plan,expected) => activate(store,plan,expected,false);

// Walk the immutable graph, never a mutable local checkout or imported
// texture directory. Recheck every reachable object before switching back.
export async function rollback(store,id,expected) {
  async function verified(key,sha) {
    if (!hash.test(sha)) throw Error("Invalid release or object ID");
    const item = await store.read(key);
    if (!item || digest(item.bytes)!==sha) throw Error("Missing or corrupt "+key);
    return item.bytes;
  }
  const bytes = await verified("releases/"+id+".json",id);
  const manifest = JSON.parse(bytes);
  if (manifest.version!==1 || Object.keys(manifest.roots).length!==2) throw Error("Unknown hosted release");
  const objects = new Map();
  function requireObject(sha) {
    if (!hash.test(sha)) throw Error("Invalid dependency digest");
    objects.set(sha,null);
  }
  const document = async sha => JSON.parse(await verified("objects/"+sha,sha));
  requireObject(manifest.tileset);
  requireObject(manifest.library);
  const assets = await document(manifest.assets);
  for (const model of Object.values(assets.trees)) requireObject(model.hash);
  for (const set of Object.values(assets.swatches))
    for (const variant of [set.s3tc,set.etc2])
      for (const name of ["basecolor","normal","roughness"]) requireObject(variant[name]);
  const pages = new Set(Object.values(manifest.roots));
  for (const sha of pages) {
    const page = await document(sha);
    for (const child of Object.values(page.children)) pages.add(child);
    for (const tile of Object.values(page.tiles)) requireObject(tile.hash);
  }
  return switchChannel(store,{id,objects,bytes},expected);
}

export async function blobStore(prefix = "",receipts = null) {
  const {head,put,BlobNotFoundError} = await import("@vercel/blob");
  if (receipts) mkdirSync(receipts,{recursive:true});
  return {
    async read(path,id) {
      let meta;
      try { meta = await head(prefix+path); }
      catch (error) {
        if (error instanceof BlobNotFoundError) return null;
        throw error;
      }
      const receipt = receipts && id && meta.etag && join(receipts,digest(meta.url+" "+meta.etag));
      if (receipt && existsSync(receipt) && readFileSync(receipt,"utf8")===id)
        return {verified:id};
      // Avoid negative CDN cache entries from probes for a missing path.
      // Public readback deliberately carries no publisher credentials.
      for (let attempt=0;attempt<4;attempt++) {
        const url = new URL(meta.url);
        if (path===channel || attempt) url.searchParams.set("verify",crypto.randomUUID());
        const res = await fetch(url,{headers:{"accept-encoding":"identity"},redirect:"error",signal:AbortSignal.timeout(60000)});
        if (res.ok && res.headers.get("etag")===meta.etag) {
          const bytes = Buffer.from(await res.arrayBuffer());
          if (receipt && digest(bytes)===id) writeFileSync(receipt,id);
          return {bytes,etag:meta.etag};
        }
        await res.body?.cancel();
        await new Promise(resolve=>setTimeout(resolve,500*2**attempt));
      }
      throw Error("Public verification failed for "+path);
    },
    async write(path,bytes,etag) {
      const result = await put(prefix+path,bytes,{access:"public",addRandomSuffix:false,
        contentType:path.endsWith(".json")?"application/json":"application/octet-stream",
        cacheControlMaxAge:path===channel || path.startsWith("indexes/") ? 60 : 31536000,allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{})});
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
