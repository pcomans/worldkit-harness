// All dimensions in metres. Work on the same retained rows as the slab,
// across tile boundaries. Never infer a site. Use mapped footprints
// where available and infer only the missing section and detailing.
import earcut from "earcut";
import { parseMetres } from "./classify.mjs";
import { ClipType, combine } from "./booleans.mjs";
import { DECK_THICKNESS_M, pointAlong, slabRows } from "./decks.mjs";
import { bounds, canonicalMultiPolygon, centroid, lineLength, pointInMultiPolygon, ribbonParts, segmentsIntersect } from "./geometry.mjs";
import { project } from "./ground-moves.mjs";
import { slabPieces } from "./structure-file.mjs";
import { BoxIndex } from "./way-geometry.mjs";
import { round3 } from "./util.mjs";

// Called only for drawn elevated roadways. No assumptions about local
// road names, country-specific route numbers, driving side or map origin.
export function freeway(tags) {
  if ((tags.tunnel && tags.tunnel !== "no") || ["movable", "covered"].includes(tags.bridge)) return false;
  if (["suspension", "cable-stayed", "arch", "truss", "cantilever"].includes(tags["bridge:structure"])) return false;
  // A busway on a bridge is built like a ramp. On the ground it can be a lane of a street.
  if (tags.highway === "busway") return Boolean(tags.bridge) && tags.bridge !== "no";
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
          ring.some((q, j) => segmentsIntersect(p, loop[(i + 1) % loop.length], q, ring[(j + 1) % ring.length])),
      ),
    ),
  );
}

// Extrude a counterclockwise section along its positive normal.
function member(key, kind, ring, at) {
  const positions = [0, 1].flatMap(end => ring.map(p => at(p, end)));
  const triangles = [], n = ring.length;
  const face = earcut(ring.flat());
  for (let i = 0; i < face.length; i += 3) {
    const [a, b, c] = face.slice(i, i + 3);
    triangles.push([a, c, b], [a + n, b + n, c + n]);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    triangles.push([i, j, j + n], [i, j + n, i + n]);
  }
  return { key: "support:" + key, kind, positions, groups: [{ colour: [255, 128, 0], triangles }] };
}

const inactive = ["disused", "abandoned", "demolished", "removed", "proposed", "construction"];
function activeSupport({ tags }) {
  return ["pier", "column", "pillar"].includes(tags["bridge:support"]) &&
    !inactive.some(k => tags[k] && tags[k] !== "no");
}

