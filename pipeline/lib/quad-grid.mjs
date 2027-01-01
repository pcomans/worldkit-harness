// The halving grid (docs/TILES3D_FORMAT.md, The grid): at level L the world
// is 2^L rows of tiles, each 180°/2^L high. Below about 60° a row has
// 2^(L+1) tiles, each as wide in degrees as it is high (WorldCRS84Quad). As
// the meridians draw together the tiles widen: twice as wide from 60.47°,
// four times from 75.94°, eight times from 82.97° (span), so that none is
// much narrower than half its height. A tile is (L, x, y), x from 0 at 180°
// W eastward in its own row, y from 0 at 90° S northward. Tile levels T0..T4
// are grid levels 18..14. The world tree's roots are the grid's two level-0
// tiles, each a hemisphere, and in the widened bands every level-7 tile
// (rootOf); each names its files by its own implicit coordinates.

import { metresPerDegree } from "./projection.mjs";

/** Grid level of tile levels T0..T4. */
export const T_LEVELS = Object.freeze([18, 17, 16, 15, 14]);
export const MAX_LEVEL = 18;

const checkLevel = (L) => {
  if (!Number.isInteger(L) || L < 0 || L > MAX_LEVEL) throw new Error(`grid level ${L}: a whole number from 0 to ${MAX_LEVEL}`);
};
const rows = (L) => 2 ** L;

// The widened bands begin on lines of grid level 7, which a page of the tree
// begins on too: this many of its rows from the equator, each doubling the
// tiles' width once more. Above level 7 no tile has content, and none widens.
const BAND_LEVEL = 7;
const WIDENS = [43, 54, 59]; // 60.46875°, 75.9375°, 82.96875°

/** How many times wider than high, in degrees, the tiles of row y are at level L: 1, 2, 4 or 8. */
export function span(L, y) {
  checkLevel(L);
  if (L < BAND_LEVEL) return 1;
  const row = Math.floor(y / 2 ** (L - BAND_LEVEL)), half = rows(BAND_LEVEL) / 2;
  const out = row < half ? half - 1 - row : row - half; // rows from the equator
  return 2 ** WIDENS.filter((from) => out >= from).length;
}

/** How many tiles row y has at level L. */
export const columns = (L, y) => 2 ** (L + 1) / span(L, y);

/** Longitude of the k-th line east of 180° W at level L where no tile is widened (k may be any number: a finer line). A widened tile's sides are every span-th of them. */
export const lineLon = (L, k) => (k * 180) / 2 ** L - 180;
/** Latitude of the k-th line north of 90° S at level L. */
export const lineLat = (L, k) => (k * 180) / 2 ** L - 90;

const wrapped = (x, n) => ((x % n) + n) % n;

export function tileBounds(L, x, y) {
  checkLevel(L);
  const wide = span(L, y);
  return { west: lineLon(L, x * wide), south: lineLat(L, y), east: lineLon(L, (x + 1) * wide), north: lineLat(L, y + 1) };
}

/** The tile at level L holding (lon, lat); a point on a line is in the tile east or north of it. */
export function tileAt(L, lon, lat) {
  checkLevel(L);
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`tileAt: (${lon}, ${lat}) is not a number`);
  if (lat < -90 || lat > 90) throw new Error(`tileAt: latitude ${lat} off the Earth`);
  const y = Math.min(rows(L) - 1, Math.floor(((lat + 90) * 2 ** L) / 180));
  return { x: wrapped(Math.floor(((lon + 180) * 2 ** L) / 180 / span(L, y)), columns(L, y)), y };
}

export const tileId = (L, x, y) => `${L}/${x}/${y}`;

export function parseTileId(id) {
  const m = /^(\d+)\/(\d+)\/(\d+)$/u.exec(String(id));
  const [L, x, y] = m ? m.slice(1).map(Number) : [];
  if (!m || L > MAX_LEVEL || y >= rows(L) || x >= columns(L, y)) throw new Error(`tile id ${JSON.stringify(id)}: not L/x/y on the grid (L 0 to ${MAX_LEVEL}, y below 2^L, x below 2^(L+1), or a half, a quarter or an eighth of it where the tiles are widened)`);
  return { L, x, y };
}

/** Whether tile (L, y) is a root of the world tree: a hemisphere, or a level-7 tile of a widened band. */
export const isRoot = (L, y) => L === 0 || (L === BAND_LEVEL && span(L, y) > 1);

export function parentTile(L, x, y) {
  checkLevel(L);
  if (isRoot(L, y)) throw new Error(`tile ${tileId(L, x, y)}: a level-${L} tile has no parent${L ? " in a widened band" : ""} (it is a root)`);
  return { L: L - 1, x: Math.floor(x / 2), y: Math.floor(y / 2) };
}

