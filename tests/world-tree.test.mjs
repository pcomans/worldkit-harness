// The world tree (world-tree.mjs, docs/WORLD.md) on made-up places in open
// ocean: a spot's square from its fixed geometry (one cell; across a cell's
// border, its L15 square; across a L15 border, its L14 square;
// across a L14 border, the root); folder names; a folder in the wrong
// square named with the right one; a stale folder; one decision per file;
// the decision's own checks (restated from tests/place.test.mjs, where a
// place file held them); a piece's evidence; the generated lists and their
// digests.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { evidenceFault, validatePiece } from "../pipeline/lib/pieces.mjs";
import { cellOf, lineLon, lineLat } from "../pipeline/lib/quad-grid.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import {
  cellOfPlan, cellsTouched, commonSquare, geometryMeetsRects, coversSquare, levelOf, loadWorldTree, pieceEvidence, readGenerated, scanTree, spotFolderName, spotFolderOf, spotIdOf,
  patchesToFile, squareOfPoints, squarePath, treeFailures, validateDecision, validateSearches, writeLists, writeSummaries,
} from "../pipeline/lib/world-tree.mjs";
import { prettyJson, sortJson } from "../pipeline/lib/util.mjs";
import { createHash } from "node:crypto";
import { temporaryDir } from "./helpers.mjs";

// A T2 corner within one level-14 tile, and a point on the two roots' boundary.
const SIX = { lon: lineLon(16,54614), lat:lineLat(16,47442) };
const FOUR = { lon: 0, lat:-40 };
const cellAt = (origin, p) => {
  const [lon, lat] = createProjection(origin).toLonLat(p);
  return cellOf(lat, lon).replace("+", "");
};

test("a spot's square: one cell; across a cell's border its L15 square; across a L15 border its L14; across a L14 border the root", () => {
  const six = createProjection(SIX);
  const four = createProjection(FOUR);
  // A cell is 180/65536° a side: about 233 m east and 305 m north here.
  const inOne = squareOfPoints(six, [[10, 10], [20, 30], [150, 200]]);
  assert.equal(levelOf(inOne), "cell");
  assert.equal(inOne, cellAt(SIX, [10, 10]));
  const acrossCell = squareOfPoints(six, [[10, 10], [300, 10]]);
  assert.equal(levelOf(acrossCell), "L15");
  assert.equal(acrossCell, "15/27307/23721");
  const acrossSix = squareOfPoints(six, [[-10, 10], [10, 10]]);
  assert.equal(levelOf(acrossSix), "L14");
  assert.equal(acrossSix, "14/13653/11860");
  assert.equal(squareOfPoints(four, [[-10, 10], [10, 10]]), "");
  assert.equal(levelOf(""), "root");
  // A line's points will do: a straight segment between two points of a square stays in it.
  assert.equal(commonSquare([CELL,CELL]),CELL);
  assert.equal(commonSquare([CELL,OTHER]),acrossCell);
  assert.equal(commonSquare([CELL,"16/70000/40000"]),"");
  assert.equal(squarePath(CELL),CELL);
  assert.equal(squarePath(""), "");
});

test("a spot's folder name is safe on any file system and reversible; a name it does not write is no spot's", () => {
  for (const id of ["tunnel_mouth:w12:end", "road_under_structure:w1:w2:2", "ground_moved_too_far:null", "odd_water:r7", "x:a.b/C d%"]) {
    const name = spotFolderName(id);
    assert.match(name, /^[a-z0-9_.%A-F-]+$/u, name);
    assert.ok(!name.includes(":") && !name.includes("/"), name);
    assert.equal(spotIdOf(name), id);
  }
  assert.equal(spotFolderName("tunnel_mouth:w12:end"), "tunnel_mouth.w12.end");
  for (const name of ["Tunnel_mouth.w1", "tunnel_mouth.w%31", "tunnel_mouth:w1", "w1", "a.b%2"]) assert.equal(spotIdOf(name), null, name);
});

