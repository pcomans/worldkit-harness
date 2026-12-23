import { fullFootprint } from "../lib/open-water.mjs";
import { tileId } from "../lib/quad-grid.mjs";
import { rmSync, writeFileSync } from "node:fs";
import { OBJECT_LIBRARY_FILE, objectLibrary } from "../lib/object-models.mjs";
import { join } from "node:path";
import { carMayUse } from "../lib/classify.mjs";
import { pointInMultiPolygon } from "../lib/geometry.mjs";
import { writeWorld } from "../lib/tiles3d-write.mjs";
import { refuseDifferingSides } from "../lib/tile-sides.mjs";
import { drapeOnMesh, mergedMesh } from "../lib/slice.mjs";
import { round3, stableJson } from "../lib/util.mjs";
import { lonLatOf } from "../lib/world-tree.mjs";

/** Set starts, derive drive legs, check shared sides and publish the complete local tree. */
export function writeWorldTree({
  site: { option, out, water, projection, cellRect, cellIndex, clip, gridCells, inBuilt, codes },
  world: { startCodes, fullCodes },
  layers: { seaBuilt },
  decks: { drawnRoads },
  writer: { ALL_LEVELS, worldTiles, waterCandidates, statsRows, keptOffSides },
  nearTiles: { startQuarters },
  objects: { treeModels },
}) {
  const meshed = performance.now();

  // Where a car can start: in each start cell, the middle of the longest
  // straight stretch of a vehicle road the player's car may use (by the
  // map's access tags, classify.mjs carMayUse: not one tagged no, private or
  // permit, nor a busway its tags do not open) inside it, facing along it.
  const rectOfCell = (code) => cellRect(...cellIndex(code)).map((v) => v / 1000);
  const vehicleLines = drawnRoads.filter((road) => road.road_class === "vehicle" && carMayUse(road.feature.tags)).flatMap((road) => road.feature.line.slice(1).map((b, k) => [road.feature.line[k], b]));
  const carStarts = startCodes.map((code) => {
    const rect = rectOfCell(code);
    // In the cell, 5 m off its sides, on the place's land, in a grid cell built.
    const inside = ([x, y]) => x > rect[0] + 5 && x < rect[2] - 5 && y > rect[1] + 5 && y < rect[3] - 5 && pointInMultiPolygon([x, y], clip) && inBuilt([x, y]);
    const longest = vehicleLines.filter(([a, b]) => inside(a) && inside(b)).sort(([a, b], [c, d]) => Math.hypot(d[0] - c[0], d[1] - c[1]) - Math.hypot(b[0] - a[0], b[1] - a[1]))[0];
    if (!longest) throw new Error(`the start cell ${code} has no stretch of vehicle road on the ground the car may use${option("cells") == null ? "" : " in the grid cells built"}: pass --start=<a cell with one>`);
    const [from, to] = longest;
    const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const [start] = drapeOnMesh([middle, [middle[0] + (to[0] - from[0]) * 1e-3, middle[1] + (to[1] - from[1]) * 1e-3]], mergedMesh(startQuarters.get(code)));
    if (!start) throw new Error(`the start cell ${code}: no drawn ground under the middle of its longest stretch of vehicle road (plan ${round3(middle[0])}, ${round3(middle[1])}): pass --start=<another cell>`);
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return { cell: code, position: [start[0], round3(start[1]), start[2]], forward: [round3((to[0] - from[0]) / length), 0, round3(-(to[1] - from[1]) / length)] };
  });

  // Runs for the drive test: where a vehicle road crosses the line between
  // two full cells and runs straight (within 2 m of its chord) from 45 m
  // before the line to 25 m after it: a start 40 m before the line facing
  // along the chord. At most two per border, from different roads or directions.
  // All of it in the grid cells built (a cut-down build's legs run on its tiles).
  const cellRects = new Map(fullCodes.map((code) => [code, rectOfCell(code)]));
  const cellAt = ([x, y]) => inBuilt([x, y]) && fullCodes.find((code) => {
    const r = cellRects.get(code);
    return x >= r[0] && x < r[2] && y >= r[1] && y < r[3];
  });
  const legs = new Map();
  for (const road of drawnRoads.filter((r) => r.road_class === "vehicle")) {
    const line = road.feature.line;
    const cumulative = [0];
    for (let k = 1; k < line.length; k += 1) cumulative.push(cumulative[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
    const pointAt = (at) => {
      const k = Math.min(line.length - 1, Math.max(1, cumulative.findIndex((c) => c >= at)));
      const t = (at - cumulative[k - 1]) / (cumulative[k] - cumulative[k - 1] || 1);
      return [line[k - 1][0] + t * (line[k][0] - line[k - 1][0]), line[k - 1][1] + t * (line[k][1] - line[k - 1][1])];
    };
    const total = cumulative.at(-1);
    for (let at = 0; at + 1 <= total; at += 1) {
      const [ca, cb] = [cellAt(pointAt(at)), cellAt(pointAt(at + 1))];
      if (!ca || !cb || ca === cb) continue;
      for (const direction of [1, -1]) {
        const [s0, s1] = direction > 0 ? [at - 45, at + 25] : [at + 46, at - 24];
        if (Math.min(s0, s1) < 0 || Math.max(s0, s1) > total) continue;
        const [p, q] = [pointAt(s0), pointAt(s1)];
        const chord = Math.hypot(q[0] - p[0], q[1] - p[1]);
        let [straight, built] = [true, true];
        for (let u = Math.min(s0, s1); u <= Math.max(s0, s1); u += 2) {
          const r = pointAt(u);
          if (Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / chord > 2) straight = false;
          if (!inBuilt(r)) built = false;
        }
        if (!straight || !built) continue;
        const dir = [(q[0] - p[0]) / chord, (q[1] - p[1]) / chord];
        const begin = [p[0] + dir[0] * 5, p[1] + dir[1] * 5];
        const border = [ca, cb].sort().join("|");
        if (!legs.has(border)) legs.set(border, []);
        const [lon, lat] = lonLatOf(projection, begin);
        legs.get(border).push({ border, road: road.feature.source_key, from: { lat, lon }, dir: [round3(dir[0]), round3(-dir[1])] });
      }
    }
  }
  const driveLegs = [...legs.values()].flatMap((list) => {
    const picked = [];
    for (const leg of list) {
      if (picked.length < 2 && !picked.some((p) => p.road === leg.road && Math.sign(p.dir[0]) === Math.sign(leg.dir[0]) && Math.sign(p.dir[1]) === Math.sign(leg.dir[1]))) picked.push(leg);
    }
    return picked;
  });
  // drive.json version 2: each leg's start a latitude and longitude (9
  // decimals), read with no frame beside it; its dir east and south.
  writeFileSync(join(out, "drive.json"), stableJson({ format: "world-harness/drive", version: 2, drive_legs: driveLegs }));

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

  return { meshed, driveLegs, worldWritten, output };
}
