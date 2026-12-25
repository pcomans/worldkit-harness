// The fitted strips and the terrain grid have different edges. Where two
// roads almost touch, blending on the shoulder can put a sharp dip in a
// travel line even when neither fitted strip has one. Work in the same
// piecewise-linear height basis as the terrain. Only road anchors move,
// before the bank brush, water or authored piece is applied.
import { changeTerms, forEachRow, MERGE_M, spanAt } from "./way-lines.mjs";
import { DEFAULT_LIMITS } from "./pavement-ways.mjs";

// Break a travel line at the sides and SW–NE diagonal of each cell.
// Keep the end steps for extrapolation past an open end (spanAt).
function profile({ g, at, inBox }, { points, cyclic }, fitted) {
  const xy = [], s = [], ends = [], weights = [];
  let length = 0;
  function add(x, y, distance) {
    const i = Math.floor(x), j = Math.floor(y);
    const u = x - i, v = y - j;
    const row = [];
    for (const [a, b, w] of [[i, j, 1 - Math.max(u, v)], [i + 1, j + 1, Math.min(u, v)],
      u >= v ? [i + 1, j, u - v] : [i, j + 1, v - u]]) {
      if (w < 1e-10) continue;
      if (!inBox(a, b) || !fitted[at(a, b)]) {
        // A line may continue off the land. Keep its true endpoints and
        // leave chords that extend off the anchored grid out of this solve.
        row.length = 0;
        break;
      }
      row.push([at(a, b), w, a * g, b * g]);
    }
    s.push(distance);
    weights.push(row);
    xy.push([x * g, y * g]);
  }
  for (let k = 0; k < points.length - (cyclic ? 0 : 1); k++) {
    const [x, y] = points[k].map(a => a / g);
    const [a, b] = points[(k + 1) % points.length].map(q => q / g);
    const d = Math.hypot(a - x, b - y) * g;
    if (k === 1) ends[0] = s.length;
    if (k === points.length - 2) ends[1] = s.length;
    const cuts = [0];
    for (const [p, q] of [[x, a], [y, b], [x - y, a - b]]) {
      for (let n = Math.floor(Math.min(p, q)) + 1; n < Math.max(p, q); n++) cuts.push((n - p) / (q - p));
    }
    for (const t of cuts.sort((l, r) => l - r)) {
      const distance = length + t * d;
      if ((1 - t) * d <= MERGE_M || distance - s.at(-1) <= MERGE_M) continue;
      add(x + (a - x) * t, y + (b - y) * t, distance);
    }
    length += d;
  }
  if (!cyclic) {
    const [x, y] = points.at(-1);
    add(x / g, y / g, length);
  }
  if (s.length < 2) return null;
  ends[0] ??= s.length - 1;
  return { s, cyclic, length, ends, weights, xy, own: new Uint8Array(s.length - (cyclic ? 0 : 1)).fill(1) };
}

const dot = (row, h) => {
  let v = 0;
  for (const [i, w] of row) v += h[i] * w;
  return v;
};

// Project a change of grade onto the grid vertices that support it.
// A station can occur in all three samples, so combine coefficients
// before finding the shortest correction.
function correct(line, s, b, height, target, original) {
  const row = new Map();
  for (const [k, w] of changeTerms(line, s, b)) {
    if (!w) continue;
    for (const [c, a] of line.weights[k]) row.set(c, (row.get(c) ?? 0) + a * w);
  }
  project(row, height, target, original);
}

function project(row, height, target, original) {
  const value = dot(row, height);
  if (Math.abs(value) <= target) return;
  let norm = 0;
  for (const w of row.values()) norm += w * w;
  if (norm === 0) return;
  const scale = (Math.sign(value) * target - value) / norm;
  for (const [c, w] of row) {
    if (!original.has(c)) original.set(c, height[c]);
    height[c] += scale * w;
  }
}

// Solve an overlapping window around each affected square from the
// original anchors. Retain only its interior. No iteration can carry
// information from one window to the next.
const SIDE = 12;
const BUFFER = 8;
export const GRID_REACH = SIDE + BUFFER + DEFAULT_LIMITS.grade_change_base_m;

function segments({ points, cyclic }, x, y) {
  const out = [];
  let part;
  // Clip each step to the window, including a step whose ends both
  // lie outside. A clipped end is artificial and has no grade beyond it.
  for (let k = 0; k < points.length - (cyclic ? 0 : 1); k++) {
    const [a, b] = points[k];
    const [c, d] = points[(k + 1) % points.length];
    let low = 0, high = 1;
    for (const [p, q, origin] of [[a, c, x], [b, d, y]]) {
      if (p === q) {
        if (p < origin - BUFFER || p > origin + SIDE + BUFFER) high = -1;
      } else {
        const start = (origin - BUFFER - p) / (q - p);
        const end = (origin + SIDE + BUFFER - p) / (q - p);
        low = Math.max(low, Math.min(start, end));
        high = Math.min(high, Math.max(start, end));
      }
    }
    if (high <= low) {
      part = null;
      continue;
    }
    const point = t => [a + (c - a) * t, b + (d - b) * t];
    if (!part || low > 0) {
      part = { points: [low === 0 ? points[k] : point(low)], cyclic: false, cutStart: low > 0 || k > 0 };
      out.push(part);
    }
    part.points.push(high === 1 ? points[(k + 1) % points.length] : point(high));
    part.cutEnd = high < 1 || k + 2 < points.length;
    if (high < 1) part = null;
  }
  const head = out[0], tail = out.at(-1);
  if (cyclic && head && !head.cutStart && !tail.cutEnd) {
    if (head === tail) return [{ points, cyclic }];
    tail.points.push(...head.points.slice(1));
    tail.cutEnd = head.cutEnd;
    out.shift();
  }
  return out;
}

