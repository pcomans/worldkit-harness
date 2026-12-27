// The place's trees (docs/CHUNK_FORMAT.md, Trees): a species name read by
// one rule; an inventory read by its named reader (a made-up CSV in its
// publisher's columns); the map's trees joined to the inventory's (each
// the other's nearest within MATCH_M, stacked records never matched); the
// list cut into one file per cell and checked; the build's points from it,
// refusing a list the map has moved on from; the tree kind's variant.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { MATCH_M, MOVED_M, mergeTrees, treeFiles, treePoints, validateTrees } from "../pipeline/lib/derive-trees.mjs";
import { cellOf } from "../pipeline/lib/quad-grid.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { KIND_INDEX, OBJECT_KINDS } from "../pipeline/lib/object-kinds.mjs";
import { chooseVariant, compareIds } from "../pipeline/lib/street-objects.mjs";
import { DATASF_STREET_TREES, parseCsv, readTreeInventory } from "../pipeline/lib/tree-inventory.mjs";
import { TREE_ASSETS, assetOfTaxon, taxonOf } from "../pipeline/lib/tree-species.mjs";
import { DATASF_HEADER as HEADER, datasfCsv } from "./fixtures/tree-inventory.mjs";
import { ORIGIN } from "./fixtures/synthetic/place.mjs";
import { temporaryDir } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(8)));

test("a species name by one rule: genus and epithet, a hybrid's x, cultivars and common names dropped; each study's names find it, a lookalike's do not", () => {
  const cases = [
    ["Platanus x hispanica :: Sycamore, London Plane", "platanus x hispanica"],
    ["Platanus × acerifolia 'Columbia'", "platanus x acerifolia"],
    ["Magnolia grandiflora ‘Little Gem’", "magnolia grandiflora"],
    ["Magnolia grandiflora 'Little Gem\"", "magnolia grandiflora"],
    ["Ficus microcarpa nitida 'Green Gem' :: Indian Laurel Fig Tree 'Green Gem'", "ficus microcarpa"],
    ["lophostemon confertus", "lophostemon confertus"],
    ["Metrosideros spp ::", "metrosideros"],
    ["Platanus 'Colombia'", "platanus"],
    ["Acer pseudoplatanus :: Sycamore Maple", "acer pseudoplatanus"],
    ["Tree(s) ::", null],
    [":: To Be Determine", null],
    ["", null],
    [null, null],
  ];
  for (const [text, taxon] of cases) assert.equal(taxonOf(text), taxon, JSON.stringify(text));
  const variant = (text) => assetOfTaxon(taxonOf(text))?.variant ?? null;
  assert.equal(variant("Platanus x hispanica :: Sycamore, London Plane"), "london_plane");
  assert.equal(variant("Platanus × acerifolia 'Bloodgood'"), "london_plane");
  assert.equal(variant("Corymbia ficifolia :: Red Flowering Gum"), "red_flowering_gum");
  assert.equal(variant("Eucalyptus ficifolia"), "red_flowering_gum");
  assert.equal(variant("Eucalyptus globulus :: Blue Gum"), "blue_gum");
  assert.notEqual(variant("Eucalyptus saligna :: Sydney Blue Gum"), "blue_gum");
  assert.equal(variant("Ficus nitida :: Laurel Fig"), "indian_laurel_fig");
  for (const text of ["Cupressus macrocarpa", "Hesperocyparis macrocarpa"]) assert.equal(variant(text), "monterey_cypress");
  assert.equal(variant("Arbutus ‘Marina’ :: Hybrid Strawberry Tree"), "marina_strawberry_tree");
  assert.equal(variant("Arbutus unedo 'Compacta'"), "strawberry_tree");
  for (const text of ["Arbutus", "Arbutus spp.", "Arbutus 'Other'", "Arbutus menziesii", "Prunus"]) assert.equal(variant(text), null, text);
  // A California sycamore is no London plane, a sycamore maple no plane at all, a genus alone no species.
  for (const text of ["Platanus racemosa :: California Sycamore", "Acer pseudoplatanus :: Sycamore Maple", "Platanus 'Colombia'", "Metrosideros spp ::"]) assert.equal(variant(text), null, text);
  // Every asset is a study in the repository, each name it answers to read back to it, no name twice.
  for (const a of TREE_ASSETS) {
    assert.ok(existsSync(join(REPO, a.study, "README.md")), `${a.study}: no study`);
    for (const t of a.taxa) assert.equal(assetOfTaxon(taxonOf(t)), a, t);
  }
  assert.equal(new Set(TREE_ASSETS.flatMap((a) => a.taxa)).size, TREE_ASSETS.flatMap((a) => a.taxa).length);
});

