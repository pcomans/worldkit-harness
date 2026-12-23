// Signed contributor meshes. Only the publisher holds a private key.
// Each index is a 64-byte Ed25519 signature and the exact JSON it covers.
// Bundles concatenate the existing archives in signed inventory order.
import { sign, verify } from "node:crypto";
import { linkSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { digest, member } from "./file-inventory.mjs";
import { parseTileId, tileId } from "./quad-grid.mjs";

const format = "worldkit-window-v1";
export function trustId(key) {
  if (key?.type!=="public" || key.asymmetricKeyType!=="ed25519") throw Error("Missing public window verification key");
  return digest(key.export({type:"spki",format:"der"}));
}
export const indexLimit = 256 * 1024, bundleLimit = 4 * 1024 * 1024;
const hash = s => typeof s==="string" && /^[a-f0-9]{64}$/.test(s);
const positive = n => Number.isSafeInteger(n) && n>0;
export function area(name) {
  const {L,x,y} = parseTileId(name);
  if (L < 14 || tileId(L,x,y)!==name) throw Error("Invalid window name");
  const divisor = 2 ** (L-14);
  return "14-"+Math.floor(x/divisor)+"-"+Math.floor(y/divisor);
}

export function signWindows(entries,{generation,expires,runtime,privateKey}) {
  if (!entries.length || privateKey.asymmetricKeyType!=="ed25519") throw Error("Invalid window signing inputs");
  const files = new Map();
  for (const [id,group] of Object.entries(Object.groupBy(entries,e=>area(e.name)))) {
    const windows = [];
    let pending = [], size = 0;
    function flush() {
      if (!pending.length) return;
      const data = Buffer.concat(pending.map(e=>e.bytes));
      const object = digest(data);
      files.set("objects/"+object,data);
      for (const {name,key,bytes} of pending)
        windows.push({name,key,object,size:bytes.length,sha:digest(bytes)});
      pending = [];
      size = 0;
    }
    for (const entry of group.sort((a,b)=>a.name<b.name?-1:1)) {
      if (size+entry.bytes.length > bundleLimit) flush();
      pending.push(entry);
      size += entry.bytes.length;
    }
    flush();
    const page = {format,area:id,runtime,generation,expires,windows};
    validate(page,id);
    const body = Buffer.from(JSON.stringify(page));
    if (body.length+64>indexLimit) throw Error("Oversized index");
    files.set("indexes/"+id,Buffer.concat([sign(null,body,privateKey),body]));
  }
  return files;
}

export function authenticated(id,bytes,publicKey) {
  const body = bytes.subarray(64);
  if (bytes.length>indexLimit || !verify(null,body,publicKey,bytes.subarray(0,64)))
    throw Error("Wrong window index signature");
  const page = JSON.parse(body);
  validate(page,id);
  return page;
}

function validate(page,id) {
  if (page?.area!==id) throw Error("Wrong window index area");
  if (page.format!==format || !positive(page.generation) || !positive(page.expires) ||
      !hash(page.runtime) || !Array.isArray(page.windows) || !page.windows.length || page.windows.length>341)
    throw Error("Invalid window index");
  const names=new Set(), keys=new Set(), lengths=new Map();
  for (const {name,key,object,size,sha} of page.windows) {
    const length = (lengths.get(object)??0)+size;
    if (!hash(key) || !hash(object) || !hash(sha) || !positive(size) || length>bundleLimit ||
        area(name)!==id || names.has(name) || keys.has(key)) throw Error("Invalid window inventory");
    lengths.set(object,length);
    names.add(name);
    keys.add(key);
  }
}

// Keep imports separate from locally produced solutions. Preserve their
// signed provenance across processes and never expose them to B2 sync.
function local(root,name) {
  try { return readFileSync(member(root,name)); }
  catch (error) { if (error.code!=="ENOENT") throw error; }
}
function install(root,name,bytes) {
  using temp = mkdtempDisposableSync(join(root,".pending-"));
  const staged = join(temp.path,"entry");
  writeFileSync(staged,bytes,{flag:"wx",mode:0o600});
  try { linkSync(staged,member(root,name)); }
  catch (error) {
    if (error.code!=="EEXIST") throw error;
    if (!local(root,name).equals(bytes)) throw Error("Window cache conflict for "+name);
  }
}

export function windowReader({root,runtime,publicKey,minimum,fetch,report,policy="on",now=Date.now}) {
  if (!["off","on"].includes(policy)) throw Error("Invalid WK_PUBLIC_BUILD_CACHE");
  if (!hash(runtime) || !positive(minimum) || publicKey.asymmetricKeyType!=="ed25519")
    throw Error("Missing window trust settings");
  report("WK_PUBLIC_BUILD_CACHE="+policy);
  const pages = new Map(), objects = new Map();
  let online = policy==="on";
  function request(path,limit) {
    if (!online) return;
    const bytes = fetch(path,limit);
    if (bytes===null) {
      if (path.startsWith("objects/")) throw Error("Missing signed window bundle");
      return null;
    }
    if (bytes===undefined) {
      report("Window service unavailable, computing missing meshes locally");
      online = false;
    } else if (!Buffer.isBuffer(bytes) || bytes.length>limit) throw Error("Invalid response size");
    return bytes;
  }
  function highest(dir) {
    let high=0;
    for (const file of readdirSync(dir)) {
      if (file.startsWith(".pending-")) continue;
      if (!positive(Number(file)) || String(Number(file))!==file) throw Error("Unexpected generation");
      high = Math.max(high,Number(file));
    }
    return high;
  }
  function checkHistory(id,dir,page) {
    // Repacking can change bundle hashes. The exact archive for a
    // previously signed key must remain byte-identical in this trial.
    const previous = new Map();
    for (const file of readdirSync(dir)) {
      if (file.startsWith(".pending-")) continue;
      const prior = authenticated(id,local(dir,file),publicKey);
      if (String(prior.generation)!==file) throw Error("Window index rollback");
      for (const item of prior.windows) {
        if (previous.has(item.key) && previous.get(item.key)!==item.sha)
          throw Error("Window result conflict");
        previous.set(item.key,item.sha);
      }
    }
    for (const item of page.windows)
      if (previous.has(item.key) && previous.get(item.key)!==item.sha)
        throw Error("Window result conflict");
  }
  function index(id,dir) {
    const high = highest(dir);
    const incoming = request("indexes/"+id,indexLimit);
    const bytes = incoming ?? (high ? local(dir,String(high)) : undefined);
    if (!bytes) return;
    const page = authenticated(id,bytes,publicKey);
    if (page.generation<Math.max(high,minimum) || (!incoming && page.generation!==high))
      throw Error("Window index rollback");
    if (incoming) {
      checkHistory(id,dir,page);
      install(dir,String(page.generation),bytes);
    }
    // Another process can link a different generation while we install.
    // Also verify the entire retained history on an offline first lookup.
    checkHistory(id,dir,page);
    return page;
  }
  function current(page,dir) {
    if (page.generation!==highest(dir)) throw Error("Window index rollback");
    if (page.expires>now()) return true;
    report("Window index expired, computing locally");
    return false;
  }
  return (name,key) => {
    const id = area(name);
    const dir = member(root,id);
    if (!pages.has(id)) {
      mkdirSync(dir,{recursive:true,mode:0o700});
      pages.set(id,index(id,dir));
    }
    const page = pages.get(id);
    if (!page || !current(page,dir)) return;
    if (page.runtime!==runtime) return;
    const match = page.windows.find(e=>e.name===name && e.key===key);
    if (!match) return;
    const object = match.object;
    if (!objects.has(object)) {
      const cached = local(root,object);
      const data = cached ?? request("objects/"+object,bundleLimit);
      if (!data) return;
      if (data.length>bundleLimit || digest(data)!==object) throw Error("Wrong window bundle digest");
      const members = new Map();
      let at = 0;
      for (const entry of page.windows.filter(e=>e.object===object)) {
        const bytes = data.subarray(at,at+entry.size);
        if (bytes.length!==entry.size || digest(bytes)!==entry.sha) throw Error("Wrong window inventory");
        members.set(entry.key,bytes);
        at += entry.size;
      }
      if (at!==data.length) throw Error("Unexpected window inventory bytes");
      if (!cached) install(root,object,data);
      if (objects.size>=8) objects.delete(objects.keys().next().value);
      objects.set(object,members);
    }
    const bytes = objects.get(object).get(key);
    if (!bytes || bytes.length!==match.size || digest(bytes)!==match.sha) throw Error("Wrong window inventory");
    if (current(page,dir)) return bytes;
  };
}
