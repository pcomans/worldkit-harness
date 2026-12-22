// The derive step reads a deck where the build plans one (docs/DECKS.md,
// Where a deck is drawn): anywhere in the place's grid cells, land or sea
// (place-cells.mjs, the one meaning of "in place" for a deck, read by both
// the derive step and the build). A bridge over a sea area's cells is
// measured there by the survey's deck returns, and drawn at them, not
// guessed straight between its shores. Tried on the made-up span between
// two shores (tests/fixtures/sea-place.mjs), its bridge w61 arched 15 m
// over the line between its ends.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { deriveDecks } from "../pipeline/lib/derive-decks.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileAt } from "../pipeline/lib/quad-grid.mjs";
import { SPAN_AREAS, writeSeaPlace } from "./fixtures/sea-place.mjs";
import { SYNTHETIC_COMPOUND, gpsTimeOf, toSource, writeLas } from "./fixtures/point-cloud.mjs";
import { ORIGIN } from "./fixtures/sea-place.mjs";
import { treeTiles } from "./reader.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const projection = createProjection(ORIGIN);
const FLOWN = "2024-05-02";
const SURVEY = { id: "SYNTHETIC_SURVEY_SEA", flown: FLOWN, vertical_datum: "NAVD88", credit: "Made-up survey for the tests." };
// w61 runs x 140 (the west street's end, ground 6 - 0.04 x = 0.4 m) to x 1520
// (the island's street, ground 3 m) along y 120; its deck rises 15 m over the
// straight line between its ends at the middle.
const [X0, X1, Z0, Z1, ARCH] = [140, 1520, 0.4, 3, 15];
const deckTop = (x) => Z0 + ((Z1 - Z0) * (x - X0)) / (X1 - X0) + ARCH * Math.sin((Math.PI * (x - X0)) / (X1 - X0));
const gridIdAt = (p) => {
  const [lon, lat] = projection.toLonLat(p);
  const { x, y } = tileAt(16, lon, lat);
  return `16/${x}/${y}`;
};

// The span place with its world tree, its fetch record and a point cloud:
// the deck along w61, and ground returns on the island (3 m) and the west
// shore, so the survey's ground meets the terrain.
function writeSpan(dir) {
  const place = writeSeaPlace(dir, { layout: "span", fields: { clip_polygon: undefined, areas: SPAN_AREAS, world: "world" } });
  const id = JSON.parse(readFileSync(place, "utf8")).id;
  mkdirSync(join(dir, "world"), { recursive: true });
  mkdirSync(join(dir, "world", "selections", id),{recursive:true});
  writeFileSync(join(dir, "world", "selections", id, "frame.json"), `${JSON.stringify({ format: "world-harness/world-frame", version: 1, place: id, origin: ORIGIN, note: "synthetic" })}\n`);
  writeFileSync(join(dir, "sources.json"), `${JSON.stringify({ terrain: { vertical_datum: "NAVD88" } })}\n`);
  writeFileSync(join(dir, "survey.json"), `${JSON.stringify(SURVEY)}\n`);
  const gps = gpsTimeOf(FLOWN);
  const points = [];
  for (let x = X0 + 0.125; x < X1; x += 0.25) for (let y = 115.125; y < 125; y += 0.25) points.push({ east: x, north: y, z: deckTop(x), cls: 17, gps });
  for (let x = 1500.5; x < 1700; x += 1) for (let y = 15.5; y < 260; y += 1) if (Math.abs(y - 120) > 8) points.push({ east: x, north: y, z: 3, cls: 2, gps });
  for (let x = 15.5; x < 200; x += 1) for (let y = 15.5; y < 260; y += 1) if (Math.abs(y - 120) > 8) points.push({ east: x, north: y, z: 6 - 0.04 * x, cls: 2, gps });
  const folder = join(dir, "points");
  mkdirSync(folder, { recursive: true });
  // in files of at most 40,000 points (the made-up LAS writer's limit of
  // arguments), dealt round so each holds ground the derive step checks
  const n = Math.ceil(points.length / 40_000);
  for (let k = 0; k < n; k += 1) writeLas(join(folder, `tile-${k}.las`), toSource(points.filter((_, i) => i % n === k), projection, SYNTHETIC_COMPOUND), { wkt: SYNTHETIC_COMPOUND });
  return { place, points: folder, survey: join(dir, "survey.json") };
}

test("the derive step measures a bridge over the sea cells, as the build plans it; the build draws it at the survey's deck there, not straight between its shores (the span's arched bridge w61)", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place, points, survey } = writeSpan(dir);
  const d = await run("derive-decks.mjs", [place, points, `--survey=${survey}`]);
  assert.equal(d.code, 0, d.output.slice(-3000));
  // Every decks file the derive step wrote in the tree, wherever its square.
  const entries = readdirSync(join(dir, "world"), { recursive: true }).filter((f) => f.endsWith("decks.json"))
    .flatMap((f) => JSON.parse(readFileSync(join(dir, "world", f), "utf8")).decks);
  const w61 = entries.find((e) => e.source_key === "w61");
  assert.ok(w61, `w61 not derived: ${entries.map((e) => e.source_key)}; ${d.output.slice(-2000)}`);
  // Its stations over the sea area's cells are read, with the deck's returns.
  const S = (x) => x - X0;
  const sea = w61.stations.filter(([s]) => s > S(230) && s < S(1480));
  assert.ok(sea.length >= 600, `${sea.length} of w61's stations read over the sea (x 230 to 1480)`);
  const off = sea.filter(([s, n, z]) => !(n > 0) || Math.abs(z - deckTop(X0 + s)) > 0.05);
  assert.deepEqual(off.slice(0, 5), [], `${off.length} stations over the sea without the deck's height`);
  // Built: drawn measured, at the arch's top in the middle.
  const out = join(dir, "out");
  const b = await run("build-slice.mjs", [place, out, `--start=${gridIdAt([80,120])}`]);
  assert.equal(b.code, 0, b.output.slice(-3000));
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  const deck = todo.decks.decks.find((x) => x.key === "w61");
  assert.equal(deck.status, "measured", deck.text);
  const seaCells = new Set(todo.sea_area.sea);
  const mid = treeTiles(out, { T: 0, projection }).flatMap((t) => t.decks.flatMap((dk) => dk.triangles.flatMap((tri) => tri.points.map(([x, h, z]) => ({ x, y: -z, h })))))
    .filter((p) => Math.abs(p.x - (X0 + X1) / 2) < 10 && Math.abs(p.y - 120) < 6 && seaCells.has(gridIdAt([p.x, p.y])));
  assert.ok(mid.length > 0, "no deck drawn at the middle of the span");
  // The slab's top within 0.1 m of the survey's deck (its underside 1 m lower).
  const top = Math.max(...mid.map((p) => p.h));
  assert.ok(Math.abs(top - deckTop((X0 + X1) / 2)) < 0.1, `the deck drawn at ${top} m in the middle, the survey's ${deckTop((X0 + X1) / 2)} m`);
});

test("deriveDecks without inPlace is refused by name: where a deck is read is the build's own rule (place-cells.mjs), never a default", async () => {
  await assert.rejects(() => deriveDecks({ place: { id: "made-up" } }), /^Error: deriveDecks: no inPlace given: where a deck is in the place \(place-cells\.mjs placeGridCells deckInPlace, the build's own\)$/u);
  await assert.rejects(() => deriveDecks({ place: { id: "made-up" }, inPlace: true }), /deriveDecks: no inPlace given/u);
});
