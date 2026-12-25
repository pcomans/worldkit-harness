// Synthetic cost probe only. The benchmark parent owns both directories.
// This local inventory is not an authenticated distribution format.
import { readFileSync, writeFileSync } from "node:fs";
import { digest, member } from "../../pipeline/lib/file-inventory.mjs";

export function fixtureReader(root, catalog) {
  const requests = [];
  function restore(stage, key, target) {
    if (!/^[a-z]+$/.test(stage) || !/^[0-9a-f]{64}$/.test(key))
      throw Error("Invalid fixture address");
    const name = key + "." + stage;
    if (!Object.hasOwn(catalog,name)) {
      requests.push({stage,key,bytes:0});
      return false;
    }
    const start = performance.now();
    const data = readFileSync(member(root,name));
    if (!data.length || digest(data) !== catalog[name]) throw Error("Wrong fixture digest for " + name);
    writeFileSync(target,data,{flag:"wx",mode:0o600});
    requests.push({stage,key,bytes:data.length,copyMs:performance.now()-start});
    return true;
  }
  return { restore, requests };
}

// One index request, then one serial request per hit on a warm connection.
// A local miss incurs no object transfer. Decimal megabits per second.
export function transferMs(indexBytes, requests, mbps, latencyMs) {
  if (!(mbps > 0)) throw Error("Expected positive bandwidth");
  const hits = requests.filter(r => r.bytes > 0);
  const bytes = hits.reduce((n,r)=>n+r.bytes,indexBytes);
  return bytes * 8 / (1000 * mbps) + (1 + hits.length) * latencyMs;
}

// Verify the actual callbacks. A successful copy alone proves no savings.
export function verifyWork({requests, timing:{calls}, computed, meshMisses}, edit) {
  const counts = {
    roads:calls["compute.roads"] ?? 0,
    field:calls["compute.field"] ?? 0,
    automatic:calls["compute.automatic"] ?? 0,
    terrain:computed.terrain.length,
    window:calls.meshTile ?? 0,
    stage:computed.stage.length,
    glb:computed.glb.length,
  };
  for (const [stage,count] of Object.entries(counts)) {
    const misses = requests.filter(r=>r.stage===stage && !r.bytes);
    if (misses.length !== count) throw Error("Unexpected computation count for " + stage);
  }
  if (counts.window !== meshMisses.length || counts.stage !== (calls.tileStage ?? 0) ||
      counts.glb !== (calls.tileGlb ?? 0)) throw Error("Inconsistent work counters");
  const expected = {
    baseline: [0,0,0,0,0,0,0],
    finish: [0,0,0,0,0,5,5],
    edge: [1,1,1,3,9,6,6],
  }[edit];
  if (Object.values(counts).some((n,i)=>n!==expected[i])) throw Error("Unexpected work for " + edit);
}

// A survey edit changes the whole regional input scope. Even a partial
// regional hit would contradict this fixture's dependency forecast.
export function verifyRegional({requests,timing:{calls},computed},edit) {
  const cold = ["edge","resize","remove"].includes(edit);
  const stages = requests.map(r=>r.stage).sort().join(",");
  if (stages!=="automatic,field,roads,terrain,terrain,terrain" ||
      requests.some(r=>(r.bytes===0)!==cold)) throw Error("Unexpected regional requests");
  for (const name of ["roads","field","automatic"]) {
    if ((calls["compute."+name] ?? 0)!==Number(cold)) throw Error("Unexpected work for "+name);
  }
  if (computed.terrain.length!==(cold ? 3 : 0) || (calls.meshTile ?? 0)!==(cold ? 45 : 0) ||
      calls.tileStage!==45 || calls.tileGlb!==45 || computed.stage.length!==45 || computed.glb.length!==45)
    throw Error("Unexpected regional computation");
}

// The CLI displays abbreviated digests. Require a one-to-one mapping to
// the full seed and clean inventories before attributing any savings.
export function usedWindows(requests, log, cold) {
  const keys = new Set(cold.filter(name=>name.endsWith(".window")).map(name=>name.slice(0,-7)));
  const available = new Map(requests.map(request => [request.key,request]));
  const prefixes = new Map();
  for (const key of new Set([...keys,...available.keys()])) {
    const prefix = key.slice(0,12);
    if (prefixes.has(prefix)) throw Error("Ambiguous window key " + prefix);
    prefixes.set(prefix,key);
  }
  const hits = [];
  for (const [,action,prefix] of log.matchAll(/(Saved|Reused) window solution ([a-f0-9]{12})\b/g)) {
    const key = prefixes.get(prefix);
    if (!keys.delete(key) || (action==="Reused") !== available.has(key))
      throw Error("Unexpected window result " + prefix);
    if (action==="Reused") hits.push(available.get(key));
  }
  if (keys.size) throw Error("Unexpected missing windows");
  return hits;
}

export function verifyColdWindows(log, keys) {
  if (keys.length !== 45) throw Error("Expected all 45 cold windows");
  usedWindows([],log,keys);
}

export function buildDiagnostics(dir) {
  return readFileSync(dir+"/build.log","utf8")
    .replaceAll(dir,"<scratch>")
    .replace(/(?:Saved|Reused) (?:roads|field|automatic|window|partition|terrain|stage|glb) solution [a-f0-9]{12}\n/g,"")
    .replace(/\b\d+(?:\.\d+)? s\b/g,"<time>")
    .replace(/resident \d+ → \d+ MB/g,"<memory>")
    .replace(/peak so far \d+ MB/g,"<peak>")
    .split(/[\r\n]/).map(line=>line.trimEnd()).filter(Boolean)
    .filter(line=>!/^partition T(?:0–T2|3|4) \d+ \/ \d+ rows, \d+ cut cells$/.test(line));
}

// Report both the predeclared elapsed-time screen and sensitivity to
// pairing. The latter catches skew when machine load varies across trials.
export function windowSavings(rows) {
  if (rows.length !== 3 || rows.map(r=>r.trial).sort().join(",") !== "0,1,2" ||
      rows.some(r=>r.kind!==rows[0].kind || r.edit!==rows[0].edit))
    throw Error("Expected three matched window trials");
  const median = fn => {
    const values = rows.map(fn);
    if (values.some(n=>!Number.isFinite(n) || n<=0)) throw Error("Invalid trial time");
    return values.sort((a,b)=>a-b)[1];
  };
  const cold = median(r=>r.cold);
  const result = {cold};
  for (const mode of ["read","fast","slow"]) {
    const ms = median(r=>r[mode]);
    const pairedRatio = median(r=>r[mode]/r.cold);
    const slower = rows.filter(r=>r[mode]>r.cold).length;
    const screen = ms <= cold*0.9;
    result[mode] = {ms,pairedRatio,slower,screen,passes:screen && pairedRatio<=0.9};
  }
  return result;
}
