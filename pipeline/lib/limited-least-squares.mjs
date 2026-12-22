// The fit's two solvers (docs/GRADING.md, The solve).
//
// LeastSquares: the least squares ½ xᵀPx − qᵀx (P positive definite)
// subject to limits gᵀx ≤ h added as they are found, by the dual
// active-set method of Goldfarb and Idnani (Math. Programming 27, 1983):
// from the unconstrained minimiser, each violated limit is made active by
// a step that keeps every active limit held and every multiplier at least
// zero, dropping a limit whose multiplier reaches zero on the way. Each
// full step raises the objective, at most as many partial steps as there
// are active limits come between two full steps, and no active set
// repeats: the method ends in finitely many steps, with the exact
// minimiser (to the arithmetic's rounding) or the finding that the limits
// cannot all be met. P is factored once (sparse Cholesky); the active
// limits' matrix S = G_A P⁻¹ G_Aᵀ is kept as its dense Cholesky factor,
// a row added or one taken out (and the rest updated) at each change.
//
// leastSlack: the least total slack Σ e over limits |gᵀx + d| ≤ t + e, a
// linear programme, by long-step path following from a feasible start
// (Wright, Primal-Dual Interior-Point Methods, 1997, ch. 5, algorithm LPF):
// every iterate in the wide neighbourhood s_i z_i ≥ γ μ, every step the
// Newton step towards σ μ (σ within [σ_min, σ_max], Mehrotra's choice)
// taken as far as it stays there, halving from the longest that keeps s
// and z positive. Wright's lemma 5.10 bounds that step below by ᾱ = 2^{3/2}
// (σ / m) γ (1 − γ) / (1 + γ), so μ falls by at least the factor
// 1 − ᾱ (1 − σ) / 4 every step (each step at least ᾱ / 2, and μ held to fall
// by at least half what exact arithmetic gives): the number of steps to reach a gap is
// known before the first. A step shorter than ᾱ / 2 (the arithmetic has
// failed the theory), or a solve that has not reached its gap within that
// many steps, stops there: every iterate is feasible (each limit met with
// its own slack, the hard ones without), so the last is returned with its
// duality gap, the most its total slack lies above the least, for the
// caller to report. It never stops a build.

import { SymmetricMatrix, cholesky, minimumDegreeOrder } from "./sparse-cholesky.mjs";

// A curvature or pivot below √ε of what formed it has lost at least half
// its digits to cancellation: it is rounding.
const ROUNDING = Math.sqrt(Number.EPSILON);

const dotRow = ({ idx, val }, v) => {
  let sum = 0;
  for (let k = 0; k < idx.length; k += 1) sum += val[k] * v[idx[k]];
  return sum;
};

export class LeastSquares {
  // P: compressed upper triangle (SymmetricMatrix.done()), q its right side.
  constructor(P, q) {
    this.factor = cholesky(P, minimumDegreeOrder(P));
    this.x0 = this.factor.solve(q);
    this.limits = [];
    this.reset();
  }

  // Back to the unconstrained minimiser, no limit active.
  reset() {
    this.x = Float64Array.from(this.x0);
    this.active = [];
    this.u = [];
    this.L = [];
  }

  // A limit gᵀx ≤ h (g as sparse idx, val); returns its index.
  limit(idx, val, h) {
    this.limits.push({ idx, val, h });
    return this.limits.length - 1;
  }

  violation(r) {
    return dotRow(this.limits[r], this.x) - this.limits[r].h;
  }

  // Meets every limit to within `tolerance`: true, or false where they
  // cannot all be met (the state is then no solution).
  solve(tolerance) {
    const n = this.x.length;
    const isActive = new Uint8Array(this.limits.length);
    for (const j of this.active) isActive[j] = 1;
    for (;;) {
      let [p, worst] = [-1, tolerance];
      for (let r = 0; r < this.limits.length; r += 1) {
        if (isActive[r]) continue;
        const v = this.violation(r);
        if (v > worst) [p, worst] = [r, v];
      }
      if (p < 0) return true;
      const g = this.limits[p];
      let added = 0;
      for (;;) {
        const rhs = new Float64Array(n);
        for (let k = 0; k < g.idx.length; k += 1) rhs[g.idx[k]] += g.val[k];
        const w = this.factor.solve(rhs);
        // r: the active multipliers' change per unit of p's; z: the step in
        // x per unit, P⁻¹ (g − G_Aᵀ r), along which every active limit
        // stays held.
        const r = this.cholSolve(this.active.map((j) => dotRow(this.limits[j], w)));
        this.active.forEach((j, i) => {
          const { idx, val } = this.limits[j];
          for (let k = 0; k < idx.length; k += 1) rhs[idx[k]] -= r[i] * val[k];
        });
        const z = this.factor.solve(rhs);
        const curve = dotRow(g, z);
        const full = curve > ROUNDING * dotRow(g, w) ? this.violation(p) / curve : Infinity;
        let [partial, k] = [Infinity, -1];
        r.forEach((ri, i) => {
          if (ri > 0 && this.u[i] / ri < partial) [partial, k] = [this.u[i] / ri, i];
        });
        const t = Math.min(full, partial);
        if (t === Infinity) return false;
        if (full < Infinity) for (let i = 0; i < n; i += 1) this.x[i] -= t * z[i];
        r.forEach((ri, i) => (this.u[i] -= t * ri));
        added += t;
        if (t === full) {
          this.append(p, w, added);
          isActive[p] = 1;
          break;
        }
        isActive[this.active[k]] = 0;
        this.drop(k);
      }
    }
  }

