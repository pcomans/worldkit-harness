// How far two drawings of one tile lie apart. Two builds of the same ground
// add up the same numbers in another order: a last digit differs, and with it
// which points a simplified surface keeps.

import { readTile } from "./glb-read.mjs";
import { tileSizeM } from "./quad-grid.mjs";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const middle = (t) => [0, 1, 2].map((c) => (t[0][c] + t[1][c] + t[2][c]) / 3);

function toSegment(p, a, b) {
  const d = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
  return Math.hypot(...sub(p, a.map((v, c) => v + t * d[c])));
}
function toTriangle(p, [a, b, c]) {
  const [u, v, w] = [sub(b, a), sub(c, a), sub(p, a)];
  const [uu, uv, vv, wu, wv] = [dot(u, u), dot(u, v), dot(v, v), dot(w, u), dot(w, v)];
  const size = uu * vv - uv * uv, s = (vv * wu - uv * wv) / size, t = (uu * wv - uv * wu) / size;
  if (size > 0 && s >= 0 && t >= 0 && s + t <= 1) return Math.hypot(...sub(w, u.map((e, k) => s * e + t * v[k])));
  return Math.min(toSegment(p, a, b), toSegment(p, b, c), toSegment(p, c, a));
}

// What a tile draws, as triangles by thing: its mesh, material, the map's feature and its colour.
function things(tile, glb) {
  const read = readTile(glb, tile), out = new Map();
  for (const mesh of read.meshes()) for (const { material, p, indices, feature_ids, colors } of mesh.primitives) {
    const at = (i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
    for (let k = 0; k < indices.length; k += 3) {
      const [a, b, c] = [indices[k], indices[k + 1], indices[k + 2]];
      const key = `${mesh.kind} ${material.name} ${feature_ids ? read.features[feature_ids[a]].key : ""} ${colors ? colors.slice(4 * a, 4 * a + 4) : ""}`;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push([at(a), at(b), at(c)]);
    }
  }
  const { objects = [], lights } = read.json.asset.extras ?? {};
  return { drawn: out, objects, beside: JSON.stringify([lights, read.water_mask && [...read.water_mask]]) };
}

// Where each street object stands (tile frame, metres), by all it is but its height.
function standing({ L, y }, objects) {
  const { W, H } = tileSizeM(L, y);
  return new Map(objects.map(({ at: [u, height, v], ...o }) => [JSON.stringify([u, v, o]), [u * W, height, v * H]]));
}

const FAR = { ground: Infinity, decks: Infinity };

/**
 * The farthest any corner or middle of a triangle in one drawing of a tile
 * ({ L, x, y }) lies from the same thing in the other, metres: { ground (with
 * the buildings and street objects that stand on it), decks }.
 * Infinity where one draws a thing the other does not, or its lights or water
 * mask differ.
 * Normals and collision shapes are not compared. Ground, and how high the
 * street objects stand on it, are measured only at the points (tile frame,
 * metres) that `ground` takes.
 */
export function tileApart(tile, one, other, ground = () => true) {
  const [a, b] = [things(tile, one), things(tile, other)];
  if (a.beside !== b.beside || a.drawn.size !== b.drawn.size || [...a.drawn.keys()].some((key) => !b.drawn.has(key))) return FAR;
  const [here, there] = [a, b].map(({ objects }) => standing(tile, objects));
  if (here.size !== there.size || [...here.keys()].some((key) => !there.has(key))) return FAR;
  const apart = { decks: 0, ground: Math.max(0, ...[...here].filter(([, at]) => ground(at)).map(([key, at]) => Math.abs(at[1] - there.get(key)[1]))) };
  for (const [key, triangles] of a.drawn) for (const [from, to] of [[triangles, b.drawn.get(key)], [b.drawn.get(key), triangles]]) {
    const same = new Set(to.map(String)), kind = key.startsWith("decks ") ? "decks" : "ground", taken = key.startsWith("ground ") ? ground : () => true;
    for (const t of from) {
      if (same.has(String(t))) continue;
      for (const p of [...t, middle(t)].filter(taken)) {
        let near = Infinity;
        for (const u of to) if ((near = Math.min(near, toTriangle(p, u))) <= apart[kind]) break;
        apart[kind] = Math.max(apart[kind], near);
      }
    }
  }
  return apart;
}
