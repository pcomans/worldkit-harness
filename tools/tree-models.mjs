#!/usr/bin/env node
// [Trees] Grows each species study's seeds in Blender and exports them as the game's tree models.
//
// Writes assets/trees (docs/TREE_MODELS.md): for each tree variant the
// models of its study's seeds, each grown by the study's own render.py
// (studies/<species>, a new scene) and turned into a game model by
// tools/lib/tree_export.py, and `unknown`, the magenta stand-in; then
// models.json, listing each model's file, bytes, SHA-256, seed and size.
// Every step runs Blender as a separate program ($WK_PYTHON, the bpy
// module; paths.example.sh), each under the machine lock. Then reads the
// list back whole (tree-models.mjs readTreeModels, hashes included).
// Species not named keep the models they have.
//
//   node tools/tree-models.mjs [--species=<variant>,...] [--seeds=1,2,3] [--reuse] --budget-min=<minutes for one Blender run>
//
// --reuse: a seed whose scratch folder holds a grown scene is not grown
// again, and one holding an export not exported again (after a run that stopped part way; never after the
// exporter or a study changed). A failed seed stops the list from being
// written, after every other seed has run, each failure named.
//
// Scratch (the grown scenes, the exports, their textures) goes to
// $WK_SCRATCH/tree-models/<variant>/seed-<n>, kept for a look.

import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TREE_ASSETS } from "../pipeline/lib/tree-species.mjs";
import { TREE_MODELS_DIR, TREE_MODELS_FILE, TREE_MODELS_FORMAT, TREE_MODELS_VERSION, readTreeModels } from "../pipeline/lib/tree-models.mjs";
import { OBJECT_KINDS } from "../pipeline/lib/object-kinds.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EXPORT = join(ROOT, "tools/lib/tree_export.py");
// Where each study's tree.json gives its trunk diameter at breast height,
// and in what unit (the studies were written apart; one reading here).
const DBH = {
  blackwood_acacia: ["dbh_m", 100],
  brisbane_box: ["dbh_m", 100],
  indian_laurel_fig: ["dbh_in", 2.54],
  london_plane: ["dbh_in", 2.54],
  monterey_cypress: ["dbh_cm", 1],
  monterey_pine: ["dbh", 100],
  new_zealand_christmas_tree: ["dbh_cm", 1],
  red_flowering_gum: ["dbh", 100],
  southern_magnolia: ["dbh_cm", 1],
  swamp_myrtle: ["dbh_m", 100],
  victorian_box: ["dbh_in", 2.54],
};

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const env = (name) => process.env[name] || (console.error(`${name} is not set (source paths.local.sh; paths.example.sh)`), process.exit(2));
const python = env("WK_PYTHON");
const scratch = join(env("WK_SCRATCH"), "tree-models");
const variants = OBJECT_KINDS.find((k) => k.kind === "tree").variants.map((v) => v.name);
const named = arg("species")?.split(",") ?? TREE_ASSETS.map((a) => a.variant);
for (const n of named) if (!TREE_ASSETS.some((a) => a.variant === n)) throw new Error(`--species: ${n} is not a species study (tree-species.mjs TREE_ASSETS)`);
const seeds = (arg("seeds") ?? "1,2,3").split(",").map(Number);
const budget = arg("budget-min");
if (!(Number(budget) > 0)) throw new Error("--budget-min=<minutes>: how long one Blender run should take");
const reuse = process.argv.includes("--reuse");
if (!seeds.length || seeds.some((s) => !Number.isInteger(s) || s < 0)) throw new Error(`--seeds: whole numbers 0 and up, e.g. 1,2,3`);

// Keep this batch to three Blender runs even when more machine slots are free.
const AT_ONCE = 3;

function locked(name, cmd, args, cwd) {
  console.log(`${name}: ${cmd} ${args.join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn("node", [join(ROOT, "tools/machine-lock.mjs"), "run", `--name=${name}`, `--budget-min=${budget}`, "--max-wait-min=240", "--", cmd, ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out = (out + d).slice(-200000); });
    createInterface({ input: child.stderr }).on("line", (l) => {
      out = `${out}${l}\n`.slice(-200000);
      if (l.startsWith("OVER BUDGET")) console.error(l);
    });
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${name}: ${cmd} ${args.join(" ")} failed (${code}):\n${out.split("\n").slice(-30).join("\n")}`))));
  });
}

// Every job run, n at a time; then every failure named, or the results.
async function pool(jobs, n) {
  const results = new Array(jobs.length);
  const failed = [];
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < jobs.length) {
      const k = next;
      next += 1;
      try {
        results[k] = await jobs[k]();
      } catch (e) {
        failed.push(e.message);
        console.error(e.message);
      }
    }
  }));
  if (failed.length) throw new Error(`${failed.length} of ${jobs.length} exports failed; the list is not written:\n${failed.map((m) => m.split("\n")[0]).join("\n")}`);
  return results;
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const listPath = join(TREE_MODELS_DIR, TREE_MODELS_FILE);
const old = existsSync(listPath) ? JSON.parse(readFileSync(listPath, "utf8")) : null;
if (old && (old.format !== TREE_MODELS_FORMAT || old.version !== TREE_MODELS_VERSION)) throw new Error(`${listPath}: format ${old.format} version ${old.version}: export every species (it is not kept)`);
const list = { format: TREE_MODELS_FORMAT, version: TREE_MODELS_VERSION, variants: {} };

