// A run's part drawn against its hosts' drawn surface (docs/GRADING.md,
// Ways that share ground). Ground the hosts cover is theirs; the run draws
// the rest of its mapped strip exactly, bounded by the hosts' edges
// themselves:
//
// - a cell (between two stations) that meets no host is drawn in strips
//   between its travel lines (way-lines.mjs, OFFSETS), two triangles each;
// - a run of cells that meet one (a region) is drawn strip by strip, each
//   strip between two neighbouring travel lines less the hosts (a polygon,
//   Clipper), triangulated (earcut, then edges flipped while that raises
//   the smallest angle), so the way's surface meets each host along the
//   host's own edge and every travel line outside the hosts is an edge;
// - a station's cross-section keeps its parts outside the hosts, each in
//   straight pieces between its points;
// - each line (every travel line's points) keeps its parts outside the
//   hosts, ending on a host's edge where it meets one.
//
// Every point is a station's point at a travel line's offset outside the
// hosts (an unknown of the run's fit), a point on a host's edge (the
// host's height there), or a station's point within Δ / 2 of where its
// line ends on a host (on the line's straight step between its nearest
// neighbours that are not: no step the fit decides is shorter than Δ / 2).
// A station whose centre lies within Δ / 2 of where the centre line ends
// on a host is left out, and its neighbours' cells joined.

import earcut from "earcut";

import { difference } from "./booleans.mjs";
import { CRACK_M, ON_EDGE_M, THINNEST_M, boxOf, covered, cross, distance, grow, heightOf, lerp, nearestOn, outline, partsIn, polygonsMeet, sub } from "./way-geometry.mjs";
import { OFFSETS, travelPoint } from "./way-lines.mjs";
import { Undrawable, cellTriangles } from "./way-surface.mjs";

// Where a region's outline has a station's point closer than the minimum
// step over this to a point on a host's edge, the host's point goes, so no
// drawn triangle has an edge that short whose heights the fit decides
// (way-fit, the invariants). The outline then cuts a host's corner by at
// most 1 cm on a grid of 1 m or more (the minimum step 0.5 m), far under
// the survey's resolution. Two points on hosts' edges that close both
// stay: the edge between them is the host's, and decides nothing.
const SNAP_FRACTION = 50;

// A crack (faultOf): ground left uncovered just outside an edge of a
// part's outline (CRACK_FROM_M out, past rounding) with drawn ground again
// within CRACK_M (way-geometry.mjs), as the tests read one
// (tests/way-helpers.mjs, cracks).
const CRACK_FROM_M = 1e-5;

// Where p lies on the hosts' edges, within ON_EDGE_M: { ids, weights, piece,
// at } of a corner (one id; at, its place) or of an edge (two, with p's
// share of each); or null. Near-coincident points are one point, not two
// welded: a point on an edge snaps to the edge's nearer end, and is that
// corner, where it would make a triangle no thicker than THINNEST_M with
// it: splitting the host's triangle on the edge, or between the corner and
// the line of the way that meets the edge there (heading `along`), which
// passes that close to the corner; or where `snap` says so (a triangle of
// the way's own drawn with it was that thin).
function onHostEdge(p, hosts, along, snap = false) {
  for (const host of hosts) for (let i = 0; i < host.points.length; i += 1) if (distance(p, host.points[i]) <= ON_EDGE_M) return { ids: [host.ids[i]], weights: [1], piece: host.piece, at: host.points[i] };
  for (const host of hosts) {
    for (let i = 0; i < host.points.length; i += 1) {
      const k = (i + 1) % host.points.length;
      const [a, b] = [host.points[i], host.points[k]];
      const { t, d } = nearestOn(p, a, b);
      if (d > ON_EDGE_M) continue;
      const T = host.draw.find((T) => T.includes(host.ids[i]) && T.includes(host.ids[k]));
      const c = host.at(T.find((id) => id !== host.ids[i] && id !== host.ids[k]));
      const end = t < 0.5 ? i : k;
      const passes = along ? Math.abs(cross(sub(host.points[end], p), along)) / Math.hypot(...along) : Infinity;
      if (snap || Math.min(heightOf(a, p, c), heightOf(p, b, c), passes) <= THINNEST_M) return { ids: [host.ids[end]], weights: [1], piece: host.piece, at: host.points[end] };
      return { ids: [host.ids[i], host.ids[k]], weights: [1 - t, t], piece: host.piece };
    }
  }
  return null;
}

// The parts of segment ab outside the hosts (closed), as [from, to]
// fractions, none shorter than ON_EDGE_M.
function outsideParts(a, b, hosts) {
  const length = distance(a, b);
  const inside = hosts.flatMap((host) => partsIn(a, b, host.points)).sort((x, y) => x[0] - y[0]);
  const out = [];
  let reach = 0;
  for (const [from, to] of inside) {
    if ((from - reach) * length > ON_EDGE_M) out.push([reach, from]);
    reach = Math.max(reach, to);
  }
  if ((1 - reach) * length > ON_EDGE_M) out.push([reach, 1]);
  return out;
}

// A place: a station's point (`j`, at offset `side`), or a point on a
// host's edge.
const stationRef = (j, side) => ({ kind: "station", j, side });