test("the DataSF street-tree reader: its columns by name, quoted fields, non-trees and rows without coordinates left out and counted, trunk inches to centimetres; the archived export refused by name", () => {
  assert.deepEqual(parseCsv('a,"b,c","d ""e"""\r\n1,,"x\ny"\n'), [["a", "b,c", 'd "e"'], ["1", "", "x\ny"]]);
  assert.throws(() => parseCsv('a,"b\n'), /quoted field is not closed/u);
  const dir = temporaryDir();
  const path = join(dir, "trees.csv");
  writeFileSync(path, datasfCsv([
    { id: "1", species: "Lophostemon confertus :: Brisbane Box", at: [0, 0], dbh: "10" },
    { id: "2", species: "Platanus x hispanica :: Sycamore, London Plane", at: [5, 0], dbh: "", as_of: "2026-02-03" },
    { id: "3", species: "Stump :: Stump", at: [10, 0], dbh: "4" },
    { id: "4", species: "Planting site (cut) :: Planting Site (cut)", at: [15, 0] },
    { id: "5", species: "Pittosporum undulatum :: Victorian Box", at: null, dbh: "6" },
    { id: "6", species: "Tree(s) ::", at: [20, 0], dbh: "0" },
    { id: "7", species: "", at: [25, 0], dbh: "3" },
  ]));
  const read = readTreeInventory(path, DATASF_STREET_TREES);
  assert.equal(read.reader, DATASF_STREET_TREES);
  assert.deepEqual(read.records.map((r) => [r.id, r.species, r.taxon, r.dbh_cm]), [
    ["1", "Lophostemon confertus :: Brisbane Box", "lophostemon confertus", 25.4],
    ["2", "Platanus x hispanica :: Sycamore, London Plane", "platanus x hispanica", null],
    ["6", null, null, null],
    ["7", null, null, 7.6],
  ]);
  assert.deepEqual(read.records[0].at, lonLat([0, 0]));
  assert.deepEqual(read.left, { not_a_tree: { stump: 1, "planting site (cut)": 1 }, no_coordinates: 1 });
  assert.equal(read.as_of, "2026-02-03");
  assert.match(read.source.licence, /Public Domain Dedication/u);
  // The archived Street Tree List's export, a file without a column, a treeid twice, a reader the harness lacks.
  const archived = join(dir, "archived.csv");
  writeFileSync(archived, "TreeID,qLegalStatus,qSpecies,qSiteInfo,Latitude,Longitude\n1,x,y,z,0,0\n");
  assert.throws(() => readTreeInventory(archived, DATASF_STREET_TREES), /archived Street Tree List's export \(columns TreeID, qSpecies, qSiteInfo\)/u);
  const short = join(dir, "short.csv");
  writeFileSync(short, datasfCsv([{ id: "1", species: "Lophostemon confertus", at: [0, 0] }], HEADER.filter((h) => h !== "mapdbh")));
  assert.throws(() => readTreeInventory(short, DATASF_STREET_TREES), /no column mapdbh/u);
  const twice = join(dir, "twice.csv");
  writeFileSync(twice, datasfCsv([{ id: "9", species: "Lophostemon confertus", at: [0, 0] }, { id: "9", species: "Lophostemon confertus", at: [9, 0] }]));
  assert.throws(() => readTreeInventory(twice, DATASF_STREET_TREES), /treeid 9 twice/u);
  assert.throws(() => readTreeInventory(path, "elsewhere"), /no reader the harness has/u);
});

const mapTree = (key, plan, tags = {}) => ({ key, plan, at: lonLat(plan), tags: { natural: "tree", ...tags } });
const record = (id, plan, species, dbh_cm = null) => ({ id, plan, at: lonLat(plan), species, taxon: taxonOf(species), dbh_cm });
const MAP = [
  mapTree("n1", [0, 0]),
  mapTree("n2", [20, 0], { species: "Quercus agrifolia" }),
  mapTree("n3", [40, 0]),
  mapTree("n4", [43, 0]),
  mapTree("n5", [60.5, 0]),
  mapTree("n6", [80, 0], { genus: "Ficus" }),
  mapTree("n7", [100, 0], { species: "Magnolia grandiflora" }),
];
const RECORDS = [
  record("A", [2, 0], "Lophostemon confertus :: Brisbane Box", 20.3),
  record("B", [20 + MATCH_M + 0.01, 0], "Pittosporum undulatum :: Victorian Box"),
  record("C", [42, 0], "Tristaniopsis laurina :: Swamp Myrtle"),
  record("D", [60, 0], "Acacia melanoxylon :: Blackwood Acacia"),
  record("E", [60, 0], "Pinus radiata :: Monterey Pine"),
  record("F", [81, 0], "Magnolia grandiflora :: Southern Magnolia"),
  record("G", [101, 0], null, 12.7),
];

test("the map's trees joined to the inventory's: each the other's nearest within 5 m, the map's position and the inventory's species and size; stacked records never matched; the same list from any order", () => {
  const { trees, counts } = mergeTrees(MAP, { reader: DATASF_STREET_TREES, records: RECORDS });
  const by = new Map(trees.map((t) => [t.source_key, t]));
  // n1 and A: one tree, where the map has it, the inventory's species and trunk.
  assert.deepEqual(by.get("n1"), {
    source_key: "n1", at: lonLat([0, 0]).map((v) => Number(v.toFixed(7))), species: "Lophostemon confertus :: Brisbane Box", taxon: "lophostemon confertus", variant: "brisbane_box", dbh_cm: 20.3,
    position_from: "map", species_from: "inventory", map_key: "n1", inventory_id: "A", apart_m: 2, flags: [],
  });
  // n2 and B: 1 cm too far apart: two trees, each with its own species.
  assert.deepEqual([by.get("n2").species_from, by.get("n2").variant, by.get("n2").inventory_id], ["map:species", "coast_live_oak", null]);
  assert.deepEqual([by.get("inventory:B").position_from, by.get("inventory:B").variant], ["inventory", "victorian_box"]);
  // C is nearest n4, and n4 nearest C: n3 (whose nearest is C too) stays the map's alone.
  assert.equal(by.get("n4").inventory_id, "C");
  assert.equal(by.get("n3").inventory_id, null);
  // D and E share one position: neither matched to n5 beside them, both kept, flagged.
  assert.deepEqual([by.get("inventory:D").flags, by.get("inventory:E").flags, by.get("n5").inventory_id], [["stacked"], ["stacked"], null]);
  // The map's genus against the inventory's: listed where they differ.
  assert.deepEqual([by.get("n6").flags, by.get("n6").variant], [["species_differs"], "southern_magnolia"]);
  // An inventory record without a species: the map's species stays, the inventory's trunk joins it.
  assert.deepEqual([by.get("n7").species_from, by.get("n7").variant, by.get("n7").dbh_cm, by.get("n7").inventory_id], ["map:species", "southern_magnolia", 12.7, "G"]);
  assert.deepEqual(counts, { map: 7, inventory: 7, matched: 4, stacked: 2, with_variant: 8, with_species: 8, trees: 10 });
  assert.deepEqual(trees.map((t) => t.source_key), ["inventory:B", "inventory:D", "inventory:E", "n1", "n2", "n3", "n4", "n5", "n6", "n7"]);
  // The same list from any order of either source.
  assert.deepEqual(mergeTrees([...MAP].reverse(), { reader: DATASF_STREET_TREES, records: [...RECORDS].reverse() }).trees, trees);
  // Without an inventory: the map's trees alone, each with its own tags' species.
  const alone = mergeTrees(MAP, null);
  assert.equal(alone.trees.length, MAP.length);
  assert.deepEqual(alone.trees.find((t) => t.source_key === "n6"), { ...alone.trees.find((t) => t.source_key === "n6"), species: "Ficus", taxon: "ficus", variant: null, species_from: "map:genus" });
});

const SURVEY = { id: "map 0123456789ab", map_sha256: "0".repeat(64) };
const listOf = (trees) => {
  const files = treeFiles(trees, { place: "trees-test", survey: SURVEY, sources: {} });
  return { files, read: { survey: SURVEY, files: files.map((f) => `${f.square}/trees.json`), entries: new Map(files.flatMap((f) => f.trees.map((t) => [t.source_key, { ...t, file: `${f.square}/trees.json`, square: f.square }]))), failures: [] } };
};

test("one trees file per cell, each checked: its fields, its variant the one its species gives", () => {
  const { trees } = mergeTrees([...MAP, mapTree("n8", [0, 300])], { reader: DATASF_STREET_TREES, records: RECORDS });
  const { files } = listOf(trees);
  assert.ok(files.length >= 2, "the trees span two cells");
  for (const f of files) {
    assert.equal(validateTrees(f, f.square), f);
    for (const t of f.trees) assert.equal(cellOf(t.at[1], t.at[0]).replace("+", ""), f.square);
  }
  assert.equal(files.flatMap((f) => f.trees).length, trees.length);
  const bad = structuredClone(files[0]);
  bad.trees[0].variant = "monterey_pine";
  assert.throws(() => validateTrees(bad, "x"), /variant: not the asset its taxon/u);
  assert.throws(() => validateTrees({ ...files[0], version: 2 }, "x"), /version 2 of the trees file/u);
  assert.throws(() => validateTrees({ ...files[0], trees: [{ ...files[0].trees[0], extra: 1 }] }, "x"), /needs exactly/u);
});

test("the build's trees from the list: drawn with their species, a stacked one listed; without a list every map tree listed; a list the map has moved on from refused", () => {
  const { trees } = mergeTrees(MAP, { reader: DATASF_STREET_TREES, records: RECORDS });
  const { read } = listOf(trees);
  const features = MAP.map((m) => ({ source_key: m.key, point: m.plan, tags: m.tags }));
  const everywhere = () => true;
  const ok = treePoints(features, read, projection, everywhere);
  assert.deepEqual(ok.failures, []);
  assert.deepEqual(ok.listed.map((t) => [t.id, t.reason]), [["inventory:D", "position_unknown"], ["inventory:E", "position_unknown"]]);
  const n1 = ok.points.find((p) => p.id === "n1");
  assert.deepEqual(n1.tags, { natural: "tree", species: "Lophostemon confertus :: Brisbane Box" });
  assert.deepEqual(n1.tree, { dbh_cm: 20.3, position_from: "map", species_from: "inventory", inventory_id: "A" });
  assert.ok(Math.hypot(n1.at[0], n1.at[1]) < 0.01);
  assert.deepEqual(ok.points.find((p) => p.id === "n3").tags, { natural: "tree" });
  // No list: the map's trees listed, none drawn.
  const none = treePoints(features, null, projection, everywhere);
  assert.deepEqual([none.points.length, none.listed.length, new Set(none.listed.map((t) => t.reason))], [0, MAP.length, new Set(["no_tree_list"])]);
  // A block's lists without their trees (tools/lib/place-files.mjs) are lists all the same: a map tree they lack is a failure.
  const bare = treePoints(features, { ...read, entries: new Map() }, projection, everywhere);
  assert.deepEqual([bare.listed, bare.failures.length], [[], MAP.length]);
  // The map moved a tree past MOVED_M, removed one, added one in the build: each a failure naming it; one outside the build is not.
  const moved = features.map((f) => (f.source_key === "n3" ? { ...f, point: [40 + MOVED_M + 0.01, 0] } : f)).filter((f) => f.source_key !== "n7");
  moved.push({ source_key: "n9", point: [200, 0], tags: { natural: "tree" } }, { source_key: "n10", point: [900, 0], tags: { natural: "tree" } });
  const stale = treePoints(moved, read, projection, ([x]) => x < 500);
  assert.equal(stale.failures.length, 3, stale.failures.join("\n"));
  assert.match(stale.failures.join("\n"), /n3 stands 0\.0\d+ m from where the list has it/u);
  assert.match(stale.failures.join("\n"), /n7 is no tree of the map now/u);
  assert.match(stale.failures.join("\n"), /the map's tree n9 .* is not in the place's tree list/u);
  // The list's own failures (a hand edit, another place's file) carry through.
  assert.deepEqual(treePoints(features, { ...read, failures: ["edited by hand"] }, projection, everywhere).failures, ["edited by hand"]);
});

test("the tree kind: added at the end of the kind table, its variants the studies and the unknown stand-in; a species without a study drawn as unknown, its name listed", () => {
  const kind = OBJECT_KINDS.at(-1);
  assert.equal(kind.kind, "tree");
  assert.equal(KIND_INDEX.get("tree"), OBJECT_KINDS.length - 1);
  assert.equal(kind.model, "study");
  assert.deepEqual(kind.variants.map((v) => v.name), [...TREE_ASSETS.map((a) => a.variant), "unknown"]);
  assert.deepEqual(kind.variants.filter((v) => v.default).map((v) => v.name), ["unknown"]);
  const pick = (tags) => chooseVariant(kind, tags, null);
  assert.deepEqual(pick({ natural: "tree", species: "Lophostemon confertus :: Brisbane Box" }), { variant: "brisbane_box", index: TREE_ASSETS.findIndex((a) => a.variant === "brisbane_box"), form: "tag", why: "species=Lophostemon confertus :: Brisbane Box", not_read: [] });
  assert.deepEqual([pick({ natural: "tree" }).variant, pick({ natural: "tree" }).form], ["unknown", "guess"]);
  assert.equal(pick({ natural: "tree", species: "Prunus cerasifera :: Cherry Plum" }).variant, "cherry_plum");
  const plum = pick({ natural: "tree", species: "Prunus domestica" });
  assert.deepEqual([plum.variant, plum.form, plum.not_read], ["unknown", "guess", ["species=Prunus domestica"]]);
  // An inventory's ids sort with the map's: before them, as text.
  assert.deepEqual(["n10", "inventory:2", "w1", "n9", "inventory:10"].sort(compareIds), ["inventory:10", "inventory:2", "n9", "n10", "w1"]);
});
