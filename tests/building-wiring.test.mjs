// A building drawn from its building file in the build (docs/BUILDINGS.md,
// In the build; pipeline/lib/building-draw.mjs, build-slice.mjs): where the
// file lives in the world tree, its solids in world coordinates and their
// states' groups, the far form, the steps along its edges, and end to end
// on the synthetic world-tree place (tests/fixtures/world-place.mjs, {
// buildingFile }): the file's solids in exactly one owner tile a level, the
// box and the parts nowhere, heights on the base, the file's swatches one
// group each whatever the evidence marks say, the step listed and nothing moved, a stale file
// failing the build, and every tile but the owner's the same bytes as the
// map drawn without the file. Made-up ids and coordinates only.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { STEP_LISTED_M, buildingFileSolids, edgeSteps } from "../pipeline/lib/building-draw.mjs";
import { DEFAULT_SWATCH, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { buildingMassing } from "../pipeline/lib/building-massing.mjs";
import { gridX } from "../pipeline/lib/quad-grid.mjs";
import { loadWorldTree, scanTree } from "../pipeline/lib/world-tree.mjs";
import { treeTiles } from "./reader.mjs";
import { BUILDING_FILE, BUILDING_FILE_BASE_M, BUILDING_FILE_WAYS, EAST_CELL, PROJECTION, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { boxesSolid } from "./fixtures/building-files.mjs";
import { lookSet } from "./fixtures/look-set.mjs";
import { temporaryDir } from "./helpers.mjs";

const RING = BUILDING_FILE_WAYS[0].points.slice(0, -1);
const NOW = { map_id: "w200", snapshot: "unknown", outline: RING, members: ["w201", "w202", "w203"], stands_on: "ground" };
const fitted = () => {
  const raw = BUILDING_FILE();
  const building = readBuildingFile(raw, "the fixture's file");
  return { raw, building, fit: fitCheck(building, NOW) };
};
const near = (a, b, tol, why = "") => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);

test("a building file's solids: the massing in world x, y, z (x east, z south), its winding kept; a guessed volume in the default swatch as an unmarked one; the far form the prisms and stacks with each free solid's stand-in", () => {
  const { raw, building, fit } = fitted();
  const massing = buildingMassing(building, fit);
  const s = buildingFileSolids(raw, building, fit);
  // The frame's origin (40, 100) at the base is world (40, 22, -100); every height is the base plus the file's.
  assert.ok(s.near.positions.some(([x, y, z]) => x === 40 && y === BUILDING_FILE_BASE_M && z === -100));
  const heights = [...new Set(s.near.positions.map((p) => Math.round((p[1] - BUILDING_FILE_BASE_M) * 1000) / 1000))].sort((a, b) => a - b);
  assert.deepEqual(heights, [0, 4, 9, 12, 13, 40, 44, 45, 52, 58]);
  // Every triangle once; a guessed volume naming no swatch (the bridge) in the default, as the east half, measured
  // (the owner, 2026-11-26: a modelled building is never drawn in the fill-in colour; tests/building-colour.test.mjs).
  assert.equal(s.near.groups.reduce((n, g) => n + g.triangles.length, 0), massing.triangles.length);
  const defaultGroup = new Set(s.near.groups.find((g) => g.swatch === DEFAULT_SWATCH).triangles.map(String));
  for (const id of ["bridge", "east"]) assert.ok(massing.triangles.filter((t, k) => massing.source[k] === id).every((t) => defaultGroup.has(String(t))), id);
  assert.ok(massing.state.some((x, k) => x === "invented" && massing.source[k] === "bridge"), "the fixture's guess is no longer a guess");
  // Winding kept: the solid's signed volume in world x, y, z is the massing's (a turn, not a mirror).
  const volume = (positions, triangles) => triangles.reduce((v, [a, b, c]) => {
    const [p, q, r] = [positions[a], positions[b], positions[c]];
    return v + (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
  }, 0);
  const all = s.near.groups.flatMap((g) => g.triangles);
  near(volume(s.near.positions, all), volume(massing.positions, massing.triangles), 1e-3, "the volume in world against the frame's");
  assert.ok(volume(s.near.positions, all) > 0);
  // The far form: the spire (a free solid, far "bounds") stands as its bounding box from 9 to 13 m, unioned with the rest.
  const farHeights = [...new Set(s.far.positions.map((p) => Math.round((p[1] - BUILDING_FILE_BASE_M) * 1000) / 1000))].sort((a, b) => a - b);
  assert.deepEqual(farHeights, [0, 4, 9, 12, 13, 40, 44, 45, 52, 58]);
  // (Walls are cut at every height a part starts or ends at: the tower's has corners at 13 m too.)
  const spireTop = s.far.positions.filter((p) => p[0] > 100 && Math.abs(p[1] - BUILDING_FILE_BASE_M - 13) < 1e-9);
  assert.deepEqual([...new Set(spireTop.map((p) => `${Math.round(p[0])},${Math.round(-p[2])}`))].sort(), ["108,108", "108,112", "112,108", "112,112"]);
  assert.deepEqual(s.far.groups.map((g) => g.colour), s.colours.far.map((c) => [1, 3, 5].map((k) => Number.parseInt(c.slice(k, k + 2), 16))));
  // Its parts as the game's test reads them: the tower's lantern's top, the bridge's underside.
  const parts = new Map(s.parts.map((p) => [p.id, p]));
  assert.deepEqual([parts.get("tower/lantern").top_m, parts.get("bridge").bottom_m], [80, 26]);
  assert.ok(parts.get("bridge").under_at[0] > 90 && parts.get("bridge").under_at[0] < 100);
  // An underside with another part below it (the cornice over the block, the spire on the roof) is not open to the ground.
  assert.deepEqual(["block", "tower/cornice", "spire"].map((id) => parts.get(id).under_at), [null, null, null]);
});

test("a detail solid: its default stand-in a false slab past the overhang, refused, naming it; marked far \"none\" it is drawn near only, the far form the same bytes as without it", () => {
  // Thin posts (0.2 m, 2 m tall) on two roofs: along the projecting block's (v -6) and along the east half's (v 18).
  const posts = boxesSolid([
    ...[34, 40, 46].map((u) => [[u, -6.1, 12], [u + 0.2, -5.9, 14]]),
    ...[62, 68, 74].map((u) => [[u, 17.9, 9], [u + 0.2, 18.1, 11]]),
  ]);
  const withPosts = (far) => {
    const raw = BUILDING_FILE();
    raw.volumes.push({ id: "posts", kind: "solid", ...posts, ...(far ? { far } : {}), ev: "seen: photo p4 (made up)" });
    const building = readBuildingFile(raw, "the fixture's file with posts");
    return [raw, building, fitCheck(building, NOW)];
  };
  // Their bounding box (u 34 to 74, v -6 to 18) reaches 6 m out past the footprint's notch beside the projecting block.
  assert.throws(() => buildingFileSolids(...withPosts(null)), /w200: volumes\[6\] \(posts\): its plan reaches 6(\.\d+)? m outside the footprint, more than the 1\.5 m overhang/u);
  const marked = buildingFileSolids(...withPosts("none"));
  const plain = buildingFileSolids(...(() => {
    const { raw, building, fit } = fitted();
    return [raw, building, fit];
  })());
  // Near: the posts drawn (their 72 triangles more); far: not, and the far solid's bytes those of the file without them.
  assert.equal(marked.triangles.near, plain.triangles.near + posts.triangles.length);
  assert.deepEqual(marked.far, plain.far);
  assert.notDeepEqual(marked.near, plain.near);
  // Every volume marked none: no far form, refused.
  const lone = { ...BUILDING_FILE(), volumes: [{ id: "posts", kind: "solid", ...posts, far: "none", ev: "seen: photo p4 (made up)" }] };
  const building = readBuildingFile(lone, "posts alone");
  assert.throws(() => buildingFileSolids(lone, building, fitCheck(building, NOW)), /w200: every volume is a solid marked far "none"/u);
});

// --- End to end ---------------------------------------------------------------

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every tile of a build's world tree per tile level (T0 to T4; tests/reader.mjs), its
// buildings as the old records were (base_elevation_m, height_m base to top).
const tilesOf = (out) => [0, 1, 2, 3, 4].map((T) => treeTiles(out, { T, projection: PROJECTION }).map((t) => ({ ...t, buildings: t.buildings.map((b) => ({ ...b, base_elevation_m: b.base_m, height_m: b.top_m - b.base_m })) })));
// The outline's box (world x east, z south), and 1.5 m round it (the file's overhang).
const [X0, X1, Z0, Z1] = [40 - 1.6, 120 + 1.6, -120 - 1.6, -92 + 1.6];
const inBox = ([x, , z]) => x >= X0 && x <= X1 && z >= Z0 && z <= Z1;
// A tile's pieces' triangles lying wholly in the building's box: the building file's solid (the tile
// keeps a piece's triangles, not which solid each was: tests/reader.mjs), or null.
const fileSolid = (tile) => {
  const triangles = tile.pieces.filter((p) => p.triangles.every((t) => t.points.every(inBox))).flatMap((p) => p.triangles);
  return triangles.length ? { triangles, positions: triangles.flatMap((t) => t.points) } : null;
};
const recordIn = (b) => b.rings[0].every(([x, z]) => x > X0 && x < X1 && z > Z0 && z < Z1);
// A build's tiles (tiles/<root>/t/<L>/<x>/<y>.glb) by id L/x/y, with their bytes.
const tileFiles = (out) => new Map(readdirSync(join(out, "tiles"), { recursive: true }).filter((f) => f.endsWith(".glb")).map((f) => {
  const [root, , L, ix, y] = f.split("/");
  return [`${L}/${gridX(root, Number(L), Number(ix))}/${y.slice(0, -4)}`, readFileSync(join(out, "tiles", f))];
}));

test("end to end: the file's solids in exactly one owner tile a level, the box and parts nowhere, heights on the base, its colours one group each, the step listed and nothing moved; two builds the same bytes; without the file every tile the same bytes but the owner's", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const drawn = writeWorldPlace(join(dir, "drawn"), { buildingFile: "drawn" });
  const none = writeWorldPlace(join(dir, "none"), { buildingFile: "none" });
  const outs = { a: join(dir, "drawn", "out"), again: join(dir, "drawn", "again"), none: join(dir, "none", "out") };
  for (const [name, place] of [["a", drawn.place], ["again", drawn.place], ["none", none.place]]) {
    const built = await run("build-slice.mjs", [place, outs[name], "--grade", `--start=${EAST_CELL}`]);
    assert.equal(built.code, 0, `${name}: ${built.output.slice(-3000)}`);
  }
  const todo = readJson(join(outs.a, "todo.json"));
  assert.deepEqual(todo.building_files.map((f) => [f.key, f.folder, f.square, f.base_m]), [["w200", `${EAST_CELL}/buildings/w200`, EAST_CELL, BUILDING_FILE_BASE_M]]);
  const entry = todo.building_files[0];
  // The newly mapped part, not named in the file, reported (not a failure); the unknown snapshot said.
  assert.ok(entry.fit.reports.some((r) => /the map's member w203 is not named in the file/u.test(r)), entry.fit.reports.join("; "));
  assert.deepEqual(entry.replaces, { box: "w200", parts: ["w201", "w202", "w203"] });
  assert.deepEqual(todo.buildings.lone_parts.filter((p) => p.host === "w200").map((p) => p.key), ["w201", "w202", "w203"]);
  // The step: the ditch along the west wall (e7) alone, 0.4 m under the base; nothing else.
  assert.deepEqual(entry.steps.edges.map((s) => s.edge), ["e7"]);
  near(entry.steps.edges[0].gap_m, 0.4, 0.01, "e7's gap");
  assert.equal(entry.steps.edges_checked, 8);

  const levels = tilesOf(outs.a);
  // (The build's outline is the map's, its points degrees to seven places: its counts, not the exact ring's.)
  const owners = [];
  levels.forEach((tiles, level) => {
    // Exactly one tile a level holds the file's solid.
    const holding = tiles.filter((t) => fileSolid(t));
    assert.equal(holding.length, 1, `level ${level}: the file's solid in ${holding.map((t) => t.id).join(", ") || "no tile"}`);
    owners.push(holding[0].id);
    const solid = fileSolid(holding[0]);
    // The box and the parts: no record of them at any level.
    assert.deepEqual(tiles.flatMap((t) => t.buildings.filter(recordIn).map((b) => `${t.id}: ${b.base_elevation_m}+${b.height_m}`)), [], `level ${level}: a record inside w200's outline`);
    // Decoded heights round to the nearest 16-bit vertical step in this mesh.
    const halfStep = holding[0].steps.pieces[1] / 2 + 1e-8;
    const ys = solid.positions.map((p) => p[1]);
    near(Math.min(...ys), BUILDING_FILE_BASE_M, halfStep, `level ${level}: the solid's foot`);
    near(Math.max(...ys), BUILDING_FILE_BASE_M + 58, halfStep, `level ${level}: the lantern's top`);
    // The colours the build listed (the massing's near at T0, the far form's far from T1 on: the cheap T1 form), the triangles it counted;
    // near the file's seven swatches' colours (the default for the bridge and the east half; the spire's named range), far six (no named range).
    // A textured swatch's triangle is drawn in its material (swatch_<id>, its colour the palette's); glass in its own material, its colour per vertex.
    const listed = level === 0 ? entry.colours.near : entry.colours.far;
    assert.equal(listed.length, level === 0 ? 7 : 6, `level ${level}: ${listed}`);
    const colourOf = (t) => (t.material.startsWith("swatch_") ? PALETTE.swatches.find((sw) => `swatch_${sw.id}` === t.material).colour : `#${t.colour.map((n) => n.toString(16).padStart(2, "0")).join("")}`);
    assert.deepEqual([...new Set(solid.triangles.map(colourOf))].sort(), [...listed].sort(), `level ${level}: the colours drawn`);
    assert.equal(solid.triangles.length, level === 0 ? entry.triangles.near : entry.triangles.far, `level ${level}: the triangles`);
    assert.equal(listed.includes("#6a5638"), level === 0, `level ${level}: the spire's named range (glass.3) near only`);
    // The building with no file: its box, as the map has it.
    const off = [0.01, 0.01, 1.2, 2.2, 4.2][level]; // (each level's building tolerance and its decimetres)
    const w210 = tiles.flatMap((t) => t.buildings).filter((b) => b.rings[0].every(([x, z]) => x > 140 - off && x < 152 + off && z > -112 - off && z < -100 + off));
    assert.equal(w210.length, 1, `level ${level}: w210's box`);
    near(w210[0].height_m, 7 + [0.03, 0.15, 0.4, 0.8, 1.6][level], 0.1, `level ${level}: w210's height`);
  });
  // The owner: the T0 tile of the outline's centroid, and its parents.
  assert.equal(owners[0], entry.owner);
  // Two builds of one place: the same bytes, every tile, index and list.
  const files = (root) => readdirSync(root, { recursive: true }).filter((f) => /^tiles\//u.test(f) || ["world.json", "todo.json", "drive.json"].includes(f)).sort();
  assert.deepEqual(files(outs.again), files(outs.a));
  for (const f of files(outs.a)) if (statSync(join(outs.a, f)).isFile()) assert.ok(readFileSync(join(outs.a, f)).equals(readFileSync(join(outs.again, f))), `${f} differs between two builds`);
  // Without the file the same place's tiles are the same bytes, but the owner's five (the map's box and parts drawn there instead).
  const [withFile, without] = [tileFiles(outs.a), tileFiles(outs.none)];
  assert.deepEqual([...without.keys()].sort(), [...withFile.keys()].sort());
  const differ = [...withFile].filter(([id, bytes]) => !bytes.equals(without.get(id))).map(([id]) => id).sort();
  assert.deepEqual(differ, [...owners].sort(), "the tiles a building file changes");
  // Without the file the box and the parts are drawn (the fixture draws what it tests).
  assert.ok(tilesOf(outs.none)[0].some((t) => t.buildings.some(recordIn)), "no record of w200 without its file");
});

test("a stale building file fails the build, naming the building and what changed; nothing is drawn in its place", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "stale"), { buildingFile: "stale" });
  const built = await run("build-slice.mjs", [place, join(dir, "stale", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  assert.match(built.output, /the building files \(docs\/BUILDINGS\.md\) do not fit the map/u);
  assert.match(built.output, /w200 \(snapshot 2026-01-15\) is stale: .*e6 is 8\d\.\d+ m, the file says 80 m/u);
  assert.match(built.output, /16\/54614\/47331\/buildings\/w200\/building\.json/u);
});

test("a building file whose forms the tiles refuse fails the build once, naming its own file, never under a neighbouring look", { timeout: 1_200_000 }, async () => {
  const dir = temporaryDir();
  const { place, root } = writeWorldPlace(join(dir, "sliver"), { buildingFile: "drawn", looks: "set", lookFiles: lookSet() });
  // The bridge laps the block by half a millimetre: their walls a sliver apart.
  const raw = BUILDING_FILE();
  raw.volumes.find((v) => v.id === "bridge").plan.footprint.u = [49.9995, 60];
  writeFileSync(join(squareDir(root, EAST_CELL), "buildings", "w200", "building.json"), `${JSON.stringify(raw, null, 2)}\n`);
  const built = await run("build-slice.mjs", [place, join(dir, "sliver", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  const named = built.output.match(/w200: its massing \(tile level T0\): \d+ triangles with no area[^\n]*16\/54614\/47331\/buildings\/w200\/building\.json/gu) ?? [];
  assert.equal(named.length, 1, built.output.slice(-3000));
  assert.doesNotMatch(built.output, /look\.json/u);
});

// Rule b (docs/SHAPES.md, Buildings: the smaller of two overlapping outlines
// drawn less the larger) and a building file: refused, naming the file and
// the larger building, never drawn whole through the other.
for (const [name, small, large] of [["inside", "w221", "w220"], ["inside-banded", "w221", "w220"], ["overlap", "w223", "w220"]]) {
  test(`a building file whose building rule b draws less a larger one (${name}) fails the build, naming the file and the larger building`, { timeout: 300_000 }, async () => {
    const dir = temporaryDir();
    const { place } = writeWorldPlace(join(dir, name), { buildingFileCase: name });
    const built = await run("build-slice.mjs", [place, join(dir, name, "out"), "--grade", `--start=${EAST_CELL}`]);
    assert.notEqual(built.code, 0, `${name}: built: ${built.output.slice(-1500)}`);
    assert.match(built.output, new RegExp(`${small} \\(16/54614/47331/buildings/${small}\\): it overlaps the larger building ${large}`, "u"));
    assert.match(built.output, /give the larger building the file, or decide the map's overlap/u);
  });
}

test("a building file for a building in the map but not the place's says so", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "outside"), { buildingFileCase: "outside" });
  const built = await run("build-slice.mjs", [place, join(dir, "outside", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.notEqual(built.code, 0);
  assert.match(built.output, /w224 \(16\/54614\/47331\/buildings\/w224\): w224 is in the map, but not this place's/u);
});

test("a large hero sets its neighbour's party wall height from every vertex", async () => {
  const { heroTop } = await import("../pipeline/steps/shape-buildings.mjs");
  const positions = Array(250_000).fill([100, -12, 100]);
  positions[249_998] = [100, -1, 100];
  assert.equal(heroTop(positions), -1);
});
