// A structure file's tube (docs/STRUCTURES.md, A tube): the tunnel step's
// first part, the closed bore. One shell under untouched ground, round
// its levels' roadways (each a deck way the build plans as any: the top
// one by its plan, a level under another by its hand profile); the
// ground opened only at its two portals, behind a stand-in face drawn
// wider than the shell (portal-only openings, the lead, 2026-12-09); the
// ground inside the shell anywhere else refused, by station.
//
// The shell is drawn as solids in the tiles' decks section, cut on the
// tiles' sides as a deck is (D24), at T0, T1 and T2 only (the far levels
// draw the ground whole and no tube). Its numbers are the file's, marked;
// its heights are the plan's.

import earcut from "earcut";

import { MESH_GAP_M, slabEdgesAcross, slabRows } from "./decks.mjs";
import { project } from "./ground-moves.mjs";
import { bridgeDips } from "./retaining-profile.mjs";
import { pointInRing, segmentsIntersect } from "./geometry.mjs";
import { pieceMesh } from "./pieces.mjs";
import { THROUGH_GROUND_M } from "./road-limits.mjs";
import { round3 } from "./util.mjs";

// The least slab between two levels: the lower's room over its clearance
// and the upper's roadway under it (DESIGN 5.2).
export const MIN_SLAB_M = 0.3;
// How far an opening's edge may stand from where the ground leaves the
// shell, in the plan and at T1 and T2 (the lead, 2026-12-09, Q16: one
// terrain grid step of the made-up places, 2 m). The opening is cut
// exactly at T0 (the partition's millimetre). Reported with each opening
// in todo.json (reach_m); the build does not check it (the cases do).
export const OPENING_REACH_M = 2;
// Ground and shell are sampled every SAMPLE_M along the tube and every
// ACROSS_M across it (and at its outer walls).
const SAMPLE_M = 0.25;
const ACROSS_M = 0.5;
// How far the ground may fall going in from a portal before its zone ends
// (the survey's 2 m grid drawn straight between its vertices does not fall
// on a flank that rises).
const FALL_M = 0.05;
// Heights and plan points compared to the millimetre.
const MM = 1e-3;
// The stand-in face's colour: invented, drawn orange (the owner,
// 2026-12-09: "a plain stand-in face at each portal, sized to hide the
// hole and drawn orange"; the artist's faces come with the bridge asset).
export const FACE_COLOUR = Object.freeze([255, 128, 0]);

const hex = (h) => [1, 3, 5].map((k) => Number.parseInt(h.slice(k, k + 2), 16));
const markOf = (ev) => (typeof ev === "string" ? ev.slice(0, ev.indexOf(":")) : null);
const cumulative = (line) => line.reduce((acc, q, k) => [...acc, k ? acc[k - 1] + Math.hypot(q[0] - line[k - 1][0], q[1] - line[k - 1][1]) : 0], []);

// A plan's top at s along its way: its stations' heights, straight between them.
function topAt(plan, s) {
  const st = plan.stations;
  if (s <= st[0].s) return st[0].z;
  for (let k = 1; k < st.length; k += 1) {
    if (st[k].s >= s) {
      const t = (s - st[k - 1].s) / (st[k].s - st[k - 1].s || 1);
      return st[k - 1].z + t * (st[k].z - st[k - 1].z);
    }
  }
  return st.at(-1).z;
}

// The point and unit direction along a line at s.
function along(line, S, s) {
  let k = 1;
  while (k < line.length - 1 && S[k] < s) k += 1;
  const [a, b] = [line[k - 1], line[k]];
  const length = S[k] - S[k - 1] || 1;
  const t = Math.max(0, Math.min(1, (s - S[k - 1]) / length));
  const d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], d, n: [-d[1], d[0]] };
}

/** The top of a tube's shell at s along its frame way. */
const roofTopAt = ({ levels, frame, roof }, s) => {
  const l = levels.at(-1);
  return topAt(l.plan, l === frame ? s : project(l.line, along(frame.line, frame.S, s).p).s) + l.clear_m + roof;
};

/**
 * The files' tubes against the build's plan (docs/STRUCTURES.md, A tube).
 * files: the tree's structure files [{ id, body }]; plans: planDecks'
 * plans; entries: the decks entries as planned (a hand profile's entry has
 * `profile`); groundAt(p): the drawn T0 ground at plan p (or null); roads:
 * the drawn ground roads [{ key, line }]. Returns { failures (each naming
 * the file, the part and where), tubes: [{ file, part, sections (along the
 * tube), openings: [{ id, end, s: [from, to], polygon }], faces, solids,
 * listing }] }.
 */
