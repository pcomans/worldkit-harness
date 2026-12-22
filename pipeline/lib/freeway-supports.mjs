// All dimensions in metres. Work on the same retained rows as the slab,
// across tile boundaries. Only the location can be evidenced: every
// member's section and concrete detailing are invented.
import { DECK_THICKNESS_M, pointAlong, slabRows } from "./decks.mjs";
import { bounds, centroid, lineLength, pointInMultiPolygon, segmentsIntersect } from "./geometry.mjs";
import { project } from "./ground-moves.mjs";
import { slabPieces } from "./structure-file.mjs";
import { BoxIndex } from "./way-geometry.mjs";
import { round3 } from "./util.mjs";

// Called only for drawn elevated roadways. No assumptions about local
// road names, country-specific route numbers, driving side or map origin.
export function freeway(tags) {
  if ((tags.tunnel && tags.tunnel !== "no") || ["movable", "covered"].includes(tags.bridge)) return false;
  if (["suspension", "cable-stayed", "arch", "truss", "cantilever"].includes(tags["bridge:structure"])) return false;
  return (
    ["motorway", "motorway_link", "trunk", "trunk_link"].includes(tags.highway) ||
    (tags.expressway === "yes" && ["primary", "primary_link", "secondary", "secondary_link"].includes(tags.highway))
  );
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const move = (p, d, t) => [p[0] + t * d[0], p[1] + t * d[1]];
const across = (r, u) => move(r.c, r.n, u);
const foot = (p, d, n, a, b) => [
  move(move(p, d, -a), n, -b),
  move(move(p, d, a), n, -b),
  move(move(p, d, a), n, b),
  move(move(p, d, -a), n, b),
];
const elevation = (r) => r.zTop - DECK_THICKNESS_M;

// Check the interior too: a crowned street can be higher than all four
// corners of a beam. Lattice spacing is at most half a metre.
function clears(ring, ground, limit) {
  const [a, b, c, d] = ring;
  const nx = Math.ceil(Math.max(dist(a, b), dist(c, d)) / 0.5);
  const ny = Math.ceil(Math.max(dist(a, d), dist(b, c)) / 0.5);
  const lerp = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  for (let i = 0; i <= nx; i++) {
    const left = lerp(a, b, i / nx),
      right = lerp(d, c, i / nx);
    for (let j = 0; j <= ny; j++) {
      const z = ground(lerp(left, right, j / ny));
      if (z == null || z >= limit) return false;
    }
  }
  return true;
}

function touches(ring, shape) {
  if (ring.some((p) => pointInMultiPolygon(p, shape))) return true;
  return shape.some((poly) =>
    poly.some((loop) =>
      loop.some(
        (p, i) =>
          pointInMultiPolygon(p, [[ring]]) ||
          ring.some((q, j) => segmentsIntersect(p, loop[(i + 1) % loop.length], q, ring[(j + 1) % 4])),
      ),
    ),
  );
}

// CCW footprint in east/north. The Godot frame is east, up, south.
function member(key, kind, ring, low, high) {
  const positions = [low, high].flatMap((z) => ring.map(([x, y], i) => [x, Array.isArray(z) ? z[i] : z, -y]));
  const triangles = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
  ];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    triangles.push([i, j, j + 4], [i, j + 4, i + 4]);
  }
  return { key: "support:" + key, kind, positions, groups: [{ colour: [255, 128, 0], triangles }] };
}

function girder(key, sections) {
  const positions = [],
    triangles = [];
  const quad = (a, b, c, d) => triangles.push([a, c, b], [a, d, c]);
  for (const { right, left, top } of sections) {
    const k = positions.length;
    const at = (p, z) => [p[0], z, -p[1]];
    positions.push(at(right, top - 0.65), at(right, top), at(left, top), at(left, top - 0.65));
    if (!k) quad(3, 2, 1, 0);
    else
      for (let j = 0; j < 4; j++) {
        const next = (j + 1) % 4;
        quad(k - 4 + j, k - 4 + next, k + next, k + j);
      }
  }
  const end = positions.length - 1;
  quad(end - 3, end - 2, end - 1, end);
  return { key: "support:" + key, kind: "girder", positions, groups: [{ colour: [255, 128, 0], triangles }] };
}

function boxOf(shape) {
  const b = bounds(shape);
  return [b.min_x, b.min_y, b.max_x, b.max_y];
}

