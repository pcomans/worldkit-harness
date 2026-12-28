// The land: every tile without its buildings, its walls placed. The buildings
// (steps/add-buildings.mjs) go on top of it and never change it. One file a
// tile: { opts: { L, x, y, rectMm }, stage (tile-meshes.mjs), barriers }.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { difference, intersect } from "./booleans.mjs";
import { area, bounds, boundsOverlap, orient } from "./geometry.mjs";
import { createProjection } from "./projection.mjs";
import { parseTileId, tileId } from "./quad-grid.mjs";
import { groundUnder, keysInDisc } from "./slice.mjs";
import { tileStage, triangulate } from "./tile-meshes.mjs";
import { tileGlb } from "./tiles3d-write.mjs";
import { checkedSurface } from "../walls/ground.mjs";

// The colour of what the build inferred, how level a sidewalk's top is and how far from the ground at most (as the player's tile.rs).
const INFERRED = [255, 128, 0];
const LEVEL = 0.8;
const WALK_M = 0.5;

const fileOf = (dir, { L, x, y }) => join(dir, [L, x, y].join("-") + ".zst");

/** Writes one tile of the land, and returns it. The boxes the wall fit read are left out. */
export function writeLand(dir, { opts, stage, barriers }) {
  const buildings = (p) => p.node === "buildings";
  const land = {
    ...stage, buildings: 0, parts: stage.parts.filter((p) => !buildings(p)),
    ...(stage.collision && { collision: { convex: stage.collision.convex.filter((c) => !buildings(c)) } }),
  };
  writeFileSync(fileOf(dir, opts), zstdCompressSync(serialize({ opts, stage: land, barriers })), { flag: "wx" });
  return land;
}

export const readLand = (dir, tile) => deserialize(zstdDecompressSync(readFileSync(fileOf(dir, tile))));

/** The land's tile with areas ({ feature, material, shape }, the first on
 * top) painted on its ground, under its roads, paths and water. The ground
 * keeps its shape and its shading: where an area's outline crosses a
 * triangle's side, the crossing is worked out once for that side, and every
 * triangle on it, road and skirt too, is split there. So it stays closed. */
export function painted(land, areas) {
  if (!areas.length) return land;
  const palette = [...land.palette];
  let ground = land.parts.flatMap((part) => (part.node === "ground" ? trianglesOf(part, !part.skirt && !palette[part.feature][0].startsWith("road:")) : []));
  for (const { feature, material, shape } of areas) {
    const box = bounds(shape), cuts = new Map(), under = new Map();
    for (const t of ground) {
      if (!t.bare || !boundsOverlap(t.box, box)) continue;
      const plan = [[t.corners.map(planOf)]], inside = intersect(plan, shape);
      if (!inside.length) continue;
      under.set(t, [inside, difference(plan, shape)]);
      for (const side of sidesOf(t)) if (!cuts.has(side.key)) cuts.set(side.key, crossings(side, shape));
    }
    if (!under.size) continue;
    // A triangle the area only touches may share a side that is split.
    const reach = { min_x: box.min_x - NEAR_M, min_y: box.min_y - NEAR_M, max_x: box.max_x + NEAR_M, max_y: box.max_y + NEAR_M };
    const entry = palette.push([`area:${feature.source_key}`, material]) - 1;
    ground = ground.flatMap((t) => {
      if (!boundsOverlap(t.box, reach)) return [t];
      const sides = sidesOf(t).map(({ key, turned }, k) => (cuts.get(key) ?? []).map((along) => sidePoint(t.corners, k, turned, along)));
      const made = (triangles, changes) => triangles.flatMap((corners) => split(corners, sides)).map((corners) => ({ ...t, corners, box: boxOf(corners), ...changes }));
      if (!under.has(t)) return sides.some((side) => side.length) ? made([t.corners.map(cornerOf)]) : [t];
      const [inside, outside] = under.get(t).map((region) => cut(t, region, sides, land.name));
      return [...made(inside, { feature: entry, bare: false }), ...made(outside)];
    });
  }
  const now = Map.groupBy(ground, (t) => t.part);
  return { ...land, palette, parts: land.parts.flatMap((part) => {
    const mine = now.get(part) ?? [];
    if (part.node !== "ground" || (mine.length === part.indices.length / 3 && mine.every((t) => t.feature === part.feature))) return [part];
    return [...Map.groupBy(mine, (t) => t.feature)].map(([feature, triangles]) => partOf({ ...part, feature }, triangles));
  }) };
}

