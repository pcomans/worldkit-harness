// [Check a build] Finds zigzags, steep inclines, sharp bends and floating feet on walls and fences.
//
// Jagged barrier tops in a finished build (lib/jagged-tops.mjs; docs/SHAPES.md,
// Barrier tops: how a top is found wrong). Reads the build's level-0 tiles
// with the build's own reader of the format (tests/reader.mjs readTreeTile),
// chains each barrier kind's boxes into lines, names each line by the map
// way it lies on (the place's map, as the build classifies it), measures
// its top over the tiles' own drawn ground, and prints every line over a
// bar with its numbers, cause and place. Informational: it exits 0 when it
// has measured, whatever it finds; it fails (exit 1) only when it cannot
// measure (no tile, no barrier line, a box it cannot read).
//
//   node pipeline/jagged-tops.mjs <build-dir> <place.json> [--json=<file>]
//
// --json writes every line's numbers and each failing line's profile, plus all zigzags.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readTreeTile } from "../tests/reader.mjs";
import { BARS, boxEnds, chainBoxes, groundSurface, jaggedTops, nameLines } from "./lib/jagged-tops.mjs";
import { BARRIER_CLASSES, classify } from "./lib/classify.mjs";
import { loadPlace } from "./lib/place.mjs";
import { createProjection } from "./lib/projection.mjs";
import { readOsmFeatures } from "./lib/osm.mjs";
import { gridX, tileAt } from "./lib/quad-grid.mjs";
import { barrierInclines, MIN_BANK_M, MIN_RISE_M, STEEP_DEG } from "./lib/barrier-inclines.mjs";
import { REACH_M, SWING_M, zigzags } from "./lib/zigzags.mjs";

const args = process.argv.slice(2);
const [out, placePath] = args.filter((a) => !a.startsWith("--"));
const json = args.find((a) => a.startsWith("--json="))?.slice(7);
if (!out || !placePath) throw new Error("usage: node pipeline/jagged-tops.mjs <build-dir> <place.json> [--json=<file>]");
const place = loadPlace(placePath);
const projection = createProjection(place.origin);
const round3 = (v) => Math.round(v * 1000) / 1000;

// The level-0 tiles' files.
const L = 18;
const files = [];
for (const root of ["w", "e"]) {
  const dir = join(out, "tiles", root, "t", String(L));
  if (!existsSync(dir)) continue;
  for (const ix of readdirSync(dir)) for (const file of readdirSync(join(dir, ix))) {
    if (!/^\d+\.glb$/u.test(file)) throw new Error(`${join(dir, ix, file)}: not a tile's file`);
    files.push({ x: gridX(root, L, Number(ix)), y: Number(file.slice(0, -4)), file: join(dir, ix, file) });
  }
}
if (files.length === 0) throw new Error(`${join(out, "tiles")}: no level-0 tile: nothing measured`);

// Each tile's drawn ground (lib groundSurface: "ground" only, not its
// skirts; water is no ground, so a line over it is NOT MEASURED) and its
// barrier boxes' ends, both through the build's reader of the format (its
// boxes by lib boxesOfTriangles, the one box reader; it refuses a triangle
// on no box, so an unreadable box stops this with exit 1).
const KINDS = ["ground", ...Object.keys(BARRIER_CLASSES).map((k) => `barriers_${k}`)];
const surfaces = new Map();
const boxes = [];
const started = performance.now();
for (const [k, { x, y, file }] of files.entries()) {
  const tile = readTreeTile(readFileSync(file), { L, x, y, projection, kinds: KINDS });
  surfaces.set(`${x}/${y}`, groundSurface(tile.triangles));
  for (const b of tile.barriers) {
    const corners = [...new Map(b.triangles.flatMap((t) => t.points).map((p) => [p.join(","), p])).values()];
    boxes.push({ barrier_class: b.barrier_class, ends: boxEnds(corners) });
  }
  if ((k + 1) % 200 === 0) console.error(`read ${k + 1} of ${files.length} tiles (${Math.round((performance.now() - started) / 1000)} s)`);
}

// The drawn ground at a plan point: the tile holding it, its triangle there.
const groundAt = (e, n) => {
  const [lon, lat] = projection.toLonLat([e, n]);
  const { x, y } = tileAt(L, lon, lat);
  return surfaces.get(`${x}/${y}`)?.(e, n) ?? null;
};

// The map's barrier ways, named as the build names them.
const ways = [];
for (const feature of readOsmFeatures(place.osm, projection, place.road_surveys)) {
  const c = feature.line ? classify(feature) : null;
  if (c?.kind === "barrier") ways.push({ key: feature.source_key, barrier_class: c.barrier_class, line: feature.line, height_m: c.height_m, height_rule: c.height_rule });
}
const lines = nameLines(chainBoxes(boxes), ways);
const result = jaggedTops(lines, groundAt);
const wayOf = new Map(ways.map((w) => [w.key, w]));

