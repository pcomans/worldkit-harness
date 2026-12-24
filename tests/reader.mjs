// The tests' readers: the real build's world tree (treeTiles,
// readTreeTile: its tiles read with the build's own reader of the format,
// pipeline/lib/glb-read.mjs, and put in the place frame), and the ground
// partition's cells as triangles (groundTriangles, for tests of the
// partition, tests/helpers.mjs).

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { BARRIER_CLASSES } from "../pipeline/lib/classify.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb, FORMAT_VERSION } from "../pipeline/lib/tiles3d-write.mjs";
import { waterRecipe } from "../pipeline/lib/open-water.mjs";
import { readTile, readSubtree } from "../pipeline/lib/glb-read.mjs";
import { boxesOfTriangles } from "../pipeline/lib/jagged-tops.mjs";
import { contentUri, gridX, tileBounds, tileId, tileLonLat, tileSizeM } from "../pipeline/lib/quad-grid.mjs";

// The partition's owner codes for a cell outside the place and a cut cell.
const GROUND_OUTSIDE = 0xffff;
const GROUND_CUT = 0xfffe;

// A ground's height at grid vertex (column, row) of its chunk, rows north
// to south from the chunk's north edge; −1 and n + 1 are the apron.
export const vertexHeight = ({ n, heights }, column, row) => heights[(row + 1) * (n + 3) + column + 1];

// The height at a point of cell (c, r), u and v millimetres east and north
// of its south-west corner, g·1000 = G: barycentric on the cell's terrain
// triangle, whose diagonal runs from the south-west to the north-east
// corner. The weights are whole millimetres and the sum runs in one order,
// so a point on a cell's side gets the same bits from both cells.
export function heightIn(ground, c, r, u, v, G) {
  const [sw, se, ne, nw] = [[c, r + 1], [c + 1, r + 1], [c + 1, r], [c, r]].map(([column, row]) => vertexHeight(ground, column, row));
  if (u >= v) return ((G - u) * sw + (u - v) * se + v * ne) / G;
  return ((G - v) * sw + (v - u) * nw + u * ne) / G;
}

// Every ground triangle of a chunk at (x, z), cells g metres: [{ palette,
// mm, points }], mm the corners [east, north] in absolute integer
// millimetres, points the corners in world [x, y, z]; counter-clockwise
// from above. An uncut cell is its owner's two terrain triangles.
export function groundTriangles({ n, owner, cuts, ...ground }, x, z, g) {
  const G = Math.round(g * 1000);
  const triangles = [];
  let cut = 0;
  owner.forEach((code, cell) => {
    if (code === GROUND_OUTSIDE) return;
    const [c, r] = [cell % n, Math.floor(cell / n)];
    // The cell's south-west corner in absolute millimetres (north up).
    const [east0, north0] = [(x * n + c) * G, -(z * n + r + 1) * G];
    const cellTriangles = code === GROUND_CUT ? cuts[cut++] : [
      { palette: code, corners: [[0, 0], [G, 0], [G, G]] },
      { palette: code, corners: [[0, 0], [G, G], [0, G]] },
    ];
    for (const { palette, corners } of cellTriangles) {
      triangles.push({
        palette,
        mm: corners.map(([u, v]) => [east0 + u, north0 + v]),
        points: corners.map(([u, v]) => [(east0 + u) / 1000, heightIn({ n, ...ground }, c, r, u, v, G), -(north0 + v) / 1000]),
      });
    }
  });
  return triangles;
}

// A far mesh's triangles: [{ palette, mm, points }] as groundTriangles
// gives them (mm: plan corners [east, north] in absolute millimetres,
// counter-clockwise; points: world [x, y, z]), for a tile at (x, z) of
// `size` metres.
export function meshTriangles({ positions, groups, indices }, x, z, size) {
  const [west, north] = [Math.round(x * size * 1000), -Math.round(z * size * 1000)];
  const palette = groups.flatMap((count, entry) => new Array(count).fill(entry));
  return indices.map((corners, k) => ({
    palette: palette[k],
    mm: corners.map((i) => [west + positions[i][0], north - positions[i][2]]),
    points: corners.map((i) => [(west + positions[i][0]) / 1000, positions[i][1] / 1000, (positions[i][2] - north) / 1000]),
  }));
}

const Q_MAX = 65535;
// Linear to sRGB (the inverse of tiles3d-write.mjs srgbToLinear).
const srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const BARRIER = /^barriers_(.+)$/u;

