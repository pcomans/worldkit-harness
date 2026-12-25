// How far a rule may look (docs/WORLD.md, Building in blocks). A block is
// built from its own cells and those round them (ringCells). What two blocks both draw,
// each decides by itself, so a rule that looks past what both hold gives two
// answers for one thing. Every rule that looks round a thing asks here.

/** The farthest what decides about a thing may lie from it, all rules that build on one another together. */
export const REACH_M = 150;

/** `metres`, for a rule that looks that far; refuses more than REACH_M. */
export function reach(metres, rule) {
  if (!(metres <= REACH_M)) throw new Error(`${rule} looks ${metres} m away: the blocks a world is built in see ${REACH_M} m past what they draw, so two of them could decide differently about the same thing (docs/WORLD.md, Building in blocks). Decide it from what lies within ${REACH_M} m`);
  return metres;
}

/** The items ({ at: [x, y] }) within `metres` of every corner of `outline` ([[x, y], ...]), in their order. */
export function within(metres, outline, items, rule) {
  reach(metres, rule);
  return items.filter(({ at }) => outline.every(([x, y]) => Math.hypot(at[0] - x, at[1] - y) <= metres));
}

/** How many cells round a block its build must hold to see REACH_M past all it
 * draws. It draws its neighbour's first tiles too, a quarter of a cell deep,
 * which must match. cell: [west, south, east, north] of one, plan mm. */
export const ringCells = ([west, south, east, north]) => Math.ceil((REACH_M * 1000) / Math.min(east - west, north - south) + 0.25);
