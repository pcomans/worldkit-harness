// Hand-made pieces (pieces.mjs, docs/PIECES.md) on synthetic cases: the
// solids closed and facing out; the footprint owning the field's ground
// (the piece's patches, the survey off them, no graded or brushed move
// inside, no patch of large moves found there); the join with the ground
// round it checked; the piece decision (unsolved.mjs) holding only while
// its piece holds the spot and nothing past the limit lies outside it;
// the place's pieces and piece decisions validated; the tile's pieces
// section read back.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { canonicalMultiPolygon, clipLine, pointInMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { gradedField } from "../pipeline/lib/ground-field.mjs";
import { cellOf } from "../pipeline/lib/quad-grid.mjs";
import { loadWorldTree } from "../pipeline/lib/world-tree.mjs";
import { ORIGIN } from "./fixtures/synthetic/place.mjs";
import { JOIN_SLOPE, STEP_SLOPE, checkFootprints, hides, patchHeight, pieceDecisionFailures, pieceGround, pieceMesh, pieceReplacements, pieceToFile, readPiece, touchedItems, validatePiece } from "../pipeline/lib/pieces.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { unsolvedSpots } from "../pipeline/lib/unsolved.mjs";
import { temporaryDir } from "./helpers.mjs";

// Signed volume and open edges of a mesh of triangles wound
// counter-clockwise from outside: a closed solid facing out has its own
// volume and no edge without its reverse.
function solidity(mesh) {
  let volume = 0;
  const edges = new Set();
  for (const g of mesh.groups) for (const [a, b, c] of g.triangles) {
    const [P, Q, R] = [a, b, c].map((v) => mesh.positions[v]);
    volume += (P[0] * (Q[1] * R[2] - Q[2] * R[1]) - P[1] * (Q[0] * R[2] - Q[2] * R[0]) + P[2] * (Q[0] * R[1] - Q[1] * R[0])) / 6;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) edges.add(`${mesh.positions[u]}|${mesh.positions[v]}`);
  }
  const open = [...edges].filter((e) => !edges.has(e.split("|").reverse().join("|"))).length;
  return { volume, open };
}

test("a piece's solids are closed and face out: prisms with flat and sloped tops, a face with a notch and a hole", () => {
  const cases = [
    [{ colour: "#808080", prism: { ring: [[0, 0], [2, 0], [2, 3], [0, 3]], bottom: 0, top: 1 } }, 6],
    // The same ring the other way round, its top sloped (1 to 2 m).
    [{ colour: "#808080", prism: { ring: [[0, 0], [0, 3], [2, 3], [2, 0]], bottom: 0, top: [1, 1, 2, 2] } }, 9],
    // A face 10 m along, 5 m high, 2 m deep, with an opening 4 × 3 m from the floor.
    [{ colour: "#808080", face: { from: [10, 0], to: [20, 0], outline: [[0, 0], [3, 0], [3, 3], [7, 3], [7, 0], [10, 0], [10, 5], [0, 5]], depth: 2 } }, (50 - 12) * 2],
    // A face along a diagonal with a hole 4 × 2 m.
    [{ colour: "#808080", inner_colour: "#101010", face: { from: [20, 0], to: [10, 5], outline: [[0, 0], [10, 0], [10, 5], [0, 5]], holes: [[[3, 1], [7, 1], [7, 3], [3, 3]]], depth: 2 } }, (50 - 8) * 2],
  ];
  for (const [solid, volume] of cases) {
    const mesh = pieceMesh({ solids: [solid] });
    const s = solidity(mesh);
    assert.ok(Math.abs(s.volume - volume) < 1e-6 * volume, `${JSON.stringify(solid)}: volume ${s.volume}, not ${volume} (negative: facing in)`);
    assert.equal(s.open, 0, JSON.stringify(solid));
  }
  // The hole's sides take its inner colour.
  const holed = pieceMesh({ solids: [cases[3][0]] });
  assert.deepEqual(holed.groups.map((g) => [g.colour, g.triangles.length]), [[[128, 128, 128], 24], [[16, 16, 16], 8]]);
});

// A synthetic tunnel's mouth: flat ground at 10 m up to x = 20 and a hill
// 8 m higher beyond it, risen within half a metre (the survey's smear of a
// portal's headwall); a road 6 m wide ending square at x = 20, its fit flat
// at 10.5 m (raised half a metre over the survey, so the build's ground on
// the road is not the survey). The road's anchors on the cells across its end pull the hill
// down (4 m at the field's first vertex past it), and the brush cuts into
// it: a patch past the limit.
const survey = (i, j) => (i <= 40 ? 10 : 18); // on a 0.5 m survey grid, x = i / 2
const surface = { vertexElevation: survey };
const GRID = 0.5;
const strip = [[[0, -3, 10.5], [20, -3, 10.5], [20, 3, 10.5]], [[0, -3, 10.5], [20, 3, 10.5], [0, 3, 10.5]]];
const fit = {
  ways: [{ source_key: "w1", width_m: 6 }],
  unbuilt: [],
  mesh: () => {
    const P = strip.flat();
    return { x: Float64Array.from(P.map((p) => p[0])), y: Float64Array.from(P.map((p) => p[1])), z: Float64Array.from(P.map((p) => p[2])), triangles: Uint32Array.from(P.map((_, k) => k)), triangleWay: ["w1", "w1"] };
  },
  heightAt: () => 10.5,
  surfaceAt: () => 10.5,
};
const clip = canonicalMultiPolygon([[[[-40, -40], [80, -40], [80, 40], [-40, 40]]]], { round: true });
const road = [[[0, -3], [20, -3], [20, 3], [0, 3]]];
// Plan [x, y] to a piece file's world [x, z].
const world = ([x, y]) => [x, -y];
const piece = (footprint, polygon) => ({
  format: "world-harness/piece", version: 2, id: "mouth", max_move_m: 50,
  footprint: footprint.map(world),
  ground: [{ name: "floor", polygon: polygon.map(([x, y, h]) => [...world([x, y]), h]) }],
  solids: [],
});
// The floor: from the footprint's edge over the road (the build's ground
// there, null every quarter metre: the fit's 10.5 m on the road and the
// cells its anchors reach, the survey's 10 m beside it) to 4 m into the
// hill at 10 m.
const FOOTPRINT = [[14, -12], [32, -12], [32, 12], [14, 12]];
const FLOOR = [[24, -6, 10], [24, 6, 10], ...Array.from({ length: 49 }, (_, k) => [14, 6 - k / 4, null])];
// Beside the floor the footprint's edge (x = 14) crosses the brush of the
// road's raise: aprons there, null all round, take the build's ground at
// the edge and the survey 0.75 m in (their null corners there read no
// ground outside), so the piece meets the ground round it all along.
const apron = (sign) => [...Array.from({ length: 24 }, (_, k) => [14, sign * (6.25 + k / 4), null]), [14.75, sign * 12, null], [14.75, sign * 6.25, null]];
const MET = [FLOOR, apron(1), apron(-1)];
const fieldWith = (pieces) => gradedField({ surface, gridM: GRID, fit, lines: { w1: [[0, 0], [20, 0]] }, roads: [road], clip, pieces: pieces.map((p) => pieceGround(p)) });
const at = (field, x, y) => field.vertexElevation(Math.round(x / field.gridM), Math.round(y / field.gridM));

test("without a piece, the road's end cuts the hill past the move limit (the case the piece is for)", () => {
  const field = fieldWith([]);
  const patches = field.movedPatches(2);
  assert.ok(patches.length > 0 && patches[0].move_m < -3, JSON.stringify(patches.map((p) => p.move_m)));
  assert.ok(patches[0].box[2] > 20, `the cut lies in the hill: ${patches[0].box}`);
});

test("inside its footprint the piece owns the ground: its patch's heights, the survey off it, nothing graded or brushed, no patch of large moves", () => {
  const p = { ...piece(FOOTPRINT, FLOOR), ground: MET.map((polygon, k) => ({ name: ["floor", "apron north", "apron south"][k], polygon: polygon.map(([x, y, h]) => [...world([x, y]), h]) })) };
  validatePiece(p);
  const field = fieldWith([p]);
  const footprint = [[FOOTPRINT]];
  let [onFloor, offFloor] = [0, 0];
  for (let x = 14.5; x < 32; x += 0.5) for (let y = -11.5; y < 12; y += 0.5) {
    const h = at(field, x, y);
    if (x <= 24 && Math.abs(y) <= 6) {
      // Between the fit at its edge and 10 m at its far side.
      assert.ok(h >= 10 - 1e-6 && h <= 10.5 + 1e-6, `on the floor at ${x}, ${y}: ${h}`);
      if (x === 24) assert.ok(Math.abs(h - 10) < 1e-6, `on the floor's far side at ${y}: ${h}`);
      onFloor += 1;
    } else if (!(x < 14.75 && Math.abs(y) > 6)) {
      assert.equal(h, survey(Math.round(x / GRID), 0), `off the floor and the aprons at ${x}, ${y}: the survey`);
      offFloor += 1;
    }
    assert.equal(field.kindAt([x, y]), "piece");
  }
  assert.ok(onFloor > 200 && offFloor > 1000, `${onFloor} on the floor, ${offFloor} off it`);
  // Along the road's middle it falls from the fit to 10 m without a bump.
  const middle = [];
  for (let x = 14; x <= 24; x += 0.5) middle.push(at(field, x, 0));
  assert.ok(Math.abs(middle[0] - 10.5) < 1e-6 && Math.abs(middle.at(-1) - 10) < 1e-6, JSON.stringify(middle));
  assert.ok(middle.every((h, k) => k === 0 || h <= middle[k - 1] + 1e-9), JSON.stringify(middle));
  // The hill is no longer cut: no patch past the limit anywhere.
  assert.deepEqual(field.movedPatches(2), []);
  // Nor is a piece's own move a large move anywhere it is asked for.
  assert.equal(field.largestMove([14, -12, 32, 12], () => true), null);
  // Its join: on the road the floor's null corners take the fit, beside it the aprons' the brush.
  const [{ id, join }] = field.pieces;
  assert.equal(id, "mouth");
  assert.ok(join.over === 0 && join.worst_slope <= JOIN_SLOPE, JSON.stringify(join));
  assert.ok(!pointInMultiPolygon([13, 0], footprint));
});

