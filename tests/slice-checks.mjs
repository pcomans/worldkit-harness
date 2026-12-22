// Checks of a cell's level-0 quarters (the build's own, in memory: the
// tiles store heights in tenths of a millimetre, as planOfQuarter rounds
// them), shared by tests/slice.test.mjs and tests/ground-field.test.mjs.
// Each returns what it found; the caller asserts.

import { HEIGHT_UNITS } from "../pipeline/lib/slice-stats.mjs";

const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// A quarter the build made (slice.mjs: { name, bounds, vertices: [{ point
// (plan mm), height }], triangles: [{ key, corners }] }) in plan
// millimetres: { name, bounds: [west, south, east, north] mm, triangles:
// [{ key, mm: [[east, north]], h: [heights, to the tiles' 0.1 mm] }] }.
export function planOfQuarter({ name, bounds, vertices, triangles }) {
  return {
    name,
    bounds,
    triangles: triangles.map(({ key, corners }) => ({ key, mm: corners.map((v) => [vertices[v].point[0], vertices[v].point[1]]), h: corners.map((v) => Math.round(vertices[v].height * HEIGHT_UNITS) / HEIGHT_UNITS) })),
  };
}

// The survey (vertex(i, j) at grid vertices `gridM` apart, split from
// south-west to north-east) at a plan point in millimetres.
export function surveyAt(vertex, gridM, [X, Y]) {
  const [x, y] = [X / 1000 / gridM, Y / 1000 / gridM];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [x - i, y - j];
  return u >= v ? (1 - u) * vertex(i, j) + (u - v) * vertex(i + 1, j) + v * vertex(i + 1, j + 1)
    : (1 - v) * vertex(i, j) + (v - u) * vertex(i, j + 1) + u * vertex(i + 1, j + 1);
}

// The land's distance from the survey: { worst, worstBeyondSlack,
// worstBeyondSlackInside, at }; Inside: at points farther than 2 mm from
// the quarter's border (docs/SHAPES.md, Shared borders: nearer, a border
// simplified by height lets the land lie up to twice the tolerance off).
// Exact for piecewise linear surfaces: each land triangle is measured at
// its corners, the survey vertices inside it and its sides' crossings with
// survey edges. A triangle with a corner at the water level (the
// waterline) may lie off by that corner's own offset more (its slack):
// worstBeyondSlack is the worst error less the triangle's slack.
export function verticalError(quarters, vertex, gridM, water) {
  const G = gridM * 1000;
  let [worst, beyond, inside, at] = [0, 0, 0, null];
  for (const quarter of quarters) {
    const [x0, y0, x1, y1] = quarter.bounds;
    const deep = (p) => Math.min(p[0] - x0, p[1] - y0, x1 - p[0], y1 - p[1]) > 2;
    for (const { key, mm, h } of quarter.triangles) {
      if (key === "skirt" || key.startsWith("sea")) continue;
      const [a, b, c] = mm;
      const plane = (p) => (orient(p, b, c) * h[0] + orient(a, p, c) * h[1] + orient(a, b, p) * h[2]) / orient(a, b, c);
      const points = [a, b, c];
      const xs = mm.map((p) => p[0]);
      const ys = mm.map((p) => p[1]);
      for (let i = Math.ceil(Math.min(...xs) / G); i * G <= Math.max(...xs); i += 1) {
        for (let j = Math.ceil(Math.min(...ys) / G); j * G <= Math.max(...ys); j += 1) {
          const p = [i * G, j * G];
          if ([orient(a, b, p), orient(b, c, p), orient(c, a, p)].every((value) => value >= 0)) points.push(p);
        }
      }
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        for (const f of [(r) => r[0], (r) => r[1], (r) => r[0] - r[1]]) {
          const [fp, fq] = [f(p), f(q)];
          for (let k = Math.floor(Math.min(fp, fq) / G) + 1; k * G < Math.max(fp, fq); k += 1) {
            const t = (k * G - fp) / (fq - fp);
            points.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
          }
        }
      }
      const slack = water == null ? 0 : Math.max(0, ...mm.filter((_, k) => h[k] === water).map((p) => Math.abs(water - surveyAt(vertex, gridM, p))));
      for (const p of points) {
        const error = Math.abs(plane(p) - surveyAt(vertex, gridM, p));
        if (error > worst) [worst, at] = [error, p];
        beyond = Math.max(beyond, error - slack);
        if (deep(p)) inside = Math.max(inside, error - slack);
      }
    }
  }
  return { worst, worstBeyondSlack: beyond, worstBeyondSlackInside: inside, at };
}