const area = (ring) => ring.reduce((sum, p, i) => sum + cross(p, ring[(i + 1) % ring.length]) / 2, 0);
const perimeter = (ring) => ring.reduce((sum, p, i) => sum + distance(p, ring[(i + 1) % ring.length]), 0);
// A ring without its spikes (Clipper keeps an edge where the ground on
// both sides is cut away, out and back along one line) and repeated points:
// a corner whose two edges leave it the same way, within ON_EDGE_M, goes.
function despike(ring) {
  const out = [...ring];
  for (let changed = true; changed && out.length > 2;) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 2; i += 1) {
      const [p, v, q] = [out[(i - 1 + out.length) % out.length], out[i], out[(i + 1) % out.length]];
      const [a, b] = [sub(p, v), sub(q, v)];
      const longest = Math.max(Math.hypot(...a), Math.hypot(...b));
      if (longest === 0 || Math.hypot(...a) <= ON_EDGE_M || Math.hypot(...b) <= ON_EDGE_M || (Math.abs(cross(a, b)) <= ON_EDGE_M * longest && a[0] * b[0] + a[1] * b[1] > 0)) {
        out.splice(i, 1);
        changed = true;
      }
    }
  }
  return out;
}

// Ground narrower than ON_EDGE_M (its area under ON_EDGE_M times its
// perimeter) is rounding where two edges meet, not ground.
const ground = (rings) => Math.abs(rings.reduce((sum, ring) => sum + area(ring), 0)) > ON_EDGE_M * rings.reduce((sum, ring) => sum + perimeter(ring), 0);

