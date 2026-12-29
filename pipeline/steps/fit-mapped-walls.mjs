import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempDisposableSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { declaredCloud } from "../lib/ground-hits.mjs";
import { writeCorrections } from "../lib/ground-at-buildings.mjs";
import { checkSurveyNodes, publishSolution, restoreSolution } from "../lib/shared-cache.mjs";
import { digest } from "../lib/file-inventory.mjs";
import { limitWalls, useWalls } from "../lib/saved-walls.mjs";
import { scratchFolder } from "../lib/scratch.mjs";
import { solveFile, solverVersion } from "../lib/solve-cache.mjs";
import { workerCount } from "../lib/worker-pool.mjs";
import { isSurfaceWall } from "../walls/transfer/survey-plan.mjs";
import { capture } from "../walls/transfer/scene.mjs";

// The fit needs the ground survey even though its wall heights come from
// map semantics and the raster. Unknown or missing data inside a declared
// point cloud is an error, never permission to use different geometry.
export function wallSurvey({ placePath, mapFeatures }, graded) {
  if (!graded) return { reason: "ungraded build" };
  if (!mapFeatures.some(isSurfaceWall))
    return { reason: "no mapped walls, and none the map lacks" };
  const { reason } = declaredCloud(placePath);
  if (reason) return { reason };
  return { place: resolve(placePath) };
}

function runFit(place, work, site) {
  const script = resolve(import.meta.dirname, "../walls/regular.py");
  const code = solverVersion("walls");
  // A block fits the walls near the cells it holds, no others.
  const cells = site.option("block") == null ? [] : [site.gridCells.map((cell) => cell.id).join(",")];
  writeFileSync(join(work, "unmapped.json"), JSON.stringify(Object.fromEntries(site.unmappedWalls.map((wall) => [wall.source_key, wall.line]))));
  writeCorrections(work, site.raster, site.surveyCorrected);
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
