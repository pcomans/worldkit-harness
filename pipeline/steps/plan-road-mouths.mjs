import { intersect } from "../lib/booleans.mjs";
import { classify } from "../lib/classify.mjs";
import { openBeneath } from "../lib/building-parts.mjs";
import { bounds, boundsOverlap, pointInMultiPolygon } from "../lib/geometry.mjs";
import { FRONT_M, tunnelFront } from "../lib/tunnel-front.mjs";
import { round3 } from "../lib/util.mjs";

// Where a mapped road goes into a tunnel (docs/STRUCTURES.md, A road
// tunnel's front). The tunnel is not drawn: this closes its end.
const LINTEL_M = 4.6, FOOT_LINTEL_M = 2.5, ABOVE_M = 0.9;
const JAMB_M = 0.6;
// Tunnels whose ends lie this near each other along the road, with at most
// this between them, share one front.
const ALONG_M = 6, BETWEEN_M = 4;
// The cover starts within this of the mapped end, each way: a building over
// the road, or ground this high above it.
const REACH_M = 12, COVER_M = 2.5, STEP_M = 0.05;
const NARROWEST_M = 1;

/**
 * Returns the fronts ([{ footprint, solids, report }]) and the road tunnels'
 * ends that got none, each with why. structures: findStructures'; taken:
 * [{ what, shape }] a front may not stand in.
 */
export function planRoadMouths({ features, structures, height, inPlace, buildings, roads, taken }) {
  const highways = features.filter((f) => f.line?.length >= 2 && f.tags.highway != null && f.tags.area !== "yes");
  const isTunnel = (f) => structures.ways.get(f.source_key) === "tunnel" && f.tags.tunnel !== "building_passage";
  const atNode = Map.groupBy(highways.flatMap((f) => f.line.map((p) => ({ f, p }))), ({ p }) => String(p));
  const ends = highways.filter(isTunnel).flatMap((f) => [["start", f.line], ["end", f.line.toReversed()]].flatMap(([end, line]) => {
    const others = atNode.get(String(line[0])).map((o) => o.f).filter((o) => o !== f);
    // It ends in the open where a road on the ground, or a bridge, goes on from it.
    if (!inPlace(line[0]) || others.some((o) => ["tunnel", "tube"].includes(structures.ways.get(o.source_key)))) return [];
    const { tunnel: _, layer: __, ...open } = f.tags, drawn = classify({ ...f, tags: open });
    if (!drawn?.width_m) return [];
    // Out of the tunnel, by its first ten metres.
    const far = line.find((p) => Math.hypot(p[0] - line[0][0], p[1] - line[0][1]) >= 10) ?? line.at(-1);
    const length = Math.hypot(far[0] - line[0][0], far[1] - line[0][1]);
    const vehicle = drawn.road_class === "vehicle", on = others.filter((o) => !vehicle || o.tags.highway === "pedestrian" || classify(o)?.road_class === "vehicle");
    if (!on.length) return [];
    return length > 0 ? [{ f, end, at: line[0], out: [(line[0][0] - far[0]) / length, (line[0][1] - far[1]) / length], half: drawn.width_m / 2, vehicle, bridge: on.every((o) => structures.ways.has(o.source_key)) }] : [];
  }));
  const fronts = [], refused = [], done = new Set();
  for (const first of ends.filter((e) => e.vehicle)) {
    if (done.has(first)) continue;
    const [x, y] = first.out, point = (s, u) => [first.at[0] + s * x - u * y, first.at[1] + s * y + u * x];
    const group = [{ ...first, end_: first, s: 0, u: 0 }];
    const beside = ends.filter((e) => e !== first && !done.has(e) && e.out[0] * x + e.out[1] * y > 0.9)
      .map((e) => { const [a, b] = [e.at[0] - first.at[0], e.at[1] - first.at[1]]; return { ...e, end_: e, s: a * x + b * y, u: b * x - a * y }; })
      .filter((e) => Math.abs(e.s) <= ALONG_M);
    for (let more = true; more;) {
      const next = beside.findIndex((e) => group.some((g) => Math.abs(g.u - e.u) - g.half - e.half <= BETWEEN_M));
      if ((more = next >= 0)) group.push(...beside.splice(next, 1));
    }
    for (const e of group) if (e.vehicle) done.add(e.end_);
    // Split where a road runs between: each part has its own front.
    for (const parts = [group]; parts.length;) {
      const part = parts.pop(), cars = part.filter((e) => e.vehicle);
      if (!cars.length) continue;
      const front = frontOf(part, cars, { point, height, inPlace, buildings, roads, taken });
      if (front.split != null) parts.push(part.filter((e) => e.u < front.split), part.filter((e) => e.u >= front.split));
      else if (front.why) refused.push(...cars.map((e) => ({ way: e.f.source_key, end: e.end, why: front.why })));
      else fronts.push(front);
    }
  }
  return { fronts, refused };
}

