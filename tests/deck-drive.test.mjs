// Decks a car can drive (docs/DECKS.md): small made-up decks planned by
// planDecks, meshed by deckMesh as the build does, and judged by the drive
// check (docs/DRIVE-CHECK.md) on those surfaces: each rule's case failing
// the named criterion without the rule and passing with it.

import assert from "node:assert/strict";
import test from "node:test";

import { SMOOTH_M, TRANSITION_MARGIN, deckMesh, lineDigest, planDecks, stationsOf } from "../pipeline/lib/decks.mjs";
import { judgeRoute, surfaceIndex } from "../pipeline/lib/drive-check.mjs";
import { limitsFor } from "../pipeline/lib/road-limits.mjs";

const GROUND = 40;
// A station row as the decks file holds it, measured at z.
const row = (s, z) => [s, 200, z, z - 0.05, z + 0.05, 0, null];
const entry = (key, line, zAt) => ({ source_key: key, line_digest: lineDigest(line), width_m: 6, corridor_m: 13, stations: stationsOf(line).map((x) => row(x.s, zAt(x.s, x.p))), unseen: [], unchecked_sources: [] });
const deckWay = (key, line, highway = "residential") => ({ feature: { source_key: key, line, tags: { highway, bridge: "yes" } }, key, reason: "bridge", width_m: 6, drawn: true, road_class: "vehicle" });
// Decks measured at zAt(s, p) along each line: { key: [line, zAt] }.
function planned(ways, highway = "residential") {
  const decks = Object.entries(ways).map(([key, [line]]) => deckWay(key, line, highway));
  const entries = new Map(Object.entries(ways).map(([key, [line, zAt]]) => [key, entry(key, line, zAt)]));
  return planDecks({ decks, entries, flown: "2024-01-01", groundAt: () => GROUND, surveyAt: () => GROUND, inPlace: () => true }).decks;
}
// The drawn slabs (one solid each) and flat ground under them.
function surfaces(plans) {
  const tris = [];
  for (const plan of plans) {
    const mesh = deckMesh(plan);
    for (const g of mesh.groups) for (const t of g.triangles) tris.push({ kind: "deck", solid: plan.key, points: t.map((v) => mesh.positions[v]) });
  }
  for (let e = -40; e < 160; e += 2) for (let n = -40; n < 40; n += 2) {
    const q = [[e, n], [e + 2, n], [e + 2, n + 2], [e, n + 2]].map(([x, y]) => [x, GROUND, -y]);
    tris.push({ kind: "ground", key: "terrain", points: [q[0], q[2], q[1]] }, { kind: "ground", key: "terrain", points: [q[0], q[3], q[2]] });
  }
  return surfaceIndex(tris);
}
// A route along one deck way only, both its ends declared to run on (no dangling).
const along = (index, plan, highway = "residential") => judgeRoute(index, { id: plan.key, segments: [{ key: plan.key, highway, deck: true, width_m: plan.width_m, line: plan.line }], start: { declared: "runs on" }, end: { declared: "runs on" }, crossings: [] });
const failed = (r, criterion) => r.failures.filter((f) => f.criterion === criterion && !f.flag);

test("two carriageways side by side, their slabs overlapping at 0.12 m apart: one surface (each tilted toward the other), so neither runs through the other", () => {
  const a = [[0, 0], [100, 0]], b = [[0, 2.5], [100, 2.5]];
  const plans = planned({ wa: [a, () => 50], wb: [b, () => 50.12] });
  const index = surfaces(plans);
  for (const plan of plans) {
    const through = failed(along(index, plan), "through");
    assert.deepEqual(through.map((f) => f.value), [], `deck ${plan.key}: through, ${JSON.stringify(through.map((f) => f.text))}`);
  }
  // Each deck's own line keeps its measured height; the half facing the other tilts 0.12 m over the 2.5 m between them.
  const [pa, pb] = plans;
  const mid = (p) => p.stations.find((x) => Math.abs(x.s - 50) < 1e-9);
  assert.deepEqual([mid(pa).z, mid(pb).z], [50, 50.12]);
  assert.ok(Math.abs(mid(pa).tilt[0] - (0.12 / 2.5) * 3) < 1e-9 && mid(pa).tilt[1] === 0, `deck wa: its left half tilted, ${mid(pa).tilt}`);
  assert.ok(Math.abs(mid(pb).tilt[1] + (0.12 / 2.5) * 3) < 1e-9 && mid(pb).tilt[0] === 0, `deck wb: its right half tilted, ${mid(pb).tilt}`);
  assert.deepEqual(pa.lists.overlaps.map((o) => [o.key, o.steepest, o.capped ?? 0]), [["wb", 0.048, 0]]);
});

