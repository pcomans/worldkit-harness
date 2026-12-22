#!/usr/bin/env node
// [Get a place's data] Lists the place's trees from its map and a public tree inventory, for the build to place.
// docs/CHUNK_FORMAT.md, Trees: the map's trees joined to the inventory's
// where the place has one, written into its world tree as one trees.json
// per T2 cell.
//
//   node pipeline/derive-trees.mjs <place.json> [--inventory=<file> --reader=<name>] [--world=<tree>]
//
// --inventory: the inventory's published file, read by its named reader
// (tree-inventory.mjs TREE_INVENTORY_READERS); without one the list holds
// the map's trees alone, each with the species its own tags give. The list
// records the SHA-256 of the map extract and of the inventory's file it was
// derived from. Run it again after the map or the inventory changes: a
// build refuses a list whose map trees are not the map's now.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

import { mergeTrees, treeFiles } from "./lib/derive-trees.mjs";
import { pointInMultiPolygon } from "./lib/geometry.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { buildInputs } from "./lib/shared-cache.mjs";
import { placeOutlines, validatePlace } from "./lib/place.mjs";
import { placeLand } from "./lib/piers.mjs";
import { createProjection } from "./lib/projection.mjs";
import { TREE_INVENTORY_READERS, readTreeInventory } from "./lib/tree-inventory.mjs";
import { cellsTouched, loadWorldTree, writeTreesFiles } from "./lib/world-tree.mjs";

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const [recipe] = args.filter((arg) => !arg.startsWith("--"));
const known = ["inventory", "reader", "world"];
const unknown = args.filter((arg) => arg.startsWith("--") && !known.includes(arg.slice(2).split("=")[0]));
if (!recipe || unknown.length || (option("inventory") == null) !== (option("reader") == null)) {
  console.error(`usage: node pipeline/derive-trees.mjs <place.json> [--inventory=<file> --reader=<${Object.keys(TREE_INVENTORY_READERS).join("|")}>] [--world=<tree>]${unknown.length ? `\n(unknown: ${unknown.join(" ")})` : ""}`);
  process.exit(2);
}
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
using inputs = buildInputs();
const { placePath, place, input } = inputs.recipe(recipe);
validatePlace(place, { path: placePath });
const projection = createProjection(place.origin);
const features = [...readOsmFeatures(place.osm, projection)];
const { land: clip, piers } = placeLand(place, projection, features, placePath);
const root = option("world") ?? place.world;
if (!root) throw new Error(`${placePath} has no world tree (its "world"), and no --world was given: the trees are written into the tree`);
const placeCells = cellsTouched(projection, { rings: [...placeOutlines(place).map((ring) => ring.map((p) => projection.toPlan(p))), ...piers.land.flatMap((pier) => pier.area.flat())] });
const tree = loadWorldTree(root, { origin: place.origin, placeId: place.id, placeCells });
// The place's trees: those on its land (the land the build draws), from each source.
const onLand = (plan) => pointInMultiPolygon(plan, clip);
const mapTrees = features.filter((f) => f.point && f.tags.natural === "tree" && onLand(f.point))
  .map((f) => ({ key: f.source_key, plan: f.point, at: projection.toLonLat(f.point), tags: f.tags }));
let inventory = null;
const sources = { map: { file: basename(place.osm), sha256: sha256(place.osm) } };
if (input(option("inventory"))) {
  const read = readTreeInventory(input(option("inventory")), option("reader"));
  const records = read.records.map((r) => ({ ...r, plan: projection.toPlan(r.at) })).filter((r) => onLand(r.plan));
  inventory = { reader: read.reader, records };
  sources.inventory = { ...read.source, file: basename(input(option("inventory"))), sha256: sha256(input(option("inventory"))), as_of: read.as_of, read: read.records.length, on_land: records.length, left: read.left };
  console.log(`inventory ${input(option("inventory"))} (${read.reader}, as of ${read.as_of ?? "an unknown day"}): ${read.records.length} trees with a position, ${records.length} on the place's land; left out: ${read.left.no_coordinates} without coordinates, ${Object.values(read.left.not_a_tree).reduce((a, b) => a + b, 0)} not a tree (${Object.entries(read.left.not_a_tree).map(([what, n]) => `${n} ${what}`).join(", ") || "none"})`);
}
const { trees, counts } = mergeTrees(mapTrees, inventory);
const survey = { id: `map ${sources.map.sha256.slice(0, 12)}${inventory ? ` + ${inventory.reader} ${sources.inventory.sha256.slice(0, 12)}` : ""}`, map_sha256: sources.map.sha256, ...(inventory ? { inventory_sha256: sources.inventory.sha256 } : {}) };
const files = treeFiles(trees, { place: place.id, survey, sources });
const outside = files.filter((f) => !placeCells.includes(f.square));
if (outside.length) throw new Error(`trees in cells that are not the place's: ${outside.map((f) => `${f.square} (${f.trees.length}: ${f.trees.slice(0, 3).map((t) => t.source_key).join(", ")})`).join("; ")}`);
const written = writeTreesFiles(tree.selection, files, { placeSquares: new Set(placeCells) });
if (written.failures.length) {
  for (const why of written.failures) console.error(why);
  process.exit(1);
}
const variants = trees.reduce((m, t) => ({ ...m, [t.variant ?? "unknown"]: (m[t.variant ?? "unknown"] ?? 0) + 1 }), {});
console.log(`trees: ${counts.trees} (${counts.map} from the map, ${counts.inventory} inventory records; ${counts.matched} matched within 5 m; ${counts.stacked} stacked records, not drawn); ${counts.with_species} with a species, ${counts.with_variant} with a model (${Object.entries(variants).sort(([, a], [, b]) => b - a).map(([v, n]) => `${v} ${n}`).join(", ")})`);
console.log(`written: ${written.written.length} trees file${written.written.length === 1 ? "" : "s"} in ${root}${written.removed.length ? `; ${written.removed.length} stale removed` : ""}`);
