// The drive check's routes and its reading of a build (docs/DRIVE-CHECK.md):
// from the map, the ways to follow (a bridge: a chain of deck ways joined
// end to end, with the roads and decks beyond each end); from the build's
// tiles, the drawn surfaces (its world tree, glb-read.mjs). Which deck ways count as
// drawn is read from the tiles too (a deck top under most of the way's
// line), never from the deck planner's lists.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { classify, structureWidth } from "./classify.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { limitsFor } from "./road-limits.mjs";
import { maxheightOf } from "./decks.mjs";
import { APPROACH_M, ROUTE_REACH_M, clearanceOver, judgeRoute, lineLength, pointAt, surfaceIndex } from "./drive-check.mjs";
import { readTile } from "./glb-read.mjs";
import { gridX, tileId, tileLonLat } from "./quad-grid.mjs";

/**
 * The drawn surfaces of a build's T0 tiles (the world tree, <out>/tiles;
 * docs/TILES3D_FORMAT.md version 6, read by glb-read.mjs) near the given
 * plan lines (within `reach` m; all of them without lines), as a
 * surfaceIndex, with the T0 buildings near them too (buildingsAt(p): the
 * boxes over plan point p, { base_m, top_m }: a passage's ceiling, or the
 * solid it runs into). Points are decoded by the tile's address to
 * longitude and latitude (quad-grid.mjs tileLonLat, the format's angles),
 * then planned with `projection` (the place's, required; no world.json is
 * read). Ground triangles carry their feature's key (skirts, vertical, are
 * walls to surfaceIndex); a deck solid is a connected piece of a tile's
 * deck mesh (its top and its underside); a building's box is each of its
 * convex pieces (its T0 collision): the piece's plan outline, its lowest
 * and highest point.
 */
export function readBuildSurfaces(out, { projection, near = null, reach = 60 } = {}) {
  if (typeof projection?.toPlan !== "function") throw new Error(`readBuildSurfaces: ${out}: read with the place's projection (its tiles are decoded by their address, then planned), none given`);
  const keep = near ? nearCells(near, reach) : null;
  const inside = (pts) => !keep || pts.some((q) => keep.has(`${Math.floor(q[0] / 8)},${Math.floor(-q[2] / 8)}`));
  const triangles = [];
  const boxes = [];
  for (const { x, y, path } of nearTiles(out)) {
    const tile = readTile(readFileSync(path), { L: 18, x, y });
    const id = tileId(18, x, y);
    const lonLat = tileLonLat(18, x, y);
    // Tile frame (metres from its north-west corner; x east, y up, z south) to the Earth, then to the build's world frame.
    const world = (p) => {
      const [east, north] = projection.toPlan(lonLat(p[0], p[2]));
      return [east, p[1], -north];
    };
    for (const m of tile.meshes()) {
      if (m.kind === "ground") {
        for (const prim of m.primitives) {
          if (!prim.feature_ids) throw new Error(`${id}: a ground primitive without feature ids`);
          for (let t = 0; t < prim.indices.length; t += 3) {
            const v = [0, 1, 2].map((k) => prim.indices[t + k]);
            const points = v.map((i) => world([prim.p[3 * i], prim.p[3 * i + 1], prim.p[3 * i + 2]]));
            if (inside(points)) triangles.push({ kind: "ground", key: tile.features[prim.feature_ids[v[0]]].key, points });
          }
        }
      } else if (m.kind === "decks") {
        // Connected pieces (by shared decoded points): each one solid.
        const tris = [];
        for (const prim of m.primitives) for (let t = 0; t < prim.indices.length; t += 3) tris.push([0, 1, 2].map((k) => world([prim.p[3 * prim.indices[t + k]], prim.p[3 * prim.indices[t + k] + 1], prim.p[3 * prim.indices[t + k] + 2]])));
        const parent = tris.map((_, i) => i);
        const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
        const at = new Map();
        tris.forEach((tri, i) => {
          for (const p of tri) {
            const k = p.join(",");
            if (at.has(k)) parent[find(i)] = find(at.get(k));
            else at.set(k, i);
          }
        });
        tris.forEach((points, i) => {
          if (inside(points)) triangles.push({ kind: "deck", tile: id, solid: `${id}:${find(i)}`, points });
        });
      }
    }
    for (const shape of tile.collision()) {
      if (shape.kind !== "buildings" || shape.shape !== "convex") continue;
      const pts = shape.points.map(world);
      if (!inside(pts)) continue;
      boxes.push({ rings: [hull2d(pts.map(([px, , pz]) => [px, -pz]))], base_m: Math.min(...pts.map((p) => p[1])), top_m: Math.max(...pts.map((p) => p[1])) });
    }
  }
  return Object.assign(surfaceIndex(triangles), { buildingsAt: boxIndex(boxes) });
}
// A build's T0 tiles, by their files.
function nearTiles(out) {
  const tiles = [];
  for (const root of ["w", "e"]) {
    const dir = join(out, "tiles", root, "t", "18");
    if (!existsSync(dir)) continue;
    for (const ix of readdirSync(dir)) for (const file of readdirSync(join(dir, ix))) {
      if (!/^\d+\.glb$/u.test(file) || !/^\d+$/u.test(ix)) throw new Error(`${join(dir, ix, file)}: not a T0 tile's file (<x>/<y>.glb)`);
      tiles.push({ x: gridX(root, 18, Number(ix)), y: Number(file.slice(0, -4)), path: join(dir, ix, file) });
    }
  }
  if (tiles.length === 0) throw new Error(`${join(out, "tiles")}: no T0 tile in the world tree: nothing drawn to read`);
  return tiles;
}

