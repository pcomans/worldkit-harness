import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export function fileDigest(path) {
  const hash = createHash("sha256");
  const fd = openSync(path, "r");
  try {
    const block = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = readSync(fd, block))) hash.update(block.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

// Relative, regular files only. Reject links in every component, including
// dangling links where a caller intends to create a new file.
export function member(root, name) {
  if (!name || /[\\:\x00-\x1f]/u.test(name)) throw Error(`Unsafe file name: ${name}`);
  let path = root;
  for (const part of name.split("/")) {
    if (!part || part === "." || part === "..") throw Error(`Unsafe file name: ${name}`);
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error(`Unexpected link: ${path}`);
  }
  return path;
}

export function inventory(root, omit = null) {
  const files = Object.create(null);
  function walk(prefix) {
    for (const name of readdirSync(join(root, prefix)).sort()) {
      const rel = prefix + name;
      if (rel === omit) continue;
      const path = member(root, rel);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(rel + "/");
      else if (stat.isFile()) files[rel] = fileDigest(path);
      else throw Error(`Expected regular file: ${path}`);
    }
  }
  walk("");
  return files;
}

export function verify(root, expected, omit = null) {
  const actual = inventory(root, omit);
  for (const name of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    if (!Object.hasOwn(expected, name)) throw Error(`Unexpected file: ${root}/${name}`);
    if (!Object.hasOwn(actual, name)) throw Error(`Missing file: ${root}/${name}`);
    if (actual[name] !== expected[name]) throw Error(`Changed file: ${root}/${name}`);
  }
}
