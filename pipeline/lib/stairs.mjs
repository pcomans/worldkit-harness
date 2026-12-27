// Outdoor stairs (docs/STRUCTURES.md, Stairs): each flight the map draws
// (highway=steps) built as one solid, climbing the drawn ground between its
// two ends. The flight covers the ground; where a hillside beside it stands
// over its treads, the flight is dug in: the ground is opened along it and a
// low wall at each side holds the bank.
import { belowGround } from "./classify.mjs";
import { intersect } from "./booleans.mjs";
import { area, bounds, boundsOverlap, clipLine, distanceToLine, lineCrossings, pointInMultiPolygon, ribbonParts, signedRingArea } from "./geometry.mjs";
import { closedSolidFaults } from "./solid-checks.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";
import { round3 } from "./util.mjs";

// The subway entrances' flights use the same riser (plan-entrances.mjs).
export const RISER_M = 0.18;
// Steeper than this (a 0.2 m tread) is a cliff in the survey, not a flight.
const STEEPEST = 0.9;
// No steeper than this (a 0.26 m tread) from end to end, a flight up such a
// cliff climbs evenly, dug into it.
const EVENLY = 0.7;
// The survey's bank runs on past such a flight's ends: each is carried on over
// it, no farther than this, to where the ground is no steeper than a walk.
const ON_M = 2.5, WALK = 0.3;
// Ground this far under the way up is a crest crossed or a pit, not a landing.
const DIP_M = 1;
const TOO_FLAT = "the ground climbs less than two steps along it";
const TOO_HIGH = "the level it leads to stands";
// A flight up to something raised that is not drawn, no steeper than a ramp, only lies on the ground.
const RAMP = 1 / 12;
const LEAST_RISE_M = 0.3, SAMPLE_M = 0.25, FOOT_M = 0.4, OVER_M = 0.02;
// A flight with no width in the map gives way to a building or a mapped wall
// beside it, down to this. The room is measured in steps.
const NARROWEST_M = 0.9, ROOM_STEP_M = 0.05, BESIDE_WALL_M = 0.3;
// Less of an obstacle than this is a shared corner, not something in the way.
const SLIVER_M2 = 0.05;
// How much of the inside corner a turning flight's treads share.
const WINDER_M = 0.1;
// A row of the treads or the walls this close to a corner of the line is the corner's.
const HAIR_M = 0.002;
// Ground more than this over a tread digs the flight in. Its walls stand
// inside its width, a little over the bank; the ground runs to their middle.
const DUG_M = 0.15, WALL_M = 0.15, LIP_M = 0.05;
// How far a cut runs on into a flight it meets, and how far under the treads a wall passes there.
const MEET_M = 0.15, UNDER_M = 0.02, IN_DECK_M = 0.1;
// Finished ground this far over a tread, on this much of the flight, buries it.
const BURIED_M = 0.3, BURIED_M2 = 0.5;
// The room a walker needs over a tread.
const HEADROOM_M = 2;
const COLOURS = { wood: [139, 111, 78], brick: [150, 90, 74] };
const CONCRETE = [186, 181, 171];

// The slab of a flight that hangs between two raised levels, under its treads.
const SLAB_M = 0.35;

// Why a mapped flight is not an open one on the ground (or up to a raised level that is drawn), or null.
function notOutdoors(tags, raised) {
  const below = belowGround(tags);
  if (below) return below.why;
  if (tags.indoor != null && tags.indoor !== "no") return `indoor=${tags.indoor}`;
  if (!raised && tags.bridge != null && tags.bridge !== "no") return `bridge=${tags.bridge}`;
  if (tags.conveying != null && tags.conveying !== "no") return `an escalator (conveying=${tags.conveying})`;
  if (tags.layer != null && !(raised ? Number(tags.layer) >= 0 : Number(tags.layer) === 0)) return `layer=${tags.layer}`;
  // A list ("0;-1") or a range ("-2--1"): its minus signs after a number are dashes.
  if (/(?:^|[;,\s-])-\d/u.test(tags.level ?? "")) return `level=${tags.level}`;
  return null;
}

// The map takes a flight on to a road's centre line or a building's door.
// The line without what lies in an obstacle at either end, or, where that is
// more than half of it, the obstacle.
function trimmed(line, width, obstacles) {
  const parts = line.slice(1).map((b, k) => ({ a: line[k], b, length: Math.hypot(b[0] - line[k][0], b[1] - line[k][1]) })).filter((part) => part.length > 1e-3);
  const cut = (parts) => {
    let gone = 0, by = null;
    for (const [k, { a, b, length }] of parts.entries()) {
      const count = Math.ceil(length / SAMPLE_M), d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      for (let m = 0; m <= count; m += 1) {
        const s = (m / count) * length, p = [a[0] + d[0] * s, a[1] + d[1] * s];
        const across = [-0.5, 0, 0.5].map((side) => [p[0] - d[1] * side * width, p[1] + d[0] * side * width]);
        const hit = obstacles.find(({ shape }) => across.some((q) => pointInMultiPolygon(q, shape)));
        by = hit ?? by;
        if (!hit) return { by, gone: gone + s, rest: [{ a: p, b, length: length - s }, ...parts.slice(k + 1)].filter((part) => part.length > 1e-3) };
      }
      gone += length;
    }
    return { by, gone, rest: [] };
  };
  const turned = (list) => list.toReversed().map(({ a, b, length }) => ({ a: b, b: a, length }));
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const start = cut(parts), end = cut(turned(start.rest)), rest = turned(end.rest);
  if (!rest.length || start.gone + end.gone > total / 2) return { by: start.gone > end.gone ? start.by : end.by };
  return { line: [rest[0].a, ...rest.map((part) => part.b)] };
}

