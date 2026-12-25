// [Check a build] Compares two commits' builds of the made-up places, byte for byte.
//
// The byte comparison of two commits' builds (docs/PRACTICES.md, Running the tests): the
// made-up places built with the pipeline of each, every output file compared.
//
//   node tools/compare-builds.mjs --base=<commit> --head=<commit> --out=<dir> [--places=<places.json>]
//
// Without --places it writes the made-up places itself (MADE_UP_PLACES, from
// this checkout's fixtures, into <out>/inputs). --places: a JSON file kept
// outside the repository (it names this
// machine's paths): {"places": [{"name": <a short name>, "place": <the
// place.json the suite input was built from>, "args": [<build-slice
// options, e.g. "--grade">]}, ...]}, one per suite input place built by
// pipeline/build-slice.mjs.
//
// Each commit's tree is taken with `git archive` into <out>/src-base and
// <out>/src-head and its dependencies installed there (`npm ci`); each
// place is built by each tree into <out>/<name>/base and /head (logs
// beside). One line per place:
//
//   SAME     <name>: <n> files
//   DIFFERS  <name>: <file>            (one line per differing file; "(only in base|head)" when on one side)
//   NOT BUILT <name> (<side>): <why>   (a build that failed, crashed, or wrote nothing)
//
// then `IDENTICAL: ...` (exit 0) or `NOT IDENTICAL: ...` (exit 1). Exit 2:
// a wrong command. No place is left out: every place listed is built on
// both sides and judged.
//
// Every file a build writes is compared byte for byte, except two files
// compared as parsed JSON with named fields left out (TIMINGS): they hold the build's
// own clock and memory readings, which differ between two builds of the
// same inputs (measured 2026-11-27: a made-up place built twice from one
// commit differed only in those fields). Nothing else is excluded.
//
// The same commit on both sides is refused (exit 2). A build failing its own checks (exit
// 1, its verdict its last line) is compared too: a different verdict is a
// difference, the same on both sides is said (`FAILS ITS CHECKS`). Every
// file is compared, dot-files too. The places are the made-up suite inputs
// (docs/PRACTICES.md, Running the tests): real places, tilesets and Earth worlds are not
// built here.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { refuseUnlessLocked } from "./machine-lock.mjs";
import { installAssets } from "./world-assets.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The fields left out of the comparison, by file (top-level files of a
 * build) and path; `tiles[].x` is field x of every element of tiles. Each
 * is a reading of the build's clock or memory, which no test reads. */
export const TIMINGS = {
  "fit.json": { fields: ["seconds", "field.seconds"], why: "the grading's run time in seconds (pipeline/build-slice.mjs)" },
  "stats.json": { fields: ["seconds", "peak_resident_mb", "tiles[].quarter_seconds"], why: "the build's run times per step and per tile, and its peak memory" },
};

/** `value` without the field at `path` (dotted; `a[].b` in each element of a). */
function drop(value, path) {
  const [head, ...rest] = path.split(".");
  if (value === null || typeof value !== "object") return;
  if (head.endsWith("[]")) {
    const list = value[head.slice(0, -2)];
    if (Array.isArray(list) && rest.length > 0) for (const x of list) drop(x, rest.join("."));
    return;
  }
  if (rest.length === 0) delete value[head];
  else drop(value[head], rest.join("."));
}

/** A file's bytes as compared: a TIMINGS file parsed, its named fields
 * dropped and written again; every other file as it is. */
function comparable(dir, rel) {
  const bytes = readFileSync(join(dir, rel));
  const t = TIMINGS[rel];
  if (!t) return bytes;
  const value = JSON.parse(bytes.toString("utf8"));
  for (const f of t.fields) drop(value, f);
  return Buffer.from(JSON.stringify(value));
}

/** Every file under `dir`, relative, sorted. */
function filesOf(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(d, e.name), r);
      else out.push(r);
    }
  };
  walk(dir, "");
  return out.sort();
}

/** Two built places compared: `files` the number on either side, `differ`
 * each differing file (with " (only in base|head)" when on one side). */
export function compareOutputs(base, head) {
  const a = filesOf(base);
  const b = filesOf(head);
  const all = [...new Set([...a, ...b])].sort();
  const differ = [];
  for (const rel of all) {
    if (!b.includes(rel)) differ.push(`${rel} (only in base)`);
    else if (!a.includes(rel)) differ.push(`${rel} (only in head)`);
    else if (!comparable(base, rel).equals(comparable(head, rel))) differ.push(rel);
  }
  return { files: all.length, differ };
}

/** A build's result from its exit and output: {why, verdict}. Built (why
 * "") on exit 0 (verdict "") or on exit 1 with the build's verdict as the
 * last line of its output `log`, exactly (verdict that line: its output
 * written, its own checks failed). Else why not: the error line of
 * `errors` (its error output), or the last line. */
