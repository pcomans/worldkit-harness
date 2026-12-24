// The one order the place's runs are drawn and fitted in, and which ways
// share ground (docs/GRADING.md, Ways that share ground). Runs are ordered
// by class, then, within a class, a run passing through a node where
// another ends before it, then by key; a run's hosts are the runs before
// it whose ways share ground with its ways.

import { classRank } from "./pavement-ways.mjs";
import { BoxIndex, boxOf, covered, distance, outline, polygonsMeet } from "./way-geometry.mjs";
import { cleanLine, joinRuns, runPieces } from "./way-ribbon.mjs";
import { cutRuns } from "./way-spans.mjs";
import { compareSourceKeys } from "./util.mjs";

// The fit's plan depends on horizontal geometry and grid spacing alone.
// Build it in the same order whether inspecting a proposed edit or fitting.
// mapped: the ways as given, in key order. ways: the stretches of them the
// runs are made of (way-spans.mjs), then the joints' contexts. joints: each
// joint's run -> its context's stations (runPieces). beside: each run's
// joints, which it runs over.
export function planWays(input, gridM, base) {
  const mapped = [...input].sort((a, b) => compareSourceKeys(a.source_key, b.source_key));
  const cut = cutRuns(mapped, joinRuns(mapped), base);
  const { ways } = cut;
  const { joined, ordered } = placeRuns(ways.slice(0, cut.own), cut);
  const lines = [...joined.lines, ...ways.slice(cut.own).map((way) => cleanLine(way.line))];
  const parts = joined.runs.map((run) => runPieces(run, ways, lines, gridM));
  const runOf = Int32Array.from(ways, (_, i) => ordered.runOf[i] ?? -1);
  const joints = new Map();
  const beside = joined.runs.map(() => new Set());
  for (const { way, context, over } of cut.joints) {
    joints.set(runOf[way], runPieces({ parts: context, cyclic: false }, ways, lines, gridM));
    for (const part of context) runOf[part.way] = runOf[way];
    for (const span of over) beside[runOf[span]].add(runOf[way]);
  }
  const relations = sharedGround(ways, lines, parts.map((part) => part.pieces), { ...ordered, runOf }, cut.joints.map((joint) => ({ ...joint, pieces: joints.get(runOf[joint.way]).pieces })), cut.own);
  const hostRuns = joined.runs.map(() => new Set());
  for (const { host, lower } of relations) hostRuns[runOf[lower]].add(runOf[host]);
  // A way that yields to a road yields to its ground across a seam too: the
  // joints a span runs over and the spans over a joint, where the drawn
  // strips meet (two carriageways side by side, whose centre lines meet no
  // cell of each other's joint). Not the two spans over one joint: they
  // share its ground and none of each other's.
  const next = beside.map((set) => new Set(set));
  beside.forEach((set, r) => set.forEach((joint) => next[joint].add(r)));
  const meet = stripsMeet(parts);
  for (const { host, lower } of relations) {
    const [h, l] = [runOf[host], runOf[lower]];
    for (const a of [h, ...next[h]]) for (const b of [l, ...next[l]]) {
      if (a === b || next[a].has(b) || !next[a].isDisjointFrom(next[b]) || hostRuns[a].has(b) || hostRuns[b].has(a) || !meet(a, b)) continue;
      const [first, last] = ordered.pos[a] < ordered.pos[b] ? [a, b] : [b, a];
      hostRuns[last].add(first);
    }
  }
  const drawn = drawnOrder(joined.runs.map(({ parts: [{ way }] }) => classRank(ways[way])), hostRuns, joined.runs.map((run) => Math.min(...run.parts.map(({ way }) => way))));
  // A run's name, whatever else is in the place: where on the map each of
  // its ways' stretches starts, and how far it runs. (A road that laps itself
  // has a stretch twice: the later is numbered.)
  const seen = new Map();
  const names = joined.runs.map(({ parts: stretches }) => {
    const name = stretches.map(({ way }) => {
      const { source_key, line } = ways[way];
      return `${source_key}@${line[0].map((v) => v.toFixed(3)).join()}+${line.slice(1).reduce((sum, p, i) => sum + distance(line[i], p), 0).toFixed(3)}`;
    }).join(" ");
    seen.set(name, (seen.get(name) ?? 0) + 1);
    return seen.get(name) > 1 ? `${name}#${seen.get(name)}` : name;
  });
  return { mapped, ways, names, own: cut.own, joined, ordered: { ...ordered, ...drawn }, parts, relations, hostRuns, joints, beside };
}

