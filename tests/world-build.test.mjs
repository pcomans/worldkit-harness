// The real build (pipeline/build-slice.mjs) end to end on a synthetic place
// with a world tree (tests/fixtures/world-place.mjs; docs/WORLD.md): a
// piece in its cell's folder resolving a tunnel's mouth, a piece decision,
// an accept filed at the root, a notes-only folder, a street under one
// bridge twice (each stretch filed by its own crossing); the generated lists
// written into the tree; the same build twice gives the same files; a
// folder in the wrong square, a stale folder, a part without evidence and
// a hand-edited list each fail the build, named. The place has no water
// level and its raster covers its cells only, so the coarse levels' pad
// cells have no data (the NaN of round3 in writeTile, before).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { pieceToFile, readPiece } from "../pipeline/lib/pieces.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { readGenerated } from "../pipeline/lib/world-tree.mjs";
import { EAST_CELL, EAST_GRID, SHARED, PROJECTION, WEST_CELL, WEST_GRID, cellAt, gridCellAt, mouthPiece, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const build = (place, out, extra = []) => new Promise((done) => {
  execFile(process.execPath, [BUILD, place, out, "--grade", ...(extra.some((x) => x.startsWith("--start=")) ? [] : [`--start=${EAST_CELL}`]), ...extra], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
// Every file of a tree, path → text.
const files = (root) => {
  const out = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else out[relative(root, join(dir, entry.name))] = readFileSync(join(dir, entry.name), "utf8");
    }
  };
  walk(root);
  return out;
};

const pathOf = code => code;
const decide = (root, code, id, decision) => {
  const d = join(squareDir(root, code), "spots", id.replaceAll(":", "."));
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "decision.json"), JSON.stringify({ spot: id, ...decision }));
};

