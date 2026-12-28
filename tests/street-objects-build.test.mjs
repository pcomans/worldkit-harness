// Street objects end to end (docs/CHUNK_FORMAT.md, Street objects; build-slice.mjs): the made-up
// place of tests/fixtures/objects-place.mjs built, graded, twice. Every
// mapped lamp, bench and hydrant drawn in the T0 tile of the quarter
// holding its anchor (the lamps in its T1 tile too), at the mapped
// position (a hydrant at its curb) on the drawn ground, with its kind, variant, heading and
// evidence flags; every refused one listed with its reason and map id; a
// known kind without a model listed; an unknown point nowhere; no object
// in a T2 to T4 tile; the library written; the same bytes from both builds.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readStructures } from "../pipeline/lib/structure-models.mjs";
import { objectLibrary } from "../pipeline/lib/object-models.mjs";
import { OBJECT_KINDS } from "../pipeline/lib/object-kinds.mjs";
import { readTreeModels } from "../pipeline/lib/tree-models.mjs";
import { EAST_CELL, OBJECTS, SURVEY, WATER_LEVEL_M, WAYS, WEST_CELL, writeObjectsPlace } from "./fixtures/objects-place.mjs";
import { lookSet } from "./fixtures/look-set.mjs";
import { ORIGIN } from "./fixtures/objects-place.mjs";
import { EAST_CELL as WORLD_EAST_CELL, PROJECTION, writeWorldPlace } from "./fixtures/world-place.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";
import { cellOf, parseTileId, tileId } from "../pipeline/lib/quad-grid.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const build = (place, out) => new Promise((done) => {
  execFile(process.execPath, [BUILD, place, out, `--start=${EAST_CELL}`, "--grade"], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every T0 tile of a build's world tree (tests/reader.mjs). The build's data (todo.json objects) says where each object stands.
const tilesOf = (out) => treeTiles(out, { projection: createProjection(ORIGIN) });
// The objects a tile's file holds (docs/TILES3D_FORMAT.md, Street objects), by kind, variant and height.
const objectsIn = (out, id) => {
  const glb = readFileSync(join(out, "tiles", "w", "t", `${id}.glb`));
  return (JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))).asset.extras.objects ?? []).map((o) => [OBJECT_KINDS[o.kind].kind, o.at[1]]);
};
// The T2 cell (no "+") a drawn object's record stands in.
const cellOfRecord = (record) => {
  const [lon, lat] = createProjection(ORIGIN).toLonLat([record.position[0], -record.position[2]]);
  return cellOf(lat, lon).replace("+", "");
};
// The ground's height at plan (x east, n north) in a tile: its land triangle holding it, interpolated.
function groundAt(tile, [x, n]) {
  for (const t of tile.triangles) {
    if (t.skirt || t.key === "sea:outside") continue;
    const [a, b, c] = t.points.map((p) => [p[0], -p[2], p[1]]);
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    // A triangle the 16-bit plan positions make degenerate (no area) holds no point.
    if (Math.abs(d) < 1e-12) continue;
    const u = ((b[0] - x) * (c[1] - n) - (b[1] - n) * (c[0] - x)) / d;
    const v = ((c[0] - x) * (a[1] - n) - (c[1] - n) * (a[0] - x)) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    return u * a[2] + v * b[2] + (1 - u - v) * c[2];
  }
  return null;
}
const near = (a, b, tol, why) => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);

