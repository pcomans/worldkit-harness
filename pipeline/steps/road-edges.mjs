// Inferred concrete section in metres [outward from the pavement, above
// the local top]. A sloping traffic face, narrow crown, ledge and haunch.
// Nothing projects into the existing carriageway.
import earcut from "earcut";
import { ARC_CHORD_M, distanceToLine, bounds, clipToConvex, signedRingArea, orient, pointInMultiPolygon } from "../lib/geometry.mjs";
import { freeway } from "../lib/freeway-supports.mjs";
import { ClipType, combine, intersect } from "../lib/booleans.mjs";
import { BoxIndex, distance, ON_EDGE_M } from "../lib/way-geometry.mjs";
import { slabRows } from "../lib/decks.mjs";
import { compareSourceKeys } from "../lib/util.mjs";

const section = [
  [0, -0.46],
  [0.56, -0.2],
  [0.56, 0],
  [0.45, 0.04],
  [0.45, 0.9],
  [0.22, 0.9],
  [0.17, 0.32],
  [0, 0.08],
];

const width = Math.max(...section.map(([u]) => u));

function sweep(key, run, sign, kind = "parapet") {
  const positions = [],
    triangles = [];
  const crossingRows = kind === "curb" && run.some(r => r.lowered) ? new Map() : null;
  const n = (run[0].profile ?? section).length;
  // Reflect the profile on the right, including the face winding.
  const face = (a, b, c) => triangles.push(sign > 0 ? [a, c, b] : [a, b, c]);
  // A closed perimeter joins to its first section without end caps.
  const closed = run[0] === run.at(-1);
  for (const [i, row] of run.entries()) {
    const previous = positions.length - n;
    const k = closed && i === run.length - 1 ? 0 : positions.length;
    if (i === 0 || k !== 0) {
      for (const [j, [u, h]] of (row.profile ?? section).entries()) {
        const [x, y] = row.at(u);
        const point = [x, row.z + h, -y];
        positions.push(point);
        // Original vertices survive clipping by reference. Across way
        // breaks the two solids share the same plan point for a row.
        if (crossingRows && row.lowered && j >= 2) crossingRows.set(point, { row: row.p, tread: j <= 3 });
      }
    }
    if (i === 0) continue;
    for (let j = 0; j < n; j++) {
      const a = k + j,
        b = k + ((j + 1) % n);
      const back = previous + j;
      face(back, b, previous + ((j + 1) % n));
      face(back, a, b);
    }
  }
  if (!closed) {
    for (const offset of [0, positions.length - n]) {
      const cap = earcut((run[offset / n].profile ?? section).flat());
      for (let i = 0; i < cap.length; i += 3) {
        const [a, b, c] = cap.slice(i, i + 3);
        if (offset === 0) face(a, b, c);
        else face(offset + c, offset + b, offset + a);
      }
    }
  }
  return { key: "support:" + key, kind, positions, ...(crossingRows && { crossingRows }), groups: [{ colour: [255, 128, 0], triangles }] };
}