function exported(variant, i, from, extra) {
  const dst = join(TREE_MODELS_DIR, variant, `${i}.glb`);
  mkdirSync(dirname(dst), { recursive: true });
  const model = join(from, "model.glb");
  // Includes reused Blender exports. Check before replacing the published file.
  execFileSync(python, ["-B", join(ROOT, "tools/lib/model_budget.py"), model], { stdio: "inherit" });
  copyFileSync(model, dst);
  const info = JSON.parse(readFileSync(join(from, "model.json"), "utf8"));
  return {
    file: `${variant}/${i}.glb`, bytes: readFileSync(dst).length, sha256: sha256(dst), ...extra,
    height_m: info.height_m, crown_radius_m: info.crown_radius_m, bark_triangles: info.bark_triangles, cards: info.cards,
  };
}

const jobs = [];
for (const variant of variants) {
  const asset = TREE_ASSETS.find((a) => a.variant === variant);
  if (variant === "unknown") {
    jobs.push(async () => {
      const run = join(scratch, "unknown");
      rmSync(run, { recursive: true, force: true });
      mkdirSync(run, { recursive: true });
      await locked("tree-models", python, ["-B", EXPORT, "--unknown", join(run, "model.glb"), join(run, "model.json")], ROOT);
      const info = JSON.parse(readFileSync(join(run, "model.json"), "utf8"));
      return ["unknown", 0, exported("unknown", 0, run, { seed: null, dbh_cm: null, trunk_radius_m: info.trunk_radius_m })];
    });
    continue;
  }
  if (!named.includes(variant)) {
    if (!old?.variants?.[variant]) throw new Error(`${variant}: no models yet: export it (--species=${variant})`);
    list.variants[variant] = old.variants[variant];
    continue;
  }
  rmSync(join(TREE_MODELS_DIR, variant), { recursive: true, force: true });
  const shared = asset.study === "studies/street-trees";
  seeds.forEach((seed, i) => jobs.push(async () => {
    const run = join(scratch, variant, `seed-${seed}`);
    const done = reuse && ["model.glb", "model.json", "tree.json"].every((f) => existsSync(join(run, f)));
    const grown = reuse && existsSync(join(run, "tree.json")) && readdirSync(run).some((f) => f.endsWith(".blend"));
    if (!grown) {
      rmSync(run, { recursive: true, force: true });
      mkdirSync(dirname(run), { recursive: true });
      await locked("tree-models", python, ["-B", "-u", "render.py", String(seed), run, ...(shared ? [variant] : [])], join(ROOT, asset.study));
    }
    const blends = readdirSync(run).filter((f) => f.endsWith(".blend"));
    if (blends.length !== 1) throw new Error(`${asset.study} seed ${seed}: ${blends.length} scenes in ${run}, not one`);
    const spec = JSON.parse(readFileSync(join(run, "tree.json"), "utf8"));
    const [key, toCm] = shared ? ["dbh_m", 100] : DBH[variant];
    if (!(spec[key] > 0)) throw new Error(`${asset.study} seed ${seed}: tree.json has no ${key} (tree-models.mjs DBH; it has ${Object.keys(spec).join(", ")})`);
    const dbh = Math.round(spec[key] * toCm * 10) / 10;
    if (!done) await locked("tree-models", python, ["-B", EXPORT, join(run, blends[0]), join(run, "tree.json"), join(run, "model.glb"), join(run, "model.json")], ROOT);
    const m = exported(variant, i, run, { seed, dbh_cm: dbh, trunk_radius_m: Math.round(dbh / 200 * 1000) / 1000 });
    console.log(`${variant} ${i}: seed ${seed}, trunk ${dbh} cm, ${m.height_m} m tall, ${m.bark_triangles} bark triangles, ${m.cards} cards, ${(m.bytes / 1e6).toFixed(1)} MB`);
    return [variant, i, m];
  }));
}
for (const [variant, i, m] of await pool(jobs, AT_ONCE)) (list.variants[variant] ??= [])[i] = m;
// In the kind's variant order.
list.variants = Object.fromEntries(variants.map((v) => [v, list.variants[v]]));
// Keys in one order (readTreeModels reads them by name).
for (const models of Object.values(list.variants)) {
  for (let i = 0; i < models.length; i += 1) {
    const m = models[i];
    models[i] = { file: m.file, bytes: m.bytes, sha256: m.sha256, seed: m.seed, dbh_cm: m.dbh_cm, height_m: m.height_m, crown_radius_m: m.crown_radius_m, trunk_radius_m: m.trunk_radius_m, bark_triangles: m.bark_triangles, cards: m.cards };
  }
}
writeFileSync(listPath, `${JSON.stringify(list, null, 1)}\n`);
const read = readTreeModels(variants, { checkHashes: true });
const n = [...read.byVariant.values()].reduce((a, m) => a + m.length, 0);
console.log(`tree models: ${n} in ${variants.length} variants, ${listPath} read back whole`);
