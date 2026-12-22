// Ground stretched into cliffs (docs/GRADING.md, Ground stretched into
// cliffs): every patch where the drawn ground is much steeper than the
// survey at the same place. Right is the drawn ground within the survey's
// own shape: where it is steep, the survey is steep there too, and a sheer
// face of ground stands only where the survey has one.
//
// Read on the field's own triangles (ground-field.mjs: a grid of spacing
// gridM, cells split from south-west to north-east), edge by edge: the
// east, north and north-east edge of every vertex. An edge is a cliff edge
// where the drawn ground's step across it is more than `edge_excess_m`
// taller than the survey's step across the same edge (on an edge of 0.5 to
// 0.71 m, the brush's steepest, 1 in 4, makes at most 0.18 m: ground-
// field.mjs). Cliff edges' ends are joined through their eight neighbours into
// patches; a patch is listed when its worst edge is `list_excess_m` taller
// than the survey's (bars measured on a real place: docs/GRADING.md).
// Where the field moves nothing, the drawn ground is the survey and no edge
// can be a cliff edge. A hand-made piece's ground is read like any other
// (the tiles do not say which ground is a piece's); build-cliffs.mjs names
// the piece near a spot.
//
// It does not see ground the survey itself is wrong about (a roof read as
// ground, a structure the map does not draw): there the drawn ground is
// the survey's.

export const CLIFF_BARS = Object.freeze({
  // An edge's step taller than the survey's there by more than this joins a patch.
  edge_excess_m: 0.25,
  // A patch whose worst edge is taller than the survey's by this is listed.
  list_excess_m: 1,
});

