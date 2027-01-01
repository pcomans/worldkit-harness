#!/usr/bin/env node
// Bare land and sea from heights that cover the Earth, as coarsest tiles only (docs/BARE_LAND.md).
//
//   node pipeline/build-bare-land.mjs --box=<west>,<south>,<east>,<north> [--box=...] --heights=<folder> --out=<folder> [--world=<folder>] [--workers=<n>]
//
// --world: a built world (a folder with its tiles/, and its assets/ if it has them) that the land joins. It is read only.
// If it is a finished world with its complete.json, so is the one written, and tools/world-release.mjs publishes it.
// --from-space: with every level above too, as far as each is seen from above the middle of each box, from any
// height: the highest over the whole Earth (lib/wide-land.mjs).
// Fetches the heights the boxes need into --heights, once. Writes the tiles/ of one world: every T4 tile that
// lies in a box at all. A box may cross the 180th meridian: its east is then past 180.
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import { barePart, bareSquares, bareTile, degreesRound } from "./lib/bare-land.mjs";
import { joinedTerrain, offsets, openBuilt, withBare } from "./lib/built-ground.mjs";
import { digest, fileDigest, inventory } from "./lib/file-inventory.mjs";
import { commitOf, joinedKey } from "./lib/join-blocks.mjs";
import { NO_OBJECTS, OBJECT_LIBRARY_FILE } from "./lib/object-models.mjs";
import { childTiles, parentTile, tileBounds, tileId, tilesIn } from "./lib/quad-grid.mjs";
import { refuseDifferingSides } from "./lib/tile-sides.mjs";
import { sideMismatches, writeWorld } from "./lib/tiles3d-write.mjs";
import { wideTile } from "./lib/wide-land.mjs";
import { fetchOverview, openOverview } from "./lib/world-overview.mjs";
import { VERTICAL, degreeFiles, degreeName, openWorldTerrain } from "./lib/world-terrain.mjs";
import { completed } from "../tools/world-release.mjs";

const STORE = "https://copernicus-dem-90m.s3.amazonaws.com";
/** Below this level a tile's points lie farther apart than the cells of the overview. */
const FROM_OVERVIEW = 8;
/** A level is built so many of its tiles out, and no less than so many degrees: farther than the player asks for it (player/src/stream.rs refines_at, REACH). */
const SEEN = 6, SEEN_DEG = 0.15;
const SEA_M = 0; // the heights' own sea level
const METADATA = { water_level_m: SEA_M, level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: [0.55, 0.55, 1.2, 1.2, 2.4], draw_hysteresis_m: 440 };

// The most two tiles of built ground, each in its own steps of height, may make bare land step where both meet it: join-blocks.mjs allows as much.
const STEP_M = 0.01;
// The heights' sea is the world's: both stand still at their own zero.
const inWorld = (terrain, sea) => ({ at(lon, lat) { const p = terrain.at(lon, lat); return { ...p, height: p.height + sea - SEA_M }; } });

