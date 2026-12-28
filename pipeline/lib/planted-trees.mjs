// The trees of mapped woods (docs/CHUNK_FORMAT.md, Planted trees). The map
// says where a wood is and nothing of where in it a tree stands, so a rule
// plants it: at most one tree to each square of a grid over the plan, off its
// middle by a hash of the square. A square asks nothing of its neighbours, so
// blocks built apart plant the same wood. Every one of these trees is inferred.

import { bounds, boundsOverlap, distanceToLine, pointInMultiPolygon } from "./geometry.mjs";
import { discMeets, discNearBox } from "./street-objects.mjs";
import { TREE_ASSETS } from "./tree-species.mjs";
import { hashOf } from "./tree-models.mjs";
import { round3 } from "./util.mjs";

/** The grid's step: 83 trees to the hectare, about what woods have (docs/CHUNK_FORMAT.md). */
export const SPACING_M = 11;
/** How far off its square's middle a tree stands at most, east or north: two never stand nearer than 3 m. */
const OFF_M = 4;
/** The room a trunk keeps from what is drawn, and from a tree, bench or lamp whose place is known. */
const ROOM_M = 1.5;
const APART_M = 4;
/** How much of its crown's reach a tree keeps from a building: the outer leaves may meet it. */
const CROWN = 0.8;

const NEEDLES = new Set(TREE_ASSETS.filter((a) => a.needles).map((a) => a.variant));

/** The tree of the grid's square holding the plan point `at`: { id, at }. */
export function squareTree(at) {
  const [i, j] = at.map((v) => Math.floor(v / SPACING_M));
  const id = `planted:${i},${j}`;
  const off = (axis) => ((hashOf(`${id} ${axis}`) % 2001) / 1000 - 1) * OFF_M;
  return { id, at: [round3((i + 0.5) * SPACING_M + off("east")), round3((j + 0.5) * SPACING_M + off("north"))] };
}

/** The kind of a wood's tree: one of the shares { variant: number } the place
 * gives its woods, as often as its share says, of those with the leaves the
 * wood's `leaf_type` tag names. The unknown stand-in where the place says nothing. */
export function woodVariant(id, shares, leafType) {
  const of = Object.entries(shares ?? {}).filter(([variant]) => (leafType === "needleleaved" ? NEEDLES.has(variant) : leafType === "broadleaved" ? !NEEDLES.has(variant) : true));
  let left = ((hashOf(`${id} kind`) % 100_000) / 100_000) * of.reduce((sum, [, share]) => sum + share, 0);
  return (of.find(([, share]) => (left -= share) < 0) ?? of.at(-1) ?? ["unknown"])[0];
}

/**
 * The trees of the woods among `areas` (map-layers.mjs: the smallest first,
 * which is the one drawn where several lie), as judgeObjects takes points:
 * [{ id, at, tags, planted: { wood, variant, model } }]. within: the plan box
 * to plant; inBuild(p); buildings, taken: [{ shape }] (multipolygons a trunk
 * keeps off, the first with its crown too); lines: [line] (walls and fences);
 * standing: plan points of what else stands there; palette, treeModels: as
 * judgeObjects.
 */
export function plantWoods({ areas, within, inBuild, buildings, taken, lines, standing, palette, treeModels }) {
  const boxed = (list) => list.map(({ shape }) => ({ shape, box: bounds(shape) }));
  const [all, houses, others, walls, points] = [boxed(areas), boxed(buildings), boxed(taken), lines.map((line) => ({ line, box: bounds([[line]]) })), standing.map((at) => ({ at, box: bounds([[[at]]]) }))];
  const reach = Math.max(APART_M, ...[...treeModels.values()].flat().map((m) => m.crown_radius_m * CROWN));
  const planted = [];
  for (const [k, { material, feature }] of areas.entries()) {
    if (material !== "area_wood") continue;
    const { shape, box } = all[k];
    const [west, south, east, north] = [Math.max(box.min_x, within.min_x), Math.max(box.min_y, within.min_y), Math.min(box.max_x, within.max_x), Math.min(box.max_y, within.max_y)];
    if (west > east || south > north) continue;
    const near = ({ box: b }) => boundsOverlap(b, { min_x: west - reach, min_y: south - reach, max_x: east + reach, max_y: north + reach });
    const [smaller, housesNear, othersNear, wallsNear, pointsNear] = [all.slice(0, k), houses, others, walls, points].map((list) => list.filter(near));
    for (let x = Math.floor(west / SPACING_M) * SPACING_M; x < east; x += SPACING_M) {
      for (let y = Math.floor(south / SPACING_M) * SPACING_M; y < north; y += SPACING_M) {
        const { id, at } = squareTree([x, y]);
        const meets = (r) => (o) => discMeets(at, r, o.shape, o.box);
        if (!inBuild(at) || !pointInMultiPolygon(at, shape) || smaller.some(meets(0))) continue;
        if (pointsNear.some((p) => Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < APART_M)) continue;
        if (othersNear.some(meets(ROOM_M)) || housesNear.some(meets(ROOM_M)) || wallsNear.some((w) => discNearBox(at, ROOM_M, w.box) && distanceToLine(at, w.line) < ROOM_M)) continue;
        const area = palette.find((a) => a.choices.wood && pointInMultiPolygon(at, a.shape));
        const variant = woodVariant(id, area?.choices.wood, feature.tags.leaf_type);
        // Beside a house a smaller tree, or none.
        const fit = treeModels.get(variant).flatMap((m, model) => (housesNear.some(meets(m.crown_radius_m * CROWN)) ? [] : [model]));
        if (fit.length) planted.push({ id, at, tags: { natural: "tree" }, planted: { wood: feature.source_key, variant, model: fit[hashOf(id) % fit.length] } });
      }
    }
  }
  return planted;
}