  // S⁻¹ a through its factor.
  cholSolve(a) {
    const { L } = this;
    const y = Float64Array.from(a);
    for (let i = 0; i < y.length; i += 1) {
      for (let k = 0; k < i; k += 1) y[i] -= L[i][k] * y[k];
      y[i] /= L[i][i];
    }
    for (let i = y.length - 1; i >= 0; i -= 1) {
      for (let k = i + 1; k < y.length; k += 1) y[i] -= L[k][i] * y[k];
      y[i] /= L[i][i];
    }
    return y;
  }

  // Limit p made active with multiplier u (w = P⁻¹ g_p): S gains a row
  // and column, its factor a row (a forward solve).
  append(p, w, u) {
    const { L } = this;
    const m = L.length;
    const row = new Float64Array(m + 1);
    this.active.forEach((j, i) => (row[i] = dotRow(this.limits[j], w)));
    row[m] = dotRow(this.limits[p], w);
    for (let i = 0; i < m; i += 1) {
      for (let k = 0; k < i; k += 1) row[i] -= L[i][k] * row[k];
      row[i] /= L[i][i];
    }
    let rest = row[m];
    for (let k = 0; k < m; k += 1) rest -= row[k] ** 2;
    row[m] = Math.sqrt(rest);
    L.push(row);
    this.active.push(p);
    this.u.push(u);
  }

  // The k-th active limit dropped: its row and column leave S; the factor's
  // rows below lose their k-th entry, and the block below and right of it
  // takes back that column's part by a rank-one update (Givens rotations).
  drop(k) {
    const { L } = this;
    const x = L.slice(k + 1).map((row) => row[k]);
    L.splice(k, 1);
    this.active.splice(k, 1);
    this.u.splice(k, 1);
    for (let i = k; i < L.length; i += 1) {
      const row = new Float64Array(i + 1);
      row.set(L[i].subarray(0, k));
      row.set(L[i].subarray(k + 1), k);
      L[i] = row;
    }
    for (let j = k; j < L.length; j += 1) {
      const [d, xj] = [L[j][j], x[j - k]];
      const r = Math.hypot(d, xj);
      const [c, s] = [r / d, xj / d];
      L[j][j] = r;
      for (let i = j + 1; i < L.length; i += 1) {
        L[i][j] = (L[i][j] + s * x[i - k]) / c;
        x[i - k] = c * x[i - k] - s * L[i][j];
      }
    }
  }
}

