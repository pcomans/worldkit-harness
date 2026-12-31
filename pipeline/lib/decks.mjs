// Decks: ground over ground (docs/DECKS.md). A bridge's, a ramp's or a
// viaduct's deck is drawn as its own plain slab, never as ground: the
// ground under it stays one height per point and never reads a deck.
//
// Two halves:
// - The derive step (pipeline/derive-decks.mjs, beside the roof heights'):
//   reads a survey's point cloud once, and for every mapped structure way
//   (structures.mjs: a bridge, a deck, an approach; not a tunnel) files, per
//   station every STATION_M along it in the place, what the survey holds
//   over its drawn width: the bridge-deck class's returns (their median and
//   spread) and the ground's; and which 1 m cells of a corridor round it
//   have no ground return at all (where the bare-earth survey under the
//   deck is the survey's own interpolation, not a measurement).
// - The build (build-slice.mjs): each deck's top heights from the
//   measurement where it passes the trust rules, else by the stated guess
//   rule (its ends at the ground road they meet, straight between, raised to
//   clear the ways mapped under it); every deck listed with what is
//   measured and what is a guess, every deck standing over the ground
//   listed as unsupported (needs design), and a smear of the survey under a
//   deck (rising towards it where no ground return was read) listed with
//   both numbers.
//
// Nothing here invents a support, an abutment, a parapet or a thickness:
// the slab's thickness is a stated plain value (DECK_THICKNESS_M), drawn
// so a deck is not paper; what a bridge looks like is listed for a
// designer working from photos.

import { createHash } from "node:crypto";

import { classify, parseMetres, roadType, ROAD_CLASSES, structureWidth } from "./classify.mjs";
import { requireVertical } from "./datum.mjs";
import { distanceToLine, lineCrossings, pointInMultiPolygon } from "./geometry.mjs";
import { CLEARANCE_PATH_M, limitsFor } from "./road-limits.mjs";
import { sliceDraws } from "./slice-draws.mjs";
import { tilePoint } from "./tile-meshes.mjs";
import { invariant, round3 } from "./util.mjs";
import { BoxIndex } from "./way-geometry.mjs";

export const DECKS_FILE = "decks.json";
export const DECKS_FORMAT = "world-harness/decks";
// The measuring method's version: a change of what a station holds or how
// it is read is a new version. Version 2 added the readings along the road
// beyond each deck end (beyond), version 3 the ground roads between two
// decks (stretchesBetween), numbered 4 (an unmerged branch and files on
// disk already use 3 for other contents), version 5 the plan frame on the
// WGS84 ellipsoid (projection.mjs; a file's plan line digests and cells were
// measured in its method's frame), version 6 read in the place's grid cells,
// land and sea, as the build plans a deck (place-cells.mjs; version 5 read the
// outline only, so a deck over a sea area's cells has no stations there and
// would be drawn as a guess). Version 7 also separates a dense upper
// walking surface from lower ground on mapped footbridges, version 8 reads the
// walkways the map raises and names no bridge (raisedWays). Only this version is read: a file of any other
// stops the build, named, with the command that derives the decks again
// (decksMethodRefused; docs/DECKS.md, The derive step).
export const DECK_METHOD_VERSION = 9;
const DERIVE_DECKS_COMMAND = "node pipeline/derive-decks.mjs <place.json> <point-cloud-folder> --survey=<survey.json>";

/** Why a decks file of another method than DECK_METHOD_VERSION is refused (naming it by label), or null. */
export function decksMethodRefused(body, label) {
  const version = body?.method?.version;
  return version === DECK_METHOD_VERSION ? null : `${label}: decks of method version ${version}; this harness reads method version ${DECK_METHOD_VERSION} only: derive the decks again (${DERIVE_DECKS_COMMAND})`;
}

// --- What is read (the derive step) ----------------------------------------

// Stations every this far along a deck's line (and at its ends and its
// shared nodes); each is read over ±STATION_M / 2 along and the way's
// drawn half width across.
export const STATION_M = 2;
// The bridge-deck class (ASPRS 17) and the ground classes (2, and 20,
// ignored ground). Noise (7, 18) and withheld returns are never read.
export const DECK_CLASSES = Object.freeze([17]);
export const DECK_GROUND_CLASSES = Object.freeze([2, 20]);
// The corridor whose ground cells are read: the way's half width and this
// much more either side (the survey's hump under a low deck reached 3 to
// 4 m past its side on the first test place).
export const SEEN_MARGIN_M = 10;

// --- Trust (the build) ------------------------------------------------------
//
// Each is a chosen value, fitted on ONE place (the first test place,
// 2,277 stations along 30 mapped structure ways, a survey of 2023): a known
// weak point until other places are measured.

// A station's deck is measured with at least this many deck returns per
// square metre of its strip (the test place: median 96, 10th percentile 64).
export const MIN_DECK_DENSITY = 10;
// One level: the deck returns' 90th less 10th percentile at most this; more
// is two decks over each other or a deck crossing it (flagged "stacked",
// not measured: separating them is not done). The test place: median 0.1 m,
// over 0.5 m at 2.8 % of stations.
export const STACKED_M = 1;
// A grade a car can drive: a station standing off both its neighbouring
// deck stations, the same way, by more than this grade over the distance
// to each is a spike, not measured.
export const DECK_GRADE = 0.15;
// A station with no deck return at all and at least this many ground
// returns per square metre, in a run of such stations from an end of the
// way, is the road on the ground (measured), not a deck.
export const MIN_GROUND_DENSITY = 5;
// A deck all of whose stations in the place are on the ground (this share
// of them at least, and no station of a deck) is drawn as a ground road.
export const ON_GROUND_SHARE = 0.8;
// ... and at least this many stations of it in the place (a footbridge of
// one or two stations is too short to tell).
export const ON_GROUND_MIN_STATIONS = 5;
// Measured stations this close to an end where a ground road meets the deck
// are not held: the deck runs straight from the road's height there to the
// first measured station beyond (a step where the two disagree is listed).
export const END_BLEND_M = 10;
// ... but only where the road's height there and the measured deck's (at
// the end, or its nearest measured station within END_BLEND_M) lie within
// this of each other. Farther apart, the deck keeps its measurement and the
// end is listed as not joined: the road's own grade, or the map's end of
// the bridge, is off there (on the first test place the let-go heights were
// 0.004 to 0.39 m apart, and one end 4.8 m).
export const END_JOIN_M = 1;
/** How far along a guessed deck an end's road moves it, where the fit moved
 * the road off the survey. Past it the deck's heights come from the survey
 * alone, so a build that does not hold the road at a far end (a block,
 * docs/WORLD.md) draws the same deck. Less than a grid cell is wide: an end
 * that moves a block's own deck must lie in the ring of cells the block holds. */
export const FADE_M = 150;
// A gap between measured stations up to this long is joined straight
// ("joined"); a longer one is straight too, but a guess.
export const JOIN_MAX_M = 20;

// --- Where a deck meets its road (docs/DECKS.md) -----------------------------
//
// A deck end standing more than END_JOIN_M over the ground road that runs
// on from it is carried on along that road as deck until it meets the
// road: at the survey's deck heights where the survey measures the deck
// running on (beyond the map's end of the bridge), else (and after them)
// by a transition at the road class's drivable grade, a guess.

// How far along its road a deck end is carried at most, and how far the
// derive step reads on along it. At a ramp's 7 % a transition falls 7 m in
// 100 m, more than any deck end stood over its road on the first test
// place (5.06 m, where the survey's deck ran on 30 m beyond the map's
// bridge). A deck end needing more is not a bridge mapped a little short:
// it stays not joined, listed. A chosen value, fitted on one place.
export const CARRY_REACH_M = 100;
// The road runs on from a deck end when it leaves it within this angle of
// the deck's own direction (as the drive check follows a bridge onto its
// roads, drive-routes.mjs CONTINUE_DEG), and runs on through a node where
// it meets one other road way only, end to end, within this angle (a way
// split in the map, not a junction).
export const CARRY_TURN_DEG = 60;
// Where the road stops before the deck meets it at its class's grade, the deck
// is landed on it there down to this grade at most: steeper reads as a step, and
// is listed as one. A chosen value: the four ends such in the first city need
// 12 to 21 %.
export const LAND_GRADE_MAX = 0.25;
// A transition is drawn this much gentler than the class's grade: the
// tiles hold heights to the millimetre, so a slab drawn at exactly the
// limit reads a hair over it.
export const TRANSITION_MARGIN = 0.002;
// Where a carried deck meets its road, its end row is tilted to the road's
// crossfall there (the road's drawn height at its two edges against its
// middle), the tilt growing along the carried stretch from none at the
// deck's mapped end. What is left between the slab's top and the road
// across that row past this (the road not straight across) stays listed.
// A chosen value: twice the slab's lift over the ground.
export const END_FACE_M = 0.1;
// Between a carried deck and another deck crossing its road, less than this
// is no room at all: the end is not carried on. The least clearance the
// road limits name, a path's (road-limits.mjs CLEARANCE_PATH_M, provisional:
// a person walking upright). Between this and the class's own clearance it
// is carried and listed short.
export const MIN_HEADROOM_M = CLEARANCE_PATH_M;

// --- What is drawn ----------------------------------------------------------

// The slab's thickness: a plain stated value, not measured (the underside is
// listed for design).
export const DECK_THICKNESS_M = 1;
const slabThickness = plan => plan.lists?.gangway?.thickness_m ?? DECK_THICKNESS_M;
// A slab whose top lies within this of the ground under it is drawn this
// much over it, so the two do not fight for the same pixels.
export const DRAW_OVER_GROUND_M = 0.05;
export const MESH_GAP_M = 0.5;
// A deck way no station of which lies in the place: its plan's why.
export const OUTSIDE_PLACE = "it lies outside the place";
// The guess rule's clearance over a way mapped under a deck, where the way
// gives no maxheight: a vehicle road's, any other way's. Also the hidden
// rule's out-of-reach bound's (hiddenUnder).
// SECOND-PATH(msg_c565bb9f-8ff0-4d1b-8ace-04dbec543e3e_1): road-limits'
// clearance_m is a second value for the same clearance (the drive check's).
export const CLEARANCE_M = Object.freeze({ vehicle: 4.5, other: 2.5 });
// A deck standing more than this over the ground under it somewhere is
// listed as unsupported (needs design); an end of a drawn deck more than
// END_ABOVE_M over the ground under it is listed with its height.
export const UNSUPPORTED_M = 2;
export const END_ABOVE_M = 0.5;
// A smear: where a ground way passes under a deck, a run of its centre line
// with no ground return whose survey rises more than SMEAR_M over the
// straight line between the measured ground at the run's two ends, towards
// the deck over it.
export const SMEAR_M = 1;

export const DECK_COLOUR_TOP = [92, 96, 112];
export const DECK_COLOUR_SIDE = [168, 164, 154];

// --- Geometry ----------------------------------------------------------------