// Triangles cut into pieces joined by shared points (exact decoded
// positions): lists of triangle indices, in first-seen order.
function joined(triangles) {
  const parent = triangles.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const at = new Map();
  triangles.forEach((tri, i) => {
    for (const p of tri) {
      const k = p.join(",");
      if (at.has(k)) parent[find(i)] = find(at.get(k));
      else at.set(k, i);
    }
  });
  const groups = new Map();
  triangles.forEach((_, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  });
  return [...groups.values()];
}

// A tile's barrier boxes, told apart (the tile keeps no box's index) by the
// one reader of them, pipeline/lib/jagged-tops.mjs boxesOfTriangles: each
// box its two long sides that its ends join, its thickness its class's.
// Lists of triangle indices; a triangle on no box, or on two, is refused.
function boxGroups(triangles, barrierClass, where) {
  const known = BARRIER_CLASSES[barrierClass];
  if (!known) throw new Error(`${where}: barriers of class ${barrierClass}, not one the build draws`);
  const positions = triangles.flatMap((t) => t.points);
  const { boxes, unread } = boxesOfTriangles(positions, triangles.map((_, i) => [3 * i, 3 * i + 1, 3 * i + 2]), known.thickness_m);
  if (unread > 0) throw new Error(`${where}: ${unread} ${barrierClass} triangle(s) on no box or on two: not boxes this reader can tell apart`);
  return boxes.map((box) => box.triangles);
}

// A tile's buildings, their triangles told apart (the tile keeps no
// building's index, only its triangles: tile-meshes.mjs draws each a box,
// walls on its rings from its base to its top, a roof and at T0 and T1 an
// underside). Each triangle's part is its stored normal's (`facing`:
// "wall", "up" a roof, "down" an underside), never its decoded corners':
// the 16-bit step moves each corner up to half a step, so a roof sliver
// thinner than a step can read back turned over or flat
// (docs/TILES3D_FORMAT.md, Normals). A wall quad's two triangles are
// joined by its slanting edge (no other wall has it: not the one back to
// back with it, nor one of a box standing on it); a roof's triangles (an
// underside's) by the edges inside it, not its rings' (two buildings side
// by side share a ring edge; an edge a taller part's wall stands on is
// inside the roof, as the far levels draw a building in bands); a roof
// joins the walls whose top edge is its ring edge (an underside those
// whose bottom edge it is) and that run along it the other way round
// (the writer winds each box's faces one way round from outside, so a
// building's own wall and roof meet on an edge each runs the other way,
// and a wall back to back with it runs the roof's way). Lists of triangle
// indices, in first-seen order.
function buildingGroups(triangles, facing) {
  const parent = triangles.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (i, j) => {
    parent[find(i)] = find(j);
  };
  const key = (p, q) => [p.join(","), q.join(",")].sort().join("|");
  const info = triangles.map(({ points: [a, b, c] }) => {
    const edges = [[a, b], [b, c], [c, a]].map(([p, q]) => ({ p, q, key: key(p, q), from: p.join(","), level: p[1] === q[1], upright: p[0] === q[0] && p[2] === q[2] }));
    return { edges, lo: Math.min(a[1], b[1], c[1]), hi: Math.max(a[1], b[1], c[1]) };
  });
  // Walls: joined by their slanting edges (a quad's diagonal, from its
  // base); their level edges are ring edges, and so is a sloped roof's
  // wall top (slanting, wholly above the wall's base: docs/HEIGHTS.md,
  // Roof shapes).
  const byEdge = new Map();
  const ringEdge = new Map(); // level edge key -> [{ wall triangle, the corner it runs from }]
  info.forEach((t, i) => {
    if (facing[i] !== "wall") return;
    for (const e of t.edges) {
      if (e.upright) continue;
      const slopedTop = !e.level && Math.min(e.p[1], e.q[1]) > t.lo;
      if (e.level || slopedTop) {
        if (!ringEdge.has(e.key)) ringEdge.set(e.key, []);
        ringEdge.get(e.key).push({ w: i, from: e.from, slopedTop });
      } else {
        if (!byEdge.has(e.key)) byEdge.set(e.key, []);
        byEdge.get(e.key).push(i);
      }
    }
  });
  for (const list of byEdge.values()) for (const j of list.slice(1)) join(list[0], j);
  // Roofs and undersides: joined by their edges inside them (no wall's), each facing its own way.
  const inner = new Map();
  info.forEach((t, i) => {
    if (facing[i] === "wall") return;
    for (const e of t.edges) {
      // The walls with this edge as their top (for a roof) or bottom (an underside): it is a ring edge
      // of this roof; a wall standing on it (a taller part's) leaves it inside the roof.
      const walls = (ringEdge.get(e.key) ?? []).filter(({ w, slopedTop }) => (slopedTop ? facing[i] === "up" : (facing[i] === "up" ? info[w].hi : info[w].lo) === e.p[1]));
      if (walls.length) {
        // Joined to those running along it the other way round (its own building's).
        for (const { w, from } of walls) if (from !== e.from) join(i, w);
        continue;
      }
      const k = `${facing[i]}|${e.key}`;
      if (inner.has(k)) join(i, inner.get(k));
      else inner.set(k, i);
    }
  });
  const groups = new Map();
  triangles.forEach((_, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  });
  return [...groups.values()];
}