/** The four children, south-west, south-east, north-west, north-east. Where they are roots (isRoot) they are not its children. */
export function childTiles(L, x, y) {
  checkLevel(L + 1);
  return [0, 1].filter((dy) => !isRoot(L + 1, 2 * y + dy)).flatMap((dy) => [0, 1].map((dx) => ({ L: L + 1, x: 2 * x + dx, y: 2 * y + dy })));
}

/**
 * The root whose tree holds grid tile (L, x, y), and the tile's address in it:
 * { root, level, ix, iy }. root: "w" or "e", a hemisphere, whose levels are the
 * grid's; or, in a widened band, the id of the level-7 tile over it, which is
 * level 0 of its own tree.
 */
export function rootOf(L, x, y) {
  if (L >= BAND_LEVEL && span(L, y) > 1) {
    const level = L - BAND_LEVEL, n = 2 ** level;
    const [rx, ry] = [Math.floor(x / n), Math.floor(y / n)];
    return { root: tileId(BAND_LEVEL, rx, ry), level, ix: x - rx * n, iy: y - ry * n };
  }
  checkLevel(L);
  return x < 2 ** L ? { root: "w", level: L, ix: x, iy: y } : { root: "e", level: L, ix: x - 2 ** L, iy: y };
}

/** The grid tile { L, x, y } at (level, ix, iy) in a root's tree: rootOf's inverse. Refused: a root, or an address in one, that is not in the world tree. */
export function gridTile(root, level, ix, iy) {
  let tile;
  if (root === "w" || root === "e") tile = { L: level, x: root === "w" ? ix : ix + 2 ** level, y: iy };
  else {
    const at = parseTileId(root);
    if (at.L !== BAND_LEVEL || !isRoot(at.L, at.y)) throw new Error(`root ${JSON.stringify(root)}: "w", "e" or a level-${BAND_LEVEL} tile of a widened band`);
    tile = { L: BAND_LEVEL + level, x: at.x * 2 ** level + ix, y: at.y * 2 ** level + iy };
  }
  const is = rootOf(tile.L, tile.x, tile.y);
  if (is.root !== root || is.level !== level || is.ix !== ix || is.iy !== iy) throw new Error(`${root}, level ${level}, ${ix}/${iy}: no tile of that root's tree`);
  return tile;
}

export const uriIn = (root, kind, level, ix, iy) => `${root}/${kind}/${level}/${ix}/${iy}.${kind === "t" ? "glb" : "subtree"}`;

function uriOf(kind, L, x, y) {
  const { root, level, ix, iy } = rootOf(L, x, y);
  return uriIn(root, kind, level, ix, iy);
}
export const contentUri = (L, x, y) => uriOf("t", L, x, y);
export const subtreeUri = (L, x, y) => uriOf("s", L, x, y);

/** The tile a file of the tree is of, { L, x, y }: contentUri's and subtreeUri's inverse. null: not such a file's name. */
export function tileOfUri(uri) {
  const m = /^([we]|\d+\/\d+\/\d+)\/(?:t\/(\d+)\/(\d+)\/(\d+)\.glb|s\/(\d+)\/(\d+)\/(\d+)\.subtree)$/u.exec(uri);
  return m && gridTile(m[1], ...(m[2] === undefined ? m.slice(5) : m.slice(2, 5)).map(Number));
}

/**
 * The tiles of row y at level L that lie over the longitudes from one line to
 * another (lineLon's k, which may pass 180° either way), west to east. Rows
 * past a pole have none.
 */
export function tilesOver(L, y, from, to) {
  checkLevel(L);
  if (y < 0 || y >= rows(L)) return [];
  const [wide, n] = [span(L, y), columns(L, y)];
  const first = Math.floor(from / wide), count = Math.min(n, Math.ceil(to / wide) - first);
  return Array.from({ length: count }, (_, k) => ({ L, x: wrapped(first + k, n), y }));
}

/** The tiles at level L over a box in degrees, row by row from the south, west to east; a side on a line takes in the tile east or north of it. */
export function tilesIn(L, [west, south, east, north]) {
  const line = (lon) => Math.floor(((lon + 180) * 2 ** L) / 180);
  const [first, last] = [tileAt(L, west, south).y, tileAt(L, east, north).y];
  return Array.from({ length: last - first + 1 }, (_, k) => tilesOver(L, first + k, line(west), line(east) + 1)).flat();
}