// The plan of one part with stations `st`: each station's points and the
// straight parts of its cross-section, each cell drawn in strips or as
// triangles, each line's parts; and the stations to leave out.
function planPart(st, cyclic, hostsNear, floor, forced) {
  const n = st.length;
  const cells = cyclic ? n : n - 1;
  const next = (j) => (j + 1) % n;
  const snap = floor / SNAP_FRACTION;
  const hostsAt = (points) => hostsNear(grow(boxOf(points), ON_EDGE_M));
  // A station's point put on a host's edge (ontoEdges), by `${j},${side}`.
  const moved = new Map();
  const pointOf = (j, side) => moved.get(`${j},${side}`) ?? travelPoint(st[j], side);
  // Each place on the hosts' edges decided once (onHostEdge), however
  // often it is met: by a line, a cross-section or a region's outline.
  const decided = [];
  const hostAt = (p, hosts, along) => {
    if (!hosts.length) return null;
    const known = decided.find((item) => distance(item.p, p) <= ON_EDGE_M);
    if (known) return known.on;
    const snap = forced.some((q) => distance(q, p) <= ON_EDGE_M);
    const on = onHostEdge(p, hosts, along, snap);
    if (on) decided.push({ p, on });
    return on;
  };
  const hostRef = (p, hosts, along, j) => {
    const on = hostAt(p, hosts, along);
    if (!on) throw new Undrawable("meets a host where no host's edge is", j);
    return { kind: "host", p, ...on };
  };

  // Each station's points: free (outside the hosts), on a host's edge, or
  // inside; its cross-section's parts outside the hosts; and where each
  // offset lies across it (0 at the right edge, 1 at the left).
  const stations = st.map((s, j) => {
    const hosts = hostsNear(grow(boxOf([s.L, s.R]), THINNEST_M));
    const status = {};
    for (const side of OFFSETS) {
      let p = pointOf(j, side);
      let on = hostAt(p, hosts);
      const inside = !on && hosts.some((host) => covered(p, host.points));
      // A point outside the hosts within THINNEST_M of a host's edge is put
      // on it (ontoEdges), for every strip, line and cross-section that uses
      // it. Where its place there snaps to the edge's end (onHostEdge), it
      // is that corner, if no further off than the snap distance (of a
      // station's point and a host's point that close, the host's stays, as
      // in a region's outline); a corner further off would move it along
      // the edge, and it stays where it is.
      const onto = on || inside ? null : ontoEdges(p, hosts.flatMap((host) => host.points.map((a, i) => [a, host.points[(i + 1) % host.points.length]])));
      const put = onto && onHostEdge(onto, hosts, null, forced.some((q) => distance(q, onto) <= ON_EDGE_M));
      if (put && distance(put.at ?? onto, p) <= snap) {
        on = hostAt(onto, hosts);
        p = on.at ?? onto;
        moved.set(`${j},${side}`, p);
      }
      status[side] = on ? { kind: "host", p, ...on } : inside ? "inside" : "free";
    }
    const wc = distance(s.c, s.R) / distance(s.L, s.R);
    const across = (side) => (side >= 0 ? wc + side * (1 - wc) : wc * (1 + side));
    // A part's end on a host's edge is the station's point put there, where
    // one was (not a second point beside it).
    const end = (w) => {
      if (w === 0 || w === 1) return status[2 * w - 1] === "free" ? stationRef(j, 2 * w - 1) : status[2 * w - 1];
      const p = lerp(s.R, s.L, w);
      const put = OFFSETS.find((side) => moved.has(`${j},${side}`) && distance(moved.get(`${j},${side}`), p) <= THINNEST_M);
      return put === undefined ? hostRef(p, hosts, sub(s.L, s.R), j) : status[put];
    };
    const parts = outsideParts(s.R, s.L, hosts).map(([w0, w1]) => ({ w0, w1, ends: [end(w0), end(w1)] }));
    const full = parts.length === 1 && parts[0].w0 === 0 && parts[0].w1 === 1 && OFFSETS.every((side) => status[side] === "free");
    return { status, parts, across, full };
  });

  // Each line's parts outside the hosts: its points in order (a station's
  // point, or where the line meets a host's edge), each point's place (the
  // segment from station j, the fraction along it) and the stations there.
  const lines = [];
  for (const side of OFFSETS) {
    let open = null;
    const parts = [];
    const close = () => {
      if (open && open.refs.length > 1) parts.push(open);
      open = null;
    };
    for (let j = 0; j < cells; j += 1) {
      const [p, q] = [pointOf(j, side), pointOf(next(j), side)];
      if (p[0] === q[0] && p[1] === q[1]) {
        if (open && open.refs.at(-1).kind === "station") open.stations.at(-1).push(next(j));
        continue;
      }
      const hosts = hostsAt([p, q]);
      for (const [f0, f1] of outsideParts(p, q, hosts)) {
        if (f0 > 0 || !open) {
          close();
          const start = f0 === 0 && stations[j].status[side] === "free";
          open = { refs: [start ? stationRef(j, side) : hostRef(lerp(p, q, f0), hosts, sub(q, p), j)], at: [[j, f0]], stations: [start ? [j] : []] };
        }
        const end = f1 === 1 && stations[next(j)].status[side] === "free";
        open.refs.push(end ? stationRef(next(j), side) : hostRef(lerp(p, q, f1), hosts, sub(q, p), j));
        open.at.push([j, f1]);
        open.stations.push(end ? [next(j)] : []);
        if (!end) close();
      }
    }
    close();
    // On a cyclic part, a line that runs on across the seam is one line;
    // one that runs all the way round closes on itself.
    const seam = (part, e) => part.refs.at(e).kind === "station" && part.at.at(e)[0] + (e ? 1 : 0) === (e ? cells : 0);
    if (cyclic && parts.length > 1 && seam(parts[0], 0) && seam(parts.at(-1), -1)) {
      const last = parts.pop();
      last.stations.at(-1).push(...parts[0].stations[0]);
      parts[0] = { refs: [...last.refs.slice(0, -1), ...parts[0].refs], at: [...last.at.slice(0, -1), ...parts[0].at.map(([j, f]) => [j + n, f])], stations: [...last.stations, ...parts[0].stations.slice(1)] };
    }
    for (const part of parts) {
      const closed = cyclic && parts.length === 1 && seam(part, 0) && seam(part, -1);
      if (closed) {
        part.refs.pop();
        part.at.pop();
        part.stations[0].unshift(...part.stations.pop());
      }
      lines.push({ side, ...part, cyclic: closed });
    }
  }

  // A station's centre within Δ / 2 of where the centre line ends on a
  // host, along the line, leaves the station out.
  const drop = new Set();
  for (const line of lines) {
    if (line.side !== 0 || line.cyclic) continue;
    const arc = arcsOf(line, pointOf);
    line.refs.forEach((ref, i) => {
      if (ref.kind === "station" && ((line.refs[0].kind === "host" && arc[i] < floor) || (line.refs.at(-1).kind === "host" && arc.at(-1) - arc[i] < floor))) drop.add(ref.j);
    });
  }
  if (drop.size) return { st, drop };

  // A point off the centre within Δ / 2 along its line of where the line
  // ends on a host (not the line's own end) lies on the line's straight
  // step between the nearest points either side that are not.
  const along = new Set();
  for (const line of lines) {
    if (line.side === 0 || line.cyclic) continue;
    const arc = arcsOf(line, pointOf);
    line.refs.forEach((ref, i) => {
      if (ref.kind !== "station" || i === 0 || i === line.refs.length - 1) return;
      if ((line.refs[0].kind === "host" && arc[i] < floor) || (line.refs.at(-1).kind === "host" && arc.at(-1) - arc[i] < floor)) {
        for (let k = 0; k < n; k += 1) if (pointOf(k, ref.side)[0] === pointOf(ref.j, ref.side)[0] && pointOf(k, ref.side)[1] === pointOf(ref.j, ref.side)[1]) along.add(`${k},${ref.side}`);
      }
    });
  }

  // Each cell that meets no host, between stations wholly outside the hosts
  // with no point on its line's straight step, is drawn in strips. Each run
  // of cells that do (a region; on a cyclic part every cell, in two halves)
  // is drawn strip by strip, each strip between two neighbouring travel
  // lines one polygon less the hosts, triangulated: the stations'
  // cross-sections within it are not edges, so no place where a
  // cross-section meets a host's edge is a corner.
  const full = [];
  for (let j = 0; j < cells; j += 1) {
    const [a, b] = [st[j], st[next(j)]];
    const cell = outline([a.L, a.R, b.L, b.R]).points;
    const clear = (k) => stations[k].full && OFFSETS.every((side) => !along.has(`${k},${side}`));
    full.push(clear(j) && clear(next(j)) && !hostsAt(cell).some((host) => polygonsMeet(cell, host.points)));
  }
  const regions = [];
  if (cyclic && full.every((value) => !value)) regions.push([0, Math.floor(cells / 2)], [Math.floor(cells / 2), cells]);
  else {
    const from = cyclic ? (full.indexOf(true) + 1) % cells : 0;
    for (let k = 0; k < cells; k += 1) {
      const j = (from + k) % cells;
      if (full[j]) continue;
      if (regions.length && regions.at(-1)[1] === from + k) regions.at(-1)[1] += 1;
      else regions.push([from + k, from + k + 1]);
    }
  }
  const snaps = [];
  const drawn = regions.map(([j0, j1]) => {
    const cellsOf = Array.from({ length: j1 - j0 }, (_, k) => (j0 + k) % n);
    const triangles = [];
    for (let strip = 0; strip + 1 < OFFSETS.length; strip += 1) {
      const corners = [...Array.from({ length: j1 - j0 + 1 }, (_, k) => [(j0 + k) % n, OFFSETS[strip + 1]]), ...Array.from({ length: j1 - j0 + 1 }, (_, k) => [(j1 - k) % n, OFFSETS[strip]])];
      const ring = [];
      const refs = [];
      for (const [k, s] of corners) {
        const p = pointOf(k, s);
        if (ring.length && ring.at(-1)[0] === p[0] && ring.at(-1)[1] === p[1]) continue;
        ring.push(p);
        refs.push([k, s]);
      }
      if (ring.length > 1 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1]) ring.pop();
      // A point on its line's straight step is no corner where the line
      // runs straight through it.
      for (let i = ring.length - 1; i >= 0 && ring.length > 3; i -= 1) {
        const [p, v, q] = [ring[(i - 1 + ring.length) % ring.length], ring[i], ring[(i + 1) % ring.length]];
        if (along.has(`${refs[i][0]},${refs[i][1]}`) && Math.abs(cross(sub(q, p), sub(v, p))) <= ON_EDGE_M * distance(p, q)) {
          ring.splice(i, 1);
          refs.splice(i, 1);
        }
      }
      if (ring.length < 3 || !ground([ring])) continue;
      const bounds = throughCorners(ring, refs, hostsNear(grow(boxOf(ring), THINNEST_M)));
      const near = hostsAt(bounds);
      // Of a station's point and a host's point closer than the snap
      // distance, the host's goes: nothing of the way's strip is left
      // uncovered. Two hosts' points stay, so the outline meets the hosts
      // corner to corner; two stations' points stay.
      const isStation = (p) => refs.some(([j2, side]) => distance(pointOf(j2, side), p) <= ON_EDGE_M);
      const rank = (p) => (isStation(p) ? 1 : 0);
      const snapped = (r) => {
        const out = [...r];
        for (let changed = true; changed && out.length > 3;) {
          changed = false;
          for (let i = 0; i < out.length && out.length > 3; i += 1) {
            const k = (i + 1) % out.length;
            if (distance(out[i], out[k]) >= snap || rank(out[i]) === rank(out[k])) continue;
            out.splice(rank(out[k]) <= rank(out[i]) ? k : i, 1);
            changed = true;
          }
        }
        return out;
      };
      // Each host's point at its place once decided (a corner it snaps to),
      // and a point that then repeats its neighbour goes, so the outline is
      // triangulated as it will be drawn.
      const settled = (r) => {
        const out = r.map((p) => (isStation(p) ? p : (hostAt(p, near)?.at ?? p)));
        for (let changed = true; changed && out.length > 3;) {
          changed = false;
          for (let i = 0; i < out.length && out.length > 3; i += 1) {
            if (distance(out.at(i - 1), out[i]) !== 0) continue;
            out.splice(i, 1);
            changed = true;
          }
        }
        return out;
      };
      const pieces = difference([[bounds]], near.map((host) => [host.points])).map((polygon) => polygon.map((r) => despike(settled(snapped(r)))).filter((r) => r.length > 2)).filter((polygon) => polygon.length);
      for (const polygon of pieces) {
        if (!ground(polygon)) continue;
        const place = (p) => {
          // A station's own point first: one outside the hosts is never a
          // host's corner, however near.
          const k = refs.findIndex(([j2, side]) => stations[j2].status[side] === "free" && distance(pointOf(j2, side), p) <= ON_EDGE_M);
          if (k >= 0) return stationRef(...refs[k]);
          const on = hostAt(p, near);
          if (!on) throw new Undrawable("a corner of its ground is neither its own point nor on a host's edge", cell);
          return { kind: "host", p, ...on };
        };
        let cell;
        for (const T of triangulate(polygon)) {
          // The triangle's way: that of the cell its middle lies in.
          const middle = [(T[0][0] + T[1][0] + T[2][0]) / 3, (T[0][1] + T[1][1] + T[2][1]) / 3];
          cell = cellsOf.find((j) => covered(middle, outline([st[j].L, st[j].R, st[next(j)].L, st[next(j)].R]).points)) ?? cellsOf[0];
          const refs = T.map(place);
          // A triangle no thicker than THINNEST_M: drawn with a point on a
          // host's edge, that point snaps to its edge's nearer end and the
          // part is planned again (drawPart); between a host's corner and a
          // line of the way passing that close to it, it is no ground.
          if (heightOf(...refs.map((ref) => (ref.kind === "station" ? pointOf(ref.j, ref.side) : (ref.at ?? ref.p)))) <= THINNEST_M) {
            const edge = refs.filter((ref) => ref.kind === "host" && ref.ids.length === 2);
            snaps.push(...edge.map((ref) => ref.p));
            if (edge.length || refs.some((ref) => ref.kind === "host")) continue;
          }
          triangles.push({ refs, cell });
        }
      }
    }
    return { from: j0, cells: cellsOf, triangles };
  });

  return { st, cyclic, stations, full, drawn, lines, along, drop, snaps };
}