// A building's rings from its walls (tile-meshes.mjs: a wall quad on each
// ring edge, base to top): the plan edges of its walls (`facing`, as
// buildingGroups has it), each once, walked round into rings ([x, z] world
// plan, as the tile has them). A point where other than two edges meet
// (rings touching, or a wall missing) is refused.
function wallRings(triangles, facing, where) {
  const next = new Map();
  const link = (a, b) => {
    const k = a.join(",");
    if (!next.has(k)) next.set(k, { p: a, to: new Map() });
    next.get(k).to.set(b.join(","), b);
  };
  for (const [i, { points }] of triangles.entries()) {
    if (facing[i] !== "wall") continue; // a roof or underside triangle
    const plan = [...new Map(points.map(([x, , z]) => [`${x},${z}`, [x, z]])).values()];
    if (plan.length !== 2) throw new Error(`${where}: an upright triangle on ${plan.length} plan points, not a wall's two`);
    link(plan[0], plan[1]);
    link(plan[1], plan[0]);
  }
  for (const { p, to } of next.values()) if (to.size !== 2) throw new Error(`${where}: ${to.size} wall edges meet at plan ${p[0]}, ${-p[1]}: not a building's rings`);
  const rings = [];
  const seen = new Set();
  for (const [start, { p }] of next) {
    if (seen.has(start)) continue;
    const ring = [];
    let [prev, at, point] = [null, start, p];
    while (!seen.has(at)) {
      seen.add(at);
      ring.push(point);
      const step = [...next.get(at).to].find(([k]) => k !== prev);
      [prev, at, point] = [at, step[0], step[1]];
    }
    rings.push(ring);
  }
  return rings;
}

/**
 * One tile of the world tree, (L, x, y), read through the place's
 * `projection` (createProjection of its origin): each point decoded by the
 * tile's address to longitude and latitude (quad-grid.mjs tileLonLat, the
 * format's angles), then planned with projection.toPlan, in the place
 * frame: world metres [x east, y up, z = −north]. Returns
 * { triangles: [{ kind ("ground" | "water"), key, material, skirt, points }]
 * (skirt: a triangle on one side of the tile's rectangle, all three points
 * on it: the skirts hung under every tile edge; each triangle in file
 * order, counter-clockwise in plan (x east, north up) when it faces up,
 * as the old tiles' were), buildings, barriers,
 * pieces, decks: [{ triangles: [{ points, key, material, roughness, metallic
 * (its glTF material's), colour ([r, g, b] sRGB bytes: a piece's or
 * deck's; else null) }], plan: [[x, z]]
 * (its points' plan positions, each once), base_m, top_m }] (a solid: its
 * triangles joined by shared points; a building: as buildingGroups tells
 * them apart, with rings [[[x, z]]] from its walls, outer ring and holes; a
 * barrier has barrier_class) }, rect (planBox: the tile's corners' plan
 * box, whole mm, for bounds only) and steps: { [mesh kind]: [east, up,
 * north] } in metres, each node's 16-bit step (KHR_mesh_quantization):
 * the tile's plan width and height (rect) times n over 65535 on each plan
 * axis, its own height range over 65535 up. A point read back lies within
 * half a step of where the build put it, on each axis.
 * kinds: the mesh kinds to read, the rest skipped (null: every kind).
 */
