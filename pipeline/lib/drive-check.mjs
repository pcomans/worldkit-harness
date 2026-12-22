// The drive check (docs/DRIVE-CHECK.md): can you drive it? It judges what
// the build DREW, read back from the world tree's T0 tiles (drive-routes.mjs readBuildSurfaces): the
// decks' slabs and the ground with its road ribbons, the surfaces the game
// collides with. It takes from the map only the routes to follow (a
// way's line and class) and never the deck planner's numbers or lists.
// Along each route a traveller follows the drawn surface every SAMPLE_M:
// on a deck way's stretch its deck's top, on a road's the ground. Measured
// against the road class's limits (road-limits.mjs):
//  1 grade        steepest drawn grade over a measuring chord
//  2 smoothness   change of grade per metre between two chords
//  3 steps        the surface jumping more than STEP_M (beyond its grade)
//                 between two samples, a hole (no deck to stand on), or
//                 the slab's middle jumping sideways (SIDE_STEP_M)
//  4 dangling     a route ending on a deck with nothing drivable beyond
//  5 plan         the drawn deck's centre line turning faster than the
//                 class's minimum radius allows, or its width off the class's
//  6 ground       the drawn ground over a deck's top
//  7 clearance    under a deck, where a mapped road crosses beneath, its
//                 drawn surface to the slab's underside; and anywhere
//                 another deck's slab lies under it, that slab's top
//  8 comfort      the peak vertical acceleration at the class's design
//                 speed (v² × change of grade), reported
//  9 through      another deck's slab within this one's thickness (two
//                 slabs through each other), away from a joint
// 10 crossfall    the slab's top tilted across more than the class allows
// Grade on a road on the ground is the survey's (steep streets exist): past
// the limit there it is a flag naming the survey's grade, a fault only
// where the drawn road is steeper than the survey. On a deck it is a fault.

import { COMFORT_ACCEL, DANGLING_M, STEP_M, THROUGH_GROUND_M, WIDTH_TOLERANCE, limitsFor } from "./road-limits.mjs";

export const SAMPLE_M = 0.25;
export const SIDE_SAMPLE_M = 0.5; // the slab read across the line this often
export const SIDE_STEP_M = 0.3; // PROVISIONAL: its middle may move this much sideways within SIDE_SAMPLE_M
export const SIDE_SPAN_M = 3; // compared across at most this much road where the slab cannot be read in between
export const OVERLAP_M = 0.05; // two slab tops this close are one surface (a fork's start, a tile's seam), not through each other
const LOOK_AHEAD = 80; // 20 m
export const SEAM_M = 0.005;
// A deck stops up to a station short of the place's edge (it is drawn from
// stations in the place): no hole within this of a route's cut at the edge.
export const EDGE_M = 2.5; // a gap this narrow between drawn triangles is rounding, not a hole
export const EDGE_IN_M = 0.25; // a slab's end read across this far inside its edges
export const PLAN_SAMPLE_M = 1;
export const PLAN_CHORD_M = 5; // PROVISIONAL: the plan's turn is measured between two 5 m chords
export const EDGE_FIND_M = 0.002; // a slab's edge across the line is found to this, for the plan's centre and width
export const APPROACH_M = 40; // a route's road beyond each end of a bridge (past a deck drawn on along it)
// How far a route reads on along the roads beyond a bridge at most, so it
// reaches APPROACH_M past a deck drawn on along them (decks.mjs carries a
// deck end on along its road up to 100 m); judged only to APPROACH_M past
// where it is last on a deck.
export const ROUTE_REACH_M = 150;
const CELL = 4;

// --- The drawn surfaces ------------------------------------------------------

/**
 * An index of drawn triangles for height queries. triangles: [{ kind:
 * "deck" | "ground", key (a ground triangle's palette key), solid (a
 * deck's: which slab it belongs to), points: three world [x, y, z] }].
 * Deck triangles facing down are the slabs' undersides.
 */
export function surfaceIndex(triangles) {
  const cells = new Map();
  const list = [];
  for (const t of triangles) {
    const [a, b, c] = t.points;
    const n = cross(sub(b, a), sub(c, a));
    const len = Math.hypot(...n);
    if (len < 1e-12) continue;
    const ny = n[1] / len;
    if (Math.abs(ny) < 0.05) continue; // a wall face: nothing to stand on
    const k = list.length;
    // In plan: east = x, north = -z.
    list.push({ kind: t.kind, tile: t.tile, key: t.key ?? null, solid: t.solid ?? null, up: ny > 0, p: t.points.map((q) => [q[0], -q[2], q[1]]) });
    const xs = t.points.map((q) => q[0]), ns = t.points.map((q) => -q[2]);
    for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i += 1) for (let j = Math.floor(Math.min(...ns) / CELL); j <= Math.floor(Math.max(...ns) / CELL); j += 1) {
      const key = `${i},${j}`;
      let a2 = cells.get(key);
      if (!a2) cells.set(key, (a2 = []));
      a2.push(k);
    }
  }
  // Every surface over plan point p: [{ z, kind, key, up }]. exact: no
  // seam allowance (heightOn), for where an edge itself is read.
  const at = (p, exact = false) => {
    const out = [];
    for (const k of cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []) {
      const t = list[k];
      const z = heightOn(t.p, p, exact);
      if (z != null) out.push({ z, kind: t.kind, tile: t.tile, key: t.key, solid: t.solid, up: t.up, p: t.p });
    }
    return out;
  };
  // The slabs' tops: [{ solid, p: three plan [east, north, height] }].
  const tops = () => list.filter((t) => t.kind === "deck" && t.up);
  return { at, tops, size: list.length };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function heightOn([a, b, c], p, exact = false) {
  const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(d) < 1e-12) return null;
  const u = ((p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1])) / d;
  const v = ((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) / d;
  // A seam's rounding (the tiles hold millimetres) is not a hole: a few
  // millimetres past a triangle's edge still stand on it.
  // (An allowance in the triangle's own coordinates: on a long thin
  // triangle it reaches centimetres past its far corner, so an edge is
  // read exactly.)
  const e = exact ? 1e-9 : SEAM_M / Math.sqrt(Math.abs(d) / 2);
  if (u < -e || v < -e || u + v > 1 + e) return null;
  return a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
}
// --- See-through ------------------------------------------------------------------

