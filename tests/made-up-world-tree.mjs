// A made-up world tree written by pipeline/lib/tiles3d-write.mjs (PHP-218):
// three made-up cells, two side by side in the east root and one in the
// west root, each whole (T2, its four T1 and sixteen T0), with their T3 and
// T4 tiles; ground a fan over each tile (corners and side middles shared
// with neighbours; a T3 or T4 tile's a fan over each of its built cells,
// none over the rest, as the build ships a block), skirts under every
// ground edge on a tile's side at every level; the tree refused, as the build
// refuses it, where neighbours differ on a side (refuseDifferingSides), at T0 one box
// building overhanging its tile's east side (with its hull and collision),
// west of it a wall barrier (its hull), a piece and a deck (flat quads).
// Heights are a made-up smooth function of longitude and latitude. Not a
// real place. Usage (from the repository root):
//   node tests/made-up-world-tree.mjs <out>
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const [out] = process.argv.slice(2);
if (!out) throw new Error("usage: node tests/made-up-world-tree.mjs <out>");
const { createProjection } = await import(join(repo, "pipeline/lib/projection.mjs"));
const { childTiles, tileBounds, tileAt, tilesUnder } = await import(join(repo, "pipeline/lib/quad-grid.mjs"));
const { objectLibrary } = await import(join(repo, "pipeline/lib/object-models.mjs"));
function writeLibrary() {
  const { variants } = JSON.parse(readFileSync(join(repo, "assets/trees/models.json")));
  writeFileSync(join(out, "library.json"), JSON.stringify(objectLibrary(new Map(Object.entries(variants)))));
}

const { tileGlb, writeWorld } = await import(join(repo, "pipeline/lib/tiles3d-write.mjs"));
// Refused, as the build refuses it, before writing: neighbours that differ on a side, or ground over a cell not built.
const { refuseDifferingSides } = await import(join(repo, "pipeline/lib/tile-sides.mjs"));
const materials = JSON.parse(readFileSync(join(repo, "assets/materials.json"), "utf8")).materials;
const SKIRT = [0.55, 0.55, 0.875, 1.75, 3.5];
const height = (lon, lat) => 20 + 6 * Math.sin(lon * 900) + 4 * Math.cos(lat * 700);