const NEAR_M = 1e-6; // points nearer than this are one: the booleans round far below it (booleans.mjs)
const planOf = ({ at: [x, , z] }) => [x, -z];
const boxOf = (corners) => bounds([[corners.map(planOf)]]);
const between = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

function trianglesOf(part, bare) {
  const vertices = Array.from({ length: part.positions.length / 3 }, (_, v) => ({ at: [...part.positions.subarray(3 * v, 3 * v + 3)], normal: [...part.normals.subarray(3 * v, 3 * v + 3)] }));
  return Array.from({ length: part.indices.length / 3 }, (_, t) => {
    const corners = [...part.indices.subarray(3 * t, 3 * t + 3)].map((v) => vertices[v]);
    return { part, feature: part.feature, bare, corners, box: boxOf(corners) };
  });
}

// A triangle's sides, each named alike by both triangles on it: { key, from, to } the same way round for both, turned: not this triangle's.
const sidesOf = ({ corners }) => corners.map((a, k) => {
  const b = corners[(k + 1) % 3], [p, q] = [a.at.join(), b.at.join()], turned = p > q;
  return { key: turned ? `${q} ${p}` : `${p} ${q}`, from: turned ? b : a, to: turned ? a : b, turned };
});

// Where a shape's outline crosses a side: how far along it, in order, neither end.
function crossings({ from, to }, shape) {
  const a = planOf(from), d = planOf(to).map((v, k) => v - a[k]), length = Math.hypot(...d);
  const found = [];
  for (const ring of shape.flat()) for (const [k, p] of ring.entries()) {
    const q = ring[(k + 1) % ring.length], e = [q[0] - p[0], q[1] - p[1]], r = [p[0] - a[0], p[1] - a[1]];
    const across = d[0] * e[1] - d[1] * e[0], room = NEAR_M / Math.hypot(...e);
    const along = (r[0] * e[1] - r[1] * e[0]) / across, on = (r[0] * d[1] - r[1] * d[0]) / across;
    if (across !== 0 && on > -room && on < 1 + room && along * length > NEAR_M && (1 - along) * length > NEAR_M) found.push(along);
  }
  return found.sort((x, y) => x - y).filter((t, k, all) => k === 0 || (t - all[k - 1]) * length > NEAR_M);
}

// A corner of a triangle, or a point made in it: { at, normal, on: how far along each of the triangle's sides it lies }.
const cornerOf = (corner, k) => ({ ...corner, on: { [k]: 0, [(k + 2) % 3]: 1 } });
const sidePoint = (corners, k, turned, along) => {
  // From the side's own first end, so that both its triangles make the same point.
  const [a, b] = [corners[k], corners[(k + 1) % 3]], [from, to] = turned ? [b, a] : [a, b];
  return { at: between(from.at, to.at, along), normal: between(from.normal, to.normal, along), on: { [k]: turned ? 1 - along : along } };
};