/** What run r is fitted from in the plan, as plain data: its name, the
 * stretches of the ways its stations lie on, and its stations and gaps (and
 * a joint's context's). Nothing in it says how far along the road, or where
 * among the place's ways, the run lies. Returns { drawing, used (those
 * stretches' indices in plan.ways), strips (the station lists) }. */
export function drawingOf({ ways, joined, parts, joints, names }, r) {
  const drawn = [parts[r], ...(joints.has(r) ? [joints.get(r)] : [])];
  const used = [...new Set([...joined.runs[r].parts.map(({ way }) => way), ...drawn.flatMap(({ pieces }) => pieces.flatMap(({ stations }) => stations.map(({ way }) => way)))])];
  const place = new Map(used.map((way, k) => [way, k]));
  return {
    used,
    strips: drawn.flatMap(({ pieces }) => pieces),
    drawing: {
      name: names[r],
      ways: used.map((way) => { const { source_key, line, width_m, road_class } = ways[way]; return { source_key, line, width_m, road_class }; }),
      drawn: drawn.map(({ pieces, gaps }) => ({
        pieces: pieces.map(({ cyclic, stations }) => ({ cyclic, stations: stations.map(({ way, ...station }) => ({ ...station, way: place.get(way) })) })),
        gaps: gaps.map(({ spans, ...gap }) => ({ ...gap, spans: spans.map(({ way, ...span }) => ({ ...span, way: place.get(way) })) })),
      })),
    },
  };
}

// The order the runs are put on the ground in: class, then how many hosts
// deep, then key. orderRuns decides who hosts whom; its own order lets a
// run's place hang on runs it has nothing to do with, and where two such
// runs overlap the first drawn is read. Here a run's place against another
// changes only when its hosts, or theirs, do.
function drawnOrder(rank, hostRuns, key) {
  const depths = new Int32Array(rank.length).fill(-1);
  const depth = (r) => {
    if (depths[r] < 0) depths[r] = Math.max(-1, ...[...hostRuns[r]].map(depth)) + 1;
    return depths[r];
  };
  const order = [...rank.keys()].sort((a, b) => rank[a] - rank[b] || depth(a) - depth(b) || key[a] - key[b]);
  const pos = new Int32Array(rank.length);
  order.forEach((r, k) => (pos[r] = k));
  return { order, pos };
}

// Whether the drawn strips of two runs meet (`parts`, each run's stations).
function stripsMeet(parts) {
  const strips = new Map();
  const stripOf = (r) => {
    if (!strips.has(r)) {
      const index = new BoxIndex();
      const cells = parts[r].pieces.flatMap(({ stations, cyclic }) => stations.slice(cyclic ? 0 : 1).map((b, j) => {
        const a = stations.at(cyclic ? j - 1 : j);
        return outline([a.L, a.R, b.L, b.R]).points;
      }));
      for (const poly of cells) index.add(boxOf(poly), poly);
      strips.set(r, { index, cells });
    }
    return strips.get(r);
  };
  return (a, b) => {
    const [few, many] = [stripOf(a), stripOf(b)].sort((p, q) => p.cells.length - q.cells.length);
    return few.cells.some((poly) => many.index.near(boxOf(poly)).some((other) => polygonsMeet(poly, other)));
  };
}