function region(cells, objects = true) {
  // One projection a region, at its first cell's middle.
  const b = tileBounds(16, cells[0][0], cells[0][1]);
  const projection = createProjection({ lon: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 });
  const rectOf = (L, x, y) => {
    const t = tileBounds(L, x, y);
    return [Math.round(projection.toPlan([t.west, 0])[0] * 1000), Math.round(projection.toPlan([0, t.south])[1] * 1000), Math.round(projection.toPlan([t.east, 0])[0] * 1000), Math.round(projection.toPlan([0, t.north])[1] * 1000)];
  };
  const P = (e, n) => {
    const [lon, lat] = projection.toLonLat([e / 1000, n / 1000]);
    return [e / 1000, height(lon, lat), -n / 1000];
  };
  const tiles = [];
  const built = new Set(cells.map(([cx, cy]) => `${cx}/${cy}`));
  const write = (L, x, y) => {
    const T = 18 - L;
    const [w, s, e, n] = rectOf(L, x, y);
    const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
    const ringOf = ([rw, rs, re, rn]) => {
      const [rx, ry] = [Math.round((rw + re) / 2), Math.round((rs + rn) / 2)];
      return { mx: rx, my: ry, ring: [[rw, rs], [rx, rs], [re, rs], [re, ry], [re, rn], [rx, rn], [rw, rn], [rw, ry]] };
    };
    const { ring } = ringOf([w, s, e, n]);
    const rings = L >= 16 ? [ringOf([w, s, e, n])] : tilesUnder(L, x, y, 16).filter((c) => built.has(`${c.x}/${c.y}`)).map((c) => ringOf(rectOf(16, c.x, c.y)));
    const positions = [];
    const normals = [];
    const indices = [];
    const tri = (a, b, c, nrm) => {
      const base = positions.length / 3;
      positions.push(...a, ...b, ...c);
      for (let k = 0; k < 3; k += 1) normals.push(...nrm);
      indices.push(base, base + 2, base + 1); // clockwise
    };
    const faceNormal = (a, b, c) => {
      const u = [0, 1, 2].map((k) => b[k] - a[k]);
      const v = [0, 1, 2].map((k) => c[k] - a[k]);
      const nn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...nn);
      return nn.map((q) => q / l);
    };
    // A T3 or T4 tile's ground covers only its built cells (as the build drops a block's cells not built): a fan
    // over each; a T0 to T2 tile's, its whole rectangle (one cell or less).
    for (const r of rings) {
      const mid = P(r.mx, r.my);
      for (let i = 0; i < 8; i += 1) {
        const [A, B, C] = [mid, P(...r.ring[i]), P(...r.ring[(i + 1) % 8])];
        tri(A, B, C, faceNormal(A, B, C));
      }
    }
    const ground = { node: "ground", feature: i0(x, y), group: -1, positions, normals, indices };
    // Skirts: both faces under every ground edge on the tile's sides.
    const sp = [];
    const sn = [];
    const si = [];
    const d = SKIRT[T];
    const onSide = ([ae, an], [be, bn]) => (ae === be && (ae === w || ae === e)) || (an === bn && (an === s || an === n));
    for (const r of rings) for (let i = 0; i < 8; i += 1) {
      if (!onSide(r.ring[i], r.ring[(i + 1) % 8])) continue;
      const [a, b] = [P(...r.ring[i]), P(...r.ring[(i + 1) % 8])];
      const [a2, b2] = [[a[0], a[1] - d, a[2]], [b[0], b[1] - d, b[2]]];
      const out = faceNormal(a, a2, b);
      for (const [p, q, r, nrm] of [[a, a2, b, out], [b, a2, b2, out], [a, b, a2, out.map((c) => -c)], [b, b2, a2, out.map((c) => -c)]]) {
        const base = sp.length / 3;
        sp.push(...p, ...q, ...r);
        for (let k = 0; k < 3; k += 1) sn.push(...nrm);
        si.push(base, base + 2, base + 1);
      }
    }
    const skirt = { node: "ground", feature: i0(x, y), group: -1, positions: sp, normals: sn, indices: si, skirt: true };
    const parts = [ground, skirt];
    // Every T0 tile collides (its ground from its collision mesh); objects add their hulls.
    let collision = T === 0 ? { convex: [] } : undefined;
    if (T === 0 && objects) {
      // A box building from the tile's middle to 30 m past its east side, 12 m tall.
      const [x0, x1, n0, n1] = [mx, e + 30_000, my - 8_000, my + 8_000];
      const base = height(...projection.toLonLat([mx / 1000, my / 1000])) - 1;
      const top = base + 13;
      const c = (ee, nn, h) => [ee / 1000, h, -nn / 1000];
      const corners = [c(x0, n0, base), c(x1, n0, base), c(x1, n1, base), c(x0, n1, base), c(x0, n0, top), c(x1, n0, top), c(x1, n1, top), c(x0, n1, top)];
      const bp = [];
      const bn = [];
      const bi = [];
      const quad = (a, b, cc, dd, nrm) => {
        for (const [p, q, r] of [[a, b, cc], [a, cc, dd]]) {
          const k = bp.length / 3;
          bp.push(...p, ...q, ...r);
          for (let j = 0; j < 3; j += 1) bn.push(...nrm);
          bi.push(k, k + 2, k + 1);
        }
      };
      const [A, B, C, D, E, F, G, H] = corners;
      quad(E, F, G, H, [0, 1, 0]); // roof, counter-clockwise from above: east then north
      quad(A, B, F, E, [0, 0, 1]); // south face
      quad(B, C, G, F, [1, 0, 0]);
      quad(C, D, H, G, [0, 0, -1]);
      quad(D, A, E, H, [-1, 0, 0]);
      parts.push({ node: "buildings", feature: "building", group: 0, positions: [...bp], normals: [...bn], indices: [...bi] });
      // West of the building: a wall barrier (a thin box with its hull) north of the middle; south of it a
      // piece (a 10 m square 1 m above the ground) and a deck (one 3 m above it), each a flat quad in colour.
      const gAt = (ee, nn) => height(...projection.toLonLat([ee / 1000, nn / 1000]));
      const wb = gAt(w + 15_000, my + 15_000) - 0.5;
      const wc = [c(w + 5_000, my + 15_000, wb), c(w + 25_000, my + 15_000, wb), c(w + 25_000, my + 15_400, wb), c(w + 5_000, my + 15_400, wb), c(w + 5_000, my + 15_000, wb + 2.5), c(w + 25_000, my + 15_000, wb + 2.5), c(w + 25_000, my + 15_400, wb + 2.5), c(w + 5_000, my + 15_400, wb + 2.5)];
      bp.length = bn.length = bi.length = 0;
      const [WA, WB, WC, WD, WE, WF, WG, WH] = wc;
      quad(WE, WF, WG, WH, [0, 1, 0]);
      quad(WA, WB, WF, WE, [0, 0, 1]);
      quad(WB, WC, WG, WF, [1, 0, 0]);
      quad(WC, WD, WH, WG, [0, 0, -1]);
      quad(WD, WA, WE, WH, [-1, 0, 0]);
      quad(WA, WD, WC, WB, [0, -1, 0]); // a barrier is a whole box: 12 triangles
      parts.push({ node: "barriers_wall", feature: "wall", group: 1, positions: [...bp], normals: [...bn], indices: [...bi] });
      const flat = (node, x0, n0, up, side = 10_000) => {
        const y = gAt(x0 + side / 2, n0 + side / 2) + up;
        const q = [c(x0, n0, y), c(x0 + side, n0, y), c(x0 + side, n0 + side, y), c(x0, n0 + side, y)];
        bp.length = bn.length = bi.length = 0;
        quad(q[0], q[1], q[2], q[3], [0, 1, 0]);
        return { node, feature: "piece", group: node === "pieces" ? 2 : 3, positions: [...bp], normals: [...bn], indices: [...bi], colors: Array.from({ length: bp.length / 3 }, () => [0.8, 0.5, 0.2, 1]).flat() };
      };
      // The deck inside its tile's rectangle (the writer cuts decks on the tile's sides and refuses one past them):
      // 20 m in and 10 m a side, or on a tile narrower than about 65 m (far from the equator) 31 % in and 40 % of
      // its width a side.
      const deckIn = Math.round(Math.min(20_000, 0.31 * (e - w)));
      const deckSide = Math.round(Math.min(10_000, 0.4 * (e - w)));
      parts.push(flat("pieces", w + 5_000, my - 25_000, 1), flat("decks", w + deckIn, my - 25_000, 3, deckSide));
      collision = { convex: [{ node: "buildings", group: 0, points: corners.flat() }, { node: "barriers_wall", group: 1, points: wc.flat() }] };
    }
    const glb = tileGlb({ level: T, palette: [["area:grass", "area_grass"], ["road:vehicle", "road_vehicle"], ["natural:water", "water"]], parts, ...(collision ? { collision } : {}) }, { L, x, y, rectMm: [w, s, e, n], projection, materials });
    tiles.push({ L, x, y, glb });
  };
  const i0 = (x, y) => (x + y) % 2; // alternate two features
  const seen = new Set();
  const once = (L, x, y) => {
    const k = `${L}/${x}/${y}`;
    if (seen.has(k)) return;
    seen.add(k);
    write(L, x, y);
  };
  for (const [cx, cy] of cells) {
    once(14, cx >> 2, cy >> 2);
    once(15, cx >> 1, cy >> 1);
    once(16, cx, cy);
    for (const q of childTiles(16, cx, cy)) {
      once(17, q.x, q.y);
      for (const s of childTiles(17, q.x, q.y)) once(18, s.x, s.y);
    }
  }
  return { tiles, projection, P };
}