// The flight in the room beside the buildings and walls: its whole line, moved to the
// middle of what they leave of its width, and that width. The tightest spot
// decides, but for the ends that lie in a building. Null with too little room.
function roomBeside(line, width, beside) {
  const free = trimmed(line, 0, beside).line;
  if (!free) return null;
  const normalsOf = (points) => points.slice(1).map((b, k) => { const [x, y] = [b[0] - points[k][0], b[1] - points[k][1]], length = Math.hypot(x, y); return [-y / length, x / length]; });
  const across = normalsOf(free);
  const [right, left] = [-1, 1].map((side) => {
    let room = width / 2;
    across.forEach((n, k) => {
      const [a, b] = [free[k], free[k + 1]], count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SAMPLE_M);
      for (let m = 0; m <= count; m += 1) for (let d = ROOM_STEP_M; d <= room + 1e-9; d += ROOM_STEP_M) {
        const p = [0, 1].map((i) => a[i] + (m / count) * (b[i] - a[i]) + side * d * n[i]);
        if (beside.some(({ shape }) => pointInMultiPolygon(p, shape))) room = d - ROOM_STEP_M;
      }
    });
    return room;
  });
  if (left + right < NARROWEST_M - 1e-9) return null;
  const moved = (left - right) / 2, whole = line.filter((p, k) => k === 0 || Math.hypot(p[0] - line[k - 1][0], p[1] - line[k - 1][1]) > 1e-3), normals = normalsOf(whole);
  return { width: left + right, line: whole.map((p, k) => {
    const [n, m] = [normals[Math.max(0, k - 1)], normals[Math.min(k, normals.length - 1)]], scale = moved / Math.max(1 + n[0] * m[0] + n[1] * m[1], 0.5);
    return [p[0] + (n[0] + m[0]) * scale, p[1] + (n[1] + m[1]) * scale];
  }) };
}

/**
 * flights: [{ feature, width_m }]; height(x, y): the drawn ground, null
 * without any; obstacles: [{ what, shape (a multipolygon), building }] no flight is
 * built through; one with no width tag makes room for a building.
 * walls: the lines of the mapped walls on the ground, which such a flight
 * makes room for too where they run beside it. deckOver(p): the top of the
 * deck drawn over a point, or null: no side wall of a flight rises through it.
 * deckEnd(p): the top of a deck drawn over the ground through a mapped
 * node, or null: a flight that ends there climbs to it. raisedAt(p): the way the
 * map raises over the ground at a node, or null. roofAt(p): { key, top_m } of the
 * building on whose roof such a way runs at a node, or null: a flight that ends
 * there climbs to the roof, where it can.
 * Returns { stairs: [{ id, report, footprint, solid, walls, opening }], left:
 * [{ way, why }] } (opening: the ground cut out for a flight dug in):
 * every flight, or leg of one split at a sharp turn (report.leg), is in one of
 * the two.
 */