const keyOf = (p) => `${p[0]},${p[1]}`;
const cumulative = (line) => {
  const s = [0];
  for (let k = 1; k < line.length; k += 1) s.push(s[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  return s;
};

// A deck's end row against the road it meets, at plan p, the deck's
// direction d there (the row square to it), half its width, its height z
// (the road's at p; drawn DRAW_OVER_GROUND_M over it, listPlan), and the
// most it may be tilted across (limit, a fraction: the class's crossfall,
// road-limits.mjs). The tilt that brings the row to the road's crossfall:
// one plane across, through the road's edges' difference ((left − right) /
// 2 each way), never its crown (both edges below or above the middle: a
// deck has one cross slope, and at a deck's end the drawn road's edges
// read the banks beside it as much as a crown), and never steeper than the
// limit less TRANSITION_MARGIN (capped). Listed: the road's edges against
// its middle, its crossfall through them, whether the tilt is capped, what
// a level end leaves (the slab over the road at one edge, the road over the
// slab at the other, read at the edges and halfway), what the tilt leaves,
// and past END_FACE_M said so. Null where the road is not drawn at its
// edges.
function endFace(p, d, half, z, groundAt, limit) {
  const n = [-d[1], d[0]];
  const across = (o) => [p[0] + n[0] * o, p[1] + n[1] * o];
  const [gL, gR] = [groundAt(across(half)), groundAt(across(-half))];
  if (gL == null || gR == null) return null;
  const plane = (gL - gR) / 2;
  const most = Number.isFinite(limit) ? Math.max(0, limit - TRANSITION_MARGIN) * half : Infinity;
  const t = Math.max(-most, Math.min(most, plane));
  const tilt = [t, t === 0 ? 0 : -t];
  const face = (u) => {
    let [overM, underM] = [0, 0];
    for (const o of [half, half / 2, -half / 2, -half]) {
      const g = groundAt(across(o));
      if (g == null) continue;
      const dz = z + DRAW_OVER_GROUND_M + (o > 0 ? u[0] : u[1]) * (Math.abs(o) / half) - g;
      [overM, underM] = [Math.max(overM, dz), Math.max(underM, -dz)];
    }
    return { over_m: round3(overM), under_m: round3(underM) };
  };
  const left = face(tilt);
  return { tilt, listed: {
    road_left_m: round3(gL - z), road_right_m: round3(gR - z), crossfall: round3(Math.abs(plane) / half), ...(Math.abs(t) < Math.abs(plane) - 1e-9 ? { capped_at: round3(limit) } : {}),
    // The road's ground tilted across past its class's limit: the ground is at fault there, not the deck.
    ...(Math.abs(plane) / half > limit + 1e-9 ? { ground_past_limit: true } : {}),
    level: face([0, 0]), left, ...(Math.max(left.over_m, left.under_m) > END_FACE_M ? { past_m: END_FACE_M } : {}),
  } };
}

// Where two plan lines cross (not at an end of a segment of either): [{ a,
// b }], the distances along each.
function lineCrossingsAlong(A, B) {
  const [SA, SB] = [cumulative(A), cumulative(B)];
  const out = [];
  for (let i = 1; i < A.length; i += 1) for (let j = 1; j < B.length; j += 1) {
    const [p, r] = [A[i - 1], [A[i][0] - A[i - 1][0], A[i][1] - A[i - 1][1]]];
    const [q, u] = [B[j - 1], [B[j][0] - B[j - 1][0], B[j][1] - B[j - 1][1]]];
    const den = r[0] * u[1] - r[1] * u[0];
    if (Math.abs(den) < 1e-12) continue;
    const t = ((q[0] - p[0]) * u[1] - (q[1] - p[1]) * u[0]) / den;
    const v = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
    if (t <= 1e-9 || t >= 1 - 1e-9 || v <= 1e-9 || v >= 1 - 1e-9) continue;
    out.push({ a: SA[i - 1] + t * (SA[i] - SA[i - 1]), b: SB[j - 1] + v * (SB[j] - SB[j - 1]) });
  }
  return out;
}

/** A deck way's line as a digest: a line changed since it was measured is not read. */
export function lineDigest(line) {
  const text = line.map(([east, north]) => `${Math.round(east * 1000)},${Math.round(north * 1000)}`).join(";");
  return `sha256:${createHash("sha256").update(text).digest("hex").slice(0, 32)}`;
}

/**
 * The point and direction (unit, plan) at s along a line.
 */
export function pointAt(line, S, s) {
  let k = 1;
  while (k < line.length - 1 && S[k] < s) k += 1;
  const [a, b] = [line[k - 1], line[k]];
  const length = S[k] - S[k - 1] || 1;
  const t = Math.max(0, Math.min(1, (s - S[k - 1]) / length));
  return { p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], dir: [(b[0] - a[0]) / length, (b[1] - a[1]) / length] };
}

/**
 * A line's stations: every STATION_M from its start, its end, and every
 * extra along position given (its shared nodes, where ways cross under
 * it), each { s (m, to the millimetre), p, dir }, in order. An extra one
 * never replaces a regular one (the derive step measures the regular ones
 * only, so every measured station stays); at the same millimetre they are
 * one.
 */
export function stationsOf(line, extra = []) {
  const S = cumulative(line);
  const total = S.at(-1);
  const at = new Set();
  for (let s = 0; s < total - 1e-9; s += STATION_M) at.add(Math.round(s * 1000));
  at.add(Math.round(total * 1000));
  for (const s of extra) at.add(stationMm(s, total));
  return [...at].sort((a, b) => a - b).map((mm) => ({ s: mm / 1000, ...pointAt(line, S, mm / 1000) }));
}

// The along positions of a line's corners of SHARP_DEG or more: each takes a
// station, so the slab turns there in one mitred row (slabRows).
const SHARP_DEG = 45;
const sharpTurn = (a, b, c) => {
  const [before, after] = [norm2(b, a), norm2(c, b)];
  return before != null && after != null && before[0] * after[0] + before[1] * after[1] < Math.cos((SHARP_DEG * Math.PI) / 180);
};
export function sharpCorners(line) {
  return cumulative(line).filter((_, k) => k > 0 && k < line.length - 1 && sharpTurn(line[k - 1], line[k], line[k + 1]));
}

// An extra station's place on the station grid: its along position on the
// line (0 to total), to the millimetre, in whole mm. The one rounding of a
// position that becomes a station (stationsOf; a crossing in planDecks).
const stationMm = (s, total) => Math.round(Math.max(0, Math.min(total, s)) * 1000);

/** The along positions of a line's vertices whose nodes are in `nodes` (a Set of "x,y"). */
export function sharedAlong(line, nodes) {
  const S = cumulative(line);
  return line.flatMap((p, k) => (nodes.has(keyOf(p)) ? [S[k]] : []));
}

/**
 * The deck ways of a place's map: every structure way (structures.mjs)
 * that is not a tunnel and has a line, with its drawn width (its class's,
 * classify.mjs structureWidth, until PHP-141; a way the build does not
 * draw, 6 m) and whether the build draws its class (a road or path;
 * highway=construction and other values draw nothing). [{ feature, key,
 * reason, width_m, drawn, road_class }], by key.
 */
export function deckWays(features, structures) {
  const out = [];
  for (const f of features) {
    const reason = structures.ways.get(f.source_key);
    if (!reason || reason === "tunnel" || !(f.line?.length >= 2)) continue;
    // A tube's way is its road, drawn on the tube's level (its tunnel tag read as the tube).
    const { tunnel: _, ...open } = f.tags;
    const c = classify(reason === "tube" ? { ...f, tags: open } : f);
    const drawn = c?.kind === "road";
    out.push({ feature: f, key: f.source_key, reason, width_m: drawn ? structureWidth(f.tags).width_m : 6, drawn, road_class: drawn ? c.road_class : null });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The ways the map raises without saying what bears them (docs/DECKS.md,
 * Raised walkways): on a layer above 0, no bridge, tunnel or bridge outline,
 * joined at a node to a deck way or to another such way that is. One that
 * lies in a mapped building is that building's roof or floor, and is left
 * out. As deckWays' entries, reason "raised". Drawn as decks only where the
 * survey shows them (raisedMeasured).
 */
export function raisedWays(features, structures) {
  const open = features.filter((f) => f.line?.length >= 2 && /^\+?[1-9]\d*$/u.test(f.tags.layer?.trim()) && f.tags.area !== "yes" && !structures.ways.has(f.source_key) && classify(f)?.kind === "road");
  const at = new Map();
  for (const f of open) for (const p of f.line) at.set(keyOf(p), [...(at.get(keyOf(p)) ?? []), f]);
  const joined = new Set(), next = features.filter((f) => f.line && structures.ways.has(f.source_key) && structures.ways.get(f.source_key) !== "tunnel");
  while (next.length) for (const p of next.pop().line) for (const f of at.get(keyOf(p)) ?? []) if (!joined.has(f)) { joined.add(f); next.push(f); }
  if (!joined.size) return [];
  const inside = insideBuilding(features);
  return [...joined].filter((f) => { const st = stationsOf(f.line); return st.filter(({ p }) => inside(p)).length <= st.length / 2; })
    .map((f) => ({ feature: f, key: f.source_key, reason: "raised", width_m: structureWidth(f.tags).width_m, drawn: true, road_class: classify(f).road_class }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Whether a plan point lies in a mapped building. */
export function insideBuilding(features) {
  const buildings = new BoxIndex();
  for (const f of features) if (f.area && classify(f)?.kind === "building") buildings.add(boxOf(f.area.flat(2), 0), f.area);
  return (p) => buildings.near([...p, ...p]).some((area) => pointInMultiPolygon(p, area));
}

/** Which raised ways a survey shows up there: at a third of their stations or
 * more, and at twice as many as read the ground. A station with no returns
 * (under a tree or a canopy) says neither. And each must reach a deck way
 * (`decks`) through others shown so, at the level it is joined to, where the
 * survey measures that deck: what is
 * read RAISED_M off that, more than the way there can climb, is a roof or a
 * bridge over it. { drawn, not }: Map key → why. */
export function raisedMeasured(raised, entries, { decks, newer = () => null, flown = null }) {
  const shown = new Map(), drawn = new Map(), not = new Map();
  for (const d of raised) {
    const { judged, deckStations } = readMeasurement(d, entries.get(d.key) ?? null, { newer, flown });
    const ground = judged.filter((r) => r.status === "ground" || r.why === "no deck returns").length;
    const seen = `the survey (flown ${flown}) shows it up there at ${deckStations.length} of its ${judged.length} stations`;
    if (deckStations.length >= Math.max(1, judged.length / 3, 2 * ground)) shown.set(d, `the map raises it and ${seen}`);
    else not.set(d.key, judged.length ? `${seen} and on the ground at ${ground}` : "not measured");
  }
  // A way's level nearest each of its nodes, and how far along: its deck's, or
  // where a measured deck has come down to the ground, the ground's.
  const levels = (d) => {
    const S = cumulative(d.feature.line), { judged, deckStations } = readMeasurement(d, entries.get(d.key) ?? null, { newer, flown });
    const rows = deckStations.length && d.reason !== "raised" ? judged.filter((r) => r.z != null) : deckStations;
    return d.feature.line.map((p, k) => [keyOf(p), rows.map(({ s, z }) => ({ z, off: Math.abs(s - S[k]) })).sort((a, b) => a.off - b.off)[0]]);
  };
  const at = Map.groupBy([...shown.keys()].flatMap((d) => levels(d).map(([node, own]) => ({ node, d, own }))), ({ node }) => node);
  const next = [...decks];
  while (next.length) {
    const from = next.pop();
    for (const [node, level] of levels(from)) for (const { d, own } of at.get(node) ?? []) {
      if (drawn.has(d.key)) continue;
      if (level && Math.abs(level.z - own.z) > RAISED_M + DECK_GRADE * (level.off + own.off)) { not.set(d.key, `read at ${round3(own.z)} m, where it joins ${from.key} at ${round3(level.z)} m: something over it`); continue; }
      drawn.set(d.key, shown.get(d));
      next.push(d);
    }
  }
  for (const d of shown.keys()) if (drawn.has(d.key)) not.delete(d.key); else if (!not.has(d.key)) not.set(d.key, "it reaches no deck through walkways the survey shows up there");
  return { drawn, not };
}

/**
 * The road a deck end runs on into (docs/DECKS.md, Where a deck meets its
 * road), read the same way by the derive step and the build: from the
 * deck's end node along the one drawn ground road meeting it there, which
 * must start or end there (a road passing through it is a junction) and
 * leave within CARRY_TURN_DEG of the deck's direction; on through way
 * splits (a node it shares with one other road way only, both ending
 * there, turning within CARRY_TURN_DEG); at most `reach` m. It stops at a
 * junction (a node it shares with another road), at a node of a structure
 * way (a bridge or tunnel begins there), where the road ends, where it
 * turns too sharply, and at the place's edge.
 *
 * end, before: the deck end's plan point and a point of the deck before it
 * (its direction); roads: Map key → { line, highway, width_m } (the drawn
 * ground roads); roadAt: Map "x,y" → [their keys] (at every node of
 * theirs); structureNodes: Set "x,y" of every structure way's nodes.
 *
 * Returns { path (plan points from the end), length_m, legs [{ key,
 * highway, width_m, start_m (along the path), from_m, to_m (along its own
 * line, from_m ≤ to_m) }], stop ("reach", "junction", "structure",
 * "road_end", "turn", "place_edge"), digest }, or { none: why }.
 */
export function carryPath({ end, before, roads, roadAt, structureNodes = new Set(), inPlace = () => true, reach = CARRY_REACH_M }) {
  const node = keyOf(end);
  const keys = roadAt.get(node) ?? [];
  if (keys.length === 0) return { none: "no ground road meets it" };
  if (keys.length > 1) return { none: `${keys.length} ground roads meet at its end (${keys.join(", ")}): a junction` };
  const cosMax = Math.cos((CARRY_TURN_DEG * Math.PI) / 180);
  const unit = (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return l > 0 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : null;
  };
  let key = keys[0];
  let line = roads.get(key).line;
  let k = line.findIndex((q) => keyOf(q) === node);
  if (k !== 0 && k !== line.length - 1) return { none: `${key} passes through its end: a junction` };
  let heading = unit(before, end);
  if (!heading) return { none: "the deck has no direction at its end" };
  const path = [end];
  const legs = [];
  const used = new Set();
  let length = 0;
  let stop = null;
  while (!stop) {
    used.add(key);
    const step = k === 0 ? 1 : -1;
    const S = cumulative(line);
    const out = unit(line[k], line[k + step]);
    const cos = out ? heading[0] * out[0] + heading[1] * out[1] : -1;
    if (cos < cosMax - 1e-12) {
      const turn = Math.round((Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI);
      if (legs.length === 0) return { none: `${key} leaves it turning ${turn}° (more than ${CARRY_TURN_DEG}°)` };
      stop = "turn";
      break;
    }
    const road = roads.get(key);
    // Never carried along steps (whatever draws them).
    if (road.highway === "steps") {
      if (legs.length === 0) return { none: `${key} is steps` };
      stop = "steps";
      break;
    }
    const leg = { key, highway: road.highway, width_m: road.width_m, start_m: length, from_m: S[k], to_m: S[k], own_start_m: S[k], forward: step === 1 };
    legs.push(leg);
    for (let m = k + step; m >= 0 && m < line.length; m += step) {
      const [a, b] = [path.at(-1), line[m]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // Where it leaves the place (read every metre) or reaches its reach.
      let cut = length + l > reach ? reach - length : null;
      for (let t = 1; t < l + 1; t += 1) {
        const u = Math.min(t, l);
        if (cut != null && u > cut) break;
        if (!inPlace([a[0] + ((b[0] - a[0]) * u) / l, a[1] + ((b[1] - a[1]) * u) / l])) {
          cut = Math.max(0, u - 1);
          stop = "place_edge";
          break;
        }
      }
      if (cut != null) {
        stop ??= "reach";
        if (cut > 0) path.push([a[0] + ((b[0] - a[0]) * cut) / l, a[1] + ((b[1] - a[1]) * cut) / l]);
        length += cut;
        leg.to_m = S[m - step] + step * cut;
        break;
      }
      path.push(b);
      length += l;
      leg.to_m = S[m];
      const v = keyOf(b);
      if (structureNodes.has(v)) {
        stop = "structure";
        break;
      }
      const others = (roadAt.get(v) ?? []).filter((x) => x !== key);
      if (m !== 0 && m !== line.length - 1) {
        if (others.length) stop = "junction";
        if (stop) break;
        continue;
      }
      // The way's end: on into the one other way ending there (a split).
      const next = others.length === 1 ? roads.get(others[0]) : null;
      const at = next ? next.line.findIndex((q) => keyOf(q) === v) : -1;
      if (others.length === 0) stop = "road_end";
      else if (!next || (at !== 0 && at !== next.line.length - 1) || used.has(others[0])) stop = "junction";
      else {
        heading = unit(line[m - step], b) ?? heading;
        [key, line, k] = [others[0], next.line, at];
      }
      break;
    }
  }
  for (const leg of legs) if (leg.from_m > leg.to_m) [leg.from_m, leg.to_m] = [leg.to_m, leg.from_m];
  return { path, length_m: length, legs, stop, digest: lineDigest(path) };
}

/**
 * The ground roads the build draws, as carryPath reads them: { roads: Map
 * key → { line, highway, width_m }, roadAt: Map "x,y" → [keys],
 * structureNodes: Set "x,y" }. structures: findStructures's. width_m is
 * the width a deck reads the road at beyond its end and between two decks:
 * its class's, as the deck's own (classify.mjs structureWidth, until
 * PHP-141), not the width the road is drawn at.
 */
export function roadNetwork(features, structures) {
  const roads = new Map();
  const roadAt = new Map();
  const structureNodes = new Set();
  for (const f of features) {
    if (f.line && structures.ways.has(f.source_key)) for (const p of f.line) structureNodes.add(`${p[0]},${p[1]}`);
    const c = classify(f);
    if (sliceDraws(f, c, structures) !== "road") continue;
    roads.set(f.source_key, { line: f.line, highway: f.tags.highway, width_m: structureWidth(f.tags).width_m });
    for (const p of f.line) {
      const k = `${p[0]},${p[1]}`;
      if (!roadAt.has(k)) roadAt.set(k, []);
      if (!roadAt.get(k).includes(f.source_key)) roadAt.get(k).push(f.source_key);
    }
  }
  return { roads, roadAt, structureNodes };
}

/**
 * A road's line less the stretches a deck is carried on along (planDecks's
 * carried: [{ from_m, to_m }] along it): the pieces still drawn as road,
 * each { line, start, end } (start, end: whether it begins or ends where
 * the road does, not at a carried stretch's end).
 */
export function roadPieces(line, stretches) {
  const S = cumulative(line);
  const total = S.at(-1);
  const cuts = [...stretches].sort((a, b) => a.from_m - b.from_m);
  const keep = [];
  let from = 0;
  for (const c of cuts) {
    if (c.from_m > from + 1e-6) keep.push([from, c.from_m]);
    from = Math.max(from, c.to_m);
  }
  if (total > from + 1e-6) keep.push([from, total]);
  return keep.map(([a, b]) => {
    const inner = line.filter((q, k) => S[k] > a + 1e-9 && S[k] < b - 1e-9);
    const ends = [a <= 1e-9 ? line[0] : pointAt(line, S, a).p, b >= total - 1e-9 ? line.at(-1) : pointAt(line, S, b).p];
    return { line: [ends[0], ...inner, ends[1]], start: a <= 1e-9, end: b >= total - 1e-9 };
  });
}

// The words for where a carried road stops (carryPath's stop).
export const STOP_WORDS = Object.freeze({
  reach: `the ${CARRY_REACH_M} m reach`, junction: "a junction", structure: "a node of a structure way (a bridge or tunnel begins there)",
  road_end: "the road's end", turn: `a turn sharper than ${CARRY_TURN_DEG}°`, place_edge: "the place's edge", steps: "steps",
});

// The 1 m cells (plan i, j: floor of east and north) whose middle lies
// within `half` of the line: [[i, j]].
export function corridorCells(line, half) {
  const cells = new Map();
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    for (let j = Math.floor(Math.min(a[1], b[1]) - half - 1); j <= Math.ceil(Math.max(a[1], b[1]) + half + 1); j += 1) {
      for (let i = Math.floor(Math.min(a[0], b[0]) - half - 1); i <= Math.ceil(Math.max(a[0], b[0]) + half + 1); i += 1) {
        const p = [i + 0.5, j + 0.5];
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
        if (Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]) <= half) cells.set(`${i},${j}`, [i, j]);
      }
    }
  }
  return [...cells.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

const median = (sorted) => (sorted.length === 0 ? null : sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
const quantile = (sorted, p) => {
  if (sorted.length === 0) return null;
  const at = ((sorted.length - 1) * p) / 100;
  const lo = Math.floor(at);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
};

// --- The derive step's accumulator --------------------------------------------

// What a station holds in the file, in this order.
export const STATION_FIELDS = Object.freeze(["s", "deck_returns", "deck_m", "deck_p10_m", "deck_p90_m", "ground_returns", "ground_m"]);

// Some narrow footbridges are entirely unclassified in the survey.
// Require a continuous sheet above a distinct ground level, sampled on
// both sides of the centre at every station. Never replace class 17.
// The area and interdecile tests still use the full deck strip.
function walkingSurface(state, width) {
  if (!state.walk || state.stations.length < 3 || state.deck.some(row => row.length)) return null;
  const layers = state.walk.map(points => {
    if (!points.length) return [];
    const centre = median(points.map(p => p.z).sort((a, b) => a - b));
    const sheet = points.filter(p => Math.abs(p.z - centre) <= 0.25);
    if (sheet.length < points.length * 0.7 || sheet.length < MIN_DECK_DENSITY * STATION_M * width) return [];
    const side = Math.min(width / 4, 0.4);
    if (![1, -1].every(sign => sheet.filter(p => sign * p.across > side).length >= 4)) return [];
    return sheet.map(p => p.z).sort((a, b) => a - b);
  });
  if (layers.some(row => !row.length)) return null;
  const heights = layers.map(row => median(row));
  let separated = 0;
  for (const [i, z] of heights.entries()) {
    const ground = state.ground[i];
    if (ground.length) {
      const gap = z - median(ground.slice().sort((a,b) => a-b));
      if (gap < 2.5) return null;
      if (ground.length >= MIN_GROUND_DENSITY * STATION_M * width) separated++;
    }
    // A stair may descend steeply, but isolated returns cannot make a step.
    if (i && Math.abs(z - heights[i-1]) > 0.75 * (state.stations[i].s - state.stations[i-1].s)) return null;
  }
  return separated >= 2 ? layers : null;
}

// A raised walkway (raisedWays) the survey left unclassified: at each station
// the one level most of its points lie on, RAISED_M or more over the terrain
// (a plaza has no ground return under it), or its deck class returns where they
// are dense enough. A canopy or a parapet read for the walkway stands off the
// rest: the longest run one can walk is kept, no step of it RAISED_M or more.
export const RAISED_M = 2;
function raisedSurface(state, width) {
  const layers = state.raised.map((zs, k) => {
    const deck = state.deck[k].sort((a, b) => a - b);
    if (deck.length >= MIN_DECK_DENSITY * STATION_M * width) return deck;
    const z = zs.slice().sort((a, b) => a - b), centre = median(z), sheet = z.filter((v) => Math.abs(v - centre) <= 0.25);
    const over = state.stations[k].terrain_m == null ? null : centre - state.stations[k].terrain_m;
    return sheet.length >= MIN_DECK_DENSITY * STATION_M * width && sheet.length >= z.length * 0.6 && over >= RAISED_M ? sheet : [];
  });
  // All of it classified: a deck as any other.
  if (layers.every((layer, k) => !layer.length || layer === state.deck[k])) return null;
  const best = [];
  for (const [k, layer] of layers.entries()) {
    if (!layer.length) continue;
    const z = median(layer);
    let from = null;
    for (const b of best) if (Math.abs(z - b.z) <= Math.min(DECK_GRADE * (state.stations[k].s - state.stations[b.k].s), RAISED_M) && !(from?.n >= b.n)) from = b;
    best.push({ k, z, n: (from?.n ?? 0) + 1, from });
  }
  const kept = new Set();
  for (let b = best.reduce((a, c) => (a?.n >= c.n ? a : c), null); b; b = b.from) kept.add(b.k);
  return kept.size ? layers.map((layer, k) => (kept.has(k) ? layer : [])) : null;
}

// The level a raised walkway crosses (docs/DECKS.md, The level around a raised
// walkway): from its own strip on through the 1 m cells side by side, outside
// the buildings, where as many points lie within TERRACE_LEVEL_M of its height
// there as a deck needs, and no fewer than lie under it. Trees over it say
// nothing. A cell whose terrain it does not stand RAISED_M over is the ground
// it lands on, which draws itself. TERRACE_REACH_M from its line at most.
export const TERRACE_REACH_M = 25;
export const TERRACE_LEVEL_M = 0.5;
function levelAround(beside, heights, { stations, half, terrainAt }) {
  const on = new Map(), next = [];
  const visit = (i, j) => {
    const key = `${i},${j}`, cell = beside.get(key);
    if (!cell || on.has(key)) return;
    const { off, z } = heights([i + 0.5, j + 0.5]);
    if (off > TERRACE_REACH_M || z - terrainAt([i + 0.5, j + 0.5]) < RAISED_M) return;
    const level = cell.filter((v) => Math.abs(v - z) <= TERRACE_LEVEL_M).length;
    if (level < MIN_DECK_DENSITY || level < cell.filter((v) => v < z - TERRACE_LEVEL_M).length) return;
    on.set(key, [j, i]);
    next.push([i, j]);
  };
  for (const { p } of stations) for (let i = Math.floor(p[0] - half); i <= p[0] + half; i += 1) for (let j = Math.floor(p[1] - half); j <= p[1] + half; j += 1) {
    if (heights([i + 0.5, j + 0.5]).off <= half) visit(i, j);
  }
  while (next.length) {
    const [i, j] = next.pop();
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) visit(i + a, j + b);
  }
  return cellRuns([...on.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
}
// Cells [j, i] in order as runs [j, i0, i1] along each row.
export function cellRuns(cells) {
  const runs = [];
  for (const [j, i] of cells) {
    const last = runs.at(-1);
    if (last && last[0] === j && last[2] === i - 1) last[2] = i;
    else runs.push([j, i, i]);
  }
  return runs;
}

/**
 * decks: [{ key, line, width_m, inPlace(p), corridor (default true: false
 * for a road read beyond a deck's end) }]. Returns { add(east, north,
 * z, cls, source), measure({ unchecked }) → [deck entries for the file] }:
 * per deck its stations in the place (STATION_FIELDS) and its corridor's
 * cells with no ground return, as runs [j, i0, i1].
 */
export function createDeckAccumulator(decks, sourceCount = 1) {
  const CELL = STATION_M;
  const strips = new Map(); // "ci,cj" of a 2 m cell -> [[deck, station]]
  const corridor = new Map(); // "i,j" of a 1 m cell -> [[deck, index]]
  const beside = new Map(); // "i,j" of a 1 m cell near a raised walkway, outside the buildings -> the heights read in it
  const state = decks.map((d, n) => {
    const stations = stationsOf(d.line).filter((st) => d.inPlace(st.p)).map((st) => (d.terrainAt ? { ...st, terrain_m: d.terrainAt(st.p) } : st));
    const half = d.width_m / 2;
    const reach = Math.hypot(STATION_M / 2, half);
    stations.forEach((st, k) => {
      for (let cj = Math.floor((st.p[1] - reach) / CELL); cj <= Math.floor((st.p[1] + reach) / CELL); cj += 1) {
        for (let ci = Math.floor((st.p[0] - reach) / CELL); ci <= Math.floor((st.p[0] + reach) / CELL); ci += 1) {
          const key = `${ci},${cj}`;
          if (!strips.has(key)) strips.set(key, []);
          strips.get(key).push([n, k]);
        }
      }
    });
    if (d.terrainAt) for (const { p } of stations) for (let i = Math.floor(p[0] - TERRACE_REACH_M); i <= p[0] + TERRACE_REACH_M; i += 1) for (let j = Math.floor(p[1] - TERRACE_REACH_M); j <= p[1] + TERRACE_REACH_M; j += 1) {
      const key = `${i},${j}`, middle = [i + 0.5, j + 0.5];
      if (!beside.has(key) && Math.hypot(middle[0] - p[0], middle[1] - p[1]) <= TERRACE_REACH_M && d.inPlace(middle) && d.openAt(middle)) beside.set(key, []);
    }
    // A road read beyond a deck's end (corridor: false) has no corridor.
    const cells = stations.length && d.corridor !== false ? corridorCells(d.line, half + SEEN_MARGIN_M) : [];
    cells.forEach(([i, j], k) => {
      const key = `${i},${j}`;
      if (!corridor.has(key)) corridor.set(key, []);
      corridor.get(key).push([n, k]);
    });
    return { stations, half, cells, walk: d.walkway ? stations.map(() => []) : null, raised: d.terrainAt ? stations.map(() => []) : null, seen: new Uint8Array(cells.length), deck: stations.map(() => []), ground: stations.map(() => []), sources: new Uint8Array(sourceCount) };
  });
  const isDeck = new Uint8Array(256);
  for (const c of DECK_CLASSES) isDeck[c] = 1;
  const isGround = new Uint8Array(256);
  for (const c of DECK_GROUND_CLASSES) isGround[c] = 1;
  return {
    add(east, north, z, cls, source = 0) {
      if (cls !== 1 && !isDeck[cls] && !isGround[cls]) return;
      if (isGround[cls]) {
        const owners = corridor.get(`${Math.floor(east)},${Math.floor(north)}`);
        if (owners) for (const [n, k] of owners) {
          state[n].seen[k] = 1;
          state[n].sources[source] = 1;
        }
      }
      if (beside.size) beside.get(`${Math.floor(east)},${Math.floor(north)}`)?.push(z);
      const owners = strips.get(`${Math.floor(east / CELL)},${Math.floor(north / CELL)}`);
      if (!owners) return;
      for (const [n, k] of owners) {
        const d = state[n];
        const st = d.stations[k];
        const [dx, dy] = [east - st.p[0], north - st.p[1]];
        if (Math.abs(dx * st.dir[0] + dy * st.dir[1]) > STATION_M / 2 || Math.abs(dx * st.dir[1] - dy * st.dir[0]) > d.half) continue;
        if (cls === 1 && d.raised) {
          d.raised[k].push(z);
          d.sources[source] = 1;
        }
        if (cls === 1) {
          if (!d.walk || Math.abs(dx * st.dir[0] + dy * st.dir[1]) > 0.25) continue;
          const across = dx * st.dir[1] - dy * st.dir[0];
          if (Math.abs(across) > 0.75) continue;
          d.walk[k].push({ across, z });
        } else (isDeck[cls] ? d.deck : d.ground)[k].push(z);
        d.sources[source] = 1;
      }
    },
    // unchecked: [{ index, name }] of the sources whose ground could not be checked.
    measure({ unchecked = [] } = {}) {
      return decks.map((d, n) => {
        const s = state[n];
        const walk = s.raised ? raisedSurface(s, d.width_m) : walkingSurface(s, d.width_m);
        const stations = s.stations.map((st, k) => {
          const deck = (walk ? walk[k] : s.deck[k]).sort((a, b) => a - b);
          const ground = s.ground[k].sort((a, b) => a - b);
          return [st.s, deck.length, deck.length ? round3(median(deck)) : null, deck.length ? round3(quantile(deck, 10)) : null, deck.length ? round3(quantile(deck, 90)) : null, ground.length, ground.length ? round3(median(ground)) : null];
        });
        // The corridor's cells with no ground return, as runs along each row.
        const unseen = cellRuns(s.cells.filter((_, k) => !s.seen[k]).map(([i, j]) => [j, i]));
        const read = stations.flatMap((row, k) => (row[1] ? [{ p: s.stations[k].p, z: row[2] }] : []));
        const heights = (q) => read.reduce((best, { p, z }) => { const off = Math.hypot(q[0] - p[0], q[1] - p[1]); return off < best.off ? { off, z } : best; }, { off: Infinity, z: null });
        return {
          source_key: d.key, line_digest: lineDigest(d.line), width_m: d.width_m, corridor_m: round3(s.half + SEEN_MARGIN_M),
          stations, unseen, ...(d.terrainAt ? { level: levelAround(beside, heights, { stations: s.stations, half: s.half, terrainAt: d.terrainAt }) } : {}), ...(walk?.some((row, k) => row.length && row !== s.deck[k]) ? { surface_class: 1 } : {}), unchecked_sources: unchecked.filter((u) => s.sources[u.index]).map((u) => u.name),
        };
      }).filter((entry) => entry.stations.length > 0);
    },
  };
}

// --- The decks file -------------------------------------------------------------

const SURVEY_FIELDS = ["id", "flown", "vertical_datum", "credit"];
const DECK_FIELDS = ["source_key", "line_digest", "width_m", "corridor_m", "stations", "unseen", "unchecked_sources"];
// Method 2: and the readings along the road beyond each end (carryPath).
const BEYOND_FIELDS = ["end", "roads", "line_digest", "width_m", "stations", "unchecked_sources"];

/** Checks a decks file's body (without its generated header); throws naming `label`. */
export function validateDecks(body, label) {
  invariant(body?.format === DECKS_FORMAT, `${label}: not a decks file (${DECKS_FORMAT})`);
  invariant(body.version === 1, `${label}: version ${body.version} of the decks file; this harness reads version 1`);
  const refused = decksMethodRefused(body, label);
  invariant(!refused, refused);
  invariant(body.survey != null && typeof body.survey === "object" && Object.keys(body.survey).sort().join() === [...SURVEY_FIELDS].sort().join(), `${label} survey: needs exactly ${SURVEY_FIELDS.join(", ")}`);
  // Its heights' vertical datum, a code the harness handles (datum.mjs), as the heights files' survey.
  requireVertical(body.survey.vertical_datum, `${label} survey.vertical_datum`);
  invariant(typeof body.square === "string" && Array.isArray(body.decks), `${label}: needs square and decks`);
  invariant(Array.isArray(body.station_fields) && body.station_fields.join() === STATION_FIELDS.join(), `${label}: station_fields must be ${STATION_FIELDS.join(", ")}`);
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  const fields = [...DECK_FIELDS, "beyond"];
  const stationsOk = (stations, at) => {
    let last = -Infinity;
    stations.forEach((st, m) => {
      const where = `${at}.stations[${m}]`;
      invariant(Array.isArray(st) && st.length === STATION_FIELDS.length, `${where}: ${STATION_FIELDS.length} values (${STATION_FIELDS.join(", ")})`);
      const [s, nDeck, deck, p10, p90, nGround, ground] = st;
      invariant(num(s) && s > last, `${where}: its along position in order`);
      last = s;
      invariant(Number.isInteger(nDeck) && nDeck >= 0 && Number.isInteger(nGround) && nGround >= 0, `${where}: the return counts are whole numbers`);
      invariant(nDeck > 0 ? [deck, p10, p90].every(num) && p10 <= deck && deck <= p90 : [deck, p10, p90].every((v) => v === null), `${where}: the deck's heights are measured together with its returns (p10 ≤ median ≤ p90)`);
      invariant(nGround > 0 ? num(ground) : ground === null, `${where}: the ground's height is measured with its returns`);
    });
  };
  const sourcesOk = (list, at) => invariant(Array.isArray(list) && list.every((n) => typeof n === "string" && n !== ""), `${at}.unchecked_sources: the names of the sources whose ground could not be checked`);
  body.decks.forEach((d, k) => {
    const at = `${label} decks[${k}]`;
    const allowed = [...fields, ...(d?.surface_class === 1 ? ["surface_class"] : []), ...(d?.level ? ["level"] : [])];
    invariant(d != null && typeof d === "object" && Object.keys(d).sort().join() === [...allowed].sort().join(), `${at}: needs exactly ${fields.join(", ")}`);
    invariant(typeof d.source_key === "string" && /^w\d+$/u.test(d.source_key), `${at}.source_key: a way's map key (w123)`);
    invariant(typeof d.line_digest === "string" && /^sha256:[0-9a-f]{32}$/u.test(d.line_digest), `${at}.line_digest`);
    invariant(num(d.width_m) && d.width_m > 0 && num(d.corridor_m) && d.corridor_m > 0, `${at}: width_m and corridor_m are positive numbers`);
    invariant(Array.isArray(d.stations) && d.stations.length > 0, `${at}.stations: at least one`);
    stationsOk(d.stations, at);
    invariant(Array.isArray(d.unseen) && d.unseen.every((r) => Array.isArray(r) && r.length === 3 && r.every(Number.isInteger) && r[1] <= r[2]), `${at}.unseen: runs [j, i0, i1] of cells with no ground return`);
    const runsOk = (runs) => Array.isArray(runs) && runs.every((r) => Array.isArray(r) && r.length === 3 && r.every(Number.isInteger) && r[1] <= r[2]);
    invariant(d.level === undefined || runsOk(d.level), `${at}.level: runs [j, i0, i1] of the cells on its level`);
    sourcesOk(d.unchecked_sources, at);
    invariant(Array.isArray(d.beyond) && d.beyond.length <= 2, `${at}.beyond: the readings beyond its two ends, at most two`);
    d.beyond.forEach((b, m) => {
      const where = `${at}.beyond[${m}]`;
      invariant(b != null && typeof b === "object" && Object.keys(b).sort().join() === [...BEYOND_FIELDS].sort().join(), `${where}: needs exactly ${BEYOND_FIELDS.join(", ")}`);
      invariant(b.end === "start" || b.end === "end", `${where}.end: "start" or "end"`);
      invariant(d.beyond.filter((o) => o.end === b.end).length === 1, `${where}: one reading beyond each end`);
      invariant(Array.isArray(b.roads) && b.roads.length > 0 && b.roads.every((r) => typeof r === "string" && /^w\d+$/u.test(r)), `${where}.roads: the map keys of the roads read (w123)`);
      invariant(typeof b.line_digest === "string" && /^sha256:[0-9a-f]{32}$/u.test(b.line_digest), `${where}.line_digest`);
      invariant(num(b.width_m) && b.width_m > 0, `${where}.width_m: a positive number`);
      invariant(Array.isArray(b.stations), `${where}.stations`);
      stationsOk(b.stations, where);
      sourcesOk(b.unchecked_sources, where);
    });
  });
  return body;
}

// --- Trust ---------------------------------------------------------------------

// findStructures' reasons the map's own tags give (a bridge, a tunnel, a
// tube's tunnel, a raised layer in a bridge's outline): the way is a
// structure, and the ground class under it is the terrain (hiddenUnder).
const TAGGED_STRUCTURE = new Set(["bridge", "tunnel", "tube", "deck"]);

// One station's reading judged by the density and one-level rules (a strip
// of `area` m²): { s, status ("deck", "ground", "none"), z, why }.
function stationStatus([s, nDeck, deck, p10, p90, nGround, ground], area) {
  if (nDeck > 0 && nDeck / area >= MIN_DECK_DENSITY) {
    if (p90 - p10 > STACKED_M) return { s, status: "none", z: null, why: "stacked", deck_m: deck, spread_m: round3(p90 - p10) };
    return { s, status: "deck", z: deck, why: null };
  }
  if (nDeck === 0 && nGround / area >= MIN_GROUND_DENSITY) return { s, status: "ground", z: ground, why: null };
  return { s, status: "none", z: null, why: nDeck > 0 ? "few returns" : nGround > 0 ? "no deck returns" : "no returns" };
}

/**
 * A measured deck's stations judged (the build): each { s, status, z,
 * why }. status: "deck" (its deck measured), "ground" (no deck measured,
 * the road on the ground: z the ground's), or "none"; why: the trust rule
 * a deck station failed ("few returns", "stacked", "hidden": under a higher
 * deck, the entry's `hidden` (hiddenUnder), "spike"), or null.
 */
export function judgeStations(entry, total = null) {
  // A station's why: the trust rule it failed ("few returns", "stacked",
  // "spike", "no deck returns": none between decks), or null.
  const area = STATION_M * entry.width_m;
  const rows = entry.stations.map((row) => stationStatus(row, area));
  // Hidden under a higher deck (hiddenUnder): its reading, deck or ground
  // class, is that deck's top, not its own: not measured. Before the
  // ground's run from an end is found, so a hidden station ends that run.
  rows.forEach((r, m) => {
    const h = entry.hidden?.get(Math.round(r.s * 1000));
    if (!h || (r.status !== "deck" && r.status !== "ground")) return;
    // Its own surface under the deck's top, within reach (hiddenUnder's own_ground), where dense enough.
    const [, , , , , nGround, ground] = entry.stations[m];
    if (h.own_ground && nGround / area >= MIN_GROUND_DENSITY) Object.assign(r, { status: "ground", z: ground, why: null, deck_m: r.z, under: h.by });
    else Object.assign(r, { status: "none", why: "hidden", deck_m: r.z, z: null, under: h.by });
  });
  // The road on the ground only from an end of the way: a deck comes down
  // to the ground at its ends; a stretch with no deck returns between two
  // decks is not ground (a deck the survey did not class there).
  // An end of the way, not of its stretch in the place: a way that goes on
  // outside the place does not come down to the ground at the place's edge.
  const fromEnd = new Set();
  const length = total ?? rows.at(-1)?.s ?? 0;
  const ends = [...(rows.length && rows[0].s <= 1e-6 ? [rows] : []), ...(rows.length && Math.abs(rows.at(-1).s - length) <= 1e-3 ? [[...rows].reverse()] : [])];
  for (const order of ends) for (const r of order) {
    if (r.status !== "ground") break;
    fromEnd.add(r);
  }
  for (const r of rows) if (r.status === "ground" && !fromEnd.has(r)) Object.assign(r, { status: "none", z: null, why: "no deck returns" });
  // A spike: a deck station standing off both its neighbouring deck
  // stations, the same way, by more than a grade a car can drive over the
  // distance to each (at an end of the run: off its one neighbour, which
  // itself meets the next within that grade).
  const decks = rows.filter((r) => r.status === "deck");
  const steep = (a, b) => (b ? Math.abs(a.z - b.z) > DECK_GRADE * Math.abs(a.s - b.s) + 1e-9 : false);
  const spikes = decks.filter((r, m) => {
    const [before, after] = [decks[m - 1], decks[m + 1]];
    if (before && after) return steep(r, before) && steep(r, after) && Math.sign(r.z - before.z) === Math.sign(r.z - after.z);
    const [one, two] = before ? [before, decks[m - 2]] : [after, decks[m + 2]];
    return one != null && steep(r, one) && two != null && !steep(one, two);
  });
  for (const r of spikes) Object.assign(r, { status: "none", why: "spike", deck_m: r.z, z: null });
  return rows;
}

/**
 * A deck way's measurement read (the build): { measurement (for the lists:
 * { read, unread, stations, deck, ground, failures, flown }, or null
 * without one), judged (judgeStations, [] when it cannot be read),
 * deckStations, onGround (why it is drawn as a road on the ground, or
 * null), hidden (why it is not drawn: stations hidden under a higher deck
 * (hiddenUnder) and none of its own measured, or null) }. Not read: its line or width changed since it was measured, a
 * source whose ground could not be checked put a point in it, or the map
 * says it is newer than the survey and the survey has no deck there.
 */
export function readMeasurement(d, entry, { newer = () => null, flown = null } = {}) {
  if (!entry) return { measurement: null, judged: [], deckStations: [], onGround: null, hidden: null };
  // A hand profile (deck-profile.mjs applyDeckProfiles) in the way's
  // place: its stations are the way's heights, its measured ones its deck;
  // the derived reading it replaces is listed, never merged.
  if (entry.profile) {
    const p = entry.profile;
    const judged = p.stations.map(([s, z, evidence]) => ({ s, status: evidence === "measured" ? "deck" : "hand", z, why: null, evidence }));
    const count = (word) => p.stations.filter((st) => st[2] === word).length;
    const replaced = entry.replaced ? readMeasurement(d, entry.replaced, { newer, flown }).measurement : null;
    const measurement = { read: true, unread: null, source: "profile", profile: { folder: p.folder, stations: p.stations.length, measured: count("measured"), seen: count("seen"), guess: count("guess"), sources: p.sources }, replaced, stations: p.stations.length, deck: count("measured"), ground: 0, failures: {}, flown };
    return { measurement, judged, deckStations: judged.filter((r) => r.status === "deck"), onGround: null, hidden: null };
  }
  const line = d.feature.line;
  let unread = null;
  if (entry.line_digest !== lineDigest(line)) unread = "its line changed since it was measured";
  else if (Math.abs(entry.width_m - d.width_m) > 1e-6) unread = `its width changed since it was measured (${entry.width_m} m then, ${d.width_m} m now)`;
  else if (entry.unchecked_sources.length) unread = `measured with points of ${entry.unchecked_sources.join(", ")}, whose ground could not be checked against the terrain`;
  let judged = unread ? [] : judgeStations(entry, cumulative(line).at(-1));
  const failures = {};
  for (const r of judged) if (r.why) failures[r.why] = (failures[r.why] ?? 0) + 1;
  const deckStations = judged.filter((r) => r.status === "deck");
  const groundStations = judged.filter((r) => r.status === "ground");
  const newerWhy = newer(d.feature.tags);
  if (!unread && deckStations.length === 0 && newerWhy) {
    unread = `the map says it is newer than the survey (${newerWhy}), and the survey has no deck there`;
    judged = [];
  }
  const groundShare = groundStations.length >= ON_GROUND_SHARE * judged.length && groundStations.length > 0;
  const onGround = !unread && deckStations.length === 0 && judged.length >= ON_GROUND_MIN_STATIONS && groundShare
    ? `the survey (flown ${flown}) has no deck along it, and the ground at ${groundStations.length} of its ${judged.length} stations in the place: drawn as a road on the ground` : null;
  // Read, but no deck station to use: why, in its own words (a guess follows).
  const unused = unread || deckStations.length || onGround ? null
    : groundShare ? `the survey has no deck along it and the ground at ${groundStations.length} of its ${judged.length} stations in the place, but ${judged.length} station${judged.length === 1 ? " is" : "s are"} below the ${ON_GROUND_MIN_STATIONS}-station minimum for "on the ground"`
      : `the survey has no deck at any of its ${judged.length} stations in the place (the ground at ${groundStations.length})`;
  // Hidden under a higher deck (hiddenUnder): the decks over it; and with
  // no station of its own measured, the way is not measured at all.
  const hiddenRows = judged.filter((r) => r.why === "hidden");
  const under = [...new Set(hiddenRows.map((r) => r.under))].sort();
  const hidden = !unread && hiddenRows.length && deckStations.length === 0 && groundStations.length === 0
    ? `hidden: not measured: at ${hiddenRows.length} of its ${judged.length} stations in the place it lies under the deck${under.length === 1 ? "" : "s"} ${under.join(", ")} on a higher layer (${[...new Set(hiddenRows.map((r) => entry.hidden.get(Math.round(r.s * 1000)).layers).map(([low, high]) => `layer ${high} over ${low}`))].join(", ")}) and reads that deck's surface (within STACKED_M, ${STACKED_M} m)${unreadOver(hiddenRows, entry)}${outOfReach(hiddenRows, entry)}, and no station of its own is measured: the survey sees only the top` : null;
  const measurement = { read: !unread, unread, ...(entry.surface_class === 1 ? { surface_class: 1 } : {}), ...(unused && !hidden ? { unused } : {}), stations: entry.stations.length, deck: deckStations.length, ground: groundStations.length, failures, ...(under.length ? { hidden_under: under } : {}), flown };
  return { measurement, judged, deckStations: unread ? [] : deckStations, onGround, hidden };
}

// The hidden stations out of the way's reach (hiddenUnder's reach), in words.
function outOfReach(hiddenRows, entry) {
  const n = hiddenRows.filter((r) => entry.hidden.get(Math.round(r.s * 1000)).reach != null).length;
  return n ? `, ${n} of them past where it lies under it, reading a surface out of its reach from there (its clearance and the deck's thickness under the top, its class's grade on a deck since)` : "";
}
// The hidden stations where the deck over them has no reading at their foot (hiddenUnder's read_at_m), in words.
function unreadOver(hiddenRows, entry) {
  const n = hiddenRows.filter((r) => entry.hidden.get(Math.round(r.s * 1000)).read_at_m != null).length;
  return n ? `, ${n} of them where that deck has no reading at its foot, against its reading nearest within ${round3(STAND_IN_M)} m` : "";
}

// A mapped pedestrian bridge can pivot with the tide. Match its actual
// terminal nodes, including a shared outline vertex after millimetre rounding.
function floatingSpan(d, piers) {
  const { tags, line } = d.feature;
  if (!piers?.length || !["footway", "pedestrian", "path"].includes(tags.highway) ||
      !tags.bridge || tags.bridge === "no" || d.reason === "tube") return null;
  const ends = [line[0], line.at(-1)].map(p => piers.filter(deck =>
    pointInMultiPolygon(p, deck.area) || deck.area.some(poly => poly.some(ring =>
      distanceToLine(p, [...ring, ring[0]]) <= 0.001))));
  if (!ends.some(matches => matches.some(d => d.floating))) return null;
  if (ends.some(matches => matches.length > 1)) return { why: "ambiguous gangway landing on overlapping pier decks" };
  const [a,b] = ends.map(matches => matches[0]);
  return a === b ? null : { ends: [a,b] };
}

/** The deck ways a measurement shows on the ground (readMeasurement): Map key → why. */
export function decksOnGround(decks, entries, options) {
  const out = new Map();
  for (const d of decks) {
    if (!d.drawn) continue;
    const { onGround } = readMeasurement(d, entries.get(d.key) ?? null, options);
    if (onGround && !floatingSpan(d, options?.piers)) out.set(d.key, onGround);
  }
  return out;
}

/**
 * A hidden run open on one side (docs/DECKS.md, A way hidden under a deck):
 * hidden stations (hiddenUnder) with none of the way's own measured
 * stations (on a deck or on the ground) beyond them towards one end of its
 * stretch in the place. A hidden run between two own stations is filled as
 * any untrusted station is; one open on one side has nothing to take a
 * height from, and is not drawn. From readMeasurement's judged stations:
 * null, or { lo, hi } (the along positions of the first and last own
 * stations bounding what is drawn: -Infinity, Infinity where nothing is
 * cut that side) and cut [{ end ("start" | "end"), from_m, to_m, hidden
 * (its hidden stations), under (the decks over them) }].
 */
function hiddenSpan(m) {
  if (!m.measurement?.read || m.measurement.source === "profile") return null;
  const rows = m.judged;
  const own = rows.map((r) => r.status === "deck" || r.status === "ground");
  const [f, l] = [own.indexOf(true), own.lastIndexOf(true)];
  if (f < 0) return null;
  const cutOf = (end, list) => {
    const hidden = list.filter((r) => r.why === "hidden");
    return hidden.length ? { end, from_m: round3(list[0].s), to_m: round3(list.at(-1).s), hidden: hidden.length, under: [...new Set(hidden.map((r) => r.under))].sort() } : null;
  };
  const cut = [cutOf("start", rows.slice(0, f)), cutOf("end", rows.slice(l + 1))].filter(Boolean);
  if (!cut.length) return null;
  return { lo: cut.some((c) => c.end === "start") ? rows[f].s : -Infinity, hi: cut.some((c) => c.end === "end") ? rows[l].s : Infinity, cut };
}
/** A hidden run not drawn (hiddenSpan's cut), in words. */
export const hiddenCutText = (c) => `not drawn at its ${c.end} (${c.from_m} to ${c.to_m} m): ${c.hidden} station${c.hidden === 1 ? "" : "s"} hidden under ${c.under.join(", ")}, nothing of its own measured beyond them`;

// How far along a deck its nearest reading may stand in for its top at a
// station's foot where it has none there: within it, a drivable grade
// (DECK_GRADE) moves the top no more than STACKED_M (6.667 m).
const STAND_IN_M = STACKED_M / DECK_GRADE;

/**
 * Which stations of a way a deck way covers and lies over (the hidden
 * rule's own meaning, docs/DECKS.md, A way hidden under a deck): the
 * station's point within the deck's drawn half width of its line, in a run
 * of such stations along the way that reaches no node the two share (a run
 * with a station within STATION_M of such a node is the way running onto
 * the deck there, not under it). line: the way's; along: its stations'
 * along positions, in order; deck: deckWays' entry. Returns { under
 * (booleans, one a station), feet (each station's foot on the deck's line:
 * { s, d }) }.
 */
export function underDeck(line, along, deck) {
  const S = cumulative(line);
  const US = cumulative(deck.feature.line);
  const feet = along.map((s) => projectOn(deck.feature.line, US, pointAt(line, S, s).p));
  const covered = feet.map((foot) => foot.d <= deck.width_m / 2 + 1e-9);
  const nodesAlong = sharedAlong(line, new Set(deck.feature.line.map(keyOf)));
  const under = covered.map(() => false);
  for (let k = 0; k < covered.length;) {
    if (!covered[k]) {
      k += 1;
      continue;
    }
    let end = k;
    while (end + 1 < covered.length && covered[end + 1]) end += 1;
    const ontoDeck = nodesAlong.some((at) => at >= along[k] - STATION_M - 1e-9 && at <= along[end] + STATION_M + 1e-9);
    if (!ontoDeck) for (let m = k; m <= end; m += 1) under[m] = true;
    k = end + 1;
  }
  return { under, feet };
}

// A decks-file station's reading of the surface over its strip: the deck
// class's median where it has deck returns, else the ground class's where
// it has ground returns (the survey classing a deck's top as ground), else
// null (no return).
const readingOf = (row) => (row[1] > 0 ? row[2] : row[5] > 0 ? row[6] : null);

/**
 * A way's map layer (its `layer` tag; none is 0). A tag that is not a
 * whole number is refused by name: which deck lies over which cannot be
 * told from it.
 */
export function layerOf(feature) {
  const v = feature.tags.layer;
  if (v === undefined) return 0;
  if (typeof v !== "string" || !/^[+-]?\d+$/u.test(v.trim())) throw new Error(`${feature.source_key}: its layer tag "${v}" is not a whole number: the deck rules cannot tell which deck lies over which (docs/DECKS.md, A way hidden under a deck)`);
  return Number(v);
}

/**
 * A way hidden under a deck (docs/DECKS.md): the survey is flown from
 * above, so where a deck covers a way on a lower layer it reads the deck's
 * top there, not the way. A station of a way the decks files measure is
 * hidden where a deck way on a higher layer (deckWays, measured, its line
 * as measured) covers it, the station's point lying within that deck's
 * drawn half width of its line, in a run of covered stations that reaches
 * no node the two ways share (a run with a station within STATION_M of
 * such a node is the way running onto the deck there), and the station's
 * reading (readingOf: deck class, else the survey's ground class) lies
 * within STACKED_M of that deck's own reading at the station of it nearest
 * there: one level, the deck's. Where that deck has no reading within
 * STATION_M / 2 of the station's foot (its record ends, as at the place's
 * edge, or no return), its reading nearest the foot within STAND_IN_M
 * stands for it (read_at_m: that station of the deck); farther, nothing is
 * compared. Covered and under: underDeck. Out of reach: at such a station
 * the way lies at least clearanceOf(its tags) + DECK_THICKNESS_M under the
 * deck's reading there, and x m along from it at most its class's grade on
 * a deck (road-limits limitsFor(highway, overrides).deck_grade) times x
 * higher; any other station of it whose reading lies above the lowest such
 * bound is hidden too, by that station's deck (reach: { from_m, bound_m }).
 * On a way the map tags on the ground (TAGGED_STRUCTURE), a hidden station
 * with deck returns whose ground class lies within the bound is marked
 * own_ground: judgeStations reads its ground class as the road on the
 * ground there, where dense enough. features, structures: the map as the
 * build reads it (findStructures); entries: the decks files' (Map key →
 * entry); overrides: the place's road_limits. Returns the entries with
 * each such way's own copy holding `hidden`: Map station (its along
 * position in mm) → { by (the deck over it, the first by key), layers [its
 * own, the deck's], over_m (the deck's reading compared, or the covered
 * station's for one out of reach), read_at_m (the deck's station read,
 * only where it lies more than STATION_M / 2 from the foot), reach,
 * own_ground }; the files' entries are not changed. judgeStations reads it.
 */
export function hiddenUnder(features, structures, entries, { overrides = {} } = {}) {
  const byKey = new Map(features.map((f) => [f.source_key, f]));
  const asMeasured = (f) => f?.line && entries.get(f.source_key)?.line_digest === lineDigest(f.line);
  const decks = deckWays(features, structures).filter((d) => asMeasured(d.feature)).map((d) => ({ d, layer: layerOf(d.feature) }));
  const out = new Map(entries);
  for (const [key, entry] of entries) {
    const f = byKey.get(key);
    if (!asMeasured(f)) continue;
    const layer = layerOf(f);
    const uppers = decks.filter((u) => u.d.key !== key && u.layer > layer);
    if (!uppers.length) continue;
    const hidden = new Map();
    for (const u of uppers) {
      const { under, feet } = underDeck(f.line, entry.stations.map((row) => row[0]), u.d);
      const read = entries.get(u.d.key).stations.filter((r) => readingOf(r) != null);
      entry.stations.forEach((row, m) => {
        const own = readingOf(row);
        if (!under[m] || own == null || hidden.has(Math.round(row[0] * 1000))) return;
        // The deck's reading nearest the station's foot along it, within
        // STAND_IN_M: on a drivable grade no more than STACKED_M off its top there.
        const near = read.filter((r) => Math.abs(r[0] - feet[m].s) <= STAND_IN_M + 1e-9).sort((x, y) => Math.abs(x[0] - feet[m].s) - Math.abs(y[0] - feet[m].s))[0];
        if (!near || Math.abs(own - readingOf(near)) > STACKED_M + 1e-9) return;
        hidden.set(Math.round(row[0] * 1000), { by: u.d.key, layers: [layer, u.layer], over_m: readingOf(near), ...(Math.abs(near[0] - feet[m].s) > STATION_M / 2 + 1e-9 ? { read_at_m: near[0] } : {}) });
      });
    }
    if (!hidden.size) continue;
    // Out of reach: at a covered station the way lies at least its
    // clearance and the deck's thickness under the deck's top; at x m along
    // from it, at most its class's grade on a deck times x higher. A reading
    // above the lowest such bound is not the way's own. Where it has no
    // grade limit (steps), nothing is out of reach.
    const depth = clearanceOf(f.tags) + DECK_THICKNESS_M;
    const grade = limitsFor(f.tags.highway, overrides).deck_grade;
    const seeds = [...hidden].map(([mm, h]) => ({ s: mm / 1000, h }));
    const boundAt = (s) => seeds.reduce((best, { s: at, h }) => {
      const z = h.over_m - depth + grade * Math.abs(s - at);
      return z < best.z - 1e-9 ? { z, at, h } : best;
    }, { z: Infinity, at: null, h: null });
    if (Number.isFinite(grade)) {
      for (const row of entry.stations) {
        const mm = Math.round(row[0] * 1000);
        const own = readingOf(row);
        if (own == null || hidden.has(mm)) continue;
        const b = boundAt(row[0]);
        if (own > b.z + 1e-9) hidden.set(mm, { by: b.h.by, layers: b.h.layers, over_m: b.h.over_m, reach: { from_m: round3(b.at), bound_m: round3(b.z) } });
      }
    }
    // Its own surface under the top: on a way the map tags on the ground
    // (no bridge, tunnel or deck tag: a ground road, an approach inside a
    // bridge's outline, a profiled ground road), a hidden station with the
    // deck class over it whose ground class lies within reach is the road
    // on the ground there (judgeStations reads it where dense enough). On a
    // way the map tags as a structure the ground class under it is the
    // terrain, not its surface.
    if (!TAGGED_STRUCTURE.has(structures.ways.get(key))) {
      for (const row of entry.stations) {
        const mm = Math.round(row[0] * 1000);
        const h = hidden.get(mm);
        if (h && row[1] > 0 && row[5] > 0 && row[6] <= boundAt(row[0]).z + 1e-9) hidden.set(mm, { ...h, own_ground: true });
      }
    }
    out.set(key, { ...entry, hidden });
  }
  return out;
}

/**
 * The stretches of ground road between two decks (docs/DECKS.md, Between
 * two decks), from the map alone, read the same way by the derive step and
 * the build: from an end of a drawn deck way, the road it runs on into
 * (carryPath, without its reach: on through way splits, never through a
 * junction), where that road ends, whole ways, at an end of another drawn
 * deck way (other ground roads may end there too: a merge at the deck's
 * end). carryPath needs one road at the deck end it starts from, so a
 * stretch is found from such an end. structures: findStructures' as the
 * map has it. Each once: [{ ways: [{ key, feature, width_m }] (in
 * order from the first deck), decks: [[key, "start"|"end"], [key, ...]]
 * (the first by key of the decks ending at each of its two nodes), ends:
 * [[{ key, end, deck (deckWays' entry) }, ...] at its first node, at its
 * second] (every drawn deck ending there, by key) }].
 */
export function stretchesBetween(features, structures, { inPlace = () => true } = {}) {
  const decks = deckWays(features, structures).filter((d) => d.drawn);
  const network = roadNetwork(features, structures);
  const endsAt = new Map();
  for (const d of decks) for (const [end, p] of [["start", d.feature.line[0]], ["end", d.feature.line.at(-1)]]) endsAt.set(keyOf(p), [...(endsAt.get(keyOf(p)) ?? []), [d.key, end]]);
  const byKey = new Map(features.map((f) => [f.source_key, f]));
  const deckByKey = new Map(decks.map((d) => [d.key, d]));
  const out = new Map();
  for (const d of decks) {
    const line = d.feature.line;
    for (const [end, p, before] of [["start", line[0], line[1]], ["end", line.at(-1), line.at(-2)]]) {
      if (!inPlace(p)) continue;
      const path = carryPath({ end: p, before, ...network, inPlace, reach: Infinity });
      if (path.none) continue;
      // It stops at another drawn deck way's end (a structure's node).
      const last = keyOf(path.path.at(-1));
      const other = (endsAt.get(last) ?? []).filter(([key, e]) => !(key === d.key && e === end));
      if (other.length === 0) continue;
      // Whole ways only: the last one runs to its own end there.
      if (!path.legs.every((l) => l.from_m <= 1e-9 && Math.abs(l.to_m - cumulative(network.roads.get(l.key).line).at(-1)) <= 1e-6)) continue;
      const ways = path.legs.map((l) => ({ key: l.key, feature: byKey.get(l.key), width_m: l.width_m }));
      const id = ways.map((w) => w.key).sort().join(",");
      // Every drawn deck ending at each of its two nodes, in key order (the verdict tries each: decksBetween).
      const byKeyEnd = (x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] < y[1] ? -1 : 1);
      const ends = [(endsAt.get(keyOf(p)) ?? []).slice().sort(byKeyEnd), other.slice().sort(byKeyEnd)].map((list) => list.map(([key, e]) => ({ key, end: e, deck: deckByKey.get(key) })));
      if (!out.has(id)) out.set(id, { ways, decks: ends.map((list) => [list[0].key, list[0].end]), ends });
    }
  }
  return [...out.values()];
}

// The stretch's height profile (decksBetween) from anchor A (an end deck's
// trusted station nearest the stretch's first node, `node`, d m from it)
// through every station of its ways (read: in order from A, each { key,
// line, over [{ s, z }] }) to anchor B: one height per place (an anchor on
// the node stands for the stretch's own station there; at a way split the
// first way's); every two consecutive within DECK_GRADE times their
// distance. Returns why not, or null.
function profileStep(A, B, read, node) {
  const profile = [{ x: -A.d, z: A.z, at: `${A.key} at ${round3(A.s)} m` }];
  let x0 = 0;
  for (const r of read) {
    const forward = keyOf(r.line[0]) === node;
    const L = r.over.at(-1).s;
    for (const st of forward ? r.over : [...r.over].reverse()) {
      const x = x0 + (forward ? st.s : L - st.s);
      if (Math.abs(x - profile.at(-1).x) < 1e-6) continue;
      profile.push({ x, z: st.z, at: `${r.key} at ${round3(st.s)} m` });
    }
    node = keyOf(forward ? r.line.at(-1) : r.line[0]);
    x0 += L;
  }
  const last = { x: x0 + B.d, z: B.z, at: `${B.key} at ${round3(B.s)} m` };
  if (Math.abs(last.x - profile.at(-1).x) < 1e-6) profile.pop();
  profile.push(last);
  for (let k = 1; k < profile.length; k++) {
    const [p, q] = [profile[k - 1], profile[k]];
    if (Math.abs(q.z - p.z) > DECK_GRADE * (q.x - p.x) + 1e-9) return `the height profile from the deck ${A.key} to the deck ${B.key} steps ${round3(q.z - p.z)} m over ${round3(q.x - p.x)} m, from ${p.at} to ${q.at}: steeper than DECK_GRADE (${DECK_GRADE}) allows`;
  }
  return null;
}

/**
 * The stretches between two decks a measurement shows as one clean deck
 * (docs/DECKS.md, Between two decks): every way of it read (readMeasurement:
 * its line and width as measured, its sources checked), every station of
 * it a trusted deck station (judgeStations: enough returns, one level, no
 * spike), and each standing more than END_JOIN_M over the survey's ground
 * there. And its height profile one drivable run: from the first end
 * deck's trusted deck station nearest the shared node (which must lie
 * within END_BLEND_M of it: else that deck is not measured near its end),
 * through every station of the stretch, to the second end deck's, one
 * height per place along the road (where an end deck's station lies on
 * the node, its reading, the measured deck already drawn, is the height
 * there and the stretch's own station there is left out; at a way split
 * inside the stretch, the first way's), every consecutive two within
 * DECK_GRADE times their distance (as judgeStations' spike rule). A deck
 * the build draws on the ground, or not at all (a guess over a passage),
 * has no trusted deck station, so a stretch meeting it is refused too. All or
 * nothing for a stretch; nothing of its tags is read. entries: the decks
 * files' (Map key → entry); surveyAt(p). Returns { decks: Map way key →
 * why it is drawn as a measured deck, not: [{ ways: [keys], decks, why }],
 * listed: every stretch [{ ways, decks (the pair it is drawn between, or
 * the first at each node), drawn, why }] (todo.json decks.between) }.
 */
export function decksBetween(stretches, entries, { surveyAt, newer = () => null, flown = null }) {
  const decks = new Map();
  const not = [];
  const listed = [];
  for (const stretch of stretches) {
    const keys = stretch.ways.map((w) => w.key);
    let why = null;
    const read = [];
    for (const w of stretch.ways) {
      if (why) break;
      const entry = entries.get(w.key) ?? null;
      if (!entry) {
        why = `${w.key}: not measured (no entry in the decks files: the derive step did not read it as a stretch, the map having changed since, or the stretch running through a structure the survey puts on the ground)`;
        break;
      }
      const m = readMeasurement(w, entry, { newer, flown });
      if (!m.measurement.read) {
        why = `${w.key}: ${m.measurement.unread}`;
        break;
      }
      const line = w.feature.line;
      const regular = stationsOf(line);
      const untrusted = m.judged.filter((r) => r.status !== "deck");
      if (untrusted.length || m.judged.length !== regular.length) {
        why = untrusted.length
          ? `${w.key}: ${untrusted.length} of its ${m.judged.length} stations not a trusted deck station (${untrusted.map((r) => `${r.why ?? r.status} at ${round3(r.s)} m`).join(", ")}): the rule needs every one`
          : `${w.key}: ${m.judged.length} of its ${regular.length} stations measured: the rule needs every one`;
        break;
      }
      const S = cumulative(line);
      const over = m.judged.map((r) => {
        const ground = surveyAt(pointAt(line, S, r.s).p) ?? null;
        return { s: r.s, z: r.z, over: ground == null ? null : round3(r.z - ground) };
      });
      const low = over.find((x) => x.over == null || !(x.over > END_JOIN_M));
      if (low) {
        why = low.over == null ? `${w.key}: the survey has no ground at ${round3(low.s)} m: its height over the ground cannot be checked`
          : `${w.key}: its deck stands ${low.over} m over the survey's ground at ${round3(low.s)} m, not more than END_JOIN_M (${END_JOIN_M} m)`;
        break;
      }
      read.push({ key: w.key, line, over });
    }
    // The end decks: at each node every drawn deck ending there, each
    // measured near it (an anchor) or said; the stretch's profile tried
    // with each pair of anchors, drawn if any gives one drivable run.
    let pair = null;
    if (!why) {
      const tried = [];
      const anchorsAt = stretch.ends.map((list) => list.map(({ key, end, deck }) => {
        const m = readMeasurement(deck, entries.get(key) ?? null, { newer, flown });
        const at = end === "start" ? 0 : cumulative(deck.feature.line).at(-1);
        // (deckStations: none when it is not measured or its measurement not read.)
        const near = m.deckStations.filter((r) => Math.abs(r.s - at) <= END_BLEND_M).sort((x, y) => Math.abs(x.s - at) - Math.abs(y.s - at))[0];
        if (near) return { key, end, d: Math.abs(near.s - at), z: near.z, s: near.s };
        const detail = !m.measurement ? "no entry in the decks files" : !m.measurement.read ? m.measurement.unread : `no trusted deck station within END_BLEND_M (${END_BLEND_M} m) of the node it shares with the stretch`;
        return { key, end, why: `the end deck ${key} is not measured near its ${end}: ${detail}` };
      }));
      const first = stretch.ends[0][0];
      for (const A of anchorsAt[0]) {
        for (const B of anchorsAt[1]) {
          if (pair) break;
          const fail = A.why ?? B.why ?? profileStep(A, B, read, keyOf(first.end === "start" ? first.deck.feature.line[0] : first.deck.feature.line.at(-1)));
          if (fail) tried.push({ A, B, fail });
          else pair = [A, B];
        }
      }
      if (!pair) {
        const named = (x) => `${x.A.key} ${x.A.end} and ${x.B.key} ${x.B.end}`;
        why = tried.length === 1 ? tried[0].fail : `no pair of the drawn decks at its two ends gives one drivable run: ${tried.map((x) => `${named(x)}: ${x.fail}`).join("; ")}`;
      }
    }
    if (why) {
      not.push({ ways: keys, decks: stretch.decks, why });
      listed.push({ ways: keys, decks: stretch.decks, drawn: false, why });
      continue;
    }
    const [a, b] = pair.map((x) => [x.key, x.end]);
    const whys = [];
    for (const { key, over } of read) {
      const z = over.map((x) => x.z);
      const o = over.map((x) => x.over);
      whys.push(`${read.length > 1 ? `${key}: ` : ""}no bridge tag in the map, but the survey (flown ${flown}) measures one deck along the whole of it (${over.length} stations, ${round3(Math.min(...z))} to ${round3(Math.max(...z))} m, ${round3(Math.min(...o))} to ${round3(Math.max(...o))} m over the survey's ground) between the decks ${a[0]} and ${b[0]}: drawn as a measured deck`);
      decks.set(key, whys.at(-1).slice(read.length > 1 ? key.length + 2 : 0));
    }
    listed.push({ ways: keys, decks: [a, b], drawn: true, why: whys.join("; ") });
  }
  return { decks, not, listed };
}

// --- The build's plan -------------------------------------------------------

// Two fixed heights meeting at a node two deck ways share (two measured
// ends, a measured station and a road's end) are averaged there; farther
// apart than this the step is listed.
export const JOINT_STEP_M = 0.5;
// A deck whose drawn ground stands at most this over its top is drawn
// DRAW_OVER_GROUND_M over that ground (so the two do not fight for pixels),
// counted; more, and the deck is drawn at its own height (under the ground)
// and listed with both numbers.
export const UNDER_GROUND_M = 0.3;

const measuredKind = (st) => st.kind === "measured" || st.kind === "measured_ground";
// A station's drawn top over ground g (listPlan): within UNDER_GROUND_M
// under the ground, or less than DRAW_OVER_GROUND_M over it, drawn
// DRAW_OVER_GROUND_M over the ground; else at its own height.
const drawnTop = (z, g) => (g == null || round3(g - z) > UNDER_GROUND_M || z >= g + DRAW_OVER_GROUND_M ? z : g + DRAW_OVER_GROUND_M);

/**
 * Each deck's heights and lists (docs/DECKS.md, The heights).
 *
 * decks: deckWays' as the map has them; entries: Map key → the decks
 * file's entry (or none); flown: the survey's date or null; newer(tags) →
 * why the map says the deck is newer than the survey, or null;
 * groundAt(p) → the ground the build draws at plan p (or null);
 * surveyAt(p) → the survey there (or null); inPlace(p); roadAt: Map "x,y"
 * of a node → [map keys of the drawn ground roads meeting there];
 * under: Map deck key → [{ s, key, ground_m, clearance_m, maxheight }]
 * (the ways mapped under it, where they cross it); landmarks: Map deck key
 * → { reason, folder }; asGround: Map key → why a structure way is a
 * ground road for a reason other than its own measurement (an approach of
 * a bridge measured on the ground); between: Map key → why a ground way
 * is drawn as a measured deck between two decks (decksBetween).
 *
 * Where a deck meets its road (carryEnds): network: the drawn ground roads
 * as carryPath reads them ({ roads, roadAt, structureNodes },
 * roadNetwork: the derive step reads the same); roadLimits: the place's
 * overrides of the road classes' limits (road-limits.mjs); underAlong(line,
 * keys) → the ways other than `keys` crossing under a plan line, as `under`
 * lists them.
 *
 * Returns { decks: [plan], onGround: Set of keys drawn as ground roads,
 * carried: [{ key (a road's), from_m, to_m, deck }] (the stretches of
 * ground roads drawn as deck, along each road's own line) }. A plan: {
 * key, reason, road_class, width_m, status ("measured", "guess",
 * "on_ground", "not_drawn"), why, stations [{ s, p, z, kind }], parts
 * [[station indices]], lists }.
 */
export function planDecks({ decks, piers = [], water = null, entries = new Map(), flown = null, newer = () => null, groundAt, surveyAt, inPlace, roadAt = new Map(), under = new Map(), landmarks = new Map(), asGround = new Map(), notDrawn = new Map(), between = new Map(), network: roadNetwork = null, roadLimits = {}, underAlong = () => [] }) {
  const plans = new Map();
  const onGround = new Set();
  const drawable = [];
  // First what is not drawn as a deck: a class drawn as nothing, a way
  // with no station in the place, a way on the ground.
  for (const d of decks) {
    const line = d.feature.line;
    const plan = { key: d.key, reason: d.reason, road_class: d.road_class, width_m: d.width_m, highway: d.feature.tags.highway, name: d.feature.tags.name ?? d.feature.tags["bridge:name"] ?? null, line, lists: {} };
    plans.set(d.key, plan);
    const entry = entries.get(d.key) ?? null;
    if (!d.drawn) {
      // A class drawn as nothing (classify.mjs roadType): not drawn; a
      // survey that shows a built deck there is said, never drawn over it.
      // Only highway=construction is "not finished": any other value says
      // its own reason, or that it has no class.
      const built = entry && entry.line_digest === lineDigest(line) ? judgeStations(entry).filter((r) => r.status === "deck").length : 0;
      const value = d.feature.tags.highway;
      const type = roadType(d.feature.tags);
      const reason = value === "construction" ? "" : type?.status === "not_drawn" ? `: ${type.why}` : type?.status === "unclassified" ? ": no class for it" : "";
      const seen = built ? `the survey (flown ${flown}) shows a built deck at ${built} of its ${entry.stations.length} stations in the place` : "";
      Object.assign(plan, { status: "not_drawn", why: `highway=${value} is drawn as nothing (classify.mjs${reason})${built ? (value === "construction" ? `; the map says it is not finished, but ${seen}` : `; ${seen}`) : ""}`, ...(built ? { built_in_survey: { stations: built, of: entry.stations.length } } : {}) });
      continue;
    }
    if (!stationsOf(line).some((st) => inPlace(st.p))) {
      Object.assign(plan, { status: "not_drawn", why: OUTSIDE_PLACE });
      continue;
    }
    const m = readMeasurement(d, entry, { newer, flown });
    plan.measurement = m.measurement;
    const spanEnds = m.measurement?.source === "profile" ? null : floatingSpan(d, piers);
    if ((m.onGround && !spanEnds) || asGround.has(d.key)) {
      Object.assign(plan, { status: "on_ground", why: m.onGround ?? asGround.get(d.key) });
      onGround.add(d.key);
      continue;
    }
    // Hidden under a higher deck, nothing of its own measured: not drawn, said.
    if (m.hidden) {
      Object.assign(plan, { status: "not_drawn", why: m.hidden });
      continue;
    }
    // Decided before the fit (guessedDecksOverPassages): not drawn, said.
    if (notDrawn.has(d.key)) {
      Object.assign(plan, { status: "not_drawn", why: notDrawn.get(d.key) });
      continue;
    }
    // A ground way the survey measures as deck between two decks (decksBetween): said.
    if (between.has(d.key)) plan.why = between.get(d.key);
    // A hidden run open on one side (hiddenSpan): not drawn, listed; decided
    // here, before any station holds a height, so no joint, end, solve or
    // part reads one for it. Too little left to draw: the way not drawn.
    const span = hiddenSpan(m);
    if (span) {
      const kept = stationsOf(line).filter((st) => inPlace(st.p) && st.s >= span.lo - 1e-3 && st.s <= span.hi + 1e-3);
      if (kept.length < 2) {
        Object.assign(plan, { status: "not_drawn", why: `hidden: not drawn: ${span.cut.map(hiddenCutText).join("; ")}; ${kept.length} station of its own left: too short to draw` });
        plan.lists.hidden_not_drawn = span.cut;
        continue;
      }
      plan.lists.hidden_not_drawn = span.cut;
    }
    if (spanEnds && !span) {
      const landings = spanEnds.ends?.map((deck, i) => {
        if (deck) return { key: deck.key, height_m: deck.top, evidence: deck.evidence };
        const p = i ? line.at(-1) : line[0];
        const h = groundAt(p);
        if (!roadAt.get(keyOf(p))?.length || !Number.isFinite(h) || (water != null && h <= water)) return null;
        return { key: null, height_m: h, evidence: "ground at connected shore path" };
      });
      if (!landings || landings.includes(null)) {
        Object.assign(plan, { status: "not_drawn", why: spanEnds.why ?? "gangway lacks a dry connected landing" });
        continue;
      }
      plan.lists.gangway = { landings, thickness_m: 0.22, evidence: "inferred slope between the current landing heights" };
    }
    drawable.push({ d, plan, m, span });
  }
  // Which nodes the drawn deck ways share (the network's joints), on the stretch of each drawn.
  const nodeWays = new Map();
  for (const { d, span } of drawable) {
    const S = cumulative(d.feature.line);
    const nodes = new Set(d.feature.line.filter((_, k) => !span || (S[k] >= span.lo - 1e-3 && S[k] <= span.hi + 1e-3)).map(keyOf));
    for (const p of nodes) nodeWays.set(p, [...(nodeWays.get(p) ?? []), d.key]);
  }
  const shared = new Set([...nodeWays].filter(([, keys]) => keys.length > 1).map(([p]) => p));
  // The ways crossing under each drawn deck, each at its station: its along
  // position put on the station grid (stationMm, as stationsOf puts it), so
  // the clearance raise and its check (listPlan) read the one station there.
  const crossingsOf = new Map();
  for (const { d, plan, m, span } of drawable) {
    const line = d.feature.line;
    const total = cumulative(line).at(-1);
    crossingsOf.set(d.key, (under.get(d.key) ?? []).map((c) => ({ ...c, s: stationMm(c.s, total) / 1000 })));
    const crossings = crossingsOf.get(d.key).map((c) => c.s);
    // A hand profile's stations are stations of the deck (readMeasurement).
    const hand = m.measurement?.source === "profile" ? m.judged.map((r) => r.s) : [];
    const S = cumulative(line);
    // A hidden run open on one side takes no part in the heights: its
    // stations are set apart until the lists (listPlan), with no height.
    const all = stationsOf(line, [...sharedAlong(line, shared), ...crossings, ...hand, ...sharpCorners(line)]).map((st) => ({ ...st, in: inPlace(st.p), node: null, z: null, kind: null, fixed: false }));
    const inSpan = (st) => !span || (st.s >= span.lo - 1e-3 && st.s <= span.hi + 1e-3);
    const stations = all.filter(inSpan);
    plan.cut = { start: all.filter((st) => st.s < span?.lo - 1e-3).map((st) => ({ ...st, cut: true })), end: all.filter((st) => st.s > span?.hi + 1e-3).map((st) => ({ ...st, cut: true })) };
    if (stations[0].s <= 1e-3) stations[0].node = keyOf(line[0]);
    if (stations.at(-1).s >= S.at(-1) - 1e-3) stations.at(-1).node = keyOf(line.at(-1));
    // The drawn stretch's end at a cut: it meets nothing, and its join says why.
    for (const c of span?.cut ?? []) (c.end === "start" ? stations[0] : stations.at(-1)).hidden_cut = c;
    line.forEach((p, k) => {
      if (!shared.has(keyOf(p))) return;
      const st = stations.find((x) => Math.abs(x.s - S[k]) < 1e-3);
      if (st) st.node = keyOf(p);
    });
    for (const st of stations) {
      st.joint = st.node != null && shared.has(st.node);
      // The other deck ways through a joint (a branch, or the next way of one deck).
      if (st.joint) st.joins_decks = nodeWays.get(st.node).filter((key) => key !== d.key);
    }
    plan.stations = stations;
    if (plan.lists.gangway) {
      // Absolute survey heights belong to the tide at acquisition. Pin
      // the hinges and let the usual deck solver interpolate between them.
      plan.status = "guess";
      for (const [i, st] of [stations[0], stations.at(-1)].entries()) {
        const roads = roadAt.get(st.node) ?? [];
        Object.assign(st, { z: plan.lists.gangway.landings[i].height_m, fixed: true,
          kind: roads.length ? "road_end" : "guess", roads });
      }
      continue;
    }
    const byMm = new Map((m.measurement?.read ? m.judged : []).map((r) => [Math.round(r.s * 1000), r]));
    for (const st of stations) {
      const r = byMm.get(Math.round(st.s * 1000));
      if (r && r.status !== "none") Object.assign(st, { z: r.z, kind: r.status === "deck" ? "measured" : r.status === "hand" ? "guess" : "measured_ground", fixed: true, ...(r.evidence ? { profile: r.evidence } : {}) });
    }
    // A hand profile's station not measured (seen or guessed) is held at its
    // height; between two of its measured stations no more than JOIN_MAX_M
    // apart it is joined (as the labels below join a gap), else a guess.
    const handMeasured = stations.filter((x) => x.profile === "measured");
    for (const st of stations) {
      if (st.profile == null || st.profile === "measured") continue;
      const [a, b] = [handMeasured.filter((x) => x.s < st.s).at(-1), handMeasured.find((x) => x.s > st.s)];
      if (a && b && b.s - a.s <= JOIN_MAX_M) st.kind = "joined";
    }
    plan.status = m.deckStations.length && m.measurement?.read ? "measured" : "guess";
  }
  // The ends: a deck way's end on a drawn ground road takes the road's
  // height there, where the measured deck nearest it (within END_BLEND_M)
  // lies within END_JOIN_M of it (or none is measured there); measured
  // stations within END_BLEND_M of a joined end are let go. Farther apart:
  // not joined, listed.
  for (const { plan } of drawable) {
    if (plan.lists.gangway) continue;
    for (const st of [plan.stations[0], plan.stations.at(-1)]) {
      const roads = roadAt.get(st.node) ?? [];
      if (roads.length === 0) continue;
      const h = groundAt(st.p);
      if (h == null) continue;
      // A hand profile's stations stand here as measured ones do, whatever their evidence.
      const anchor = (o) => measuredKind(o) || (o.profile != null && o.fixed && o.kind !== "road_end");
      const near = plan.stations.filter((o) => anchor(o) && Math.abs(o.s - st.s) <= END_BLEND_M).sort((a, b) => Math.abs(a.s - st.s) - Math.abs(b.s - st.s))[0];
      if (near && Math.abs(near.z - h) > END_JOIN_M) {
        st.not_joined = { roads, ground_m: round3(h), deck_m: round3(near.z), apart_m: round3(near.z - h) };
        continue;
      }
      const measuredHere = measuredKind(st) || st.profile != null ? st.z : null;
      Object.assign(st, { z: h, kind: "road_end", fixed: true, roads, measured_m: measuredHere, near_m: near ? near.z : null, survey_m: surveyAt(st.p) ?? h });
      for (const other of plan.stations) {
        if (other !== st && anchor(other) && Math.abs(other.s - st.s) < END_BLEND_M) {
          other.let_go_m = other.z;
          Object.assign(other, { z: null, kind: null, fixed: false });
        }
      }
    }
  }
  const network = drawable.map(({ plan }) => plan);
  solveHeights(network, surveyAt);
  // The labels: a station between two measured ones (or a measured one
  // and a road's end) no more than JOIN_MAX_M apart is joined; every other
  // unmeasured station is a guess. A deck with no measured station is a
  // guess all along.
  for (const plan of network) {
    const st = plan.stations;
    const fixedAt = st.map((x, k) => (x.fixed ? k : -1)).filter((k) => k >= 0);
    for (let k = 0; k < st.length; k += 1) {
      const x = st[k];
      if (x.fixed || x.z == null) continue;
      const before = fixedAt.filter((f) => f < k).at(-1);
      const after = fixedAt.find((f) => f > k);
      const [a, b] = [st[before], st[after]];
      const joined = a && b && (measuredKind(a) || measuredKind(b)) && (measuredKind(a) || a.kind === "road_end") && (measuredKind(b) || b.kind === "road_end") && b.s - a.s <= JOIN_MAX_M;
      x.kind = joined ? "joined" : "guess";
    }
  }
  // The guess rule's clearance, applied where a way crosses under a guessed
  // stretch (a station there): the deck raised to its ground plus its
  // clearance and the slab, falling off either side straight to the
  // stretch's held ends (its fixed stations and joints, which keep their
  // heights): at the class's drivable grade (road-limits.mjs, less
  // TRANSITION_MARGIN) where that reaches them. A deck end held only by a
  // ground road's height there (a guess, no measured deck near it) that the
  // fall cannot reach at that grade is let go of the road's height: the
  // deck falls on at the grade to its end, and carryEnds carries it on
  // along the road to meet it (a guessed transition, said). Any other held
  // station out of reach: steeper where it must (the grade gives way,
  // listed); at a held station itself it cannot be raised (the clearance
  // gives way, listed).
  for (const plan of network) {
    plan.lists.raise = [];
    // A gangway must stay on both hinges. listPlan still measures every
    // crossing and decksAcrossWays rejects a conflict instead of raising it.
    if (plan.lists.gangway) continue;
    const st = plan.stations;
    const own = limitsFor(plan.highway, roadLimits).deck_grade;
    const G = Number.isFinite(own) ? own - TRANSITION_MARGIN : DECK_GRADE;
    invariant(crossingsOf.has(plan.key), `${plan.key}: a deck of the network with no crossings read`);
    for (const c of crossingsOf.get(plan.key)) {
      const k = st.findIndex((x) => x.s === c.s);
      if (k < 0 || st[k].z == null) continue;
      const need = c.ground_m + c.clearance_m + DECK_THICKNESS_M;
      if (st[k].kind !== "guess") continue;
      if (need <= st[k].z + 1e-9) continue;
      const held = (x) => x.fixed || x.joint;
      let a = k;
      while (a > 0 && !held(st[a])) a -= 1;
      let b = k;
      while (b < st.length - 1 && !held(st[b])) b += 1;
      if (held(st[k])) {
        plan.lists.raise.push({ key: c.key, s: round3(c.s), need_m: round3(need), limit: round3(G), gave_way: "clearance", by_m: round3(need - st[k].z) });
        continue;
      }
      // A road's end out of reach at the grade: let go (carried on later).
      const freed = [];
      for (const x of [st[a], st[b]]) {
        const end = x === st[0] || x === st.at(-1);
        if (!end || x.kind !== "road_end" || x.joint || x.near_m != null || x.measured_m != null) continue;
        if ((need - x.z) / Math.max(1e-9, Math.abs(x.s - c.s)) <= G + 1e-9) continue;
        Object.assign(x, { fixed: false, kind: "guess", released: { key: c.key, road_m: x.z, need_m: need, grade: G } });
        freed.push(x);
      }
      // A freed end: as high as the fall to it from the crossing needs, and
      // no lower than the stretch's other held end falling to it at the
      // grade (so the deck between them is never steeper than the grade);
      // the stations between straight from that held end to it.
      for (const x of freed) {
        const other = x === st[a] ? st[b] : st[a];
        const fromOther = held(other) ? other.z - G * Math.abs(x.s - other.s) : -Infinity;
        x.z = Math.max(need - G * Math.abs(x.s - c.s), x.released.road_m, fromOther);
        if (!held(other)) continue;
        for (let j = a + 1; j < b; j += 1) st[j].z = other.z + ((x.z - other.z) * (st[j].s - other.s)) / (x.s - other.s);
      }
      const toA = held(st[a]) ? (need - st[a].z) / Math.max(1e-9, c.s - st[a].s) : 0;
      const toB = held(st[b]) ? (need - st[b].z) / Math.max(1e-9, st[b].s - c.s) : 0;
      const grade = Math.max(G, toA, toB);
      for (let j = a; j <= b; j += 1) {
        if (held(st[j])) continue;
        const tent = need - grade * Math.abs(st[j].s - c.s);
        if (tent > st[j].z) Object.assign(st[j], { z: tent, raised: true });
        else if (freed.includes(st[j])) st[j].raised = true;
      }
      plan.lists.raise.push({ key: c.key, s: round3(c.s), need_m: round3(need), grade: round3(grade), limit: round3(G), ...(freed.length ? { freed: freed.map((x) => (x === st[0] ? "start" : "end")) } : {}), ...(grade > G + 1e-9 ? { gave_way: "grade", by_m: round3(grade - G) } : {}) });
    }
  }
  const carried = carryEnds(network, { entries, roads: roadNetwork ?? { roads: new Map(), roadAt: new Map(), structureNodes: new Set() }, roadAt, inPlace, groundAt, roadLimits, underAlong, flown });
  smoothProfiles(network);
  roundCorners(network, roadLimits);
  overlapSurfaces(network, roadLimits, groundAt);
  jointRows(network);
  // The stations of a hidden run open on one side back in their place, with no height (not drawn).
  for (const plan of network) if (plan.cut) {
    plan.stations = [...plan.cut.start, ...plan.stations, ...plan.cut.end];
    delete plan.cut;
  }
  for (const plan of network) listPlan(plan, { groundAt, under: crossingsOf.get(plan.key), landmark: landmarks.get(plan.key) ?? null });
  const drawn = new Set(network.filter((plan) => plan.parts?.length).map((plan) => plan.key));
  return { decks: [...plans.values()], onGround, carried: carried.filter((c) => drawn.has(c.deck)) };
}

// The survey's deck running on beyond a deck end (a reading beyond it,
// decks file method 2): the trusted deck stations (MIN_DECK_DENSITY, one
// level within STACKED_M) from the end on, each within DECK_GRADE of the
// last over the distance between them (a jump is another deck, an
// overpass, not this one running on): [{ t, z }], and why the run stops.
function continuedDeck(reading, fromZ) {
  const area = STATION_M * reading.width_m;
  const run = [];
  let last = { t: 0, z: fromZ };
  for (const row of reading.stations) {
    if (row[0] <= 1e-6) continue;
    const r = stationStatus(row, area);
    if (r.status !== "deck") return { run, why: r.status === "ground" ? "the ground" : r.why };
    if (Math.abs(r.z - last.z) > DECK_GRADE * (r.s - last.t) + 1e-9) return { run, why: `a deck ${round3(r.z - last.z)} m off it (another deck)` };
    run.push((last = { t: r.s, z: r.z }));
  }
  return { run, why: "the end of the reading" };
}

const worldOf = (p) => [round3(p[0]), round3(-p[1])];

/**
 * Where a deck meets its road (docs/DECKS.md): every end of every planned
 * deck way gets one join (plan.joins), and an end standing over the
 * ground road running on from it is carried on along that road as deck.
 *
 * - joined: the deck end takes the road's height there (the road-end join
 *   above; its measured deck, if any, within END_JOIN_M of it).
 * - measured_continuation: the survey's deck runs on along the road beyond
 *   the map's end of the bridge (the reading beyond it, continuedDeck):
 *   the deck carried on at its measured heights until it meets the road;
 *   where the reading stops before that, a transition (below) after it;
 *   where none fits and the reading's end stood within END_JOIN_M over
 *   the road, ended there at its measured height, the step listed.
 * - guessed_transition: no measured deck beyond the end: carried on from
 *   the end's height down at the class's drivable grade (the stricter of
 *   the deck's and the road's, less TRANSITION_MARGIN), as far as it needs
 *   to meet the drawn road, a guess. Where the road stops first and the deck
 *   is within END_JOIN_M over it there, it is met there, steeper than that
 *   (to LAND_GRADE_MAX; both grades and the stop listed).
 * - not_joined: neither fits, listed with why: the deck end lies below its
 *   road (carrying it on would put it under the drawn ground; lowering the
 *   road would move the ground), the road stops before the deck is near it
 *   (a junction, its end, a structure, the reach, the place's edge), the
 *   road does not run on from it (a junction at the end, a sharp turn), or
 *   two ends' transitions overlap on one road.
 * - and, with no ground road at it: joint (another deck way runs on),
 *   place_edge (it goes on outside the place), no_road (nothing mapped),
 *   hidden_cut (the drawn stretch ends where a hidden run open on one side
 *   is not drawn: hiddenSpan).
 *
 * The ground is never moved: the transition is deck, a slab over the
 * ground road's stretch, whose ribbon the build leaves out (planDecks's
 * carried). Returns those stretches.
 */
function carryEnds(network, { entries, roads: carryNetwork, roadAt, inPlace, groundAt, roadLimits, underAlong, flown }) {
  const carries = [];
  for (const plan of network) {
    plan.joins = [];
    const st = plan.stations;
    for (const [side, name] of [[0, "start"], [1, "end"]]) {
      const E = side ? st.at(-1) : st[0];
      const join = { end: name, at: worldOf(E.p) };
      plan.joins.push(join);
      if (E.z == null) Object.assign(join, { status: "no_height" });
      else if (!E.in) Object.assign(join, { status: "place_edge" });
      else if (E.hidden_cut) Object.assign(join, { status: "hidden_cut", hidden: E.hidden_cut, why: `the deck ends here: beyond it, ${hiddenCutText(E.hidden_cut)}` });
      else if (!(roadAt.get(E.node) ?? []).length) Object.assign(join, E.joint ? { status: "joint", decks: E.joins_decks } : { status: "no_road" });
      else if (E.kind === "road_end") Object.assign(join, { status: "joined", roads: E.roads, road_m: round3(E.z), deck_m: E.near_m == null ? null : round3(E.near_m), ...(E.joint ? { decks: E.joins_decks } : {}) });
      if (join.status) continue;
      const roadsHere = roadAt.get(E.node);
      const g0 = groundAt(E.p);
      const notJoined = (why, extra = {}) => {
        Object.assign(join, { status: "not_joined", roads: roadsHere, deck_m: round3(E.z), road_m: g0 == null ? null : round3(g0), apart_m: g0 == null ? null : round3(E.z - g0), why, ...extra });
        E.not_joined = { roads: roadsHere, ground_m: join.road_m, deck_m: join.deck_m, apart_m: join.apart_m, why };
      };
      if (g0 == null) { notJoined("no ground drawn at its end"); continue; }
      if (E.joint) { notJoined(`another deck way (${E.joins_decks.join(", ")}) meets it there too: not carried on`); continue; }
      if (E.z <= g0) { notJoined(`the deck's end lies ${round3(g0 - E.z)} m below its road: carrying it on would put it under the drawn ground, and lowering the road would move the ground`); continue; }
      const path = carryPath({ end: side ? plan.line.at(-1) : plan.line[0], before: side ? plan.line.at(-2) : plan.line[1], ...carryNetwork, inPlace });
      if (path.none) { notJoined(`the road does not run on from it: ${path.none}`); continue; }
      const grades = [plan.highway, ...path.legs.map((l) => l.highway)].map((h) => limitsFor(h, roadLimits).deck_grade);
      const G = Math.min(...grades) - TRANSITION_MARGIN;
      if (!(G > 0) || !Number.isFinite(G)) { notJoined("its class has no drivable grade for a transition (steps)"); continue; }
      // The survey's deck beyond the map's end, where it is read and trusted.
      const entry = entries.get(plan.key) ?? null;
      const reading = entry?.beyond?.find((b) => b.end === name) ?? null;
      let unread = null;
      if (!entry || !plan.measurement) unread = "no survey of the deck";
      else if (!plan.measurement.read) unread = "its measurement is not read";
      else if (!reading) unread = "nothing read beyond this end";
      else if (reading.line_digest !== path.digest || reading.roads.join() !== path.legs.map((l) => l.key).join()) unread = "the road beyond it changed since it was measured";
      else if (reading.unchecked_sources.length) unread = `read with points of ${reading.unchecked_sources.join(", ")}, whose ground could not be checked against the terrain`;
      const cont = unread ? { run: [], why: null } : continuedDeck(reading, E.z);
      // Along the road: the measured run until it meets the drawn road, then
      // the transition at G until it does.
      const S = cumulative(path.path);
      const along = (t) => pointAt(path.path, S, Math.min(t, S.at(-1)));
      const gAt = (t) => groundAt(along(t).p);
      let [t0, z0, meet, by] = [0, E.z, null, null];
      for (const r of cont.run) {
        const [gp, gr] = [gAt(t0), gAt(r.t)];
        if (gp == null || gr == null) break;
        const [dp, dr] = [z0 - gp, r.z - gr];
        if (dr <= 0) {
          meet = t0 + ((r.t - t0) * dp) / Math.max(1e-9, dp - dr);
          by = "measured";
          break;
        }
        [t0, z0] = [r.t, r.z];
      }
      // The measured heights along the run (from the deck's end on).
      const measuredAt = (t) => {
        const pts = [{ t: 0, z: E.z }, ...cont.run];
        for (let m = 1; m < pts.length; m += 1) if (t <= pts[m].t + 1e-9) return pts[m - 1].z + ((pts[m].z - pts[m - 1].z) * (t - pts[m - 1].t)) / (pts[m].t - pts[m - 1].t);
        return pts.at(-1).z;
      };
      const measuredM = by ? meet : t0;
      let gone = null; // why the transition did not meet the road
      if (meet == null) {
        let [tp, dp] = [t0, z0 - (gAt(t0) ?? z0)];
        for (let t = t0 + 0.5; ; t += 0.5) {
          const u = Math.min(t, path.length_m);
          const g = gAt(u);
          if (g == null) { gone = "no ground drawn along the road"; break; }
          const d = z0 - G * (u - t0) - g;
          if (d <= 0) {
            meet = tp + ((u - tp) * dp) / Math.max(1e-9, dp - d);
            by = "transition";
            break;
          }
          if (u >= path.length_m - 1e-9) { gone = { over: d }; break; }
          [tp, dp] = [u, d];
        }
      }
      // No transition fits, and the measured run ends within END_JOIN_M
      // over the drawn road: the deck ends there at its measured height, the
      // step down to the road (at most END_JOIN_M) left and listed. The
      // measured side is kept; the derived road would be the one to yield,
      // which the grading, solved before the decks, cannot yet do.
      let step = null;
      if (meet == null && cont.run.length && t0 === cont.run.at(-1).t) {
        const g = gAt(t0);
        if (g != null && z0 - g <= END_JOIN_M) [meet, by, step] = [t0, "measured", { deck_m: round3(z0), road_m: round3(g), step_m: round3(z0 - g) }];
      }
      // The road stops with the deck within END_JOIN_M over it: the deck takes
      // the road's height there, as an end does that starts that near, steeper
      // than the class's grade, down to LAND_GRADE_MAX, and where that line
      // clears the ground on the way (UNDER_GROUND_M: nearer, it is drawn on
      // it). Not where only the reach or the place's edge cuts the road: what
      // is drawn would depend on where the place is cut.
      let [fall, unlanded] = [G, null];
      if (meet == null && gone.over <= END_JOIN_M && path.stop !== "reach" && path.stop !== "place_edge") {
        const grade = (z0 - gAt(path.length_m)) / (path.length_m - t0);
        let buried = false;
        for (let t = t0 + 0.5; t < path.length_m; t += 0.5) if (gAt(t) - (z0 - grade * (t - t0)) > UNDER_GROUND_M) buried = true;
        if (grade > LAND_GRADE_MAX) unlanded = `takes a grade of ${round3(grade)}, past ${LAND_GRADE_MAX}`;
        else if (buried) unlanded = "would run under the ground on the way";
        else [meet, by, fall] = [path.length_m, "transition", grade];
      }
      const freed = E.released ? `a guessed deck raised to clear ${E.released.key} under it, falling at ${round3(E.released.grade)}, does not reach the road's height (${round3(E.released.road_m)} m) by its end: its end let go of it` : null;
      const tier = cont.run.length ? null : freed ?? unread ?? `the survey shows no deck running on along the road (beyond the end: ${cont.why})`;
      if (meet == null) {
        notJoined(`${typeof gone === "string" ? gone : `no transition fits: the road runs ${round3(path.length_m)} m to ${STOP_WORDS[path.stop]}${measuredM > 0 ? ` (the survey's deck running on ${round3(measuredM)} m of it)` : ""}, where the deck carried on at a grade of ${round3(G)} would still stand ${round3(gone.over)} m over it${unlanded ? `, and landing there ${unlanded}` : ""}`}`, { road_m_at_stop: round3(gAt(path.length_m)), stop: path.stop, reach_m: round3(path.length_m) });
        continue;
      }
      const zAt = (t) => {
        if (t <= measuredM + 1e-9 && cont.run.length) return measuredAt(t);
        return z0 - fall * (t - t0);
      };
      const ts = [];
      for (let t = STATION_M; t < meet - 1e-3; t += STATION_M) ts.push(t);
      ts.push(meet);
      const stations = ts.map((t) => {
        const { p, dir } = along(t);
        const last = t === meet;
        return { t, p, dir: side ? dir : [-dir[0], -dir[1]], in: true, node: null, z: last && !step ? groundAt(p) : zAt(t), kind: t <= measuredM + 1e-9 ? "continued" : "transition", fixed: true, joint: false, carried: name, ...(last ? { meets: true } : {}) };
      });
      // Another deck way crossing over the road within the carried stretch
      // (an overpass: no node shared): the room between listed; within the
      // slab's thickness of it, or with less than MIN_HEADROOM_M between
      // the two slabs, no room: not carried.
      const over = [];
      let [through, low] = [null, null];
      const carriedLine = [...path.path.filter((q, m) => S[m] < meet - 1e-9), stations.at(-1).p];
      for (const other of network) {
        if (other === plan || !other.stations?.some((x) => x.z != null)) continue;
        for (const c of lineCrossingsAlong(carriedLine, other.line)) {
          if (c.a <= 1e-6 || c.a >= meet - 1e-6) continue;
          const oz = interpolate(other.stations.filter((x) => x.z != null), c.b);
          if (oz == null) continue;
          const z = zAt(c.a);
          const need = limitsFor(path.legs.find((l) => l.start_m <= c.a + 1e-9 && c.a <= l.start_m + (l.to_m - l.from_m) + 1e-9)?.highway ?? plan.highway, roadLimits).clearance_m;
          if (Math.abs(oz - z) < DECK_THICKNESS_M) through ??= { key: other.key, s: c.a, deck_m: oz, z };
          else if (Math.abs(oz - z) - DECK_THICKNESS_M < MIN_HEADROOM_M) low ??= { key: other.key, s: c.a, deck_m: oz, z, room: Math.abs(oz - z) - DECK_THICKNESS_M, over: oz > z };
          else over.push(oz > z ? { key: other.key, s: round3(c.a), over: true, deck_m: round3(oz), clearance_m: round3(oz - DECK_THICKNESS_M - z), need_m: round3(need) } : { key: other.key, s: round3(c.a), over: false, deck_m: round3(oz), clearance_m: round3(z - DECK_THICKNESS_M - oz), need_m: round3(limitsFor(other.highway, roadLimits).clearance_m) });
        }
      }
      if (through) {
        notJoined(`no room: ${through.key} crosses over its road ${round3(through.s)} m along at ${round3(through.deck_m)} m, within the slab's ${DECK_THICKNESS_M} m of the deck carried on there (${round3(through.z)} m)`);
        continue;
      }
      if (low) {
        notJoined(`no room: ${low.key} crosses ${low.over ? "over" : "under"} its road ${round3(low.s)} m along at ${round3(low.deck_m)} m, ${round3(low.room)} m from the deck carried on there (${round3(low.z)} m), less than the ${MIN_HEADROOM_M} m headroom of a path`);
        continue;
      }
      // The end row tilted to the road's crossfall where they meet; the tilt
      // growing from none at the deck's mapped end. Not at a step end: it
      // does not meet the road, and the measured slab is not bent toward it
      // (level across: the reading holds one height a station).
      const lastSt = stations.at(-1);
      const endF = step ? null : endFace(lastSt.p, lastSt.dir, plan.width_m / 2, lastSt.z, groundAt, Math.min(...[plan.highway, ...path.legs.filter((l) => l.start_m < meet - 1e-9).map((l) => l.highway)].map((h) => limitsFor(h, roadLimits).crossfall)));
      const tilt = endF?.tilt ?? [0, 0];
      for (const x of stations) x.tilt = [tilt[0] * (x.t / meet), tilt[1] * (x.t / meet)];
      // The stretch of each road drawn as deck (along its own line).
      const legs = path.legs.filter((l) => l.start_m < meet - 1e-9).map((l) => {
        const own = (t) => (l.forward ? l.own_start_m + (t - l.start_m) : l.own_start_m - (t - l.start_m));
        const next = path.legs[path.legs.indexOf(l) + 1];
        const [a, b] = [own(l.start_m), own(Math.min(meet, next ? next.start_m : path.length_m))];
        return { key: l.key, from_m: Math.min(a, b), to_m: Math.max(a, b) };
      });
      // The steepest measured grade carried (between neighbouring readings).
      const readings = [{ t: 0, z: E.z }, ...cont.run.filter((r) => r.t <= measuredM + 1e-9)];
      const steepest = readings.length > 1 ? Math.max(...readings.slice(1).map((r, m) => Math.abs(r.z - readings[m].z) / (r.t - readings[m].t))) : null;
      const status = by === "measured" || measuredM > 0 ? "measured_continuation" : "guessed_transition";
      Object.assign(join, {
        status, roads: path.legs.filter((l) => l.start_m < meet - 1e-9).map((l) => l.key), deck_m: round3(E.z), road_m: round3(g0), apart_m: round3(E.z - g0),
        length_m: round3(meet), measured_m: round3(measuredM), guessed_m: round3(meet - measuredM),
        ...(meet - measuredM > 1e-6 ? { grade: round3(fall), ...(fall > G ? { past_grade: round3(G), stop: path.stop } : {}), guess: tier ?? `the survey's deck running on stops ${round3(measuredM)} m along (${cont.why}) before it meets the road` } : {}),
        ...(step ? { step } : {}),
        ...(steepest != null ? { steepest_measured_grade: round3(steepest) } : {}),
        meets: { at: worldOf(stations.at(-1).p), height_m: round3(stations.at(-1).z) },
        // Its end against the road across it: the road's edges against its
        // middle (the tilt given the end row), what a level end would leave
        // (the slab over the road at one edge, the road over the slab at the
        // other) and what is left.
        ...(endF ? { end_face: endF.listed } : {}),
        ...(over.length ? { over } : {}),
        legs: legs.map((l) => ({ key: l.key, from_m: round3(l.from_m), to_m: round3(l.to_m) })),
        ...(flown && measuredM > 0 ? { flown } : {}),
      });
      // (Readings lie on whole millimetres: the last can be up to half of one
      // past the road's end.)
      carries.push({ plan, side, name, join, stations, path: path.path.slice(0, 1 + path.path.findIndex((q, m) => m > 0 && S[m] >= meet - 0.001)), meet, legs });
    }
  }
  // Two ends carried along one stretch of road (a road between two decks
  // both over it): neither is drawn, both listed.
  for (const a of carries) for (const b of carries) {
    if (a === b) continue;
    const clash = a.legs.find((x) => b.legs.some((y) => y.key === x.key && y.from_m < x.to_m - 1e-6 && x.from_m < y.to_m - 1e-6));
    if (!clash) continue;
    for (const c of [a, b]) c.clash = clash.key;
  }
  const out = [];
  for (const c of carries) {
    const E = c.side ? c.plan.stations.at(-1) : c.plan.stations[0];
    if (c.clash) {
      const { end, at } = c.join;
      const why = `another deck end's transition along ${c.clash} overlaps it (a road between two decks both over it: not built)`;
      for (const k of Object.keys(c.join)) delete c.join[k];
      Object.assign(c.join, { end, at, status: "not_joined", roads: roadAt.get(E.node), deck_m: round3(E.z), road_m: round3(groundAt(E.p)), apart_m: round3(E.z - groundAt(E.p)), why });
      E.not_joined = { roads: roadAt.get(E.node), ground_m: c.join.road_m, deck_m: c.join.deck_m, apart_m: c.join.apart_m, why };
      continue;
    }
    delete E.not_joined;
    // The ways crossing under the carried stretch: their clearance listed.
    const path = c.path.length >= 2 ? c.path : [c.path[0], c.stations.at(-1).p];
    c.join.under = underAlong(path, c.legs.map((l) => l.key)).filter((u) => u.s > 1e-6 && u.s < c.meet - 1e-6).map((u) => {
      const at = c.stations.find((x) => x.t >= u.s) ?? c.stations.at(-1);
      const before = c.stations[c.stations.indexOf(at) - 1] ?? { t: 0, z: E.z };
      const z = before.z + ((at.z - before.z) * (u.s - before.t)) / Math.max(1e-9, at.t - before.t);
      return { key: u.key, s: round3(u.s), ground_m: round3(u.ground_m), clearance_m: u.clearance_m, maxheight: u.maxheight ?? null, underside_m: round3(z - DECK_THICKNESS_M - u.ground_m) };
    });
    // On the plan's stations, in its line's sense: s past its end, or
    // before its start.
    const stations = c.stations.map(({ t, ...x }) => ({ ...x, s: c.side ? E.s + t : E.s - t }));
    if (c.side) c.plan.stations.push(...stations);
    else c.plan.stations.unshift(...stations.reverse());
    out.push(...c.legs.map((l) => ({ ...l, deck: c.plan.key, end: c.name })));
  }
  // A deck end joined at its road's height: its end row tilted to the road's
  // crossfall there as a carried end's is, the tilt fading over END_BLEND_M
  // into the deck; listed the same way.
  for (const plan of network) for (const join of plan.joins ?? []) {
    if (join.status !== "joined") continue;
    const st = plan.stations;
    const [E, next] = join.end === "start" ? [st[0], st[1]] : [st.at(-1), st.at(-2)];
    if (!next || E.z == null) continue;
    const l = Math.hypot(E.p[0] - next.p[0], E.p[1] - next.p[1]);
    if (l < 1e-9) continue;
    // The end row's direction in the line's sense (deckMesh).
    const d = join.end === "start" ? [(next.p[0] - E.p[0]) / l, (next.p[1] - E.p[1]) / l] : [(E.p[0] - next.p[0]) / l, (E.p[1] - next.p[1]) / l];
    const f = endFace(E.p, d, plan.width_m / 2, E.z, groundAt, limitsFor(plan.highway, roadLimits).crossfall);
    if (!f) continue;
    for (const x of st) {
      const k = Math.max(0, 1 - Math.abs(x.s - E.s) / END_BLEND_M);
      if (k > 0) x.tilt = [(x.tilt?.[0] ?? 0) + f.tilt[0] * k, (x.tilt?.[1] ?? 0) + f.tilt[1] * k];
    }
    join.end_face = f.listed;
  }
  // Each plan's drawn line (its map line and its carried stretches), for deckTopAt.
  for (const plan of network) {
    const mine = carries.filter((c) => c.plan === plan && !c.clash);
    if (!mine.length) continue;
    const start = mine.find((c) => c.side === 0);
    const end = mine.find((c) => c.side === 1);
    const cutAt = (c) => {
      const S = cumulative(c.path);
      return [...c.path.filter((q, m) => S[m] < c.meet - 1e-9), c.stations.at(-1).p];
    };
    plan.drawn_line = [...(start ? cutAt(start).reverse().slice(0, -1) : []), ...plan.line, ...(end ? cutAt(end).slice(1) : [])];
    plan.drawn_offset = start ? start.meet : 0;
  }
  return out;
}

// The fixed stations' heights carried along the network: each deck way's
// stations are a chain; a shared node is one point of every way through
// it (two fixed heights there averaged, the step listed past JOINT_STEP_M).
// Unknown points (unfixed shared nodes and ends) are solved by Gauss–Seidel
// on the reduced graph of fixed stations, shared nodes and ends; the
// stations between take the straight line by along distance. A network
// part with nothing fixed reads the survey at its free ends (ends with one
// link: a guess) and, without it, stays undrawn. A road's end carries the
// survey's height there (survey_m) along the whole deck, and what the fit
// moved the road by FADE_M along it (fadedMoves). Each part of the network,
// and each end's move, is solved on its own: to the last bit, what is drawn
// here depends on nothing elsewhere.
const pointOf = (plan, k) => {
  const st = plan.stations[k];
  return st.node && st.joint ? `node:${st.node}` : `${plan.key}:${k}`;
};

// The network's points: Map id -> { z, fixed, links: [[id, length]], spans:
// [{ plan, from, to }] (its links' stations), heights }.
function heightNetwork(plans) {
  const points = new Map();
  const keysOf = new Map(plans.map((plan) => [plan, plan.stations.map((_, k) => k).filter((k) => plan.stations[k].fixed || plan.stations[k].joint || k === 0 || k === plan.stations.length - 1)]));
  for (const plan of plans) {
    const keys = keysOf.get(plan);
    for (const k of keys) {
      const id = pointOf(plan, k);
      const st = plan.stations[k];
      if (!points.has(id)) points.set(id, { z: null, fixed: false, links: [], spans: [], heights: [] });
      if (st.fixed) points.get(id).heights.push({ key: plan.key, z: st.z, kind: st.kind, base: st.survey_m ?? st.z });
    }
    for (let m = 1; m < keys.length; m += 1) {
      const [a, b] = [pointOf(plan, keys[m - 1]), pointOf(plan, keys[m])];
      const length = Math.max(1e-3, plan.stations[keys[m]].s - plan.stations[keys[m - 1]].s);
      points.get(a).links.push([b, length]);
      points.get(b).links.push([a, length]);
      const span = { plan, from: keys[m - 1], to: keys[m] };
      for (const id of new Set([a, b])) points.get(id).spans.push(span);
    }
  }
  for (const point of points.values()) {
    if (point.heights.length) [point.z, point.fixed] = [point.heights.reduce((sum, h) => sum + h.base, 0) / point.heights.length, true];
  }
  return { points, keysOf };
}

function settle(points, ids) {
  for (let round = 0; round < 20000; round += 1) {
    let change = 0;
    for (const id of ids) {
      const point = points.get(id);
      if (point.fixed) continue;
      let [sum, weight] = [0, 0];
      for (const [w, length] of point.links) {
        const z = points.get(w).z;
        if (z == null) continue;
        sum += z / length;
        weight += 1 / length;
      }
      if (weight === 0) continue;
      const z = sum / weight;
      change = Math.max(change, point.z == null ? Infinity : Math.abs(z - point.z));
      point.z = z;
    }
    if (change < 1e-7) break;
  }
}

// What the roads' moves at their ends add to each station: Map plan ->
// heights. One end at a time: its move there, nothing at the network's other
// fixed points and nothing FADE_M along the decks from it, straight between.
function fadedMoves(plans, points) {
  const added = new Map(plans.map((plan) => [plan, plan.stations.map(() => 0)]));
  for (const [end, { heights }] of points) {
    const move = heights.reduce((sum, h) => sum + (h.z - h.base), 0) / Math.max(1, heights.length);
    if (move === 0) continue;
    // The points it reaches, nearest first.
    const reach = new Map([[end, 0]]);
    const open = new Set([end]);
    while (open.size) {
      const id = [...open].reduce((a, b) => (reach.get(b) < reach.get(a) ? b : a));
      open.delete(id);
      for (const [w, length] of points.get(id).links) {
        const d = reach.get(id) + length;
        if (points.get(w).fixed || d >= Math.min(FADE_M, reach.get(w) ?? Infinity)) continue;
        reach.set(w, d);
        open.add(w);
      }
    }
    // How far from a point its height runs: on to the next point where they
    // meet, else down to nothing by FADE_M from the end.
    const left = (id) => (reach.has(id) ? FADE_M - reach.get(id) : 0);
    const meet = (a, b, length) => reach.has(a) && reach.has(b) && left(a) + left(b) > length;
    const near = new Map([...reach.keys()].map((id) => [id, { z: id === end ? move : 0, fixed: id === end, links: [] }]));
    near.set("nothing", { z: 0, fixed: true, links: [] });
    for (const id of reach.keys()) near.get(id).links = points.get(id).links.map(([w, length]) => (meet(id, w, length) ? [w, length] : ["nothing", Math.min(left(id), length)]));
    settle(near, [...reach.keys()]);
    for (const { plan, from, to } of new Set([...reach.keys()].flatMap((id) => points.get(id).spans))) {
      const [a, b] = [pointOf(plan, from), pointOf(plan, to)];
      const [sa, sb] = [plan.stations[from].s, plan.stations[to].s];
      const height = (id, d) => (reach.has(id) ? near.get(id).z * Math.max(0, 1 - d / Math.min(left(id), sb - sa)) : 0);
      // (The key stations' moves are their points', added below.)
      for (let k = from + 1; k < to; k += 1) {
        const s = plan.stations[k].s;
        added.get(plan)[k] += meet(a, b, sb - sa) ? near.get(a).z + ((near.get(b).z - near.get(a).z) * (s - sa)) / (sb - sa) : height(a, s - sa) + height(b, sb - s);
      }
    }
    for (const id of reach.keys()) points.get(id).move = (points.get(id).move ?? 0) + near.get(id).z;
  }
  return added;
}

// Every station's height, straight between the key stations' (null where one has none).
function alongKeys(plan, keys, heightAt) {
  const heights = plan.stations.map(() => null);
  for (const k of keys) heights[k] = heightAt(k);
  for (let m = 1; m < keys.length; m += 1) {
    const [a, b] = [keys[m - 1], keys[m]];
    if (heights[a] == null || heights[b] == null) continue;
    const [sa, sb] = [plan.stations[a].s, plan.stations[b].s];
    for (let k = a + 1; k < b; k += 1) heights[k] = heights[a] + ((heights[b] - heights[a]) * (plan.stations[k].s - sa)) / (sb - sa);
  }
  return heights;
}

function solveHeights(plans, surveyAt) {
  const { points, keysOf } = heightNetwork(plans);
  const steps = [];
  for (const [id, { heights }] of points) {
    if (heights.length === 0) continue;
    const step = Math.max(...heights.map((h) => h.z)) - Math.min(...heights.map((h) => h.z));
    if (round3(step) > JOINT_STEP_M) steps.push({ id, step_m: round3(step), heights: heights.map(({ base: _, ...h }) => ({ ...h, z: round3(h.z) })) });
  }
  // Network parts with nothing fixed: their free ends (one link) read the survey.
  const part = new Map();
  for (const id of points.keys()) {
    if (part.has(id)) continue;
    const members = [];
    const stack = [id];
    part.set(id, id);
    while (stack.length) {
      const v = stack.pop();
      members.push(v);
      for (const [w] of points.get(v).links) if (!part.has(w)) {
        part.set(w, id);
        stack.push(w);
      }
    }
    const inPart = new Set(members);
    if (!members.some((v) => points.get(v).fixed)) for (const plan of plans) for (const k of [0, plan.stations.length - 1]) {
      const v = pointOf(plan, k);
      if (!inPart.has(v) || points.get(v).links.length > 1) continue;
      const h = surveyAt(plan.stations[k].p);
      if (h == null) continue;
      Object.assign(points.get(v), { z: h, fixed: true, free_end: true });
    }
    settle(points, members);
  }
  const moves = fadedMoves(plans, points);
  for (const plan of plans) {
    plan.lists.joint_steps = steps.filter((x) => x.heights.some((h) => h.key === plan.key)).map(({ id: _, ...x }) => x);
    const keys = new Set(keysOf.get(plan));
    const heights = alongKeys(plan, keysOf.get(plan), (k) => points.get(pointOf(plan, k)).z);
    plan.stations.forEach((st, k) => {
      const move = keys.has(k) ? points.get(pointOf(plan, k)).move ?? 0 : moves.get(plan)[k];
      const z = heights[k] == null ? null : heights[k] + move;
      if (!keys.has(k)) {
        if (z != null) st.z = z;
      } else if (points.get(pointOf(plan, k)).free_end) Object.assign(st, { z, kind: "guess", free_end: true });
      else if (!st.fixed || st.joint) [st.z, st.kind] = [z, st.fixed ? st.kind : z == null ? null : "guess"];
    });
  }
}

// A deck's profile smoothed within its measurement (docs/DECKS.md, The
// profile): a measured deck's heights are each station's median, and the
// stations' small scatter (a few centimetres) reads as changes of grade a
// car would feel (the drive check's smoothness). Each drawn run of
// stations is given the least change of grade per metre (the least
// squares of it, weighted by length) with every height within SMOOTH_M of
// its plan; the stations that hold the deck to its neighbours (a joint, a
// road's end, a carried deck's last station where it meets its road, a
// part's ends) and every guess (its height a rule's: a road's end, a
// clearance raise, a transition at its class's grade) keep theirs. A real corner sharper than SMOOTH_M allows
// stays (the check finds it); how far each moved is listed
// (lists.smoothed).
export const SMOOTH_M = 0.05;
const SMOOTH_FREE = new Set(["measured", "measured_ground", "joined", "continued"]);
function smoothProfiles(network) {
  for (const plan of network) {
    const st = plan.stations;
    if (!st?.length) continue;
    let [moved, largest] = [0, 0];
    // Runs of drawn stations (the parts listPlan draws).
    const runs = [];
    let run = [];
    for (const x of st) {
      if (x.in && x.z != null) run.push(x);
      else if (run.length) (runs.push(run), (run = []));
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      const n = r.length;
      if (n < 4) continue;
      const z0 = r.map((x) => x.z);
      const z = [...z0];
      const free = r.map((x, i) => i > 0 && i < n - 1 && SMOOTH_FREE.has(x.kind) && !x.joint && !x.raised);
      if (!free.some(Boolean)) continue;
      const s = r.map((x) => x.s);
      // The change of grade at station i, times the root of its length (so
      // the sum of squares is the length-weighted integral): (g_i − g_{i−1}) / √w.
      const term = (i) => {
        const [h0, h1] = [s[i] - s[i - 1], s[i + 1] - s[i]];
        if (h0 < 1e-6 || h1 < 1e-6) return 0;
        return ((z[i + 1] - z[i]) / h1 - (z[i] - z[i - 1]) / h0) / Math.sqrt((h0 + h1) / 2);
      };
      for (let sweep = 0; sweep < SMOOTH_SWEEPS; sweep += 1) {
        let change = 0;
        for (let j = 1; j < n - 1; j += 1) {
          if (!free[j]) continue;
          // The terms touching z_j, linear in it: a z_j + b each.
          let [aa, ab] = [0, 0];
          const keep = z[j];
          for (const i of [j - 1, j, j + 1]) {
            if (i < 1 || i > n - 2) continue;
            z[j] = 0;
            const b = term(i);
            z[j] = 1;
            const a = term(i) - b;
            aa += a * a;
            ab += a * b;
          }
          z[j] = keep;
          if (aa < 1e-12) continue;
          const want = Math.max(z0[j] - SMOOTH_M, Math.min(z0[j] + SMOOTH_M, -ab / aa));
          change = Math.max(change, Math.abs(want - z[j]));
          z[j] = want;
        }
        if (change < 1e-6) break;
      }
      r.forEach((x, i) => {
        // (Under a micrometre is the solver's rounding: the plan's height stays.)
        const d = Math.abs(z[i] - z0[i]);
        if (d < 1e-6) return;
        if (d > 1e-3) moved += 1;
        largest = Math.max(largest, d);
        x.z = z[i];
      });
    }
    plan.lists.smoothed = { stations: moved, largest_m: round3(largest), within_m: SMOOTH_M };
  }
}
const SMOOTH_SWEEPS = 20000;

// Where a deck's line turns (docs/DECKS.md, Its line's corners): the
// map's line is a polyline, and a slab drawn along it turns at each vertex
// at once (on the test places a vertex of 2 to 30° read as a radius of 11 to
// 250 m against the class's minimum). The slab follows the line with each
// corner rounded: a circular arc tangent to the two segments, of the
// class's minimum radius (road-limits.mjs, PLAN_MARGIN wider), else the
// widest that fits: its ends within half of each segment (so arcs never
// meet) and short of a shared node (where another deck's end is fixed).
// Each station keeps its distance along the line and moves onto the arc;
// its height is unchanged. A corner the map draws tighter than the class's
// radius stays tighter, listed (lists.corners), never hidden.
export const PLAN_MARGIN = 0.1;
// A corner is rounded only where no station moves more than this share of
// the deck's width off the map's line, so the line stays within the slab's
// middle half (the drive check follows a slab carried along a road only
// while its middle lies within a quarter width of the road's line).
export const PLAN_MOVE_SHARE = 0.25;
function roundCorners(network, roadLimits) {
  for (const plan of network) {
    const st = plan.stations;
    if (!st?.length) continue;
    const line = plan.drawn_line ?? plan.line;
    const offset = plan.drawn_offset ?? 0;
    const S = cumulative(line);
    // The class's minimum radius, PLAN_MARGIN wider.
    const want = (1 + PLAN_MARGIN) / limitsFor(plan.highway, roadLimits).turn;
    const fixed = st.filter((x) => x.joint).map((x) => x.s + offset);
    const cap = PLAN_MOVE_SHARE * plan.width_m;
    const corners = [];
    const skipped = [];
    for (let k = 1; k < line.length - 1; k += 1) {
      const d1 = norm2(line[k], line[k - 1]), d2 = norm2(line[k + 1], line[k]);
      if (!d1 || !d2) continue;
      const cross = d1[0] * d2[1] - d1[1] * d2[0];
      const theta = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
      if (theta < 1e-4) continue;
      const tan = Math.tan(theta / 2);
      let room = Math.min(S[k] - S[k - 1], S[k + 1] - S[k]) / 2;
      for (const f of fixed) room = Math.min(room, Math.abs(f - S[k]));
      const at = [round3(line[k][0]), round3(-line[k][1])];
      const deg = round3((theta * 180) / Math.PI);
      if (room <= 1e-6) {
        skipped.push({ at, turn_deg: deg, why: "a node another deck way shares is at the corner (its end is fixed there)" });
        continue;
      }
      const R = Math.min(want, room / tan);
      // The deepest move, at the corner itself: R (sec(θ/2) − 1).
      const deepest = R * (1 / Math.cos(theta / 2) - 1);
      if (deepest > cap + 1e-9) {
        skipped.push({ at, turn_deg: deg, radius_m: round3(R), move_m: round3(deepest), cap_m: round3(cap), why: `rounding it would move the deck ${round3(deepest)} m off the map's line, past a quarter of its width (${round3(cap)} m)` });
        continue;
      }
      const T = R * tan;
      const turn = Math.sign(cross) || 1;
      const p1 = [line[k][0] - T * d1[0], line[k][1] - T * d1[1]];
      const c = [p1[0] - turn * R * d1[1], p1[1] + turn * R * d1[0]];
      corners.push({ k, from: S[k] - T, to: S[k] + T, theta, R, turn, p1, c, tighter: R < want - 1e-6 });
    }
    let moved = 0;
    for (const x of st) {
      const u = x.s + offset;
      const cn = corners.find((q) => u > q.from + 1e-9 && u < q.to - 1e-9);
      if (!cn) continue;
      const phi = cn.turn * cn.theta * ((u - cn.from) / (cn.to - cn.from));
      const r = [cn.p1[0] - cn.c[0], cn.p1[1] - cn.c[1]];
      const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
      const p = [cn.c[0] + r[0] * cos - r[1] * sin, cn.c[1] + r[0] * sin + r[1] * cos];
      moved = Math.max(moved, Math.hypot(p[0] - x.p[0], p[1] - x.p[1]));
      x.p = p;
    }
    plan.lists.corners = { rounded: corners.length, moved_m: round3(moved), want_radius_m: round3(want),
      tighter: corners.filter((q) => q.tighter).map((q) => ({ at: [round3(line[q.k][0]), round3(-line[q.k][1])], turn_deg: round3((q.theta * 180) / Math.PI), radius_m: round3(q.R) })), not_rounded: skipped };
  }
}

// Where two decks overlap (docs/DECKS.md, Where two decks overlap): two
// slabs side by side whose widths overlap in plan at nearly one height
// (their tops within DECK_THICKNESS_M: neither is over the other) are one
// road surface there, as at a merge, a fork or two carriageways side by
// side. Each slab's half facing the other is tilted across to the straight
// line between the two decks' heights at their lines, so in the overlap
// both read one surface (each deck's own line keeps its height). Read per
// drawn station: the nearest other deck's line on each side, beside it
// (the direction to it at least OVERLAP_ALONG_DEG off this deck's own, and
// where its nearest point is the other's first or last, at least
// OVERLAP_END_DEG off: not the next way of one deck running on ahead),
// farther than MESH_GAP_M (at
// a shared node the two are one height already) and nearer than the two
// half widths. The facing edge is tilted to the straight line from this
// deck's height at its line to the other's at the foot of the edge on the
// other's line. The tilt is capped at the class's crossfall (road-limits.mjs,
// less TRANSITION_MARGIN), with whatever tilt the end already has; what the
// cap leaves between the slab and the other deck's line is listed
// (lists.overlaps), never hidden.
export const OVERLAP_ALONG_DEG = 15;
export const OVERLAP_END_DEG = 60;
function overlapSurfaces(network, roadLimits, groundAt) {
  const drawn = network.map((plan) => {
    // Each station's drawn top (lifted onto the ground where listPlan lifts it: drawnTop).
    const st = plan.stations.filter((x) => x.in && x.z != null).map((x) => Object.assign(Object.create(x), { z: drawnTop(x.z, groundAt(x.p)), of: x }));
    const xs = st.map((x) => x.p[0]), ys = st.map((x) => x.p[1]);
    return { plan, st, half: plan.width_m / 2, box: st.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null };
  }).filter((d) => d.st.length >= 2);
  const [cosAlong, cosEnd] = [OVERLAP_ALONG_DEG, OVERLAP_END_DEG].map((deg) => Math.cos((deg * Math.PI) / 180));
  // The nearest point of a drawn deck's line to p: { d, z, q, dir (its
  // segment's), end (it is the line's first or last point) }.
  const nearest = (o, p) => {
    let best = null;
    for (let k = 1; k < o.st.length; k += 1) {
      const [a, b] = [o.st[k - 1], o.st[k]];
      const [dx, dy] = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
      const l2 = dx * dx + dy * dy;
      const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a.p[0]) * dx + (p[1] - a.p[1]) * dy) / l2)) : 0;
      const q = [a.p[0] + t * dx, a.p[1] + t * dy];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const atStart = k === 1 && t <= 1e-9;
      const atEnd = k === o.st.length - 1 && t >= 1 - 1e-9;
      if (!best || d < best.d) best = { d, z: a.z + t * (b.z - a.z), q, dir: l2 > 1e-12 ? [dx / Math.sqrt(l2), dy / Math.sqrt(l2)] : [1, 0], end: atStart || atEnd, cutEnd: (atStart && a.hidden_cut != null) || (atEnd && b.hidden_cut != null) };
    }
    return best;
  };
  const tilts = new Map();
  for (const A of drawn) {
    const cap = Math.max(0, limitsFor(A.plan.highway, roadLimits).crossfall - TRANSITION_MARGIN);
    const found = new Map();
    for (let k = 0; k < A.st.length; k += 1) {
      const x = A.st[k];
      const [a, b] = [A.st[Math.max(0, k - 1)], A.st[Math.min(A.st.length - 1, k + 1)]];
      const l = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]);
      if (l < 1e-9) continue;
      const d = [(b.p[0] - a.p[0]) / l, (b.p[1] - a.p[1]) / l];
      const n = [-d[1], d[0]];
      // On each side (left: +n, deckMesh's left edge), the nearest deck beside it.
      const side = [null, null];
      for (const B of drawn) {
        if (B === A || !B.box) continue;
        const reach = A.half + B.half;
        if (x.p[0] < B.box[0] - reach || x.p[0] > B.box[2] + reach || x.p[1] < B.box[1] - reach || x.p[1] > B.box[3] + reach) continue;
        const m = nearest(B, x.p);
        // A deck's drawn end at a cut (its join hidden_cut): nothing lies beside it to meet.
        if (!m || m.cutEnd || m.d <= MESH_GAP_M || m.d >= reach || Math.abs(m.z - x.z) >= DECK_THICKNESS_M) continue;
        const u = [(m.q[0] - x.p[0]) / m.d, (m.q[1] - x.p[1]) / m.d];
        if (Math.abs(u[0] * d[0] + u[1] * d[1]) > (m.end ? cosEnd : cosAlong)) continue;
        const i = u[0] * n[0] + u[1] * n[1] >= 0 ? 0 : 1;
        if (!side[i] || m.d < side[i].d) side[i] = { ...m, key: B.plan.key, B };
      }
      for (const [i, m] of side.entries()) {
        if (!m) continue;
        // The facing edge's foot on the other's line: the straight line
        // across runs from this line (x.z) to there, over the edge's
        // distance to this line and on to the foot (past the other's line:
        // less). Where the other line bends or the two diverge, the edge's
        // foot is not the station's.
        const sign = i === 0 ? 1 : -1;
        const e = [x.p[0] + sign * n[0] * A.half, x.p[1] + sign * n[1] * A.half];
        const f = nearest(m.B, e);
        const sideOf = (q) => Math.sign(m.dir[0] * (q[1] - m.q[1]) - m.dir[1] * (q[0] - m.q[0]));
        const span = A.half + (sideOf(e) === sideOf(x.p) || sideOf(e) === 0 ? f.d : -f.d);
        if (!(span > MESH_GAP_M)) continue;
        const want = (f.z - x.z) / span;
        const already = (x.tilt?.[i] ?? 0) / A.half;
        const slope = Math.max(-cap, Math.min(cap, already + want)) - already;
        if (!tilts.has(x)) tilts.set(x, [0, 0]);
        tilts.get(x)[i] = slope * A.half;
        // What is left at the other deck's line, past the cap.
        const left = Math.abs(want - slope) * span;
        const got = found.get(m.key) ?? { key: m.key, stations: 0, steepest: 0, capped: 0, left_m: 0 };
        got.stations += 1;
        got.steepest = Math.max(got.steepest, Math.abs(slope + already));
        if (left > 1e-3) [got.capped, got.left_m] = [got.capped + 1, Math.max(got.left_m, left)];
        found.set(m.key, got);
      }
    }
    A.plan.lists.overlaps = [...found.values()].sort((p, q) => (p.key < q.key ? -1 : 1)).map((f) => ({ key: f.key, stations: f.stations, steepest: round3(f.steepest), ...(f.capped ? { capped: f.capped, capped_at: round3(cap + TRANSITION_MARGIN), left_m: round3(f.left_m) } : {}) }));
  }
  // Applied after every deck is read, so each reads the others' untilted heights.
  for (const [x, t] of tilts) x.of.tilt = [(x.of.tilt?.[0] ?? 0) + t[0], (x.of.tilt?.[1] ?? 0) + t[1]];
}

// Two deck ways meeting end to end at a node only they share, one running
// on into the other (within 60°): both slabs
// end on one row there, square to the direction from the one's last
// station before the node to the other's first after it (each way's own
// sense), so they meet edge to edge instead of each ending square to its
// own last stretch (joint_dir, used by deckMesh).
function jointRows(plans) {
  const at = new Map();
  for (const plan of plans) for (const [i, st] of [plan.stations[0], plan.stations.at(-1)].entries()) {
    if (!st.joint || st.node == null) continue;
    if (!at.has(st.node)) at.set(st.node, []);
    at.get(st.node).push({ plan, st, next: i === 0 ? plan.stations[1] : plan.stations.at(-2), start: i === 0 });
  }
  for (const ends of at.values()) {
    if (ends.length !== 2 || !ends.every((e) => e.next)) continue;
    const [a, b] = ends;
    // Only where one runs on into the other (turning less than 60°), not
    // at a fork or a merge where both leave or both arrive.
    const node = a.st.p;
    const inA = [node[0] - a.next.p[0], node[1] - a.next.p[1]], outB = [b.next.p[0] - node[0], b.next.p[1] - node[1]];
    const cos = (inA[0] * outB[0] + inA[1] * outB[1]) / (Math.hypot(...inA) * Math.hypot(...outB) || 1);
    if (cos < 0.5) continue;
    for (const [e, o] of [[a, b], [b, a]]) {
      // From this way's neighbour, through the node, to the other's.
      const d = [o.next.p[0] - e.next.p[0], o.next.p[1] - e.next.p[1]];
      const l = Math.hypot(...d);
      if (l < 1e-9) continue;
      // In the way's own sense: away from its start, or into its end.
      e.st.joint_dir = e.start ? [-d[0] / l, -d[1] / l] : [d[0] / l, d[1] / l];
    }
  }
}

// What a planned deck lists (docs/DECKS.md, The lists), and its drawn parts.
function listPlan(plan, { groundAt, under, landmark }) {
  const st = plan.stations;
  // The parts drawn: runs of stations in the place with a height.
  const parts = [];
  let run = [];
  st.forEach((x, k) => {
    if (x.in && x.z != null) run.push(k);
    else if (run.length) (parts.push(run), (run = []));
  });
  if (run.length) parts.push(run);
  plan.parts = parts.filter((p) => p.length >= 2);
  if (plan.parts.length === 0) {
    plan.status = "not_drawn";
    plan.why = st.filter((x) => x.in).length < 2 ? "one station of it in the place: too short to draw" : "no height: nothing measured, and no ground road or survey at its ends";
    return;
  }
  // Every drawn station, and the deck way's own (not its stretches carried
  // on along its roads, which its joins list).
  const drawn = plan.parts.flat().map((k) => st[k]);
  const own = drawn.filter((x) => !x.carried);
  const share = (kind) => round3(own.filter((x) => x.kind === kind).length / own.length);
  let [above, aboveAt] = [-Infinity, null];
  let under0 = null;
  let lifted = 0;
  for (const x of drawn) {
    const g = groundAt(x.p);
    x.ground_m = g;
    if (g == null) continue;
    if (x.z - g > above) [above, aboveAt] = [x.z - g, x.p];
    // A tube's level lies under the ground by design (docs/STRUCTURES.md,
    // A tube): drawn at its own height, never lifted, not listed under it.
    if (plan.reason === "tube") continue;
    // The drawn ground over the deck's top: within UNDER_GROUND_M drawn on
    // it (counted), past it drawn at its own height and listed.
    x.draw_z = plan.lists.gangway ? x.z : drawnTop(x.z, g);
    if (round3(g - x.z) > UNDER_GROUND_M) {
      if (!under0 || round3(g - x.z) > under0.by_m) under0 = { by_m: round3(g - x.z), deck_m: round3(x.z), ground_m: round3(g), kind: x.kind, at: [round3(x.p[0]), round3(-x.p[1])] };
    } else if (x.draw_z !== x.z) lifted += 1;
  }
  const underCount = plan.reason === "tube" ? 0 : drawn.filter((x) => x.ground_m != null && round3(x.ground_m - x.z) > UNDER_GROUND_M).length;
  const world = (p) => [round3(p[0]), round3(-p[1])];
  // A part's end: a joint with another deck way (not an end of the deck),
  // the place's edge (the deck goes on outside it), or an end of the deck.
  const ends = plan.parts.flatMap((part) => [[part[0], -1], [part.at(-1), 1]]).map(([k, side]) => {
    const x = st[k];
    const over = x.ground_m == null ? null : round3(x.z - x.ground_m);
    const beyond = st[k + side];
    const what = x.carried ? "carried" : x.joint ? "joint" : beyond && !beyond.in ? "place_edge" : "end";
    return { at: world(x.p), s: round3(x.s), what, height_m: round3(x.z), over_ground_m: over, joins: x.kind === "road_end" ? x.roads : [], ...(x.measured_m != null ? { measured_m: round3(x.measured_m) } : {}), ...(x.not_joined ? { not_joined: x.not_joined } : {}) };
  });
  const letGo = st.filter((x) => x.let_go_m != null);
  // The steepest grade drawn (the slab's top), between neighbouring
  // stations; past DECK_GRADE listed (too_steep): how much it drops over
  // how long, what holds the stations either side (measured or joined both:
  // a measured fault; else a flag), and the other deck ways meeting it
  // within END_BLEND_M of it, whose deck its stations may have read (two
  // ramps branching over one another: the survey's returns of both lie in
  // each one's strip near the branch). Nothing is smoothed.
  const drawnZ = (x) => x.draw_z ?? x.z;
  let [steepest, steepAt, steepPair, steepCount] = [0, null, null, 0];
  for (const part of plan.parts) for (let m = 1; m < part.length; m += 1) {
    const [a, b] = [st[part[m - 1]], st[part[m]]];
    if (b.s - a.s < 0.5 || a.carried || b.carried) continue;
    const grade = Math.abs(drawnZ(b) - drawnZ(a)) / (b.s - a.s);
    if (grade > DECK_GRADE + 1e-9) steepCount += 1;
    if (grade > steepest) [steepest, steepAt, steepPair] = [grade, world(a.p), [a, b]];
  }
  let tooSteep = null;
  if (steepest > DECK_GRADE + 1e-9) {
    const [a, b] = steepPair;
    const sure = (x) => x.kind === "measured" || x.kind === "measured_ground" || x.kind === "joined";
    const near = st.filter((x) => x.joins_decks?.length && x.s >= a.s - END_BLEND_M && x.s <= b.s + END_BLEND_M);
    const drop = Math.abs(drawnZ(b) - drawnZ(a));
    tooSteep = {
      grade: round3(steepest), drop_m: round3(drop), over_m: round3(b.s - a.s), excess_m: round3(drop - DECK_GRADE * (b.s - a.s)),
      from_s: round3(a.s), to_s: round3(b.s), at: steepAt, kinds: [a.kind, b.kind], measured: sure(a) && sure(b), stretches: steepCount,
      near_branch: [...new Set(near.flatMap((x) => x.joins_decks))].sort(),
    };
  }
  plan.lists = {
    ...plan.lists,
    shares: { measured: share("measured"), on_ground: share("measured_ground"), joined: share("joined"), road_end: share("road_end"), guess: share("guess") },
    raised: drawn.some((x) => x.raised),
    length_m: round3(plan.parts.reduce((sum, part) => {
      const mine = part.filter((k) => !st[k].carried);
      return sum + (mine.length ? st[mine.at(-1)].s - st[mine[0]].s : 0);
    }, 0)),
    above_ground_m: round3(above),
    above_ground_at: aboveAt && world(aboveAt),
    steepest_grade: round3(steepest),
    steepest_at: steepAt,
    too_steep: tooSteep,
    under_ground: under0 ? { ...under0, stations: underCount } : null,
    lifted_onto_ground: lifted,
    ends,
    ends_above: ends.filter((e) => e.what === "end" && e.over_ground_m != null && e.over_ground_m > END_ABOVE_M),
    ends_not_joined: ends.filter((e) => e.not_joined),
    leaves_place: ends.filter((e) => e.what === "place_edge").length,
    let_go: letGo.length ? { stations: letGo.length, largest_m: round3(Math.max(...letGo.map((x) => Math.abs(x.let_go_m - x.z)))) } : null,
    clearances: under.map((c) => {
      const at = interpolate(st, c.s);
      return { key: c.key, s: round3(c.s), ground_m: round3(c.ground_m), clearance_m: c.clearance_m, maxheight: c.maxheight ?? null, underside_m: at == null ? null : round3(at - slabThickness(plan) - c.ground_m) };
    }),
    needs_design: landmark ? "landmark" : above > UNSUPPORTED_M ? "unsupported" : null,
    ...(landmark ? { landmark } : {}),
    // Where it meets its roads (carryEnds): one join for each end.
    joins: plan.joins ?? [],
    carried_m: round3((plan.joins ?? []).reduce((sum, j) => sum + (j.length_m ?? 0), 0)),
  };
}

// slack: how far past its stations a line may still be read. Stations lie on
// whole millimetres, so a line can end up to half a millimetre past its last.
const interpolate = (stations, s, slack = 1e-9) => {
  for (let k = 1; k < stations.length; k += 1) {
    const [a, b] = [stations[k - 1], stations[k]];
    if (s >= a.s - slack && s <= b.s + slack && a.z != null && b.z != null) return a.z + ((b.z - a.z) * (s - a.s)) / Math.max(1e-9, b.s - a.s);
  }
  return null;
};

// What the drawn ground stands over, by the kind of the deck's station there.
export const underWhat = (kind) => (kind === "measured" ? "its measured top" : kind === "measured_ground" ? "its top measured on the ground" : "its guessed top");

/** A deck's too_steep list (listPlan) in words. */
export function tooSteepText(t) {
  const sides = t.measured ? "measured or joined either side" : `${t.kinds.map((k) => k ?? "no height").join(" and ")}: not measured or joined both sides`;
  const branch = t.near_branch.length ? `; stations near a branch may read the neighbouring deck (${t.near_branch.join(", ")} meets it within ${END_BLEND_M} m)` : "";
  return `drawn steeper than drivable: a grade of ${t.grade} (past ${DECK_GRADE}), ${t.drop_m} m over ${t.over_m} m between its stations at ${t.from_s} and ${t.to_s} m (${sides}) at world ${t.at.join(", ")}${t.stretches > 1 ? `, ${t.stretches} stretches past ${DECK_GRADE} in all` : ""}${branch}`;
}

// The joins of a deck end a ground road meets (carryEnds).
export const JOIN_STATUSES = Object.freeze(["joined", "measured_continuation", "guessed_transition", "not_joined"]);

// A deck end's face against its road (endFace) in words.
const endFaceText = (f) => (f ? `; its end row tilted to the road's crossfall (the road's edges ${f.road_left_m} and ${f.road_right_m} m off its middle, a crossfall of ${f.crossfall}${f.capped_at != null ? `, the tilt capped at ${f.capped_at}` : ""}: a level end would stand ${f.level.over_m} m over the road at one edge and ${f.level.under_m} m under it at the other), leaving ${f.left.over_m} m over and ${f.left.under_m} m under${f.past_m != null ? `, past ${f.past_m} m: an end face left` : ""}${f.ground_past_limit ? `; the road's ground is tilted ${round3(f.crossfall * 100)} % across, past its limit of ${round3(f.capped_at * 100)} %: the road's ground is at fault, not the deck` : ""}` : "");

/** A deck end's join (carryEnds) in words. */
export function joinText(j) {
  const roads = (j.roads ?? []).join(", ");
  if (j.status === "measured_continuation" || j.status === "guessed_transition") {
    const joinedAt = j.step ? `, ending at its last measured height ${j.step.deck_m} m, ${j.step.step_m} m over the road (${j.step.road_m} m): a step left (within the join tolerance, ${END_JOIN_M} m; no transition fits)` : "";
    const measured = j.measured_m > 0 ? `the survey's deck running on ${j.measured_m} m beyond the map's bridge, measured${j.steepest_measured_grade != null ? ` (steepest ${j.steepest_measured_grade})` : ""}${joinedAt}` : null;
    const guessed = j.guessed_m > 0 ? `${measured ? "then " : ""}a transition of ${j.guessed_m} m at a grade of ${j.grade}${j.past_grade ? ` (past its class's ${j.past_grade}: the road stops at ${STOP_WORDS[j.stop]})` : ""}, a guess (${j.guess})` : null;
    const under = (j.under ?? []).map((u) => `; over ${u.key} with ${u.underside_m} m under its slab`).join("");
    const over = (j.over ?? []).map((o) => (o.over ? `; under ${o.key} (its deck ${o.deck_m} m) with ${o.clearance_m} m to its slab's underside${o.clearance_m < o.need_m ? `, ${round3(o.need_m - o.clearance_m)} m less than ${o.need_m} m` : ""}` : `; over ${o.key} (its deck ${o.deck_m} m) with ${o.clearance_m} m under its slab${o.clearance_m < o.need_m ? `, ${round3(o.need_m - o.clearance_m)} m less than ${o.need_m} m` : ""}`)).join("");
    const faceText = endFaceText(j.end_face);
    return `its ${j.end} (world ${j.at.join(", ")}) stood ${j.apart_m} m over its road (deck ${j.deck_m} m, road ${j.road_m} m): carried on ${j.length_m} m along ${roads} as deck until it meets the road${j.step ? ` (a ${j.step.step_m} m step)` : ""} at world ${j.meets.at.join(", ")}, ${j.meets.height_m} m: ${[measured, guessed].filter(Boolean).join(", ")}${faceText}${under}${over}`;
  }
  if (j.status === "not_joined") return `a ground road (${roads}) meets its ${j.end} at world ${j.at.join(", ")}${j.apart_m == null ? "" : ` ${Math.abs(j.apart_m)} m ${j.apart_m > 0 ? "below" : "above"} the deck (deck ${j.deck_m} m, road ${j.road_m} m)`}: not joined: ${j.why}`;
  if (j.status === "joined") return `its ${j.end} joined to ${roads} at its height, ${j.road_m} m${j.deck_m != null ? ` (the measured deck ${j.deck_m} m)` : ""}${endFaceText(j.end_face)}`;
  if (j.ways_not_drawn?.length) return `its ${j.end} (world ${j.at.join(", ")}) joins nothing: the way it meets, ${j.ways_not_drawn.map((w) => `${w.key} (${w.why})`).join(", ")}, is not drawn on the ground inside ${[...new Set(j.ways_not_drawn.flatMap((w) => w.buildings))].join(", ")} (a way above the ground inside a building, docs/SHAPES.md rule f)`;
  return `its ${j.end}: ${j.status.replaceAll("_", " ")}`;
}

// Retain the design flag on provisional geometry. The flag alone no
// longer says whether the builder has placed anything below the deck.
export function supportText(lists) {
  const sites = lists.supports.flatMap(r => r.sites);
  const authored = lists.supports.flatMap(r => r.authored);
  const rejected = lists.supports.flatMap(r => r.rejected);
  const missing = lists.supports.filter(r => !r.sites.length && !r.authored.length).map(r => r.part);
  return `provisional supports, needs design: ${sites.length} generated columns, ${rejected.length} rejected` +
    (rejected.length ? ` (${rejected.map(s => s.source + " " + s.reason).join(", ")})` : "") +
    (authored.length ? `; authored seats: ${authored.map(s => s.source + " in " + s.piece).join(", ")}` : "") +
    (missing.length ? `; no mapped column drawn on parts: ${missing.join(", ")}` : "");
}

/** A plan's words for the lists. */
export function deckText(plan) {
  const name = plan.name ? `${plan.name} (${plan.key})` : `${plan.highway} ${plan.key}`;
  if (plan.status === "not_drawn" || plan.status === "on_ground") return `${name}: ${plan.status === "on_ground" ? "a road on the ground" : "not drawn"}: ${plan.why}`;
  const l = plan.lists;
  const m = plan.measurement;
  const shares = `${round3(l.shares.measured * 100)} % of its stations its deck measured${l.shares.on_ground ? `, ${round3(l.shares.on_ground * 100)} % measured on the ground (no deck there: drawn at the ground)` : ""}, ${round3(l.shares.joined * 100)} % joined straight between measured stations, ${round3(l.shares.road_end * 100)} % at a road's end, ${round3(l.shares.guess * 100)} % a guess`;
  // A hand profile (deck-profile.mjs): its file, its evidence, and the derived reading it replaces.
  const r = m?.replaced;
  const how = m?.source === "profile"
    ? `${plan.status === "measured" ? "measured" : "a guess"} from the hand profile ${m.profile.folder} (${m.profile.stations} stations: ${m.profile.measured} measured, ${m.profile.seen} seen, ${m.profile.guess} guessed), replacing the derived reading (${r ? `${r.read ? `${r.deck} of its ${r.stations} stations a trusted deck${Object.keys(r.failures).length ? `; not trusted: ${Object.entries(r.failures).map(([why, n]) => `${n} ${why}`).join(", ")}` : ""}` : `not read: ${r.unread}`}` : "none: the derive step did not measure it"}): ${shares}`
    : plan.status === "measured"
    ? `measured (the survey's ${m.surface_class === 1 ? 'unclassified elevated walkway' : 'bridge-deck'} returns, flown ${m.flown}): ${round3(l.shares.measured * 100)} % of its stations its deck measured${l.shares.on_ground ? `, ${round3(l.shares.on_ground * 100)} % measured on the ground (no deck there: drawn at the ground)` : ""}, ${round3(l.shares.joined * 100)} % joined straight between measured stations, ${round3(l.shares.road_end * 100)} % at a road's end, ${round3(l.shares.guess * 100)} % a guess`
    : `a guess (${m ? `its measurement not used: ${m.unread ?? m.unused ?? "no station of a deck"}` : "no measurement"}): its ends at the ground road they meet, straight between${l.raised ? ", raised to clear the ways under it" : ""}`;
  const failures = m && Object.keys(m.failures).length ? `; stations not trusted: ${Object.entries(m.failures).map(([why, n]) => `${n} ${why}`).join(", ")}` : "";
  const design = l.supports ? `; ${supportText(l)}` : l.needs_design === "landmark" ? `; a landmark, needs design (${l.landmark.folder}: ${l.landmark.reason})` : l.needs_design === "unsupported" ? `; unsupported, needs design: it stands up to ${l.above_ground_m} m over the ground (drawn as a plain slab, ${slabThickness(plan)} m thick, no supports)` : "";
  const ends = l.ends_above.length ? `; ${l.ends_above.map((e) => `deck end above ground by ${e.over_ground_m} m at world ${e.at.join(", ")}`).join("; ")}` : "";
  const blend = l.let_go ? `; ${l.let_go.stations} measured stations within ${END_BLEND_M} m of a road's end let go (the road's height and the deck's up to ${l.let_go.largest_m} m apart)` : "";
  const notJoined = (l.joins ?? []).map((j) => (j.status === "not_joined" || j.status === "measured_continuation" || j.status === "guessed_transition" || j.ways_not_drawn?.length ? `; ${joinText(j)}` : "")).join("");
  const edge = l.leaves_place ? `; it leaves the place (${l.leaves_place} end${l.leaves_place === 1 ? "" : "s"} at the place's edge)` : "";
  const raise = (l.raise ?? []).filter((r) => r.gave_way || r.freed).map((r) => r.gave_way === "grade" ? `; raised over ${r.key} at a grade of ${r.grade} (${r.by_m} over the drivable ${r.limit ?? DECK_GRADE}): the grade gave way to the clearance` : r.gave_way === "clearance" ? `; over ${r.key} it cannot be raised (a held station there): the clearance gave way by ${r.by_m} m` : `; raised over ${r.key}, falling at ${r.grade}: its ${r.freed.join(" and ")} let go of the road's height there (carried on along the road)`).join("");
  const steps = (l.joint_steps ?? []).map((x) => `; a ${x.step_m} m step where it meets ${x.heights.filter((h) => h.key !== plan.key).map((h) => h.key).join(", ") || "itself"} (two held heights there, averaged)`).join("");
  const under = l.under_ground ? `; the drawn ground stands up to ${l.under_ground.by_m} m over ${underWhat(l.under_ground.kind)} at ${l.under_ground.stations} stations (deck ${l.under_ground.deck_m} m, ground ${l.under_ground.ground_m} m at world ${l.under_ground.at.join(", ")}): drawn at its own height, under the ground` : "";
  const lifted = l.lifted_onto_ground ? `; ${l.lifted_onto_ground} station${l.lifted_onto_ground === 1 ? "" : "s"} drawn on the ground (the deck within ${UNDER_GROUND_M} m under it, or less than ${DRAW_OVER_GROUND_M} m over it)` : "";
  const steep = l.too_steep ? `; ${tooSteepText(l.too_steep)}` : "";
  const smoothed = l.smoothed?.stations ? `; its profile smoothed within ${l.smoothed.within_m} m of its plan (${l.smoothed.stations} station${l.smoothed.stations === 1 ? "" : "s"} moved, the most ${l.smoothed.largest_m} m)` : "";
  const c = l.corners;
  const corners = c?.tighter?.length ? `; its line turns tighter than its class's radius (${c.want_radius_m} m with the margin) at ${c.tighter.length} corner${c.tighter.length === 1 ? "" : "s"}, drawn at the widest arc that fits there: ${c.tighter.map((t) => `${t.radius_m} m (a ${t.turn_deg}° turn) at world ${t.at.join(", ")}`).join("; ")}` : "";
  const notRounded = c?.not_rounded?.length ? `; ${c.not_rounded.length} corner${c.not_rounded.length === 1 ? "" : "s"} of its line not rounded: ${c.not_rounded.map((t) => `a ${t.turn_deg}° turn at world ${t.at.join(", ")}, ${t.why}`).join("; ")}` : "";
  const overlaps = (l.overlaps ?? []).map((o) => `; one surface with ${o.key} where their slabs overlap (${o.stations} station${o.stations === 1 ? "" : "s"}, tilted across up to ${round3(o.steepest * 100)} %${o.capped ? `; at ${o.capped} the tilt is capped at ${round3(o.capped_at * 100)} %, leaving up to ${o.left_m} m between this slab and ${o.key}'s line` : ""})`).join("");
  const between = plan.reason === "between" ? `; ${plan.why}` : "";
  const cutText = (l.hidden_not_drawn ?? []).map((c) => `; ${hiddenCutText(c)}`).join("");
  return `${name}, ${round3(l.length_m)} m drawn${l.carried_m ? ` (and ${l.carried_m} m carried on along its roads)` : ""}: ${how}${between}${failures}${design}${ends}${notJoined}${raise}${steps}${steep}${smoothed}${corners}${notRounded}${overlaps}${cutText}${under}${lifted}${blend}${edge}`;
}

// --- The slab ---------------------------------------------------------------

/**
 * A drawn part's slab rows (deckMesh): one row per kept station, mitred,
 * at half the width across; u_m shifts the row's middle sideways (positive
 * to the left, looking along the part), as a line parallel to the
 * stations' line. A station within MESH_GAP_M of the last one kept (a
 * crossing's or a joint's beside a regular one) makes no row of its own:
 * two rows that close, turned apart, fold the slab and open a crack beside
 * the fold. A row whose edge point does not move on past the last kept
 * row's (a tight turn's inside: the rows cross) is left out too, a corner's
 * own row last. Returns
 * [{ x (the station), m (its position in the part), d, n, w (half width
 * along the row), uo (the middle's shift along the row), zTop, tl, tr, l,
 * r, c (the middle) }].
 */
export function slabRows(plan, part, { u_m = 0, rowsAt = [] } = {}) {
  const half = plan.width_m / 2;
  const all = part.map((k) => plan.stations[k]);
  // rowsAt: positions that always make a row (where two slabs hand over:
  // docs/STRUCTURES.md); a station within MESH_GAP_M of one makes none.
  // A sharp corner makes one too, and turns the slab in that one row.
  const apart = (x, y) => Math.hypot(x.p[0] - y.p[0], x.p[1] - y.p[1]) >= MESH_GAP_M;
  const forced = rowsAt.map((m) => all[m]), last = all.at(-1);
  const corners = all.filter((x, m) => m > 0 && x !== last && sharpTurn(all[m - 1].p, x.p, all[m + 1].p) && [all[0], last, ...forced].every((y) => apart(x, y)));
  const st = all.map((x, m) => ({ ...x, m })).filter((_, m) => {
    const x = all[m];
    return m === 0 || x === last || rowsAt.includes(m) || corners.includes(x) || [all[m - 1], last, ...forced, ...corners].every((y) => apart(x, y));
  });
  const geo = st.map((x, m) => {
    const before = m > 0 ? norm2(st[m].p, st[m - 1].p) : null;
    const after = m < st.length - 1 ? norm2(st[m + 1].p, st[m].p) : null;
    // A joint's end row runs along the two ways' direction there (jointRows).
    const end = !(before && after);
    const d = end && x.joint_dir ? x.joint_dir : before && after ? norm2v([before[0] + after[0], before[1] + after[1]]) ?? after : before ?? after;
    const n = [-d[1], d[0]];
    const own = before ?? after;
    const cos = before && after ? Math.max(0.5, n[0] * -before[1] + n[1] * before[0]) : x.joint_dir ? Math.max(0.5, n[0] * -own[1] + n[1] * own[0]) : 1;
    const w = half / cos;
    const uo = u_m / cos;
    // Its top at the height listPlan draws it (draw_z: lifted onto the
    // ground only within UNDER_GROUND_M, counted there), else its own.
    // A carried station's tilt across (carryEnds: the road's crossfall where it meets it), left and right.
    const [tl, tr] = x.tilt ?? [0, 0];
    return { x, m: x.m, turn: before && after ? 1 - before[0] * after[0] - before[1] * after[1] : 0, d, n, w, uo, zTop: x.draw_z ?? x.z, tl, tr, l: [x.p[0] + (uo + w) * n[0], x.p[1] + (uo + w) * n[1]], r: [x.p[0] + (uo - w) * n[0], x.p[1] + (uo - w) * n[1]], c: [x.p[0] + uo * n[0], x.p[1] + uo * n[1]] };
  });
  const kept = [geo[0]];
  // Whether b's edges move on past a's, onward between the two rows'
  // directions: past a square corner nothing moves on along a's alone.
  const past = (a, b) => {
    const along = norm2v([a.d[0] + b.d[0], a.d[1] + b.d[1]]) ?? b.d;
    return [[a.l, b.l], [a.r, b.r]].every(([pa, pb]) => (pb[0] - pa[0]) * along[0] + (pb[1] - pa[1]) * along[1] >= 0.05);
  };
  for (let m = 1; m < geo.length; m += 1) {
    const b = geo[m];
    // At a corner the straight rows running into it give way to its own.
    let k = kept.length - 1;
    while (k > 0 && !rowsAt.includes(kept[k].m) && b.turn > kept[k].turn + 0.01 && !past(kept[k], b)) k -= 1;
    if (past(kept[k], b)) kept.length = k + 1;
    if (m < geo.length - 1 && !rowsAt.includes(b.m) && !past(kept.at(-1), b)) continue;
    kept.push(b);
  }
  return kept;
}

/**
 * Where a slab's drawn edges cross the line through plan point p along the
 * unit vector n: [u, u] along n from p, the lower first; null where the
 * rows do not reach across p. Read from its rows (slabRows: the edges l and
 * r, straight between two rows, as deckMesh draws them): the one reading of
 * where a drawn slab lies (a tube's levels: tube.mjs). reach: read on past
 * the end rows this far along them (a way's end node a few centimetres
 * short of where its slab is read; the slab beyond is the next way's).
 */
export function slabEdgesAcross(rows, p, n, { reach = 0 } = {}) {
  const d = [n[1], -n[0]];
  const on = (q, g, t) => [q[0] + t * g.d[0], q[1] + t * g.d[1]];
  if (reach > 0 && rows.length) {
    const [a, b] = [rows[0], rows.at(-1)];
    rows = [{ l: on(a.l, a, -reach), r: on(a.r, a, -reach) }, ...rows, { l: on(b.l, b, reach), r: on(b.r, b, reach) }];
  }
  const cross = (pts) => {
    let best = null;
    for (let k = 1; k < pts.length; k += 1) {
      const [a, b] = [pts[k - 1], pts[k]].map((q) => [(q[0] - p[0]) * d[0] + (q[1] - p[1]) * d[1], (q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1]]);
      if ((a[0] > 1e-9 && b[0] > 1e-9) || (a[0] < -1e-9 && b[0] < -1e-9)) continue;
      const t = Math.abs(b[0] - a[0]) < 1e-12 ? 0 : -a[0] / (b[0] - a[0]);
      const u = a[1] + t * (b[1] - a[1]);
      if (best == null || Math.abs(u) < Math.abs(best)) best = u;
    }
    return best;
  };
  const left = cross(rows.map((g) => g.l));
  const right = cross(rows.map((g) => g.r));
  return left == null || right == null ? null : [Math.min(left, right), Math.max(left, right)];
}

/**
 * A planned deck's slab as solids (the pieces' mesh layout, pieces.mjs
 * pieceMesh: positions world [x, y, z], groups by colour): per drawn part,
 * its top at the stations' heights (DRAW_OVER_GROUND_M over the ground
 * where it lies on it), its underside thickness_m below (DECK_THICKNESS_M
 * for the build's own decks; a structure's roadway states its own), its
 * sides and ends; mitred at the stations (slabRows). u_m shifts the slab
 * sideways off its stations' line, and plan_width_m is the width the plan
 * was made at, where its tilt across reaches (a structure's roadway draws
 * its own width over the way's plan: docs/STRUCTURES.md); colours { top,
 * side } as [r, g, b]; rowsAt: positions in the part that always make a
 * row (slabRows). Triangles wound so their normal
 * points out.
 */
export function deckMesh(plan, { caps = [true, true], span = null, thickness_m = slabThickness(plan), u_m = 0, colours = null, plan_width_m = plan.width_m, rowsAt = [] } = {}) {
  const positions = [];
  const top = { colour: colours?.top ?? DECK_COLOUR_TOP, triangles: [] };
  const side = { colour: colours?.side ?? DECK_COLOUR_SIDE, triangles: [] };
  const vertex = (p) => positions.push(p.map((v) => Math.round(v * 10000) / 10000)) - 1;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tri = (group, a, b, c, out) => {
    const n = cross(sub(positions[b], positions[a]), sub(positions[c], positions[a]));
    if (Math.hypot(...n) < 1e-12) return;
    group.triangles.push(n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0 ? [a, b, c] : [a, c, b]);
  };
  const quad = (group, a, b, c, d, out) => {
    tri(group, a, b, c, out);
    tri(group, a, c, d, out);
  };
  for (const part of plan.parts) {
    const kept = slabRows(plan, part, { u_m, rowsAt });
    // span [from, to] (a piece of the part, station positions in it): only
    // the quads starting in it; the rows from the whole part.
    const [from, to] = span ?? [0, part.length - 1];
    const lo = Math.max(0, kept.findLastIndex((g) => g.m <= from));
    const hi = Math.max(lo, kept.findIndex((g) => g.m >= to));
    // A part with a row tilted across (carryEnds: an end at a road's
    // crossfall) has a middle vertex in every row, so its line keeps the
    // stations' heights (a quad's diagonal would carry the tilt onto it).
    const tilted = kept.some((g) => g.tl !== 0 || g.tr !== 0);
    // The plan's surface across a row (its tilt, left and right of its
    // line, reached at the plan's own half width) read where this slab's
    // edges lie: a slab wider or narrower than the plan, or shifted off its
    // line, draws the plan's surface there, extended straight past it.
    const across = (g, o) => (o >= 0 ? g.tl : g.tr) * ((Math.abs(o) / g.w) * (plan.width_m / plan_width_m));
    const rows = kept.slice(lo, (hi < 0 ? kept.length - 1 : hi) + 1).map((g) => {
      const { x, n, d, zTop, w, uo, l, r } = g;
      const at = (q, z) => [q[0], z, -q[1]];
      const [zl, zr] = [zTop + across(g, uo + w), zTop + across(g, uo - w)];
      return { left: vertex(at(l, zl)), right: vertex(at(r, zr)), leftLow: vertex(at(l, zl - thickness_m)), rightLow: vertex(at(r, zr - thickness_m)), n, d,
        ...(tilted ? { mid: vertex(at(x.p, zTop)), midLow: vertex(at(x.p, zTop - thickness_m)) } : {}) };
    });
    for (let m = 1; m < rows.length; m += 1) {
      const [a, b] = [rows[m - 1], rows[m]];
      const leftOut = [a.n[0], 0, -a.n[1]];
      if (tilted) {
        quad(top, a.left, a.mid, b.mid, b.left, [0, 1, 0]);
        quad(top, a.mid, a.right, b.right, b.mid, [0, 1, 0]);
        quad(side, a.leftLow, a.midLow, b.midLow, b.leftLow, [0, -1, 0]);
        quad(side, a.midLow, a.rightLow, b.rightLow, b.midLow, [0, -1, 0]);
      } else {
        quad(top, a.left, a.right, b.right, b.left, [0, 1, 0]);
        quad(side, a.leftLow, a.rightLow, b.rightLow, b.leftLow, [0, -1, 0]);
      }
      quad(side, a.left, b.left, b.leftLow, a.leftLow, leftOut);
      quad(side, a.right, b.right, b.rightLow, a.rightLow, [-leftOut[0], 0, -leftOut[2]]);
    }
    const [first, last] = [rows[0], rows.at(-1)];
    const cap = (row, out) => {
      if (tilted) {
        quad(side, row.left, row.mid, row.midLow, row.leftLow, out);
        quad(side, row.mid, row.right, row.rightLow, row.midLow, out);
      } else quad(side, row.left, row.right, row.rightLow, row.leftLow, out);
    };
    if (caps[0]) cap(first, [-first.d[0], 0, first.d[1]]);
    if (caps[1]) cap(last, [last.d[0], 0, -last.d[1]]);
  }
  return { positions, groups: [top, side].filter((g) => g.triangles.length) };
}
/**
 * The top of the drawn decks over plan p (the highest, where they cross),
 * or null: p within a drawn deck's half width of its line, its stations'
 * heights straight between them.
 */
export function deckTopAt(plans) {
  // A deck carried on along its roads: its drawn line holds those stretches (carryEnds).
  const drawn = plans.filter((plan) => plan.parts?.length).map((plan) => ({ plan, line: plan.drawn_line ?? plan.line, offset: plan.drawn_offset ?? 0 }))
    .map((d) => ({ ...d, S: cumulative(d.line), box: boxOf(d.line, d.plan.width_m / 2) }));
  return (p) => {
    let top = null;
    for (const { plan, line, offset, S, box } of drawn) {
      if (p[0] < box[0] || p[0] > box[2] || p[1] < box[1] || p[1] > box[3]) continue;
      const at = projectOn(line, S, p);
      if (at.d > plan.width_m / 2) continue;
      const z = interpolate(plan.stations.filter((x) => x.in && x.z != null), at.s - offset, 0.001);
      if (z != null && (top == null || z > top)) top = z;
    }
    return top;
  };
}
const norm2 = (b, a) => norm2v([b[0] - a[0], b[1] - a[1]]);
const norm2v = (v) => {
  const l = Math.hypot(v[0], v[1]);
  return l > 1e-12 ? [v[0] / l, v[1] / l] : null;
};

// --- The ground under a deck: seen, and smears ------------------------------

/**
 * Whether the derive step read a ground return at plan p under a deck:
 * true (seen), false (inside the deck's corridor, no ground return), or
 * null (outside every measured corridor: not known). entries: the decks
 * file's entries.
 */
export function groundSeenIndex(entries, lineOf) {
  const unseen = new Set();
  const corridors = [];
  for (const e of entries) {
    const line = lineOf(e.source_key);
    if (!line || e.line_digest !== lineDigest(line)) continue;
    for (const [j, i0, i1] of e.unseen) for (let i = i0; i <= i1; i += 1) unseen.add(`${i},${j}`);
    corridors.push({ line, half: e.corridor_m, box: boxOf(line, e.corridor_m) });
  }
  return (p) => {
    const [i, j] = [Math.floor(p[0]), Math.floor(p[1])];
    const c = [i + 0.5, j + 0.5];
    const inside = corridors.some((k) => c[0] >= k.box[0] && c[0] <= k.box[2] && c[1] >= k.box[1] && c[1] <= k.box[3] && toLine(c, k.line) <= k.half);
    if (!inside) return null;
    return !unseen.has(`${i},${j}`);
  };
}
const boxOf = (line, pad) => [Math.min(...line.map((p) => p[0])) - pad, Math.min(...line.map((p) => p[1])) - pad, Math.max(...line.map((p) => p[0])) + pad, Math.max(...line.map((p) => p[1])) + pad];
function toLine(p, line) {
  let best = Infinity;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]));
  }
  return best;
}

