// The place's grid cells (the halving grid's T2 cells, grid level 16, each
// 16/<x>/<y>): its land cells (every grid cell meeting the place's land)
// and its sea cells (docs/PLACE.md, sea_area), and the one meaning of "in
// the place" for a deck (docs/DECKS.md, Where a deck is drawn): anywhere in
// those cells, land or sea. The build plans and draws decks there and the
// derive step reads them there: both call this, so a deck is measured
// wherever it is drawn.

import { difference, intersect } from "./booleans.mjs";
import { readExtractRecord } from "./extract-record.mjs";
import { area, bounds, boundsOverlap, pointInMultiPolygon, rectangle } from "./geometry.mjs";
import { createPlanLattice, tileAt, tileBounds, tileId } from "./quad-grid.mjs";
import { ringCells } from "./reach.mjs";
import { seaAreaCells } from "./sea-area.mjs";
import { round3 } from "./util.mjs";

/**
 * The map extract's record for a place with a sea area (docs/FETCH.md): the
 * polygon the fetch cut it to and the extract's SHA-256, written with it to
 * data/clip.geojson beside place.json, in plan; null with no sea area. A
 * record missing, unreadable, of another extract, or leaving any of the sea
 * area out (an extract cut to the outline only), is refused: the coastline
 * and the map there would not all be in it.
 */
export function readSeaRecord(place, placePath, projection) {
  if (!place.sea_area) return null;
  const read = readExtractRecord(placePath, place.osm);
  const recordPath = read.path;
  if (read.missing) throw new Error(`sea area: no record of what the map extract was cut to (${recordPath}): the fetch writes it with the extract (tools/fetch_place.mjs), cut to the outline and the sea area; without it nothing says the extract holds the sea area's map`);
  if (read.error) throw new Error(`sea area: ${read.error}`);
  const record = read.polygons;
  const areaRing = [[place.sea_area]];
  const left = area(difference(areaRing, record)) / area(areaRing);
  if (left > 0) throw new Error(`sea area: the map extract was not cut to take it in: its record (${recordPath}) leaves out ${round3(100 * left)} % of it, whose map the build would then not see; fetch the place again (tools/fetch_place.mjs cuts it to the outline and the sea area)`);
  return record.map((polygon) => polygon.map((ring) => ring.map((point) => projection.toPlan(point))));
}

/** The cells of block `id` (14/<x>/<y>, a T4 tile), and with `round` those round it (reach.mjs ringCells) too; lattice: the place's plan lattice. */
export function cellsRound(id, lattice, round = true) {
  const [, x, y] = /^14\/(\d+)\/(\d+)$/u.exec(id) ?? [];
  if (id !== `14/${Number(x)}/${Number(y)}`) throw new Error(`--block=${id}: a block is a grid tile of level 14, 14/<x>/<y>`);
  const ring = round ? ringCells(lattice.rect(16, 4 * x, 4 * y)) : 0;
  const along = (first) => Array.from({ length: 4 + 2 * ring }, (_, k) => first - ring + k);
  return along(4 * y).flatMap((j) => along(4 * x).map((i) => `16/${(i + 2 ** 17) % 2 ** 17}/${j}`));
}

/** The cells a build of block `id` holds: its own and those round it, of `held`, the place's (16/<x>/<y>). */
export function blockCells(id, held, lattice) {
  if (!cellsRound(id, lattice, false).some((cell) => held.has(cell))) throw new Error(`--block=${id}: none of its cells is one of the place's`);
  return cellsRound(id, lattice).filter((cell) => held.has(cell));
}

/**
 * The place's grid cells. place, projection; clip: the place's land (its
 * outline and the accepted pier extensions, piers.mjs placeLand), in plan; features:
 * the map as read (readOsmFeatures); seaRecord: readSeaRecord's. Returns
 * { lattice (the halving grid's plan lattice, its lines whole millimetres),
 * landGridCells [{ id, x, y, rect (plan mm) }] (every grid cell meeting the
 * land), seaArea (null with no sea area; else seaAreaCells' answer for the
 * cells the sea area takes in whole, off the land, and the shore cells it
 * takes in partly, with `touched`: the water cells the outline touches, taken
 * out of `sea` and `shore_built`), seaCodes (the ids of the cells built as
 * sea, sorted), seaRects (Map id -> rect, plan mm), gridIdAt(p) (a plan
 * point's grid cell, by the lattice's lines), deckInPlace(p) (a plan point
 * in a land or sea cell of the place, not a shore cell built as sea: where a deck is planned, drawn and
 * read) }.
 */
