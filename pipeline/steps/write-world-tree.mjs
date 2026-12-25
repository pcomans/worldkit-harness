import { fullFootprint } from "../lib/open-water.mjs";
import { tileId } from "../lib/quad-grid.mjs";
import { rmSync, writeFileSync } from "node:fs";
import { OBJECT_LIBRARY_FILE, objectLibrary } from "../lib/object-models.mjs";
import { join } from "node:path";
import { startStretch } from "../lib/start-stretch.mjs";
import { writeWorld } from "../lib/tiles3d-write.mjs";
import { refuseDifferingSides } from "../lib/tile-sides.mjs";
import { drapeOnMesh, mergedMesh } from "../lib/slice.mjs";
import { round3, stableJson } from "../lib/util.mjs";

/** Set starts, check shared sides and publish the complete local tree. */
export function writeWorldTree({
  site,
  world: { startCodes },
  layers: { seaBuilt },
  decks: { drawnRoads },
  writer: { ALL_LEVELS, worldTiles, waterCandidates, statsRows, keptOffSides },
  nearTiles: { startQuarters },
  objects: { treeModels },
}) {
  const { out, water, projection, gridCells, codes } = site;
  const meshed = performance.now();

  // Where a car can start: in each start cell, the middle of the longest
  // straight stretch of road there (start-stretch.mjs), facing along it.
  const stretchIn = startStretch(site, drawnRoads);
  const carStarts = startCodes.map((code) => {
    const [from, to] = stretchIn(code);
    const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const [start] = drapeOnMesh([middle, [middle[0] + (to[0] - from[0]) * 1e-3, middle[1] + (to[1] - from[1]) * 1e-3]], mergedMesh(startQuarters.get(code)));
    if (!start) throw new Error(`the start cell ${code}: no drawn ground under the middle of its longest stretch of vehicle road (plan ${round3(middle[0])}, ${round3(middle[1])}): pass --start=<another cell>`);
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return { cell: code, position: [start[0], round3(start[1]), start[2]], forward: [round3((to[0] - from[0]) / length), 0, round3(-(to[1] - from[1]) / length)] };
  });

  writeFileSync(join(out, "world.json"), stableJson({
    format: "world-harness/world",
    version: 1,
    coordinate_system: {
      origin_lon: projection.origin.lon, origin_lat: projection.origin.lat, world_axes: "+X east, +Y up, -Z north", meters_per_unit: 1,
    },
    water_level_m: water,
    // The hand work's cells built (T2 addresses, sorted; those
    // whose land the grid cells built cover whole): what the suspect finder
    // files its lists by (pipeline/suspects.mjs).
    cells: codes,
    // The grid cells built (T2 ids, 16/<x>/<y>, south to north, west to
    // east): what the drive check reads as built (drive-run.mjs).
    grid_cells: gridCells.map((cell) => cell.id),
    // The sea cells built (docs/CHUNK_FORMAT.md, world.json), when the place has any.
    ...(seaBuilt.length ? { sea_cells: seaBuilt } : {}),
    levels: ALL_LEVELS,
    car_start: carStarts[0],
    car_starts: carStarts,
  }));
  // The old single index is gone: remove one left by an earlier build here.
  rmSync(join(out, "index.json"), { force: true });
  rmSync(join(out, "q"), { recursive: true, force: true });
  rmSync(join(out, "t"), { recursive: true, force: true });
  rmSync(join(out, "b"), { recursive: true, force: true });
  rmSync(join(out, "c"), { recursive: true, force: true });

  // The world tree (docs/TILES3D_FORMAT.md): every tile written
  // above, with its subtrees and tileset.json, in <out>/tiles. The world's
  // water level is the place's; a place that says "none" leaves it out (no
  // water drawn).
  // Every world has a start (docs/TILES3D_FORMAT.md, World metadata): its
  // car starts, one per start cell, at least one (above: a start cell with no
  // vehicle road the car may use is refused by name).
  const starts = carStarts.map(({ cell, position: [x, y, z], forward }) => {
    const [lon, lat] = projection.toLonLat([x, -z]);
    const heading = (Math.atan2(forward[0], -forward[2]) * 180) / Math.PI;
    return { name: cell, lat, lon, height_m: y, heading_deg: round3((heading + 360) % 360) };
  });
  // Same-level neighbours that do not put the same points on their shared
  // side (a T-junction; PHP-223): refused by name, before the world tree is
  // written (owner, 2026-12-03; docs/TILES3D_DECISIONS.md D25).
  refuseDifferingSides(worldTiles);
  rmSync(join(out, "tiles"), { recursive: true, force: true });
  // Wall fitting can replace a tile after staging. Only omit an unchanged
  // candidate, after the normal checks have seen the complete baked world.
  const cells = new Set(gridCells.map(c => c.id));
  const built = (x, y) => cells.has(tileId(16, x, y));
  const tiles = worldTiles.map((t, i) => {
    const { L, x, y } = t;
    const candidate = waterCandidates.get(tileId(L, x, y));
    if (!candidate || !fullFootprint(L, x, y, built) ||
        (candidate !== t.glb && !Buffer.from(candidate).equals(t.glb))) return t;
    Object.assign(statsRows[i], { open_water: true, bytes: 0, brotli_bytes: 0 });
    return { L, x, y, openWater: true };
  });
  const output = {
    out: join(out, "tiles"), tiles: worldTiles,
    metadata: {
      ...(water == null ? {} : { water_level_m: water }), level_vertical_tolerance_m: ALL_LEVELS.map((l) => l.vertical_tolerance_m), level_skirt_m: ALL_LEVELS.map((l) => l.skirt_m),
      draw_hysteresis_m: ALL_LEVELS[4].hysteresis_m, starts,
    },
  };
  const worldWritten = writeWorld({ ...output, tiles });
  // The street objects' models, once, beside tileset.json: the game reads
  // the tiles' objects against it (docs/CHUNK_FORMAT.md, Street objects).
  writeFileSync(join(out, "tiles", OBJECT_LIBRARY_FILE), `${JSON.stringify(objectLibrary(treeModels))}\n`);
  console.log(`world tree: ${worldWritten.tiles} tiles, ${worldWritten.subtrees} subtrees in ${join(out, "tiles")}; every shared side the same in both tiles; points kept off a side, T0 to T4: ${keptOffSides.join(", ")}`);

  return { meshed, worldWritten, output };
}