/**
 * The smears of the survey along ground ways under decks (docs/DECKS.md,
 * The ground under a deck). ways: [{ key, line, half_m, from_m, to_m, by
 * (the decks over it) }] (the covered stretches under a structure);
 * seenAt(p) (groundSeenIndex); surveyAt(p); deckOver(p) → the drawn deck's
 * top over p, or null. A smear: a run of the way's centre line, inside the
 * stretch, with no ground return (seenAt false), bounded both sides by
 * points with one (seenAt true), where the survey rises more than SMEAR_M
 * over the straight line between the survey at the two bounding points,
 * and a drawn deck stands over the survey somewhere along the run (its
 * highest such top listed). Each { key, by,
 * from_m, to_m, excess (along → metres the survey stands over the line,
 * never under 0), worst: { s, at, survey_m, line_m, excess_m } }.
 */
export function findSmears(ways, { seenAt, surveyAt, deckOver, step = 0.5 }) {
  const out = [];
  for (const w of ways) {
    const S = cumulative(w.line);
    const total = S.at(-1);
    const samples = [];
    for (let s = Math.max(0, w.from_m); s <= Math.min(total, w.to_m) + 1e-9; s += step) {
      const { p } = pointAt(w.line, S, s);
      samples.push({ s, p, seen: seenAt(p), survey: surveyAt(p) });
    }
    for (let a = 0; a < samples.length; a += 1) {
      if (samples[a].seen !== false) continue;
      let b = a;
      while (b + 1 < samples.length && samples[b + 1].seen === false) b += 1;
      const [lo, hi] = [samples[a - 1], samples[b + 1]];
      if (lo?.seen === true && hi?.seen === true && lo.survey != null && hi.survey != null) {
        const lineAt = (s) => lo.survey + ((hi.survey - lo.survey) * (s - lo.s)) / (hi.s - lo.s);
        let worst = null;
        for (let k = a; k <= b; k += 1) {
          const x = samples[k];
          if (x.survey == null) continue;
          const excess = x.survey - lineAt(x.s);
          if (!worst || excess > worst.excess_m) worst = { s: x.s, at: x.p, survey_m: x.survey, line_m: lineAt(x.s), excess_m: excess };
        }
        // A deck over the run: its top over the survey at some point of it.
        let deck = null;
        for (let k = a; k <= b && worst; k += 1) {
          const top = deckOver(samples[k].p);
          if (top != null && samples[k].survey != null && top > samples[k].survey && (deck == null || top > deck)) deck = top;
        }
        if (worst && worst.excess_m > SMEAR_M && deck != null) {
          const [from, to] = [lo.s, hi.s];
          out.push({
            key: w.key, by: w.by, from_m: round3(from), to_m: round3(to), half_m: w.half_m, line: w.line,
            excess: (s) => (s < from || s > to ? 0 : Math.max(0, surveyAlong(w.line, S, s, surveyAt) - (lo.survey + ((hi.survey - lo.survey) * (s - from)) / (to - from)))),
            worst: { s: round3(worst.s), at: worst.at, survey_m: round3(worst.survey_m), line_m: round3(worst.line_m), excess_m: round3(worst.excess_m), deck_m: round3(deck) },
          });
        }
      }
      a = b;
    }
  }
  return out;
}
const surveyAlong = (line, S, s, surveyAt) => surveyAt(pointAt(line, S, s).p) ?? 0;

