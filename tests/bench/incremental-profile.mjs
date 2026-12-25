// Loaded only in a disposable benchmark child. Wrap exports at import
// boundaries without editing any solver file or changing its fingerprint.
import { registerHooks } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { refuseUnlessLocked } from "../../tools/machine-lock.mjs";
import { digest } from "../../pipeline/lib/file-inventory.mjs";
import { edgeSamples, checkEdges } from "./locality.mjs";
import { timeline } from "./incremental-analysis.mjs";

import assert from "node:assert/strict";
import { profileCache } from "./cache-overhead.mjs";
import { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";
import { captureSlice } from "./mesh-inputs.mjs";
import { audited, cacheAccess, captureScope, scopeKey } from "./reuse-scope.mjs";

const grading = process.env.WK_PROFILE_GRADING === "1";
const finish = process.env.WK_REHEARSE === "finish";
let finishInputs, partition, tileScope, initial, buildQuarters;
const regional = finish && ["regional","regional-read"].includes(process.env.WK_MESH_TRIAL);
const transfer = finish && ["transfer","regional-read"].includes(process.env.WK_MESH_TRIAL);
export let reader;
const shadow = process.env.WK_MESH_TRIAL === "shadow";
const reference = process.env.WK_MESH_TRIAL === "reference";
const originalCache = process.env.WK_MESH_TRIAL === "original";
// The steps record each tile's seconds on its worker: none here.
const untimed = ({onQuarter, onGroup, ...options}) => ({...options,
  ...(onQuarter && {onQuarter: (k, built) => onQuarter(k, built, 0)}), ...(onGroup && {onGroup: (k, built) => onGroup(k, built, 0)})});
export const fastCache = stage => !originalCache && ["window","terrain","stage","glb"].includes(stage);
const shadowWindows = {};
const meshKeys = {}, meshMisses = [], taskKeys = {};
const boundaries = {};
const computed = { terrain:[], stage:[], glb:[] };
const stages = new WeakMap();
const timing = timeline();
let rehearsal, meshCache, ordinal = 0;
const writes = {}, meshes = {}, keys = {}, ground = {};
let pendingMesh;
const pipeline = new URL("../../pipeline/", import.meta.url).href;
const targets = new Map(Object.entries({
  "lib/far-mesh.mjs": ["meshTile", "borderEdges", "createSurvey"],
  "lib/ground-partition.mjs": ["partitionBand"],
  "lib/way-fit.mjs": ["fitWays"],
  "lib/way-clip.mjs": ["drawPart"],
  ...(grading ? {
    "lib/way-order.mjs": ["placeRuns", "sharedGround"],
    "lib/sparse-cholesky.mjs": ["minimumDegreeOrder", "cholesky"],
  } : {}),
  "lib/way-solve.mjs": ["solveRun"],
  "lib/limited-least-squares.mjs": ["LeastSquares", "leastSlack"],
  "lib/solve-cache.mjs": ["stageCache"],
  "lib/ground-field.mjs": ["gradedField"],
  "lib/shared-cache.mjs": ["buildInputs"],
  "lib/tiles3d-write.mjs": ["tileGlb", "writeWorld"],
  "../tools/world-assets.mjs": ["prepareAssets"],
}).map(([path, names]) => [new URL(path, pipeline).href, names]));
if (finish) {
  targets.set(new URL("lib/tile-sides.mjs", pipeline).href, ["refuseDifferingSides"]);
  targets.set(new URL("lib/tile-meshes.mjs", pipeline).href, ["tileStage"]);
}
targets.set(new URL("lib/mesh-window.mjs", pipeline).href, ["buildTerrain"]);
targets.set("node:zlib", ["brotliCompressSync", "zstdCompressSync", "zstdDecompressSync"]);

function timed(name, fn) {
  return function (...args) {
    return timing.run(name, () => fn.apply(this, args));
  };
}

function cached(stage, id, inputs, compute) {
  const context = stage === "terrain" ? rehearsal : tileScope;
  const task = meshCache({ id:"fixture", origin:{lon:0,lat:0} }, stage, {context, id, inputs});
  taskKeys[stage+"."+id] = task.key;
  const result = task.read(() => {
    if (stage==="window") meshMisses.push(id);
    else computed[stage].push(id);
    return audited(compute);
  });
  return { result, key:task.key };
}

export function wrap(name, fn) {
  if (finish && name === "resolveBuildingFiles") return timed(name, args => {
    const result = fn(args);
    const inputs = finishInputs(initial.inputs,args.world.tree?.lookFiles ?? {},result.fileBuildings);
    rehearsal = scopeKey({...initial,inputs});
    if (!regional) {
      // The whole survey still keys the regional solve. Downstream
      // windows bind the actual resolved elevations and shared edges.
      const {"terrain.tif":raster,...rest} = inputs;
      if (!raster) throw Error("Expected synthetic survey");
      tileScope = scopeKey({...initial,inputs:rest});
    }
    return result;
  });
  // The fixture measures the uncached mesh or its own isolated trial.
  // Strip the ordinary builder's cache callback for both controls.
  // Meshed here, not on the build's workers, whose time this cannot see.
  if (!finish && name === "buildTerrain") return async (place, {windows, workers, ...options}) => { buildQuarters(untimed(options)); };
  if (finish && name === "buildTerrain") return async (place, {windows, workers, ...options}) => timing.run("terrainCache", () =>
    partition(buildQuarters, untimed(options), (parameters, compute) => {
      const group = parameters.groups[0].levels[0].level;
      return cached("terrain",group,{parameters,solvers:{...keys}},compute).result;
    }));
  if (finish && name === "tileStage") return (mesh, opts) => {
    boundaries[opts.name] = edgeSamples(mesh,opts.rect);
    if (regional) {
      computed.stage.push(opts.name);
      return timing.run(name,()=>fn(mesh,opts));
    }
    const {result,key} = cached("stage",opts.name,{mesh,opts},() => timing.run(name,()=>fn(mesh,opts)));
    stages.set(result,key);
    return result;
  };
  if (finish && name === "tileGlb") return (stage, opts) => {
    if (regional) {
      computed.glb.push(stage.name);
      return timing.run(name,()=>fn(stage,opts));
    }
    const {projection,...params} = opts;
    const key = stages.get(stage);
    if (!key) throw Error("Missing resolved stage for "+stage.name);
    return cached("glb",stage.name,{key,params,origin:projection.origin},() => timing.run(name,()=>fn(stage,opts))).result;
  };
  if (typeof fn !== "function") throw Error("Missing profile target " + name);
  if (name === "buildInputs") return timed(name, () => {
    const inputs = fn();
    inputs.pin = timed("pinInputs", inputs.pin);
    return inputs;
  });
  if (name === "LeastSquares") {
    return class extends fn {
      constructor(...args) {
        timing.run("factor", () => super(...args));
      }
      solve(...args) {
        return timing.run("constrainedSolve", () => super.solve(...args));
      }
    };
  }
  if (name === "stageCache") return timed(name, (place, stage, inputs) => {
    if (finish && !rehearsal) throw Error("Solve before building resolution");
    const {key, read} = fn(place, stage, rehearsal ? { rehearsal, inputs } : inputs);
    keys[stage] = key;
    return {key, read: (solve, vertices) => timing.run("cache." + stage, () => read(timed("compute." + stage, rehearsal ? () => audited(solve) : solve), vertices))};
  });
  if (finish && name === "meshTile") return (options,meta) => timing.run("meshWindow",()=>{
    if (regional || reference) return timing.run(name,()=>fn(options));
    const id = meta.name;
    if (Object.hasOwn(meshKeys,id)) throw Error("Duplicate window "+id);
    const start = shadow && performance.now();
    const input = timing.run("descriptor",()=>meshInputs(options,meta));
    const prepared = shadow && performance.now();
    const fresh = shadow && timing.run(name,()=>fn(options));
    const built = shadow && performance.now();
    const {key,result:archive} = cacheAccess(()=>cached("window",id,input.key,()=>
      timing.run(shadow ? "shadowMiss" : name,()=>fn(input.options))));
    const result = input.restore(archive);
    const end = shadow && performance.now();
    meshKeys[id]=key;
    if (shadow) {
      assert.deepEqual(result,fresh,id);
      assert.deepEqual([...result.worstOf],[...fresh.worstOf],id);
      shadowWindows[id] = {level:meta.level, descriptor:prepared-start, fresh:built-prepared, lookup:end-built};
      return fresh;
    }
    return result;
  });
  if (name === "meshTile") return (...args) => {
    if (pendingMesh !== undefined) throw Error("Expected one mesh per tile write");
    const start = performance.now();
    const compute = () => timing.run(name, () => fn(...args));
    // Ordinals are scoped to one complete deterministic fixture invocation.
    const mesh = !rehearsal ? compute() : timing.run("meshCache", () => {
      const task = meshCache({ id:"fixture", origin:{lon:0,lat:0} }, "mesh",
        { rehearsal, ordinal:ordinal++, rect:args[0].border.rect });
      return task.read(() => audited(compute));
    });
    pendingMesh = performance.now() - start;
    return mesh;
  };
  if (name === "createTileWriter") return timed(name, options => {
    const writer = fn(options);
    if (finish && writer.fitting) throw Error("Surveyed wall fitting outside the fixture reuse scope");
    const write = writer.writeTile;
    writer.writeTile = (tile, ...args) => {
      const id = [tile.L, tile.x, tile.y].join("/");
      if (id in writes || (!finish && pendingMesh === undefined)) throw Error("Unpaired tile " + id);
      const {vertices, triangles, openings} = args[0];
      ground[id] = timing.run("probeGround", () => digest(JSON.stringify({vertices, triangles, openings})));
      if (!finish) meshes[id] = pendingMesh;
      pendingMesh = undefined;
      const start = performance.now();
      timing.run("writeTile", () => write(tile, ...args));
      writes[id] = performance.now() - start;
    };
    return writer;
  });
  return timed(name, fn);
}

// Only the pipeline's imports get wrappers. The wrapper imports the real
// namespace once and re-exports all untouched bindings (including errors).
// Only the profiling child transforms local (non-exported) spans.
// Refuse drift in the measured boundaries. Sampling includes the visit
// callback that accumulates each piece's local normal equations.
export const measure = (name, fn) => timing.run(name, fn);
function profileSpans(url, loaded) {
  let source = loaded.source.toString();
  function replaceOnce(marker, replacement) {
    if (source.split(marker).length !== 2) throw Error("Ambiguous profile boundary " + marker);
    source = source.replace(marker, replacement);
  }
  if (url.endsWith("/way-solve.mjs")) {
    replaceOnce("const P = new SymmetricMatrix(n);",
      "const {data,q,where} = measure('assembly', () => { const P = new SymmetricMatrix(n);");
    replaceOnce("const data = P.done();","return {data:P.done(),q,where}; });");
    replaceOnce("sample(piece, ({ p, z, weight, lane, t }) => {",
      "measure('sampling', () => sample(piece, ({ p, z, weight, lane, t }) => {");
    replaceOnce("});\n    // Each free point", "}));\n    // Each free point");
  } else {
    replaceOnce("= brush(1);", "= measure('raise', () => brush(1));");
    replaceOnce("= brush(-1);", "= measure('lower', () => brush(-1));");
  }
  return {...loaded,source:'import {measure} from '+JSON.stringify(import.meta.url)+';\n'+source};
}
if (import.meta.main) registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (!context.parentURL?.startsWith(pipeline)) return result;
    const url = result.url;
    if (["build-world.mjs", "solve-place.mjs"].some((name) => context.parentURL === pipeline + name) && url.startsWith(pipeline + "steps/")) {
      const step = url.split("/").at(-1).slice(0, -4).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      targets.set(url, [step]);
    }
    return targets.has(url) ? { url: "timed:" + url, shortCircuit: true } : result;
  },
  load(url, context, next) {
    if (finish && url===pipeline+"lib/solve-cache.mjs") {
      const loaded=next(url,context);
      let source = profileCache(loaded.source.toString());
      if (transfer) {
        // Substitute the transport only. Keep normal lookup, decoding,
        // input checks, hard-link installation and conflict detection.
        const call = "!localOnly && restoreSolution(stage, key, temp)";
        assert.equal(source.split(call).length,2);
        source = 'import {reader} from '+JSON.stringify(import.meta.url)+';\n'
          + source.replace(call,"reader.restore(stage, key, temp)");
      }
      return {...loaded,source};
    }
    if (finish && url===pipeline+"lib/slice.mjs") {
      const loaded=next(url,context);
      return {...loaded,source:captureSlice(loaded.source.toString())};
    }
    if (grading && (url === pipeline+"lib/way-solve.mjs" || url === pipeline+"lib/ground-field.mjs"))
      return profileSpans(url,next(url,context));
    if (!url.startsWith("timed:")) return next(url, context);
    const original = url.slice(6);
    const path = JSON.stringify(original);
    const source = [
      'import {wrap} from ' + JSON.stringify(import.meta.url),
      'import * as real from ' + path,
      'export * from ' + path,
      ...targets.get(original).map(n => 'export const ' + n + ' = wrap("' + n + '", real.' + n + ')'),
    ].join(";\n");
    return { format: "module", source, shortCircuit: true };
  },
});