export function buildResult(code, log, signal = null, errors = "") {
  if (code === 0) return { why: "", verdict: "" };
  if (code === null) return { why: `killed by ${signal}`, verdict: "" };
  const lastOf = (text) => (text.trimEnd().split("\n").at(-1) ?? "").trim();
  const last = log.trimEnd().split("\n").at(-1) ?? "";
  if (code === 1 && /^the build fails: \d+ reasons?( in the cells built)? \(above\)$/.test(last)) return { why: "", verdict: last };
  const said = errors.trim() ? errors.trim().split("\n").find((l) => /^\w*Error\b/.test(l.trim())) ?? lastOf(errors) : lastOf(log);
  return { why: `exit ${code}, its last line not the build's verdict: ${said.trim()}`, verdict: "" };
}

/** The made-up places: written by this checkout's fixtures (tests/fixtures),
 * built with `args` by both commits. */
export const MADE_UP_PLACES = [
  { name: "parts", write: (f, dir) => f.world.writeWorldPlace(dir, { buildingParts: true }), args: () => ["--grade"] },
  { name: "building-file", write: (f, dir) => f.world.writeWorldPlace(dir, { buildingFile: "drawn" }), args: () => ["--grade"] },
  { name: "context", write: (f, dir) => f.world.writeWorldPlace(dir, { hill: f.world.DRIVABLE_HILL }), args: () => ["--grade"] },
  { name: "objects", write: (f, dir) => f.objects.writeObjectsPlace(dir), args: (f) => ["--grade", `--start=${f.objects.EAST_CELL}`] },
];

/** The made-up places' files written into `dir`, and the list naming them
 * (`dir`/places.json), whose path is returned. */
export async function writeMadeUpPlaces(dir, root = ROOT) {
  const at = (f) => import(pathToFileURL(join(root, "tests/fixtures", f)).href);
  const f = { world: await at("world-place.mjs"), objects: await at("objects-place.mjs") };
  const places = MADE_UP_PLACES.map((p) => {
    const here = join(dir, p.name);
    mkdirSync(here, { recursive: true });
    p.write(f, here);
    return { name: p.name, place: join(here, "place.json"), args: p.args(f) };
  });
  const file = join(dir, "places.json");
  writeFileSync(file, JSON.stringify({ places }, null, 1));
  return file;
}

/** The verdict on built places [{name, base: {dir, why, verdict}, head:
 * {...}}] (buildResult): its lines and whether every place is identical,
 * its build's verdict too. A place whose build fails its own checks alike
 * on both sides is identical, and said on a line of its own. */
export function judge(places) {
  const lines = [];
  let ok = places.length > 0;
  let files = 0;
  const failing = [];
  if (places.length === 0) lines.push("NOT BUILT (none): the list names no place");
  for (const p of places) {
    const bad = [];
    for (const side of ["base", "head"]) {
      const s = p[side];
      if (s.why) bad.push(`NOT BUILT ${p.name} (${side}): ${s.why}`);
      else if (!existsSync(s.dir)) bad.push(`NOT BUILT ${p.name} (${side}): ${s.dir} is not there`);
      else if (filesOf(s.dir).length === 0) bad.push(`NOT BUILT ${p.name} (${side}): no files in ${s.dir}`);
    }
    if (bad.length) {
      lines.push(...bad);
      ok = false;
      continue;
    }
    const c = compareOutputs(p.base.dir, p.head.dir);
    files += c.files;
    const said = (v) => (v ? `"${v}"` : "passed");
    if (p.base.verdict !== p.head.verdict) c.differ.unshift(`the build's verdict: base ${said(p.base.verdict)}, head ${said(p.head.verdict)}`);
    else if (p.base.verdict) {
      lines.push(`FAILS ITS CHECKS ${p.name} (both sides alike): ${p.base.verdict}`);
      failing.push(p.name);
    }
    if (c.differ.length === 0) lines.push(`SAME     ${p.name}: ${c.files} files`);
    else {
      ok = false;
      for (const d of c.differ) lines.push(`DIFFERS  ${p.name}: ${d}`);
    }
  }
  const excluded = Object.entries(TIMINGS).map(([f, t]) => `${f} ${t.fields.join(", ")}`).join("; ");
  const fails = failing.length ? `; ${failing.length} place${failing.length === 1 ? " fails its" : "s fail their"} own checks on both sides: ${failing.join(", ")}` : "";
  lines.push(ok ? `IDENTICAL: ${places.length} places, ${files} files compared (left out: ${excluded})${fails}` : `NOT IDENTICAL: ${lines.filter((l) => !l.startsWith("SAME") && !l.startsWith("FAILS")).length} lines above`);
  return { lines, ok };
}

/** Commit `sha`'s tree of the repository at `root`, or `paths` of it, written
 * into `dir` (emptied first) with `git archive`. */
export function archive(sha, dir, root = ROOT, paths = []) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("sh", ["-c", 'dir=$1; shift; git archive "$0" -- "$@" | tar -x -C "$dir"', sha, dir, ...paths], { cwd: root });
}