test("street objects end to end: drawn where mapped on the drawn ground, listed with reasons, in the right tiles only, the library written, the same bytes twice", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const place = writeObjectsPlace(dir);
  const [out, again] = [join(dir, "out"), join(dir, "again")];
  const first = await build(place, out);
  assert.equal(first.code, 0, first.output);
  const todo = readJson(join(out, "todo.json"));
  const tiles = tilesOf(out);

  // The build's data: drawn and listed, each by map id, with its reason; the unknown point nowhere.
  const drawn = new Map(todo.objects.map((o) => [o.id, o]));
  const listed = new Map(todo.objects_listed.map((o) => [o.id, o]));
  for (const o of OBJECTS) {
    const id = `n${o.id}`;
    if (o.drawn) assert.ok(drawn.has(id), `${id} drawn`);
    else if (o.listed) assert.equal(listed.get(id)?.reason, o.listed, id);
    else assert.ok(!drawn.has(id) && !listed.has(id), `${id} is in no list`);
  }
  assert.equal(drawn.size, OBJECTS.filter((o) => o.drawn).length);
  assert.equal(listed.size, OBJECTS.filter((o) => o.listed).length);
  assert.deepEqual(todo.objects_by_kind.information_board, { drawn: 0, listed: { no_model: 1 } });
  assert.equal(todo.objects_by_kind.street_lamp.drawn, OBJECTS.filter((o) => o.drawn?.kind === 0).length);
  assert.match(first.output, new RegExp(`street objects \\(todo\\.json objects, objects_listed, objects_by_kind\\): ${drawn.size} drawn`, "u"));

  for (const o of OBJECTS.filter((x) => x.drawn)) {
    const id = `n${o.id}`;
    const record = drawn.get(id);
    // Where the map puts it (its node as the map file holds it: within a centimetre of the fixture's plan point), a hydrant at its curb.
    const [east, north] = o.stands ?? o.at;
    near(record.position[0], east, 0.01, `${id} x`);
    near(record.position[2], -north, 0.01, `${id} z`);
    const [x, , z] = record.position;
    const plan = [x, -z];
    // In its quarter's T0 tile, on that tile's own ground (the drawn, graded ground) to the tiles'
    // 16-bit heights (a few tenths of a millimetre a step here: 1 mm).
    const holding = tiles.filter((t) => groundAt(t, plan) !== null);
    assert.ok(holding.some((t) => t.id === record.quarter), `${id}: its quarter ${record.quarter} is no T0 tile holding it (${holding.map((t) => t.id).join(", ")})`);
    if (o.cell) assert.equal(cellOfRecord(record), o.cell.replace("+", ""), `${id}: not in ${o.cell}`);
    near(record.position[1], groundAt(tiles.find((t) => t.id === record.quarter), plan), 1e-3, `${id}: its height on the drawn ground`);
    // A pit under the water level that no water reaches is ground (lib/open-sea.mjs).
    if (o.pit) assert.ok(record.position[1] < WATER_LEVEL_M, `${id}: at ${record.position[1]}, not in the pit`);
  }
  // Each tile's file holds its objects and no others: the lamps at T1 too, on that tile's own ground.
  for (const id of new Set(todo.objects.map((o) => o.quarter))) {
    const here = todo.objects.filter((o) => o.quarter === id).map((o) => [o.kind, o.position[1]]);
    assert.deepEqual(objectsIn(out, id).sort(), here.sort(), id);
  }
  const over = Map.groupBy(todo.objects.filter((o) => o.kind === "street_lamp"), (o) => {
    const { x, y } = parseTileId(o.quarter);
    return tileId(17, x >> 1, y >> 1);
  });
  for (const [id, lamps] of over) {
    const held = objectsIn(out, id);
    assert.deepEqual(held.map(([kind]) => kind), lamps.map((o) => o.kind), id);
    for (const [, height] of held) assert.ok(lamps.some((o) => Math.abs(o.position[1] - height) < 0.5), `${id}: a lamp at ${height} m`);
  }
  // The bench pair either side of the cell edge: one each side.
  assert.deepEqual([cellOfRecord(drawn.get("n113")), cellOfRecord(drawn.get("n114"))], [WEST_CELL, EAST_CELL].map((c) => c.replace("+", "")));
  // The bench on the sloped verge of the graded street: on the graded ground, not the survey (grading moved it there).
  const verge = drawn.get("n118");
  const survey = SURVEY(verge.position[0], -verge.position[2]);
  assert.ok(Math.abs(verge.position[1] - survey) > 0.01, `n118 stands at ${verge.position[1]}, the survey's ${survey}: grading moved nothing there, so the test proves nothing`);
  // Evidence: the guessed form and headings recorded; the direction measured.
  assert.deepEqual(drawn.get("n102").evidence, { position: "measured", height: "the drawn ground", heading: "measured", form: "tag" });
  assert.deepEqual([drawn.get("n107").evidence.form, drawn.get("n117").evidence.form, drawn.get("n116").variant], ["guess", "palette", "ochre"]);

  // The library: written once beside the tiles, the one the generators and
  // the game's tree models make.
  const treeModels = readTreeModels(OBJECT_KINDS.find((k) => k.kind === "tree").variants.map((v) => v.name)).byVariant;
  assert.equal(readFileSync(join(out, "tiles", "library.json"), "utf8"), `${JSON.stringify(objectLibrary(treeModels, readStructures()))}\n`);

  // The same input, the same bytes.
  const second = await build(place, again);
  assert.equal(second.code, 0, second.output);
  const files = (o) => readdirSync(join(o, "tiles"), { recursive: true }).filter((f) => f.endsWith(".glb") || f.endsWith(".json") || f.endsWith(".subtree")).sort();
  assert.deepEqual(files(again), files(out));
  for (const f of files(out)) assert.ok(readFileSync(join(out, "tiles", f)).equals(readFileSync(join(again, "tiles", f))), f);
  assert.equal(readFileSync(join(again, "tiles", "library.json"), "utf8"), readFileSync(join(out, "tiles", "library.json"), "utf8"));
  assert.deepEqual(readJson(join(again, "todo.json")).objects, todo.objects);
});

