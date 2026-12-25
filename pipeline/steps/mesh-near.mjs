import { buildTerrain } from "../lib/mesh-window.mjs";
import { blendEntrances } from "./plan-entrances.mjs";
import { seatCrossings } from "./road-edges.mjs";
import { acceptGround } from "../walls/ground.mjs";
import { farBarrier } from "../lib/far-levels.mjs";
import { tileId, tilesUnder } from "../lib/quad-grid.mjs";
import { LEVELS, levelTolerances, quarterBarriers } from "../lib/slice.mjs";
import { round3 } from "../lib/util.mjs";
import { boxOf, boxesMeet, grow } from "../lib/way-geometry.mjs";
import { compareIds } from "../lib/street-objects.mjs";

/** The barriers of any tile (slice.mjs quarterBarriers), cut from those whose box meets it. */
export function tileBarriers(barrierLines, lower) {
  const boxed = barrierLines.map((barrier) => ({ barrier, box: boxOf(barrier.runs.flatMap((run) => run.line)) }));
  return (mesh) => {
    const tile = grow(mesh.bounds.map((v) => v / 1000), 0.001); // a cut rounds to the millimetre
    return quarterBarriers(boxed.filter(({ box }) => boxesMeet(box, tile)).map(({ barrier }) => barrier), mesh, lower);
  };
}

// How many vertices a border would keep if each side were simplified by
// height alone (Douglas–Peucker at the level's vertical tolerance, keeping
// every point where the owner along it changes): the cost of exact borders.
function simplifiedBorder(mesh, [x0, y0, x1, y1], tolerance) {
  let kept = 0;
  for (const [axis, value, low, high] of [[0, y0, x0, x1], [0, y1, x0, x1], [1, x0, y0, y1], [1, x1, y0, y1]]) {
    const other = 1 - axis;
    const along = new Map(); // position -> { height, keys }
    for (const t of mesh.triangles) {
      if (t.key === "skirt") continue;
      for (const v of t.corners) {
        const { point, height } = mesh.vertices[v];
        if (point[other] !== value || point[axis] < low || point[axis] > high) continue;
        const at = along.get(point[axis]) ?? { height: -Infinity, keys: new Set() };
        at.height = Math.max(at.height, height);
        at.keys.add(t.key);
        along.set(point[axis], at);
      }
    }
    const points = [...along].sort((p, q) => p[0] - q[0]);
    const keep = points.map(([, at], k) => k === 0 || k === points.length - 1 || at.keys.size > 1);
    const stack = [];
    let from = 0;
    for (let k = 1; k < points.length; k += 1) {
      if (!keep[k]) continue;
      stack.push([from, k]);
      from = k;
    }
    while (stack.length > 0) {
      const [a, b] = stack.pop();
      let [worstOff, at] = [tolerance, -1];
      for (let k = a + 1; k < b; k += 1) {
        const t = (points[k][0] - points[a][0]) / (points[b][0] - points[a][0]);
        const off = Math.abs(points[k][1].height - (points[a][1].height + t * (points[b][1].height - points[a][1].height)));
        if (off > worstOff) [worstOff, at] = [off, k];
      }
      if (at >= 0) {
        keep[at] = true;
        stack.push([a, at], [at, b]);
      }
    }
    kept += keep.filter(Boolean).length;
  }
  return kept - 4; // the corners, counted on two sides each
}
const onBorder = (mesh, [x0, y0, x1, y1]) => [...new Set(mesh.triangles.filter((t) => t.key !== "skirt").flatMap((t) => t.corners))]
  .filter((v) => {
    const [x, y] = mesh.vertices[v].point;
    return x === x0 || x === x1 || y === y0 || y === y1;
  }).length;