// Where two quarters' shared edge differs: per pair of neighbours, the
// vertices on their shared line (position and height) that only one has.
export function sharedEdgeMismatches([sw, se, nw, ne]) {
  const [xm, ym] = [sw.bounds[2], sw.bounds[3]];
  const onLine = (quarter, axis, value) => new Set(quarter.triangles.flatMap(({ mm, h }) => mm.flatMap((p, k) => (p[axis] === value ? [`${p}:${h[k]}`] : []))));
  const found = [];
  for (const [p, q, axis, value] of [[sw, se, 0, xm], [nw, ne, 0, xm], [sw, nw, 1, ym], [se, ne, 1, ym]]) {
    const [a, b] = [onLine(p, axis, value), onLine(q, axis, value)];
    for (const v of a) if (!b.has(v)) found.push(`${p.name} has ${v}, ${q.name} not`);
    for (const v of b) if (!a.has(v)) found.push(`${q.name} has ${v}, ${p.name} not`);
  }
  return found;
}

// How each quarter's ground (all but the skirt) fails to tile its square:
// its area differs from the square's, or an edge is used twice one way,
// or an edge used one way only lies inside the square.
export function coverageProblems(quarters) {
  const found = [];
  for (const { name, bounds: [x0, y0, x1, y1], triangles } of quarters) {
    const flat = triangles.filter((t) => t.key !== "skirt");
    const area = flat.reduce((sum, { mm }) => sum + orient(...mm), 0) / 2;
    if (area !== (x1 - x0) * (y1 - y0)) found.push(`${name}: area ${area} mm², square ${(x1 - x0) * (y1 - y0)}`);
    if (flat.some(({ mm }) => orient(...mm) <= 0)) found.push(`${name}: a triangle not counter-clockwise from above`);
    const edges = new Map();
    for (const { mm } of flat) mm.forEach((a, k) => {
      const key = `${a}>${mm[(k + 1) % 3]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    });
    for (const [key, count] of edges) {
      if (count !== 1) found.push(`${name}: edge ${key} used ${count} times`);
      if (edges.has(key.split(">").reverse().join(">"))) continue;
      const [a, b] = key.split(">").map((p) => p.split(",").map(Number));
      if (!((a[0] === b[0] && (a[0] === x0 || a[0] === x1)) || (a[1] === b[1] && (a[1] === y0 || a[1] === y1)))) found.push(`${name}: open edge ${key}`);
    }
  }
  return found;
}

// T-junctions: a vertex strictly inside another ground triangle's edge, in
// plan, per quarter; and skirt edges along the outline that are not edges
// of the ground (its top a land edge, its bottom an edge of the sea).
export function conformingProblems(quarters, water) {
  const found = [];
  for (const { name, triangles } of quarters) {
    const flat = triangles.filter((t) => t.key !== "skirt");
    const cell = (p) => `${Math.floor(p[0] / 4000)},${Math.floor(p[1] / 4000)}`;
    const points = new Map();
    for (const { mm } of flat) for (const p of mm) {
      if (!points.has(cell(p))) points.set(cell(p), new Map());
      points.get(cell(p)).set(`${p}`, p);
    }
    for (const { mm } of flat) mm.forEach((a, k) => {
      const b = mm[(k + 1) % 3];
      for (let x = Math.floor(Math.min(a[0], b[0]) / 4000); x <= Math.floor(Math.max(a[0], b[0]) / 4000); x += 1) {
        for (let y = Math.floor(Math.min(a[1], b[1]) / 4000); y <= Math.floor(Math.max(a[1], b[1]) / 4000); y += 1) {
          for (const p of points.get(`${x},${y}`)?.values() ?? []) {
            if (orient(a, b, p) !== 0 || `${p}` === `${a}` || `${p}` === `${b}`) continue;
            const along = (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
            if (along > 0 && along < (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) found.push(`${name}: T-junction at ${p} on ${a}–${b}`);
          }
        }
      }
    });
    const edges = new Set();
    for (const { mm, h } of flat) mm.forEach((a, k) => edges.add([`${a}:${h[k]}`, `${mm[(k + 1) % 3]}:${h[(k + 1) % 3]}`].sort().join(" ")));
    // A skirt edge with both ends at the water is the sea's, with neither
    // the land's; the others run down or across it.
    for (const { mm, h } of triangles.filter((t) => t.key === "skirt")) mm.forEach((a, k) => {
      const k2 = (k + 1) % 3;
      if ((h[k] === water) !== (h[k2] === water)) return;
      if (!edges.has([`${a}:${h[k]}`, `${mm[k2]}:${h[k2]}`].sort().join(" "))) found.push(`${name}: skirt edge ${a}–${mm[k2]} is no ground edge`);
    });
  }
  return found;
}

// Where quarters that share a stretch of border differ along it, at any
// levels: for every pair whose bounds ([west, south, east, north] mm) share
// a line over a stretch longer than a point, the vertices on that stretch
// (position and height, the skirt's left out) that only one has. Returns
// { pairs, points, mismatches }: the pairs compared, the vertices compared
// (each pair's, counted once per pair), and what differs.
export function sharedBorderMismatches(quarters) {
  const along = (quarter, axis, value, low, high) => new Set(quarter.triangles.filter((t) => t.key !== "skirt")
    .flatMap(({ mm, h }) => mm.flatMap((p, k) => (p[axis] === value && p[1 - axis] >= low && p[1 - axis] <= high ? [`${p}:${h[k]}`] : []))));
  let [pairs, points] = [0, 0];
  const mismatches = [];
  for (let i = 0; i < quarters.length; i += 1) {
    for (let j = i + 1; j < quarters.length; j += 1) {
      const [p, q] = [quarters[i], quarters[j]];
      const [a, b] = [p.bounds, q.bounds];
      // A shared line: x (axis 0) at p's east and q's west or the other way, or y likewise.
      let shared = null;
      for (const axis of [0, 1]) {
        const value = a[axis + 2] === b[axis] ? b[axis] : b[axis + 2] === a[axis] ? a[axis] : null;
        if (value == null) continue;
        const [low, high] = [Math.max(a[1 - axis], b[1 - axis]), Math.min(a[3 - axis], b[3 - axis])];
        if (high > low) shared = [axis, value, low, high];
      }
      if (!shared) continue;
      const [x, y] = [along(p, ...shared), along(q, ...shared)];
      pairs += 1;
      points += x.size;
      for (const v of x) if (!y.has(v)) mismatches.push(`${p.name} has ${v}, ${q.name} not`);
      for (const v of y) if (!x.has(v)) mismatches.push(`${q.name} has ${v}, ${p.name} not`);
    }
  }
  return { pairs, points, mismatches };
}

// Where rectangles a and b (plan mm: west, south, east, north) touch:
// [[axis (0: a line of constant x), value, low, high]].
export function touching(a, b) {
  const out = [];
  for (const axis of [0, 1]) {
    for (const value of [a[axis] === b[axis + 2] ? a[axis] : null, a[axis + 2] === b[axis] ? a[axis + 2] : null]) {
      if (value == null) continue;
      const [low, high] = [Math.max(a[1 - axis], b[1 - axis]), Math.min(a[3 - axis], b[3 - axis])];
      if (high > low) out.push([axis, value, low, high]);
    }
  }
  return out;
}

// A tile's land vertices on a stretch of a line, [[position along, height]]
// sorted: the sea outside the place is flat at the water in every tile,
// and its copies of the outline's points would read as steps.
function borderLine(tile, axis, value, low, high) {
  const points = new Map();
  for (const { key, mm: p, h } of tile.triangles) {
    if (key === "skirt" || key === "sea:outside") continue;
    p.forEach((q, k) => {
      if (q[axis] === value && q[1 - axis] >= low && q[1 - axis] <= high) points.set(q[1 - axis], h[k]);
    });
  }
  return [...points].sort((a, b) => a[0] - b[0]);
}

function heightOn(line, at) {
  for (let k = 1; k < line.length; k += 1) {
    if (at >= line[k - 1][0] && at <= line[k][0]) {
      const t = (at - line[k - 1][0]) / (line[k][0] - line[k - 1][0]);
      return line[k - 1][1] + t * (line[k][1] - line[k - 1][1]);
    }
  }
  return null;
}

const within = (inner, outer) => inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];

// Skirted borders (docs/SHAPES.md, Where levels meet: skirts): along every
// stretch where a coarse tile's ground (level 3 or 4, or a context part:
// its cells) meets a finer tile's that can be drawn beside it, how far
// apart the two borders lie in height (each interpolated at the other's
// vertices); farther than the coarse tile's skirt is a gap that shows.
// A finer tile inside the coarse tile's rectangle is one of its
// descendants, never drawn beside it (the loader draws one tile per place:
// a block's children replace it together), and the line between them is
// no border of the coarse tile: across it, the coarse tile's triangles run
// on, so its vertices on that line say nothing of its height there. The
// exception is a context part (c4): its cells stay at level 4 while its
// own block's full cells are drawn at any level (its full part, l4, or the
// finer tiles that replace it), so the line between them is a border of
// both, and every finer tile is compared with it. tiles: [{ name, tag, level, bounds, cells (coarse: its pieces'
// rectangles), triangles: [{ key, mm, h }], skirt_m: its file's own
// skirt, else the level's }]; skirtOf: { [level]: m }.
// Returns { skirted: { "<tag> with l<level>": { stretches, worst_apart_m,
// skirt_m } }, problems: [text] }.
export function skirtedBorders(tiles, skirtOf, skirtLimitOf = {}) {
  const skirted = {};
  const problems = [];
  for (const coarse of tiles.filter((t) => t.level >= 3)) {
    const beside = (t) => (t.level < coarse.level && (coarse.tag === "c4" || !within(t.bounds, coarse.bounds))) || (coarse.tag === "c4" && t.tag === "l4");
    for (const fine of tiles.filter((t) => t !== coarse && beside(t))) {
      for (const piece of coarse.cells) {
        for (const fr of fine.cells ?? [fine.bounds]) {
          for (const [axis, value, low, high] of touching(piece, fr)) {
            const c = borderLine(coarse, axis, value, low, high);
            const f = borderLine(fine, axis, value, low, high);
            if (c.length < 2 || f.length < 2) continue;
            // How far apart either way, and how far the coarser border lies
            // over the finer (the gap its skirt must close: seen from the
            // finer side, always the nearer, a coarser border under the
            // finer ground is a step down, not a gap).
            let [apart, above] = [0, 0];
            for (const [at, h] of f) {
              const d = (heightOn(c, at) ?? h) - h;
              [apart, above] = [Math.max(apart, Math.abs(d)), Math.max(above, d)];
            }
            for (const [at, h] of c) {
              const d = h - (heightOn(f, at) ?? h);
              [apart, above] = [Math.max(apart, Math.abs(d)), Math.max(above, d)];
            }
            const pair = `${coarse.tag} with l${fine.level}`;
            const skirt = coarse.skirt_m ?? skirtOf[coarse.level];
            skirted[pair] ??= { stretches: 0, worst_apart_m: 0, worst_above_m: 0, skirt_m: skirtOf[coarse.level], deepest_skirt_m: 0 };
            skirted[pair].stretches += 1;
            skirted[pair].worst_apart_m = Math.max(skirted[pair].worst_apart_m, Math.round(apart * 1e4) / 1e4);
            skirted[pair].worst_above_m = Math.max(skirted[pair].worst_above_m, Math.round(above * 1e4) / 1e4);
            skirted[pair].deepest_skirt_m = Math.max(skirted[pair].deepest_skirt_m, skirt);
            if (coarse.level > fine.level && above > skirt + 1e-6) problems.push(`${coarse.name} lies ${above.toFixed(3)} m over ${fine.name} at ${axis ? "y" : "x"} ${value}: more than the skirt ${skirt} m`);
            if (skirtLimitOf[coarse.level] != null && skirt > skirtLimitOf[coarse.level] + 1e-6) problems.push(`${coarse.name}'s skirt ${skirt} m is deeper than its level's limit ${skirtLimitOf[coarse.level]} m`);
          }
        }
      }
    }
  }
  return { skirted, problems };
}