test("a ground patch's corners on a plane make that plane, whatever the polygon's shape; along an edge the height runs straight", () => {
  const plane = ([x, y]) => 3 + 0.1 * x - 0.05 * y;
  // An L-shaped patch with corners along its edges, as a floor's are.
  const ring = [[0, 0], [5, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10], [0, 5]];
  const patches = pieceGround(piece([[-1, -1], [11, -1], [11, 11], [-1, 11]], ring.map((p) => [...p, plane(p)]))).patches;
  for (const p of [[1, 1], [9, 3], [2, 9], [3.9, 3.9], [0.5, 7], [5, 0], [7, 4], [0, 2.5]]) {
    const { height } = patchHeight(patches, p, () => null);
    assert.ok(Math.abs(height - plane(p)) < 1e-9, `${p}: ${height}, not ${plane(p)}`);
  }
  assert.equal(patchHeight(patches, [7, 7], () => null), null, "outside the L");
  // Corners off a plane: along an edge, straight between its two corners.
  const bent = pieceGround(piece([[-1, -1], [11, -1], [11, 11], [-1, 11]], [[0, 0, 1], [10, 0, 3], [10, 10, 9], [0, 10, 0]])).patches;
  assert.ok(Math.abs(patchHeight(bent, [2.5, 0], () => null).height - 1.5) < 1e-9);
  assert.ok(Math.abs(patchHeight(bent, [10, 5], () => null).height - 6) < 1e-9);
});

test("a piece's footprint holds only its own ground: a cut outside it is still a patch past the limit", () => {
  // The footprint starts 2 m into the hill: the road's anchors across its
  // end and their brush lie outside it.
  const p = piece([[22, -12], [32, -12], [32, 12], [22, 12]], [[22, -6, 10], [24, -6, 10], [24, 6, 10], [22, 6, 10]]);
  const field = fieldWith([p]);
  const patches = field.movedPatches(2);
  assert.ok(patches.length > 0, "the cut outside the footprint is found");
  // Strictly inside: a field vertex on the footprint's edge is the ground round it.
  const inside = ([x, y]) => x > 22 && x < 32 && Math.abs(y) < 12;
  for (const patch of patches) for (let v = 0; v < patch.xy.length; v += 2) assert.ok(!inside([patch.xy[v], patch.xy[v + 1]]), `a patch vertex inside the footprint: ${patch.xy[v]}, ${patch.xy[v + 1]}`);
  assert.ok(patches.some((patch) => patch.xy.some((x, v) => v % 2 === 0 && x < 22 && x > 20)), "the cut before the footprint is found");
});

test("the brush does not pass through a piece: ground beyond a thin footprint keeps the survey", () => {
  // A footprint 2 m deep right past the road's end, wide enough that the
  // brush would have to go 12 m round it; it keeps the survey (no patch).
  const p = { ...piece([[20.5, -12], [22.5, -12], [22.5, 12], [20.5, 12]], []), ground: [] };
  const field = fieldWith([p]);
  for (const y of [-2, 0, 2]) {
    assert.equal(at(field, 21, y), 18, `inside at ${y}: the survey`);
    assert.equal(at(field, 23, y), 18, `beyond it at ${y}: the survey, not the road's cut`);
  }
  // Without it the cut reaches there.
  assert.ok(at(fieldWith([]), 23, 0) < 17.5);
});

test("the join: a floor whose edge does not meet the ground round it is a step the build names", () => {
  // The floor's edge at 11.5 m, a metre over the fit beside it and 1.5 m over the survey.
  const p = piece(FOOTPRINT, FLOOR.map(([x, y, h]) => [x, y, h ?? 11.5]));
  const [{ join }] = fieldWith([p]).pieces;
  assert.ok(join.worst_m > 0.9 && join.over > 0, JSON.stringify(join));
  assert.match(join.outside, /^(fit|brush|survey)/u, JSON.stringify(join));
  assert.ok(Math.abs(join.at[0] - 14) <= 0.5, `${join.at}`);
});

test("a piece decision holds while its piece's footprint touches the item and nothing past the limit lies outside it", () => {
  const item = (size) => ({ id: "tunnel_mouth:w1:end", kind: "tunnel_mouth", at: [20, 0], size_m: size, patches: [] });
  const decisions = { "tunnel_mouth:w1:end": { decision: "piece", piece: "mouth", max_move_m: 50 } };
  const touched = (ids, touches = []) => ({ pieces: { mouth: { touched: ids, touches } } });
  // Touched, nothing outside: decided, not failing.
  let todo = unsolvedSpots([item(0.4)], decisions, 2, touched(["tunnel_mouth:w1:end"]));
  assert.deepEqual(todo.failing, []);
  assert.equal(todo.items[0].status, "decided");
  // Touched, but a move past the limit outside the footprint: fails, said so.
  todo = unsolvedSpots([item(3)], decisions, 2, touched(["tunnel_mouth:w1:end"]));
  assert.equal(todo.failing.length, 1);
  assert.match(todo.failing[0].failing, /lies outside it/u);
  // The footprint no longer touches it (moved, or the map changed): fails.
  todo = unsolvedSpots([item(0.4)], decisions, 2, touched([]));
  assert.match(todo.failing[0].failing, /whose footprint does not touch it/u);
  // An accept's size or patches are no piece's: an accept without them still fails.
  todo = unsolvedSpots([item(3)], { "tunnel_mouth:w1:end": { decision: "accept" } }, 2, { pieces: {} });
  assert.match(todo.failing[0].failing, /states no size_m/u);
  // The spot gone: the decision is stale and fails.
  todo = unsolvedSpots([], decisions, 2, touched([]));
  assert.equal(todo.stale.length, 1);
  assert.ok(todo.stale[0].failing);
});

// Restated for the world tree (docs/WORLD.md): the place's pieces and
// decisions are its folders now, and loadWorldTree checks what
// validatePlace did.
// A piece that makes a spot fail which passes without it is named.
test("a spot a piece makes fail says so: without the piece it passes, with it not", () => {
  const wall = { id: "retaining_wall:w7", kind: "retaining_wall", at: [26, 4], size_m: 3, size_before_piece_m: 0.5, patches: [] };
  const todo = unsolvedSpots([wall], {}, 2, { pieces: { mouth: { touched: ["retaining_wall:w7"], touches: ["retaining_wall:w7"] } } });
  assert.match(todo.failing[0].failing, /without the piece "mouth" it passes \(size 0\.5 m\), with it 3 m: the piece makes it fail$/u);
  // Failing both ways: nothing said of the piece.
  const both = unsolvedSpots([{ ...wall, size_before_piece_m: 2.5 }], {}, 2, { pieces: { mouth: { touched: ["retaining_wall:w7"], touches: ["retaining_wall:w7"] } } });
  assert.doesNotMatch(both.failing[0].failing, /makes it fail/u);
});

