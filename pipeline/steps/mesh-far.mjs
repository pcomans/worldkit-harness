import { buildTerrain } from "../lib/mesh-window.mjs";
import { intersect } from "../lib/booleans.mjs";
import { levelLayers, levelSea } from "../lib/far-levels.mjs";
import { bounds, boundsOverlap } from "../lib/geometry.mjs";
import { mappedWater, openSea } from "../lib/open-sea.mjs";
import { tileId, tilesUnder } from "../lib/quad-grid.mjs";
import { round3 } from "../lib/util.mjs";

/** Mesh the coarser levels on their own partitions and simplify the shared borders. */
export async function meshFar({
  site: { place, water, surface, terrainClip: clip, outline, lattice, keepOffOf, gridCells },
  world: { x2Blocks, x4Blocks, near },
  layers: { structures, areas, all, roads },
  terrain: { farSurface, allSea },
  decks: { quarterDecks, drawnRoads, quarterSupports },
  workers,
  writer: { windows, L3, L4, farGround, worst, judgeBound, levelSeconds, writeTile },
  shapes: { quarterRecords },
  buildings: { quarterFileSolids },
  boxes: { shellsAt, farFileSolids },
  nearTiles: { tick, unitsOf },
}) {
  // Levels 3 and 4: per level, the source generalised (far-levels.mjs
  // levelLayers, the level's own sea), one partition of every cell of the
  // level's blocks (a cell without data is "pad", meshed and dropped), each
  // block meshed as one with its full and context cells as owners apart, so
  // they share the line between them; the borders simplified by the level's
  // own tolerance.
  // Every road known, near the cells built or not: where two meet is no matter of which cells are built.
  const drawnNear = new Set(roads.map((road) => road.feature.source_key));
  for (const [settings, blocks] of [[L3, x2Blocks], [L4, x4Blocks]]) {
    const t0 = performance.now();
    const levelSettings = { ...settings };
    const wet = water == null ? [] : [...levelSea(surface, clip, place.terrain_grid_m, water, 4 * settings.outline_tolerance_m, settings, settings.tile_chunks * place.chunk_size_m).bands]
      .flatMap((band) => band.parts.flat());
    // Dry pits below the water are ground at every level (lib/open-sea.mjs).
    // What level 1 found to be sea is water here too: a coarse level closes
    // a narrow channel, and the harbour behind it is no pit for that.
    const levelSeaPolygons = openSea(wet, outline, [...mappedWater(all.areas), ...allSea.map((polygon) => [polygon])]).sea.filter((polygon) => boundsOverlap(bounds([polygon]), near));
    const layers = levelLayers(levelSettings, { sea: null, roads: drawnRoads, areas, turning: structures.turning, beyond: all.roads.filter((road) => !drawnNear.has(road.feature.source_key)) }).map((layer) => ({ id: layer.id, polygons: layer.parts.flat() }));
    if (water != null) layers.unshift({ id: "sea", polygons: intersect(levelSeaPolygons, clip) });
    // The level's tiles (T3: grid level 15, T4: 14), each a group of its
    // grid cells: "full" where the cell is built, "pad" (meshed and dropped)
    // where not.
    const L = settings.level === 3 ? 15 : 14;
    const builtCells = new Set(gridCells.map((cell) => cell.id));
    const units = [];
    const unitAt = new Map();
    const groups = blocks.map((block) => {
      const members = tilesUnder(L, block.x, block.y, 16).map(({ x, y }) => {
        const id = tileId(16, x, y);
        if (!unitAt.has(id)) {
          unitAt.set(id, units.length);
          units.push({ name: id, x, y, rect: lattice.rect(16, x, y) });
        }
        return { unit: unitAt.get(id), label: builtCells.has(id) ? "full" : "pad" };
      });
      return { name: block.id, rect: lattice.rect(L, block.x, block.y), keepOff: keepOffOf(L, block.x, block.y), members, levels: [levelSettings] };
    });
    await buildTerrain(place, { windows, workers,
      onProgress: (done, total, cuts) => process.stdout.write(`\rpartition T${settings.level} ${done} / ${total} rows, ${cuts} cut cells   `),
      quarters: units, clip, gridM: place.terrain_grid_m, surface: farSurface, water, layers, levels: [], borderVerticalM: settings.vertical_tolerance_m, groups,
      onGroup: (k, [built], seconds) => {
        const block = blocks[k];
        const part = built.parts.full;
        // Every block holds a cell built: no ground for it is a fault, not a tile left out.
        if (!part) throw new Error(`tile ${block.id} (T${settings.level}): no ground of its built cells`);
        const full = groups[k].members.filter((m) => m.label === "full").map((m) => units[m.unit]);
        // The part's own worst (a pad cell's triangles, meshed with it and
        // dropped, are not this tile's).
        worst[settings.level] = Math.max(worst[settings.level], part.worst);
        judgeBound(built);
        const mesh = { ...part, bounds: groups[k].rect, barriers: [] };
        // The part covers its own cells of the block, not the pad cells.
        farGround.push({ level: settings.level, ground: { name: `${block.id} l${settings.level}`, bounds: full.map((cell) => cell.rect), vertices: part.vertices, triangles: part.triangles } });
        const names = full.flatMap((cell) => unitsOf(16, cell.x, cell.y));
        // The decks of its cells (docs/DECKS.md): far levels draw them too.
        // The far levels draw no tube (its ground is whole there).
        mesh.decks = names.flatMap((name) => quarterDecks.get(name) ?? []).filter((d) => !d.tube);
        // The building files' far forms (docs/BUILDINGS.md, In the build).
        mesh.pieces = [...names.flatMap((name) => quarterSupports.get(name) ?? []).filter(p => (p.through ?? 4) >= settings.level),
          ...farFileSolids(names.flatMap((name) => quarterFileSolids.get(name) ?? []), settings)];
        mesh.buildings = shellsAt(names.flatMap((name) => quarterRecords.get(name) ?? []), settings);
        writeTile(block, mesh, settings, { cells: full.length });
        tick(`T${settings.level} tiles`, k, blocks.length, seconds);
      },
    });
    console.log();
    levelSeconds[`level_${settings.level}`] = round3((performance.now() - t0) / 1000);
  }
}
