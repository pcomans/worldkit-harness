// A building beside a levelled road stands on the ground as drawn (docs/GRADING.md, Masks).
import assert from "node:assert/strict";
import test from "node:test";

import { openBeneath } from "../pipeline/lib/building-parts.mjs";
import { finishedGround, groundProfile } from "../pipeline/lib/buildings.mjs";

const survey = { elevationAt: () => 5, profileAlong: (a, b) => [[a[0], 5, -a[1]], [b[0], 5, -b[1]]] };
const footprint = [[[[0, 0], [8, 0], [8, 8], [0, 8]]]];

test("a building stands on the lowest finished ground at its outline, and on the survey's exact profile where nothing moved", () => {
  // The ground along its south wall dips by up to 1.2 m, in the middle of the wall.
  const dipped = finishedGround(survey, (x, y) => 5 - Math.max(0, 1.2 - Math.abs(x - 4) - y));
  const profile = groundProfile(footprint, dipped);
  assert.ok(Math.abs(profile.base_elevation_m - 3.8) < 1e-9, `${profile.base_elevation_m}`);
  assert.equal(profile.max_elevation_m, 5);
  assert.deepEqual(groundProfile(footprint, finishedGround(survey, () => 5)), groundProfile(footprint, survey));
});

test("a roof on posts and a mass on a raised base do not hide the ground under them", () => {
  assert.deepEqual([{ building: "roof" }, { building: "yes", min_height: "4" }, { building: "yes", "building:min_level": "1" }, { building: "yes" }].map(openBeneath), [true, true, true, false]);
});