/** All that the car collides with in a build, in plan (road-flood.mjs obstacleIndex): of some tiles (their names) alone, or without the ground. */
export function readBuildCollision(out, projection, { tiles = null, ground = true } = {}) {
  const [faces, solids] = [[], []];
  for (const { x, y, path } of nearTiles(out)) {
    if (tiles && !tiles.has(tileId(18, x, y))) continue;
    const lonLat = tileLonLat(18, x, y);
    const plan = (p) => [...projection.toPlan(lonLat(p[0], p[2])), p[1]];
    for (const shape of readTile(readFileSync(path), { L: 18, x, y }).collision()) {
      if (shape.layer !== "world" || (!ground && shape.kind === "ground")) continue;
      if (shape.shape === "convex") {
        const points = shape.points.map(plan);
        const heights = points.map((p) => p[2]);
        solids.push({ rings: [hull2d(points.map(([e, n]) => [e, n]))], base_m: Math.min(...heights), top_m: Math.max(...heights) });
      } else for (const face of shape.faces) faces.push(face.map(plan));
    }
  }
  return { faces, solids };
}

// A convex piece's plan outline: the convex hull of its points (counter-clockwise).
function hull2d(points) {
  const p = [...new Map(points.map((q) => [q.join(","), q])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half([...p].reverse())];
}
// The boxes over a plan point, by 8 m cells.
function boxIndex(boxes) {
  const cells = new Map();
  boxes.forEach((b, k) => {
    const xs = b.rings[0].map((p) => p[0]), ns = b.rings[0].map((p) => p[1]);
    for (let i = Math.floor(Math.min(...xs) / 8); i <= Math.floor(Math.max(...xs) / 8); i += 1) for (let j = Math.floor(Math.min(...ns) / 8); j <= Math.floor(Math.max(...ns) / 8); j += 1) {
      if (!cells.has(`${i},${j}`)) cells.set(`${i},${j}`, []);
      cells.get(`${i},${j}`).push(k);
    }
  });
  return (p) => (cells.get(`${Math.floor(p[0] / 8)},${Math.floor(p[1] / 8)}`) ?? []).map((k) => boxes[k]).filter((b) => pointInMultiPolygon(p, [b.rings]));
}
function nearCells(lines, reach) {
  const cells = new Set();
  for (const line of lines) for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 0; t <= l; t += 4) {
      const p = [a[0] + ((b[0] - a[0]) * t) / Math.max(l, 1e-9), a[1] + ((b[1] - a[1]) * t) / Math.max(l, 1e-9)];
      for (let i = Math.floor((p[0] - reach) / 8); i <= Math.floor((p[0] + reach) / 8); i += 1) for (let j = Math.floor((p[1] - reach) / 8); j <= Math.floor((p[1] + reach) / 8); j += 1) cells.add(`${i},${j}`);
    }
  }
  return cells;
}

