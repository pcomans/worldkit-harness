// Mapped rock in a tile's ground (docs/GRADING.md, Mapped rock): the mesh is
// split where the measured rock leaves it, and moved onto it.
//
// Whether an edge on a tile's side is split, where, and how high its new corner
// lies depend on the edge and the place alone, never on the triangles beside it:
// the two tiles that share it do the same to it, and nothing opens between them.
// An edge on a tile's side is split as finely at every level, for the same
// reason: a tile of another level may lie on its other side.

import { invariant } from "./util.mjs";

/** How far the mesh may lie off the measured rock, and the shortest edge a split leaves, by level (T0, T1, T2). */
export const ROCK_LEVELS = Object.freeze([
  Object.freeze({ off_m: 0.08, edge_m: 0.25 }),
  Object.freeze({ off_m: 0.12, edge_m: 0.5 }),
  Object.freeze({ off_m: 0.3, edge_m: 1 }),
]);
// Along an edge and inside a triangle, the rock is read this often.
const READ_M = 0.2;
// A triangle thinner than this is not cut: its parts might turn over when their new corners are rounded to the millimetre,
// which thins a part by up to 1.42 mm. Halved edges leave a part a quarter as thin or more, and edges
// cut near their ends (END_SHARE of their length or more) END_SHARE² as thin or more.
const THIN_MM = 12, END_SHARE = 0.15, THIN_AT_ENDS_MM = 64;

/** Not the sea, nor the upright strip from the shore's edge down to it (slice.mjs withSeaOutside). */
const isGround = (t) => !["skirt", "sea", "sea:outside"].includes(t.key);

const edgeOf = (a, b) => (a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a);

/**
 * Splits and moves the rock of one tile's ground, in place. mesh: { vertices:
 * [{ point: [x, y] whole plan mm, height }], triangles: [{ key, corners }],
 * bounds: the tile's rectangle, mm }; rock: mapped-rock.mjs (weight, height, rocky);
 * keepOff: the least mm a corner may lie off each side (tiles3d-write.mjs
 * keepOffMm). Trodden earth inside the outline gets the key "earth".
 */
