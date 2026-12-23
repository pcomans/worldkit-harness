import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { digest } from "../pipeline/lib/file-inventory.mjs";
import { signWindows, windowReader } from "../pipeline/lib/window-bundles.mjs";

const signer = generateKeyPairSync("ed25519");
const runtime = digest("runtime");
const one = { name:"18/8/16", key:digest("one"), bytes:Buffer.from("first") };
const two = { name:"17/4/8", key:digest("two"), bytes:Buffer.from("second") };
const other = { name:"14/1/1", key:digest("other"), bytes:Buffer.from("elsewhere") };
const fixtures = (generation=3, expires=100) =>
  signWindows([one,two,other],{generation,expires,runtime,privateKey:signer.privateKey});
function setup(t) {
  const dir=mkdtempDisposableSync(join(tmpdir(),"bundle-test-"));
  t.after(()=>dir.remove());
  const requests=[], notices=[], files=fixtures();
  const reader = (options={}) => windowReader({root:dir.path,runtime,publicKey:signer.publicKey,
    minimum:2, now:()=>50, report:msg=>notices.push(msg),
    fetch:path=>{requests.push(path); return files.get(path);}, ...options});
  return {reader,requests,notices,files,dir:dir.path};
}

test("fetch a coarse index and one bundle for two exact keys, reuse verified bytes offline",t=>{
  const {reader,requests}=setup(t);
  const read=reader();
  assert.equal(read(one.name,digest("unpublished")),undefined);
  assert.equal(requests.length,1);
  assert.deepEqual(read(one.name,one.key),one.bytes);
  assert.deepEqual(read(two.name,two.key),two.bytes);
  assert.equal(requests.length,2);
  assert.ok(requests.every(path=>!path.includes(one.key) && !path.includes(two.key)));
  const offline=reader({policy:"off"});
  assert.deepEqual(offline(two.name,two.key),two.bytes);
  assert.equal(offline(other.name,other.key),undefined);
  assert.equal(requests.length,2);
  assert.throws(()=>reader({policy:"sometimes"}),/WK_PUBLIC_BUILD_CACHE/);
  assert.equal(requests.length,2);
});

test("expired, incompatible and unavailable results never count as hits",t=>{
  const {reader,requests,notices}=setup(t);
  assert.equal(reader({runtime:digest("other")})(one.name,one.key),undefined);
  assert.equal(reader({now:()=>101})(one.name,one.key),undefined);
  assert.ok(notices.some(msg=>/expired/.test(msg)));
  assert.equal(requests.filter(p=>p.startsWith("objects/")).length,0);
  let count=0;
  const unavailable=reader({fetch:()=>{count++;return undefined;}});
  assert.equal(unavailable(one.name,one.key),undefined);
  assert.equal(unavailable(other.name,other.key),undefined);
  assert.equal(count,1);
  assert.ok(notices.some(msg=>/unavailable/.test(msg)));
});

test("tampered index, bundle, and signed inventory mismatches stop before reuse",t=>{
  const {reader,files}=setup(t);
  const first = path=>files.get(path);
  const corrupted = prefix=>path=>{
    const bytes=Buffer.from(first(path));
    if(path.startsWith(prefix))bytes[0]^=1;
    return bytes;
  };
  assert.throws(()=>reader({fetch:corrupted("indexes/")})(one.name,one.key),/signature/);
  assert.throws(()=>reader({fetch:corrupted("objects/")})(one.name,one.key),/bundle/);
  const altered = path=>{
    if (!path.startsWith("indexes/")) return first(path);
    const record=JSON.parse(first(path).subarray(64));
    record.generation++;
    record.windows[0].size++;
    const data=Buffer.from(JSON.stringify(record));
    return Buffer.concat([sign(null,data,signer.privateKey),data]);
  };
  assert.throws(()=>reader({fetch:altered})(one.name,one.key),/inventory/);
});

test("reject rollback, conflicting generations and cross-area replay",t=>{
  const {reader,files}=setup(t);
  assert.deepEqual(reader()(one.name,one.key),one.bytes);
  for(const [data,match] of [[fixtures(2),/rollback/],[fixtures(3,110),/conflict/]]) {
    assert.throws(()=>reader({fetch:p=>data.get(p)})(one.name,one.key),match);
  }
  assert.throws(()=>reader({fetch:p=>files.get(p.replace("14-1-1","14-0-1"))})(other.name,other.key),/area/);
});