export const SEE_THROUGH_SAMPLE_M = 0.5;
/**
 * The ground drawn over a slab's top, anywhere across it: the ground's
 * underside is not drawn (back faces culled), so standing on that top the
 * world beyond shows through the hill. Criterion 6 reads the ground over a
 * deck's top along a route's line; this reads every slab top in the index
 * on a world grid SEE_THROUGH_SAMPLE_M apart: a point where the ground
 * stands more than THROUGH_GROUND_M over the top and nothing drawn facing
 * down (a slab's underside: a roof) lies between. Returns the spots, each
 * one slab's points joined across the grid: [{ solid, at (the plan point
 * where the ground stands highest over it), top_m (the top there), over_m,
 * area_m2 (its points × the grid's square) }].
 */
export function groundOverSlabs(index, { step = SEE_THROUGH_SAMPLE_M } = {}) {
  const points = new Map();
  for (const t of index.tops()) {
    const xs = t.p.map((q) => q[0]), ns = t.p.map((q) => q[1]);
    for (let i = Math.ceil(Math.min(...xs) / step); i * step <= Math.max(...xs); i += 1) for (let j = Math.ceil(Math.min(...ns) / step); j * step <= Math.max(...ns); j += 1) {
      const p = [i * step, j * step];
      const z = heightOn(t.p, p, true);
      if (z == null) continue;
      const key = `${t.solid}|${i},${j}`;
      if (points.has(key)) continue;
      const over = index.at(p);
      const g = over.filter((q) => q.kind === "ground").reduce((m, q) => Math.max(m, q.z), -Infinity);
      if (!(round3(g - z) > THROUGH_GROUND_M)) continue;
      if (over.some((q) => q.kind === "deck" && !q.up && q.z > z + 1e-3 && q.z < g)) continue;
      points.set(key, { solid: t.solid, i, j, p, z, over: g - z });
    }
  }
  // Joined across the grid (a point's eight neighbours on the same slab).
  const spots = [];
  const seen = new Set();
  for (const [key, first] of points) {
    if (seen.has(key)) continue;
    seen.add(key);
    const spot = [first];
    for (let k = 0; k < spot.length; k += 1) {
      const { solid, i, j } = spot[k];
      for (let di = -1; di <= 1; di += 1) for (let dj = -1; dj <= 1; dj += 1) {
        const nk = `${solid}|${i + di},${j + dj}`;
        if (!seen.has(nk) && points.has(nk)) { seen.add(nk); spot.push(points.get(nk)); }
      }
    }
    const top = spot.reduce((a, b) => (b.over > a.over ? b : a));
    spots.push({ solid: first.solid, at: [round2(top.p[0]), round2(top.p[1])], top_m: round2(top.z), over_m: round2(top.over), area_m2: round2(spot.length * step * step) });
  }
  return spots;
}

const groundAt = (index, p) => { const g = index.at(p).filter((s) => s.kind === "ground"); return g.length ? Math.max(...g.map((s) => s.z)) : null; };
const deckTops = (index, p) => index.at(p).filter((s) => s.kind === "deck" && s.up);

/**
 * The clearance over a drawn surface at plan point p, height z: the room to
 * the lowest thing drawn over it there, a deck's slab (its underside) or a
 * building's box (its base: an opening's ceiling, a raised building, from
 * index.buildingsAt where the index has the build's boxes), or 0 where a
 * slab or a box stands through z (its top more than STEP_M over it, its
 * bottom under it: the solid a road runs into). The one reading of what is
 * over a road: the bridges' clearance (criterion 7) and the passages'
 * headroom and portals use it. Returns { room_m, kind ("deck" | "box"),
 * solid (a deck's), through } or null (nothing drawn over it).
 */
export function clearanceOver(index, p, z) {
  let best = null;
  const take = (room, kind, extra) => { if (!best || room < best.room_m) best = { room_m: room, kind, ...extra }; };
  const slabs = new Map();
  for (const q of index.at(p)) if (q.kind === "deck") {
    if (!slabs.has(q.solid)) slabs.set(q.solid, { tops: [], bottoms: [] });
    slabs.get(q.solid)[q.up ? "tops" : "bottoms"].push(q.z);
  }
  for (const [solid, { tops, bottoms }] of slabs) {
    const over = bottoms.filter((b) => b >= z - 1e-6);
    if (over.length) take(Math.min(...over) - z, "deck", { solid, through: false });
    else if (bottoms.length && tops.some((t) => t > z + STEP_M)) take(0, "deck", { solid, through: true });
  }
  for (const b of index.buildingsAt?.(p) ?? []) {
    if (b.base_m >= z) take(b.base_m - z, "box", { through: false });
    else if (b.top_m > z + STEP_M) take(0, "box", { through: true });
  }
  return best;
}

// --- Lines --------------------------------------------------------------------

export const lineLength = (line) => line.slice(1).reduce((sum, q, k) => sum + Math.hypot(q[0] - line[k][0], q[1] - line[k][1]), 0);
// The point and unit direction at distance s along line.
export function pointAt(line, s) {
  let rest = Math.max(0, s);
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l === 0) continue;
    if (rest <= l || k === line.length - 1) {
      const t = Math.min(rest, l) / l;
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
    }
    rest -= l;
  }
  return { p: line.at(-1), dir: [1, 0] };
}

// --- One route ------------------------------------------------------------------

/**
 * Follows a route over the drawn surfaces and judges it. route: { id,
 * segments: [{ key, highway, line (plan points, in travel order), deck
 * (a deck way's stretch), width_m, widthAt(p)? (where a structure's
 * roadway bears the way: its width there, else width_m) }], start / end: { declared: reason or
 * null } (for a route whose first or last stretch is a deck: what lies
 * beyond, if anything stops it dangling), crossings: [{ s, key, highway }]
 * (mapped roads crossing under its deck stretches, at s along the route) }.
 * options: { overrides, surveyAt(p) (the survey's ground, for a road's
 * grade), cellOf(p), inPlace(p), deckClassAt(p, key) (the class of a deck
 * way other than key under p, from the map: a lower deck's clearance),
 * deckWaysAt(p, key) (the deck ways other than key drawn within their half
 * width of p, from the map: the other slab a "through" names), roadsAt(p,
 * key) (the ground roads there, where no deck way is: a slab carried on
 * along one) }. Returns { id, failures: [{ criterion, s, at, cell,
 * value, limit, text, flag? }], comfort: { peak_ms2, s }, length_m }.
 */
