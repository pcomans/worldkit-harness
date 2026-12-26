// Can the player's car reach every road (docs/DRIVE-CHECK.md, Every road)?
//
// A flood over the places a car can be: along every road, across its width, at
// every height there is something to stand on. It begins where the car starts
// and spreads to the next place along the road, or onto a road that meets it,
// wherever nothing the car collides with is in the way. What stands on part
// of a road is flowed round, and only what leaves no way past stops it. What
// is still dry is then flooded from its own places, so every road is looked
// at and what is cut off is named.

/**
 * The car: its width, and the room it needs over the road: nothing at all from
 * from_m to to_m, and no upright face higher than face_m. One lower than that
 * but higher than edge_m it bumps over: the road is open, and has a fault.
 */
export const CAR = Object.freeze({ width_m: 1.8, edge_m: 0.04, face_m: 0.15, from_m: 0.35, to_m: 1.4 });
/** A face this near upright (its normal's rise) is run into, not driven up. */
const UPRIGHT = 0.5;
/** Along and across a road, a place every so far. */
export const AHEAD_M = 0.5;
export const ASIDE_M = 0.5;
/** From one place to the next the road may rise or fall this much: a curb on a steep street, no more. */
export const CLIMB_M = 0.3;
/** The car stands as the road does: its slopes are read this far to each side, up to this steep. */
const LEAN_M = 0.9;
const LEAN_MAX = 0.6;
/** A road leaning more than this to one side is a fault of its own. */
export const TILT_MAX = 0.15;
/** Roads that share a point are driven from one to the other within this distance of it. */
const JUNCTION_M = 12;
/** A road that ends within this distance of what stops it ends there: a driveway at its garage. */
const DEAD_END_M = 10;
const CELL = 4;

/**
 * What the car collides with, by plan cell. faces: triangles of points [east,
 * north, height]. solids, as the player's: { rings: [convex outline], base_m, top_m }.
 */
