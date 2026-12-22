// The halving grid (WorldCRS84Quad, docs/TILES3D_FORMAT.md, The grid): at
// level L the world is 2^(L+1) tiles east-west by 2^L north-south, each
// 180°/2^L a side; a tile is (L, x, y), x from 0 at 180° W eastward, y from
// 0 at 90° S northward. Tile levels T0..T4 are grid levels 18..14. The world
// tree's two roots are the grid's two level-0 tiles; each names its files by
// its own implicit coordinates (x less 2^L for the east root).

import { metresPerDegree } from "./projection.mjs";

/** Grid level of tile levels T0..T4. */
export const T_LEVELS = Object.freeze([18, 17, 16, 15, 14]);
export const MAX_LEVEL = 18;

const checkLevel = (L) => {
  if (!Number.isInteger(L) || L < 0 || L > MAX_LEVEL) throw new Error(`grid level ${L}: a whole number from 0 to ${MAX_LEVEL}`);
};
const columns = (L) => 2 ** (L + 1);
const rows = (L) => 2 ** L;

/** Longitude of the k-th line east of 180° W at level L (k may be any number: a finer line). */
export const lineLon = (L, k) => (k * 180) / 2 ** L - 180;
/** Latitude of the k-th line north of 90° S at level L. */
export const lineLat = (L, k) => (k * 180) / 2 ** L - 90;

export function tileBounds(L, x, y) {
  checkLevel(L);
  return { west: lineLon(L, x), south: lineLat(L, y), east: lineLon(L, x + 1), north: lineLat(L, y + 1) };
}

/** The tile at level L holding (lon, lat); a point on a line is in the tile east or north of it. */
export function tileAt(L, lon, lat) {
  checkLevel(L);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`tileAt: (${lon}, ${lat}) is not a number`);
  if (lat < -90 || lat > 90) throw new Error(`tileAt: latitude ${lat} off the Earth`);
  const n = columns(L);
  const x = ((Math.floor(((lon + 180) * 2 ** L) / 180) % n) + n) % n;
  const y = Math.min(rows(L) - 1, Math.floor(((lat + 90) * 2 ** L) / 180));
  return { x, y };
}

export const tileId = (L, x, y) => `${L}/${x}/${y}`;

export function parseTileId(id) {
  const m = /^(\d+)\/(\d+)\/(\d+)$/u.exec(String(id));
  const [L, x, y] = m ? m.slice(1).map(Number) : [];
  if (!m || L > MAX_LEVEL || x >= columns(L) || y >= rows(L)) throw new Error(`tile id ${JSON.stringify(id)}: not L/x/y on the grid (L 0 to ${MAX_LEVEL}, x below 2^(L+1), y below 2^L)`);
  return { L, x, y };
}

export function parentTile(L, x, y) {
  checkLevel(L);
  if (L === 0) throw new Error(`tile ${tileId(L, x, y)}: a level-0 tile has no parent (it is a root)`);
  return { L: L - 1, x: Math.floor(x / 2), y: Math.floor(y / 2) };
}

/** The four children, south-west, south-east, north-west, north-east. */
export function childTiles(L, x, y) {
  checkLevel(L + 1);
  return [0, 1].flatMap((dy) => [0, 1].map((dx) => ({ L: L + 1, x: 2 * x + dx, y: 2 * y + dy })));
}

/** The root holding grid tile (L, x) and the tile's implicit x in it. */
export function rootOf(L, x) {
  checkLevel(L);
  return x < 2 ** L ? { root: "w", ix: x } : { root: "e", ix: x - 2 ** L };
}

export function gridX(root, L, ix) {
  checkLevel(L);
  if (root === "w") return ix;
  if (root === "e") return ix + 2 ** L;
  throw new Error(`root ${JSON.stringify(root)}: "w" or "e"`);
}

export function contentUri(L, x, y) {
  const { root, ix } = rootOf(L, x);
  return `${root}/t/${L}/${ix}/${y}.glb`;
}

export function subtreeUri(L, x, y) {
  const { root, ix } = rootOf(L, x);
  return `${root}/s/${L}/${ix}/${y}.subtree`;
}

/** A tile's width W and height H, metres: its side, 180°/2^L, times the metres a degree east and north at its middle latitude (projection.mjs metresPerDegree). */
export function tileSizeM(L, y) {
  checkLevel(L);
  const side = 180 / 2 ** L;
  const [east, north] = metresPerDegree((lineLat(L, y) + lineLat(L, y + 1)) / 2);
  return { W: east * side, H: north * side };
}

/**
 * A tile's frame to the Earth, as a reader decodes the format's positions
 * by the tile's address (docs/TILES3D_FORMAT.md, Positions): a point px
 * metres east and pz metres south of tile (L, x, y)'s north-west corner in
 * its frame (glb-read.mjs readTile's p, fractions of the tile's W and H,
 * tileSizeM) lies at [lon, lat], px / W of the tile's side east of its west
 * side and pz / H south of its north side. A reader then plans it with its
 * own projection (toPlan); no plan rectangle enters the decode.
 */
export function tileLonLat(L, x, y) {
  const { west, south, east, north } = tileBounds(L, x, y);
  const { W, H } = tileSizeM(L, y);
  return (px, pz) => [west + (px / W) * (east - west), north - (pz / H) * (north - south)];
}

/** The tiles at level `finer` under tile (L, x, y): west to east, then south to north. */
export function tilesUnder(L, x, y, finer) {
  checkLevel(L);
  checkLevel(finer);
  if (finer <= L) throw new Error(`tilesUnder: level ${finer} is not finer than ${L}`);
  const n = 2 ** (finer - L);
  const out = [];
  for (let dy = 0; dy < n; dy += 1) for (let dx = 0; dx < n; dx += 1) out.push({ L: finer, x: x * n + dx, y: y * n + dy });
  return out;
}