// A point within THINNEST_M of an edge it does not lie on is put on it, for
// every strip that uses either: otherwise the strip between them keeps
// only a sliver no thicker than THINNEST_M, which is no ground (planPart),
// while its neighbour's edge runs straight past: a crack. The one rule has
// two sides. A station's point outside the hosts near a host's edge is put
// on that edge (planPart, its stations: the point becomes a point on the
// host's edge for every strip, line and cross-section that uses it); a
// host's corner near a line two strips share is made a point of that line
// (throughCorners), and both strips add it, so they meet along the line
// exactly. `edges`: [a, b] pairs. The place on the first such edge
// nearest p, or null.
export function ontoEdges(p, edges) {
  for (const [a, b] of edges) {
    const { t, d } = nearestOn(p, a, b);
    if (d <= THINNEST_M && t > 0 && t < 1 && distance(p, a) > ON_EDGE_M && distance(p, b) > ON_EDGE_M) return lerp(a, b, t);
  }
  return null;
}

// A strip's outline `ring` (its points' places `refs`, [station, offset])
// with every corner of the hosts' outlines (`hosts`) that lies within
// THINNEST_M of a travel line the strip shares with its neighbour made a
// point of that line (ontoEdges).
function throughCorners(ring, refs, hosts) {
  const inner = (side) => side !== OFFSETS[0] && side !== OFFSETS.at(-1);
  const corners = hosts.flatMap((host) => host.points);
  const out = [];
  ring.forEach((p, i) => {
    out.push(p);
    const next = (i + 1) % ring.length;
    if (refs[i][1] !== refs[next][1] || !inner(refs[i][1])) return;
    const q = ring[next];
    const found = [];
    for (const c of corners) {
      if (!ontoEdges(c, [[p, q]]) || found.some(([, f]) => distance(f, c) <= ON_EDGE_M)) continue;
      found.push([nearestOn(c, p, q).t, c]);
    }
    out.push(...found.sort((a, b) => a[0] - b[0]).map(([, c]) => c));
  });
  return out;
}