export function planStairs({ flights, height, inPlace, obstacles, walls = [], deckOver = () => null, deckEnd = () => null, raisedAt = () => null, roofAt = () => null }) {
  const stairs = [], left = [];
  const walled = walls.map((line) => ({ line, box: bounds([[line]]), shape: ribbonParts(line, BESIDE_WALL_M).flat() }));
  const boxed = obstacles.filter(({ shape }) => shape.length).map((o) => ({ ...o, box: bounds(o.shape) }));
  const grown = (line, by) => {
    const { min_x, min_y, max_x, max_y } = bounds([[line]]);
    return { min_x: min_x - by, min_y: min_y - by, max_x: max_x + by, max_y: max_y + by };
  };
  // The raised level at each end: a deck's top, or a roof's (feature.roofs), or null on the ground.
  const topsOf = (feature) => [feature.line[0], feature.line.at(-1)].map((p, k) => deckEnd(p) ?? feature.roofs?.[k]?.top_m ?? null);
  // Up to a level that is drawn, and no end at one that is not.
  const leadsUp = (feature) => topsOf(feature).some((top) => top != null) && topsOf(feature).every((top, k) => top != null || !raisedAt(feature.line.at(-k)));
  // The flight along a line, or why there is none.
  const along = (feature, line, width, even) => {
    const reach = grown(line, width);
    // The building whose roof it leads to is not in its way.
    const inWay = boxed.filter((o) => boundsOverlap(o.box, reach) && !feature.roofs?.some((roof) => roof && roof.key === o.key));
    const free = trimmed(line, width, inWay);
    // Cut short of its deck, it would end in the air.
    const short = free.line && topsOf(feature).some((top, k) => { const p = free.line.at(-k), q = feature.line.at(-k); return top != null && Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3 && deckOver(p) == null; });
    const stair = notOutdoors(feature.tags, leadsUp(feature)) ?? (short ? "something stands between it and the deck it leads to" : free.line ? flightOf({ ...feature, line: free.line }, width, height, inPlace, even, deckOver, topsOf(feature)) : `${free.by.what} is in its way`);
    if (typeof stair === "string") return stair;
    const box = bounds([stair.footprint]);
    const hit = inWay.find((o) => boundsOverlap(o.box, box) && stair.bays.some((ring) => area(intersect([[ring]], o.shape)) > SLIVER_M2));
    return hit ? `${hit.what} is in its way` : stair;
  };
  // The line carried on past its ends over the bank it climbs, up to another
  // flight or a wall there.
  const flown = flights.map(({ feature, width_m }) => ({ feature, box: grown(feature.line, width_m), line: feature.line, off: width_m / 2 }));
  const carriedOn = (feature, line, width) => {
    const reach = grown(line, ON_M + width), there = [...flown.filter((o) => o.feature !== feature), ...walled.map((w) => ({ ...w, off: BESIDE_WALL_M / 2 }))].filter((o) => boundsOverlap(o.box, reach));
    const onFrom = (p, from, sign) => {
      const length = Math.hypot(p[0] - from[0], p[1] - from[1]), d = [(p[0] - from[0]) / length, (p[1] - from[1]) / length];
      const at = (s) => [p[0] + d[0] * s, p[1] + d[1] * s], climbs = (s) => sign * (height(...at(s + SAMPLE_M)) - height(...at(s))) > WALK * SAMPLE_M;
      let s = 0;
      while (s < ON_M && inPlace(at(s + SAMPLE_M)) && climbs(s) && !there.some((o) => distanceToLine(at(s + SAMPLE_M), o.line) < o.off + width / 2)) s += SAMPLE_M;
      return s > 0 ? [at(s)] : [];
    };
    const [a, b] = [line[0], line.at(-1)], up = Math.sign(height(...b) - height(...a));
    return [...onFrom(a, line[1], -up), ...line, ...onFrom(b, line.at(-2), up)];
  };
  // A flight, or its legs, along a line: { built, short }, or why there is none.
  const standing = (feature, line, width, even) => {
    // One up to a deck meets no ground on its way.
    if (topsOf(feature).some((top) => top != null)) {
      const whole = along(feature, line, width, even);
      return typeof whole === "string" ? whole : { built: [whole], short: [] };
    }
    const { legs, short } = legsOf(line, width), built = legs.map((leg) => along(feature, leg, width, even));
    // Split only where every leg stands as a flight of its own.
    if (legs.length && legs.length + short.length > 1 && built.every((leg) => typeof leg !== "string")) return { built, short };
    let whole = along(feature, line, width, even);
    if (whole.report?.evenly) {
      const on = along(feature, carriedOn(feature, line, width), width, even), carried_on_m = round3((on.report?.length_m ?? 0) - whole.report.length_m);
      if (carried_on_m > 0) whole = { ...on, report: { ...on.report, carried_on_m } };
    }
    return typeof whole === "string" ? whole : { built: [whole], short: [] };
  };
  // A flight in the room there is for it.
  const placed = (feature, width_m, even) => {
    let stand = standing(feature, feature.line, width_m, even);
    if (feature.tags.width == null) {
      const near = grown(feature.line, width_m);
      // A wall across the flight is opened for it.
      const along = walled.filter((w) => boundsOverlap(w.box, near) && !lineCrossings(feature.line, w.line).length);
      const stoodOn = typeof stand !== "string" && along.some((w) => stand.built.flatMap((leg) => leg.bays).reduce((sum, ring) => sum + area(intersect([[ring]], w.shape)), 0) > SLIVER_M2);
      if (typeof stand === "string" || stoodOn) {
        const buildings = boxed.filter((o) => o.building && boundsOverlap(o.box, near));
        for (const beside of stoodOn ? [along] : [[...buildings, ...along], buildings]) {
          const room = beside.length ? roomBeside(feature.line, width_m, beside) : null;
          const narrower = room ? standing(feature, room.line, room.width, even) : stand;
          if (typeof narrower !== "string" || typeof stand === "string") stand = narrower;
          if (typeof stand !== "string") break;
        }
      }
    }
    return stand;
  };
  // The flight up to a building's roof: it meets the roof at the outside of its
  // wall, since buildings are solid. One down onto a roof runs on over it.
  const toRoofs = (feature, roofs) => {
    const ends = [feature.line[0], feature.line.at(-1)], tops = topsOf({ ...feature, roofs });
    let line = feature.line;
    for (const [k, roof] of roofs.entries()) {
      const building = roof && boxed.find((o) => o.key === roof.key);
      if (!building || (tops[1 - k] ?? height(...ends[1 - k])) >= roof.top_m) continue;
      line = clipLine(line, building.shape, { outside: true }).find((piece) => piece.at(k - 1).every((v, m) => v === ends[1 - k][m]));
      if (!line) return `it runs inside ${building.what}`;
    }
    return { ...feature, line, roofs };
  };
  for (const { feature, width_m } of flights) {
    const way = feature.source_key;
    // Up to a roof where it can; even treads only where it stands in no other way.
    const roofs = [feature.line[0], feature.line.at(-1)].map((p) => (deckEnd(p) == null ? roofAt(p) : null));
    const up = roofs.some(Boolean) ? toRoofs(feature, roofs) : null, onto = typeof up === "string" || !up ? up : placed(up, width_m, false);
    let stand = onto ?? "";
    if (typeof stand === "string") stand = placed(feature, width_m, false);
    if (typeof stand === "string") {
      const evenly = placed(feature, width_m, true);
      if (typeof evenly !== "string") stand = evenly;
    }
    if (typeof stand === "string") { left.push({ way, why: onto ?? stand }); continue; }
    const { built, short } = stand, sum = (of) => built.reduce((total, { report }) => total + report[of], 0);
    const [, head] = [feature.line[0], feature.line.at(-1)].sort((a, b) => height(...a) - height(...b)), raised = raisedAt(head);
    if (raised && topsOf(feature).every((top) => top == null) && sum("rise_m") < RAMP * sum("length_m")) { left.push({ way, why: `it leads up to ${raised}, which is not drawn over the ground there`, rise_m: round3(sum("rise_m")) }); continue; }
    stairs.push(...built.map((leg, k) => ({ id: k ? `${way}:${k + 1}` : way, ...leg, report: { ...leg.report, ...(built.length > 1 && { leg: k + 1 }) } })));
    left.push(...short.map((length) => ({ way, why: `a leg of ${round3(length)} m lies within half the flight's width, at a turn too sharp for its treads` })));
  }
  // Dug in once every flight is known: where two meet, the cuts join and no wall stands on the other's treads.
  const dug = stairs.map((stair) => stair.dig());
  // The legs of one flight are dug in together: they overlap at their corners.
  stairs.forEach(({ report }, k) => {
    if (!dug[k] && report.leg && stairs.some((other, m) => dug[m]?.cut && other.report.way === report.way)) dug[k] = stairs[k].dig(true);
  });
  const near = (k, pick) => stairs.flatMap((other, m) => {
    if (m === k || !dug[m]?.cut) return [];
    const [a, b] = [stairs[k], other].map((x) => bounds([x.footprint]));
    return a.min_x - MEET_M < b.max_x && b.min_x - MEET_M < a.max_x && a.min_y - MEET_M < b.max_y && b.min_y - MEET_M < a.max_y ? [pick(m)] : [];
  });
  const cuts = dug.map((d, k) => d?.cut?.(near(k, (m) => stairs[m].footprint)));
  const built = stairs.map(({ dig: _, ...stair }, k) => {
    if (!cuts[k]) return { ...stair, walls: [], report: { ...stair.report, ...(dug[k]?.why && { not_dug_in: dug[k].why }) } };
    return { ...stair, walls: cuts[k].walls(near(k, (m) => cuts[m].polygon)), opening: { id: `opening:stairs:${stair.id}`, polygon: cuts[k].polygon }, report: { ...stair.report, dug_in: true } };
  });
  return { stairs: built, left };
}

