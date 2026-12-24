// Substitute only the release trust pin. The actual CLI, transport,
// signature checks, local cache and archive reader run unchanged.
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { registerHooks } from "node:module";
import { fileDigest } from "../../pipeline/lib/file-inventory.mjs";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";

refuseUnlessLocked();
const cache = process.env.WK_CACHE_ROOT;
if (!cache || process.env.WK_CACHE_REMOTE || !resolve(cache).startsWith(resolve("..")+"/") ||
    !readFileSync("input/made-up","utf8").includes("tests/fixtures/world-place.mjs"))
  throw Error("Expected a private fixture build");
const config = JSON.parse(readFileSync("fixture.json"));
const runtime = fileDigest(process.execPath);
const note = obj => appendFileSync("events.jsonl",JSON.stringify(obj)+"\n");
if (!config.seed) {
  if (!Number.isInteger(config.port) || config.port<1 || config.port>65535) throw Error("Invalid port");
  const pin={url:"http://127.0.0.1:"+config.port+"/",publicKey:config.publicKey,minimum:1};
  const target=new URL("../../pipeline/lib/window-source.mjs",import.meta.url).href;
  registerHooks({load(url,context,next) {
    if (url!==target) return next(url,context);
    return {shortCircuit:true,format:"module",source:"export const source = "+JSON.stringify(pin)};
  }});
}
// The steps themselves, not a build's copy of them: the hook above names this file's checkout.
const {buildWorld}=await import("../../pipeline/build-world.mjs");
const {failures}=await buildWorld(process.argv.slice(2),{window:event=>note({...event,runtime})},["node",...process.argv.slice(1)]);
if (failures.length) process.exitCode=1;
