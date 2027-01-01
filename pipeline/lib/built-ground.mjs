// A built world as bare land sees it (bare-land.mjs): which cells are built, how high their ground is along their
// sides, and its coarser tiles with the bare ground of their other cells added (docs/BARE_LAND.md, Joining).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { readSubtree, readTile } from "./glb-read.mjs";
import { metresPerDegree } from "./projection.mjs";
import { contentUri, gridTile, span, tileBounds, tileId, tilesBeside, uriIn } from "./quad-grid.mjs";
import { MATERIALS } from "./tile-meshes.mjs";
import { tileGlb, tileLinesMm } from "./tiles3d-write.mjs";

const Q_MAX = 65535;
const CELL = 4; // T0 tiles along a cell
const ROUND = 2 ** 19; // T0 tiles round the Earth, where none is widened
// What a tile's ground and its water differ by where they touch: the rounding of their heights, each over its own range.
const SAME_STEP = 1e-6; // of a tile's steps: one place
const SAME_M = 0.01;
/** The correction of the land beside built ground is gone this far from it. */
const FADE_M = 600;

/** The world in `dir` (its tiles/): what a builder of bare land asks of it. */
export function openBuilt(dir) {
  const file = (uri) => readFileSync(join(dir, uri)), tileset = JSON.parse(file("tileset.json"));
  const { starts_name, starts_lat, starts_lon, starts_height_m, starts_heading_deg, ...metadata } = tileset.metadata.properties;
  const starts = starts_name.map((name, i) => ({ name, lat: starts_lat[i], lon: starts_lon[i], height_m: starts_height_m[i], heading_deg: starts_heading_deg[i] }));
  const water = metadata.water_level_m;
  const tiles = new Map();
  const visit = (root, top, base, x, y) => {
    const page = readSubtree(file(uriIn(root, "s", base, x, y)));
    for (let d = 0; d < 7 && top + base + d <= 18; d += 1) for (let i = 0; i < 2 ** d; i += 1) for (let j = 0; j < 2 ** d; j += 1) {
      if (top + base + d < 14 || !page.available(d, i, j)) continue;
      const t = gridTile(root, base + d, x * 2 ** d + i, y * 2 ** d + j);
      tiles.set(tileId(t.L, t.x, t.y), page.content(d, i, j) ? { ...t, from: join(dir, contentUri(t.L, t.x, t.y)) } : { ...t, openWater: true });
    }
    for (let i = 0; i < 128; i += 1) for (let j = 0; j < 128; j += 1) if (page.childSubtree(i, j)) visit(root, top, base + 7, x * 128 + i, y * 128 + j);
  };
  for (const { content } of tileset.root.children) {
    const root = content.uri.slice(0, content.uri.indexOf("/t/"));
    visit(root, gridTile(root, 0, 0, 0).L, 0, 0, 0);
  }
  const built = (x, y) => tiles.has(tileId(18, x * CELL, y * CELL));

  // The edges of a tile's ground and water on the lines of its cells: `${across}${line}${1: what has the edge lies beyond the line}` -> edges,
  // each two points { q (along the line), off (across it), h }, and whether it is water's. A line inside the tile may lie between two of the file's steps.
  const known = new Map();
  const edgesOf = (t) => {
    const id = tileId(t.L, t.x, t.y);
    if (known.has(id)) return known.get(id);
    const out = new Map(), n = 2 ** (16 - t.L), line = (q) => { const k = Math.round((q * n) / Q_MAX); return Math.abs(q - (k * Q_MAX) / n) <= (k % n ? 1 : 0) ? k : -1; };
    for (const m of readTile(readFileSync(t.from), t).meshes()) {
      if (m.kind !== "ground" && m.kind !== "water") continue;
      for (const { q, p, indices } of m.primitives) for (let c = 0; c < indices.length; c += 3) for (const across of [0, 1]) {
        const axis = across ? 0 : 2, three = [0, 1, 2].map((k) => { const v = 3 * indices[c + k]; return { q: q[v + 2 - axis], off: q[v + axis], h: p[v + 1] }; }), on = three.map(({ off }) => line(off));
        for (let k = 0; k < 3; k += 1) {
          const [a, b, other] = [k, (k + 1) % 3, (k + 2) % 3], [u, v] = [three[a], three[b]];
          if (on[a] < 0 || on[a] !== on[b] || on[other] === on[a] || u.q === v.q) continue;
          const key = `${across},${on[a]},${Number(three[other].off > u.off)}`;
          if (!out.has(key)) out.set(key, []);
          out.get(key).push({ ends: u.q < v.q ? [u, v] : [v, u], wet: m.kind === "water" });
        }
      }
    }
    known.set(id, out);
    return out;
  };
  const over = (L, { x, y }) => { const k = 2 ** (16 - L); return tiles.get(tileId(L, Math.floor(x / k), Math.floor(y / k))); };
  const between = ([a, b], q) => a.h + ((q - a.q) / (b.q - a.q)) * (b.h - a.h);

  /**
   * Built ground's edge along a run (bare-land.mjs) of the side of tile `t`'s bare part, at t's level: its points in
   * order, in t's steps from its south-west corner. Where ground ends in a wall there are two at one place.
   */
  const edge = (t, { side, across, fixed, from, to, cell }) => {
    const T = over(t.L, cell), N = CELL * 2 ** (16 - t.L), [mine, theirs] = [span(t.L, t.y), span(T.L, T.y)];
    const east = (((T.x * N * theirs - t.x * N * mine + ROUND / 2) % ROUND) + ROUND) % ROUND - ROUND / 2;
    // From a place in the file of T, west to east and north to south, to t's steps. A wider T's middle lies between two of its own.
    const inside = (v) => Math.min(N, Math.max(0, v));
    const i = (q) => inside((east + (q / Q_MAX) * N * theirs) / mine), j = (q) => inside((T.y - t.y + 1 - q / Q_MAX) * N);
    const at = across ? ({ q, off }) => ({ i: i(off), j: j(q) }) : ({ q, off }) => ({ i: i(q), j: j(off) }), k = (p) => (across ? at(p).j : at(p).i);
    const where = () => `tile ${tileId(T.L, T.x, T.y)}, beside ${tileId(t.L, t.x, t.y)}'s ${side} side`;
    let edges;
    if (T.openWater) {
      const off = { south: 0, west: Q_MAX, north: Q_MAX, east: 0 }[side];
      edges = [{ ends: [0, Q_MAX].map((q) => ({ q, off, h: water })), wet: true }];
    } else {
      const line = across ? (fixed * mine - east) / (CELL * theirs) : (T.y - t.y) * (N / CELL) + N / CELL - fixed / CELL;
      edges = edgesOf(T).get(`${across},${line},${{ south: 1, west: 0, north: 0, east: 1 }[side]}`) ?? [];
    }
    if (across) edges = edges.map(({ ends: [a, b], wet }) => ({ ends: [b, a], wet })); // from the south
    const near = (1.5 * N * Math.max(1, theirs / mine)) / Q_MAX, points = [];
    const level = (height, wet) => (wet && Math.abs(height - water) <= SAME_M ? water : height);
    for (let reached = from; reached < to - near;) {
      // The next of them: from where the last one ended if there is one, however short; the higher, where one lies over the other.
      const next = edges.map(({ ends, wet }) => ({ ends, wet, high: (ends[0].h + ends[1].h) / 2, off: k(ends[0]) - reached, on: k(ends[1]) - reached }))
        .filter(({ off, on }) => off <= near && on > (Math.abs(off) <= SAME_STEP ? SAME_STEP : near))
        .sort((a, b) => (a.off > SAME_STEP) - (b.off > SAME_STEP) || b.high - a.high)[0];
      if (!next) throw new Error(`${where()}: its ground has no edge at ${reached} of ${from} to ${to} steps`);
      const [a, b] = next.ends, cut = (s) => ({ ...a, q: a.q + ((s - k(a)) / (k(b) - k(a))) * (b.q - a.q) });
      const [begin, finish] = [k(a) < reached - near ? cut(reached) : a, k(b) > to + near ? cut(to) : b];
      const [low, high] = [begin, finish].map(({ q }) => level(between(next.ends, q), next.wet)), last = points.at(-1), kind = next.wet ? 1 : 0;
      if (!last || Math.abs(last.height - low) > SAME_M) points.push({ ...at(begin), height: low, kind });
      else if (next.wet) Object.assign(last, { height: low, kind });
      points.push({ ...at(finish), height: high, kind });
      reached = k(finish);
    }
    // A tile's own corners are on its corners.
    if (from === 0) points[0][across ? "j" : "i"] = 0;
    if (to === N) points.at(-1)[across ? "j" : "i"] = N;
    return points;
  };

  /** How high built ground is at a point where cells meet, in T0 tiles from 180° W and 90° S, at level L; null: none is there. */
  const corner = (L, X, Y) => {
    const found = [];
    for (const row of new Set([Math.ceil(Y / CELL) - 1, Math.floor(Y / CELL)])) {
      const wide = CELL * span(16, row), n = ROUND / wide;
      for (const x of new Set([Math.ceil(X / wide) - 1, Math.floor(X / wide)])) {
        const cell = { x: ((x % n) + n) % n, y: row };
        if (!built(cell.x, cell.y)) continue;
        const T = over(L, cell);
        if (T.openWater) { found.push({ height: water, kind: 1 }); continue; }
        const k = 2 ** (16 - L), up = Y / CELL - T.y * k, line = k - up, q = ((X / wide - Math.floor(x / k) * k) / k) * Q_MAX;
        for (const { ends, wet } of edgesOf(T).get(`0,${line},${Number(row * CELL < Y)}`) ?? []) {
          if (q < ends[0].q - 1.5 || q > ends[1].q + 1.5) continue;
          const height = between(ends, Math.min(ends[1].q, Math.max(ends[0].q, q)));
          found.push(wet && Math.abs(height - water) <= SAME_M ? { height: water, kind: 1 } : { height, kind: 0 });
        }
      }
    }
    return found.sort((a, b) => b.height - a.height || b.kind - a.kind)[0] ?? null;
  };

  const dry = new Map();
  /** Whether cell (x, y) is built and has more than sea. */
  const land = (x, y) => {
    const id = tileId(16, x, y), t = tiles.get(id);
    if (!t || t.openWater) return false;
    if (!dry.has(id)) dry.set(id, readTile(readFileSync(t.from), t).json.nodes.some(({ name }) => name === "ground"));
    return dry.get(id);
  };
  return { tiles, metadata: { ...metadata, starts }, built, land, edge, corner };
}