function exposedRuns(plan, rows, ground, clear) {
  const solids = [];
  for (const sign of [-1, 1]) {
    const edge = rows.map((r) => {
      const p = sign > 0 ? r.l : r.r;
      // Match the slab's mitre correction on every offset.
      const scale = (sign * r.w * 2) / plan.width_m;
      return {
        z: r.zTop + (sign > 0 ? r.tl : r.tr),
        at: (u) => [p[0] + r.n[0] * scale * u, p[1] + r.n[1] * scale * u],
      };
    });
    // Continue an elevated structure to its landing, even where the
    // final few stations no longer have a metre of air beneath them.
    if (
      !edge.some((r) => {
        const z = ground(r.at(0));
        return z != null && r.z - z >= 1;
      })
    )
      continue;
    let run = [];
    function finish() {
      if (run.length) solids.push(sweep(plan.key, run, sign));
      run = [];
    }
    for (let i = 1; i < edge.length; i++) {
      const a = edge[i - 1],
        b = edge[i];
      const footprint = (w) => {
        const ring = [a.at(0), b.at(0), b.at(w), a.at(w)];
        return sign < 0 ? ring.reverse() : ring;
      };
      const ring = footprint(width);
      // Allow for another profile facing this one. Stop if a tight inside
      // turn would fold the offset back on itself.
      const reserve = footprint(2 * width);
      const low = Math.min(a.z, b.z);
      const folds = reserve.some((p, j) => orient(p, reserve[(j + 1) % 4], reserve[(j + 2) % 4]) <= 0);
      if (
        folds ||
        ring.some((p, j) => {
          const z = ground(p);
          return z == null || (j === 0 || j === 3 ? a.z : b.z) < z - 0.15;
        }) ||
        !clear(ring, reserve, low - 0.46, Math.max(a.z, b.z) + 0.9)
      ) {
        finish();
        continue;
      }
      if (!run.length) run.push(a);
      run.push(b);
    }
    finish();
  }
  return solids;
}

function box(shape) {
  const b = bounds(shape);
  return [b.min_x, b.min_y, b.max_x, b.max_y];
}

// Index the emitted tops, including shifted and artist-owned roads. A
// crossing on another level leaves the edge intact. A junction blocks the
// full row interval touched by its pavement, even between two stations.
export function freewayEdges({ plans, eligible, decks, ground, obstacles = [], reports }) {
  const surfaces = new BoxIndex(),
    protectedAreas = new BoxIndex();
  for (const { key, positions, groups } of decks) {
    if (!groups.length) continue;
    for (const tri of groups[0].triangles) {
      const points = tri.map((k) => positions[k]);
      const ring = points.map(([x, , z]) => [x, -z]);
      const heights = points.map((p) => p[1]);
      surfaces.add(box([[ring]]), { key, ring, low: Math.min(...heights), high: Math.max(...heights) });
    }
  }
  for (const o of obstacles) protectedAreas.add(box(o.shape), o);
  const solids = [];
  for (const plan of plans) {
    if (!eligible.has(plan.key)) continue;
    function clear(ring, reserve, low, high) {
      const shape = [[ring]],
        bbox = box(shape);
      for (const other of surfaces.near(box([[reserve]]))) {
        if (other.key === plan.key || other.low > high + 1 || other.high < low - 1) continue;
        // A shared end row is not an overlap. Allow for deckMesh's 0.1 mm rounding.
        if (Math.abs(signedRingArea(clipToConvex(other.ring, eligible.has(other.key) ? reserve : ring))) > 0.0001) return false;
      }
      for (const o of protectedAreas.near(bbox)) {
        if (o.clearance != null && ring.every((p) => low >= ground(p) + o.clearance + 0.15)) continue;
        if (intersect(shape, o.shape).length) return false;
      }
      return true;
    }
    for (const report of reports.filter((r) => r.key === plan.key)) {
      const indices = plan.parts[report.part];
      const runs = exposedRuns(plan, slabRows(plan, indices), ground, clear);
      solids.push(...runs);
      report.parapets = runs.length;
    }
  }
  return solids;
}

// Use the road ribbons themselves. Their union removes internal seams at
// intersections, splits and changes of way. Both outer rings and holes
// have pavement on the left. A strip extends to the right into free space.
const street = new Set(["primary", "secondary", "tertiary", "residential", "unclassified"]);

const mix = (a, b, t) => a.map((x, i) => x + t * (b[i] - x));
const normal = (a, b) => [(b[1] - a[1]) / distance(a, b), (a[0] - b[0]) / distance(a, b)];