export function planTubes({ files, plans, entries, owners, groundAt, roads = [] }) {
  const failures = [];
  const tubes = [];
  const planOf = new Map(plans.map((p) => [p.key, p]));
  for (const file of files) {
    for (const part of file.body.parts) {
      if (part.kind !== "tube") continue;
      const where = `${file.id}: parts (${part.id}) tube`;
      const fail = (text) => failures.push(`${where}: ${text}`);
      const roadwayOf = (id) => file.body.roadways.find((r) => r.id === id);
      // The levels, bottom to top: each one roadway bearing one way the build plans.
      const levels = [];
      for (const [k, level] of part.levels.entries()) {
        const roadway = roadwayOf(level.roadway);
        if (roadway.ways.length !== 1) {
          fail(`level ${level.roadway} bears ${roadway.ways.length} ways: a tube's level bears one way in this step`);
          continue;
        }
        const key = roadway.ways[0].key;
        const plan = planOf.get(key);
        if (!plan || !(plan.status === "measured" || plan.status === "guess") || !plan.stations?.length) {
          fail(`level ${level.roadway}: ${key} has no plan heights in the place (${plan ? plan.status : "not planned"}): a tube's level is its way's plan`);
          continue;
        }
        if (level.clear_m < roadway.clearance_m - 1e-9) fail(`level ${level.roadway} (${key}): clear_m ${level.clear_m} is under its roadway's clearance_m ${roadway.clearance_m} all along it (s ${part.s.join(" to ")}): what stands over it would stand in its clearance envelope`);
        // A level under another (DESIGN 1.8): its heights are its hand profile's, never the guess rule's.
        if (k < part.levels.length - 1 && !entries.get(key)?.profile) fail(`level ${level.roadway}: ${key} lies under another level of the tube and has no hand deck profile (profile.json; docs/DECKS.md, A hand deck profile): a level under another is not planned by the guess rule`);
        // The roadway's slab as it is drawn: its rows (structure-file.mjs
        // planStructures' owner of this file's stretch, slabRows), where the
        // build's mesher reads them.
        const own = (owners.get(key) ?? []).filter((o) => o.stretch.file.id === file.id && o.stretch.roadway.id === roadway.id);
        if (own.length !== 1) {
          fail(`level ${level.roadway} (${key}): ${own.length} drawn stretches of its roadway on the way's plan, not one: a tube's level reads its slab's rows`);
          continue;
        }
        const rows = own[0].rows.filter((g) => g.m >= own[0].from && g.m <= own[0].to);
        levels.push({ ...level, roadway, key, plan, rows, line: plan.line, S: cumulative(plan.line) });
      }
      if (levels.length !== part.levels.length) continue;
      const frame = levels.find((l) => l.roadway.id === part.along);
      const length = frame.S.at(-1);
      // The part's ends: stations of the frame way's plan (an end within a centimetre of the way's own end is that end: a node read back from the map lies a few millimetres off).
      const ends = part.s.map((v) => (Math.abs(v) <= 0.01 ? 0 : Math.abs(v - length) <= 0.01 ? length : v));
      const index = ends.map((v) => frame.plan.stations.findIndex((st) => Math.abs(st.s - v) <= MM));
      if (index.some((k) => k < 0)) {
        fail(`its range [${part.s.join(", ")}] on ${frame.key}: ${ends.filter((_, m) => index[m] < 0).map(round3).join(" and ")} is not a station of the way's plan (0 to ${round3(length)} m)`);
        continue;
      }
      const borne = frame.roadway.ways[0].s ?? [0, length];
      if (ends[0] < borne[0] - 0.01 || ends[1] > borne[1] + 0.01) {
        fail(`its range [${part.s.join(", ")}] lies outside the stretch its roadway ${frame.roadway.id} bears [${borne.join(", ")}]`);
        continue;
      }
      const { inner_width_m: inner, wall_m: wall, invert_m: invert } = part.section;
      const hi = inner / 2;
      const H = hi + wall;
      const roof = part.levels.at(-1).top.roof_m;
      // A cross-section at s along the frame way: the frame's point and
      // left normal, each level's top and its roadway slab's edges (u, left
      // of the frame's line) where its drawn rows cross the section
      // (decks.mjs slabEdgesAcross: u_m to the left along its own way,
      // mitred; the owner's review, 2026-12-10: reckoned here to the
      // frame's left, the island's lower slab was drawn through the
      // shell's wall), the shell's bottom and top.
      const sectionAt = (s) => {
        const { p, d, n } = along(frame.line, frame.S, s);
        const at = levels.map((l, k) => {
          const top = l === frame ? topAt(l.plan, s) : topAt(l.plan, project(l.line, p).s);
          // Read on MESH_GAP_M past its end rows (the closest two rows may stand; a way ending a few centimetres short of the frame's end).
          const edges = slabEdgesAcross(l.rows, p, n, { reach: MESH_GAP_M });
          if (!edges) throw new Error(`${where}: level ${l.roadway.id} (${l.key}) at s ${round3(s)}: its roadway's drawn slab does not reach across the section (nor within MESH_GAP_M ${MESH_GAP_M} m past its end rows)`);
          const r = levels[k].roadway;
          return { top, edges, thickness: r.thickness_m, clear: levels[k].clear_m };
        });
        const bottom = at[0].top - at[0].thickness - invert;
        const top = roofTopAt({ levels, frame, roof }, s);
        return { s, p, d, n, levels: at, bottom, top, frameTop: at[levels.indexOf(frame)].top };
      };
      const samples = [];
      for (let s = ends[0]; s < ends[1] - 1e-9; s += SAMPLE_M) samples.push(sectionAt(s));
      samples.push(sectionAt(ends[1]));
      // The levels' room: each roadway inside the inner faces; a slab of at least MIN_SLAB_M between two levels.
      const bad = new Map();
      const once = (what, text) => {
        if (!bad.has(what)) bad.set(what, text);
      };
      for (const x of samples) {
        x.levels.forEach((l, k) => {
          const name = levels[k].roadway.id;
          if (l.edges[0] < -hi - MM || l.edges[1] > hi + MM) once(`envelope ${name}`, `level ${name} (${levels[k].key}) at s ${round3(x.s)}: its roadway's slab reaches u ${round3(l.edges[0])} to ${round3(l.edges[1])}, past the bore's inner faces at u ±${round3(hi)}: nothing stands in a clearance envelope`);
          if (k === 0) return;
          const below = x.levels[k - 1];
          const room = l.top - l.thickness - (below.top + below.clear);
          if (room < MIN_SLAB_M - 1e-9) once(`room ${name}`, `the slab between level ${levels[k - 1].roadway.id} (lower) and level ${name} (upper) at s ${round3(x.s)} is ${round3(room)} m, under MIN_SLAB_M (${MIN_SLAB_M} m): the lower level's top ${round3(below.top)} m plus its clear_m ${below.clear}, the upper's ${round3(l.top)} m less its thickness ${l.thickness}`);
        });
      }
      for (const text of bad.values()) fail(text);
      if (bad.size) continue;
      // The ground across the shell at each sample: inside it (between its
      // bottom and top, strictly), or over its top.
      const across = [];
      for (let u = -H; u < H - 1e-9; u += ACROSS_M) across.push(u);
      across.push(H);
      const pointAtU = (x, u) => [x.p[0] + u * x.n[0], x.p[1] + u * x.n[1]];
      for (const x of samples) {
        const g = across.map((u) => groundAt(pointAtU(x, u)));
        x.inside = g.some((h) => h != null && h > x.bottom + MM && h < x.top - MM);
        x.over = g.every((h) => h != null && h >= x.top - MM);
        x.low = Math.min(...g.map((h) => h ?? -Infinity));
      }
      // The portal zones: from each face's plane inward to the first sample
      // where the ground lies over the shell's top across its whole width,
      // up the hill's flank: where the ground (its lowest across the shell)
      // falls again by more than FALL_M before that, the zone ends at the
      // flank's top, and the ground inside the shell past it is refused (a
      // gully behind a portal is not opened with it).
      if (!samples.some((x) => x.over)) {
        fail(`the ground lies over the shell's top across its whole width nowhere from s ${round3(ends[0])} to ${round3(ends[1])}: a closed bore runs under the ground between its portals`);
        continue;
      }
      const zoneEnd = (order) => {
        let [peak, peakAt] = [-Infinity, order[0]];
        for (const k of order) {
          if (samples[k].over) return k;
          if (samples[k].low > peak) [peak, peakAt] = [samples[k].low, k];
          else if (samples[k].low < peak - FALL_M) return peakAt;
        }
        return order.at(-1);
      };
      const firstOver = zoneEnd(samples.map((_, k) => k));
      const lastOver = zoneEnd(samples.map((_, k) => samples.length - 1 - k));
      // Anywhere between the zones, ground inside the shell is refused, each run by its s.
      const runs = [];
      for (let k = firstOver; k <= lastOver; k += 1) {
        if (!samples[k].inside) continue;
        if (runs.length && runs.at(-1).to === k - 1) runs.at(-1).to = k;
        else runs.push({ from: k, to: k });
      }
      for (const r of runs) {
        const xs = samples.slice(r.from, r.to + 1);
        fail(`ground inside the shell at T0 from s ${round3(xs[0].s)} to ${round3(xs.at(-1).s)} m along ${frame.key} (the drawn ground over the shell's bottom and under its top, ${round3(Math.min(...xs.map((x) => x.top)))} m at the lowest): a tube's ground is opened at its two portals only`);
      }
      if (runs.length) continue;
      // The openings: the shell's plan over each zone, from the face's plane in.
      // Each zone's inner end found to the millimetre between the last
      // sample with ground inside and the first over it (the opening's inner
      // edge then stands where the ground meets the shell's top, not up to a
      // sample's step of a steep slope higher).
      const overAt = (s) => {
        const x = sectionAt(s);
        return across.every((u) => {
          const h = groundAt(pointAtU(x, u));
          return h != null && h >= x.top - MM;
        });
      };
      const edge = (inside, over) => {
        let [a, b] = [inside, over];
        while (Math.abs(b - a) > MM) {
          const m = (a + b) / 2;
          if (overAt(m)) b = m;
          else a = m;
        }
        return sectionAt(b);
      };
      const zones = [["start", 0, firstOver], ["end", lastOver, samples.length - 1]].filter(([, a, b]) => b > a);
      const openings = zones.map(([end, a, b]) => {
        const xs = end === "start" ? [...samples.slice(a, b), edge(samples[b - 1].s, samples[b].s)] : [edge(samples[a + 1].s, samples[a].s), ...samples.slice(a + 1, b + 1)];
        // The opening reaches on to the face's outer plane, through its depth: nothing of the ground stands
        // under the face's slab (the survey's headwall there stood over the road, the island's east portal,
        // 2026-12-10). The slab hides it: under each hole the face is solid to the level's floor.
        const depth = part.ends[end].portal.depth;
        const out = (x, t) => ({ ...x, p: [x.p[0] + t * x.d[0], x.p[1] + t * x.d[1]] });
        const xo = end === "start" ? [out(xs[0], -depth), ...xs] : [...xs, out(xs.at(-1), depth)];
        const ring = [...xo.map((x) => pointAtU(x, H)), ...xo.slice().reverse().map((x) => pointAtU(x, -H))];
        return { id: `opening:${file.id}:${part.id}:${end}`, end, s: [round3(xs[0].s), round3(xs.at(-1).s)], polygon: [ring] };
      });
      // The faces: each hides its opening's edge (the edge's every point,
      // seen along the axis from outside, inside the face's outline) and
      // reaches past the shell on both sides and over its top.
      const faces = [];
      for (const end of ["start", "end"]) {
        const portal = part.ends[end].portal;
        const x = end === "start" ? samples[0] : samples.at(-1);
        const outline = portal.outline;
        const within = (q) => pointInRing(q, outline) || outline.some((a, k) => {
          const b = outline[(k + 1) % outline.length];
          const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
          const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy) <= MM;
        });
        const corners = [[-H, x.bottom], [H, x.bottom], [H, x.top], [-H, x.top]].map(([u, z]) => [u, z - x.frameTop]);
        const opening = openings.find((o) => o.end === end);
        const seen = opening ? opening.polygon[0].map((q) => {
          const u = (q[0] - x.p[0]) * x.n[0] + (q[1] - x.p[1]) * x.n[1];
          return [u, groundAt(q) - x.frameTop];
        }) : [];
        const outside = [...corners.filter((c) => !within(c)).map((c) => `the shell's corner (u ${round3(c[0])}, ${round3(c[1])} m)`), ...seen.filter((c) => !within(c)).map((c) => `the opening's edge (u ${round3(c[0])}, ${round3(c[1])} m)`)];
        if (outside.length) fail(`ends.${end}: the portal face's outline (u, m over the frame's roadway top ${round3(x.frameTop)} m) does not hide ${outside.slice(0, 4).join(", ")}${outside.length > 4 ? ` and ${outside.length - 4} more` : ""}: a face is drawn wider than the shell and over its top, hiding its opening's edge`);
        faces.push({ end, x, portal, holes: x.levels.map((l) => [[-hi, l.top - x.frameTop], [-hi, l.top + l.clear - x.frameTop], [hi, l.top + l.clear - x.frameTop], [hi, l.top - x.frameTop]]), evidence: markOf(portal.ev ?? part.ev) });
      }
      // A ground road drawn inside the shell (its drawn station between the
      // shell's bottom and top, within its walls) is one the tube does not
      // carry: refused, by its station.
      for (const road of roads) {
        const RS = cumulative(road.line);
        for (let s = 0; s <= RS.at(-1) + 1e-9; s += 1) {
          const q = along(road.line, RS, Math.min(s, RS.at(-1))).p;
          const pr = project(frame.line, q);
          // (Its stations at the tube's ends are a join's, a road meeting a level there.)
          if (pr.s <= ends[0] + MM || pr.s >= ends[1] - MM) continue;
          const x = sectionAt(pr.s);
          const u = (q[0] - x.p[0]) * x.n[0] + (q[1] - x.p[1]) * x.n[1];
          const h = groundAt(q);
          if (Math.abs(u) <= H && h != null && h > x.bottom + MM && h < x.top - MM) {
            fail(`the ground road ${road.key} at its station ${round3(s)} m is drawn inside the shell (at ${round3(h)} m, s ${round3(pr.s)} along ${frame.key}, u ${round3(u)}): a road in a tube is a level of it, or it runs over the shell`);
            break;
          }
        }
      }
      // The portals' rooms (below, portalRoom): the ground in each road's
      // space in front of a face taken out, walled and floored.
      const rooms = [];
      const roomFailures = [];
      for (const end of ["start", "end"]) {
        const x = end === "start" ? samples[0] : samples.at(-1);
        const r = portalRoom({ id: `${file.id}:${part.id}:${end}`, end, x, depth: part.ends[end].portal.depth, levels, frame, hi, wall, plans, owners, groundAt, shell: { frame, ends, H } });
        if (r.failure) roomFailures.push(`ends.${end}: ${r.failure}`);
        else if (r.room) rooms.push(r.room);
      }
      for (const text of roomFailures) fail(text);
      if (roomFailures.length) continue;
      tubes.push({ file, part, frame, levels, samples, openings, rooms, faces, H, hi, roof, ends, sectionOf: sectionAt, evidence: markOf(part.ev) });
    }
  }
  return { failures, tubes };
}

