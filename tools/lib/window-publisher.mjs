// Signing and uploading are separate jobs. No discovery by directory scan.
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readArchive } from "../../pipeline/lib/solution-archive.mjs";
import { digest, member } from "../../pipeline/lib/file-inventory.mjs";
import { authenticated, trustId } from "../../pipeline/lib/window-bundles.mjs";
import { area, bundleLimit, signWindows } from "../../pipeline/lib/window-bundles.mjs";
import { blobStore } from "./world-host.mjs";

export async function publishWindows(files, publicKey) {
  return uploadWindows(await blobStore("build-cache/v1/"+trustId(publicKey)+"/"), files, publicKey);
}

// Verify the complete signed allowlist before the first public write.
export async function uploadWindows(store, files, publicKey) {
  trustId(publicKey);
  const objects=new Map(), pages=new Map();
  for (const [path,bytes] of files) {
    if (!path.startsWith("indexes/")) continue;
    const id=path.slice(8);
    const page=authenticated(id,bytes,publicKey);
    if (page.expires<=Date.now()) throw Error("Expired window index");
    pages.set(path,{page,bytes});
    for (const [object,entries] of Object.entries(Object.groupBy(page.windows,w=>w.object))) {
      const key="objects/"+object;
      const data=files.get(key);
      if (!data || digest(data)!==object) throw Error("Wrong bundle digest");
      let at=0;
      for (const entry of entries) {
        if (digest(data.subarray(at,at+entry.size))!==entry.sha) throw Error("Wrong archive digest");
        at+=entry.size;
      }
      if (at!==data.length) throw Error("Wrong window inventory");
      objects.set(key,data);
    }
  }
  if (!pages.size || pages.size+objects.size!==files.size) throw Error("Unexpected publication inventory");
  for (const [path,{page,bytes}] of pages) {
    const prior=await store.read(path);
    const old=prior && authenticated(page.area,prior.bytes,publicKey);
    const generation=old?.generation ?? 0;
    if (generation>page.generation) throw Error("Window index rollback");
    if (generation===page.generation && !bytes.equals(prior.bytes)) throw Error("Window index conflict");
    if (prior && !prior.etag) throw Error("Missing window index ETag");
    // The protected writer retains the exact signed pages. A key may
    // disappear and return, so checking only the active page is insufficient.
    const known=new Map();
    // A prior interrupted upload can leave an authenticated page ahead
    // of the active pointer. Count it even after it expires.
    for (let i=1;i<=Math.max(generation,page.generation-1);i++) {
      const past=await store.read("history/"+page.area+"/"+i);
      if (!past || (i===generation && !past.bytes.equals(prior.bytes))) throw Error("Incomplete window history generation");
      const record=authenticated(page.area,past.bytes,publicKey);
      if (record.generation!==i) throw Error("Incorrect history generation");
      for (const w of record.windows) {
        if (known.has(w.key) && known.get(w.key)!==w.sha) throw Error("Window history conflict");
        known.set(w.key,w.sha);
      }
    }
    for (const w of page.windows)
      if (known.has(w.key) && known.get(w.key)!==w.sha) throw Error("Window result conflict");
    pages.get(path).prior=prior;
  }
  async function put(path,bytes,prior) {
    if (prior?.bytes.equals(bytes)) return;
    if (prior && !pages.has(path)) throw Error("Immutable bundle conflict");
    await store.write(path,bytes,prior?.etag);
    const check=await store.read(path);
    if (!check?.bytes.equals(bytes)) throw Error("Public verification failed for "+path);
  }
  for (const [path,bytes] of objects) await put(path,bytes,await store.read(path));
  for (const [path,{bytes,page,prior}] of pages) {
    if (page.expires<=Date.now()) throw Error("Expired window index");
    const history="history/"+page.area+"/"+page.generation;
    await put(history,bytes,await store.read(history));
    await put(path,bytes,prior);
  }
}

// Protected signing job only. The release operator supplies the approved
// subset independently of the reviewed producer's successful build record.
// Limit memory to one level-14 area. Never walk a shared solution directory.
export function signApprovedArea(directory, build, approved, options) {
  if (!Array.isArray(build.failures) || build.failures.length!==0 || build.runtime!==options.runtime || !build.windows.length)
    throw Error("Expected a successful compatible build");
  const computed=new Map();
  for (const {name,key,source} of build.windows) {
    if (source!=="computed" || computed.has(name)) throw Error("Expected freshly computed windows");
    computed.set(name,key);
  }
  if (!approved.length || approved.length>341) throw Error("Invalid approved window count");
  const id=area(approved[0].name);
  using temp=mkdtempDisposableSync(join(tmpdir(),"approved-windows-"));
  const entries=approved.map(({name,key,sha})=>{
    if (area(name)!==id || !/^[a-f0-9]{64}$/.test(key) || computed.get(name)!==key)
      throw Error("Unexpected approved window");
    const bytes=readFileSync(member(directory,key+".window"));
    if (bytes.length>bundleLimit || digest(bytes)!==sha) throw Error("Wrong approved window digest or size");
    const copy=join(temp.path,key);
    writeFileSync(copy,bytes,{flag:"wx",mode:0o600});
    const mesh=readArchive(copy,key,"window");
    if (!geometry(mesh)) throw Error("Unexpected window geometry");
    return {name,key,bytes};
  });
  return signWindows(entries,options);
}

function geometry(mesh) {
  const exact=(v,fields)=>v && Object.keys(v).sort().join(" ")===fields;
  const array=(v,n,test)=>Array.isArray(v) && v.length===n && Object.keys(v).length===n &&
    Object.keys(v).every((key,i)=>key===String(i) && test(v[i]));
  const integer=Number.isSafeInteger;
  return exact(mesh,"triangles vertices worst worstOf") &&
    (Number.isFinite(mesh.worst) || (Number.isNaN(mesh.worst) && mesh.vertices.some(v=>Number.isNaN(v.height)))) &&
    mesh.worstOf instanceof Map && !Object.keys(mesh.worstOf).length &&
    [...mesh.worstOf].every(([owner,value])=>integer(owner) && (Number.isFinite(value) || (Number.isNaN(mesh.worst) && Number.isNaN(value)))) &&
    array(mesh.vertices,mesh.vertices?.length,v=>exact(v,"height point") &&
      // slice.mjs uses NaN for missing pad samples and drops them after meshing.
      (Number.isFinite(v.height) || Number.isNaN(v.height)) && array(v.point,2,integer)) &&
    array(mesh.triangles,mesh.triangles?.length,t=>exact(t,"corners owner") && integer(t.owner) &&
      array(t.corners,3,i=>integer(i) && i>=0 && i<mesh.vertices.length));
}
