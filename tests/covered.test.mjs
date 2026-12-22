// Where a ground road's survey is not its ground (covered.mjs; docs/
// GRADING.md, Under a structure and at a tunnel's mouth): the stretches
// found from the data, and the fit reading the road's own grade over them.

import assert from "node:assert/strict";
import test from "node:test";

import { COVER_LIMIT_M, MAX_WIDEN_M, RUN_BASES, coveredElevation, coveredProblem, coveredStretches } from "../pipeline/lib/covered.mjs";
import { DEFAULT_LIMITS } from "../pipeline/lib/pavement-ways.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { movesOverLimit } from "../pipeline/lib/way-check.mjs";
import { fitWays } from "../pipeline/lib/way-fit.mjs";

const way = (key, tags, line) => ({ source_key: key, tags, point: null, line, area: null });
const width = () => 6;

const flat = () => 10;
const base = DEFAULT_LIMITS.grade_change_base_m;

test("a ground road crossing under a bridge is covered over the deck's own reach where the survey is open ground; one ending on a bridge, or beside it, is not; one ending at a tunnel is covered from its mouth to a base along it", () => {
  const features = [
    way("w1", { highway: "primary" }, [[0, 0], [100, 0]]),
    // A bridge across it at right angles at x = 40, and one at 30° at x = 70.
    way("w2", { highway: "primary", bridge: "yes", layer: "1" }, [[40, -50], [40, 20], [40, 50]]),
    way("w3", { highway: "primary", bridge: "yes", layer: "1" }, [[70 - 50 * Math.cos(Math.PI / 6), -50 * Math.sin(Math.PI / 6)], [70 + 50 * Math.cos(Math.PI / 6), 50 * Math.sin(Math.PI / 6)]]),
    // A road ending on a node of the bridge, and one beside it.
    way("w4", { highway: "residential" }, [[40, 20], [60, 40]]),
    way("w5", { highway: "residential" }, [[45, 20], [45, 40]]),
    // A tunnel, and a road from its mouth.
    way("w6", { highway: "primary", tunnel: "yes" }, [[0, 100], [50, 100]]),
    way("w7", { highway: "primary" }, [[50, 100], [100, 100]]),
  ];
  const structures = findStructures(features);
  const ground = features.filter((f) => !structures.ways.has(f.source_key)).map((f) => ({ source_key: f.source_key, line: f.line, width_m: 6 }));
  const found = coveredStretches(ground, features, structures, width, flat, DEFAULT_LIMITS);
  assert.deepEqual([...found.keys()].sort(), ["w1", "w7"]);
  const [under, skew] = found.get("w1");
  assert.deepEqual([under.kind, under.by, under.ends.map((e) => e.end)], ["under", ["w2"], ["open", "open"]]);
  assert.ok(Math.abs(under.from_m - 37) < 1e-9 && Math.abs(under.to_m - 43) < 1e-9, JSON.stringify(under));
  // At 30°, the deck's half width is twice as long along the road.
  assert.ok(Math.abs(skew.to_m - skew.from_m - 12) < 1e-9, JSON.stringify(skew));
  // At the mouth the first base cannot be judged (the survey a base inside it is the tunnel's).
  const [mouth] = found.get("w7");
  assert.deepEqual([mouth.from_m, mouth.to_m, mouth.kind, mouth.by, mouth.ends.map((e) => e.end)], [0, base, "mouth", ["w6"], ["mouth", "open"]]);
});

// A road along x on level ground at 10 m under a deck 6 m wide at x = 50,
// the survey carrying a hump of `height` there whose flanks reach `reach`
// m along the road past the deck's sides (as the survey under the
// off-ramp of the source project's trial place reached 9-10 m).
const deckFeatures = [way("w1", { highway: "primary" }, [[0, 0], [160, 0]]), way("w2", { highway: "primary", bridge: "yes", layer: "1" }, [[50, -40], [50, 40]])];
const humpOf = (height, reach, shape = "round") => (x) => {
  const t = Math.max(0, 1 - Math.max(0, Math.abs(x - 50) - 3) / reach);
  return 10 + height * (shape === "round" ? t * t * (3 - 2 * t) : t);
};
const coverOver = (profile, features = deckFeatures) => {
  const structures = findStructures(features);
  return coveredStretches([{ source_key: "w1", line: features[0].line, width_m: 6 }], features, structures, width, (x) => profile(x), DEFAULT_LIMITS).get("w1");
};

