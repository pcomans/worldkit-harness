// What an edit can change in the road fit, known before anything is solved
// (docs/PARALLEL_TERRAIN.md, Before a solve). It is read off the plans alone.

import { fingerprint } from "./solve-cache.mjs";
import { boxesMeet, boxOf, grow } from "./way-geometry.mjs";
import { drawingOf } from "./way-order.mjs";

// What a run is fitted from in the plan: its drawing, and which runs it is
// drawn against.
const drawing = (plan, r) => fingerprint([drawingOf(plan, r).drawing, [...plan.hostRuns[r]].sort((a, b) => plan.ordered.pos[a] - plan.ordered.pos[b]).map((host) => [plan.names[host], plan.beside[r].has(host)])]);

// `before` and `after`: planWays of the roads as they were and as edited
// (the same plan where no road is). `survey`: the boxes [west, south, east,
// north] in which the ground's heights change; `roads`: the source keys of
// roads whose own reading does (a covered road's grade). `reach`: how far
// past a strip its fit reads the survey.
// Returns Map section name -> box: every section whose result can differ,
// with the ground it covers before and after. A section not named keeps its
// result bit for bit.
export function roadScope(before, after, { survey = [], roads = [] }, reach) {
  const boxes = (plan) => plan.names.map((_, r) => {
    const stations = drawingOf(plan, r).strips.flatMap((strip) => strip.stations);
    return stations.length ? boxOf(stations.flatMap(({ L, R }) => [L, R])) : null;
  });
  const [old, now] = [boxes(before), boxes(after)];
  const places = new Map(before.names.map((name, r) => [name, r]));
  const keys = new Set(roads);
  for (const { source_key } of after.mapped) keys.delete(source_key);
  if (keys.size) throw Error(`Unknown road in an edit: ${[...keys].join(", ")}`);
  const changed = new Set(roads);
  const scope = new Map();
  const moving = new Set();
  const join = (a, b) => (a && b ? boxOf([[a[0], a[1]], [a[2], a[3]], [b[0], b[1]], [b[2], b[3]]]) : a ?? b);
  // Hosts come before what is drawn on them: one pass finds every follower.
  for (const r of after.ordered.order) {
    const name = after.names[r];
    const was = places.get(name);
    places.delete(name);
    const seeded = was === undefined || (before !== after && drawing(before, was) !== drawing(after, r))
      || (now[r] && survey.some((box) => boxesMeet(grow(now[r], reach), box)))
      || drawingOf(after, r).used.some((way) => changed.has(after.ways[way].source_key));
    if (!seeded && after.hostRuns[r].isDisjointFrom(moving)) continue;
    moving.add(r);
    scope.set(name, join(now[r], was === undefined ? null : old[was]));
  }
  // Sections there no longer are.
  for (const [name, r] of places) scope.set(name, old[r]);
  return scope;
}