const key = (p) => `${p[0]},${p[1]}`;
// A road or deck beyond a bridge's end continues it when it heads on
// within this angle of the bridge's own last direction (PROVISIONAL).
export const CONTINUE_DEG = 60;
// The share of a line's 2 m points in the place with a deck top drawn over them.
function drawnShare(index, line, inPlace) {
  const L = lineLength(line);
  let [n, hit] = [0, 0];
  for (let s = 0; s <= L; s += 2) {
    const { p } = pointAt(line, s);
    if (!inPlace(p)) continue;
    n += 1;
    if (index.at(p).some((q) => q.kind === "deck" && q.up)) hit += 1;
  }
  return n ? hit / n : 0;
}
// line from its point k outward (dir +1 or -1), at most `reach` m.
function outward(line, k, dir, reach) {
  const pts = [line[k]];
  let left = reach;
  for (let m = k + dir; m >= 0 && m < line.length && left > 0; m += dir) {
    const [a, b] = [pts.at(-1), line[m]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l <= left) { pts.push(b); left -= l; } else { const t = left / l; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); left = 0; }
  }
  return pts;
}
function segmentCrossing(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], q = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * q[1] - r[1] * q[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9 ? t : null;
}

/**
 * The bridges and their routes. features: the map's (osm.mjs); structures:
 * findStructures's; index: the drawn surfaces; inPlace(p). Returns
 * [{ id, keys, routes }].
 */