// --- A portal's room ------------------------------------------------------------

// The least height the drawn ground must stand over a room's floor (its
// lowest level's top) to stand in the room is THROUGH_GROUND_M (road-limits.mjs,
// the see-through's reading of ground over a road).
// A room's rows: every ROOM_STEP_M along its line (and at its line's
// corners, mitred); the ground read every ROOM_ACROSS_M across.
const ROOM_STEP_M = 0.5;
const ROOM_ACROSS_M = 0.5;
// A room ends ROOM_CLEAR_M past the last row with ground in it (one row
// after it); a portal whose first ROOM_CLEAR_M hold no ground has none.
const ROOM_CLEAR_M = 2;
// The longest room: MapNG's approach cuttings run to 400 m (STEPBACK.md,
// section 4). Ground still in a room past it is refused.
export const ROOM_MAX_M = 400;
// A room's walls stand ROOM_LIP_M over the ground at their outer face
// (the ground's edge, straight between the partition's points, never
// stands over the wall); their bottoms ROOM_UNDER_M under it; its floor
// ROOM_FLOOR_M deep under its lowest level's top, its top ROOM_SHOULDER_M
// under it (a shoulder beside the slab).
const ROOM_LIP_M = 0.1;
const ROOM_UNDER_M = 0.5;
const ROOM_FLOOR_M = 1.5;
const ROOM_SHOULDER_M = 0.05;
// Two ways meet where their end nodes lie within JOIN_M.
const JOIN_M = 0.01;

const drawnPlan = (plan) => plan.status === "measured" || plan.status === "guess";
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// A plan's drawn top at s along its way (its stations' draw_z, as the slab is drawn; else z).
function drawnTopAt(plan, s) {
  const st = plan.stations;
  const z = (x) => x.draw_z ?? x.z;
  if (s <= st[0].s) return z(st[0]);
  for (let k = 1; k < st.length; k += 1) {
    if (st[k].s >= s) {
      const t = (s - st[k - 1].s) / (st[k].s - st[k - 1].s || 1);
      return z(st[k - 1]) + t * (z(st[k]) - z(st[k - 1]));
    }
  }
  return z(st.at(-1));
}

// The drawn decks that continue a way outward from its end node e (reached
// from its line's point `from`), one after another, to maxM: [{ plan, line
// (oriented outward) }]. At a fork, the one straight on: the least turn from
// the direction into the node (the island's east mouth: the lower road
// w1212176124 on, not the exit w1034687989 veering off); two turning alike
// stop it.
function chainFrom(plans, used, from, e, maxM) {
  const out = [];
  let [prev, at, length] = [from, e, 0];
  while (length <= maxM) {
    const into = norm(sub2(at, prev));
    const next = plans
      .filter((p) => drawnPlan(p) && !used.has(p.key) && p.line?.length >= 2 && (dist2(p.line[0], at) <= JOIN_M || dist2(p.line.at(-1), at) <= JOIN_M))
      .map((plan) => {
        const line = dist2(plan.line[0], at) <= JOIN_M ? plan.line : [...plan.line].reverse();
        const d = norm(sub2(line[1], line[0]));
        return { plan, line, turn: Math.acos(Math.max(-1, Math.min(1, d[0] * into[0] + d[1] * into[1]))) };
      })
      .sort((a, b) => a.turn - b.turn);
    if (!next.length || (next.length > 1 && next[1].turn - next[0].turn < 1e-6)) break;
    const { plan, line } = next[0];
    out.push({ plan, line });
    used.add(plan.key);
    length += cumulative(line).at(-1);
    [prev, at] = [line.at(-2), line.at(-1)];
  }
  return out;
}

/** Is plan point p inside a tube's shell in plan: square across its frame's
 * line between its ends (its foot on the line, not past an end, where
 * project would clamp it), within H. */
export function inShellPlan(tube, p) {
  const q = project(tube.frame.line, p);
  const square = Math.abs(q.d - Math.abs(q.off)) <= MM;
  return square && q.s > tube.ends[0] + MM && q.s < tube.ends[1] - MM && q.d < tube.H - MM;
}

