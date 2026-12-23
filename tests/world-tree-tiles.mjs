// Made-up tiles for world_tree_test's build section (PHP-218), written by the
// build's writer (pipeline/lib/tiles3d-write.mjs tileGlb: meshopt-compressed,
// the one tile format; GDScript cannot write it). Each tile is given by its
// 16-bit quantized positions (q, 0 to 65535 over the tile's rectangle grown
// by n tiles: docs/TILES3D_FORMAT.md, Positions) so the test knows exactly
// where they must land; the writer quantizes them back to those q. No real
// place: the tiles are in made-up cell 16/1000/40000 (world_tree_test's
// WEST_CELL). Usage (from the repository root):
//   node tests/world-tree-tiles.mjs <out>
// writes <out>/<name>.glb for each tile below and prints their names.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const [out, ...rest] = process.argv.slice(2);
if (!out || rest.length) throw new Error("usage: node tests/world-tree-tiles.mjs <out>");
const { createProjection } = await import(join(repo, "pipeline/lib/projection.mjs"));
const { tileBounds } = await import(join(repo, "pipeline/lib/quad-grid.mjs"));
const { tileGlb } = await import(join(repo, "pipeline/lib/tiles3d-write.mjs"));
const materials = JSON.parse(readFileSync(join(repo, "game/materials.json"), "utf8")).materials;

const CELL = [1000, 40000];
const Q = 65535;
const I = 4 * CELL[0] + 1;
const J = 4 * CELL[1] + 2;
const c = tileBounds(16, ...CELL);
const projection = createProjection({ lon: (c.west + c.east) / 2, lat: (c.south + c.north) / 2 });
const rectOf = (x, y) => {
  const t = tileBounds(18, x, y);
  return [Math.round(projection.toPlan([t.west, 0])[0] * 1000), Math.round(projection.toPlan([0, t.south])[1] * 1000), Math.round(projection.toPlan([t.east, 0])[0] * 1000), Math.round(projection.toPlan([0, t.north])[1] * 1000)];
};