export function placeGridCells({ place, projection, clip, features, seaRecord }) {
  const lattice = createPlanLattice(projection);
  // Whether a plan rectangle (metres) has any of the place's land in it.
  const landBoxes = clip.map((polygon) => bounds([polygon]));
  const onLand = (west, south, east, north) => {
    const box = { min_x: west, min_y: south, max_x: east, max_y: north };
    return landBoxes.some((land) => boundsOverlap(land, box)) && area(intersect(rectangle(west, south, east, north), clip)) > 0;
  };
  let seaCodes = [];
  const seaRects = new Map();
  let seaArea = null;
  if (place.sea_area) {
    // The grid cells the sea area takes in, off the land.
    const areaRing = [[place.sea_area]];
    const lonLat = place.sea_area;
    const [lon0, lon1] = [Math.min(...lonLat.map((p) => p[0])), Math.max(...lonLat.map((p) => p[0]))];
    const [lat0, lat1] = [Math.min(...lonLat.map((p) => p[1])), Math.max(...lonLat.map((p) => p[1]))];
    const cells = [];
    const [sw, ne] = [tileAt(16, lon0, lat0), tileAt(16, lon1, lat1)];
    for (let y = sw.y; y <= ne.y; y += 1) {
      for (let x = sw.x; x <= ne.x; x += 1) {
        const { west, south, east, north } = tileBounds(16, x, y);
        const rect = lattice.rect(16, x, y);
        if (onLand(...rect.map((v) => v / 1000))) continue;
        const cell = rectangle(west, south, east, north);
        const partly = area(difference(cell, areaRing)) > 0;
        if (partly && !(area(intersect(cell, areaRing)) > 0)) continue;
        cells.push({ code: tileId(16, x, y), partly, rect: rect.map((v) => v / 1000), mm: rect });
      }
    }
    const within = (p) => pointInMultiPolygon(projection.toLonLat(p), areaRing);
    seaArea = seaAreaCells({ cells, features, reach: seaRecord, within });
    seaArea.cells = ["sea", "shore", "land", "undecided", "refused"].reduce((n, kind) => n + seaArea[kind].length, 0);
    const rectOf = new Map(cells.map((c) => [c.code, c]));
    // A water cell the outline touches (on its line, or passing within half
    // a millimetre of it) is not built: the land's tiles would stand ground
    // on the line where a sea cell's tiles have only the water.
    const touches = (code) => {
      const [x0, y0, x1, y1] = rectOf.get(code).rect;
      return onLand(x0 - 0.0005, y0 - 0.0005, x1 + 0.0005, y1 + 0.0005);
    };
    seaArea.touched = [...seaArea.sea, ...seaArea.shore_built].filter(touches).sort();
    seaArea.sea = seaArea.sea.filter((code) => !touches(code));
    seaArea.shore_built = seaArea.shore_built.filter((code) => !touches(code));
    seaCodes = [...seaArea.sea, ...seaArea.shore_built].sort();
    for (const code of seaCodes) seaRects.set(code, rectOf.get(code).mm);
  }
  // Every grid cell meeting the place's land: the place's land cells.
  const landGridCells = [];
  {
    const box = bounds(clip);
    const [lonW, latS] = projection.toLonLat([box.min_x, box.min_y]);
    const [lonE, latN] = projection.toLonLat([box.max_x, box.max_y]);
    const [sw, ne] = [tileAt(16, lonW, latS), tileAt(16, lonE, latN)];
    for (let y = sw.y; y <= ne.y; y += 1) {
      for (let x = sw.x; x <= ne.x; x += 1) {
        const rect = lattice.rect(16, x, y);
        if (onLand(...rect.map((v) => v / 1000))) landGridCells.push({ id: tileId(16, x, y), x, y, rect });
      }
    }
  }
  const gridIdAt = (p) => {
    const { x, y } = lattice.at(16, p);
    return tileId(16, x, y);
  };
  // Where a deck is planned, drawn and read: anywhere in the place's grid
  // cells, built or not: every grid cell meeting the place's land (its part
  // outside the outline too) and every sea cell; a shore cell built as sea is not one.
  const placeGridIds = new Set([...landGridCells.map((cell) => cell.id), ...(seaArea?.sea ?? [])]);
  const deckInPlace = (p) => placeGridIds.has(gridIdAt(p));
  return { lattice, landGridCells, seaArea, seaCodes, seaRects, gridIdAt, deckInPlace };
}
