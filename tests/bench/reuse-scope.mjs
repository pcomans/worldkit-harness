// Disposable, synchronous Node fixture only. This detects accidental reads
// inside compute callbacks. It is not an isolation boundary for untrusted code.
import fs from "node:fs";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { digest, inventory, fileDigest } from "../../pipeline/lib/file-inventory.mjs";

export const scopeKey = record => digest(JSON.stringify(record));

function producer(root) {
  const files = {};
  for (const dir of ["pipeline", "tools", "tests/bench", "assets/trees", "assets/textures", "node_modules"])
    files[dir] = inventory(resolve(root, dir), dir === "node_modules" ? ".bin" : null);
  for (const name of ["package.json", "package-lock.json", "assets/materials.json"])
    files[name] = fileDigest(resolve(root, name));
  return scopeKey(files);
}

export function sourceInputs(input) {
  const inputs = inventory(input);
  // These files are outputs. Compare them with the clean build separately.
  for (const name of Object.keys(inputs))
    if (/^world\/selections\/world-test\/(?:\d+\/\d+\/\d+\/)?(?:open|summary)\.(?:json|md)$/.test(name)) delete inputs[name];
  return inputs;
}

export function captureScope(flags, root = resolve(import.meta.dirname, "../.."), input = "input") {
  return { producer:producer(root), inputs:sourceInputs(input), flags,
    platform:process.platform, arch:process.arch, node:process.versions, executable:fileDigest(process.execPath) };
}

export function scope(flags,root,input) {
  return scopeKey(captureScope(flags,root,input));
}

// A partition miss can contain a nested mesh cache lookup. Temporarily
// restore Node for the trusted store only. Its compute callback is audited
// afresh, and the parent audit resumes even when the lookup throws.
let pause;
export function cacheAccess(read) {
  if (!pause) throw Error("Expected a partition audit");
  return pause(read);
}

export function audited(compute) {
  const outer = pause;
  const env = process.env, restore = [];
  let violation;
  function deny(name) {
    violation = Error("Undeclared dependency: " + String(name));
    throw violation;
  }
  try {
    for (const mod of [fs, fs.promises, child]) {
      for (const name of Object.keys(mod)) {
        if (!/^(read|exists|stat|lstat|realpath|opendir|open|access|glob|createRead|exec|spawn|fork)/.test(name)) continue;
        const original = mod[name];
        if (typeof original !== "function") continue;
        const blocked = () => deny(name);
        restore.push(active => { mod[name] = active ? blocked : original; });
        mod[name] = blocked;
      }
    }
    syncBuiltinESMExports();
    const blockedEnv = process.env = new Proxy(env, {get:(_, k) => deny(k), has:(_, k) => deny(k), ownKeys:() => deny("environment")});
    pause = read => {
      const current = pause;
      pause = undefined;
      process.env = env;
      for (const reset of restore) reset(false);
      syncBuiltinESMExports();
      try { return read(); }
      finally {
        for (const reset of restore) reset(true);
        syncBuiltinESMExports();
        process.env = blockedEnv;
        pause = current;
      }
    };
    const result = compute();
    if (violation) throw violation;
    return result;
  } finally {
    pause = outer;
    process.env = env;
    for (const reset of restore) reset();
    syncBuiltinESMExports();
  }
}
