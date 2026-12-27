// A small synthetic place with a world tree (docs/WORLD.md), for the
// end-to-end build of tests/world-build.test.mjs. Its origin lies near a T2 corner.
// north of the origin are two cells, one each side of its meridian.
//
// In plan metres (east, north):
// - w1, a residential street from (-40, 60) east to (180, 60), where it
//   meets the tunnel w2 (a service road) running to (215, 45): two tunnel
//   mouths, one where the street ends (the piece "mouth" resolves it), one
//   at the tunnel's far end (in the piece's touches: its tunnel runs
//   through the footprint);
// - the ground a gentle plane, and a hill rising east of x 172 m: the
//   street's graded end cuts it 6.4 m without the piece; the piece's floor
//   keeps the street level into the hill, walls hide the cutting's sides;
// - w9, a shed on the hill beside the street's end, which the piece
//   replaces (the field without the pieces masks it, as the map has it);
// - w3, a mapped retaining wall from (-20, 150) to (20, 150), across the
//   boundary, so filed at their common ancestor (accepted);
// - w4, a mapped retaining wall from (100, 200) to (140, 200), in the
//   east cell (a folder with notes only);
// - w6, a mapped retaining wall from (-180, 180) to (-120, 180), far in
//   the west cell (accepted there): beyond what a build of the east cell
//   alone meshes, found by it all the same; w10, a street over a bump
//   12 m south of it, whose grading moves the ground near it;
// - w5, a bridge over the street twice, down at (-20, 90) and (60, 90),
//   across at y 30, downhill of its ends, so that it clears the ground
//   there: two covered stretches of w1 under it, one in each
//   cell, each filed in its own crossing's cell; the bridge's ends lie
//   either side of the meridian, so it is filed at the root;
// - the raster covering the three cells the outline touches and no more
//   (the coarse levels' pad cells have no data, and the place no water
//   level).

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { pieceToFile } from "../../pipeline/lib/pieces.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { cellOf, commonSquare } from "../../pipeline/lib/quad-grid.mjs";
export const ORIGIN = {lon:-29.9981,lat:39.9985};
import { writeTerrain } from "./synthetic/terrain.mjs";
import { markMadeUp } from "./made-up.mjs";

// The place's projection (its origin's): what its build's tiles, pieces
// and lists are read through.
export const PROJECTION = createProjection(ORIGIN);
const projection = PROJECTION;
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(7)));
export const plane = (east, north) => 20 + 0.02 * east + 0.01 * north;
// The plane, and a hill rising 1 in 1.25 east of x 172 m: the street runs
// into it at the mouth, and its graded end cuts the hill past the move limit
// without the piece.
// And a bump far west, under the street w10, whose grading moves the ground
// beside the wall w6: a size a cut-down build of the east cell measures only
// if it grades the whole place.
// `hillGround(rise)`: the same with the hill rising `rise` m a metre.
export const hillGround = (rise) => (east, north) => plane(east, north) + rise * Math.max(0, east - 172) + 1.5 * Math.exp(-((east + 150) ** 2 + (north - 168) ** 2) / (2 * 6 ** 2));
export const ground = hillGround(0.8);
// A hill a car can drive up and across (writeWorldPlace's { hill }): 1 in 10,
// a steep street. The game tests that drive at the place (context_test's car
// at the side up the hill, piece_test's drive across it to the mouth) need
// one; no car climbs or crosses 0.8 m a metre (it turns over or stops), and
// the build tests keep 0.8 for its buried roofs and the mouth's deep cut.
export const DRIVABLE_HILL = 0.1;
// Across a T2 boundary, both cells on the same T2 row.
export const cellAt = p => {
  const [lon,lat] = lonLat(p);
  return cellOf(lat,lon);
};
export const gridCellAt = cellAt;
export const EAST_CELL = cellAt([100, 100]);
export const WEST_CELL = cellAt([-100, 100]);
export const SHARED = commonSquare([WEST_CELL,EAST_CELL]);
export const WEST_GRID = [WEST_CELL];
export const EAST_GRID = [EAST_CELL];
/** The place's map with w59's outline moved after it was measured (the roof tests). */
export const roofsMovedOsm = () => osm({ roofs: true, roofsMoved: true });
const pathOf = code => code;
export const squareDir = (root, code) => join(root, pathOf(code));

const WAYS = [
  { id: 1, points: [[-40, 60], [105, 60], [180, 60]], tags: { highway: "residential", name: "Test Street" } },
  { id: 2, points: [[180, 60], [215, 45]], tags: { highway: "service", tunnel: "yes" } },
  { id: 3, points: [[-20, 150], [20, 150]], tags: { barrier: "retaining_wall" } },
  { id: 4, points: [[100, 200], [140, 200]], tags: { barrier: "retaining_wall" } },
  { id: 5, points: [[-20, 90], [-20, 30], [60, 30], [60, 90]], tags: { highway: "service", bridge: "yes", layer: "1" } },
  { id: 6, points: [[-180, 180], [-120, 180]], tags: { barrier: "retaining_wall" } },
  { id: 9, points: [[182, 47], [190, 47], [190, 55], [182, 55], [182, 47]], tags: { building: "yes" } },
  { id: 10, points: [[-190, 168], [-150, 168], [-110, 168]], tags: { highway: "residential" } },
];

// With { westCut: true }: a mound far west beside the street w10, which the
// fit moves the street's line past the move limit to cross: a failing spot
// (road_moved_too_far:w10) that only a build of the west cell, or a full
// one, fails on.
const MOUND = (east, north) => 8 * Math.exp(-((east + 150) ** 2 + (north - 174) ** 2) / (2 * 5 ** 2));