export function generateSupports({ plans, eligible, ground, owners = new Map(), obstacles = [], features = [] }) {
  const solids = [],
    reports = [];
  const zones = new BoxIndex();
  for (const o of obstacles) zones.add(boxOf(o.shape), o);
  const parts = [];
  for (const plan of plans)
    // Split only on changes of ownership, never on tile boundaries.
    for (const { part, from, to, owner, rowsAt } of slabPieces(plan, owners.get(plan.key), () => null)) {
      const road = owner?.stretch.roadway;
      const rows = (owner?.rows ?? slabRows(plan, part, { rowsAt })).filter(r => r.m >= from && r.m <= to);
      const thickness = road?.thickness_m ?? DECK_THICKNESS_M;
      const scale = road ? road.width_m / plan.width_m : 1;
      let length = 0;
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1],
          b = rows[i];
        length += dist(a.c, b.c);
        const shape = [[[a.r, b.r, b.l, a.l]]];
        zones.add(boxOf(shape), {
          owner: plan.key,
          shape,
          floor: Math.min(a.zTop + scale * Math.min(a.tl, a.tr, 0), b.zTop + scale * Math.min(b.tl, b.tr, 0)) - thickness - 0.2,
          ceiling: Math.max(a.zTop + scale * Math.max(a.tl, a.tr, 0), b.zTop + scale * Math.max(b.tl, b.tr, 0)) + 5,
        });
      }
      if (eligible.has(plan.key) && length > 0) parts.push({ plan, rows, length, index: plan.parts.indexOf(part) });
    }
  const mapped = features
    .filter(
      (f) =>
        ["pier", "column"].includes(f.tags["bridge:support"]) &&
        f.tags.disused !== "yes" &&
        (f.point || f.area || f.line?.length >= 2),
    )
    .map((f) => ({
      at: f.point ?? (f.area ? centroid(f.area) : pointAlong(f.line, lineLength(f.line) / 2)),
      source: f.source_key,
    }));
  const evidence = new BoxIndex();
  for (const candidate of mapped) {
    evidence.add([...candidate.at, ...candidate.at], candidate);
  }
  for (const part of parts) {
    const { plan, rows, length, index } = part;
    const { key, width_m: width } = plan;
    const report = {
      key,
      part: index,
      invented: true,
      sites: [],
      rejected: [],
      girders: 0,
    };
    reports.push(report);
    const line = rows.map((r) => r.c);
    function free(ring, base, top, sharedCap = null) {
      return !zones
        .near(boxOf([[ring]]))
        .some(
          (o) =>
            o !== sharedCap &&
            o.owner !== key &&
            !(top < o.floor || base > o.ceiling) &&
            touches(ring, o.shape) &&
            !(o.clearance != null && clears(ring, ground, base - o.clearance - 0.15)),
        );
    }
    // One closed girder per unbroken run, sharing a section at each
    // retained mitre. Stop at low crossings instead of reducing headroom.
    for (const sign of [-1, 1]) {
      let sections = [];
      const finish = () => {
        if (sections.length) {
          solids.push(girder(key, sections));
          report.girders++;
          sections = [];
        }
      };
      const rib = rows.map((r) => ({
        right: across(r, r.w * (sign * 0.55 - 0.06)),
        left: across(r, r.w * (sign * 0.55 + 0.06)),
        top: elevation(r) + 0.06 + 0.55 * (sign > 0 ? r.tl : r.tr),
      }));
      for (let i = 1; i < rib.length; i++) {
        const a = rib[i - 1],
          b = rib[i];
        const ring = [a.right, b.right, b.left, a.left];
        const low = Math.min(a.top, b.top) - 0.65;
        if (ring.some((p) => ground(p) == null || low < ground(p) + 0.1) || !free(ring, low, Math.max(a.top, b.top))) {
          finish();
          continue;
        }
        if (!sections.length) sections.push(a);
        sections.push(b);
      }
      finish();
    }
    const at = (s) => {
      let start = 0;
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1],
          b = rows[i],
          ds = dist(a.c, b.c);
        if (start + ds >= s || i === rows.length - 1) {
          const d = [(b.c[0] - a.c[0]) / ds, (b.c[1] - a.c[1]) / ds];
          return {
            c: move(a.c, d, s - start),
            d,
            n: [-d[1], d[0]],
            zTop: a.zTop + ((b.zTop - a.zTop) * (s - start)) / ds,
          };
        }
        start += ds;
      }
    };
    const caps = new Map();
    function place(s, source, p) {
      if (width < 2 || s < 1 || s > length - 1) return false;
      const r = at(s),
        top = elevation(r) + 0.15;
      const head = foot(r.c, r.d, r.n, 0.85, width * 0.42);
      const shaft = foot(p, r.d, r.n, 0.7, 0.8);
      const levels = [...shaft, ...head, p].map(ground);
      if (levels.some((z) => z == null)) return false;
      const base = Math.min(...levels) - 0.35,
        bottom = top - 1.35;
      if (bottom - Math.max(...levels) < 1) return false;
      // Allow two mapped shafts on the same crossbeam. Still reject
      // overlapping shafts, including duplicate map features.
      const cap = caps.get(round3(s));
      if (!free(shaft, base, top, cap) || (!cap && !free(head, bottom, top))) return false;
      solids.push(member(key, "column", shaft, base, bottom + 0.1));
      zones.add(boxOf([[shaft]]), { shape: [[shaft]], floor: base, ceiling: bottom + 0.1 });
      if (!cap) {
        solids.push(member(key, "beam", head, bottom, top));
        const zone = { shape: [[head]], floor: bottom, ceiling: top };
        zones.add(boxOf(zone.shape), zone);
        caps.set(round3(s), zone);
      }
      report.sites.push({
        kind: "column",
        source,
        s_m: round3(s),
        at: p.map(round3),
        base_m: round3(base),
        top_m: round3(top),
      });
      return true;
    }
    const mappedHere = evidence.near(boxOf([[rows.flatMap((r) => [r.l, r.r])]]));
    for (const { at: p, source } of mappedHere) {
      const { s, d } = project(line, p);
      if (d <= width * 0.42 - 0.8 && !place(s, source, p)) {
        report.rejected.push({ source, at: p.map(round3), s_m: round3(s) });
      }
    }
    report.sites.sort((a, b) => a.s_m - b.s_m);
  }
  return { solids, reports };
}
