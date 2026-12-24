// A building file's part that names a palette swatch (docs/BUILDINGS.md,
// Colours: `swatch`) is drawn in that swatch: its colour, roughness and
// metallic the palette's, and in the tiles, where the swatch has a texture
// set (pipeline/lib/swatch-library.mjs), the material swatch_<id> with no
// vertex colours; glass and frame swatches stay in the vertex-coloured
// materials glass, glass_clear and piece. A swatch with no texture set where one is due is refused
// loudly. Made-up buildings only (tests/fixtures/building-files.mjs).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { buildingMassing } from "../pipeline/lib/building-massing.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { T_LEVELS, tileBounds } from "../pipeline/lib/quad-grid.mjs";
import { readSwatchLibrary, tileMaterials } from "../pipeline/lib/swatch-library.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb } from "../pipeline/lib/tiles3d-write.mjs";
import { createTileWriter } from "../pipeline/steps/create-tile-writer.mjs";
import { temporaryDir } from "./helpers.mjs";
import { editGlb } from "./cesium/tileset-glb.mjs";
import { wheelNow, wheelOnly } from "./fixtures/building-files.mjs";
import { pieceTriangles, readTreeTile } from "./reader.mjs";

const GAME = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const MATERIALS = tileMaterials(GAME, PALETTE, readSwatchLibrary(PALETTE));
const swatchOf = (id) => PALETTE.swatches.find((s) => s.id === id);

// The wheel with its hub in brick.0 (textured), its cars in glass.1 (flat)
// and the rest in the solid's own surface: it names none, so massing.default
// (textured; docs/BUILDINGS.md, Colours).
const wheel = (hub = { swatch: "brick.0" }, cars = { swatch: "glass.1" }) => {
  const file = wheelOnly();
  file.volumes[0].parts = [{ id: "hub", ...hub, ranges: [[0, 12]] }, { id: "cars", ...cars, ranges: [[12, 72], [84, 72]] }];
  return file;
};
const read = (file) => readBuildingFile(file, "made-up.json");

test("a part's swatch: read as the palette's colour, roughness and metallic, the swatch kept", () => {
  const building = read(wheel());
  const [hub, cars] = building.volumes[0].parts;
  for (const [part, id] of [[hub, "brick.0"], [cars, "glass.1"]]) {
    const s = swatchOf(id);
    assert.deepEqual([part.swatch, part.colour, part.roughness, part.metallic], [id, s.colour, s.roughness, s.metallic]);
  }
});

test("refused, naming the file, the path and the part: a swatch the palette lacks, a swatch not a string (a colour, roughness or metallic: tests/building-colour.test.mjs)", () => {
  const refused = (file, pattern) => assert.throws(() => read(file), (error) => {
    assert.match(error.message, /^made-up\.json: volumes\[0\]\.parts\[0\]\.swatch: wheel\/hub: /u);
    assert.match(error.message, pattern);
    return true;
  });
  refused(wheel({ swatch: "brick.9" }), /"brick\.9" is not a swatch of pipeline\/kit\/palette\.json/u);
  refused(wheel({ swatch: 7 }), /7 is not a swatch of pipeline\/kit\/palette\.json/u);
  // A part naming no swatch: missing.
  assert.throws(() => read(wheel({})), /made-up\.json: volumes\[0\]\.parts\[0\]\.swatch: missing/u);
});

