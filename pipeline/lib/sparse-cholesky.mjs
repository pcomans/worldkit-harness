// Sparse symmetric positive definite systems for the way fit
// (docs/GRADING.md, The solve): assembled from triplets into compressed
// rows, ordered by minimum degree, factorised once by Cholesky and solved
// as often as needed. Everything runs in a fixed order, so results are the
// same bit for bit on every run.

const BUFFER_LIMIT = 1 << 22;

// A symmetric matrix built by adding entries; only the upper triangle
// (row ≤ column) is kept. Entries added at the same place are summed in the
// order they were added.
export class SymmetricMatrix {
  constructor(n) {
    this.n = n;
    this.length = 0;
    this.rows = new Int32Array(1 << 16);
    this.cols = new Int32Array(1 << 16);
    this.vals = new Float64Array(1 << 16);
    this.ptr = new Int32Array(n + 1);
    this.idx = new Int32Array(0);
    this.val = new Float64Array(0);
  }

  add(i, j, value) {
    if (this.length === this.rows.length) {
      if (this.length >= BUFFER_LIMIT) this.compress();
      else {
        const grow = (array) => {
          const next = new array.constructor(array.length * 2);
          next.set(array);
          return next;
        };
        [this.rows, this.cols, this.vals] = [grow(this.rows), grow(this.cols), grow(this.vals)];
      }
    }
    const k = this.length++;
    [this.rows[k], this.cols[k], this.vals[k]] = i <= j ? [i, j, value] : [j, i, value];
  }

  // Merges the added entries into the compressed rows: each row's columns
  // ascending, entries at one place summed (compressed ones first, then the
  // added ones in order).
  compress() {
    const { n, ptr, idx, val } = this;
    const count = new Int32Array(n + 1);
    for (let i = 0; i < n; i += 1) count[i + 1] = ptr[i + 1] - ptr[i];
    for (let k = 0; k < this.length; k += 1) count[this.rows[k] + 1] += 1;
    for (let i = 0; i < n; i += 1) count[i + 1] += count[i];
    const next = count.slice(0, n);
    const cols = new Int32Array(count[n]);
    const vals = new Float64Array(count[n]);
    for (let i = 0; i < n; i += 1) {
      for (let p = ptr[i]; p < ptr[i + 1]; p += 1) {
        cols[next[i]] = idx[p];
        vals[next[i]++] = val[p];
      }
    }
    for (let k = 0; k < this.length; k += 1) {
      const i = this.rows[k];
      cols[next[i]] = this.cols[k];
      vals[next[i]++] = this.vals[k];
    }
    // Sort each row by column (stably, so entries at one place keep their
    // order) and sum repeated columns.
    const outPtr = new Int32Array(n + 1);
    let out = 0;
    for (let i = 0; i < n; i += 1) {
      const [from, to] = [count[i], count[i + 1]];
      const sorted = Array.from({ length: to - from }, (_, k) => from + k).sort((a, b) => cols[a] - cols[b]);
      const [c, v] = [Int32Array.from(sorted, (p) => cols[p]), Float64Array.from(sorted, (p) => vals[p])];
      cols.set(c, from);
      vals.set(v, from);
      for (let p = from; p < to; p += 1) {
        if (out > outPtr[i] && cols[out - 1] === cols[p]) vals[out - 1] += vals[p];
        else {
          cols[out] = cols[p];
          vals[out++] = vals[p];
        }
      }
      outPtr[i + 1] = out;
    }
    this.ptr = outPtr;
    this.idx = cols.slice(0, out);
    this.val = vals.slice(0, out);
    this.length = 0;
  }

  // The compressed upper triangle { n, ptr, idx, val }.
  done() {
    this.compress();
    this.rows = this.cols = this.vals = null;
    return { n: this.n, ptr: this.ptr, idx: this.idx, val: this.val };
  }
}

// y = A x for a compressed upper triangle A.
export function multiply(A, x) {
  const y = new Float64Array(A.n);
  for (let i = 0; i < A.n; i += 1) {
    for (let p = A.ptr[i]; p < A.ptr[i + 1]; p += 1) {
      const j = A.idx[p];
      y[i] += A.val[p] * x[j];
      if (j !== i) y[j] += A.val[p] * x[i];
    }
  }
  return y;
}

// The elimination order by minimum degree on A's graph: each step takes the
// unknown with the fewest uneliminated neighbours (among equals the one
// queued last) and joins its neighbours to each other. Returns order[k], the
// unknown eliminated at step k.
export function minimumDegreeOrder(A) {
  const { n, ptr, idx } = A;
  const degree = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    for (let p = ptr[i]; p < ptr[i + 1]; p += 1) {
      if (idx[p] === i) continue;
      degree[i] += 1;
      degree[idx[p]] += 1;
    }
  }
  const adj = Array.from(degree, (d) => new Int32Array(d));
  const fill = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    for (let p = ptr[i]; p < ptr[i + 1]; p += 1) {
      const j = idx[p];
      if (j === i) continue;
      adj[i][fill[i]++] = j;
      adj[j][fill[j]++] = i;
    }
  }
  for (const list of adj) list.sort();
  const done = new Uint8Array(n);
  const buckets = [];
  const push = (i) => (buckets[adj[i].length] ??= []).push(i);
  for (let i = n - 1; i >= 0; i -= 1) push(i);
  const order = new Int32Array(n);
  const merged = [];
  for (let step = 0, low = 0; step < n;) {
    while (!buckets[low]?.length) low += 1;
    const v = buckets[low].pop();
    if (done[v] || adj[v].length !== low) continue;
    done[v] = 1;
    order[step++] = v;
    const around = adj[v];
    for (const u of around) {
      // adj[u] ∪ around, without u and v.
      const own = adj[u];
      merged.length = 0;
      let [a, b] = [0, 0];
      while (a < own.length || b < around.length) {
        const x = b >= around.length || (a < own.length && own[a] < around[b]) ? own[a++] : around[b++];
        if (x === u || x === v || merged.at(-1) === x) continue;
        merged.push(x);
      }
      adj[u] = Int32Array.from(merged);
      push(u);
      low = Math.min(low, adj[u].length);
    }
    adj[v] = new Int32Array(0);
  }
  return order;
}