export function readTreeTile(bytes, { L, x, y, projection, kinds = null }) {
  if (typeof projection?.toPlan !== "function") throw new Error(`tile ${tileId(L, x, y)}: read with the place's projection (a tile is decoded by its address to longitude and latitude, then planned), none given`);
  const tile = readTile(bytes, { L, x, y });
  const rect = planBox(L, x, y, projection);
  const [w, s, e, n] = rect;
  const { W, H } = tileSizeM(L, y);
  const lonLat = tileLonLat(L, x, y);
  // Tile frame (metres from its north-west corner; x east, y up, z south) to the Earth, then to the place frame.
  const world = (p) => {
    const [east, north] = projection.toPlan(lonLat(p[0], p[2]));
    return [east, p[1], -north];
  };
  const out = { triangles: [], buildings: [], barriers: [], pieces: [], decks: [], rect, steps: {} };
  for (const m of tile.meshes()) {
    if (kinds && !kinds.includes(m.kind)) continue;
    out.steps[m.kind] = [(m.scale[0] / W) * ((e - w) / 1000), m.scale[1], (m.scale[2] / H) * ((n - s) / 1000)];
    if (m.kind === "ground" || m.kind === "water") {
      for (const prim of m.primitives) {
        if (!prim.feature_ids) throw new Error(`tile ${tileId(L, x, y)}: a ${m.kind} primitive without feature ids`);
        for (let t = 0; t < prim.indices.length; t += 3) {
          const v = [0, 1, 2].map((k) => prim.indices[t + k]);
          const q = v.map((i) => [prim.q[3 * i], prim.q[3 * i + 2]]);
          const side = [0, 1].some((a) => [0, Q_MAX].some((edge) => q.every((c) => c[a] === edge)));
          const feature = tile.features[prim.feature_ids[v[0]]];
          out.triangles.push({ kind: m.kind, key: feature.key, material: feature.material, skirt: side, points: v.map((i) => world([prim.p[3 * i], prim.p[3 * i + 1], prim.p[3 * i + 2]])) });
        }
      }
      continue;
    }
    const barrier = BARRIER.exec(m.kind);
    const list = barrier ? out.barriers : out[m.kind];
    if (!list) throw new Error(`tile ${tileId(L, x, y)}: a mesh node of kind ${m.kind}, not one this reader knows`);
    const tris = [];
    const facing = []; // a building triangle's part, from its stored normal (buildingGroups)
    const drawn = tile.json.meshes[tile.json.nodes.find((node) => node.name === `${m.kind}_0`).mesh].primitives;
    for (const [k, prim] of m.primitives.entries()) {
      // A piece's or deck's vertex colours (COLOR_0, linear, unsigned short): back to sRGB bytes.
      const rgba = drawn[k].attributes.COLOR_0 === undefined ? null : tile.accessor(drawn[k].attributes.COLOR_0);
      const colour = (v) => (rgba ? [0, 1, 2].map((c) => Math.round(srgb(rgba[4 * v + c] / 65535) * 255)) : null);
      // The stored normals' up components (NORMAL, normalized BYTE): 0 a wall's, above 0 a roof's, below an underside's.
      const up = m.kind === "buildings" ? tile.accessor(drawn[k].attributes.NORMAL) : null;
      for (let t = 0; t < prim.indices.length; t += 3) {
        const key = tile.features[prim.feature_ids[prim.indices[t]]].key;
        tris.push({ key, material: prim.material.name, roughness: prim.material.roughness, metallic: prim.material.metallic, colour: colour(prim.indices[t]), points: [0, 1, 2].map((k) => world([prim.p[3 * prim.indices[t + k]], prim.p[3 * prim.indices[t + k] + 1], prim.p[3 * prim.indices[t + k] + 2]])) });
        if (!up) continue;
        const ys = [0, 1, 2].map((c) => up[3 * prim.indices[t + c] + 1]);
        const part = ys.every((v) => v === 0) ? "wall" : ys.every((v) => v > 0) ? "up" : ys.every((v) => v < 0) ? "down" : null;
        if (!part) throw new Error(`tile ${tileId(L, x, y)}: a building triangle whose corners' stored normals point up ${ys.join(", ")}: not one wall's, roof's or underside's`);
        facing.push(part);
      }
    }
    for (const group of m.kind === "buildings" ? buildingGroups(tris, facing) : barrier ? boxGroups(tris, barrier[1], `tile ${tileId(L, x, y)}`) : joined(tris.map((t) => t.points))) {
      const triangles = group.map((i) => tris[i]);
      const points = triangles.flatMap((t) => t.points);
      const plan = [...new Map(points.map(([px, , pz]) => [`${px},${pz}`, [px, pz]])).values()];
      const heights = points.map((p) => p[1]);
      const extra = barrier ? { barrier_class: barrier[1] } : m.kind === "buildings" ? { rings: wallRings(triangles, group.map((i) => facing[i]), `tile ${tileId(L, x, y)}, a building`) } : {};
      list.push({ ...extra, triangles, plan, base_m: Math.min(...heights), top_m: Math.max(...heights) });
    }
  }
  return out;
}