/**
 * The amount the ground is judged against under smears: at plan p, the
 * smear's excess at p's place along its way, for p within the way's half
 * width and `reach` (the field's brush) of its centre line over the run;
 * 0 elsewhere. A cut into a smear (field below the survey) is judged
 * against the line, not the survey (ground-field.mjs judged).
 */
export function smearAt(smears, reach) {
  const zones = smears.map((m) => ({ ...m, S: cumulative(m.line), box: boxOf(m.line, m.half_m + reach) }));
  return (p) => {
    let most = 0;
    for (const z of zones) {
      if (p[0] < z.box[0] || p[0] > z.box[2] || p[1] < z.box[1] || p[1] > z.box[3]) continue;
      const at = projectOn(z.line, z.S, p);
      if (at.d > z.half_m + reach || at.s < z.from_m || at.s > z.to_m) continue;
      most = Math.max(most, z.excess(at.s));
    }
    return most;
  };
}
function projectOn(line, S, p) {
  let best = { s: 0, d: Infinity };
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    if (l2 === 0) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
    const dist = Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
    if (dist < best.d) best = { s: S[k - 1] + t * Math.sqrt(l2), d: dist };
  }
  return best;
}

// --- The guess rule's clearance -------------------------------------------

/**
 * Before the fit (docs/DECKS.md, A deck across a way): each deck way whose
 * height would be a guess (planDecks' rule: no measured deck station read,
 * readMeasurement) crossing over a drawn building passage in the place. A
 * passage moves no deck, so the guess rule cannot raise it clear, and a
 * guessed height is no ground to stand a slab over a road on: it is not
 * drawn (planDecks notDrawn), and as it is decided before the fit, nothing
 * is graded as covered by it (a way is covered only by what is drawn).
 * decks: deckWays'; passages: [{ key, line }] (the drawn ones); entries,
 * newer, flown: as planDecks'; inPlace(p). Returns [{ deck, way, kind
 * ("passage"), deck_height ("guess"), drawn: false, at (world), room_m:
 * null, need_m: null, text }] and notDrawn: Map deck key → why.
 */
