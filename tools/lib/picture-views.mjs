// The picture check's views (tools/picture-check.mjs; the harness plan,
// item 2, 2026-12-11): the owner's views, then one view in and one out at
// eye height at each end of each tube level and each bridge end, made from
// a build's own lists (todo.json: structures, decks, drive_check; world.json:
// the frame), capped at the owner's 40 views.
//
// A tube level is a level of a structure file's tube part (todo.json
// structures[].parts[] kind "tube", levels[].key); its two ends are its
// deck's ends (decks.decks[].lists.ends). A bridge end is a deck's end where
// it meets a ground road (lists.ends[] what "end"); the bridges are taken
// longest first (the drive check's longest route through each), so the cap
// leaves out the shortest. "In" looks from the end along the deck toward its
// other end (the farthest of its listed ends), "out" the other way: a curved
// deck's heading is that chord's, not its tangent's (a known limit).

import { toLatLon } from "./view-camera.mjs";

export const EYE_M = 1.7;
export const MAX_VIEWS = 40;
const HFOV = 75;

/**
 * The owner's views from a file of lines `<name> --view=...` or
 * `<name> --top=...` (blank lines and lines starting with # skipped). A
 * line of another form is refused by its number.
 */
export function readOwnerViews(text, where) {
  const views = [];
  text.split("\n").forEach((line, k) => {
    const t = line.trim();
    if (!t || t.startsWith("#")) return;
    const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s+(--(?:view|top)=\S+)$/u.exec(t);
    if (!m) throw new Error(`${where}:${k + 1}: not "<name> --view=..." or "<name> --top=...": ${t}`);
    views.push({ name: m[1], arg: m[2], kind: "owner" });
  });
  return views;
}

const headingOf = (from, to) => {
  // World x east, z south: heading clockwise from north.
  const [east, north] = [to[0] - from[0], -(to[1] - from[1])];
  if (Math.hypot(east, north) < 1) return null;
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
};

function endViews(frame, deck, end, name, kind) {
  const other = deck.lists.ends.reduce((a, e) => (Math.hypot(e.at[0] - end.at[0], e.at[1] - end.at[1]) > Math.hypot(a.at[0] - end.at[0], a.at[1] - end.at[1]) ? e : a));
  const inward = headingOf(end.at, other.at);
  if (inward == null) throw new Error(`${name}: the deck ${deck.key}'s ends lie within 1 m of each other (${end.at.join(", ")}): no heading along it`);
  const { lat, lon } = toLatLon(frame, end.at[0], end.at[1]);
  const alt = end.height_m + EYE_M;
  const view = (heading) => `--view=lat=${lat.toFixed(8)},lon=${lon.toFixed(8)},alt=${alt.toFixed(2)},heading=${heading.toFixed(1)},pitch=0,hfov=${HFOV}`;
  return [
    { name: `${name}-in`, arg: view(inward), kind },
    { name: `${name}-out`, arg: view((inward + 180) % 360), kind },
  ];
}

/**
 * The control (tools/picture-check.mjs): a view from CONTROL_BELOW_M under
 * the build's car start (world.json car_start: a road on the ground, open
 * to the sky), straight up. It sees the ground's underside, so a flag mode
 * that draws no back face shows here as 0 flag pixels, and the check
 * refuses to pass on it. Within the game's fall rule (main.gd
 * FALL_RESET_M, 3 m under the lowest point of the tile below).
 */
export const CONTROL_BELOW_M = 1.5;
export function controlView(world) {
  const frame = [world.coordinate_system?.origin_lat, world.coordinate_system?.origin_lon];
  const at = world.car_start?.position;
  if (!frame.every(Number.isFinite) || !Array.isArray(at) || !at.every(Number.isFinite)) throw new Error("the control: world.json has no coordinate_system origin or no car_start.position");
  const { lat, lon } = toLatLon(frame, at[0], at[2]);
  return { name: "control-under-ground", arg: `--view=lat=${lat.toFixed(8)},lon=${lon.toFixed(8)},alt=${(at[1] - CONTROL_BELOW_M).toFixed(2)},heading=0,pitch=89,hfov=75`, kind: "control" };
}

/**
 * The views: { views: [{ name, arg, kind: owner | tube | bridge }],
 * left_out: [names of bridge ends past the cap] }. todo: the build's
 * todo.json; world: its world.json (coordinate_system: origin_lat, origin_lon); owner: the
 * owner's views (readOwnerViews). A tube level with no deck, or a deck
 * without its ends listed, is refused by name.
 */
export function pictureViews({ todo, world, owner = [], max = MAX_VIEWS }) {
  const frame = [world.coordinate_system?.origin_lat, world.coordinate_system?.origin_lon];
  if (!frame.every(Number.isFinite)) throw new Error("world.json has no coordinate_system.origin_lat, origin_lon: the frame of the build's world");
  const decks = new Map((todo.decks?.decks ?? []).map((d) => [d.key, d]));
  const endsOf = (key, why) => {
    const deck = decks.get(key);
    if (!deck) throw new Error(`${why}: no deck ${key} in todo.json decks`);
    if (!Array.isArray(deck.lists?.ends) || deck.lists.ends.length === 0) throw new Error(`${why}: the deck ${key} lists no ends (todo.json decks.decks[].lists.ends)`);
    return { deck, ends: deck.lists.ends };
  };
  const views = [...owner];
  const levelKeys = new Set();
  for (const file of todo.structures ?? []) {
    if (file.outside_this_build) continue;
    for (const part of file.parts ?? []) {
      if (part.kind !== "tube") continue;
      for (const level of part.levels) {
        levelKeys.add(level.key);
        const { deck, ends } = endsOf(level.key, `the tube ${file.id}:${part.id}, level ${level.roadway}`);
        for (const end of ends) views.push(...endViews(frame, deck, end, `tube-${file.id}-${part.id}-${level.roadway}-s${Math.round(end.s)}`, "tube"));
      }
    }
  }
  // Each deck's longest bridge (the drive check's longest route through it).
  const length = new Map();
  for (const b of todo.drive_check?.bridges ?? []) {
    const l = Math.max(0, ...(b.routes ?? []).map((r) => r.length_m));
    for (const k of b.keys ?? []) length.set(k, Math.max(length.get(k) ?? 0, l));
  }
  const bridgeEnds = [];
  for (const deck of decks.values()) {
    if (levelKeys.has(deck.key) || deck.status === "not_drawn") continue;
    for (const end of deck.lists?.ends ?? []) if (end.what === "end") bridgeEnds.push({ deck, end, length: length.get(deck.key) ?? 0 });
  }
  bridgeEnds.sort((a, b) => b.length - a.length || a.deck.key.localeCompare(b.deck.key) || a.end.s - b.end.s);
  const left = [];
  for (const { deck, end } of bridgeEnds) {
    const name = `bridge-${deck.key}-s${Math.round(end.s)}`;
    if (views.length + 2 > max) left.push(name);
    else views.push(...endViews(frame, deck, end, name, "bridge"));
  }
  const names = new Set();
  for (const v of views) {
    if (names.has(v.name)) throw new Error(`two views named ${v.name}`);
    names.add(v.name);
  }
  return { views, left_out: left };
}
