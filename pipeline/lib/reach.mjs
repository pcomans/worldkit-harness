// How far a rule may look (docs/WORLD.md, Building in blocks). A block is
// built from its own cells and those round them (ringCells). What two blocks both draw,
// each decides by itself, so a rule that looks past what both hold gives two
// answers for one thing. Every rule that looks round a thing asks here.

import { boxOf } from "./way-geometry.mjs";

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

const SQUARE_M = 50;
function* squaresOf([west, south, east, north], by = 0) {
  for (let i = Math.floor((west - by) / SQUARE_M); i <= Math.floor((east + by) / SQUARE_M); i += 1)
    for (let j = Math.floor((south - by) / SQUARE_M); j <= Math.floor((north + by) / SQUARE_M); j += 1) yield `${i},${j}`;
}

/**
 * The map's features a block asks about: those within REACH_M of its boxes ([west, south, east, north], m), or of the
 * whole of a road or railway that runs into them. decks: the ways carried on a structure (decks.mjs deckWays). Those that
 * share a node are given their heights together, so from one of them all it is joined to are followed. By squares of SQUARE_M.
 */
export function aboutBlock(features, boxes, decks) {
  const cells = new Set(boxes.flatMap((box) => [...squaresOf(box)])), about = new Set(boxes.flatMap((box) => [...squaresOf(box, REACH_M)]));
  const meets = (squares, box) => squaresOf(box).some((square) => squares.has(square));
  const steps = (line) => line.slice(1).map((p, k) => boxOf([line[k], p]));
  const joined = Map.groupBy(decks.flatMap((deck) => deck.line.map((p) => [String(p), deck])), ([node]) => node);
  const runsIn = features.filter(({ line, tags }) => line && (tags.highway || tags.railway) && steps(line).some((box) => meets(cells, box)));
  const followed = new Set([...runsIn, ...decks.filter(({ line }) => steps(line).some((box) => meets(cells, box)))]), onDeck = new Set(decks);
  // A Set gives what is added to it while it is read, too.
  for (const way of followed) {
    for (const box of steps(way.line)) for (const square of squaresOf(box, REACH_M)) about.add(square);
    if (onDeck.has(way)) for (const p of way.line) for (const [, deck] of joined.get(String(p))) followed.add(deck);
  }
  return features.filter((f) => meets(about, boxOf(f.area?.flat(2) ?? f.line ?? [f.point])));
}

/** How many cells round a block its build must hold to see REACH_M past all it
 * draws. It draws its neighbour's first tiles too, a quarter of a cell deep,
 * which must match. cell: [west, south, east, north] of one, plan mm. */
export const ringCells = ([west, south, east, north]) => Math.ceil((REACH_M * 1000) / Math.min(east - west, north - south) + 0.25);
