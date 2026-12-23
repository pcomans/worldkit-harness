// Two checks on a triangle mesh meant as closed solids (a building file's
// massing, building-massing.mjs; later any generated solid). Neither alone
// catches every fault, so both run (docs/BUILDINGS.md, The two checks):
//
//   CLOSED: no degenerate triangle; every edge shared by exactly two
//   triangles, run one way by one and the other way by the other; each
//   shell's volume positive (faces outward). Misses faces drawn twice facing each
//   other where two closed solids touch.
//   NO COPLANAR OVERLAP: no two triangles in one plane overlap with area,
//   facing the same way or each other. Misses a missing wall and a hidden
//   face left in where nothing else lies in its plane.
//
// A mesh is { positions: [[x, y, z], ...], triangles: [[a, b, c], ...] },
// metres; vertices are taken as one where their positions are equal.

import { VERTEX_LIMIT, edgeEnds, edgeKey, edgeUse } from "./ground-check.mjs";
import { clipToConvex, signedRingArea } from "./geometry.mjs";
import { round3 } from "./util.mjs";

// A triangle under this area is degenerate: refused, never dropped.
export const DEGENERATE_M2 = 1e-9;
// Two triangles overlap when their common area in one plane exceeds this;
// they are in one plane when their normals agree to PLANE_NORMAL and their
// offsets to PLANE_OFFSET_M.
export const OVERLAP_M2 = 1e-6;
export const PLANE_NORMAL = 1e-6;
export const PLANE_OFFSET_M = 1e-6;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (p) => p.map(round3).join(", ");

// Twice the triangle's area as a vector along its normal.
const normalOf = (mesh, [a, b, c]) => cross(sub(mesh.positions[b], mesh.positions[a]), sub(mesh.positions[c], mesh.positions[a]));
export const triangleArea = (mesh, triangle) => Math.hypot(...normalOf(mesh, triangle)) / 2;

// The mesh's signed volume (positive for closed solids facing outward).
export function signedVolume(mesh) {
  return mesh.triangles.reduce((sum, [a, b, c]) => sum + dot(mesh.positions[a], cross(mesh.positions[b], mesh.positions[c])), 0) / 6;
}

/**
 * The edges of the mesh that break CLOSED: each { from, to (positions),
 * triangles (the indices of those running it), why }.
 */
// The triangles' corners as welded vertex numbers (one per position).
function weld(mesh) {
  const ids = new Map();
  const id = (k) => {
    const key = mesh.positions[k].join(",");
    if (!ids.has(key)) {
      if (ids.size + 1 > VERTEX_LIMIT) throw new Error(`solid check: over ${VERTEX_LIMIT} vertices, more than one check can hold; refused, not checked`);
      ids.set(key, ids.size);
    }
    return ids.get(key);
  };
  return mesh.triangles.map((t) => t.map(id));
}

/**
 * The mesh's shells: the sets of triangles joined by shared edges (welded
 * by position), each as its triangles' indices, in the order of their
 * first triangle.
 */
export function shells(mesh) {
  const welded = weld(mesh);
  const parent = welded.map((t, k) => k);
  const find = (k) => {
    while (parent[k] !== k) k = parent[k] = parent[parent[k]];
    return k;
  };
  const first = new Map();
  welded.forEach(([a, b, c], k) => {
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const key = edgeKey(p, q);
      if (!first.has(key)) first.set(key, k);
      else {
        const [x, y] = [find(first.get(key)), find(k)];
        if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
      }
    }
  });
  const groups = new Map();
  welded.forEach((t, k) => {
    const root = find(k);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(k);
  });
  return [...groups.values()];
}

export function openEdges(mesh) {
  const welded = weld(mesh);
  const use = edgeUse({ onLimit: (size) => { throw new Error(`solid check: ${size} edges, over what one check can hold; refused, not checked`); } });
  for (const [a, b, c] of welded) for (const [p, q] of [[a, b], [b, c], [c, a]]) use.add(p, q);
  const position = [];
  mesh.triangles.forEach((t, k) => t.forEach((v, j) => (position[welded[k][j]] = mesh.positions[v])));
  const bad = new Map();
  for (const [key, count] of use.count) {
    if (count !== 2) bad.set(key, `an edge of ${count} triangle${count === 1 ? "" : "s"}`);
    else if (use.turns.get(key) !== 0) bad.set(key, "an edge run the same way by both its triangles");
  }
  const triangles = new Map([...bad.keys()].map((key) => [key, []]));
  welded.forEach(([a, b, c], k) => {
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      triangles.get(edgeKey(p, q))?.push(k);
    }
  });
  return [...bad].map(([key, why]) => {
    const [p, q] = edgeEnds(key);
    return { from: position[p], to: position[q], triangles: triangles.get(key), why };
  });
}