const lonLat = (at) => projection.toLonLat(at).map((v) => Math.round(v * 1e6) / 1e6);
const where = (at) => `world ${round3(at[0])}, ${round3(-at[1])} (${lonLat(at).reverse().join(", ")})`;
const causes = {};
for (const l of result.failing) causes[l.cause] = (causes[l.cause] ?? 0) + 1;
console.log(`jagged tops: ${files.length} level-0 tiles, ${boxes.length} barrier boxes in ${lines.length} drawn lines (${lines.filter((l) => !l.key).length} on no map way); ${result.failing.length} of ${result.measured} measured lines over a bar (${result.short} lines under 1 m not judged) (bend over ${BARS.bend_m} m, float over ${BARS.float_m} m), by cause ${JSON.stringify(causes)}; ${result.unmeasured.length} NOT MEASURED (no drawn ground under part of it)`);
for (const l of result.failing) {
  const w = wayOf.get(l.key);
  console.log(`  ${l.key ?? "(no map way)"} ${l.barrier_class}${w ? ` ${w.height_m} m ${w.height_rule}` : ""}, ${l.length_m} m drawn: ${l.cause}; bend ${l.bend_m} m, float ${l.float_m} m, step across ${l.step_m} m [${l.why.join(", ")}] at ${where(l.at)}`);
}
for (const l of result.unmeasured) console.log(`  NOT MEASURED: ${l.key ?? "(no map way)"} ${l.barrier_class}: ${l.why}, from ${where(l.at)}`);
// Check the top even where the ground comparison could not run.
const turns = lines.flatMap((line, index) => zigzags(line.points).map(({ kind, swing_m, profile }) => {
  const w = wayOf.get(line.key);
  return { line: index, key: line.key, barrier_class: line.barrier_class, height_m: w?.height_m ?? null,
    kind, swing_m: round3(swing_m), lon_lat: lonLat(profile[1]),
    profile: profile.map(([e, n, top]) => {
      const ground = groundAt(e, n);
      return [round3(e), round3(n), round3(top), ground == null ? null : round3(ground)];
    }) };
})).sort((a, b) => b.swing_m - a.swing_m);
console.log(`zigzags: ${turns.length} turns on ${new Set(turns.map((t) => t.line)).size} of ${lines.length} lines (at least ${SWING_M} m each side within ${REACH_M} m)`);
for (const t of turns) console.log(`  ${t.key ?? "(no map way)"} ${t.barrier_class} ${t.kind} ${t.swing_m} m at ${where(t.profile[1].slice(0, 2))}`);
// Inclines need no reversal. Keep steep banks separate from steep tops.
const slopes = lines.map(({ points, key, barrier_class }, line) => {
  const width = BARRIER_CLASSES[barrier_class].thickness_m;
  const result = barrierInclines(points, width, groundAt);
  for (const run of [...result.climbs, ...result.banks]) run.lon_lat = lonLat(run.at);
  return { line, key, barrier_class, ...result };
});
const inclines = { steep_deg: STEEP_DEG, min_rise_m: MIN_RISE_M, min_bank_m: MIN_BANK_M, lines: slopes };
console.log(`inclines: ${slopes.length} lines, ${slopes.filter((l) => l.climbs.length).length} with steep tops, ${slopes.filter((l) => l.banks.length).length} on steep banks, ${slopes.filter((l) => l.missing_m).length} with incomplete bank readings`);
for (const l of slopes) {
  const label = `${l.key ?? "(no map way)"} ${l.barrier_class} line ${l.line}`;
  for (const c of l.climbs) console.log(`  ${label} steep top: ${c.rise_m} m over ${c.length_m} m, max ${c.angle_deg}° at ${where(c.at)}`);
  for (const b of l.banks) console.log(`  ${label} steep bank: ${b.length_m} m, min uphill exposure ${b.exposed_m} m, max ${b.angle_deg}° at ${where(b.at)}`);
  if (l.missing_m) console.log(`  ${label} bank NOT MEASURED over ${l.missing_m} m (ground missing at a face)`);
}
if (json) {
  writeFileSync(json, `${JSON.stringify({ format: "world-harness/jagged-tops", version: 2, build: out, inclines, zigzags: { reach_m: REACH_M, swing_m: SWING_M, checked: lines.length, turns }, bars: BARS, tiles: files.length, boxes: boxes.length, measured: result.measured, short: result.short,
    failing: result.failing.map(({ excess, ...l }) => ({ ...l, lon_lat: lonLat(l.at) })), unmeasured: result.unmeasured, lines: result.lines.map(({ excess, ...l }) => l) })}\n`);
  console.log(`written: ${json}`);
}