// Joined components can include triangles from a neighbour on a shared wall.
export function pieceTriangles(tile, key) {
  return tile.pieces.flatMap((p) => p.triangles.filter((t) => t.key === key));
}

/**
 * A tile's plan box: [west, south, east, north] plan mm (whole), the least
 * and greatest of its four corners through `projection`. For bounds and
 * steps only; points are decoded by the address (readTreeTile).
 */
export function planBox(L, x, y, projection) {
  const { west, south, east, north } = tileBounds(L, x, y);
  const corners = [[west, south], [east, south], [east, north], [west, north]].map((c) => projection.toPlan(c));
  const es = corners.map((c) => c[0]);
  const ns = corners.map((c) => c[1]);
  return [Math.min(...es), Math.min(...ns), Math.max(...es), Math.max(...ns)].map((v) => Math.round(v * 1000));
}

/**
 * Every tile of the world tree in `out` (<out>/tiles/, written by the
 * build) at tile level T (0 to 4), read with readTreeTile through the
 * place's `projection` (required; no world.json is read):
 * [{ id, L, x, y, ...tile }], sorted by id. Refuses a tree with no tile
 * at that level.
 */
export function treeTiles(out, { T = 0, projection } = {}) {
  if (!Number.isInteger(T) || T < 0 || T > 4) throw new Error(`treeTiles: tile level T${T}: T0 to T4 only`);
  if (typeof projection?.toPlan !== "function") throw new Error(`treeTiles: ${out}: read with the place's projection (its tiles are decoded by their address, then planned), none given`);
  const L = 18 - T;
  const tiles = [];
  const base = join(out, "tiles");
  const world = JSON.parse(readFileSync(join(base, "tileset.json"))).metadata.properties;
  if (world.format_version !== FORMAT_VERSION) throw Error("Unexpected world format_version " + world.format_version);
  const d = L - 14, side = 2 ** d;
  for (const root of ["w", "e"]) {
    const dir = join(base, root, "s", "14");
    if (!existsSync(dir)) continue;
    for (const ix of readdirSync(dir)) for (const file of readdirSync(join(dir, ix))) {
      const page = readSubtree(readFileSync(join(dir, ix, file)));
      for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) {
        if (!page.available(d, i, j)) continue;
        const x = gridX(root, L, Number(ix) * side + i), y = parseInt(file, 10) * side + j;
        const glb = page.content(d, i, j) ? readFileSync(join(base, contentUri(L, x, y)))
          : waterBytes(L, x, y, projection, waterRecipe(page, d, i, j, world));
        const tile = { id: tileId(L, x, y), L, x, y, ...readTreeTile(glb, { L, x, y, projection }) };
        if (!page.content(d, i, j)) tile.waterBytes = glb;
        tiles.push(tile);
      }
    }
  }
  if (tiles.length === 0) throw new Error(`${join(out, "tiles")}: no T${T} tile in the world tree`);
  return tiles.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// Feed generated water to the same triangle and shared-side checks as files.
const materials = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url))).materials;
function waterBytes(L, x, y, projection, { height, skirt }) {
  const rect = planBox(L, x, y, projection);
  const [w, s, e, n] = rect, key = "sea:outside";
  const mesh = {
    vertices: [[w,s], [e,s], [e,n], [w,n]].map(point => ({ point, height })),
    triangles: [[0,1,2], [0,2,3]].map(corners => ({ key, corners })),
    palette: [{ key, material: "water" }], buildings: [], barriers: [],
  };
  const stage = tileStage(mesh, { rect, level: 18 - L, skirt_m: skirt });
  return tileGlb(stage, { L, x, y, projection, materials, rectMm: rect });
}
