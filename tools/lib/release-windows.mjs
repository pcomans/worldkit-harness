// Owner-side release handoff. Only the signed indexes and bundle bytes
// reach Blob. The receipt, approvals and package signature stay private.
import { createPublicKey, sign, verify as verifySignature } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { digest, inventory, member, verify } from "../../pipeline/lib/file-inventory.mjs";
import { area, authenticated, trustId } from "../../pipeline/lib/window-bundles.mjs";
import { source } from "../../pipeline/lib/window-source.mjs";
import { inputKey } from "../main-build.mjs";
import { publishWindows, signApprovedArea } from "./window-publisher.mjs";

function trust(pin) {
  if (!pin || !/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/build-cache\/v1\/$/.test(pin.url) ||
      !Number.isSafeInteger(pin.minimum) || pin.minimum<1) throw Error("Missing release mesh trust pin");
  const key=createPublicKey(pin.publicKey);
  trustId(key);
  return key;
}

export function requireHost(pin,url) {
  if (new URL(url).origin!==new URL(pin.url).origin) throw Error("Wrong Blob host for terrain meshes");
}

function capture(root) {
  const bytes=readFileSync(member(root,"complete.json"));
  const record=JSON.parse(bytes);
  if (record.key!==basename(resolve(root)) || record.key!==inputKey(record) ||
      record.verdict!=="" || !record.release?.downloads || !record.release.assets ||
      !record.flags.includes("--grade") || record.flags.some(f=>f.startsWith("--cells")))
    throw Error("Expected a successful full pinned joined build");
  const raw=readFileSync(member(root,"meshes/inventory.json"));
  if (digest(raw)!==record.meshInventory) throw Error("Mesh inventory differs from receipt");
  const build=JSON.parse(raw);
  if (!Array.isArray(build.windows) || !build.windows.length ||
      !Array.isArray(build.failures) || build.failures.length) throw Error("Invalid capture");
  const groups=new Map();
  for (const w of build.windows) {
    if (w.source!=="computed") throw Error("Expected computed windows");
    const id=area(w.name);
    if (!groups.has(id)) groups.set(id,new Map());
    const group=groups.get(id);
    if (group.has(w.name)) throw Error("Duplicate captured window");
    group.set(w.name,w);
  }
  return {build,groups,receipt:digest(bytes)};
}

function approvedGroup(groups,windows) {
  if (!Array.isArray(windows) || !windows.length) throw Error("Missing approved area");
  const id=area(windows[0].name), group=groups.get(id);
  if (group?.size!==windows.length || new Set(windows.map(w=>w.name)).size!==windows.length)
    throw Error("Approval must cover one complete captured area");
  for (const w of windows) {
    const actual=group.get(w.name);
    if (!actual || actual.sha!==w.sha || actual.key!==w.key) throw Error("Wrong approved area member");
  }
  return id;
}

export function signCapture(root,approval,out,privateKey,pin=source) {
  const key=trust(pin);
  if (trustId(createPublicKey(privateKey))!==trustId(key)) throw Error("Wrong mesh signing key");
  const {build,groups,receipt}=capture(root);
  if (approval.receipt!==receipt) throw Error("Wrong approved receipt");
  if (!Array.isArray(approval.areas) || !approval.areas.length || !Number.isSafeInteger(approval.expires) ||
      approval.expires<=Date.now()) throw Error("Invalid or expired mesh approval");
  const selected=new Set();
  using staged=mkdtempDisposableSync(join(dirname(resolve(out)),".sign-"));
  const payload=join(staged.path,"payload");
  mkdirSync(payload);
  for (const {generation,windows} of approval.areas) {
    const id=approvedGroup(groups,windows);
    if (selected.has(id) || generation<pin.minimum) throw Error("Duplicate area or obsolete generation");
    selected.add(id);
    const files=signApprovedArea(join(root,"meshes"),{...build,windows:[...groups.get(id).values()]},windows,
      {runtime:build.runtime,privateKey,generation,expires:approval.expires});
    for (const [path,bytes] of files) {
      const file=member(payload,path);
      mkdirSync(dirname(file),{recursive:true});
      writeFileSync(file,bytes,{flag:"wx",mode:0o600});
    }
  }
  const body=Buffer.from(JSON.stringify({format:"worldkit-mesh-release-v1",receipt,url:pin.url,files:inventory(payload)}));
  mkdirSync(out,{mode:0o700});
  renameSync(payload,join(out,"payload"));
  writeFileSync(join(out,"proof"),Buffer.concat([sign(null,body,privateKey),body]),{flag:"wx",mode:0o600});
}

export function checkPackage(root,out,pin=source) {
  const key=trust(pin);
  const proof=readFileSync(member(out,"proof")), body=proof.subarray(64);
  if (!verifySignature(null,body,key,proof.subarray(0,64))) throw Error("Wrong package signature");
  const meta=JSON.parse(body);
  const {receipt,build,groups}=capture(root);
  if (meta.format!=="worldkit-mesh-release-v1" || meta.receipt!==receipt || meta.url!==pin.url)
    throw Error("Wrong mesh package receipt or host");
  const paths=Object.keys(meta.files);
  const expected=Object.fromEntries(paths.map(path=>["payload/"+path,meta.files[path]]));
  verify(out,{...expected,proof:digest(proof)});
  const payload=member(out,"payload");
  // Check before player upload, then rehash the exact buffers sent. Keep
  // at most one area's bundles in memory at a time.
  function bytes(path) {
    const data=readFileSync(member(payload,path));
    if (digest(data)!==meta.files[path]) throw Error("Changed signed mesh file "+path);
    return data;
  }
  const areas=new Map(), files=new Set();
  for (const path of paths.filter(p=>p.startsWith("indexes/"))) {
    const page=authenticated(path.slice(8),bytes(path),key);
    if (page.runtime!==build.runtime || page.generation<pin.minimum || page.expires<=Date.now())
      throw Error("Incompatible or expired mesh index");
    approvedGroup(groups,page.windows);
    const entries=new Set([path,...page.windows.map(w=>"objects/"+w.object)]);
    areas.set(page.area,entries);
    for (const entry of entries) files.add(entry);
  }
  if (!areas.size || files.size!==paths.length || paths.some(path=>!files.has(path)))
    throw Error("Unexpected mesh package inventory");
  return {files,async upload(send=publishWindows) {
    for (const entries of areas.values())
      await send(new Map([...entries].map(path=>[path,bytes(path)])),key);
  }};
}

export async function prepareMeshUpload(root,out) {
  const checked=checkPackage(root,out);
  const {list}=await import("@vercel/blob");
  const {blobs}=await list({limit:1});
  if (!blobs.length) throw Error("Cannot confirm Blob host from empty store");
  requireHost(source,blobs[0].url);
  return ()=>checked.upload();
}