// How treads fan round the corner b of a line a-b-c: the way in (d) and out
// (e), the turn between them, and how far along each leg the fan reaches.
function turnAt(a, b, c, width) {
  const [la, lb] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1])];
  const [d, e] = [[(b[0] - a[0]) / la, (b[1] - a[1]) / la], [(c[0] - b[0]) / lb, (c[1] - b[1]) / lb]];
  const dot = d[0] * e[0] + d[1] * e[1], turn = d[0] * e[1] - d[1] * e[0];
  const reach = (width / 2) * (Math.abs(turn) / (1 + dot)) + WINDER_M;
  return { d, e, dot, turn, reach, fits: dot >= -0.5 && reach <= Math.min(la, lb) };
}

// A flight's line split where it turns by more than 60° with no room to fan:
// each of the legs is a flight, and they meet on the ground at the corner. A
// leg within half the flight's width is no flight: short has its length.
function legsOf(points, width) {
  const line = points.filter((p, k) => k === 0 || Math.hypot(p[0] - points[k - 1][0], p[1] - points[k - 1][1]) > 1e-3);
  const legs = [[line[0]]];
  for (let k = 1; k < line.length; k += 1) {
    legs.at(-1).push(line[k]);
    if (k === line.length - 1) break;
    const { dot, fits } = turnAt(line[k - 1], line[k], line[k + 1], width);
    if (dot < 0.5 && !fits) legs.push([line[k]]);
  }
  const lengthOf = (leg) => leg.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - leg[k][0], p[1] - leg[k][1]), 0);
  return { legs: legs.filter((leg) => lengthOf(leg) > width / 2), short: legs.map(lengthOf).filter((length) => length <= width / 2) };
}

