// [Build the world] Paint one place's streets using the installed models and textures.
//   node tools/machine-lock.mjs run --name=streets -- node tools/paint-streets.mjs <place.json> <fresh-folder>
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileDigest, member } from "../pipeline/lib/file-inventory.mjs";
import { bounds } from "../pipeline/lib/geometry.mjs";
import { placeOutlines, validatePlace } from "../pipeline/lib/place.mjs";
import { buildInputs } from "../pipeline/lib/shared-cache.mjs";
import { refuseUnlessMadeUp } from "./machine-lock.mjs";
import { shellWord } from "./lib/shell-word.mjs";
import { PIN } from "./world-assets.mjs";

const study = join(import.meta.dirname, "street-study");

// The player's six ground layers, water and models are shared. Its tile
// index, paint, furniture placements and rock armour belong to another map.
export function copyStreetAssets(root, out) {
  const { files } = JSON.parse(readFileSync(join(root, PIN)));
  const names = ["streets/waves.webp", "streets/boulder.webp", ...Object.keys(files).filter(name => name.startsWith("streets/models/"))];
  for (let i = 0; i < 6; i++) names.push(`streets/ground_${i}_color.webp`, `streets/ground_${i}_relief.webp`);
  mkdirSync(join(out, "models"), { recursive: true });
  for (const name of names) {
    const from = member(join(root, "player"), name);
    const to = member(out, name.slice("streets/".length));
    if (!existsSync(from)) throw Error(`${from} is missing: run node tools/world-assets.mjs install`);
    copyFileSync(from, to);
    if (fileDigest(to) !== files[name]) throw Error(`${from} differs from ${PIN} (docs/WORLD_STORAGE.md, Assets)`);
  }
}

export function checkPaint(out) {
  const tiles = JSON.parse(readFileSync(join(out, "index.json")));
  const objects = JSON.parse(readFileSync(join(out, "objects.json")));
  const check = name => {
    const file = member(out, name);
    if (!statSync(file).size) throw Error(`Empty street file: ${file}`);
  };
  for (const level of [16, 17, 18])
    if (!tiles.some(name => name.startsWith(level + "_"))) throw Error(`No street paint at level ${level} in ${out}`);
  for (const tile of tiles) {
    check(tile + ".webp");
    check(tile + ".dir.png");
  }
  for (const kind of new Set(objects.map(o => o.kind))) {
    check(`models/${kind}.glb`);
    if (kind.startsWith("car-")) for (const part of ["body", "wheel", "far"]) check(`models/${kind}-${part}.glb`);
  }
}

if (import.meta.main) {
  const [recipe, folder] = process.argv.slice(2);
  if (!folder) throw Error("usage: node tools/paint-streets.mjs <place.json> <fresh-folder>");
  refuseUnlessMadeUp(recipe);
  const out = resolve(folder);
  if (existsSync(out)) throw Error(`${out} already exists: choose a fresh folder`);
  using inputs = buildInputs();
  const { place, placePath } = inputs.recipe(recipe);
  validatePlace(place, { files: false, path: placePath });
  mkdirSync(dirname(out), { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(out), ".paint-"));
  const dir = join(work.path, "streets"), map = join(work.path, "map.geojsonl"), roads = join(work.path, "roads.json");
  copyStreetAssets(resolve(import.meta.dirname, ".."), dir);
  execFileSync("osmium", ["export", place.osm, "-f", "geojsonseq", "-u", "type_id", "-o", map], { stdio: "inherit" });
  execFileSync(process.execPath, [join(study, "roads.mjs"), map, roads, placePath], { stdio: "inherit" });
  for (const ring of placeOutlines(place)) {
    const { min_x, min_y, max_x, max_y } = bounds([[ring]]);
    execFileSync("python3", [join(study, "paint.py"), roads, dir, min_x, min_y, max_x, max_y].map(String), { stdio: "inherit" });
  }
  checkPaint(dir);
  renameSync(dir, out);
  console.log(`--streets ${shellWord(out)}`);
}
