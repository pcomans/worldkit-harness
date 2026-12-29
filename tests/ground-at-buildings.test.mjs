// The survey beside a building (ground-at-buildings.mjs, ground-hits.mjs).
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import test from "node:test";

import { correctAsBuilt, correctSurvey, goneBuilding, groundAtBuildings, openHits, partHits, wallDistance, writeCorrections } from "../pipeline/lib/ground-at-buildings.mjs";
import { groundHits } from "../pipeline/lib/ground-hits.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { round3 } from "../pipeline/lib/util.mjs";
import { toSource, WEB_MERCATOR, writeEpt } from "./fixtures/point-cloud.mjs";
import { temporaryDir } from "./helpers.mjs";

// A made-up survey of 40 m by 40 m, half a metre a pixel, its frame the plan's own.
const SIDE = 80, STEP = 0.5;
function surveyed(heightAt, side = SIDE) {
  const top = side * STEP, h = Float64Array.from({ length: side * side }, (_, k) => heightAt((k % side + 0.5) * STEP, top - (Math.floor(k / side) + 0.5) * STEP));
  const inIt = (c, r) => c >= 0 && r >= 0 && c < side && r < side;
  return { left: 0, top, width: side, height: side, dx: STEP, dy: STEP, value: (c, r) => (inIt(c, r) ? h[r * side + c] : null), correct: (c, r, v) => { h[r * side + c] = v; return true; },
    at: (x, y) => h[Math.floor((top - y) / STEP) * side + Math.floor(x / STEP)], heights: h };
}
const same = (p) => p;
const HOUSE = rectangle(14, 14, 26, 26);
/** Metres outside the house. */
const off = (x, y) => Math.hypot(Math.max(14 - x, 0, x - 26), Math.max(14 - y, 0, y - 26));
/** What the laser hit, every 40 cm: hitAt(x, y) → the height of the ground hit there, or null. */
function hitsOf(hitAt) {
  const hits = [];
  for (let x = 0.2; x < 40; x += 0.4) for (let y = 0.2; y < 40; y += 0.4) { const z = hitAt(x, y); if (z != null) hits.push(x, y, z); }
  return Float32Array.from(hits);
}
/** The bare-earth grid drawn between those hits: each pixel the nearest hits' mean, so a step is smeared over a metre or two. */
function between(hits) {
  const by = new Map();
  for (let k = 0; k < hits.length; k += 3) { const key = `${Math.floor(hits[k])},${Math.floor(hits[k + 1])}`; if (!by.has(key)) by.set(key, []); by.get(key).push(k); }
  return surveyed((x, y) => {
    for (let r = 1; ; r += 1) {
      let [sum, count] = [0, 0];
      for (let i = Math.floor(x - r); i <= Math.floor(x + r); i += 1) for (let j = Math.floor(y - r); j <= Math.floor(y + r); j += 1) for (const k of by.get(`${i},${j}`) ?? []) if (Math.hypot(hits[k] - x, hits[k + 1] - y) < r) { sum += hits[k + 2]; count += 1; }
      if (count) return sum / count;
    }
  });
}
function correct(raster, hits, footprints = [HOUSE]) {
  const toWall = wallDistance(footprints, 8);
  return groundAtBuildings({ raster, toPlan: same, toLonLat: same, toWall, hits, parted: partHits(hits, toWall) });
}
/** The survey of what was hit, corrected, and as it was. */
function done(hitAt, footprints) {
  const hits = hitsOf(hitAt), before = between(hits), after = between(hits);
  return { ...correct(after, hits, footprints), before, after };
}

test("a deck the house stands on is not the ground beside it, however far its outline is off", () => {
  for (const past of [0.5, 1.3, 2.1]) {
    const { before, after, most_m } = done((x, y) => (off(x, y) < past ? 9 : 5 + 0.02 * x));
    assert.ok(before.at(13.75, 20) > 6.5, `the survey's own climb: ${before.at(13.75, 20)}`);
    assert.ok(most_m > 1.5);
    for (const [x, y] of [[13.75, 20], [13.25, 15], [12.25, 20], [20, 26.25], [26.75, 26.75], [14.75, 20]]) assert.ok(Math.abs(after.at(x, y) - 5 - 0.02 * x) < 0.1, `${past}: ${x}, ${y}: ${after.at(x, y)}`);
    // Open ground, and what lies deep under the house, stay the survey's.
    for (const [x, y] of [[4, 20], [7.25, 20], [20, 20]]) assert.equal(after.at(x, y), before.at(x, y));
  }
});