test("recheck expiry and generation after the object transfer",t=>{
  const {reader,files}=setup(t);
  let clock=50;
  const delayed=reader({now:()=>clock,fetch:path=>{
    if (path.startsWith("objects/")) clock=101;
    return files.get(path);
  }});
  assert.equal(delayed(one.name,one.key),undefined);
  const otherSite=fixtures(4);
  const interrupted=reader({fetch:path=>{
    if(path.startsWith("objects/"))
      reader({fetch:p=>otherSite.get(p)})(other.name,digest("miss"));
    return files.get(path);
  }});
  assert.throws(()=>interrupted(other.name,other.key),/rollback/);
});

test("a new generation may repack but cannot silently replace an earlier result",t=>{
  const {reader}=setup(t);
  reader()(one.name,one.key);
  const publish=(generation,bytes)=>signWindows([{...one,bytes}],{
    generation,expires:100,runtime,privateKey:signer.privateKey
  });
  const repacked=publish(4,one.bytes);
  assert.deepEqual(reader({fetch:p=>repacked.get(p)})(one.name,one.key),one.bytes);
  const changed=publish(5,Buffer.from("different"));
  assert.throws(()=>reader({fetch:p=>changed.get(p)})(one.name,one.key),/conflict/);
});

test("missing areas permit other reads, missing signed objects stop the build",t=>{
  const {reader,files}=setup(t);
  const partial=reader({fetch:p=>p==="indexes/14-0-1"?null:files.get(p)});
  assert.equal(partial(one.name,one.key),undefined);
  assert.deepEqual(partial(other.name,other.key),other.bytes);
  assert.throws(()=>reader({fetch:p=>p.startsWith("objects/")?null:files.get(p)})(one.name,one.key),/Missing signed/);
});

test("offline lookup rejects conflicting history left by concurrent writers",async t=>{
  const {writeFileSync}=await import("node:fs");
  const {reader,dir}=setup(t);
  reader()(one.name,one.key);
  const incoming=signWindows([{...one,bytes:Buffer.from("racing writer")}],{
    generation:4,expires:100,runtime,privateKey:signer.privateKey
  });
  writeFileSync(join(dir,"14-0-1","4"),incoming.get("indexes/14-0-1"));
  assert.throws(()=>reader({policy:"off"})(one.name,one.key),/conflict/);
});

test("independent readers share one cache without mixing signed generations", {timeout:15000}, async t=>{
  const { Worker } = await import("node:worker_threads");
  const { once } = await import("node:events");
  const { dir,reader }=setup(t);
  // A worker pauses at the first fetch and cannot finish until released.
  // Each worker uses its own reader against the same files.
  async function paused(files,entry,at) {
    const gate = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(new URL("./bench/bundle-race.mjs",import.meta.url),{
      workerData:{gate,root:dir,publicKey:signer.publicKey,runtime,files,entry,at}
    });
    t.after(()=>worker.terminate());
    assert.deepEqual(await once(worker,"message"),["ready"]);
    return ()=>{
      const result = once(worker,"message");
      Atomics.store(gate,0,1);
      Atomics.notify(gate,0);
      return result.then(([value])=>value);
    };
  }
  const [a,b] = await Promise.all([paused(fixtures(),one,"indexes/"),paused(fixtures(),one,"indexes/")]);
  assert.deepEqual(await Promise.all([a(),b()]),["first","first"]);
  assert.deepEqual(reader({policy:"off"})(two.name,two.key),two.bytes);

  const old = await paused(fixtures(),other,"objects/");
  const next = {...other,key:digest("replacement"),bytes:Buffer.from("updated")};
  const pages = signWindows([next],{generation:4,expires:100,runtime,privateKey:signer.privateKey});
  const current = await paused(pages,next,"indexes/");
  assert.equal(await current(),"updated");
  assert.match(await old(),/rollback/);
  const offline = reader({policy:"off"});
  assert.equal(offline(other.name,other.key),undefined);
  assert.deepEqual(offline(next.name,next.key),next.bytes);
});