// A separate sidewalk may lie beyond the gutter. Require it to be
// roughly parallel and on this side, so a cross street cannot supply it.
function parallelSidewalk([x, y], direction, sidewalks) {
  for (const line of sidewalks.near([x - 4, y - 4, x + 4, y + 4])) {
    const n = normal(...line);
    if (Math.abs(n[0] * direction[0] + n[1] * direction[1]) < 0.85) continue;
    if ((line[0][0] - x) * direction[0] + (line[0][1] - y) * direction[1] > 0 && distanceToLine([x, y], line) <= 4) return true;
  }
  return false;
}

function crossingDistance([x, y], crossings) {
  let gap = Infinity;
  for (const { line, radius } of crossings.near([x, y, x, y])) gap = Math.min(gap, distanceToLine([x, y], line) - radius);
  return gap;
}

// Where the ground DROP_WITHIN_M past the edge lies DROP_M lower, a road without a curb gets a barrier: a car would roll down.
const DROP_M = 1.5, DROP_WITHIN_M = 3, DROP_LONG_M = 4;
// Not where a building or a mapped wall stands in between.
function drops(p, out, ground, standing) {
  const at = (m) => p.map((v, axis) => v + out[axis] * m), [edge, foot] = [ground(p), ground(at(DROP_WITHIN_M))];
  if (edge == null || foot == null || edge - foot < DROP_M) return false;
  for (let m = 0.25; m <= DROP_WITHIN_M; m += 0.25) if (standing.near([...at(m), ...at(m)]).some((shape) => pointInMultiPolygon(at(m), shape))) return false;
  return true;
}
const UNPAVED = new Set(["unpaved", "gravel", "fine_gravel", "compacted", "dirt", "earth", "ground", "mud", "sand", "grass"]);
// Lanes to a door or a parking space: what guards their edge is mapped, or nothing does.
const TO_A_DOOR = new Set(["driveway", "parking_aisle", "alley", "drive-through", "emergency_access"]);

function treatment(owner, p, direction, { sidewalks, crossings, standing }, ground) {
  const { road, side } = owner,
    tags = road.feature.tags;
  if (tags.tunnel === "yes" || tags.ford === "yes") return {};
  // A mapped low edge takes precedence over a guessed raised section.
  if ([tags.kerb, tags.curb].some(value => ["no", "flush", "lowered"].includes(value))) return {};
  const crossing = crossingDistance(p, crossings);
  // A pedestrian crossing on a ramp signals a street entrance. Keep a
  // short landing on each side before the concrete barrier rises.
  if (freeway(tags)) {
    if (tags.highway.endsWith("_link") && crossing <= 9) return { kind: "curb", walk: true };
    return { kind: "barrier" };
  }
  const tag = tags["sidewalk:" + side] ?? tags["sidewalk:both"] ?? tags.sidewalk;
  if (UNPAVED.has(tags.surface)) return {};
  const bare = () => (!TO_A_DOOR.has(tags.service) && (tags.highway !== "track" || tags.surface) && drops(p, direction, ground, standing) ? { kind: "barrier" } : {});
  if (!street.has(tags.highway) || ["no", "none", side === "left" ? "right" : "left"].includes(tag)) return bare();
  const walk = ["yes", "both", "separate", side].includes(tag) || parallelSidewalk(p, direction, sidewalks) || crossing <= 4;
  return walk || tags.highway === "residential" || tags.kerb ? { kind: "curb", walk } : bare();
}

// Reattach a boundary interval to the side of its source ribbon. Reject
// transverse cut faces and round dead ends, which would fence in a road.
function ownerAt([x, y], index, joints) {
  for (const { a, b, radius, road } of index.near([x, y, x, y])) {
    const [nx, ny] = normal(a, b);
    const along = (y - a[1]) * nx - (x - a[0]) * ny;
    const offset = (x - a[0]) * nx + (y - a[1]) * ny;
    const across = Math.abs(offset);
    const side = offset > 0 ? "right" : "left";
    // Small gaps between way endpoints can leave an arc shorter than
    // the ribbon tolerance even when the node coordinates differ.
    if (along >= -ARC_CHORD_M && along <= distance(a, b) + ARC_CHORD_M && Math.abs(across - radius) < 0.001) return { road, side };
    if (along < 0 || along > distance(a, b)) {
      const end = along < 0 ? a : b;
      if (joints.get(String(end)) > 1 && Math.abs(distance([x, y], end) - radius) <= ARC_CHORD_M + 1e-6) return { road, side };
    }
  }
}