test("a deck a little farther out than an outline is off does not leave its edge standing alone", () => {
  const { before, after } = done((x, y) => (off(x, y) < 2.7 ? 9 : 5));
  assert.ok(before.at(11.75, 20) > 7);
  for (let x = 9.25; x < 12; x += 0.5) assert.ok(after.at(x, 20) < 5.1, `${x}: ${after.at(x, 20)}`);
});

test("a podium's edge is the building's where the laser hit little or nothing under the house", () => {
  const street = (x) => 5 + 0.02 * x, steep = (x) => 1 + 0.25 * x, past = (x, y) => off(x, y) < 1.7;
  const podiums = {
    "nothing under the house": (x, y) => (off(x, y) === 0 ? null : past(x, y) ? 9 : street(x)),
    "its floor hit 5 m in alone": (x, y) => (off(x, y) === 0 ? (Math.min(x - 14, 26 - x, y - 14, 26 - y) > 5 ? 9 : null) : past(x, y) ? 9 : street(x)),
    "its floor hit 5 m in, on a steep street": (x, y) => (off(x, y) === 0 ? (Math.min(x - 14, 26 - x, y - 14, 26 - y) > 5 ? 9 : null) : past(x, y) ? 9 : steep(x)),
    "nothing hit just before its edge": (x, y) => (off(x, y) === 0 ? 9 : off(x, y) < 0.7 ? 9 : off(x, y) < 2.3 ? null : street(x)),
  };
  for (const [what, hitAt] of Object.entries(podiums)) {
    const { before, after } = done(hitAt), ground = what.includes("steep") ? steep : street;
    assert.ok(before.at(13.75, 20) > 7, `${what}: the survey's own climb: ${before.at(13.75, 20)}`);
    for (const [x, y] of [[13.75, 20], [12.75, 17], [20, 26.25], [26.75, 20]]) assert.ok(Math.abs(after.at(x, y) - ground(x)) < 0.6, `${what}: ${x}, ${y}: ${after.at(x, y)}`);
  }
});

test("ground the laser hit at a wall stays as surveyed, whatever its shape", () => {
  const grounds = {
    "a terrace 4 m wide": (x, y) => (off(x, y) === 0 ? null : off(x, y) < 4 ? 8 : 5),
    "a terrace that goes on under the house": (x, y) => (off(x, y) < 4 ? 8 : 5),
    "a ledge 1.5 m wide at another height than the floor": (x, y) => (off(x, y) === 0 ? 7.7 : off(x, y) < 1.5 ? 7 : 5),
    "a ledge over a steep hillside": (x, y) => (off(x, y) === 0 ? null : off(x, y) < 1.5 ? 9 : 6 - off(x, y)),
    "a terrace round a tower, wide elsewhere": (x, y) => (off(x, y) === 0 ? null : off(x, y) < (y > 15 && y < 25 ? 1.5 : 6) && x < 14 ? 9 : 5),
    "a terrace the laser saw in pieces, wide elsewhere": (x, y) => (off(x, y) === 0 || Math.abs(Math.abs(y - 20) - 5.5) < 0.8 ? null : off(x, y) < (y > 15 && y < 25 ? 1.5 : 6) && x < 14 ? 9 : 5),
    "a narrow footpath over a street, wide past the house": (x, y) => (off(x, y) === 0 ? null : x > 12.4 && x < 14 && y > 17 ? 9 : 5),
    "a ledge with little seen past it": (x, y) => (off(x, y) === 0 ? null : off(x, y) < 1.5 ? 9 : (off(x, y) < 2.9 && (x + y) % 1 < 0.5) || off(x, y) > 7 ? 5 : null),
    "a path that climbs along the wall": (x, y) => (off(x, y) === 0 ? null : off(x, y) < 1.5 ? 7 + 0.15 * (x + y) : 5),
    "a passage 2 m wide, dug 5 m down": (x, y) => (off(x, y) === 0 ? null : off(x, y) < 2 ? 0 : 5),
    "a hill as steep as earth stands": (x) => Math.max(0, x - 4),
    "a quay 2 m wide": (x, y) => (off(x, y) === 0 || x < 12 ? null : 4),
  };
  for (const [what, hitAt] of Object.entries(grounds)) {
    const { before, after, moved } = done(hitAt);
    assert.equal(moved, 0, what);
    assert.deepEqual(after.heights, before.heights, what);
  }
});