// One flight, its line turned to run uphill, or why there is none.
function flightOf(feature, width, height, inPlace, even, deckOver, tops) {
  const toDeck = tops.some((top) => top != null), hung = tops.every((top) => top != null);
  const ends = [feature.line[0], feature.line.at(-1)].map((p, k) => (inPlace(p) ? tops[k] ?? height(...p) : null));
  if (ends.some((h) => !Number.isFinite(h))) return "an end lies outside the place or on no ground";
  const line = (ends[0] <= ends[1] ? feature.line : feature.line.toReversed()).filter((p, k, all) => k === 0 || Math.hypot(p[0] - all[k - 1][0], p[1] - all[k - 1][1]) > 1e-3);
  if (Math.abs(ends[1] - ends[0]) < LEAST_RISE_M) return TOO_FLAT;
  const S = [0];
  for (let k = 1; k < line.length; k += 1) S.push(S[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  const total = S.at(-1);
  // Where the line turns, the inside of the flight has no room for a tread
  // square to it: from `reach` before the corner to as far after it the treads
  // fan round the inside corner, WINDER_M of it on each side.
  const corners = line.slice(1, -1).flatMap((p, m) => {
    const { d, e, dot, turn, reach, fits } = turnAt(line[m], p, line[m + 2], width);
    if (!fits || Math.abs(turn) < 0.01) return [];
    const inner = Math.sign(turn), size = ((width / 2) * inner) / (1 + dot);
    return [{ s: S[m + 1], reach, inner, d, e, at: [p[0] - (d[1] + e[1]) * size, p[1] + (d[0] + e[0]) * size] }];
  });
  // The two sides at `s`, square to the line, mitred where it turns.
  const sidesAt = (s) => {
    let k = 1;
    while (k < S.length - 1 && s > S[k] + 1e-9) k += 1;
    const normal = (j) => [-(line[j][1] - line[j - 1][1]) / (S[j] - S[j - 1]), (line[j][0] - line[j - 1][0]) / (S[j] - S[j - 1])];
    const t = (s - S[k - 1]) / (S[k] - S[k - 1]);
    const p = [0, 1].map((i) => line[k - 1][i] + t * (line[k][i] - line[k - 1][i]));
    let n = normal(k);
    if (Math.abs(s - S[k]) < 1e-6 && k + 1 < S.length) {
      const m = normal(k + 1), dot = n[0] * m[0] + n[1] * m[1];
      n = [0, 1].map((i) => (n[i] + m[i]) / Math.max(1 + dot, 0.5));
    }
    return [-1, 1].map((sign) => {
      const corner = corners.find((c) => c.inner === sign && Math.abs(s - c.s) < c.reach);
      if (!corner) return [p[0] + (sign * n[0] * width) / 2, p[1] + (sign * n[1] * width) / 2];
      const past = ((s - corner.s) / corner.reach) * WINDER_M, along = past < 0 ? corner.d : corner.e;
      return [corner.at[0] + along[0] * past, corner.at[1] + along[1] * past];
    });
  };
  // The ground along the flight at each sample, up to a riser higher where a
  // side of it is, never falling on the way up, and no steeper than a flight
  // can be.
  const count = Math.max(2, Math.ceil(total / SAMPLE_M));
  const samples = [];
  for (let k = 0; k <= count; k += 1) {
    const s = (k / count) * total, [a, b] = sidesAt(s);
    const across = [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b].map((p) => height(...p));
    if (across.some((h) => !Number.isFinite(h))) return "part of it lies on no ground";
    samples.push({ s, high: Math.min(Math.max(...across), across[1] + RISER_M), low: Math.min(...across) });
  }
  for (let k = 1; k <= count; k += 1) {
    if (!toDeck && samples[k - 1].high - samples[k].high > DIP_M) return `the ground falls more than ${DIP_M} m again on its way up`;
    samples[k].high = Math.max(samples[k].high, samples[k - 1].high);
  }
  for (let k = count - 1; k >= 0; k -= 1) samples[k].high = Math.max(samples[k].high, samples[k + 1].high - (STEEPEST * total) / count);
  const base = Math.min(...ends), evenly = toDeck || samples[0].high - base > 2 * RISER_M + 0.1;
  // Even treads end on the ground at the head, whatever stands higher on the way.
  const rise = (evenly ? Math.max(...ends) : samples[count].high) - base;
  if (evenly && ((!even && !toDeck) || rise > EVENLY * total)) return `${toDeck ? TOO_HIGH : "the ground climbs"} ${round3(rise)} m${toDeck ? " over its foot" : ""}, too steep for stairs over its ${round3(total)} m`;
  if (evenly) for (const sample of samples) sample.high = base + (rise * sample.s) / total;
  const steps = Math.max(1, Math.round(rise / RISER_M)), riser = rise / steps;
  // Each tread starts where the ground reaches the tread below it.
  const treads = [];
  let from = 0;
  for (let k = 1; k <= steps; k += 1) {
    const next = k === steps ? count : samples.findIndex((x) => x.high > base + k * riser - 1e-9);
    const start = k === steps ? total : Math.max(from, samples[Math.max(next, 0)].s);
    const s = S.find((corner) => Math.abs(corner - start) < HAIR_M) ?? start;
    if (s > from + 1e-6) treads.push({ from, to: s, h: base + k * riser });
    from = s;
  }
  // A tread over a corner of the line is cut there, so its sides turn.
  const cuts = treads.flatMap((t) => {
    const inner = S.filter((s) => s > t.from + 1e-3 && s < t.to - 1e-3);
    return [t.from, ...inner].map((a, k) => ({ from: a, to: [...inner, t.to][k], h: t.h }));
  });
  const lowAt = (s) => hung ? Math.min(...cuts.filter((c) => c.from <= s + 1e-6 && c.to >= s - 1e-6).map((c) => c.h)) - SLAB_M : Math.min(...samples.filter((x) => Math.abs(x.s - s) <= 2 * SAMPLE_M).map((x) => x.low), base) - FOOT_M;
  const rows = [...cuts.map((c) => c.from), total].map((s) => ({ sides: sidesAt(s), foot: lowAt(s) }));
  const positions = [], triangles = [];
  const vertex = ([x, y], h) => positions.push([x, h + OVER_M, -y].map((v) => Math.round(v * 10000) / 10000)) - 1;
  // Per row and side: foot, the tread below's height, the tread above's.
  const ids = rows.map(({ sides, foot }, k) => sides.map((p) => {
    const below = k > 0 ? cuts[k - 1].h : null, above = k < cuts.length ? cuts[k].h : null;
    const f = vertex(p, foot), lower = below == null ? f : vertex(p, below);
    return { foot: f, lower, upper: above == null || above === below ? lower : vertex(p, above) };
  }));
  const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) triangles.push([a, b, c]); };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  // Side 0 lies right of the way up, side 1 left. A riser faces downhill.
  const riserAt = ([r, l], a, b) => quad(r[a], r[b], l[b], l[a]);
  riserAt(ids[0], "foot", "upper");
  for (let k = 0; k < cuts.length; k += 1) {
    const [r0, l0] = ids[k], [r1, l1] = ids[k + 1];
    quad(r0.upper, r1.lower, l1.lower, l0.upper);
    quad(l0.foot, l1.foot, r1.foot, r0.foot);
    for (const [a, b, flip] of [[r0, r1, false], [l0, l1, true]]) {
      const out = [b.foot, b.lower, a.upper, ...(a.lower !== a.foot && a.lower !== a.upper ? [a.lower] : []), a.foot];
      for (let m = 1; m + 1 < out.length; m += 1) flip ? tri(out[0], out[m + 1], out[m]) : tri(out[0], out[m], out[m + 1]);
    }
    if (k + 1 < cuts.length) riserAt(ids[k + 1], "lower", "upper");
  }
  const [r, l] = ids.at(-1);
  quad(r.foot, l.foot, l.lower, r.lower);
  const bays = rows.slice(1).map((row, k) => [rows[k].sides[0], row.sides[0], row.sides[1], rows[k].sides[1]]);
  // Two bends inside each other's reach can fold a tread over the next.
  const folded = () => bays.some((a, k) => bays.slice(k + 2).some((b) => area(intersect([[a]], [[b]])) > SLIVER_M2));
  if (bays.some((ring) => signedRingArea(ring) <= 0) || (toDeck && folded()) || closedSolidFaults({ positions, triangles }).length) return "its bends lie too close together for its width";
  const longest = Math.max(...treads.map((t) => t.to - t.from));
  return {
    bays,
    heights: cuts.map((c) => c.h),
    dig: (anyway) => dugIn({ anyway, treads, corners: S, total, width, sidesAt, lowAt, height, deckOver }),
    footprint: [[...rows.map((row) => row.sides[0]), ...rows.map((row) => row.sides[1]).toReversed()]],
    report: { way: feature.source_key, steps, riser_m: round3(riser), rise_m: round3(rise), length_m: round3(total), width_m: round3(width), longest_tread_m: round3(longest), ...(evenly ? { evenly } : {}), ...(hung ? { hung: true } : {}), ...(toDeck ? { to_deck: true } : {}), invented: "its treads: the map gives the flight's line, the ground its height" },
    solid: { positions, groups: [{ colour: COLOURS[feature.tags.surface] ?? CONCRETE, triangles }] },
  };
}

