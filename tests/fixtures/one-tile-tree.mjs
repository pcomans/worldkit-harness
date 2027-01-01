// A made-up T0 tile written by the build's own stage and writer
// (tile-meshes.mjs tileStage, tiles3d-write.mjs tileGlb), and a one-tile
// world tree holding it, for the tests of the tests' reader
// (tests/reader.test.mjs) and the fault injector (tests/inject-tiles.test.mjs).
// Made-up shapes only, round no real place.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { createPlanLattice, rootOf, tileBounds } from "../../pipeline/lib/quad-grid.mjs";
import { tileStage } from "../../pipeline/lib/tile-meshes.mjs";
import { subtreeFile, tilesOf } from "../cesium/subtree-bytes.mjs";
import { FORMAT_VERSION, tileGlb } from "../../pipeline/lib/tiles3d-write.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../../assets/materials.json", import.meta.url), "utf8")).materials;
export const L = 18;
export const X = 2 ** 18 + 100_000;
export const Y = 2 ** 17 + 30_000;
const B = tileBounds(L, X, Y);
export const ORIGIN = { lon: (B.west + B.east) / 2, lat: (B.south + B.north) / 2 };
export const PROJECTION = createProjection(ORIGIN);
const projection = PROJECTION;
const lattice = createPlanLattice(projection);
export const RECT = lattice.rect(L, X, Y);
const [W0, S0, E0, N0] = RECT;
export const height = (e, n) => 12 + 0.00002 * (e - W0) + 0.00001 * (n - S0); // a made-up slope, metres; e, n plan mm