// The building's own hits on the west side of a house 60 m long, whose floor lies at 9 m, over a street at 5 m.
function ownWest(hitAt, order = (hits) => hits) {
  const long = rectangle(14, 10, 26, 70), out = (x, y) => Math.hypot(Math.max(14 - x, 0, x - 26), Math.max(10 - y, 0, y - 70)), hits = [];
  for (let x = 0.2; x < 40; x += 0.4) for (let y = 0.2; y < 80; y += 0.4) hits.push([x, y, out(x, y) === 0 ? 9 : hitAt(x, y, out(x, y))]);
  const flat = Float32Array.from(order(hits).flat());
  return partHits(flat, wallDistance([long], 8)).wrong.map((k) => [flat[3 * k], flat[3 * k + 1]]).filter(([x, y]) => x < 14 && y > 12 && y < 68).map((p) => p.map(round3).join()).sort();
}

test("a terrace level with the floor is ground where it is narrow too, for 12 m from its wider part", () => {
  const narrow = (metres) => (x, y, out) => (x < 14 && out < (Math.abs(y - 40) < metres / 2 ? 1.7 : 3.5) ? 9 : 5);
  assert.deepEqual(ownWest(narrow(20)), []);
  const far = ownWest(narrow(30));
  assert.ok(far.length > 50 && far.every((p) => Math.abs(p.split(",")[1] - 40) < 7));
  assert.deepEqual(ownWest(narrow(30), (hits) => hits.toReversed()), far);
});

test("a deck stays the building's beside landings, a stair and a ramp", () => {
  const beside = (hitAt) => ownWest(hitAt).filter((p) => Math.abs(p.split(",")[1] - 40) > 5), deck = beside((x, y, out) => (out < 1.7 ? 9 : 5));
  assert.ok(deck.length > 400);
  const ramp = (x, y) => (Math.abs(y - 40) < 1 && x < 12.3 ? Math.max(5, 9 - (12.3 - x) * 0.4) : 5);
  assert.deepEqual(beside((x, y, out) => (out < 1.7 ? 9 : ramp(x, y))), deck);
  assert.deepEqual(beside((x, y, out) => (out < (Math.abs(y - 40) < 1.5 ? 3.5 : 1.7) ? 9 : 5)), deck);
  // Two landings 5 m apart, and a stair 6 m wide straight out: short edges that face each other are not one long edge.
  assert.deepEqual(beside((x, y, out) => (out < (Math.abs(Math.abs(y - 40) - 2.5) < 1 ? 3.5 : 1.7) ? 9 : 5)), deck);
  const stair = (x, y) => (Math.abs(y - 40) < 3 && x < 12.3 ? Math.max(5, 9 - 0.15 * Math.ceil((12.3 - x) / 0.35)) : 5);
  assert.deepEqual(beside((x, y, out) => (out < 1.7 ? 9 : stair(x, y))), deck);
});

test("ground the laser never hit is left as surveyed", () => {
  const { before, after } = done((x, y) => (off(x, y) < 6 ? null : 5 + (x > 20 ? 4 : 0)));
  assert.deepEqual(after.heights, before.heights);
});

test("the ground just inside an outline drawn too wide is ground, and a court deeper in is not", () => {
  const hits = hitsOf((x, y) => (off(x, y) > 0 || x < 14.8 ? 5 : x > 19 && x < 21 && y > 19 && y < 21 ? 8 : null));
  const { ground, wrong } = partHits(hits, wallDistance([HOUSE], 8));
  const has = (list, x, y) => list.some((k) => Math.hypot(hits[3 * k] - x, hits[3 * k + 1] - y) < 0.3);
  assert.ok(has(ground, 14.6, 20.2) && !has(wrong, 14.6, 20.2));
  assert.ok(!has(ground, 20.2, 20.2) && !has(wrong, 20.2, 20.2), "too far in to say anything of the ground outside");
});

