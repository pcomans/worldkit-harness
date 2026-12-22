// A hidden run with nothing of its own measured on one side (docs/DECKS.md,
// A way hidden under a deck), on made-up places in plan metres: an upper
// deck w1 (layer 2, 12 m wide) from (0, 0) to (100, 0), its top at
// UPPER(x); a lower deck's own surface 8 m under it, OWN(x). A hidden run
// is filled only between two of the way's own measured stations (on a deck
// or on the ground); a run open on one side is not drawn, and listed.
// Invariants: I1 no filled station of a way with hidden stations stands
// above or inside the slab of a drawn deck covering it; I3 a run closed on
// both sides is joined, never cut; I4 a cut is listed; I5 a station
// measured on the ground closes a run.

import assert from "node:assert/strict";
import test from "node:test";

import { DECK_THICKNESS_M, SMOOTH_M, STATION_M, deckText, deckWays, hiddenUnder, layerOf, lineDigest, planDecks } from "../pipeline/lib/decks.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";

const UPPER = (x) => 20 + 0.03 * x;
const OWN = (x) => UPPER(x) - 8;
const feature = (key, line, tags = {}) => ({ source_key: key, line, tags: { highway: "primary", bridge: "yes", width: "12", ...tags } });
const cum = (line) => line.reduce((S, p, k) => (k ? [...S, S[k - 1] + Math.hypot(p[0] - line[k - 1][0], p[1] - line[k - 1][1])] : [0]), []);
const pointOn = (line, S, s) => {
  let k = 1;
  while (k < line.length - 1 && S[k] < s) k += 1;
  const t = (s - S[k - 1]) / (S[k] - S[k - 1]);
  return [line[k - 1][0] + t * (line[k][0] - line[k - 1][0]), line[k - 1][1] + t * (line[k][1] - line[k - 1][1])];
};
// A decks-file entry: z(s, p) the deck's median, null for no deck return, { ground } for ground returns only; keep(s) false drops the station (the record ends).
function entryOf(f, z, keep = () => true) {
  const S = cum(f.line);
  const at = [];
  for (let s = 0; s < S.at(-1) - 1e-9; s += STATION_M) at.push(s);
  at.push(S.at(-1));
  const rows = [];
  for (const s of at) {
    if (!keep(s)) continue;
    const h = z(s, pointOn(f.line, S, s));
    const r = (v) => Math.round(v * 1000) / 1000;
    if (h != null && typeof h === "object") rows.push([s, 0, null, null, null, 400, r(h.ground)]);
    else rows.push(h == null ? [s, 0, null, null, null, 0, null] : [s, 400, r(h), r(h - 0.05), r(h + 0.05), 0, null]);
  }
  return { source_key: f.source_key, line_digest: lineDigest(f.line), width_m: Number(f.tags.width), corridor_m: 16, stations: rows, unseen: [], unchecked_sources: [], beyond: [] };
}
function plan(features, readings, { keeps = {}, inPlace = () => true, roadAt = new Map(), overrides = {} } = {}) {
  const structures = findStructures(features);
  const entries = hiddenUnder(features, structures, new Map(features.filter((f) => readings[f.source_key]).map((f) => [f.source_key, entryOf(f, readings[f.source_key], keeps[f.source_key])])), { overrides });
  const plans = planDecks({ decks: deckWays(features, structures), entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace, roadAt }).decks;
  const byKey = new Map(plans.map((p) => [p.key, p]));
  return { features, plans, entries, get: (key) => byKey.get(key), drawn: (key) => drawnOf(byKey.get(key)) };
}
// The stations a plan draws: its parts, as the tiles do.
const drawnOf = (p) => (p?.parts ?? []).flat().map((k) => p.stations[k]);
const MEASURED = new Set(["measured", "measured_ground"]);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const projectOn = (line, S, p) => {
  let best = { s: 0, d: Infinity };
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
    const dist = Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
    if (dist < best.d) best = { s: S[k - 1] + t * Math.sqrt(l2), d: dist };
  }
  return best;
};
// I1: every drawn station of a way with hidden stations that a drawn deck on
// a higher layer covers (within its drawn half width, in a covered run
// reaching no node the two share) and that stands above that deck's top or
// within DECK_THICKNESS_M under it: { filled, measured }.
function intoSlabs(c) {
  const out = { filled: [], measured: [] };
  for (const A of c.plans) {
    if (!c.entries.get(A.key)?.hidden?.size || !A.stations) continue;
    const fa = c.features.find((f) => f.source_key === A.key);
    const mine = drawnOf(A);
    for (const Up of c.plans) {
      const fu = c.features.find((f) => f.source_key === Up.key);
      const ust = drawnOf(Up);
      if (Up === A || !ust.length || layerOf(fu) <= layerOf(fa)) continue;
      const S = cum(fu.line);
      const nodes = new Set(fu.line.map((p) => `${p[0]},${p[1]}`));
      const SA = cum(fa.line);
      const shared = fa.line.flatMap((p, k) => (nodes.has(`${p[0]},${p[1]}`) ? [SA[k]] : []));
      const st = A.stations;
      const cov = st.map((x) => projectOn(fu.line, S, x.p).d <= Up.width_m / 2 + 1e-9);
      for (let k = 0; k < st.length;) {
        if (!cov[k]) {
          k += 1;
          continue;
        }
        let e = k;
        while (e + 1 < st.length && cov[e + 1]) e += 1;
        const onto = shared.some((at) => at >= st[k].s - STATION_M - 1e-9 && at <= st[e].s + STATION_M + 1e-9);
        for (let m = k; m <= e && !onto; m += 1) {
          const x = st[m];
          if (!mine.includes(x)) continue;
          const foot = projectOn(fu.line, S, x.p).s;
          const t = ust.find((_, j) => j > 0 && foot >= ust[j - 1].s - 1e-6 && foot <= ust[j].s + 1e-6);
          if (!t) continue;
          const j = ust.indexOf(t);
          const top = ust[j - 1].z + ((t.z - ust[j - 1].z) * (foot - ust[j - 1].s)) / Math.max(1e-9, t.s - ust[j - 1].s);
          if (x.z <= top - DECK_THICKNESS_M) continue;
          (MEASURED.has(x.kind) ? out.measured : out.filled).push(`${A.key}@${x.s} ${x.kind} ${(x.z - top).toFixed(3)}`);
        }
        k = e + 1;
      }
    }
  }
  return out;
}
const I1 = (c) => assert.deepEqual(intoSlabs(c).filled, [], "I1: no filled station of a way with hidden stations above or inside a covering deck's slab");
// I4: a way whose hidden stations are not all drawn says so, in its status, why or lists.
const I4 = (c, key) => {
  const p = c.get(key);
  const said = JSON.stringify({ status: p.status, why: p.why ?? null, lists: p.lists ?? null });
  assert.ok(/not drawn|not_drawn/u.test(said) && /hidden/u.test(said), `I4: ${key} lists what it does not draw: ${said.slice(0, 200)}`);
};
const U = feature("w1", [[0, 0], [100, 0]], { layer: "2" });
const top = (s, p) => UPPER(p[0]);