// A made-up tree: frame.json and the given files, { path: content }.
function writeTree(files, origin = SIX) {
  const root = temporaryDir();
  mkdirSync(join(root,"selections/test-place"),{recursive:true});
  writeFileSync(join(root, "selections/test-place/frame.json"), JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "test-place", origin }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    if (path.endsWith("/profile.json")) writeFileSync(join(root,path,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin}));
    if (path.startsWith("15/") && /\/(spots|decks|pieces|buildings)\//u.test(path))
      writeFileSync(join(root,path,"..","coverage.json"),JSON.stringify([CELL,OTHER]));
    writeFileSync(join(root, path), typeof content === "string" ? content : JSON.stringify(content));
  }
  return root;
}
// The same, its texts written byte for byte (an image's first bytes).
function writeTreeBytes(files) {
  const root = writeTree({});
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    if (path.endsWith("/profile.json")) writeFileSync(join(root,path,"..","frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin}));
    if (path.startsWith("15/") && /\/(spots|decks|pieces|buildings)\//u.test(path))
      writeFileSync(join(root,path,"..","coverage.json"),JSON.stringify([CELL,OTHER]));
    writeFileSync(join(root, path), typeof content === "string" ? Buffer.from(content, "latin1") : JSON.stringify(content));
  }
  return root;
}
const CELL = cellAt(SIX, [10, 10]);
const OTHER = cellAt(SIX, [300, 10]);

test("a folder in the wrong square fails, naming the right one; a notes-only folder whose spot is gone fails; a stale decision names its folder", () => {
  const right = squarePath(CELL);
  const root = writeTree({
    // Filed in its cell, but the wall crosses into the next: its L15 square.
    [`${right}/spots/retaining_wall.w5/decision.json`]: { spot: "retaining_wall:w5", decision: "accept", size_m: 3 },
    [`${right}/spots/tunnel_mouth.w9.end/notes.md`]: "looked at\n",
    [`${squarePath(commonSquare([CELL, OTHER]))}/spots/retaining_wall.w6/notes.md`]: "a note\n",
  });
  const tree = loadWorldTree(root, { origin: SIX, placeId: "test-place", placeCells: [CELL, OTHER] });
  const spots = [{ id: "retaining_wall:w5", square: commonSquare([CELL, OTHER]) }, { id: "retaining_wall:w6", square: commonSquare([CELL, OTHER]) }];
  const { failures, notChecked } = treeFailures(tree, { spots, pieces: [], graded: true });
  assert.deepEqual(notChecked, []);
  assert.equal(failures.length, 2, failures.join("\n"));
  assert.ok(failures[0].includes(`the folder ${right}/spots/retaining_wall.w5 is in the wrong square`) && failures[0].endsWith(`move it to ${squarePath(commonSquare([CELL, OTHER]))}/spots/retaining_wall.w5`), failures[0]);
  assert.match(failures[1], /tunnel_mouth\.w9\.end: the build no longer finds the spot tunnel_mouth:w9:end .*remove the folder/u);
  // A build that does not grade only reports a folder it does not find.
  assert.equal(treeFailures(tree, { spots: [{ id: "retaining_wall:w5", square: CELL }, { id: "retaining_wall:w6", square: commonSquare([CELL, OTHER]) }], pieces: [], graded: false }).failures.length, 0);
  // A cut-down build that does not build every cell of the folder's square
  // does not judge a folder whose spot it does not find: not checked, never
  // "remove" (docs/WORLD.md, Cut-down builds).
  const covers = coversSquare([CELL, OTHER], [OTHER]);
  assert.deepEqual([covers(CELL), covers(OTHER), covers(commonSquare([CELL, OTHER])), coversSquare([CELL, OTHER], [CELL, OTHER])(commonSquare([CELL, OTHER]))], [false, true, false, true]);
  const cut = treeFailures(tree, { spots, pieces: [], graded: true, covers });
  assert.equal(cut.failures.length, 1);
  assert.match(cut.notChecked[0], /tunnel_mouth\.w9\.end: not checked in this build/u);
  assert.ok(!/remove/u.test(cut.notChecked[0]));
  assert.equal(spotFolderOf("", "retaining_wall:w5"), "spots/retaining_wall.w5");
});

test("a building's folder in the wrong square, or whose coverage leaves out a cell its outline touches, fails: a block of that cell would be built without it", () => {
  const square = squarePath(commonSquare([CELL, OTHER]));
  const tree = loadWorldTree(writeTree({ [`${square}/buildings/w1/look.json`]: {}, [`${squarePath(CELL)}/buildings/w2/look.json`]: {} }), { origin: SIX, placeId: "test-place", placeCells: [CELL, OTHER] });
  const failuresOf = (one, two) => treeFailures(tree, { spots: [], pieces: [], buildings: [{ key: "w1", cells: one }, { key: "w2", cells: two }], graded: true }).failures;
  assert.deepEqual(failuresOf([OTHER, CELL], [CELL]), []);
  const third = cellAt(SIX, [10, 310]);
  assert.match(failuresOf([CELL, OTHER, third], [CELL])[0], /w1.coverage\.json names .*, but the building w1's outline touches .*: write those/u);
  assert.match(failuresOf([CELL, OTHER], [CELL, OTHER])[0], /buildings\/w2 is in the wrong square/u);
});

test("a piece's folder in the wrong square fails, naming the right one", () => {
  const root = writeTree({
    [`${squarePath(CELL)}/pieces/portal/piece.json`]: { id: "portal" },
    [`${squarePath(CELL)}/pieces/portal/evidence.json`]: [],
    [`${squarePath(CELL)}/spots/tunnel_mouth.w1.end/decision.json`]: { spot: "tunnel_mouth:w1:end", decision: "piece", piece: "portal", max_move_m: 2 },
  });
  const tree = loadWorldTree(root, { origin: SIX, placeId: "test-place", placeCells: [CELL] });
  const { failures: [failure] } = treeFailures(tree, { spots: [{ id: "tunnel_mouth:w1:end", square: CELL }], pieces: [{ id: "portal", square: commonSquare([CELL, OTHER]) }], graded: true });
  assert.ok(failure.endsWith(`move it to ${squarePath(commonSquare([CELL, OTHER]))}/pieces/portal`), failure);
});

test("one decision per file: decisions live in their spots' folders, each file one decision, and two agents' spots never share a file", () => {
  const files = {
    [`${squarePath(CELL)}/spots/retaining_wall.w1/decision.json`]: { spot: "retaining_wall:w1", decision: "accept", size_m: 3 },
    [`${squarePath(OTHER)}/spots/retaining_wall.w2/decision.json`]: { spot: "retaining_wall:w2", decision: "accept", size_m: 4 },
  };
  const tree = loadWorldTree(writeTree(files), { origin: SIX, placeId: "test-place", placeCells: [CELL, OTHER] });
  assert.deepEqual(tree.decisions, { "retaining_wall:w1": { decision: "accept", size_m: 3 }, "retaining_wall:w2": { decision: "accept", size_m: 4 } });
  // Each spot's hand-written file is its own path: no two spots' decisions in one file.
  const paths = [...tree.spotFolders.values()].map((f) => f.decision);
  assert.equal(new Set(paths).size, paths.length);
  // A decision.json holding several spots' decisions is refused (one decision, its spot the folder's).
  assert.throws(() => loadWorldTree(writeTree({ [`${squarePath(CELL)}/spots/retaining_wall.w1/decision.json`]: { spot: "retaining_wall:w1", "retaining_wall:w1": { decision: "accept" }, "retaining_wall:w2": { decision: "accept" } } }), { origin: SIX, placeId: "test-place", placeCells: [CELL] }), /needs a decision/u);
  // A decision names its own spot: one copied into another spot's folder, or naming none, is refused.
  assert.throws(() => loadWorldTree(writeTree({ [`${squarePath(CELL)}/spots/retaining_wall.w1/decision.json`]: { spot: "retaining_wall:w2", decision: "accept" } }), { origin: SIX, placeId: "test-place", placeCells: [CELL] }), /"spot" must be the spot whose folder holds it, "retaining_wall:w1", not "retaining_wall:w2"/u);
  assert.throws(() => loadWorldTree(writeTree({ [`${squarePath(CELL)}/spots/retaining_wall.w1/decision.json`]: { decision: "accept" } }), { origin: SIX, placeId: "test-place", placeCells: [CELL] }), /"spot" must be the spot whose folder holds it/u);
  // One spot in two folders is refused, naming both.
  assert.throws(() => loadWorldTree(writeTree({ ...files, [`${squarePath(commonSquare([CELL, OTHER]))}/spots/retaining_wall.w1/notes.md`]: "x\n" }), { origin: SIX, placeId: "test-place", placeCells: [CELL, OTHER] }), /Duplicate spots retaining_wall:w1/u);
  // Folders outside the place's squares are not read (another place's).
  const away = cellAt(SIX, [3000, 3000]);
  assert.deepEqual(loadWorldTree(writeTree(files), { origin: SIX, placeId: "test-place", placeCells: [away] }).decisions, {});
});

test("the tree's own shape: its frame is the place's, its folders and files the tree's, no image anywhere", () => {
  assert.throws(() => loadWorldTree(writeTree({}, FOUR), { origin: SIX, placeId: "test-place", placeCells: [CELL] }), /is not the place's/u);
  // One tree, one place: a frame naming another place, or none, is refused.
  assert.throws(() => loadWorldTree(writeTree({}), { origin: SIX, placeId: "other-place", placeCells: [CELL] }), /other-place.*no frame/u);
  const nameless = writeTree({});
  writeFileSync(join(nameless, "selections/test-place/frame.json"), JSON.stringify({ format: "world-harness/world-frame", version: 1, origin: SIX }));
  assert.throws(() => loadWorldTree(nameless, { origin: SIX, placeId: "test-place", placeCells: [CELL] }), /expected selection test-place/u);
  const bad = {
    "a stray file in a cell": { [`${squarePath(CELL)}/decision.json`]: { decision: "accept" } },
    "a folder that is no square": { [`${squarePath(CELL)}/extra/notes.md`]: "x" },
    "a spot folder with a colon's id unencoded": { [`${squarePath(CELL)}/spots/retaining-wall/notes.md`]: "x" },
    "an empty spot folder's stray file": { [`${squarePath(CELL)}/spots/retaining_wall.w1/photo.txt`]: "x" },
    "an image in a piece's folder": { [`${squarePath(CELL)}/pieces/p/piece.json`]: "{}", [`${squarePath(CELL)}/pieces/p/ref.jpg`]: "x" },
    "a piece without piece.json": { [`${squarePath(CELL)}/pieces/p/notes.md`]: "x" },
  };
  for (const [name, files] of Object.entries(bad)) assert.ok(scanTree(writeTree(files)).problems.length > 0, name);
  const image = scanTree(writeTree(bad["an image in a piece's folder"])).problems;
  assert.match(image[0], /ref\.jpg: an image \(the tree holds text only/u);
  // git's own files at the root are let be; any other hidden file or folder, a symbolic link, a renamed image, is named.
  assert.deepEqual(scanTree(writeTree({ ".git/HEAD": "ref", ".gitignore": "x" })).problems, []);
  // What an operating system leaves in folders on its own is let be, anywhere.
  assert.match(scanTree(writeTree({ [`${squarePath(CELL)}/Thumbs.db`]: "x" })).problems[0], /Thumbs\.db: a Windows thumbnail cache .*delete it/u);
  assert.deepEqual(scanTree(writeTree({ ".DS_Store": "x", [`${squarePath(CELL)}/spots/retaining_wall.w1/.DS_Store`]: "x", [`${squarePath(CELL)}/spots/retaining_wall.w1/notes.md`]: "x", [`${squarePath(CELL)}/pieces/p/piece.json`]: "{}", [`${squarePath(CELL)}/pieces/p/desktop.ini`]: "x" })).problems, []);
  // Text that starts like an image's magic letters is no image: an image's header is read whole.
  const texts = { "BMW lot by the wall\n": "a BMP's letters", "GIF8 is a format\n": "a GIF's", "II*, a note\n": "a TIFF's", "RIFF and WEBP\n": "a WebP's" };
  for (const [text, what] of Object.entries(texts)) assert.deepEqual(scanTree(writeTreeBytes({ [`${squarePath(CELL)}/spots/retaining_wall.w1/notes.md`]: text })).problems, [], what);
  // A real bitmap's header (file size, pixel offset, header size) and a GIF's are refused.
  const bmp = Buffer.alloc(70);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(70, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  assert.match(scanTree(writeTreeBytes({ [`${squarePath(CELL)}/spots/retaining_wall.w1/notes.md`]: bmp.toString("latin1") })).problems[0], /notes\.md: an image/u);
  // One whose size field is 0, as some writers leave it, too.
  bmp.writeUInt32LE(0, 2);
  assert.match(scanTree(writeTreeBytes({ [`${squarePath(CELL)}/spots/retaining_wall.w1/notes.md`]: bmp.toString("latin1") })).problems[0], /notes\.md: an image/u);
  assert.match(scanTree(writeTreeBytes({ [`${squarePath(CELL)}/spots/retaining_wall.w1/notes.md`]: "GIF89a\x01\x00\x01\x00" })).problems[0], /notes\.md: an image/u);
  const dec = { spot: "retaining_wall:w1", decision: "accept" };
  const refused = {
    "a hidden file": [{ ".notes": "x" }, /\.notes: a hidden file or folder/u],
    "a hidden image": [{ [`${squarePath(CELL)}/.photo.jpg`]: "x" }, /\.photo\.jpg: a hidden file/u],
    "a hidden folder with a decision": [{ [`${squarePath(CELL)}/.spots/retaining_wall.w1/decision.json`]: dec }, /\.spots: a hidden file or folder/u],
    "a temporary file of an interrupted build": [{ [`${squarePath(CELL)}/.open.json.123.tmp`]: "x" }, /a temporary file left by an interrupted build/u],
    "an invalid grid address": [{ "XX22/spots/retaining_wall.w1/decision.json": dec }, /XX22\/: not a folder of the tree/u],
    "a first pair past the globe (latitude digit 9th of 9 and beyond)": [{ "F222/spots/retaining_wall.w1/decision.json": dec }, /F222\/: not a folder/u],
    "a lower-case square": [{ [`${"invalid"}/spots/retaining_wall.w1/decision.json`]: dec }, /not a folder of the tree/u],
    "a colon escaped": [{ [`${squarePath(CELL)}/spots/retaining_wall%3Aw1/decision.json`]: dec }, /not a spot's folder/u],
    "an image renamed .txt in a piece": [{ [`${squarePath(CELL)}/pieces/p/piece.json`]: "{}", [`${squarePath(CELL)}/pieces/p/photo.txt`]: "\x89PNG\r\n\x1a\n" }, /photo\.txt: an image/u],
    "a JPEG named notes.md in a spot": [{ [`${squarePath(CELL)}/spots/retaining_wall.w1/notes.md`]: "\xff\xd8\xff\xe0" }, /notes\.md: an image/u],
  };
  for (const [name, [files, why]] of Object.entries(refused)) {
    const problems = scanTree(writeTreeBytes(files)).problems;
    assert.ok(problems.some((p) => why.test(p)), `${name}: ${problems.join("; ")}`);
  }
  for (const target of ["decision.json", "piece.json"]) {
    const root = writeTree({ "elsewhere.json": "{}", [`${squarePath(CELL)}/pieces/p/evidence.json`]: [] });
    const at = target === "decision.json" ? `${squarePath(CELL)}/spots/retaining_wall.w1/decision.json` : `${squarePath(CELL)}/pieces/p/piece.json`;
    mkdirSync(join(root, at, ".."), { recursive: true });
    symlinkSync(join(root, "elsewhere.json"), join(root, at));
    assert.ok(scanTree(root).problems.some((p) => p.startsWith(`${at}: a symbolic link`)), target);
  }
});

// Restated from tests/place.test.mjs (a decision in the place file then,
// one decision.json now): each case fails validateDecision.
test("a decision's own checks: its fields, an accept's size and patches, a piece decision's piece and max_move_m", () => {
  validateDecision({ decision: "accept", reason: "rebuilt since the survey", date: "2026-11-13" }, "d");
  validateDecision({ decision: "accept", size_m: 4, patches: [{ lon_lat: [-29.9312, 40.0126], size_m: 4, lon_lat_box: [-29.9313, 40.0125, -29.9311, 40.0127], excess_m3: 61.4, by: ["w7"] }, { lon_lat: [-29.9307, 40.0124], size_m: 2.6, lon_lat_box: [-29.9307, 40.0124, -29.9307, 40.0124], excess_m3: 0.15, by: ["w7", null] }] }, "d");
  validateDecision({ decision: "piece", piece: "p", max_move_m: 3 }, "d", new Set(["p"]));
  const patch = { lon_lat: [-29.9, 40.1], size_m: 4, lon_lat_box: [-29.91, 40.09, -29.89, 40.11], excess_m3: 3, by: ["w2"] };
  const cases = {
    "a decision without one": { reason: "rebuilt" },
    "decisions as a list": ["accept"],
    "a decision with an unknown field": { decision: "accept", by: "me" },
    "an accepted size below 0": { decision: "accept", size_m: -1 },
    "accepted patches that are not a list": { decision: "accept", size_m: 4, patches: { lon_lat: [-29.9, 40.1], size_m: 4 } },
    "an accepted patch without its point": { decision: "accept", size_m: 4, patches: [{ size_m: 4 }] },
    "an accepted patch with an unknown field": { decision: "accept", size_m: 4, patches: [{ ...patch, id: 1 }] },
    "an accepted patch still giving its area": { decision: "accept", size_m: 4, patches: [{ ...patch, area_m2: 3 }] },
    "an accepted patch whose size is not a positive number": { decision: "accept", size_m: 4, patches: [{ ...patch, size_m: 0 }] },
    "an accepted patch without its box": { decision: "accept", size_m: 4, patches: [{ lon_lat: [-29.9, 40.1], size_m: 4, excess_m3: 3, by: ["w2"] }] },
    "an accepted patch whose box is not four numbers": { decision: "accept", size_m: 4, patches: [{ ...patch, lon_lat_box: [-29.91, 40.09, -29.89] }] },
    "an accepted patch whose box is turned inside out": { decision: "accept", size_m: 4, patches: [{ ...patch, lon_lat_box: [-29.89, 40.09, -29.91, 40.11] }] },
    "an accepted patch without its excess": { decision: "accept", size_m: 4, patches: [{ lon_lat: [-29.9, 40.1], size_m: 4, lon_lat_box: [-29.91, 40.09, -29.89, 40.11], by: ["w2"] }] },
    "an accepted patch whose excess is negative": { decision: "accept", size_m: 4, patches: [{ ...patch, excess_m3: -1 }] },
    "an accepted patch without its causes": { decision: "accept", size_m: 4, patches: [{ lon_lat: [-29.9, 40.1], size_m: 4, lon_lat_box: [-29.91, 40.09, -29.89, 40.11], excess_m3: 3 }] },
    "an accepted patch whose causes are not a list of keys": { decision: "accept", size_m: 4, patches: [{ ...patch, by: "w2" }] },
    "a piece decision naming no piece of the tree": { decision: "piece", piece: "q", max_move_m: 3 },
  };
  for (const [name, entry] of Object.entries(cases)) assert.throws(() => validateDecision(entry, "d", new Set(["p"])), Error, name);
});

// A piece in world x, z, its parts labelled.
const PIECE = {
  format: "world-harness/piece", version: 2, id: "portal", footprint: [[0, -20], [20, -20], [20, 0], [0, 0]], max_move_m: 1,
  ground: [{ name: "floor", polygon: [[2, -2, null], [10, -2, null], [10, -10, null]], evidence: { guess: "level with the street, from the survey", settle: "a photo along the floor into the opening" } }],
  solids: [
    { name: "face", colour: "#808080", prism: { ring: [[12, -12], [14, -12], [14, -2], [12, -2]], bottom: 0, top: 8 }, evidence: { seen: { source: "a made-up street-level photo", date: "2025-06", shows: "a flat concrete face", inferred: "its height", settle: "a photo of the face with something of known size beside it" } } },
    { name: "wing", colour: "#808080", prism: { ring: [[2, -14], [4, -14], [4, -12], [2, -12]], bottom: 0, top: 3 }, evidence: { guess: "as the face, from the map's wall", settle: "a photo of the wing from the street" } },
  ],
};

test("photo evidence: every part seen or guessed, a guess only after looking; its photos-needed entries; the label's shape checked", () => {
  const projection = createProjection(SIX);
  validatePiece(PIECE);
  const searched = [{ source: "a made-up imagery service", checked: "2026-01-02", result: "nothing of the portal" }];
  const ok = pieceEvidence(PIECE, searched, projection, "a/b/pieces/portal");
  assert.deepEqual(ok.failures, []);
  // Each guess, and the face seen with its height inferred: each listed with what would settle it.
  assert.deepEqual(ok.photos.map((p) => [p.part, p.kind, p.label]), [['ground[0] "floor"', "ground", "guess"], ['solids[0] "face"', "solid", "seen, shape inferred"], ['solids[1] "wing"', "solid", "guess"]]);
  assert.deepEqual([ok.parts, ok.guessed, ok.inferred], [3, 2, 1]);
  assert.equal(ok.photos[1].inferred, "its height");
  assert.equal(ok.photos[1].settle, PIECE.solids[0].evidence.seen.settle);
  assert.deepEqual(ok.photos[2].at, [3, -13]);
  assert.equal(ok.photos[2].location, projection.toLonLat([3,13]).reverse().map(v=>Number(v.toFixed(9))).join(","));
  assert.deepEqual(ok.photos[2].searched, searched);
  // A search whose result is in doubt is asked for too.
  const doubt = [...searched, { source: "street-level imagery", checked: "2026-01-02", result: "two looks disagree", conflict: "one look saw the face, the other only the tunnel's inside", settle: "a dated photo of the face from the street" }];
  validateSearches(doubt, "e");
  const asked = pieceEvidence(PIECE, doubt, projection, "f").photos.find((p) => p.kind === "search");
  assert.deepEqual([asked.part, asked.label, asked.settle], ["evidence.json[1] (street-level imagery)", "evidence conflict to settle", doubt[1].settle]);
  assert.throws(() => validateSearches([{ ...doubt[1], settle: undefined }], "e"));
  // A part with neither: the piece and the part named.
  const unlabelled = structuredClone(PIECE);
  delete unlabelled.solids[0].evidence;
  assert.match(pieceEvidence(unlabelled, searched, projection, "f").failures[0], /the piece "portal": its solids\[0\] "face" has no evidence/u);
  // A guess without a search recorded; no evidence.json at all.
  assert.match(pieceEvidence(PIECE, [], projection, "f").failures[0], /guesses 2 parts but its evidence\.json records no source searched/u);
  assert.match(pieceEvidence(PIECE, null, projection, "f").failures[0], /has no evidence\.json in f/u);
  // All seen: no search needed past evidence.json itself, no photos needed.
  const seen = structuredClone(PIECE);
  for (const part of [...seen.ground, ...seen.solids]) part.evidence = { seen: { source: "x", date: "2025-06-01", shows: "it" } };
  assert.deepEqual(pieceEvidence(seen, [], projection, "f"), { failures: [], photos: [], parts: 3, guessed: 0, inferred: 0 });
  // The label's shape: validatePiece refuses a malformed one.
  for (const bad of [{ seen: { source: "x", date: "June 2025", shows: "it" } }, { seen: { source: "x", date: "2025-06", shows: "it", inferred: "its height" } }, { seen: { source: "x", date: "2025-06", shows: "it", settle: "a photo" } }, { seen: { source: "x", date: "2025-06" } }, { guess: "why" }, { guess: "why", settle: "what", seen: {} }, { photo: "ref.jpg" }, "seen"]) {
    assert.ok(evidenceFault(bad) != null, JSON.stringify(bad));
    const p = structuredClone(PIECE);
    p.solids[0].evidence = bad;
    assert.throws(() => validatePiece(p), Error, JSON.stringify(bad));
  }
});

test("the cells a spot touches: its points, every segment's cells, a footprint's inside", () => {
  const projection = createProjection(SIX);
  const a = cellAt(SIX, [10, 10]);
  const east = cellAt(SIX, [300, 10]);
  const between = cellAt(SIX, [500, 10]);
  const far = cellAt(SIX, [750, 10]);
  assert.deepEqual(cellsTouched(projection, { points: [[10, 10]] }), [a]);
  // A point exactly on a cell's west edge (this origin's meridian is one): the same cell as its square's.
  assert.deepEqual(cellsTouched(projection, { points: [[0, 10]] }), [cellOfPlan(projection, [0, 10])]);
  assert.equal(cellOfPlan(projection, [0, 10]), a);
  // A line from one cell to the third east of it (cells about 233 m wide here) passes the two between.
  assert.equal(new Set([a, east, between, far]).size, 4);
  assert.deepEqual(cellsTouched(projection, { lines: [[[10, 10], [750, 10]]] }), [a, east, between, far].sort());
  // A footprint holding a whole cell inside it touches it.
  assert.ok(cellsTouched(projection, { rings: [[[-5, -5], [700, -5], [700, 300], [-5, 300]]] }).includes(east));
});

test("a geometry meets some rectangles (the grid cells a cut-down build builds, plan metres): a point in one or on its side, a line crossing one with no point in it, a ring round one or inside one; nothing else", () => {
  const rects = [[0, 0, 100, 50], [300, 0, 400, 50]];
  const meets = (geometry) => geometryMeetsRects(geometry, rects);
  assert.equal(meets({ points: [[50, 25]] }), true);
  assert.equal(meets({ points: [[100, 50]] }), true, "on a corner");
  assert.equal(meets({ points: [[150, 25]] }), false);
  assert.equal(meets({ ground: [[[150, 25], [350, 25]]] }), true, "ground points: the second in the east rectangle");
  assert.equal(meets({ ground: [[[150, 25], [250, 25]]] }), false, "ground is points, not a line between them");
  assert.equal(meets({ lines: [[[-10, 60], [50, -10]]] }), true, "crosses the west rectangle's corner, no point in it");
  assert.equal(meets({ lines: [[[150, -10], [150, 60], [250, 60]]] }), false);
  assert.equal(meets({ lines: [[[200, 25], [450, 25]]] }), true);
  assert.equal(meets({ rings: [[[-10, -10], [110, -10], [110, 60], [-10, 60]]] }), true, "a ring round the west rectangle");
  assert.equal(meets({ rings: [[[310, 10], [320, 10], [320, 20], [310, 20]]] }), true, "a ring inside the east one");
  assert.equal(meets({ rings: [[[120, 10], [280, 10], [280, 40], [120, 40]]] }), false, "a ring between them");
  assert.equal(meets({}), false);
});

test("the lists: each cell's spots wherever filed, summaries from every cell's list, deterministic, a hand edit refused", () => {
  const root = temporaryDir();
  const spot = (id, status, square, cells, extra = {}) => ({ id, kind: id.split(":")[0], status, square, cells, folder: spotFolderOf(square, id), has_folder: false, size_m: 1, at: [0, 0], location: "x", ...extra });
  const spots = [
    spot("retaining_wall:w1", "failing", CELL, [CELL], { failing: "past the limit" }),
    spot("retaining_wall:w2", "open", commonSquare([CELL, OTHER]), [CELL, OTHER]),
    spot("tunnel_mouth:w3:end", "piece", OTHER, [OTHER], { has_folder: true }),
  ];
  const pieces = [{ id: "portal", square: OTHER, folder: `${squarePath(OTHER)}/pieces/portal`, cells: [OTHER], parts: 3, guessed: 1 }];
  const photos = [{ piece: "portal", part: 'solids[1] "wing"', kind: "solid", index: 1, at: [3, -13], location: "x", guess: "g", settle: "s", searched: [], folder: "f" }];
  assert.deepEqual(writeLists(root, { cells: [CELL, OTHER], spots, pieces, photos }), []);
  const cellList = readGenerated(join(root, squarePath(CELL), "open.json"));
  assert.deepEqual(cellList.spots.map((s) => [s.id, s.status, s.level, s.filed_here]), [["retaining_wall:w1", "failing", "cell", true], ["retaining_wall:w2", "open", "L15", false]]);
  assert.deepEqual(cellList.photos_needed, []);
  const six = readGenerated(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"));
  assert.deepEqual(six.totals, { spots: 3, by_status: { failing: 1, open: 1, piece: 1 }, by_kind: { retaining_wall: 2, tunnel_mouth: 1 } });
  assert.deepEqual(six.filed_by_level, { cell: 2, "L15": 1 });
  assert.deepEqual(six.filed_here.map((s) => s.id), ["retaining_wall:w2"]);
  assert.deepEqual(six.worst_cells.map((c) => c.cell), [CELL, OTHER]);
  assert.equal(six.photos_needed.length, 1);
  const text = readFileSync(join(root, squarePath(CELL), "open.md"), "utf8");
  assert.match(text.split("\n")[0], /^<!-- Generated by the build .* Do not edit/u);
  assert.match(readFileSync(join(root, squarePath(CELL), "open.json"), "utf8").split("\n")[0], /^\{"generated": "Generated by the build/u);
  // The same lists again: the same bytes.
  const before = readFileSync(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"), "utf8");
  writeLists(root, { cells: [CELL, OTHER], spots, pieces, photos });
  assert.equal(readFileSync(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"), "utf8"), before);
  // A build of one cell keeps the other's list and recomputes the summaries from both.
  writeLists(root, { cells: [CELL], spots: spots.slice(0, 1), pieces: [], photos: [] });
  assert.deepEqual(readGenerated(join(root, squarePath(CELL), "open.json")).spots.map((s) => s.id), ["retaining_wall:w1"]);
  assert.equal(readGenerated(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json")).totals.spots, 3);
  // What the summary takes only from the other cell's list (an earlier
  // build's) is kept and marked so, naming the cell: the spot the rebuilt
  // cell no longer lists, the photo needed; the cell named at the top.
  const mixed = readGenerated(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"));
  assert.deepEqual(mixed.filed_here.map((e) => [e.id, e.from_earlier_build]), [["retaining_wall:w2", [OTHER]]]);
  assert.deepEqual(mixed.photos_needed.map((p) => p.from_earlier_build), [[OTHER]]);
  assert.deepEqual(mixed.earlier_build_cells, [{ cell: OTHER, build: { cells: 2, digest: mixed.earlier_build_cells[0].build.digest } }]);
  assert.match(readFileSync(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.md"), "utf8"), new RegExp(`\`retaining_wall:w2\`.*from an earlier build of cell ${OTHER}: may be out of date`, "u"));
  // Both cells rebuilt together: no mark.
  writeLists(root, { cells: [CELL, OTHER], spots, pieces, photos });
  assert.equal(readFileSync(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"), "utf8"), before);
  writeLists(root, { cells: [CELL], spots: spots.slice(0, 1), pieces: [], photos: [] });
  // A hand edit of a list not rebuilt is refused, naming it, and left out of the summaries.
  const other = join(root, squarePath(OTHER), "open.json");
  writeFileSync(other, readFileSync(other, "utf8").replace('"status": "piece"', '"status": "accepted"'));
  assert.equal(readGenerated(other), null);
  const failures = writeLists(root, { cells: [CELL], spots: spots.slice(0, 1), pieces: [], photos: [] });
  assert.equal(failures.length, 1);
  // The summaries above it are written without that cell, and say so at their top.
  const partial = readGenerated(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"));
  assert.deepEqual([partial.cells, partial.left_out.map((l) => l.cell)], [1, [OTHER]]);
  assert.match(readFileSync(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.md"), "utf8").split("\n")[3], new RegExp(`^\\*\\*Not complete: cell ${OTHER} left out \\(its list was open\\.json edited by hand`, "u"));
  assert.equal(readGenerated(join(root, "summary.json")).left_out.length, 1);
  assert.match(failures[0], new RegExp(`^${squarePath(OTHER)}/open\\.json was edited by hand .*take either side .*node pipeline/world-lists\\.mjs <tree>`, "u"));
  // Its Markdown too.
  writeLists(root, { cells: [CELL, OTHER], spots, pieces, photos });
  const md = join(root, squarePath(OTHER), "open.md");
  writeFileSync(md, `${readFileSync(md, "utf8")}a note\n`);
  assert.match(writeLists(root, { cells: [CELL], spots, pieces, photos })[0], /open\.md was edited by hand/u);
  writeLists(root, { cells: [CELL, OTHER], spots, pieces, photos });
  // A summary edited by hand (a merge resolved by hand) is refused and left as it is, by a build and by the command.
  const summaryPath = join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json");
  const merged = readFileSync(summaryPath, "utf8").replace('"spots": 3', '"spots": 4');
  writeFileSync(summaryPath, merged);
  assert.match(writeLists(root, { cells: [CELL], spots, pieces, photos })[0], /summary\.json was edited by hand .*take either side/u);
  assert.equal(readFileSync(summaryPath, "utf8"), merged);
  assert.match(writeSummaries(root)[0], /summary\.json was edited by hand/u);
  // Recovery: take either side (here: delete it) and run the command, which rewrites every summary from the cells' lists.
  rmSync(summaryPath);
  assert.deepEqual(writeSummaries(root), []);
  assert.equal(readGenerated(summaryPath).totals.spots, 3);
  // A full build removes the lists of a cell no longer in the place (only intact generated ones).
  writeLists(root, { cells: [CELL], spots: spots.slice(0, 1), pieces: [], photos: [], placeCells: [CELL] });
  assert.ok(!existsSync(join(root, squarePath(OTHER), "open.json")) && !existsSync(join(root, squarePath(OTHER), "open.md")));
  assert.equal(readGenerated(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json")).cells, 1);
  // Every generated file is written whole: no temporary file is left.
  assert.deepEqual(scanTree(root).problems, []);
});

test("a deck's hand profile: one folder a way, <square>/decks/<its map key>/profile.json, validated and read; anything else there refused, named; in the wrong square it fails, naming the right one", () => {
  const right = squarePath(CELL);
  const profile = (way) => ({ format: "world-harness/deck-profile", version: 1, way, line_digest: `sha256:${"0".repeat(32)}`, stations: [[0, 10, "guess", "made up"], [4, 10.2, "measured", "made up"]], sources: ["a made-up record"] });
  const tree = loadWorldTree(writeTree({ [`${right}/decks/w7/profile.json`]: profile("w7") }), { origin: SIX, placeId: "test-place", placeCells: [CELL] });
  assert.deepEqual([...tree.deckProfiles.keys()], ["w7"]);
  assert.deepEqual([tree.deckProfiles.get("w7").folder, tree.deckProfiles.get("w7").body.way], [`${right}/decks/w7`, "w7"]);
  // Outside the place's squares: found, not read.
  assert.deepEqual([...loadWorldTree(writeTree({ [`${squarePath(OTHER)}/decks/w7/profile.json`]: profile("w7") }), { origin: SIX, placeId: "test-place", placeCells: [CELL] }).deckProfiles.keys()], []);
  const refused = (files) => () => loadWorldTree(writeTree(files), { origin: SIX, placeId: "test-place", placeCells: [CELL] });
  assert.throws(refused({ [`${right}/decks/w7/profile.json`]: profile("w8") }), new RegExp(`${right}/decks/w7/profile.json: it is the profile of w8, in the folder of w7 \\(a deck profile's folder is named by its way's map key\\)`, "u"));
  assert.throws(refused({ [`${right}/decks/w7/profile.json`]: { ...profile("w7"), version: 0 } }), /decks\/w7\/profile\.json: version 0 of the deck profile; this harness reads version 1 only/u);
  assert.throws(refused({ [`${right}/decks/w7/notes.txt`]: "x\n", [`${right}/decks/w7/profile.json`]: profile("w7") }), /decks\/w7\/notes\.txt: a deck profile's folder holds profile\.json, frame\.json and optional coverage\.json/u);
  assert.throws(refused({ [`${right}/decks/bridge/profile.json`]: profile("w7") }), /decks\/bridge: not a deck profile's folder \(a folder named by its way's map key, as w123\)/u);
  assert.throws(refused({ [`${right}/decks/w7/other.json`]: {} }), /decks\/w7: no profile\.json/u);
  assert.throws(refused({ [`${right}/decks/w7/profile.json`]: profile("w7"), [`${squarePath(commonSquare([CELL, OTHER]))}/decks/w7/profile.json`]: profile("w7") }), /Duplicate deckProfiles w7/u);
  // Filed in its cell, its line in the L15 square: fails, naming the right folder.
  const checked = treeFailures(tree, { spots: [], pieces: [], deckProfiles: [{ key: "w7", square: commonSquare([CELL, OTHER]) }], graded: true });
  assert.deepEqual(checked.failures, [`the folder ${right}/decks/w7 is in the wrong square: the deck w7's line in the place lies in the L15 square ${commonSquare([CELL, OTHER])}; move it to ${squarePath(commonSquare([CELL, OTHER]))}/decks/w7`]);
});

// An accept's patches in a decision.json are [lon, lat] (the projection
// design, ticket 1): "lon_lat" its peak, "lon_lat_box" [west, south, east,
// north] its extent; the tree gives the build each in world x, z (east,
// south) by the place's projection, and todo.json's to_accept is written
// back in the file's form (patchesToFile). The old "at" and "box", plan
// x, z, are refused by name.
test("an accept's patches are lon/lat in the file, plan x, z in the build; the old at and box are refused by name", () => {
  const projection = createProjection(SIX);
  const ll = ([x, z]) => projection.toLonLat([x, -z]);
  // A patch as the build lists it (world x, z) and as to_accept gives it.
  const listed = { at: [120.5, -40.25], size_m: 3.2, box: [110, -52.5, 131, -30], excess_m3: 4.5, by: ["w7", null] };
  const [file] = patchesToFile([listed], projection);
  const r9 = (v) => Number(v.toFixed(9));
  assert.deepEqual(file, {
    lon_lat: ll(listed.at).map(r9), size_m: 3.2,
    lon_lat_box: [...ll([110, -30]).map(r9), ...ll([131, -52.5]).map(r9)], excess_m3: 4.5, by: ["w7", null],
  });
  validateDecision({ decision: "accept", size_m: 4, patches: [file] }, "d");
  // Read through the tree: back in world x, z, within the 9 decimals' rounding.
  const files = { [`${squarePath(CELL)}/spots/retaining_wall.w1/decision.json`]: { spot: "retaining_wall:w1", decision: "accept", size_m: 4, patches: [file] } };
  const tree = loadWorldTree(writeTree(files), { origin: SIX, placeId: "test-place", placeCells: [CELL] });
  const [patch] = tree.decisions["retaining_wall:w1"].patches;
  assert.deepEqual(Object.keys(patch).sort(), ["at", "box", "by", "excess_m3", "size_m"]);
  const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1.2e-4);
  assert.ok(near(patch.at, listed.at) && near(patch.box, listed.box), `${JSON.stringify(patch)} read back, ${JSON.stringify(listed)} written`);
  assert.deepEqual([patch.size_m, patch.excess_m3, patch.by], [3.2, 4.5, ["w7", null]]);
  // The old form: refused by name, in a decision and in a tree.
  assert.throws(() => validateDecision({ decision: "accept", size_m: 4, patches: [listed] }, "d"), /d: patches\[0\] gives "at" and "box", plan x, z .* "lon_lat" and "lon_lat_box"/u);
  assert.throws(() => loadWorldTree(writeTree({ [`${squarePath(CELL)}/spots/retaining_wall.w1/decision.json`]: { spot: "retaining_wall:w1", decision: "accept", size_m: 4, patches: [listed] } }), { origin: SIX, placeId: "test-place", placeCells: [CELL] }), /retaining_wall\.w1\/decision\.json: patches\[0\] gives "at" and "box", plan x, z/u);
  // A box turned inside out, or a point off the Earth: refused.
  assert.throws(() => validateDecision({ decision: "accept", size_m: 4, patches: [{ ...file, lon_lat_box: [file.lon_lat_box[2], file.lon_lat_box[1], file.lon_lat_box[0], file.lon_lat_box[3]] }] }, "d"), /lon_lat_box/u);
  assert.throws(() => validateDecision({ decision: "accept", size_m: 4, patches: [{ ...file, lon_lat: [612.5, 1403.5] }] }, "d"), /lon_lat/u);
});

// The cell lists carry each entry's place as [lon, lat] ("at", 9
// decimals; version 3). A list of an older version holds plan x, z there:
// a summary refuses it by name and leaves it out, as it does a list
// edited by hand.
test("a cell list from before lon/lat (version 2: its at in plan x, z) is refused by name and left out of the summaries", () => {
  const root = temporaryDir();
  const spot = (id, cells) => ({ id, kind: id.split(":")[0], status: "open", square: CELL, cells, folder: spotFolderOf(CELL, id), has_folder: false, size_m: 1, at: [-29.94, 40.301], location: "x" });
  assert.deepEqual(writeLists(root, { cells: [CELL, OTHER], spots: [spot("retaining_wall:w1", [CELL]), spot("retaining_wall:w2", [OTHER])], pieces: [], photos: [] }), []);
  const path = join(root, squarePath(OTHER), "open.json");
  const body = readGenerated(path);
  assert.equal(body.version, 3);
  // Written as an older build wrote it: version 2, its digest intact.
  const old = { ...body, version: 2, spots: body.spots.map((s) => ({ ...s, at: [300, -10] })) };
  const text = prettyJson(sortJson(old));
  const by = readFileSync(path, "utf8").split("\n")[0].match(/^\{"generated": ("[^"]*"),/u)[1];
  writeFileSync(path, `{"generated": ${by}, "digest": "sha256:${createHash("sha256").update(text).digest("hex")}",\n${text.slice(2)}`);
  assert.equal(readGenerated(path).version, 2, "the old list reads as generated, intact");
  const failures = writeSummaries(root);
  assert.equal(failures.length, 1);
  assert.match(failures[0], new RegExp(`^${squarePath(OTHER)}/open\\.json: a cell list of version 2, its places in plan x, z .*rebuild its cell`, "u"));
  const six = readGenerated(join(root, squarePath(commonSquare([CELL, OTHER])), "summary.json"));
  assert.deepEqual([six.cells, six.left_out.map((l) => l.cell)], [1, [OTHER]]);
});