export function bridgeRoutes({ features, structures, index, inPlace, intended = new Set(), reasons = new Map(), borne = new Map(), mapLines = new Map() }) {
  const roads = features.filter((f) => f.line?.length >= 2 && classify(f)?.kind === "road");
  const tunnelNodes = new Set(features.filter((f) => f.line?.length >= 2 && structures.ways.get(f.source_key) === "tunnel").flatMap((f) => [key(f.line[0]), key(f.line.at(-1))]));
  // Every mapped structure way in the place is accounted for: a deck (a deck
  // drawn under half its line, or one the build says it draws: its missing
  // stretches are holes), or not drawn, with the build's reason (listed) or
  // without one (a failure).
  const mapped = features.filter((f) => f.line?.length >= 2 && structures.ways.has(f.source_key) && structures.ways.get(f.source_key) !== "tunnel" && lineInPlace(f.line, inPlace));
  const decks = roads.filter((f) => mapped.includes(f) && (intended.has(f.source_key) || drawnShare(index, f.line, inPlace) >= 0.5));
  const deckKeys = new Set(decks.map((f) => f.source_key));
  const notDrawn = mapped.filter((f) => !deckKeys.has(f.source_key)).map((f) => ({ key: f.source_key, highway: f.tags.highway ?? null, mid: pointAt(f.line, lineLength(f.line) / 2).p, share: drawnShare(index, f.line, inPlace), ...(reasons.has(f.source_key) ? { why: reasons.get(f.source_key) } : {}) }));
  const ground = roads.filter((f) => !deckKeys.has(f.source_key) && structures.ways.get(f.source_key) !== "tunnel");
  // A deck way's stretch at its deck's width (its class's: classify.mjs
  // structureWidth), and where a structure file's roadway bears it at that
  // roadway's (borne: drive-run.mjs borneWidths), read at the point (widthAt);
  // a ground road's at its own.
  // The ranges are metres along the map's own line (mapLines: a way driven
  // along its drawn stretch only has its line cut here, drive-run.mjs).
  for (const k of borne.keys()) if (!mapLines.has(k)) throw new Error(`${k}: borne by a structure file, but no map line given to read its ranges along (bridgeRoutes mapLines)`);
  const widthOf = (f, p) => {
    const ranges = borne.get(f.source_key);
    if (!ranges) return structureWidth(f.tags).width_m;
    const s = alongLine(mapLines.get(f.source_key), p);
    return ranges.find((r) => s >= r.from - 1e-3 && s <= r.to + 1e-3)?.width_m ?? structureWidth(f.tags).width_m;
  };
  const way = (f, deck) => ({ key: f.source_key, highway: f.tags.highway, deck, width_m: deck ? structureWidth(f.tags).width_m : classify(f).width_m, line: f.line, ...(deck && borne.has(f.source_key) ? { widthAt: (p) => widthOf(f, p) } : {}) });
  // Chains: deck ways end to end at a node only they share, no road there.
  const ends = new Map();
  for (const f of decks) for (const [i, p] of [f.line[0], f.line.at(-1)].entries()) ends.set(key(p), [...(ends.get(key(p)) ?? []), { f, i }]);
  const used = new Set([...ground.flatMap((f) => f.line.map(key)), ...decks.flatMap((f) => f.line.slice(1, -1).map(key))]);
  const through = (node) => ends.get(node)?.length === 2 && !used.has(node);
  // A ground road's stretch carried on through way splits (beyond).
  const nodeWays = new Map();
  for (const f of [...roads, ...features.filter((f) => f.line?.length >= 2 && structures.ways.has(f.source_key) && !roads.includes(f))]) for (const [k, q] of f.line.entries()) {
    if (!nodeWays.has(key(q))) nodeWays.set(key(q), []);
    nodeWays.get(key(q)).push({ f, k });
  }
  const onward = (stretches) => {
    for (;;) {
      const last = stretches.at(-1);
      const total = stretches.reduce((sum, x) => sum + lineLength(x.line), 0);
      const endK = last.dir > 0 ? last.f.line.length - 1 : 0;
      const node = last.f.line[endK];
      if (total >= ROUTE_REACH_M - 1e-6 || key(last.line.at(-1)) !== key(node)) break;
      const at = (nodeWays.get(key(node)) ?? []).filter((x) => x.f !== last.f);
      if (at.length !== 1 || !ground.includes(at[0].f) || (at[0].k !== 0 && at[0].k !== at[0].f.line.length - 1) || stretches.some((x) => x.f === at[0].f)) break;
      const dir = at[0].k === 0 ? 1 : -1;
      const pts = outward(at[0].f.line, at[0].k, dir, ROUTE_REACH_M - total);
      if (pts.length < 2) break;
      const before = last.line.at(-2);
      const [d0, d1] = [[node[0] - before[0], node[1] - before[1]], [pts[1][0] - node[0], pts[1][1] - node[1]]];
      if ((d0[0] * d1[0] + d0[1] * d1[1]) / (Math.hypot(...d0) * Math.hypot(...d1)) < Math.cos((CONTINUE_DEG * Math.PI) / 180)) break;
      stretches.push({ ...way(at[0].f, false), line: pts, f: at[0].f, k: at[0].k, dir });
    }
    return stretches.map(({ f: _, k: __, dir: ___, ...x }) => x);
  };
  const done = new Set();
  const bridges = [];
  for (const f0 of decks) {
    if (done.has(f0.source_key)) continue;
    let cur = { f: f0, rev: false };
    const seen = new Set([f0.source_key]);
    for (;;) {
      const node = key(cur.rev ? cur.f.line.at(-1) : cur.f.line[0]);
      if (!through(node)) break;
      const o = ends.get(node).find((x) => x.f !== cur.f);
      if (seen.has(o.f.source_key)) break;
      seen.add(o.f.source_key);
      cur = { f: o.f, rev: o.i === 0 };
    }
    const chain = [];
    for (;;) {
      chain.push(cur);
      done.add(cur.f.source_key);
      const node = key(cur.rev ? cur.f.line[0] : cur.f.line.at(-1));
      if (!through(node)) break;
      const o = ends.get(node).find((x) => x.f !== cur.f);
      if (done.has(o.f.source_key)) break;
      cur = { f: o.f, rev: o.i !== 0 };
    }
    const segs = chain.map(({ f, rev }) => ({ ...way(f, true), line: rev ? [...f.line].reverse() : f.line }));
    const chainKeys = new Set(chain.map((c) => c.f.source_key));
    // What continues at an end: the roads and other decks through its node,
    // outward, heading on within CONTINUE_DEG of the way (not doubling back
    // into a fork): a deck for APPROACH_M; a road on through way splits (a
    // node it shares with one other road way only, both ending there, within
    // CONTINUE_DEG) for up to ROUTE_REACH_M, so the route reaches APPROACH_M
    // past a deck drawn on along the road (judgeRoute trims it there).
    // Each an array of stretches, outward.
    const beyond = (p, from) => {
      const out = [];
      const d0 = [p[0] - from[0], p[1] - from[1]];
      for (const f of [...ground, ...decks.filter((d) => !chainKeys.has(d.source_key))]) {
        f.line.forEach((q, k) => {
          if (key(q) !== key(p)) return;
          for (const dir of [1, -1]) {
            const isDeck = deckKeys.has(f.source_key);
            const pts = outward(f.line, k, dir, isDeck ? APPROACH_M : ROUTE_REACH_M);
            if (pts.length < 2 || lineLength(pts) <= 0.5) continue;
            const d1 = [pts[1][0] - p[0], pts[1][1] - p[1]];
            const cos = (d0[0] * d1[0] + d0[1] * d1[1]) / (Math.hypot(...d0) * Math.hypot(...d1));
            if (cos >= Math.cos((CONTINUE_DEG * Math.PI) / 180)) out.push(isDeck ? [{ ...way(f, true), line: pts }] : onward([{ ...way(f, false), line: pts, f, k, dir }]));
          }
        });
      }
      return out;
    };
    const first = segs[0].line, last = segs.at(-1).line;
    const declared = (p, q) => {
      if (tunnelNodes.has(key(p))) return "a tunnel's mouth";
      const d = [p[0] - q[0], p[1] - q[1]], l = Math.hypot(...d);
      return !inPlace([p[0] + (2 * d[0]) / l, p[1] + (2 * d[1]) / l]) ? "the place's edge" : null;
    };
    const starts = beyond(first[0], first[1]), stops = beyond(last.at(-1), last.at(-2));
    const routes = [];
    for (const a of starts.length ? starts : [null]) for (const b of stops.length ? stops : [null]) {
      if (routes.length >= 9) break;
      const segments = [...(a ? [...a].reverse().map((x) => ({ ...x, line: [...x.line].reverse() })) : []), ...segs, ...(b ?? [])];
      const route = { id: `${segs.map((s) => s.key).join("+")}${a ? ` from ${a[0].key}` : ""}${b ? ` to ${b[0].key}` : ""}`, segments, start: { declared: a ? `continues on ${a[0].key}` : declared(first[0], first[1]) }, end: { declared: b ? `continues on ${b[0].key}` : declared(last.at(-1), last.at(-2)) }, crossings: [] };
      // Mapped roads crossing under its stretches (a road's own stretch
      // judged only where a deck is drawn on along it).
      let offset = 0;
      for (const seg of segments) {
        for (let k = 1; k < seg.line.length; k += 1) for (const r of ground) for (let m = 1; m < r.line.length; m += 1) {
          if (r.source_key === seg.key) continue;
          const t = segmentCrossing(seg.line[k - 1], seg.line[k], r.line[m - 1], r.line[m]);
          if (t != null) route.crossings.push({ s: offset + lineLength(seg.line.slice(0, k)) + t * Math.hypot(seg.line[k][0] - seg.line[k - 1][0], seg.line[k][1] - seg.line[k - 1][1]), key: r.source_key, highway: r.tags.highway });
        }
        offset += lineLength(seg.line);
      }
      routes.push(route);
    }
    bridges.push({ id: segs.map((s) => s.key).join("+"), keys: segs.map((s) => s.key), mid: pointAt(segs[Math.floor(segs.length / 2)].line, lineLength(segs[Math.floor(segs.length / 2)].line) / 2).p, routes });
  }
  // The class of a drawn deck way (other than key) whose line passes within
  // its half width of p: a lower deck's, for its clearance.
  const deckClassAt = (p, key) => {
    for (const f of decks) {
      if (f.source_key === key) continue;
      const half = widthOf(f, p) / 2;
      for (let k = 1; k < f.line.length; k += 1) if (distanceToSegment(p, f.line[k - 1], f.line[k]) <= half) return f.tags.highway;
    }
    return null;
  };
  // Every drawn deck way (other than key) whose line passes within its half
  // width of p, sorted: the other slab a "through" failure names.
  const deckWaysAt = (p, key) => decks.filter((f) => f.source_key !== key && f.line.slice(1).some((b, k) => distanceToSegment(p, f.line[k], b) <= widthOf(f, p) / 2))
    .map((f) => f.source_key).sort();
  // The ground roads (other than key) within their half width of p: where a
  // slab lies over no deck way, the road a deck may be carried on along.
  const roadsAt = (p, key) => ground.filter((f) => f.source_key !== key && f.line.slice(1).some((b, k) => distanceToSegment(p, f.line[k], b) <= classify(f).width_m / 2))
    .map((f) => f.source_key).sort();
  return Object.assign(bridges, { notDrawn, deckClassAt, deckWaysAt, roadsAt });
}
// Metres along a line to its point nearest p.
function alongLine(line, p) {
  let [best, at, s] = [Infinity, 0, 0];
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l * l))) : 0;
    const d = Math.hypot(p[0] - (a[0] + t * (b[0] - a[0])), p[1] - (a[1] + t * (b[1] - a[1])));
    if (d < best) [best, at] = [d, s + t * l];
    s += l;
  }
  return at;
}
function distanceToSegment(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]];
  const l2 = d[0] ** 2 + d[1] ** 2;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
  return Math.hypot(a[0] + t * d[0] - p[0], a[1] + t * d[1] - p[1]);
}
// Whether any 2 m point of a line lies in the place (a way crossing it
// with no vertex inside).
function lineInPlace(line, inPlace) {
  const L = lineLength(line);
  for (let s = 0; s <= L; s += 2) if (inPlace(pointAt(line, s).p)) return true;
  return false;
}

