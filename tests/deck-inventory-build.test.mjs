// The inventory of structures in the real build (docs/DECKS.md, The
// inventory of structures), on the synthetic decks place (deck-place.mjs,
// no point cloud: every deck a guess) and a made-up inventory in the NBI's
// layout: built without the inventory and with it, every file the build
// writes is byte for byte the same but todo.json, which gains only
// structure_inventory (a place stating none lists none); the records are
// matched, ambiguous and unmatched as the rule says, the drawn width beside
// the inventory's; an inventory file that is not its pin's refuses the build,
// naming it.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { NBI_READER } from "../pipeline/lib/nbi.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { fileDigest } from "../pipeline/lib/file-inventory.mjs";
import { writeDeckPlace } from "./fixtures/deck-place.mjs";
import { nbiPosition, writeNbiFile } from "./fixtures/nbi/layout.mjs";
import { ORIGIN } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const files = (dir) => readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile()).sort();
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const projection = createProjection(ORIGIN);
const at = (plan) => nbiPosition(projection.toLonLat(plan));
const record = (number, plan, length, width) => ({ STATE_CODE_001: "99", STRUCTURE_NUMBER_008: number, FACILITY_CARRIED_007: `MADE-UP ${number}`, ...at(plan), YEAR_BUILT_027: "1990", STRUCTURE_KIND_043A: "2", STRUCTURE_TYPE_043B: "04", MAIN_UNIT_SPANS_045: "3", MAX_SPAN_LEN_MT_048: "40", STRUCTURE_LEN_MT_049: String(length), ROADWAY_WIDTH_MT_051: String(width - 2), DECK_WIDTH_MT_052: String(width), PARALLEL_STRUCTURE_101: "N" });

test("the inventory in the build: lists only, every tile the same; a place stating none lists none; a file not its pin's refused", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeDeckPlace(dir, { cloud: false });
  const plain = join(dir, "out-plain");
  const b0 = await run([place, plain, "--grade"]);
  assert.equal(b0.code, 1, b0.output.slice(-3000)); // the fixture's guessed bridge fails as it does in decks-build.test.mjs
  assert.ok(!("structure_inventory" in readJson(join(plain, "todo.json"))));
  assert.doesNotMatch(b0.output, /structure inventory/u);

  // The inventory: on w71 (30,120)-(130,120), 6 m drawn; between w71 and w74 (y 140); far from every deck; outside the place.
  mkdirSync(join(dir, "data"));
  const file = writeNbiFile(join(dir, "data", "XX99.txt"), [record("1", [32, 122], 100, 12), record("2", [40, 130], 50, 8), record("3", [-150, 230], 30, 9), record("4", [600, 600], 30, 9)]);
  const url = "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt";
  const placeJson = readJson(place);
  writeFileSync(place, JSON.stringify({ ...placeJson, structure_inventory: { reader: NBI_READER, url, file: "data/XX99.txt" } }));
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ structure_inventory: { reader: NBI_READER, url, file: "data/XX99.txt", bytes: statSync(file).size, sha256: fileDigest(file), fetched_at: "2099-01-01T00:00:00.000Z" } }));
  const listed = join(dir, "out-listed");
  const b1 = await run([place, listed, "--grade"]);
  assert.equal(b1.code, 1, b1.output.slice(-3000));
  // Every file the same, byte for byte (every tile, world.json, the drive check), but todo.json, which only
  // gains structure_inventory, and the build's timings (fit.json, stats.json: two builds of one place differ there).
  assert.deepEqual(files(listed), files(plain));
  const differ = files(plain).filter((f) => !["fit.json", "stats.json"].includes(f) && !readFileSync(join(plain, f)).equals(readFileSync(join(listed, f))));
  assert.deepEqual(differ, ["todo.json"]);
  assert.ok(files(plain).filter((f) => f.endsWith(".bin") || f.endsWith(".glb") || f.startsWith("t/")).length > 10, `tiles compared: ${files(plain).length} files`);
  const { structure_inventory: inventory, ...rest } = readJson(join(listed, "todo.json"));
  assert.deepEqual(rest, readJson(join(plain, "todo.json")));
  assert.deepEqual([inventory.counts.records_in_file, inventory.counts.matched, inventory.counts.ambiguous, inventory.counts.unmatched], [4, 1, 1, 1]);
  const w71 = inventory.decks.find((d) => d.key === "w71");
  assert.deepEqual([w71.drawn_width_m, w71.records.map((r) => [r.id, r.deck_width_m, r.structure_length_m, r.main_spans, r.max_span_m, r.year_built])], [6, [["99:1", 12, 100, 3, 40, 1990]]]);
  assert.match(w71.drawn_width_from, /the class's width \(highway=residential/u);
  assert.deepEqual(w71.ambiguous, ["99:2"]);
  assert.deepEqual(inventory.records.ambiguous[0].candidates.map((c) => c.near_way).sort(), ["w71", "w74"]);
  assert.match(inventory.records.unmatched[0].why, /no deck within 15 m/u);
  assert.deepEqual(inventory.width_disagrees.map((w) => [w.deck, w.record, w.drawn_width_m, w.inventory_deck_width_m]), [["w71", "99:1", 6, 12]]);
  assert.match(b1.output, /structure inventory \(todo\.json structure_inventory; fhwa-nbi-delimited, data\/XX99\.txt.*: 4 records in the file \(0 with no position\); 3 in the place or near a deck: 1 matched, 1 AMBIGUOUS/u);
  assert.match(b1.output, /deck w71 drawn 6 m wide \(the class's width/u);

  // The file changed under its pin: the build is refused, naming the file.
  writeFileSync(file, readFileSync(file, "latin1").replace("MADE-UP 3", "MADE-UP 5"), "latin1");
  const b2 = await run([place, join(dir, "out-refused"), "--grade"]);
  assert.notEqual(b2.code, 0);
  assert.match(b2.output, /the inventory file .*data\/XX99\.txt has SHA-256 [0-9a-f]{64} \(\d+ bytes\), the place's sources\.json pins/u);
});