/**
 * A portal's room (PHP-363, PHP-372; the owner's "Yes, CSG", 2026-12-11):
 * the space of the roads that leave a face, taken out of the ground in
 * front of it as one room across all its levels (so no wall stands on a
 * road), at least the face's hole wide (the bore's inner width) and wide
 * enough to hold every level's drawn slab, from the face's slab's outer
 * surface outward along the frame level's way and the drawn decks
 * continuing it, for as long as the drawn ground stands in it (more than
 * THROUGH_GROUND_M over its floor, its lowest level's top, anywhere across).
 * Ground over a level's slab past its end wall is refused, naming it.
 * The room's plan is an opening (as the portal's own: a layer of the
 * ground partition at T0 to T2, slice.mjs); a wall stands on each side,
 * from under the ground to over it; a floor under the levels; and where
 * the room stops, an end wall across it, under the slabs. Every level's
 * slab runs through the room, in every row to its last (decks followed
 * straight on at a fork); one ending or starting inside it is refused,
 * naming it (a wall would stand across its road). A level is in the room
 * when a drawn deck continues it at this portal;
 * a level met by none (a ground road) is not, and a room over one is
 * refused. Returns { room } (null: no ground in the room) or { failure }.
 */
function portalRoom({ id, end, x, depth, levels, frame, hi, wall, plans, owners, groundAt, shell }) {
  const out = end === "start" ? [-x.d[0], -x.d[1]] : x.d;
  const used = new Set(levels.map((l) => l.key));
  // Each level's pieces: its own way (its drawn rows) and the decks continuing it outward, each as drawn: its plan's
  // slab and the rows of every structure roadway bearing a stretch of it (structure-file.mjs planStructures' owners:
  // a roadway draws its width, wider than the plan's class width; the Bay Bridge's decks into the island's tunnel).
  const borne = (key) => (owners.get(key) ?? []).map((o) => o.rows.filter((g) => g.m >= o.from && g.m <= o.to)).filter((r) => r.length >= 2);
  const reach = levels.map((l) => {
    const ends = [l.line[0], l.line.at(-1)];
    const e = ends.reduce((a, b) => ((b[0] - x.p[0]) * out[0] + (b[1] - x.p[1]) * out[1] > (a[0] - x.p[0]) * out[0] + (a[1] - x.p[1]) * out[1] ? b : a));
    const beyond = (e[0] - x.p[0]) * out[0] + (e[1] - x.p[1]) * out[1];
    const chain = chainFrom(plans, used, e === l.line[0] ? l.line[1] : l.line.at(-2), e, ROOM_MAX_M + ROOM_CLEAR_M);
    const pieces = [{ plan: l.plan, rows: [l.rows] }, ...chain.map((c) => ({ plan: c.plan, rows: [...c.plan.parts.map((part) => slabRows(c.plan, part)).filter((r) => r.length >= 2), ...borne(c.plan.key)] }))];
    return { l, e, chain, decked: chain.length > 0 || beyond > depth + MESH_GAP_M, pieces };
  });
  const inRoom = reach.filter((r) => r.decked);
  if (!inRoom.length) return { room: null };
  // The room's line: from the face's plane outward along the frame level (else the lowest decked one) and its chain.
  const lead = inRoom.find((r) => r.l === frame) ?? inRoom[0];
  const own = lead.l.line;
  const S = cumulative(own);
  const sFace = project(own, x.p).s;
  const toEnd = dist2(own[0], lead.e) <= JOIN_M ? -1 : 1;
  const ownBeyond = own.map((q, k) => ({ q, s: S[k] })).filter((v) => (toEnd > 0 ? v.s > sFace + MM : v.s < sFace - MM)).map((v) => v.q);
  const line = [x.p, ...(toEnd > 0 ? ownBeyond : ownBeyond.reverse()), ...lead.chain.flatMap((c) => c.line.slice(1))];
  const L = cumulative(line);
  // The rows: every ROOM_STEP_M from the face's slab's outer surface, and at the line's corners (mitred).
  const at = [];
  for (let t = depth; t < Math.min(L.at(-1), depth + ROOM_MAX_M + ROOM_CLEAR_M) - 1e-9; t += ROOM_STEP_M) at.push(t);
  for (let k = 1; k < L.length - 1; k += 1) if (L[k] > depth + 1e-6) at.push(L[k]);
  at.push(L.at(-1));
  at.sort((a, b) => a - b);
  const rowAt = (t) => {
    // The first row is the face's slab's outer surface, square across the tube's axis: the edge the tube's opening
    // ends on, the face's, read by both (squared on the room's own line where a deck leaves the face off the axis, it
    // left a wedge of ground standing between them: the island's east face, 2026-12-12).
    if (t === depth) return { t, p: [x.p[0] + depth * out[0], x.p[1] + depth * out[1]], d: out, n: [-out[1], out[0]], cos: 1 };
    let k = 1;
    while (k < line.length - 1 && L[k] < t - 1e-9) k += 1;
    const seg = (j) => {
      const l = L[j] - L[j - 1] || 1;
      return [(line[j][0] - line[j - 1][0]) / l, (line[j][1] - line[j - 1][1]) / l];
    };
    const a = seg(k);
    const tt = Math.max(0, Math.min(1, (t - L[k - 1]) / (L[k] - L[k - 1] || 1)));
    const p = [line[k - 1][0] + tt * (line[k][0] - line[k - 1][0]), line[k - 1][1] + tt * (line[k][1] - line[k - 1][1])];
    // At a corner, the bisector, the row stretched by 1/cos so its edges lie on the offset lines.
    const corner = Math.abs(t - L[k]) < 1e-6 && k < line.length - 1;
    const d = corner ? norm([a[0] + seg(k + 1)[0], a[1] + seg(k + 1)[1]]) : a;
    const n = [-d[1], d[0]];
    const cos = corner ? Math.max(0.5, n[0] * -a[1] + n[1] * a[0]) : 1;
    return { t, p, d, n, cos };
  };
  const pointAt = (row, u) => [row.p[0] + u * row.n[0], row.p[1] + u * row.n[1]];
  // A level's slab across a row: [u, u] (the union of its pieces' drawn rows there) and its top; null where none reaches.
  const levelAt = (r, row) => {
    let [lo, hi2, top] = [Infinity, -Infinity, null];
    for (const piece of r.pieces) {
      for (const rows of piece.rows) {
        const e = slabEdgesAcross(rows, row.p, row.n, { reach: MESH_GAP_M });
        if (!e) continue;
        [lo, hi2] = [Math.min(lo, e[0]), Math.max(hi2, e[1])];
        if (top == null) top = drawnTopAt(piece.plan, project(piece.plan.line, row.p).s);
      }
    }
    return top == null ? null : { edges: [lo, hi2], top };
  };
  const rows = [];
  let [lastIn, stop, cleared] = [-1, null, false];
  for (const t of at) {
    const row = rowAt(t);
    // The levels whose slab reaches this row: the room's floor is the lowest of them (every level reaches every row, below).
    const lv = inRoom.map((r) => levelAt(r, row));
    const here = lv.filter(Boolean);
    if (!here.length) {
      stop = `no level's drawn slab (${inRoom.map((r) => r.l.key).join(", ")}, or the decks continuing them) reaches its row ${round3(t)} m out`;
      break;
    }
    const half = hi / row.cos;
    const uL = Math.min(-half, ...here.map((v) => v.edges[0]));
    const uR = Math.max(half, ...here.map((v) => v.edges[1]));
    const floor = Math.min(...here.map((v) => v.top));
    const us = [];
    for (let u = uL; u < uR - 1e-9; u += ROOM_ACROSS_M) us.push(u);
    us.push(uR);
    // Ground stands in the room where it is more than THROUGH_GROUND_M over the floor anywhere across it: the
    // see-through's reading of ground over a road (drive-check.mjs groundOverSlabs), one reading for every slab (each
    // lies inside uL..uR, its top at the floor or over it). The island's east lower road ran 25 m under 0.3 to 0.5 m
    // of ground past the room at 0.5 m (the review of 2026-12-11).
    const has = us.some((u) => {
      const h = groundAt(pointAt(row, u));
      return h != null && h > floor + THROUGH_GROUND_M;
    });
    // Kept only where both its edges move on past the last kept row's (a tight turn's inside: rows that cross).
    const prev = rows.at(-1);
    const on = (a, b) => (b[0] - a[0]) * prev.d[0] + (b[1] - a[1]) * prev.d[1];
    const kept = !prev || (on(pointAt(prev, prev.uL), pointAt(row, uL)) >= 0.05 && on(pointAt(prev, prev.uR), pointAt(row, uR)) >= 0.05);
    if (kept) rows.push({ ...row, uL, uR, floor, levels: lv, has });
    if (has && kept) lastIn = rows.length - 1;
    if (t - depth > ROOM_MAX_M && has) return { failure: `the drawn ground stands in the room of the roads leaving the face more than ROOM_MAX_M (${ROOM_MAX_M} m) out (at ${round3(t)} m along ${lead.l.key} and the decks continuing it, ${pointAt(row, 0).map(round3).join(", ")}): a room that long is a cutting of its own (docs/STRUCTURES.md, A portal's room)` };
    if ((lastIn < 0 && t - depth >= ROOM_CLEAR_M) || (lastIn >= 0 && t - rows[lastIn].t >= ROOM_CLEAR_M)) {
      cleared = true;
      break;
    }
  }
  if (lastIn < 0) return { room: null };
  if (!stop && !cleared) stop = `its line (${lead.l.key} and the decks continuing it) ends ${round3(L.at(-1))} m from the face`;
  // The room ends one row after the last with ground in it, or at its last row where it is stopped.
  const kept = rows.slice(0, stop ? rows.length : Math.min(lastIn + 2, rows.length));
  if (kept.length < 2) return { failure: `the drawn ground stands in the room of the roads leaving the face, and ${stop ?? "the room's line ends"} within ${round3(ROOM_STEP_M)} m of the face: no room can be cut (docs/STRUCTURES.md, A portal's room)` };
  // A level not in the room (met by no drawn deck: a ground road) under its floor would be opened with it.
  for (const r of reach.filter((v) => !v.decked)) {
    const t0 = drawnTopAt(r.l.plan, project(r.l.plan.line, r.e).s);
    if (t0 < Math.min(...kept.map((g) => g.floor)) - MM) return { failure: `the drawn ground stands in the room of the roads leaving the face, and the level ${r.l.key} under them is met by no drawn deck there (a ground road): a room cannot be opened over a road drawn in the ground (docs/STRUCTURES.md, A portal's room)` };
  }
  // Every row outside the shell (its middle and both edges): the room stands in front of the face, never in the bore.
  for (const g of kept) {
    const inside = [g.uL, 0, g.uR].map((u) => pointAt(g, u)).find((q) => inShellPlan(shell, q));
    if (inside) return { failure: `the room's row ${round3(g.t)} m out from the face stands inside the shell at ${inside.map(round3).join(", ")} (its line turns back over the bore): a room stands in front of its face (docs/STRUCTURES.md, A portal's room)` };
  }
  // A wall across the room at row g, a wall thick outward, over [uL - wall, uR + wall]: its top topOf(u), no higher than
  // MIN_SLAB_M under the top of each slab in `under` ([{ edges, top }]) over u; its runs over `bottom`.
  const across = (g, bottom, topOf, under) => {
    const us = [];
    for (let u = g.uL - wall; u < g.uR + wall - 1e-9; u += ROOM_ACROSS_M) us.push(u);
    us.push(g.uR + wall);
    for (const v of under) us.push(v.edges[0] - MM, v.edges[0], v.edges[1], v.edges[1] + MM);
    const sorted = [...new Set(us.filter((u) => u >= g.uL - wall - 1e-9 && u <= g.uR + wall + 1e-9).map((u) => Math.round(u * 1e4) / 1e4))].sort((a, b) => a - b);
    return { row: g, bottom, profile: sorted.map((u) => [u, under.reduce((z, v) => (u >= v.edges[0] && u <= v.edges[1] ? Math.min(z, v.top - MIN_SLAB_M) : z), topOf(u))]) };
  };
  // Every level's slab runs through the room, in every row to its last. A slab ending or starting inside it is refused
  // by name: a floor stepping there, or an end wall, would stand across that road, and no stacked portal measured has
  // one (the island's two mouths: both levels run through once the east lower road is drawn, PHP-363).
  for (const [m, r] of inRoom.entries()) {
    const k = kept.findIndex((g) => !g.levels[m]);
    if (k >= 0) return { failure: `the drawn slab of ${r.l.key}${r.chain.length ? ` (and the decks continuing it, ${r.chain.map((c) => c.plan.key).join(", ")})` : ""} ends inside the room of the roads leaving the face (not in its row ${round3(kept[k].t)} m out): a level's slab runs through its room, never ended by a wall across its road (docs/STRUCTURES.md, A portal's room)` };
  }
  const endRow = kept.at(-1);
  const after = { ...endRow, p: [endRow.p[0] + wall * endRow.d[0], endRow.p[1] + wall * endRow.d[1]] };
  // Each level's slab past the end wall (its own drawn rows and its decks', out to the room's longest reach from the
  // face), read across every ROOM_ACROSS_M: ground standing over it (more than THROUGH_GROUND_M, as in the room) is
  // refused, naming it: its road would run into the hill (the room is not run on past a dip to it; the review of
  // d28980dc, a room run through a 21 m deep valley to a knoll).
  const reachM = depth + ROOM_MAX_M + ROOM_CLEAR_M;
  for (const r of inRoom) {
    for (const piece of r.pieces) {
      for (const slab of piece.rows) {
        for (const g of slab) {
          const c = [(g.l[0] + g.r[0]) / 2, (g.l[1] + g.r[1]) / 2];
          if ((c[0] - after.p[0]) * endRow.d[0] + (c[1] - after.p[1]) * endRow.d[1] <= MM || dist2(c, x.p) > reachM) continue;
          const w = dist2(g.l, g.r);
          for (let k = 0; k <= Math.ceil(w / ROOM_ACROSS_M); k += 1) {
            const f = Math.min(1, (k * ROOM_ACROSS_M) / (w || 1));
            const q = [g.l[0] + f * (g.r[0] - g.l[0]), g.l[1] + f * (g.r[1] - g.l[1])];
            const h = groundAt(q);
            if (h != null && h > g.zTop + THROUGH_GROUND_M) return { failure: `the room of the roads leaving the face ends ${round3(endRow.t)} m out (${stop ?? "the ground leaves it"}), and the drawn ground stands ${round3(h - g.zTop)} m over the slab of ${r.l.key}${piece.plan.key === r.l.key ? "" : ` (the deck ${piece.plan.key} continuing it)`} past its end wall (at ${q.map(round3).join(", ")}): its road would run into the ground past the room's end wall (docs/STRUCTURES.md, A portal's room)` };
          }
        }
      }
    }
  }
  // The end wall: across the room's last row, out by a wall's thickness, over the ground there by ROOM_LIP_M, under
  // every level's slab there.
  const groundEnd = (u) => Math.max(...[endRow, after].map((g) => groundAt(pointAt(g, u)) ?? -Infinity));
  const endBottom = Math.min(endRow.floor - ROOM_FLOOR_M, ...[endRow.uL - wall, endRow.uR + wall].map((u) => groundEnd(u) - ROOM_UNDER_M).filter(Number.isFinite));
  const endWall = across(endRow, endBottom, (u) => Math.max(groundEnd(u), endRow.floor) + ROOM_LIP_M, endRow.levels);
  // Each side's wall at each row: over the ground at its faces and middle by ROOM_LIP_M, its bottom under it by ROOM_UNDER_M (and under the floor).
  for (const g of kept) {
    g.walls = [1, -1].map((side) => {
      const [a, b] = side > 0 ? [g.uR, g.uR + wall] : [g.uL - wall, g.uL];
      const hs = [a, (a + b) / 2, b].map((u) => groundAt(pointAt(g, u))).filter((h) => h != null);
      return { a, b, top: Math.max(g.floor, ...hs) + ROOM_LIP_M, bottom: Math.min(g.floor - ROOM_FLOOR_M, ...hs.map((h) => h - ROOM_UNDER_M)) };
    });
  }
  // The room already encloses the slabs it follows. Leave a dip for
  // review if another deck crosses the wall, including a fork.
  const crossings = [];
  for (const plan of plans) {
    if (used.has(plan.key) || !drawnPlan(plan)) continue;
    for (const strip of [...plan.parts.map((part) => slabRows(plan, part)), ...borne(plan.key)]) {
      for (let i = 1; i < strip.length; i++) {
        const a = strip[i - 1], b = strip[i];
        crossings.push({ ring: [a.l, a.r, b.r, b.l], top: Math.min(a.zTop, b.zTop) });
      }
    }
  }
  const touches = (wall, slab) => pointInRing(wall[0], slab) || pointInRing(slab[0], wall)
    || wall.some((p, i) => slab.some((q, j) => segmentsIntersect(p, wall[(i + 1) % 4], q, slab[(j + 1) % 4])));
  // The slabs crossing side's wall between row k and the next.
  const crossing = (side, k) => {
    const edge = (r) => [pointAt(r, r.walls[side].a), pointAt(r, r.walls[side].b)];
    const panel = [...edge(kept[k]), ...edge(kept[k + 1]).reverse()];
    return crossings.filter((slab) => touches(panel, slab.ring));
  };
  const wall_edits = [0, 1].flatMap((side) => bridgeDips(kept, side, 2 * hi, (i, j) => {
    for (let k = i; k < j; k++) if (crossing(side, k).length) return true;
    return false;
  }));
  // Where a deck crosses a side wall (a way forking off through it), the wall stops just under its slab's top, never
  // across its road: no lower, as the panel runs on beside the slab, where it holds the ground's edge.
  for (const side of [0, 1]) {
    const under = kept.slice(1).map((_, k) => crossing(side, k));
    for (const [k, slabs] of under.entries()) {
      for (const w of [kept[k].walls[side], kept[k + 1].walls[side]]) {
        for (const slab of slabs) if (slab.top - ROOM_SHOULDER_M > w.bottom + MM) w.top = Math.min(w.top, slab.top - ROOM_SHOULDER_M);
      }
    }
  }
  const room = {
    id: `opening:${id}:room`, end, levels: inRoom.map((r) => r.l.key), line: lead.l.key, length_m: round3(endRow.t - kept[0].t),
    ends: stop ? "wall" : "open", why: stop,
    rows: kept, wall, wall_edits, crossWalls: [endWall],
  };
  // Its opening: out to its walls' outer faces and its end wall's, so the ground's cut edge lies where the walls stand
  // over it by ROOM_LIP_M, never on the floor's or a slab's edge (there the drawn ground stood over both: specks at
  // the island's room walls, 5 to 7 m over, and at TF3's end, 2026-12-11).
  room.opening = { id: room.id, end, s: [round3(kept[0].t), round3(endRow.t)], polygon: [[...kept.map((g) => pointAt(g, g.walls[0].b)), pointAt(after, endRow.walls[0].b), pointAt(after, endRow.walls[1].a), ...kept.slice().reverse().map((g) => pointAt(g, g.walls[1].a))]] };
  return { room };
}