/** Spots all over the flights' treads: { index (a BoxIndex of them, plan), spots: [{ way, at, tread (its height), area, over: 0 }] }. */
function treadSpots(stairs) {
  const index = new BoxIndex(), spots = [];
  const step = SAMPLE_M / 2;
  for (const { report: { way }, bays, heights } of stairs) bays.forEach(([r0, r1, l1, l0], k) => {
    const long = Math.max(Math.hypot(r1[0] - r0[0], r1[1] - r0[1]), Math.hypot(l1[0] - l0[0], l1[1] - l0[1])), wide = Math.hypot(l0[0] - r0[0], l0[1] - r0[1]);
    const [n, m] = [Math.ceil(long / step), Math.ceil(wide / step)];
    for (let i = 0; i < n; i += 1) for (let j = 0; j < m; j += 1) {
      const [t, u] = [(i + 0.5) / n, (j + 0.5) / m];
      // Earth against a side or an end, or in a wall there, is not on the treads.
      if (Math.min(u, 1 - u) * wide < WALL_M || (k === 0 && t * long < WALL_M) || (k === bays.length - 1 && (1 - t) * long < WALL_M)) continue;
      const at = [0, 1].map((c) => (1 - u) * (r0[c] + t * (r1[c] - r0[c])) + u * (l0[c] + t * (l1[c] - l0[c])));
      const spot = { way, at, tread: heights[k], over: 0, area: area([[bays[k]]]) / (n * m) };
      spots.push(spot);
      index.add([at[0], at[1], at[0], at[1]], spot);
    }
  });
  return { index, spots };
}

/** Where some spots' trouble (over, metres) is, by flight: [{ way, at (the worst), over_m, area_m2 }], without the specks. */
function byFlight(spots) {
  return [...Map.groupBy(spots, (s) => s.way)].map(([way, on]) => {
    const most = on.reduce((p, q) => (q.over > p.over ? q : p));
    return { way, at: most.at, over_m: round3(most.over), area_m2: round3(on.reduce((sum, s) => sum + s.area, 0)) };
  }).filter((f) => f.area_m2 >= BURIED_M2);
}

/** The height of a triangle ([[x, y, height] x 3]) over a plan point, and whether it faces up; null beside it or where it stands upright. */
function heightOver([a, b, c], [x, y]) {
  const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(d) < 1e-12) return null;
  const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
  return u >= 0 && v >= 0 && u + v <= 1 ? { z: u * a[2] + v * b[2] + (1 - u - v) * c[2], up: d > 0 } : null;
}

/**
 * The flights with ground left on their treads, read off the finished ground
 * (triangles, an array or a TriangleStore: { corners: [[x, y, height] × 3] }), the walls' reshaping of it
 * included: [{ way, at, over_m (the most over a tread), area_m2 }].
 */
export function groundOnStairs(stairs, triangles) {
  const { index, spots } = treadSpots(stairs);
  for (let k = 0; k < triangles.length; k += 1) {
    const { corners } = triangles.at(k);
    for (const spot of index.near(boxOf(corners))) spot.over = Math.max(spot.over, (heightOver(corners, spot.at)?.z ?? -Infinity) - spot.tread);
  }
  return byFlight(spots.filter((s) => s.over > BURIED_M));
}

/**
 * The flights a walker cannot use for what else is drawn there: a solid that
 * stands on the treads, or hangs over them lower than HEADROOM_M. Read off
 * what a build collides with, without its ground (drive-routes.mjs
 * readBuildCollision): [{ way, at, over_m (the most of the headroom taken), area_m2 }].
 * More faces looking up than down over a tread: it lies inside a solid, whose
 * underside is below it. The flights' own treads lie under all this.
 */