/** The tiles round tile (L, x, y), itself among them: `n` rows each way, over its own longitudes and `n` of its widths each side. */
export function tilesRound(L, x, y, n = 1) {
  const wide = span(L, y);
  return Array.from({ length: 2 * n + 1 }, (_, k) => tilesOver(L, y - n + k, (x - n) * wide, (x + 1 + n) * wide)).flat();
}

/** The tiles beyond each side of tile (L, x, y): one, but two where a widened tile meets the band nearer the equator, and none past a pole. */
export function tilesBeside(L, x, y) {
  const [wide, n] = [span(L, y), columns(L, y)];
  const over = (row) => tilesOver(L, row, x * wide, (x + 1) * wide);
  return { west: [{ L, x: wrapped(x - 1, n), y }], south: over(y - 1), east: [{ L, x: wrapped(x + 1, n), y }], north: over(y + 1) };
}

/** A tile's width W and height H, metres: its sides in degrees (180°/2^L high, span times that wide) times the metres a degree east and north at its middle latitude (projection.mjs metresPerDegree). */
export function tileSizeM(L, y) {
  checkLevel(L);
  const side = 180 / 2 ** L;
  const [east, north] = metresPerDegree((lineLat(L, y) + lineLat(L, y + 1)) / 2);
  return { W: east * side * span(L, y), H: north * side };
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
  if (L < BAND_LEVEL && [y * n, (y + 1) * n - 1].some((row) => span(finer, row) > 1)) throw new Error(`tilesUnder: tile ${tileId(L, x, y)} lies over a widened band, whose tiles have roots of their own`);
  const out = [];
  for (let dy = 0; dy < n; dy += 1) for (let dx = 0; dx < n; dx += 1) out.push({ L: finer, x: x * n + dx, y: y * n + dy });
  return out;
}

/**
 * A place's plan lattice (the build's frame, pipeline/lib/projection.mjs):
 * the grid's lines at T0's resolution (grid level 18, no tile widened) in whole plan
 * millimetres, each computed once, so neighbours, a widened tile and the two
 * beside it too, and a tile and the tiles under it share their sides exactly. rect(L, x, y): a tile's rectangle,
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
      const n = tileLevel(L), wide = n * span(L, y);
      return [lineX(x * wide), lineY(y * n), lineX((x + 1) * wide), lineY((y + 1) * n)];
    },
    at(L, [px, py]) {
      const n = tileLevel(L);
      const lonLat = projection.toLonLat([px, py]);
      const [mx, my] = [px * 1000, py * 1000];
      let { y } = tileAt(L, ...lonLat);
      while (my < lineY(y * n)) y -= 1;
      while (my >= lineY((y + 1) * n)) y += 1;
      // The row first: how wide its tiles are goes by it.
      const wide = n * span(L, y);
      let { x } = tileAt(L, lonLat[0], (lineLat(L, y) + lineLat(L, y + 1)) / 2);
      while (mx < lineX(x * wide)) x -= 1;
      while (mx >= lineX((x + 1) * wide)) x += 1;
      return { x, y };
    },
  };
}

/** The tiles at level L that hold any of a plan box ([west, south, east, north], metres), row by row from the south, west to east, by the lattice's lines. */
export function latticeTilesIn(lattice, L, [west, south, east, north]) {
  const [first, last] = [lattice.at(L, [west, south]).y, lattice.at(L, [west, north]).y];
  return Array.from({ length: last - first + 1 }, (_, k) => {
    const y = first + k, [, low, , high] = lattice.rect(L, 0, y), middle = (low + high) / 2000;
    const wide = span(L, y);
    return tilesOver(L, y, lattice.at(L, [west, middle]).x * wide, (lattice.at(L, [east, middle]).x + 1) * wide);
  }).flat();
}

/**
 * The built band (docs/TILES3D_FORMAT.md): whole cell rows (grid level 16)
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
 * geometry, capped at T2. The common directory above all roots is "".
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
    while (!containsSquare(tileId(owner.L,owner.x,owner.y),tileId(L,x,y))) {
      if (isRoot(owner.L,owner.y)) { owner = null; break; }
      owner = parentTile(owner.L,owner.x,owner.y);
    }
  }
  return owner ? tileId(owner.L,owner.x,owner.y) : "";
}

// Authored records stop at T2. The empty path owns work spanning roots.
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
    id = isRoot(L,y) ? "" : tileId(L-1,x>>1,y>>1);
    path.push(id);
  }
  return path;
}

export function containsSquare(owner,id) {
  if (owner === "") return true;
  const a = parseTileId(owner), b = parseTileId(id);
  const shift = b.L-a.L;
  // A tile above a widened band's roots holds none of the band's.
  if (a.L < BAND_LEVEL && span(b.L,b.y) > 1) return false;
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