/**
 * A room's solids (portalRoom): its floor, its two walls and its end
 * wall, each closed and outward, the decks' layout. outer, inner: the
 * tube's colours (its faces into the room inner).
 */
export function roomSolids(room, outer, inner) {
  const solids = [];
  const { rows, wall } = room;
  const box = (u0, u1, z0, z1) => [[u0, z0], [u1, z0], [u1, z1], [u0, z1]];
  const swept = (list, polyAt) => list.map((g) => ({ p: g.p, d: g.d, n: g.n, cos: 1, poly: polyAt(g) }));
  // Edges in order: bottom, right (+u), top, left (-u).
  solids.push(sweep(swept(rows, (g) => box(g.uL, g.uR, g.floor - ROOM_FLOOR_M, g.floor - ROOM_SHOULDER_M)), { edgeColour: [outer, outer, inner, outer], capColour: outer }));
  for (const side of [0, 1]) {
    const cap = (r) => rows[r - 1].walls[side].raised || rows[r].walls[side].raised ? FACE_COLOUR : outer;
    const panels = swept(rows, (g) => {
      const w = g.walls[side];
      return box(w.a, w.b, w.bottom, w.top);
    });
    const edgeColour = side === 0 ? [outer, outer, cap, inner] : [outer, inner, cap, outer];
    solids.push(sweep(panels, { edgeColour, capColour: outer }));
  }
  // Each wall across: its profile's runs over its bottom, each a prism a wall thick outward.
  for (const { row, bottom, profile } of room.crossWalls) {
    let run = [];
    const flush = () => {
      if (run.length >= 2) solids.push(prism(row, [[run[0][0], bottom], [run.at(-1)[0], bottom], ...run.slice().reverse()], wall, inner));
      run = [];
    };
    for (const q of unbent(profile)) {
      if (q[1] > bottom + MM) run.push(q);
      else flush();
    }
    flush();
  }
  return solids;
}