test("the upper deck's record ends before the lower way does (the place's edge for it): nothing of the lower way drawn in its slab; listed", () => {
  const c = plan([U, feature("w2", [[0, 3], [100, 3]], { layer: "1" })], { w1: top, w2: top }, { keeps: { w1: (s) => s <= 58 }, inPlace: (p) => p[0] <= 60.5 });
  I1(c);
  assert.deepEqual(intoSlabs(c).measured, []);
  assert.equal(c.drawn("w2").length, 0);
  assert.equal(c.get("w2").status, "not_drawn");
  // Under w1 all along, reading its top: past w1's record (x 66 on, nothing compared) that top is out of its reach: no station of its own.
  assert.match(c.get("w2").why, /^hidden: not measured: /u);
  I4(c, "w2");
});

test("a seed reading the top where the upper deck has no return: the hidden run open on one side not drawn, listed; the seeds left drawn are its measured stations only", () => {
  const c = plan([U, feature("w2", [[0, 3], [100, 3]], { layer: "1" })], { w1: (s, p) => (p[0] >= 95 ? null : UPPER(p[0])), w2: top });
  I1(c);
  assert.deepEqual(intoSlabs(c).measured, [], "the strict form (CASES K2): its seeds past w1's last return read w1's top as last read: hidden too");
  assert.ok(c.drawn("w2").every((x) => x.p[0] > 94.5), c.drawn("w2").map((x) => x.s).join(","));
  I4(c, "w2");
});

test("a link under the deck's edge, inside its drawn width, coming out past its end at its own height: drawn only from its own readings past the deck's end, the stretch under it not drawn, listed", () => {
  // Past w1's end (x 100) w2 reads its own surface, 5.5 m under w1's last top and rising 5 %: within its reach.
  const own = (x) => UPPER(100) - 5.5 + 0.05 * (x - 102);
  const c = plan([U, feature("w2", [[60, 5], [140, 5]], { width: "6" })], { w1: top, w2: (s, p) => (p[0] <= 102 ? UPPER(p[0]) : own(p[0])) });
  I1(c);
  const drawn = c.drawn("w2");
  assert.ok(drawn.every((x) => near(x.z, own(x.p[0]), SMOOTH_M + 1e-6)), "its own surface, never the top");
  assert.ok(drawn.filter((x) => x.p[0] >= 104).length >= 18);
  assert.ok(drawn.every((x) => x.p[0] > 102));
  I4(c, "w2");
});

