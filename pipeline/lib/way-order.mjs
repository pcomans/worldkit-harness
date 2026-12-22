// The one order the place's runs are drawn and fitted in, and which ways
// share ground (docs/GRADING.md, Ways that share ground). Runs are ordered
// by class, then, within a class, a run passing through a node where
// another ends before it, then by key; a run's hosts are the runs before
// it whose ways share ground with its ways.

import { classRank } from "./pavement-ways.mjs";
import { BoxIndex, boxOf, covered, outline, polygonsMeet } from "./way-geometry.mjs";
import { joinRuns } from "./way-ribbon.mjs";

// The order runs are drawn and fitted in: class; within a class, a run
// passing through a node where another ends comes before it (Kahn's order,
// a cycle broken by key); then key (a run's lowest way). Returns { order,
// pos (each run's place), through (pairs "a b": run a passes through a
// node where run b ends), runOf (each way's run) }.
function orderRuns(ways, { runs, lines, through }) {
  const runOf = new Int32Array(ways.length).fill(-1);
  runs.forEach((run, r) => run.parts.forEach(({ way }) => (runOf[way] = r)));
  const rank = runs.map((run) => classRank(ways[run.parts[0].way]));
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
  const left = [...runs.keys()].sort((a, b) => rank[a] - rank[b] || key[a] - key[b]);
  const order = [];
  const placed = new Uint8Array(runs.length);
  while (order.length < runs.length) {
    const first = left.find((r) => !placed[r]);
    const next = left.find((r) => !placed[r] && rank[r] === rank[first] && waiting[r] === 0) ?? first;
    placed[next] = 1;
    order.push(next);
    for (const r of after[next]) waiting[r] -= 1;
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
export function placeRuns(ways) {
  const apart = new Map();
  for (;;) {
    const joined = joinRuns(ways, apart);
    const ordered = orderRuns(ways, joined);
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
export function sharedGround(ways, lines, parts, { pos, through, runOf }) {
  const index = new BoxIndex();
  parts.forEach((list, r) => {
    for (const { stations, cyclic } of list) {
      for (let j = 0; j < (cyclic ? stations.length : stations.length - 1); j += 1) {
        const [a, b] = [stations[j], stations[(j + 1) % stations.length]];
        const poly = outline([a.L, a.R, b.L, b.R]).points;
        index.add(boxOf(poly), { r, way: a.way, poly });
      }
    }
  });
  const found = new Map();
  lines.forEach((line, way) => {
    for (let i = 0; i + 1 < line.length; i += 1) {
      const segment = [line[i], line[i + 1]];
      for (const cell of index.near(boxOf(segment))) {
        const [a, b] = [Math.min(way, cell.way), Math.max(way, cell.way)];
        if (cell.r === runOf[way] || found.has(a * 2 ** 26 + b) || !(polygonsMeet(segment, cell.poly) || covered(segment[0], cell.poly) || covered(segment[1], cell.poly))) continue;
        const [host, lower] = pos[runOf[a]] < pos[runOf[b]] ? [a, b] : [b, a];
        const kind = classRank(ways[host]) !== classRank(ways[lower]) ? "class" : through.has(`${runOf[host]} ${runOf[lower]}`) ? "through" : "key";
        found.set(a * 2 ** 26 + b, { host, lower, kind, at: line[i] });
      }
    }
  });
  return [...found.entries()].sort((x, y) => x[0] - y[0]).map(([, relation]) => relation);
}
