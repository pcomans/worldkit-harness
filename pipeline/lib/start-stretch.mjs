// The road a car starts on: the longest straight stretch, inside a start
// cell, of a vehicle road the player's car may use (by the map's access tags,
// classify.mjs carMayUse: not one tagged no, private or permit, nor a busway
// its tags do not open).

import { carMayUse } from "./classify.mjs";
import { clipLine, pointInMultiPolygon } from "./geometry.mjs";

const carRoads = (roads) => roads.filter((road) => road.road_class === "vehicle" && carMayUse(road.feature.tags));
const none = (code, option) => new Error(`the start cell ${code} has no stretch of vehicle road on the ground the car may use${option("cells") == null ? "" : " in the grid cells built"}: pass --start=<a cell with one>`);

/** Refuses a start cell no such road enters, before the long steps: startStretch would find none in it. */
export function refuseRoadless({ option, cellRect, cellIndex }, roads, codes) {
  for (const code of codes) {
    const [west, south, east, north] = cellRect(...cellIndex(code)).map((v) => v / 1000);
    const cell = [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]];
    if (!carRoads(roads).some((road) => clipLine(road.feature.line, cell).length)) throw none(code, option);
  }
}

/** site: read-site.mjs's; roads: the roads on the ground. Returns the stretch [from, to] (plan metres) in a cell, by its code; refuses a cell with none. */
export function startStretch({ option, cellRect, cellIndex, clip, inBuilt }, roads) {
  const lines = carRoads(roads).flatMap((road) => road.feature.line.slice(1).map((b, k) => [road.feature.line[k], b]));
  return (code) => {
    const rect = cellRect(...cellIndex(code)).map((v) => v / 1000);
    // In the cell, 5 m off its sides, on the place's land, in a grid cell built.
    const inside = ([x, y]) => x > rect[0] + 5 && x < rect[2] - 5 && y > rect[1] + 5 && y < rect[3] - 5 && pointInMultiPolygon([x, y], clip) && inBuilt([x, y]);
    const longest = lines.filter(([a, b]) => inside(a) && inside(b)).sort(([a, b], [c, d]) => Math.hypot(d[0] - c[0], d[1] - c[1]) - Math.hypot(b[0] - a[0], b[1] - a[1]))[0];
    if (!longest) throw none(code, option);
    return longest;
  };
}