test("a place's pieces: each named by a piece decision, each decision naming one of them, with no size or patches", () => {
  const cell = cellOf(ORIGIN.lat + 0.001, ORIGIN.lon + 0.001).replace("+", "");
  const good = () => ({
    pieces: { mouth: piece(FOOTPRINT, FLOOR) },
    decisions: { "tunnel_mouth.w1.end": { decision: "piece", piece: "mouth", max_move_m: 50, reason: "made by hand" } },
  });
  const load = ({ pieces, decisions }) => {
    const root = temporaryDir();
  mkdirSync(join(root, "selections", "test-place"),{recursive:true});
    writeFileSync(join(root, "selections", "test-place", "frame.json"), JSON.stringify({ format: "world-harness/world-frame", version: 1, place: "test-place", origin: ORIGIN }));
    const square = join(root, cell);
    for (const [id, file] of Object.entries(pieces)) {
      mkdirSync(join(square, "pieces", id), { recursive: true });
      if (file) writeFileSync(join(square, "pieces", id, "piece.json"), JSON.stringify(pieceToFile(file, createProjection(ORIGIN))));
    }
    for (const [name, decision] of Object.entries(decisions)) {
      mkdirSync(join(square, "spots", name), { recursive: true });
      writeFileSync(join(square, "spots", name, "decision.json"), JSON.stringify({ spot: name.replaceAll(".", ":"), ...decision }));
    }
    return loadWorldTree(root, { origin: ORIGIN, placeId: "test-place", placeCells: [cell] });
  };
  assert.deepEqual(Object.keys(load(good()).pieceFiles), ["mouth"]);
  const cases = {
    "a piece no decision names": (p) => { p.decisions = {}; },
    "a decision naming a piece the place does not list": (p) => { p.decisions["tunnel_mouth.w1.end"].piece = "other"; },
    "a piece decision with a size": (p) => { p.decisions["tunnel_mouth.w1.end"].size_m = 3; },
    "a piece decision without max_move_m": (p) => { delete p.decisions["tunnel_mouth.w1.end"].max_move_m; },
    "max_move_m on an accept": (p) => { p.decisions["tunnel_mouth.w1.end"] = { decision: "accept", size_m: 3, max_move_m: 3 }; },
    "a piece on an accept": (p) => { p.decisions["tunnel_mouth.w1.end"] = { decision: "accept", size_m: 3, piece: "mouth" }; },
    "a piece file missing": (p) => { p.pieces.mouth = null; },
    "a piece id with capitals": (p) => { p.pieces = { Mouth: piece(FOOTPRINT, FLOOR) }; p.decisions["tunnel_mouth.w1.end"].piece = "Mouth"; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = good();
    change(p);
    assert.throws(() => load(p), undefined, name);
  }
});

test("a piece file is checked: a patch's corner outside the footprint, a face's hole outside its outline, a prism without height", () => {
  validatePiece(piece(FOOTPRINT, FLOOR));
  const bad = {
    "a floor corner outside": piece(FOOTPRINT, [[10, -6, 10], [24, -6, 10], [24, 6, 10]]),
    "a hole outside": { ...piece(FOOTPRINT, FLOOR), solids: [{ colour: "#808080", face: { from: [0, 0], to: [10, 0], outline: [[0, 0], [10, 0], [10, 5], [0, 5]], holes: [[[8, 1], [12, 1], [12, 3]]], depth: 1 } }] },
    "a prism without height": { ...piece(FOOTPRINT, FLOOR), solids: [{ colour: "#808080", prism: { ring: [[0, 0], [1, 0], [1, 1]], bottom: 5, top: 5 } }] },
    "an unknown field": { ...piece(FOOTPRINT, FLOOR), mesh: "portal.glb" },
    "a colour by name": { ...piece(FOOTPRINT, FLOOR), solids: [{ colour: "grey", prism: { ring: [[0, 0], [1, 0], [1, 1]], bottom: 0, top: 1 } }] },
  };
  for (const [name, p] of Object.entries(bad)) assert.throws(() => validatePiece(p), undefined, name);
});

test("every item a footprint touches is acknowledged: decided by the piece (it resolves it) or in its touches (it does not); neither, both, or either for an item it does not touch, fails", () => {
  const mouth = { id: "tunnel_mouth:w1:end", kind: "tunnel_mouth", at: [20, 0], size_m: 0.4, patches: [] };
  const wall = { id: "retaining_wall:w7", kind: "retaining_wall", at: [26, 4], size_m: 0.1, patches: [] };
  const water = { id: "odd_water:w9", kind: "odd_water", at: [60, 0], size_m: 3, patches: [] };
  const by = (touches = [], extra = {}) => ({ pieces: { mouth: { touched: ["tunnel_mouth:w1:end", "retaining_wall:w7"], touches }, ...extra } });
  const resolved = { decision: "piece", piece: "mouth", max_move_m: 50 };
  // The wall is touched and acknowledged in neither way: it fails, naming the piece; the mouth passes.
  let todo = unsolvedSpots([mouth, wall, water], { "tunnel_mouth:w1:end": resolved }, 2, by());
  assert.deepEqual(todo.failing.map((i) => i.id), ["retaining_wall:w7"]);
  assert.match(todo.failing[0].failing, /the piece "mouth"'s footprint touches it, unacknowledged/u);
  // An accept alone does not acknowledge it.
  todo = unsolvedSpots([mouth, wall], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": { decision: "accept", size_m: 1, patches: [] } }, 2, by());
  assert.match(todo.failing.find((i) => i.id === "retaining_wall:w7").failing, /touches it, unacknowledged/u);
  // Listed in touches: judged as any item, here open and under the limit: passes.
  todo = unsolvedSpots([mouth, wall], { "tunnel_mouth:w1:end": resolved }, 2, by(["retaining_wall:w7"]));
  assert.deepEqual(todo.failing, []);
  // In touches and failing by its size: it fails by its size, and an accept passes it (no deadlock).
  const big = { ...wall, size_m: 3 };
  todo = unsolvedSpots([mouth, big], { "tunnel_mouth:w1:end": resolved }, 2, by(["retaining_wall:w7"]));
  assert.match(todo.failing[0].failing, /past the move limit of 2 m$/u);
  todo = unsolvedSpots([mouth, big], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": { decision: "accept", size_m: 3, patches: [] } }, 2, by(["retaining_wall:w7"]));
  assert.deepEqual(todo.failing, []);
  // Decided by the piece and listed in its touches: one or the other.
  todo = unsolvedSpots([mouth, wall], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": resolved }, 2, by(["retaining_wall:w7"]));
  assert.match(todo.failing[0].failing, /both decided by the piece "mouth" and listed in its touches/u);
  // Its own piece decision: both pass. A piece may resolve several items.
  todo = unsolvedSpots([mouth, wall, water], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": resolved }, 2, by());
  assert.deepEqual(todo.failing, []);
  // A piece decision naming another piece acknowledges nothing here.
  todo = unsolvedSpots([mouth, wall], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": { ...resolved, piece: "other" } }, 2, by([], { other: { touched: ["retaining_wall:w7"], touches: [] } }));
  assert.match(todo.failing[0].failing, /the piece "mouth"'s footprint touches it, unacknowledged/u);
  // Two footprints over one item: resolved by one, listed by the other: passes.
  todo = unsolvedSpots([mouth, wall], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": resolved }, 2, by([], { other: { touched: ["retaining_wall:w7"], touches: ["retaining_wall:w7"] } }));
  assert.deepEqual(todo.failing, []);
  // A touches entry for an item the footprint does not touch, or one the build does not find: the piece fails, "remove it".
  todo = unsolvedSpots([mouth, wall, water], { "tunnel_mouth:w1:end": resolved, "retaining_wall:w7": resolved }, 2, by(["odd_water:w9", "odd_water:w99"]));
  assert.deepEqual(todo.pieceFailing.map((f) => [f.piece, f.why.match(/lists (\S+)/u)[1], /remove it$/u.test(f.why)]), [["mouth", "odd_water:w9", true], ["mouth", "odd_water:w99", true]]);
  // A road the fit moves too far: a piece cannot resolve it; in touches with an accept it passes (no deadlock).
  const road = { id: "road_moved_too_far:w1", kind: "road_moved_too_far", at: [-120, 0], size_m: 2.4, patches: [] };
  const roadBy = (touches) => ({ pieces: { mouth: { touched: ["road_moved_too_far:w1"], touches } } });
  todo = unsolvedSpots([road], { "road_moved_too_far:w1": resolved }, 2, roadBy([]));
  assert.match(todo.failing[0].failing, /a piece cannot resolve it: the fit moves the road's own centre line/u);
  assert.doesNotMatch(todo.failing[0].failing, /lies outside it/u);
  todo = unsolvedSpots([road], { "road_moved_too_far:w1": { decision: "accept", size_m: 2.4, patches: [] } }, 2, roadBy(["road_moved_too_far:w1"]));
  assert.deepEqual(todo.failing, []);
});

test("a piece decision repeats its piece's max_move_m; a different number, or none, fails naming the item", () => {
  const p = { ...piece(FOOTPRINT, FLOOR), max_move_m: 4.5 };
  assert.deepEqual(pieceDecisionFailures([p], { a: { decision: "piece", piece: "mouth", max_move_m: 4.5 }, b: { decision: "accept", size_m: 3 } }), []);
  const bad = pieceDecisionFailures([p], { a: { decision: "piece", piece: "mouth", max_move_m: 3 }, c: { decision: "piece", piece: "mouth" } });
  assert.deepEqual(bad.map((f) => f.id), ["a", "c"]);
  assert.match(bad[0].why, /states max_move_m 3, its piece "mouth" declares 4.5/u);
});

test("a piece replaces only the barriers and buildings it lists: one held and not listed, or listed and not held, fails; listed ones are left out", () => {
  // Plan [x, y]; the piece file's world [x, z] is [x, −y].
  const p = { ...piece(FOOTPRINT, FLOOR), replaces: ["w20", "w30"] };
  const barriers = [
    { key: "w20", line: [[10, 0], [20, 0]] }, // half in the footprint (x ≥ 14): listed
    { key: "w21", line: [[16, 8], [30, 8]] }, // inside, not listed
    { key: "w22", line: [[0, 20], [40, 20]] }, // outside
  ];
  const buildings = [
    { key: "w30", footprint: [[[[30, 10], [36, 10], [36, 14], [30, 14]]]] }, // overlaps the footprint's corner: listed
    { key: "w31", footprint: [[[[20, -2], [22, -2], [22, 2], [20, 2]]]] }, // inside, not listed
    { key: "w32", footprint: [[[[40, 0], [44, 0], [44, 4], [40, 4]]]] }, // outside
  ];
  const r = pieceReplacements([p], { barriers, buildings });
  assert.deepEqual(r.failing.map((f) => f.why.match(/(barrier|building) (w\d+)/u).slice(1)), [["barrier", "w21"], ["building", "w31"]]);
  assert.ok(r.failing.every((f) => f.id === "mouth"));
  assert.deepEqual([...r.buildings], ["w30"]);
  assert.deepEqual([...r.barriers.keys()], ["w20"]);
  // The stretch outside the footprint stays.
  assert.deepEqual(clipLine(barriers[0].line, r.barriers.get("w20"), { outside: true }).map((l) => l.map((q) => q.map((v) => Math.round(v * 1000) / 1000))), [[[10, 0], [14, 0]]]);
  // Listed but not held: fails, naming it.
  const extra = pieceReplacements([{ ...p, replaces: ["w20", "w21", "w30", "w31", "w99"] }], { barriers, buildings });
  assert.deepEqual(extra.failing.map((f) => f.why), ["it lists w99 in replaces, but its footprint holds no barrier or building w99: remove it from replaces"]);
  // A building the piece's ground runs under stays; one listed both ways, or not held, fails.
  const both = { ...p, replaces: ["w20", "w21"], under: ["w30", "w31"] };
  const stays = pieceReplacements([both], { barriers, buildings });
  assert.deepEqual([stays.failing, stays.buildings.size], [[], 0]);
  assert.match(pieceReplacements([{ ...both, replaces: ["w20", "w21", "w30"] }], { barriers, buildings }).failing[0].why, /w30 in both/u);
  assert.match(pieceReplacements([{ ...both, under: ["w30", "w31", "w32"] }], { barriers, buildings }).failing[0].why, /w32 in under.*remove/u);
  // Nothing listed: nothing left out, everything held named.
  const none = pieceReplacements([{ ...p, replaces: undefined }], { barriers, buildings });
  assert.equal(none.buildings.size + none.barriers.size, 0);
  assert.equal(none.failing.length, 4);
});

// A flat survey at 10 m with a road far west of the footprints (the field
// needs one), on a survey grid of gridM (the field's twice as fine).
const flatField = (pieces, { gridM = 0.5, survey: s = () => 10 } = {}) => {
  const strip2 = [[[-30, -3, 10], [-20, -3, 10], [-20, 3, 10]], [[-30, -3, 10], [-20, 3, 10], [-30, 3, 10]]];
  const fit2 = {
    ways: [{ source_key: "w1", width_m: 6 }], unbuilt: [], heightAt: () => 10, surfaceAt: () => 10,
    mesh: () => {
      const P = strip2.flat();
      return { x: Float64Array.from(P.map((q) => q[0])), y: Float64Array.from(P.map((q) => q[1])), z: Float64Array.from(P.map((q) => q[2])), triangles: Uint32Array.from(P.map((_, k) => k)), triangleWay: ["w1", "w1"] };
    },
  };
  return gradedField({ surface: { vertexElevation: (i, j) => s(i * gridM, j * gridM) }, gridM, fit: fit2, lines: { w1: [[-30, 0], [-20, 0]] }, roads: [[[[-30, -3], [-20, -3], [-20, 3], [-30, 3]]]], clip, pieces: pieces.map((q) => pieceGround(q)) });
};
const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
const patched = (footprint, patches, solids = []) => ({ ...piece(footprint, patches[0] ?? []), ground: patches.map((polygon, k) => ({ name: `p${k}`, polygon: polygon.map(([x, y, h]) => [...world([x, y]), h]) })), solids });

test("inside a footprint the build reports the largest move and the steepest step, and fails steps the piece makes past STEP_SLOPE (the review's three cases)", () => {
  // A 20 m pit in the middle, its edges the survey.
  const pit = flatField([patched(square, [[[3, 3, -10], [7, 3, -10], [7, 7, -10], [3, 7, -10]]])]).pieces[0].inside;
  assert.ok(pit.steps_over > 0 && pit.worst_step.slope > 40, JSON.stringify(pit));
  assert.ok(Math.abs(pit.largest_move_m + 20) < 1e-6, JSON.stringify(pit));
  // A 5 m plateau, its ramp to the survey 0.6 m inside the edge (about 8 in 1).
  const plateau = flatField([patched(square, [[[0.6, 0.6, 15], [9.4, 0.6, 15], [9.4, 9.4, 15], [0.6, 9.4, 15]], square.map(([x, y]) => [x, y, null])])]).pieces[0];
  assert.ok(plateau.inside.steps_over > 0 && plateau.inside.worst_step.slope > STEP_SLOPE, JSON.stringify(plateau.inside));
  assert.equal(plateau.join.over, 0, "its edge meets the ground: only the inside fails");
  // A spike beside a pit: the road's floor into the hill, a 60 m spike
  // beside it and a patch at the floor's level in the hill.
  const spiky = fieldWith([patched(FOOTPRINT, [FLOOR, [[28, -2, 60], [30, -2, 60], [30, 2, 60], [28, 2, 60]], [[26, 8, 10], [30, 8, 10], [30, 11, 10], [26, 11, 10]]])]).pieces[0].inside;
  assert.ok(spiky.steps_over > 0 && spiky.worst_step.step_m > 40, JSON.stringify(spiky));
  assert.ok(spiky.largest_move_m > 41, JSON.stringify(spiky));
  // A footprint with no patches keeps the survey's own cliff: reported, not failed.
  const bare = fieldWith([patched(FOOTPRINT, [])]).pieces[0].inside;
  assert.ok(bare.steepest_slope > 10 && bare.steps_over === 0 && bare.largest_move_m === 0, JSON.stringify(bare));
});

test("a step under one of the piece's solids is hidden by it: the floor cut into the hill fails without walls, passes with them", () => {
  const cut = fieldWith([patched(FOOTPRINT, [FLOOR])]).pieces[0].inside;
  assert.ok(cut.steps_over > 0 && cut.worst_step.step_m > 7, JSON.stringify(cut));
  const wall = (x0, y0, x1, y1) => ({ colour: "#808080", prism: { ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(world), bottom: 9, top: 19 } });
  const walls = [wall(20, 5.9, 24.5, 6.4), wall(20, -6.4, 24.5, -5.9), wall(23.9, -6.4, 24.4, 6.4)];
  const walled = fieldWith([patched(FOOTPRINT, [FLOOR], walls)]).pieces[0].inside;
  assert.equal(walled.steps_over, 0, JSON.stringify(walled));
  // One wall missing: its side's steps fail again.
  const open = fieldWith([patched(FOOTPRINT, [FLOOR], walls.slice(1))]).pieces[0].inside;
  assert.ok(open.steps_over > 0 && open.worst_step.at[1] > 5.9, JSON.stringify(open));
});

test("a patch with a repeated corner is rejected; were one to reach the field, its NaN height throws rather than passing the checks", () => {
  const nan = patched(FOOTPRINT, [[[24, -6, 10], [24, 6, 10], [24, 6, 10], ...FLOOR.slice(2)]]);
  assert.throws(() => validatePiece(nan), /ground\[0\] \("p0"\)\.polygon is not a simple polygon: its corners 1 and 2 lie less than 0.05 m apart/u);
  assert.throws(() => fieldWith([nan]), /the piece mouth: its ground at plan .* is not a number/u);
});

test("self-intersecting shapes are rejected, naming the piece and the shape", () => {
  const good = patched(square, [[[2, 2, 10], [8, 2, 10], [8, 8, 10], [2, 8, 10]]]);
  validatePiece(good);
  const face = (outline, holes) => ({ colour: "#808080", face: { from: [0, 0], to: [10, 0], outline, ...(holes ? { holes } : {}), depth: 1 } });
  const box = [[0, 0], [10, 0], [10, 6], [0, 6]];
  const cases = {
    "its footprint is not a simple polygon: its edges 0 and 2 cross": { ...good, footprint: [[0, 0], [10, 10], [12, 0], [0, 12]].map(world) },
    "its footprint is not a simple polygon: it turns straight back": { ...good, footprint: [[0, 0], [10, 0], [5, 0], [5, 10]].map(world) },
    'ground\\[0\\] \\("p0"\\)\\.polygon is not a simple polygon': patched(square, [[[1, 1, 12], [9, 9, 12], [9, 1, 20], [1, 8, 12]]]),
    "prism.ring is not a simple polygon": { ...good, solids: [{ colour: "#808080", prism: { ring: [[1, 1], [3, 3], [3, 1], [1, 2.5]], bottom: 0, top: 1 } }] },
    "face.outline is not a simple polygon": { ...good, solids: [face([[0, 0], [10, 6], [10, 0], [0, 5]])] },
    // Every corner of the hole inside the outline, its edge across the outline's notch.
    "holes\\[0\\] crosses or touches the outline": { ...good, solids: [face([[0, 0], [4, 0], [4, 3], [6, 3], [6, 0], [10, 0], [10, 6], [0, 6]], [[[2, 1], [8, 1], [8, 2], [2, 2]]])] },
    "holes\\[0\\] and holes\\[1\\] cross": { ...good, solids: [face(box, [[[2, 1], [6, 1], [6, 3], [2, 3]], [[5, 2], [8, 2], [8, 4], [5, 4]]])] },
    "holes\\[0\\] and holes\\[1\\] cross, touch or lie one inside": { ...good, solids: [face(box, [[[2, 1], [8, 1], [8, 5], [2, 5]], [[3, 2], [4, 2], [4, 3], [3, 3]]])] },
    "holes\\[0\\] is not a simple polygon": { ...good, solids: [face(box, [[[2, 1], [6, 4], [6, 1], [2, 3.5]]])] },
  };
  for (const [shape, p] of Object.entries(cases)) {
    assert.throws(() => validatePiece(p, "pieces/mouth.json"), new RegExp(`pieces/mouth\\.json \\(the piece "mouth"\\).*${shape}`, "u"), shape);
  }
});

test("two pieces whose footprints overlap are rejected, naming both; footprints that only touch are not", () => {
  const a = { id: "east", footprint: [[0, 0], [10, 0], [10, 10], [0, 10]] };
  assert.throws(() => checkFootprints([a, { id: "west", footprint: [[8, 2], [20, 2], [20, 8], [8, 8]] }]), /the pieces "east" and "west": their footprints overlap \(12 m²\)/u);
  checkFootprints([a, { id: "west", footprint: [[10, 2], [20, 2], [20, 8], [10, 8]] }]);
});

test("the join's limit is a slope: the same step per metre passes or fails alike on a 0.25 m and a 0.5 m field, and a footprint edge on a survey cliff keeps the cliff", () => {
  for (const gridM of [0.5, 1]) {
    const g = gridM / 2;
    // The whole footprint raised by c: a step of c across its edge's cells.
    const raised = (c) => flatField([patched(square, [square.map(([x, y]) => [x, y, 10 + c])])], { gridM }).pieces[0].join;
    const under = raised(0.9 * JOIN_SLOPE * g);
    assert.ok(under.over === 0 && Math.abs(under.worst_slope - 0.9 * JOIN_SLOPE) < 1e-4, `${gridM}: ${JSON.stringify(under)}`);
    const over = raised(1.1 * JOIN_SLOPE * g);
    assert.ok(over.over > 0 && Math.abs(over.worst_slope - 1.1 * JOIN_SLOPE) < 1e-4, `${gridM}: ${JSON.stringify(over)}`);
  }
  // A 0.1 m step: 0.4 per metre on a 0.25 m field's side, 0.2 on a 0.5 m field's.
  assert.ok(flatField([patched(square, [square.map(([x, y]) => [x, y, 10.1])])], { gridM: 0.5 }).pieces[0].join.over > 0);
  assert.ok(flatField([patched(square, [square.map(([x, y]) => [x, y, 10.1])])], { gridM: 1 }).pieces[0].join.over === 0);
  // The survey rises 4 m in one cell at the footprint's edge (x = 0): the
  // piece keeps the survey, its join is 0 and the cliff stays.
  const cliff = flatField([patched(square, [])], { survey: (x) => (x < 0 ? 10 : 14) });
  assert.deepEqual([cliff.pieces[0].join.worst_m, cliff.pieces[0].join.over], [0, 0]);
  assert.equal(cliff.vertexElevation(0, 4) - cliff.vertexElevation(-2, 4), 4);
});

test("the join is read across the cell's diagonals too: a step only a diagonal crosses fails, named at its middle", () => {
  // An L-shaped footprint: at its inner corner the vertex (5, 5) has one
  // neighbour outside, across a diagonal. Only that vertex is raised, 0.2 m.
  const L = [[0, 0], [10, 0], [10, 5.1], [5.1, 5.1], [5.1, 10], [0, 10]];
  const field = flatField([patched(L, [[[4.9, 4.9, 10.2], [5.05, 4.9, 10.2], [5.05, 5.05, 10.2], [4.9, 5.05, 10.2]]])]);
  const { join, inside } = field.pieces[0];
  assert.equal(join.over, 1, JSON.stringify(join));
  assert.deepEqual(join.at, [5.125, 5.125]);
  assert.ok(Math.abs(join.worst_m - 0.2) < 1e-6 && Math.abs(join.worst_slope - 0.2 / (0.25 * Math.SQRT2)) < 1e-4, JSON.stringify(join));
  assert.equal(inside.steps_over, 0, "inside it is 0.8 per metre, under STEP_SLOPE");
});

test("a null corner reads the build's ground beside the footprint: the survey plus its moves within two cells, weighed by 1 / d²", () => {
  // A corner on the footprint's edge at the road's side, where the fit's
  // anchors and the brush beyond them differ.
  const corner = [14, 3.25];
  const field = fieldWith([patched(FOOTPRINT, [[[...corner, null], [18, 2, 11], [18, 4.5, 11]]])]);
  const g = field.gridM;
  let [sum, weights, moves] = [0, 0, new Set()];
  for (let x = corner[0] - 2 * g; x <= corner[0] + 2 * g + 1e-9; x += g) for (let y = corner[1] - 2 * g; y <= corner[1] + 2 * g + 1e-9; y += g) {
    const d2 = (x - corner[0]) ** 2 + (y - corner[1]) ** 2;
    if (x >= 14 || d2 > (2 * g) ** 2 + 1e-9) continue;
    sum += field.moveAt([x, y]) / d2;
    weights += 1 / d2;
    moves.add(Math.round(field.moveAt([x, y]) * 1e6));
  }
  assert.ok(moves.size > 1, "the moves round it differ");
  assert.ok(Math.abs(at(field, ...corner) - (10 + sum / weights)) < 1e-6, `${at(field, ...corner)} against ${10 + sum / weights}`);
});

test("a face's depth lies to the right of from → to seen from above: south of a face running east, west of one running south", () => {
  const extent = (from, to) => {
    const { positions } = pieceMesh({ solids: [{ colour: "#808080", face: { from, to, outline: [[0, 0], [10, 0], [10, 5], [0, 5]], depth: 2 } }] });
    return [0, 2].map((a) => [Math.min(...positions.map((p) => p[a])), Math.max(...positions.map((p) => p[a]))]);
  };
  assert.deepEqual(extent([0, 0], [10, 0]), [[0, 10], [0, 2]]);
  assert.deepEqual(extent([0, 0], [0, 10]), [[-2, 0], [0, 10]]);
});

test("what a footprint touches: any point, end, point of any way's line or ground past the limit of an item, on its edge too", () => {
  const ground = pieceGround(piece(FOOTPRINT, []));
  const g = (geometry) => geometry;
  const items = [
    // The mouth's point inside.
    { id: "tunnel_mouth:w2:start", geometry: g({ points: [[20, 0]], lines: [[[20, 0], [60, 0]]] }) },
    // The tunnel's other mouth, 40 m away: its tunnel runs through the footprint.
    { id: "tunnel_mouth:w2:end", geometry: g({ points: [[60, 0]], lines: [[[60, 0], [20, 0]]] }) },
    // A bridge with one end in the footprint, its point far away.
    { id: "bridge_end:w3", geometry: g({ points: [[60, 20], [60, 20], [16, 4]], lines: [[[60, 20], [40, 20]]] }) },
    // A bridge only one of whose other ways crosses it.
    { id: "bridge_end:w4", geometry: g({ points: [[60, 30]], lines: [[[60, 30], [70, 30]], [[0, 0], [40, -8]]] }) },
    // A wall of two ways whose second way only crosses the footprint between its corners.
    { id: "retaining_wall:w5", geometry: g({ points: [[0, 30]], lines: [[[0, 30], [5, 30]], [[0, 10], [40, 10]]] }) },
    // Only its ground past the limit reaches the footprint (on its edge).
    { id: "ground_moved_too_far:w6", geometry: g({ points: [[0, 0]], lines: [], ground: [[[5, 5], [14, 5]]] }) },
    // Nothing of it in the footprint.
    { id: "odd_water:w7", geometry: g({ points: [[60, 60]], lines: [[[50, 50], [70, 50], [70, 70]]], ground: [[[40, 40]]] }) },
  ];
  assert.deepEqual(touchedItems(ground, items), ["tunnel_mouth:w2:start", "tunnel_mouth:w2:end", "bridge_end:w3", "bridge_end:w4", "retaining_wall:w5", "ground_moved_too_far:w6"]);

});

// --- Second review round: what a footprint touches (A), the ground inside
// bounded by declaration and solids that really hide a step (B), the join
// at 0.3 with the brush fading towards a footprint (C), boundaries (D).

test("a footprint starting 0.1 m past a tunnel's mouth, its cut erased: the tunnel runs through it, so the mouth is touched and must be acknowledged", () => {
  // The road ends at x = 20 against the hill; the footprint starts at 20.1.
  const p = { ...piece([[20.1, -14], [34, -14], [34, 14], [20.1, 14]], []), ground: [] };
  validatePiece(p);
  const ground = pieceGround(p);
  assert.ok(fieldWith([]).movedPatches(2).length > 0, "without the footprint the hill is cut past the limit");
  const mouth = { id: "tunnel_mouth:w1:end", kind: "tunnel_mouth", at: [20, 0], size_m: 0, patches: [] };
  const touched = touchedItems(ground, [{ id: mouth.id, geometry: { points: [mouth.at], lines: [[[20, 0], [60, 0]]] } }]);
  assert.deepEqual(touched, [mouth.id]);
  const todo = unsolvedSpots([mouth], {}, 2, { pieces: { mouth: { touched, touches: [] } } });
  assert.match(todo.failing[0].failing, /touches it, unacknowledged/u);
});

test("max_move_m: the ground inside a footprint may move no farther off the survey than the piece declares (a 30 m pit with 0.99 sides, a floor typed 20 m low)", () => {
  // An inverted pyramid 30 m deep, its sides 0.99: under STEP_SLOPE everywhere.
  const a = 30 / 0.99;
  const pfp = [[0, 0], [2 * a, 0], [2 * a, 2 * a], [0, 2 * a]];
  const sides = [[[0, 0, 10], [2 * a, 0, 10], [a, a, -20]], [[2 * a, 0, 10], [2 * a, 2 * a, 10], [a, a, -20]], [[2 * a, 2 * a, 10], [0, 2 * a, 10], [a, a, -20]], [[0, 2 * a, 10], [0, 0, 10], [a, a, -20]]];
  const pit = (max) => flatField([{ ...patched(pfp, sides), max_move_m: max }]).pieces[0].inside;
  const declared = pit(30);
  assert.ok(declared.steps_over === 0 && !declared.over_declared && Math.abs(declared.largest_move_m) > 29, JSON.stringify(declared));
  const undeclared = pit(2);
  assert.ok(undeclared.over_declared && undeclared.steps_over === 0, JSON.stringify(undeclared));
  // A floor whose far corners were typed 20 m low, walled all round so its steps hide.
  const fl = [[0, 0], [30, 0], [30, 30], [0, 30]];
  const wall = (x0, y0, x1, y1) => ({ colour: "#808080", prism: { ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(world), bottom: -12, top: 12 } });
  const typo = { ...patched(fl, [[[0, 5, null], [0, 25, null], [25, 25, -10], [25, 5, -10]]], [wall(0, 4.5, 25.5, 5.5), wall(0, 24.5, 25.5, 25.5), wall(24.5, 4.5, 25.5, 25.5)]), max_move_m: 1 };
  validatePiece(typo);
  const t = flatField([typo]).pieces[0].inside;
  assert.equal(t.steps_over, 0, "its walls hide its steps");
  assert.ok(t.over_declared && t.largest_move_m < -19, JSON.stringify(t));
  // Within the tolerance of a centimetre it passes; past it, not.
  const raised = (h, max) => flatField([{ ...patched(square, [[[3, 3, 10 + h], [7, 3, 10 + h], [7, 7, 10 + h], [3, 7, 10 + h]], square.map(([x, y]) => [x, y, null])]), max_move_m: max }]).pieces[0].inside.over_declared;
  assert.deepEqual([raised(0.5, 0.495), raised(0.5, 0.485)], [false, true]);
});

test("a solid hides a step only where its plan holds both ends of it and it fills from the step's low side to its high side", () => {
  const box = (bottom, top, x0 = 0, x1 = 2) => ({ colour: "#808080", prism: { ring: [[x0, 0], [x1, 0], [x1, 2], [x0, 2]].map(world), bottom, top } });
  const g = (solids) => pieceGround({ ...piece(square, []), ground: [], solids });
  // Inside, filling 9 to 21 over a step from 10 to 20: hidden.
  assert.ok(hides(g([box(9, 21)]), [0.5, 1], [1, 1], 10, 20));
  // Its top under the high side, its bottom over the low side: not.
  assert.equal(hides(g([box(9, 19)]), [0.5, 1], [1, 1], 10, 20), null);
  assert.equal(hides(g([box(11, 21)]), [0.5, 1], [1, 1], 10, 20), null);
  // Buried or floating: not.
  assert.equal(hides(g([box(-40, -39)]), [0.5, 1], [1, 1], 10, 20), null);
  assert.equal(hides(g([box(500, 501)]), [0.5, 1], [1, 1], 10, 20), null);
  // One end of the step outside its plan: not.
  assert.equal(hides(g([box(9, 21, 0, 0.8)]), [0.5, 1], [1, 1], 10, 20), null);
  // A sloped top (per corner) is read where the step is.
  const sloped = { colour: "#808080", prism: { ring: [[0, 0], [10, 0], [10, 2], [0, 2]].map(world), bottom: 0, top: [20, 10, 10, 20] } };
  assert.ok(hides(g([sloped]), [1, 1], [1.5, 1], 5, 18));
  assert.equal(hides(g([sloped]), [8, 1], [8.5, 1], 5, 18), null);
  // A face: solid over its full outline, not in its opening (a notch 3–7 m along, up to 3 m).
  const face = { colour: "#808080", face: { from: [0, 0], to: [10, 0], outline: [[0, 0], [3, 0], [3, 3], [7, 3], [7, 0], [10, 0], [10, 8], [0, 8]], depth: 2 } };
  assert.ok(hides(g([face]), [1, -0.5], [1, -1], 1, 7));
  assert.equal(hides(g([face]), [5, -0.5], [5, -1], 1, 7), null);
  assert.ok(hides(g([face]), [5, -0.5], [5, -1], 3.5, 7));
  // A hole (3–7 m along, 2–5 m up) hides nothing across it, a wall below and above it does.
  const holed = { colour: "#808080", face: { from: [0, 0], to: [10, 0], outline: [[0, 0], [10, 0], [10, 8], [0, 8]], holes: [[[3, 2], [7, 2], [7, 5], [3, 5]]], depth: 2 } };
  assert.equal(hides(g([holed]), [5, -0.5], [5, -1], 1, 7), null);
  assert.ok(hides(g([holed]), [5, -0.5], [5, -1], 0.5, 1.5));
  assert.ok(hides(g([holed]), [1, -0.5], [1, -1], 1, 7));
});

test("sliver and stray shapes are rejected: a footprint 0.5 m wide, patch corners 2 mm apart, a 10 cm wall, a solid outside its footprint", () => {
  const sq = square;
  const cases = {
    "its footprint is not a simple polygon: it is 0.5 m wide": { ...patched([[0, 0], [10, 0], [10, 0.5], [0, 0.5]], []) },
    "less than 0.05 m apart": patched(sq, [[[1, 1, 10], [1.002, 1, 10], [9, 1, 10], [9, 9, 10]]]),
    "prism.ring is not a simple polygon: it is 0.1 m wide": patched(sq, [], [{ colour: "#808080", prism: { ring: [[1, 1], [9, 1], [9, 1.1], [1, 1.1]].map(world), bottom: 0, top: 20 } }]),
    "stands 1 m² outside the footprint": patched(sq, [], [{ colour: "#808080", prism: { ring: [[9, 1], [11, 1], [11, 2], [9, 2]].map(world), bottom: 0, top: 20 } }]),
    "face.depth must be at least 0.2 m": patched(sq, [], [{ colour: "#808080", face: { from: [1, -1], to: [9, -1], outline: [[0, 0], [8, 0], [8, 5], [0, 5]], depth: 0.05 } }]),
    "max_move_m must be a number": { ...patched(sq, []), max_move_m: undefined },
  };
  for (const [why, p] of Object.entries(cases)) assert.throws(() => validatePiece(p), new RegExp(why.replace(/[.²]/gu, (c) => (c === "." ? "\\." : c)), "u"), why);
});

test("a solid's heights are checked against the ground under it: no deeper than 30 m under it, no higher than 50 m over it, not wholly under it", () => {
  const solid = (bottom, top) => ({ colour: "#808080", prism: { ring: [[2, 2], [8, 2], [8, 8], [2, 8]].map(world), bottom, top } });
  const faults = (bottom, top) => flatField([patched(square, [], [solid(bottom, top)])]).pieces[0].inside.solids.map((s) => s.why);
  assert.deepEqual(faults(5, 25), []);
  assert.match(faults(-30, 15)[0], /more than 30 m under/u);
  assert.match(faults(5, 70)[0], /more than 50 m over/u);
  assert.match(faults(0, 9)[0], /wholly under the ground/u);
});

test("STEP_SLOPE at its boundary: a mesa on ramps of 0.9 passes, on ramps of 1.5 fails; a ramp running diagonally fails on its diagonal steps alone", () => {
  // A 1 m mesa, 2 × 2 m, on four planar ramps of slope s, inside a 20 m footprint.
  const mesa = (s) => {
    const r = 1 / s;
    const [a0, a1, b0, b1] = [9, 11, 9 - r, 11 + r];
    const top = [[a0, a0, 11], [a1, a0, 11], [a1, a1, 11], [a0, a1, 11]];
    const ramps = [
      [[b0, b0, 10], [b1, b0, 10], [a1, a0, 11], [a0, a0, 11]], [[b1, b0, 10], [b1, b1, 10], [a1, a1, 11], [a1, a0, 11]],
      [[b1, b1, 10], [b0, b1, 10], [a0, a1, 11], [a1, a1, 11]], [[b0, b1, 10], [b0, b0, 10], [a0, a0, 11], [a0, a1, 11]]];
    return flatField([patched([[0, 0], [20, 0], [20, 20], [0, 20]], [top, ...ramps])]).pieces[0].inside;
  };
  const gentle = mesa(0.9);
  assert.ok(gentle.steps_over === 0 && Math.abs(gentle.steepest_slope - 0.9) < 0.01, JSON.stringify(gentle));
  const steep = mesa(1.5);
  assert.ok(steep.steps_over > 0 && Math.abs(steep.worst_step.slope - 1.5) < 0.01, JSON.stringify(steep));
  // A plane rising 1.2 per metre along the diagonal (x + y): 0.85 along either
  // axis, 1.2 across a cell's diagonal.
  const s = 1.2;
  const d = (2 * Math.SQRT2) / s; // 2 m of rise over this much along x
  const band = [[0, 8, 10], [8, 0, 10], [8 + d, 0, 12], [0, 8 + d, 12]];
  const above = [[0, 8 + d, 12], [8 + d, 0, 12], [20, 0, 12], [20, 20, 12], [0, 20, 12]];
  const diagonal = flatField([patched([[0, 0], [20, 0], [20, 20], [0, 20]], [band, above])]).pieces[0].inside;
  assert.ok(diagonal.steps_over > 0 && Math.abs(diagonal.worst_step.slope - s) < 0.01, JSON.stringify(diagonal));
  assert.equal(diagonal.worst_step.at[0] % 0.25 !== 0 && diagonal.worst_step.at[1] % 0.25 !== 0, true, "the worst step crosses a cell's diagonal");
});

test("the join's limit in numbers: across a cell's side of a 0.25 m field 0.07 m passes and 0.08 m fails; of a 0.5 m field 0.14 m passes and 0.16 m fails", () => {
  const raised = (c, gridM) => flatField([patched(square, [square.map(([x, y]) => [x, y, 10 + c])])], { gridM }).pieces[0].join.over > 0;
  assert.deepEqual([raised(0.07, 0.5), raised(0.08, 0.5), raised(0.14, 1), raised(0.16, 1)], [false, true, false, true]);
});

test("a prism with a top per corner (a sloped wall, its corners off one plane) is closed and faces out", () => {
  const wall = { colour: "#808080", prism: { ring: [[0, 0], [6, 0], [6, 0.8], [0, 0.8]], bottom: 50, top: [71, 58, 58.5, 70] } };
  const s = solidity(pieceMesh({ solids: [wall] }));
  assert.equal(s.open, 0);
  assert.ok(s.volume > 0, `${s.volume}: facing out`);
});

test("the review's other shapes: an infinite patch height rejected, a nested footprint rejected, edge cases of what a footprint holds of the map as documented", () => {
  assert.throws(() => validatePiece(patched(square, [[[1, 1, Infinity], [9, 1, 10], [9, 9, 10]]])), /height or null/u);
  assert.throws(() => checkFootprints([{ id: "a", footprint: square }, { id: "b", footprint: [[2, 2], [4, 2], [4, 4], [2, 4]] }]), /"a" and "b": their footprints overlap \(4 m²\)/u);
  // A barrier held needs a centimetre of its line in the footprint, a building some area: touching a corner or the edge holds nothing.
  const p = { ...patched(square, []), id: "m" };
  const held = (barriers, buildings = []) => pieceReplacements([p], { barriers, buildings }).failing.length;
  assert.equal(held([{ key: "w3", line: [[-5, -5], [0, 0], [-5, 5]] }]), 0);
  assert.equal(held([{ key: "w3", line: [[-1, 0.004], [0.004, -1]] }]), 0);
  assert.equal(held([{ key: "w3", line: [[0, 0.02], [10, 0.02]] }]), 1);
  assert.equal(held([], [{ key: "w4", footprint: [[[[10, 2], [14, 2], [14, 6], [10, 6]]]] }]), 0);
  // A building straddling the edge, listed: left out whole (documented).
  assert.deepEqual([...pieceReplacements([{ ...p, replaces: ["w2"] }], { buildings: [{ key: "w2", footprint: [[[[8, 2], [30, 2], [30, 6], [8, 6]]]] }] }).buildings], ["w2"]);
});

test("the floor without its aprons keeps the survey where the footprint's edge crosses the brush beside the road: a seam the join names at 0.3", () => {
  const [{ join }] = fieldWith([piece(FOOTPRINT, FLOOR)]).pieces;
  assert.ok(join.over > 0 && join.worst_slope > JOIN_SLOPE, JSON.stringify(join));
  // At the footprint's road-side edge (x = 14), beside the floor (|y| past 6), against the brush.
  assert.ok(Math.abs(join.at[0] - 14) <= 0.25 && Math.abs(join.at[1]) > 6 && Math.abs(join.at[1]) < 8, JSON.stringify(join));
  assert.match(join.outside, /^brush \(w1\)$/u);
});

test("a footprint keeping the survey beside an embanked road is flagged by its join, never passed with a cliff outside it (1, 2 and 4 m off the road's edge)", () => {
  // A road raised 1.5 m along x, its edge at y = 3; the footprint keeps the survey.
  const road = [[[-50, -3], [50, -3], [50, 3], [-50, 3]]];
  const tri = [[[-50, -3, 11.5], [50, -3, 11.5], [50, 3, 11.5]], [[-50, -3, 11.5], [50, 3, 11.5], [-50, 3, 11.5]]];
  const fitE = {
    ways: [{ source_key: "w1", width_m: 6 }], unbuilt: [], heightAt: () => 11.5, surfaceAt: () => 11.5,
    mesh: () => {
      const P = tri.flat();
      return { x: Float64Array.from(P.map((q) => q[0])), y: Float64Array.from(P.map((q) => q[1])), z: Float64Array.from(P.map((q) => q[2])), triangles: Uint32Array.from(P.map((_, k) => k)), triangleWay: ["w1", "w1"] };
    },
  };
  const wide = canonicalMultiPolygon([[[[-60, -60], [60, -60], [60, 60], [-60, 60]]]], { round: true });
  for (const gap of [1, 2, 4]) {
    const p = { ...piece([[0, 3 + gap], [10, 3 + gap], [10, 13 + gap], [0, 13 + gap]], []), ground: [] };
    const field = gradedField({ surface: { vertexElevation: () => 10 }, gridM: 0.5, fit: fitE, lines: { w1: [[-50, 0], [50, 0]] }, roads: [road], clip: wide, pieces: [pieceGround(p)] });
    const [{ join }] = field.pieces;
    assert.ok(join.over > 0 && join.worst_m > 0.3, `${gap} m beside: ${JSON.stringify(join)}`);
    // And no cliff the join does not see: the road's edge outside steps no more than without the piece.
    const without = gradedField({ surface: { vertexElevation: () => 10 }, gridM: 0.5, fit: fitE, lines: { w1: [[-50, 0], [50, 0]] }, roads: [road], clip: wide });
    const edge = (f) => Math.max(...[0, 2, 4, 6, 8, 10].map((x) => Math.abs(f.vertexElevation(x / 0.25, 3.25 / 0.25) - f.vertexElevation(x / 0.25, 3.5 / 0.25))));
    assert.ok(edge(field) <= edge(without) + 1e-6, `${gap} m beside: the road's edge steps ${edge(field)} m with the piece, ${edge(without)} m without`);
  }
});


test("a solid hides a step only over the whole of it: a hole, a notch, a slot or an inside corner between its ends hides nothing (the review's cases)", () => {
  const g = (solids) => { const p = { ...piece(square, []), ground: [], solids }; validatePiece(p); return pieceGround(p); };
  const [A, B] = [[5, 1], [5.25, 1]];
  const face = (holes, outline = [[0, 0], [10, 0], [10, 30], [0, 30]]) => ({ colour: "#808080", face: { from: [0, -1.3], to: [10, -1.3], outline, ...(holes ? { holes } : {}), depth: 0.6 } });
  assert.ok(hides(g([face()]), A, B, 10, 20), "a face with no hole hides it");
  assert.equal(hides(g([face([[[5.05, 2], [5.2, 2], [5.2, 25], [5.05, 25]]])]), A, B, 10, 20), null, "a 0.15 m hole between the ends");
  assert.equal(hides(g([face(undefined, [[0, 0], [5.03, 0], [5.03, 25], [5.23, 25], [5.23, 0], [10, 0], [10, 30], [0, 30]])]), A, B, 10, 20), null, "a 0.2 m notch between the ends");
  const U = { colour: "#808080", prism: { ring: [[4.7, 0.5], [5.03, 0.5], [5.03, 1.5], [5.23, 1.5], [5.23, 0.5], [5.6, 0.5], [5.6, 2], [4.7, 2]].map(world), bottom: 0, top: 25 } };
  assert.equal(hides(g([U]), A, B, 10, 20), null, "a 0.2 m slot between the ends");
  const L = { colour: "#808080", prism: { ring: [[4.8, 0.8], [5.45, 0.8], [5.45, 1.45], [5.2, 1.45], [5.2, 1.05], [4.8, 1.05]].map(world), bottom: 0, top: 25 } };
  assert.equal(hides(g([L]), [5, 1], [5.25, 1.25], 10, 20), null, "an inside corner across a diagonal step");
  // A sloped top lower than the step's high side at one end: not hidden.
  const sloped = { colour: "#808080", prism: { ring: [[4, 0.5], [6, 0.5], [6, 1.5], [4, 1.5]].map(world), bottom: 0, top: [25, 5, 5, 25] } };
  assert.equal(hides(g([sloped]), A, B, 10, 20), null);
});

// --- Third review round: each spot's size without the pieces, touches only
// for spots a piece does not change, the wiring as build-slice.mjs runs it.

test("the wiring as build-slice.mjs runs it: geometry with every way and the ground without the piece, acknowledgements, decisions against the piece file, sizes before and after, the verdict", async () => {
  const { attributeMoves } = await import("../pipeline/lib/ground-moves.mjs");
  const { annotateTouched, itemGeometry, onlyBefore, pieceAcknowledgements } = await import("../pipeline/lib/piece-spots.mjs");
  const { buildVerdict } = await import("../pipeline/lib/build-verdict.mjs");
  // The road ends at x = 20 against the hill; the footprint starts 0.1 m past it and erases the cut.
  const p = { ...piece([[20.1, -14], [34, -14], [34, 14], [20.1, 14]], []), ground: [], max_move_m: 1, touches: ["retaining_wall:w5", "odd_water:w9"] };
  validatePiece(p);
  const pieces = [{ piece: p, ground: pieceGround(p) }];
  const [without, withPiece] = [fieldWith([]), fieldWith([p])];
  const tunnel = [[20, 0], [60, 0]];
  // A wall of two ways: the first far from the footprint, the second crossing it.
  const wallLines = [[[0, 30], [10, 30]], [[24, 30], [24, 10]]];
  const attribution = { limit: 2, points: [{ item: "tunnel_mouth:w1:end", kind: "tunnel_mouth", points: [[20, 0]] }], walls: [{ item: "retaining_wall:w5", lines: wallLines }], named: [{ key: "w1", line: [[0, 0], [20, 0]] }] };
  const [before, after] = [attributeMoves({ field: without, ...attribution }), attributeMoves({ field: withPiece, ...attribution })];
  const sizeOf = (r, id) => Math.abs(r.sizes.get(id)?.move_m ?? 0);
  assert.ok(sizeOf(before, "tunnel_mouth:w1:end") > 2 && sizeOf(after, "tunnel_mouth:w1:end") < 2, `${sizeOf(before, "tunnel_mouth:w1:end")} before, ${sizeOf(after, "tunnel_mouth:w1:end")} after`);
  assert.deepEqual(onlyBefore(after.extra, before.extra), []);
  const pairs = (xy) => Array.from({ length: xy.length / 2 }, (_, k) => [xy[2 * k], xy[2 * k + 1]]);
  const items = [
    { id: "tunnel_mouth:w1:end", kind: "tunnel_mouth", at: [20, 0], line: tunnel, did: "left a gap", size_m: sizeOf(after, "tunnel_mouth:w1:end"), patches: [] },
    { id: "retaining_wall:w5", kind: "retaining_wall", at: [0, 30], line: wallLines[0], did: "drawn as the map's line", size_m: 0.1, patches: [] },
  ];
  const geometry = (item) => itemGeometry(item, { wallLines: item.kind === "retaining_wall" ? wallLines : [], ground: (before.sizes.get(item.id)?.patches ?? []).map((q) => pairs(q.xy)) });
  const verdict = (decisions) => {
    const ack = pieceAcknowledgements(pieces, items.map((item) => ({ id: item.id, geometry: geometry(item) })), decisions);
    const spots = annotateTouched(items, ack.pieces, decisions, new Map(items.map((item) => [item.id, Math.max(item.size_m, sizeOf(before, item.id))])));
    return { ack, spots, ...buildVerdict({ items: spots, decisions, maxMove: 2, graded: true, pieces: ack.pieces, pieceReports: ack.reports }) };
  };
  // The mouth resolved, its decision stating another max_move_m than the piece; a touches entry for a spot that is not there.
  let v = verdict({ "tunnel_mouth:w1:end": { decision: "piece", piece: "mouth", max_move_m: 3 } });
  assert.deepEqual(v.ack.pieces.mouth.touched, ["tunnel_mouth:w1:end", "retaining_wall:w5"], "the wall by its second way");
  assert.deepEqual(v.failures.map((f) => f.replace(/:.*$/su, "")).sort(), ["the piece mouth", "the piece mouth"]);
  assert.ok(v.failures.some((f) => /the decision for tunnel_mouth:w1:end: its piece decision states max_move_m 3, its piece "mouth" declares 1/u.test(f)), v.failures.join("\n"));
  assert.ok(v.failures.some((f) => /lists odd_water:w9 in touches, but its footprint does not touch it \(the build finds no such spot\): remove it/u.test(f)), v.failures.join("\n"));
  // Both sizes listed; the texts kept to what the build does.
  const mouth = v.spots.find((s) => s.id === "tunnel_mouth:w1:end");
  assert.ok(mouth.size_before_piece_m > 2 && mouth.size_m < 2 && mouth.did === 'made by hand by the piece "mouth"' && mouth.did_without_piece === "left a gap", JSON.stringify(mouth));
  assert.match(v.spots.find((s) => s.id === "retaining_wall:w5").did, /^outside the footprint of the piece "mouth"/u);
  // The mouth in touches instead: it fails without the piece and not with it, so touches will not do.
  p.touches = ["retaining_wall:w5", "tunnel_mouth:w1:end"];
  v = verdict({});
  assert.deepEqual(v.failures.length, 1, v.failures.join("\n"));
  assert.match(v.failures[0], /unsolved spot tunnel_mouth:w1:end: without the piece it fails \(.*\), with it not: the piece "mouth" changes it/u);
  // Decided by the piece with its own max_move_m: the build passes.
  p.touches = ["retaining_wall:w5"];
  v = verdict({ "tunnel_mouth:w1:end": { decision: "piece", piece: "mouth", max_move_m: 1 } });
  assert.deepEqual(v.failures, []);
});

test("a ground_moved_too_far whose ground a footprint covers: listed with its size without the piece, decided by the piece it passes, listed in touches it fails", () => {
  const gid = "ground_moved_too_far:w1";
  const item = { id: gid, kind: "ground_moved_too_far", at: [21, 0], size_m: 0, size_before_piece_m: 3.5, patches: [] };
  const held = (touches) => ({ pieces: { cover: { touched: [gid], touches } } });
  assert.deepEqual(unsolvedSpots([item], { [gid]: { decision: "piece", piece: "cover", max_move_m: 4 } }, 2, held([])).failing, []);
  assert.match(unsolvedSpots([item], {}, 2, held([gid])).failing[0].failing, /without the piece it fails \(ground moved too far: 3\.5 m past/u);
  // Still past the limit with the piece (some of its ground outside): a piece decision fails, said so.
  assert.match(unsolvedSpots([{ ...item, size_m: 2.5 }], { [gid]: { decision: "piece", piece: "cover", max_move_m: 4 } }, 2, held([])).failing[0].failing, /lies outside it/u);
});

test("a solid's heights are read against the piece's ground under it, not the survey: a wall in a pit 20 m deep", () => {
  // A pit floor 20 m under the flat survey; a wall in it from 5 m under the floor to 3 m over it.
  const pit = [[3, 3, -10], [7, 3, -10], [7, 7, -10], [3, 7, -10]];
  const wall = { colour: "#808080", prism: { ring: [[4, 4], [6, 4], [6, 6], [4, 6]].map(world), bottom: -15, top: -7 } };
  const inside = flatField([{ ...patched(square, [pit], [wall]), max_move_m: 20 }]).pieces[0].inside;
  // Against the survey (10 m) its top would lie wholly under the ground; against the pit's floor it stands 3 m over it.
  assert.deepEqual(inside.solids, []);
});

test("a footprint over a spot's cut and nothing else of it still touches it: its ground past the limit is read without the piece (the review's case)", async () => {
  const { itemGeometry } = await import("../pipeline/lib/piece-spots.mjs");
  const before = fieldWith([]).movedPatches(2);
  assert.ok(before.length > 0);
  const bx = before[0].box;
  // A footprint over the cut alone; a wall whose line and point lie outside it.
  const p = { ...piece([[bx[0] - 0.3, bx[1] - 1], [bx[2] + 1, bx[1] - 1], [bx[2] + 1, bx[3] + 1], [bx[0] - 0.3, bx[3] + 1]], []), ground: [] };
  const after = fieldWith([p]).movedPatches(2);
  assert.deepEqual(after, [], "with the piece the cut is gone");
  const pairs = (xy) => Array.from({ length: xy.length / 2 }, (_, k) => [xy[2 * k], xy[2 * k + 1]]);
  const wallLine = [[bx[0] - 3, bx[3] + 6], [bx[2] + 5, bx[3] + 6]];
  const wall = (patches) => ({ id: "retaining_wall:w7", geometry: itemGeometry({ id: "retaining_wall:w7", kind: "retaining_wall", at: wallLine[0], line: wallLine }, { ground: patches.map((q) => pairs(q.xy)) }) });
  assert.deepEqual(touchedItems(pieceGround(p), [wall(before)]), ["retaining_wall:w7"]);
  assert.deepEqual(touchedItems(pieceGround(p), [wall(after)]), [], "read after the piece, nothing would show it");
});

// A piece file holds [lon, lat] (version 2; the projection design, ticket
// 1): every footprint, ground and solid point, heights and a face's
// outline (along, height) as they were. readPiece takes it to the place's
// world x, z (east, south) with the place's projection; the plan form is
// what the build reads. A version-1 file holds plan x, z and is refused
// by name, as is a point off the Earth.
test("a piece file is [lon, lat] (version 2): readPiece takes each point to the place's world x, z; a version-1 file (plan x, z) is refused by name", () => {
  const projection = createProjection(ORIGIN);
  const dir = temporaryDir();
  const plan = {
    ...piece(FOOTPRINT, FLOOR), version: 2,
    solids: [
      { name: "wall", colour: "#808080", prism: { ring: [[24, -8], [26, -8], [26, 8], [24, 8]], bottom: 5, top: [12, 12, 13, 13] } },
      { name: "face", colour: "#808080", face: { from: [20, -6], to: [20, 6], outline: [[0, 8], [12, 8], [12, 14], [0, 14]], depth: 2 } },
    ],
  };
  const file = pieceToFile(plan, projection);
  // Every point [lon, lat] to 9 decimals; heights and the face's outline untouched.
  const ll = ([x, z]) => projection.toLonLat([x, -z]).map((v) => Number(v.toFixed(9)));
  assert.deepEqual(file.footprint, plan.footprint.map(ll));
  assert.deepEqual(file.ground[0].polygon, plan.ground[0].polygon.map(([x, z, h]) => [...ll([x, z]), h]));
  assert.deepEqual(file.solids[0].prism, { ...plan.solids[0].prism, ring: plan.solids[0].prism.ring.map(ll) });
  assert.deepEqual(file.solids[1].face, { ...plan.solids[1].face, from: ll(plan.solids[1].face.from), to: ll(plan.solids[1].face.to) });
  const path = join(dir, "piece.json");
  writeFileSync(path, JSON.stringify(file));
  const read = readPiece(path, projection);
  // Back within the 9 decimals' rounding (1e-9° is 0.11 mm north, less east).
  const near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.2e-4, `${a} read back, ${b} written`);
  read.footprint.forEach((p, k) => near(p, plan.footprint[k]));
  read.ground[0].polygon.forEach((p, k) => {
    near(p, plan.ground[0].polygon[k]);
    assert.equal(p[2], plan.ground[0].polygon[k][2]);
  });
  read.solids[0].prism.ring.forEach((p, k) => near(p, plan.solids[0].prism.ring[k]));
  near(read.solids[1].face.from, plan.solids[1].face.from);
  near(read.solids[1].face.to, plan.solids[1].face.to);
  assert.deepEqual(read.solids[1].face.outline, plan.solids[1].face.outline);
  // The old form, plan x, z in version 1: refused by name.
  writeFileSync(path, JSON.stringify({ ...plan, version: 1 }));
  assert.throws(() => readPiece(path, projection), /version 1 .*plan x, z.*\[lon, lat\]/u);
  // A point that is no longitude and latitude: refused, naming the field.
  writeFileSync(path, JSON.stringify({ ...file, solids: [{ ...file.solids[0], prism: { ...file.solids[0].prism, ring: [[480.2, 1500.3], ...file.solids[0].prism.ring.slice(1)] } }, file.solids[1]] }));
  assert.throws(() => readPiece(path, projection), /solids\[0\] \("wall"\)\.prism\.ring.*\[lon, lat\]/u);
});

test("a modeled piece anchors a landmark in the same frame as its collision", () => {
  const projection = createProjection(ORIGIN), path = join(temporaryDir(), "piece.json");
  const body = { colour: "#808080", prism: { ring: [[24, -8], [26, -8], [26, 8], [24, 8]], bottom: 5, top: 12 } };
  const plan = { ...piece(FOOTPRINT, FLOOR), solids: [body], model: { name: "cut-stone", position: [25, 5, -1], heading_deg: 37 } };
  const file = pieceToFile(plan, projection);
  writeFileSync(path, JSON.stringify(file));
  assert.deepEqual(file.model.position, [...projection.toLonLat([25, 1]).map(n => +n.toFixed(9)), 5]);
  assert.deepEqual(readPiece(path, projection).model.position.map(Math.round), [25, 5, -1]);
  for (const model of [null, { ...plan.model, heading_deg: 360 }, { ...plan.model, draw: true }])
    assert.throws(() => validatePiece({ ...plan, model }), /model/);
  assert.throws(() => validatePiece({ ...plan, solids: [] }), /collision/);
});
