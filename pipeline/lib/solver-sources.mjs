// Cross-run identity follows producer imports. Keep the separate, broader
// checkout guard in solve-cache for edits made while a build is running.
import { parse } from "acorn";
import { globSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, resolve } from "node:path";
import { digest, member } from "./file-inventory.mjs";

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

export function solverSources(root, group) {
  function snapshot() {
    const files = new Map();
    function add(name) {
      const bytes = readFileSync(member(root, name));
      files.set(name, digest(bytes));
      return bytes;
    }
    // Include installed package bytes as well as the npm resolution.
    // Fixture worktrees link the whole installation. Never follow links
    // within it. Dirents avoid a stat for every ancestor of every file.
    const installed = realpathSync(join(root, "node_modules"));
    function packages(dir) {
      for (const item of readdirSync(join(installed, dir), { withFileTypes: true })) {
        if (!dir && [".bin", ".package-lock.json"].includes(item.name)) continue;
        const path = join(dir, item.name);
        if (item.isDirectory()) packages(path);
        else if (item.isFile()) files.set("node_modules/" + path, digest(readFileSync(join(installed, path))));
        else throw Error("Unexpected installed dependency " + path);
      }
    }
    packages("");
    const checked = new Set();
    function checkResolution(dir) {
      if (dir === "." || checked.has(dir)) return;
      if (lstatSync(join(root, dir, "node_modules"), { throwIfNoEntry: false }))
        throw Error("Nested dependencies can shadow the installation in " + dir);
      checked.add(dir);
      checkResolution(dirname(dir));
    }
    add("package-lock.json");
    add("pipeline/build-slice.mjs");
    add("assets/materials.json"); // tile-meshes reads this at module initialization.
    const manifest = JSON.parse(add("package.json"));
    function trace(name) {
      if (files.has(name)) return;
      const bytes = add(name);
      if (name.endsWith(".json")) return;
      checkResolution(dirname(name));
      for (const ref of dependencies(name, bytes, files.get(name))) {
        if (ref.checkout) { trace(ref.checkout); continue; }
        if (isBuiltin(ref)) continue;
        if (ref.startsWith("./") || ref.startsWith("../")) {
          if (!/^[\w./-]+\.(mjs|json)$/u.test(ref)) throw Error(name + ": unsupported import " + ref);
          trace(join(dirname(name), ref));
        } else if (!Object.hasOwn(manifest.dependencies ?? {}, ref) ||
                 !files.has("node_modules/" + ref + "/package.json"))
          throw Error(name + ": untracked package " + ref);
      }
    }
    if (group === "window") {
      trace("pipeline/lib/mesh-window.mjs");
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
    return digest(JSON.stringify([process.version, process.platform, process.arch, [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)]));
  }
  const version = snapshot();
  return { version, check() {
    if (snapshot() !== version) throw Error("Solver dependencies changed during this build. Restart the builder.");
  } };
}

const root = resolve(import.meta.dirname, "../..");
export const grading = solverSources(root, "grading");
export const fitting = solverSources(root, "walls");
export const meshing = solverSources(root, "window");