test("a building the survey still saw and the map marks as gone leaves none of its height in the ground", () => {
  const hall = { source_key: "w1", area: HOUSE, tags: { "demolished:building": "yes" } }, next = { source_key: "w2", area: rectangle(26, 14, 32, 26), tags: { building: "yes" } };
  const hill = (x, y) => 5 + 0.2 * y, inside = (x, y) => off(x, y) === 0, beside = (x, y) => x > 26 && x < 32 && y > 14 && y < 26;
  // A ledge 3 m wide along the hall's front, 4 m up, and a few hits on its roof; the house next door hides its ground.
  const stood = (x, y) => (beside(x, y) ? null : !inside(x, y) ? hill(x, y) : y < 17 ? 9 + hill(x, 14) - 5 : x > 24.5 && y > 20 && y < 23 ? 18 : null);
  const projection = { toPlan: same, toLonLat: same }, run = (hitAt, mapFeatures) => {
    const hits = hitsOf(hitAt), before = between(hits), after = between(hits);
    return { before, after, ...correctSurvey({ raster: { grids: [after] }, projection, mapFeatures, hits }) };
  };
  const { before, after, gone, ground } = run(stood, [hall, next]);
  assert.ok(before.at(20, 15.25) > hill(20, 15) + 3 && before.at(25.75, 21.25) > 17);
  for (const [x, y] of [[20, 15.25], [15, 16.25], [20, 13.75], [25.75, 21.25], [26.25, 21.25], [20, 20.25], [14.25, 24.25]]) assert.ok(Math.abs(after.at(x, y) - hill(x, y)) < 1, `${x}, ${y}: ${after.at(x, y)}, the hill ${hill(x, y)}`);
  assert.deepEqual(gone.map(({ source_key, at, left }) => [source_key, at.map(Math.round), left]), [["w1", [20, 20], 0]]);
  assert.ok(gone[0].most_m > 8 && !ground.some((z, k) => k % 3 === 2 && z > 13.5));
  // Ground it does not reach stays, and so does all of it where the site lay bare when it was surveyed, steps and all.
  for (const [x, y] of [[4, 20], [20, 35], [30.25, 20.25]]) assert.equal(after.at(x, y), before.at(x, y));
  const bare = run((x, y) => (beside(x, y) ? null : inside(x, y) && y > 20 ? 12 : hill(x, y)), [hall, next]);
  assert.deepEqual([bare.gone, bare.after.at(20, 22.25), bare.after.at(20, 17.25)], [[], bare.before.at(20, 22.25), bare.before.at(20, 17.25)]);
  // It stood where under half of the ground just inside is seen; what a building of today hides says nothing about it.
  const seenBelow = (north) => run((x, y) => (beside(x, y) || (inside(x, y) && y > north) ? null : hill(x, y)), [hall, next]).gone.length;
  assert.deepEqual([seenBelow(18.5), seenBelow(21.5)], [1, 0]);
  const terrace = (x, y) => (inside(x, y) && y > 18.5 ? null : inside(x, y) && y > 16 ? 12 : hill(x, y)), rebuilt = { source_key: "w3", area: rectangle(14, 18.5, 26, 26), tags: { building: "yes" } };
  assert.equal(run(terrace, [hall]).gone.length, 1);
  const kept = run(terrace, [hall, rebuilt]);
  assert.deepEqual([kept.gone, kept.after.heights], [[], run(terrace, [rebuilt]).after.heights]);
  // Gone is what the map says is gone, and nothing standing in its place.
  for (const [tags, is] of [[{ "razed:building": "yes" }, true], [{ "was:building": "retail" }, true], [{ "demolished:building": "yes", building: "yes" }, false], [{ "disused:building": "yes" }, false], [{ "demolished:building": "no" }, false]]) assert.equal(goneBuilding({ area: HOUSE, tags }), is, JSON.stringify(tags));
});

