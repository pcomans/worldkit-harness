// The fit's solvers (docs/GRADING.md, The solve) against exact answers
// found independently: every active set of small random programmes
// enumerated, each solved by Gaussian elimination, the best one that meets
// every limit with multipliers at least zero kept; and the least total
// slack found by enumerating every vertex of a small linear programme.

import assert from "node:assert/strict";
import test from "node:test";

import { LeastSquares, leastSlack } from "../pipeline/lib/limited-least-squares.mjs";
import { SymmetricMatrix } from "../pipeline/lib/sparse-cholesky.mjs";

function random(seed) {
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  return { next, gauss: () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next()) };
}

function eliminate(A, b) {
  const n = b.length;
  [A, b] = [A.map((row) => [...row]), [...b]];
  for (let i = 0; i < n; i += 1) {
    let p = i;
    for (let k = i + 1; k < n; k += 1) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p], b[i], b[p]] = [A[p], A[i], b[p], b[i]];
    for (let k = i + 1; k < n; k += 1) {
      const f = A[k][i] / A[i][i];
      for (let j = i; j < n; j += 1) A[k][j] -= f * A[i][j];
      b[k] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = b[i];
    for (let j = i + 1; j < n; j += 1) sum -= A[i][j] * x[j];
    x[i] = sum / A[i][i];
  }
  return x;
}

test("the least squares under limits is the exact minimiser of every small random programme, conditioning 1–1e9, with dependent and repeated limits", () => {
  const failures = [];
  for (let trial = 0; trial < 160; trial += 1) {
    const { next, gauss } = random(trial + 1);
    const n = 3 + Math.floor(next() * 3);
    const cond = [1, 1e3, 1e6, 1e9][trial % 4];
    const P = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let r = 0; r < n + 2; r += 1) {
      const a = Array.from({ length: n }, gauss);
      const w = r === 0 ? 1 / cond : 1;
      for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) P[i][j] += w * a[i] * a[j];
    }
    const centre = Array.from({ length: n }, () => 3000 * (trial % 2) + gauss());
    const q = P.map((row) => row.reduce((sum, value, j) => sum + value * centre[j], 0));
    // Second and first differences within ± a limit, a repeated one now and then.
    const G = [];
    const h = [];
    const limit = 0.05 + 0.2 * next();
    for (let i = 0; i + 2 < n + 1; i += 1) {
      const row = new Array(n).fill(0);
      if (i + 2 < n) [row[i], row[i + 1], row[i + 2]] = [1, -2, 1];
      else [row[0], row[1]] = [-1, 1];
      const d = 0.1 * gauss();
      for (const sign of [1, -1]) {
        G.push(row.map((value) => sign * value));
        h.push(limit - sign * d);
      }
    }
    if (trial % 3 === 0) {
      G.push([...G[0]]);
      h.push(h[0]);
    }
    const objective = (x) => x.reduce((sum, xi, i) => sum - q[i] * xi + 0.5 * xi * P[i].reduce((s2, value, j) => s2 + value * x[j], 0), 0);
    let best = null;
    const visit = (from, active) => {
      const M = [...P.map((row, i) => [...row, ...active.map((a) => G[a][i])]), ...active.map((a) => [...G[a], ...active.map(() => 0)])];
      const solution = eliminate(M, [...q, ...active.map((a) => h[a])]);
      if (solution) {
        const x = solution.slice(0, n);
        if (solution.slice(n).every((u) => u >= -1e-10) && G.every((row, r) => row.reduce((sum, value, j) => sum + value * x[j], 0) <= h[r] + 1e-9) && (!best || objective(x) < best.value)) best = { x, value: objective(x) };
      }
      if (active.length < n) for (let a = from; a < G.length; a += 1) visit(a + 1, [...active, a]);
    };
    visit(0, []);
    const matrix = new SymmetricMatrix(n);
    for (let i = 0; i < n; i += 1) for (let j = i; j < n; j += 1) matrix.add(i, j, P[i][j]);
    const solver = new LeastSquares(matrix.done(), Float64Array.from(q));
    G.forEach((row, r) => {
      const idx = row.flatMap((value, j) => (value ? [j] : []));
      solver.limit(Int32Array.from(idx), Float64Array.from(idx, (j) => row[j]), h[r]);
    });
    assert.ok(solver.solve(1e-12));
    const x = [...solver.x];
    const over = Math.max(...G.map((row, r) => row.reduce((sum, value, j) => sum + value * x[j], 0) - h[r]));
    const above = objective(x) - best.value;
    if (over > 1e-9 || above > 1e-9 * Math.max(1, Math.abs(best.value))) failures.push(`trial ${trial} (n ${n}, conditioning ${cond}): ${over} over a limit, ${above} above the least`);
  }
  assert.deepEqual(failures, []);
});