if (!isMainThread) {
  const { dir, known, world, off, metadata } = workerData, city = world ? openBuilt(world) : undefined, water = metadata.water_level_m;
  const terrain = joinedTerrain(inWorld(openWorldTerrain(dir, known), water), { water, off });
  const overview = workerData.overview && openOverview(workerData.overview), all = openWorldTerrain(dir, known);
  const wide = (tile) => {
    const { mean } = tile.L < FROM_OVERVIEW ? overview : all;
    return wideTile({ ...tile, water, mean: (...place) => { const p = mean(...place); return { ...p, height: p.height + water - SEA_M }; } });
  };
  parentPort.on("message", (row) => parentPort.postMessage(row.map(({ mixed, ...tile }) => {
    if (tile.L < 14) return wide(tile);
    const { L, x, y } = tile, given = { terrain, water, skirt: metadata.level_skirt_m[18 - L], city };
    return mixed ? { ...tile, glb: withBare(readFileSync(city.tiles.get(tileId(L, x, y)).from), tile, barePart({ ...tile, ...given })) } : bareTile({ alone: false, ...tile, ...given });
  })));
} else {
  const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const boxes = process.argv.filter((a) => a.startsWith("--box=")).map((a) => a.slice(6).split(",").map(Number)), dir = option("heights"), out = option("out"), folder = option("world");
  const isBox = (box) => box.length === 4 && box.every(Number.isFinite) && box[0] < box[2] && box[1] < box[3];
  if (!boxes.length || !boxes.every(isBox) || !dir || !out) throw new Error("expected --box=<west>,<south>,<east>,<north> [--box=...] --heights=<folder> --out=<folder> [--world=<folder>] [--from-space]");
  if (existsSync(join(out, "tiles"))) throw new Error(`${out} holds a world already`);
  const world = folder && join(folder, "tiles"), city = world && openBuilt(world), metadata = city?.metadata ?? METADATA, water = metadata.water_level_m;
  if (!Number.isFinite(water)) throw new Error(`${folder} has no water level: how high its heights' zero lies is not known`);
  for (const t of city?.tiles.values() ?? []) if (t.L === 16 && !city.built(t.x, t.y)) throw new Error(`${folder}: tile ${tileId(t.L, t.x, t.y)} is bare land: join the world it was made round`);
  const receipt = city && existsSync(join(folder, "complete.json")) ? completed(folder) : null, harness = receipt && commitOf(join(import.meta.dirname, ".."));
  const began = performance.now(), seconds = () => ((performance.now() - began) / 1000).toFixed(1);
  mkdirSync(dir, { recursive: true });
  const get = async (path, file) => {
    if (existsSync(join(dir, file))) return 0;
    const response = await fetch(`${STORE}/${path}`, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    writeFileSync(join(dir, `${file}.part`), bytes);
    renameSync(join(dir, `${file}.part`), join(dir, file));
    return bytes.length;
  };
  await get("tileList.txt", "tileList.txt");
  const known = new Set(readFileSync(join(dir, "tileList.txt"), "utf8").split(/\s+/u).filter(Boolean));
  // Four tiles stand for the one above them, or none does: each level covers whole tiles of the one before.
  const above = new Map(), wanted = new Map(), overview = process.argv.includes("--from-space") ? join(dir, "overview.bin") : null;
  const want = (t) => (t.L < 14 ? above : wanted).set(tileId(t.L, t.x, t.y), t);
  if (overview) {
    const part = async (path, bytes) => {
      const response = await fetch(`${STORE}/${path}`, { headers: { Range: `bytes=0-${bytes - 1}` }, signal: AbortSignal.timeout(120_000) });
      if (response.status !== 206) throw new Error(`${path}: ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    };
    await fetchOverview(overview, known, part, console.log);
    const four = (L, box) => tilesIn(L - 1, box).forEach((t) => childTiles(t.L, t.x, t.y).forEach(want));
    for (let L = 0; L < 4; L += 1) tilesIn(L, [-180, -90, 180 - 1e-9, 90]).forEach(want);
    for (const [west, south, east, north] of boxes) {
      const lon = (west + east) / 2, lat = (south + north) / 2;
      if (Math.abs(lat) + SEEN * (180 / 2 ** 7) > 60) throw new Error("--from-space: levels above 7 do not widen yet, so every place must lie within 51 degrees of the equator");
      for (let L = 13; L >= 4; L -= 1) {
        const high = Math.max(SEEN * (180 / 2 ** L), SEEN_DEG), across = high / Math.cos((lat * Math.PI) / 180);
        four(L, [lon - across, Math.max(-60, lat - high), lon + across, Math.min(60 - 1e-9, lat + high)]);
      }
    }
    for (const box of boxes) four(14, box);
    for (const [id, { L }] of city?.tiles ?? []) if (L === 14 && !wanted.has(id)) throw new Error(`--from-space: tile ${id} of ${folder} lies in no --box, so nothing would lead to it from space`);
    for (let L = 14; L > 4; L -= 1) for (const t of [...wanted.values(), ...above.values()].filter((t) => t.L === L)) {
      const up = parentTile(t.L, t.x, t.y), over = parentTile(up.L, up.x, up.y);
      if (!above.has(tileId(up.L, up.x, up.y))) childTiles(over.L, over.x, over.y).forEach(want);
    }
  } else for (const box of boxes) tilesIn(14, box).forEach(want);
  const round = (t) => { const b = tileBounds(t.L, t.x, t.y), step = (b.north - b.south) / 8; return [b.west - step, b.south - step, b.east + step, b.north + step]; };
  const degrees = new Set([...boxes, ...[...above.values(), ...wanted.values()].filter(({ L }) => L >= FROM_OVERVIEW).map(round)].flatMap(degreesRound).map(([lon, lat]) => degreeName(lon, lat)));
  const files = [...degrees].filter((name) => known.has(name)).flatMap(degreeFiles), used = files.map(([, file]) => file).concat(overview ? ["overview.bin"] : []).sort();
  let fetched = 0;
  await Promise.all(Array.from({ length: 16 }, async () => { for (let next; (next = files.pop());) { const n = await get(...next); fetched += n; } }));
  console.log(`heights: ${(fetched / 1e6).toFixed(1)} MB fetched, ${seconds()} s`);

  const off = city ? offsets(city, inWorld(openWorldTerrain(dir, known), water), ({ x, y }) => wanted.has(tileId(14, x >> 2, y >> 2))) : [];
  const squares = [...above.values(), ...[...wanted.values()].flatMap((t) => bareSquares(t, city))];
  const rows = [...Map.groupBy(squares, (t) => Math.floor(t.y / 2 ** (t.L - 14))).values()], tiles = [], started = performance.now();
  await Promise.all(Array.from({ length: Math.min(rows.length, Number(option("workers") ?? availableParallelism())) }, () => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { dir, known, world, off, metadata, overview } });
    const next = () => { const row = rows.pop(); if (row) worker.postMessage(row); else { worker.terminate(); done(); } };
    worker.on("error", fail).on("message", (made) => { for (const t of made) tiles.push(t.glb ? { ...t, glb: Buffer.from(t.glb) } : t); next(); });
    next();
  })));
  const mixed = new Set(squares.filter((t) => t.mixed).map((t) => tileId(t.L, t.x, t.y))), land = tiles.filter((t) => t.glb && !mixed.has(tileId(t.L, t.x, t.y))), bytes = land.reduce((sum, t) => sum + t.glb.length, 0);
  console.log(`${tiles.length - mixed.size} tiles, ${land.length} with a file of ${(bytes / land.length / 1000).toFixed(2)} KB on average${city ? `, and ${mixed.size} built ones with land added` : ""}, ${((performance.now() - started) / 1000).toFixed(1)} s`);
  let { starts } = metadata;
  if (city) {
    // The built world keeps every other tile as it is, and the sides that differed in it.
    const made = new Set(tiles.map((t) => tileId(t.L, t.x, t.y))), coarse = [...city.tiles.values()].filter((t) => t.L <= 16), side = ({ a, b }) => `${a} ${b}`;
    const before = new Set(sideMismatches(coarse, water).map(side));
    refuseDifferingSides([...coarse.filter((t) => !made.has(tileId(t.L, t.x, t.y))), ...tiles.filter((t) => t.L >= 14 && t.L <= 16)], water, (d) => before.has(side(d)) || (d.only_a + d.only_b === 0 && d.gap_mm <= 1000 * STEP_M));
    for (const [id, t] of city.tiles) if (!made.has(id)) tiles.push(t);
  } else {
    const terrain = openWorldTerrain(dir, known);
    starts = boxes.map(([west, south, east, north], i) => {
      const lon = (((west + east) / 2 + 540) % 360) - 180, lat = (south + north) / 2, p = terrain.at(lon, lat);
      return { name: `middle ${i + 1}`, lon, lat, height_m: p.water === 1 ? SEA_M : p.height, heading_deg: 0 };
    });
  }
  tiles.sort((a, b) => a.L - b.L || a.y - b.y || a.x - b.x);
  mkdirSync(out, { recursive: true });
  writeWorld({ out: join(out, "tiles"), tiles, metadata: { ...metadata, starts } });
  if (city) copyFileSync(join(world, OBJECT_LIBRARY_FILE), join(out, "tiles", OBJECT_LIBRARY_FILE));
  else writeFileSync(join(out, "tiles", OBJECT_LIBRARY_FILE), `${JSON.stringify(NO_OBJECTS)}\n`);
  if (city && existsSync(join(folder, "assets"))) cpSync(join(folder, "assets"), join(out, "assets"), { recursive: true, mode: constants.COPYFILE_FICLONE });
  writeFileSync(join(out, "bare-land.json"), `${JSON.stringify({ boxes, heights: { source: "Copernicus DEM GLO-90", vertical_datum: VERTICAL }, tiles: squares.length - mixed.size, files: land.length, bytes, ...(city ? { added_to: [...mixed].sort() } : {}) }, null, 1)}\n`);
  if (receipt) {
    const { key: _, release, ...record } = receipt;
    const heights = { source: STORE, files: used.length, sha256: digest(used.map((file) => `${file}\t${fileDigest(join(dir, file))}`).join("\n")) };
    const joined = { ...record, bareLand: { harness, boxes, fromSpace: overview !== null, heights }, release: { ...release, files: { ...release.files, tiles: inventory(join(out, "tiles")) } } };
    writeFileSync(join(out, "complete.json"), JSON.stringify({ key: joinedKey(joined), ...joined }, null, 1));
  }
  console.log(`written, ${seconds()} s`);
}