/**
 * How far built land lies off `terrain` along the line where it ends: [{ lon, lat, off }], where both have land and
 * the cell beyond it is `wanted`.
 * Beside sea nothing is known of the land: a shore there is as steep as it is.
 */
export function offsets(city, terrain, wanted) {
  const out = [];
  for (const { L, x, y } of city.tiles.values()) {
    if (L !== 16 || !city.land(x, y)) continue;
    for (const [side, facing] of [["south", "north"], ["north", "south"], ["west", "east"], ["east", "west"]]) for (const t of tilesBeside(L, x, y)[side]) {
      if (city.built(t.x, t.y) || !wanted(t)) continue;
      const across = Number(side === "west" || side === "east"), fixed = facing === "north" || facing === "east" ? CELL : 0;
      const wide = span(L, t.y) / span(L, y), points = city.edge(t, wide > 1 ? { side: facing, across, fixed, ...half(t, x, wide), cell: { x, y } } : { side: facing, across, fixed, from: 0, to: CELL, cell: { x, y } });
      const b = tileBounds(L, t.x, t.y);
      for (let n = 1; n < points.length; n += 1) {
        const [p, q] = [points[n - 1], points[n]];
        for (let k = 0.5; k < CELL; k += 1) {
          const [from, to] = across ? [p.j, q.j] : [p.i, q.i];
          if (!(k >= from && k < to) || (p.kind === 1 && q.kind === 1)) continue;
          const [i, j] = across ? [fixed, k] : [k, fixed], [lon, lat] = [b.west + ((b.east - b.west) * i) / CELL, b.south + ((b.north - b.south) * j) / CELL], there = terrain.at(lon, lat);
          if (there.water !== 1) out.push({ lon, lat, off: p.height + ((k - from) / (to - from)) * (q.height - p.height) - there.height });
        }
      }
    }
  }
  return out;
}
/** The half of a wide cell's side that the narrower cell x lies on. */
const half = (t, x, wide) => { const n = x - t.x * wide; return { from: (n * CELL) / wide, to: ((n + 1) * CELL) / wide }; };