/**
 * Judges every bridge: { bridges: [{ id, keys, verdict: "PASS" | "FAIL",
 * failures (merged over its routes, faults and flags), comfort, routes }],
 * summary }.
 */
export function checkBridges(index, bridges, options = {}) {
  const out = bridges.map((b) => {
    const results = b.routes.map((r) => judgeRoute(index, r, { deckClassAt: bridges.deckClassAt, deckWaysAt: bridges.deckWaysAt, roadsAt: bridges.roadsAt, ...options })).filter((r) => r.length_m > 0);
    const seen = new Set();
    const failures = [];
    for (const r of results) for (const f of r.failures) {
      const k = `${f.criterion}:${Math.round(f.at[0])},${Math.round(f.at[1])}`;
      if (seen.has(k)) continue;
      seen.add(k);
      failures.push({ ...f, route: r.id });
    }
    const comfort = results.reduce((best, r) => (r.comfort.peak_ms2 > (best?.peak_ms2 ?? -1) ? { ...r.comfort, route: r.id } : best), null);
    const faults = failures.filter((f) => !f.flag);
    return { id: b.id, keys: b.keys, cell: options.cellOf?.(b.mid) ?? null, verdict: faults.length ? "FAIL" : "PASS", criteria: [...new Set(faults.map((f) => f.criterion))].sort(), failures, comfort, routes: results.map((r) => ({ id: r.id, length_m: r.length_m, failed: [...new Set(r.failures.filter((f) => !f.flag).map((f) => f.criterion))].sort() })) };
  });
  // The mapped structure ways not drawn: listed with the build's reason, or
  // failing (nothing drawn, no reason given).
  for (const n of bridges.notDrawn ?? []) out.push({
    id: n.key, keys: [n.key], cell: options.cellOf?.(n.mid) ?? null,
    verdict: n.why ? "NOT DRAWN" : "FAIL", criteria: n.why ? [] : ["not_drawn"],
    failures: n.why ? [] : [{ criterion: "not_drawn", s: 0, at: [Math.round(n.mid[0] * 100) / 100, Math.round(-n.mid[1] * 100) / 100], cell: options.cellOf?.(n.mid) ?? null, value: 1, limit: 0, size_m: 1, text: n.share > 0 ? `mapped as a structure in the place; a deck drawn under only ${Math.round(n.share * 100)} % of its line, and the build gives no reason` : "mapped as a structure in the place; nothing drawn, and the build gives no reason", route: n.key }],
    ...(n.why ? { why: n.why } : {}), comfort: null, routes: [],
  });
  const by = {};
  for (const b of out) for (const c of b.criteria) by[c] = (by[c] ?? 0) + 1;
  return { bridges: out, summary: { bridges: out.length, passing: out.filter((b) => b.verdict === "PASS").length, failing: out.filter((b) => b.verdict === "FAIL").length, not_drawn: out.filter((b) => b.verdict === "NOT DRAWN").length, by_criterion: by } };
}