export function meshRock(mesh, rock, { level, keepOff }) {
  const { vertices } = mesh, [w, s, e, n] = mesh.bounds, own = ROCK_LEVELS[level];
  if (!rock.near(mesh.bounds)) return;
  // The height each corner has on the mesh as it was: what the rock is eased from.
  const base = vertices.map((v) => v.height), weights = [];
  const weightOf = (v) => (weights[v] ??= rock.weight(...vertices[v].point));
  const settle = (v) => {
    const share = weightOf(v);
    if (share > 0) vertices[v].height = Math.round(((1 - share) * base[v] + share * rock.height(...vertices[v].point, base[v])) * 1000) / 1000;
  };
  const cornersOf = (triangles) => new Set(triangles.flatMap((t) => t.corners));
  const shore = cornersOf(mesh.triangles.filter((t) => !isGround(t)));
  for (const v of cornersOf(mesh.triangles.filter(isGround))) if (!shore.has(v)) settle(v);

  const onSide = ([ax, ay], [bx, by]) => (ax === bx && (ax === w || ax === e)) || (ay === by && (ay === s || ay === n));
  const clear = ([x, y]) => (x === w || x - w >= keepOff[0]) && (y === s || y - s >= keepOff[1]) && (x === e || e - x >= keepOff[2]) && (y === n || n - y >= keepOff[3]);
  // How far the rock lies off a point of the mesh as it is now.
  const offAt = (x, y, height, was) => {
    const share = rock.weight(x, y);
    return share > 0 ? Math.abs((1 - share) * was + share * rock.height(x, y, was) - height) : 0;
  };
  const between = (corners, shares) => {
    let [x, y, height, was] = [0, 0, 0, 0];
    corners.forEach((v, k) => { x += shares[k] * vertices[v].point[0]; y += shares[k] * vertices[v].point[1]; height += shares[k] * vertices[v].height; was += shares[k] * base[v]; });
    return offAt(x, y, height, was);
  };
  const lengthOf = (a, b) => Math.hypot(vertices[a].point[0] - vertices[b].point[0], vertices[a].point[1] - vertices[b].point[1]) / 1000;
  // In one order whichever tile asks, so that the sums round alike.
  const inOrder = (a, b) => {
    const [p, q] = [vertices[a].point, vertices[b].point];
    return p[0] < q[0] || (p[0] === q[0] && p[1] < q[1]) ? [a, b] : [b, a];
  };
  const leaves = (a, b) => {
    const { off_m, edge_m } = onSide(vertices[a].point, vertices[b].point) ? ROCK_LEVELS[0] : own;
    const length = lengthOf(a, b);
    if (length < 2 * edge_m) return false;
    const steps = Math.ceil(length / READ_M);
    for (let k = 1; k < steps; k += 1) if (between([a, b], [1 - k / steps, k / steps]) > off_m) return true;
    return false;
  };

  /** Splits every triangle at the corners `at` gives its edges (edge → a new vertex). */
  const split = (triangles, at) => triangles.flatMap((t) => {
    let [a, b, c] = t.corners;
    let cut = [at.get(edgeOf(a, b)), at.get(edgeOf(b, c)), at.get(edgeOf(c, a))];
    const count = cut.filter((v) => v !== undefined).length;
    if (count === 0) return [t];
    // Turned so that the first edge is cut, and with two the third is not.
    while (cut[0] === undefined || (count === 2 && cut[2] !== undefined)) [a, b, c, cut] = [b, c, a, [cut[1], cut[2], cut[0]]];
    const [ab, bc, ca] = cut;
    const parts = count === 3 ? [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]
      : count === 1 ? [[a, ab, c], [ab, b, c]]
        : lengthOf(ab, c) < lengthOf(a, bc) ? [[ab, b, bc], [ab, bc, c], [a, ab, c]] : [[ab, b, bc], [a, ab, bc], [a, bc, c]];
    return parts.map((corners) => ({ ...t, corners }));
  });
  /** Every edge, with the vertices beside it. The shore's is never cut, and its corners never move: the strip and the sea have them too. */
  const edgesOf = (triangles) => {
    const edges = new Map();
    for (const t of triangles) t.corners.forEach((a, k) => {
      const [b, c] = [t.corners[(k + 1) % 3], t.corners[(k + 2) % 3]], id = edgeOf(a, b);
      if (!edges.has(id)) edges.set(id, { ends: inOrder(a, b), beside: [], shore: false, mixed: false });
      const edge = edges.get(id);
      edge.beside.push(c);
      edge.shore ||= !isGround(t);
      edge.mixed ||= rock.isMixed(t.key);
    });
    return edges;
  };
  const newCorner = ({ ends: [a, b], beside, shore }, share, thin_mm) => {
    if (shore) return null;
    const [p, q] = [vertices[a].point, vertices[b].point], side = onSide(p, q);
    const point = [Math.round(p[0] + (q[0] - p[0]) * share), Math.round(p[1] + (q[1] - p[1]) * share)];
    if (!side) {
      if (!clear(point)) return null;
      for (const c of beside) {
        const r = vertices[c].point, longest = 1000 * Math.max(lengthOf(a, b), lengthOf(b, c), lengthOf(c, a));
        if (Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / longest < thin_mm) return null;
      }
    }
    vertices.push({ point, height: base[a] + (base[b] - base[a]) * share });
    base.push(vertices.at(-1).height);
    settle(vertices.length - 1);
    return vertices.length - 1;
  };

  let triangles = mesh.triangles;
  const seen = new Map(); // edge → whether the rock leaves it (its ends never move again)
  const asked = new Set(); // triangles whose inside was read and lies on the rock
  for (let round = 0; ; round += 1) {
    invariant(round < 24, `the rock of the tile at ${mesh.bounds.join(", ")} was still being split after 24 rounds`);
    const edges = edgesOf(triangles), at = new Map();
    const cut = (id) => {
      const v = newCorner(edges.get(id), 0.5, THIN_MM);
      if (v !== null) at.set(id, v);
      return v !== null;
    };
    for (const [id, { ends }] of edges) {
      if (!seen.has(id)) seen.set(id, leaves(...ends));
      if (seen.get(id) && !cut(id)) seen.set(id, false);
    }
    // A knob inside a triangle that none of its edges meets: the longest edge that is the tile's own.
    for (const t of triangles) {
      if (!isGround(t) || asked.has(t)) continue;
      const ids = t.corners.map((a, k) => edgeOf(a, t.corners[(k + 1) % 3]));
      if (ids.some((id) => at.has(id))) continue;
      const lengths = t.corners.map((a, k) => lengthOf(a, t.corners[(k + 1) % 3]));
      const steps = Math.ceil(Math.max(...lengths) / READ_M / 2);
      let off = false;
      if (Math.max(...lengths) >= 2 * own.edge_m) for (let i = 1; i < steps && !off; i += 1) for (let j = 1; i + j < steps && !off; j += 1) off = between(t.corners, [i / steps, j / steps, 1 - (i + j) / steps]) > own.off_m;
      const order = [0, 1, 2].filter((k) => lengths[k] >= 2 * own.edge_m && !onSide(...edges.get(ids[k]).ends.map((v) => vertices[v].point))).sort((i, j) => lengths[j] - lengths[i]);
      if (!off || !order.some((k) => cut(ids[k]))) asked.add(t);
    }
    if (at.size === 0) break;
    triangles = split(triangles, at);
  }

  // Rock and trodden earth, parted where the one turns into the other. The outline itself is shared with other ground: never cut.
  const rocky = [], rockyAt = (v) => (rocky[v] ??= rock.rocky(...vertices[v].point)), at = new Map();
  for (const [id, edge] of edgesOf(triangles)) {
    if (!edge.mixed) continue;
    const [a, b] = edge.ends, [p, q] = [rockyAt(a), rockyAt(b)];
    if (p > 0 === q > 0) continue;
    const share = Math.min(1 - END_SHARE, Math.max(END_SHARE, p / (p - q)));
    const point = [0, 1].map((k) => vertices[a].point[k] + (vertices[b].point[k] - vertices[a].point[k]) * share);
    if (rock.weight(...point) === 0 || lengthOf(a, b) < 0.1) continue;
    const v = newCorner(edge, share, THIN_AT_ENDS_MM);
    if (v !== null) { at.set(id, v); rocky[v] = 0; }
  }
  mesh.triangles = split(triangles, at).map((t) => (rock.isMixed(t.key) && t.corners.reduce((sum, v) => sum + rockyAt(v), 0) < 0 ? { ...t, key: "earth" } : t));
}
