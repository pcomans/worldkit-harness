// Land and water alone from heights that cover the Earth (world-terrain.mjs): no map, no buildings. Every tile of it,
// large or small, is cut from one surface: an even grid of points, a T0 tile's width apart. Beside built ground its
// edge is the built ground's own (docs/BARE_LAND.md).
import { createPlanLattice, span, tileBounds, tileId, tilesBeside, tilesRound, tilesUnder } from "./quad-grid.mjs";
import { metresPerDegree, createProjection } from "./projection.mjs";
import { MATERIALS, tileStage } from "./tile-meshes.mjs";
import { tileGlb } from "./tiles3d-write.mjs";

/** Steps along a cell's side (T2), so 16 along a T4 tile's: a little less than the heights' own 90 m. */
const STEPS = 4;
const Q_MAX = 65535;
const KEYS = { land: "bare_land", lake: "area_water", "sea:outside": "water", skirt: "skirt" };
const palette = Object.entries(KEYS).map(([key, material]) => ({ key, material }));
/** No built ground anywhere. */
const NOWHERE = { built: () => false, land: () => false, corner: () => null };

/**
 * The bare part of tile (L, x, y), L 14 to 16: its cells that are not built. terrain.at(lon, lat): { height, water },
 * in the world's own heights; water: the sea's height; city: what is built (built-ground.mjs), left out: nothing.
 * Returns { openWater: true } or { stage, rect, projection } as tileGlb takes them. What is beside it decides its edge:
 * built ground has the same points there at the same heights, other bare ground the points of the grid, or the ends
 * alone where all between them is sea, as open sea has.
 */