// A region of a triangle as triangles, turned as it is.
function cut({ corners }, region, sides, name) {
  const known = [...corners.map(cornerOf), ...sides.flat()];
  const [a, b, c] = corners.map(planOf), twice = orient(a, b, c);
  const point = ([x, y]) => {
    const near = known.find((k) => Math.hypot(k.at[0] - x, -k.at[2] - y) < NEAR_M);
    if (near) return near;
    const share = [orient([x, y], b, c), orient(a, [x, y], c), orient(a, b, [x, y])].map((v) => v / twice);
    const mean = (of) => [0, 1, 2].map((k) => share.reduce((sum, v, n) => sum + v * corners[n][of][k], 0));
    const made = { at: [x, mean("at")[1], -y], normal: mean("normal"), on: {} };
    known.push(made);
    return made;
  };
  return region.filter((polygon) => area([polygon]) > 1e-9).flatMap((polygon) => {
    const { coords, roof } = triangulate(polygon, name);
    const points = Array.from({ length: coords.length / 2 }, (_, v) => point([coords[2 * v], coords[2 * v + 1]]));
    return Array.from({ length: roof.length / 3 }, (_, t) => [...roof].slice(3 * t, 3 * t + 3).map((v) => points[v]))
      .filter((t) => new Set(t).size === 3)
      .map((t) => (orient(...t.map(planOf)) * twice > 0 ? t : [t[0], t[2], t[1]]));
  });
}

// A triangle of such points, split at every crossing on its sides.
function split(t, sides) {
  for (const [k, side] of sides.entries()) for (let e = 0; e < 3; e += 1) {
    const [a, b, c] = [t[e], t[(e + 1) % 3], t[(e + 2) % 3]], ends = [a.on[k], b.on[k]].sort((x, y) => x - y);
    const p = side.find(({ on }) => on[k] > ends[0] && on[k] < ends[1]); // never, unless both ends lie on it
    if (p) return [...split([a, p, c], sides), ...split([p, b, c], sides)];
  }
  return [t];
}

// A ground part of its own triangles.
function partOf(part, triangles) {
  const ids = new Map(), positions = [], normals = [];
  const indices = triangles.flatMap(({ corners }) => corners.map(({ at, normal }) => {
    const id = [...at, ...normal].join();
    if (!ids.has(id)) {
      ids.set(id, ids.size);
      positions.push(...at);
      normals.push(...normal.map((v) => v / Math.hypot(...normal)));
    }
    return ids.get(id);
  }));
  return { ...part, positions: Float64Array.from(positions), normals: Float64Array.from(normals), indices: Int32Array.from(indices) };
}

// The level tops of the sidewalks a stage lays on its ground (road-edges.mjs groundEdges), as groundUnder reads a mesh:
// of its solids, the triangles in the colour of what the build inferred.
function walksOf(stage) {
  const vertices = [], triangles = [];
  for (const { node, positions, normals, colors, indices } of stage.parts) {
    if (node !== "pieces" || !colors) continue;
    for (let t = 0; t < indices.length; t += 3) {
      const corners = [indices[t], indices[t + 1], indices[t + 2]];
      if (!corners.every((v) => normals[3 * v + 1] > LEVEL && INFERRED.every((c, k) => Math.abs(colors[4 * v + k] - c / 255) < 1e-3))) continue;
      triangles.push({ key: "walk", corners: corners.map((v) => vertices.push({ point: [positions[3 * v] * 1000, -positions[3 * v + 2] * 1000], height: positions[3 * v + 1] }) - 1) });
    }
  }
  return { vertices, triangles };
}

/** How much deeper than the ground at its trunk a tree stands on a slope
 * (metres it climbs to the metre): so that roots ROOTS_M long meet the ground
 * downhill too. Its model reaches ROOTS_DEEP_M below its own ground already. */
const ROOTS_M = 1.3, ROOTS_DEEP_M = 0.3, SUNK_MOST_M = 2;
export const treeSunk = (slope) => Math.min(SUNK_MOST_M, Math.max(0, slope * ROOTS_M - ROOTS_DEEP_M));

/** Where street objects ({ id, kind, at (plan metres), quarter, levels,
 * radius_m, on_walk }) stand on the land in one level 1 tile, in their order: {
 * heights: [[tile id, height to a tenth of a millimetre]] by level, the finest
 * first; on the sidewalk laid there, for one with on_walk, and a tree on a
 * steep slope deeper, treeSunk }, or { water: why } for one whose disc meets the sea its quarter
 * draws. Only that quarter is read: the sea drawn past its side is not seen
 * (the sea past the place's land is: place-objects.mjs seaAt). */