test("build-slice.mjs end to end with a world tree: a piece, decisions in their squares, the lists written, the same twice; a cut-down build finds the same spots and judges no decision it does not cover; misplaced, stale, unlabelled, hand-edited and touching wiring each fail, named", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const a = writeWorldPlace(join(dir, "a"));
  const b = writeWorldPlace(join(dir, "b"));
  const [runA, runB] = await Promise.all([build(a.place, join(dir, "a", "out")), build(b.place, join(dir, "b", "out"))]);
  assert.equal(runA.code, 0, runA.output.slice(-3000));
  assert.equal(runB.code, 0);
  // The whole-ground check covers every level the build writes, 0 to 4:
  // each level's triangles are those of the tiles written at it.
  const checked = JSON.parse(readFileSync(join(dir, "a", "out", "ground-check.json"), "utf8"));
  const written = JSON.parse(readFileSync(join(dir, "a", "out", "stats.json"), "utf8")).per_level;
  assert.deepEqual(checked.map((c) => c.level), [0, 1, 2, 3, 4]);
  for (const c of checked) {
    const tiles = written.find((r) => r.tag === `l${c.level}`);
    assert.ok(tiles.triangles > 0, `level ${c.level}: no tile written`);
    assert.equal(c.triangles, tiles.triangles, `level ${c.level}: triangles checked against written`);
    assert.deepEqual(c.failures, [], `level ${c.level}`);
  }

  // The lists: each cell built has one, every spot touching it there.
  const east = readGenerated(join(squareDir(a.selection, EAST_CELL), "open.json"));
  const west = readGenerated(join(squareDir(a.selection, WEST_CELL), "open.json"));
  assert.deepEqual(east.spots.map((s) => [s.id, s.status, s.level, s.has_folder]), [
    ["bridge_end:w5", "open", "L14", false],
    ["retaining_wall:w4", "open", "cell", true],
    ["road_under_structure:w1:w5", "open", "cell", false],
    ["road_under_structure:w1:w5:2", "open", "cell", false],
    ["tunnel_mouth:w2:end", "open", "cell", false],
    ["tunnel_mouth:w2:start", "piece", "cell", true],
    ["retaining_wall:w3", "accepted", "L14", true],
  ]);
  // The street under the bridge twice: each stretch filed by its own crossing, one in each cell.
  assert.deepEqual(east.spots.filter((s) => s.kind === "road_under_structure").map((s) => s.square), [WEST_CELL, EAST_CELL]);
  const mouth = east.spots.find((s) => s.id === "tunnel_mouth:w2:start");
  assert.deepEqual([mouth.guessed_parts, mouth.inferred_parts], [3, 1]);
  // The wall across two cells, filed at their common ancestor, listed in both cells.
  assert.deepEqual(west.spots.map((s) => [s.id, s.folder]), [
    ["bridge_end:w5", `${SHARED}/spots/bridge_end.w5`],
    ["road_under_structure:w1:w5", `${pathOf(WEST_CELL)}/spots/road_under_structure.w1.w5`],
    ["road_under_structure:w1:w5:2", `${pathOf(EAST_CELL)}/spots/road_under_structure.w1.w5.2`],
    ["retaining_wall:w3", `${SHARED}/spots/retaining_wall.w3`],
    ["retaining_wall:w6", `${pathOf(WEST_CELL)}/spots/retaining_wall.w6`],
  ]);
  assert.deepEqual(east.pieces.map((p) => [p.id, p.parts, p.guessed, p.inferred]), [["mouth", 4, 3, 1]]);
  // Photos needed: each guess, and the headwall seen with its shape inferred, each with what would settle it.
  const piece = mouthPiece();
  assert.deepEqual(east.photos_needed.map((p) => [p.part, p.label, p.settle]), [
    ['ground[0] "floor"', "guess", piece.ground[0].evidence.settle],
    ['solids[0] "north wall"', "guess", piece.solids[0].evidence.settle],
    ['solids[1] "south wall"', "guess", piece.solids[1].evidence.settle],
    ['solids[2] "headwall"', "seen, shape inferred", piece.solids[2].evidence.seen.settle],
  ]);
  const root = readGenerated(join(a.selection, SHARED, "summary.json"));
  assert.deepEqual(root.filed_by_level, { cell: 6, L14: 2 });
  assert.deepEqual(root.filed_here.map((s) => s.id), ["bridge_end:w5", "retaining_wall:w3"]);
  assert.equal(root.cells, 2);
  // todo.json: the build's full record, with each spot's folder and the photos needed.
  const todo = JSON.parse(readFileSync(join(dir, "a", "out", "todo.json"), "utf8"));
  assert.equal(todo.items.find((i) => i.id === "retaining_wall:w3").folder, `${SHARED}/spots/retaining_wall.w3`);
  assert.equal(todo.photos_needed.length, 4);
  assert.deepEqual(todo.failing, []);
  // What leaves the build is [lon, lat] (the projection design, ticket 1):
  // each list entry's "at" is its todo.json item's world x, z taken to lon,
  // lat by the place's projection, 9 decimals; the drive legs (drive.json
  // version 2) start at a latitude and longitude, with no frame beside them.
  const projection = createProjection(JSON.parse(readFileSync(a.place, "utf8")).origin);
  const lonLat = ([x, z]) => projection.toLonLat([x, -z]).map((v) => Number(v.toFixed(9)));
  for (const s of [...east.spots, ...west.spots]) assert.deepEqual(s.at, lonLat(todo.items.find((i) => i.id === s.id).at), s.id);
  for (const p of east.photos_needed) assert.deepEqual(p.at, lonLat(todo.photos_needed.find((q) => q.part === p.part).at), p.part);
  assert.match(readFileSync(join(squareDir(a.selection, EAST_CELL), "open.md"), "utf8"), /, at lon -?\d+\.\d+, lat -?\d+\.\d+ \(/u);
  const drive = JSON.parse(readFileSync(join(dir, "a", "out", "drive.json"), "utf8"));
  assert.equal(drive.version, 2);
  assert.ok(drive.drive_legs.length > 0, "the place has drive legs");
  for (const leg of drive.drive_legs) assert.ok(Object.keys(leg.from).sort().join() === "lat,lon" && Number.isFinite(leg.from.lat) && Number.isFinite(leg.from.lon), JSON.stringify(leg));
  // Without the piece the street's end cuts the hill 6.4 m; with it, nothing past the limit.
  const before = todo.items.find((i) => i.id === "tunnel_mouth:w2:start");
  assert.ok(before.size_before_piece_m > 6 && before.size_m < 2, `${before.size_before_piece_m} without the piece, ${before.size_m} with it`);
  // What the footprint touches: the spots listed with a size without the piece.
  assert.deepEqual(todo.items.filter((i) => i.size_before_piece_m != null).map((i) => i.id).sort(), ["road_under_structure:w1:w5", "road_under_structure:w1:w5:2", "tunnel_mouth:w2:end", "tunnel_mouth:w2:start"]);

  // The same build of the same tree: the same files, byte for byte.
  assert.deepEqual(files(b.root), files(a.root));

  // A decision for a spot no longer found, filed in the west cell; a build
  // of the two east grid columns (c: the east cell whole, the west cell in
  // part) and a full build (d), on copies of a's tree.
  // The cut-down build finds every spot the full one does, the same ids,
  // squares, folders and sizes (the wall w6 far west among them, with its
  // accept), and does not judge the decision whose square it does not
  // build: not checked, never "remove". The full build fails on it.
  // A full build fails on each alone: the stale decision (d), the stale
  // notes folder, a failure of the tree's own (e).
  const notes = (root) => {
    mkdirSync(join(squareDir(root, WEST_CELL), "spots", "retaining_wall.w997"), { recursive: true });
    writeFileSync(join(squareDir(root, WEST_CELL), "spots", "retaining_wall.w997", "notes.md"), "a wall since removed\n");
  };
  const [c, d, e] = ["c", "d", "e"].map((name) => {
    cpSync(join(dir, "a"), join(dir, name), { recursive: true });
    if (name !== "e") decide(join(dir, name, "world"), WEST_CELL, "retaining_wall:w998", { decision: "accept", reason: "a wall since removed" });
    if (name !== "d") notes(join(dir, name, "world"));
    return join(dir, name);
  });
  const [runC, runD, runE] = await Promise.all([build(join(c, "place.json"), join(c, "out2"), [`--cells=${EAST_GRID.join(",")}`]), build(join(d, "place.json"), join(d, "out2")), build(join(e, "place.json"), join(e, "out2"))]);
  assert.equal(runC.code, 0, runC.output.slice(-3000));
  const todoC = JSON.parse(readFileSync(join(c, "out2", "todo.json"), "utf8"));
  assert.deepEqual(todoC.items, todo.items);
  assert.equal(todoC.items.find((i) => i.id === "retaining_wall:w6").status, "decided");
  assert.match(runC.output, /the decision for retaining_wall:w998 \([^)]*retaining_wall\.w998\): not checked in this build/u);
  assert.match(runC.output, /retaining_wall\.w997: not checked in this build/u);
  assert.ok(todoC.items.find((i) => i.id === "retaining_wall:w6").size_m > 0, "the wall far west measured by the cut-down build too");
  assert.ok(!/retaining_wall:w998.*remove/u.test(runC.output), runC.output.slice(-2000));
  assert.equal(runD.code, 1);
  assert.match(runD.output, /fails the build: the decision for retaining_wall:w998: the build no longer finds this spot .*remove the decision/u);
  assert.equal(runE.code, 1, "a stale notes folder alone fails a full build");
  assert.match(runE.output, /retaining_wall\.w997: the build no longer finds the spot retaining_wall:w997 .*remove the folder/u);

  // A failing spot far west (the street w10 moved past the limit): a build
  // of the east grid columns lists it apart, "elsewhere", and passes (w10
  // lies in the west T2 cell, which those columns build in part: a
  // spot is the build's when it touches a grid cell built); a build of the
  // west column and a full build fail on it.
  // (g, k: with a piece over the wall w3 straddling the grid line at east
  // -78.1 m, its middle east of it; j: the reviewer's case, a piece far west
  // touching the wall w6 unacknowledged, which a build of the east columns
  // must still fail on.)
  const [f, g, h, k] = ["f", "g", "h", "k"].map((name) => writeWorldPlace(join(dir, name), { westCut: true, straddle: name === "g" || name === "k" }));
  const j = writeWorldPlace(join(dir, "j"));
  mkdirSync(join(j.root, SHARED, "pieces", "west"), { recursive: true });
  writeFileSync(join(j.root, SHARED, "pieces","west","coverage.json"),JSON.stringify([WEST_CELL,EAST_CELL]));
  writeFileSync(join(j.root, SHARED, "pieces", "west", "piece.json"), JSON.stringify(pieceToFile({ format: "world-harness/piece", version: 2, id: "west", footprint: [[-200, -190], [30, -190], [30, -140], [-200, -140]], max_move_m: 3, replaces: ["w3", "w6"], ground: [], solids: [] }, PROJECTION)));
  writeFileSync(join(j.root, SHARED, "pieces", "west", "evidence.json"), "[]");
  writeFileSync(join(j.root, SHARED, "spots", "retaining_wall.w3", "decision.json"), JSON.stringify({ spot: "retaining_wall:w3", decision: "piece", piece: "west", max_move_m: 3 }));
  const [runF, runG, runH, runK, runJ] = await Promise.all([
    build(f.place, join(dir, "f", "out"), [`--cells=${EAST_GRID.join(",")}`]),
    build(g.place, join(dir, "g", "out"), [`--cells=${WEST_GRID.join(",")}`, `--start=${WEST_CELL}`]),
    build(h.place, join(dir, "h", "out")),
    build(k.place, join(dir, "k", "out"), [`--cells=${[...WEST_GRID, ...EAST_GRID].join(",")}`, `--start=${WEST_CELL}`, "--context-beyond=0", `--context-centre=${WEST_CELL}`]),
    build(j.place, join(dir, "j", "out"), [`--cells=${EAST_GRID.join(",")}`]),
  ]);
  // A piece's problem is always the build's own, whatever cells were built:
  // the piece is otherwise valid, so this alone fails the build.
  assert.equal(runJ.code, 1, runJ.output.slice(-3000));
  assert.match(runJ.output, /in the cells built: 1 failure:\n  unsolved spot retaining_wall:w6: the piece "west"'s footprint touches it, unacknowledged/u);
  assert.match(runJ.output, /elsewhere in the place \(not built here; a full build fails on these\): 0 failures\n/u);
  // A piece whose middle lies in a grid cell not built: its ground laid, its solids not shipped, and said,
  // naming the grid cells (the build's units): its ground's west part in the west column's north cell, its
  // middle (20, 150) in the north cell east of it; the mouth's middle (east of 156.1 m) in the east column's.
  const mouthMiddle = [182.5, 60]; // the middle of its footprint, east 160 to 205 m, north 35 to 85 m
  const straddleText = `piece straddle: its ground is in built cell ${gridCellAt([-85, 150])}; its solids ship with cell ${gridCellAt([20, 150])}, which this build does not build — add that cell to see the piece`;
  assert.ok(runG.output.includes(straddleText), runG.output.slice(-3000));
  assert.ok(runG.output.includes(`piece mouth: none of its ground is in a cell built; its solids ship with cell ${gridCellAt(mouthMiddle)}, which this build does not build`));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "g", "out", "todo.json"), "utf8")).pieces_not_shipped.find((p) => p.piece === "straddle"),
    { piece: "straddle", ground_in_built_cells: [gridCellAt([-85, 150])], solids_cell: gridCellAt([20, 150]), why: straddleText });
  // Context cells are NOT YET BUILT on the halving grid (PHP-218): the build refuses the option by name,
  // writing nothing (a piece whose middle is in a context cell is said so once they are built again).
  assert.equal(runK.code, 1, runK.output.slice(-3000));
  assert.match(runK.output, /Error: --context-beyond: context cells are NOT YET BUILT on the halving grid \(PHP-218\)/u);
  assert.ok(!existsSync(join(dir, "k", "out", "tiles")), "a refused context build writes no tiles");
  assert.equal(runF.code, 0, runF.output.slice(-3000));
  assert.match(runF.output, /in the cells built: 0 failures\nelsewhere in the place \(not built here; a full build fails on these\): 1 failure:\n {2}unsolved spot road_moved_too_far:w10: /u);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "f", "out", "todo.json"), "utf8")).failing_elsewhere, ["road_moved_too_far:w10"]);
  assert.equal(runG.code, 1, runG.output.slice(-3000));
  assert.match(runG.output, /in the cells built: 1 failure:\n {2}unsolved spot road_moved_too_far:w10: [^\n]*\nelsewhere in the place \(not built here; a full build fails on these\): 0 failures\n/u);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "g", "out", "todo.json"), "utf8")).failing_elsewhere, []);
  assert.equal(runH.code, 1);
  assert.match(runH.output, /fails the build: road_moved_too_far:w10 /u);
  assert.ok(!/elsewhere in the place/u.test(runH.output), "a full build has no second group");

  // Now spoil a's tree, and build the east grid columns (the east cell whole): the wall's folder
  // moved into the east cell, a folder for a spot no longer found, the
  // piece's footprint moved off the mouth and over the cut north of the
  // street alone (its headwall's evidence gone), a second piece over the
  // shed (which the field without the pieces masks: it touches nothing),
  // the west cell's list (not built) edited.
  const tree = a.root;
  const cellDir = squareDir(tree, EAST_CELL);
  unlinkSync(join(tree, SHARED, "spots","retaining_wall.w3","coverage.json"));
  renameSync(join(tree, SHARED, "spots", "retaining_wall.w3"), join(cellDir, "spots", "retaining_wall.w3"));
  mkdirSync(join(cellDir, "spots", "retaining_wall.w999"));
  writeFileSync(join(cellDir, "spots", "retaining_wall.w999", "notes.md"), "a wall since removed from the map\n");
  writeFileSync(join(cellDir, "pieces", "mouth", "piece.json"), JSON.stringify(pieceToFile({
    format: "world-harness/piece", version: 2, id: "mouth", footprint: [[168, -80], [180.9, -80], [180.9, -64], [168, -64]], max_move_m: 12,
    solids: [{ name: "headwall", colour: "#9a968c", prism: { ring: [[170, -78], [172, -78], [172, -70], [170, -70]], bottom: 20, top: 30 } }],
  }, PROJECTION)));
  mkdirSync(join(cellDir, "pieces", "shed"));
  writeFileSync(join(cellDir, "pieces", "shed", "piece.json"), JSON.stringify(pieceToFile({ format: "world-harness/piece", version: 2, id: "shed", footprint: [[182.5, -54.5], [189.5, -54.5], [189.5, -47.5], [182.5, -47.5]], max_move_m: 0, replaces: ["w9"] }, PROJECTION)));
  writeFileSync(join(cellDir, "pieces", "shed", "evidence.json"), "[]");
  decide(tree, cellAt([215, 45]), "tunnel_mouth:w2:end", { decision: "piece", piece: "shed", max_move_m: 0 });
  const westList = join(squareDir(a.selection, WEST_CELL), "open.json");
  writeFileSync(westList, readFileSync(westList, "utf8").replace('"status": "accepted"', '"status": "open"'));
  const spoiled = await build(a.place, join(dir, "a", "out3"), [`--cells=${EAST_GRID.join(",")}`]);
  assert.equal(spoiled.code, 1);
  const named = (text) => assert.ok(spoiled.output.includes(text), `${text}\nnot in:\n${spoiled.output.slice(-4000)}`);
  named(`the folder ${pathOf(EAST_CELL)}/spots/retaining_wall.w3 is in the wrong square`);
  named(`move it to ${SHARED}/spots/retaining_wall.w3`);
  named("spots/retaining_wall.w999: the build no longer finds the spot retaining_wall:w999");
  named('the piece "mouth": its solids[0] "headwall" has no evidence');
  named(`${pathOf(WEST_CELL)}/open.json was edited by hand`);
  // The footprint holds only ground the street's end moves past the limit
  // without the pieces: it touches the mouth by that ground (the rest of
  // the cut lying outside it); the shed's footprint, under the masked shed,
  // touches nothing.
  named('its piece "mouth" owns only the ground inside its footprint, and this lies outside it');
  assert.ok(!spoiled.output.includes('whose footprint does not touch it (moved, or the map changed): move the piece or decide again) ?at=168'), "the mouth's piece touches it by its ground without the pieces");
  assert.ok(!spoiled.output.includes('the piece "shed"\'s footprint touches it'), "the shed's footprint touches nothing: the field without the pieces masks the shed");
});

