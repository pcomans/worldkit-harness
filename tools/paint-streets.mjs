// [Build the world] Paint one place's streets into its build, where the player opens them with the world.
//   node tools/machine-lock.mjs run --name=streets --budget-min=<minutes> -- node tools/paint-streets.mjs <place.json> <build-folder>
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { member } from "../pipeline/lib/file-inventory.mjs";
import { promisify } from "node:util";
import { bounds } from "../pipeline/lib/geometry.mjs";
import { placeOutlines, validatePlace } from "../pipeline/lib/place.mjs";
import { tileBounds, tilesIn } from "../pipeline/lib/quad-grid.mjs";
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

const LEVEL = 14; // a block's

/** What paint.py paints at a time, [west, south, east, north]: the box round each
 * outline, block by block, and nothing twice. It keeps every shape of its area at
 * once: 20 km² of a city took 49 GB. It reads past an area, so a street is painted
 * across a side as within. */
export function paintAreas(outlines) {
  const areas = [];
  for (const ring of outlines) {
    const { min_x, min_y, max_x, max_y } = bounds([[ring]]);
    const SHORT = 1e-9; // A tenth of a millimetre short of the next block: paint.py paints every tile its area touches.
    for (const { x, y } of tilesIn(LEVEL, [min_x, min_y, max_x - SHORT, max_y - SHORT])) {
      const { west, south, east, north } = tileBounds(LEVEL, x, y);
      areas.push([Math.max(min_x, west), Math.max(min_y, south), Math.min(max_x, east - SHORT), Math.min(max_y, north - SHORT)]);
    }
  }
  const holds = (a, b) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
  return areas.filter((a, i) => !areas.some((b, j) => j !== i && holds(b, a) && (j < i || !holds(a, b))));
}

/** Puts what was painted of each area, in a folder of its own, into `out`. Where two
 * overlap, their tiles are the same and the first one's things stand. */
export function gatherPaint(painted, out) {
  const tiles = new Set(), objects = [], before = [];
  for (const { dir, area } of painted) {
    const read = (name) => JSON.parse(readFileSync(join(dir, name)));
    for (const tile of read("index.json")) tiles.add(tile);
    objects.push(...read("objects.json").filter(({ lon, lat }) => !before.some(([w, s, e, n]) => w <= lon && lon <= e && s <= lat && lat <= n)));
    before.push(area);
    for (const name of readdirSync(dir)) if (!name.endsWith(".json")) renameSync(join(dir, name), join(out, name));
  }
  writeFileSync(join(out, "index.json"), JSON.stringify([...tiles].sort()));
  writeFileSync(join(out, "objects.json"), JSON.stringify(objects));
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
  const painted = paintAreas(placeOutlines(place)).map((area, i) => ({ area, dir: join(work.path, `area-${i}`) }));
  const waiting = [...painted.entries()];
  await Promise.all([1, 2, 3].map(async () => { // at once: each keeps up to 2 GB
    for (let next; (next = waiting.shift()); ) {
      const [i, { area, dir: own }] = next;
      const { stdout } = await promisify(execFile)("python3", [join(study, "paint.py"), roads, own, ...area, place.origin.lat].map(String));
      console.log(`area ${i + 1} of ${painted.length}: ${stdout.trim().replaceAll("\n", "; ")}`);
    }
  }));
  gatherPaint(painted, dir);
  checkPaint(dir, join(root, "player/streets"));
  renameSync(dir, out);
  console.log(`painted ${out}`);
}