export function guessedDecksOverPassages(decks, passages, { entries = new Map(), newer = () => null, flown = null, inPlace = () => true } = {}) {
  const conflicts = [];
  const notDrawn = new Map();
  for (const d of decks) {
    if (!d.drawn) continue;
    const over = passages.flatMap((w) => lineCrossings(d.feature.line, w.line).filter((c) => inPlace(c.point)).map((c) => ({ way: w.key, at: c.point })));
    if (!over.length) continue;
    const m = readMeasurement(d, entries.get(d.key) ?? null, { newer, flown });
    // On the ground, measured, or hidden under a higher deck (not drawn for that): no guess over the passage.
    if (m.onGround || m.hidden || (m.deckStations.length && m.measurement?.read)) continue;
    for (const o of over) {
      const at = [round3(o.at[0]), round3(-o.at[1]) || 0];
      conflicts.push({ deck: d.key, way: o.way, kind: "passage", deck_height: "guess", drawn: false, at, room_m: null, need_m: null,
        text: `the deck ${d.key} (its height a guess, not measured) crosses over the passage ${o.way} at world ${at.join(", ")}: a passage moves no deck, so the guess rule cannot raise it clear: the deck is not drawn (decided before the fit: nothing graded as covered by it)` });
    }
    notDrawn.set(d.key, `its height is a guess, and it crosses over ${[...new Set(over.map((o) => `the passage ${o.way}`))].join(" and ")}, which moves no deck: not drawn (decided before the fit; listed, a failure of the build)`);
  }
  return { conflicts, notDrawn };
}