export function obstacleIndex({ faces, solids }) {
  const cells = new Map();
  const put = (kind, k, points) => {
    const [e, n] = [0, 1].map((a) => points.map((p) => p[a]));
    for (let i = Math.floor(Math.min(...e) / CELL); i <= Math.floor(Math.max(...e) / CELL); i += 1) {
      for (let j = Math.floor(Math.min(...n) / CELL); j <= Math.floor(Math.max(...n) / CELL); j += 1) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, { faces: [], solids: [] });
        cells.get(key)[kind].push(k);
      }
    }
  };
  faces.forEach((f, k) => put("faces", k, f));
  solids.forEach((s, k) => put("solids", k, s.rings[0]));
  const steep = faces.map(upright);
  const seen = new Uint32Array(faces.length); // the look a face was last met in: once each
  let look = 0;

  const floors = (p) => {
    const out = [];
    for (const k of cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`)?.faces ?? []) {
      const [a, b, c] = faces[k];
      const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1])) / d;
      const v = ((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) / d;
      // The tiles hold millimetres: a seam is not a hole.
      const e = 0.005 / Math.sqrt(Math.abs(d) / 2);
      if (u >= -e && v >= -e && u + v <= 1 + e) out.push(a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
    }
    return out;
  };
  /** How the road at p, height z, rises along dir and to the left of it: null where it ends within LEAN_M. */
  const lean = (p, dir, z) => [dir, [-dir[1], dir[0]]].map((to) => {
    const [fore, back] = [1, -1].map((s) => nearest(floors([p[0] + s * LEAN_M * to[0], p[1] + s * LEAN_M * to[1]]), z, LEAN_M * LEAN_MAX));
    if (fore === null || back === null) return null;
    // The gentler side: a step on the other is no slope.
    const [up, down] = [fore - z, z - back];
    return (Math.abs(up) < Math.abs(down) ? up : down) / LEAN_M;
  });
  /**
   * What is in the way of the car at p, on a road at height z, heading along
   * dir, from the place before to the place after: "wall", "edge" or null; "gap"
   * where the ground is not as wide as the car.
   */
  const hit = (p, dir, z) => {
    const [ahead, aside] = lean(p, dir, z);
    if (aside === null) return "gap";
    const half = [AHEAD_M, CAR.width_m / 2];
    // As the car sees it: ahead, to the left, over the road's own slope.
    const own = (q, h) => {
      const x = (q[0] - p[0]) * dir[0] + (q[1] - p[1]) * dir[1];
      const y = (q[1] - p[1]) * dir[0] - (q[0] - p[0]) * dir[1];
      return [x, y, h - z - (ahead ?? 0) * x - aside * y];
    };
    const within = (t, lo, hi) => triangleInBox(t.map((q) => [q[0], q[1], q[2] - (lo + hi) / 2]), [...half, (hi - lo) / 2]);
    const reach = Math.hypot(...half);
    let edge = false;
    look += 1;
    for (let i = Math.floor((p[0] - reach) / CELL); i <= Math.floor((p[0] + reach) / CELL); i += 1) {
      for (let j = Math.floor((p[1] - reach) / CELL); j <= Math.floor((p[1] + reach) / CELL); j += 1) {
        const cell = cells.get(`${i},${j}`);
        if (!cell) continue;
        for (const k of cell.solids) {
          const s = solids[k];
          if (s.top_m > z + CAR.face_m && s.base_m < z + CAR.to_m && outlineInBox(s.rings[0].map((q) => own(q, 0)), half)) return "wall";
        }
        for (const k of cell.faces) {
          if (seen[k] === look) continue;
          seen[k] = look;
          const t = faces[k].map((q) => own(q, q[2]));
          if (within(t, CAR.from_m, CAR.to_m)) return "wall";
          if (!steep[k]) continue;
          if (within(t, CAR.face_m, CAR.from_m)) return "wall";
          edge ||= within(t, CAR.edge_m, CAR.face_m);
        }
      }
    }
    return edge ? "edge" : null;
  };
  return { floors, lean, hit };
}

const nearest = (heights, z, within) => heights.reduce((best, h) => (Math.abs(h - z) <= within && (best === null || Math.abs(h - z) < Math.abs(best - z)) ? h : best), null);

function upright([a, b, c]) {
  const [u, v] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k])];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return Math.abs(n[2]) < UPRIGHT * Math.hypot(...n);
}
const apart = (values, r) => Math.min(...values) > r || Math.max(...values) < -r;
// Separating axes: a triangle, a convex outline in plan, against the box round the origin.
function triangleInBox(t, half) {
  for (let a = 2; a >= 0; a -= 1) if (apart([t[0][a], t[1][a], t[2][a]], half[a])) return false;
  const edges = [0, 1, 2].map((k) => t[(k + 1) % 3].map((v, a) => v - t[k][a]));
  const [e, f] = edges;
  const axes = [[e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]];
  for (const g of edges) axes.push([0, -g[2], g[1]], [g[2], 0, -g[0]], [-g[1], g[0], 0]);
  return axes.every((n) => !apart(t.map((q) => q[0] * n[0] + q[1] * n[1] + q[2] * n[2]), half[0] * Math.abs(n[0]) + half[1] * Math.abs(n[1]) + half[2] * Math.abs(n[2])));
}
function outlineInBox(ring, half) {
  for (let a = 0; a < 2; a += 1) if (apart(ring.map((q) => q[a]), half[a])) return false;
  return ring.every((q, k) => {
    const r = ring[(k + 1) % ring.length];
    const n = [r[1] - q[1], q[0] - r[0]];
    return !apart(ring.map((v) => v[0] * n[0] + v[1] * n[1]), half[0] * Math.abs(n[0]) + half[1] * Math.abs(n[1]));
  });
}

const nodeKey = (p) => `${p[0]},${p[1]}`;

/** The roads cut at every point they share: [{ key, line, width_m, from, to }]. roads: [{ key, line, width_m }]. */
export function stretches(roads) {
  const uses = new Map();
  for (const { line } of roads) line.forEach((p, k) => uses.set(nodeKey(p), (uses.get(nodeKey(p)) ?? 0) + (k === 0 || k === line.length - 1 ? 2 : 1)));
  const out = [];
  for (const { key, line, width_m } of roads) {
    let first = 0;
    for (let k = 1; k < line.length; k += 1) {
      if (k < line.length - 1 && uses.get(nodeKey(line[k])) < 2) continue;
      out.push({ key, width_m, line: line.slice(first, k + 1), from: nodeKey(line[first]), to: nodeKey(line[k]) });
      first = k;
    }
  }
  return out;
}

// The rows along a line, both ends included, turning with it at each bend: no
// place is further than AHEAD_M from the next, out to the side of the road.
function rowsOf(line, width_m) {
  const out = [];
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l === 0) continue;
    const dir = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const last = out.at(-1);
    if (last) {
      const turn = Math.atan2(last.dir[0] * dir[1] - last.dir[1] * dir[0], last.dir[0] * dir[0] + last.dir[1] * dir[1]);
      const from = Math.atan2(last.dir[1], last.dir[0]);
      const n = Math.ceil((Math.abs(turn) * width_m) / 2 / AHEAD_M);
      for (let i = 1; i <= n; i += 1) out.push({ p: last.p, dir: [Math.cos(from + (turn * i) / n), Math.sin(from + (turn * i) / n)], long: 0 });
    }
    const n = Math.ceil(l / AHEAD_M);
    for (let i = out.length ? 1 : 0; i <= n; i += 1) out.push({ p: [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n], dir, long: l / n });
  }
  return out;
}

/**
 * Floods every road. roads: [{ key, line, width_m }]; start: { p, z } in plan,
 * null where the car starts outside what was built, and every road is an island;
 * inPlace(p): is p in what was built. Returns
 * - stops: [{ key, why: "wall" | "step" | "gap", at, z, dry_m }]: no way on along the road, for dry_m;
 * - ends: the same, where the road was about to end anyway;
 * - edges: [{ key, at, z }]: the only way on goes over an upright edge;
 * - tilts: [{ key, at, z, slope }]: the worst place of each road that leans too far to one side;
 * - islands: [{ ways, length_m, at, open }]: roads not reached from the start, the
 *   longest first; open where they leave what was built, and may be reached from there;
 * - reached_m, driven_m, roads_m: from the start, from anywhere, and all there is.
 */
export function floodRoads({ roads, index, start, inPlace = () => true }) {
  const cut = stretches(roads);
  const ways = new Map();
  for (const s of cut) for (const n of [s.from, s.to]) ways.set(n, (ways.get(n) ?? 0) + 1);
  // The car at p, heading along dir, stands with its whole width in what was built.
  const inside = (p, dir) => [-LEAN_M, 0, LEAN_M].every((m) => inPlace([p[0] - dir[1] * m, p[1] + dir[0] * m]));
  const all = cut.map((s) => {
    const rows = rowsOf(s.line, s.width_m).map((r) => ({ ...r, built: inside(r.p, r.dir), wet: new Set() }));
    const side = Math.max(0, Math.floor((s.width_m - CAR.width_m) / 2 / ASIDE_M));
    let far = 0;
    for (const r of rows) r.far = far += r.long;
    return { ...s, rows, side, long: far, places: new Map() };
  }).filter((s) => s.rows.some((r) => r.built));
  const meets = new Map();
  for (const s of all) for (const n of new Set([s.from, s.to])) meets.set(n, [...(meets.get(n) ?? []), s]);

  // The places across row k, i steps to the left, one for each height: made when
  // first looked at. None where the car would stand partly outside what was built.
  const placesAt = (s, k, i) => {
    const row = s.rows[k];
    if (!row?.built || Math.abs(i) > s.side) return [];
    const id = k * (2 * s.side + 1) + i + s.side;
    if (!s.places.has(id)) {
      const q = [row.p[0] - row.dir[1] * i * ASIDE_M, row.p[1] + row.dir[0] * i * ASIDE_M];
      s.places.set(id, !inside(q, row.dir) ? [] : [...new Set(index.floors(q))].map((z) => ({ s, k, i, q, z, way: undefined, group: null })));
    }
    return s.places.get(id);
  };
  const barred = (a) => ["wall", "gap"].includes(wayAt(a));
  const across = (s, k) => Array.from({ length: 2 * s.side + 1 }, (_, n) => placesAt(s, k, n - s.side)).flat();
  const wayAt = (a) => (a.way === undefined ? (a.way = index.hit(a.q, a.s.rows[a.k].dir, a.z)) : a.way);

  // Near a point roads share, what lies on each of them by the metre.
  const shared = new Map();
  const cell = (q) => `${Math.round(q[0])},${Math.round(q[1])}`;
  const atJunction = (node) => {
    if (!shared.has(node)) {
      const by = new Map();
      const c = node.split(",").map(Number);
      for (const s of meets.get(node)) {
        s.rows.forEach((r, k) => {
          if (Math.hypot(r.p[0] - c[0], r.p[1] - c[1]) > JUNCTION_M) return;
          for (const a of across(s, k)) by.set(cell(a.q), [...(by.get(cell(a.q)) ?? []), a]);
        });
      }
      shared.set(node, { c, by });
    }
    return shared.get(node);
  };
  function* along(a) {
    for (const k of [a.k - 1, a.k + 1]) for (const i of [a.i, a.i - 1, a.i + 1]) for (const b of placesAt(a.s, k, i)) if (Math.abs(b.z - a.z) <= CLIMB_M) yield b;
  }
  function* onto(a, node) {
    const loop = a.s.from === a.s.to;
    if (meets.get(node).length < 2 && !loop) return;
    const { c, by } = atJunction(node);
    if (Math.hypot(a.q[0] - c[0], a.q[1] - c[1]) > JUNCTION_M + a.s.width_m) return;
    const [e, m] = a.q.map(Math.round);
    for (let x = e - 1; x <= e + 1; x += 1) for (let y = m - 1; y <= m + 1; y += 1) {
      for (const b of by.get(`${x},${y}`) ?? []) if ((b.s !== a.s || loop) && Math.hypot(b.q[0] - a.q[0], b.q[1] - a.q[1]) <= AHEAD_M && Math.abs(b.z - a.z) <= CLIMB_M) yield b;
    }
  }

  const flood = (seed) => {
    const group = { rows: new Set(), open: false };
    const queue = [seed];
    seed.group = group;
    while (queue.length) {
      const a = queue.pop();
      group.rows.add(a.s.rows[a.k]);
      a.s.rows[a.k].wet.add(group);
      if ([a.k - 1, a.k + 1].some((k) => a.s.rows[k] && !a.s.rows[k].built)) group.open = true;
      for (const to of [along(a), ...[...new Set([a.s.from, a.s.to])].map((n) => onto(a, n))]) {
        for (const b of to) {
          if (b.group || barred(b)) continue;
          b.group = group;
          queue.push(b);
        }
      }
    }
    return group;
  };

  // The car's own roads, from the place nearest its start.
  let own = null;
  if (start) for (const s of all) s.rows.forEach((r, k) => {
    const away = Math.hypot(r.p[0] - start.p[0], r.p[1] - start.p[1]);
    if (away > JUNCTION_M + s.width_m) return;
    for (const a of across(s, k)) {
      const d = Math.hypot(a.q[0] - start.p[0], a.q[1] - start.p[1], a.z - start.z);
      if ((!own || d < own.d) && !wayAt(a)) own = { a, d };
    }
  });
  if (start && !own) throw new Error("floodRoads: no road the car can stand on near its start");
  const home = own && flood(own.a);
  const groups = [];
  // Then every road still dry, at the height it has beside the dry part, and
  // where it has none from the highest at its middle: what bars a deck is not got
  // round on the ground below it, nor a road under a deck over the deck.
  for (const s of all) {
    const first = Math.max(0, s.rows.findIndex((r) => r.wet.size));
    for (const step of [1, -1]) {
      let own = null;
      for (let k = first; s.rows[k]; k += step) {
        const middle = placesAt(s, k, 0);
        const here = middle.length ? middle : across(s, k);
        own = here.find((a) => a.group && (own === null || Math.abs(a.z - own) <= 1))?.z ?? (own === null ? (here.length ? Math.max(...here.map((a) => a.z)) : null) : nearest(here.map((a) => a.z), own, 1) ?? own);
        if (!s.rows[k].built || s.rows[k].wet.size || !here.length) continue;
        const z = here.some((a) => Math.abs(a.z - own) <= 1) ? own : Math.max(...here.map((a) => a.z));
        const seed = across(s, k).find((a) => !a.group && Math.abs(a.z - z) <= 1 && !barred(a));
        if (seed) groups.push(flood(seed));
      }
    }
  }

  const long = (rows) => rows.reduce((sum, r) => sum + r.long, 0);
  const wet = (s, k) => across(s, k).filter((a) => a.group);

  // What hangs together along a road by itself: { rows it has a place in }.
  const partsOf = (s, may) => {
    const of = new Map();
    s.rows.forEach((_, k) => {
      for (const a of wet(s, k)) {
        if (of.has(a) || !may(a)) continue;
        const part = { rows: new Set() };
        const queue = [a];
        of.set(a, part);
        while (queue.length) {
          const b = queue.pop();
          part.rows.add(b.k);
          for (const c of along(b)) {
            if (!c.group || of.has(c) || !may(c)) continue;
            of.set(c, part);
            queue.push(c);
          }
        }
      }
    });
    return of;
  };

  // Where the car does not get on, over the places it may use: [{ s, at, z, why,
  // dry_m, end }]. Round a point roads share, it must get from each road to every
  // other; from there on, along each road. end: the road was about to end anyway.
  const faultsOver = (may) => {
    const out = [];
    const arms = new Map([...meets.keys()].map((n) => [n, []]));
    const judged = all.map((s) => {
      const of = partsOf(s, may);
      const last = s.rows.length - 1;
      const here = (k) => new Set(wet(s, k).map((a) => of.get(a)).filter(Boolean));
      // How far from each end the junction there is judged: the last row the car
      // can stand on within the widest road's width. cut: what was built ends before it.
      const [low, high] = [s.from, s.to].map((node, n) => {
        const row = (j) => (n ? last - j : j);
        const other = n ? s.from : s.to;
        const arm = { s, of, node, at: null, cut: false, on: new Set() };
        if (ways.get(node) < 2) return arm;
        const reach = Math.min(JUNCTION_M, Math.max(...meets.get(node).map((b) => b.width_m)), ways.get(other) < 2 ? s.long : s.long / 2);
        for (let j = 0; j <= last && (n ? s.long - s.rows[row(j)].far : s.rows[row(j)].far) <= reach + 1e-6; j += 1) {
          if (!s.rows[row(j)].built) {
            arm.cut = j > 0;
            break;
          }
          if (here(row(j)).size) arm.at = row(j);
        }
        return arm;
      });
      const [lo, hi] = [low.at ?? 0, high.at ?? last];
      // The parts of the road that lead furthest from an end's row.
      for (const [arm, step] of [[low, 1], [high, -1]]) {
        if (arm.at === null) continue;
        arm.on = here(arm.at);
        for (let k = arm.at + step; k >= lo && k <= hi; k += step) {
          const still = here(k).intersection(arm.on);
          if (!still.size) break;
          arm.on = still;
        }
        arm.places = wet(s, arm.at).filter((a) => arm.on.has(of.get(a)));
        arms.get(arm.node).push(arm);
      }
      // Along it: each place the way breaks off.
      let on = null;
      let whole = true;
      for (let k = lo; k <= hi; k += 1) {
        if (!s.rows[k].built) {
          [on, whole] = [null, false];
          continue;
        }
        const parts = here(k);
        const still = on?.intersection(parts);
        if (still?.size) on = still;
        else if (parts.size) {
          if (on) out.push(breakAt(s, k, 0));
          [on, whole] = [parts, whole && !on];
        } else {
          const first = k;
          while (k < hi && s.rows[k + 1].built && !here(k + 1).size) k += 1;
          out.push(breakAt(s, first, k + 1 - first));
          [on, whole] = [null, false];
        }
      }
      return { s, low, high, whole };
    });

    const areas = new Map();
    for (const [node, list] of arms) {
      if (list.length < 2) continue;
      // What the car comes to from each road's places, no further out than the junction.
      const { c } = atJunction(node);
      const area = new Map();
      list.flatMap((arm) => arm.places).forEach((seed, n) => {
        if (area.has(seed)) return;
        const queue = [seed];
        area.set(seed, n);
        while (queue.length) {
          const a = queue.pop();
          for (const b of [...along(a), ...onto(a, node)]) {
            if (area.has(b) || !b.group || !may(b) || Math.hypot(b.q[0] - c[0], b.q[1] - c[1]) > JUNCTION_M + b.s.width_m) continue;
            area.set(b, n);
            queue.push(b);
          }
        }
      });
      areas.set(node, area);
      for (const arm of list) {
        const others = new Set(list.filter((b) => b !== arm).flatMap((b) => b.places.map((a) => area.get(a))));
        arm.met = new Set(arm.places.filter((a) => others.has(area.get(a))).map((a) => arm.of.get(a)));
      }
    }
    // A road between two junctions leads from one to the other over the parts come
    // to from both; with none, what divides it is told of the road.
    for (const { s, low, high, whole } of judged) {
      if (!whole || !low.met?.size || !high.met?.size) continue;
      const both = low.met.intersection(high.met);
      if (!both.size) out.push(breakAt(s, Math.floor((low.at + high.at) / 2), 0));
      else for (const arm of [low, high]) arm.places = arm.places.filter((a) => both.has(arm.of.get(a)));
    }

    for (const [node, area] of areas) {
      const list = arms.get(node);
      const { c } = atJunction(node);
      // Two of these are one where a road joins them further out. One cut short by
      // the side of what was built joins nothing: it only has to be come to.
      const joined = new Map([...new Set(area.values())].map((n) => [n, n]));
      const areaOf = (a) => joined.get(area.get(a)) ?? null; // null: come to from no road
      const uncut = list.filter((arm) => !arm.cut);
      const going = uncut.length ? uncut : list;
      for (const { places, of } of going) for (const a of places) for (const b of places) {
        const [x, y] = [areaOf(a), areaOf(b)];
        if (x !== y && of.get(a) === of.get(b)) for (const [n, z] of joined) if (z === y) joined.set(n, x);
      }
      for (const arm of list) arm.areas = new Set(arm.places.map(areaOf));
      const most = (arms) => {
        const by = new Map();
        for (const arm of arms) for (const n of arm.areas) by.set(n, [...(by.get(n) ?? []), arm]);
        const homely = (some) => (some.some((arm) => arm.places.some((a) => a.group === home)) ? 1 : 0);
        return [...by].reduce((a, b) => (b[1].length - a[1].length || homely(b[1]) - homely(a[1])) > 0 ? b : a);
      };
      // The most roads the car gets between come first: they are the junction, and the rest is cut off from it.
      const off = [];
      let left = going;
      while (left.length) {
        const [n, some] = most(left);
        off.push({ n, arms: some });
        left = left.filter((arm) => !some.includes(arm));
      }
      for (const arm of list) if (!going.includes(arm) && !going.some((b) => !b.areas.isDisjointFrom(arm.areas))) off.push({ n: [...arm.areas][0], arms: [arm] });
      // So is the point itself, where no road comes to it.
      const point = [...new Set(list.flatMap(({ s }) => wet(s, s.from === node ? 0 : s.rows.length - 1)))].filter((a) => may(a) && Math.hypot(a.q[0] - c[0], a.q[1] - c[1]) <= CAR.width_m);
      if (point.length && point.every((a) => !off.some(({ n }) => n === areaOf(a)))) off.push({ n: areaOf(point[0]), arms: [] });
      for (const { n, arms: [arm, ...more] } of off.slice(1)) {
        const found = between(list, n, (s, k) => new Set(wet(s, k).filter(may).map(areaOf)));
        const near = arm ? [...area.keys()].filter((a) => a.s === arm.s && areaOf(a) === n).reduce((a, b) => (Math.hypot(b.q[0] - c[0], b.q[1] - c[1]) < Math.hypot(a.q[0] - c[0], a.q[1] - c[1]) ? b : a)) : point[0];
        const [other, rest] = !arm ? [node, Infinity] : arm.node === arm.s.from ? [arm.s.to, arm.s.long - arm.s.rows[near.k].far] : [arm.s.from, arm.s.rows[near.k].far];
        const end = !more.length && ways.get(other) < 2 && rest <= DEAD_END_M;
        if (found) {
          out.push({ ...breakAt(...found), end });
          continue;
        }
        // Beside the roads' lines: at a drop next to it, else at the wall closest to both sides.
        const all = [...atJunction(node).by.values()].flat();
        const away = (a, b) => Math.hypot(a.q[0] - b.q[0], a.q[1] - b.q[1]);
        const drops = all.some((a) => away(a, near) <= CAR.width_m && area.has(a) && areaOf(a) !== n && Math.abs(a.z - near.z) > CLIMB_M);
        const [mine, theirs] = [true, false].map((is) => [...area.keys()].filter((a) => (areaOf(a) === n) === is));
        const closest = (a, some) => some.reduce((d, b) => Math.min(d, away(a, b)), Infinity);
        const wall = drops ? null : all.filter((a) => wayAt(a) === "wall").map((a) => ({ a, d: closest(a, mine) + closest(a, theirs) })).reduce((a, b) => (a && a.d <= b.d ? a : b), null)?.a;
        out.push({ s: near.s, at: (wall ?? near).q, z: (wall ?? near).z, dry_m: 0, why: wall ? "wall" : "step", end });
      }
    }
    return out;
  };
  // Where on these roads, between their node and the rows they are judged from,
  // the car leaves or comes to area n: [road, first row, rows], or null.
  function between(list, n, areasAt) {
    for (const { s, node, at } of list) {
      const step = s.from === node ? 1 : -1;
      let [on, last] = [null, null];
      for (let k = step > 0 ? 0 : s.rows.length - 1; k !== at + step; k += step) {
        const here = areasAt(s, k);
        if (!here.size) continue;
        const still = on?.intersection(here);
        if (on && !still.size && on.has(n) !== here.has(n)) return [s, Math.min(k, last) + 1, Math.abs(k - last) - 1];
        [on, last] = [still?.size ? still : here, k];
      }
    }
    return null;
  }
  // A break along a road: its first row, and for how many rows there is no way on.
  function breakAt(s, first, n) {
    const { rows } = s;
    const here = across(s, first);
    const [before, after] = [first - 1, first + n].map((k) => (rows[k] ? wet(s, k) : []));
    const dry = n ? long(rows.slice(first, first + n)) : 0;
    const drops = dry <= 2 * AHEAD_M && before.length && after.length && !before.some((a) => after.some((b) => Math.abs(a.z - b.z) <= CLIMB_M));
    const left = [[s.from, rows.slice(0, first + n)], [s.to, rows.slice(first)]].filter(([node]) => ways.get(node) === 1).map(([, rest]) => long(rest));
    return {
      s, at: rows[first].p, z: before[0]?.z ?? after[0]?.z ?? here[0]?.z ?? null, dry_m: Math.round(dry * 10) / 10,
      why: drops ? "step" : here.some((a) => wayAt(a) === "wall") ? "wall" : here.some((a) => !barred(a)) ? "step" : "gap",
      end: n < rows.length && Math.min(...left) <= DEAD_END_M,
    };
  }

  const faults = faultsOver(() => true);
  const told = ({ s, at, z, why, dry_m }) => ({ key: s.key, why, at, z, dry_m });
  const [stops, ends] = [false, true].map((end) => faults.filter((f) => f.end === end).map(told));
  // Then without going over any edge: what is new is an edge the car must take.
  const edges = faultsOver((a) => !a.way).filter((f) => !faults.some((g) => Math.hypot(f.at[0] - g.at[0], f.at[1] - g.at[1]) <= JUNCTION_M)).map(({ s, at, z }) => {
    const near = s.rows.flatMap((_, k) => wet(s, k)).filter((a) => a.way === "edge").reduce((best, a) => {
      const d = Math.hypot(a.q[0] - at[0], a.q[1] - at[1]);
      return !best || d < best.d ? { a, d } : best;
    }, null);
    return { key: s.key, at: near?.a.q ?? at, z: near?.a.z ?? z };
  });

  const tilts = new Map();
  for (const s of all) s.rows.forEach((r, k) => {
    const a = placesAt(s, k, 0).find((b) => b.group);
    if (!a) return;
    const slope = Math.abs(index.lean(a.q, r.dir, a.z)[1]);
    if (slope > TILT_MAX && !(tilts.get(s.key)?.slope >= slope)) tilts.set(s.key, { key: s.key, at: a.q, z: a.z, slope });
  });
  const wayOf = new Map(all.flatMap((s) => s.rows.map((r) => [r, s.key])));
  const islands = groups.map((g) => {
    const rows = [...g.rows].filter((r) => !r.wet.has(home));
    return { ways: [...new Set(rows.map((r) => wayOf.get(r)))].sort(), length_m: Math.round(long(rows)), at: rows[0]?.p, open: g.open };
  }).filter((g) => g.length_m);
  const built = all.flatMap((s) => s.rows.filter((r) => r.built));
  return {
    stops, ends, edges, tilts: [...tilts.values()], islands: islands.sort((a, b) => b.length_m - a.length_m),
    reached_m: Math.round(long([...(home?.rows ?? [])])), driven_m: Math.round(long(built.filter((r) => r.wet.size))), roads_m: Math.round(long(built)),
  };
}