/**
 * `terrain` in the heights of a built world: its sea at `water`, and land led to the built land along `off`
 * (offsets) and back to its own over FADE_M. No land is led below the sea that was not there before.
 */
export function joinedTerrain(terrain, { water, off }) {
  const STEP = 0.02, near = new Map(), key = (i, j) => `${i},${j}`;
  for (const o of off) { const k = key(Math.floor(o.lon / STEP), Math.floor(o.lat / STEP)); if (!near.has(k)) near.set(k, []); near.get(k).push(o); }
  return {
    at(lon, lat) {
      const there = terrain.at(lon, lat);
      if (there.water === 1) return { height: water, water: 1 };
      const [kx, ky] = metresPerDegree(lat), [i, j] = [Math.floor(lon / STEP), Math.floor(lat / STEP)];
      const [across, up] = [Math.ceil(FADE_M / (kx * STEP)), Math.ceil(FADE_M / (ky * STEP))];
      let [sum, weight, nearest] = [0, 0, FADE_M];
      if (near.size) for (let b = j - up; b <= j + up; b += 1) for (let a = i - across; a <= i + across; a += 1) for (const o of near.get(key(a, b)) ?? []) {
        const d = Math.max(1, Math.hypot((o.lon - lon) * kx, (o.lat - lat) * ky));
        if (d >= FADE_M) continue;
        const w = ((FADE_M - d) / d) ** 2;
        [sum, weight, nearest] = [sum + w * o.off, weight + w, Math.min(nearest, d)];
      }
      const t = nearest / FADE_M, led = there.height + (weight ? (sum / weight) * (1 - t * t * (3 - 2 * t)) : 0);
      return { height: Math.max(led, Math.min(there.height, water)), water: there.water };
    },
  };
}

