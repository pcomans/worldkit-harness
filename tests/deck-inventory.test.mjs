// A place's inventory of structures against its decks (pipeline/lib/
// deck-inventory.mjs; docs/DECKS.md, The inventory of structures), on
// made-up decks in plan metres and made-up records: a record beside two
// parallel decks is ambiguous and listed, given to neither; one 300 m from
// every deck matches nothing and is listed with the nearest; one structure
// over three ways split in the map matches all three; several records
// along one way all match it; a structure far longer than the ways near it
// matches none of them, saying why; the width the build draws against the
// inventory's, listed past the tolerance; the pin: a file whose hash is not
// its pin's refused, naming it.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { AMBIGUITY_MARGIN_M, INVENTORY_NEAR_M, WIDTH_TOLERANCE_SHARE, deckRuns, matchInventory, readPlaceInventory, recordedInventory, widthDisagreements } from "../pipeline/lib/deck-inventory.mjs";
import { CARRY_TURN_DEG } from "../pipeline/lib/decks.mjs";
import { NBI_READER } from "../pipeline/lib/nbi.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { fileDigest } from "../pipeline/lib/file-inventory.mjs";
import { nbiPosition, writeNbiFile } from "./fixtures/nbi/layout.mjs";
import { temporaryDir } from "./helpers.mjs";

// A made-up origin, nowhere in particular.
const projection = createProjection({ lon: -40.0346, lat: 30.0764 });
const deck = (key, line, { drawn = true, highway = "secondary", width_m = 8, width_from = "the class's width (highway=secondary)" } = {}) => ({ key, line, drawn, highway, name: null, width_m, width_from });
// A record at a plan point, its structure `length` m long, its deck `width` m.
const record = (id, at, { length = 100, width = 10 } = {}) => {
  const [lon, lat] = projection.toLonLat(at);
  return { id, lon, lat, structure_length_m: length, deck_width_m: width, roadway_width_m: width - 1, main_spans: 3, approach_spans: 0, max_span_m: length / 2, main: { kind: "2", type: "02" }, approach: { kind: "0", type: "00" }, year_built: 1990, year_reconstructed: null, facility_carried: "X", features_intersected: "Y", service_on: "1", lanes_on: 2, parallel: "N" };
};
const match = (records, decks, inPlace = () => true) => matchInventory({ records, decks, projection, inPlace, placeBox: { min_x: -1000, min_y: -1000, max_x: 1000, max_y: 1000 } });
const idsOn = (result, key) => result.decks.get(key)?.records.map((r) => r.id) ?? [];

test("a record beside two parallel decks is ambiguous: listed with both, given to neither; a deck within the margin of the nearest makes it so", () => {
  const decks = [deck("w1", [[0, 0], [100, 0]]), deck("w2", [[0, 12], [100, 12]])];
  for (const at of [[50, 6], [50, 4]]) {
    const result = match([record("99:A", at)], decks);
    assert.deepEqual([idsOn(result, "w1"), idsOn(result, "w2")], [[], []]);
    assert.equal(result.ambiguous.length, 1);
    const a = result.ambiguous[0];
    assert.equal(a.id, "99:A");
    assert.deepEqual(a.candidates.map((c) => [c.ways, Math.round(c.distance_m)]).sort(), [[["w1"], at[1]], [["w2"], 12 - at[1]]]);
    assert.deepEqual(result.decks.get("w1").ambiguous, ["99:A"]);
  }
  // Near one of them, the other farther than the nearest's distance and the margin: the nearer one.
  const near = match([record("99:A", [50, 1])], decks);
  assert.equal(AMBIGUITY_MARGIN_M, 8);
  assert.deepEqual([idsOn(near, "w1"), idsOn(near, "w2"), near.ambiguous.length], [["99:A"], [], 0]);
  // The margin is at least half the record's deck: a 30 m deck 1 m from w1 could carry w2, 11 m off.
  const wide = match([record("99:A", [50, 1], { width: 30 })], decks);
  assert.deepEqual([idsOn(wide, "w1"), wide.ambiguous.length], [[], 1]);
  // Near a deck too short for it and a long one 6 m off: still ambiguous, never given to the one that fits.
  const short = match([record("99:L", [50, 2], { length: 1000 })], [deck("w1", [[0, 0], [100, 0]]), deck("w9", [[-500, 8], [500, 8]])]);
  assert.deepEqual([idsOn(short, "w1"), idsOn(short, "w9")], [[], []]);
  assert.deepEqual(short.ambiguous[0].candidates.map((c) => [c.near_way, c.fits]), [["w1", false], ["w9", true]]);
  // Nothing within the near distance: matched to nothing, whatever lies within the margin past it.
  const far = match([record("99:A", [50, INVENTORY_NEAR_M + 1])], [deck("w1", [[0, 0], [100, 0]])]);
  assert.deepEqual([idsOn(far, "w1"), far.unmatched.length], [[], 1]);
});