/**
 * A deck across a way (docs/DECKS.md): a planned deck (measured or a
 * guess) leaving less room under its slab than a drawn way's clearance
 * where the way crosses under it: a mapped road the guess rule could not
 * raise it clear of (its lists.clearances), or a drawn building passage
 * (passages: [{ key, line, tags }], which raises no deck; its room read
 * from the deck's top less DECK_THICKNESS_M over groundAt(p)). Each is a
 * failure of the build, both ways named. A deck whose height is a guess
 * is then not drawn (its status set to not_drawn, its why said); a
 * measured one stays drawn. Nothing is raised. Returns [{ deck, way, kind
 * ("road" | "passage"), deck_height ("guess" | "measured"), drawn, at
 * (world), room_m, need_m, text }].
 */
export function decksAcrossWays(plans, { passages = [], groundAt }) {
  const out = [];
  for (const plan of plans.filter((x) => x.status === "measured" || x.status === "guess")) {
    const found = [];
    for (const c of plan.lists?.clearances ?? []) {
      if (c.underside_m == null || c.underside_m >= c.clearance_m - 1e-9) continue;
      found.push({ way: c.key, kind: "road", at: pointAlong(plan.line, c.s), room: c.underside_m, need: c.clearance_m });
    }
    if (passages.length) {
      const topAt = deckTopAt([plan]);
      for (const w of passages) for (const c of lineCrossings(plan.line, w.line)) {
        const [top, ground] = [topAt(c.point), groundAt(c.point)];
        if (top == null || ground == null) continue;
        const [room, need] = [top - slabThickness(plan) - ground, clearanceOf(w.tags)];
        if (room < need - 1e-9) found.push({ way: w.key, kind: "passage", at: c.point, room, need });
      }
    }
    const guess = plan.status === "guess";
    for (const f of found) {
      const at = [round3(f.at[0]), round3(-f.at[1])];
      out.push({ deck: plan.key, way: f.way, kind: f.kind, deck_height: guess ? "guess" : "measured", drawn: !guess, at, room_m: round3(f.room), need_m: f.need,
        text: `the deck ${plan.key} (its height ${guess ? "a guess, not measured" : "measured"}) ${guess ? "would stand" : "stands"} across the ${f.kind} ${f.way} at world ${at.join(", ")} with ${round3(f.room)} m under its slab, which needs ${f.need} m: ${guess ? `the deck is not drawn (decided after the fit, which graded ${f.way} under it as covered: its own grade, not the survey)` : "drawn as measured"} (nothing is raised)` });
    }
    if (guess && found.length) Object.assign(plan, { status: "not_drawn", why: `its height is a guess, and drawn it would stand across ${[...new Set(found.map((f) => `the ${f.kind} ${f.way}`))].join(" and ")} with less room under its slab than ${found.length > 1 ? "their" : "its"} clearance: not drawn (listed, a failure of the build)` });
  }
  return out;
}
// The point s metres along a line.
export function pointAlong(line, s) {
  let rest = s;
  for (let k = 1; k < line.length; k += 1) {
    const l = Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
    if (rest <= l || k === line.length - 1) {
      const t = l ? Math.min(1, Math.max(0, rest / l)) : 0;
      return [line[k - 1][0] + t * (line[k][0] - line[k - 1][0]), line[k - 1][1] + t * (line[k][1] - line[k - 1][1])];
    }
    rest -= l;
  }
  return line[0];
}

