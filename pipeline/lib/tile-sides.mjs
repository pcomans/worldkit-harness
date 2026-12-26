// A tile's sides as both neighbours write them (owner, 2026-12-03:
// docs/TILES3D_DECISIONS.md D25, as Cesium's quantized-mesh terrain does).
// Every tile is cut at its sides, a point on a side lies exactly on it, and
// same-level neighbours put the same points on the side they share: the
// build decides a side's points once for both tiles at every level
// (slice.mjs sharedBorders, keep and wet). The writer stores a tile's ground
// and water in 16 bits from the tile's true lines (docs/TILES3D_FORMAT.md,
// Quantization), so a point near a side, not on it, could be stored on it
// in one tile and not the other (PHP-218: two T3 sides of a downtown, 781 mm
// and 670 mm). offSides keeps such a point off the side by the writer's own
// keep-off (tiles3d-write.mjs keepOffMm: per side, the fewest whole
// millimetres the writer stores off it; one definition of a side): no other
// tile needs to change for it, and the move is at most half a step plus
// about a millimetre and a half (about 6 mm at T3, 11 mm at T4), the size of
// the writer's own rounding. refuseDifferingSides is the build's last word:
// a world tree whose neighbours still differ on a side is not written.

import { sideMismatches } from "./tiles3d-write.mjs";

const Q_MAX = 65535; // docs/TILES3D_FORMAT.md, Quantization

/**
 * mesh: a tile at one level as the build makes it (slice.mjs: { vertices:
 * [{ point: [east, north] whole plan mm, height m }], triangles: [{ key,
 * corners }] counter-clockwise from above, ... }); rect: the tile's
 * rectangle [west, south, east, north] (plan mm, as the writer's rectMm);
 * keepOff: [west, south, east, north] whole mm, the writer's keep-off for
 * that tile (tiles3d-write.mjs keepOffMm); verticalM: the level's vertical
 * tolerance; name: said in a refusal. Returns { mesh, moved }: the mesh with
 * every vertex nearer a side than its keep-off, not on any side, moved
 * straight in to the keep-off, its height kept (a point on a side never
 * moves: its neighbour has it there); moved: how many. Where a
 * move folds or flattens a triangle, two of its corners that now lie on
 * one line along the side less than a step apart are one point (an edge
 * collapsed, as a simplifier does: downtown's T3 sides have strips 1 to 4
 * mm wide along them), the one not moved if there is one, else the first;
 * the triangles between them are dropped. The mesh given is
 * unchanged (the same object when nothing moves). Refuses a triangle
 * folded or flattened by a move; a moved point whose kept height is more
 * than the vertical tolerance off the old ground where it lands, or that
 * lands off it; and new ground anywhere more than the vertical tolerance
 * off the old, the strip between the side and the moved point included
 * (the lead, 2026-12-03, D25: it is ground like any other).
 */
