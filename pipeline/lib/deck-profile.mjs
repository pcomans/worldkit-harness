// A hand deck profile (docs/DECKS.md, A hand deck profile): a deck way's
// heights written by hand, station by station, each with its evidence,
// for a way the survey cannot measure (a lower deck under an upper one).
// SECOND-PATH(PHP-155): for a deck a reader could later measure, a second
// input path for its heights, kept only until a reader that separates
// stacked decks exists. A ground road the map draws under a deck on a higher
// layer (findStructures' "profile": planned as a deck from its profile) is
// not on that path: its profile is permanent, marked hand input (the owner,
// 2026-12-09, as in tunnels), the one way to give it heights. Where a way has
// one, the build reads it instead of the way's derived reading, never
// merged with it; the reading it replaces is listed. It lives in the world
// tree, one file a way: <square>/decks/<way's map key>/profile.json, in the
// smallest square holding the way's line in the place.

import { stationFrame } from "./station-frame.mjs";
import { DRAW_OVER_GROUND_M, STACKED_M, layerOf, lineDigest, readMeasurement, stationsOf, underDeck } from "./decks.mjs";
import { invariant, round3 } from "./util.mjs";

export const DECK_PROFILE_FILE = "profile.json";
export const DECK_PROFILE_FORMAT = "world-harness/deck-profile";
// The one version read: any other is refused by name.
export const DECK_PROFILE_VERSION = 1;
// The evidence words (docs/TERMINOLOGY.md), as data writes them.
export const PROFILE_EVIDENCE = Object.freeze(["measured", "seen", "guess"]);
const FIELDS = ["format", "version", "way", "line_digest", "stations", "sources"];

/**
 * Checks a profile file's body; throws naming `label` and the station.
 * { format, version, way (a way's map key, w123), line_digest (lineDigest
 * of the way's line it was made on), stations [[s (m along the way's
 * line from its first node), z (m, the survey's datum), evidence
 * (PROFILE_EVIDENCE), basis (words: how it is known)], ...] (strictly in
 * order along the way), sources [words, at least one] }.
 */
export function validateDeckProfile(body, label) {
  invariant(body != null && typeof body === "object" && body.format === DECK_PROFILE_FORMAT, `${label}: not a deck profile (${DECK_PROFILE_FORMAT})`);
  invariant(body.version === DECK_PROFILE_VERSION, `${label}: version ${body.version} of the deck profile; this harness reads version ${DECK_PROFILE_VERSION} only`);
  invariant(Object.keys(body).sort().join() === [...FIELDS].sort().join(), `${label}: needs exactly ${FIELDS.join(", ")}`);
  invariant(typeof body.way === "string" && /^w[1-9][0-9]*$/u.test(body.way), `${label} way: a way's map key (w123)`);
  invariant(typeof body.line_digest === "string" && /^sha256:[0-9a-f]{32}$/u.test(body.line_digest), `${label} line_digest: the digest of the way's line it was made on (sha256:...)`);
  invariant(Array.isArray(body.sources) && body.sources.length > 0 && body.sources.every((x) => typeof x === "string" && x.trim() !== ""), `${label} sources: at least one, each in words`);
  invariant(Array.isArray(body.stations) && body.stations.length > 0, `${label} stations: at least one`);
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  body.stations.forEach((st, k) => {
    const where = `${label} stations[${k}]${Array.isArray(st) && num(st[0]) ? ` (at ${st[0]} m)` : ""}`;
    invariant(Array.isArray(st) && st.length === 4 && num(st[0]) && num(st[1]) && typeof st[3] === "string" && st[3].trim() !== "", `${where}: [s, z, evidence, basis] (s and z numbers in metres, the basis in words)`);
    invariant(PROFILE_EVIDENCE.includes(st[2]), `${where}: evidence "${st[2]}" is not one of ${PROFILE_EVIDENCE.join(", ")}`);
    if (k > 0) invariant(st[0] > body.stations[k - 1][0], `${where}: not after the station before it (${body.stations[k - 1][0]} m): stations in order along the way`);
  });
  return body;
}

