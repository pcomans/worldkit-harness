// Ground stretched into cliffs, read off a finished build (docs/GRADING.md,
// Ground stretched into cliffs): the drawn ground of its T0 tiles against
// the place's survey, at the field's grid points (ground-cliffs.mjs), every
// patch listed for an environment artist in ground-cliffs.json beside
// todo.json, with its place, size, the map features drawn near it and the
// build's own unsolved items there. Run on a build already made
// (pipeline/ground-cliffs.mjs), not by the build.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readTile } from "./glb-read.mjs";
import { CLIFF_BARS, drawnGrid, groundCliffs } from "./ground-cliffs.mjs";
import { FIELD_DEFAULTS, surveyOnGrid } from "./ground-field.mjs";
import { gridX, tileId, tileLonLat } from "./quad-grid.mjs";
import { round3, stableJson } from "./util.mjs";
import { lonLatOf, locationOfPlan } from "./world-tree.mjs";

// What is listed as near a spot: drawn within this of its worst edge
// (ground-moves.mjs ATTACH_M: a structure this near is a move's likely cause).
export const NEAR_M = 15;

// A plan hull of points (counter-clockwise), whether a point lies in one,
// the distance to the nearest of several (0 inside, null for none within
// NEAR_M), to a segment, and to a triangle (0 inside).
function hull(points) {
  const p = [...new Map(points.map((q) => [`${q[0]},${q[1]}`, [q[0], q[1]]])).values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const q of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half([...p].reverse())];
}
const insideHull = (h, p) => h.length >= 3 && h.every((a, k) => {
  const b = h[(k + 1) % h.length];
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
});
function toSegment(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]];
  const l2 = d[0] ** 2 + d[1] ** 2;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
}
function toTriangle(p, [a, b, c]) {
  const cross = (o, q, r) => (q[0] - o[0]) * (r[1] - o[1]) - (q[1] - o[1]) * (r[0] - o[0]);
  const [u, v, w] = [cross(a, b, p), cross(b, c, p), cross(c, a, p)];
  if (Math.abs(cross(a, b, c)) > 1e-12 && ((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0))) return 0;
  return Math.min(toSegment(p, a, b), toSegment(p, b, c), toSegment(p, c, a));
}
function nearestHull(hulls, p) {
  let best = null;
  for (const h of hulls) {
    if (Math.abs(h[0][0] - p[0]) > 200 || Math.abs(h[0][1] - p[1]) > 200) continue;
    const d = insideHull(h, p) ? 0 : Math.min(...h.map((a, k) => toSegment(p, a, h[(k + 1) % h.length])));
    if (d <= NEAR_M && (best == null || d < best)) best = d;
  }
  return best;
}

// The build's T0 tiles: { x, y, path }.
function t0Tiles(out) {
  const tiles = [];
  for (const root of ["w", "e"]) {
    const dir = join(out, "tiles", root, "t", "18");
    if (!existsSync(dir)) continue;
    for (const ix of readdirSync(dir)) for (const file of readdirSync(join(dir, ix))) {
      if (!/^\d+\.glb$/u.test(file) || !/^\d+$/u.test(ix)) throw new Error(`${join(dir, ix, file)}: not a T0 tile's file (<x>/<y>.glb)`);
      tiles.push({ x: gridX(root, 18, Number(ix)), y: Number(file.slice(0, -4)), path: join(dir, ix, file) });
    }
  }
  if (tiles.length === 0) throw new Error(`${join(out, "tiles")}: no T0 tile in the world tree: nothing drawn to read, the check did not run`);
  return tiles;
}

/**
 * Reads build `out` (its tiles/ and todo.json) against `surface` (the
 * place's survey, terrain-surface.mjs) in `projection`, with the place's
 * outline (plan rings, for each spot's distance to it); writes
 * ground-cliffs.json beside todo.json (or to `write`) and returns its record.
 */