test("a link under the deck's top inside its drawn width and at that top just past its end: the top is out of its reach there: nothing of it drawn, listed", () => {
  const c = plan([U, feature("w2", [[60, 5], [140, 5]], { width: "6" })], { w1: top, w2: top });
  I1(c);
  assert.equal(c.drawn("w2").length, 0);
  assert.equal(c.get("w2").status, "not_drawn");
  assert.match(c.get("w2").why, /^hidden: not measured: /u);
  I4(c, "w2");
});

test("I3: a hidden run closed on both sides is joined, never cut", () => {
  const c = plan([U, feature("w4", [[50, -40], [50, 40]], { layer: "1" })], { w1: top, w4: (s, p) => (Math.abs(p[1]) <= 6 ? UPPER(50) : 14) });
  I1(c);
  assert.equal(c.drawn("w4").length, 41);
  assert.ok([34, 36, 38, 40, 42, 44, 46].every((s) => c.drawn("w4").some((x) => Math.abs(x.s - s) < 1e-6 && x.kind === "joined" && near(x.z, 14, 1e-6))));
  assert.equal(c.get("w4").lists.hidden_not_drawn, undefined, "nothing cut, nothing listed as cut");
});

test("a one-sided run at the way's start or its end: not drawn, listed; its own surface beyond drawn", () => {
  const start = plan([U, feature("w2", [[0, 4], [160, 4]], { layer: "1" })], { w1: top, w2: (s, p) => (p[0] <= 100 ? UPPER(p[0]) + 0.1 : OWN(p[0])) });
  I1(start);
  assert.ok(start.drawn("w2").every((x) => x.p[0] > 100));
  const own = start.drawn("w2").filter((x) => x.p[0] >= 102);
  assert.ok(own.length === 30 && own.every((x) => near(x.z, OWN(x.p[0]), SMOOTH_M + 1e-6)));
  assert.deepEqual(start.get("w2").lists.hidden_not_drawn.map((h) => [h.end, h.from_m, h.to_m, h.hidden, h.under]), [["start", 0, 100, 51, ["w1"]]]);
  assert.match(deckText(start.get("w2")), /not drawn at its start \(0 to 100 m\): 51 stations hidden under w1, nothing of its own measured beyond them/u);
  I4(start, "w2");
  const end = plan([U, feature("w2", [[-60, 4], [100, 4]], { layer: "1" })], { w1: top, w2: (s, p) => (p[0] >= 0 ? UPPER(p[0]) + 0.1 : OWN(p[0])) });
  I1(end);
  assert.ok(end.drawn("w2").every((x) => x.p[0] < 0));
  assert.equal(end.drawn("w2").filter((x) => x.p[0] <= -2).length, 30);
  assert.deepEqual(end.get("w2").lists.hidden_not_drawn.map((h) => h.end), ["end"]);
  I4(end, "w2");
});

test("one own station between two runs open on one side each: nothing drawn", () => {
  const c = plan([U, feature("w2", [[2, 4], [98, 4]], { layer: "1" })], { w1: (s, p) => (Math.abs(p[0] - 50) < 1 ? null : UPPER(p[0])), w2: (s, p) => (Math.abs(p[0] - 50) < 1 ? OWN(50) : UPPER(p[0])) });
  I1(c);
  assert.equal(c.drawn("w2").length, 0);
  I4(c, "w2");
});

test("I5: a station measured on the ground closes a hidden run as an own station: the run is joined, not cut", () => {
  const c = plan([U, feature("w2", [[-40, 4], [160, 4]], { layer: "1" })], { w1: top, w2: (s, p) => (p[0] < 0 ? OWN(p[0]) : p[0] <= 100 ? UPPER(p[0]) + 0.1 : { ground: 12 }) });
  I1(c);
  const run = c.drawn("w2").filter((x) => x.p[0] >= 0 && x.p[0] <= 100);
  assert.equal(run.length, 51);
  assert.ok(run.every((x) => x.z < UPPER(x.p[0]) - DECK_THICKNESS_M));
  assert.ok(c.drawn("w2").filter((x) => x.p[0] >= 102).every((x) => near(x.z, 12, SMOOTH_M + 1e-6)));
});