test("a record 300 m from every deck matches nothing: listed with the nearest deck; one outside the place and far from decks is not listed", () => {
  const decks = [deck("w1", [[0, 0], [100, 0]])];
  const result = match([record("99:F", [50, 300]), record("99:G", [900, 900])], decks, ([, y]) => y < 500);
  assert.deepEqual(idsOn(result, "w1"), []);
  assert.deepEqual(result.unmatched.map((u) => [u.id, u.nearest.way, Math.round(u.nearest.distance_m)]), [["99:F", "w1", 300]]);
  assert.match(result.unmatched[0].why, /no deck within 15 m/u);
  assert.equal(result.outside, 1);
});

test("one structure over three ways split in the map matches all three; a fork is not a split", () => {
  const three = [deck("w1", [[0, 0], [50, 0]]), deck("w2", [[50, 0], [100, 0]]), deck("w3", [[150, 0], [100, 0]])];
  const result = match([record("99:S", [2, 3], { length: 150 })], three);
  assert.deepEqual(["w1", "w2", "w3"].map((k) => idsOn(result, k)), [["99:S"], ["99:S"], ["99:S"]]);
  assert.deepEqual(result.matched.map((m) => [m.id, m.ways]), [["99:S", ["w1", "w2", "w3"]]]);
  assert.equal(result.decks.get("w3").records[0].distance_m, result.decks.get("w1").records[0].distance_m);
  // A third way at the node: a fork, so w1 and w2 are runs of their own, and the 150 m
  // structure is longer than the 50 m run near the point: not matched, saying why.
  const fork = match([record("99:S", [2, 3], { length: 150 })], [...three.slice(0, 2), deck("w4", [[50, 0], [90, 40]])]);
  assert.deepEqual(idsOn(fork, "w1"), []);
  assert.match(fork.unmatched[0].why, /w1: its run of decks is 50 m, the structure 150 m/u);
});

test("several records along one way all match it; a record on part of a long run covers the ways round its point, the others it may cover listed", () => {
  const long = [deck("w5", [[0, 0], [600, 0]])];
  const two = match([record("99:P", [0, 2], { length: 200 }), record("99:Q", [600, 2], { length: 200 })], long);
  assert.deepEqual(idsOn(two, "w5"), ["99:P", "99:Q"]);
  // Three 100 m ways split in the map; a 100 m structure whose point lies in the middle one.
  const run = [deck("w6", [[0, 0], [100, 0]]), deck("w7", [[100, 0], [200, 0]]), deck("w8", [[200, 0], [300, 0]])];
  const part = match([record("99:M", [150, 2], { length: 100 })], run);
  assert.deepEqual(["w6", "w7", "w8"].map((k) => idsOn(part, k)), [[], ["99:M"], []]);
  assert.deepEqual(part.decks.get("w6").may_cover, ["99:M"]);
  assert.deepEqual(part.matched[0].may_cover, ["w6", "w8"]);
  // At the run's start: it reaches 100 m on, over w6 only.
  const start = match([record("99:N", [1, 2], { length: 100 })], run);
  assert.deepEqual(["w6", "w7", "w8"].map((k) => idsOn(start, k)), [["99:N"], [], []]);
});

test("the width drawn against the inventory's: listed past the tolerance, with both numbers and where the drawn one comes from", () => {
  const decks = [deck("w1", [[0, 0], [100, 0]], { width_m: 6, width_from: "the class's width (highway=motorway_link)" }), deck("w2", [[0, 200], [100, 200]], { width_m: 12 }), deck("w3", [[0, 400], [100, 400]], { drawn: false })];
  const result = match([record("99:W", [50, 1], { width: 12 }), record("99:V", [50, 201], { width: 11 }), record("99:U", [50, 401], { width: 30 })], decks);
  const list = widthDisagreements(result, decks);
  assert.equal(WIDTH_TOLERANCE_SHARE, 0.2);
  assert.deepEqual(list, [{ deck: "w1", record: "99:W", drawn_width_m: 6, drawn_width_from: "the class's width (highway=motorway_link)", inventory_deck_width_m: 12, inventory_roadway_width_m: 11, difference_m: -6, drawn_share: 0.5 }]);
});

test("the pin: the inventory file read only at its pinned size and SHA-256; another file, no pin or a pin of another source refused, naming them", () => {
  const dir = temporaryDir();
  mkdirSync(join(dir, "data"));
  const file = writeNbiFile(join(dir, "data", "inventory.txt"), [{ STATE_CODE_001: "99", STRUCTURE_NUMBER_008: "1", ...nbiPosition(projection.toLonLat([10, 10])), STRUCTURE_LEN_MT_049: "50", DECK_WIDTH_MT_052: "9" }]);
  const placePath = join(dir, "place.json");
  const url = "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt";
  const place = { structure_inventory: { reader: NBI_READER, url, file } };
  const pin = { reader: NBI_READER, url, file: "data/inventory.txt", bytes: statSync(file).size, sha256: fileDigest(file) };
  const writeSources = (entry) => writeFileSync(join(dir, "sources.json"), JSON.stringify({ structure_inventory: entry }));
  writeSources(pin);
  const read = readPlaceInventory(place, placePath);
  assert.deepEqual([read.records.length, read.pin.sha256], [1, pin.sha256]);
  // Another file under the pinned name: refused, naming the file and both hashes.
  writeFileSync(file, readFileSync(file, "latin1").replace(",50,", ",51,"), "latin1");
  assert.throws(() => readPlaceInventory(place, placePath), new RegExp(`inventory\\.txt has SHA-256 ${fileDigest(file)} \\(${statSync(file).size} bytes\\), the place's sources\\.json pins ${pin.sha256} \\(${pin.bytes} bytes\\)`, "u"));
  // No pin, or a pin of another URL or reader.
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ osm: {} }));
  assert.throws(() => readPlaceInventory(place, placePath), /sources\.json pins no structure_inventory: fetch it .*--latest-inventory/u);
  writeSources({ ...pin, url: "https://www.fhwa.dot.gov/bridge/nbi/2098/delimited/XX98.txt" });
  assert.throws(() => readPlaceInventory(place, placePath), /pins https:\/\/www\.fhwa\.dot\.gov\/bridge\/nbi\/2098\/delimited\/XX98\.txt, the place states https:\/\/www\.fhwa\.dot\.gov\/bridge\/nbi\/2099/u);
});

