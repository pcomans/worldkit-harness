// A drop the build put no wall at (pipeline/steps/find-issues.mjs, missing_wall_m). A made-up fence on a made-up step.
import assert from "node:assert/strict";
import test from "node:test";

import { rectangle } from "../pipeline/lib/geometry.mjs";
import { suspectedWalls } from "../pipeline/lib/wall-steps.mjs";
import { findIssues } from "../pipeline/steps/find-issues.mjs";

const line = [[0, 0], [200, 0]];
const survey = (x, y) => (y > 0 && x > 100 && x < 140 ? 4 : 0);
const walls = suspectedWalls([{ source_key: "w900200", barrier_class: "retaining_wall", line }], survey);
const feature = { source_key: "w900200", tags: { barrier: "retaining_wall" }, line };
const field = { reach_m: 1, gridM: 1, vertexElevation: survey, movedPatches: () => [], largestMove: () => null, causeAt: () => null };

function missing({ coverage = {}, footprint = null } = {}) {
  const { wallItems } = findIssues({
    site: { place: {}, inPlace: () => true },
    world: { decksMeasured: null, pieces: [] },
    layers: { allBuildings: [], all: { barriers: [{ feature }], areas: [] }, surveyHeight: survey, features: [feature], structures: { ways: new Map() }, replaced: { barriers: new Map(footprint ? [["w900200", footprint]] : []) } },
    terrain: { walls, nearSurface: { vertexElevation: survey }, graded: { moveLimit: 2, covered: [], report: { covered: [] }, lines: {}, ways: [], overLimit: [], field } },
    plans: { nearGridM: 1, groundHeight: survey, railRamps: { refused: [] }, roadMouths: { fronts: [], refused: [] } }, walls: { omittedBarriers: [], coverage }, decks: { drawnDecks: [] }, stairsBuried: [],
  });
  return wallItems[0].missing_wall_m;
}
const row = (r) => ({ w900200: { in_scope_m: 200, inPlace: 0, outside_m: 0, owned_outside_m: 0, openings_m: 0, roadContact: { existing: 0, withheld: 0, omitted: 0, inferred: 0, stations: [] }, ...r } });

test("a mapped wall on a drop is missing until a wall stands there or a piece covers the drop", () => {
  assert.equal(walls[0].suspected, true);
  assert.ok(missing() > 3.5);
  assert.equal(missing({ coverage: row({ inPlace: 180 }) }), undefined);
  assert.ok(missing({ coverage: row({}) }) > 3.5, "fitted, but nothing of it placed");
  assert.equal(missing({ coverage: row({ in_scope_m: 0 }) }), undefined, "outside the cells built");
  assert.ok(missing({ footprint: rectangle(0, -2, 5, 2) }) > 3.5, "a piece at its far end");
  assert.equal(missing({ footprint: rectangle(90, -2, 150, 2) }), undefined);
});