// With { building: true } (the suspect finder's tests): w11, a plain shed
// in the east cell, away from every road. With { layerBridge: true }: the
// bridge w5 mapped as layer=1 only, without its bridge tag, so the build
// draws it as a road on the ground.
const BUILDING = { id: 11, points: [[120, 110], [130, 110], [130, 120], [120, 120], [120, 110]], tags: { building: "shed" } };
// With { slopes: true } (the never-buried net's tests): buildings on the
// hill east of x 172 m, whose ground rises 0.82 m a metre east: w40, 3 m by
// its height tag, 6 m east to west (the ground rises 4.98 m across it,
// past the roof its tag makes: height and ground disagree, a conflict in
// the map's data); w41, no height (the default guess, 6 m), 8 m east to
// west (6.64 m: past its roof too, the guess too low for the ground); w42,
// 3 levels (9 m), 6 m east to west (4.98 m: its uphill wall would be 4.02 m,
// under half its height: lifted, the roof it was given still above the
// ground); w43, no height, on the gentle plane (0.24 m across it): not
// lifted; and w44, no height, across the meridian (the border of the east
// and west cells), its middle west of it, on a
// ramp the ground rises 5 m over 12 m east (RAMP, a ridge with the ground
// as it was from x 14 east): lifted, the given roof
// above the ground, filed at the root and listed in both cells.
export const RAMP = (east, north) => {
  // Up 5 m from x -6 to 6, back down by x 14; nothing elsewhere.
  const along = east < 6 ? Math.max(0, (east + 6) / 12) : Math.max(0, (14 - east) / 8);
  const across = Math.min(1, Math.max(0, (north - 100) / 5), Math.max(0, (140 - north) / 5));
  return 5 * along * across;
};
export const SLOPE_BUILDINGS = [
  // (Sheds: drawn as boxes, never with a guessed front.)
  { id: 40, points: [[180, 100], [186, 100], [186, 106], [180, 106], [180, 100]], tags: { building: "shed", height: "3" } },
  { id: 41, points: [[190, 100], [198, 100], [198, 108], [190, 108], [190, 100]], tags: { building: "shed" } },
  { id: 42, points: [[200, 100], [206, 100], [206, 106], [200, 106], [200, 100]], tags: { building: "shed", "building:levels": "3" } },
  { id: 43, points: [[130, 92], [138, 92], [138, 100], [130, 100], [130, 92]], tags: { building: "shed" } },
  { id: 44, points: [[-6, 114], [4, 114], [4, 122], [-6, 122], [-6, 114]], tags: { building: "shed" } },
];
// With { roofs: true } (the measured roof heights' tests, docs/HEIGHTS.md):
// buildings on the gentle plane, each with the roof a synthetic point
// cloud gives it (ROOF_SCENE: metres over its lowest outline ground):
// w50, no height, a flat roof at 9 m (noise and withheld returns over it
// left out); w51, a height tag of 6, roof 8.5 m, a small tree over 9 of
// its 196 cells; w52, no height, roof 10 m, a tree over a quarter of it;
// w53, no height, a roof stepping from 4 m (its west fifth) to 12 m; w54, the
// same roof with 2 levels (6 m); w55, no height, nothing but ground inside
// it; w56, no height, a 4 by 4 m shed, roof 3 m; w57, a height tag of 10,
// roof 10.6 m; w58, a height tag of 20, roof 14 m (the place declares the
// map's height kept); w56 gone from the map with { roofsMoved: true } (a
// measurement of no building now); w59, no height, roof 11 m (with { roofsMoved: true }
// its outline's north-east corner moved 1 m east after it was measured);
// w60, no height, roof 12 m, a start_date of 2030 (newer than the survey);
// w61, no height, roof 7.5 m, in the west cell (read from the EPT); w62,
// no height, a roof at 8 m whose east half has a low return at 4 m in
// every cell under it (eaves over a lower level: its lowest returns at two
// levels); and w63, no height, a roof at 1.6 m (a carport's clutter).
export const ROOF_BUILDINGS = [
  { id: 50, box: [24, 102, 44, 114], tags: { building: "shed" }, roof: () => 9 },
  { id: 51, box: [52, 102, 68, 118], tags: { building: "shed", height: "6" }, roof: () => 8.5, trees: [{ box: [58, 108, 61, 111], over: 15 }] },
  { id: 52, box: [76, 102, 92, 118], tags: { building: "shed" }, roof: () => 10, trees: [{ box: [77, 103, 84, 110], over: 8 }] },
  { id: 53, box: [104, 102, 128, 114], tags: { building: "shed" }, roof: (e) => (e < 110 ? 4 : 12) },
  { id: 54, box: [136, 102, 160, 114], tags: { building: "shed", "building:levels": "2" }, roof: (e) => (e < 142 ? 4 : 12) },
  { id: 55, box: [24, 124, 36, 134], tags: { building: "shed" }, roof: () => null },
  { id: 56, box: [44, 124, 48, 128], tags: { building: "shed" }, roof: () => 3 },
  { id: 57, box: [56, 124, 70, 136], tags: { building: "shed", height: "10" }, roof: () => 10.6 },
  { id: 58, box: [78, 124, 92, 136], tags: { building: "shed", height: "20" }, roof: () => 14 },
  { id: 59, box: [100, 124, 114, 136], tags: { building: "shed" }, roof: () => 11 },
  { id: 60, box: [122, 124, 136, 136], tags: { building: "shed", start_date: "2030" }, roof: () => 12 },
  { id: 61, box: [-100, 102, -86, 114], tags: { building: "shed" }, roof: () => 7.5 },
  { id: 62, box: [140, 124, 154, 136], tags: { building: "shed" }, roof: () => 8, under: [{ box: [147, 124, 154, 136], at: 4 }] },
  { id: 63, box: [158, 124, 168, 136], tags: { building: "shed" }, roof: () => 1.6 },
];
// With { sloped: true } (the roof shapes' tests, docs/HEIGHTS.md, Roof
// shapes; tests/fixtures/sloped-place.mjs gives each its point cloud):
// w350, a gable 20 by 8 m along east, pitch 30; w351, a hip 20 by 10 m,
// pitch 30; w352, a skillion 14 by 8 m rising north at 12 degrees; w353,
// a gable to the survey but roof:shape=flat in the map; w354, a row of
// three gables across it, 36 by 10 m (no one shape); w355, roof:shape=gabled
// in the map over a flat roof (the pitch a guess); w356, a level roof 46
// by 3 m, so narrow that one row of roof cells is left of it (on one
// line: no plane, not read). Roofs in metres over
// the lowest outline ground (point-cloud.mjs scenePoints).
const T30 = Math.tan(Math.PI / 6);
export const SLOPED_BUILDINGS = [
  { id: 350, box: [30, 150, 50, 158], tags: { building: "shed" }, roof: (e, n) => 8 - T30 * Math.abs(n - 154) },
  { id: 351, box: [60, 150, 80, 160], tags: { building: "shed" }, roof: (e, n) => 8 - T30 * Math.max(Math.abs(n - 155), Math.abs(e - 70) - 5) },
  { id: 352, box: [30, 166, 44, 174], tags: { building: "shed" }, roof: (e, n) => 5 + Math.tan(Math.PI / 15) * (n - 166) },
  { id: 353, box: [60, 166, 80, 174], tags: { building: "shed", "roof:shape": "flat" }, roof: (e, n) => 8 - T30 * Math.abs(n - 170) },
  { id: 354, box: [24, 180, 60, 190], tags: { building: "shed" }, roof: (e) => 8 - T30 * Math.abs(((e - 24) % 12) - 6) },
  { id: 355, box: [70, 180, 82, 188], tags: { building: "shed", "roof:shape": "gabled" }, roof: () => 6 },
  { id: 356, box: [30, 196, 76, 199], tags: { building: "shed" }, roof: () => 6 },
];
const roofWay = (b, moved) => {
  const [x0, y0, x1, y1] = b.box;
  const ne = moved && b.id === 59 ? [x1 + 1, y1] : [x1, y1];
  return { id: b.id, points: [[x0, y0], [x1, y0], ne, [x0, y1], [x0, y0]], tags: b.tags };
};
// With { decks: true } (the decks' tests, docs/DECKS.md), in the east cell
// where nothing else is: w71, a residential bridge from (30, 120) east to
// (130, 120), between the streets w70 (from (15, 120)) and w73 (to (150,
// 120)), over w72, a residential street from (80, 100) north to (80, 150);
// w74, a footway "bridge" from (30, 140) to (60, 140) the survey shows on
// the ground; w75, a service bridge from (115, 150) to (150, 150) with a
// start_date of 2030 (newer than the survey, which has no deck there) and
// no road at its ends; w76, a service bridge from (195, 215) out of the
// place east to (260, 215), its cells the east cell's and the next one's;
// w77, a bridge outline round w78, a 4 m footway running on from w74's end
// (an approach: a structure only through w74, which the survey shows on
// the ground, so a ground road with it); w79, a bridge the map says is
// under construction (highway=construction), from (195, 235) to (215,
// 235), drawn as nothing;
// and on the survey (the terrain) a hump of 4 m under
// w71 where it crosses w72 (DECK_HUMP): a smear of the deck into the
// bare-earth survey, where the point cloud (deck-place.mjs) has no ground
// return.
export const DECK_WAYS = [
  { id: 70, points: [[15, 120], [30, 120]], tags: { highway: "residential" } },
  { id: 71, points: [[30, 120], [70, 120], [130, 120]], tags: { highway: "residential", bridge: "yes", layer: "1", name: "Test Bridge" } },
  { id: 72, points: [[80, 100], [80, 150]], tags: { highway: "residential" } },
  { id: 73, points: [[130, 120], [150, 120]], tags: { highway: "residential" } },
  { id: 74, points: [[30, 140], [60, 140]], tags: { highway: "footway", bridge: "yes" } },
  { id: 75, points: [[115, 150], [150, 150]], tags: { highway: "service", bridge: "yes", start_date: "2030" } },
  { id: 76, points: [[195, 215], [260, 215]], tags: { highway: "service", bridge: "yes" } },
  { id: 77, points: [[55, 136], [70, 136], [70, 144], [55, 144], [55, 136]], tags: { man_made: "bridge" } },
  { id: 78, points: [[60, 140], [64, 140]], tags: { highway: "footway" } },
  { id: 79, points: [[195, 235], [215, 235]], tags: { highway: "construction", construction: "service", bridge: "yes" } },
];
// With { decks: "between" } (docs/DECKS.md, Between two decks): those, and
// north of them along y 180 two bridges, w91 from (30, 180) to (60, 180)
// and w93 from (90, 180) to (120, 180), between the streets w90 (from (15,
// 180)) and w94 (to (140, 180)), and w92, a ground road with no bridge tag
// from w91's end to w93's start: the stretch between two decks. Along y
// 200 the same again, w95 and w97 bridges with w96 a ground road between
// them, which the survey does not measure as a deck (a stretch refused);
// and out of the place east, w98 a ground road from w76's end (260, 215)
// to w99, a bridge from (280, 215) to (300, 215) (no stretch: it lies
// outside the place); and from w78's end (64, 140), the approach found
// only through w74, which the survey shows on the ground, w100, a ground
// footway east to w101, a footway bridge from (77, 140) to (79, 140)
// (a stretch on the map as mapped, none after the on-ground rule).
export const BETWEEN_WAYS = [
  { id: 90, points: [[15, 180], [30, 180]], tags: { highway: "residential" } },
  { id: 91, points: [[30, 180], [60, 180]], tags: { highway: "residential", bridge: "yes", layer: "1" } },
  { id: 92, points: [[60, 180], [90, 180]], tags: { highway: "residential" } },
  { id: 93, points: [[90, 180], [120, 180]], tags: { highway: "residential", bridge: "yes", layer: "1" } },
  { id: 94, points: [[120, 180], [140, 180]], tags: { highway: "residential" } },
  { id: 95, points: [[30, 200], [60, 200]], tags: { highway: "residential", bridge: "yes", layer: "1" } },
  { id: 96, points: [[60, 200], [90, 200]], tags: { highway: "residential" } },
  { id: 97, points: [[90, 200], [120, 200]], tags: { highway: "residential", bridge: "yes", layer: "1" } },
  { id: 98, points: [[260, 215], [280, 215]], tags: { highway: "service" } },
  { id: 99, points: [[280, 215], [300, 215]], tags: { highway: "service", bridge: "yes" } },
  { id: 100, points: [[64, 140], [77, 140]], tags: { highway: "footway" } },
  { id: 101, points: [[77, 140], [79, 140]], tags: { highway: "footway", bridge: "yes" } },
];
// With { decks: "stacked" } (docs/DECKS.md, A way hidden under a deck):
// those, and north of them a made-up stacked place: w110, an upper deck
// (layer 2, 12 m wide) from (30, 225) east to (130, 225); under it on
// layer 1, w111 from (30, 229) east to (150, 229), covered by w110 to x
// 130 and open beyond it, and w112 from (40, 221) east to (120, 221),
// covered all along; w113, a street on the ground running on from w111's
// east end. With "stacked-seed" (and "stacked-seed-flat"): w110's mapped line ends
// at x 120 (its deck in the point cloud still runs to x 130), so w111's
// stations at x 122 to 128 read its top with no reading of w110 by them.
// With "stacked-flat" (and "stacked-seed-flat"): w111 and w112 on w110's layer 2 (the map
// saying nothing lies under it), the same lines.
// With "stacked-covered": w111 a ground road in the map (no bridge, no
// layer), the same line: a covered ground road under w110 to x 130. With
// "stacked-covered-beside": that, and w114, a 4 m street on the ground
// beside it from (40, 237) east to (100, 237), 8 m off w111's line: its
// pavement's edge on w111's (as two ramps merging). With
// "stacked-covered-approach": w111 that ground road, made an approach
// (structures.mjs findStructures): w122, a short bridge from (20, 229) east
// to w111's start node, and w123, a bridge outline round w111 (x 28 to
// 152, y 226 to 232). With "stacked-covered-hill": that ground road run on
// east to (190, 229), into the hill (east of x 172), and w113 on from there
// to (215, 229); with "stacked-covered-hill-reversed" that w111 drawn the
// other way, from (190, 229) west to (30, 229).
export const STACKED_WAYS = [
  { id: 110, points: [[30, 225], [130, 225]], tags: { highway: "residential", bridge: "yes", layer: "2", width: "12" } },
  { id: 111, points: [[30, 229], [90, 229], [150, 229]], tags: { highway: "residential", bridge: "yes", layer: "1", width: "12" } },
  { id: 112, points: [[40, 221], [120, 221]], tags: { highway: "residential", bridge: "yes", layer: "1", width: "12" } },
  { id: 113, points: [[150, 229], [175, 229]], tags: { highway: "residential" } },
];
const stackedWays = (variant) => STACKED_WAYS
  .map((w) => (variant.includes("seed") && w.id === 110 ? { ...w, points: [[30, 225], [120, 225]] } : w))
  .map((w) => (variant.endsWith("flat") && w.id !== 110 ? { ...w, tags: { ...w.tags, layer: "2" } } : w))
  .map((w) => (variant.includes("covered") && w.id === 111 ? { ...w, tags: { highway: "residential", width: "12" } } : w))
  .map((w) => (variant.startsWith("stacked-covered-hill") && (w.id === 111 || w.id === 113) ? { ...w, points: w.points.map(([x, y]) => [x === 150 ? 190 : x === 175 ? 215 : x, y]) } : w))
  .map((w) => (variant === "stacked-covered-hill-reversed" && w.id === 111 ? { ...w, points: [...w.points].reverse() } : w))
  .concat(variant === "stacked-covered-beside" ? [{ id: 114, points: [[40, 237], [100, 237]], tags: { highway: "residential", width: "4" } }] : [])
  .concat(variant === "stacked-covered-approach" ? [
    { id: 122, points: [[20, 229], [30, 229]], tags: { highway: "residential", bridge: "yes", layer: "1", width: "12" } },
    { id: 123, points: [[28, 226], [152, 226], [152, 232], [28, 232], [28, 226]], tags: { man_made: "bridge" } },
  ] : []);