export function judgeRoute(index, route, { overrides = {}, surveyAt = null, cellOf = () => null, inPlace = () => true, deckClassAt = () => null, deckWaysAt = () => [], roadsAt = () => [] } = {}) {
  // The samples, along the joined line, in the place (a route leaving the
  // place is judged up to its edge; what lies outside is not drawn).
  const all = [];
  let offset = 0;
  route.segments.forEach((seg, n) => {
    const L = lineLength(seg.line);
    for (let t = n === 0 ? 0 : SAMPLE_M; t <= L + 1e-9; t += SAMPLE_M) {
      const { p, dir } = pointAt(seg.line, Math.min(t, L));
      // How far from its stretch's ends: the plan is not read across a joint.
      // Its slab's width there: the stretch's, or where a structure's roadway
      // bears the way, that roadway's (the segment's widthAt).
      all.push({ s: offset + Math.min(t, L), p, dir, seg: n, fromEnd: Math.min(t, L - t), width_m: seg.widthAt ? seg.widthAt(p) : seg.width_m });
    }
    offset += L;
  });
  const samples = [];
  for (const x of all) { if (!inPlace(x.p)) { if (samples.length) break; continue; } samples.push(x); }
  if (samples.length < 2) return { id: route.id, length_m: 0, failures: [], comfort: { peak_ms2: 0, s: null } };
  const cut = [samples[0] !== all[0], samples.at(-1) !== all.at(-1)];
  // (cut: the route leaves the place there.)
  const failures = [];
  // size_m: how far off, in metres (for ranking): a jump, a height over, a
  // clearance short as they are; a grade's excess rise over its chord; a
  // change of grade's or a turn's offset from the allowed curve over its
  // chord; a width's metres past its tolerance.
  const fail = (criterion, x, value, limit, text, extra = {}) => failures.push({ criterion, s: round2(x.s), at: [round2(x.p[0]), round2(-x.p[1])], cell: cellOf(x.p), value: round3(value), limit: round3(limit), size_m: round3(extra.size_m ?? value), text, ...extra, ...(extra.size_m != null ? { size_m: round3(extra.size_m) } : {}) });
  // Follow the surface: on a deck way's stretch its deck's top; on a road
  // beyond the bridge, the slab the traveller leaves the bridge on while one
  // runs on under it within a step (a deck drawn on along the road beyond
  // the map's end of the bridge), else the ground. Leaving the bridge is
  // read outward at both ends: forward past its last deck stretch, and
  // backward (lead) before its first.
  const deckSeg = samples.map((x) => route.segments[x.seg].deck);
  const [firstDeck, lastDeck] = [deckSeg.indexOf(true), deckSeg.lastIndexOf(true)];
  // How far a slab's top may lie from where the traveller's grade takes it
  // and still be followed: a step past the rise its class may take on a
  // deck (road-limits.mjs deck_grade; a busway's 10 % where its road's is
  // 7 %), since what is followed is a slab. (It is read only off a deck's
  // stretch, on a road beyond it: the deck's own stretch is on its slab.)
  const reachOf = (x) => Math.min(limitsFor(route.segments[x.seg].highway, overrides).deck_grade, 1) * SAMPLE_M + STEP_M;
  // A slab drawn on along the road is centred on its line, as the deck's
  // own stations are on it: one beside it (a carriageway alongside) is not
  // followed.
  const onSlab = (x, ahead) => {
    const g = groundAt(index, x.p);
    const width = x.width_m;
    const near = deckTops(index, x.p).filter((t) => Math.abs(t.z - ahead) <= reachOf(x) && (g == null || t.z >= g - 1e-6) && offCentre(index, x, t, width) <= width / 4);
    return near.length ? near.reduce((b, t) => (Math.abs(t.z - ahead) < Math.abs(b.z - ahead) ? t : b)) : null;
  };
  // Drop a short roof when it would have to switch onto another level.
  // A step on a continuing road must not disqualify that road.
  // Only seed the first sample; the walk still judges every transition.
  const initialLevel = () => {
    if (firstDeck !== 0) return null;
    let levels = [...new Set(deckTops(index, samples[0].p).map(t => t.z))]
      .sort((a, b) => b - a).map(start => ({ start, z: start }));
    if (levels.length < 2 || levels[0].start - levels.at(-1).start < 0.1) return null;
    for (let i = 1; i < samples.length && deckSeg[i] && levels.length > 1; i++) {
      const tops = deckTops(index, samples[i].p);
      if (!tops.length) break;
      // Assign each top to the nearest previous level before advancing.
      // This preserves a real step even if the other road stays smooth.
      const next = new Map();
      for (const { z } of tops) {
        const level = levels.reduce((a, b) => Math.abs(a.z - z) <= Math.abs(b.z - z) ? a : b);
        const prior = next.get(level);
        if (!prior || Math.abs(level.z - z) < Math.abs(level.z - prior.z)) next.set(level, { start: level.start, z });
      }
      levels = levels.filter(level => next.has(level)).map(level => next.get(level));
    }
    if (levels.at(0).start - levels.at(-1).start >= 0.1) {
      fail("ambiguous_level", samples[0], levels.length, 1,
        `multiple deck levels continue from the start; checking the highest (${round2(levels[0].start)} m); verify the others separately`, { flag: true });
    }
    return levels[0].start;
  };
  const startLevel = initialLevel();
  const walk = (lead) => {
    let prev = null;
    samples.forEach((x, i) => {
      for (const k of ["z", "on", "solid", "hole", "step", "grade", "lead"]) delete x[k];
      const seg = route.segments[x.seg];
      const lim = limitsFor(seg.highway, overrides);
      if (seg.deck) {
        const tops = deckTops(index, x.p);
        if (!tops.length) { x.hole = true; x.z = groundAt(index, x.p); x.on = "ground"; }
        else {
          // On a deck: the top nearest where the traveller's own grade takes it
          // (two decks over each other: it stays on the one it is on); at an ambiguous
          // start, use the continuous level when one can be identified.
          // Where slabs lie on each other within 0.1 m of that height (a
          // branch, a ramp in a viaduct's footprint), it stays on its slab, or
          // else takes the one under more of its line ahead (LOOK_AHEAD
          // samples), then the one centred on its line.
          const ahead = prev?.z != null ? prev.z + (prev.grade ?? 0) * SAMPLE_M : i === 0 ? startLevel : null;
          const nearest = ahead != null ? tops.reduce((b, t) => (Math.abs(t.z - ahead) < Math.abs(b.z - ahead) ? t : b)) : tops.reduce((b, t) => (t.z > b.z ? t : b));
          const close = tops.filter((t) => Math.abs(t.z - nearest.z) < 0.1);
          const under = (t) => samples.slice(i, i + LOOK_AHEAD).filter((q, k) => k % 8 === 0 && index.at(q.p).some((d) => d.solid === t.solid && d.up)).length;
          // (Off a slab read backward from the bridge (lead), which slab it is
          // on is decided here, as at a route's start: two may leave one node.)
          const pick = close.length < 2 ? nearest : close.find((t) => !prev?.lead && t.solid === prev?.solid) ?? close.reduce((b, t) => {
            const [ut, ub] = [under(t), under(b)];
            if (ut !== ub) return ut > ub ? t : b;
            // Both under its line ahead: the one centred on it there (two slabs
            // leaving one node part ways ahead, not here).
            const far = samples[Math.min(samples.length - 1, i + 8 * Math.max(0, ut - 1))];
            const at = (top) => { const d = index.at(far.p).find((q) => q.solid === top.solid && q.up); return d ? offCentre(index, far, d, far.width_m) : Infinity; };
            return at(t) < at(b) ? t : b;
          });
          [x.z, x.on, x.solid] = [pick.z, "deck", pick.solid];
        }
      } else if (lead.has(i)) [x.z, x.on, x.solid, x.lead] = [lead.get(i).z, "deck", lead.get(i).solid, true];
      else {
        // (Once on the ground, it stays there: it follows a slab only from one.)
        const slab = i > lastDeck && lastDeck >= 0 && prev?.on === "deck" && prev.z != null ? onSlab(x, prev.z + (prev.grade ?? 0) * SAMPLE_M) : null;
        if (slab) [x.z, x.on, x.solid] = [slab.z, "deck", slab.solid];
        else [x.z, x.on] = [groundAt(index, x.p), "ground"];
      }
      if (prev && x.z != null && prev.z != null) {
        const dz = Math.abs(x.z - prev.z);
        // A jump past the grade's rise and STEP_M: a vertical face only if it
        // stays a jump at a finer step (else a steep surface, for grade).
        if (dz > Math.min(lim.grade, 1) * SAMPLE_M + STEP_M) {
          const face = jumpWithin(index, prev, x, seg.deck || x.on === "deck");
          if (face > STEP_M) x.step = dz;
        }
      }
      // The traveller's grade over its last metre, for the next pick.
      const back = samples[i - 4];
      if (back?.z != null && x.z != null && !x.step && !x.hole) x.grade = Math.max(-1, Math.min(1, (x.z - back.z) / (x.s - back.s)));
      prev = x;
    });
  };
  walk(new Map());
  // Before the first deck stretch, read backward from it: the slab it
  // leaves the bridge on, while one runs on within a step.
  const lead = new Map();
  if (firstDeck > 0 && samples[firstDeck].on === "deck") {
    let cur = samples[firstDeck];
    let grade = samples[firstDeck + 4]?.z != null ? (samples[firstDeck + 4].z - cur.z) / (samples[firstDeck + 4].s - cur.s) : 0;
    for (let i = firstDeck - 1; i >= 0; i -= 1) {
      const slab = onSlab(samples[i], cur.z - grade * SAMPLE_M);
      if (!slab) break;
      lead.set(i, slab);
      const back = lead.get(i + 4);
      if (back) grade = Math.max(-1, Math.min(1, (back.z - slab.z) / (4 * SAMPLE_M)));
      cur = { z: slab.z };
    }
  }
  if (lead.size) walk(lead);
  // The route judged up to APPROACH_M past where it is last on a deck (a
  // deck way's stretch, or a slab drawn on along a road), each way: the
  // rest of its roads is not this bridge's.
  const onDeck = samples.map((x, i) => deckSeg[i] || x.on === "deck");
  const [from, to] = [onDeck.indexOf(true), onDeck.lastIndexOf(true)];
  if (from >= 0) {
    const kept = samples.filter((x) => x.s >= samples[from].s - APPROACH_M - 1e-9 && x.s <= samples[to].s + APPROACH_M + 1e-9);
    if (kept[0] !== samples[0]) cut[0] = false;
    if (kept.at(-1) !== samples.at(-1)) cut[1] = false;
    samples.splice(0, samples.length, ...kept);
  }
  // 3 steps and holes, each place once (a run of holes as one).
  let lastHole = -Infinity;
  const nearEdge = (x) => (cut[0] && x.s - samples[0].s < EDGE_M) || (cut[1] && samples.at(-1).s - x.s < EDGE_M);
  for (const x of samples) {
    if (x.hole && nearEdge(x)) { x.edge = true; continue; }
    if (x.hole && x.s - lastHole > 2 * SAMPLE_M) fail("steps", x, 0, 0, "no deck drawn to stand on: a hole");
    if (x.hole) lastHole = x.s;
    if (x.step && !nearEdge(x)) fail("steps", x, x.step, STEP_M, `the surface jumps ${round2(x.step)} m within ${SAMPLE_M} m (${x.on === "deck" ? "onto a deck" : "onto the ground"})`);
  }
  // 3 at a slab's end, across: where the traveller steps between a slab
  // and the ground (a deck's end on its road), the slab's top and the road
  // beyond are read across the line too, at its edges (EDGE_IN_M in) and
  // halfway: a slab level across a road tilted across stands over the road
  // at one edge and under it at the other, which the line does not see.
  for (let i = 1; i < samples.length; i += 1) {
    const [a, b] = [samples[i - 1], samples[i]];
    if (a.hole || b.hole || a.z == null || b.z == null || (a.on === "deck") === (b.on === "deck")) continue;
    const [d, g] = a.on === "deck" ? [a, b] : [b, a];
    if (nearEdge(d) || nearEdge(g)) continue;
    const half = d.width_m / 2 - EDGE_IN_M;
    const n = [-d.dir[1], d.dir[0]];
    const allowed = Math.min(limitsFor(route.segments[g.seg].highway, overrides).grade, 1) * SAMPLE_M + STEP_M;
    let worst = null;
    for (const o of [half, half / 2, -half / 2, -half]) {
      const tops = index.at([d.p[0] + n[0] * o, d.p[1] + n[1] * o]).filter((q) => q.kind === "deck" && q.up && (d.solid == null || q.solid === d.solid));
      const gz = groundAt(index, [g.p[0] + n[0] * o, g.p[1] + n[1] * o]);
      if (!tops.length || gz == null) continue;
      const top = tops.reduce((m, q) => (Math.abs(q.z - d.z) < Math.abs(m.z - d.z) ? q : m));
      if (!worst || Math.abs(top.z - gz) > Math.abs(worst.dz)) worst = { o, dz: top.z - gz };
    }
    // The road's ground beyond tilted across past its class's limit: the ground is at fault, not the deck.
    const [gl, gr] = [groundAt(index, [g.p[0] + n[0] * half, g.p[1] + n[1] * half]), groundAt(index, [g.p[0] - n[0] * half, g.p[1] - n[1] * half])];
    const roadLim = limitsFor(route.segments[g.seg].highway, overrides).crossfall;
    const roadFall = gl != null && gr != null ? Math.abs(gl - gr) / (2 * half) : null;
    const blame = roadFall != null && roadFall > roadLim + 1e-9 ? `; the road's ground is tilted ${round2(roadFall * 100)} % across, past its limit of ${round2(roadLim * 100)} %: the road's ground is at fault, not the deck` : "";
    if (worst && Math.abs(worst.dz) > allowed) fail("steps", d, Math.abs(worst.dz), STEP_M, `at the slab's end, ${round2(Math.abs(worst.o))} m ${worst.o > 0 ? "left" : "right"} of the line, its top stands ${round2(Math.abs(worst.dz))} m ${worst.dz > 0 ? "over" : "under"} the road beyond (the road tilted across, the slab level)${blame}`, { size_m: Math.abs(worst.dz), ...(blame ? { ground_at_fault: true } : {}) });
  }
  // Continuous pieces between steps and holes, for grade and smoothness.
  const pieces = [];
  let piece = [];
  for (const x of samples) {
    if (x.z == null || x.hole || x.step) { if (piece.length) pieces.push(piece); piece = x.z == null || x.hole ? [] : [x]; continue; }
    piece.push(x);
  }
  if (piece.length) pieces.push(piece);
  let comfort = { peak_ms2: 0, s: null };
  const worst = new Map();
  const keep = (criterion, x, value, limit, text, extra) => { const w = worst.get(criterion); if (!w || value / limit > w.value / w.limit) worst.set(criterion, { criterion, x, value, limit, text, extra }); };
  for (const pc of pieces) {
    for (let i = 0; i < pc.length; i += 1) {
      const x = pc[i];
      const seg = route.segments[x.seg];
      const lim = limitsFor(seg.highway, overrides);
      const half = lim.window_m / 2;
      const zAt = (s) => interp(pc, s);
      if (x.s - half < pc[0].s - 1e-9 || x.s + half > pc.at(-1).s + 1e-9) continue;
      const g1 = (x.z - zAt(x.s - half)) / half, g2 = (zAt(x.s + half) - x.z) / half;
      // 1 grade, over the chord ahead.
      const g = Math.abs(g2);
      // On a slab, the class's deck allowance (road-limits.mjs deck_grade).
      if ((seg.deck || x.on === "deck") && g > lim.deck_grade + 1e-9) keep("grade", x, g, lim.deck_grade, `drawn at a grade of ${round3(g)} over ${round2(half)} m on a deck${seg.deck ? "" : ` drawn on along ${seg.key}`} (${seg.highway}: at most ${round3(lim.deck_grade)}, ${lim.deck_source})`, { size_m: (g - lim.deck_grade) * half });
      else if (!(seg.deck || x.on === "deck") && g > lim.grade + 1e-9) {
        const [s0, s1] = surveyAt ? [surveyAt(x.p), surveyAt(samplePoint(pc, x.s + half))] : [null, null];
        const sv = s0 != null && s1 != null ? Math.abs(s1 - s0) / half : null;
        if (sv != null && sv >= lim.grade - 0.01) keep("grade_survey", x, g, lim.grade, `a road on the ground at a grade of ${round3(g)} over ${round2(half)} m; the survey's ground there ${round3(sv)} (steep ground, not a fault: ${seg.highway} at most ${round3(lim.grade)})`, { flag: true, size_m: (g - lim.grade) * half });
        else keep("grade", x, g, lim.grade, `a road on the ground drawn at a grade of ${round3(g)} over ${round2(half)} m, the survey's ground there ${sv == null ? "not read" : round3(sv)} (${seg.highway}: at most ${round3(lim.grade)}, ${lim.source})`, { size_m: (g - lim.grade) * half });
      }
      // 2 smoothness: change of grade per metre between the chords behind and ahead.
      const rate = Math.abs(g2 - g1) / half;
      if (rate > lim.curve + 1e-9) keep("smoothness", x, rate, lim.curve, `the grade changes by ${round3(Math.abs(g2 - g1))} within ${round2(half)} m: ${round3(rate * 100)} % a metre (${seg.highway}: at most ${round3(lim.curve * 100)} % a metre, a crest of K ${round2(1 / (100 * lim.curve))} m per %)`, { size_m: ((rate - lim.curve) * half * half) / 2 });
      // 8 comfort.
      const a = lim.speed_ms ** 2 * rate;
      if (a > comfort.peak_ms2) comfort = { peak_ms2: round3(a), s: round2(x.s), at: [round2(x.p[0]), round2(-x.p[1])], speed_mph: lim.speed_mph };
    }
  }
  // 6 ground over the deck's top.
  for (const x of samples) {
    if (x.on !== "deck") continue;
    const g = groundAt(index, x.p);
    if (g != null && round3(g - x.z) > THROUGH_GROUND_M) keep("ground", x, g - x.z, THROUGH_GROUND_M, `the drawn ground stands ${round2(g - x.z)} m over the deck's top`);
  }
  // 4 dangling ends.
  // A route ending on a deck with nothing drivable beyond it (no road or
  // deck heading on, not the place's edge, not a tunnel's mouth, not
  // declared) fails, at whatever height: standing over the ground, or
  // ending against it.
  for (const [end, x, edge] of [["start", samples[0], cut[0]], ["end", samples.at(-1), cut[1]]]) {
    const seg = route.segments[x.seg];
    // On a deck drawn on along a road, at the end of the road read: nothing
    // declares what lies beyond it.
    if (x.on !== "deck" || edge || (seg.deck && route[end]?.declared)) continue;
    const g = groundAt(index, x.p);
    const over = g == null ? null : x.z - g;
    fail("dangling", x, Math.abs(over ?? 0), 0, over != null && round3(over) > DANGLING_M ? `the deck's ${end} stands ${round2(over)} m over the ground with nothing beyond it` : `the deck's ${end} ends with nothing drivable beyond it (the ground ${over == null ? "not drawn" : `${round2(Math.abs(over))} m ${over >= 0 ? "under" : "over"} its top`})`, { size_m: Math.max(0.5, Math.abs(over ?? 0)) });
  }
  // The readings across the line every SIDE_SAMPLE_M and PLAN_SAMPLE_M are
  // taken by sample count, not by the route's distance: the samples lie
  // SAMPLE_M apart from wherever the route starts (each stretch's last one
  // at its end), so a distance on a 0.5 m grid may never be sampled.
  samples.forEach((x, i) => { x.k = i; });
  const onGrid = (x, step) => x.k % Math.round(step / SAMPLE_M) === 0;
  // 3 (sideways) and 9 through: along deck stretches, the slab under the
  // traveller read across the line every SIDE_SAMPLE_M: its middle must not
  // jump sideways (two slabs offset at a joint or a tile's cut), and no
  // other deck's slab may stand within its thickness (two slabs through
  // each other), away from a joint with a deck beyond it.
  let lastSide = null;
  for (const x of samples) {
    if (x.on !== "deck" || !onGrid(x, SIDE_SAMPLE_M)) { if (x.on !== "deck") lastSide = null; continue; }
    const seg = route.segments[x.seg];
    const tops = deckTops(index, x.p);
    const own = index.at(x.p).filter((q) => q.kind === "deck" && !q.up && q.solid === x.solid && q.z < x.z).map((q) => q.z);
    const thick = own.length ? x.z - Math.max(...own) : 1;
    const nearJoint = x.fromEnd < x.width_m && [route.segments[x.seg - 1], route.segments[x.seg + 1]].some((n) => n?.deck);
    if (!nearJoint) {
      const other = tops.filter((t) => t.solid !== x.solid && Math.abs(t.z - x.z) > OVERLAP_M && Math.abs(t.z - x.z) < thick - OVERLAP_M);
      if (other.length) {
        const nearest = other.reduce((b, t) => (Math.abs(t.z - x.z) < Math.abs(b.z - x.z) ? t : b));
        const d = Math.abs(nearest.z - x.z);
        // Which way the other slab is, from the map (a deck way drawn within its half width of here).
        const ways = deckWaysAt(x.p, seg.key);
        // None: a slab drawn on along a road (a deck carried on), named by the roads there.
        const roads = ways.length ? [] : roadsAt(x.p, seg.key);
        const whose = ways.length ? `${ways.length > 1 ? "of one of " : "of "}${ways.join(", ")}` : `of no deck way the map has here${roads.length ? `; a deck carried on along ${roads.join(" or ")}, the road${roads.length > 1 ? "s" : ""} here` : ""}`;
        keep("through", x, d, thick, `another deck's slab (${whose}) stands ${round2(d)} m ${nearest.z > x.z ? "over" : "under"} this one's top, within its ${round2(thick)} m: the two slabs run through each other`, { size_m: d, other_ways: ways });
      }
      // 7 between decks: another deck's top under this slab's underside, less
      // than its own class's clearance below it (its class from the map).
      const underside = x.z - thick;
      const lower = tops.filter((t) => t.solid !== x.solid && t.z <= underside + 1e-6);
      if (lower.length) {
        const top = lower.reduce((b, t) => (t.z > b.z ? t : b));
        const cls = deckClassAt(x.p, seg.key) ?? "residential";
        const need = limitsFor(cls, overrides).clearance_m;
        const gap = underside - top.z;
        if (gap < need - 1e-9) keep("clearance:deck", x, need - gap, need, `another deck's slab (${cls}) under it has ${round2(gap)} m to this slab's underside, ${round2(need - gap)} m less than ${round2(need)} m`, { size_m: need - gap });
      }
    }
    // 10 crossfall: the slab's own top read along its rows (rowSlope), at
    // the line and EDGE_IN_M inside each edge, near a joint too; the
    // steepest there, past the class's crossfall, fails.
    if (x.solid != null) {
      const reach = x.width_m / 2 - EDGE_IN_M;
      const lim = limitsFor(seg.highway, overrides);
      let fall = null;
      for (const o of [reach, 0, -reach]) {
        const q = [x.p[0] - x.dir[1] * o, x.p[1] + x.dir[0] * o];
        for (const t of index.at(q)) {
          if (t.kind !== "deck" || !t.up || t.solid !== x.solid) continue;
          const row = rowSlope(t.p, x.dir);
          if (row != null && (fall == null || row > fall)) fall = row;
        }
      }
      if (fall != null && fall > lim.crossfall + 1e-9) keep("crossfall", x, fall, lim.crossfall, `the slab is drawn tilted across at ${round3(fall)} (${seg.highway}: at most ${round3(lim.crossfall)}, the design basis of the cited radius table)`, { size_m: (fall - lim.crossfall) * 2 * reach });
    }
    // (Where two slabs lie on each other here, which one is the traveller's
    // cannot be read across: skipped, the last reading kept.)
    if (new Set(tops.filter((t) => Math.abs(t.z - x.z) < 0.1).map((t) => t.solid)).size > 1) continue;
    // Nor within a metre of where its slab ends (a joint, a tile's cut): a
    // scan across the line there leaves the slab through its end row.
    const i0 = samples.indexOf(x);
    const has = (q) => q && index.at(q.p).some((d) => d.solid === x.solid && d.up);
    if (!has(samples[i0 - 4]) || !has(samples[i0 + 4])) continue;
    const reachSide = x.width_m / 2 + 1;
    if (![1, -1].every((sign) => inPlace([x.p[0] + sign * x.dir[1] * reachSide, x.p[1] - sign * x.dir[0] * reachSide]))) continue;
    const c = sideCentre(index, x, x.width_m);
    if (c == null) { lastSide = null; continue; }
    const turnAllowed = (x.s - (lastSide?.s ?? x.s)) ** 2 * limitsFor(seg.highway, overrides).turn;
    if (lastSide && x.s - lastSide.s <= SIDE_SPAN_M + 1e-6 && Math.abs(c - lastSide.c) > SIDE_STEP_M + turnAllowed) keep("sideways", x, Math.abs(c - lastSide.c), SIDE_STEP_M, `the drawn slab's middle jumps ${round2(Math.abs(c - lastSide.c))} m sideways within ${round2(x.s - lastSide.s)} m (two slabs offset at a joint or a tile's cut)`, { size_m: Math.abs(c - lastSide.c) });
    lastSide = { s: x.s, c };
  }
  // 7 clearance at the mapped roads crossing under a deck stretch.
  for (const c of route.crossings ?? []) {
    const x = samples.reduce((b, q) => (Math.abs(q.s - c.s) < Math.abs(b.s - c.s) ? q : b));
    if (x.on !== "deck") continue;
    const under = index.at(x.p).filter((q) => q.kind === "deck" && !q.up && q.z < x.z + 1e-6).map((q) => q.z);
    const underside = under.length ? Math.max(...under) : x.z;
    const below = index.at(x.p).filter((q) => ((q.kind === "ground" && (q.key ?? "").startsWith("road:")) || (q.kind === "deck" && q.up && q.z < underside - 0.1)) && q.z < underside);
    if (!below.length) continue;
    // What is actually nearest below: the crossing road's drawn surface, or
    // another deck's slab between it and this one.
    const top = below.reduce((b, q) => (q.z > b.z ? q : b));
    // The room over it as every check reads it (clearanceOver): this slab's
    // underside, or anything drawn lower over it there.
    const over = clearanceOver(index, x.p, top.z) ?? { room_m: underside - top.z, kind: "deck" };
    const clear = over.room_m;
    const need = limitsFor(c.highway, overrides).clearance_m;
    const what = top.kind === "deck" ? `another deck's slab (its top ${round2(top.z)} m), over ${c.key} (${c.highway}) crossing beneath,` : `${c.key} (${c.highway}) under it`;
    const to = over.kind === "box" ? (over.through ? "a building's box standing through it" : "a building's box over it") : "the slab's underside";
    if (clear < need - 1e-9) keep(`clearance:${c.key}`, x, need - clear, need, `${what} has ${round2(clear)} m to ${to}, ${round2(need - clear)} m less than ${round2(need)} m`, { size_m: need - clear });
  }
  // 5 plan, on deck stretches: the drawn deck's centre and width across the line.
  const planPts = [];
  for (const x of samples) {
    if (x.on !== "deck" || !onGrid(x, PLAN_SAMPLE_M)) continue;
    const seg = route.segments[x.seg];
    if (x.fromEnd < x.width_m) continue;
    // Nor where the slab's width reaches past the place (or past the cells a
    // cut-down build built): what lies there is not drawn.
    const reach = x.width_m / 2 + 1;
    if (![1, -1].every((sign) => inPlace([x.p[0] + sign * x.dir[1] * reach, x.p[1] - sign * x.dir[0] * reach]))) continue;
    // Where two slabs lie on each other at about this height (overlapping
    // decks, or a slab's seam), which one is this way's cannot be told from
    // the drawing: the plan is not read there.
    if (new Set(deckTops(index, x.p).filter((d) => Math.abs(d.z - x.z) < 0.5).map((d) => d.solid)).size > 1) continue;
    // Nor within a width of where the slab is cut into the next piece (a
    // tile's edge): the scan across would stop at the cut.
    const i0 = samples.indexOf(x);
    const span = Math.round(x.width_m / SAMPLE_M);
    if (samples.slice(Math.max(0, i0 - span), i0 + span + 1).some((q) => q.on === "deck" && q.solid !== x.solid)) continue;
    // The slab's edge each side: stepped out 0.1 m at a time, then found
    // within the last step to EDGE_FIND_M (a centre read to the step alone
    // is off by up to half of it, and over a 5 m chord that read a drawn
    // arc of 279 m as 157 m where the slab leaves the route's line).
    const on = (sign, t, exact = false) => index.at([x.p[0] + sign * x.dir[1] * t, x.p[1] - sign * x.dir[0] * t], exact).some((d) => d.kind === "deck" && d.up && d.solid === x.solid && Math.abs(d.z - x.z) < 0.3 + t);
    const across = (sign) => {
      let t = 0;
      for (; t < x.width_m + 4; t += 0.1) if (!on(sign, t + 0.1, true)) break;
      if (t >= x.width_m + 4 - 0.1 - 1e-9) return t; // no edge within the reach
      let [lo, hi] = [t, t + 0.1];
      while (hi - lo > EDGE_FIND_M) { const mid = (lo + hi) / 2; if (on(sign, mid, true)) lo = mid; else hi = mid; }
      return lo;
    };
    // (A sample standing on its slab only by the seam allowance, a hair past
    // its end row: no edge to read across from it.)
    if (!on(1, 0, true)) continue;
    const [l, r] = [across(1), across(-1)];
    if (Math.max(l, r) >= x.width_m + 4 - 0.1 - 1e-9) continue; // runs on into other paving: no edge to read
    // A cut parallel to the route never changes the centre sample's
    // solid. Verify a continuation just across either measured edge.
    const continues = (sign, edge) => {
      const topsAt = t => index.at([x.p[0] + sign * x.dir[1] * t, x.p[1] - sign * x.dir[0] * t], true);
      const here = topsAt(edge).find(d => d.kind === "deck" && d.up && d.solid === x.solid);
      return here?.tile && topsAt(edge + SEAM_M).some(d => d.kind === "deck" && d.up &&
        d.tile && d.tile !== here.tile && Math.abs(d.z - here.z) <= SEAM_M);
    };
    if (continues(1, l) || continues(-1, r)) continue;
    planPts.push({ x, width: l + r, c: [x.p[0] + ((l - r) / 2) * x.dir[1], x.p[1] - ((l - r) / 2) * x.dir[0]], seg });
  }
  for (const q of planPts) {
    const w = q.x.width_m;
    if (Math.abs(q.width - w) > WIDTH_TOLERANCE * w + 0.1) keep("width", q.x, Math.abs(q.width - w) / w, WIDTH_TOLERANCE, `the deck is drawn ${round2(q.width)} m wide, its road ${round2(w)} m (${q.seg.highway})`, { size_m: Math.abs(q.width - w) - WIDTH_TOLERANCE * w });
  }
  for (let i = 0; i < planPts.length; i += 1) {
    const q = planPts[i];
    const back = planPts.slice(0, i).reverse().find((r) => q.x.s - r.x.s >= PLAN_CHORD_M - 1e-6);
    const ahead = planPts.slice(i + 1).find((r) => r.x.s - q.x.s >= PLAN_CHORD_M - 1e-6);
    if (!back || !ahead || ahead.x.s - back.x.s > 2 * PLAN_CHORD_M + 2 * PLAN_SAMPLE_M) continue;
    const h1 = Math.atan2(q.c[1] - back.c[1], q.c[0] - back.c[0]), h2 = Math.atan2(ahead.c[1] - q.c[1], ahead.c[0] - q.c[0]);
    let d = h2 - h1;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const turn = Math.abs(d) / PLAN_CHORD_M;
    const lim = limitsFor(q.seg.highway, overrides);
    if (turn > lim.turn + 1e-9) keep("plan", q.x, turn, lim.turn, `the drawn deck turns ${round2((Math.abs(d) * 180) / Math.PI)}° within ${PLAN_CHORD_M} m: a radius of ${round2(1 / turn)} m (${q.seg.highway}: at least ${round2(1 / lim.turn)} m)`, { size_m: ((turn - lim.turn) * PLAN_CHORD_M * PLAN_CHORD_M) / 2 });
  }
  for (const w of worst.values()) fail(w.criterion.startsWith("clearance") ? "clearance" : w.criterion === "sideways" ? "steps" : w.criterion, w.x, w.value, w.limit, w.text, w.extra);
  if (comfort.peak_ms2 > COMFORT_ACCEL) comfort.over = true;
  // Its length judged (from its first sample judged to its last).
  return { id: route.id, length_m: round2(samples.at(-1).s - samples[0].s), failures, comfort };
}
// The signed sideways offset of the middle of the slab under the traveller
// (its solid, about its height) from the route's line at x; null where the
// slab runs on into other paving (no edge within the road's width and 4 m).
function sideCentre(index, x, width) {
  const side = (sign) => { let t = 0; for (; t < width + 4; t += 0.1) { const q = [x.p[0] + sign * x.dir[1] * (t + 0.1), x.p[1] - sign * x.dir[0] * (t + 0.1)]; if (!index.at(q).some((d) => d.kind === "deck" && d.up && d.solid === x.solid && Math.abs(d.z - x.z) < 0.3 + t)) break; } return t; };
  const [l, r] = [side(1), side(-1)];
  return Math.max(l, r) >= width + 4 - 0.1 ? null : (l - r) / 2;
}
// How far a slab's middle lies off the route's line at sample x: its drawn
// extent across the line (that solid, about that height), half the
// difference of its two sides.
function offCentre(index, x, top, width) {
  const side = (sign) => { let t = 0; for (; t < width + 4; t += 0.25) { const q = [x.p[0] + sign * x.dir[1] * (t + 0.25), x.p[1] - sign * x.dir[0] * (t + 0.25)]; if (!index.at(q).some((d) => d.kind === "deck" && d.up && d.solid === top.solid && Math.abs(d.z - top.z) < 0.3 + t)) break; } return t; };
  return Math.abs(side(1) - side(-1)) / 2;
}
// A top triangle's slope along its row: of its edges, the one most nearly
// square to the line (dir, plan, unit), within ACROSS_DEG of square, its
// rise over its run. The slab's top is meshed in quads between rows
// (deckMesh), each triangle one row edge, one side edge (along the slab) and
// a diagonal; the row is the squarest of them (a 2 m quad's diagonal on a
// 6 m slab lies 18° off square, and on a grade its rise along the slab
// would cancel part of the crossfall). A row is level across where the slab
// is not tilted, so it reads 0 however it is turned (a mitred row at a
// joint), where reading straight across the line would read the rise along
// the slab between two turned rows (19 % at one joint of the first test
// place). A triangle with no edge within ACROSS_DEG of square (a sliver
// inside a sharp turn, rising along the slab) reads nothing (null).
// A row turned up to this far from square (a mitred row at a joint bending
// up to twice this) is read.
const ACROSS_DEG = 25;
const ACROSS_COS = Math.sin((ACROSS_DEG * Math.PI) / 180);
function rowSlope(points, dir) {
  let row = null;
  for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
    const [p, q] = [points[a], points[b]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 0.05) continue;
    const along = Math.abs(((q[0] - p[0]) * dir[0] + (q[1] - p[1]) * dir[1]) / l);
    if (along >= ACROSS_COS || (row && along >= row.along)) continue;
    row = { along, slope: Math.abs(q[2] - p[2]) / l };
  }
  return row && row.slope;
}
// The largest jump between neighbouring points 0.02 m apart from a to b,
// on the surface nearest the last height (a deck's top on a deck stretch).
function jumpWithin(index, a, b, deck) {
  const n = Math.max(2, Math.ceil(Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) / 0.02));
  let [z, worst] = [a.z, 0];
  for (let k = 1; k <= n; k += 1) {
    const q = [a.p[0] + ((b.p[0] - a.p[0]) * k) / n, a.p[1] + ((b.p[1] - a.p[1]) * k) / n];
    const c = index.at(q).filter((t) => (deck ? t.kind === "deck" && t.up : t.kind === "ground")).map((t) => t.z);
    if (!c.length) return Infinity;
    const next = c.reduce((m, v) => (Math.abs(v - z) < Math.abs(m - z) ? v : m));
    worst = Math.max(worst, Math.abs(next - z));
    z = next;
  }
  return worst;
}
function interp(pc, s) {
  let lo = 0, hi = pc.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pc[m].s <= s) lo = m; else hi = m; }
  const [a, b] = [pc[lo], pc[hi]];
  return b.s === a.s ? a.z : a.z + ((b.z - a.z) * (s - a.s)) / (b.s - a.s);
}
function samplePoint(pc, s) {
  const k = pc.findIndex((q) => q.s >= s - 1e-9);
  return (pc[k] ?? pc.at(-1)).p;
}
const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;