// The least total slack: rows { idx, val, d, t, hard } over unknowns x,
// each |gᵀx + d| ≤ t + e, e ≥ 0 (a hard row: e = 0), the total of e within
// `gap` of the least. x must meet every hard row with room on both sides
// of at least a third of the larger. Returns { x: the unknowns there (x
// with those the rows touch moved), gap: the most the total slack there
// lies above the least (at most `gap` where the solve reached it) }.
export function leastSlack(rows, x, gap) {
  // The unknowns the rows touch, then one slack per row that has one.
  const column = new Map();
  for (const { idx } of rows) for (const i of idx) if (!column.has(i)) column.set(i, column.size);
  const nx = column.size;
  let N = nx;
  const slack = rows.map((row) => (row.hard ? -1 : N++));
  // G v ≤ h: g x − e ≤ t − d; −g x − e ≤ t + d; −e ≤ 0. Cost: Σ e.
  const G = [];
  const h = [];
  const owner = [];
  rows.forEach(({ idx, val, d, t }, r) => {
    const e = slack[r] >= 0 ? [slack[r]] : [];
    for (const sign of [1, -1]) {
      G.push({ idx: Int32Array.from([...[...idx].map((i) => column.get(i)), ...e]), val: Float64Array.from([...[...val].map((value) => sign * value), ...e.map(() => -1)]) });
      h.push(t - sign * d);
      owner.push(r);
    }
    if (e.length) {
      G.push({ idx: Int32Array.of(e[0]), val: Float64Array.of(-1) });
      h.push(0);
      owner.push(r);
    }
  });
  const m = G.length;
  // Start: x as given, every slack E, twice the largest room any row needs;
  // each slack's three duals 1/3 (they cancel its cost, each row's two
  // signs each other: dual feasible), so s∘z lies within a factor 3 of E /
  // 3; each hard row's two duals equal, E / 3 over its larger room.
  const [GAMMA, SIGMA_MIN, SIGMA_MAX] = [1e-3, 0.01, 0.5];
  const v = new Float64Array(N);
  for (const [i, k] of column) v[k] = x[i];
  const E = 2 * G.reduce((most, row, k) => (slack[owner[k]] >= 0 ? Math.max(most, Math.abs(h[k] - dotRow(row, v))) : most), 1);
  for (const k of slack) if (k >= 0) v[k] = E;
  let s = Float64Array.from(G, (row, k) => h[k] - dotRow(row, v));
  let z = new Float64Array(m);
  for (let k = 0; k < m; k += slack[owner[k]] >= 0 ? 3 : 2) z.fill(slack[owner[k]] >= 0 ? 1 / 3 : E / 3 / Math.max(s[k], s[k + 1]), k, k + (slack[owner[k]] >= 0 ? 3 : 2));
  const muOf = (ss, zz) => ss.reduce((sum, value, k) => sum + value * zz[k], 0) / m;
  const least = (sigma) => (2 ** 1.5 * sigma * GAMMA * (1 - GAMMA)) / (m * (1 + GAMMA));
  const end = gap / m;
  const most = Math.ceil(Math.log(muOf(s, z) / end) / -Math.log(1 - (least(SIGMA_MIN) * (1 - SIGMA_MAX)) / 4));
  // The Newton system's pattern, order and each row's places in it, fixed.
  const pattern = new SymmetricMatrix(N);
  for (const { idx } of G) for (const a of idx) for (const b of idx) if (a <= b) pattern.add(a, b, 0);
  const H = pattern.done();
  const order = minimumDegreeOrder(H);
  const place = (a, b) => {
    let [lo, hi] = [H.ptr[a], H.ptr[a + 1] - 1];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (H.idx[mid] < b) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const places = G.map(({ idx, val }) => {
    const out = [];
    for (let a = 0; a < idx.length; a += 1) for (let b = 0; b < idx.length; b += 1) if (idx[a] <= idx[b]) out.push(place(idx[a], idx[b]), val[a] * val[b]);
    return out;
  });
  let stuck = false;
  for (let step = 0; muOf(s, z) > end && step < most && !stuck; step += 1) {
    const mu = muOf(s, z);
    // The Newton system (with what residuals the arithmetic leaves), and
    // the direction towards s∘z = target.
    const val = new Float64Array(H.idx.length);
    const rp = Float64Array.from(G, (row, k) => dotRow(row, v) + s[k] - h[k]);
    places.forEach((list, k) => {
      for (let i = 0; i < list.length; i += 2) val[list[i]] += (z[k] / s[k]) * list[i + 1];
    });
    const factor = cholesky({ ...H, val }, order, ROUNDING);
    const direction = (target) => {
      const rhs = new Float64Array(N).fill(-1, nx);
      G.forEach(({ idx, val }, k) => {
        const inner = (z[k] / s[k]) * rp[k] + (target - s[k] * z[k]) / s[k] + z[k];
        for (let a = 0; a < idx.length; a += 1) rhs[idx[a]] -= val[a] * inner;
      });
      const dv = factor.solve(rhs);
      const ds = Float64Array.from(G, (row, k) => -rp[k] - dotRow(row, dv));
      return { dv, ds, dz: Float64Array.from(ds, (d, k) => (target - s[k] * z[k] - z[k] * d) / s[k]) };
    };
    const longest = ({ ds, dz }) => {
      let alpha = 1;
      for (let k = 0; k < m; k += 1) {
        if (ds[k] < 0) alpha = Math.min(alpha, -s[k] / ds[k]);
        if (dz[k] < 0) alpha = Math.min(alpha, -z[k] / dz[k]);
      }
      return alpha;
    };
    const at = ({ ds, dz }, alpha) => [s.map((value, k) => value + alpha * ds[k]), z.map((value, k) => value + alpha * dz[k])];
    // Mehrotra's σ: μ after the longest step without centring, over μ, cubed.
    const affine = direction(0);
    const sigma = Math.min(SIGMA_MAX, Math.max(SIGMA_MIN, (muOf(...at(affine, longest(affine))) / mu) ** 3));
    const centred = direction(sigma * mu);
    let alpha = longest(centred);
    if (alpha < 1) alpha *= 1 - Number.EPSILON;
    for (; ; alpha /= 2) {
      if (alpha < least(sigma) / 2) {
        stuck = true;
        break;
      }
      const [ss, zz] = at(centred, alpha);
      const muNew = muOf(ss, zz);
      if (ss.every((value, k) => value * zz[k] >= GAMMA * muNew) && muNew <= (1 - (alpha * (1 - sigma)) / 2) * mu) {
        v.set(v.map((value, i) => value + alpha * centred.dv[i]));
        [s, z] = [ss, zz];
        break;
      }
    }
  }
  const out = Float64Array.from(x);
  for (const [i, k] of column) out[i] = v[k];
  return { x: out, gap: m * muOf(s, z) };
}