/** Mesh levels 0 to 2 on a shared partition. Retain the actual road triangles for the gate. */
export async function meshNear({
  site: { place, water, cellRect, cellIndex, terrainClip, lattice, keepOffOf, gridCells },
  world: { quarters },
  starts,
  layers: { areas },
  terrain: { sea, nearSurface, tolerances, graded },
  plans: { tubeOpenings, entrances },
  walls: { barrierLines },
  decks: { quarterDecks, drawnRoads, cornerParts },
  workers,
  writer: { windows, fitting, L2, ALL_LEVELS, checks, worst, judgeBound, meshSeconds, levelSeconds, writeTile, openGround },
  massing,
  pieces: { quarterPieces },
  objects: { judged, quarterObjects },
}) {
  // Levels 0, 1 and 2: one exact partition of the full cells' quarters, each
  // quarter at levels 0 and 1, each cell at level 2, on the same borders.
  const startQuarters = new Map([...starts.keys()].map((code) => [code, []]));
  // Barriers' feet are lowered by level 1's tolerance at every level, so a
  // barrier's end on a tile's side has one height at any (slice.mjs).
  const barriersOf = tileBarriers(barrierLines, LEVELS[1].vertical_tolerance_m);
  const tick = (label, k, n, seconds) => {
    meshSeconds.push(seconds);
    process.stdout.write(`\r${label} ${k + 1} / ${n}   `);
  };
  // Levels 0, 1 and 2 on the halving grid: one exact partition of the grid
  // cells' sixteenths (T0, grid level 18), each a unit meshed at level 0;
  // each quarter (T1, grid level 17) a group of its four sixteenths meshed
  // at level 1, each cell (T2, grid level 16) a group of its sixteen at
  // level 2, all on the same borders. A T1 or T2 tile takes its sixteenths'
  // records, pieces, building files, decks and street objects.
  // A kind held tighter than the land at level 0 (the graded road) is held
  // as much tighter at levels 1 and 2 (slice.mjs, levelTolerances).
  const withKinds = (settings) => ({ ...settings, tolerances: levelTolerances(tolerances, settings) });
  const unitIndex = new Map(quarters.map((unit, k) => [unit.name, k]));
  const unitsOf = (L, x, y) => (L === 18 ? [tileId(18, x, y)] : tilesUnder(L, x, y, 18).map((u) => tileId(18, u.x, u.y)));
  const groupTiles = [
    ...gridCells.flatMap((cell) => tilesUnder(16, cell.x, cell.y, 17)).map((t) => ({ ...t, settings: withKinds(LEVELS[1]) })),
    ...gridCells.map((cell) => ({ L: 16, x: cell.x, y: cell.y, settings: withKinds(L2) })),
  ];
  const rectsMeet = ([a0, b0, a1, b1], [c0, d0, c1, d1]) => a0 < c1 && c0 < a1 && b0 < d1 && d0 < b1;
  const t0 = performance.now();
  await buildTerrain(place, { windows, workers,
    onProgress: (done, total, cuts) => process.stdout.write(`\rpartition T0–T2 ${done} / ${total} rows, ${cuts} cut cells   `),
    quarters, clip: terrainClip, gridM: place.terrain_grid_m, surface: nearSurface, water, sea, roads: [...drawnRoads, { road_class: "vehicle", parts: cornerParts }], areas, tolerances,
    // Partition the apron after the cut and before the draped surfaces.
    // Only the opening: layers are removed by openGround.
    openings: [...tubeOpenings, ...entrances.map(e => e.pavement)],
    levels: [LEVELS[0]],
    groups: groupTiles.map((t) => ({
      name: tileId(t.L, t.x, t.y), rect: lattice.rect(t.L, t.x, t.y), keepOff: keepOffOf(t.L, t.x, t.y), levels: [t.settings],
      members: unitsOf(t.L, t.x, t.y).map((name) => ({ unit: unitIndex.get(name), label: "full" })),
    })),
    onQuarter: (k, [mesh], seconds) => {
      const unit = quarters[k];
      worst[0] = Math.max(worst[0], mesh.worst);
      judgeBound(mesh);
      // A wall fit changes the partition and the shipped triangles. In
      // that case check them once, after the last terrain edit.
      blendEntrances(mesh, entrances);
      if (!fitting) acceptGround(checks[0], mesh, graded);
      openGround(mesh);
      // The basic massing, for the wall fit (a roof over a deck); the land
      // keeps none of it.
      mesh.buildings = fitting ? massing(unit.name) : [];
      mesh.barriers = barriersOf(mesh);
      mesh.pieces = seatCrossings(quarterPieces.get(unit.name) ?? [], mesh);
      mesh.decks = quarterDecks.get(unit.name) ?? [];
      mesh.objects = quarterObjects(unit.name, mesh, 0);
      writeTile(unit, mesh, { level: 0, skirt_m: ALL_LEVELS[0].skirt_m }, {
        border_vertices: onBorder(mesh, unit.rect), border_vertices_simplified: simplifiedBorder(mesh, unit.rect, LEVELS[0].vertical_tolerance_m), quarter_seconds: seconds,
      });
      // The start's ground: the T0 tiles meeting its T2 cell.
      for (const code of starts.keys()) if (rectsMeet(unit.rect, cellRect(...cellIndex(code)))) startQuarters.get(code).push(mesh);
      tick("sixteenths (T0)", k, quarters.length, seconds);
    },
    onGroup: (k, [built], seconds) => {
      const t = groupTiles[k];
      const id = tileId(t.L, t.x, t.y);
      const rect = lattice.rect(t.L, t.x, t.y);
      const names = unitsOf(t.L, t.x, t.y);
      const level = t.L === 17 ? 1 : 2;
      const mesh = { ...built.parts.full, bounds: rect, worst: built.worst };
      worst[level] = Math.max(worst[level], built.worst);
      judgeBound(built);
      blendEntrances(mesh, entrances);
      if (!fitting) checks[level].add({ ...mesh, name: `${id} l${level}` });
      openGround(mesh);
      mesh.buildings = [];
      if (level === 1) {
        mesh.barriers = barriersOf(mesh);
        mesh.pieces = names.flatMap((name) => (quarterPieces.get(name) ?? []).filter(p => (p.through ?? 4) >= 1));
        mesh.objects = names.flatMap((name) => quarterObjects(name, mesh, 1));
      } else {
        mesh.barriers = barriersOf(mesh).map((b) => farBarrier(b, L2)).filter(Boolean);
        mesh.pieces = names.flatMap((name) => quarterPieces.get(name) ?? []).filter(p => (p.through ?? 4) >= 2);
        mesh.objects = []; // street objects: levels 0 and 1 only (docs/CHUNK_FORMAT.md, Street objects)
      }
      mesh.decks = names.flatMap((name) => quarterDecks.get(name) ?? []);
      writeTile(t, mesh, { level, skirt_m: ALL_LEVELS[level].skirt_m }, {
        border_vertices: onBorder(mesh, rect), border_vertices_simplified: simplifiedBorder(mesh, rect, t.settings.vertical_tolerance_m),
      });
      tick("quarters and cells (T1, T2)", k, groupTiles.length, seconds);
    },
  });
  console.log();
  levelSeconds.levels_0_1_2 = round3((performance.now() - t0) / 1000);
  // The street objects as built: one the drawn water stands under (level 0)
  // moved to the list; the counts. (The library: write-world-tree, beside the tiles.)
  for (const o of judged.drawn.filter((x) => x.water)) {
    judged.listed.push({ id: o.id, kind: o.kind, reason: "on_water", why: o.water, at: o.at });
    judged.counts[o.kind].drawn -= 1;
    judged.counts[o.kind].listed.on_water = (judged.counts[o.kind].listed.on_water ?? 0) + 1;
  }
  const objectsDrawn = judged.drawn.filter((o) => !o.water).map(({ kind_index: _k, variant_index: _v, model_index: _m, flags: _f, at: _a, water: _w, ...o }) => o);
  const objectsListed = judged.listed.sort((a, b) => compareIds(a.id, b.id));
  const guessed = (what) => objectsDrawn.filter((o) => o.evidence[what] === "guess").length;
  // A tag on a drawn object that no rule reads (a direction outside 0 to 360,
  // a colour no variant has): listed, never quietly overruled.
  const objectsTagsNotRead = objectsDrawn.filter((o) => o.tags_not_read).map((o) => ({ id: o.id, kind: o.kind, tags: o.tags_not_read }));
  console.log(`street objects (todo.json objects, objects_listed, objects_by_kind): ${objectsDrawn.length} drawn (${guessed("heading")} with a guessed heading, ${guessed("form")} a guessed form), ${objectsListed.length} listed, not drawn; ${objectsTagsNotRead.length} with a tag not read (todo.json objects_tags_not_read): ${Object.entries(judged.counts).map(([kind, c]) => `${kind} ${c.drawn} drawn${Object.keys(c.listed).length ? ` (${Object.entries(c.listed).map(([why, n]) => `${n} ${why}`).join(", ")})` : ""}`).join("; ") || "none"}`);

  return { startQuarters, tick, unitsOf, objectsDrawn, objectsListed, objectsTagsNotRead };
}