test("--cells names the grid cells built (T2, 16/<x>/<y>): a plus-code cell, an id not of that form, a cell named twice or a grid cell off the place's land is refused by name, writing nothing", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const a = writeWorldPlace(join(dir, "a"));
  const offLand = gridCellAt([-400, 100]);
  const cases = [
    ["84222222", `Error: --cells=84222222: 84222222 is a plus-code cell, no longer a unit the build builds: --cells names the halving grid's cells (T2, grid level 16), each 16/<x>/<y>, as the build's "grid cells" line names them`],
    [`${EAST_GRID[0]},84222222+`, `Error: --cells=${EAST_GRID[0]},84222222+: 84222222+ is a plus-code cell, no longer a unit the build builds`],
    ["16/54613", "Error: --cells=16/54613: 16/54613 is not a grid cell: --cells names the halving grid's cells (T2, grid level 16), each 16/<x>/<y>"],
    ["18/218452/189324", "Error: --cells=18/218452/189324: 18/218452/189324 is not a grid cell: --cells names the halving grid's cells (T2, grid level 16), each 16/<x>/<y>"],
    [`${EAST_GRID[0]},${EAST_GRID[0]}`, `Error: --cells=${EAST_GRID[0]},${EAST_GRID[0]}: ${EAST_GRID[0]} is named twice`],
    [`${EAST_GRID[0]},${offLand}`, `Error: --cells=${EAST_GRID[0]},${offLand}: the grid cell ${offLand} does not meet the place's land: nothing of it to build`],
  ];
  const runs = await Promise.all(cases.map(([cells], k) => build(a.place, join(dir, "a", `out${k}`), [`--cells=${cells}`])));
  for (const [k, [cells, said]] of cases.entries()) {
    assert.notEqual(runs[k].code, 0, cells);
    assert.ok(runs[k].output.includes(said), `${said}\nnot in:\n${runs[k].output.slice(-2000)}`);
    assert.ok(!existsSync(join(dir, "a", `out${k}`, "tiles")), `${cells}: a refused build writes no tiles`);
  }
});

