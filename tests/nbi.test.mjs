// The NBI's delimited files (pipeline/lib/nbi.mjs), on made-up files in
// the publisher's layout (tests/fixtures/nbi/layout.mjs): every column
// read at its record-format position and coded as the coding guide says;
// a layout with an item at another column refused, naming it; text in
// single quotes with commas inside; a line with a field too few, a number
// that is none and a structure given twice refused, naming the line; a
// record with no position listed, not placed.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { NBI_COLUMNS, readNbiDelimited, splitNbiLine, structureTypeText } from "../pipeline/lib/nbi.mjs";
import { NBI_HEADER, nbiPosition, writeNbiFile } from "./fixtures/nbi/layout.mjs";
import { temporaryDir } from "./helpers.mjs";

const RECORD = {
  STATE_CODE_001: "99", STRUCTURE_NUMBER_008: "     12 3456X", RECORD_TYPE_005A: "1", FEATURES_DESC_006A: "EXAMPLE CREEK, AND A ROAD", FACILITY_CARRIED_007: "EXAMPLE AVENUE",
  LAT_016: "30043050", LONG_017: "040015025", YEAR_BUILT_027: "1987", TRAFFIC_LANES_ON_028A: "4", SERVICE_ON_042A: "5",
  STRUCTURE_KIND_043A: "6", STRUCTURE_TYPE_043B: "06", APPR_KIND_044A: "2", APPR_TYPE_044B: "04", MAIN_UNIT_SPANS_045: "7", APPR_SPANS_046: "2",
  MAX_SPAN_LEN_MT_048: "41.5", STRUCTURE_LEN_MT_049: "263.2", ROADWAY_WIDTH_MT_051: "17.4", DECK_WIDTH_MT_052: "19.8", PARALLEL_STRUCTURE_101: "R", YEAR_RECONSTRUCTED_106: "2009",
  // Columns not read, made up: they must not move what is read.
  LOCATION_009: "SOMEWHERE, 3 KM N", DECK_AREA: "5211.36",
};

test("a made-up file in the publisher's layout: every column read at its position, coded as the guide says", () => {
  const dir = temporaryDir();
  const path = writeNbiFile(join(dir, "XX99.txt"), [RECORD, { ...RECORD, STRUCTURE_NUMBER_008: "12 3457", DECK_WIDTH_MT_052: "0", YEAR_RECONSTRUCTED_106: "0" }, { ...RECORD, STRUCTURE_NUMBER_008: "12 3458", YEAR_RECONSTRUCTED_106: "" }]);
  const read = readNbiDelimited(path);
  assert.equal(read.header_fields, NBI_HEADER.length);
  assert.deepEqual(read.unplaced, []);
  const [r, noDeck, blank] = read.records;
  assert.equal(r.id, "99:12 3456X");
  // 30° 04' 30.50" N, 40° 01' 50.25" W.
  assert.ok(Math.abs(r.lat - (30 + 4 / 60 + 30.5 / 3600)) < 1e-12 && Math.abs(r.lon + (40 + 1 / 60 + 50.25 / 3600)) < 1e-12, `${r.lon}, ${r.lat}`);
  assert.deepEqual(
    [r.facility_carried, r.features_intersected, r.year_built, r.year_reconstructed, r.lanes_on, r.service_on, r.main, r.approach, r.main_spans, r.approach_spans, r.max_span_m, r.structure_length_m, r.roadway_width_m, r.deck_width_m, r.parallel, r.line],
    ["EXAMPLE AVENUE", "EXAMPLE CREEK, AND A ROAD", 1987, 2009, 4, "5", { kind: "6", type: "06" }, { kind: "2", type: "04" }, 7, 2, 41.5, 263.2, 17.4, 19.8, "R", 2],
  );
  assert.equal(structureTypeText(r.main), "prestressed concrete continuous box beam or girders, single or spread");
  // A deck width coded 0 (a fill over a culvert) is no deck width; a year reconstructed 0000 or blank, none given.
  assert.deepEqual([noDeck.deck_width_m, noDeck.year_reconstructed, blank.year_reconstructed], [null, null, null]);
  // The position helper the other tests use writes the guide's code.
  assert.deepEqual(nbiPosition([-(40 + 1 / 60 + 50.25 / 3600), 30 + 4 / 60 + 30.5 / 3600]), { LAT_016: "30043050", LONG_017: "040015025" });
});

