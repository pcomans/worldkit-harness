// Regional solves and local terrain windows. Scene assembly and all
// validation belong to the current invocation.
import { runningVersion } from "./solver-sources.mjs";
import { createHash } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { cacheRoot, restoreSolution, publishSolution } from "./shared-cache.mjs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readArchive, writeArchive } from "./solution-archive.mjs";

// V8 may encode the same coordinate as either an integer or a double.
// Hash values in traversal order, independent of array storage or shared
// references. Keep the binary serializer for the actual solved arrays.
export function fingerprint(inputs) {
  const code = createHash("sha256");
  // Hashed a piece at a time: a call for every number took most of the time.
  let piece = "";
  const say = (text) => {
    piece += text;
    if (piece.length > 65536) {
      code.update(piece);
      piece = "";
    }
  };
  function visit(v) {
    if (v instanceof Map) {
      say("m");
      for (const [key, value] of v) { visit(key); visit(value); }
      say(";");
    } else if (Array.isArray(v)) {
      say("[");
      for (const item of v) visit(item);
      say("]");
    } else if (v && typeof v === "object") {
      const proto = Object.getPrototypeOf(v);
      if (proto && proto !== Object.prototype) throw Error("Unexpected object in solve inputs");
      say("{");
      for (const key of Object.keys(v)) { visit(key); visit(v[key]); }
      say("}");
    } else if (typeof v === "number") {
      say(Object.is(v, -0) ? "-0," : String(v) + ",");
    } else if (v === undefined) say("u");
    else if (v === null || typeof v === "string" || typeof v === "boolean") say(JSON.stringify(v));
    else throw Error(`Unexpected ${typeof v} in solve inputs`);
  }
  visit(inputs);
  return code.update(piece).digest("hex");
}

const GROUPS = { roads: "grading", run: "section", field: "grading", automatic: "grading", walls: "walls", window: "window", partition: "partition" };

/** What a saved result of `stage` is bound to: the code that makes it. */
export function solverVersion(stage) {
  if (!Object.hasOwn(GROUPS, stage)) throw Error(`Unknown solver stage ${stage}`);
  return fingerprint([runningVersion(GROUPS[stage]), stage]);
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
    // listing and upload per road section, terrain window or partition band.
    const localOnly = ["window", "run", "partition"].includes(stage);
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
