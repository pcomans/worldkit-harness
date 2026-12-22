#!/usr/bin/env node
// Install a self-contained post-checkout hook in the clone's shared hooks
// directory. No script or package from the branch being checked out runs.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const stat = p => lstatSync(p, { throwIfNoEntry: false });
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trimEnd();
const self = import.meta.filename;

function install() {
  const common = git("rev-parse", "--path-format=absolute", "--git-common-dir");
  const hooks = git("rev-parse", "--path-format=absolute", "--git-path", "hooks");
  if (basename(common) !== ".git" || hooks !== join(common, "hooks")) throw Error("Expected a normal checkout with default Git hooks");
  mkdirSync(hooks, { recursive: true });
  if (!stat(hooks).isDirectory()) throw Error("Refusing redirected hooks directory");
  const dest = join(hooks, "post-checkout");
  const code = readFileSync(self);
  if (stat(dest)?.isFile() && readFileSync(dest).equals(code)) return;
  writeFileSync(dest, code, { flag: "wx", mode: 0o755 });
  console.log("Installed", dest);
}

function directory(root, parts, create = false) {
  for (const part of parts) {
    root = join(root, part);
    if (create && !stat(root)) mkdirSync(root);
    if (!stat(root)?.isDirectory()) throw Error("Expected a real directory at " + root);
  }
  return root;
}

// skills-lock v2 hashes relative paths and LF-normalized bytes in byte order.
function filesAt(root, expected) {
  const hash = createHash("sha256");
  const paths = readdirSync(root, { recursive: true }).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const files = new Map();
  for (const path of paths) {
    const src = join(root, path);
    const st = stat(src);
    if (st.isDirectory()) continue;
    if (!st.isFile()) throw Error("Unexpected link or special file at " + src);
    const bytes = readFileSync(src);
    const content = bytes.includes(0) ? bytes : Buffer.from(bytes.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
    hash.update(path).update("\0").update(String(content.length)).update("\0").update(content);
    files.set(path, { bytes, mode: st.mode & 0o777 });
  }
  if (!files.has("SKILL.md") || hash.digest("hex") !== expected) throw Error("Skill hash mismatch at " + root);
  return files;
}

function restore() {
  const main = resolve(dirname(self), "../..");
  const here = process.cwd();
  if (here === main || !stat("skills-lock.json")) return;
  if (!stat("skills-lock.json").isFile()) throw Error("Expected a regular skills-lock.json");
  const lock = JSON.parse(readFileSync("skills-lock.json"));
  if (lock.version !== 2) throw Error("Unsupported skills-lock version");
  for (const [name, entry] of Object.entries(lock.skills)) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw Error("Unexpected skill name");
    const path = [".agents", "skills", name];
    const src = directory(main, path);
    const files = filesAt(src, entry.computedHash);
    const dest = join(directory(here, path.slice(0, 2), true), name);
    if (stat(dest)) {
      filesAt(directory(here, path), entry.computedHash);
    } else {
      mkdirSync(dest);
      for (const [file, { bytes, mode }] of files) {
        mkdirSync(dirname(join(dest, file)), { recursive: true });
        writeFileSync(join(dest, file), bytes, { mode, flag: "wx" });
      }
    }
    // Mirror only the agent link already selected in the primary checkout.
    const alias = join(main, ".claude", "skills", name);
    if (stat(alias)?.isSymbolicLink() && resolve(dirname(alias), readlinkSync(alias)) === src) {
      const parent = directory(here, [".claude", "skills"], true);
      if (!stat(join(parent, name))) symlinkSync(relative(parent, dest), join(parent, name));
    }
  }
}

if (basename(self) === "post-checkout") {
  const [, , old, , branch] = process.argv;
  if (branch === "1" && /^0+$/.test(old)) {
    try { restore(); }
    catch (e) { console.warn("Worktree skills:", e.message, "Review skills-lock.json and run npx skills install if needed."); }
  }
} else install();