test("a run turns no sharper than CARRY_TURN_DEG at a split: a 90° turn ends it, and a record too long for it says so, not a fork", () => {
  assert.equal(CARRY_TURN_DEG, 60);
  const keys = (decks) => deckRuns(decks).map((run) => run.ways.map((w) => w.key));
  // 11° at the shared end: one run; 90°: two, each ending at the turn.
  assert.deepEqual(keys([deck("w1", [[0, 0], [50, 0]]), deck("w2", [[50, 0], [100, 10]])]), [["w1", "w2"]]);
  const turn = [deck("w1", [[0, 0], [50, 0]]), deck("w2", [[50, 0], [50, 50]])];
  assert.deepEqual(keys(turn), [["w1"], ["w2"]]);
  const result = match([record("99:T", [2, 3], { length: 150 })], turn);
  assert.match(result.unmatched[0].why, /w1: its run of decks is 50 m, the structure 150 m/u);
  assert.match(result.unmatched[0].why, /a turn of 90° at its end, sharper than 60°/u);
  assert.doesNotMatch(result.unmatched[0].why, /fork|merge/u);
  // At a fork it says a fork.
  const fork = match([record("99:T", [2, 3], { length: 150 })], [deck("w1", [[0, 0], [50, 0]]), deck("w2", [[50, 0], [100, 0]]), deck("w4", [[50, 0], [90, 40]])]);
  assert.match(fork.unmatched[0].why, /3 deck ways meet at its end \(a fork or a merge\)/u);
});

test("a record giving no structure length is listed unmatched, saying so, even alone beside one deck", () => {
  const result = match([record("99:Z", [50, 2], { length: 0 })], [deck("w1", [[0, 0], [100, 0]])]);
  assert.deepEqual(idsOn(result, "w1"), []);
  assert.deepEqual(result.unmatched.map((u) => u.id), ["99:Z"]);
  assert.match(result.unmatched[0].why, /no structure length \(Item 49\)/u);
});

test("the near distance is inclusive: a record 15 m from a deck is near it (within 0.1 mm), one 0.1 mm further is not", () => {
  assert.equal(INVENTORY_NEAR_M, 15);
  const decks = [deck("w1", [[0, 0], [100, 0]])];
  assert.deepEqual(idsOn(match([record("99:B", [50, 14.9999])], decks), "w1"), ["99:B"]);
  const over = match([record("99:B", [50, 15.0001])], decks);
  assert.deepEqual([idsOn(over, "w1"), over.unmatched.length], [[], 1]);
});

test("a recorded pin missing any of its fields is refused, naming it", () => {
  const pin = { reader: NBI_READER, url: "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt", file: "data/XX99.txt", bytes: 10, sha256: "a".repeat(64) };
  assert.deepEqual(recordedInventory({ structure_inventory: pin }), pin);
  assert.equal(recordedInventory({ osm: {} }), null);
  for (const key of Object.keys(pin)) {
    const { [key]: _, ...missing } = pin;
    assert.throws(() => recordedInventory({ structure_inventory: missing }, "x/sources.json"), new RegExp(`x/sources\\.json records a structure_inventory without ${key}`, "u"), key);
  }
});

test("the pin's file is the place's: a pin of another file is refused, naming both, though the place's file is at the pin's size and hash", () => {
  const dir = temporaryDir();
  mkdirSync(join(dir, "data"));
  const file = writeNbiFile(join(dir, "data", "inventory.txt"), [{ STATE_CODE_001: "99", STRUCTURE_NUMBER_008: "1", ...nbiPosition(projection.toLonLat([10, 10])), STRUCTURE_LEN_MT_049: "50", DECK_WIDTH_MT_052: "9" }]);
  const url = "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt";
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ structure_inventory: { reader: NBI_READER, url, file: "data/other.txt", bytes: statSync(file).size, sha256: fileDigest(file) } }));
  assert.throws(() => readPlaceInventory({ structure_inventory: { reader: NBI_READER, url, file } }, join(dir, "place.json")), /pins the file data\/other\.txt, the place states data\/inventory\.txt/u);
});
