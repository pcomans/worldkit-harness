import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { MATERIALS } from "../lib/tile-meshes.mjs";
import { extract, planNoWalls } from "../walls/transfer/tiles.mjs";

/** Reconcile the whole fit with actual roads, decks, roofs and openings.
 * Only now can the solver know which side of a deck to seat a wall on.
 * Both inputs live in this build's private directory. */
export async function placeMappedWalls({ workers, fit, site, layers, plans, walls, writer }) {
  if (!fit) return null;
  const { scene, root, recorder } = fit;
  recorder.finish({
    origin: site.place.origin, clip: site.builtLand, barrierLines: walls.barrierLines,
    ...(site.builtLand !== site.wholeLand && { placeClip: site.wholeLand }),
    tubeOpenings: plans.tubeOpenings.map(o => o.polygon),
    behindDoors: site.garages.map((r) => r.behind),
    openings: layers.openings, materials: MATERIALS,
  }, { tiles: writer.worldTiles, metadata: null });
  const stock = join(root, "stock"), dir = join(root, "placement");
  if (!fit.survey.ways) planNoWalls(scene, dir);
  else {
    await extract(scene, stock, workers);
    const script = resolve(import.meta.dirname, "../walls/transfer/apply.py");
    execFileSync("python3", ["-IBu", script, join(root, "fitted"), scene, stock, dir, "--osm", site.place.osm], {
      stdio: "inherit",
      env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "3", UNLOCK_STUDY: "yes" },
    });
  }
  const read = file => JSON.parse(readFileSync(join(dir, file)));
  return { dir, coverage: read("coverage.json"), runs: read("purposes.json"), surface: read("surface.json") };
}
