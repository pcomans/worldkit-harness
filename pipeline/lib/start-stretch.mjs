// The road a car starts on: the longest straight stretch, inside a start
// cell, of a vehicle road the player's car may use (by the map's access tags,
// classify.mjs carMayUse: not one tagged no, private or permit, nor a busway
// its tags do not open).
//
// Whoever builds need not know where one is: without --start the build takes
// the cell with one that is nearest the middle of its cells. A block's build
// takes one of its own cells, never the ring's, which the join leaves out,
// and has no start where no such road is.

import { carMayUse } from "./classify.mjs";
import { clipLine, pointInMultiPolygon } from "./geometry.mjs";
import { containsSquare } from "./quad-grid.mjs";

const carRoads = (roads) => roads.filter((road) => road.road_class === "vehicle" && carMayUse(road.feature.tags));
const none = (code, option) => new Error(`the start cell ${code} has no stretch of vehicle road on the ground the car may use${option("cells") == null ? "" : " in the grid cells built"}: pass --start=<a cell with one>`);

const nowhere = () => new Error("no cell built has a stretch of vehicle road on the ground the car may use: the world would have no start");

/** Before the long steps: refuses a start cell given (`given`, or null) that no such road enters, and a place that has none at all. */
export function refuseRoadless({ option, cellRect, cellIndex, codes }, roads, given) {
  const enters = (code) => {
    const [west, south, east, north] = cellRect(...cellIndex(code)).map((v) => v / 1000);
    const cell = [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]];
    return carRoads(roads).some((road) => clipLine(road.feature.line, cell).length);
  };
  const without = given?.find((code) => !enters(code));
  if (without) throw none(without, option);
  if (!given && option("block") == null && !codes.some(enters)) throw nowhere();
}

/** site: read-site.mjs's; roads: the roads on the ground. Returns the stretches [from, to] (plan metres) in a cell, by its code, the longest first. */
function stretches({ cellRect, cellIndex, clip, inBuilt }, roads) {
  const lines = carRoads(roads).flatMap((road) => road.feature.line.slice(1).map((b, k) => [road.feature.line[k], b]));
  return (code) => {
    const rect = cellRect(...cellIndex(code)).map((v) => v / 1000);
    // In the cell, 5 m off its sides, on the place's land, in a grid cell built.
    const inside = ([x, y]) => x > rect[0] + 5 && x < rect[2] - 5 && y > rect[1] + 5 && y < rect[3] - 5 && pointInMultiPolygon([x, y], clip) && inBuilt([x, y]);
    return lines.filter(([a, b]) => inside(a) && inside(b)).sort(([a, b], [c, d]) => Math.hypot(d[0] - c[0], d[1] - c[1]) - Math.hypot(b[0] - a[0], b[1] - a[1]));
  };
}

/** Of a cell's stretches the first with drawn ground under its middle, and that ground: { from, to, at }, or undefined (a road on a pier has none). groundAt: a line -> its points on the ground, or null where there is none. */
export function firstOnGround(stretches, groundAt) {
  for (const [from, to] of stretches) {
    const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const [at] = groundAt([middle, [middle[0] + (to[0] - from[0]) * 1e-3, middle[1] + (to[1] - from[1]) * 1e-3]]);
    if (at) return { from, to, at };
  }
  return undefined;
}

/** Cells, sorted by code, from the middle one outward: the order a start is looked for in. */
export function outward(codes) {
  const middle = Math.floor(codes.length / 2);
  return codes.map((code, k) => ({ code, off: Math.abs(k - middle) })).sort((a, b) => a.off - b.off).map(({ code }) => code);
}

/** Where cars may start: Map cell -> its stretches, the longest first; the default cell first. given: the cells named with --start, or null. Empty only for a block without a road to start on. */
export function chooseStarts(site, roads, given) {
  const { option, codes } = site;
  const stretchesIn = stretches(site, roads);
  if (given) return new Map(given.map((code) => {
    const found = stretchesIn(code);
    if (!found.length) throw none(code, option);
    return [code, found];
  }));
  const block = option("block");
  for (const code of outward(codes)) {
    if (block != null && !containsSquare(block, code)) continue;
    const found = stretchesIn(code);
    if (found.length) return new Map([[code, found]]);
  }
  if (block == null) throw nowhere();
  return new Map();
}