export function solidsOnStairs(stairs, { faces, solids }) {
  const { index, spots } = treadSpots(stairs), hits = new Map();
  // Where flights meet, the higher tread is the one walked on.
  for (const { bays, heights } of stairs) bays.forEach((bay, k) => {
    for (const spot of index.near(boxOf(bay))) if (heights[k] > spot.tread && pointInMultiPolygon(spot.at, [[bay]])) spot.tread = heights[k];
  });
  for (const face of faces) for (const spot of index.near(boxOf(face))) {
    const hit = heightOver(face, spot.at);
    // By height and side: on an edge two triangles share, one hit.
    if (hit && hit.z > spot.tread + BURIED_M) hits.set(spot, (hits.get(spot) ?? new Map()).set(`${hit.z.toFixed(3)} ${hit.up}`, hit));
  }
  for (const [spot, over] of hits) {
    const all = [...over.values()], inside = all.filter((h) => h.up).length * 2 > all.length;
    spot.over = inside ? HEADROOM_M : HEADROOM_M - (Math.min(...all.map((h) => h.z)) - spot.tread);
  }
  for (const { rings, base_m, top_m } of solids) for (const spot of index.near(boxOf(rings[0]))) {
    if (top_m > spot.tread + BURIED_M && pointInMultiPolygon(spot.at, [rings])) spot.over = Math.max(spot.over, HEADROOM_M - Math.max(0, base_m - spot.tread));
  }
  return byFlight(spots.filter((s) => s.over > 0));
}

// The ground cut out along a flight that a hillside stands over, and the walls
// round the cut: null where the flight lies clear of the ground (unless dug in anyway), { why } where
// its walls cannot be laid, or { cut(footprints of the dug flights near) ->
// { polygon, walls(their cuts) } }.
function dugIn({ anyway, treads, corners, total, width, sidesAt, lowAt, height, deckOver }) {
  const between = ([a, b], t) => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  const count = Math.ceil(total / SAMPLE_M);
  const treadAt = (s) => Math.max(...treads.filter((t) => s >= t.from - 1e-6 && s <= t.to + 1e-6).map((t) => t.h));
  const wall = WALL_M / width, across = [0, wall / 2, wall, 0.25, 0.5, 0.75, 1 - wall, 1 - wall / 2, 1];
  const rowAt = (s, sides = sidesAt(s)) => ({ s, sides, tread: treadAt(Math.min(Math.max(s, 0), total)), foot: lowAt(s), ground: across.map((t) => height(...between(sides, t))) });
  const inOrder = (at) => at.sort((a, b) => a - b).filter((s, k, all) => k === 0 || s - all[k - 1] > 1e-3);
  const at = inOrder([...corners, ...Array.from({ length: count + 1 }, (_, k) => (k / count) * total).filter((s) => !corners.some((corner) => Math.abs(corner - s) < HAIR_M))]), rows = at.map((s) => rowAt(s));
  if (!anyway && !rows.some((row) => Math.max(...row.ground) - row.tread > DUG_M)) return null;
  // Folded between two rows: neither diagonal cuts the strip there in two.
  const upright = (...rings) => rings.every((ring) => signedRingArea(ring) > 0);
  if (rows.slice(1).some(({ sides: [r1, l1] }, k) => {
    const [r0, l0] = rows[k].sides;
    return !upright([r0, r1, l1], [r0, l1, l0]) && !upright([r0, r1, l0], [r1, l1, l0]);
  })) return { why: "its bends lie too close together for walls" };
  return { cut(footprints) {
    // An end where another flight goes on is cut on into it.
    const on = (s) => footprints.some((footprint) => [0.25, 0.5, 0.75].some((t) => pointInMultiPolygon(between(sidesAt(s), t), [footprint])));
    const [first, last] = [on(-WALL_M / 2) ? -MEET_M : WALL_M / 2, on(total + WALL_M / 2) ? total + MEET_M : total - WALL_M / 2];
    const line = [first, ...at.filter((s) => s > first + 1e-3 && s < last - 1e-3), last].map(sidesAt);
    const polygon = [[...line.map((sides) => between(sides, wall / 2)), ...line.map((sides) => between(sides, 1 - wall / 2)).toReversed()]];
    const walls = (cuts) => {
      // On its outline the ground still stands: two flights in line share one.
      const inCut = (p) => cuts.some((cut) => pointInMultiPolygon(p, [cut]) && distanceToLine(p, [...cut[0], cut[0][0]]) > 1e-4);
      // Where the segment p-q crosses another flight's cut, as shares of it.
      const crossings = (p, q) => cuts.flatMap(([ring]) => ring.flatMap((a, k) => {
        const b = ring[(k + 1) % ring.length], [dx, dy, ex, ey] = [q[0] - p[0], q[1] - p[1], b[0] - a[0], b[1] - a[1]], d = dx * ey - dy * ex;
        if (Math.abs(d) < 1e-12) return [];
        const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / d, u = ((a[0] - p[0]) * dy - (a[1] - p[1]) * dx) / d;
        return t > 0 && t < 1 && u >= 0 && u <= 1 ? [t] : [];
      }));
      // The list with a station close on each side of every crossing, so the wall steps down there.
      const stations = (list, pointAt) => inOrder([...list, ...list.slice(1).flatMap((s, k) => crossings(pointAt(list[k]), pointAt(s)).flatMap((t) => [-0.002, 0.002].map((d) => list[k] + t * (s - list[k]) + d)))]);
      const [from, to] = [first - WALL_M / 2, last + WALL_M / 2];
      const along = [from, ...at.filter((s) => s > from + 1e-3 && s < to - 1e-3), to];
      // A wall's top kept inside the slab of a deck over the treads.
      const underDeck = (points, tread, top) => Math.min(top, ...points.map(deckOver).filter((z) => z != null && z - IN_DECK_M > tread).map((z) => z - IN_DECK_M));
      // A side wall's top over the bank beside it and the treads it runs along; under the treads in another flight's cut.
      const beside = (picks, t0, t1) => {
        // Straight between two rows, as the cut's edge is: beside a corner the sides run out to its mitre.
        const sidesOn = (s) => {
          const k = Math.max(1, along.findIndex((x) => x >= s)), t = (s - along[k - 1]) / (along[k] - along[k - 1]), [p, q] = [along[k - 1], along[k]].map(sidesAt);
          return [0, 1].map((side) => between([p[side], q[side]], t));
        };
        const mid = (s) => between(sidesOn(s), (t0 + t1) / 2), list = stations(along, mid).map((s) => rowAt(s, sidesOn(s)));
        return prism(list.map((row, k) => {
          const [a, b] = [between(row.sides, t0), between(row.sides, t1)];
          // With the rows beside it: a deck's edge may lie between two.
          const over = list.slice(Math.max(0, k - 1), k + 2).flatMap((x) => [t0, (t0 + t1) / 2, t1].map((t) => between(x.sides, t)));
          return { a, b, foot: row.foot, top: inCut(mid(row.s)) ? row.tread - UNDER_M
            : underDeck(over, row.tread, Math.max(...list.slice(Math.max(0, k - 1), k + 2).flatMap((r) => [r.tread, ...picks.map((i) => r.ground[i])])) + LIP_M) };
        }));
      };
      // At its two ends a sill under the ground's cut edge, level with the ground, reaching back to the flight's end.
      const sill = (s, end) => {
        const [near, middle, far] = [Math.min(s - WALL_M / 2, end), s, Math.max(s + WALL_M / 2, end)].map((x) => rowAt(x)), n = Math.max(4, Math.ceil(width / SAMPLE_M));
        const list = stations(Array.from({ length: n + 1 }, (_, k) => wall / 2 + (k / n) * (1 - wall)), (t) => between(middle.sides, t));
        return prism(list.map((t) => {
          const [a, b] = [between(near.sides, t), between(far.sides, t)];
          const foot = Math.min(near.foot, far.foot);
          return { a, b, foot, top: inCut(between(middle.sides, t)) ? middle.tread - UNDER_M : underDeck([a, b], middle.tread, Math.max(height(...a), height(...b))) };
        }));
      };
      return [beside([0, 1, 2], 0, wall), beside([6, 7, 8], 1 - wall, 1), sill(first, 0), sill(last, total)];
    };
    return { polygon, walls };
  } };
}