export function offSides(mesh, { rect, keepOff, verticalM, name }) {
  const [west, south, east, north] = rect;
  if (!Array.isArray(keepOff) || keepOff.length !== 4 || !keepOff.every((k) => Number.isInteger(k) && k >= 1)) throw new Error(`tile ${name}: keep-off ${JSON.stringify(keepOff)}: four whole millimetres [west, south, east, north], the writer's (tiles3d-write.mjs keepOffMm)`);
  const [offW, offS, offE, offN] = keepOff;
  const into = (v, low, high, offLow, offHigh) => (v > low && v < low + offLow ? low + offLow : v < high && v > high - offHigh ? high - offHigh : v);
  const moves = new Map(); // vertex index -> new point
  mesh.vertices.forEach(({ point: [x, y] }, i) => {
    if (x === west || x === east || y === south || y === north) return;
    const p = [into(x, west, east, offW, offE), into(y, south, north, offS, offN)];
    if (p[0] !== x || p[1] !== y) moves.set(i, p);
  });
  if (moves.size === 0) return { mesh, moved: 0 };
  const before = mesh.vertices.map((v) => v.point);
  const after = before.map((p, i) => moves.get(i) ?? p);
  const heights = mesh.vertices.map((v) => v.height);
  const say = (i, why) => {
    throw new Error(`tile ${name}: the ground point at plan ${before[i].join(", ")} mm lies nearer its side than the writer's keep-off (moved to ${after[i].join(", ")} mm to keep it off: docs/TILES3D_DECISIONS.md D25), ${why}`);
  };
  const area2 = (P, [a, b, c]) => (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]);
  // One point for corners of a triangle that land on one point: the one not
  // moved if there is one, else the first.
  const one = mesh.vertices.map((_, i) => i);
  const find = (i) => (one[i] === i ? i : (one[i] = find(one[i])));
  const join = (a, b) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra === rb) return;
    const keep = !moves.has(ra) ? ra : !moves.has(rb) ? rb : Math.min(ra, rb);
    one[ra] = one[rb] = keep;
  };
  // A triangle a move folds or flattens: an edge of it between two points
  // that now lie on one line along a side less than a step apart (one of
  // them moved) is collapsed, as the writer's rounding would put them at
  // the same or the next q, until none folds; any other is refused. A
  // vertical face (a shore's skirt) has no area: its corners move alike.
  const [stepX, stepY] = [(east - west) / Q_MAX, (north - south) / Q_MAX];
  const near = (u, v) => (moves.has(u) || moves.has(v)) && ((after[u][0] === after[v][0] && Math.abs(after[u][1] - after[v][1]) < stepY) || (after[u][1] === after[v][1] && Math.abs(after[u][0] - after[v][0]) < stepX));
  const touched = mesh.triangles.filter(({ corners }) => corners.some((c) => moves.has(c)) && area2(before, corners) > 0);
  for (;;) {
    let folded = null;
    for (const t of touched) {
      const c = t.corners.map(find);
      if (c[0] !== c[1] && c[1] !== c[2] && c[2] !== c[0] && !(area2(after, c) > 0)) {
        folded = { t, c };
        break;
      }
    }
    if (!folded) break;
    const { t, c } = folded;
    const edge = [[c[0], c[1]], [c[1], c[2]], [c[2], c[0]]].find(([u, v]) => near(u, v));
    if (!edge) say(t.corners.find((k) => moves.has(k)), `but there it would fold or flatten a triangle (its corners at plan ${t.corners.map((k) => before[k].join(", ")).join("; ")} mm)`);
    join(...edge);
  }
  const triangles = [];
  const newT = []; // the kept triangles a move changed, with area
  for (const t of mesh.triangles) {
    const corners = t.corners.map(find);
    const was = area2(before, t.corners);
    if (corners[0] === corners[1] || corners[1] === corners[2] || corners[2] === corners[0]) {
      if (!(was > 0)) say(t.corners.find((c) => moves.has(c)), `but a vertical face there would lose a corner (its corners at plan ${t.corners.map((c) => before[c].join(", ")).join("; ")} mm)`);
      continue;
    }
    const changed = t.corners.some((c, k) => moves.has(c) || corners[k] !== c);
    triangles.push(changed ? { ...t, corners } : t);
    if (changed && was > 0) newT.push(corners);
  }
  // The ground's height at a plan point over triangles (their corners' points
  // and heights): from the first that holds it, null where none does.
  const groundAt = (P, H, tris, [x, y]) => {
    for (const { corners: [a, b, c] } of tris) {
      const d = area2(P, [a, b, c]);
      if (!(d > 0)) continue;
      const wa = ((P[b][0] - x) * (P[c][1] - y) - (P[b][1] - y) * (P[c][0] - x)) / d;
      const wb = ((P[c][0] - x) * (P[a][1] - y) - (P[c][1] - y) * (P[a][0] - x)) / d;
      const wc = 1 - wa - wb;
      if (wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9) return wa * H[a] + wb * H[b] + wc * H[c];
    }
    return null;
  };
  const used = new Set(triangles.flatMap((t) => t.corners));
  for (const i of moves.keys()) {
    const r = find(i);
    if (!used.has(r)) continue; // in no triangle kept: not drawn
    // Its height (the one point's) against the old ground where it lands.
    const ground = groundAt(before, heights, mesh.triangles, after[r]);
    if (ground === null) say(i, "but the old ground where it lands is not in the tile's mesh");
    if (Math.abs(heights[r] - ground) > verticalM) say(i, `but there it would stand ${(Math.abs(heights[r] - ground) * 1000).toFixed(1)} mm off the old ground where it lands, over the level's vertical tolerance ${verticalM} m`);
  }
  // The strip between the side and the moved points is ground like any
  // other (the lead, 2026-12-03, D25): where an old triangle a move changed
  // and a new one overlap, both grounds are flat, so they are furthest apart
  // at a corner of their overlap: a corner of either inside the other, or
  // where their edges cross. Every one is held to the vertical tolerance.
  const oldT = touched.map((t) => t.corners);
  const inside = (P, [a, b, c], [x, y]) => {
    const d = area2(P, [a, b, c]);
    const wa = ((P[b][0] - x) * (P[c][1] - y) - (P[b][1] - y) * (P[c][0] - x)) / d;
    const wb = ((P[c][0] - x) * (P[a][1] - y) - (P[c][1] - y) * (P[a][0] - x)) / d;
    const wc = 1 - wa - wb;
    return wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9 ? wa * heights[a] + wb * heights[b] + wc * heights[c] : null;
  };
  const crossing = (p, q, r, t) => {
    const den = (q[0] - p[0]) * (t[1] - r[1]) - (q[1] - p[1]) * (t[0] - r[0]);
    if (den === 0) return null;
    const u = ((r[0] - p[0]) * (t[1] - r[1]) - (r[1] - p[1]) * (t[0] - r[0])) / den;
    const v = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / den;
    return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [p[0] + u * (q[0] - p[0]), p[1] + u * (q[1] - p[1])] : null;
  };
  const strip = (o, n, x) => {
    const [ho, hn] = [inside(before, o, x), inside(after, n, x)];
    if (ho === null || hn === null || !(Math.abs(hn - ho) > verticalM)) return;
    say(o.find((k) => moves.has(k)), `but there it would put the new ground ${(Math.abs(hn - ho) * 1000).toFixed(1)} mm off the old at plan ${x.map((v) => +v.toFixed(1)).join(", ")} mm, over the level's vertical tolerance ${verticalM} m`);
  };
  for (const o of oldT) {
    for (const n of newT) {
      for (const k of o) strip(o, n, before[k]);
      for (const k of n) strip(o, n, after[k]);
      for (let e = 0; e < 3; e += 1) for (let f = 0; f < 3; f += 1) {
        const x = crossing(before[o[e]], before[o[(e + 1) % 3]], after[n[f]], after[n[(f + 1) % 3]]);
        if (x) strip(o, n, x);
      }
    }
  }
  return { mesh: { ...mesh, vertices: mesh.vertices.map((v, i) => (moves.has(i) ? { ...v, point: after[i] } : v)), triangles }, moved: moves.size };
}

