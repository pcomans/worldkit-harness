// The ground in a drawn road's room fails the build by name (the harness
// plan, item 2b, 2026-12-11; docs/DRIVE-CHECK.md, See-through): every
// see-through spot outside a tube's shell (class approach or other) names
// the drawn road whose slab it stands on; a tube's roof under the hill
// (class roof) does not. Made-up spots and ways, and a made-up place.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { ROOM_MIN_OVER_M, groundInRoadRoom } from "../pipeline/lib/tube.mjs";
import { TF1, TF1_BASE } from "./fixtures/structures/tunnel-fixtures.mjs";
import { writeStructurePlace } from "./fixtures/structures/structure-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const ways = [
  { key: "w901", line: [[0, 0], [100, 0]] },
  { key: "w902", line: [[0, 50], [100, 50]] },
];
const spot = (at, extra) => ({ solid: "s", at, top_m: 10, over_m: 1, area_m2: 4, cell: "X+", class: "other", ...extra });

test("each spot outside a shell fails, named by its road; spots of one road joined; a roof spot does not", () => {
  const spots = [
    spot([20, 1], { class: "approach", over_m: 7.01, area_m2: 323.25, top_m: 45.94 }),
    spot([60, -2], { class: "other", over_m: 0.5, area_m2: 12 }),
    spot([50, 49], { class: "other", over_m: 0.5, area_m2: 0.25 }),
    spot([80, 0], { class: "roof", over_m: 30, area_m2: 1000 }),
  ];
  const named = groundInRoadRoom(spots, ways);
  assert.deepEqual(named.map((x) => x.key), ["w901", "w902"]);
  assert.equal(named[0].over_m, 7.01);
  assert.equal(named[0].area_m2, 335.25);
  assert.equal(named[0].spots, 2);
  assert.match(named[0].text, /^ground in a drawn road's room: w901: the drawn ground stands up to 7\.01 m over its slab's top \(45\.94 m\) at 20, 1 \(X\+\), 2 spots, 335\.25 m² in all, outside every tube's shell/u);
  assert.match(named[1].text, /w902: the drawn ground stands up to 0\.5 m/u);
});

// An invisible speck is no failure: a spot under ROOM_MIN_OVER_M (0.5 m) is
// dropped, not listed; at it, it fails. Made-up spots both sides of it.
test("ground under 0.5 m over the slab is dropped, at 0.5 m or more it fails", () => {
  assert.equal(ROOM_MIN_OVER_M, 0.5);
  const specks = [0.05, 0.29, 0.49].map((over_m, k) => spot([10 + k, 0], { over_m }));
  assert.deepEqual(groundInRoadRoom(specks, ways), []);
  const named = groundInRoadRoom([...specks, spot([40, 0], { over_m: 0.5, area_m2: 1 }), spot([50, 50], { over_m: 0.76 })], ways);
  assert.deepEqual(named.map((x) => [x.key, x.over_m, x.spots]), [["w901", 0.5, 1], ["w902", 0.76, 1]]);
});

test("no spot outside a shell: nothing fails", () => {
  assert.deepEqual(groundInRoadRoom([spot([80, 0], { class: "roof" })], ways), []);
  assert.deepEqual(groundInRoadRoom([], ways), []);
});

test("an unclassed spot, or one with no drawn road within reach, is refused or named, never dropped", () => {
  assert.throws(() => groundInRoadRoom([spot([20, 0], { class: null })], ways), /not classed/u);
  const far = groundInRoadRoom([spot([20, 500])], ways);
  assert.equal(far.length, 1);
  assert.match(far[0].text, /no drawn road within 30 m/u);
});

// The build: TF1's ridge with no structure file, its middle way a bridge by
// a hand profile at the roads' height, so it runs 14 m under the drawn
// ridge (made up): the build fails, naming it.
test("a build with ground standing over a drawn deck outside any shell fails, naming its road", { timeout: 900_000 }, async () => {
  const fixture = TF1();
  fixture.structures = [];
  fixture.ways.w910002 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: fixture.ways.w910002.nodes };
  fixture.profiles = { w910002: (s) => TF1_BASE(60 + s) };
  const dir = temporaryDir();
  const place = writeStructurePlace(dir, fixture, { lattice: "C", centred: true });
  const out = join(dir, "out");
  const b = await new Promise((done) => execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), place.place, out], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` })));
  assert.equal(b.code, 1, b.output.slice(-3000));
  assert.match(b.output, /fails the build: ground in a drawn road's room: w910002: the drawn ground stands up to \d+(\.\d+)? m over its slab's top/u, b.output.slice(-3000));
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  assert.deepEqual(todo.ground_in_road_room.map((x) => x.key), ["w910002"]);
  assert.ok(todo.ground_in_road_room[0].over_m > 10, `over ${todo.ground_in_road_room[0].over_m} m`);
});