// --- See-through classes ------------------------------------------------------

/**
 * The see-through spots by class (drive-check.mjs groundOverSlabs; the
 * review of 2026-12-10, so a new spot shows among the standing ones):
 * "roof", a tube's roof under the hill (the spot's highest point inside
 * its shell, between its ends within its half width H, at the shell's top
 * within THROUGH_GROUND_M; anything else there, or beside the shell along
 * its length, is other); "approach", past every tube's ends, within a
 * tube's H of a level's way or of a way meeting one at an end (ways:
 * [{ key, line }], the map's); "other", anything else. Returns spot ->
 * class.
 */
export function seeThroughClasses(tubes, ways) {
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < MM;
  const near = tubes.map((t) => {
    const ends = t.levels.flatMap((l) => [l.line[0], l.line.at(-1)]);
    const meeting = ways.filter((w) => ends.some((e) => same(e, w.line[0]) || same(e, w.line.at(-1)))).map((w) => w.line);
    return { t, lines: [...t.levels.map((l) => l.line), ...meeting] };
  });
  return (spot) => {
    for (const { t } of near) {
      const q = project(t.frame.line, spot.at);
      // Square across the frame's line (not past its ends) within the tube's ends: in its shell, or beside it along its length.
      const across = Math.abs(q.d - Math.abs(q.off)) <= MM && q.s >= t.ends[0] - MM && q.s <= t.ends[1] + MM;
      if (across && q.d <= t.H + MM) return Math.abs(spot.top_m - roofTopAt(t, q.s)) <= THROUGH_GROUND_M ? "roof" : "other";
      if (across) return "other";
    }
    return near.some(({ t, lines }) => lines.some((l) => project(l, spot.at).d <= t.H + MM)) ? "approach" : "other";
  };
}

/** How far a see-through spot may lie from a drawn road's line to be named
 * by it (a slab is at most about 30 m wide). */
export const ROOM_NAME_REACH_M = 30;

/** The least height the ground must stand over a drawn road's slab to fail
 * the build: 0.5 m. Measured on a main build (2026-12-11): about 19 road
 * reasons, 12 of them only 0.05 to 0.29 m over, mostly single 0.25 m² cells
 * no player can tell from the road, and nothing between 0.29 and 0.76 m; the
 * real cases stand 0.76 m and more over. A spot under it is dropped, not
 * listed: a check fails or says nothing (the harness plan abolishes "listed,
 * not failing"). */
export const ROOM_MIN_OVER_M = 0.5;

/**
 * The ground in a drawn road's room (the harness plan, item 2b; the
 * step-back of 2026-12-10, section 5): every see-through spot outside a
 * tube's shell (class "approach" or "other"; seeThroughClasses) fails the
 * build, named by the drawn road whose line lies nearest (ways: [{ key, line
 * }], the drawn decks'), its spots joined: [{ key, over_m (the most), at,
 * top_m, cell (where the ground stands most over), area_m2, spots, text }],
 * by key. A roof spot is the shell's own and is not named; an unclassed
 * spot is refused; a spot with no road within ROOM_NAME_REACH_M is named
 * so, never dropped. A spot over its slab by less than ROOM_MIN_OVER_M is
 * dropped (it is classed first: an unclassed one is refused at any height).
 */