/** Commit `sha`'s tree of the repository at `root` in `src` (archive), its
 * dependencies installed (`npm ci`): "" when done, else why not. Also
 * tools/main-build.mjs's. */
export function takeTree(sha, src, root = ROOT) {
  archive(sha, src, root);
  const ci = spawnSync("npm", ["ci", "--no-audit", "--no-fund", "--ignore-scripts"], { cwd: src, encoding: "utf8" });
  return ci.status === 0 ? "" : `npm ci in ${src} failed (exit ${ci.status}): ${(ci.stderr || ci.stdout).trim().split("\n").at(-1)}`;
}

/** The places list in `file`, checked: refused with a reason when wrong. */
export function readPlaces(file) {
  const list = JSON.parse(readFileSync(file, "utf8")).places;
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${file}: no place listed ("places": [...])`);
  const seen = new Set();
  for (const [i, p] of list.entries()) {
    const extra = Object.keys(p).filter((k) => !["name", "place", "args"].includes(k));
    if (extra.length) throw new Error(`${file}: place ${i}: unknown field ${extra.join(", ")} (extra)`);
    // One plain path segment (never "..", a separator or a dot), and not one of the trees' folders: a place's folder is emptied before its build.
    if (typeof p.name !== "string" || !/^[A-Za-z0-9_-]+$/.test(p.name) || ["src-base", "src-head"].includes(p.name)) throw new Error(`${file}: place ${i}: bad name ${JSON.stringify(p.name)} (letters, digits, _ and -; not src-base or src-head)`);
    if (seen.has(p.name)) throw new Error(`${file}: the name ${p.name} twice`);
    seen.add(p.name);
    if (typeof p.place !== "string" || p.place === "") throw new Error(`${file}: ${p.name}: no place (its place.json)`);
    if (!Array.isArray(p.args) || p.args.some((a) => typeof a !== "string")) throw new Error(`${file}: ${p.name}: args is not a list of strings`);
  }
  return list;
}

async function main() {
  refuseUnlessLocked();
  const opt = {};
  for (const a of process.argv.slice(2)) {
    const m = a.match(/^--(base|head|places|out)=(.+)$/);
    if (!m) usage(`unknown or empty argument ${a}`);
    opt[m[1]] = m[2];
  }
  for (const k of ["base", "head", "out"]) if (!opt[k]) usage(`no --${k}`);
  const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
  let places;
  const sha = {};
  try {
    places = readPlaces(opt.places ?? (await writeMadeUpPlaces(join(resolve(opt.out), "inputs"))));
    for (const side of ["base", "head"]) sha[side] = git("rev-parse", "--verify", `${opt[side]}^{commit}`);
  } catch (e) {
    usage(e.message.split("\n")[0]);
  }
  if (sha.base === sha.head) usage(`--base and --head are the same commit (${sha.base}): comparing a commit with itself proves nothing`);
  console.log(`base ${sha.base}, head ${sha.head}`);
  const out = resolve(opt.out);
  mkdirSync(out, { recursive: true });
  const trees = {};
  for (const side of ["base", "head"]) {
    const src = join(out, `src-${side}`);
    const why = takeTree(sha[side], src);
    if (why) {
      console.log(`REFUSED: ${why} (the ${side} tree)`);
      process.exitCode = 1;
      return;
    }
    // The assets that side's commit pins, which its archive does not hold.
    installAssets(src, process.env.WK_ASSETS);
    trees[side] = src;
  }
  const built = [];
  for (const p of places) {
    const r = { name: p.name };
    const dir = join(out, p.name);
    mkdirSync(dir, { recursive: true });
    for (const side of ["base", "head"]) {
      const o = join(dir, side);
      rmSync(o, { recursive: true, force: true });
      const t0 = Date.now();
      let res;
      if (!existsSync(p.place)) res = { why: `${p.place} is not there`, verdict: "" };
      else {
        const b = spawnSync(process.execPath, [join(trees[side], "pipeline/build-slice.mjs"), p.place, o, ...p.args], { cwd: trees[side], encoding: "utf8", maxBuffer: 1 << 30 });
        writeFileSync(join(dir, `${side}.log`), b.stdout + b.stderr);
        res = b.error ? { why: `the build did not start: ${b.error.message}`, verdict: "" } : buildResult(b.status, b.stdout, b.signal, b.stderr);
      }
      console.log(`built    ${p.name} (${side}) in ${((Date.now() - t0) / 1000).toFixed(1)} s${res.why ? ": " + res.why : res.verdict ? ": " + res.verdict : ""}`);
      r[side] = { dir: o, ...res };
    }
    built.push(r);
  }
  const { lines, ok } = judge(built);
  for (const l of lines) console.log(l);
  process.exitCode = ok ? 0 : 1;
}

function usage(why) {
  process.stderr.write(`usage: node tools/compare-builds.mjs --base=<commit> --head=<commit> --out=<dir> [--places=<places.json>] (${why})\n`);
  process.exit(2);
}

if (import.meta.main) main();