// The profile's height at s, straight between its stations (s within them).
function profileAt(stations, s) {
  let k = 1;
  while (k < stations.length - 1 && stations[k][0] < s) k += 1;
  if (stations.length === 1) return stations[0][1];
  const [a, b] = [stations[k - 1], stations[k]];
  return a[1] + ((b[1] - a[1]) * (s - a[0])) / (b[0] - a[0]);
}

/**
 * The profiles applied to the decks files' entries (the build, before any
 * deck rule reads them): each profile checked against the map and against
 * what the derive step truly measured, then put in its way's place as an
 * entry { source_key, profile: { folder, stations, sources }, replaced
 * (the derived entry, or null), beyond (the derived readings beyond its
 * ends: the roads', not the way's) }, which readMeasurement reads instead
 * of a reading. decks: deckWays' (the map's structure ways, as mapped);
 * features: the map as the build reads it; entries: the decks files' (with
 * hiddenUnder's marks); profiles: Map key → { folder, body } (the tree's,
 * validated); inPlace(p). Refused, each named (failures): the way not a
 * deck way the build draws; a ground road in the map (findStructures'
 * "profile") that no deck way on a higher layer lies over at a station of
 * it in the place (decks.mjs underDeck, the hidden rule's own); its line in the map
 * not the one the profile was made on; a station outside the way; the way in the place not covered
 * by its stations; a station the derive step truly measured (a trusted
 * deck station, or the road measured on the ground; not hidden) more than
 * STACKED_M from the profile there. Returns { entries, failures }.
 */
export function applyDeckProfiles({ decks, features, entries, profiles, inPlace = () => true }) {
  const out = new Map(entries);
  const failures = [];
  const deckOf = new Map(decks.map((d) => [d.key, d]));
  const inMap = new Set(features.map((f) => f.source_key));
  for (const [key, { folder, body: saved, source, target }] of [...profiles].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = `${folder}/profile.json`;
    const d = deckOf.get(key);
    if (!d || !d.drawn) {
      failures.push(d ? `${file}: ${key} is not a deck way the build draws (highway=${d.feature.tags.highway}, drawn as nothing): a profile gives a deck's heights`
        : inMap.has(key) ? `${file}: ${key} is not a deck way the build draws (a ground road, no structure in the map): a profile gives a deck's heights`
          : `${file}: the map has no way ${key} in the place: the profile is stale (the way is gone, or its key changed)`);
      continue;
    }
    const line = d.feature.line;
    if (d.reason === "profile") {
      const layer = layerOf(d.feature);
      // Under a deck as the hidden rule says (underDeck): covered, in a run not running onto it.
      const all = stationsOf(line);
      const placed = all.map((st) => inPlace(st.p));
      const over = decks.filter((u) => u.key !== key && u.reason !== "profile" && layerOf(u.feature) > layer && underDeck(line, all.map((st) => st.s), u).under.some((x, m) => x && placed[m]));
      if (!over.length) {
        failures.push(`${file}: ${key} is a ground road in the map that no deck on a higher layer covers: a profile gives the heights of a deck, or of a ground road under one; this road's are the ground's`);
        continue;
      }
    }
    const frame = stationFrame(source, target, line);
    const digest = lineDigest(frame.original);
    const body = { ...saved, stations: saved.stations.map(([s, ...rest]) => [frame.distance(s), ...rest]) };
    if (body.line_digest !== digest) {
      failures.push(`${file}: ${key}'s line in the map is not the line the profile was made on (the map's digest ${digest}, the profile's ${body.line_digest}): the way changed since; make the profile again on its line now`);
      continue;
    }
    const all = stationsOf(line);
    const length = all.at(-1).s;
    const outside = body.stations.filter(([s]) => s < -1e-9 || s > length + 1e-3);
    if (outside.length) {
      failures.push(...outside.map(([s]) => `${file}: its station at ${s} m is outside the way ${key} (0 to ${round3(length)} m along its line)`));
      continue;
    }
    const placed = all.filter((st) => inPlace(st.p));
    const [first, last] = [body.stations[0][0], body.stations.at(-1)[0]];
    if (placed.length && (first > placed[0].s + 1e-3 || last < placed.at(-1).s - 1e-3)) {
      failures.push(`${file}: its stations run from ${first} to ${last} m, but ${key} runs from ${round3(placed[0].s)} to ${round3(placed.at(-1).s)} m in the place: a profile gives the way's heights all along it in the place`);
      continue;
    }
    // Measured geometry is never bent to hand geometry: where the derive
    // step truly measured the way (in the place), the profile agrees.
    const derived = entries.get(key) ?? null;
    if (derived) {
      const m = readMeasurement(d, derived);
      const placedAt = new Set(placed.map((st) => Math.round(st.s * 1000)));
      const apart = m.judged.filter((r) => (r.status === "deck" || r.status === "ground") && placedAt.has(Math.round(r.s * 1000)))
        .map((r) => ({ r, z: profileAt(body.stations, r.s) })).filter(({ r, z }) => Math.abs(z - r.z) > STACKED_M + 1e-9);
      if (apart.length) {
        failures.push(`${file}: where the derive step truly measured ${key}, the profile must agree within STACKED_M (${STACKED_M} m): ${apart.map(({ r, z }) => `at ${round3(r.s)} m measured ${round3(r.z)} m (${r.status === "deck" ? "its deck" : "the road on the ground"}), the profile ${round3(z)} m: ${round3(Math.abs(z - r.z))} m apart`).join("; ")}`);
        continue;
      }
    }
    out.set(key, { source_key: key, profile: { folder, stations: body.stations, sources: body.sources }, replaced: derived, beyond: derived?.beyond ?? [] });
  }
  return { entries: out, failures };
}

