import { bounds, ribbonParts } from "../lib/geometry.mjs";
import { boxEchoes } from "../lib/ground-hits.mjs";
import { mappedRock, openRock } from "../lib/mapped-rock.mjs";
import { rockGrid } from "../lib/rock-grid.mjs";

// What a rock's shape is decided from lies this near it (rock-grid.mjs).
const AROUND_M = 16;

/**
 * The shape of the rock the map names, as the survey measured it
 * (docs/GRADING.md, Mapped rock): what mesh-near.mjs puts in the ground, or
 * null where there is none to read. Asked for in a graded build, as the wall
 * fit is.
 */
export async function surveyRock({
  site: { placePath, downloadId, place, terrainClip, gradeTolerance, gridCells },
  world: { pieces },
  layers: { areas, allBuildings, surveyHeight },
  terrain: { sea },
  plans: { tubeOpenings, entrances, footUnderpasses: { underpasses }, groundHeight },
  decks: { drawnRoads, drawnDecks, cornerParts },
}) {
  const unread = (reason) => { console.log(`mapped rock (docs/GRADING.md): keeps the terrain's shape (${reason})`); return null; };
  if (gradeTolerance == null) return unread("ungraded build");
  const open = openRock({
    areas, clip: terrainClip,
    over: [
      ...sea, ...drawnRoads.flatMap((road) => road.parts.flat()), ...cornerParts.flat(),
      // The survey saw a deck, not the rock under it.
      ...drawnDecks.filter((plan) => plan.reason !== "tube").flatMap((plan) => ribbonParts(plan.line, plan.width_m, plan.key).flat()),
      ...tubeOpenings.map((o) => o.polygon), ...[...entrances, ...underpasses.flatMap((u) => u.aprons)].map((a) => a.pavement.polygon),
      ...allBuildings.flatMap((b) => b.drawn), ...pieces.flatMap((p) => p.ground.footprint),
    ],
  });
  // Only what the build holds the survey of.
  const held = gridCells.map((cell) => cell.rect.map((v) => v / 1000));
  const [west, south, east, north] = [0, 1, 2, 3].map((k) => held.reduce((v, rect) => (k < 2 ? Math.min : Math.max)(v, rect[k]), k < 2 ? Infinity : -Infinity));
  const rocks = open.flatMap((o) => {
    const b = bounds(o.open);
    const box = [Math.max(b.min_x, west) - AROUND_M, Math.max(b.min_y, south) - AROUND_M, Math.min(b.max_x, east) + AROUND_M, Math.min(b.max_y, north) + AROUND_M];
    return box[2] - box[0] > 2 * AROUND_M && box[3] - box[1] > 2 * AROUND_M ? [{ ...o, box }] : [];
  });
  if (!rocks.length) return unread("no rock the map names");
  const { echoes, reason } = await boxEchoes({ placePath, downloadId, origin: place.origin, boxes: rocks.map(({ box }) => box) });
  if (reason) return unread(reason);
  const grids = rocks.map(({ box }, k) => rockGrid(echoes[k], box));
  const sum = (of) => grids.reduce((n, grid) => n + of(grid), 0);
  console.log(`mapped rock (docs/GRADING.md): ${rocks.length} areas measured by ${echoes.reduce((n, list) => n + list.length / 4, 0)} echoes; of their ${sum((g) => g.nx * g.ny)} grid points ${sum((g) => g.measured)} were hit, ${sum((g) => g.plants)} of those under plants, ${sum((g) => g.z.reduce((n, v) => n + (Number.isNaN(v) ? 1 : 0), 0))} have no echo near and keep the terrain's height`);
  return mappedRock({ open: rocks, grids, moved: (x, y) => groundHeight(x, y) - surveyHeight(x, y) });
}