export function groundInRoadRoom(spots, ways) {
  const by = new Map();
  for (const x of spots) {
    if (x.class == null) throw new Error(`a see-through spot at ${x.at.join(", ")} is not classed (no tube plan read): the ground in a road's room cannot be told from a shell's roof`);
    if (x.class === "roof" || x.over_m < ROOM_MIN_OVER_M) continue;
    let best = null;
    for (const w of ways) {
      const d = project(w.line, x.at).d;
      if (d <= ROOM_NAME_REACH_M && (!best || d < best.d)) best = { key: w.key, d };
    }
    const key = best?.key ?? `(no drawn road within ${ROOM_NAME_REACH_M} m)`;
    if (!by.has(key)) by.set(key, []);
    by.get(key).push(x);
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([key, list]) => {
    const top = list.reduce((a, b) => (b.over_m > a.over_m ? b : a));
    const area = Math.round(list.reduce((n, x) => n + x.area_m2, 0) * 100) / 100;
    return {
      key, over_m: top.over_m, at: top.at, top_m: top.top_m, cell: top.cell, area_m2: area, spots: list.length,
      text: `ground in a drawn road's room: ${key}: the drawn ground stands up to ${top.over_m} m over its slab's top (${top.top_m} m) at ${top.at.join(", ")} (${top.cell}), ${list.length} spot${list.length === 1 ? "" : "s"}, ${area} m² in all, outside every tube's shell (docs/DRIVE-CHECK.md, See-through)`,
    };
  });
}

// --- The solids ---------------------------------------------------------------

// A wall's top profile [[u, z]] without its points within MM of the straight
// line between the points kept either side: the ground read every 0.5 m wobbles
// by fractions of a millimetre, and a near-straight run of them, rounded to
// 0.1 mm as the solid is written, triangulates into slivers turned the wrong
// way (the island's east end wall, 2026-12-11: z 52.1766 to 52.177 over 1 m).
function unbent(profile) {
  const out = [profile[0]];
  for (let k = 1; k < profile.length - 1; k += 1) {
    const [a, q, b] = [out.at(-1), profile[k], profile[k + 1]];
    const z = a[1] + ((b[1] - a[1]) * (q[0] - a[0])) / (b[0] - a[0]);
    if (Math.abs(q[1] - z) > MM) out.push(q);
  }
  out.push(profile.at(-1));
  return out;
}

// A solid from rows of sections swept along: each row { p, d, n, cos, poly
// [[u, z]] counter-clockwise in (u, z), colours per edge }; caps at both
// ends in the cap colour. Positions world [x, height, -y].
function sweep(rows, { edgeColour, capColour }) {
  const positions = [];
  const groups = new Map();
  const group = (c) => {
    const key = c.join();
    if (!groups.has(key)) groups.set(key, { colour: c, triangles: [] });
    return groups.get(key);
  };
  const vertex = (row, [u, z]) => positions.push([row.p[0] + (u / row.cos) * row.n[0], z, -(row.p[1] + (u / row.cos) * row.n[1])].map((v) => Math.round(v * 10000) / 10000)) - 1;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tri = (colour, a, b, c, out) => {
    const n = cross(sub(positions[b], positions[a]), sub(positions[c], positions[a]));
    if (Math.hypot(...n) < 1e-12) return;
    group(colour).triangles.push(n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0 ? [a, b, c] : [a, c, b]);
  };
  const ids = rows.map((row) => row.poly.map((q) => vertex(row, q)));
  const m = rows[0].poly.length;
  for (let r = 1; r < rows.length; r += 1) {
    for (let e = 0; e < m; e += 1) {
      const [qa, qb] = [rows[r].poly[e], rows[r].poly[(e + 1) % m]];
      // The edge's outward normal in (u, z): right of its direction, the polygon counter-clockwise.
      const [nu, nz] = [qb[1] - qa[1], -(qb[0] - qa[0])];
      const n = rows[r].n;
      const out = [nu * n[0], nz, -nu * n[1]];
      const [a, b, c, d] = [ids[r - 1][e], ids[r - 1][(e + 1) % m], ids[r][(e + 1) % m], ids[r][e]];
      const colour = typeof edgeColour[e] === "function" ? edgeColour[e](r) : edgeColour[e];
      tri(colour, a, b, c, out);
      tri(colour, a, c, d, out);
    }
  }
  for (const [r, sign] of [[0, -1], [rows.length - 1, 1]]) {
    const d = rows[r].d;
    const out = [sign * d[0], 0, -sign * d[1]];
    for (let k = 1; k + 1 < m; k += 1) tri(capColour, ids[r][0], ids[r][k], ids[r][k + 1], out);
  }
  return { positions, groups: [...groups.values()] };
}

// The rows the shell is drawn at: the frame way's plan stations in the
// part's range, one within MESH_GAP_M of the last kept making none (as a
// deck's slab rows), mitred at each.
function shellRows(tube) {
  const { frame, ends } = tube;
  const st = frame.plan.stations.filter((x) => x.s >= ends[0] - MM && x.s <= ends[1] + MM);
  const kept = [st[0]];
  for (let k = 1; k < st.length; k += 1) {
    const x = st[k];
    if (k < st.length - 1 && (x.s - kept.at(-1).s < MESH_GAP_M || st.at(-1).s - x.s < MESH_GAP_M)) continue;
    kept.push(x);
  }
  const sections = kept.map((x) => {
    const sec = tube.sectionOf(x.s);
    return { ...sec, s: x.s };
  });
  return sections.map((x, k) => {
    const before = k > 0 ? norm(sub2(x.p, sections[k - 1].p)) : null;
    const after = k < sections.length - 1 ? norm(sub2(sections[k + 1].p, x.p)) : null;
    const d = before && after ? norm([before[0] + after[0], before[1] + after[1]]) : before ?? after;
    const n = [-d[1], d[0]];
    const cos = before && after ? Math.max(0.5, n[0] * -before[1] + n[1] * before[0]) : 1;
    return { ...x, d, n, cos };
  });
}
const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const norm = (v) => {
  const l = Math.hypot(v[0], v[1]);
  return [v[0] / l, v[1] / l];
};

/**
 * A planned tube's solids (planTubes' tube, its sectionOf set): the walls,
 * the roof, each level's floor under its roadway (the invert under the
 * lowest; the slab between two levels), the shoulders beside each
 * roadway's slab up to its top, and the two stand-in faces. Each a closed
 * solid { positions, groups: [{ colour, triangles }] }, the decks' layout.
 */
export function tubeSolids(tube) {
  const { part, hi, H } = tube;
  const [outer, inner] = [hex(part.colour), hex(part.inner_colour)];
  const rows = shellRows(tube);
  const solids = [];
  // A component: its section at each row (four corners, counter-clockwise), the colour of each edge.
  const add = (polyAt, edgeColour) => {
    const swept = rows.map((x) => ({ ...x, poly: polyAt(x) }));
    if (swept.some((x) => !x.poly)) return;
    solids.push(sweep(swept, { edgeColour, capColour: outer }));
  };
  const box = (u0, u1, z0, z1) => (u1 - u0 > MM && z1 - z0 > MM ? [[u0, z0], [u1, z0], [u1, z1], [u0, z1]] : null);
  // Edges in order: bottom, right (+u), top, left (-u).
  add((x) => box(hi, H, x.bottom, x.top), [outer, outer, outer, inner]);
  add((x) => box(-H, -hi, x.bottom, x.top), [outer, inner, outer, outer]);
  add((x) => box(-hi, hi, x.levels.at(-1).top + x.levels.at(-1).clear, x.top), [inner, inner, outer, inner]);
  tube.levels.forEach((_, k) => {
    add((x) => box(-hi, hi, k === 0 ? x.bottom : x.levels[k - 1].top + x.levels[k - 1].clear, x.levels[k].top - x.levels[k].thickness), [k === 0 ? outer : inner, inner, inner, inner]);
    add((x) => (x.levels[k].edges[1] < hi - MM ? box(x.levels[k].edges[1], hi, x.levels[k].top - x.levels[k].thickness, x.levels[k].top) : null), [inner, inner, inner, inner]);
    add((x) => (x.levels[k].edges[0] > -hi + MM ? box(-hi, x.levels[k].edges[0], x.levels[k].top - x.levels[k].thickness, x.levels[k].top) : null), [inner, inner, inner, inner]);
  });
  for (const face of tube.faces) solids.push(faceSolid(face, face.end === "start" ? -1 : 1, face.portal.colour ? hex(face.portal.colour) : FACE_COLOUR));
  for (const room of tube.rooms ?? []) solids.push(...roomSolids(room, outer, inner));
  return solids;
}