const placeOf = (ref, pointOf) => (ref.kind === "host" ? (ref.at ?? ref.p) : pointOf(ref.j, ref.side));
function arcsOf(line, pointOf) {
  const arc = [0];
  for (let i = 1; i < line.refs.length; i += 1) arc.push(arc[i - 1] + distance(placeOf(line.refs[i - 1], pointOf), placeOf(line.refs[i], pointOf)));
  return arc;
}

// Triangles of a polygon (outer ring counter-clockwise, then holes) as
// plan points, counter-clockwise, every corner a corner of some triangle:
// earcut's, then each edge inside the
// polygon flipped while flipping it raises the smaller of its two
// triangles' smallest angles (Lawson's flips: the triangulation of those
// points with the largest smallest angle). A triangle narrower than
// ON_EDGE_M covers no ground and is left out.
function triangulate(polygon) {
  const points = polygon.flat();
  const holes = [];
  let count = 0;
  for (const ring of polygon.slice(0, -1)) holes.push((count += ring.length));
  const triangles = [];
  const index = earcut(points.flat(), holes, 2);
  for (let i = 0; i < index.length; i += 3) triangles.push([index[i], index[i + 1], index[i + 2]]);
  const name = (a, b) => (a < b ? a * points.length + b : b * points.length + a);
  const boundary = new Set();
  let start = 0;
  for (const ring of polygon) {
    for (let i = 0; i < ring.length; i += 1) {
      const [a, b] = [start + i, start + ((i + 1) % ring.length)];
      boundary.add(name(a, b));
    }
    start += ring.length;
  }
  const orient = ([a, b, c]) => cross(sub(points[b], points[a]), sub(points[c], points[a]));
  const smallest = (T) => {
    if (!(orient(T) > 0)) return 0;
    let least = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const [p, q, r] = [points[T[i]], points[T[(i + 1) % 3]], points[T[(i + 2) % 3]]];
      const [u, v] = [sub(q, p), sub(r, p)];
      least = Math.min(least, Math.atan2(Math.abs(cross(u, v)), u[0] * v[0] + u[1] * v[1]));
    }
    return least;
  };
  for (const T of triangles) if (orient(T) < 0) T.reverse();
  // Earcut leaves out a corner that lies straight between its neighbours;
  // each is put back by splitting the triangle whose edge it lies on.
  const used = new Set(triangles.flat());
  for (let v = 0; v < points.length; v += 1) {
    if (used.has(v)) continue;
    for (let x = 0; x < triangles.length; x += 1) {
      const T = triangles[x];
      const e = [0, 1, 2].find((i) => nearestOn(points[v], points[T[i]], points[T[(i + 1) % 3]]).d <= ON_EDGE_M);
      if (e === undefined) continue;
      const [a, b, c] = [T[e], T[(e + 1) % 3], T[(e + 2) % 3]];
      triangles.splice(x, 1, [a, v, c], [v, b, c]);
      break;
    }
  }
  // Always the first edge, in the triangles' order, that a flip improves. A
  // triangle found with none is looked at again only once a triangle on one
  // of its edges has changed.
  const holders = new Map(); // an edge -> the triangles it is on
  const edgesOf = (T) => [0, 1, 2].map((i) => name(T[i], T[(i + 1) % 3]));
  const settled = new Uint8Array(triangles.length);
  let next = 0;
  const touch = (edges) => {
    for (const edge of edges) for (const k of holders.get(edge) ?? []) {
      settled[k] = 0;
      next = Math.min(next, k);
    }
  };
  const hold = (x) => {
    for (const edge of edgesOf(triangles[x])) holders.has(edge) ? holders.get(edge).add(x) : holders.set(edge, new Set([x]));
  };
  const drop = (x) => {
    for (const edge of edgesOf(triangles[x])) holders.get(edge).delete(x);
  };
  triangles.forEach((_, x) => hold(x));
  const improve = (x) => {
    for (let e = 0; e < 3; e += 1) {
      const [a, b, c] = [triangles[x][e], triangles[x][(e + 1) % 3], triangles[x][(e + 2) % 3]];
      if (boundary.has(name(a, b))) continue;
      const y = Math.min(...[...holders.get(name(a, b))].filter((k) => k !== x));
      if (y === Infinity) continue;
      const d = triangles[y].find((v) => v !== a && v !== b);
      let [T1, T2] = [[a, d, c], [d, b, c]];
      if (orient(T1) < 0 && orient(T2) < 0) [T1, T2] = [T1.reverse(), T2.reverse()];
      if (!(orient(T1) > 0 && orient(T2) > 0)) continue;
      if (Math.min(smallest(T1), smallest(T2)) > Math.min(smallest(triangles[x]), smallest(triangles[y])) + 1e-12) {
        const before = [x, y].flatMap((k) => edgesOf(triangles[k]));
        [x, y].forEach(drop);
        [triangles[x], triangles[y]] = [T1, T2];
        [x, y].forEach(hold);
        touch([...before, ...edgesOf(T1), ...edgesOf(T2)]);
        return;
      }
    }
    settled[x] = 1;
  };
  while (next < triangles.length) {
    if (settled[next]) next += 1;
    else improve(next);
  }
  return triangles.map((T) => T.map((i) => points[i])).filter((T) => ground([T]));
}

