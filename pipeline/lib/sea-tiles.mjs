// The open sea of a world joined from blocks (docs/WORLD.md, Building in
// blocks): flat water, made from which cells are sea and from the sides of the
// blocks beside it, so no machine is rented to build it. A tile whose cells are
// all sea is open water and has no file, unless its neighbour has a point part
// of the way along their side.

import { readFileSync } from "node:fs";

import { readTile } from "./glb-read.mjs";
import { createPlanLattice, span, tileId, tilesBeside, tilesUnder } from "./quad-grid.mjs";
import { tileStage } from "./tile-meshes.mjs";
import { tileGlb, tileLinesMm } from "./tiles3d-write.mjs";

const materials = JSON.parse(readFileSync(new URL("../../assets/materials.json", import.meta.url), "utf8")).materials;
const parse = (id) => id.split("/").map(Number);
const Q_MAX = 65535; // docs/TILES3D_FORMAT.md, Quantization
const palette = [{ key: "sea:outside", material: "water" }];

/**
 * sea: the cells ("16/<x>/<y>") to make, every built one of each T4 tile they
 * lie in; built: a Set of the world's cells, those among them; blocks: the
 * other tiles of the world, as writeWorld takes them; water: its level;
 * skirts: metres, per tile level. Returns writeWorld's tiles, T0 to T4.
 */
export function seaTiles({ sea, built, blocks, projection, water, skirts }) {
  const lattice = createPlanLattice(projection);
  const drawn = new Map(blocks.map((t) => [tileId(t.L, t.x, t.y), t]));
  const cells = sea.map(parse);
  const above = (L) => [...new Set(cells.map(([, x, y]) => tileId(L, x >> (16 - L), y >> (16 - L))))].map(parse).map(([, x, y]) => ({ L, x, y }));
  const wanted = [...cells.flatMap(([L, x, y]) => [{ L, x, y }, ...tilesUnder(L, x, y, 17), ...tilesUnder(L, x, y, 18)]), ...above(15), ...above(14)];
  return wanted.map(({ L, x, y }) => {
    const [level, rect] = [18 - L, lattice.rect(L, x, y)];
    const mesh = sheet({ L, x, y, rect, projection, built, drawn, lattice, water });
    return mesh ? { L, x, y, glb: tileGlb(tileStage(mesh, { level, rect, skirt_m: skirts[level], name: tileId(L, x, y) }), { L, x, y, rectMm: rect, projection, materials }) } : { L, x, y, openWater: true };
  });
}

// The points a drawn tile has on one of its sides, in plan mm along the side,
// which is given by the tile's true lines (tileLinesMm), as the writer stores them.
const POINTS = {
  west: (q) => q[0] === 0 && Q_MAX - q[2], east: (q) => q[0] === Q_MAX && Q_MAX - q[2],
  south: (q) => q[2] === Q_MAX && q[0], north: (q) => q[2] === 0 && q[0],
};
function pointsOn(tile, side, [low, high]) {
  if (!tile?.glb) return [];
  const along = readTile(tile.glb, tile).meshes().filter((m) => m.kind === "ground" || m.kind === "water").flatMap((m) => m.points.map((p) => POINTS[side](p.q)));
  return [...new Set(along.filter((q) => q !== false && q > 0 && q < Q_MAX))].map((q) => Math.round(low + (q / Q_MAX) * (high - low)));
}