// One level-0 tile (x, y): parts [{ node, material, q: [[qx, qz], ...] (n
// tiles grown), y: [height m per vertex], tris: glTF counter-clockwise from
// above, normal, skirt, colour? (sRGB 0 to 1: a record part in the
// vertex-coloured material `piece`, every vertex that colour), roughness?,
// metallic?, group? (a record's group, -1 none), hull? (its points its
// convex collision shape: a box's, level 0) }]; collision for ground (its
// collision mesh: the triangles less the skirts').
function tile(x, y, parts, { n = 0, collide = true } = {}) {
  const rect = rectOf(x, y);
  const [w0, s0, e0, n0] = rect;
  const span = 2 * n + 1;
  const palette = [];
  const convex = [];
  const stage = parts.map((p) => {
    const positions = [];
    p.q.forEach(([qx, qz], k) => {
      const u = (qx * span) / Q - n;
      const v = (qz * span) / Q - n;
      positions.push((w0 + u * (e0 - w0)) / 1000, p.y[k], (v * (n0 - s0) - n0) / 1000);
    });
    // The writer takes Godot's clockwise and writes glTF's counter-clockwise.
    const indices = p.tris.flatMap(([a, b, cc]) => [a, cc, b]);
    const normals = p.q.flatMap(() => p.normal ?? [0, 1, 0]);
    const group = p.group ?? -1;
    if (p.hull) convex.push({ node: p.node, group, points: positions });
    if (p.colour) {
      const own = Object.fromEntries(["roughness", "metallic"].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
      return { node: p.node, feature: p.material, group, positions, normals, indices, colors: p.q.flatMap(() => [...p.colour, 1]), ...own };
    }
    if (!palette.some((e) => e[1] === p.material)) palette.push([`made-up ${p.material}`, p.material]);
    return { node: p.node, feature: palette.findIndex((e) => e[1] === p.material), group, positions, normals, indices, ...(p.skirt ? { skirt: true } : {}) };
  });
  return tileGlb({ level: 0, palette, parts: stage, ...(collide ? { collision: { convex } } : {}) }, { L: 18, x, y, rectMm: rect, projection, materials });
}

const flat = (h, q) => q.map(() => h);
// A closed box from q (x0, z0) to (x1, z1), y0 to y1 m: its eight corners
// (bottom then top, each north-west, north-east, south-east, south-west in
// q) and twelve triangles.
const boxPart = ([x0, z0, x1, z1], [y0, y1], extra) => ({
  node: "buildings",
  q: [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0], [x1, z0], [x1, z1], [x0, z1]],
  y: [y0, y0, y0, y0, y1, y1, y1, y1],
  tris: [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]],
  ...extra,
});
const corners = [[0, 0], [0, Q], [Q, 0], [Q, Q]];
const ground = (q, tris, h, extra = {}) => ({ node: "ground", material: "terrain", q, y: flat(h, q), tris, ...extra });
const tiles = {
  // Flat ground at 12.5 m over the whole tile: two triangles (north-west,
  // south-west, north-east, south-east; z is south).
  ground: tile(I, J, [ground(corners, [[0, 1, 2], [2, 1, 3]], 12.5)]),
  // The same two triangles, one of them a skirt: drawn 2, collided 1.
  less: tile(I, J, [ground(corners.slice(0, 3), [[0, 1, 2]], 12.5), ground([[Q, 0], [0, Q], [Q, Q]], [[0, 1, 2]], 12.5, { skirt: true })]),
  // Shared sides: a point on (i, j)'s east side and on (i + 1, j)'s west side
  // at the same q; on (i, j)'s south side and (i, j - 1)'s north side.
  "side-west": tile(I, J, [ground([[Q, 23456], [40000, 40000], [Q, 1]], [[0, 1, 2]], 3)]),
  "side-east": tile(I + 1, J, [ground([[0, 23456], [0, 1], [30000, 40000]], [[0, 1, 2]], 3)]),
  "side-north": tile(I, J, [ground([[34567, Q], [1, Q], [30000, 30000]], [[0, 1, 2]], 3)]),
  "side-south": tile(I, J - 1, [ground([[34567, 0], [30000, 30000], [1, 0]], [[0, 1, 2]], 3)]),
  // A record's mesh over the rectangle grown by n = 1: its q 0 and 65535 a
  // whole tile beyond the tile's sides; heights from 3 m.
  grown: tile(I, J, [{ node: "buildings", material: "building", q: [[0, 0], [0, Q], [Q, 0]], y: [3, 3, 3], tris: [[0, 1, 2]] }], { n: 1, collide: false }),
  // Two building boxes' roofs (format version 5): one in the building
  // material, no colours; one with its own colour (sRGB 180, 90, 60), drawn
  // in the vertex-coloured piece material with its own roughness.
  coloured: tile(I, J, [
    { node: "buildings", material: "building", q: [[1000, 1000], [1000, 9000], [9000, 1000]], y: [6, 6, 6], tris: [[0, 1, 2]] },
    { node: "buildings", material: "piece", q: [[20000, 20000], [20000, 29000], [29000, 20000]], y: [9, 9, 9], tris: [[0, 1, 2]], colour: [180 / 255, 90 / 255, 60 / 255], roughness: 0.4 },
  ], { collide: false }),
  // Level 0 with collision: a plain box (group 0) and a box with its own
  // colour (group 1, sRGB 180, 90, 60, the piece material), each with its
  // convex hull of its eight corners, which the game reads from that box's
  // own primitive (PHP-222 branch 1: a coloured box beside its T0 hull).
  "coloured-hull": tile(I, J, [
    boxPart([1000, 1000, 9000, 9000], [4, 10], { material: "building", group: 0, hull: true }),
    boxPart([20000, 20000, 29000, 29000], [5, 17], { material: "piece", group: 1, hull: true, colour: [180 / 255, 90 / 255, 60 / 255], roughness: 0.4 }),
  ]),
  // A normal (0.6, 0.8, 0) on ground whose heights span 65.535 m (s_y
  // 0.001, near s_x and s_z, as the 8-bit stored normal needs to keep it).
  normals: tile(I, J, [{ node: "ground", material: "terrain", q: [[0, 0], [0, 100], [100, 0]], y: [3, 3, 3 + 0.001 * Q], tris: [[0, 1, 2]], normal: [0.6, 0.8, 0] }]),
};
mkdirSync(out, { recursive: true });
// Reference sheets use the ordinary GLB writer, including its quantization
// of heights and double-sided skirts. Compare with Godot at every level.
const { tileStage } = await import(join(repo, "pipeline/lib/tile-meshes.mjs"));
const { createPlanLattice } = await import(join(repo, "pipeline/lib/quad-grid.mjs"));
for (const [level, skirt_m] of [0.55, 0.55, 1.2, 1.2, 2.4].entries()) {
  const L = 18 - level, x = I >> level, y = J >> level;
  const rect = createPlanLattice(projection).rect(L, x, y);
  const [w, s, e, n] = rect, key = "sea:outside";
  const stage = tileStage({
    palette: [{ key, material: "water" }], buildings: [], barriers: [],
    vertices: [[w,s], [e,s], [e,n], [w,n]].map(point => ({ point, height: 1.23454 })),
    triangles: [[0,1,2], [0,2,3]].map(corners => ({ key, corners })),
  }, { rect, skirt_m, level });
  tiles[`water-${level}`] = tileGlb(stage, { L, x, y, projection, rectMm: rect, materials });
}

for (const [name, bytes] of Object.entries(tiles)) writeFileSync(join(out, `${name}.glb`), bytes);
console.log(JSON.stringify({ tiles: Object.keys(tiles), cell: `16/${CELL.join("/")}` }));