// The least of the numbers put in, first.
class Heap {
  #items = [];
  get size() { return this.#items.length; }
  push(v) {
    const h = this.#items;
    let k = h.push(v) - 1;
    for (; k > 0 && h[(k - 1) >> 1] > v; k = (k - 1) >> 1) h[k] = h[(k - 1) >> 1];
    h[k] = v;
  }
  pop() {
    const h = this.#items;
    const [top, v] = [h[0], h.pop()];
    if (!h.length) return top;
    let k = 0;
    for (let c; (c = 2 * k + 1) < h.length; k = c) {
      if (c + 1 < h.length && h[c + 1] < h[c]) c += 1;
      if (h[c] >= v) break;
      h[k] = h[c];
    }
    h[k] = v;
    return top;
  }
}

// The order runs are drawn and fitted in: class; within a class, the joints
// (`joints`: [{ way }], way-spans.mjs) before the spans; then a run
// passing through a node where another ends comes before it (Kahn's order,
// a cycle broken by key); then key (a run's lowest way). Returns { order,
// pos (each run's place), through (pairs "a b": run a passes through a
// node where run b ends), runOf (each way's run) }.
function orderRuns(ways, { runs, lines, through }, joints) {
  const runOf = new Int32Array(ways.length).fill(-1);
  runs.forEach((run, r) => run.parts.forEach(({ way }) => (runOf[way] = r)));
  const joint = new Set(joints.map(({ way }) => way));
  const rank = runs.map(({ parts: [{ way }] }) => 2 * classRank(ways[way]) + (joint.has(way) ? 0 : 1));
  const key = runs.map((run) => Math.min(...run.parts.map((part) => part.way)));
  const after = runs.map(() => new Set());
  runs.forEach((run, r) => {
    if (run.cyclic) return;
    const [first, last] = [run.parts[0], run.parts.at(-1)];
    for (const p of [first.reversed ? lines[first.way].at(-1) : lines[first.way][0], last.reversed ? lines[last.way][0] : lines[last.way].at(-1)]) {
      for (const way of through.get(`${p[0]},${p[1]}`) ?? []) if (runOf[way] !== r && rank[runOf[way]] === rank[r]) after[runOf[way]].add(r);
    }
  });
  const waiting = runs.map(() => 0);
  for (const list of after) for (const r of list) waiting[r] += 1;
  // Of the highest class with runs left, the lowest key none is to come
  // before; on a cycle the lowest key.
  const left = [...runs.keys()].sort((a, b) => rank[a] - rank[b] || key[a] - key[b]);
  const place = new Int32Array(runs.length);
  left.forEach((r, k) => (place[r] = k));
  const order = [];
  const placed = new Uint8Array(runs.length);
  const ready = new Heap();
  for (let k = 0, first = 0; first < left.length;) {
    if (placed[left[first]]) { first += 1; continue; }
    for (; k < left.length && rank[left[k]] === rank[left[first]]; k += 1) if (waiting[left[k]] === 0) ready.push(k);
    let next = first;
    while (ready.size) {
      const lowest = ready.pop();
      if (placed[left[lowest]]) continue;
      next = lowest;
      break;
    }
    placed[left[next]] = 1;
    order.push(left[next]);
    for (const r of after[left[next]]) if ((waiting[r] -= 1) === 0) ready.push(place[r]);
  }
  const pos = new Int32Array(runs.length);
  order.forEach((r, k) => (pos[r] = k));
  return { order, pos, through: new Set(after.flatMap((list, s) => [...list].map((r) => `${s} ${r}`))), runOf };
}

// The place's runs (joinRuns) in their order (orderRuns). Where runs of a
// class form a cycle (each passing through a node where the next ends), the
// order puts one run after another that it passes through; that run is cut
// at a joint of two of its ways between the node it passes through and the
// end that put it later, so that each part keeps its place, and the runs
// are ordered again (`apart` maps each cut end to the other). A run with no
// such joint keeps the order by key.
export function placeRuns(ways, { inserted, joints } = { inserted: new Set(), joints: [] }) {
  const apart = new Map();
  for (;;) {
    const joined = joinRuns(ways, apart, inserted);
    const ordered = orderRuns(ways, joined, joints);
    const cut = cutFor(joined, ordered);
    if (!cut) return { joined, ordered };
    apart.set(cut[0], cut[1]).set(cut[1], cut[0]);
  }
}

// A joint to cut a run at, as its two ways' ends, or null.
function cutFor({ runs, lines, through }, { pos, runOf }) {
  const key = (p) => `${p[0]},${p[1]}`;
  const endsAt = new Map();
  runs.forEach((run, r) => {
    if (run.cyclic) return;
    const [first, last] = [run.parts[0], run.parts.at(-1)];
    for (const p of [first.reversed ? lines[first.way].at(-1) : lines[first.way][0], last.reversed ? lines[last.way][0] : lines[last.way].at(-1)]) {
      if (!endsAt.has(key(p))) endsAt.set(key(p), []);
      endsAt.get(key(p)).push(r);
    }
  });
  for (const [s, run] of runs.entries()) {
    if (run.cyclic) continue;
    // The run's nodes in order, each joint with the index of the way
    // before it.
    const nodes = [];
    run.parts.forEach(({ way, reversed }, i) => {
      const line = reversed ? [...lines[way]].reverse() : lines[way];
      line.forEach((p, k) => {
        if (k > 0 || i === 0) nodes.push({ key: key(p), joint: k === line.length - 1 && i < run.parts.length - 1 ? i : -1 });
      });
    });
    // A run drawn before s that ends at a node s passes through, where s
    // ends at a node that run passes through: s is cut at the joint nearest
    // that node strictly between it and that end.
    for (let x = 1; x < nodes.length - 1; x += 1) {
      for (const r of endsAt.get(nodes[x].key) ?? []) {
        if (r === s || pos[r] > pos[s]) continue;
        for (const y of [0, nodes.length - 1]) {
          if (![...(through.get(nodes[y].key) ?? [])].some((w) => runOf[w] === r)) continue;
          const between = y === 0 ? nodes.slice(1, x).reverse() : nodes.slice(x + 1, -1);
          const joint = between.find((node) => node.joint >= 0);
          if (!joint) continue;
          const [a, b] = [run.parts[joint.joint], run.parts[joint.joint + 1]];
          return [`${a.way},${a.reversed ? 0 : 1}`, `${b.way},${b.reversed ? 1 : 0}`];
        }
      }
    }
  }
  return null;
}

// The pairs of ways that share ground: where a way's centre line meets a
// cell of another run (`parts`, each run's stations before any clipping),
// an end of it within ON_EDGE_M of the cell counting (two ways of
// different classes starting at one node: the node lies on the edge of
// each one's first cell, and an exact test of a point on an edge goes
// either way by rounding).
// Returns [{ host, lower, kind, at }], the host in the earlier run, in
// order.
//
// The ways from `own` on are the contexts of `joints` (planWays), each of
// its joint's run. A context meets the higher classes' runs alone, which are
// the joint's hosts too: its own class and those under it are fitted after
// it. The two spans over a joint (`over`) share the joint's ground there,
// and none of each other's.
export function sharedGround(ways, lines, parts, { pos, through, runOf }, joints = [], own = lines.length) {
  const index = new BoxIndex();
  for (const list of [...parts, ...joints.map((joint) => joint.pieces)]) for (const { stations, cyclic } of list) {
    for (let j = 0; j < (cyclic ? stations.length : stations.length - 1); j += 1) {
      const [a, b] = [stations[j], stations[(j + 1) % stations.length]];
      const poly = outline([a.L, a.R, b.L, b.R]).points;
      index.add(boxOf(poly), { way: a.way, poly });
    }
  }
  const pair = (a, b) => Math.min(a, b) * 2 ** 26 + Math.max(a, b);
  const over = new Map();
  for (const { over: [a, b], middle, half } of joints) {
    if (!over.has(pair(a, b))) over.set(pair(a, b), []);
    over.get(pair(a, b)).push({ middle, half });
  }
  // Two spans over one joint, there.
  const shares = (key, { poly }) => {
    if (!over.has(key)) return false;
    const box = boxOf(poly);
    const at = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
    return over.get(key).some(({ middle, half }) => distance(at, middle) <= half + 2);
  };
  const found = new Map();
  lines.forEach((line, way) => {
    for (let i = 0; i + 1 < line.length; i += 1) {
      const segment = [line[i], line[i + 1]];
      for (const cell of index.near(boxOf(segment))) {
        const key = pair(way, cell.way);
        if (runOf[cell.way] === runOf[way] || found.has(key) || !(polygonsMeet(segment, cell.poly) || covered(segment[0], cell.poly) || covered(segment[1], cell.poly))) continue;
        const [a, b] = [Math.min(way, cell.way), Math.max(way, cell.way)];
        if (b >= own && (a >= own || !(classRank(ways[a]) < classRank(ways[b])))) continue;
        if (shares(key, cell)) continue;
        const [host, lower] = pos[runOf[a]] < pos[runOf[b]] ? [a, b] : [b, a];
        const kind = classRank(ways[host]) !== classRank(ways[lower]) ? "class" : through.has(`${runOf[host]} ${runOf[lower]}`) ? "through" : "key";
        found.set(key, { host, lower, kind, at: line[i] });
      }
    }
  });
  return [...found.entries()].sort((x, y) => x[0] - y[0]).map(([, relation]) => relation);
}