const ROW = 11;

export function settleRoadGrid(grid, travel, height, fitted, outer) {
  const { grade_change: grade, grade_change_least_m: least, grade_change_base_m: base } = DEFAULT_LIMITS;
  const target = 1.5 * grade;
  const pathSet = new Set();
  const areas = new Map();
  const values = line => line.weights.map(w => w.length ? dot(w, height) : NaN);
  // Where a line's changes of grade are read (forEachRow) and between which
  // breakpoints (way-lines.mjs changeAt): the same for every height, so
  // found once a patch. ROW numbers a reading, in one array: an object each
  // took longer to collect than the readings took to find.
  function rowsOf(line) {
    const rows = [];
    forEachRow(line, least, base, (s, b) => {
      if ((line.cutStart && s < b) || (line.cutEnd && s + b > line.length)) return;
      const [i, j, f] = spanAt(line, s + b), [k, l, g] = spanAt(line, s), [m, n, e] = spanAt(line, s - b);
      rows.push(s, b, i, j, f, k, l, g, m, n, e); // ROW of them
    });
    return rows;
  }
  function scan(line, rows, visit) {
    const h = values(line);
    for (let r = 0; r < rows.length; r += ROW) {
      const b = rows[r + 1], f = rows[r + 4], g = rows[r + 7], e = rows[r + 10];
      const v = ((1 - f) * h[rows[r + 2]] + f * h[rows[r + 3]] - 2 * ((1 - g) * h[rows[r + 5]] + g * h[rows[r + 6]]) + ((1 - e) * h[rows[r + 8]] + e * h[rows[r + 9]])) / b;
      if (Math.abs(v) > target + 0.001) visit(rows[r], b);
    }
  }
  for (const path of travel) {
    const line = profile(grid, path, fitted);
    if (!line) continue;
    scan(line, rowsOf(line), (s, b) => {
      for (const [k, weight] of changeTerms(line, s, b)) if (weight) {
        const [x, y] = line.xy[k].map(q => Math.floor(q / SIDE) * SIDE);
        areas.set(x + "," + y, [x, y]);
      }
    });
  }
  // A level run can still tilt sharply across the outer half metre.
  // Resolve the two endpoint heights on the same triangles as the
  // longitudinal profile, then adjust both sets of chords together.
  const tilts = [];
  for (const { ids } of outer?.sections ?? []) {
    const points = ids.map(i => [outer.x[i], outer.y[i]]);
    const line = profile(grid, { points, cyclic: false }, fitted);
    if (!line || !line.weights[0].length || !line.weights.at(-1).length) continue;
    const row = new Map();
    for (const [c, w] of line.weights[0]) row.set(c, w);
    for (const [c, w] of line.weights.at(-1)) row.set(c, (row.get(c) ?? 0) - w);
    const limit = DEFAULT_LIMITS.crossfall * line.length;
    if (Math.abs(dot(row, height)) <= limit + 1e-6) continue;
    const corners = [...line.weights[0], ...line.weights.at(-1)];
    tilts.push({ row, limit, corners });
    for (const [, , a, b] of corners) {
      const x = Math.floor(a / SIDE) * SIDE, y = Math.floor(b / SIDE) * SIDE;
      areas.set(x + "," + y, [x, y]);
    }
  }
  const boxes = travel.map(({ points }) => [0, 1].flatMap(axis => {
    const at = points.map(p => p[axis]);
    return [at.reduce((a, b) => Math.min(a, b)), at.reduce((a, b) => Math.max(a, b))];
  }));
  const result = new Map();
  let largest = 0;
  for (const [x, y] of areas.values()) {
    const inside = ([a, b]) => a >= x && a < x + SIDE && b >= y && b < y + SIDE;
    const lines = [], keep = new Set();
    const near = travel.filter((_, k) => {
      const [left, right, bottom, top] = boxes[k];
      return right >= x - BUFFER && left <= x + SIDE + BUFFER && top >= y - BUFFER && bottom <= y + SIDE + BUFFER;
    });
    for (const path of near) {
      for (const part of segments(path, x, y)) {
        const line = profile(grid, part, fitted);
        if (!line) continue;
        line.cutStart = part.cutStart;
        line.cutEnd = part.cutEnd;
        lines.push([line, rowsOf(line), path]);
        for (const row of line.weights) for (const [c, , a, b] of row) if (inside([a, b])) keep.add(c);
      }
    }
    const across = tilts.filter(({ corners }) => corners.some(([, , a, b]) =>
      a >= x - BUFFER && a < x + SIDE + BUFFER && b >= y - BUFFER && b < y + SIDE + BUFFER));
    for (const { corners } of across) {
      for (const [c, , a, b] of corners) if (inside([a, b])) keep.add(c);
    }
    const original = new Map();
    for (let pass = 0; pass < 20; pass++) {
      let changed = false;
      for (const [line, rows, path] of lines) {
        scan(line, rows, (s, b) => {
          changed = true;
          pathSet.add(path);
          correct(line, s, b, height, target, original);
        });
      }
      for (const { row, limit } of across) {
        if (Math.abs(dot(row, height)) <= limit + 1e-6) continue;
        changed = true;
        project(row, height, limit, original);
      }
      if (!changed) break;
    }
    for (const [c, h] of original) {
      if (keep.has(c) && height[c] !== h) {
        largest = Math.max(largest, Math.abs(height[c] - h));
        result.set(c, height[c]);
      }
      height[c] = h;
    }
  }
  for (const [c, z] of result) height[c] = z;
  return { paths: pathSet.size, vertices: result.size, max_m: largest };
}