// One part of a run (runPieces) drawn into the surface against its hosts
// (hostsNear(box): the outlines of the hosts' pieces near a box, { points,
// ids, piece, run }). `floor` is Δ / 2, `run` the run's place in the order,
// `hosts` the runs it is drawn against. Where its ground cannot be drawn
// cleanly (faultOf, or no place for a corner), nothing of it is drawn and
// the hosts are as before: returns { refused (the reason), a, b }, the
// stations either side of the stretch to leave out (runPieces, without;
// none: the whole part). Otherwise { part, stretch(cell, last) }: the part's
// number (Surface.parts) and the stations either side of its cells
// cell..last, for a fault the fit finds later (way-solve.mjs).
export function drawPart(surface, { stations, cyclic, segments }, { hostsNear, floor, run, hosts }) {
  let st = stations;
  let plan;
  const forced = [];
  const mark = surface.mark();
  let fault;
  try {
    for (;;) {
      plan = planPart(st, cyclic, hostsNear, floor, forced);
      // A part's end station left out leaves its ground between that end
      // and the host's edge undrawn (planPart): listed.
      if (!cyclic && (plan.drop.has(0) || plan.drop.has(st.length - 1))) throw new Undrawable("ends within the minimum step of a host's edge", plan.drop.has(0) ? 0 : st.length - 2);
      if (plan.drop.size) st = st.filter((_, j) => !plan.drop.has(j));
      else if (plan.snaps.length) forced.push(...plan.snaps);
      else break;
    }
    const first = surface.pieces.length;
    fault = stepUnder(plan, floor);
    if (!fault) {
      commit(surface, plan, run, segments);
      surface.conform(first, hosts);
      fault = faultOf(surface, first, mark, run, hosts);
    }
  } catch (error) {
    if (!(error instanceof Undrawable)) throw error;
    fault = error;
  }
  const stretch = (cell, last = cell) => {
    const cells = cyclic ? st.length : st.length - 1;
    if (cell == null || last - cell + 1 >= cells) return {};
    const at = (j) => (cyclic ? j % st.length : Math.min(j, cells - 1));
    return { a: st[at(cell)], b: st[(at(last) + 1) % st.length] };
  };
  if (!fault) {
    surface.keep();
    return { part: surface.parts - 1, stretch };
  }
  surface.rollback(mark);
  return { refused: fault.message, ...stretch(fault.cell, fault.last) };
}

// A step of a line under its floor (a lane's half of it), between points
// the fit decides (way-ribbon.mjs, Spacing): an Undrawable at its cell.
function stepUnder({ st, lines, along }, floor) {
  const pointOf = (j, side) => travelPoint(st[j], side);
  for (const line of lines) {
    const least = Math.abs(line.side) === 0.5 ? floor / 2 : floor;
    let last = -1;
    for (let i = 0; i < line.refs.length; i += 1) {
      const ref = line.refs[i];
      if (ref.kind === "station" && along.has(`${ref.j},${ref.side}`)) continue;
      if (last >= 0 && !(ref.kind === "host" && line.refs[last].kind === "host")) {
        const step = distance(placeOf(line.refs[last], pointOf), placeOf(ref, pointOf));
        if (step > 0 && step < least - 1e-9) return new Undrawable("a step of its ground is under the minimum", line.at[last][0] % st.length);
      }
      last = i;
    }
  }
  return null;
}

