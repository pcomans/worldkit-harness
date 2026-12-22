// Whole-place solves only. The scene, tile meshes and their checks always
// belong to the current invocation. Keep each stage by input fingerprint, outside both the input tree and the build output.
import { createHash } from "node:crypto";
import { globSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { cacheRoot, restoreSolution, publishSolution } from "./shared-cache.mjs";
import { dirname, join, resolve } from "node:path";
import { deserialize, serialize } from "node:v8";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const pipeline = resolve(import.meta.dirname, "..");

// V8 may encode the same coordinate as either an integer or a double.
// Hash values in traversal order, independent of array storage or shared
// references. Keep the binary serializer for the actual solved arrays.
function fingerprint(inputs) {
  const code = createHash("sha256");
  function visit(v) {
    if (v instanceof Map) {
      code.update("m");
      for (const [key, value] of v) { visit(key); visit(value); }
      code.update(";");
    } else if (Array.isArray(v)) {
      code.update("[");
      for (const item of v) visit(item);
      code.update("]");
    } else if (v && typeof v === "object") {
      const proto = Object.getPrototypeOf(v);
      if (proto && proto !== Object.prototype) throw Error("Unexpected object in solve inputs");
      code.update("{");
      for (const key of Object.keys(v)) { visit(key); visit(v[key]); }
      code.update("}");
    } else if (typeof v === "number") {
      code.update(Object.is(v, -0) ? "-0," : String(v) + ",");
    } else if (v === undefined) code.update("u");
    else if (v === null || typeof v === "string" || typeof v === "boolean") code.update(JSON.stringify(v));
    else throw Error(`Unexpected ${typeof v} in solve inputs`);
  }
  visit(inputs);
  return code.digest("hex");
}

// Pin the checkout when the builder loads. A long wall solve may separate
// loading the JS solver from its first call. Never publish an old solver's
// output under the fingerprint of a later edit.
function installedSources(walls) {
  const inputs = walls
    ? ["walls/*.py", "walls/requirements.txt", "walls/fit/*.{py,mjs}", "walls/kernels/*.cpp",
      "walls/transfer/{source.mjs,survey-plan.mjs,observe.py}", "steps/fit-mapped-walls.mjs"]
    : ["steps/{read-site,map-layers,grade-ground}.mjs"];
  const code = createHash("sha256").update(fingerprint([process.version, process.platform, process.arch]));
  for (const path of globSync(["lib/*.mjs", ...inputs], { cwd: pipeline }).sort())
    code.update(path).update(hash(readFileSync(join(pipeline, path))));
  if (walls) code.update(readFileSync(join(pipeline, "../tools/lib/point-cloud-fetch.mjs")));
  code.update(readFileSync(join(pipeline, "../package-lock.json")));
  return code.digest("hex");
}

const gradingSources = installedSources(false);
const wallSources = installedSources(true);

export function solverVersion(stage) {
  const walls = stage === "walls";
  const loaded = walls ? wallSources : gradingSources;
  if (installedSources(walls) !== loaded)
    throw Error(`${stage} solver sources changed during this build. Restart the builder.`);
  return fingerprint([loaded, stage]);
}

export function solveFile(place, stage, key) {
  if (!/^[a-f0-9]{64}$/u.test(key) || !/^[a-z]+$/u.test(stage)) throw Error("Invalid solver address");
  const root = join(cacheRoot(), "solutions");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    throw Error(`${root}: expected a private solve directory owned by this user`);
  return join(root, key + "." + stage);
}

// Store the precise typed arrays and topology, never closures. One atomic
// rename publishes a complete file even when several builders share scratch.
export function stageCache(place, stage, inputs) {
  const key = fingerprint([solverVersion(stage), place.id, place.origin.lon, place.origin.lat, inputs]);
  function read(solve) {
    const file = solveFile(place, stage, key);
    let data;
    try {
      if (!lstatSync(file).isFile()) throw Error("expected a regular file");
      data = readFileSync(file);
    } catch (cause) {
      if (cause.code !== "ENOENT") throw Error(`Cannot read ${file}`, { cause });
    }
    using transaction = mkdtempDisposableSync(join(dirname(file), ".writing-"));
    const temp = join(transaction.path, stage);
    const restored = !data && restoreSolution(stage, key, temp);
    if (restored) data = readFileSync(temp);
    if (data) {
      const payload = data.subarray(64);
      if (hash(payload) !== data.toString("latin1", 0, 64))
        throw Error(`Corrupt ${stage} solution. Remove ${file} and rebuild.`);
      if (payload.toString("latin1", 0, 64) === key) {
        const result = deserialize(zstdDecompressSync(payload.subarray(64)));
        solverVersion(stage);
        if (restored) renameSync(temp, file);
        else publishSolution(stage, key, file);
        console.log(`Reused ${stage} solution ${key.slice(0, 12)}`);
        return result;
      }
      throw Error(`Wrong solution key for ${file}`);
    }
    const result = solve();
    const compressed = zstdCompressSync(serialize(result));
    const payload = Buffer.concat([Buffer.from(key), compressed]);
    writeFileSync(temp, Buffer.concat([Buffer.from(hash(payload)), payload]), { mode: 0o600 });
    solverVersion(stage);
    renameSync(temp, file);
    publishSolution(stage, key, file);
    console.log(`Saved ${stage} solution ${key.slice(0, 12)}`);
    return result;
  }
  return { key, read };
}