test("limits that cannot all be met are found so; their least total slack is that of every vertex enumerated", () => {
  const failures = [];
  for (let trial = 0; trial < 40; trial += 1) {
    const { next, gauss } = random(1000 + trial);
    // Heights 1 … n − 1 of a line held at 0 at its start and H at its end,
    // each second difference within a limit: too little room for H.
    const n = 3 + Math.floor(next() * 3);
    const limit = 0.05 + 0.1 * next();
    const H = (n + 1) * (n + 1) * limit * (1 + next());
    const rows = [];
    for (let i = 0; i <= n - 1; i += 1) {
      // h_{i−1} − 2 h_i + h_{i+1}, h_0 = 0, h_{n} = H, unknowns 0 … n − 1 for h_1 … h_n−1 … (one-based).
      const terms = [[i - 1, 1], [i, -2], [i + 1, 1]].filter(([j]) => j >= 0 && j < n - 1);
      rows.push({ idx: Int32Array.from(terms, ([j]) => j), val: Float64Array.from(terms, ([, c]) => c), d: i + 1 === n ? H : 0, t: limit });
    }
    rows.push({ idx: Int32Array.of(0), val: Float64Array.of(1), d: 0, t: limit });
    const matrix = new SymmetricMatrix(n - 1);
    for (let i = 0; i < n - 1; i += 1) matrix.add(i, i, 1);
    const solver = new LeastSquares(matrix.done(), Float64Array.from({ length: n - 1 }, gauss));
    for (const { idx, val, d, t } of rows) for (const sign of [1, -1]) solver.limit(idx, val.map((value) => sign * value), t - sign * d);
    if (solver.solve(1e-12)) {
      failures.push(`trial ${trial}: met limits that cannot be met`);
      continue;
    }
    const { x, gap } = leastSlack(rows, solver.x, 1e-10);
    if (!(gap <= 1e-10)) failures.push(`trial ${trial}: stopped ${gap} short of the least`);
    const e = rows.map(({ idx, val, d, t }) => Math.max(0, Math.abs([...idx].reduce((sum, j, k) => sum + val[k] * x[j], d)) - t));
    const total = e.reduce((sum, value) => sum + value, 0);
    // Every vertex: n − 1 unknowns, each row's slack max(0, |g x + d| − t),
    // the least over every choice of n − 1 rows held at ± their limit.
    let least = Infinity;
    const choose = (from, chosen) => {
      if (chosen.length === n - 1) {
        for (let mask = 0; mask < 2 ** chosen.length; mask += 1) {
          const A = chosen.map((r) => Array.from({ length: n - 1 }, (_, j) => rows[r].val[[...rows[r].idx].indexOf(j)] ?? 0));
          const b = chosen.map((r, k) => ((mask >> k) & 1 ? 1 : -1) * rows[r].t - rows[r].d);
          const x = eliminate(A, b);
          if (!x) continue;
          least = Math.min(least, rows.reduce((sum, { idx, val, d, t }) => sum + Math.max(0, Math.abs([...idx].reduce((s2, j, k) => s2 + val[k] * x[j], d)) - t), 0));
        }
        return;
      }
      for (let r = from; r < rows.length; r += 1) choose(r + 1, [...chosen, r]);
    };
    choose(0, []);
    if (!(Math.abs(total - least) <= 1e-8)) failures.push(`trial ${trial}: least total slack ${total}, enumerated ${least}`);
    // With every limit raised by its slack, the least squares meets them.
    const raised = new LeastSquares(matrix.done(), Float64Array.from({ length: n - 1 }, gauss));
    rows.forEach(({ idx, val, d, t }, r) => {
      for (const sign of [1, -1]) raised.limit(idx, val.map((value) => sign * value), t + e[r] + 1e-12 - sign * d);
    });
    if (!raised.solve(1e-12)) failures.push(`trial ${trial}: the limits raised by their slacks are not met`);
  }
  assert.deepEqual(failures, []);
});

test("the least-slack programme never stops a build: stopped short of its gap (here a gap of 1e-300, which the arithmetic cannot reach), it returns its last point, which meets every hard limit, its total slack within the gap it returns of the least; and a programme of 60,000 limits starts without overflowing the stack", () => {
  const failures = [];
  for (let trial = 0; trial < 10; trial += 1) {
    const { next } = random(2000 + trial);
    // A line of n heights from 0 to H, each second difference within a
    // limit (too little room), its first step held hard to the level.
    const n = 4 + Math.floor(next() * 3);
    const limit = 0.05 + 0.1 * next();
    const H = (n + 1) * (n + 1) * limit * (1 + next());
    const rows = [];
    for (let i = 0; i <= n - 1; i += 1) {
      const terms = [[i - 1, 1], [i, -2], [i + 1, 1]].filter(([j]) => j >= 0 && j < n - 1);
      rows.push({ idx: Int32Array.from(terms, ([j]) => j), val: Float64Array.from(terms, ([, c]) => c), d: i + 1 === n ? H : 0, t: limit });
    }
    rows.push({ idx: Int32Array.of(0), val: Float64Array.of(1), d: 0, t: limit, hard: true });
    let result;
    try {
      result = leastSlack(rows, new Float64Array(n - 1), 1e-300);
    } catch (error) {
      failures.push(`trial ${trial}: ${error.message}`);
      continue;
    }
    const { x, gap } = result;
    const reading = ({ idx, val, d }) => Math.abs([...idx].reduce((sum, j, k) => sum + val[k] * x[j], d));
    if (!(reading(rows.at(-1)) <= limit)) failures.push(`trial ${trial}: the hard limit read ${reading(rows.at(-1))}`);
    const total = rows.slice(0, -1).reduce((sum, row) => sum + Math.max(0, reading(row) - row.t), 0);
    const solved = leastSlack(rows, new Float64Array(n - 1), 1e-12);
    const least = rows.slice(0, -1).reduce((sum, { idx, val, d, t }) => sum + Math.max(0, Math.abs([...idx].reduce((s2, j, k) => s2 + val[k] * solved.x[j], d)) - t), 0);
    if (!(gap > 0 && total <= least + gap + 1e-9)) failures.push(`trial ${trial}: total slack ${total}, the least ${least}, within ${gap}`);
  }
  const many = Array.from({ length: 60000 }, (_, i) => ({ idx: Int32Array.of(i), val: Float64Array.of(1), d: 0, t: 1 }));
  try {
    leastSlack(many, new Float64Array(60000).fill(2), Infinity);
  } catch (error) {
    failures.push(`60,000 limits: ${error.message}`);
  }
  assert.deepEqual(failures, []);
});
