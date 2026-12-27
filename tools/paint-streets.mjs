// [Build the world] Paint one place's streets into its build, where the player opens them with the world.
//   node tools/machine-lock.mjs run --name=streets --budget-min=<minutes> -- node tools/paint-streets.mjs <place.json> <build-folder>
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { member } from "../pipeline/lib/file-inventory.mjs";
import { bounds } from "../pipeline/lib/geometry.mjs";
import { placeOutlines, validatePlace } from "../pipeline/lib/place.mjs";
import { buildInputs } from "../pipeline/lib/shared-cache.mjs";
import { refuseUnlessMadeUp } from "./machine-lock.mjs";
import { installProblem } from "./world-assets.mjs";

const study = join(import.meta.dirname, "street-study");

/** Every listed tile has its two maps in `out`, and every thing its models in `kit`, the player's street files. */
export function checkPaint(out, kit) {
  const tiles = JSON.parse(readFileSync(join(out, "index.json")));
  const objects = JSON.parse(readFileSync(join(out, "objects.json")));
  const check = (folder, name) => {
    const file = member(folder, name);
    if (!statSync(file).size) throw Error(`Empty street file: ${file}`);
  };
  for (const level of [16, 17, 18])
    if (!tiles.some(name => name.startsWith(level + "_"))) throw Error(`No street paint at level ${level} in ${out}`);
  for (const tile of tiles) {
    check(out, tile + ".webp");
    check(out, tile + ".dir.png");
    check(out, tile + ".detail.png");
  }
  for (const kind of new Set(objects.map(o => o.kind))) {
    check(kit, `models/${kind}.glb`);
    if (kind.startsWith("car-")) for (const part of ["body", "wheel", "far"]) check(kit, `models/${kind}-${part}.glb`);
  }
}

if (import.meta.main) {
  const [recipe, build] = process.argv.slice(2);
  if (!build) throw Error("usage: node tools/paint-streets.mjs <place.json> <build-folder>");
  refuseUnlessMadeUp(recipe);
  const root = resolve(import.meta.dirname, ".."), out = resolve(build, "assets/streets");
  if (!existsSync(join(build, "tiles"))) throw Error(`${build} holds no tiles/: name the folder a build wrote`);
  if (existsSync(out)) throw Error(`${out} already exists: move it aside to paint again`);
  const problem = installProblem(root);
  if (problem) throw Error(`${problem}: run node tools/world-assets.mjs install`);
  using inputs = buildInputs();
  const { place, placePath } = inputs.recipe(recipe);
  validatePlace(place, { files: false, path: placePath });
  mkdirSync(dirname(out), { recursive: true });
  using work = mkdtempDisposableSync(join(dirname(out), ".paint-"));
  const dir = join(work.path, "streets"), map = join(work.path, "map.geojsonl"), roads = join(work.path, "roads.json");
  mkdirSync(dir);
  execFileSync("osmium", ["export", place.osm, "-f", "geojsonseq", "-u", "type_id", "-o", map], { stdio: "inherit" });
  execFileSync(process.execPath, [join(study, "roads.mjs"), map, roads, placePath], { stdio: "inherit" });
  for (const ring of placeOutlines(place)) {
    const { min_x, min_y, max_x, max_y } = bounds([[ring]]);
    execFileSync("python3", [join(study, "paint.py"), roads, dir, min_x, min_y, max_x, max_y].map(String), { stdio: "inherit" });
  }
  checkPaint(dir, join(root, "player/streets"));
  renameSync(dir, out);
  console.log(`painted ${out}`);
}
