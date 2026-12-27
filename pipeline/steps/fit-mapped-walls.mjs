import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempDisposableSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { placeSources } from "../lib/place.mjs";
import { eptDatumOf } from "../lib/point-cloud.mjs";
import { checkSurveyNodes, publishSolution, restoreSolution } from "../lib/shared-cache.mjs";
import { digest } from "../lib/file-inventory.mjs";
import { limitWalls, useWalls } from "../lib/saved-walls.mjs";
import { scratchFolder } from "../lib/scratch.mjs";
import { solveFile, solverVersion } from "../lib/solve-cache.mjs";
import { workerCount } from "../lib/worker-pool.mjs";
import { isSurfaceWall } from "../walls/transfer/survey-plan.mjs";
import { capture } from "../walls/transfer/scene.mjs";

// Local LAS tiles and EPTs used for height measurements can have a datum
// record alone. A fetch records its extent, node count and other evidence.
// Any part of that receipt, even just the manifest, requires the full checks.
// Filed measurements remain usable after a local cloud has been archived.
function localMeasurements(placePath, cloud) {
  if (!cloud.datum || Object.keys(cloud).some(k => k !== "folder" && k !== "datum") ||
      Object.keys(cloud.datum).some(k => k !== "horizontal" && k !== "vertical")) return false;
  const folder = resolve(dirname(placePath), cloud.folder);
  if (existsSync(join(folder, "nodes.json"))) return false;
  eptDatumOf(placePath, folder);
  return true;
}

// The fit needs the ground survey even though its wall heights come from
// map semantics and the raster. Unknown or missing data inside a declared
// point cloud is an error, never permission to use different geometry.
export function wallSurvey({ placePath, mapFeatures }, graded) {
  if (!graded) return { reason: "ungraded build" };
  if (!mapFeatures.some(isSurfaceWall))
    return { reason: "no mapped walls" };
  const file = join(dirname(placePath), "sources.json");
  if (!existsSync(file)) return { reason: "no declared point cloud" };
  const { sources } = placeSources(placePath, "the wall survey");
  if (!Object.hasOwn(sources, "point_cloud")) return { reason: "no declared point cloud" };
  const folder = sources.point_cloud?.folder;
  if (typeof folder !== "string" || !folder.trim()) throw Error(`${file}: missing point_cloud.folder for mapped walls`);
  if (localMeasurements(placePath, sources.point_cloud))
    return { reason: "local measurement files only, no fetched wall survey" };
  return { place: resolve(placePath) };
}

function runFit(place, work, site) {
  const script = resolve(import.meta.dirname, "../walls/regular.py");
  const code = solverVersion("walls");
  // A block fits the walls near the cells it holds, no others.
  const cells = site.option("block") == null ? [] : [site.gridCells.map((cell) => cell.id).join(",")];
  const expected = execFileSync("python3", ["-IB", script, "--plan", place, work, code, ...cells], {encoding:"utf8", stdio: ["ignore", "pipe", "inherit"]}).trim().split("\n").at(-1);
  const address = digest(JSON.stringify([expected,site.downloadId]));
  const file = solveFile(site.place, "walls", address);
  using transaction = mkdtempDisposableSync(join(dirname(file), ".walls-"));
  const incoming = join(transaction.path, "incoming");
  const remoteHit = !useWalls(file) && site.downloadId && restoreSolution("walls", address, incoming);
  const cache = remoteHit ? incoming : file;
  try {
    execFileSync("python3", ["-IBu", script, place, work, cache, code], {
      stdio: "inherit",
      env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "3", WK_BUILD_WORKERS: String(workerCount()) },
    });
  } catch (cause) {
    throw Error(`Wall survey or fit failed for ${place}. See the error above and pipeline/walls/requirements.txt.`, { cause });
  }
  const { survey, key, reused } = JSON.parse(readFileSync(join(work, "fit.json")));
  if (survey.ways) {
    if (key !== expected || (remoteHit && !reused)) throw Error("Wall cache inputs changed during build");
    if (site.downloadId) checkSurveyNodes(place, JSON.parse(readFileSync(join(work,"nodes.json"))), site.downloadId);
    if (!reused) {
      copyFileSync(join(work, "solution.zip"), incoming);
      renameSync(incoming, file);
    } else if (remoteHit) renameSync(incoming, file);
    if (site.downloadId && !remoteHit) publishSolution("walls", address, file);
    useWalls(file);
    limitWalls(dirname(file));
  }
  if (survey.ways) console.log(`${reused ? "Reused" : "Saved"} walls solution ${key.slice(0, 12)}`);
  return survey;
}

/** Solve connected structures in the survey frame, before any tile cuts.
 * Only verified survey data and predictions can be reused from the
 * shared cache. Code, scene capture, placement and checks belong to this build. */
export function fitMappedWalls({ site }) {
  rmSync(join(site.out, "walls.json"), { force: true });
  const { reason, place } = wallSurvey(site, site.gradeTolerance != null);
  if (reason) {
    console.log(`Wall fit inapplicable (${reason}). Standard map barriers remain.`);
    return null;
  }
  const workspace = scratchFolder("walls");
  const root = workspace.path;
  try {
    const scene = join(root, "scene");
    const recorder = capture(scene);
    recorder.begin(place);
    const survey = runFit(place, root, site);
    console.log(survey.ways
      ? `Wall fit from map and survey: ${survey.ways} ways in ${survey.structures} connected structures`
      : "Wall fit found no mapped walls here.");
    return {
      root, scene, recorder, survey, partition: new Map(), ids: new WeakMap(),
      [Symbol.dispose]() { workspace.remove(); },
    };
  } catch (error) {
    workspace.remove();
    throw error;
  }
}