/**
 * A way's maxheight tag in metres (the build's one metres parser,
 * classify.mjs parseMetres: a plain number, or with " m"), or null.
 */
export function maxheightOf(tags) {
  const metres = parseMetres(tags.maxheight);
  return metres > 0 ? metres : null;
}

/**
 * A maxheight tag the way has but the parser cannot read as metres (feet,
 * "below_default", 0, a typo...): its value, said where the guess is used
 * instead; else null (none, read, or a known value with no number:
 * MAXHEIGHT_NO_NUMBER).
 */
export function maxheightNotRead(tags) {
  if (tags.maxheight == null || maxheightOf(tags) != null || MAXHEIGHT_NO_NUMBER.includes(String(tags.maxheight).trim())) return null;
  return String(tags.maxheight);
}
// The maxheight values that are known and carry no number: "default" (the
// legal default) and "none" (no limit). Read as "use the guess", not
// listed; any other value without metres ("below_default", feet, a typo)
// is listed by maxheightNotRead.
export const MAXHEIGHT_NO_NUMBER = Object.freeze(["default", "none"]);

/** The clearance a way under a deck needs: its maxheight, else the default for its class. */
export function clearanceOf(tags) {
  return maxheightOf(tags) ?? (ROAD_CLASSES.vehicle[tags.highway] != null ? CLEARANCE_M.vehicle : CLEARANCE_M.other);
}