// --- Passages through buildings (docs/DRIVE-CHECK.md, Passages) -------------

// How far a passage's route reads on along the roads beyond each end.
export const PASSAGE_APPROACH_M = APPROACH_M;
// A portal: a way's end within this of its building's outline (or outside it).
const PORTAL_M = 0.5;

/**
 * The routes through each drawn vehicle passage (passages.mjs rule d):
 * the passage way, and the ground roads beyond each end heading on within
 * CONTINUE_DEG of it (a passage beyond too), each for PASSAGE_APPROACH_M.
 * features: the map's as the build reads them (asDrawn: a drawn passage
 * without its tunnel tag); passages: [{ key, buildings: [keys] }];
 * outlines: Map building key → its drawn footprint. Returns [{ id, key,
 * buildings, footprints (their drawn outlines), routes, portals: [{ end,
 * p, open (a road runs on beyond it) }] }].
 */
export function passageRoutes({ features, structures, passages, outlines }) {
  const roads = features.filter((f) => f.line?.length >= 2 && classify(f)?.kind === "road" && structures.ways.get(f.source_key) !== "tunnel" && !structures.ways.has(f.source_key));
  const at = new Map();
  for (const f of roads) f.line.forEach((q, k) => {
    if (!at.has(key(q))) at.set(key(q), []);
    at.get(key(q)).push({ f, k });
  });
  const seg = (f, line) => ({ key: f.source_key, highway: f.tags.highway, deck: false, width_m: classify(f).width_m, line });
  const beyond = (p, from, own) => {
    const out = [];
    const d0 = [p[0] - from[0], p[1] - from[1]];
    for (const { f, k } of at.get(key(p)) ?? []) {
      if (f.source_key === own) continue;
      for (const dir of [1, -1]) {
        const pts = outward(f.line, k, dir, PASSAGE_APPROACH_M);
        if (pts.length < 2 || lineLength(pts) <= 0.5) continue;
        const d1 = [pts[1][0] - p[0], pts[1][1] - p[1]];
        if ((d0[0] * d1[0] + d0[1] * d1[1]) / (Math.hypot(...d0) * Math.hypot(...d1)) >= Math.cos((CONTINUE_DEG * Math.PI) / 180)) out.push(seg(f, pts));
      }
    }
    return out;
  };
  const edge = (p, footprint) => {
    let best = Infinity;
    for (const polygon of footprint) for (const ring of polygon) for (let k = 0; k < ring.length; k += 1) best = Math.min(best, distanceToSegment(p, ring[k], ring[(k + 1) % ring.length]));
    return best;
  };
  const out = [];
  for (const passage of passages) {
    const f = roads.find((r) => r.source_key === passage.key);
    if (!f) continue;
    const line = f.line;
    const own = seg(f, line);
    const portalAt = (p) => passage.buildings.some((b) => outlines.get(b) && (!pointInMultiPolygon(p, outlines.get(b)) || edge(p, outlines.get(b)) <= PORTAL_M));
    const starts = beyond(line[0], line[1], f.source_key), stops = beyond(line.at(-1), line.at(-2), f.source_key);
    const portals = [["start", line[0], starts], ["end", line.at(-1), stops]].filter(([, p]) => portalAt(p)).map(([end, p, list]) => ({ end, p: [Math.round(p[0] * 100) / 100, Math.round(-p[1] * 100) / 100], plan: p, open: list.length > 0 }));
    const routes = [];
    for (const a of starts.length ? starts : [null]) for (const b of stops.length ? stops : [null]) {
      if (routes.length >= 4) break;
      const segments = [...(a ? [{ ...a, line: [...a.line].reverse() }] : []), own, ...(b ? [b] : [])];
      routes.push({ id: `${f.source_key}${a ? ` from ${a.key}` : ""}${b ? ` to ${b.key}` : ""}`, segments, start: {}, end: {}, crossings: [], passage: { key: f.source_key, from_m: a ? lineLength(a.line) : 0, to_m: (a ? lineLength(a.line) : 0) + lineLength(line) } });
    }
    out.push({ id: f.source_key, key: f.source_key, buildings: passage.buildings, footprints: passage.buildings.map((b) => outlines.get(b)).filter(Boolean), mid: pointAt(line, lineLength(line) / 2).p, routes, portals, highway: f.tags.highway, maxheight: maxheightOf(f.tags) });
  }
  return out;
}