export function standObjects({ dir, tile, objects }) {
  const meshes = new Map();
  const mesh = (id) => {
    if (!meshes.has(id)) {
      const { stage } = readLand(dir, parseTileId(id));
      meshes.set(id, { ...checkedSurface(stage, { name: id }), walks: walksOf(stage) });
    }
    return meshes.get(id);
  };
  return objects.map(({ id, kind, at, quarter, levels, radius_m, on_walk: onWalk }) => {
    const wet = keysInDisc(mesh(quarter), at, radius_m).find((key) => key.startsWith("sea"));
    if (wet) return { water: `the drawn water (${wet}) within ${radius_m} m of its anchor` };
    let sunk = null; // as deep at every level
    return { heights: [...levels].sort().map((level) => {
      const name = level === 0 ? quarter : tileId(tile.L, tile.x, tile.y);
      const under = groundUnder(mesh(name), at);
      if (!under) throw new Error(`street object ${id} (${kind}) at plan ${at.join(", ")}: no ground under it in tile ${name}`);
      sunk ??= kind === "tree" ? treeSunk(under.slope) : 0;
      const { vertices, triangles } = mesh(name).walks;
      const walks = onWalk ? triangles.map((t) => groundUnder({ vertices, triangles: [t] }, at)).filter((w) => w && Math.abs(w.height - under.height) < WALK_M) : [];
      const height = Math.max(under.height, ...walks.map((w) => w.height));
      return [name, Math.round((height - sunk) * 10000) / 10000];
    }) };
  });
}

/** The land's tile with its buildings: boxes ({ footprint, ... }) and solids
 * (tile-meshes.mjs tileStage's buildings and pieces), their pads, and its
 * street objects. Of the land only the paint under a pad changes. */
export function withBuildings(ground, rectMm, { buildings, pieces, pads, objects }) {
  const land = painted(ground, pads);
  if (!buildings.length && !pieces.length && !objects.length) return land;
  const own = tileStage({ palette: [], vertices: [], triangles: [], buildings, barriers: [], pieces, decks: [], objects },
    { level: land.level, rect: rectMm, skirt_m: land.skirt_m, name: land.name });
  const palette = [...land.palette];
  const first = land.parts.reduce((n, p) => (p.node === "pieces" ? Math.max(n, p.group + 1) : n), 0);
  const solids = own.parts.filter((p) => p.node === "pieces").map((p) => {
    // A building can span materials, and a material can span buildings.
    // Keep the owner on every part before the writer welds their vertices.
    const key = pieces[p.group].source_key;
    return { ...p, group: first + p.group, ...(key !== undefined && { feature: palette.push([key, p.feature]) - 1 }) };
  });
  return {
    ...land, palette, buildings: own.buildings,
    parts: [...land.parts, ...own.parts.filter((p) => p.node === "buildings"), ...solids],
    ...(land.collision && { collision: { ...own.collision, convex: [...land.collision.convex, ...own.collision.convex] } }),
    ...(own.objects && { objects: own.objects }),
    ...(own.lights && { lights: [...(land.lights ?? []), ...own.lights] }),
  };
}

export const openTiles = ({ dir, origin, materials }) => ({ dir, materials, projection: createProjection(origin) });

/** One tile as the game reads it: { glb, stage and barriers (only when
 * observed) }. Runs on a worker (tile-worker.mjs). */
export function finishTile({ dir, materials, projection }, { tile, own, observed }) {
  const { opts, stage: land, barriers } = readLand(dir, tile);
  const stage = withBuildings(land, opts.rectMm, own);
  return { glb: tileGlb(stage, { ...opts, projection, materials }), ...(observed && { opts, stage, barriers }) };
}