// Average equal distances on both sides of a sidewalk turn. The curve
// stays on the block side. Check the swept strip against real pavement
// afterwards, including short blocks and asymmetric junctions.
function roundCorners(rows) {
  const at = (i) => rows[(i + rows.length) % rows.length];
  const radius = 4.5;
  const targets = new Set();
  for (let i = 0; i < rows.length; i++) {
    const a = at(i - 1),
      b = at(i),
      c = at(i + 1);
    if (!a.walk || !b.walk) continue;
    const u = normal(a.p, b.p),
      v = normal(b.p, c.p);
    if (u[0] * v[1] - u[1] * v[0] > -0.5) continue;
    for (const step of [-1, 1]) {
      let length = 0;
      for (let j = 0; j < rows.length && length < radius; j++) {
        const k = i + step * j,
          next = at(k + step);
        if (!(step === 1 ? at(k) : next).walk) break;
        targets.add(at(k));
        length += distance(at(k).p, next.p);
      }
    }
  }
  const changes = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!targets.has(row)) continue;
    const sum = [0, 0];
    let complete = true;
    for (const step of [-1, 1]) {
      let length = 0;
      for (let j = 0; j < rows.length && length < radius; j++) {
        const k = i + step * j,
          a = at(k),
          b = at(k + step);
        if (!(step === 1 ? a : b).walk) break;
        const d = distance(a.p, b.p),
          take = Math.min(d, radius - length);
        if (!d) continue;
        const mid = mix(a.p, b.p, take / (2 * d));
        for (let h = 0; h < 2; h++) sum[h] += mid[h] * take;
        length += take;
      }
      if (length < radius) complete = false;
    }
    if (complete) changes.push([row, sum.map((v) => v / (2 * radius))]);
  }
  for (const [row, p] of changes) {
    row.corner = distance(row.p, p) > 0.01;
    row.p = p;
  }
}

function profile(row, ground, crossings) {
  const { t, w } = row;
  const outer = ground(row.at(w));
  const rise = (outer ?? row.z) - row.z;
  // Lower the whole crossing and flare back over 1.8 m on each side.
  // Allow a half station at each edge for interpolation between rows.
  const gap = Math.min(crossingDistance(row.p, crossings), crossingDistance(row.at(w), crossings));
  const scale = Math.max(0, Math.min(1, (gap - 0.55) / 1.8));
  row.lowered = scale < 1 && row.walk;
  const h = 0.008 + 0.142 * scale;
  const curb = [
    [0, -0.18],
    [w, rise - 0.18],
    [w, rise + h],
    [0.03, h],
    [0.005, h * 0.8],
    [0, h * 0.5],
  ];
  const barrier = [
    [0, -0.18],
    [0.45, -0.18],
    [0.45, 0.9],
    [0.22, 0.9],
    [0.17, 0.32],
    [0, 0.08],
  ];
  return curb.map((p, i) => mix(p, barrier[i], t));
}

