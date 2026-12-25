// Cross-run identity follows producer imports. A build runs from a copy of
// the code (code-copy.mjs), so nothing here changes while it runs.
import { parse } from "acorn";
import { existsSync, globSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { digest, member } from "./file-inventory.mjs";

// A folder's parents inside the installation, nearest first.
const ancestors = (dir) => (dirname(dir) === "." ? [] : [dirname(dir), ...ancestors(dirname(dir))]);

const imports = new Map();
function dependencies(name, bytes, sha) {
  if (imports.has(sha)) return imports.get(sha);
  const source = bytes.toString("utf8");
  const refs = [];
  function visit(node) {
    if (!node || typeof node !== "object") return;
    function unsupported() {
      throw Error(name + ": untracked solver dependency " + source.slice(node.start, node.end));
    }
    if (["ImportDeclaration", "ExportNamedDeclaration", "ExportAllDeclaration"].includes(node.type)
      && node.source) refs.push(node.source.value);
    if (node.type === "ImportExpression") {
      // The Python wall fitter copies class.mjs into its work directory.
      // It loads these helpers relative to the checkout via process.env.R.
      const expr = node.source;
      if (expr.type !== "BinaryExpression" || expr.operator !== "+" ||
          source.slice(expr.left.start, expr.left.end) !== "process.env.R" ||
          expr.right.type !== "Literal" || !/^\/pipeline\/lib\/[\w-]+\.mjs$/u.test(expr.right.value))
        unsupported();
      refs.push({ checkout: expr.right.value.slice(1) });
    }
    if (node.type === "CallExpression") {
      if (node.callee.name === "eval") unsupported();
      if (node.callee.name === "require") {
        const [arg] = node.arguments;
        if (arg?.type !== "Literal" || typeof arg.value !== "string") unsupported();
        refs.push(arg.value);
      }
    }
    for (const child of Object.values(node)) visit(child);
  }
  visit(parse(source, { ecmaVersion: "latest", sourceType: "module" }));
  imports.set(sha, refs);
  return refs;
}

/** The code a saved result of `group` is bound to: { version, files: [[name,
 * SHA-256]] }. */
export function solverSources(root, group) {
  const files = new Map();
  const local = ["window", "partition", "section"].includes(group); // read their key alone
  function add(name) {
    const bytes = readFileSync(member(root, name));
    files.set(name, digest(bytes));
    return bytes;
  }
  // A package's own files, whatever is installed inside it, and the
  // packages it declares, found as Node finds them. Fixture worktrees link
  // the whole installation. Never follow links within it.
  const installed = realpathSync(join(root, "node_modules"));
  const held = new Set();
  function addPackage(name) {
    if (held.has(name)) return;
    held.add(name);
    const manifests = [];
    function walk(dir) {
      for (const item of readdirSync(join(installed, dir), { withFileTypes: true })) {
        const path = join(dir, item.name);
        if (item.isDirectory()) walk(path);
        else if (item.isFile()) {
          const bytes = readFileSync(join(installed, path));
          files.set("node_modules/" + path, digest(bytes));
          if (item.name === "package.json") manifests.push([dir, JSON.parse(bytes)]);
        } else throw Error("Unexpected installed dependency " + path);
      }
    }
    walk(name);
    for (const [dir, { dependencies, optionalDependencies, peerDependencies }] of manifests) {
      const mayLack = { ...optionalDependencies, ...peerDependencies };
      for (const needed of Object.keys({ ...dependencies, ...mayLack })) {
        const at = [dir, ...ancestors(dir)].map((from) => join(from, "node_modules", needed))
          .find((path) => existsSync(join(installed, path, "package.json")));
        if (at) continue; // Inside the package: walked with it.
        if (existsSync(join(installed, needed, "package.json"))) addPackage(needed);
        else if (!Object.hasOwn(mayLack, needed)) throw Error(`${dir}: its dependency ${needed} is not installed`);
      }
    }
  }
  const checked = new Set();
  function checkResolution(dir) {
    if (dir === "." || checked.has(dir)) return;
    if (lstatSync(join(root, dir, "node_modules"), { throwIfNoEntry: false }))
      throw Error("Nested dependencies can shadow the installation in " + dir);
    checked.add(dir);
    checkResolution(dirname(dir));
  }
  const { dependencies: declared = {} } = JSON.parse(readFileSync(member(root, "package.json")));
  function trace(name) {
    if (files.has(name)) return;
    const bytes = add(name);
    if (name.endsWith(".json")) return;
    checkResolution(dirname(name));
    for (const ref of dependencies(name, bytes, files.get(name))) {
      if (ref.checkout) { trace(ref.checkout); continue; }
      if (isBuiltin(ref)) {
        // What a window's key does not hold, its mesher may not reach.
        if (local) throw Error(`${name}: the ${{ window: "terrain mesher", partition: "terrain partition", section: "road fit" }[group]} must not import ${ref}: a saved ${group} is bound to its key and its code alone`);
        continue;
      }
      if (ref.startsWith("./") || ref.startsWith("../")) {
        if (!/^[\w./-]+\.(mjs|json)$/u.test(ref)) throw Error(name + ": unsupported import " + ref);
        trace(join(dirname(name), ref));
      } else if (!Object.hasOwn(declared, ref) || !existsSync(join(installed, ref, "package.json")))
        throw Error(name + ": untracked package " + ref);
      else addPackage(ref);
    }
  }
  if (group === "window") {
    // A window's key holds every value its mesher reads (mesh-inputs.mjs).
    trace("pipeline/lib/mesh-inputs.mjs");
  } else if (group === "partition") {
    trace("pipeline/lib/cut-band.mjs");
  } else if (group === "section") {
    // Its key holds its drawing, the heights under it, what makes its ground
    // differ from the survey and its hosts (way-fit.mjs inputsOf).
    trace("pipeline/lib/way-fit.mjs");
    trace("pipeline/lib/road-ground.mjs");
  } else if (group === "walls") {
    for (const path of globSync(["pipeline/walls/*.py", "pipeline/walls/requirements.txt",
      "pipeline/walls/fit/*.{py,mjs}", "pipeline/walls/kernels/*.cpp",
      "pipeline/walls/transfer/observe.py"], { cwd: root })) {
      if (path.endsWith(".mjs")) trace(path);
      else add(path);
    }
    for (const entry of ["pipeline/steps/fit-mapped-walls.mjs", "tools/lib/point-cloud-fetch.mjs",
      "pipeline/walls/transfer/source.mjs", "pipeline/walls/transfer/survey-plan.mjs"]) trace(entry);
  } else if (group === "grading") {
    for (const step of ["read-site", "read-world", "map-layers", "grade-ground"])
      trace("pipeline/steps/" + step + ".mjs");
  } else throw Error("Unknown producer group " + group);
  // How a saved result is written and read back.
  add("pipeline/lib/solution-archive.mjs");
  if (!local) {
    // Their steps read files and are handed values no key holds: the build
    // that calls them is bound too, and the table tile-meshes.mjs reads.
    add("pipeline/build-world.mjs");
    add("assets/materials.json");
  }
  const entries = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return { files: entries, version: digest(JSON.stringify([process.version, process.platform, process.arch, entries])) };
}

const root = resolve(import.meta.dirname, "../..");

/** The version of the code this process runs, for `group`. */
const running = {};
export const runningVersion = (group) => running[group] ??= solverSources(root, group).version;
