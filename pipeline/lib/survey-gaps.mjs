// Where the survey has no data, against what the build meshes as land
// (docs/CHUNK_FORMAT.md, No data in the survey). One rule, read once before any
// meshing: every survey grid vertex the build will mesh as land must have a
// height. Land is the ground inside the place's outline and the margin
// round it; without a water level, every cell built, whole, and the margin
// round it (the ground outside the outline is then meshed as terrain too).
// With a water level the ground outside the outline is drawn as sea, the
// one definition of sea there is: no data there is no fault, and is
// counted, per cell, except in a sea cell (docs/PLACE.md, sea_area): that
// is known sea, not unknown ground.

import { farLevelSettings } from "./far-levels.mjs";
import { bounds, distanceToLine, multiPolygonContains } from "./geometry.mjs";
import { LEVELS } from "./slice.mjs";
import { invariant, round3 } from "./util.mjs";

// The margin round the land read too, metres. Land reaches past the
// outline by at most the farthest a level's simplification moves the
// outline (outlineShiftM: slice.mjs meshes a quarter within its level's
// outline tolerance, a group within half its level's, 4 m at level 4's
// default 8 m), and a point of land reads the three corners of the survey
// triangle it lies in (far-mesh.mjs createSurvey heightAt), at most a
// cell's diagonal away. So
//   margin = outlineShiftM + gridM · √2, and never less than 10 m,
// the margin read before it followed the grid, so nothing refused then
// passes now (at a 1 m grid and the default levels the formula alone
// gives 5.4 m; at a 16 m grid, 26.6 m).
export const SURVEY_MARGIN_FLOOR_M = 10;
export const surveyMarginM = ({ gridM, outlineShiftM }) => Math.max(SURVEY_MARGIN_FLOOR_M, outlineShiftM + gridM * Math.SQRT2);
// The farthest a level moves the outline (surveyMarginM's outlineShiftM)
// for a place's far_levels: level 1's quarters by its outline tolerance,
// the groups of levels 2 to 4 by half theirs (slice.mjs). The build's
// survey check and the fetch's terrain area (tools/lib/fetch-plan.mjs)
// both read it.
export const levelsOutlineShiftM = (farLevels) => Math.max(LEVELS[1].outline_tolerance_m, ...[1, 2, 3].map((k) => farLevelSettings(farLevels, k).outline_tolerance_m / 2));

/**
 * surface: { vertexElevation(i, j) } (terrain-surface.mjs), gridM its
 * spacing; cells: [{ code, rect: [west, south, east, north] plan metres }],
 * the cells built (the halving grid's T2 cells, build-slice.mjs: code a
 * grid id, rect its lattice rectangle), in the grid's order; clip: the place (plan multipolygon); water: the water
 * level or null; projection: for lon/lat; outlineShiftM: as surveyMarginM;
 * knownSea: [[west, south, east, north]] plan metres, the place's sea
 * cells, where no data outside the land (on their lines too) is not counted.
 * Returns { marginM (surveyMarginM's), land: [{ code, count,
 * at: [east, north], lonLat }] (a cell's land vertices with no data: the
 * first and how many; none when the survey covers the land), outside: {
 * code: count } (with a water level: no data outside the outline, in the
 * cells built and their margin, not in knownSea) }, each in the order of
 * the cells given. A vertex counts once: in the cell built whose rectangle
 * holds it (west and south sides in, east and north out), or, in a margin
 * beyond every cell built, in the first one (in the order given) whose
 * margin holds it.
 */
