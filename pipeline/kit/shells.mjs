// Shared closed shells and wall coordinates. Model: GPT-6, extracted from housing.
export function shells(key, volumes, madeBy) {
  // ---- Meshes ----------------------------------------------------------------
  // A solid is built shell by shell; each shell is closed and turned to face
  // out by its own volume. Shells in one solid never share a point (they may
  // cross); every layer of a facade has its own distance from the wall.
  const normal = ([a, b, d]) => {
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const m = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(...m);
    return m.map((x) => x / l);
  };
  function solid(id, far, ev, own) {
    const vertices = [],
      index = new Map();
    let bySwatch = new Map();
    const ix = (p) => {
      const q = p.map((x) => +x.toFixed(4));
      const k = q.join();
      if (!index.has(k)) {
        index.set(k, vertices.length);
        vertices.push(q);
      }
      return index.get(k);
    };
    function shell(swatch, tris) {
      let vol = 0;
      for (const [a, b, d] of tris)
        vol += (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6;
      if (!(Math.abs(vol) > 1e-9)) throw new Error(`${key}: ${id}: a shell with no volume`);
      for (let t of tris) {
        // a swatch may be chosen triangle by triangle, by its outward normal
        if (!(vol > 0)) t = [t[0], t[2], t[1]];
        const sw = typeof swatch === "function" ? swatch(normal(t)) : swatch;
        const l = bySwatch.get(sw) ?? [];
        bySwatch.set(sw, l);
        l.push(t.map(ix));
      }
    }
    function store() {
      const triangles = [],
        parts = [];
      const main = own ?? [...bySwatch.keys()][0];
      if (bySwatch.has(main)) {
        const l = bySwatch.get(main);
        bySwatch.delete(main);
        bySwatch = new Map([[main, l], ...bySwatch]);
      }
      for (const [swatch, l] of bySwatch) {
        if (swatch !== main) parts.push({ id: `p${parts.length}`, swatch, ranges: [[triangles.length, l.length]] });
        triangles.push(...l);
      }
      volumes.push({
        id,
        kind: "solid",
        swatch: main,
        ...(parts.length ? { parts } : {}),
        far,
        made_by: madeBy,
        ev,
        vertices,
        triangles,
      });
    }
    return { shell, store };
  }
  // A box in a wall's own axes: s along the wall, d out of it, z up.
  function wallAxes(a, b) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const o = [t[1], -t[0]]; // outward: the footprint runs counter-clockwise
    const at = (s, d, z) => [a[0] + t[0] * s + o[0] * d, a[1] + t[1] * s + o[1] * d, z];
    return { L, t, n: o, at };
  }
  function boxTris(P) {
    const q = [0, 1, 2, 3, 4, 5, 6, 7].map((m) => P(m & 1, (m >> 1) & 1, (m >> 2) & 1));
    return [
      [0, 2, 1],
      [1, 2, 3],
      [4, 5, 6],
      [5, 7, 6],
      [0, 1, 5],
      [0, 5, 4],
      [2, 6, 7],
      [2, 7, 3],
      [0, 4, 6],
      [0, 6, 2],
      [1, 3, 7],
      [1, 7, 5],
    ].map((f) => f.map((k) => q[k]));
  }
  const box = (W, s0, s1, d0, d1, z0, z1) => boxTris((i, j, k) => W.at(i ? s1 : s0, j ? d1 : d0, k ? z1 : z0));
  // A rectangular ring (a casing, a sash): the outer [s0,s1]x[z0,z1] less the inner inset by w, d0..d1 out of the wall.
  function ringTris(W, s0, s1, z0, z1, w, d0, d1) {
    const o = [
        [s0, z0],
        [s1, z0],
        [s1, z1],
        [s0, z1],
      ],
      i = [
        [s0 + w, z0 + w],
        [s1 - w, z0 + w],
        [s1 - w, z1 - w],
        [s0 + w, z1 - w],
      ];
    const P = ([s, z], d) => W.at(s, d, z),
      tris = [];
    for (let k = 0; k < 4; k++) {
      const m = (k + 1) % 4;
      tris.push([P(o[k], d1), P(o[m], d1), P(i[m], d1)], [P(o[k], d1), P(i[m], d1), P(i[k], d1)]);
      tris.push([P(o[k], d0), P(i[m], d0), P(o[m], d0)], [P(o[k], d0), P(i[k], d0), P(i[m], d0)]);
      tris.push([P(o[k], d0), P(o[m], d0), P(o[m], d1)], [P(o[k], d0), P(o[m], d1), P(o[k], d1)]);
      tris.push([P(i[k], d0), P(i[m], d1), P(i[m], d0)], [P(i[k], d0), P(i[k], d1), P(i[m], d1)]);
    }
    return tris;
  }
  // A prism along u of a polygon in (v, z), from u0 to u1; caps: its triangles when it is not convex.
  function prismU(poly, u0, u1, caps = null) {
    const tris = [],
      m = poly.length,
      P = (u, [v, z]) => [u, v, z];
    const fan = caps ?? Array.from({ length: m - 2 }, (_, k) => [0, k + 1, k + 2]);
    for (const [i, j, k] of fan) {
      tris.push([P(u0, poly[i]), P(u0, poly[k]), P(u0, poly[j])]);
      tris.push([P(u1, poly[i]), P(u1, poly[j]), P(u1, poly[k])]);
    }
    for (let k = 0; k < m; k++) {
      const q = (k + 1) % m;
      tris.push([P(u0, poly[k]), P(u0, poly[q]), P(u1, poly[q])], [P(u0, poly[k]), P(u1, poly[q]), P(u1, poly[k])]);
    }
    return tris;
  }

  return { solid, wallAxes, boxTris, box, ringTris, prismU };
}