export function buildCliffs({ out, surface, projection, gridM, outline = [], bars = CLIFF_BARS, write = join(out, "ground-cliffs.json") }) {
  const started = performance.now();
  const g = gridM / FIELD_DEFAULTS.subdivision;
  const triangles = [];
  const hulls = [];
  // Each tile's triangles, plan, as fn(points, key, kind) (key null for a
  // primitive without feature ids); its plan box is noted on it.
  const eachTriangle = (t, fn) => {
    const tile = readTile(readFileSync(t.path), { L: 18, x: t.x, y: t.y });
    const lonLat = tileLonLat(18, t.x, t.y);
    const plan = (p) => [...projection.toPlan(lonLat(p[0], p[2])), p[1]];
    t.box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const m of tile.meshes()) {
      for (const prim of m.primitives) {
        for (let k = 0; k < prim.indices.length; k += 3) {
          const v = [0, 1, 2].map((c) => prim.indices[k + c]);
          const points = v.map((i) => plan([prim.p[3 * i], prim.p[3 * i + 1], prim.p[3 * i + 2]]));
          for (const q of points) t.box = [Math.min(t.box[0], q[0]), Math.min(t.box[1], q[1]), Math.max(t.box[2], q[0]), Math.max(t.box[3], q[1])];
          const key = prim.feature_ids ? tile.features[prim.feature_ids[v[0]]].key : null;
          if (m.kind === "ground" && !key) throw new Error(`${tileId(18, t.x, t.y)}: a ground primitive without feature ids`);
          fn(points, key, m.kind === "ground" ? key.split(":")[0] : m.kind.replace(/^barriers_/u, ""), m.kind);
        }
      }
    }
    return { tile, plan };
  };
  const tiles = t0Tiles(out);
  for (const t of tiles) {
    const { tile, plan } = eachTriangle(t, (points, key, kind, mesh) => {
      if (mesh === "ground") triangles.push({ points });
    });
    // The buildings drawn: each convex piece's plan hull (its T0 collision).
    for (const shape of tile.collision()) {
      if (shape.kind !== "buildings" || shape.shape !== "convex") continue;
      hulls.push(hull(shape.points.map((p) => plan(p))));
    }
  }
  const grid = drawnGrid(triangles, g);
  const found = groundCliffs({ ...grid, surveyElevation: surveyOnGrid(surface, FIELD_DEFAULTS.subdivision) }, bars);
  // The build's unsolved items (todo.json) whose place lies near a spot.
  const todoPath = join(out, "todo.json");
  if (!existsSync(todoPath)) throw new Error(`${todoPath}: no todo.json beside the tiles: not a finished build`);
  const todoRecord = JSON.parse(readFileSync(todoPath, "utf8"));
  const items = (todoRecord.items ?? []).filter((item) => Array.isArray(item.at));
  // A hand-made piece's ground is its own check's too (docs/PIECES.md): the
  // tiles do not say which ground is a piece's, so a spot names each piece
  // whose own reported places (its largest move, its worst step, its join)
  // lie near it.
  const pieceSpots = (todoRecord.pieces ?? []).map((piece) => ({ id: piece.id, at: [piece.inside?.largest_move_at, piece.inside?.worst_step?.at, piece.join?.at].filter(Array.isArray) }));
  // The features drawn near each spot: the tiles within NEAR_M of one read
  // again, each feature's distance its nearest triangle's (plan).
  const nearBy = found.patches.map(() => new Map());
  for (const t of tiles) {
    const close = found.patches.flatMap((patch, k) => (patch.at[0] >= t.box[0] - NEAR_M && patch.at[0] <= t.box[2] + NEAR_M && patch.at[1] >= t.box[1] - NEAR_M && patch.at[1] <= t.box[3] + NEAR_M ? [k] : []));
    if (close.length === 0) continue;
    eachTriangle(t, (points, key, kind) => {
      if (!key || kind === "terrain") return;
      for (const k of close) {
        const d = toTriangle(found.patches[k].at, points);
        if (d <= NEAR_M && !(nearBy[k].get(key)?.distance_m <= d)) nearBy[k].set(key, { key, kind, distance_m: d });
      }
    });
  }
  const nearOf = (k) => [...nearBy[k].values()].map((f) => ({ ...f, distance_m: round3(f.distance_m) })).sort((a, b) => a.distance_m - b.distance_m || (a.key < b.key ? -1 : 1));
  // The drawn ground and the survey within 10 m of a spot, for its picture:
  // { west_x, north_z (world, the first row's), step_m, drawn, survey (rows
  // north to south) }.
  const survey = surveyOnGrid(surface, FIELD_DEFAULTS.subdivision);
  const heightsAround = (at) => {
    const n = Math.round(10 / g);
    const [ci, cj] = [Math.round(at[0] / g), Math.round(at[1] / g)];
    const rows = (read) => Array.from({ length: 2 * n + 1 }, (_, r) => Array.from({ length: 2 * n + 1 }, (_, c) => {
      const h = read(ci - n + c, cj + n - r);
      return h == null ? null : round3(h);
    }));
    return { west_x: round3((ci - n) * g), north_z: round3(-(cj + n) * g), step_m: g, drawn: rows(grid.vertexElevation), survey: rows(survey) };
  };
  const spots = found.patches.map((patch, k) => {
    const world = (p) => [round3(p[0]), round3(-p[1])];
    const end = (p) => ({ at: world(p), in_building: hulls.some((h) => insideHull(h, p)), drawn_m: round3(grid.vertexElevation(Math.round(p[0] / g), Math.round(p[1] / g))), survey_m: round3(surveyOnGrid(surface, FIELD_DEFAULTS.subdivision)(Math.round(p[0] / g), Math.round(p[1] / g))) });
    const near = nearOf(k);
    const building = nearestHull(hulls, patch.at);
    const edge = Math.min(Infinity, ...outline.map((ring) => ring.slice(1).reduce((d, q, k) => Math.min(d, toSegment(patch.at, ring[k], q)), Infinity)));
    // An item is near by its own place or by any of its patches' (world x, z).
    const todo = items.map((item) => ({ id: item.id, kind: item.kind, distance_m: round3(Math.min(...[item.at, ...(item.patches ?? []).map((q) => q.at)].map((q) => Math.hypot(q[0] - patch.at[0], q[1] + patch.at[1])))) }))
      .filter((t) => t.distance_m <= NEAR_M).sort((a, b) => a.distance_m - b.distance_m);
    const pieces = pieceSpots.filter((piece) => piece.at.some((q) => Math.hypot(q[0] - patch.at[0], q[1] + patch.at[1]) <= NEAR_M)).map((piece) => piece.id);
    return {
      id: `ground_cliff:${locationOfPlan(projection, patch.at)}`,
      lon_lat: lonLatOf(projection, patch.at),
      at: world(patch.at),
      excess_m: patch.excess_m, height_m: patch.height_m, survey_relief_m: patch.survey_relief_m, move_m: patch.move_m,
      area_m2: patch.area_m2, extent_m: patch.extent_m,
      box: [round3(patch.box[0]), round3(-patch.box[3]), round3(patch.box[2]), round3(-patch.box[1])],
      worst: { step_m: patch.worst.step_m, survey_step_m: patch.worst.survey_step_m, slope: patch.worst.slope, survey_slope: patch.worst.survey_slope, ends: patch.worst.ends.map(end) },
      near: near.slice(0, 10),
      building_m: building == null ? null : round3(building),
      outline_m: Number.isFinite(edge) ? round3(edge) : null,
      todo,
      pieces,
      heights: heightsAround(patch.at),
    };
  });
  const record = {
    format: "world-harness/ground-cliffs", version: 1,
    what: "patches of the drawn ground (the build's T0 tiles) much steeper than the survey at the same place, for an environment artist (docs/GRADING.md, Ground stretched into cliffs); at and box are world x, z",
    bars, grid_m: g, tiles: tiles.length,
    checked_edges: found.checked_edges, skipped_edges: found.skipped_edges, cliff_edges: found.cliff_edges,
    seconds: round3((performance.now() - started) / 1000),
    spots,
  };
  writeFileSync(write, stableJson(record));
  return record;
}

/** The console's lines for a record. */
export function cliffLines(record) {
  return [
    `ground cliffs (ground-cliffs.json, for an environment artist): ${record.spots.length} patches where the drawn ground's step across one ${record.grid_m} m grid edge is at least ${record.bars.list_excess_m} m taller than the survey's; ${record.checked_edges} edges of ${record.tiles} T0 tiles read, ${record.skipped_edges} without ground or survey at an end; ${record.seconds} s`,
    ...record.spots.map((s) => `  ${s.id}: ${s.excess_m} m over the survey's step (${s.worst.step_m} m against ${s.worst.survey_step_m} m), a face of ${s.height_m} m (the survey's ${s.survey_relief_m} m), moved ${s.move_m} m, ${s.area_m2} m², at world ${s.at.join(", ")}; near ${s.near.slice(0, 3).map((f) => `${f.kind} ${f.key} ${f.distance_m} m`).join(", ") || "nothing drawn"}${s.todo.length ? `; the build's items ${s.todo.slice(0, 3).map((t) => t.id).join(", ")}` : ""}${s.pieces.length ? `; the piece ${s.pieces.join(", ")} (its own check's)` : ""}`),
  ];
}
