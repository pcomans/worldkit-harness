#!/usr/bin/env node
// [Get a place's data] Lists the place's fire hydrants from its map and a public inventory, for the build to place.
// docs/CHUNK_FORMAT.md, Hydrants: the map's hydrants joined to the
// inventory's, written into the place's world tree as one hydrants.json per
// T2 cell.
//
//   node pipeline/derive-hydrants.mjs <place.json> --inventory=<file> --reader=<name> [--tops=<file>] [--world=<tree>]
//
// --inventory: a file tools/fetch-hydrants.mjs downloaded, read by its named
// reader (hydrant-inventory.mjs). --tops: what colour a high-pressure
// hydrant's top is where the map does not say (derive-hydrants.mjs
// validateTops). The list records every source it was derived from. Run it again after
// the map or the inventory changes: a build refuses a list whose mapped
// hydrants are not the map's now.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";

import { hydrantFiles, mergeHydrants, validateTops } from "./lib/derive-hydrants.mjs";
import { pointInMultiPolygon } from "./lib/geometry.mjs";
import { HYDRANT_READERS, readHydrantInventory } from "./lib/hydrant-inventory.mjs";
import { measurementRoot, measurementTree } from "./lib/measurement-root.mjs";
import { objectKind } from "./lib/object-kinds.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { placeLand } from "./lib/piers.mjs";
import { placeOutlines, surveyWater } from "./lib/place.mjs";
import { createProjection } from "./lib/projection.mjs";
import { buildInputs } from "./lib/shared-cache.mjs";
import { loadPlaceTerrain } from "./lib/terrain-raster.mjs";
import { cellsTouched, writeHydrantsFiles } from "./lib/world-tree.mjs";

const usage = `usage: node pipeline/derive-hydrants.mjs <place.json> --inventory=<file> --reader=<${Object.keys(HYDRANT_READERS).join("|")}> [--tops=<file>] [--world=<tree>]`;
const { values: given, positionals: [recipe] } = parseArgs({ allowPositionals: true, options: Object.fromEntries(["inventory", "reader", "tops", "world"].map((name) => [name, { type: "string" }])) });
if (!recipe || !given.inventory || !given.reader) {
  console.error(usage);
  process.exit(2);
}
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
using inputs = buildInputs();
const { placePath, place, input } = inputs.recipe(recipe);
const root = measurementRoot({ recipe, placePath, place, world: given.world });
const projection = createProjection(place.origin);
const features = [...readOsmFeatures(place.osm, projection, place.road_surveys)];
const { land: clip, piers } = placeLand(place, projection, features, placePath);
const placeCells = cellsTouched(projection, { rings: [...placeOutlines(place).map((ring) => ring.map((p) => projection.toPlan(p))), ...piers.land.flatMap((pier) => pier.area.flat())] });
const tree = measurementTree(root, { origin: place.origin, placeId: place.id, placeCells });
const onLand = (plan) => pointInMultiPolygon(plan, clip);
const mapped = features.filter((f) => f.point && objectKind(f.tags)?.kind === "fire_hydrant" && onLand(f.point))
  .map((f) => ({ key: f.source_key, plan: f.point, at: projection.toLonLat(f.point), tags: f.tags }));
const inventory = input(given.inventory);
const read = readHydrantInventory(inventory, given.reader);
const records = read.records.map((r) => ({ ...r, plan: projection.toPlan(r.at) })).filter((r) => onLand(r.plan));
const tops = given.tops ? validateTops(JSON.parse(readFileSync(input(given.tops), "utf8")), given.tops) : null;
const raster = tops && loadPlaceTerrain(place, surveyWater(place));
const { hydrants, counts } = mergeHydrants(mapped, records, tops, (at) => raster.sampleLonLat(...at));
const sources = {
  map: { file: basename(place.osm), sha256: sha256(place.osm) },
  inventory: { ...read.source, file: basename(inventory), sha256: sha256(inventory), as_of: read.as_of, read: read.records.length, on_land: records.length, left: read.left },
  ...(tops ? { tops } : {}),
};
const topsHash = given.tops ? sha256(input(given.tops)) : null;
const survey = { id: `map ${sources.map.sha256.slice(0, 12)} + ${read.reader} ${sources.inventory.sha256.slice(0, 12)}${topsHash ? ` + tops ${topsHash.slice(0, 12)}` : ""}`, map_sha256: sources.map.sha256, inventory_sha256: sources.inventory.sha256 };
const files = hydrantFiles(hydrants, { place: place.id, survey, sources });
const outside = files.filter((f) => !placeCells.includes(f.square));
if (outside.length) throw new Error(`hydrants in cells that are not the place's: ${outside.map((f) => `${f.square} (${f.hydrants.map((h) => h.source_key).join(", ")})`).join("; ")}`);
const written = writeHydrantsFiles(tree.selection, files, { placeSquares: new Set(placeCells) });
if (written.failures.length) {
  for (const why of written.failures) console.error(why);
  process.exit(1);
}
console.log(`hydrants: ${counts.hydrants} (${counts.map} from the map, ${counts.inventory} inventory records on the place's land, ${counts.matched} of them the same); ${counts.high} high pressure (${Object.entries(counts.tops).map(([top, n]) => `${n} ${top}`).join(", ")}), ${counts.low} low; left out of the inventory: ${Object.entries(read.left).map(([why, n]) => `${n} ${why}`).join(", ")}`);
console.log(`written: ${written.written.length} hydrants files in ${root}${written.removed.length ? `; ${written.removed.length} stale removed` : ""}`);