/**
 * Judges each passage's routes: the drive check's criteria over the drawn
 * ground (judgeRoute: steps at its portals and anywhere, the covered
 * stretch's grade and smoothness), and its own: headroom (every 0.5 m along
 * the passage way, from the drawn road to what is drawn over it,
 * clearanceOver: a box's base or a deck's slab, at least its maxheight
 * tag, else its class's clearance; where a box or a slab stands through
 * the road, the road runs into it: no headroom) and portals (a portal with
 * no road running on beyond it does not meet the street; nor does one
 * whose street, read the same way to PASSAGE_APPROACH_M beyond, has less
 * than its own class's clearance). Returns { passages: [{ id, buildings, verdict,
 * criteria, failures, headroom_min_m, need_m, routes }], summary }.
 */
export function checkPassages(index, passages, options = {}) {
  const groundAt = (p) => { const g = index.at(p).filter((q) => q.kind === "ground"); return g.length ? Math.max(...g.map((q) => q.z)) : null; };
  const round2 = (v) => Math.round(v * 100) / 100;
  const list = passages.map((pa) => {
    const results = pa.routes.map((r) => judgeRoute(index, r, options)).filter((r) => r.length_m > 0);
    const failures = [];
    const seen = new Set();
    results.forEach((r, n) => { for (const f of r.failures) { const k = `${f.criterion}:${Math.round(f.at[0])},${Math.round(f.at[1])}`; if (!seen.has(k)) { seen.add(k); failures.push({ ...f, route: pa.routes[n].id }); } } });
    // Headroom along the passage way itself, and along the street beyond
    // each portal: what is drawn over the road (clearanceOver, the bridges'
    // own reading: a deck's slab or a building's box), or standing through it.
    const need = pa.maxheight ?? limitsFor(pa.highway, options.overrides ?? {}).clearance_m;
    const describe = (o) => (o.through ? (o.kind === "deck" ? "a deck's slab standing across it" : "the building's solid (no opening drawn here)") : o.kind === "deck" ? "a deck's slab over it" : "the box over it (an opening's ceiling or a raised building)");
    const roomAlong = (line, outside = false) => {
      let low = null;
      const L = lineLength(line);
      for (let s = 0; s <= L + 1e-9 && line.length >= 2; s += 0.5) {
        const { p } = pointAt(line, s);
        if (options.inPlace && !options.inPlace(p)) continue;
        // (The street beyond a portal: read outside the passage's buildings.)
        if (outside && (pa.footprints ?? []).some((fp) => pointInMultiPolygon(p, fp))) continue;
        const z = groundAt(p);
        if (z == null) continue;
        const o = clearanceOver(index, p, z);
        if (o && (!low || o.room_m < low.room)) low = { room: o.room_m, what: describe(o), p, s };
      }
      return low;
    };
    const line = pa.routes[0]?.segments.find((s) => s.key === pa.key)?.line ?? [];
    const worst = roomAlong(line);
    if (worst && worst.room < need - 1e-9) failures.push({ criterion: "headroom", s: round2(worst.s), at: [round2(worst.p[0]), round2(-worst.p[1])], cell: options.cellOf?.(worst.p) ?? null, value: round2(worst.room), limit: need, size_m: round2(need - worst.room),
      text: worst.room === 0 ? `the drawn road runs into ${worst.what}` : `${round2(worst.room)} m from the drawn road to ${worst.what}, ${round2(need - worst.room)} m less than ${need} m (${pa.maxheight != null ? "its maxheight tag" : `${pa.highway}'s clearance`})`, route: pa.key });
    // Portals that meet no street, or whose street beyond is blocked.
    for (const q of pa.portals.filter((x) => !x.open)) failures.push({ criterion: "portal", s: 0, at: q.p, cell: options.cellOf?.(q.plan) ?? null, value: 1, limit: 0, size_m: 1, text: `its ${q.end} is a portal of its building with no drawn road running on beyond it: the passage does not meet the street there`, route: pa.key });
    const streets = new Map();
    for (const r of pa.routes) for (const g of r.segments) if (g.key !== pa.key && !streets.has(g.key)) streets.set(g.key, g);
    for (const g of streets.values()) {
      const low = roomAlong(g.line, true);
      const own = limitsFor(g.highway, options.overrides ?? {}).clearance_m;
      if (low && low.room < own - 1e-9) failures.push({ criterion: "portal", s: round2(low.s), at: [round2(low.p[0]), round2(-low.p[1])], cell: options.cellOf?.(low.p) ?? null, value: round2(low.room), limit: own, size_m: round2(own - low.room),
        text: `the street beyond a portal (${g.key}) ${low.room === 0 ? `runs into ${low.what}` : `has ${round2(low.room)} m to ${low.what}, ${round2(own - low.room)} m less than ${own} m (${g.highway}'s clearance)`} ${round2(low.s)} m from it`, route: pa.key });
    }
    const faults = failures.filter((f) => !f.flag);
    return { id: pa.id, buildings: pa.buildings, cell: options.cellOf?.(pa.mid) ?? null, verdict: faults.length ? "FAIL" : "PASS", criteria: [...new Set(faults.map((f) => f.criterion))].sort(), failures,
      headroom_min_m: worst ? round2(worst.room) : null, need_m: need, routes: results.map((r) => ({ id: r.id, length_m: r.length_m, failed: [...new Set(r.failures.filter((f) => !f.flag).map((f) => f.criterion))].sort() })) };
  });
  const by = {};
  for (const p of list) for (const c of p.criteria) by[c] = (by[c] ?? 0) + 1;
  return { passages: list, summary: { passages: list.length, passing: list.filter((p) => p.verdict === "PASS").length, failing: list.filter((p) => p.verdict === "FAIL").length, by_criterion: by } };
}