// A closed solid through a run of upright sections: { a, b (plan), foot, top }.
function prism(sections) {
  const positions = sections.flatMap(({ a, b, foot, top }) => [[a, foot], [a, top], [b, top], [b, foot]].map(([[x, y], h]) => [x, h + OVER_M, -y].map((v) => Math.round(v * 10000) / 10000)));
  const triangles = [[0, 1, 2], [0, 2, 3]];
  for (let k = 0; k + 1 < sections.length; k += 1) for (let m = 0; m < 4; m += 1) {
    const [p, q] = [4 * k + m, 4 * k + (m + 1) % 4];
    triangles.push([p, p + 4, q + 4], [p, q + 4, q]);
  }
  const last = 4 * (sections.length - 1);
  triangles.push([last, last + 2, last + 1], [last, last + 3, last + 2]);
  const volume = triangles.reduce((sum, t) => {
    const [a, b, c] = t.map((i) => positions[i].map((v, m) => v - positions[0][m]));
    return sum + a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }, 0);
  return { positions, groups: [{ colour: CONCRETE, triangles: volume > 0 ? triangles : triangles.map(([a, b, c]) => [a, c, b]) }] };
}

// A flight that climbs less than this for each step the map counts is not the mapped one: about half the lowest riser people build.
const LOWEST_RISER_M = 0.06;

/**
 * The flights whose ground climbs far too little for the number of steps the
 * map gives them (`step_count`), built or left out as too flat or too steep
 * for the level they lead to: one of their ends is not on the ground the
 * survey shows, or that level is wrong. Mapped flights joined end to
 * end with the same count share it, so it is read against what they climb
 * together, and not at all where one of them was left out for another
 * reason. flights: the mapped ones; stairs, left: planStairs'.
 */
export function stairsTooLow(flights, stairs, left) {
  // One too flat to build climbs this at most.
  const climbs = new Map(left.filter((l) => l.why === TOO_FLAT || l.why.startsWith(TOO_HIGH) || l.rise_m != null).map((l) => [l.way, l.rise_m ?? LEAST_RISE_M]));
  for (const { report } of stairs) climbs.set(report.way, (climbs.get(report.way) ?? 0) + report.rise_m);
  const counted = flights.filter((f) => /^[1-9]\d*$/u.test(f.tags.step_count ?? "")), seen = new Set(), low = [];
  const ends = (f) => [f.line[0], f.line.at(-1)];
  const joined = (f, g) => f.tags.step_count === g.tags.step_count && ends(f).some((a) => ends(g).some((b) => a[0] === b[0] && a[1] === b[1]));
  for (const first of counted) {
    if (seen.has(first)) continue;
    const run = [first];
    seen.add(first);
    for (const f of run) for (const g of counted) if (!seen.has(g) && joined(f, g)) { seen.add(g); run.push(g); }
    if (!run.every((f) => climbs.has(f.source_key))) continue;
    const steps = Number(first.tags.step_count), rise_m = round3(run.reduce((sum, f) => sum + climbs.get(f.source_key), 0));
    if (rise_m < steps * LOWEST_RISER_M) low.push({ ways: run.map((f) => f.source_key), at: first.line[0], steps, rise_m, short_m: round3(steps * RISER_M - rise_m) });
  }
  return low;
}