function indexRoads(roads, obstacles, decks) {
  const joints = new Map(),
    sidewalks = new BoxIndex(),
    crossings = new BoxIndex(),
    paved = new BoxIndex();
  const owners = new BoxIndex(),
    blocked = new BoxIndex(),
    standing = new BoxIndex(),
    pavement = [];
  for (const road of roads) {
    if (road.road_class !== "vehicle") {
      if (road.feature.tags.footway === "sidewalk") {
        const line = road.feature.line;
        for (let i = 1; i < line.length; i++) {
          const segment = [line[i - 1], line[i]];
          if (distance(...segment) > 0) sidewalks.add(box([[segment]]), segment);
        }
      }
      if (road.feature.tags.footway === "crossing") {
        const line = road.feature.line,
          radius = road.width_m / 2;
        crossings.add(
          box([[line]]).map((v, j) => v + (j < 2 ? -1 : 1) * (radius + 10)),
          { line, radius },
        );
      }
      for (const shape of road.parts) blocked.add(box(shape), { shape, footway: road.feature.tags.footway });
      continue;
    }
    for (const part of road.parts) {
      pavement.push(...part);
      paved.add(box(part), part[0][0]);
    }
    const radius = road.width_m / 2;
    const line = road.feature.line;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i];
      if (distance(a, b) < 1e-6) continue;
      const segment = [a, b];
      for (const p of segment) joints.set(String(p), (joints.get(String(p)) ?? 0) + 1);
      const bbox = box([[segment]]);
      // The polygon union rounds to its integer grid. Even a picometre
      // beyond a horizontal or vertical side can miss an exact box.
      const pad = radius + ON_EDGE_M;
      owners.add(
        bbox.map((v, j) => v + (j < 2 ? -pad : pad)),
        { a, b, radius, road },
      );
    }
  }
  for (const o of obstacles) blocked.add(box(o.shape), o);
  for (const o of obstacles) if (o.stands) standing.add(box(o.shape), o.shape);
  for (const { positions, groups } of decks) {
    for (const tri of groups[0]?.triangles ?? []) {
      const points = tri.map((i) => positions[i]);
      const shape = [[points.map(([x, , z]) => [x, -z])]];
      blocked.add(box(shape), { shape, low: Math.min(...points.map((p) => p[1])) });
    }
  }
  return { owners, joints, sidewalks, crossings, paved, blocked, standing, pavement };
}

// Where a straight edge is stepped: at fixed lines of the plan, under a metre
// apart, never as a share of its length. An edge can be a whole street long,
// and where it ends must not move the curb at its other end.
const STATION_M = 0.7;
function stations(a, b) {
  const along = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1, across = 1 - along;
  const [low, high] = a[along] < b[along] ? [a, b] : [b, a];
  const slope = (high[across] - low[across]) / (high[along] - low[along]);
  const points = [];
  for (let k = Math.ceil(low[along] / STATION_M); k * STATION_M < high[along]; k++) {
    const at = k * STATION_M, p = [];
    p[along] = at;
    p[across] = low[across] + (at - low[along]) * slope;
    if (distance(p, a) > 0.25 && distance(p, b) > 0.25) points.push(p);
  }
  return low === a ? points : points.reverse();
}

// A barrier shorter than DROP_LONG_M guards nothing.
function dropStubs(rows, stands, remove) {
  const at = (i) => rows[(i + rows.length) % rows.length], first = rows.findIndex((row) => !stands(row));
  if (first < 0) return;
  for (let i = first + 1; i < first + rows.length; i += 1) {
    let [end, length] = [i, 0];
    while (stands(at(end))) length += distance(at(end).p, at(end + 1).p), end += 1;
    if (length < DROP_LONG_M) for (let j = i; j < end; j += 1) if (!freeway(at(j).road.feature.tags)) remove(at(j));
    i = Math.max(i, end);
  }
}