const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** A built tile's file with the bare ground of its other cells (bare-land.mjs barePart) added: all else in it as it was. */
export function withBare(glb, { L, x, y }, { stage, rect, projection }) {
  const tile = readTile(glb, { L, x, y }), lines = tileLinesMm(L, x, y, projection);
  const where = (f, low, high) => (f === 0 ? low : f === 1 ? high : null);
  const east = (u) => (where(u, rect[0], rect[2]) ?? lines[0] + u * (lines[2] - lines[0])) / 1000;
  const south = (v) => (0 - (where(v, rect[3], rect[1]) ?? lines[3] - v * (lines[3] - lines[1]))) / 1000;
  const palette = tile.features.map(({ key, material }) => [key, material]), parts = [];
  for (const { kind, n, scale, points, primitives } of tile.meshes()) for (const { material, q, p, indices, feature_ids, colors } of primitives) {
    const count = q.length / 3, positions = new Float64Array(3 * count), normals = new Float64Array(3 * count), wide = 2 * n + 1;
    for (let v = 0; v < 3 * count; v += 3) {
      positions.set([east((wide * q[v]) / Q_MAX - n), p[v + 1], south((wide * q[v + 2]) / Q_MAX - n)], v);
      const m = points[v / 3].stored_normal.map((c, k) => c / scale[k]), long = Math.hypot(...m);
      normals.set(m.map((c) => c / long), v);
    }
    points.splice(0, count); // one primitive's after the other's
    const byFeature = Map.groupBy(Array.from({ length: indices.length / 3 }, (_, t) => t), (t) => feature_ids[indices[3 * t]]);
    for (const [feature, list] of byFeature) parts.push({
      node: kind, feature, group: -1, positions, normals, ...(colors || kind === "pieces" || kind === "decks" ? { roughness: material.roughness, metallic: material.metallic } : {}),
      indices: Int32Array.from(list.flatMap((t) => [indices[3 * t], indices[3 * t + 2], indices[3 * t + 1]])),
      ...(colors ? { colors: Float64Array.from(colors, (c) => toSrgb(c / 65535)) } : {}),
    });
  }
  const materials = { ...MATERIALS };
  for (const { name, pbrMetallicRoughness: { baseColorFactor, roughnessFactor: roughness, metallicFactor: metallic } } of tile.json.materials ?? []) materials[name] = { colour: baseColorFactor.slice(0, 3).map(toSrgb), roughness, metallic };
  const added = stage.parts.map((part) => ({ ...part, feature: part.feature + palette.length }));
  const objects = tile.json.asset.extras.objects?.map(({ at: [u, h, v], ...o }) => ({ ...o, at: [east(u), h, south(v)] }));
  return tileGlb({ level: stage.level, palette: [...palette, ...stage.palette], parts: [...parts, ...added], ...(objects ? { objects } : {}) }, { L, x, y, rectMm: rect, projection, materials });
}
