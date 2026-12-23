import { spawnSync } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { fileDigest, member } from "./file-inventory.mjs";
import { cacheRoot } from "./shared-cache.mjs";
import { trustId, windowReader } from "./window-bundles.mjs";
import { source } from "./window-source.mjs";

export function meshSession(pin=source,policy=process.env.WK_PUBLIC_BUILD_CACHE ?? "on",report=message=>console.log("\n"+message)) {
  if (!["on","off"].includes(policy)) throw Error("Invalid WK_PUBLIC_BUILD_CACHE");
  if (!pin) {
    report("WK_PUBLIC_BUILD_CACHE="+policy+" (source unconfigured)");
    return;
  }
  const {url,publicKey,minimum}=pin;
  if (!/^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/build-cache\/v1\/$/.test(url) &&
      !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/$/.test(url)) throw Error("Invalid pinned mesh origin");
  const verificationKey=createPublicKey(publicKey);
  const namespace=trustId(verificationKey);
  const base=url.startsWith("https:") ? url+namespace+"/" : url;
  const runtime=fileDigest(process.execPath);
  // Bound searches that find nothing without cutting off productive builds.
  // The synchronous reader may fetch an index and then its matching bundle
  // in one lookup. Only a fully verified hit earns that lookup's time back.
  let remainingMs=3000, lookupMs=0;
  function fetch(path,limit) {
    if (policy==="off") throw Error("Transport reached while opted out");
    if (!/^(indexes\/14-\d+-\d+|objects\/[a-f0-9]{64})$/.test(path)) throw Error("Invalid mesh route");
    if (remainingMs<1) {
      report("Contributor mesh miss budget exhausted");
      return;
    }
    // Only an authenticated exact match can request a bundle (up to 4 MiB).
    const timeoutMs=path.startsWith("objects/") ? 8000 : Math.min(1500,Math.floor(remainingMs));
    const tick=performance.now();
    const r=spawnSync("curl",["--disable","--silent","--noproxy","*","--proto",url.startsWith("https:")?"=https":"=http",
      "--max-filesize",String(limit),"--connect-timeout","1.5","--max-time",String(timeoutMs/1000),
      "--write-out","%{http_code}",base+path],
      {maxBuffer:limit+16,timeout:timeoutMs+100,env:{PATH:process.env.PATH}});
    const elapsed=performance.now()-tick;
    const bytes=responseBytes(r);
    // An absent index can still lead to a hit from retained signed data.
    if (bytes===null) remainingMs-=elapsed;
    else lookupMs+=elapsed;
    return bytes;
  }
  const read=windowReader({root:member(cacheRoot(),"public-windows/"+namespace),runtime,publicKey:verificationKey,
    policy,minimum,fetch,report});
  return (name,key)=> {
    lookupMs=0;
    const bytes=read(name,key);
    if (!bytes) remainingMs-=lookupMs;
    report("Contributor mesh "+name+(bytes?" hit":" miss"));
    return bytes;
  };
}

export function responseBytes(r) {
  if (r.error && r.error.code!=="ETIMEDOUT") throw r.error;
  if (r.status===18)
    throw Error("Incomplete signed cache response");
  if (r.error || [6,7,28].includes(r.status)) return;
  if (r.status!==0) throw Error("Mesh transfer failed "+r.status);
  const status=Number(r.stdout.subarray(-3).toString());
  if (status===404) return null;
  if (status>=500 && status<600) return;
  if (status!==200) throw Error("Unexpected HTTP status "+status);
  return r.stdout.subarray(0,-3);
}