test("an item at another column than the record format puts it is refused, naming the column and the item", () => {
  const dir = temporaryDir();
  // Two columns before the deck width exchanged: the deck width's column now holds the roadway width.
  const swapped = [...NBI_HEADER];
  [swapped[58], swapped[59]] = [swapped[59], swapped[58]];
  assert.throws(() => readNbiDelimited(writeNbiFile(join(dir, "swapped.txt"), [RECORD], { header: swapped })), /line 1: column 59 is "DECK_WIDTH_MT_052", the NBI record format puts item 51 \(ROADWAY_WIDTH_MT_051\) there/u);
  // One column left out before them: every later column one to the left.
  const short = NBI_HEADER.filter((name) => name !== "HORR_CLR_MT_047");
  assert.throws(() => readNbiDelimited(writeNbiFile(join(dir, "short.txt"), [RECORD], { header: short })), /line 1: column 55 is "STRUCTURE_LEN_MT_049", the NBI record format puts item 48 \(MAX_SPAN_LEN_MT_048\) there/u);
  // The columns read are the record format's order: each header name ends in its item.
  for (const c of NBI_COLUMNS) assert.equal(NBI_HEADER[c.column], c.header, `${c.name}: column ${c.column}`);
});

test("text in single quotes keeps its commas; a line short of a field, a number that is none and a structure given twice are refused, naming the line", () => {
  assert.deepEqual(splitNbiLine("06,'A, B',,'C',7"), ["06", "A, B", "", "C", "7"]);
  assert.deepEqual(splitNbiLine("'it''s',x"), ["it''s", "x"]);
  assert.throws(() => splitNbiLine("06,'open,7"), /not closed/u);
  const dir = temporaryDir();
  const good = writeNbiFile(join(dir, "good.txt"), [RECORD]);
  const lines = readFileSync(good, "latin1").split("\r\n");
  const fewer = join(dir, "fewer.txt");
  writeFileSync(fewer, `${lines[0]}\r\n${lines[1].slice(0, lines[1].lastIndexOf(","))}\r\n`, "latin1");
  assert.throws(() => readNbiDelimited(fewer), /fewer\.txt, line 2: 122 fields, the header has 123/u);
  assert.throws(() => readNbiDelimited(writeNbiFile(join(dir, "word.txt"), [{ ...RECORD, DECK_WIDTH_MT_052: "wide" }])), /word\.txt, line 2: item 52 \(DECK_WIDTH_MT_052\) is "wide", not a number/u);
  assert.throws(() => readNbiDelimited(writeNbiFile(join(dir, "twice.txt"), [RECORD, RECORD])), /twice\.txt, line 3: the structure 99:12 3456X is given again \(first on line 2\)/u);
});

test("a record with no readable position is listed with why, not placed", () => {
  const dir = temporaryDir();
  const read = readNbiDelimited(writeNbiFile(join(dir, "unplaced.txt"), [{ ...RECORD, LAT_016: "0", LONG_017: "0" }, { ...RECORD, STRUCTURE_NUMBER_008: "12 9", LONG_017: "040016000" }, { ...RECORD, STRUCTURE_NUMBER_008: "12 10" }]));
  assert.deepEqual(read.records.map((r) => r.id), ["99:12 10"]);
  assert.deepEqual(read.unplaced.map((u) => [u.id, u.line]), [["99:12 3456X", 2], ["99:12 9", 3]]);
  assert.match(read.unplaced[1].why, /item 17 "040016000"/u);
});

test("a file with a header and no record is refused, naming it: an empty inventory is no inventory", () => {
  const dir = temporaryDir();
  assert.throws(() => readNbiDelimited(writeNbiFile(join(dir, "empty.txt"), [])), /empty\.txt: a header and no record/u);
});