// A stand-in face: its outline less a hole for each level (the inner
// width, from the level's top up its clear height), a slab `depth` thick
// standing in front of the face's plane (outward along the axis).
/**
 * A face's plan footprint, across its outline's whole width (u): from its
 * slab's outer surface (its plane outward by its depth) back behind its
 * plane as far as its end's opening is cut (the opening's s; none, its
 * plane), so a map wall is cut where the ground is opened and under the
 * slab, nowhere else (the lead, 2026-12-10: the island's east headwall runs
 * slantwise, up to 0.3 m behind the face's plane, across the upper road).
 * Plan [x, y] points. The map's walls it holds are cut there as a piece's
 * are (docs/STRUCTURES.md, A tube; docs/PIECES.md, What it replaces).
 */
export function faceFootprint({ x, portal, end }, opening) {
  const sign = end === "start" ? -1 : 1;
  const out = sign * portal.depth;
  const back = opening ? opening.s[end === "start" ? 1 : 0] - x.s : 0;
  const us = portal.outline.map((q) => q[0]);
  const [u0, u1] = [Math.min(...us), Math.max(...us)];
  const at = (u, t) => [x.p[0] + u * x.n[0] + t * x.d[0], x.p[1] + u * x.n[1] + t * x.d[1]];
  return [at(u0, back), at(u1, back), at(u1, out), at(u0, out)];
}

// A prism: a ring in (u, height) across plan point p (u along n), drawn
// from p out `depth` along d; closed, outward (earcut for its two caps).
function prism({ p, d, n }, ring, depth, colour) {
  return faceSolid({ x: { p, d, n, frameTop: 0 }, portal: { outline: ring, depth }, holes: [] }, 1, colour);
}

function faceSolid({ x, portal, holes }, out, colour = FACE_COLOUR) {
  const signed = (ring) => ring.reduce((sum, p, k) => sum + p[0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * p[1], 0) / 2;
  const ccw = (ring, want) => ((signed(ring) > 0) === want ? ring : [...ring].reverse());
  const rings = [ccw(portal.outline, true), ...holes.map((h) => ccw(h, false))];
  const flat = rings.flat();
  const holeStarts = [];
  let n = rings[0].length;
  for (const h of rings.slice(1)) {
    holeStarts.push(n);
    n += h.length;
  }
  const tris = earcut(flat.flat(), holeStarts, 2);
  const positions = [];
  const at = ([u, dz], t) => [x.p[0] + u * x.n[0] + t * x.d[0], x.frameTop + dz, -(x.p[1] + u * x.n[1] + t * x.d[1])].map((v) => Math.round(v * 10000) / 10000);
  const depth = portal.depth * out;
  const back = flat.map((q) => positions.push(at(q, 0)) - 1);
  const front = flat.map((q) => positions.push(at(q, depth)) - 1);
  const triangles = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tri = (a, b, c, o) => {
    const nn = cross(sub(positions[b], positions[a]), sub(positions[c], positions[a]));
    if (Math.hypot(...nn) < 1e-12) return;
    triangles.push(nn[0] * o[0] + nn[1] * o[1] + nn[2] * o[2] >= 0 ? [a, b, c] : [a, c, b]);
  };
  const axis = [x.d[0] * out, 0, -x.d[1] * out];
  for (let k = 0; k < tris.length; k += 3) {
    tri(front[tris[k]], front[tris[k + 1]], front[tris[k + 2]], axis);
    tri(back[tris[k]], back[tris[k + 1]], back[tris[k + 2]], axis.map((v) => -v));
  }
  let base = 0;
  for (const ring of rings) {
    for (let k = 0; k < ring.length; k += 1) {
      const [i, j] = [base + k, base + ((k + 1) % ring.length)];
      const [qa, qb] = [ring[k], ring[(k + 1) % ring.length]];
      const [nu, nz] = [qb[1] - qa[1], -(qb[0] - qa[0])];
      const o = [nu * x.n[0], nz, -nu * x.n[1]];
      tri(back[i], back[j], front[j], o);
      tri(back[i], front[j], front[i], o);
    }
    base += ring.length;
  }
  return { positions, groups: [{ colour: [...colour], triangles }] };
}

// --- The hand-over --------------------------------------------------------------

/**
 * A piece's solids standing inside a tube's shell (the hand-over: a tube
 * draws its portal's face and lining itself, so a piece made before it
 * must give them up; the lead, 2026-12-09, Q9). tubes: planTubes' tubes;
 * pieces: read pieces (pieces.mjs readPiece: { id, solids: [{ name, ... }] }
 * in the place's world x, z), each solid meshed by itself (pieceMesh).
 * Returns a failure per such solid, naming the piece, the solid, the
 * structure file and the part, and a point of the solid inside the shell.
 * A solid is sampled on a STEP_M grid over its box, each point inside it
 * (a ray up crossing its triangles an odd number of times) and strictly
 * inside a shell.
 */
export function piecesInShells(tubes, pieces) {
  const STEP_M = 0.25;
  const failures = [];
  for (const piece of pieces) {
    // A piece's solids are optional, as the pieces read them (pieces.mjs: solids ?? []).
    for (const solid of piece.solids ?? []) {
      const mesh = pieceMesh({ ...piece, solids: [solid] });
      const tris = mesh.groups.flatMap((g) => g.triangles).map((t) => t.map((v) => mesh.positions[v]));
      const [xs, ys, zs] = [0, 1, 2].map((a) => mesh.positions.map((p) => p[a]));
      const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)];
      // Inside the solid: a ray from (x, y, z) up (world y) crossing its triangles an odd number of times.
      const inSolid = (x, y, z) => tris.reduce((n, [a, b, c]) => {
        const den = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
        if (Math.abs(den) < 1e-12) return n;
        const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / den;
        const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) return n;
        return l1 * a[1] + l2 * b[1] + l3 * c[1] > y ? n + 1 : n;
      }, 0) % 2 === 1;
      let found = null;
      for (const tube of tubes) {
        const pb = tube.samples.flatMap((x) => [-tube.H, tube.H].map((u) => [x.p[0] + u * x.n[0], x.p[1] + u * x.n[1]]));
        if (Math.max(...pb.map((p) => p[0])) < box[0] || Math.min(...pb.map((p) => p[0])) > box[1] || Math.max(...pb.map((p) => -p[1])) < box[4] || Math.min(...pb.map((p) => -p[1])) > box[5]) continue;
        // The grid's points off the box's faces by a hundredth of a step (a ray along a face is no crossing).
        for (let x = box[0] + STEP_M / 100; x < box[1] && !found; x += STEP_M) {
          for (let z = box[4] + STEP_M / 100; z < box[5] && !found; z += STEP_M) {
            const q = project(tube.frame.line, [x, -z]);
            if (q.s <= tube.ends[0] + MM || q.s >= tube.ends[1] - MM || Math.abs(q.off) >= tube.H - MM) continue;
            const sec = tube.sectionOf(q.s);
            for (let y = Math.max(box[2], sec.bottom) + STEP_M / 100; y < Math.min(box[3], sec.top) && !found; y += STEP_M) {
              if (inSolid(x, y, z)) found = { tube, at: [x, -z, y], s: q.s, u: q.off };
            }
          }
        }
        if (found) break;
      }
      if (found) {
        const { tube, at, s, u } = found;
        failures.push(`piece ${piece.id}: its solid "${solid.name}" stands inside the shell of ${tube.file.id}: parts (${tube.part.id}) tube (at ${at.map(round3).join(", ")}: s ${round3(s)} along ${tube.frame.key}, u ${round3(u)}): the tube draws its portals' faces and its lining; a piece hands them over (delete its solids there, docs/STRUCTURES.md, A tube)`);
      }
    }
  }
  return failures;
}