/**
 * The world tree's tiles [{ L, x, y, glb }] (as writeWorld takes them,
 * every level: its T2 tiles say which cells are built): refuses, naming
 * every pair, when two same-level neighbours put different points on the
 * side they share, or the same points at different heights, where the cells
 * on both sides are built (tiles3d-write.mjs sideMismatches; it also refuses a
 * point over its own tile's cells not built). Returns nothing when every
 * shared side is the same in both tiles. `unseen` takes a pair sideMismatches
 * found and says whether to let it be.
 */
export function refuseDifferingSides(tiles, water, unseen = () => false) {
  const found = sideMismatches(tiles, water).filter((d) => !unseen(d));
  if (found.length === 0) return;
  const points = (n, what) => (n ? [`${n} point${n === 1 ? "" : "s"} ${what}`] : []);
  throw new Error(`world tree: ${found.length} shared side${found.length === 1 ? "" : "s"} where the neighbours' points differ (every point on a side is in both tiles, at one height: docs/TILES3D_DECISIONS.md D25):\n${found.map((d) => `  ${d.a} ${d.side} / ${d.b}: ${[...points(d.only_a + d.only_b, "without a partner"), ...points(d.apart, "at another height")].join(", ")}, gap ${d.gap_mm} mm`).join("\n")}`);
}