export function barePart({ L, x, y, terrain, water, skirt, city = NOWHERE }) {
  const { west, south, east, north } = tileBounds(L, x, y), middle = (south + north) / 2, cells = 2 ** (16 - L), N = STEPS * cells;
  const seen = new Map();
  /** What is at (i, j), in steps from the south-west corner; halves too. */
  const at = (i, j) => {
    const key = `${i},${j}`;
    if (!seen.has(key)) {
      const p = terrain.at(west + ((east - west) * i) / N, south + ((north - south) * j) / N), sea = p.water === 1;
      seen.set(key, { i, j, height: sea ? water : p.height, kind: p.water });
    }
    return seen.get(key);
  };
  const open = (a, b) => !city.built(x * cells + a, y * cells + b);
  /** The same, or where built ground touches the point its height there, at this level. */
  const end = (i, j) => { const built = city.corner(L, (x * N + i) * span(L, y), y * N + j); return built ? { i, j, ...built } : at(i, j); };

  // The edge, in runs along one line: each beside built ground, or beside one tile that is not.
  const runs = [], runAt = new Map(), runOf = new Map();
  for (const [side, across, far] of [["south", 0, 0], ["north", 0, 1], ["west", 1, 0], ["east", 1, 1]]) for (let line = 0; line < cells; line += 1) {
    let last = null;
    for (let k = 0; k < cells; k += 1) {
      const [a, b] = across ? [line, k] : [k, line];
      if (!open(a, b)) continue;
      const fixed = (line + far) * STEPS, beside = tilesBeside(16, x * cells + a, y * cells + b)[side];
      if (fixed > 0 && fixed < N && !city.built(beside[0].x, beside[0].y)) continue;
      beside.forEach((cell, n) => {
        const size = STEPS / beside.length, from = k * STEPS + n * size, built = city.built(cell.x, cell.y), tile = `${Math.floor(cell.x / cells)}/${Math.floor(cell.y / cells)}`;
        if (last?.to === from && last.built === built && last.tile === tile) last.to += size;
        else runs.push((last = { side, across, fixed, from, to: from + size, built, tile, cell, step: beside.length > 1 ? 0.5 : 1 }));
      });
    }
  }
  const place = ({ across, fixed }, k) => (across ? [fixed, k] : [k, fixed]);
  for (const run of runs) {
    const { from, to, step } = run;
    if (run.built) run.points = city.edge({ L, x, y }, run).map((p) => ({ ...p, k: run.across ? p.j : p.i }));
    else {
      run.points = Array.from({ length: (to - from) / step + 1 }, (_, n) => from + n * step).map((k) => ({ ...(k === from || k === to ? end : at)(...place(run, k)), k }));
      if (run.points.every(({ kind }) => kind === 1)) run.points = [run.points[0], run.points.at(-1)];
    }
    // Its points are not the grid's: half a step in there is one more line of points, each as high as the edge beside
    // it. So a far point of the edge draws no land out into the sea, and no sea into the land.
    run.own = run.built || run.points.length === 2;
    for (let k = from; k < to; k += 1) runAt.set(`${run.across},${run.fixed},${k}`, run);
    for (let k = from; k <= to; k += 1) { const key = String(place(run, k)); if (!runOf.has(key)) runOf.set(key, run); }
  }
  // Where runs meet they have one point, and built ground's own place for it: a line of cells may lie between two of the file's steps.
  const met = new Map();
  for (const run of [...runs].sort((a, b) => b.built - a.built)) for (const [k, n] of [[run.from, 0], [run.to, -1]]) {
    const key = String(place(run, k)), p = run.points.at(n);
    if (!met.has(key)) met.set(key, p);
    Object.assign(p, { i: met.get(key).i, j: met.get(key).j });
  }
  const grid = Array.from({ length: N + 1 }, (_, i) => i), sea = (p) => p.kind === 1 && p.height === water;
  if (runs.length === 4 && runs.every(({ from, to, points }) => to - from === N && points.length === 2 && points.every(sea)) && grid.every((j) => grid.every((i) => at(i, j).kind === 1))) return { openWater: true };

  const projection = createProjection({ lon: west, lat: middle }), rect = createPlanLattice(projection).rect(L, x, y);
  // Each point on one of the file's own steps along a side (docs/TILES3D_FORMAT.md, Positions), so that both tiles at a
  // side round it alike; on a side with two narrower tiles beyond it, on theirs.
  const narrower = new Set(runs.filter(({ step }) => step < 1).map(({ fixed }) => fixed));
  const along = (k, low, high, steps) => Math.round(low + ((high - low) * Math.round((k * steps) / N)) / steps);
  const plan = ({ i, j }) => [along(i, rect[0], rect[2], narrower.has(j) ? 2 * Q_MAX : Q_MAX), along(j, rect[1], rect[3], Q_MAX)];
  const [kx, ky] = metresPerDegree(middle), [dx, dy] = [((east - west) * kx) / N, ((north - south) * ky) / N];
  const vertices = [], slopes = [], kinds = [], known = new Map();
  const vertex = (p) => {
    const point = plan(p), key = `${point},${p.height}`;
    if (known.has(key)) return known.get(key);
    known.set(key, vertices.length);
    vertices.push({ point, height: p.height });
    kinds.push(p.kind);
    const { i, j } = p;
    slopes.push([(at(i + 1, j).height - at(i - 1, j).height) / (2 * dx), (at(i, j + 1).height - at(i, j - 1).height) / (2 * dy)]);
    return vertices.length - 1;
  };
  /** Which of a run's points stands for step k of the grid: the nearest. */
  const nearest = ({ points, from, to }, k) => (k === from ? 0 : k === to ? points.length - 1 : points.reduce((best, p, n) => (Math.abs(p.k - k) < Math.abs(points[best].k - k) ? n : best), 0));
  const node = (i, j) => { const run = runOf.get(`${i},${j}`); return run ? run.points[nearest(run, run.across ? j : i)] : at(i, j); };
  /** Half a step in from step k of a run; none at its ends. */
  const half = (run, k) => {
    if (k <= run.from || k >= run.to) return [];
    const n = Math.max(1, run.points.findIndex((p) => p.k >= k)), [p, q] = [run.points[n - 1], run.points[n]], t = q.k > p.k ? (k - p.k) / (q.k - p.k) : 0;
    const [i, j] = place({ ...run, fixed: run.fixed + (run.side === "south" || run.side === "west" ? 0.5 : -0.5) }, k);
    return [{ i, j, height: p.height * (1 - t) + q.height * t, kind: p.kind === 1 && q.kind === 1 ? 1 : 0 }];
  };

  const triangles = [];
  const turn = ([a, b, c]) => { const [p, q, r] = [a, b, c].map((v) => vertices[v].point); return (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]); };
  const face = (corners) => {
    const wet = corners.every((v) => kinds[v] === 1), lake = !wet && corners.every((v) => kinds[v] > 0);
    triangles.push({ key: wet ? "sea:outside" : lake ? "lake" : "land", corners });
  };
  const distinct = (ring) => ring.map(vertex).filter((v, n, all) => v !== all.at(n - 1));
  /** From one point to all others of the ring round it. Two of them may stand one over the other: a wall. */
  const fan = (from, ring) => ring.forEach((v, n) => {
    const w = ring[(n + 1) % ring.length];
    if (v === from || w === from) return;
    const area = turn([from, v, w]);
    const wall = String(vertices[v].point) === String(vertices[w].point);
    if (wall ? area !== 0 : area <= 0) throw new Error(`tile ${tileId(L, x, y)}: no triangle at ${[from, v, w].map((c) => vertices[c].point).join("; ")} mm`);
    if (wall) triangles.push({ key: "skirt", corners: [from, v, w] });
    else face([from, v, w]);
  });
  /** Four points: the shorter way across, so a ridge stays a ridge. */
  const square = (ring) => {
    const rise = (a, b) => Math.abs(vertices[ring[a]].height - vertices[ring[b]].height);
    fan(ring[rise(0, 2) > rise(1, 3) ? 1 : 0], ring);
  };
  for (const j of grid.slice(0, N)) for (const i of grid.slice(0, N)) {
    if (!open(Math.floor(i / STEPS), Math.floor(j / STEPS))) continue;
    // Its four edges, counter-clockwise, each from step k of its line to step l, with the run it lies on.
    const edges = [[0, i, j, i + 1, j], [1, i + 1, j, i + 1, j + 1], [0, i + 1, j + 1, i, j + 1], [1, i, j + 1, i, j]].map(([across, a, b, c, d]) => {
      const [k, l] = across ? [b, d] : [a, c], run = runAt.get(`${across},${across ? a : b},${Math.min(k, l)}`);
      if (!run) return { run, k, l, points: [node(a, b), node(c, d)] };
      const [n, m] = [nearest(run, k), nearest(run, l)];
      return { run, k, l, points: n <= m ? run.points.slice(n, m + 1) : run.points.slice(m, n + 1).reverse() };
    });
    const own = edges.filter(({ run }) => run?.own), [one, two] = own;
    // All round it, with the points half a step in on the edges that lead to or from a run that has them.
    const ring = () => edges.flatMap(({ run, points }, n) => {
      const [before, after] = [edges[(n + 3) % 4], edges[(n + 1) % 4]];
      return run ? points : [points[0], ...(before.run?.own ? half(before.run, before.l) : []), ...(after.run?.own ? half(after.run, after.k) : []), points[1]];
    });
    const mids = one ? [...half(one.run, one.k), ...half(one.run, one.l)] : [];
    if (two) {
      const corner = edges.indexOf(two) - edges.indexOf(one) === 1 ? two.points[0] : one.points[0];
      fan(vertex({ ...corner, i: i + 0.5, j: j + 0.5 }), distinct(ring()));
    } else if (mids.length === 2) {
      fan(vertex(mids[0]), distinct([...one.points, mids[1], mids[0]]));
      square(distinct([mids[0], mids[1], ...edges[(edges.indexOf(one) + 2) % 4].points]));
    } else if (mids.length) fan(vertex(mids[0]), distinct(ring()));
    else {
      const ids = distinct(ring());
      if (ids.length === 4) square(ids);
      else fan(vertex(at(...[[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].find((p) => !runOf.has(String(p))))), ids);
    }
  }
  const used = new Set(triangles.map((t) => t.key));
  const stage = tileStage({ vertices, triangles, palette: palette.filter(({ key }) => used.has(key)), buildings: [], barriers: [], pieces: [], decks: [] }, { level: 18 - L, rect, skirt_m: skirt, name: tileId(L, x, y) });
  // Light falls by the slope of the land and not by the tile's own faces, so no line shows between two tiles.
  const slopeAt = new Map(vertices.map(({ point: [e, n] }, v) => [`${e / 1000},${(0 - n) / 1000}`, slopes[v]]));
  for (const part of stage.parts) {
    if (part.skirt || !["land", "skirt"].includes(stage.palette[part.feature][0])) continue;
    for (let v = 0; v < part.positions.length; v += 3) {
      const [e, n] = slopeAt.get(`${part.positions[v]},${part.positions[v + 2]}`), long = Math.hypot(e, n, 1);
      part.normals.set([-e / long, 1 / long, n / long], v);
    }
  }
  return { stage, rect, projection };
}