// The wrappers import this module. Finish its evaluation before loading them.
if (import.meta.main) run();
async function run() {
  refuseUnlessLocked();
  const [place, out, start, ...extra] = process.argv.slice(2);
  if (place !== resolve("input/place.json") || !(out === resolve("out") || (process.env.WK_REHEARSE === "1" && out === resolve("../out"))) || !start?.startsWith("--start=") ||
      extra.length || process.env.WK_CACHE_REMOTE || !process.env.WK_CACHE_ROOT ||
      !readFileSync("input/made-up", "utf8").includes("tests/fixtures/world-place.mjs"))
    throw Error("Expected an isolated benchmark child");
  if (transfer) {
    const {fixtureReader} = await import("./fixture-transfer.mjs");
    reader = fixtureReader(resolve("../seed-cache/solutions"), JSON.parse(readFileSync("../catalog.json")));
  }
  const flags = ["--grade", start];
  if (finish) ({finishInputs,partition} = await import("./finish-reuse.mjs"));
  // Capture raw bytes once at each boundary. All projected keys derive
  // from the same initial inventory. Even an eligible mid-build paint
  // change must invalidate the entire run.
  if (finish || process.env.WK_REHEARSE === "1") {
    initial = captureScope(flags);
    if (!finish) rehearsal = scopeKey(initial);
    meshCache = (await import("../../pipeline/lib/solve-cache.mjs")).stageCache;
  }
  ({buildQuarters} = await import("../../pipeline/lib/slice.mjs"));
  // The steps themselves, not a build's copy of them: the hooks name this checkout.
  const {buildWorld} = await import("../../pipeline/build-world.mjs");
  const startupMs = performance.now();
  const verdict = await timing.run("build", () => buildWorld([place, out, "--grade", start], {}, ["node", ...process.argv.slice(1)]));
  if (pendingMesh !== undefined) throw Error("Unwritten mesh");
  if (initial && (!rehearsal || scopeKey(initial) !== scopeKey(captureScope(flags))))
    throw Error("Fixture or producer changed during rehearsal");
  const checkedPairs = finish && checkEdges(boundaries,Object.keys(writes));
  writeFileSync("profile.json", JSON.stringify({ requests:reader?.requests, shadowWindows, taskKeys, meshKeys, meshMisses, boundaries, checkedPairs, computed, rehearsal, ordinal, startupMs, timing, writes, meshes, ground, keys, verdict }), {flag:"wx"});
  if (verdict.failures.length) process.exitCode = 1;
}