// A building drawn from a look (docs/LOOKS.md) or a building file is a
// drawn building to the street objects: a bench mapped inside one is
// listed inside_building, naming it, never drawn through its walls.
// Made-up place: tests/fixtures/world-place.mjs with its looks set (w300's
// look) and its building file (w200), two benches added to its map.
test("street objects avoid buildings drawn from a look and from a building file", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "place"), { buildingFile: "drawn", looks: "set", lookFiles: lookSet() });
  const projection = PROJECTION;
  const benches = [[900001, [75, 73], "w300"], [900002, [80, 115], "w200"]];
  const osmPath = join(dir, "place", "place.osm");
  const nodes = benches.map(([id, p]) => {
    const [lon, lat] = projection.toLonLat(p).map((v) => Number(v.toFixed(8)));
    return `  <node id="${id}" lat="${lat}" lon="${lon}">\n    <tag k="amenity" v="bench"/>\n  </node>`;
  });
  const osm = readFileSync(osmPath, "utf8");
  assert.ok(osm.includes("<way "), "the made-up map has ways to put the benches before");
  writeFileSync(osmPath, osm.replace(/(\n  <way )/u, `\n${nodes.join("\n")}$1`));
  const out = join(dir, "out");
  const built = await new Promise((done) => {
    execFile(process.execPath, [BUILD, place, out, `--start=${WORLD_EAST_CELL}`, "--grade"], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
  });
  assert.equal(built.code, 0, built.output.slice(-4000));
  const todo = readJson(join(out, "todo.json"));
  assert.ok(todo.fidelity.configured.includes("w300"), `w300 drawn from its look: ${JSON.stringify(todo.fidelity)}`);
  assert.ok(todo.fidelity.unique_hero.includes("w200"), `w200 drawn from its building file: ${JSON.stringify(todo.fidelity)}`);
  for (const [id, , building] of benches) {
    const listed = todo.objects_listed.find((o) => o.id === `n${id}`);
    assert.ok(listed, `n${id}: not listed (drawn: ${todo.objects.some((o) => o.id === `n${id}`)})`);
    assert.equal(listed.reason, "inside_building", JSON.stringify(listed));
    assert.match(listed.why, new RegExp(`the building ${building}\\b`, "u"), JSON.stringify(listed));
    assert.ok(!todo.objects.some((o) => o.id === `n${id}`), `n${id} drawn`);
  }
});

test("a reviewed garage is drawn once without an automatic facade", async () => {
  const dir = temporaryDir(), out = join(dir, "out");
  const { name, config } = readStructures().find((v) => v.config.family === "garage");
  const { width, depth, levels } = config;
  const points = [[5,12],[5+width,12],[5+width,12+depth],[5,12+depth],[5,12]];
  const garage = { id: 10, points, tags: { building: "parking", parking: "multi-storey", "building:levels": String(levels) } };
  const place = writeObjectsPlace(dir, { ways: [WAYS.find((w) => w.id === 1), garage] });
  const structures = [{ id: "w10", variant: name, heading_deg: 0, evidence: "Survey of the test garage" }];
  writeFileSync(place, JSON.stringify({ ...readJson(place), structures }));
  const built = await build(place, out);
  assert.equal(built.code, 0, built.output.slice(-1800));
  const { objects, inferred_looks } = readJson(join(out, "todo.json"));
  assert.deepEqual(objects.filter((o) => o.id === "w10").map((o) => o.variant), [name]);
  assert.deepEqual(inferred_looks, { drawn: [], refused: [] });
});