function perimeterRows(outline, index, ground) {
  const { owners, joints } = index;
  // Two mapped ways can meet at an almost straight angle. Their caps
  // sometimes leave a hairline cut back to the centre of the street.
  // Bridge only cuts narrower than the ribbon chord tolerance.
  // Merge consecutive versions of the tip before looking for the
  // return edge. The tip may be split across the closing seam.
  const points = outline.filter((p,i) => distance(p,outline[(i+1)%outline.length])>ON_EDGE_M);
  const ring = [];
  for (const p of points) {
    if (ring.length >= 2 && distance(ring.at(-2), p) < ARC_CHORD_M) {
      ring.pop();
      if (distance(ring.at(-1), p) < ON_EDGE_M) continue;
    }
    ring.push(p);
  }
  // The same across the closing seam: a cut the outline starts in.
  while (ring.length > 3) {
    if (distance(ring.at(-2), ring[0]) < ARC_CHORD_M) ring.pop();
    else if (distance(ring.at(-1), ring[1]) < ARC_CHORD_M) ring.shift();
    else break;
    if (distance(ring.at(-1), ring[0]) < ON_EDGE_M) ring.pop();
  }
  if (ring.length < 3 || Math.abs(signedRingArea(ring)) < 0.02) return [];
  const rows = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length];
    const marks = [a, ...stations(a, b), b];
    for (let k = 0; k < marks.length - 1; k++) {
      const p = marks[k];
      const mid = mix(p, marks[k + 1], 0.5);
      const owner = ownerAt(mid, owners, joints);
      rows.push({ p, road: owner?.road, ...(owner && treatment(owner, mid, normal(a, b), index, ground)) });
    }
  }
  dropStubs(rows, (row) => row.kind === "barrier", (row) => delete row.kind);
  for (const row of rows) row.original = [row.p];
  roundCorners(rows);
  // Two small turns in succession often describe one corner. Avoid a
  // pinched mitre at an intermediate sample closer than a curb width.
  for (let i = rows.length - 1; i >= 0 && rows.length > 3; i--) {
    const row = rows[i],
      prev = rows[(i + rows.length - 1) % rows.length];
    if (row.corner && prev.corner && distance(row.p, prev.p) < 0.3) {
      prev.original.push(...row.original);
      rows.splice(i, 1);
    }
  }
  return rows;
}

function placeSections(rows, ground) {
  const count = rows.length;
  const at = (i) => rows[(i + count) % count];

  for (let i = 0; i < count; i++) {
    const row = rows[i],
      prev = at(i - 1),
      next = at(i + 1);
    row.z = ground(row.p);
    const a = normal(prev.p, row.p),
      b = normal(row.p, next.p);
    const d = 1 + a[0] * b[0] + a[1] * b[1];
    const dir = d < 0.4 ? null : [(a[0] + b[0]) / d, (a[1] + b[1]) / d];
    if (!dir) continue;
    row.at = (u) => row.p.map((v, j) => v + dir[j] * u);
    let t = row.kind === "barrier" || prev.kind === "barrier" ? 1 : 0;
    for (const step of [-1, 1]) {
      let length = 0;
      for (let j = 0; j < count && length < 6 * t; j++) {
        const from = at(i + step * j),
          to = at(i + step * (j + 1));
        const kind = step > 0 ? from.kind : to.kind;
        if (kind !== "barrier") {
          if (kind === "curb") t = length / 6;
          break;
        }
        length += distance(from.p, to.p);
      }
    }
    row.t = t;
    row.w = row.walk && prev.walk ? 2.4 : 0.2;
  }
}