test("the ground on a gone site is not that behind the house next door, and an outline two blocks cannot both see whole is left alone", () => {
  const plain = { toPlan: same, toLonLat: same }, gone = { "demolished:building": "yes" }, next = { source_key: "w2", area: rectangle(26, 14, 31, 26), tags: { building: "yes" } };
  // Level ground at 5 m; behind the house next door an alley at 9 m.
  const hits = hitsOf((x, y) => (off(x, y) === 0 || (x > 26 && x < 31 && y > 14 && y < 26) ? null : x > 31 ? 9 : 5)), after = between(hits);
  correctSurvey({ raster: { grids: [after] }, projection: plain, mapFeatures: [{ source_key: "w1", area: HOUSE, tags: gone }, next], hits });
  for (const x of [14.25, 20.25, 23.75, 25.75]) assert.ok(Math.abs(after.at(x, 20) - 5) < 0.2, `${x}: ${after.at(x, 20)}`);
  const long = { source_key: "w3", area: rectangle(14, 14, 180, 26), tags: gone }, as = between(hits);
  const left = correctSurvey({ raster: { grids: [as] }, projection: plain, mapFeatures: [long], hits });
  assert.deepEqual([left.gone, left.goneTooLong], [[], ["w3"]]);
});

test("a gone site keeps the slope up to the house next door, read round its corners", () => {
  const plain = { toPlan: same, toLonLat: same }, hill = (x) => 5 + 0.3 * x, next = { source_key: "w2", area: rectangle(26, 14, 31, 26), tags: { building: "yes" } };
  const hits = hitsOf((x, y) => (off(x, y) === 0 || (x > 26 && x < 31 && y > 14 && y < 26) ? null : hill(x))), after = between(hits);
  correctSurvey({ raster: { grids: [after] }, projection: plain, mapFeatures: [{ source_key: "w1", area: HOUSE, tags: { "demolished:building": "yes" } }, next], hits });
  // Up to its wall, and less closely where the ground is hidden under it.
  for (const y of [17.25, 20.25, 24.75]) for (const [x, most] of [[23.75, 0.6], [25.75, 0.7], [27.25, 1.2]]) assert.ok(Math.abs(after.at(x, y) - hill(x)) < most, `${x}, ${y}: ${after.at(x, y)}, the hill ${hill(x)}`);
});

test("where the laser hit no ground in front of a gone building, its site meets the street without a ditch", () => {
  // A level street at 5 m to the south and a yard at 9 m to the north. The laser hit nothing in the planting, 5 m deep, before the front, and the grid climbs there to the old front at 10 m.
  const planted = (x, y) => y < 14 && y > 9, hits = hitsOf((x, y) => (off(x, y) === 0 || planted(x, y) ? null : y > 20 ? 9 : 5));
  const after = surveyed((x, y) => (off(x, y) === 0 ? 10 : planted(x, y) ? 5 + (y - 9) : y > 20 ? 9 : 5));
  correctSurvey({ raster: { grids: [after] }, projection: { toPlan: same, toLonLat: same }, mapFeatures: [{ source_key: "w1", area: HOUSE, tags: { "demolished:building": "yes" } }], hits });
  for (let y = 7.25; y < 16; y += 0.5) assert.ok(Math.abs(after.at(20.25, y + 0.5) - after.at(20.25, y)) < 0.5 && after.at(20.25, y) < 7, `a step at ${y}: ${after.at(20.25, y)} to ${after.at(20.25, y + 0.5)}`);
});

test("two gone buildings side by side leave no ridge between them, whichever comes first", () => {
  const plain = { toPlan: same, toLonLat: same }, hill = (x, y) => 5 + 0.25 * y, tags = { "demolished:building": "yes" };
  const pair = [{ source_key: "w1", area: rectangle(8, 14, 20, 26), tags }, { source_key: "w2", area: rectangle(20, 14, 32, 26), tags }], inside = (x, y) => x > 8 && x < 32 && y > 14 && y < 26;
  const hits = hitsOf((x, y) => (inside(x, y) ? null : hill(x, y)));
  const drawn = [pair, pair.toReversed()].map((mapFeatures) => {
    const after = surveyed((x, y) => hill(x, y) + (inside(x, y) ? 8 : 0));
    correctSurvey({ raster: { grids: [after] }, projection: plain, mapFeatures, hits });
    return after;
  });
  for (let x = 6.25; x < 34; x += 0.5) for (let y = 12.25; y < 28; y += 0.5) assert.ok(Math.abs(drawn[0].at(x, y) - hill(x, y)) < 1, `${x}, ${y}: ${drawn[0].at(x, y)}, the hill ${hill(x, y)}`);
  assert.deepEqual(drawn[0].heights, drawn[1].heights);
});

