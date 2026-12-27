// The ground an edit can change, known before anything is solved
// (docs/PARALLEL_TERRAIN.md, Before a solve): read off the two places'
// inputs (steps/grade-ground.mjs, scopeInputs), the one the edit started
// from and the edited one. Outside the cells named here the ground's field
// is the same bit for bit.

import { difference } from "./booleans.mjs";
import { fingerprint } from "./solve-cache.mjs";
import { fieldReach } from "./ground-field.mjs";
import { tileId } from "./quad-grid.mjs";
import { boxesMeet, boxOf, grow } from "./way-geometry.mjs";
import { planWays } from "./way-order.mjs";
import { roadScope } from "./way-scope.mjs";

const boxOfShape = (shape) => boxOf(shape.flat(2));
// Survey vertices are compared in blocks this many a side: a box per block.
const BLOCK = 32;

// The boxes of what one list holds and the other does not.
function changed(before, after, boxOfItem) {
  const count = new Map();
  for (const [sign, list] of [[1, before], [-1, after]]) for (const item of list) {
    const key = fingerprint(item);
    const entry = count.get(key) ?? { n: 0, item };
    entry.n += sign;
    count.set(key, entry);
  }
  return [...count.values()].filter(({ n }) => n !== 0).map(({ item }) => boxOfItem(item));
}

// Where the two surveys differ, over the box [west, south, east, north].
function surveyChanges(before, after, gridM, [west, south, east, north]) {
  const boxes = new Map();
  for (let j = Math.floor(south / gridM); j <= Math.ceil(north / gridM); j += 1) for (let i = Math.floor(west / gridM); i <= Math.ceil(east / gridM); i += 1) {
    if (before.vertexElevation(i, j) === after.vertexElevation(i, j)) continue;
    const key = `${Math.floor(i / BLOCK)},${Math.floor(j / BLOCK)}`;
    const p = [i * gridM, j * gridM];
    boxes.set(key, boxOf(boxes.has(key) ? [boxes.get(key).slice(0, 2), boxes.get(key).slice(2), p] : [p]));
  }
  // A survey triangle is moved by any of its corners.
  return [...boxes.values()].map((box) => grow(box, gridM));
}

const rules = ({ settings, origin }) => fingerprint([settings, origin]);

/** `before`, `after`: scopeInputs of the place as it was and as edited.
 * Returns { sections (Map name -> box, way-scope.mjs), boxes, cells (the
 * level-16 grid cells whose ground can change, sorted) }. An edit of the
 * place's grading settings or origin is refused: it changes everything. */
export function groundScope(before, after) {
  if (rules(before) !== rules(after)) throw Error("The edit changes the place's grading settings or origin: every graded cell can change");
  const { gridM, limits, surveyM } = after.settings;
  const [f0, f1] = [before.fieldArgs, after.fieldArgs];
  const apart = (a, b) => [...difference(a, b), ...difference(b, a)].map((polygon) => boxOfShape([polygon]));
  const layers = [
    ...changed(f0.roads, f1.roads, (polygon) => boxOfShape([polygon])),
    ...changed(before.buildings, after.buildings, boxOfShape),
    ...changed(f0.water, f1.water, ({ shape }) => boxOfShape(shape)),
    ...changed(before.pieces, after.pieces, ({ footprint }) => boxOfShape(footprint)),
    ...(fingerprint(f0.clip) === fingerprint(f1.clip) ? [] : apart(f0.clip, f1.clip)),
    ...changed(f0.sea, f1.sea, (polygon) => boxOfShape([polygon])),
    ...changed(f0.ends, f1.ends, ({ polygon }) => boxOfShape([polygon])),
  ];
  const widest = Math.max(0, ...[...before.ways, ...after.ways].map(({ width_m }) => width_m));
  const reach = fieldReach(gridM, widest);
  const everything = [...f0.clip, ...f1.clip, ...f0.roads, ...f1.roads].map((polygon) => boxOfShape([polygon]));
  const survey = fingerprint(before.terrainHashes) === fingerprint(after.terrainHashes) || !everything.length ? []
    : surveyChanges(before.surface, after.surface, gridM, grow(boxOf(everything.flatMap(([a, b, c, d]) => [[a, b], [c, d]])), reach));
  const plan = ({ ways }) => planWays(ways, gridM, limits.grade_change_base_m);
  const old = plan(before);
  const same = fingerprint(before.ways) === fingerprint(after.ways);
  const keys = new Set([...before.ways, ...after.ways].map(({ source_key }) => source_key));
  const now = new Set(after.ways.map(({ source_key }) => source_key));
  const roads = [...keys].filter((key) => now.has(key) && fingerprint(before.groundOf(key)) !== fingerprint(after.groundOf(key)));
  const sections = roadScope(old, same ? old : plan(after), { survey, roads }, surveyM);
  const boxes = [...layers, ...survey, ...[...sections.values()].filter(Boolean)];
  // An inland water lies at one level: changed anywhere on its outline, it
  // can move everywhere (and a second water sharing that outline after it).
  const waters = [...f0.water, ...f1.water].map(({ shape }) => boxOfShape(shape));
  for (let k = 0; k < boxes.length; k += 1) {
    const near = grow(boxes[k], widest / 2 + 2 * gridM);
    for (let w = waters.length - 1; w >= 0; w -= 1) if (boxesMeet(waters[w], near)) boxes.push(...waters.splice(w, 1));
  }
  const cells = new Set();
  for (const box of boxes) {
    const [west, south, east, north] = grow(box, reach);
    const [sw, ne] = [after.lattice.at(16, [west, south]), after.lattice.at(16, [east, north])];
    for (let y = sw.y; y <= ne.y; y += 1) for (let x = sw.x; x <= ne.x; x += 1) cells.add(tileId(16, x, y));
  }
  return { sections, boxes, reach, cells: [...cells].sort() };
}