function fitSections(rows, ground, { paved, blocked, crossings }) {
  // Neighbouring strips share the narrower section at their joint.
  // Keep the curb if only the back of the sidewalk is obstructed.
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i],
      b = rows[(i + 1) % rows.length];
    if (!a.kind || !a.at || !b.at || a.z == null || b.z == null || distance(a.p, b.p) < 0.002) continue;
    const clear = (w) => {
      const strip = [a.p, a.at(w), b.at(w), b.p];
      if (strip.some((p, j) => orient(p, strip[(j + 1) % 4], strip[(j + 2) % 4]) <= 0)) return false;
      const shape = [[strip]];
      const za = ground(strip[1]),
        zb = ground(strip[2]);
      if (za == null || zb == null) return false;
      // Reserve an equal width across a median. At a tight bend the
      // doubled offset may fold, so check each half independently.
      const reserve = [a.p, a.at(2 * w), b.at(2 * w), b.p];
      const zones = [strip, [reserve[0], reserve[1], reserve[3]], [reserve[0], reserve[2], reserve[3]]];
      if (paved.near(box([[reserve]])).some((r) => zones.some((z) => Math.abs(signedRingArea(clipToConvex(r, z))) > 1e-6)))
        return false;
      if (a.walk && w > 0.45 && (Math.abs(za - a.z) > w * 0.18 || Math.abs(zb - b.z) > w * 0.18)) return false;
      return !blocked.near(box(shape)).some((o) => {
        if (a.walk && ["sidewalk", "crossing"].includes(o.footway)) return false;
        return !(o.low > Math.max(a.z, b.z) + 2) && intersect(shape, o.shape).length;
      });
    };
    const min = a.kind === "barrier" ? 0.45 : 0.2;
    if (!clear(min)) continue;
    a.draw = true;
    if (!a.walk) continue;
    const w = [2.4, 1.8, 1.2, 0.75, 0.4].find(clear) ?? min;
    a.w = Math.min(a.w, w);
    b.w = Math.min(b.w, w);
  }
  for (const row of rows) if (row.at && row.z != null) row.profile = profile(row, ground, crossings);
}

// Follow the same accepted spans as the curb, including across way
// boundaries. Keep the old vertices even when the rounded line skipped
// one, so the inside of the strip reaches the original square corner.
function cornerPavement(rows, blocked) {
  const strips = [];
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i], b = rows[(i + 1) % rows.length];
    if (!a.draw || !a.walk || (a.p === a.original[0] && b.p === b.original[0])) continue;
    const ring = [...a.original, b.original[0], b.p, a.p];
    // The pavement lies to the left of the original perimeter.
    if (signedRingArea(ring) >= -1e-6) continue;
    const shape = [[ring.reverse()]];
    const obstacles = blocked.near(box(shape)).filter(o =>
      !["sidewalk", "crossing"].includes(o.footway) && !(o.low > Math.max(a.z, b.z) + 2));
    strips.push(...(obstacles.length ? combine(ClipType.Difference, shape, obstacles.flatMap(o => o.shape)) : shape));
  }
  return combine(ClipType.Union, strips, []).map(polygon => [polygon]);
}

// Cutting a solid on the tiles' sides costs its length times the tiles its box
// meets: a long curb is cut where it crosses these lines of the plan, the
// same ones however much of the street is in the place.
const RUN_SQUARE_M = 256;
const square = (p) => p.map((v) => Math.floor(v / RUN_SQUARE_M)).join();

export function groundEdges({ roads, ground, obstacles = [], decks = [] }) {
  const index = indexRoads(roads, obstacles, decks);
  const cornerParts = [],
    runs = [];
  for (const outline of combine(ClipType.Union, index.pavement, []).flat()) {
    const rows = perimeterRows(outline, index, ground);
    placeSections(rows, ground);
    fitSections(rows, ground, index);
    // What is left of one between the obstacles.
    dropStubs(rows, (row) => row.draw && row.kind === "barrier", (row) => delete row.draw);
    cornerParts.push(...cornerPavement(rows, index.blocked));
    let run = [];
    function finish() {
      if (run.length) {
        const { road, kind } = run[0],
          key = road.feature.source_key;
        const solid = sweep(key, run, -1, kind);
        const report = {
          source_key: key,
          kind,
          invented: true,
          from: run[0].p,
          to: run.at(-1).p,
          ...(run.some((r) => r.w > 0.45) && { sidewalk: true }),
          ...(run.some((r) => r.corner) && { corner: true }),
          ...(run.some((r) => r.lowered) && { lowered: true }),
        };
        runs.push({ solid, report });
      }
      run = [];
    }
    // The outline is a ring that the union may start anywhere. Start at a
    // break between runs, or the run there is cut in two, with two caps
    // inside the curb; a curb with no break, at its least point.
    const at = (i) => rows[i % rows.length];
    const goesOn = (a, b) => a.draw && b.draw && a.road === b.road && a.kind === b.kind && square(a.p) === square(b.p);
    const breaks = rows.filter((b, i) => !goesOn(rows.at(i - 1), b));
    const first = rows.indexOf((breaks.length ? breaks : rows).reduce((a, b) => (b.p[0] - a.p[0] || b.p[1] - a.p[1]) < 0 ? b : a, breaks[0] ?? rows[0]));
    for (let i = first; i < first + rows.length; i++) {
      if (!goesOn(at(i + rows.length - 1), at(i))) finish();
      if (!at(i).draw) continue;
      if (!run.length) run.push(at(i));
      run.push(at(i + 1));
    }
    finish();
  }
  // By street, then by where it starts: no order of the union's reaches a tile.
  runs.sort(({ report: a }, { report: b }) => compareSourceKeys(a.source_key, b.source_key) || a.from[0] - b.from[0] || a.from[1] - b.from[1]);
  return { solids: runs.map((r) => r.solid), reports: runs.map((r) => r.report), cornerParts };
}