export const DECK_HUMP = (east, north) => 4 * Math.exp(-((east - 80) ** 2 + (north - 120) ** 2) / (2 * 2 ** 2));
// With { fences: true } (the suspect finder's tests): w12, a fence round a
// yard left 2 m open at its south-west corner, nothing in the gap; w13, a
// fence round a yard left 3 m open, a gate node (n900) in the gap; w14, a
// fence along an open line, nothing near its ends; w15, a long fence met
// by footways: w16 square across it, w17 (4 m wide) and w19 (8 m wide)
// across it at 45°, w18 across it at about 5.7° (reaching the other side),
// w20 dipping onto it and lying along it for 28 m before leaving on the
// side it came from, w22 ending on it (a dead end), and w32 and w33, one
// path split at a node of the fence, together square across it; w23, a
// fence with three gate nodes: w24 ends on one, and a 3 m path in three
// ways (w26, w27, w28) goes in through one and out through the other 4 m
// away; w29, a retaining wall that the steps w30 end on, a garden (w31)
// beyond it.
const FENCES = [
  { id: 12, points: [[60, 130], [90, 130], [90, 160], [60, 160], [60, 132]], tags: { barrier: "fence" } },
  { id: 13, points: [[150, 140], [175, 140], [175, 165], [150, 165], [150, 143]], tags: { barrier: "fence" } },
  { id: 14, points: [[30, 215], [70, 215]], tags: { barrier: "fence" } },
  { id: 15, points: [[3, 185], [105, 185], [178, 185]], tags: { barrier: "fence" } },
  { id: 16, points: [[15, 178], [15, 192]], tags: { highway: "footway" } },
  { id: 17, points: [[30, 177], [46, 193]], tags: { highway: "footway", width: "4" } },
  { id: 18, points: [[90, 182], [150, 188]], tags: { highway: "footway" } },
  { id: 19, points: [[60, 175], [80, 195]], tags: { highway: "footway", width: "8" } },
  { id: 20, points: [[125, 189], [132, 184.8], [160, 184.8], [167, 189]], tags: { highway: "footway" } },
  { id: 22, points: [[8, 195], [8, 185]], tags: { highway: "footway" } },
  { id: 23, points: [[80, 228], [100, 228], [120, 228], [124, 228], [140, 228]], tags: { barrier: "fence" } },
  { id: 24, points: [[100, 220], [100, 228]], tags: { highway: "footway" } },
  { id: 26, points: [[120, 220], [120, 228]], tags: { highway: "footway", width: "3" } },
  { id: 27, points: [[120, 228], [120, 233], [124, 233], [124, 228]], tags: { highway: "footway", width: "3" } },
  { id: 28, points: [[124, 228], [124, 220]], tags: { highway: "footway", width: "3" } },
  { id: 29, points: [[150, 205], [175, 205]], tags: { barrier: "retaining_wall" } },
  { id: 30, points: [[160, 198], [160, 205]], tags: { highway: "steps" } },
  { id: 31, points: [[155, 205], [165, 205], [165, 212], [155, 212], [155, 205]], tags: { leisure: "garden" } },
  { id: 32, points: [[105, 178], [105, 185]], tags: { highway: "footway" } },
  { id: 33, points: [[105, 185], [105, 192]], tags: { highway: "footway" } },
];
// With { underground: true } (what the map puts below the ground,
// docs/SHAPES.md, Buildings (h)), in the east cell away from every road:
// w600, a station with no height the map puts underground
// (location=underground, a negative layer, all its levels below 0): not
// drawn, listed; w601, a building on layer -1 alone: drawn (a negative
// layer is not below the ground); w602, a building whose levels are all
// below 0, with no location: drawn (levels are floor numbers, not the
// ground); w603, a fence from (120, 140) to (150, 140) the map puts
// underground: not drawn, listed; w605, the same fence 10 m north without
// a location: drawn; w604, a building the map puts underground from
// (120, 2) to (130, 12), south of the place's outline: neither drawn nor
// listed (not the place's).
export const UNDERGROUND_WAYS = [
  { id: 600, points: [[100, 100], [116, 100], [116, 116], [100, 116], [100, 100]], tags: { building: "train_station", location: "underground", layer: "-1", level: "-2;-1" } },
  { id: 601, points: [[135, 100], [145, 100], [145, 110], [135, 110], [135, 100]], tags: { building: "shed", layer: "-1" } },
  { id: 602, points: [[100, 125], [110, 125], [110, 135], [100, 135], [100, 125]], tags: { building: "shed", level: "-2;-1", min_level: "-2", max_level: "-1" } },
  { id: 603, points: [[120, 140], [150, 140]], tags: { barrier: "fence", indoor: "yes", layer: "-1", level: "-1", location: "underground" } },
  { id: 604, points: [[120, 2], [130, 2], [130, 12], [120, 12], [120, 2]], tags: { building: "yes", location: "underground" } },
  { id: 605, points: [[120, 150], [150, 150]], tags: { barrier: "fence" } },
];
// Nodes of the fences' ways that carry tags: w23's gates.
const NODE_TAGS = new Map([["100,228", { barrier: "gate" }], ["120,228", { barrier: "gate" }], ["124,228", { barrier: "gate" }]]);
const GATE = { id: 900, point: [150, 141.5], tags: { barrier: "gate" } };
function osm({ underground = false, building = false, layerBridge = false, fences = false, slopes = false, roofs = false, roofsMoved = false, sloped = false, decks = false, roadTypes = false, buildingRules = false, passages = false, buildingParts = false, buildingFile = false, buildingFileCase = false, lookWays = LOOK_WAYS, looks = false } = {}) {
  const nodes = [];
  const index = new Map();
  const ref = (p) => {
    const key = `${p[0]},${p[1]}`;
    if (!index.has(key)) {
      index.set(key, nodes.length + 1);
      nodes.push(p);
    }
    return index.get(key);
  };
  const ways = [...WAYS, ...(decks ? DECK_WAYS : []), ...(decks === "between" ? BETWEEN_WAYS : decks === "between-raised" ? BETWEEN_WAYS.map((w) => (w.id === 96 ? { ...w, tags: { highway: "footway", layer: "1" } } : w)) : []), ...(typeof decks === "string" && decks.startsWith("stacked") ? stackedWays(decks) : []), ...(roadTypes ? ROAD_TYPE_WAYS : []), ...(buildingRules ? BUILDING_RULE_WAYS : []), ...(passages ? PASSAGE_WAYS : []), ...(buildingParts ? PART_WAYS : []), ...(buildingFile ? BUILDING_FILE_WAYS.map((w) => (buildingFile === "stale" && w.id === 200 ? { ...w, points: w.points.map(([x, y]) => (x === 120 && y === 120 ? [121, 120] : [x, y])) } : w)) : []), ...(buildingFileCase ? CASE_WAYS[buildingFileCase] : []), ...[...(looks ? lookWays : []), ...(looks === "refuse-gen" ? REFUSE_GEN_WAYS : [])].sort((a, b) => a.id - b.id), ...(building ? [BUILDING] : []), ...(underground ? UNDERGROUND_WAYS : []), ...(fences ? FENCES : []), ...(slopes ? SLOPE_BUILDINGS : []), ...(roofs ? ROOF_BUILDINGS.filter((b) => !(roofsMoved && b.id === 56)).map((b) => roofWay(b, roofsMoved)) : []), ...(sloped ? SLOPED_BUILDINGS.map((b) => roofWay(b, false)) : [])]
    .map((w) => (layerBridge && w.id === 5 ? { ...w, tags: { highway: "service", layer: "1" } } : w))
    .map((w) => ({ ...w, refs: w.points.map(ref) }));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Synthetic test place for the world tree: hand-written, not real map data. -->",
    '<osm version="0.6" generator="hand-written">',
    ...nodes.map((p, k) => {
      const [lon, lat] = lonLat(p);
      const tags = fences ? NODE_TAGS.get(`${p[0]},${p[1]}`) : null;
      return tags ? [`  <node id="${k + 1}" lat="${lat}" lon="${lon}">`, ...Object.entries(tags).map(([key, v]) => `    <tag k="${key}" v="${v}"/>`), "  </node>"].join("\n") : `  <node id="${k + 1}" lat="${lat}" lon="${lon}"/>`;
    }),
    ...(fences ? [GATE] : []).map((n) => {
      const [lon, lat] = lonLat(n.point);
      return [`  <node id="${n.id}" lat="${lat}" lon="${lon}">`, ...Object.entries(n.tags).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`), "  </node>"].join("\n");
    }),
    ...ways.flatMap((w) => [`  <way id="${w.id}">`, ...w.refs.map((r) => `    <nd ref="${r}"/>`), ...Object.entries(w.tags).map(([k, v]) => `    <tag k="${k}" v="${v}"/>`), "  </way>"]),
    "</osm>",
    "",
  ].join("\n");
}

// The piece resolving the street's mouth, as the build reads it (world x,
// z = east, −north; its file holds each point as [lon, lat]: pieceToFile);
// its footprint round the mouth; a floor at the plane's level under the
// street's last 20 m into the hill, taking the build's ground at the
// footprint's west edge; a wall each side of the floor where it cuts the
// hill, hiding the step, and a headwall across the street's end.
export function mouthPiece(g = ground) {
  const at = (x, z) => Math.round(plane(x, -z) * 1000) / 1000;
  const wall = (name, ring) => {
    const [low, high] = [Math.min(...ring.map(([x, z]) => plane(x, -z))), Math.max(...ring.map(([x, z]) => g(x, -z)))];
    return { name, colour: "#9a968c", prism: { ring, bottom: Math.floor(low - 2), top: Math.ceil(high + 1) },
      evidence: { guess: "a plain wall the height of the hill, from nothing but the hill's shape", settle: "a photo of the cutting's sides from the street" } };
  };
  return {
    format: "world-harness/piece", version: 2, id: "mouth",
    note: "a synthetic portal",
    footprint: [[160, -85], [205, -85], [205, -35], [160, -35]],
    max_move_m: 12,
    replaces: ["w9"],
    touches: ["tunnel_mouth:w2:end", "road_under_structure:w1:w5", "road_under_structure:w1:w5:2"],
    ground: [{
      name: "floor", polygon: [[160, -66, null], [160, -54, null], [185, -54, at(185, -54)], [185, -66, at(185, -66)]],
      evidence: { guess: "level with the street, read from the survey west of the hill", settle: "a photo along the street into the cutting" },
    }],
    solids: [
      wall("north wall", [[171, -68], [185, -68], [185, -65], [171, -65]]),
      wall("south wall", [[171, -55], [185, -55], [185, -52], [171, -52]]),
      { ...wall("headwall", [[184, -70], [187, -70], [187, -50], [184, -50]]),
        evidence: { seen: { source: "a made-up street-level photo", date: "2025-06", shows: "a flat concrete headwall across the street's end", inferred: "its height and thickness", settle: "a photo of the headwall from the street with something of known size beside it" } } },
    ],
  };
}

const json = (value) => `${JSON.stringify(value, null, 1)}\n`;

/**
 * Writes the place into dir: place.json (pointing at dir/world), place.osm,
 * terrain.tif, and the world tree with its frame, the piece (its folder,
 * evidence.json), the mouth's piece decision, the wall w3's accept at the
 * root and w4's notes. Returns { place, root }.
 */
// With { straddle: true }: a piece over the wall w3, its footprint across
// the meridian and the grid line at east -78.1 m (east -90 to 50 m), its
// middle in the grid cell east of that line: a build of the west column
// alone (WEST_GRID) lays its ground but does not ship its solids, and says so.
// With { roadTypes: true } (the road types' tests, docs/CHUNK_FORMAT.md
// Road types), in the east cell where nothing else is: w80, a busway (a
// bus-only carriageway, no access tags) from (30, 170) east to (165, 170),
// longer than any other vehicle road's straight stretch in the cell, so a
// car start that ignored access would take it; w81, a line tagged with a
// made-up highway value the build has no class for, from (30, 185) to
// (60, 185), and w82 beside it, both drawn as nothing; w83, an indoor
// corridor from (70, 185) to (90, 185), drawn as nothing by rule; w84, the
// made-up value again, outside the place (east of x 220): not counted;
// w85, a closed rest area, drawn as land use; w86, a pedestrian area
// (area=yes) on a way that does not close: nothing to draw, said; w87, a
// park on layer 1: drawn on the ground and listed as above it; w88, a
// footway from (110, 215) to (140, 215) whose width tag the parser cannot
// read: drawn at its class's width, failing the build, named.
export const ROAD_TYPE_WAYS = [
  { id: 80, points: [[30, 170], [165, 170]], tags: { highway: "busway" } },
  { id: 81, points: [[30, 185], [60, 185]], tags: { highway: "test_unknown_type" } },
  { id: 82, points: [[30, 192], [60, 192]], tags: { highway: "test_unknown_type" } },
  { id: 83, points: [[70, 185], [90, 185]], tags: { highway: "corridor" } },
  { id: 84, points: [[300, 100], [330, 100]], tags: { highway: "test_unknown_type" } },
  { id: 85, points: [[60, 200], [70, 200], [70, 210], [60, 210], [60, 200]], tags: { highway: "rest_area" } },
  { id: 86, points: [[75, 200], [85, 200], [85, 210]], tags: { highway: "pedestrian", area: "yes" } },
  { id: 87, points: [[90, 195], [98, 195], [98, 203], [90, 203], [90, 195]], tags: { leisure: "park", layer: "1" } },
  { id: 88, points: [[110, 215], [140, 215]], tags: { highway: "footway", width: "wide" } },
];
// With { buildingRules: true } (the buildings' rules, docs/SHAPES.md
// Buildings: parts, overlaps and raised bases), in the east cell: w90, a
// building 30 m tall from (30, 100) to (60, 130), and w91 inside it, a
// tower 60 m tall tagged building=yes and building:part=yes (a part of
// w90, drawn as its band from 30 to 60 m); w92, 10 m tall, (70, 100) to (90, 120), and
// w93 overlapping it 50 m² from (85, 105) to (100, 115) (clipped); w95, a
// street from (100, 118) east to (150, 118), under w94, a building bridging
// it from (110, 110) to (120, 126), building:min_level=2 and
// building:levels=4 (a raised base at 6 m, PROVISIONAL, its top 12 m); w96,
// min_height=8 and height=20 from (130, 130) to (140, 140); w97,
// min_height=10 and height=10.2 from (150, 130) to (156, 136) (its top under
// half a metre over its base: not drawn); w98, min_height="20 ft" (not read
// as metres: listed, drawn from the ground).
export const BUILDING_RULE_WAYS = [
  { id: 90, points: [[30, 100], [60, 100], [60, 130], [30, 130], [30, 100]], tags: { building: "yes", height: "30" } },
  { id: 91, points: [[40, 110], [50, 110], [50, 120], [40, 120], [40, 110]], tags: { building: "yes", "building:part": "yes", height: "60" } },
  { id: 92, points: [[70, 100], [90, 100], [90, 120], [70, 120], [70, 100]], tags: { building: "yes", height: "10" } },
  { id: 93, points: [[85, 105], [100, 105], [100, 115], [85, 115], [85, 105]], tags: { building: "yes", height: "6" } },
  { id: 94, points: [[110, 110], [120, 110], [120, 126], [110, 126], [110, 110]], tags: { building: "bridge", "building:min_level": "2", "building:levels": "4" } },
  { id: 95, points: [[100, 118], [150, 118]], tags: { highway: "residential" } },
  { id: 96, points: [[130, 130], [140, 130], [140, 140], [130, 140], [130, 130]], tags: { building: "yes", min_height: "8", height: "20" } },
  { id: 97, points: [[150, 130], [156, 130], [156, 136], [150, 136], [150, 130]], tags: { building: "yes", min_height: "10", height: "10.2" } },
  { id: 98, points: [[160, 130], [166, 130], [166, 136], [160, 136], [160, 130]], tags: { building: "yes", min_height: "20 ft", height: "12" } },
];
// With { passages: true } (ways through buildings, docs/SHAPES.md Ways
// through buildings), in the east cell, the ground the gentle plane:
// w100, a building 12 m tall from (60, 100) to (80, 130); through it w102,
// a residential building passage from (60, 115) to (80, 115) between the
// streets w101 (from (30, 115)) and w103 (to (120, 115)), and w104, a
// footway passage from (60, 120.2) to (80, 120.2) beside it (its opening
// 0.2 m from the street's: one opening); w110, a busway passage at level 1
// from (62, 105) to (78, 105) (not drawn); w114, a footway passage from
// (65, 108) to (75, 108) meeting nothing (no portal); w111, a footway on
// layer 2 from (40, 125) to (100, 125) (not drawn inside w100); w112, a
// covered footway from (40, 102) to (100, 102), and w113, an untagged one
// from (40, 128) to (100, 128) (listed). w105, 3.5 m tall, from (90, 140) to
// (110, 160), w106 a service passage with maxheight=2 from (85, 150) to
// (115, 150), the street w117 on from its east end, nothing at its west
// end (a portal meeting no street). w115, 4 m tall, from (130, 100) to
// (140, 110), w116 a service passage from (125, 105) to (145, 105) between
// w118 and w119: its opening capped under the roof, short of a service
// road's clearance (headroom). w120, a footway bridge from (66, 108) north
// to (66, 124) inside w100, over both its passages, its height a guess:
// not raised for them (a passage moves no deck) and not drawn; both
// conflicts listed, failing. w121, a footway bridge from w111's node at
// (75, 125) inside w100 north to (75, 145): its start meets nothing drawn
// (w111 is not drawn inside w100), and says so.
export const PASSAGE_WAYS = [
  { id: 100, points: [[60, 100], [80, 100], [80, 130], [60, 130], [60, 100]], tags: { building: "yes", height: "12" } },
  { id: 101, points: [[30, 115], [60, 115]], tags: { highway: "residential" } },
  { id: 102, points: [[60, 115], [80, 115]], tags: { highway: "residential", tunnel: "building_passage" } },
  { id: 103, points: [[80, 115], [120, 115]], tags: { highway: "residential" } },
  { id: 104, points: [[60, 120.2], [80, 120.2]], tags: { highway: "footway", tunnel: "building_passage" } },
  { id: 105, points: [[90, 140], [110, 140], [110, 160], [90, 160], [90, 140]], tags: { building: "yes", height: "3.5" } },
  { id: 106, points: [[85, 150], [115, 150]], tags: { highway: "service", tunnel: "building_passage", maxheight: "2" } },
  { id: 110, points: [[62, 105], [78, 105]], tags: { highway: "busway", tunnel: "building_passage", level: "1" } },
  { id: 111, points: [[40, 125], [75, 125], [100, 125]], tags: { highway: "footway", layer: "2" } },
  { id: 112, points: [[40, 102], [100, 102]], tags: { highway: "footway", covered: "yes" } },
  { id: 113, points: [[40, 128], [100, 128]], tags: { highway: "footway" } },
  { id: 114, points: [[65, 108], [75, 108]], tags: { highway: "footway", tunnel: "building_passage" } },
  { id: 115, points: [[130, 100], [140, 100], [140, 110], [130, 110], [130, 100]], tags: { building: "yes", height: "4" } },
  { id: 116, points: [[125, 105], [145, 105]], tags: { highway: "service", tunnel: "building_passage" } },
  { id: 117, points: [[115, 150], [150, 150]], tags: { highway: "service" } },
  { id: 118, points: [[100, 105], [125, 105]], tags: { highway: "service" } },
  { id: 119, points: [[145, 105], [165, 105]], tags: { highway: "service" } },
  { id: 120, points: [[66, 108], [66, 124]], tags: { highway: "footway", bridge: "yes", layer: "1" } },
  { id: 121, points: [[75, 125], [75, 145]], tags: { highway: "footway", bridge: "yes", layer: "1" } },
];
// With { buildingParts: true } (buildings in parts and roofs, docs/SHAPES.md
// Buildings: parts, overlaps and raised bases, rule e), the ground the gentle plane: w130, a podium
// 12 m tall from (30, 100) to (60, 130), and in it a tower in three parts
// stacked by their min heights: w131, its base from (30, 110) to (40, 120)
// on the podium's west side, 30 m from the ground; w132 from (32, 112) to
// (38, 118), from 30 to 45 m; w133 from (34, 114) to (36, 116), from 45 to
// 60 m (each tagged building:part only); and w134, a low wing 4 m tall
// from (50, 120) to (60, 130) in the podium's north-east corner (the
// podium's 12 m replaced there). w135, 8 m tall from (70, 100) to
// (90, 110), half covered by w136, a part 20 m tall from (70, 100) to (80,
// 110). w138, 9 m tall from (100, 100) to (115, 112), and w139 a part with
// no height of its own from (100, 100) to (107, 112). w140, 10 m tall from
// (-14, 200) to (16, 220), across the meridian (the border of the east and
// west cells; its middle east of it), and w141, a part 25 m tall from (-12,
// 204) to (2, 216), across it too, its middle west of it. w150, a canopy (building=roof) 4 m tall
// from (120, 130) to (136, 140), beside w151, a building 6 m tall from (120,
// 141) to (136, 150); w152, a canopy with no height, from (140, 130) to
// (146, 136): not drawn. w155, 7 m tall from (150, 100) to (160, 110), no
// parts. w157, a polygon tagged only building:part, from (170, 100) to (175,
// 105), in no outline: not drawn; w158, another, from (150, 100) to (160.2,
// 105), 2 % of it outside w155: no part of it, not drawn. w163, 8 m tall
// from (120, 112) to (135, 122), and in it two parts tagged building=yes too
// on one footprint, from (120, 111.95) to (128, 122) (0.5 % of it outside
// the outline, drawn inside it): w160 from the ground to 20 m, w161 from 10
// to 25 m (their keys under the outline's, their footprint each other's).
// w175, 20 m tall from (70, 115) to (90, 125), wholly covered by its parts:
// two towers, w176 from (70, 115) to (76, 125) and w178 from (84, 115) to
// (90, 125), 20 m, and between them w177, a bridge from 10 to 14 m (open
// beneath: a way under it). w180, with no height (the default guess), from
// (100, 115) to (110, 122), and w181 a part with no height either from
// (100, 115) to (105, 122): its height the guess inherited, INVENTED. w153,
// a canopy 0.29 m tall from (140, 140) to (146, 146): its slab would lie
// in the ground, not drawn.
// With { buildingFile: "drawn" | "stale" | "none" } (a building drawn from
// its building file, docs/BUILDINGS.md), in the east cell on a level plinth
// at 22 m (PLINTH): w200, a long block 80 x 20 m from (40, 100) to (120,
// 120) with a block projecting 8 m south from (70, 92) to (90, 100), mapped
// 10 m tall, and inside it the parts w201 (a tower 58 m tall from (56, 106)
// to (64, 114)), w202 (the projecting block, 12 m) and w203 (from (104,
// 104) to (114, 114), 9 m: mapped after the file was written, so not named
// in it); w210, a plain shed 7 m tall from (140, 100) to (152, 112),
// with no file. The building file (BUILDING_FILE) draws w200 whole: the
// block (0-9 m) in two halves joined by a bridge raised from 4 to 9 m (open
// beneath; marked guess), the projecting block (0-12 m), a tower of five
// stages to 58 m and a spire (a free solid) on the east half's roof;
// in palette swatches: the block, the front, the tower (its lantern its own
// swatch), the spire (two of its triangles a named part, in a flat glass
// swatch), the bridge and the east half in none (massing.default). Its
// base is 22 m, the plinth's level; a ditch 0.4 m deep runs along its west
// wall from (34, 103) to (40.8, 117), so the ground there lies 0.4 m under
// the base along that edge (e7) alone. With "stale" the map's corner
// (120, 120) has since moved to (121, 120): the file no longer fits. With
// "none" the same place without the file (the map drawn as it is).
export const BUILDING_FILE_WAYS = [
  { id: 200, points: [[40, 100], [70, 100], [70, 92], [90, 92], [90, 100], [120, 100], [120, 120], [40, 120], [40, 100]], tags: { building: "yes", height: "10" } },
  { id: 201, points: [[56, 106], [64, 106], [64, 114], [56, 114], [56, 106]], tags: { "building:part": "yes", height: "58" } },
  { id: 202, points: [[70, 92], [90, 92], [90, 100], [70, 100], [70, 92]], tags: { "building:part": "yes", height: "12" } },
  { id: 203, points: [[104, 104], [114, 104], [114, 114], [104, 114], [104, 104]], tags: { "building:part": "yes", height: "9" } },
  { id: 210, points: [[140, 100], [152, 100], [152, 112], [140, 112], [140, 100]], tags: { building: "shed", height: "7" } },
];
export const BUILDING_FILE_BASE_M = 22;
// Level at BUILDING_FILE_BASE_M from (30, 86) to (130, 126), ramping to the
// plane over 6 m round it; the ditch along w200's west wall.
// (1 at 0, falling to 0 at `width`.)
const ramp = (d, width) => Math.min(1, Math.max(0, 1 - d / width));
export const plinth = (g) => (east, north) => {
  const w = ramp(Math.max(30 - east, east - 130, 86 - north, north - 126, 0), 6);
  const dig = 0.4 * Math.min(ramp(Math.max(0, east - 40.8), 1), ramp(Math.max(0, 34 - east), 1), ramp(Math.max(0, 103 - north), 1), ramp(Math.max(0, north - 117), 1));
  return w * (BUILDING_FILE_BASE_M - dig) + (1 - w) * g(east, north);
};
// The building file (made up): heights over the base, the frame's origin
// at w200's first corner (40, 100), u east, v north.
export const BUILDING_FILE = () => ({
  format: "worldkit/building", version: 1,
  key: { map_id: "w200", snapshot: "2026-01-15" },
  written: { model: "made-up-model", date: "2026-01-20", description: "description of w200, revision 1 (made up)" },
  fit: {
    outline: { lengths_m: [30, 8, 20, 8, 30, 20, 80, 20], turns_deg: [90, -90, 90, 90, -90, 90, 90, 90], e0_bearing_deg: 90, ev: "measured: the map's outline at the snapshot (made up)" },
    members: ["w201", "w202"], stands_on: "ground",
    base: { elevation_m: BUILDING_FILE_BASE_M, ev: "measured: survey ground round the building (made up)" },
  },
  frame: { origin: "e0.start", u_along: ["e0", "e4"] },
  volumes: [
    { id: "block", kind: "prism", plan: { footprint: { u: [null, 50], v: [0, null] } }, z: [0, 9], swatch: "brick.1", ev: "measured: survey roof (made up)" },
    { id: "bridge", kind: "prism", plan: { footprint: { u: [50, 60], v: [0, null] } }, z: [4, 9], ev: "guess: no photo shows under it (made up)" },
    { id: "east", kind: "prism", plan: { footprint: { u: [60, null], v: [0, null] } }, z: [0, 9], ev: "measured: survey roof (made up)" },
    { id: "front", kind: "prism", plan: { footprint: { u: [null, null], v: [null, 0] } }, z: [0, 12], swatch: "stone_terracotta.2", ev: "measured: survey roof (made up)" },
    { id: "tower", kind: "stack", centre: [20, 10], swatch: "stone_terracotta.1", ev: "measured: the map part's centre (made up)",
      stages: [
        { id: "shaft", plan: { rect: [8, 8] }, z: [0, 40], ev: "measured: map part and survey (made up)" },
        { id: "band", plan: { rect: [8, 8] }, z: [40, 44], ev: "seen: photo p1 (made up)" },
        { id: "cornice", plan: { rect: [10, 10] }, z: [44, 45], ev: "seen: photo p1 (made up)" },
        { id: "upper", plan: { rect: [6, 6] }, z: [45, 52], ev: "inferred: photo p2, from the band's width (made up)" },
        { id: "lantern", plan: { round: 4 }, z: [52, 58], swatch: "painted_smooth.9", ev: "seen: photo p2 (made up)" },
      ] },
    { id: "spire", kind: "solid", far: "bounds", swatch: "metal_sheet.3", parts: [{ id: "gilded", swatch: "glass.3", ranges: [[3, 1], [1, 1]] }], ev: "seen: photo p3 (made up)",
      vertices: [[68, 8, 9], [72, 8, 9], [72, 12, 9], [68, 12, 9], [70, 10, 13]],
      triangles: [[0, 2, 1], [0, 3, 2], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]] },
  ],
});
// With { buildingFileCase: "inside" | "inside-banded" | "overlap" | "outside" } (rule b
// against a building file, docs/BUILDINGS.md, In the build), north of the
// plinth on the gentle plane: w220, 10 m tall from (135, 140) to (165, 170);
// "inside": w221, 20 m tall from (145, 150) to (151, 156), wholly inside it,
// with a building file; "inside-banded": the same, and w222, a part of w220
// 15 m tall from (137, 142) to (141, 146) (w220 drawn in height bands);
// "overlap": w223, 8 m tall from (160, 165) to (170, 172), smaller than w220
// and overlapping its corner, with a building file. Rule b draws each file's
// building less w220: the build refuses the file. "outside": w224, from
// (100, 5) to (110, 15), south of the place's outline (in the map, not the
// place's), with a building file.
const rectWay = (id, [x0, y0, x1, y1], tags) => ({ id, points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], tags });
export const CASE_WAYS = {
  inside: [rectWay(220, [135, 140, 165, 170], { building: "yes", height: "10" }), rectWay(221, [145, 150, 151, 156], { building: "yes", height: "20" })],
  "inside-banded": [rectWay(220, [135, 140, 165, 170], { building: "yes", height: "10" }), rectWay(221, [145, 150, 151, 156], { building: "yes", height: "20" }), rectWay(222, [137, 142, 141, 146], { "building:part": "yes", height: "15" })],
  overlap: [rectWay(220, [135, 140, 165, 170], { building: "yes", height: "10" }), rectWay(223, [160, 165, 170, 172], { building: "yes", height: "8" })],
  outside: [rectWay(224, [100, 5, 110, 15], { building: "yes", height: "6" })],
};
// A building file of one prism over a mapped rectangle (its ring from the
// south-west corner, counter-clockwise: e0 runs east), made up.
export const rectBuildingFile = (key, [x0, y0, x1, y1], base, top) => ({
  format: "worldkit/building", version: 1,
  key: { map_id: key, snapshot: "2026-01-15" },
  written: { model: "made-up-model", date: "2026-01-20", description: `description of ${key} (made up)` },
  fit: {
    outline: { lengths_m: [x1 - x0, y1 - y0, x1 - x0, y1 - y0], turns_deg: [90, 90, 90, 90], e0_bearing_deg: 90, ev: "measured: the map's outline (made up)" },
    members: [], stands_on: "ground", base: { elevation_m: base, ev: "measured: survey ground (made up)" },
  },
  frame: { origin: "e0.start", u_along: ["e0"] },
  volumes: [{ id: "block", kind: "prism", plan: { footprint: { u: [null, null], v: [null, null] } }, z: [0, top], ev: "measured: survey roof (made up)" }],
});
const PART = { "building:part": "yes" };
export const PART_WAYS = [
  { id: 130, points: [[30, 100], [60, 100], [60, 130], [30, 130], [30, 100]], tags: { building: "yes", height: "12" } },
  { id: 131, points: [[30, 110], [40, 110], [40, 120], [30, 120], [30, 110]], tags: { ...PART, height: "30" } },
  { id: 132, points: [[32, 112], [38, 112], [38, 118], [32, 118], [32, 112]], tags: { ...PART, min_height: "30", height: "45" } },
  { id: 133, points: [[34, 114], [36, 114], [36, 116], [34, 116], [34, 114]], tags: { ...PART, min_height: "45", height: "60" } },
  { id: 134, points: [[50, 120], [60, 120], [60, 130], [50, 130], [50, 120]], tags: { ...PART, height: "4" } },
  { id: 135, points: [[70, 100], [90, 100], [90, 110], [70, 110], [70, 100]], tags: { building: "yes", height: "8" } },
  { id: 136, points: [[70, 100], [80, 100], [80, 110], [70, 110], [70, 100]], tags: { ...PART, height: "20" } },
  { id: 138, points: [[100, 100], [115, 100], [115, 112], [100, 112], [100, 100]], tags: { building: "yes", height: "9" } },
  { id: 139, points: [[100, 100], [107, 100], [107, 112], [100, 112], [100, 100]], tags: PART },
  { id: 140, points: [[-14, 200], [16, 200], [16, 220], [-14, 220], [-14, 200]], tags: { building: "yes", height: "10" } },
  { id: 141, points: [[-12, 204], [2, 204], [2, 216], [-12, 216], [-12, 204]], tags: { ...PART, height: "25" } },
  { id: 150, points: [[120, 130], [135.98, 130], [135.98, 140], [120, 140], [120, 130]], tags: { building: "roof", height: "4" } },
  { id: 151, points: [[120, 141], [136, 141], [136, 150], [120, 150], [120, 141]], tags: { building: "shed", height: "6" } },
  { id: 152, points: [[140, 130], [146, 130], [146, 136], [140, 136], [140, 130]], tags: { building: "roof" } },
  { id: 155, points: [[150, 100], [160, 100], [160, 110], [150, 110], [150, 100]], tags: { building: "yes", height: "7" } },
  { id: 157, points: [[170, 100], [175, 100], [175, 105], [170, 105], [170, 100]], tags: PART },
  { id: 158, points: [[150, 100], [160.2, 100], [160.2, 105], [150, 105], [150, 100]], tags: PART },
  { id: 153, points: [[140, 140], [146, 140], [146, 146], [140, 146], [140, 140]], tags: { building: "roof", height: "0.29" } },
  { id: 160, points: [[120, 111.95], [128, 111.95], [128, 122], [120, 122], [120, 111.95]], tags: { building: "yes", ...PART, height: "20" } },
  { id: 161, points: [[120, 111.95], [128, 111.95], [128, 122], [120, 122], [120, 111.95]], tags: { building: "yes", ...PART, min_height: "10", height: "25" } },
  { id: 163, points: [[120, 112], [135, 112], [135, 122], [120, 122], [120, 112]], tags: { building: "yes", height: "8" } },
  { id: 175, points: [[70, 115], [90, 115], [90, 125], [70, 125], [70, 115]], tags: { building: "yes", height: "20" } },
  { id: 176, points: [[70, 115], [76, 115], [76, 125], [70, 125], [70, 115]], tags: { ...PART, height: "20" } },
  { id: 177, points: [[76, 115], [84, 115], [84, 125], [76, 125], [76, 115]], tags: { ...PART, min_height: "10", height: "14" } },
  { id: 178, points: [[84, 115], [90, 115], [90, 125], [84, 125], [84, 115]], tags: { ...PART, height: "20" } },
  { id: 180, points: [[100, 115], [110, 115], [110, 122], [100, 122], [100, 115]], tags: { building: "yes" } },
  { id: 181, points: [[100, 115], [105, 115], [105, 122], [100, 122], [100, 115]], tags: PART },
  // Two roofs over ways (made up): w190 over a building passage w191 along its middle (not opened: its posts
  // stand clear of the way), w192 over a covered service way w193 along its middle (its posts clear of it too).
  { id: 190, points: [[30, 140], [45, 140], [45, 150], [30, 150], [30, 140]], tags: { building: "roof", height: "4" } },
  { id: 191, points: [[26, 145], [50, 145]], tags: { highway: "footway", tunnel: "building_passage" } },
  { id: 192, points: [[30, 160], [45, 160], [45, 170], [30, 170], [30, 160]], tags: { building: "roof", height: "6" } },
  { id: 193, points: [[26, 165], [50, 165]], tags: { highway: "service", covered: "yes" } },
].sort((a, b) => a.id - b.id); // (the map file lists ways in order of id)
// With { looks: "set" | "refused" | "both" } (docs/LOOKS.md, wiring step W1;
// made up), south of the plinth along Test Street, besides the building
// file's w200 (a hero) and w210 (massing):
// - w300, a block 18 m tall from (66, 66) to (84, 80), with a look;
// - w310, 9 m tall from (92, 66) to (122, 86), 8 m east of w300, with two
//   parts: w311 the whole outline 0 to 9 m (3 levels), w312 a tower from
//   (109, 66) to (122, 78), flush with the street face and the east wall,
//   9 to 30 m (7 levels); a look with a part for each;
// - w330, 15 m tall (4 levels) from (122, 66) to (134, 80), hard against
//   w310's east wall (its west face e3 against the tower to 30 m and the
//   podium at 9 m: a party wall, plain), a footway (w335) 4 m north of it
//   (its north face e2 a side face, not a street face), Test Street 6 m
//   south (e0 a street face); a look;
// - w370, 6 m tall from (130, 150) to (150, 164), with two parts: w371 the
//   whole outline 0 to 6 m (2 levels), w372 a tower from (135, 150) to
//   (145, 158) 6 to 20 m (4 levels); a look with a part for each (a second
//   looked building in parts: each building's members its own);
// - w380, 15 m tall (4 levels) from (60, 120) to (80, 132), hard against
//   the hero w200's north wall: w200's box is 10 m, its file's tower 58 m,
//   so w380's south face e0 is a party wall, plain to the hero's top; a
//   look.
// - w320, 12 m tall from (100, 130) to (120, 144), a node at (110, 130),
//   with a part w321 a diamond standing on that node, 20 m tall: the
//   outline less its part pinches there (its hole touches its outer ring),
//   so the build refuses its parts and draws it as one box; a look with a
//   part for w321 (dressed as one piece with the outline's look, listed).
// All on the gentle plane, in the east cell.
// "refused": w300's look in version 1, w310's with a placeholder model,
// w330's with a part for w312 (another building's member).
// "refuse-gen": looks the generator refuses (NOT YET BUILT): w340 with a
// roof part w341, w350 a roof (building=roof), w360 on a raised base
// (min_height 3); none of the set's.
// "both": w300's folder holds a building.json and a look.json.
const rectRing = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
export const LOOK_RINGS = {
  w300: rectRing([66, 66, 84, 80]), w310: rectRing([92, 66, 122, 86]), w311: rectRing([92, 66, 122, 86]), w312: rectRing([109, 66, 122, 78]), w330: rectRing([122, 66, 134, 80]),
  w370: rectRing([130, 150, 150, 164]), w371: rectRing([130, 150, 150, 164]), w372: rectRing([135, 150, 145, 158]), w380: rectRing([60, 120, 80, 132]),
  w340: rectRing([20, 66, 40, 82]), w341: rectRing([20, 66, 30, 82]), w350: rectRing([44, 66, 54, 76]), w360: rectRing([0, 66, 14, 80]),
  w320: [[100, 130], [110, 130], [120, 130], [120, 144], [100, 144]], w321: [[110, 130], [115, 135], [110, 140], [105, 135]],
};
const ringWay = (id, ring, tags) => ({ id, points: [...ring, ring[0]], tags });
export const LOOK_WAYS = [
  ringWay(300, LOOK_RINGS.w300, { building: "yes", height: "18" }),
  ringWay(310, LOOK_RINGS.w310, { building: "yes", height: "9" }),
  ringWay(311, LOOK_RINGS.w311, { ...PART, height: "9", "building:levels": "3" }),
  ringWay(312, LOOK_RINGS.w312, { ...PART, min_height: "9", height: "30", "building:levels": "7" }),
  ringWay(320, LOOK_RINGS.w320, { building: "yes", height: "12" }),
  ringWay(321, LOOK_RINGS.w321, { ...PART, height: "20" }),
  ringWay(330, LOOK_RINGS.w330, { building: "yes", height: "15", "building:levels": "4" }),
  ringWay(370, LOOK_RINGS.w370, { building: "yes", height: "6" }),
  ringWay(371, LOOK_RINGS.w371, { ...PART, height: "6", "building:levels": "2" }),
  ringWay(372, LOOK_RINGS.w372, { ...PART, min_height: "6", height: "20", "building:levels": "4" }),
  ringWay(380, LOOK_RINGS.w380, { building: "yes", height: "15", "building:levels": "4" }),
  { id: 335, points: [[122, 84], [136, 84]], tags: { highway: "footway" } },
];
export const REFUSE_GEN_WAYS = [
  ringWay(340, LOOK_RINGS.w340, { building: "yes", height: "10" }),
  ringWay(341, LOOK_RINGS.w341, { "building:part": "roof", height: "10", min_height: "6" }),
  ringWay(350, LOOK_RINGS.w350, { building: "roof", height: "5" }),
  ringWay(360, LOOK_RINGS.w360, { building: "yes", height: "12", min_height: "3" }),
];
export const STRADDLE = { format: "world-harness/piece", version: 2, id: "straddle", note: "a synthetic wall's piece", footprint: [[-90, -160], [130, -160], [130, -140], [-90, -140]], max_move_m: 1, replaces: ["w3"], ground: [], solids: [] };

// With { layerBridge: true, staleTouches: true }: the piece still lists
// the streets under the bridge in its touches, which the build no longer
// finds: a piece the build fails on (pieceFailing).
// With { hill: <rise> }: the hill rising <rise> m a metre, not 0.8 (and the
// mouth piece's walls its height): DRIVABLE_HILL for the game's drives.
export function writeWorldPlace(dir, { edgeLift = false, underground = false, westCut = false, straddle = false, building = false, layerBridge = false, ripple = false, staleTouches = false, fences = false, slopes = false, roofs = false, sloped = false, decks = false, roadTypes = false, buildingRules = false, passages = false, buildingParts = false, buildingFile = false, buildingFileCase = false, lookWays = LOOK_WAYS, looks = false, lookFiles = null, hill = 0.8 } = {}) {
  mkdirSync(dir, { recursive: true });
  // Include a sliver of the next cell for the bridges past the outline.
  const edge = decks === true || decks === "between" || decks === "between-raised" ? 235 : 220;
  const ring = [[-200, 20], [edge, 20], [edge, 240], [-200, 240]].map(lonLat);
  const place = {
    id: "world-test", display_name: "Synthetic world-tree place", origin: ORIGIN, clip_polygon: ring,
    osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 1, water_level_m: "none", world: "world",
  };
  writeFileSync(join(dir, "place.json"), json(place));
  markMadeUp(dir, "tests/fixtures/world-place.mjs");
  writeFileSync(join(dir, "place.osm"), osm({ underground, building, layerBridge, fences, slopes, roofs, sloped, decks, roadTypes, buildingRules, passages, buildingParts, buildingFile, buildingFileCase, lookWays, looks }));
  // With { ripple: true } (the suspect finder's fault injections): a 5 cm
  // ripple on the ground at a 1 m raster, so the drawn mesh has vertices
  // every metre or two to move.
  const g = hillGround(hill);
  const base = westCut ? (e, n) => g(e, n) + MOUND(e, n) : slopes ? (e, n) => g(e, n) + RAMP(e, n) : decks ? (e, n) => g(e, n) + DECK_HUMP(e, n) : buildingFile ? plinth(g) : g;
  // The shared edge is at about -5.89 m. Only west-side samples move.
  const lift = (e,n) => e < -6 ? 0.55 * Math.max(0,1-Math.hypot(e+7,n-114)/9) : 0;
  writeTerrain(join(dir, "terrain.tif"), edgeLift ? (e,n) => base(e,n) + lift(e,n) : ripple ? (e, n) => base(e, n) + 0.05 * Math.sin(e * 1.3) * Math.sin(n * 1.7) : base, { origin:ORIGIN, extent: { halfEastM: 480, halfNorthM: 460, pixelM: ripple || decks || buildingFile ? 1 : 4 } });
  const root = join(dir, "world");
  mkdirSync(root, { recursive: true });
  const selection=join(root,"selections",place.id);
  mkdirSync(selection,{recursive:true});
  writeFileSync(join(selection, "frame.json"), json({ format: "world-harness/world-frame", version: 1, place: "world-test", origin: ORIGIN, note: "synthetic" }));
  const pieceDir = join(squareDir(root, EAST_CELL), "pieces", "mouth");
  mkdirSync(pieceDir, { recursive: true });
  // Without the bridge tag the street runs under no structure: the piece
  // touches only the tunnel's far mouth.
  const piece = mouthPiece(g);
  if (layerBridge && !staleTouches) piece.touches = piece.touches.filter((id) => id.startsWith("tunnel_mouth:"));
  writeFileSync(join(pieceDir, "piece.json"), json(pieceToFile(piece, projection)));
  writeFileSync(join(pieceDir, "evidence.json"), json([{ source: "a made-up street-level imagery service", checked: "2026-01-02", result: "no imagery of the portal" }]));
  const spot = (code, name, files) => {
    const d = join(squareDir(root, code), "spots", name);
    mkdirSync(d, { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(d, file), text);
  };
  spot(EAST_CELL, "tunnel_mouth.w2.start", { "decision.json": json({ spot: "tunnel_mouth:w2:start", decision: "piece", piece: "mouth", max_move_m: 12, reason: "a portal made by hand", date: "2026-01-02" }) });
  spot(SHARED, "retaining_wall.w3", { "coverage.json": json([WEST_CELL,EAST_CELL]), "decision.json": json(straddle
    ? { spot: "retaining_wall:w3", decision: "piece", piece: "straddle", max_move_m: 1, reason: "a wall made by hand", date: "2026-01-02" }
    : { spot: "retaining_wall:w3", decision: "accept", reason: "a low wall, drawn as the map's line", date: "2026-01-02" }) });
  if (straddle) {
    mkdirSync(join(root, SHARED, "pieces", "straddle"), { recursive: true });
    writeFileSync(join(root, SHARED, "pieces", "straddle", "coverage.json"),json([WEST_CELL,EAST_CELL]));
    writeFileSync(join(root, SHARED, "pieces", "straddle", "piece.json"), json(pieceToFile(STRADDLE, projection)));
    writeFileSync(join(root, SHARED, "pieces", "straddle", "evidence.json"), json([]));
  }
  spot(EAST_CELL, "retaining_wall.w4", { "notes.md": "Looked at; no decision yet.\n" });
  if (buildingFile && buildingFile !== "none") {
    const d = join(squareDir(root, EAST_CELL), "buildings", "w200");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "building.json"), json(BUILDING_FILE()));
    writeFileSync(join(d, "notes.md"), "A made-up building file for the build's tests.\n");
  }
  if (buildingFileCase) {
    const [key, box, top] = { overlap: ["w223", [160, 165, 170, 172], 8], outside: ["w224", [100, 5, 110, 15], 6] }[buildingFileCase] ?? ["w221", [145, 150, 151, 156], 20];
    const d = join(squareDir(root, EAST_CELL), "buildings", key);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "building.json"), json(rectBuildingFile(key, box, Math.round(plane(box[0], box[1]) * 100) / 100, top)));
  }
  // Looks (lookFiles: map key -> the look's JSON, made by the test).
  if (looks && lookFiles) {
    for (const [key, file] of Object.entries(lookFiles)) {
      const d = join(squareDir(root, EAST_CELL), "buildings", key);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, "look.json"), json(file));
      if (looks === "both" && key === "w300") writeFileSync(join(d, "building.json"), json(rectBuildingFile("w300", [66, 66, 84, 80], 21, 18)));
    }
  }
  spot(WEST_CELL, "retaining_wall.w6", { "decision.json": json({ spot: "retaining_wall:w6", decision: "accept", reason: "a low wall far west, drawn as the map's line", date: "2026-01-02" }) });
  return { place: join(dir, "place.json"), root, selection };
}
