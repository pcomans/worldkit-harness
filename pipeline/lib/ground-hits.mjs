// What a place's survey hit, read in the build. On mapped rock every echo (boxEchoes; docs/GRADING.md,
// Mapped rock). Round the buildings and on steep ground (groundHits), the point
// cloud's ground points (class 2), which the bare-earth terrain was drawn
// between (docs/GRADING.md, The survey beside a building; docs/MAPPED_WALLS.md, A wall the map lacks).
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileDigest } from "./file-inventory.mjs";
import { AT_BUILDINGS, wallDistance } from "./ground-at-buildings.mjs";
import { eptDatumOf, eptNodeBounds, findSources, planTransform, readEpt, readEptBinary, readLas } from "./point-cloud.mjs";
import { placeSources } from "./place.mjs";
import { createProjection } from "./projection.mjs";
import { NOISE_CLASSES } from "./roof-heights.mjs";
import { checkSurveyNodes } from "./shared-cache.mjs";
import { STEEP_M } from "./unmapped-walls.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";
import { workerPool } from "./worker-pool.mjs";

const GROUND = 2;
// Points off nothing that stands there: noise under and over the ground, and water, where it sent the laser back.
const NOTHING = new Set([7, 9, 18]);
// Read until an EPT's points lie this near: enough to tell a deck from the ground.
const SPACING_M = 0.6;
// What a slope is made of (smooth-faces.mjs), and where nothing came back (basin-water.mjs), shows only one level further.
const FINER_M = SPACING_M / 2;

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
export function openCloud({ path, datum, origin, footprints, steep, basins }) {
  const within = (list) => { const squares = new Set(Array.from({ length: list.length / 2 }, (_, k) => `${list[2 * k]},${list[2 * k + 1]}`)); return (x, y) => squares.has(`${Math.floor(x / STEEP_M)},${Math.floor(y / STEEP_M)}`); };
  const ept = readEpt(path), onSteep = within(steep), inBasin = basins.length ? within(basins) : null;
  const toWall = wallDistance(footprints, AT_BUILDINGS.from_m);
  return { ept, inBasin, asked: (x, y) => onSteep(x, y) || inBasin?.(x, y) || toWall(x, y) !== Infinity, askedFiner: onSteep,
    toPlan: planTransform(ept.srs.wkt, datum, createProjection(origin), { min: ept.bounds.slice(0, 2), max: ept.bounds.slice(3, 5) }, path).toPlan };
}

/** One node's ground hits where they are asked for, and in basins every return but water's (finer: it is of the level that adds hits on steep ground alone): { hits: [x, y, z, ...], returns: [x, y, ...], sha }. */
export async function nodeHits({ ept, asked, askedFiner, inBasin, toPlan }, path, finer) {
  const hits = [], returns = [], at = [0, 0];
  const visit = (p) => {
    // Where there is no basin only ground hits count, and most of a city's points are others.
    if (p.cls !== GROUND && !inBasin || NOTHING.has(p.cls) || p.withheld) return;
    toPlan(p.x, p.y, at);
    if (inBasin?.(at[0], at[1])) returns.push(at[0], at[1]);
    if (p.cls === GROUND && (finer ? askedFiner : asked)(at[0], at[1])) hits.push(at[0], at[1], p.z);
  };
  if (path.endsWith(".bin")) readEptBinary(path, ept, visit); else await readLas(path, () => visit);
  return { hits: Float32Array.from(hits), returns: Float32Array.from(returns), sha: fileDigest(path) };
}

/** Lists of hits as one. */
export function joined(parts) {
  const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let from = 0;
  for (const part of parts) { all.set(part, from); from += part.length; }
  return all;
}

/** A thread's own reader of the cloud over some boxes ([west, south, east, north, ...], plan metres), for tile-worker.mjs readEchoes. */
export function openBoxes({ path, datum, origin, boxes }) {
  const index = new BoxIndex();
  for (let k = 0; k < boxes.length; k += 4) index.add(boxes.slice(k, k + 4), k / 4);
  return { ...openCloud({ path, datum, origin, footprints: [], steep: [], basins: [] }), index };
}

/** One node's echoes in the boxes, noise and withheld points left out: { echoes: [box, x, y, z, kind, ...], sha } (kind: rock-grid.mjs). */
export async function nodeEchoes({ ept, index, toPlan }, path) {
  const echoes = [], at = [0, 0];
  const visit = (p) => {
    if (p.withheld || NOISE_CLASSES.includes(p.cls)) return;
    if (p.returns == null) throw Error(`${path}: its points do not say how many echoes their pulse gave (NumberOfReturns)`);
    toPlan(p.x, p.y, at);
    for (const box of index.near([at[0], at[1], at[0], at[1]])) echoes.push(box, at[0], at[1], p.z, (p.cls === GROUND ? 1 : 0) + (p.returns > 1 ? 2 : 0));
  };
  if (path.endsWith(".bin")) readEptBinary(path, ept, visit); else await readLas(path, () => visit);
  return { echoes: Float32Array.from(echoes), sha: fileDigest(path) };
}