// A matrix found not positive definite at `unknown` (an index of A) as it
// is factored.
export class NotPositiveDefinite extends Error {
  constructor(unknown) {
    super(`not positive definite at unknown ${unknown}`);
    this.unknown = unknown;
  }
}

// The Cholesky factor of A (compressed upper triangle) in the given
// elimination order, by rows (up-looking). Throws if A is not positive
// definite, naming the unknown; with `tinyPivot`, a pivot at or below that
// fraction of its own diagonal entry (lost to rounding) is instead made so
// large that the solve leaves that unknown's step at zero. Returns
// { nnz, solve(b) → x }.
export function cholesky(A, order, tinyPivot = 0) {
  const { n } = A;
  const position = new Int32Array(n);
  order.forEach((v, k) => (position[v] = k));
  // A permuted, as lower rows: row k holds the entries of columns ≤ k.
  const rowCount = new Int32Array(n + 1);
  for (let i = 0; i < n; i += 1) {
    for (let p = A.ptr[i]; p < A.ptr[i + 1]; p += 1) rowCount[Math.max(position[i], position[A.idx[p]]) + 1] += 1;
  }
  for (let k = 0; k < n; k += 1) rowCount[k + 1] += rowCount[k];
  const next = rowCount.slice(0, n);
  const ci = new Int32Array(rowCount[n]);
  const cv = new Float64Array(rowCount[n]);
  for (let i = 0; i < n; i += 1) {
    for (let p = A.ptr[i]; p < A.ptr[i + 1]; p += 1) {
      const [a, b] = [position[i], position[A.idx[p]]];
      const row = Math.max(a, b);
      ci[next[row]] = Math.min(a, b);
      cv[next[row]++] = A.val[p];
    }
  }
  // Elimination tree.
  const parent = new Int32Array(n).fill(-1);
  const ancestor = new Int32Array(n).fill(-1);
  for (let k = 0; k < n; k += 1) {
    for (let p = rowCount[k]; p < rowCount[k + 1]; p += 1) {
      for (let i = ci[p]; i !== -1 && i < k;) {
        const up = ancestor[i];
        ancestor[i] = k;
        if (up === -1) parent[i] = k;
        i = up;
      }
    }
  }
  // Row k's pattern in L: the unknowns reached from row k's entries up the
  // tree, in topological order, into stack[top..n).
  const mark = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const path = new Int32Array(n);
  const reach = (k) => {
    let top = n;
    mark[k] = k;
    for (let p = rowCount[k]; p < rowCount[k + 1]; p += 1) {
      let length = 0;
      for (let i = ci[p]; mark[i] !== k; i = parent[i]) {
        path[length++] = i;
        mark[i] = k;
      }
      while (length > 0) stack[--top] = path[--length];
    }
    return top;
  };
  const colCount = new Int32Array(n + 1);
  for (let k = 0; k < n; k += 1) {
    for (let p = reach(k); p < n; p += 1) colCount[stack[p] + 1] += 1;
    colCount[k + 1] += 1;
  }
  mark.fill(-1);
  for (let k = 0; k < n; k += 1) colCount[k + 1] += colCount[k];
  const Lp = colCount;
  const Li = new Int32Array(Lp[n]);
  const Lx = new Float64Array(Lp[n]);
  const free = Lp.slice(0, n);
  const x = new Float64Array(n);
  for (let k = 0; k < n; k += 1) {
    const top = reach(k);
    for (let p = rowCount[k]; p < rowCount[k + 1]; p += 1) x[ci[p]] += cv[p];
    let d = x[k];
    x[k] = 0;
    for (let p = top; p < n; p += 1) {
      const i = stack[p];
      const lki = x[i] / Lx[Lp[i]];
      x[i] = 0;
      for (let q = Lp[i] + 1; q < free[i]; q += 1) x[Li[q]] -= Lx[q] * lki;
      d -= lki * lki;
      Li[free[i]] = k;
      Lx[free[i]++] = lki;
    }
    if (tinyPivot > 0 && !(d > tinyPivot * A.val[A.ptr[order[k]]])) d = 1e128;
    if (!(d > 0)) throw new NotPositiveDefinite(order[k]);
    Li[free[k]] = k;
    Lx[free[k]++] = Math.sqrt(d);
  }
  return {
    nnz: Lp[n],
    solve(b) {
      const y = Float64Array.from(order, (v) => b[v]);
      for (let j = 0; j < n; j += 1) {
        y[j] /= Lx[Lp[j]];
        for (let q = Lp[j] + 1; q < Lp[j + 1]; q += 1) y[Li[q]] -= Lx[q] * y[j];
      }
      for (let j = n - 1; j >= 0; j -= 1) {
        for (let q = Lp[j] + 1; q < Lp[j + 1]; q += 1) y[j] -= Lx[q] * y[Li[q]];
        y[j] /= Lx[Lp[j]];
      }
      const out = new Float64Array(n);
      order.forEach((v, k) => (out[v] = y[k]));
      return out;
    },
  };
}
