// Open water inside the outline that the survey does not cover (docs/PLACE.md,
// sea_area). A survey ends some way off the shore, so an outline that reaches
// over the bay takes in water without heights. Where the map's coastline says
// that is open water, it is taken out of the place's land, and what lies
// outside the land is drawn as sea. Nothing is guessed: a hole in the survey
// on land, by the coast or where the map cannot decide stays land, and so does
// ground the survey shows above the water by a hole: the build's own check
// refuses them (survey-gaps.mjs).
//
// Decided a square at a time, some 20 m across: a sixteenth of a grid cell
// (T2) each way, the same squares whatever part of the place is built. They
// start a metre past the cell's lines, so no side of one ever lies on a cell
// line: an outline there leaves the water cell beside it unbuilt
// (place-cells.mjs, `touched`).

import { difference, intersect } from "./booleans.mjs";
import { area, bounds, boundsOverlap, rectangle } from "./geometry.mjs";
import { MAX_LEVEL, createPlanLattice, latticeTilesIn, span } from "./quad-grid.mjs";
import { seaAreaCells } from "./sea-area.mjs";
import { compareSourceKeys, round3 } from "./util.mjs";

const PER_CELL = 16;
const PER_TILE = PER_CELL / 2 ** (MAX_LEVEL - 16);
const PAST_LINE_MM = 1000;
export const NO_OPEN_WATER = Object.freeze({ area_m2: 0, squares: 0, standing: [], kept: [] });

/**
 * outline: the place's, in plan; seaArea: its sea area, in plan; surface: the
 * survey as it is, no water filled (vertexElevation); water: its water level
 * (surveyWater); marginM: how far round
 * the land the build reads it (surveyMarginM); features, reach: as
 * seaAreaCells takes them. Returns { outline (without that water), area_m2,
 * squares (how many were taken out), standing: [{ key, kind }] (what is mapped
 * as standing in them, and is not land), kept: [{ code, why }] (squares by a
 * hole, left as land for what the map or the survey has there) }.
 */
export function withoutOpenWater({ outline, seaArea, surface, gridM, marginM, features, reach, projection, water }) {
  const lattice = createPlanLattice(projection);
  // The k-th side of the squares along an axis, in metres: the grid's finest
  // tiles cut in PER_TILE.
  const side = (lineAt, k) => {
    const tile = Math.floor(k / PER_TILE);
    const [from, to] = [lineAt(tile), lineAt(tile + 1)];
    return (from + Math.round(((k - tile * PER_TILE) * (to - from)) / PER_TILE) + PAST_LINE_MM) / 1000;
  };
  // How wide the tiles of a row of squares are (quad-grid.mjs), and so its squares.
  const wideAt = (y) => span(MAX_LEVEL, Math.floor(y / PER_TILE));
  const rectOf = (x, y) => {
    const lineX = (k) => lattice.lineX(k * wideAt(y));
    return [side(lineX, x), side(lattice.lineY, y), side(lineX, x + 1), side(lattice.lineY, y + 1)];
  };

  // What the survey says of a square: whether it lacks a height there, and
  // its highest ground over the water, metres (null: none).
  const read = new Map();
  const surveyOf = (x, y) => {
    const id = `${x},${y}`;
    if (!read.has(id)) {
      const [west, south, east, north] = rectOf(x, y);
      let [hole, top] = [false, water];
      for (let j = Math.ceil(south / gridM); j * gridM <= north; j += 1) {
        for (let i = Math.ceil(west / gridM); i * gridM <= east; i += 1) {
          const height = surface.vertexElevation(i, j);
          if (height == null) hole = true;
          else top = Math.max(top, height);
        }
      }
      read.set(id, { hole, over: top > water ? round3(top - water) : null });
    }
    return read.get(id);
  };

  // The grid cells that hold some of the outline, by the squares' lines, but
  // those the coastline calls land, whole: no square of theirs is water.
  const boxOf = ([min_x, min_y, max_x, max_y]) => ({ min_x, min_y, max_x, max_y });
  const cells = new Map();
  for (const polygon of outline) {
    const box = bounds([polygon]);
    const past = PAST_LINE_MM / 1000; // a cell's squares begin this far past its lines
    for (const { x, y } of latticeTilesIn(lattice, 16, [box.min_x - past, box.min_y - past, box.max_x, box.max_y])) {
      const [west, south] = rectOf(x * PER_CELL, y * PER_CELL);
      const [, , east, north] = rectOf((x + 1) * PER_CELL - 1, (y + 1) * PER_CELL - 1);
      const rect = [west, south, east, north];
      if (boundsOverlap(boxOf(rect), box) && area(intersect(rectangle(...rect), [polygon])) > 0) cells.set(`${x},${y}`, { code: `${x},${y}`, rect, x, y });
    }
  }
  const coast = features.filter((f) => f.tags.natural === "coastline");
  if (!cells.size || !coast.length) return { outline, ...NO_OPEN_WATER };
  const inland = new Set(seaAreaCells({ cells: [...cells.values()], features: coast, reach, within: () => true }).land);

  // The squares by a hole, in the outline and wholly in the sea area.
  const inside = [];
  for (const { code, x: cx, y: cy } of cells.values()) {
    if (inland.has(code)) continue;
    for (let y = cy * PER_CELL; y < (cy + 1) * PER_CELL; y += 1) {
      for (let x = cx * PER_CELL; x < (cx + 1) * PER_CELL; x += 1) {
        const rect = rectOf(x, y);
        const off = Math.ceil(marginM / Math.min(rect[2] - rect[0], rect[3] - rect[1]));
        let near = false;
        for (let v = y - off; !near && v <= y + off; v += 1) {
          const wider = wideAt(y) / wideAt(v);
          for (let u = Math.floor((x - off) * wider); !near && u < (x + 1 + off) * wider; u += 1) near = surveyOf(u, v).hole;
        }
        if (!near) continue;
        const square = rectangle(...rect);
        if (area(intersect(square, outline)) > 0 && area(difference(square, seaArea)) === 0) inside.push({ code: `${x},${y}`, rect, over: surveyOf(x, y).over });
      }
    }
  }
  if (!inside.length) return { outline, ...NO_OPEN_WATER };
  const found = seaAreaCells({ cells: inside, features, reach, within: () => true });
  const sea = new Set(found.sea);
  const taken = inside.filter(({ code, over }) => sea.has(code) && over == null);
  const left = taken.length ? difference(outline, taken.flatMap(({ rect }) => rectangle(...rect))) : outline;
  const gone = new Set(taken.map(({ code }) => code));
  const standing = new Map(found.standing.filter(({ code }) => gone.has(code)).flatMap(({ features: stand }) => stand.map(({ key, kind }) => [key, kind])));
  return {
    outline: left, area_m2: area(outline) - area(left), squares: taken.length,
    standing: [...standing].map(([key, kind]) => ({ key, kind })).sort((a, b) => compareSourceKeys(a.key, b.key)),
    kept: [
      ...inside.filter(({ code, over }) => sea.has(code) && over != null).map(({ code, over }) => ({ code, why: `the survey has ground ${over} m over the water there` })),
      ...found.undecided.map(({ code, why }) => ({ code, why })),
      ...found.refused.map(({ code, features: f }) => ({ code, why: f.map(({ key, kind }) => `${key} (${kind})`).join(", ") })),
    ],
  };
}
