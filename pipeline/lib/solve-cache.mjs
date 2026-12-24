// Regional solves and local terrain windows. Scene assembly and all
// validation belong to the current invocation.
import { grading, fitting, meshing } from "./solver-sources.mjs";
import { createHash } from "node:crypto";
import { globSync, linkSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { cacheRoot, restoreSolution, publishSolution } from "./shared-cache.mjs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readArchive, writeArchive } from "./solution-archive.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const pipeline = resolve(import.meta.dirname, "..");

// V8 may encode the same coordinate as either an integer or a double.
// Hash values in traversal order, independent of array storage or shared
// references. Keep the binary serializer for the actual solved arrays.
export function fingerprint(inputs) {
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

// The checkout is checked several times for each of a hundred thousand
// terrain windows: a file is read again only when the file system says it
// is another one (its device, inode, size, or a time of its change), and
// the folders are listed again only when one of them changed.
const seen = new Map();
const stateOf = (path) => {
  const s = statSync(path, { bigint: true, throwIfNoEntry: false });
  return s && `${s.dev} ${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
};
function unlessChanged(id, state, look) {
  if (seen.get(id)?.state !== state) seen.set(id, { state, value: look() });
  return seen.get(id).value;
}
const fileHash = (path) => unlessChanged(path, stateOf(path), () => hash(readFileSync(path)));
function sourcesIn(patterns) {
  const folders = [...new Set(patterns.map((p) => dirname(p)))];
  return unlessChanged(patterns.join("\n"), folders.map((f) => stateOf(join(pipeline, f))).join("\n"),
    () => globSync(patterns, { cwd: pipeline }).sort());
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
  for (const path of sourcesIn(["lib/*.mjs", ...inputs]))
    code.update(path).update(fileHash(join(pipeline, path)));
  if (walls) code.update(readFileSync(join(pipeline, "../tools/lib/point-cloud-fetch.mjs")));
  code.update(readFileSync(join(pipeline, "../package-lock.json")));
  return code.digest("hex");
}

const gradingSources = installedSources(false);
const wallSources = installedSources(true);

export function solverVersion(stage) {
  // A road section is one of a thousand in a solve: its code is named as it
  // was when the builder loaded, and the roads stage round them all checks
  // that it still is.
  if (stage === "run") return fingerprint([grading.version, stage]);
  const walls = stage === "walls";
  const loaded = walls ? wallSources : gradingSources;
  if (installedSources(walls) !== loaded)
    throw Error(`${stage} solver sources changed during this build. Restart the builder.`);
  if (walls || ["roads", "field", "automatic"].includes(stage)) {
    const producer = walls ? fitting : grading;
    producer.check();
    return fingerprint([producer.version, stage]);
  }
  // The partition checks the complete mesher dependency snapshot around
  // all calls. Keep the broader mid-build edit check above on every read.
  if (stage === "window") return fingerprint([meshing.version, stage]);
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

function load(file) {
  try {
    if (!lstatSync(file).isFile()) throw Error("expected a regular file");
    return file;
  } catch (cause) {
    if (cause.code !== "ENOENT") throw Error(`Cannot read ${file}`, { cause });
  }
}

// Map iteration and object key order are observable in downstream geometry.
// Compare the decoded values, including that order, even across V8 heaps.
function orderedEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || typeof a !== "object" || !b || typeof b !== "object" ||
      Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (ArrayBuffer.isView(a) || a instanceof ArrayBuffer) return isDeepStrictEqual(a, b);
  if (a instanceof Map || a instanceof Set) return orderedEqual([...a], [...b]);
  if (Array.isArray(a) && a.length !== b.length) return false;
  if (!Array.isArray(a) && Object.getPrototypeOf(a) !== Object.prototype) return false;
  const keys = Object.keys(a), other = Object.keys(b);
  return keys.length === other.length && keys.every((k,i) => k === other[i] && orderedEqual(a[k],b[k]));
}

// Store the precise typed arrays and topology, never closures. A hard link
// commits a complete immutable file without replacing another writer.
export function stageCache(place, stage, inputs) {
  const version = solverVersion(stage);
  const current = () => fingerprint([version, place.id, place.origin.lon, place.origin.lat, inputs]);
  const key = current();
  function read(solve, vertices) {
    const file = solveFile(place, stage, key);
    const conflict = file + ".conflict";
    function check() {
      if (current() !== key) throw Error(`${stage} inputs changed during this build. Restart the builder.`);
      if (lstatSync(conflict, {throwIfNoEntry:false})) throw Error(`Conflicting results for ${file}`);
    }
    function decode(path, compare) {
      try {
        return readArchive(path, key, stage, vertices, compare);
      } catch (cause) {
        throw Error(`Corrupt ${stage} solution for ${file}: ${cause.message}. Remove it and rebuild.`, { cause });
      }
    }
    check();
    using transaction = mkdtempDisposableSync(join(dirname(file), ".writing-"));
    const temp = join(transaction.path, stage);
    const local = load(file);
    // Remote synchronization is for regional solves. Avoid a remote
    // listing and upload per road section or terrain window.
    const localOnly = stage === "window" || stage === "run";
    const restored = !local && !localOnly && restoreSolution(stage, key, temp);
    const data = restored ? temp : local;
    let result = data ? decode(data) : solve();
    const compare = { value: result, equal: true };
    let staged = result;
    if (!data) {
      writeArchive(temp, key, stage, vertices, result);
      staged = decode(temp, compare);
      if (!compare.equal || !orderedEqual(staged, result)) throw Error("Failed solution verification for " + file);
    }
    solverVersion(stage);
    check();
    if (!local) {
      try {
        linkSync(temp, file);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        // V8 can encode the same numbers differently across heaps.
        const winner = decode(load(file), compare);
        if (!compare.equal || !orderedEqual(winner, staged)) {
          writeFileSync(conflict, key, {mode:0o600});
          throw Error(`Conflicting results for ${file}`);
        }
        result = winner;
        check();
      }
    }
    if (!localOnly && !restored) publishSolution(stage, key, file);
    if (stage !== "run") console.log(`${data ? "Reused" : "Saved"} ${stage} solution ${key.slice(0, 12)}`);
    return result;
  }
  return { key, read };
}
