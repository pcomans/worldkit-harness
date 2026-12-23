// Synthetic finish rehearsal only. Keep the original directory enumeration,
// ordered key stream and every before/after check in solve-cache.mjs.
import { createHash } from "node:crypto";
import { openSync, closeSync, readSync, readFileSync, statSync, fstatSync } from "node:fs";
import { digest } from "../../pipeline/lib/file-inventory.mjs";

// Retain at most one descriptor per producer path for this synchronous
// child. Metadata selects a handle. Only a full byte comparison permits
// reuse of a digest. Read one extra byte to detect an append.
export class SourceFiles {
  #files = new Map();
  #scratch = Buffer.alloc(0);

  hash(path) {
    const entry = this.#files.get(path);
    if (entry) {
      const stat = statSync(path,{bigint:true});
      const {fd,dev,ino,bytes,hash} = entry;
      if (stat.dev===dev && stat.ino===ino && stat.size===BigInt(bytes.length)) {
        const length = bytes.length+1;
        if (this.#scratch.length<length) this.#scratch=Buffer.allocUnsafe(length);
        const n = readSync(fd,this.#scratch,0,length,0);
        if (n===bytes.length && bytes.equals(this.#scratch.subarray(0,n))) return hash;
      }
      this.#files.delete(path);
      closeSync(fd);
    }
    const fd = openSync(path,"r");
    try {
      const stat = fstatSync(fd,{bigint:true});
      if (!stat.isFile()) throw Error("Expected a producer file: "+path);
      const bytes = readFileSync(fd);
      const hash = digest(bytes);
      this.#files.set(path,{fd,dev:stat.dev,ino:stat.ino,bytes,hash});
      return hash;
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }

  [Symbol.dispose]() {
    for (const {fd} of this.#files.values()) closeSync(fd);
    this.#files.clear();
  }
}

// The fingerprint writer emits complete JSON strings or ASCII tokens.
// Buffer whole tokens only, keeping the exact UTF-8 input to SHA-256.
export function bufferedHash() {
  const hash=createHash("sha256");
  let pending="";
  return {
    update(token) {
      pending+=token;
      if (pending.length>=32768) {
        hash.update(pending);
        pending="";
      }
    },
    digest(format) { return hash.update(pending).digest(format); },
  };
}

export const sources = new SourceFiles();
export function profileCache(source) {
  if (digest(source)!=="83c6e65290825e52e0f2e3442ee1610ec155fbc7d0debd9482ddacfe573c6c61")
    throw Error("Review solve-cache.mjs before profiling its checks");
  // The original control and candidate receive identical timer boundaries.
  const imports = 'import {sources,bufferedHash} from '+JSON.stringify(import.meta.url)
    +'; import {measure,fastCache} from '+JSON.stringify(new URL("./incremental-profile.mjs",import.meta.url).href)+';\n';
  return imports+source
    .replace("function installedSources(walls)", "function installedSources(walls,fast=false)")
    .replace("hash(readFileSync(join(pipeline, path)))",
      "(fast ? sources.hash(join(pipeline,path)) : hash(readFileSync(join(pipeline,path))))")
    .replace("installedSources(walls) !== loaded",
      'measure("sources."+stage,()=>installedSources(walls,fastCache(stage))) !== loaded')
    .replace('function fingerprint(inputs) {\n  const code = createHash("sha256");',
      'function fingerprint(inputs,fast=false) {\n  const code = fast ? bufferedHash() : createHash("sha256");')
    .replace("() => fingerprint([version, place.id, place.origin.lon, place.origin.lat, inputs])",
      '() => measure("key."+stage,()=>fingerprint([version,place.id,place.origin.lon,place.origin.lat,inputs],fastCache(stage)))')
    .replace("const local = load(file);",'const local = measure("load."+stage,()=>load(file));')
    .replace("data ? decode(data) : solve()", 'data ? measure("decode."+stage,()=>decode(data)) : solve()');
}

export function windowOverhead(total) {
  return (total.meshWindow ?? 0) - (total.meshTile ?? 0) - (total.shadowMiss ?? 0);
}

// Pair each verified hit with the original mesher on that exact window.
// A miss includes a second mesh and installation, so it cannot price a hit.
export function shadowCost(rows, misses) {
  const excluded = new Set(misses);
  if (excluded.size !== misses.length || misses.some(id => !Object.hasOwn(rows,id)))
    throw Error("Invalid shadow miss list");
  const hits = Object.entries(rows).filter(([id]) => !excluded.has(id)).map(([,row]) => row);
  function summary(group) {
    if (!group.length) throw Error("No measured shadow hits");
    const ratios = [];
    let savedMs = 0;
    for (const {descriptor,lookup,fresh} of group) {
      if (![descriptor,lookup,fresh].every(Number.isFinite) || descriptor < 0 || lookup < 0 || fresh <= 0)
        throw Error("Invalid shadow timing");
      ratios.push((descriptor + lookup) / fresh);
      savedMs += fresh - descriptor - lookup;
    }
    ratios.sort((a,b) => a-b);
    const half = ratios.length/2;
    const medianRatio = (ratios[Math.floor(half)] + ratios[Math.ceil(half)-1])/2;
    return {hits:ratios.length, medianRatio, slower:ratios.filter(n => n > 1).length, savedMs};
  }
  const groups = Object.groupBy(hits, row => row.level);
  const levels = Object.fromEntries(Object.entries(groups).map(([level,group]) => [level,summary(group)]));
  return {...summary(hits), levels};
}