export function surveyGaps({ surface, gridM, cells, clip, water, projection, outlineShiftM, knownSea = [] }) {
  invariant(Number.isFinite(outlineShiftM) && outlineShiftM >= 0, "surveyGaps: outlineShiftM, the farthest a level moves the outline, in metres");
  const marginM = surveyMarginM({ gridM, outlineShiftM });
  const contains = multiPolygonContains(clip);
  const rings = clip.flat().map(ring => [...ring, ring[0]]);
  const box = water != null && rings.length ? bounds(clip) : null;
  // The bounding box only accelerates distant cells. Keep a metre of
  // slack so rounding at the margin always reaches the exact distance test.
  const offshoreM = marginM + 1;
  const land = new Map();
  const outside = {};

  // Work in inclusive survey indices. Subtract earlier cells' expanded
  // rectangles row by row instead of storing every missing vertex at sea.
  // Keep the original loop's upper-bound comparison for fractional grids.
  function last(m) {
    let k = Math.floor(m / gridM);
    while (k * gridM > m) k--;
    while ((k + 1) * gridM <= m) k++;
    return k;
  }
  const range = ([a,b,c,d], pad) => [Math.ceil((a-pad)/gridM), Math.ceil((b-pad)/gridM), last(c+pad), last(d+pad)];
  const scans = cells.map(cell => range(cell.rect, marginM));
  // Sea membership compares projected metres on both sides.
  const seas = knownSea.map(([a,b,c,d]) => [-last(-a), -last(-b), last(c), last(d)]);
  for (const [k, {code: margin}] of cells.entries()) {
    const [left, bottom, right, top] = scans[k];
    const overlaps = ([a,b,c,d]) => c >= left && a <= right && d >= bottom && b <= top;
    const skip = scans.filter((r, n) => n < k && overlaps(r));
    const sea = seas.filter(overlaps);
    // Beyond the padded outline, known water can never contribute a
    // land refusal or an outside count. Still check all coastal margins.
    const offshore = water != null && (!box || right * gridM < box.min_x - offshoreM ||
      left * gridM > box.max_x + offshoreM || top * gridM < box.min_y - offshoreM || bottom * gridM > box.max_y + offshoreM);
    if (offshore) skip.push(...sea);
    skip.sort((a,b) => a[0] - b[0]);
    const nearby = cells.filter((_, n) => overlaps(scans[n]));
    // Only the outline's edges by this cell can lie within the margin of a
    // point in it. Found at the cell's first point without data: few have one.
    let edges;
    const isLand = p => {
      if (water == null || contains(p)) return true;
      const [x0, y0, x1, y1] = [left * gridM - offshoreM, bottom * gridM - offshoreM, right * gridM + offshoreM, top * gridM + offshoreM];
      edges ??= rings.flatMap(ring => ring.slice(1).map((b, n) => [ring[n], b])).filter(([a, b]) =>
        Math.max(a[0], b[0]) >= x0 && Math.min(a[0], b[0]) <= x1 && Math.max(a[1], b[1]) >= y0 && Math.min(a[1], b[1]) <= y1);
      return edges.some(edge => distanceToLine(p, edge) <= marginM);
    };
    function visit(i, j) {
      if (surface.vertexElevation(i, j) != null) return;
      const p = [i * gridM, j * gridM];
      const onLand = !offshore && isLand(p);
      if (!onLand && sea.some(([a,b,c,d]) => i >= a && i <= c && j >= b && j <= d)) return;
      const code = nearby.find(({rect:[a,b,c,d]}) => p[0] >= a && p[0] < c && p[1] >= b && p[1] < d)?.code ?? margin;
      if (!onLand) {
        outside[code] = (outside[code] ?? 0) + 1;
        return;
      }
      if (!land.has(code)) land.set(code, { code, count: 0, at: p.map(round3), lonLat: projection.toLonLat(p).map(v => Number(v.toFixed(7))) });
      land.get(code).count += 1;
    }
    for (let j = bottom; j <= top; j++) {
      let i = left;
      for (const [a,b,c,d] of skip) {
        if (j < b || j > d) continue;
        while (i < a) visit(i++, j);
        i = Math.max(i, c + 1);
      }
      while (i <= right) visit(i++, j);
    }
  }
  const order = new Map(cells.map((c, k) => [c.code, k]));
  return {
    marginM,
    land: [...land.values()].sort((a, b) => order.get(a.code) - order.get(b.code)),
    outside: Object.fromEntries(Object.entries(outside).sort(([a], [b]) => order.get(a) - order.get(b))),
  };
}

/**
 * The build's refusal for land with no survey, naming every cell, the first
 * spot and the counts; seaCells (a Set of codes): a cell named that is one
 * is said to be a sea cell, and why its survey is needed.
 */
export function surveyGapsText(land, { water, marginM, seaCells = new Set() }) {
  const total = land.reduce((sum, g) => sum + g.count, 0);
  const where = water == null ? `in the cells built and ${round3(marginM)} m round them (the place has no water level, so all of it is meshed as land)` : `inside the place's outline and ${round3(marginM)} m round it`;
  const [first] = land;
  return `the terrain raster has no data at ${total} survey vertices the build meshes as land, ${where}: ` +
    `${land.map((g) => `${g.code} ${g.count}`).join(", ")}; the first in ${first.code} at plan ${first.at.join(", ")} (lon ${first.lonLat[0]}, lat ${first.lonLat[1]}). ` +
    "The raster must cover the land; a water level draws only the ground outside the outline as water" +
    land.filter((g) => seaCells.has(g.code)).map((g) => `; the land within ${round3(marginM)} m of the sea cell ${g.code} (the survey margin) needs survey data inside the sea cell, and the raster has none there: move the outline at least ${round3(marginM)} m off the sea cell, or use a survey that covers it`).join("");
}
