// Private entry point of a locked, archived main build. Only the input
// objects are shared. Start with no solver results or imported bundles.
import { copyFileSync, constants, linkSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { digest, fileDigest, member } from "../../pipeline/lib/file-inventory.mjs";
import { cacheRoot, snapshotData } from "../../pipeline/lib/shared-cache.mjs";
import { refuseUnlessLocked } from "../machine-lock.mjs";

export async function capture(args, buildWorld) {
  const [place,out,...flags]=args;
  if (!flags.includes("--grade") || flags.some(f=>f.startsWith("--cells")) ||
      process.env.WK_CACHE_REMOTE || process.env.WK_PUBLIC_BUILD_CACHE!=="off")
    throw Error("Expected a clean full graded mesh capture");
  const dir=dirname(resolve(place)), data=join(dir,"data");
  if (lstatSync(data,{throwIfNoEntry:false})) throw Error("Capture needs a fresh archived place");
  const pin=JSON.parse(readFileSync(member(dir,"downloads.lock.json")));
  const id=digest(JSON.stringify(pin)), shared=cacheRoot(), snapshot=snapshotData(id);
  const dest=join(dirname(resolve(out)),"meshes");
  mkdirSync(dest,{mode:0o700});
  using work=mkdtempDisposableSync(join(shared,".mesh-capture-"));
  const objects=join(work.path,"objects");
  mkdirSync(objects);
  for (const hash of new Set(Object.values(pin.files))) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid download digest");
    linkSync(member(shared,"objects/"+hash),join(objects,hash));
  }
  const original=process.env.WK_CACHE_ROOT;
  process.env.WK_CACHE_ROOT=work.path;
  const windows=[], seen=new Set();
  try {
    const result=await buildWorld(args,{window({name,key,source}) {
      if (source!=="computed" || seen.has(name) || !/^[a-f0-9]{64}$/.test(key))
        throw Error("Expected unique freshly computed terrain windows");
      seen.add(name);
      const file=key+".window";
      const sourceFile=member(work.path,"solutions/"+file);
      const target=join(dest,file);
      copyFileSync(sourceFile,target,constants.COPYFILE_EXCL);
      windows.push({name,key,source,sha:fileDigest(target)});
    }});
    if (result.failures.length || !windows.length) throw Error("Expected a successful build with terrain windows");
    writeFileSync(join(dest,"inventory.json"),JSON.stringify({
      runtime:fileDigest(process.execPath),failures:result.failures,windows,
    }),{flag:"wx",mode:0o600});
  } finally {
    if (original===undefined) delete process.env.WK_CACHE_ROOT;
    else process.env.WK_CACHE_ROOT=original;
    if (lstatSync(data,{throwIfNoEntry:false})) {
      if (readlinkSync(data)!==join(work.path,"snapshots",id,"data")) throw Error("Unexpected capture data link");
      unlinkSync(data);
    }
    symlinkSync(snapshot,data);
  }
}

if (import.meta.main) {
  refuseUnlessLocked();
  const { buildWorld }=await import("../../pipeline/build-slice.mjs");
  await capture(process.argv.slice(2),buildWorld);
}