// What the part just drawn (pieces from `first`) left faulty: a point the
// fit decides on none of its triangles; a triangle of its own, or of a
// host it split, no thicker than THINNEST_M; or a
// crack, no triangle just outside an edge of its ground's outline but one
// within CRACK_M further out, inside the mapped strip of either. Read on
// the drawn triangles: an Undrawable at the cell of its own triangle there
// (none known: the whole part), or null.
function faultOf(surface, first, mark, run, hosts) {
  const own = surface.pieces.slice(first);
  const corners = new Set(own.flatMap((piece) => piece.draw.flat()));
  for (let id = mark.lists[0][1]; id < surface.x.length; id += 1) if (surface.def[id] === null && !corners.has(id)) return new Undrawable("a point of its ground is on no triangle of it", null);
  const plan = (T) => T.map((id) => surface.at(id));
  for (const piece of own) if (piece.draw.some((T) => !(heightOf(...plan(T)) > THINNEST_M))) return new Undrawable("a triangle of its ground is too thin to draw", piece.cell);
  for (const { k, id } of surface.journal.split.slice(mark.split)) {
    if (k >= first || !surface.pieces[k].draw.some((T) => T.includes(id) && !(heightOf(...plan(T)) > THINNEST_M))) continue;
    return new Undrawable("splits a host's triangle too thin to draw", own.find((piece) => piece.draw.some((T) => T.includes(id)))?.cell);
  }
  // Probed at a quarter, half and three quarters of each edge of the
  // outline of its regions (pieces drawn as triangles near a host) and of
  // the hosts' pieces next to them: the piece across a crack there, or
  // null.
  const mapped = (p, piece) => piece.reach.some(([a, b, half]) => nearestOn(p, a, b).d < half);
  const crack = (A, B, C, piece) => {
    const length = distance(A, B);
    let n = [-(B[1] - A[1]) / length, (B[0] - A[0]) / length];
    if ((C[0] - A[0]) * n[0] + (C[1] - A[1]) * n[1] > 0) n = [-n[0], -n[1]];
    for (const f of [0.25, 0.5, 0.75]) {
      const q = lerp(A, B, f);
      const [near, far] = [CRACK_FROM_M, CRACK_M].map((d) => [q[0] + n[0] * d, q[1] + n[1] * d]);
      const found = surface.index.near(grow(boxOf([near, far]), ON_EDGE_M)).flatMap((item) => item.draw.map((T) => ({ k: item.piece, T: plan(T) })));
      if (found.some(({ T }) => covered(near, T))) continue;
      for (const { k, T } of found) {
        const [part] = partsIn(near, far, T);
        const middle = part && lerp(near, far, part[0] / 2);
        if (part && (mapped(middle, piece) || mapped(middle, surface.pieces[k]))) return k;
      }
    }
    return null;
  };
  const regions = own.filter((piece) => !piece.travel);
  const next = new Set(regions.flatMap((piece) => surface.index.near(grow(boxOf(piece.ring.map((id) => surface.at(id))), CRACK_M)).filter((item) => hosts.has(item.run)).map((item) => item.piece)));
  for (const piece of [...regions, ...[...next].sort((x, y) => x - y).map((k) => surface.pieces[k])]) {
    for (let i = 0; i < piece.ring.length; i += 1) {
      const [a, b] = [piece.ring[i], piece.ring[(i + 1) % piece.ring.length]];
      const c = piece.draw.find((T) => T.includes(a) && T.includes(b)).find((id) => id !== a && id !== b);
      const k = crack(...[a, b, c].map((id) => surface.at(id)), piece);
      if (k !== null && (piece.run === run || k >= first)) return new Undrawable("leaves a crack in its ground", (piece.run === run ? piece : surface.pieces[k]).cell);
    }
  }
  return null;
}