// The water over a tile's built cells, or null where two triangles over the
// whole tile do. Every cell is a fan round its middle; along the tile's side a
// point only where the neighbour has one or a cell on either side of it ends.
function sheet({ L, x, y, rect: [west, south, east, north], projection, built, drawn, lattice, water }) {
  const n = 2 ** Math.max(0, 16 - L), M = Math.max(16, L);
  const inBuilt = (t) => built.has(tileId(16, t.x >> (M - 16), t.y >> (M - 16)));
  const at = (i, j) => inBuilt({ x: x * n + i, y: y * n + j });
  const lines = (first, k) => (n === 1 ? (k ? (first ? east : north) : first ? west : south) : first ? lattice.rect(16, x * n + k, y * n)[0] : lattice.rect(16, x * n, y * n + k)[1]);
  const steps = Array.from({ length: n }, (_, k) => k);
  const beside = tilesBeside(L, x, y);
  // Along each side, from its west or south end: row(k): the tile's own cell there.
  const sides = [
    { side: "south", facing: "north", place: (mm) => [mm, south], first: true, turn: false, row: (k) => [k, 0] },
    { side: "east", facing: "west", place: (mm) => [east, mm], first: false, turn: false, row: (k) => [n - 1, k] },
    { side: "north", facing: "south", place: (mm) => [mm, north], first: true, turn: true, row: (k) => [k, n - 1] },
    { side: "west", facing: "east", place: (mm) => [west, mm], first: false, turn: true, row: (k) => [0, k] },
  ].map((side) => {
    const line = (k) => lines(side.first, k);
    const cell = (k) => at(...side.row(k));
    const [low, high] = [line(0), line(n)], axis = side.first ? 0 : 1;
    const ends = steps.filter((k) => k && cell(k - 1) !== cell(k)).map(line);
    // The cells beyond the side, each with where along it it begins.
    const out = steps.flatMap((k) => { const [i, j] = side.row(k); return tilesBeside(M, x * n + i, y * n + j)[side.side]; });
    const begins = out.filter((t, k) => k && inBuilt(out[k - 1]) !== inBuilt(t)).map((t) => lattice.rect(M, t.x, t.y)[axis]);
    // A widened tile meets two there, whose corner is on its side.
    const [, second] = beside[side.side];
    if (second && out.some(inBuilt)) begins.push(lattice.rect(L, second.x, second.y)[axis]);
    const theirs = beside[side.side].flatMap((t) => {
      const edges = tileLinesMm(L, t.x, t.y, projection), [from, to] = [edges[axis], edges[axis + 2]];
      // A wider neighbour rounds this tile's corner to its own steps, and reaches past it.
      const step = side.first && span(L, t.y) > span(L, y) ? Math.ceil((to - from) / Q_MAX) : 0;
      return pointsOn(drawn.get(tileId(L, t.x, t.y)), side.facing, [from, to]).filter((mm) => mm > low + step && mm < high - step);
    });
    return { ...side, cell, line, points: [...new Set([low, high, ...ends, ...begins, ...theirs])].sort((a, b) => a - b) };
  });
  if (sides.every(({ points }) => points.length === 2) && steps.every((i) => steps.every((j) => at(i, j)))) return null;

  const vertices = [], index = new Map(), triangles = [];
  const vertex = (point) => {
    const key = String(point);
    if (!index.has(key)) index.set(key, vertices.push({ point, height: water }) - 1);
    return index.get(key);
  };
  const middle = ([i, j]) => vertex([[true, i], [false, j]].map(([first, k]) => Math.round((lines(first, k) + lines(first, k + 1)) / 2)));
  const corner = (i, j) => [lines(true, i), lines(false, j)];
  const face = (turn, a, b, c) => triangles.push({ key: "sea:outside", corners: turn ? [a, c, b] : [a, b, c] });
  // Between two cells, or a cell and nothing, inside the tile.
  const onSide = new Set(sides.flatMap(({ points, place }) => points.map((mm) => String(place(mm)))));
  const drawnAt = ([px, py]) => (px !== west && px !== east && py !== south && py !== north) || onSide.has(String([px, py]));
  for (const i of steps) for (const j of steps) {
    if (!at(i, j)) continue;
    for (const [a, b, u, v] of [[[i, j], [i + 1, j], i, j - 1], [[i + 1, j], [i + 1, j + 1], i + 1, j], [[i + 1, j + 1], [i, j + 1], i, j + 1], [[i, j + 1], [i, j], i - 1, j]]) {
      if (u < 0 || v < 0 || u >= n || v >= n) continue;
      if (!at(u, v)) face(false, middle([i, j]), vertex(corner(...a)), vertex(corner(...b)));
      else if (drawnAt(corner(...a))) face(false, middle([i, j]), vertex(corner(...a)), middle([u, v]));
    }
  }
  // Along the sides: from the points on the side to the middles of its cells.
  for (const { cell, points, place, line, turn, row } of sides) {
    for (let k = 0; k < n; k += 1) {
      if (!cell(k)) continue;
      const first = k;
      while (k + 1 < n && cell(k + 1)) k += 1;
      const run = points.filter((mm) => mm >= line(first) && mm <= line(k + 1));
      let m = first;
      for (let p = 0; p + 1 < run.length; p += 1) {
        // The next middle is due once the points have passed the line between the two cells.
        while (m < k && run[p] >= line(m + 1)) { if (!drawnAt(place(line(m + 1)))) face(turn, vertex(place(run[p])), middle(row(m + 1)), middle(row(m))); m += 1; }
        face(turn, vertex(place(run[p])), vertex(place(run[p + 1])), middle(row(m)));
        while (m < k && run[p + 1] > line(m + 1)) { face(turn, vertex(place(run[p + 1])), middle(row(m + 1)), middle(row(m))); m += 1; }
      }
    }
  }
  return { vertices, triangles, palette, buildings: [], barriers: [], pieces: [], decks: [] };
}