// The fixed margin of round G (6 m past the deck's side) began inside a
// hump reaching 9 m and left a crest of 1.6-2 m under the deck. The ends
// are now widened until the survey reads as open ground: the road read
// over the stretch is the open ground's level everywhere.
test("under a deck the stretch is widened past the survey's hump to open ground, however far the hump reaches (up to the widening's limit): the road read is the open ground's", () => {
  for (const [reach, shape] of [[2, "round"], [9, "round"], [14, "round"], [9, "straight"]]) {
    const profile = humpOf(6, reach, shape);
    const [r] = coverOver(profile);
    assert.deepEqual(r.ends.map((e) => e.end), ["open", "open"], `${reach} ${shape}: ${JSON.stringify(r)}`);
    assert.ok(r.from_m <= 47 - reach && r.to_m >= 53 + reach, `${reach} ${shape}: ${r.from_m}–${r.to_m} does not reach past the hump`);
    assert.equal(coveredProblem(r, 160), null);
    const read = coveredElevation(deckFeatures[0].line, [r], (x) => profile(x));
    let worst = 0;
    for (let x = 0; x <= 160; x += 0.25) worst = Math.max(worst, Math.abs(read(x, 0) - 10));
    assert.ok(worst < 0.01, `${reach} ${shape}: the road read lies ${worst} m off the open ground`);
  }
});

// Near a way's end (a junction) the run of open ground is read up to that
// end: a deck 8 m from it leaves the stretch ending on open ground there,
// not carried to the junction on the grade from its other end (round H's
// first build: a grade read 10 m back, inside the next deck's stretch,
// carried to a junction, moved the road meeting it 2.2 m).
test("near a way's end the run of open ground is read up to it", () => {
  const features = [way("w1", { highway: "primary" }, [[0, 0], [100, 0]]), way("w2", { highway: "primary", bridge: "yes", layer: "1" }, [[92, -40], [92, 40]])];
  const [r] = coveredStretches([{ source_key: "w1", line: features[0].line, width_m: 6 }], features, findStructures(features), width, flat, DEFAULT_LIMITS).get("w1");
  assert.deepEqual([r.from_m, r.to_m, r.ends.map((e) => e.end)], [89, 95, ["open", "open"]]);
});

// The widening is bounded: a hump reaching farther than MAX_WIDEN_M past
// the deck's side leaves its ends where the widening stops, named (the
// build fails on it until accepted); and the stretch may not swallow a
// whole way.
test("a hump reaching past the widening's limit leaves its ends there, named; a way with no open ground on it is named, not read silently", () => {
  const [r] = coverOver(humpOf(6, MAX_WIDEN_M + 10));
  assert.deepEqual(r.ends.map((e) => e.end), ["none", "none"], JSON.stringify(r));
  assert.ok(Math.abs(r.from_m - (47 - MAX_WIDEN_M)) < 1e-9 && Math.abs(r.to_m - (53 + MAX_WIDEN_M)) < 1e-9, JSON.stringify(r));
  assert.match(coveredProblem(r, 160), /no open ground within/u);
  // A short way from a tunnel's mouth: too short to judge any end on it (a
  // base inside the end and a base beyond it).
  const features = [way("w6", { highway: "primary", tunnel: "yes" }, [[0, 0], [50, 0]]), way("w7", { highway: "primary" }, [[50, 0], [50 + 1.5 * base, 0]])];
  const structures = findStructures(features);
  const [short] = coveredStretches([{ source_key: "w7", line: features[1].line, width_m: 6 }], features, structures, width, flat, DEFAULT_LIMITS).get("w7");
  assert.deepEqual([short.from_m, short.ends.map((e) => e.end)], [0, ["mouth", "way"]]);
  assert.match(coveredProblem(short, 1.5 * base), /no open ground on the way/u);
  // Long stretches are named too.
  assert.match(coveredProblem({ from_m: 10, to_m: 10 + COVER_LIMIT_M + 1, ends: [{ end: "open" }, { end: "open" }] }, 200), /longer than/u);
  assert.equal(coveredProblem({ from_m: 10, to_m: 10 + COVER_LIMIT_M - 1, ends: [{ end: "open" }, { end: "open" }] }, 200), null);
});