test("a neighbouring deck meeting a way at the node a cut run reaches takes no height from it, and is no joint there", () => {
  // w3 (layer 1, its own 12 m) meets w2 at w2's start node (0, 4); w2's run from there to x 100 is cut.
  const c = plan([U, feature("w2", [[0, 4], [160, 4]], { layer: "1" }), feature("w3", [[-50, 40], [0, 4]], { layer: "1" })], { w1: top, w2: (s, p) => (p[0] <= 100 ? UPPER(p[0]) + 0.1 : OWN(p[0])), w3: () => 12 });
  I1(c);
  assert.ok(c.drawn("w3").length >= 30 && c.drawn("w3").every((x) => near(x.z, 12, SMOOTH_M + 1e-6)), "w3 at its own 12 m all along");
  assert.notEqual(c.get("w3").stations.at(-1).joint, true);
  assert.ok(c.drawn("w2").every((x) => x.p[0] > 101));
});

test("a road at the map's end of a cut run is not met from the drawn stretch's mid-air end: no road's end; its join names the cut", () => {
  const c = plan([U, feature("w2", [[0, 4], [160, 4]], { layer: "1" })], { w1: top, w2: (s, p) => (p[0] <= 100 ? UPPER(p[0]) + 0.1 : OWN(p[0])) }, { roadAt: new Map([["0,4", ["w30"]]]) });
  I1(c);
  const p = c.get("w2");
  assert.ok(c.drawn("w2").every((x) => x.kind !== "road_end"));
  // The road is not even tried there: the drawn end lists no road and no "not joined".
  const end = p.lists.ends.find((e) => Math.abs(e.s - 102) < 1e-6);
  assert.deepEqual([end.joins, end.not_joined], [[], undefined]);
  const start = p.lists.joins.find((j) => j.end === "start");
  assert.equal(start.roads, undefined);
  assert.equal(start.status, "hidden_cut");
  assert.deepEqual([start.hidden.end, start.hidden.to_m, start.hidden.under], ["start", 100, ["w1"]]);
});

test("exactly two own stations left are drawn", () => {
  const c = plan([U, feature("w2", [[0, 4], [104, 4]], { layer: "1" })], { w1: top, w2: (s, p) => (p[0] <= 100 ? UPPER(p[0]) + 0.1 : OWN(p[0])) });
  I1(c);
  assert.equal(c.drawn("w2").length, 2);
  assert.ok(c.drawn("w2").every((x) => near(x.z, OWN(x.p[0]), SMOOTH_M + 1e-6)));
});

test("an upper deck beside a cut lower deck's drawn end stays level there: the cut end is never an overlap's nearest point", () => {
  // w1 (layer 2) along y 0, falling 1.5 %. w2 (layer 1) comes in under it from x 70 (y -3, reading its top), bends out at x 46 and runs off diagonally back (its own surface 0.06 m over the top's level): its run under w1 is cut, its drawn start beside w1's edge.
  const UP = (x) => 20 - 0.015 * x;
  const U1 = feature("w1", [[0, 0], [100, 0]], { layer: "2" });
  // Its own surface at w1's height just past the bend is within its reach only with a grade a place allows its class on a deck (an override, as road-limits takes it): the case where a cut end can stand beside a deck at one height.
  const steep = { primary: { deck_grade: 10, reason: "a made-up place's override: any grade on a deck" } };
  const c = plan([U1, feature("w2", [[70, -3], [46, -3], [40, -6], [20, -16], [0, -17]], { layer: "1" })], { w1: (s, p) => UP(p[0]), w2: (s, p) => UP(p[0]) + (p[1] > -4.5 ? 0 : 0.06) }, { overrides: steep });
  assert.equal(c.get("w2").lists.joins.find((j) => j.end === "start").status, "hidden_cut");
  const lower = c.drawn("w2");
  // Its facing edge (right, toward w2) never stands over both its own top and w2's drawn height nearest that edge.
  for (const x of c.get("w1").stations.filter((y) => y.z != null && y.p[0] >= 30 && y.p[0] <= 56)) {
    const edge = x.z + (x.tilt?.[1] ?? 0);
    const e = [x.p[0], x.p[1] - 6];
    const partner = [...lower].sort((a, b) => Math.hypot(a.p[0] - e[0], a.p[1] - e[1]) - Math.hypot(b.p[0] - e[0], b.p[1] - e[1]))[0];
    assert.ok(edge <= Math.max(x.z, partner.z) + 1e-6, `w1 at x ${x.p[0]}: its edge at ${edge.toFixed(3)} over its top ${x.z.toFixed(3)} and w2's ${partner.z.toFixed(3)}`);
  }
  // Past the cut end, nothing of w2 beside it: level within 0.03 m.
  for (const x of c.get("w1").stations.filter((y) => y.z != null && y.p[0] >= 42 && y.p[0] <= 56)) assert.ok(Math.abs(x.tilt?.[1] ?? 0) <= 0.03, `w1 at x ${x.p[0]} tilted ${x.tilt?.[1]}`);
});