function plane(points, heights) {
  const [a, b, c] = points;
  const area = orient(a, b, c);
  return (p) => (orient(p, b, c) * heights[0] + orient(a, p, c) * heights[1] + orient(a, b, p) * heights[2]) / area;
}

// The ground triangulation can differ from the sampled field by more
// than an 8 mm lip. Compare each lowered tread to the actual near mesh.
// Two planes reach their greatest separation at an overlap vertex.
export function seatCrossings(pieces, mesh) {
  const index = new BoxIndex();
  for (const { crossingRows, positions, groups } of pieces) {
    if (!crossingRows) continue;
    for (const { triangles } of groups) for (const tri of triangles) {
      const points = tri.map(i => positions[i]);
      const sections = points.map(p => crossingRows.get(p));
      if (!sections.every(s => s?.tread)) continue;
      const ring = points.map(([x, , z]) => [x, -z]);
      if (orient(...ring) <= 1e-8) continue;
      index.add(box([[ring]]), { ring, sections, height: plane(ring, points.map(p => p[1])) });
    }
  }
  if (!index.items.length) return pieces;
  const lift = new Map();
  for (const { key, corners } of mesh.triangles) {
    if (key === "skirt" || key.startsWith("sea")) continue;
    const vertices = corners.map(i => mesh.vertices[i]);
    const ground = vertices.map(({ point: [x, y] }) => [x / 1000, y / 1000]);
    if (Math.abs(orient(...ground)) < 1e-8) continue;
    for (const { ring, sections, height } of index.near(box([[ground]]))) {
      const overlap = clipToConvex(ground, ring);
      if (!overlap.length) continue;
      const base = plane(ground, vertices.map(v => v.height));
      // Leave 3 mm clear for rounding, within the near ground tolerance.
      const rise = Math.min(0.03, Math.max(...overlap.map(p => base(p) + 0.003 - height(p))));
      if (rise > 0) for (const { row } of sections) lift.set(row, Math.max(rise, lift.get(row) ?? 0));
    }
  }
  return pieces.map(piece => {
    if (!piece.crossingRows) return piece;
    const positions = piece.positions.map(p => {
      // Keep shared tile vertices fixed, including original points
      // that happen to round onto the cut in millimetres.
      const [x, y] = [Math.round(p[0] * 1000), Math.round(-p[2] * 1000)];
      const [west, south, east, north] = mesh.bounds;
      if (x <= west || x >= east || y <= south || y >= north) return p;
      const rise = lift.get(piece.crossingRows.get(p)?.row);
      return rise ? [p[0], p[1] + rise, p[2]] : p;
    });
    return { ...piece, positions };
  });
}