const round3 = (v) => Math.round(v * 1000) / 1000;
// The field's triangle edges from a vertex: east, north, north-east.
const EDGES = [[1, 0, 1], [0, 1, 1], [1, 1, Math.SQRT2]];
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * field: { gridM, forEachVertex(fn(i, j)), vertexElevation(i, j) (the drawn
 * ground, null where none), surveyElevation(i, j) (the survey's, null where
 * none) }. Returns { checked_edges, skipped_edges (no ground at an end),
 * cliff_edges, patches: [{ at (plan, the worst edge's middle), excess_m (how
 * much taller the worst edge's step is than the survey's), worst: { step_m,
 * survey_step_m, slope, survey_slope, ends (its two vertices, plan) }, height_m (the drawn ground's
 * relief over the patch's vertices), survey_relief_m (the survey's over
 * the same), move_m (the largest drawn − survey, signed), vertices,
 * area_m2, box [x0, y0, x1, y1], extent_m (the box's diagonal), edges }],
 * the tallest excess first }. Throws where a height is not a number, and
 * where it read no edge at all (a check that did not run fails).
 */
export function groundCliffs(field, bars = CLIFF_BARS) {
  const g = field.gridM;
  if (!(g > 0)) throw new Error(`ground cliffs: the field's grid step is ${g}, not a positive number`);
  const height = (read, i, j, what) => {
    const h = read(i, j);
    if (h != null && !Number.isFinite(h)) throw new Error(`ground cliffs: the ${what} at plan ${i * g}, ${j * g} is not a number (${h})`);
    return h;
  };
  let [checked, skipped] = [0, 0];
  // Cliff vertices: key → { i, j }, and the cliff edges.
  const marked = new Map();
  const edges = [];
  field.forEachVertex((i, j) => {
    const da = height(field.vertexElevation, i, j, "drawn ground");
    const sa = height(field.surveyElevation, i, j, "survey");
    for (const [di, dj, unit] of EDGES) {
      const [a, b] = [i + di, j + dj];
      const db = height(field.vertexElevation, a, b, "drawn ground");
      const sb = height(field.surveyElevation, a, b, "survey");
      if (da == null || db == null || sa == null || sb == null) {
        skipped += 1;
        continue;
      }
      checked += 1;
      const length = unit * g;
      const [step, surveyStep] = [Math.abs(db - da), Math.abs(sb - sa)];
      const excess = step - surveyStep;
      if (!(excess > bars.edge_excess_m)) continue;
      edges.push({ i, j, a, b, step, surveyStep, length, excess });
      for (const [p, q] of [[i, j], [a, b]]) marked.set(`${p},${q}`, [p, q]);
    }
  });
  if (checked === 0) throw new Error(`ground cliffs: read no ground (${skipped} edges without ground at an end): a check that did not run does not pass`);
  // Patches: the cliff vertices joined through their eight neighbours.
  const patchOf = new Map();
  const groups = [];
  for (const [key, [i0, j0]] of marked) {
    if (patchOf.has(key)) continue;
    const n = groups.length;
    const members = [];
    const stack = [[i0, j0]];
    patchOf.set(key, n);
    while (stack.length > 0) {
      const [i, j] = stack.pop();
      members.push([i, j]);
      for (const [di, dj] of AROUND) {
        const k = `${i + di},${j + dj}`;
        if (!marked.has(k) || patchOf.has(k)) continue;
        patchOf.set(k, n);
        stack.push([i + di, j + dj]);
      }
    }
    groups.push({ members, edges: [] });
  }
  for (const e of edges) groups[patchOf.get(`${e.i},${e.j}`)].edges.push(e);
  const patches = [];
  for (const { members, edges: own } of groups) {
    const worst = own.reduce((w, e) => (e.excess > w.excess ? e : w));
    if (!(worst.excess >= bars.list_excess_m)) continue;
    let [lo, hi, slo, shi, move] = [Infinity, -Infinity, Infinity, -Infinity, 0];
    let box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [i, j] of members) {
      const [d, s] = [field.vertexElevation(i, j), field.surveyElevation(i, j)];
      [lo, hi, slo, shi] = [Math.min(lo, d), Math.max(hi, d), Math.min(slo, s), Math.max(shi, s)];
      if (Math.abs(d - s) > Math.abs(move)) move = d - s;
      box = [Math.min(box[0], i * g), Math.min(box[1], j * g), Math.max(box[2], i * g), Math.max(box[3], j * g)];
    }
    patches.push({
      at: [round3(((worst.i + worst.a) / 2) * g), round3(((worst.j + worst.b) / 2) * g)],
      excess_m: round3(worst.excess),
      worst: { step_m: round3(worst.step), survey_step_m: round3(worst.surveyStep), slope: round3(worst.step / worst.length), survey_slope: round3(worst.surveyStep / worst.length), ends: [[worst.i * g, worst.j * g], [worst.a * g, worst.b * g]].map((p) => p.map(round3)) },
      height_m: round3(hi - lo),
      survey_relief_m: round3(shi - slo),
      move_m: round3(move),
      vertices: members.length,
      area_m2: round3(members.length * g * g),
      box: box.map(round3),
      extent_m: round3(Math.hypot(box[2] - box[0], box[3] - box[1])),
      edges: own.length,
    });
  }
  patches.sort((p, q) => q.excess_m - p.excess_m || p.at[0] - q.at[0] || p.at[1] - q.at[1]);
  return { checked_edges: checked, skipped_edges: skipped, cliff_edges: edges.length, patches };
}

// The side of drawnGrid's blocks, in grid points.
const BLOCK = 64;

/**
 * The drawn ground at the points of a plan grid of spacing g: triangles
 * [{ points: [[x, y, z] × 3] (plan, metres) }], each sampled at the grid points inside it or on its edges
 * (the first triangle over a point gives its height; a triangle with no
 * plan area, standing upright, gives none). Returns what groundCliffs
 * reads less the survey: { gridM, forEachVertex(fn(i, j)),
 * vertexElevation(i, j) (null where no triangle lies) }.
 */
export function drawnGrid(triangles, g) {
  if (!(g > 0)) throw new Error(`drawn grid: the grid step is ${g}, not a positive number`);
  const blocks = new Map();
  const blockOf = (i, j, make) => {
    const key = `${Math.floor(i / BLOCK)},${Math.floor(j / BLOCK)}`;
    let b = blocks.get(key);
    if (!b && make) blocks.set(key, (b = { I: Math.floor(i / BLOCK), J: Math.floor(j / BLOCK), z: new Float32Array(BLOCK * BLOCK).fill(NaN) }));
    return b;
  };
  const slot = (i, j) => (j - Math.floor(j / BLOCK) * BLOCK) * BLOCK + (i - Math.floor(i / BLOCK) * BLOCK);
  const EPS = 1e-9;
  for (const { points: [a, b, c] } of triangles) {
    for (const p of [a, b, c]) if (!p.every(Number.isFinite)) throw new Error(`drawn grid: a triangle's corner ${JSON.stringify(p)} is not a number`);
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(det) < 1e-12) continue;
    const [x0, x1] = [Math.min(a[0], b[0], c[0]), Math.max(a[0], b[0], c[0])];
    const [y0, y1] = [Math.min(a[1], b[1], c[1]), Math.max(a[1], b[1], c[1])];
    for (let j = Math.ceil(y0 / g - EPS); j <= Math.floor(y1 / g + EPS); j += 1) {
      for (let i = Math.ceil(x0 / g - EPS); i <= Math.floor(x1 / g + EPS); i += 1) {
        const [px, py] = [i * g, j * g];
        const u = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / det;
        const v = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / det;
        if (u < -EPS || v < -EPS || u + v > 1 + EPS) continue;
        const block = blockOf(i, j, true);
        const s = slot(i, j);
        if (!Number.isNaN(block.z[s])) continue;
        block.z[s] = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
      }
    }
  }
  const read = (i, j) => {
    const block = blockOf(i, j, false);
    if (!block) return null;
    const z = block.z[slot(i, j)];
    return Number.isNaN(z) ? null : z;
  };
  return {
    gridM: g,
    forEachVertex: (fn) => {
      for (const { I, J, z } of blocks.values()) for (let s = 0; s < z.length; s += 1) if (!Number.isNaN(z[s])) fn(I * BLOCK + (s % BLOCK), J * BLOCK + Math.floor(s / BLOCK));
    },
    vertexElevation: read,
  };
}