test("a gone building's light wells went with it", () => {
  // Level ground at 5 m; along the south wall a well 2 m wide and 3 m deep, its floor hit by the laser.
  const ground = (x, y) => (x > 16 && x < 24 && y > 12 && y < 14 ? 2 : 5), hits = hitsOf((x, y) => (off(x, y) === 0 ? null : ground(x, y)));
  const after = surveyed((x, y) => (off(x, y) === 0 ? 12 : ground(x, y)));
  correctSurvey({ raster: { grids: [after] }, projection: { toPlan: same, toLonLat: same }, mapFeatures: [{ source_key: "w1", area: HOUSE, tags: { "demolished:building": "yes" } }], hits });
  for (let y = 8.25; y < 20; y += 0.5) assert.ok(Math.abs(after.at(20.25, y) - 5) < 0.3, `${y}: ${after.at(20.25, y)}`);
});

test("the ground on a large gone site runs on from side to side without a step", () => {
  const hall = { source_key: "w1", area: rectangle(12, 12, 102, 102), tags: { "demolished:building": "yes" } }, hill = (x, y) => 5 + 0.2 * y, inside = (x, y) => x > 12 && x < 102 && y > 12 && y < 102;
  const hits = [];
  for (let x = 0.25; x < 114; x += 0.5) for (let y = 0.25; y < 114; y += 0.5) if (!inside(x, y)) hits.push(x, y, hill(x, y));
  const raster = surveyed((x, y) => (inside(x, y) ? 40 : hill(x, y)), 228);
  const { gone } = correctSurvey({ raster: { grids: [raster] }, projection: { toPlan: same, toLonLat: same }, mapFeatures: [hall], hits });
  assert.equal(gone[0].left, 0);
  for (let x = 8.25; x < 104; x += 2) for (let y = 8.25; y < 104; y += 0.5) {
    assert.ok(Math.abs(raster.at(x, y + 0.5) - raster.at(x, y)) < 0.2, `a step at ${x}, ${y}: ${raster.at(x, y)} to ${raster.at(x, y + 0.5)}`);
    assert.ok(Math.abs(raster.at(x, y) - hill(x, y)) < 1, `${x}, ${y}: ${raster.at(x, y)}, the hill ${hill(x, y)}`);
  }
});

test("a building mapped twice hides its ground as one does, and one far off changes nothing", () => {
  const deck = (x, y) => (off(x, y) < 1 ? 9 : 5 + Math.sin(x / 5));
  const [once, twice, both] = [[HOUSE], [HOUSE, rectangle(14, 14, 26, 26)], [rectangle(36, 36, 39, 39), HOUSE]].map((footprints) => done(deck, footprints).after.heights);
  assert.deepEqual(twice, once);
  assert.deepEqual(both, once);
});

test("a point cloud of another survey than the terrain's is refused", () => {
  const hits = hitsOf(() => 5), raster = surveyed(() => 6);
  assert.throws(() => correct(raster, hits), /not the survey the terrain was made from.*1 m/u);
});

test("the build keeps the pixels it corrected, and a tool's survey is corrected the same", () => {
  const hits = hitsOf((x, y) => (off(x, y) < 1 ? 9 : 5)), [built, read] = [between(hits), between(hits)], dir = temporaryDir();
  const mapFeatures = [{ source_key: "w1", tags: { building: "yes" }, area: HOUSE }], projection = { toPlan: same, toLonLat: same };
  const corrected = correctSurvey({ raster: { grids: [built] }, projection, mapFeatures, hits }), { beside, ground } = corrected;
  assert.ok(beside.moved > 100 && ground.length > 0 && !ground.some((z, k) => k % 3 === 2 && z > 5));
  writeCorrections(dir, { grids: [built] }, corrected);
  correctAsBuilt({ grids: [read] }, dir);
  assert.deepEqual(read.heights, built.heights);
  for (const grids of [[read, read], [{ ...read, left: 1 }]]) assert.throws(() => correctAsBuilt({ grids }, dir), /another survey/u);
  assert.throws(() => correctAsBuilt({ grids: [read] }, join(dir, "elsewhere")), /survey-corrected\.json is missing/u);
});