/** A tile of bare land, whole: { L, x, y, glb } or { L, x, y, openWater: true }. alone: nothing finer is made of its place. */
export function bareTile({ L = 14, x, y, alone = true, ...rest }) {
  const made = barePart({ L, x, y, ...rest }), tile = { L, x, y, ...(alone ? { alone } : {}) };
  return made.openWater ? { ...tile, openWater: true } : { ...tile, glb: tileGlb(made.stage, { L, x, y, rectMm: made.rect, projection: made.projection, materials: MATERIALS, alone }) };
}

/**
 * The tiles with bare land in tile (L, x, y): [{ L, x, y, alone?, mixed? }], mixed: a part of it is built. A tile over a
 * built cell has children there, so it has all four. One that touches built land has too, down to cells: beside ground
 * drawn at its finest, the edge of a coarser tile could stand off by more than a skirt hides.
 */
export function bareSquares({ L = 14, x, y }, city = NOWHERE) {
  const cells = L === 16 ? [{ x, y }] : tilesUnder(L, x, y, 16), built = cells.filter((c) => city.built(c.x, c.y)).length;
  if (built === cells.length) return [];
  const touches = () => cells.some((c) => tilesRound(16, c.x, c.y).some((t) => city.land(t.x, t.y)));
  if (L === 16 || (!built && !touches())) return [{ L, x, y, alone: true }];
  return [{ L, x, y, ...(built ? { mixed: true } : {}) }, ...[0, 1, 2, 3].flatMap((k) => bareSquares({ L: L + 1, x: 2 * x + (k & 1), y: 2 * y + (k >> 1) }, city))];
}

/** The degrees whose heights the tiles [west, south, east, north] (degrees) ask for, a step beyond their sides with them. */
export function degreesRound([west, south, east, north]) {
  const out = [], step = 0.02;
  for (let lat = Math.floor(south - step); lat < north + step; lat += 1) for (let lon = Math.floor(west - 4 * step); lon < east + 4 * step; lon += 1) out.push([((lon + 540) % 360) - 180, lat]);
  return out;
}