test("a ramp forking off a deck from a shared node, rising away from it: one surface where they overlap, no through", () => {
  const main = [[0, 0], [100, 0]], ramp = [[0, 0], [100, 16]];
  const plans = planned({ wm: [main, () => 50], wr: [ramp, (s) => 50 + 0.004 * s] }, "motorway_link");
  const index = surfaces(plans);
  for (const plan of plans) {
    const through = failed(along(index, plan, "motorway_link"), "through");
    assert.deepEqual(through.map((f) => f.value), [], `deck ${plan.key}: through, ${JSON.stringify(through.map((f) => f.text))}`);
    assert.deepEqual(failed(along(index, plan, "motorway_link"), "crossfall"), [], `deck ${plan.key}: crossfall`);
  }
});

test("two decks too far apart in height for one surface within the class's crossfall: tilted to the cap, the rest listed, and the check still finds them through each other", () => {
  const a = [[0, 0], [100, 0]], b = [[0, 2.5], [100, 2.5]];
  const plans = planned({ wa: [a, () => 50], wb: [b, () => 50.5] });
  const [pa] = plans;
  const cap = limitsFor("residential").crossfall - TRANSITION_MARGIN;
  const mid = pa.stations.find((x) => Math.abs(x.s - 50) < 1e-9);
  assert.ok(Math.abs(mid.tilt[0] - cap * 3) < 1e-9, `deck wa: tilt capped, ${mid.tilt}`);
  const o = pa.lists.overlaps[0];
  assert.equal(o.key, "wb");
  assert.ok(o.capped > 0 && Math.abs(o.left_m - (0.5 - cap * 2.5)) < 1e-3, JSON.stringify(o));
  assert.ok(failed(along(surfaces(plans), pa), "through").length > 0, "deck wa: through, not hidden");
});

test("two decks side by side on the ground, one lifted onto it as drawn: one surface at their drawn tops, not their planned heights", () => {
  // wa measured 5 cm under the ground (drawn 5 cm over it, 40.05), wb 8 cm over it: their drawn tops 3 cm apart.
  const a = [[0, 0], [100, 0]], b = [[0, 2.5], [100, 2.5]];
  const plans = planned({ wa: [a, () => GROUND - 0.05], wb: [b, () => GROUND + 0.08] });
  const index = surfaces(plans);
  for (const plan of plans) {
    const through = failed(along(index, plan), "through");
    assert.deepEqual(through.map((f) => f.value), [], `deck ${plan.key}: through, ${JSON.stringify(through.map((f) => f.text))}`);
  }
});

test("a deck crossing over another a slab's thickness or more above it is not one surface with it (stacked, not overlapping)", () => {
  const a = [[0, 0], [100, 0]], b = [[0, 4], [100, 4]];
  const [pa] = planned({ wa: [a, () => 50], wb: [b, () => 51.2] });
  assert.ok(pa.stations.every((x) => x.tilt == null), "deck wa: untilted");
  assert.deepEqual(pa.lists.overlaps, []);
});

// A line turning by `deg` at (50, 0) after a 50 m straight, then 50 m on.
const bent = (deg, leg = 50) => { const t = (deg * Math.PI) / 180; return [[50 - leg, 0], [50, 0], [50 + leg * Math.cos(t), leg * Math.sin(t)]]; };

test("a ramp's line turning 9° at one vertex of the map: drawn round the corner at its class's radius, so the drive check's plan passes", () => {
  const line = bent(9);
  const [p] = planned({ wr: [line, () => 50] }, "motorway_link");
  const plan = failed(along(surfaces([p]), p, "motorway_link"), "plan");
  assert.deepEqual(plan.map((f) => f.text), [], `deck wr: plan`);
  const want = (1 + 0.1) / limitsFor("motorway_link").turn;
  assert.ok(Math.abs(p.lists.corners.want_radius_m - want) < 1e-3 && p.lists.corners.rounded === 1 && p.lists.corners.tighter.length === 0, JSON.stringify(p.lists.corners));
  // The vertex's station moves inside the corner by R (sec(θ/2) − 1); the ends stay on the map's line.
  const vertex = p.stations.find((x) => Math.abs(x.s - 50) < 1e-9);
  const t = (9 * Math.PI) / 180;
  const cut = Math.hypot(vertex.p[0] - 50, vertex.p[1]);
  assert.ok(Math.abs(cut - want * (1 / Math.cos(t / 2) - 1)) < 1e-6, `deck wr, corner rounding: its corner station moved ${cut} m inside the corner, not the arc's R (sec(θ/2) − 1) = ${want * (1 / Math.cos(t / 2) - 1)} m`);
  assert.ok(cut <= 0.25 * 6, `deck wr, corner rounding: moved ${cut} m, past a quarter of its 6 m width`);
  assert.deepEqual([p.stations[0].p, p.stations.at(-1).p], [line[0], line[2]]);
  // Heights unchanged.
  assert.ok(p.stations.every((x) => x.z === 50));
});

