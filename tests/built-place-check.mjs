// A built place directory (pipeline/build-slice.mjs) read back from its
// world tree (<out>/tiles, docs/TILES3D_FORMAT.md) for the build tests:
// every tile at T0 to T4 as tests/reader.mjs reads it, and the check of
// what same-level neighbours share. The tiles keep no index and no record
// but their triangles: a barrier is its box, read back to the line it was
// drawn on (suspects.mjs barrierLine) with its foot at each end.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { contentUri } from "../pipeline/lib/quad-grid.mjs";
import { barrierLine } from "../pipeline/lib/suspects.mjs";
import { sideMismatches } from "../pipeline/lib/tiles3d-write.mjs";
import { treeTiles } from "./reader.mjs";

// A barrier box read back: { lines: [[[x, foot y, z] at each end]],
// height_m (its top over its foot at the first end), barrier_class }.
function barrierOf(b, where) {
  const points = b.triangles.flatMap((t) => t.points);
  const [a, c] = barrierLine(b.plan.map(([x, z]) => [x, -z]), where);
  const dir = [c[0] - a[0], c[1] - a[1]];
  const along = ([x, , z]) => (x - a[0]) * dir[0] + (-z - a[1]) * dir[1];
  const mid = (dir[0] ** 2 + dir[1] ** 2) / 2;
  const [lo, hi] = [points.filter((p) => along(p) < mid), points.filter((p) => along(p) >= mid)].map((ps) => [Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[1]))]);
  return { lines: [[[a[0], lo[0], -a[1]], [c[0], hi[0], -c[1]]]], height_m: lo[1] - lo[0], barrier_class: b.barrier_class };
}

// Read through the place's projection (tests/reader.mjs treeTiles). Returns
// { report, problems, world, tiles }: tiles are every tile of T0
// to T4: { id, name (its id), level (T), tag (l<T>), bounds (its plan box
// rectangle, mm), steps (per mesh kind, its 16-bit step [east, up, north],
// metres: tests/reader.mjs), triangles (no skirts: [{ key, material, mm (plan mm
// [east, north]), h, points }]), buildings ([{ rings, base_elevation_m,
// height_m }]), barriers (barrierOf's) }. report: { tiles_per_tag,
// side_mismatches (per tile level, the build's own sideMismatches over every
// level at once: a point on a shared side only one neighbour has, where the
// cells on both sides are built) }; problems: each one said.
export function checkBuiltPlace(dir, projection) {
  const world = JSON.parse(readFileSync(join(dir, "world.json"), "utf8"));
  const tiles = [];
  const report = { tiles_per_tag: {}, side_mismatches: {} };
  const problems = [];
  const levels = [0, 1, 2, 3, 4].map((T) => treeTiles(dir, { T, projection }));
  // The side check once over every level: it reads which cells are built from the T2 tiles (sorted by level after).
  const found = sideMismatches(levels.flat().map((t) => ({ L: t.L, x: t.x, y: t.y, glb: t.waterBytes ?? readFileSync(join(dir, "tiles", contentUri(t.L, t.x, t.y))) })));
  for (const [T, level] of levels.entries()) {
    report.tiles_per_tag[`l${T}`] = level.length;
    const atLevel = found.filter((m) => Number(m.a.split("/")[0]) === 18 - T);
    report.side_mismatches[`l${T}`] = atLevel.length;
    for (const m of atLevel) problems.push(`T${T}: ${JSON.stringify(m)}`);
    for (const t of level) {
      tiles.push({
        id: t.id, name: t.id, level: T, tag: `l${T}`, bounds: t.rect, steps: t.steps,
        triangles: t.triangles.filter((x) => !x.skirt).map(({ key, material, points }) => ({ key, material, points, mm: points.map(([x, , z]) => [Math.round(x * 1000), Math.round(-z * 1000)]), h: points.map((p) => p[1]) })),
        buildings: t.buildings.map((b) => ({ rings: b.rings, base_elevation_m: b.base_m, height_m: b.top_m - b.base_m })),
        barriers: t.barriers.map((b) => barrierOf(b, `tile ${t.id}, a barrier`)),
      });
    }
  }
  return { report, problems, world, tiles };
}