/**
 * Where a ground road with a hand profile lies on the ground (docs/DECKS.md,
 * A ground road under a deck: on the ground at an end): from each end of its
 * line whose profile height lies within [the survey − moveLimit, the survey
 * + DRAW_OVER_GROUND_M] (the fit's own move limit below, the deck's own
 * "drawn on the ground" above: decks.mjs drawnTop), the run of its stations
 * (stationsOf) inward while they stay within it; a station off the survey
 * (surveyAt null) is not. Only from an end: a profile crossing the band
 * mid-way (a viaduct passing through a hillside) is not the road on the
 * ground. Returns [{ from_m, to_m }]: none, one from an end, the whole line
 * once, or one from each end; two apart are refused, naming the way (not
 * built: a ground road on the ground at both ends, raised between).
 * key: the way's map key; line: its plan line; stations: its profile's;
 * surveyAt(p): the survey's ground at plan p, or null.
 */
export function groundedRuns({ key, line, stations, surveyAt, moveLimit }) {
  invariant(moveLimit > 0, `groundedRuns: ${key}: a move limit in metres, not ${moveLimit}`);
  const all = stationsOf(line);
  const onGround = all.map((st) => {
    const g = surveyAt(st.p);
    if (g == null) return false;
    const d = profileAt(stations, st.s) - g;
    return d >= -moveLimit - 1e-9 && d <= DRAW_OVER_GROUND_M + 1e-9;
  });
  let a = 0;
  while (a < all.length && onGround[a]) a += 1;
  if (a === all.length) return [{ from_m: 0, to_m: all.at(-1).s }];
  let b = all.length - 1;
  while (b >= 0 && onGround[b]) b -= 1;
  const runs = [];
  if (a >= 2) runs.push({ from_m: 0, to_m: all[a - 1].s });
  if (all.length - 1 - b >= 2) runs.push({ from_m: all[b + 1].s, to_m: all.at(-1).s });
  invariant(runs.length < 2, `${key}: a ground road with a hand profile on the ground at both ends (${runs.map((r) => `${round3(r.from_m)}–${round3(r.to_m)} m`).join(" and ")}), raised between: not built (docs/DECKS.md, A ground road under a deck)`);
  return runs;
}

/** The profile's height under plan point p: at p's foot on the way's line (the profile is level across). */
export function profileGroundOf(line, stations) {
  const S = [0];
  for (let k = 1; k < line.length; k += 1) S.push(S[k - 1] + Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]));
  return (x, y) => {
    let best = { s: 0, d: Infinity };
    for (let k = 1; k < line.length; k += 1) {
      const [a, b] = [line[k - 1], line[k]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = dx * dx + dy * dy;
      if (l2 === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
      const d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
      if (d < best.d) best = { s: S[k - 1] + t * Math.sqrt(l2), d };
    }
    return profileAt(stations, best.s);
  };
}