test("in a basin every return is read but the water's and noise", async () => {
  const dir = temporaryDir(), placePath = join(dir, "place.json"), origin = { lon: -30, lat: 40 }, projection = createProjection(origin), points = [];
  writeFileSync(placePath, "{}");
  // Every class at its own metre east; the square asked for is the one from (0, 0) to (4, 4), and nothing past it. The last is far off, so that the second level is needed.
  for (let n = 0; n < 20; n += 1) for (const [east, cls] of [[0.5, 2], [1.5, 5], [2.5, 9], [3.5, 7], [4.5, 5], [45, 5]]) points.push({ east, north: 0.1 + n * 0.19, z: 5, cls, gps: 0 });
  writeEpt(join(dir, "cloud"), toSource(points, projection, WEB_MERCATOR));
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: { folder: "cloud", datum: { horizontal: "WGS 84", vertical: "NAVD88" }, nodes: 2 } }));
  const { hits, returns } = await groundHits({ placePath, origin, footprints: [], basins: [0, 0] });
  const east = (list, by) => [...new Set(Array.from({ length: list.length / by }, (_, k) => Math.round(list[k * by] * 10) / 10))].sort();
  assert.deepEqual([east(hits, 3), east(returns, 2)], [[0.5], [0.5, 1.5]]);
  // Of both levels: a gap in the first alone is no water.
  assert.equal(returns.length / 2, 40);
});

test("the ground hits are read from the place's point cloud, round its buildings alone", async () => {
  const dir = temporaryDir(), placePath = join(dir, "place.json"), origin = { lon: -30, lat: 40 }, projection = createProjection(origin);
  writeFileSync(placePath, "{}");
  const read = () => groundHits({ placePath, origin, footprints: [HOUSE] });
  assert.match((await read()).reason, /no declared point cloud/u);
  const points = [];
  for (let east = 0.3; east < 40; east += 1) for (let north = 0.3; north < 40; north += 2) points.push({ east, north, z: 5, cls: 2, gps: 0 }, { east, north, z: 15, cls: 6, gps: 0 }, { east, north, z: 25, cls: 2, withheld: true, gps: 0 });
  writeEpt(join(dir, "cloud"), toSource(points, projection, WEB_MERCATOR));
  const point_cloud = { folder: "cloud", datum: { horizontal: "WGS 84", vertical: "NAVD88" }, nodes: 2 };
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud }));
  // The first node, half the points: the next level's lie closer together than is needed.
  const { hits } = await read(), near = points.slice(0, points.length / 2).filter((p) => p.cls === 2 && !p.withheld && (wallDistance([HOUSE], 8)(p.east, p.north) !== Infinity));
  assert.equal(hits.length / 3, near.length);
  await assert.rejects(groundHits({ placePath, origin, footprints: [rectangle(4000, 4000, 4010, 4010)] }), /no part of the point cloud covers/u);
  for (let k = 0; k < hits.length; k += 3) assert.ok(Math.abs(hits[k + 2] - 5) < 0.01 && near.some((p) => Math.hypot(p.east - hits[k], p.north - hits[k + 1]) < 0.02));
  // On steep ground the next level is read too, and told apart. The first square lies in the house, the next where the first level has points, the last where the second has.
  const steep = [5, 5, 0, 0, 9, 0], further = await groundHits({ placePath, origin, footprints: [HOUSE], steep });
  const next = points.slice(points.length / 2).filter((p) => p.cls === 2 && !p.withheld && ((p.east > 36 && p.north < 4) || (p.east > 20 && p.east < 24 && p.north > 20 && p.north < 24)));
  assert.ok(next.length > 0);
  assert.equal(further.fine.length / 3, next.length);
  for (let k = 0; k < further.fine.length; k += 3) assert.ok(next.some((p) => Math.hypot(p.east - further.fine[k], p.north - further.fine[k + 1]) < 0.02));
  assert.equal(further.hits.length / 3, points.slice(0, points.length / 2).filter((p) => p.cls === 2 && !p.withheld && ((p.east < 4 && p.north < 4) || wallDistance([HOUSE], 8)(p.east, p.north) !== Infinity)).length);
  writeFileSync(join(dir, "sources.json"), JSON.stringify({ point_cloud: { ...point_cloud, datum: undefined } }));
  await assert.rejects(read(), /datum/u);
  assert.ok(readFileSync(placePath));
});