// The tile's ground: two triangles over its rectangle (terrain, then a
// road), counter-clockwise from above; one 10 m by 8 m box building, base
// 12.5 m, 6 m tall; a second, a 12 m square with a 4 m square courtyard (a
// hole); two 6 m boxes side by side, one wall between them, as tall as each
// other (PARTY); two bands, one on the other along a whole side (STACK); a
// band with a part's band standing inside its roof (BANDS); one deck slab (top, underside and sides); one fence.
// The side-by-side pair's east-west spans, and the stack's bands' north edge, base and height (metres from the tile's middle).
export const PARTY = [[0, 6], [6, 12]];
export const STACK = [[-20, 12, 4], [-25, 16, 6]];
// A building in bands as the far levels draw one (BANDS, the shape a build
// drew at T2): a lower band, a box with a notch on its south side and a
// hole, 12 m to 16 m, and a part's band on the notch, 16 m to 18 m, its
// north wall standing on an edge inside the lower band's roof (the only
// roof edge joining the notch's roof to the rest).
export const BANDS = { lower: [[16, -20], [22, -20], [22, -21.6], [26, -21.6], [26, -20], [32, -20], [32, -16], [16, -16]], hole: [[28.8, -19.2], [28.8, -17.2], [30.8, -17.2], [30.8, -19.2]], part: [[22, -21.6], [26, -21.6], [26, -20], [22, -20]] };
function mesh() {
  const corners = [[W0, S0], [E0, S0], [E0, N0], [W0, N0]];
  const [mx, my] = [Math.round((W0 + E0) / 2), Math.round((S0 + N0) / 2)];
  const box = [[mx, my], [mx + 10_000, my], [mx + 10_000, my + 8_000], [mx, my + 8_000]].map(([e, n]) => [e / 1000, n / 1000]);
  const yard = (a, b) => [[a, a], [b, a], [b, b], [a, b]].map(([e, n]) => [(mx + 15_000 + e * 1000) / 1000, (my + n * 1000) / 1000]);
  const rect = (e0, n0, e1, n1) => [[e0, n0], [e1, n0], [e1, n1], [e0, n1]].map(([e, n]) => [(mx + e * 1000) / 1000, (my + n * 1000) / 1000]);
  const deck = [[mx - 20_000, my], [mx - 12_000, my], [mx - 12_000, my + 4_000], [mx - 20_000, my + 4_000]];
  const top = deck.map(([e, n]) => [e / 1000, 15, -n / 1000]);
  const under = deck.map(([e, n]) => [e / 1000, 14.5, -n / 1000]);
  return {
    vertices: corners.map((point) => ({ point, height: height(...point) })),
    triangles: [{ key: "terrain", corners: [0, 1, 2] }, { key: "road_residential", corners: [0, 2, 3] }],
    palette: [{ key: "road_residential", material: "road_vehicle" }, { key: "terrain", material: "terrain" }],
    buildings: [{ footprint: [[box]], base_elevation_m: 12.5, height_m: 6 }, { footprint: [[yard(0, 12), yard(4, 8).reverse()]], base_elevation_m: 13, height_m: 4 },
      ...PARTY.map(([e0, e1]) => ({ footprint: [[rect(e0, -30, e1, -24)]], base_elevation_m: 12, height_m: 5 })),
      ...STACK.map(([n1, base, h]) => ({ footprint: [[rect(-30, -30, -20, n1)]], base_elevation_m: base, height_m: h })),
      { footprint: [[BANDS.lower, BANDS.hole].map((ring) => ring.map(([e, n]) => [(mx + e * 1000) / 1000, (my + n * 1000) / 1000]))], base_elevation_m: 12, height_m: 4 },
      { footprint: [[BANDS.part.map(([e, n]) => [(mx + e * 1000) / 1000, (my + n * 1000) / 1000])]], base_elevation_m: 16, height_m: 2 }],
    barriers: [{ barrier_class: "fence", height_m: 1.5, thickness_m: 0.1, lines: [[[mx / 1000, 13, -(my - 20_000) / 1000], [(mx + 6_000) / 1000, 13, -(my - 20_000) / 1000]]] }],
    pieces: [],
    decks: [{ positions: [...top, ...under], groups: [{ colour: [120, 120, 120], roughness: null, metallic: null, triangles: [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], ...[0, 1, 2, 3].flatMap((k) => [[k, 4 + k, 4 + ((k + 1) % 4)], [k, 4 + ((k + 1) % 4), (k + 1) % 4]])] }] }],
    objects: [],
  };
}
// level: the tile level drawn (from T2 on no undersides, no collision),
// the tile then the one holding (L, X, Y) at that level, its rectangle
// and the projection it was written with returned with it:
// { L, x, y, rect, projection, bytes }. buildings and barriers,
// when given, in place of the tile's own (as tile-meshes.mjs tileStage
// takes them: [{ footprint, base_elevation_m, height_m }] plan metres,
// [{ barrier_class, height_m, thickness_m, lines }] world metres); edit,
// when given, changes the staged tile before it is written (a fault the
// build never writes).
export function tileAt(level, { buildings, barriers, edit } = {}) {
  const [l, x, y] = [L - level, X >> level, Y >> level];
  const rect = lattice.rect(l, x, y);
  const stage = tileStage({ ...mesh(), ...(buildings ? { buildings } : {}), ...(barriers ? { barriers } : {}) }, { level, rect, skirt_m: 0.55, name: "made-up" });
  edit?.(stage);
  return { L: l, x, y, rect, projection, bytes: tileGlb(stage, { L: l, x, y, rectMm: rect, projection, materials: MATERIALS }) };
}
export const glb = () => tileAt(0).bytes;
// The tile's quantization: a step of its width or height over 65535.
export const STEP = Math.max(E0 - W0, N0 - S0) / 65535 / 1000;

// A one-tile world tree in a new folder: { out, done() }.
export function oneTileTree() {
  const out = mkdtempSync(join(tmpdir(), "worldkit-reader-"));
  const { root, ix } = rootOf(L, X, Y);
  mkdirSync(join(out, "tiles", root, "t", String(L), String(ix)), { recursive: true });
  const page = join(out, "tiles", root, "s", "14", String(ix >> 4));
  mkdirSync(page, { recursive: true });
  const bit = tilesOf(7, [[4, ix & 15, Y & 15]]);
  writeFileSync(join(page, (Y >> 4) + ".subtree"), subtreeFile({
    tile: bit, content: bit, child: 0, lengthTile: (4 ** 7 - 1) / 3, lengthChild: 4 ** 7,
  }));
  writeFileSync(join(out, "tiles", "tileset.json"), JSON.stringify({ metadata: { properties: { format_version: FORMAT_VERSION } } }));
  writeFileSync(join(out, "tiles", root, "t", String(L), String(ix), `${Y}.glb`), glb());
  return { out, done: () => rmSync(out, { recursive: true, force: true }) };
}