/**
 * A deck's solid cut to a plan rectangle as the ground is cut on a tile's
 * sides (the owner, 2026-12-03; docs/TILES3D_DECISIONS.md D24): `solid`
 * { positions [[x, height, -north] metres], groups [{ colour, triangles
 * [[a, b, c]], ... }], ... }, `rectMm` [west, south, east, north] plan mm.
 * Each triangle is clipped to the rectangle (planar: heights interpolated
 * along its edges) and its part fanned from its first point; a point on a
 * side is put exactly on it, so two tiles cutting one triangle on their
 * shared side make the same points there. Slivers (no area as the tile
 * stores the points, tilePoint) are left out. Returns the solid's other fields with the cut positions and groups,
 * or null when nothing of it lies in the rectangle.
 */
export function clipSolidToRect(solid, rectMm) {
  const [x0, y0, x1, y1] = rectMm.map((v) => v / 1000);
  // Each side: the coordinate it bounds (0 x, 2 north as -z), its value, which side is kept.
  const sides = [[0, x0, 1], [0, x1, -1], [2, y0, 1], [2, y1, -1]];
  const coord = (p, axis) => (axis === 0 ? p[0] : -p[2]);
  const positions = [];
  const groups = [];
  let kept = 0;
  for (const g of solid.groups) {
    const triangles = [];
    for (const t of g.triangles) {
      let poly = t.map((v) => solid.positions[v]);
      for (const [axis, value, keep] of sides) {
        const next = [];
        for (let k = 0; k < poly.length; k += 1) {
          const [a, b] = [poly[k], poly[(k + 1) % poly.length]];
          const [da, db] = [keep * (coord(a, axis) - value), keep * (coord(b, axis) - value)];
          if (da >= 0) next.push(a);
          if ((da >= 0) !== (db >= 0) && da !== 0 && db !== 0) {
            const f = da / (da - db);
            const p = [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
            if (axis === 0) p[0] = value;
            else p[2] = -value;
            next.push(p);
          }
        }
        poly = next;
        if (poly.length < 3) break;
      }
      if (poly.length < 3) continue;
      for (let k = 1; k + 1 < poly.length; k += 1) {
        const [a, b, c] = [poly[0], poly[k], poly[k + 1]];
        // A sliver: no area in 3D, as cut or as the tile stores its points
        // (tilePoint: plan to the whole millimetre). An upright side has no
        // plan area, and is kept.
        const flat = (p, q, r) => {
          const [u, v] = [[0, 1, 2].map((m) => q[m] - p[m]), [0, 1, 2].map((m) => r[m] - p[m])];
          return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) < 1e-9;
        };
        if (flat(a, b, c) || flat(...[a, b, c].map(tilePoint))) continue;
        const base = positions.length;
        positions.push(a, b, c);
        triangles.push([base, base + 1, base + 2]);
        kept += 1;
      }
    }
    groups.push({ ...g, triangles });
  }
  if (!kept) return null;
  return { ...solid, positions, groups: groups.filter((g) => g.triangles.length) };
}