/** Every echo in some boxes, plan metres: { echoes: each box's [x, y, z, kind, ...] (rock-grid.mjs) }, or the `reason` there are none. */
export async function boxEchoes({ placePath, downloadId, origin, boxes }) {
  const cloud = openSource({ placePath, origin });
  if (cloud.reason) return cloud;
  const index = new BoxIndex();
  for (const box of boxes) index.add(box, null);
  const lists = boxes.map(() => []);
  await readNodes({ ...cloud, placePath, downloadId, index, finest_m: 0, task: "readEchoes", data: { boxes: boxes.flat() } }, ({ echoes }) => {
    for (let k = 0; k < echoes.length; k += 5) lists[echoes[k]].push(echoes[k + 1], echoes[k + 2], echoes[k + 3], echoes[k + 4]);
  });
  return { echoes: lists };
}

// The place's EPT, or the reason it has none to read.
function openSource({ placePath, origin }) {
  const { folder, reason } = declaredCloud(placePath);
  if (reason) return { reason };
  const { ept: source } = findSources(folder);
  if (!source) return { reason: "the point cloud is no EPT" };
  return { source, cloud: { path: source.path, datum: eptDatumOf(placePath, folder).horizontal, origin } };
}

// Reads the nodes that meet the index's boxes on every core, in order: how many. An EPT's levels each add points between the last one's: read until they lie finest_m near.
// Once they lie SPACING_M near a level is `finer`: it is read only for the boxes that hold null.
async function readNodes({ source, cloud, placePath, downloadId, index, finest_m, task, data }, take) {
  const { ept, toPlan } = openCloud({ ...cloud, footprints: [], steep: [], basins: [] });
  const [west, south, east] = ept.bounds, [a, b] = [toPlan(west, south, []), toPlan(east, south, [])], side = Math.hypot(b[0] - a[0], b[1] - a[1]);
  // How near each other the points of the levels before a node's lie.
  const before = ({ key }) => { const depth = Number(key.split("-")[0]); return depth > 0 ? side / ept.span / 2 ** (depth - 1) : Infinity; };
  const isFiner = (node) => before(node) <= SPACING_M;
  const nodes = source.nodes.filter((node) => {
    if (before(node) <= finest_m) return false;
    const { min, max } = eptNodeBounds(ept, node.key);
    const near = index.near(boxOf([[min[0], min[1]], [max[0], min[1]], [min[0], max[1]], [max[0], max[1]]].map(([x, y]) => toPlan(x, y, []))));
    return isFiner(node) ? near.includes(null) : near.length > 0;
  });
  if (!nodes.length) return 0;
  await using workers = workerPool();
  using shared = workers.share("point cloud", { ...cloud, ...data });
  const read = {};
  await workers.inOrder(nodes.length, (k) => ({ name: nodes[k].path, task, data: { cloud: shared, path: nodes[k].path, finer: isFiner(nodes[k]) } }), (k, { sha, ...found }) => { take(found, isFiner(nodes[k])); read[nodes[k].key] = sha; });
  if (downloadId) checkSurveyNodes(placePath, read, downloadId);
  return nodes.length;
}

/** The ground hits round some buildings (footprints: multipolygons, plan metres) on steep ground (steep: unmapped-walls.mjs steepSquares()) and in basins (basins: basin-water.mjs basinSquares()), [x, y, z, ...] in `hits`, with whatever came back in those basins from anything but water, [x, y, ...] in `returns`, or the `reason` there are none. `fine`: the hits the next level adds on steep ground. */
export async function groundHits({ placePath, downloadId, origin, footprints, steep = [], basins = [] }) {
  const cloud = openSource({ placePath, origin });
  if (cloud.reason) return cloud;
  const index = new BoxIndex(), far = AT_BUILDINGS.from_m;
  for (const area of footprints) { const [w, s, e, n] = boxOf(area.flat(2)); index.add([w - far, s - far, e + far, n + far], area); }
  for (const squares of [steep, basins]) for (let k = 0; k < squares.length; k += 2) index.add([squares[k], squares[k + 1], squares[k] + 1, squares[k + 1] + 1].map((v) => v * STEEP_M), null);
  const parts = [], fine = [], back = [];
  const nodes = await readNodes({ ...cloud, placePath, downloadId, index, finest_m: FINER_M, task: "readGround", data: { footprints, steep, basins } },
    ({ hits, returns }, finer) => { (finer ? fine : parts).push(hits); back.push(returns); });
  if (footprints.length && !nodes) throw Error(`${cloud.source.path}: no part of the point cloud covers the place's buildings`);
  return { hits: joined(parts), fine: joined(fine), returns: joined(back) };
}