function commit(surface, plan, run, segments) {
  const { st, cyclic, stations, full, drawn, lines, along } = plan;
  const n = st.length;
  const part = surface.parts++;
  const cells = cyclic ? n : n - 1;
  const next = (j) => (j + 1) % n;
  const pointOf = (j, side) => travelPoint(st[j], side);
  // Each station's place along the ribbon: the shortest of its lines in
  // each cell, a fan's single point no line.
  const s = [0];
  for (let j = 0; j < cells; j += 1) s.push(s[j] + Math.min(...OFFSETS.map((side) => distance(pointOf(j, side), pointOf(next(j), side))).filter((d) => d > 0)));
  // The segments [a, b, half width] of the run's line a cell lies along:
  // from its first station's to its second's.
  const reach = (j) => {
    const [a, b] = [st[j].k, st[next(j)].k];
    const out = [];
    for (let k = a; ; k = (k + 1) % segments.length) {
      out.push(segments[k]);
      if (k === b) return out;
    }
  };
  const ids = new Map();
  const id = (ref) => {
    if (ref.kind === "host") return surface.hostPoint(ref.p, ref.ids, ref.weights, run);
    const k = ids.get(`${ref.j},${ref.side}`);
    if (k === undefined) throw new Undrawable("a point of its ground outside its hosts lies on no line", ref.j);
    return k;
  };
  // One point for every station sharing a plan point at one offset (a
  // fan's point).
  const sharing = new Map();
  for (const side of OFFSETS) {
    for (let k = 0; k < n; k += 1) {
      const key = `${side} ${pointOf(k, side)}`;
      if (!sharing.has(key)) sharing.set(key, []);
      sharing.get(key).push(k);
    }
  }
  const name = (j, side, point) => {
    for (const k of sharing.get(`${side} ${pointOf(j, side)}`)) if (stations[k].status[side] === "free") ids.set(`${k},${side}`, point);
  };

  // Every station's point outside the hosts: an unknown, or on its line's
  // straight step between the nearest points before and after that are not
  // (`along`).
  const pending = [];
  for (const line of lines) {
    line.refs.forEach((ref, i) => {
      if (ref.kind !== "station" || ids.has(`${ref.j},${ref.side}`)) return;
      if (along.has(`${ref.j},${ref.side}`)) pending.push([line, i]);
      else name(ref.j, ref.side, surface.point(pointOf(ref.j, ref.side), null, run));
    });
  }
  for (const [line, i] of pending) {
    const ref = line.refs[i];
    if (ids.has(`${ref.j},${ref.side}`)) continue;
    const arc = arcsOf(line, pointOf);
    const fixed = (k) => line.refs[k].kind === "host" || !along.has(`${line.refs[k].j},${line.refs[k].side}`);
    let [a, b] = [i - 1, i + 1];
    while (!fixed(a)) a -= 1;
    while (!fixed(b)) b += 1;
    const t = (arc[i] - arc[a]) / (arc[b] - arc[a]);
    name(ref.j, ref.side, surface.point(pointOf(ref.j, ref.side), [[id(line.refs[a]), 1 - t], [id(line.refs[b]), t]], run));
  }
  // Each station's points, and its cross-section's straight pieces: each
  // part outside the hosts from end to end through the station's points on
  // it.
  stations.forEach((station, j) => {
    surface.stations.push({ ids: OFFSETS.map((side) => ids.get(`${j},${side}`) ?? -1), way: st[j].way });
    for (const { w0, w1, ends } of station.parts) {
      const inner = OFFSETS.filter((side) => ids.has(`${j},${side}`) && station.across(side) > w0 && station.across(side) < w1).map((side) => ids.get(`${j},${side}`));
      const points = [id(ends[0]), ...inner, id(ends[1])];
      const hosts = ends.map((end) => (end.kind === "host" ? end.piece : -1));
      for (let k = 0; k + 1 < points.length; k += 1) if (points[k] !== points[k + 1]) surface.sections.push({ ids: [points[k], points[k + 1]], way: st[j].way, hosts });
    }
  });
  // Pieces: a full cell's strips, or a region's triangles, each with its
  // longest edge first (its rows of samples run along it).
  const lanes = (j) => OFFSETS.map((side) => ids.get(`${j},${side}`));
  for (let j = 0; j < cells; j += 1) {
    const [a, b] = [j, next(j)];
    const travel = { ids: [lanes(a), lanes(b)], points: [a, b].map((k) => OFFSETS.map((side) => pointOf(k, side))), across: [a, b].map((k) => OFFSETS.map((side) => stations[k].across(side))) };
    if (full[j]) surface.piece(cellTriangles(lanes(a), lanes(b)), [ids.get(`${a},1`), ids.get(`${a},-1`), ids.get(`${b},1`), ids.get(`${b},-1`)], { way: st[j].way, run, s: [s[j], s[j + 1]], part, cells: [j, j + 1], cell: j, reach: reach(j), travel });
  }
  for (const region of drawn) {
    const cells = [region.from, region.from + region.cells.length];
    for (const { refs, cell } of region.triangles) {
      const corners = refs.map(id);
      if (new Set(corners).size < 3) continue;
      const plan = corners.map((k) => surface.at(k));
      const longest = [0, 1, 2].reduce((best, e) => (distance(plan[e], plan[(e + 1) % 3]) > distance(plan[best], plan[(best + 1) % 3]) ? e : best), 0);
      const [p, q, r] = [corners[longest], corners[(longest + 1) % 3], corners[(longest + 2) % 3]];
      surface.piece([corners], [q, p, r, r], { way: st[cell].way, run, s: [s[cell], s[cell + 1]], part, cells, cell, reach: reach(cell) });
    }
  }
  // Lines: their points, which lie on a host's edge or on their line's
  // straight step, and each point's way.
  for (const line of lines) {
    const points = line.refs.map(id);
    const onHost = Uint8Array.from(line.refs, (ref) => (ref.kind === "host" ? 1 : 0));
    const onStep = Uint8Array.from(line.refs, (ref) => (ref.kind === "station" && along.has(`${ref.j},${ref.side}`) ? 1 : 0));
    const pointWay = line.at.map(([j]) => st[j % n].way);
    surface.lines.push({ way: pointWay[0], side: line.side, points: Int32Array.from(points), onHost, along: onStep, pointWay, cyclic: line.cyclic });
  }
  // Travel lines: through every station at each offset, hosts and all;
  // each segment's way and the cells [j0, j1) it crosses.
  for (const u of OFFSETS) {
    const points = [];
    const at = [];
    st.forEach((station, j) => {
      const p = travelPoint(station, u);
      if (points.length && points.at(-1)[0] === p[0] && points.at(-1)[1] === p[1]) return;
      points.push(p);
      at.push(j);
    });
    if (cyclic && points.length > 1 && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1]) {
      points.pop();
      at.pop();
    }
    const segCells = at.slice(0, cyclic ? at.length : -1).map((j, k) => [j, k + 1 < at.length ? at[k + 1] : n + at[0]]);
    const segWay = segCells.map(([j]) => st[j].way);
    if (points.length > 1) surface.travel.push({ run, part, size: n, u, points, segWay, segCells, cyclic });
  }
}
