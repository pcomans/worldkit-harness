// Where a place's survey hit the ground round its buildings and on steep ground: the point
// cloud's ground points (class 2), which the bare-earth terrain was drawn
// between (docs/GRADING.md, The survey beside a building; docs/MAPPED_WALLS.md, A wall the map lacks).
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileDigest } from "./file-inventory.mjs";
import { AT_BUILDINGS, wallDistance } from "./ground-at-buildings.mjs";
import { eptDatumOf, eptNodeBounds, findSources, planTransform, readEpt, readEptBinary, readLas } from "./point-cloud.mjs";
import { placeSources } from "./place.mjs";
import { createProjection } from "./projection.mjs";
import { checkSurveyNodes } from "./shared-cache.mjs";
import { STEEP_M } from "./unmapped-walls.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";
import { workerPool } from "./worker-pool.mjs";

const GROUND = 2;
// An EPT's levels each add points between the last one's. Read until they lie this near: enough to tell a deck from the ground.
const SPACING_M = 0.6;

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

/** The point cloud a place declares: { folder }, or { reason } why it has none to read. */
export function declaredCloud(placePath) {
  const file = join(dirname(placePath), "sources.json");
  if (!existsSync(file)) return { reason: "no declared point cloud" };
  const { sources } = placeSources(placePath, "the survey's point cloud");
  if (!Object.hasOwn(sources, "point_cloud")) return { reason: "no declared point cloud" };
  const folder = sources.point_cloud?.folder;
  if (typeof folder !== "string" || !folder.trim()) throw Error(`${file}: missing point_cloud.folder`);
  if (localMeasurements(placePath, sources.point_cloud)) return { reason: "local measurement files only, no fetched survey" };
  return { folder: resolve(dirname(placePath), folder) };
}

/** A thread's own reader of the cloud (tile-worker.mjs readGround). */
export function openCloud({ path, datum, origin, footprints, steep }) {
  const ept = readEpt(path), squares = new Set(Array.from({ length: steep.length / 2 }, (_, k) => `${steep[2 * k]},${steep[2 * k + 1]}`));
  const toWall = wallDistance(footprints, AT_BUILDINGS.from_m);
  return { ept, asked: (x, y) => squares.has(`${Math.floor(x / STEEP_M)},${Math.floor(y / STEEP_M)}`) || toWall(x, y) !== Infinity,
    toPlan: planTransform(ept.srs.wkt, datum, createProjection(origin), { min: ept.bounds.slice(0, 2), max: ept.bounds.slice(3, 5) }, path).toPlan };
}

/** One node's ground hits where they are asked for: { hits: [x, y, z, ...], sha }. */
export async function nodeHits({ ept, asked, toPlan }, path) {
  const hits = [], at = [0, 0];
  const visit = (p) => {
    if (p.cls !== GROUND || p.withheld) return;
    toPlan(p.x, p.y, at);
    if (asked(at[0], at[1])) hits.push(at[0], at[1], p.z);
  };
  if (path.endsWith(".bin")) readEptBinary(path, ept, visit); else await readLas(path, () => visit);
  return { hits: Float32Array.from(hits), sha: fileDigest(path) };
}

/** The ground hits round some buildings (footprints: multipolygons, plan metres) and on steep ground (steep: unmapped-walls.mjs steepSquares()), [x, y, z, ...] in `hits`, or the `reason` there are none. */
export async function groundHits({ placePath, downloadId, origin, footprints, steep = [] }) {
  const { folder, reason } = declaredCloud(placePath);
  if (reason) return { reason };
  const { ept: source } = findSources(folder);
  if (!source) return { reason: "the point cloud is no EPT" };
  const cloud = { path: source.path, datum: eptDatumOf(placePath, folder).horizontal, origin, footprints, steep };
  const { ept, toPlan } = openCloud({ ...cloud, footprints: [], steep: [] });
  const [west, south, east] = ept.bounds, [a, b] = [toPlan(west, south, []), toPlan(east, south, [])], side = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const index = new BoxIndex(), far = AT_BUILDINGS.from_m;
  for (const area of footprints) { const [w, s, e, n] = boxOf(area.flat(2)); index.add([w - far, s - far, e + far, n + far], area); }
  for (let k = 0; k < steep.length; k += 2) index.add([steep[k], steep[k + 1], steep[k] + 1, steep[k + 1] + 1].map((v) => v * STEEP_M), null);
  const nodes = source.nodes.filter(({ key }) => {
    const depth = Number(key.split("-")[0]);
    if (depth > 0 && side / ept.span / 2 ** (depth - 1) <= SPACING_M) return false;
    const { min, max } = eptNodeBounds(ept, key);
    return index.near(boxOf([[min[0], min[1]], [max[0], min[1]], [min[0], max[1]], [max[0], max[1]]].map(([x, y]) => toPlan(x, y, [])))).length > 0;
  });
  if (footprints.length && !nodes.length) throw Error(`${source.path}: no part of the point cloud covers the place's buildings`);
  await using workers = workerPool();
  using shared = workers.share("point cloud", cloud);
  const parts = [], read = {};
  await workers.inOrder(nodes.length, (k) => ({ name: nodes[k].path, task: "readGround", data: { cloud: shared, path: nodes[k].path } }), (k, { hits, sha }) => { parts.push(hits); read[nodes[k].key] = sha; });
  if (downloadId && nodes.length) checkSurveyNodes(placePath, read, downloadId);
  const hits = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let from = 0;
  for (const part of parts) { hits.set(part, from); from += part.length; }
  return { hits };
}
