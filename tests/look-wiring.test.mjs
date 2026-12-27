// Looks in the build (docs/LOOKS.md, wiring step W1): a look.json in a
// building's folder of the world tree is an input; the build runs the look
// generator with its own shapes (the map's ring as it reads it, the members
// it hosts with their spans, its streets and its neighbours' drawn
// outlines) and draws the result through the building-file path. Made-up
// ids, coordinates and looks only (tests/fixtures/world-place.mjs, looks).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { contentUri } from "../pipeline/lib/quad-grid.mjs";
import { scanTree } from "../pipeline/lib/world-tree.mjs";
import { lookOf, lookSet, memberPart } from "./fixtures/look-set.mjs";
import { EAST_CELL, LOOK_RINGS, PROJECTION, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { pieceTriangles, treeTiles } from "./reader.mjs";

const run = (args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every tile of a build's world tree per tile level (T0 to T4; tests/reader.mjs), with its file's size.
const tilesOf = (out) => [0, 1, 2, 3, 4].map((T) => treeTiles(out, { T, projection: PROJECTION }).map((t) => ({ ...t, bytes: statSync(join(out, "tiles", contentUri(t.L, t.x, t.y))).size })));
// A building's box in world x (east), z (south), with the cornice's 0.6 m round it.
const boxOf = (ring) => {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return [Math.min(...xs) - 0.7, Math.max(...xs) + 0.7, -Math.max(...ys) - 0.7, -Math.min(...ys) + 0.7];
};
const inBox = ([x0, x1, z0, z1]) => ([x, , z]) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
const hex = (c) => `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`;

test("the world tree: a building's folder holds a look.json or a building.json, never both, and names which", () => {
  const root = join(temporaryDir(), "world");
  const folder = (key) => {
    const d = join(squareDir(root, EAST_CELL), "buildings", key);
    mkdirSync(d, { recursive: true });
    return d;
  };
  writeFileSync(join(folder("w300"), "look.json"), "{}\n");
  writeFileSync(join(folder("w200"), "building.json"), "{}\n");
  const both = folder("w310");
  writeFileSync(join(both, "look.json"), "{}\n");
  writeFileSync(join(both, "building.json"), "{}\n");
  folder("w320");
  const scan = scanTree(root);
  assert.deepEqual(scan.buildings.map((b) => [b.key, b.input]), [["w200", "building.json"], ["w300", "look.json"]]);
  assert.ok(scan.problems.some((p) => /16\/54614\/47331\/buildings\/w310: holds building\.json and look\.json: one input a building/u.test(p)), scan.problems.join("\n"));
  assert.ok(scan.problems.some((p) => /16\/54614\/47331\/buildings\/w320: no building\.json, look\.json or member\.json/u.test(p)), scan.problems.join("\n"));
});

test("end to end: looks dressed with the build's own shapes, drawn as building files; a hero and massing as before; fidelity and the looks' reports listed; two builds the same bytes; without looks an empty looks list and the fidelity record", { timeout: 1_200_000 }, async () => {
  const dir = temporaryDir();
  const set = writeWorldPlace(join(dir, "set"), { buildingFile: "drawn", looks: "set", lookFiles: lookSet() });
  const plain = writeWorldPlace(join(dir, "plain"), { buildingFile: "drawn", looks: "set", lookFiles: {} });
  const outs = { a: join(dir, "set", "out"), again: join(dir, "set", "again"), plain: join(dir, "plain", "out") };
  for (const [name, place] of [["a", set.place], ["again", set.place], ["plain", plain.place]]) {
    const built = await run([place, outs[name], "--grade", `--start=${EAST_CELL}`]);
    assert.equal(built.code, 0, `${name}: ${built.output.slice(-4000)}`);
  }
  const todo = readJson(join(outs.a, "todo.json"));
  // Fidelity: massing, inferred, configured, family hero, unique hero (the glossary's words); w210, a shed, the one building drawn as massing.
  assert.deepEqual(todo.inferred_looks, { drawn: [], refused: [] });
  assert.deepEqual(todo.fidelity.configured, ["w300", "w310", "w320", "w330", "w370", "w380"]);
  assert.deepEqual(todo.fidelity.family_hero, []);
  assert.deepEqual(todo.fidelity.unique_hero, ["w200"]);
  assert.deepEqual(todo.fidelity.counts, { inferred: 0, configured: 6, family_hero: 0, unique_hero: 1, massing: 1 });
  const looks = new Map(todo.looks.map((l) => [l.key, l]));
  for (const key of ["w300", "w310", "w320", "w330", "w370", "w380"]) {
    const l = looks.get(key);
    assert.deepEqual(l.written, { model: "made-up-model", date: "2026-01-20", catalogue: "1.6", run_record: lookSet()[key].written.run_record }, key);
    // Near only: its far form is its record's boxes (no far triangles of the look's own), in its far colours, one per band.
    assert.ok(l.triangles.near > 0 && !("far" in l.triangles), key);
    assert.ok(l.colours.far.length > 0 && l.colours.far.every((c) => /^#[0-9a-f]{6}$/u.test(c)), `${key}: ${JSON.stringify(l.colours)}`);
    assert.ok(Array.isArray(l.honoured) && Array.isArray(l.not_drawn) && Array.isArray(l.listed), key);
  }
  // w310 in its two pieces, the tower on the podium; w320's parts refused by the build: one piece with the outline's look, listed.
  assert.deepEqual(looks.get("w310").pieces.map((p) => [p.part, p.covers, p.z]), [["podium", "w311", [0, 9]], ["tower", "w312", [9, 30]]]);
  assert.deepEqual(looks.get("w310").fit.members, ["w311", "w312"], "w310's members: its own parts only");
  // A second looked building in parts: each building's members its own.
  assert.deepEqual(looks.get("w370").pieces.map((p) => [p.part, p.covers, p.z]), [["podium", "w371", [0, 6]], ["tower", "w372", [6, 20]]]);
  assert.deepEqual(looks.get("w370").fit.members, ["w371", "w372"], "w370's members: its own parts only");
  // Faces: a street face names the streets that make it; a footway makes none; a wall hard against a neighbour is a party wall, plain up to the neighbour's tallest drawn height (w310's tower, 30 m).
  const face = (key, edge) => looks.get(key).faces.find((f) => f.edge === edge);
  assert.deepEqual([face("w300", "e0").kind, face("w300", "e0").streets], ["street", ["w1"]], "w300's e0 faces Test Street");
  assert.deepEqual([face("w330", "e0").kind, face("w330", "e0").streets], ["street", ["w1"]], "w330's e0 faces Test Street");
  assert.equal(face("w330", "e2").kind, "side", "w330's e2: the footway w335 beside it makes no street face");
  assert.equal(face("w330", "e3").kind, "party", "w330's e3 against w310");
  assert.equal(face("w330", "e3").openings, 0, "no window on w330's party wall, which w310's tower (30 m) rises past w330's top (15 m)");
  // Against a hero: its top is its file's highest solid (the tower, 58 m), not its box (10 m).
  assert.equal(face("w380", "e0").kind, "party", "w380's e0 against the hero w200");
  assert.equal(face("w380", "e0").openings, 0, "no window on w380's party wall, which the hero's tower (58 m) rises past w380's top (15 m), though its box is 10 m");
  assert.equal(looks.get("w320").pieces, undefined);
  assert.ok(looks.get("w320").listed.some((l) => l.what === "parts" && /the build refuses its parts/u.test(l.reason) && /one piece with the outline's look/u.test(l.reason)), JSON.stringify(looks.get("w320").listed));
  // The hero keeps its building file's entry; a look's building is no building_files entry of its own (its look is).
  assert.deepEqual(todo.building_files.map((f) => f.key), ["w200"]);

  const levels = tilesOf(outs.a);
  // T0: w300's solids in exactly one tile, their groups the look's swatches' colours, roughness and metallic.
  const holding = levels[0].filter((t) => pieceTriangles(t, "w300").length);
  assert.equal(holding.length, 1, "w300's solid in one T0 tile");
  // Two swatches may share a colour (a light frame and a pale stone): a triangle matches one of its colour's swatches.
  const swatches = Map.groupBy(PALETTE.swatches, (s) => s.colour);
  // A textured swatch's triangles are its material swatch_<id>, with no vertex colour (docs/LOOKS.md, Textures): their colour is the swatch's.
  const swatchColour = (t) => {
    const id = /^swatch_(.+)$/u.exec(t.material)?.[1];
    if (id === undefined) return hex(t.colour);
    assert.equal(t.colour, null, `${t.material}: no vertex colour`);
    return PALETTE.swatches.find((s) => s.id === id).colour;
  };
  const near = pieceTriangles(holding[0], "w300");
  assert.ok(near.some((t) => t.material.startsWith("swatch_")) && near.some((t) => t.material === "piece"), `w300 drawn textured and flat (glass, frames): ${[...new Set(near.map((t) => t.material))]}`);
  const groups = [...new Map(near.map((g) => [`${swatchColour(g)} ${g.roughness} ${g.metallic}`, { colour: swatchColour(g), roughness: g.roughness, metallic: g.metallic }])).values()];
  const redBrick = PALETTE.swatches.find((s) => s.id === PALETTE.wall.brick.red_brick).colour;
  assert.ok(groups.some((g) => g.colour === redBrick), `the look's red brick drawn: ${groups.map((g) => g.colour)}`);
  for (const g of groups) {
    const of = swatches.get(g.colour);
    assert.ok(of, `${g.colour}: a near triangle in no swatch's colour`);
    // The tile's material carries the swatch's own roughness and metallic.
    assert.ok(of.some((s) => g.roughness === s.roughness && g.metallic === s.metallic), `${g.colour}: roughness ${g.roughness}, metallic ${g.metallic} are no swatch's of that colour (${of.map((s) => `${s.id} ${s.roughness}/${s.metallic}`).join(", ")})`);
  }
  // No box record of a looked building at T0; w210 still a box (massing).
  for (const key of ["w300", "w310", "w320", "w330", "w370", "w380"]) assert.ok(!levels[0].some((t) => t.buildings.some((b) => b.rings[0].every(([x, z]) => inBox(boxOf(LOOK_RINGS[key]))([x, 0, z])))), `${key}: no box record`);
  const w210 = levels[0].flatMap((t) => t.buildings).filter((b) => b.rings[0].every(([x, z]) => x > 139.9 && x < 152.1 && z > -112.1 && z < -99.9));
  assert.equal(w210.length, 1, "w210 is massing");
  // T1 to T4 (PHP-222 branch 1, docs/LOOKS.md, From afar): a looked
  // building is the plain build's boxes for it (the same plans, bases and
  // tops: its record's bands), every triangle in the vertex-coloured piece
  // material in one of its far colours (todo.json looks colours.far); no
  // piece of the look's own stands there any more.
  const plainLevels = tilesOf(outs.plain);
  const shape = (b) => JSON.stringify([b.plan.map((p) => p.join(",")).sort(), b.base_m, b.top_m]);
  for (const key of ["w300", "w310", "w320", "w330", "w370", "w380"]) {
    const inIt = inBox(boxOf(LOOK_RINGS[key]));
    const mine = (lv) => lv.flatMap((t) => t.buildings).filter((b) => b.rings[0].every(([x, z]) => inIt([x, 0, z])));
    let drawn = 0;
    for (const T of [1, 2, 3, 4]) {
      const [got, plain] = [mine(levels[T]), mine(plainLevels[T])];
      assert.deepEqual(got.map(shape).sort(), plain.map(shape).sort(), `${key} at T${T}: the plain build's boxes`);
      drawn += got.length;
      for (const b of got) {
        for (const tri of b.triangles) {
          assert.equal(tri.material, "piece", `${key} at T${T}: a box triangle in ${tri.material}`);
          assert.ok(tri.colour && looks.get(key).colours.far.includes(hex(tri.colour)), `${key} at T${T}: a box triangle in ${tri.colour && hex(tri.colour)}, not one of its far colours ${looks.get(key).colours.far}`);
        }
      }
      assert.ok(!levels[T].some((t) => pieceTriangles(t, key).length), `${key} at T${T}: a piece of its look's far form`);
    }
    assert.ok(drawn > 0, `${key}: no box at T1 to T4`);
  }
  // w310 in parts (podium and tower): a colour per band, the tower's not the podium's.
  assert.equal(new Set(looks.get("w310").colours.far).size, 2, `w310's far colours ${looks.get("w310").colours.far}`);
  // Two builds of one place: the same bytes.
  const files = (root) => readdirSync(root, { recursive: true }).filter((f) => /^tiles\//u.test(f) || ["world.json", "todo.json"].includes(f)).sort();
  assert.deepEqual(files(outs.again), files(outs.a));
  for (const f of files(outs.a)) if (statSync(join(outs.a, f)).isFile()) assert.ok(readFileSync(join(outs.a, f)).equals(readFileSync(join(outs.again, f))), `${f} differs between two builds`);
  // What the looks grow the tiles by, against the same place without looks (measured, printed for the record).
  const size = (lv) => lv.reduce((n, t) => n + t.bytes, 0);
  console.log(`tile bytes with looks / without: ${levels.map((lv, k) => `T${k} ${size(lv)} / ${size(plainLevels[k])}`).join("; ")}`);
  // Without looks: an empty looks list and the fidelity record all the same (always written: a field that appears only sometimes reads as "not measured").
  const plainTodo = readJson(join(outs.plain, "todo.json"));
  assert.deepEqual(plainTodo.looks, []);
  assert.deepEqual([plainTodo.fidelity.configured, plainTodo.fidelity.unique_hero, plainTodo.fidelity.counts], [[], ["w200"], { inferred: 3, configured: 0, family_hero: 0, unique_hero: 1, massing: 4 }]);
  // Nobody to borrow from: plain fronts, the buildings in parts (w310, w320, w370) and the shed left as boxes.
  assert.deepEqual(plainTodo.inferred_looks.drawn.map((l) => [l.key, l.from]), ["w300", "w330", "w380"].map((key) => [key, null]));
  for (const l of plainTodo.inferred_looks.drawn) assert.ok(l.triangles > 100, `${l.key}: ${l.triangles} triangles`);
  assert.deepEqual(plainTodo.inferred_looks.refused, []);
});

test("a refused look stops the build, listing every refusal: a version-1 look, a placeholder model, a part for a member the build does not host there", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const files = lookSet();
  files.w330.parts.push(memberPart("ghost", "w312"));
  files.w300.version = 1;
  files.w310.written.model = "sonnet via a subagent (to be set)";
  delete files.w320;
  const { place } = writeWorldPlace(join(dir, "refused"), { buildingFile: "drawn", looks: "refused", lookFiles: files });
  const built = await run([place, join(dir, "refused", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  assert.match(built.output, /16\/54614\/47331\/buildings\/w300\/look\.json: version: 1 is retired \(pre-alpha\)/u);
  assert.match(built.output, /16\/54614\/47331\/buildings\/w310\/look\.json: written\.model: "sonnet via a subagent \(to be set\)" is not a model id/u);
  assert.match(built.output, /w330 \(16\/54614\/47331\/buildings\/w330\): the look's part ghost covers w312, which the build does not host in w330/u);
});

test("looks the generator refuses (NOT YET BUILT) stop the build after the field, all listed: a roof part, a roof, a raised base", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "gen"), { buildingFile: "drawn", looks: "refuse-gen", lookFiles: { w340: lookOf("w340"), w350: lookOf("w350"), w360: lookOf("w360") } });
  const built = await run([place, join(dir, "gen", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  assert.match(built.output, /the looks \(docs\/LOOKS\.md\): the build refuses 3;/u);
  assert.match(built.output, /w340: its roof part w341 \(building:part=roof\): .*NOT YET BUILT/u);
  assert.match(built.output, /w350: a roof \(building=roof\): .*NOT YET BUILT/u);
  assert.match(built.output, /w360: on a raised base \(rule c\): .*NOT YET BUILT/u);
});

test("a folder holding both a look.json and a building.json stops the build, naming the folder", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "both"), { buildingFile: "drawn", looks: "both", lookFiles: { w300: lookSet().w300 } });
  const built = await run([place, join(dir, "both", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  assert.match(built.output, /16\/54614\/47331\/buildings\/w300: holds building\.json and look\.json: one input a building/u);
});

test("a look above two passages preserves every lower wall, portal and ceiling, and the distant shells", { timeout: 600000 }, async () => {
  const { fitRecord } = await import("../pipeline/lib/look-facade.mjs");
  const { look } = await import("./fixtures/look-outlines.mjs");
  const dir = temporaryDir();
  const ring = [[60, 100], [80, 100], [80, 130], [60, 130]];
  const inside = inBox(boxOf(ring));
  const read = async (name, lookFiles) => {
    const { place } = writeWorldPlace(join(dir, name), { passages: true, looks: "set", lookFiles });
    const out = join(dir, name, "out");
    const built = await run([place, out, "--grade", `--start=${EAST_CELL}`]);
    // The fixture also contains a deliberately conflicting overhead deck.
    assert.ok(built.output.includes("opened in w100"), built.output.slice(-2000));
    return tilesOf(out);
  };
  const dressed = await read("look", { w100: look({ mapId: "w100", fit: fitRecord(ring) }) });
  const plain = await read("plain", {});
  const boxes = (tiles) => tiles.flatMap((t) => t.buildings).filter((b) => b.rings[0].every(([x,z]) => inside([x,0,z])));
  assert.ok(boxes(plain[0]).length > 2);
  for (let t = 0; t <= 4; ++t) {
    const original = boxes(plain[t]);
    const actual = boxes(dressed[t]);
    assert.equal(actual.length, original.length);
    const step = Math.max(...[...plain[t], ...dressed[t]].map((tile) => tile.steps.buildings?.[1] ?? 0));
    for (const [i, box] of original.entries()) {
      assert.deepEqual(actual[i].rings, box.rings);
      assert.ok(Math.abs(actual[i].base_m - box.base_m) <= step + 1e-6);
      if (t) assert.ok(Math.abs(actual[i].top_m - box.top_m) <= step + 1e-6);
    }
  }
  const tops = new Set(boxes(dressed[0]).map((b) => b.top_m));
  assert.equal(tops.size, 1);
  // The look's own pieces: the curbs of the street through it stop half a metre from its walls.
  const points = dressed[0].flatMap((t) => t.pieces.flatMap((p) => p.triangles.flatMap((tri) => tri.points))).filter(inside).filter(([x]) => x > 59.7 && x < 80.3);
  assert.ok(points.length > 0);
  const step = Math.max(...dressed[0].map((t) => Math.max(t.steps.pieces?.[1] ?? 0, t.steps.buildings?.[1] ?? 0)));
  assert.ok(Math.abs(Math.min(...points.map((p) => p[1])) - [...tops][0]) <= step + 1e-6);
});