function frontOf(group, cars, { point, height, inPlace, buildings, roads, taken }) {
  const ground = (s, u) => { const p = point(s, u), h = inPlace(p) ? height(...p) : null; return Number.isFinite(h) ? h : null; };
  if (cars.some((e) => e.bridge)) return { why: "it leads onto a bridge" };
  const floor = ground(Math.max(...cars.map((e) => e.s)) + 2, cars[0].u);
  if (floor == null) return { why: "the place ends there" };
  const near = bounds([[group.flatMap((e) => [-1, 1].flatMap((a) => [-1, 1].map((b) => point(e.s + a * REACH_M, e.u + b * REACH_M))))]]);
  const over = buildings.filter((b) => b.drawn.length && !openBeneath(b.feature.tags) && boundsOverlap(bounds(b.drawn), near));
  const covered = (s, u) => over.some((b) => pointInMultiPolygon(point(s, u), b.drawn)) || (ground(s, u) ?? -Infinity) - floor >= COVER_M;
  // Where each road's cover starts: out from its mapped end while it is
  // covered there, else into the tunnel. The outermost one sets the front.
  const starts = cars.map((e) => {
    const from = e.s - STEP_M, out = covered(from, e.u);
    for (let d = STEP_M; d <= REACH_M; d += STEP_M) {
      if (out && !covered(from + d, e.u)) return from + d - STEP_M;
      if (!out && covered(from - d, e.u)) return from - d;
    }
    return null;
  });
  if (starts.includes(null)) return { why: `no building or ground ${COVER_M} m above the road starts to cover it within ${REACH_M} m` };
  const back = Math.max(...starts);
  const strip = (low, high) => [[[back, low], [back + FRONT_M, low], [back + FRONT_M, high], [back, high]].map(([s, u]) => point(s, u))];
  // The road that comes out of the tunnel, also where the map splits it; one
  // that leaves it there and runs back past the front is another.
  const vehicles = roads.filter((r) => r.road_class === "vehicle" && r.feature.line && r.parts.some((shape) => shape.length > 0 && boundsOverlap(bounds(shape), near))), own = new Set(), nodes = group.map((e) => e.at);
  const [o, x] = [point(0, 0), point(1, 0)], along = (p) => (p[0] - o[0]) * (x[0] - o[0]) + (p[1] - o[1]) * (x[1] - o[1]);
  for (let k = 0; k < nodes.length; k += 1) for (const r of vehicles) {
    const { line } = r.feature;
    if (own.has(r) || !line.some((p) => String(p) === String(nodes[k])) || (k >= group.length && line.some((p) => along(p) < along(nodes[k]) - 0.5))) continue;
    own.add(r);
    nodes.push(...line);
  }
  const other = vehicles.filter((r) => !own.has(r));
  const onRoad = (low, high) => other.some((r) => r.parts.some((shape) => shape.length > 0 && intersect([strip(low, high)], shape).length > 0));
  // A path's opening keeps clear of the road beside it.
  const reach = (e, sign, most) => { let u = 0; while (u < most && !onRoad(...[e.u + sign * u, e.u + sign * (u + 0.1)].sort((a, b) => a - b))) u += 0.1; return Math.min(u, most); };
  const openings = [];
  for (const e of [...cars, ...group.filter((g) => !g.vehicle)]) {
    let [low, high] = e.vehicle ? [e.u - e.half, e.u + e.half] : [e.u - reach(e, -1, e.half), e.u + reach(e, 1, e.half)];
    if (e.vehicle && onRoad(low, high)) return { why: "another road runs past it" };
    // Side by side they meet at a pier, the road's opening whole.
    for (const o of openings) {
      if (o.u > e.u) high = Math.min(high, o.low - JAMB_M / 2);
      else low = Math.max(low, o.high + JAMB_M / 2);
    }
    const here = ground(back + 1, e.u);
    if (high - low < NARROWEST_M || here == null) {
      if (e.vehicle) return { why: "its roads leave no room for a pier between them" };
      continue;
    }
    openings.push({ u: e.u, low, high, lintel: Math.round((here + (e.vehicle ? LINTEL_M : FOOT_LINTEL_M)) * 100) / 100, here, way: e.f.source_key, end: e.end });
  }
  openings.sort((a, b) => a.low - b.low);
  for (const [k, o] of openings.entries()) if (k > 0 && onRoad(openings[k - 1].high, o.low)) return { split: (openings[k - 1].u + o.u) / 2 };
  const edge = (u, sign) => { let d = 0; while (d < JAMB_M && !onRoad(...[u + sign * d, u + sign * (d + 0.1)].sort((a, b) => a - b))) d += 0.1; return u + sign * Math.min(d, JAMB_M); };
  const low = edge(openings[0].low, -1), high = edge(openings.at(-1).high, 1), footprint = strip(low, high);
  const blocker = taken.find((t) => t.shape.length > 0 && intersect([footprint], t.shape).length > 0);
  if (blocker) return { why: `${blocker.what} is there` };
  const foot = Math.min(...openings.map((o) => o.here)) - 0.5, top = Math.max(...openings.map((o) => o.lintel)) + ABOVE_M;
  return { footprint, solids: tunnelFront((s, u) => point(back + s, u), { low, high, foot, top, openings }),
    report: { ways: openings.map((o) => o.way), ends: openings.map((o) => o.end), at: [round3(point(back, cars[0].u)[0]), round3(-point(back, cars[0].u)[1])], width_m: round3(high - low), from_mapped_end_m: round3(back - cars[0].s),
      invented: "its front: the map gives the tunnel's end, the building or ground over it" } };
}

/** What the build did at each road tunnel's end, on its tunnel_mouth spot
 * (unsolved.mjs). An end without a front fails, unless a hand-made piece
 * stands at it (onPiece(p)). */
export function noteRoadMouths(items, { fronts, refused }, onPiece) {
  const built = new Set(fronts.flatMap(({ report }) => report.ways.map((way, k) => `tunnel_mouth:${way}:${report.ends[k]}`)));
  for (const item of items) {
    if (item.kind !== "tunnel_mouth") continue;
    const [, way, end] = item.id.split(":"), left = refused.find((r) => r.way === way && r.end === end);
    if (left && !onPiece(item.at)) item.problem = `the road goes into a tunnel without a front: ${left.why}`;
    else if (built.has(item.id)) item.did += "; a closed front stands there";
  }
}
