// The place's trees end to end (docs/CHUNK_FORMAT.md, Trees): the made-up
// street objects place (tests/fixtures/objects-place.mjs) with trees on its
// map and a made-up inventory in the DataSF street-tree export's columns;
// the derive step writes the list into a world tree; the build places it:
// a matched tree where the map has it with the inventory's species and
// trunk, the map's own species where it has no record, an inventory tree
// the map lacks, an unknown species as the unknown stand-in, stacked
// records and one on the road listed; then the map moves a tree and the
// build refuses the list until it is derived again.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { EAST_CELL, writeObjectsPlace } from "./fixtures/objects-place.mjs";
import { ORIGIN } from "./fixtures/objects-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { datasfCsv } from "./fixtures/tree-inventory.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const DERIVE = fileURLToPath(new URL("../pipeline/derive-trees.mjs", import.meta.url));
const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [script, ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(8)));
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

// The map's trees (node id, plan point, tags), on the verge between the footway (y 50) and the street (y 57 to 63).
const MAP_TREES = [[900101, [-60, 54]], [900102, [-45, 54], { species: "Magnolia grandiflora" }], [900103, [40, 54]]];
// The inventory's: R1 beside n900101; R2 where the map has none; R3 and R4 at one spot; R5 on the street; R6 a stump; R7 off the place's land.
const RECORDS = [
  { id: "R1", species: "Lophostemon confertus :: Brisbane Box", at: [-58.5, 54], dbh: "8" },
  { id: "R2", species: "Pittosporum undulatum :: Victorian Box", at: [-10, 54], dbh: "5" },
  { id: "R3", species: "Tristaniopsis laurina :: Swamp Myrtle", at: [25, 54], dbh: "3" },
  { id: "R4", species: "Tristaniopsis laurina :: Swamp Myrtle", at: [25, 54], dbh: "3" },
  { id: "R5", species: "Magnolia grandiflora :: Southern Magnolia", at: [0, 60], dbh: "6" },
  { id: "R6", species: "Stump :: Stump", at: [10, 54], dbh: "2" },
  { id: "R7", species: "Pinus radiata :: Monterey Pine", at: [300, 54], dbh: "20" },
];

function addTrees(osmPath, trees) {
  const nodes = trees.map(([id, p, tags = {}]) => {
    const [lon, lat] = lonLat(p);
    const lines = Object.entries({ natural: "tree", ...tags }).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`);
    return [`  <node id="${id}" lat="${lat}" lon="${lon}">`, ...lines, "  </node>"].join("\n");
  });
  const osm = readFileSync(osmPath, "utf8").replace(/\n {2}<node id="9001\d\d"[\s\S]*?<\/node>/gu, "");
  writeFileSync(osmPath, osm.replace(/(\n {2}<way )/u, `\n${nodes.join("\n")}$1`));
}

test("trees end to end: derived from the map and an inventory into the world tree, placed by the build with their species and size, the unplaceable listed; a moved map tree refuses the list until it is derived again", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const place = writeObjectsPlace(dir);
  addTrees(join(dir, "place.osm"), MAP_TREES);
  const world = join(dir, "world");
  mkdirSync(world);
  mkdirSync(join(world, "selections", "objects-test"),{recursive:true});
  writeFileSync(join(world, "selections", "objects-test", "frame.json"), `${JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "objects-test", origin: ORIGIN, note: "made up" })}\n`);
  const inventory = join(dir, "trees.csv");
  writeFileSync(inventory, datasfCsv(RECORDS, undefined, p=>projection.toLonLat(p).map(v=>Number(v.toFixed(8)))));

  const derived = await run(DERIVE, [place, `--world=${world}`, `--inventory=${inventory}`, "--reader=datasf-street-trees"]);
  assert.equal(derived.code, 0, derived.output);
  assert.match(derived.output, /6 trees with a position, 5 on the place's land; left out: 0 without coordinates, 1 not a tree \(1 stump\)/u);
  assert.match(derived.output, /trees: 7 \(3 from the map, 5 inventory records; 1 matched within 5 m; 2 stacked records, not drawn\)/u);
  const files = readdirSync(world, { recursive: true }).filter((f) => f.endsWith("trees.json"));
  assert.ok(files.length >= 1, "a trees file written");

  const out = join(dir, "out");
  const built = await run(BUILD, [place, out, `--world=${world}`, `--start=${EAST_CELL}`, "--grade"]);
  assert.equal(built.code, 0, built.output);
  const todo = readJson(join(out, "todo.json"));
  const trees = new Map(todo.objects.filter((o) => o.kind === "tree").map((o) => [o.id, o]));
  const listed = new Map(todo.objects_listed.filter((o) => o.kind === "tree").map((o) => [o.id, o]));
  assert.deepEqual([...trees.keys()].sort(), ["inventory:R2", "n900101", "n900102", "n900103"]);
  assert.deepEqual([...listed].map(([id, o]) => [id, o.reason]).sort(), [["inventory:R3", "position_unknown"], ["inventory:R4", "position_unknown"], ["inventory:R5", "on_carriageway"]]);
  // n900101 and R1: where the map has it, the inventory's species and trunk (8 in).
  const matched = trees.get("n900101");
  assert.equal(matched.variant, "brisbane_box");
  assert.deepEqual(matched.tree, { dbh_cm: 20.3, position_from: "map", species_from: "inventory", inventory_id: "R1" });
  assert.ok(Math.abs(matched.position[0] + 60) < 0.01 && Math.abs(matched.position[2] + 54) < 0.01, `n900101 at ${matched.position}`);
  assert.deepEqual(matched.evidence, { position: "measured", height: "the drawn ground", heading: "guess", form: "tag", size: "measured" });
  // The map's own species; an inventory tree where the map has none; no species: the unknown stand-in.
  assert.deepEqual([trees.get("n900102").variant, trees.get("n900102").tree.species_from], ["southern_magnolia", "map:species"]);
  assert.deepEqual([trees.get("inventory:R2").variant, trees.get("inventory:R2").tree.position_from], ["victorian_box", "inventory"]);
  assert.deepEqual([trees.get("n900103").variant, trees.get("n900103").evidence.form], ["unknown", "guess"]);
  assert.deepEqual(todo.objects_by_kind.tree, { drawn: 4, listed: { position_unknown: 2, on_carriageway: 1 } });
  assert.deepEqual(todo.tree_list.files, files.map((f) => f.replace("selections/objects-test/","").split(/[\\/]/u).join("/")).sort());
  assert.equal(todo.tree_list.trees, 7);

  // The map moves n900103 a metre: the build refuses the list, naming it, until it is derived again.
  addTrees(join(dir, "place.osm"), MAP_TREES.map(([id, p, tags]) => [id, id === 900103 ? [p[0] + 1, p[1]] : p, tags]));
  const stale = await run(BUILD, [place, join(dir, "stale"), `--world=${world}`, `--start=${EAST_CELL}`, "--grade"]);
  assert.notEqual(stale.code, 0, stale.output);
  assert.match(stale.output, /the map's tree n900103 stands (0\.99\d|1(\.\d+)?) m from where the list has it \(the map moved it\): derive the trees again/u);
  assert.equal((await run(DERIVE, [place, `--world=${world}`, `--inventory=${inventory}`, "--reader=datasf-street-trees"])).code, 0);
  const again = await run(BUILD, [place, join(dir, "again"), `--world=${world}`, `--start=${EAST_CELL}`, "--grade"]);
  assert.equal(again.code, 0, again.output);
});