// At a tunnel's mouth the hillside over the headwall reaches 3 m or 9 m
// along the road: the stretch reaches past it, a base beyond, and the road
// read carries the open ground's grade into the mouth.
test("at a tunnel's mouth the stretch reaches past the hillside over the headwall, however far", () => {
  for (const hill of [3, 9]) {
    const features = [way("w6", { highway: "primary", tunnel: "yes" }, [[-50, 0], [0, 0]]), way("w7", { highway: "primary" }, [[0, 0], [80, 0]])];
    const profile = (x) => 10 + 0.05 * x + (x < hill ? 4 * (1 - x / hill) ** 2 : 0);
    const [r] = coveredStretches([{ source_key: "w7", line: features[1].line, width_m: 6 }], features, findStructures(features), width, (x) => profile(x), DEFAULT_LIMITS).get("w7");
    assert.ok(r.to_m > hill, `${hill}: ${JSON.stringify(r)}`);
    const read = coveredElevation(features[1].line, [r], (x) => profile(x));
    for (let x = 0; x <= 80; x += 0.5) assert.ok(Math.abs(read(x, 0) - (10 + 0.05 * x)) < 0.01, `${hill}: at ${x} the road read is ${read(x, 0)}`);
  }
});

// A road along y = 0 on ground falling 1 in 20 eastward and across it 1 in
// 10 northward, with a 6 m hump under a deck at x = 50 (as the survey
// carries the deck there).
const plane = (x, y) => 20 - 0.05 * x + 0.1 * y;
const humped = (x, y) => plane(x, y) + 6 * Math.max(0, 1 - Math.abs(x - 50) / 8);
const line = [[0, 0], [100, 0]];
const stretches = [{ from_m: 41, to_m: 59, kind: "under", by: ["w2"] }];

test("over a covered stretch the ground read is the survey at its ends, along the way, at the sample's own offset: the hump is gone, the crossfall kept", () => {
  const read = coveredElevation(line, stretches, humped);
  for (const x of [42, 50, 58]) for (const y of [-2.5, 0, 2.5]) assert.ok(Math.abs(read(x, y) - plane(x, y)) < 1e-9, `${x}, ${y}: ${read(x, y)} for ${plane(x, y)}`);
  // Outside it, the survey.
  assert.equal(read(30, 1), humped(30, 1));
  // At a way's end (a tunnel's mouth): the grade beyond, carried on.
  const mouth = coveredElevation(line, [{ from_m: 0, to_m: 6, kind: "mouth", by: [], read_m: 8 }], (x, y) => (x < 4 ? plane(x, y) + 5 * (4 - x) : plane(x, y)));
  assert.ok(Math.abs(mouth(1, 2) - plane(1, 2)) < 1e-9, `${mouth(1, 2)}`);
});

test("the fit reading a covered stretch keeps its grade under the deck, and the move limit reads it there", () => {
  const ways = [{ source_key: "w1", line, width_m: 6, road_class: "primary" }];
  const settings = { gridM: 1, limits: DEFAULT_LIMITS, surveyM: 1, noiseM: 0.02 };
  const read = coveredElevation(line, stretches, humped);
  const own = fitWays(ways, (x, y, key) => (key === "w1" ? read : humped)(x, y), settings);
  const raw = fitWays(ways, (x, y) => humped(x, y), settings);
  // Under the deck the fit is the plane's grade, where on the raw survey it climbs the hump.
  assert.ok(Math.abs(own.surfaceAt([50, 0]) - plane(50, 0)) < 0.05, `${own.surfaceAt([50, 0])}`);
  assert.ok(raw.surfaceAt([50, 0]) - plane(50, 0) > 1, `${raw.surfaceAt([50, 0])}`);
  // Off the covered reading the move is under the limit; off the raw survey it is over.
  assert.deepEqual(movesOverLimit(own, { w1: line }, (x, y, key) => (key === "w1" ? read : humped)(x, y), 2), []);
  assert.equal(movesOverLimit(own, { w1: line }, humped, 2).length, 1);
  assert.ok(COVER_LIMIT_M >= 18);
});