test("a corner the map draws tighter than the class's radius allows within half of each segment: rounded as far as it fits, listed, and the check still fails plan there", () => {
  const line = bent(30, 16);
  const [p] = planned({ wr: [line, () => 50] }, "motorway_link");
  const [tight] = p.lists.corners.tighter;
  assert.ok(tight && Math.abs(tight.radius_m - 8 / Math.tan((15 * Math.PI) / 180)) < 1e-3 && Math.abs(tight.turn_deg - 30) < 1e-3, JSON.stringify(p.lists.corners));
  assert.ok(failed(along(surfaces([p]), p, "motorway_link"), "plan").length > 0, "deck wr: plan, not hidden");
});

test("a measured ramp whose stations scatter 4 cm round a steady grade: drawn within SMOOTH_M of each, with the least change of grade, so the drive check's smoothness passes", () => {
  const line = [[0, 0], [120, 0]];
  const wobble = (s) => 0.04 * Math.sin((2 * Math.PI * s) / 17.4);
  const [p] = planned({ wr: [line, (s) => 50 + 0.03 * s + wobble(s)] }, "motorway_link");
  const smooth = failed(along(surfaces([p]), p, "motorway_link"), "smoothness");
  assert.deepEqual(smooth.map((f) => f.text), [], "deck wr: smoothness");
  for (const x of p.stations) assert.ok(Math.abs(x.z - (50 + 0.03 * x.s + wobble(x.s))) <= SMOOTH_M + 1e-9, `deck wr: station ${x.s} moved past SMOOTH_M`);
  assert.ok(p.lists.smoothed.stations > 0 && p.lists.smoothed.largest_m <= SMOOTH_M, JSON.stringify(p.lists.smoothed));
  // Its ends keep their measured heights.
  assert.deepEqual([p.stations[0].z, p.stations.at(-1).z], [50, 50 + 0.03 * 120 + wobble(120)]);
});

test("a measured corner sharper than SMOOTH_M can round (the grade changing by 8 % at once): moved at most SMOOTH_M, and the check still fails smoothness there", () => {
  const line = [[0, 0], [120, 0]];
  const [p] = planned({ wr: [line, (s) => 50 + (s < 60 ? 0 : 0.08 * (s - 60))] }, "motorway_link");
  assert.ok(p.lists.smoothed.largest_m <= SMOOTH_M + 1e-9);
  assert.ok(failed(along(surfaces([p]), p, "motorway_link"), "smoothness").length > 0, "deck wr: smoothness, not hidden");
});

test("a corner whose arc would move the deck more than a quarter of its width off the map's line is not rounded: listed with the move and the cap; a corner at a node another deck way shares is not rounded either, listed", () => {
  // 60° on a 6 m ramp: at its class's radius (77.4 m with the margin) the corner station would move 11.9 m, past 1.5 m.
  const [p] = planned({ wr: [bent(60, 80), () => 50] }, "motorway_link");
  const c = p.lists.corners;
  assert.equal(c.rounded, 0, `deck wr, corner rounding: rounded although it moves past the cap, ${JSON.stringify(c)}`);
  assert.ok(c.not_rounded.length === 1 && c.not_rounded[0].cap_m === 1.5 && c.not_rounded[0].move_m > 1.5 && /past a quarter of its width/u.test(c.not_rounded[0].why), `deck wr, corner rounding: not listed as not rounded, ${JSON.stringify(c)}`);
  assert.ok(p.stations.every((x) => Math.abs(x.p[1]) < 1e-9 || x.s > 50), `deck wr, corner rounding: a station moved off the map's line, ${JSON.stringify(p.stations.map((x) => x.p))}`);
  // A deck way branching off wr's corner node: wr's corner is held there, listed.
  const line = bent(9);
  const [q] = planned({ wr: [line, () => 50], wb: [[[50, 0], [80, -20]], () => 50] }, "motorway_link").filter((d) => d.key === "wr");
  assert.ok(q.lists.corners.rounded === 0 && /a node another deck way shares/u.test(q.lists.corners.not_rounded[0]?.why ?? ""), `deck wr, corner rounding at a shared node: ${JSON.stringify(q.lists.corners)}`);
});

// A line from (0, 0) heading `deg` from east, `length` long.
const heading = (deg, length = 100) => [[0, 0], [length * Math.cos((deg * Math.PI) / 180), length * Math.sin((deg * Math.PI) / 180)]];