// CLOSED: what is wrong, as sentences naming where; empty when closed.
export function closedSolidFaults(mesh, { listed = 3 } = {}) {
  const faults = [];
  mesh.triangles.forEach((t, k) => {
    const size = triangleArea(mesh, t);
    if (!(size >= DEGENERATE_M2) && faults.length < listed) faults.push(`triangle ${k} is degenerate (area ${round3(size)} m²) at ${at(mesh.positions[t[0]])}`);
  });
  const edges = openEdges(mesh);
  for (const edge of edges.slice(0, listed)) faults.push(`${edge.why} from ${at(edge.from)} to ${at(edge.to)} (triangles ${edge.triangles.join(", ")})`);
  if (edges.length > listed) faults.push(`and ${edges.length - listed} more edges not shared by exactly two triangles running them both ways`);
  // Each shell faces outward: a whole mesh's volume can be positive with
  // one shell inside out.
  const parts = shells(mesh);
  for (const [n, list] of parts.entries()) {
    const volume = signedVolume({ positions: mesh.positions, triangles: list.map((k) => mesh.triangles[k]) });
    if (!(volume > 0) && faults.length < listed + 3) faults.push(`inside out: shell ${n + 1} of ${parts.length} (its first triangle ${list[0]}, at ${at(mesh.positions[mesh.triangles[list[0]][0]])}): its volume is ${round3(volume)} m³`);
  }
  return faults;
}

/**
 * NO COPLANAR OVERLAP: the pairs of triangles that lie in one plane and
 * overlap with area: { a, b (triangle indices), area_m2, facing: "same" or
 * "opposite" }. Degenerate triangles are left to CLOSED. With a source per
 * triangle, only report contacts between different volumes.
 */
export function coplanarOverlaps(mesh, sources = null) {
  if (sources && sources.length !== mesh.triangles.length) throw Error("expected one source per triangle");
  const planes = new Map();
  mesh.triangles.forEach((t, k) => {
    const n = normalOf(mesh, t);
    const length = Math.hypot(...n);
    if (!(length / 2 >= DEGENERATE_M2)) return;
    let unit = n.map((v) => v / length);
    const lead = unit.findIndex((v) => Math.abs(v) > PLANE_NORMAL);
    const sign = unit[lead] < 0 ? -1 : 1;
    unit = unit.map((v) => v * sign);
    const offset = dot(unit, mesh.positions[t[0]]);
    const axis = [0, 1, 2].reduce((best, i) => (Math.abs(unit[i]) > Math.abs(unit[best]) ? i : best), 0);
    const [i, j] = [0, 1, 2].filter((x) => x !== axis);
    let flat = t.map((v) => [mesh.positions[v][i], mesh.positions[v][j]]);
    if (signedRingArea(flat) < 0) flat = flat.reverse();
    const item = { k, unit, sign, offset, flat, scale: Math.abs(unit[axis]), box: [Math.min(...flat.map((p) => p[0])), Math.min(...flat.map((p) => p[1])), Math.max(...flat.map((p) => p[0])), Math.max(...flat.map((p) => p[1]))] };
    const key = `${unit.map((v) => Math.round(v / PLANE_NORMAL)).join(",")}`;
    if (!planes.has(key)) planes.set(key, []);
    planes.get(key).push(item);
  });
  const found = [];
  for (const list of planes.values()) {
    list.sort((p, q) => p.offset - q.offset || p.k - q.k);
    for (let x = 0; x < list.length; x += 1) {
      for (let y = x + 1; y < list.length && list[y].offset - list[x].offset <= PLANE_OFFSET_M; y += 1) {
        const [p, q] = [list[x], list[y]];
        if (sources && sources[p.k] === sources[q.k]) continue;
        if (p.box[2] <= q.box[0] || q.box[2] <= p.box[0] || p.box[3] <= q.box[1] || q.box[3] <= p.box[1]) continue;
        const common = clipToConvex(p.flat, q.flat);
        const size = common.length < 3 ? 0 : Math.abs(signedRingArea(common)) / p.scale;
        if (size > OVERLAP_M2) found.push({ a: Math.min(p.k, q.k), b: Math.max(p.k, q.k), area_m2: size, facing: p.sign === q.sign ? "same" : "opposite" });
      }
    }
  }
  return found.sort((p, q) => p.a - q.a || p.b - q.b);
}

// NO COPLANAR OVERLAP: what is wrong, as sentences; empty when none.
export function coplanarOverlapFaults(mesh) {
  const pairs = coplanarOverlaps(mesh);
  if (pairs.length === 0) return [];
  const total = pairs.reduce((sum, p) => sum + p.area_m2, 0);
  const [first] = pairs;
  return [`${pairs.length} pairs of triangles overlap in one plane (${round3(total)} m² in all): the first, triangles ${first.a} and ${first.b} (${first.facing === "same" ? "facing the same way" : "facing each other"}), at ${at(mesh.positions[mesh.triangles[first.a][0]])}`];
}