/**
 * A place's plan lattice (the build's frame, pipeline/lib/projection.mjs):
 * the grid's lines at T0's resolution (grid level 18) in whole plan
 * millimetres, each computed once, so neighbours, and a tile and the tiles
 * under it, share their sides exactly. rect(L, x, y): a tile's rectangle,
 * [west, south, east, north] plan mm, for L from T4 (14) to T0 (18).
 * at(L, [x, y]): the tile {x, y} at level L whose rectangle holds a plan
 * point (metres), its west and south sides in, its east and north out: by
 * the lattice's lines, which a point within half a millimetre of one may
 * read otherwise from its longitude and latitude.
 */
export function createPlanLattice(projection) {
  const { lon, lat } = projection.origin;
  const xs = new Map();
  const ys = new Map();
  const lineX = (k) => {
    if (!xs.has(k)) xs.set(k, Math.round(projection.toPlan([lineLon(MAX_LEVEL, k), lat])[0] * 1000));
    return xs.get(k);
  };
  const lineY = (k) => {
    if (!ys.has(k)) ys.set(k, Math.round(projection.toPlan([lon, lineLat(MAX_LEVEL, k)])[1] * 1000));
    return ys.get(k);
  };
  const tileLevel = (L) => {
    if (!T_LEVELS.includes(L)) throw new Error(`plan lattice: grid level ${L} is not a tile level (T4 = 14 to T0 = 18)`);
    return 2 ** (MAX_LEVEL - L);
  };
  return {
    lineX,
    lineY,
    rect(L, x, y) {
      const n = tileLevel(L);
      return [lineX(x * n), lineY(y * n), lineX((x + 1) * n), lineY((y + 1) * n)];
    },
    at(L, [px, py]) {
      const n = tileLevel(L);
      let { x, y } = tileAt(L, ...projection.toLonLat([px, py]));
      const [mx, my] = [px * 1000, py * 1000];
      while (mx < lineX(x * n)) x -= 1;
      while (mx >= lineX((x + 1) * n)) x += 1;
      while (my < lineY(y * n)) y -= 1;
      while (my >= lineY((y + 1) * n)) y += 1;
      return { x, y };
    },
  };
}

/**
 * The built band (docs/TILES3D_LOADER.md, Not built, and the band; the
 * game's EarthFrame ROW_MIN, ROW_MAX): whole cell rows (grid level 16)
 * [2185, 63351), about 84° S to 84° N. The world is built only there.
 */
export const BAND_ROWS = Object.freeze([2185, 63351]);

/**
 * Whether tile (L, y) holds any of the built band's cell rows. A tile at a
 * cell's level or finer lies in one row, so it is wholly in or out; a T3 or
 * T4 tile (2 or 4 cell rows) may straddle the band's edge (its rows outside
 * are pad, never content).
 */
export function inBand(L, y) {
  checkLevel(L);
  return lineLat(L, y + 1) > lineLat(16, BAND_ROWS[0]) && lineLat(L, y) < lineLat(16, BAND_ROWS[1]);
}

/** Smallest global grid tile containing a record's full geographic
 * geometry, capped at T2. The common directory above both roots is "".
 * Always use the uncut geometry, independent of which cells are built. */
export function authoredOwner(points) {
  if (!points.length) throw Error("Cannot file empty geometry");
  const L = T_LEVELS[2];
  let owner;
  for (const [lon,lat] of points) {
    if (Math.abs(lon) > 180) throw Error("Invalid authored longitude " + lon);
    const {x,y} = tileAt(L,lon,lat);
    if (owner === null) continue;
    owner ??= {L,x,y};
    while (owner.x !== (x >> (L-owner.L)) || owner.y !== (y >> (L-owner.L))) {
      if (!owner.L) { owner = null; break; }
      owner = parentTile(owner.L,owner.x,owner.y);
    }
  }
  return owner ? tileId(owner.L,owner.x,owner.y) : "";
}

// Authored records stop at T2. The empty path owns work spanning the two roots.
export function squarePath(id) {
  if (id === "") return "";
  const {L,x,y} = parseTileId(id);
  if (L > T_LEVELS[2] || tileId(L,x,y) !== id) throw Error("Invalid authored square: "+id);
  return id;
}

export function ancestors(id) {
  squarePath(id);
  const path = [];
  while (id) {
    const {L,x,y} = parseTileId(id);
    id = L ? tileId(L-1,x>>1,y>>1) : "";
    path.push(id);
  }
  return path;
}

export function containsSquare(owner,id) {
  if (owner === "") return true;
  const a = parseTileId(owner), b = parseTileId(id);
  const shift = b.L-a.L;
  return shift >= 0 && (b.x>>shift) === a.x && (b.y>>shift) === a.y;
}

export function commonSquare(ids) {
  if (!ids.length) throw Error("a square of no cells");
  for (const id of ids) squarePath(id);
  return [ids[0],...ancestors(ids[0])].find(owner => ids.every(id => containsSquare(owner,id)));
}

export function cellIndexOf(lat,lon) {
  const {x,y} = tileAt(T_LEVELS[2],lon,lat);
  return [x,y];
}
export const codeAt = (x,y) => squarePath(tileId(T_LEVELS[2],x,y));
export const cellOf = (lat,lon) => codeAt(...cellIndexOf(lat,lon));
export function indexOf(id) {
  const {L,x,y} = parseTileId(squarePath(id));
  if (L !== T_LEVELS[2]) throw Error("Expected T2 cell: "+id);
  return [x,y];
}
export const cellBounds = id => tileBounds(T_LEVELS[2],...indexOf(id));