test("a ramp leaving a 12 m deck at 40° (the direction to the deck 50° off its own, within OVERLAP_ALONG_DEG's 75° of square) is read beside it: one surface, no through", () => {
  const plans = planned({ wm: [heading(0), () => 50], wr: [heading(40), (s) => 50 + 0.015 * s] }, "motorway_link").map((p) => (p.key === "wm" ? { ...p, width_m: p.width_m } : p));
  const index = surfaces(plans);
  for (const plan of plans) {
    const through = failed(along(index, plan, "motorway_link"), "through");
    assert.deepEqual(through.map((f) => f.value), [], `deck ${plan.key} at a 40° fork: through, ${JSON.stringify(through.map((f) => f.text))}`);
  }
});


test("the profile smoothing holds a joint (a node another deck way shares, here in the middle of the deck) and a road's end: both keep their heights however the stations round them scatter", () => {
  // wb branches off wa's node at (50, 0); both measured 50 m there, wa scattering 4 cm elsewhere; a road w9 meets wa's start, 49.7 m.
  const scatter = (s) => (Math.abs(s - 50) < 1e-9 ? 0 : 0.04 * Math.sin(s * 1.7));
  const decks = [deckWay("wa", [[0, 0], [50, 0], [100, 0]], "motorway_link"), deckWay("wb", [[50, 0], [90, 30]], "motorway_link")];
  const entries = new Map([["wa", entry("wa", decks[0].feature.line, (s) => 50 + scatter(s))], ["wb", entry("wb", decks[1].feature.line, () => 50)]]);
  const plans = planDecks({ decks, entries, flown: "2024-01-01", groundAt: (p) => (Math.hypot(p[0], p[1]) < 1 ? 49.7 : 40), surveyAt: () => 40, inPlace: () => true, roadAt: new Map([["0,0", ["w9"]]]) }).decks;
  const wa = plans.find((p) => p.key === "wa");
  assert.ok(wa.lists.smoothed.stations > 0, `deck wa: the scatter not smoothed at all, ${JSON.stringify(wa.lists.smoothed)}`);
  const joint = wa.stations.find((x) => x.joint);
  assert.equal(joint.z, 50, `deck wa, smoothing: its joint with wb (mid-deck) moved to ${joint.z}, not held at 50`);
  assert.equal(wa.stations[0].kind, "road_end");
  assert.equal(wa.stations[0].z, 49.7, `deck wa, smoothing: its end on road w9 moved to ${wa.stations[0].z}, not held at the road's 49.7`);
});

test("a ramp leaving a deck at 20° and turning to 30° 16 m on: each facing edge tilted to the other's height at the edge's own foot on it (the station's own foot reads the other where the edge is not), so the ramp runs through nothing", () => {
  const rad = (d) => (d * Math.PI) / 180;
  const ramp = [[0, 0], [16 * Math.cos(rad(20)), 16 * Math.sin(rad(20))]];
  ramp.push([ramp[1][0] + 60 * Math.cos(rad(30)), ramp[1][1] + 60 * Math.sin(rad(30))]);
  const decks = [deckWay("wm", [[0, 0], [100, 0]], "motorway"), deckWay("wr", ramp, "motorway_link")];
  decks[0].width_m = 12;
  // (wm 12 m wide: 400 returns a station, past MIN_DECK_DENSITY over its 24 m² strip.)
  const wide = entry("wm", decks[0].feature.line, (s) => 50 - 0.03 * s);
  const entries = new Map([["wm", { ...wide, width_m: 12, stations: wide.stations.map((r) => [r[0], 400, ...r.slice(2)]) }], ["wr", entry("wr", ramp, (s) => 50 - 0.012 * s)]]);
  assert.ok(planDecks({ decks, entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace: () => true }).decks.every((p) => p.status === "measured"), "decks wm and wr: both measured");
  const plans = planDecks({ decks, entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace: () => true }).decks;
  const index = surfaceIndex(plans.flatMap((p) => { const m = deckMesh(p); return m.groups.flatMap((g) => g.triangles.map((t) => ({ kind: "deck", solid: p.key, points: t.map((v) => m.positions[v]) }))); }));
  for (const p of plans) {
    const through = failed(judgeRoute(index, { id: p.key, segments: [{ key: p.key, highway: p.highway, deck: true, width_m: p.width_m, line: p.line }], start: { declared: "x" }, end: { declared: "x" }, crossings: [] }), "through");
    assert.deepEqual(through.map((f) => f.value), [], `deck ${p.key} at a fork turning away: through, ${JSON.stringify(through.map((f) => f.text))}`);
  }
});