// Made-up cells: two side by side (east root), one in the west root.
const east = tileAt(16, 23.4567, 31.2345);
const west = tileAt(16, -61.2345, -17.6543);
const row = (c, n) => Array.from({ length: n }, (_, k) => [c.x + k, c.y]);
const A = region(row(east, 2));
const Bw = region(row(west, 1));
const tiles = [...A.tiles, ...Bw.tiles];
// Each start on open ground, its sixteenth's middle and a third of the way to its north side (each T0 building
// stands along the middle line, 16 m wide, from the middle to 30 m past the east side; the wall 15 m north of it, the
// piece and deck south): the player and the cars parked at a start stand on the ground, not on a roof.
const sb = tileBounds(18, east.x * 4 + 1, east.y * 4 + 1);
const [slon, slat] = [(sb.west + sb.east) / 2, (sb.south + sb.north) / 2 + (sb.north - sb.south) / 3];
const wb = tileBounds(18, west.x * 4 + 1, west.y * 4 + 1);
const [wlon, wlat] = [(wb.west + wb.east) / 2, (wb.south + wb.north) / 2 + (wb.north - wb.south) / 3];
refuseDifferingSides(tiles);
rmSync(out, { recursive: true, force: true });
const r = writeWorld({ out, tiles, metadata: { water_level_m: 0, level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: SKIRT, draw_hysteresis_m: 440, starts: [{ name: "made-up east", lat: slat, lon: slon, height_m: height(slon, slat), heading_deg: 90 }, { name: "made-up west", lat: wlat, lon: wlon, height_m: height(wlon, wlat), heading_deg: 0 }] } });
writeLibrary();
console.log(JSON.stringify({ ...r, east_cells: row(east, 2).map(([x, y]) => `16/${x}/${y}`), west_cells: row(west, 1).map(([x, y]) => `16/${x}/${y}`) }));