test("overlapping graded builds share one approval and one geographic piece across origins", {timeout:300_000}, async () => {
  const dir = temporaryDir();
  const { place, root, selection } = writeWorldPlace(dir);
  const recipe = JSON.parse(readFileSync(place));
  const piece = join(root,EAST_CELL,"pieces/mouth/piece.json");
  const approval = join(root,SHARED,"spots/retaining_wall.w3/decision.json");
  const originals = [piece,approval].map(path=>readFileSync(path));
  const first = await build(place,join(dir,"first"));
  assert.equal(first.code,0,first.output.slice(-2500));
  const before = files(selection);
  recipe.id = "overlap";
  recipe.origin = { lon:recipe.origin.lon+0.0004, lat:recipe.origin.lat-0.0003 };
  const other = join(root,"selections",recipe.id);
  mkdirSync(other);
  writeFileSync(join(other,"frame.json"),JSON.stringify({
    format:"world-harness/world-frame",version:1,place:recipe.id,origin:recipe.origin
  }));
  const secondRecipe = join(dir,"other.json");
  writeFileSync(secondRecipe,JSON.stringify(recipe));
  const second = await build(secondRecipe,join(dir,"second"));
  assert.equal(second.code,0,second.output.slice(-2500));
  assert.deepEqual(files(selection),before);
  for (const path of [selection,other]) {
    const list=readGenerated(join(path,EAST_CELL,"open.json"));
    assert.equal(list.spots.find(s=>s.id==="retaining_wall:w3").status,"accepted");
    assert.equal(list.spots.find(s=>s.id==="tunnel_mouth:w2:start").status,"piece");
    assert.deepEqual(list.pieces.map(p=>p.id),["mouth"]);
  }
  const projected = createProjection(recipe.origin);
  const a = readPiece(piece,PROJECTION), b = readPiece(piece,projected);
  assert.notDeepEqual(a.footprint,b.footprint);
  assert.deepEqual(pieceToFile(a,PROJECTION),pieceToFile(b,projected));
  assert.deepEqual([piece,approval].map(path=>readFileSync(path)),originals);
});