test("further hits are the building's or the ground's as the nearest hit before them is", () => {
  const flat = (x, y) => (off(x, y) < 1 ? 9 : 5), known = [[], []], more = [];
  const coarse = hitsOf(flat); for (let k = 0; k < coarse.length; k += 3) known[coarse[k + 2] > 5 ? 1 : 0].push(...coarse.slice(k, k + 3));
  for (let k = 0; k < coarse.length; k += 3) { const [x, y] = [coarse[k] + 0.1, coarse[k + 1] + 0.1]; more.push(x, y, flat(x, y)); }
  const [open, built] = known.map((list) => Float32Array.from(list)), kept = openHits(Float32Array.from(more), { open, built }, [HOUSE]);
  assert.ok(![...kept].some((z, k) => k % 3 === 2 && z > 5));
  assert.equal(kept.length, more.filter((z, k) => k % 3 === 2 && z === 5).length * 3);
  // With no hit near enough to ask, one inside a wall is the building's and one outside is not.
  const none = { open: new Float32Array(0), built: new Float32Array(0) }, alone = openHits(Float32Array.from(more), none, [HOUSE]);
  assert.equal(alone.length, more.filter((x, k) => k % 3 === 0 && off(x, more[k + 1]) > 0).length * 3);
  assert.deepEqual(openHits(coarse, none, []), Float32Array.from(coarse));
});

test("a garage door in a building's face stays there; one on the step in open ground moves, and the map with it", () => {
  const door = { source_key: "n1", point: [14, 20], tags: { amenity: "parking_entrance" } };
  const ramp = { source_key: "w1", line: [[0, 20], [14, 20]], tags: { highway: "service" } };
  const house = { source_key: "w2", area: HOUSE, tags: { building: "yes" } };
  const down = (x) => 5 - Math.min(14, x) / 6;
  const run = (grid, mapFeatures, hits = null) => {
    const sampleLonLat = (x, y) => {
      const [c, r] = [x / STEP - 0.5, (SIDE * STEP - y) / STEP - 0.5], [i, j] = [Math.floor(c), Math.floor(r)], [u, v] = [c - i, r - j];
      return (grid.value(i, j) * (1 - u) + grid.value(i + 1, j) * u) * (1 - v) + (grid.value(i, j + 1) * (1 - u) + grid.value(i + 1, j + 1) * u) * v;
    };
    return correctSurvey({ raster: { grids: [grid], sampleLonLat }, projection: { toPlan: same, toLonLat: same }, mapFeatures, hits });
  };
  // The deck over the door is a step in the survey as it came, and none once it is taken out.
  const hits = hitsOf((x, y) => (off(x, y) < 0.5 ? 9 : down(x)));
  assert.equal(run(between(hits), [door, ramp, house]).atFoot.size, 2);
  assert.equal(run(between(hits), [door, ramp, house], hits).atFoot.size, 0);
  const grid = surveyed((x) => (x < 12.5 ? down(x) : Math.min(5, down(12.5) + (x - 12.5) * 1.5))), open = run(grid, [door, ramp]), dir = temporaryDir();
  assert.equal(open.atFoot.size, 2);
  assert.ok(open.atFoot.get("w1").line[1][0] < 13 && open.raised.length === 1);
  writeCorrections(dir, { grids: [grid] }, open);
  assert.deepEqual([...correctAsBuilt({ grids: [grid] }, dir)], [["w1", { line: open.atFoot.get("w1").line }], ["n1", { point: open.atFoot.get("n1").point }]]);
});