test("drawn: each triangle carries its part's swatch (the solid's own, massing.default, outside them); the near solid has one group per swatch, in the swatch's colour, roughness and metallic", () => {
  const building = read(wheel());
  const fit = fitCheck(building, wheelNow());
  const massing = buildingMassing(building, fit);
  assert.equal(massing.swatch.length, massing.triangles.length);
  assert.deepEqual([massing.swatch[0], massing.swatch[11], massing.swatch[12], massing.swatch[83], massing.swatch[84], massing.swatch.at(-1)], ["brick.0", "brick.0", "glass.1", "glass.1", "glass.1", "massing.default"]);
  const { near } = buildingFileSolids(wheel(), building, fit);
  const groups = near.groups.map((g) => [g.swatch, g.colour.map((c) => c.toString(16).padStart(2, "0")).join(""), g.roughness, g.metallic, g.triangles.length]);
  assert.deepEqual(groups.sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [
    ["brick.0", "c46a3a", 0.9, 0, 12],
    ["glass.1", swatchOf("glass.1").colour.slice(1), swatchOf("glass.1").roughness, swatchOf("glass.1").metallic, 144],
    ["massing.default", "ccc4b5", 0.92, 0, near.groups.find((g) => g.swatch === "massing.default").triangles.length],
  ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
});

// A made-up T0 tile, the place's origin at its middle (as building-tile-slivers.test.mjs).
const X0 = 2 ** 18 + 123_456;
const Y0 = 2 ** 17 + 45_678;
const B0 = tileBounds(T_LEVELS[0], X0, Y0);
const projection = createProjection({ lon: (B0.west + B0.east) / 2, lat: (B0.south + B0.north) / 2 });
const rectMm = [projection.toPlan([B0.west, 0])[0], projection.toPlan([0, B0.south])[1], projection.toPlan([B0.east, 0])[0], projection.toPlan([0, B0.north])[1]].map((v) => Math.round(v * 1000));
const stageOf = (solid) => tileStage({ palette: [], vertices: [], triangles: [], buildings: [], barriers: [], pieces: [solid], decks: [], objects: [] }, { level: 0, rect: rectMm, skirt_m: 0.5, name: "made-up" });

test("even coincident pieces with identical materials and colours keep their building keys through welding and a swatch edit", () => {
  const draw = (map_id, hub, cars) => {
    const file = wheel({ swatch: hub }, { swatch: cars });
    file.key.map_id = map_id;
    const building = read(file);
    return buildingFileSolids(file, building, fitCheck(building, { ...wheelNow(), map_id })).near;
  };
  const first = draw("w900600", "brick.0", "glass.1");
  const writer = createTileWriter({
    site: { out: temporaryDir(), place: {}, projection, lattice: { rect: () => rectMm }, keepOffOf: () => [1, 1, 1, 1] },
    plans: {}, observer: {},
  });
  const address = { L: T_LEVELS[0], x: X0, y: Y0 };
  const decode = (second) => {
    const mesh = { vertices: [], triangles: [], buildings: [], barriers: [], pieces: [first, second] };
    writer.writeTile(address, mesh, writer.ALL_LEVELS[0]);
    return readTreeTile(writer.worldTiles.at(-1).glb, { ...address, projection });
  };
  const before = decode(draw("w900601", "brick.0", "glass.1"));
  const second = draw("w900601", "brick.1", "glass.2");
  const after = decode(second);
  const points = (tris) => tris.map((t) => t.points).sort();
  const count = first.groups.reduce((n, group) => n + group.triangles.length, 0);
  for (const key of ["w900600", "w900601"]) assert.equal(pieceTriangles(before, key).length, count, key);
  assert.deepEqual(pieceTriangles(before, "w900600"), pieceTriangles(after, "w900600"));
  const edited = pieceTriangles(after, "w900601");
  assert.deepEqual(points(pieceTriangles(before, "w900601")), points(edited));
  assert.equal(edited.filter((t) => t.material === "swatch_brick.1").length, 12);
  const glass = second.groups.find((g) => g.swatch === "glass.2");
  assert.deepEqual(edited.filter((t) => t.material === "glass").map((t) => t.colour), Array(144).fill(glass.colour));
});

test("in the tiles: a textured swatch's triangles are the material swatch_<id> (the palette's roughness and metallic, no COLOR_0); tinted panes use glass", () => {
  const building = read(wheel());
  const { near } = buildingFileSolids(wheel(), building, fitCheck(building, wheelNow()));
  const stage = stageOf(near);
  const parts = stage.parts.map((p) => [p.feature, !!p.colors, p.roughness ?? null, p.metallic ?? null, p.indices.length / 3]);
  assert.deepEqual(parts.filter((p) => p[0] === "swatch_brick.0"), [["swatch_brick.0", false, 0.9, 0, 12]]);
  assert.deepEqual(parts.filter((p) => p[0] === "swatch_massing.default").map((p) => p.slice(0, 4)), [["swatch_massing.default", false, 0.92, 0]]);
  const glass = swatchOf("glass.1");
  assert.deepEqual(parts.filter((p) => !p[0].startsWith("swatch_")), [["glass", true, glass.roughness, glass.metallic, 144]], JSON.stringify(parts));
  const tile = readTile(tileGlb(stage, { L: T_LEVELS[0], x: X0, y: Y0, rectMm, projection, materials: MATERIALS }), { L: T_LEVELS[0], x: X0, y: Y0 });
  const prims = tile.meshes().flatMap((m) => m.primitives.map((p) => ({ kind: m.kind, ...p })));
  const brick = prims.filter((p) => p.material.name === "swatch_brick.0");
  assert.equal(brick.length, 1);
  assert.deepEqual([brick[0].kind, brick[0].material.roughness, brick[0].material.metallic, brick[0].colors], ["pieces", 0.9, 0, null]);
  assert.equal(brick[0].indices.length / 3, 12);
  assert.ok(tile.features.some((f) => f.material === "swatch_brick.0"));
});

test("tinted, clear and opaque parts stay distinct even with matching surface factors", () => {
  const file = wheel({ swatch: "glass.1" }, { swatch: "glass.6" });
  const building = read(file);
  const { near } = buildingFileSolids(file, building, fitCheck(building, wheelNow()));
  const frame = near.groups.find((g) => g.swatch === "massing.default");
  frame.swatch = "frame.0";
  for (const group of near.groups) group.roughness = 0.1;
  const stage = stageOf(near);
  const address = { L: T_LEVELS[0], x: X0, y: Y0 };
  const write = () => tileGlb(stage, { ...address, rectMm, projection, materials: MATERIALS });
  const readPrims = (bytes) => readTile(bytes, address).meshes().find((m) => m.kind === "pieces").primitives;
  const bytes = write();
  const prims = readPrims(bytes);
  assert.deepEqual(prims.map((p) => p.material.name).sort(), ["glass", "glass_clear", "piece"]);
  assert.ok(prims.every((p) => p.colors.length === p.p.length / 3 * 4));
  for (const [name, count] of [["glass", 12], ["glass_clear", 144]]) {
    assert.equal(prims.find((p) => p.material.name === name).indices.length, 3 * count);
    const missing = editGlb(bytes, (json) => {
      const primitive = json.meshes.flatMap((m) => m.primitives).find((p) => json.materials[p.material].name === name);
      delete primitive.attributes.COLOR_0;
    });
    assert.throws(() => readPrims(missing), new RegExp(`material ${name} has no COLOR_0`, "u"));
    const pane = stage.parts.find((p) => p.feature === name);
    pane.node = "decks";
    assert.throws(write, new RegExp(`material ${name}: only pieces can use glass`, "u"));
    pane.node = "pieces";
  }
});

// A palette swatch due a set that has none stops every build that loads the
// tiles' code (tile-meshes.mjs reads the library on load; the refusal:
// tests/swatch-library.test.mjs, "a missing set").
test("refused loudly: a pieces group in a swatch the palette lacks; a tile written with the game's table alone (no swatch materials)", () => {
  const building = read(wheel());
  const { near } = buildingFileSolids(wheel(), building, fitCheck(building, wheelNow()));
  const [brick] = near.groups.filter((g) => g.swatch === "brick.0");
  brick.swatch = "brick.9";
  assert.throws(() => stageOf(near), /tile made-up: a pieces group in swatch brick\.9, which is not a swatch of pipeline\/kit\/palette\.json/u);
  // The writer refuses a material its table lacks (a tile written with the game's table alone).
  brick.swatch = "brick.0";
  assert.throws(() => tileGlb(stageOf(near), { L: T_LEVELS[0], x: X0, y: Y0, rectMm, projection, materials: GAME }), /material "swatch_brick\.0" is not in assets\/materials\.json/u);
});

test("a light at the origin travels through the stage once, malformed tile lights are refused", () => {
  const raw = wheel();
  const building = read(raw);
  const { near } = buildingFileSolids(raw, building, fitCheck(building, wheelNow()));
  near.lights = [{ at: [0, 15, 0], rgb: [255, 230, 210], energy: 5, range_m: 8 }];
  const address = { L: T_LEVELS[0], x: X0, y: Y0 };
  const bytes = tileGlb(stageOf(near), { ...address, rectMm, projection, materials: MATERIALS });
  const { lights } = readTile(bytes, address).json.asset.extras;
  assert.equal(lights.length, 1);
  assert.deepEqual(lights[0].at.map((n) => +n.toFixed(6)), [0.5, 15, 0.5]);
  const bad = editGlb(bytes, (json) => { json.asset.extras.lights[0].range_m = -8; });
  assert.throws(() => readTile(bad, address), /lights\[0\].*range_m/);
});