function shaftRing(feature, r) {
  const { point, area, line, tags, source_key } = feature;
  if (area) {
    // Separate shafts and hollow foundations need their own design.
    if (area.length !== 1 || area[0].length !== 1) return null;
    return canonicalMultiPolygon(area, { label: source_key, validate: true })[0][0];
  }
  const width = parseMetres(tags.width);
  if (tags.width != null && !(width > 0)) return null;
  if (line) {
    if (dist(line[0], line.at(-1)) < 0.001) return null;
    const parts = ribbonParts(line, width ?? 1.4, source_key, { caps: [false, false] });
    const shape = combine(ClipType.Union, parts.flat(), []);
    return shape.length === 1 && shape[0].length === 1 ? shape[0][0] : null;
  }
  if (tags.diameter != null) {
    const diameter = parseMetres(tags.diameter);
    if (!(diameter > 0)) return null;
    return Array.from({ length: 20 }, (_, i) => {
      const angle = i * Math.PI / 10;
      return move(point, [Math.cos(angle), Math.sin(angle)], diameter / 2);
    });
  }
  // The default rectangular shaft has clipped corners.
  const a = (width ?? 1.4) / 2, b = (width ?? 1.6) / 2;
  const cut = Math.min(0.16, a / 3, b / 3);
  return [[-a+cut,-b],[a-cut,-b],[a,-b+cut],[a,b-cut],[a-cut,b],[-a+cut,b],[-a,b-cut],[-a,-b+cut]]
    .map(([x,y]) => move(move(point, r.d, x), r.n, y));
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
        activeSupport(f) &&
        (f.point || f.area || f.line?.length >= 2),
    )
    .map((f) => ({
      at: f.point ?? (f.area ? centroid(f.area) : pointAlong(f.line, lineLength(f.line) / 2)),
      feature: f,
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
      authored: [],
      rejected: [],
      girders: 0,
    };
    reports.push(report);
    const line = rows.map((r) => r.c);
    function free(ring, base, top, sharedCap = null, overhead = true) {
      return !zones
        .near(boxOf([[ring]]))
        .some(
          (o) =>
            o !== sharedCap &&
            o.owner !== key &&
            !(top < o.floor || base > o.ceiling) &&
            touches(ring, o.shape) &&
            !(overhead && o.clearance != null && clears(ring, ground, base - o.clearance - 0.15)),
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
            left: a.tl + (b.tl - a.tl) * (s - start) / ds,
            right: a.tr + (b.tr - a.tr) * (s - start) / ds,
            zTop: a.zTop + ((b.zTop - a.zTop) * (s - start)) / ds,
          };
        }
        start += ds;
      }
    };
    const caps = new Map();
    // Only identify a seat on this deck. A shared footprint can contain
    // several levels, and an unrelated piece can also block placement.
    function authoredSeat(feature, p, s, off) {
      if (feature.area?.length !== 1 || feature.area[0].length !== 1) return;
      const ring = canonicalMultiPolygon(feature.area)[0][0];
      for (const { piece } of zones.near([...p, ...p])) {
        if (!piece) continue;
        const outline = canonicalMultiPolygon(piece.footprint)[0][0];
        if (outline.length !== ring.length || !ring.every((q, i) => dist(q, outline[i]) <= 0.001)) continue;
        // Projection clamps to the nearest end even beyond a mitred slab.
        if (!rows.some((b, i) => i && pointInMultiPolygon(p, [[[rows[i-1].r, b.r, b.l, rows[i-1].l]]]))) continue;
        const r = at(s);
        const soffit = elevation(r) + (off < 0 ? r.right : r.left) * Math.abs(off) * 2 / width;
        for (const solid of piece.solids) {
          if (!pointInMultiPolygon(p, [[solid.plan]])) continue;
          for (const [low, high] of solid.extent(p)) {
            if (low < soffit && high >= soffit && high - soffit <= 0.05) return piece.id;
          }
        }
      }
    }
    function place(s, feature, p) {
      if (width < 2) return "deck too narrow";
      if (s < 1 || s > length - 1) return "too close to deck end";
      const r = at(s), half = width * 0.42;
      const shaft = shaftRing(feature, r);
      if (!shaft) return "unsupported shaft shape or dimensions";
      if (!pointInMultiPolygon(p, [[shaft]])) return "site outside shaft";
      for (const q of shaft) {
        const offset = axis => (q[0]-r.c[0])*axis[0] + (q[1]-r.c[1])*axis[1];
        const station = s + offset(r.d);
        if (Math.abs(offset(r.n)) > half) return "shaft exceeds crossbeam width";
        if (station < 0 || station > length) return "shaft extends past deck end";
      }
      const head = foot(r.c, r.d, r.n, 0.85, half);
      const levels = [...shaft, ...head, p].map(ground);
      if (levels.some(z => z == null)) return "ground unavailable";
      const base = Math.min(...levels) - 0.35;
      const top = elevation(r) + 0.15;
      const left = top + 0.84 * r.left, right = top + 0.84 * r.right;
      const ceiling = Math.max(left, right, top);
      const bottom = Math.min(left, right, top) - 1.35;
      if (bottom - Math.max(...levels) < 1) return "insufficient height below crossbeam";
      const cap = caps.get(round3(s));
      if (!free(shaft, base, ceiling, cap, false)) return "shaft obstructed";
      if (!cap && !free(head, bottom, ceiling)) return "crossbeam obstructed";
      solids.push(member(key, "column", shaft, ([x,y], end) => [x, end ? bottom + 0.1 : base, -y]));
      zones.add(boxOf([[shaft]]), { shape: [[shaft]], floor: base, ceiling: bottom + 0.1 });
      if (!cap) {
        // Chamfer the ends below the girder seats. Follow the slab crossfall.
        const inset = Math.min(0.65, half * 0.2);
        const section = [[-half+inset,bottom],[half-inset,bottom],[half,bottom+0.4],
          [half,left],[0,top],[-half,right],[-half,bottom+0.4]];
        solids.push(member(key, "beam", section, ([u,z], end) => {
          const [x,y] = move(across(r, u), r.d, end ? 0.85 : -0.85);
          return [x,z,-y];
        }));
        const zone = { shape: [[head]], floor: bottom, ceiling };
        zones.add(boxOf(zone.shape), zone);
        caps.set(round3(s), zone);
      }
      report.sites.push({
        kind: "column",
        source: feature.source_key,
        s_m: round3(s),
        at: p.map(round3),
        base_m: round3(base),
        top_m: round3(top),
      });
      return null;
    }
    const mappedHere = evidence.near(boxOf([[rows.flatMap((r) => [r.l, r.r])]]));
    for (const { at: p, feature } of mappedHere) {
      const { s, d, off } = project(line, p);
      if (d > width / 2) continue;
      const reason = place(s, feature, p);
      if (!reason) continue;
      const site = { source: feature.source_key, at: p.map(round3), s_m: round3(s) };
      const piece = authoredSeat(feature, p, s, off);
      if (piece) report.authored.push({ ...site, piece });
      else report.rejected.push({ ...site, reason });
    }
    report.sites.sort((a, b) => a.s_m - b.s_m);
  }
  return { solids, reports };
}
