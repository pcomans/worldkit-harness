// The fit along each way, for the whole place (docs/GRADING.md, The fit).
// Runs are drawn and fitted one at a time in the place's one order
// (way-order.mjs), each against its hosts as already fitted (way-clip.mjs,
// way-solve.mjs). Ground that cannot be drawn cleanly is left on the
// survey and listed in `unbuilt` with its reason, and the build goes on:
// a stretch whose ground comes out faulty as it is drawn (way-clip.mjs,
// drawPart) or fitted (way-solve.mjs) is drawn again without it. Three
// invariants stop the build, faults of this code: no drawn triangle as
// thin as THINNEST_M (checkThin; drawPart already refuses every part that
// would draw one); every stretch of every centre line drawn or listed
// (way-check.mjs, uncovered; drawPart lists every stretch it leaves
// undrawn); and the place, read whole as it ships, failing nothing
// unreported (below). The drawing's other properties (conformity:
// docs/GRADING.md) hold by construction and are measured by the tests and
// on the trial place.
//
// The check (way-check.mjs) is the net under the drawing: each run, once
// fitted, is read by it as fitted and as it ships (every plan position and
// height rounded to the millimetre) on everything its drawing changed:
// its own travel lines and its hosts', over each stretch that passes over a
// triangle it drew or split (directly or through the split's cascade),
// and the base length either side (readRun). A run is fitted knowing its
// hosts alone, so the line of another run on the same host is read by the
// last reading below. A line it cannot read,
// or a limit it fails that the fit does not report, takes the run back
// and draws it again without the stretch at fault, which is listed, as
// for a stretch the fit cannot fit. The whole place is read once more as it
// ships at the end: what fails there would be a fault of this code (the
// third invariant), thrown by way, measure and place.

import { READ_M, atFault, measureRibbon, uncovered } from "./way-check.mjs";
import { drawPart } from "./way-clip.mjs";
import { BoxIndex, boxesMeet, ON_EDGE_M, QUANTUM_M, THINNEST_M, cross, depthIn, distance, grow, heightOf, lerp, nearestOn, segmentsMeet, sub } from "./way-geometry.mjs";
import { drawingOf, planWays } from "./way-order.mjs";
import { SPAN_M, minimumSpacing } from "./way-ribbon.mjs";
import { makeSampler } from "./way-sample.mjs";
import { solveRun } from "./way-solve.mjs";
import { Surface, Undrawable, boxesOf, trimmed } from "./way-surface.mjs";

export { SPAN_M };

// Fits the ways of `input` ({ source_key, line, width_m, road_class }) to
// `elevation` ((east, north) in plan metres, and the way's source key → metres: a way's
// own reading where its survey is not its ground, covered.mjs; the survey
// itself with no key) with settings {
// gridM, limits, surveyM (the survey's resolution: samples are this far
// apart), noiseM (how far survey heights may lie from the true surface:
// a move by the limits of more than twice it is reported) }. Returns the
// fit (docs/GRADING.md, The fit's result).
//
// Each run is fitted apart (solveRunAlone) from its own ground and its
// hosts' results, whatever else is in the place. `reuse(inputs, solve)`
// returns a run's result, solved or saved for the same inputs(), and
// `whole(solve)` the place's. `groundOf`: what a way's own reading is made
// from, where the survey under it does not say (a covered road's grade), as
// plain data.
export function fitWays(input, elevation, settings, { whole = (solve) => solve(), reuse = (_, solve) => solve(), groundOf = () => null } = {}) {
  const { mesh, boxes, ...report } = whole(() => solveWays(input, elevation, settings, { reuse, groundOf }));
  const index = new BoxIndex();
  let next = 0;
  for (const [box, count] of boxes) {
    index.add(box, { start: next, end: next + count });
    next += count;
  }
  if (3 * next !== mesh.triangles.length) throw Error("Road fit index disagrees with its triangles");
  const covering = (p) => {
    const out = [];
    for (const { start, end } of index.near(grow([p[0], p[1], p[0], p[1]], NEAR_M))) {
      for (let t = start; t < end; t++) {
        const T = [mesh.triangles[3 * t], mesh.triangles[3 * t + 1], mesh.triangles[3 * t + 2]];
        const A = T.map(id => [mesh.x[id], mesh.y[id]]);
        const weights = barycentric(A, p);
        const scale = Math.max(...A.map((q) => distance(q, p)));
        if (weights.every((weight) => weight >= (-NEAR_M * (1 + Math.hypot(p[0], p[1]))) / scale))
          out.push({ key: mesh.triangleWay[t], height: weights.reduce((sum, weight, k) => sum + weight * mesh.z[T[k]], 0) });
      }
    }
    return out;
  };
  return {
    ...report,
    heightAt: (key, p) => covering(p).find(item => item.key === key)?.height ?? null,
    surfaceAt: (p) => covering(p)[0]?.height ?? null,
    mesh: () => mesh,
  };
}

// Run r of `plan` fitted apart: on a surface holding its hosts alone, as
// they were fitted (`grounds`, groundOfRun), so that nothing else in the
// place can touch it. Its result is plain data (Surface.saved), with what it lists.
function solveRunAlone(plan, r, grounds, elevation, { gridM, limits, surveyM, noiseM }) {
  const { ways, joined, parts, hostRuns, joints, beside } = plan;
  const floor = minimumSpacing(gridM);
  const surface = new Surface();
  const sample = makeSampler((x, y, way) => elevation(x, y, ways[way]?.source_key), surveyM);
  const totals = { samples: 0, rows: 0, imposed: 0, unknowns: 0, largest_run: 0 };
  const [spots, unbuilt] = [[], []];
  const placed = placing(surface, plan);
  for (const { run, near } of grounds) placed.add(run, near);
  const conflicts = grounds.flatMap(({ near }) => near.conflicts);
  const inherited = conflicts.length;
  // What is listed lies along the run's own stretches (`part`, which of
  // them): solveWays adds where each starts along its mapped way.
  const own = joined.runs[r].parts.map(({ way }) => way);
  const list = (spans, reason, at) => {
    for (const { way, from_m, to_m } of spans) unbuilt.push({ part: own.indexOf(way), reason, from_m, to_m, at });
  };
  // What a joint left out: its reason and the ends of the stretch.
  const omittedOf = (joint) => {
    const { line } = ways[joined.runs[joint].parts[0].way];
    return grounds.find(({ run }) => run === joint).near.unbuilt.map((u) => ({ reason: u.reason, ends: [u.from_m, u.to_m].map((s) => alongLine(line, s)) }));
  };
  const hostsNear = (box) => surface.index.near(box).filter((item) => hostRuns[r].has(item.run));
  const first = { points: surface.x.length, pieces: surface.pieces.length, travel: surface.travel.length, sections: surface.sections.length, lines: surface.lines.length, stations: surface.stations.length, parts: surface.parts };
  // Draws `pieces` (runPieces), part by part, and fits them (solveRun with
  // `options`). A part whose ground cannot be drawn cleanly (way-clip.mjs, drawPart) is drawn again
  // without the stretch at fault, which is listed. Where the fit finds
  // a stretch whose ground cannot be fitted (way-solve.mjs: Undrawable),
  // the run is taken back and drawn again with that stretch refused too.
  // done(solved, mark) keeps the drawing or takes it back.
  const fitted = (pieces, options, done) => {
    const refused = new Map();
    for (;;) {
      const [mark, listed, counted] = [surface.mark(), unbuilt.length, { ...totals }];
      const drawn = new Map();
      const draw = (part) => {
        if (part.stations.length < 2) return list(part.spans, "shorter than the minimum step", part.stations[0]?.c ?? null);
        let fault = refused.get(part);
        if (!fault) {
          const result = drawPart(surface, part, { hostsNear, floor, run: r, hosts: hostRuns[r] });
          if (!result.refused) return void drawn.set(result.part, { part, stretch: result.stretch });
          fault = [result.refused, result.a, result.b];
        }
        const rest = part.without(...fault);
        for (const gap of rest.gaps) list(gap.spans, gap.reason, gap.at);
        rest.pieces.forEach(draw);
      };
      pieces.forEach(draw);
      try {
        return done(solveRun(surface, r, first, { ways, limits, sample, totals, hostRuns: hostRuns[r], beside: beside[r], report: 2 * noiseM, ...options }), mark);
      } catch (error) {
        if (!(error instanceof Undrawable)) throw error;
        surface.rollback(mark);
        unbuilt.length = listed;
        Object.assign(totals, counted);
        const { part, stretch } = drawn.get(error.part);
        const { a, b } = stretch(error.cell, error.last);
        refused.set(part, [error.message, a, b]);
      }
    }
  };
  // A joint (way-spans.mjs) is fitted with its context, which is then
  // taken back, and drawn at the heights found. Its travel lines are the
  // spans', which run over it.
  let given = null;
  if (joints.has(r)) {
    const listed = unbuilt.length;
    given = fitted(joints.get(r).pieces, {}, ({ heights }, mark) => {
      surface.rollback(mark);
      return heights;
    });
    unbuilt.length = listed;
  }
  // What a joint leaves out neither span over it draws: each would fill
  // the hole knowing nothing of the other.
  const carved = { pieces: parts[r].pieces, gaps: [...parts[r].gaps] };
  for (const { reason, ends } of [...beside[r]].flatMap((joint) => omittedOf(joint))) {
    carved.pieces = carved.pieces.flatMap((piece) => {
      const between = stationsRound(piece, ends);
      if (!between) return [piece];
      const rest = piece.without(reason, ...between);
      carved.gaps.push(...rest.gaps);
      return rest.pieces;
    });
  }
  fitted(carved.pieces, { given }, (solved, mark) => {
    if (given) surface.travel.length = first.travel;
    const listed = [...unbuilt, ...carved.gaps.flatMap((gap) => gap.spans.map(({ way, from_m, to_m }) => ({ part: own.indexOf(way), from_m, to_m })))].map((u) => ({ ...u, source_key: u.part }));
    const fault = readRun(surface, r, first, mark, { ways, own: own.map((way, part) => ({ source_key: part, line: ways[way].line })), listed, plan, limits, noiseM, conflicts: [...conflicts, ...solved.conflicts] });
    if (fault) throw fault;
    conflicts.push(...solved.conflicts);
    spots.push(...solved.spots);
    surface.keep(mark);
  });
  for (const gap of carved.gaps) list(gap.spans, gap.reason, gap.at);
  surface.settle();
  return { ...surface.saved(first, { origin: placed.origin, wayOf: (way) => own.indexOf(way) }), conflicts: conflicts.slice(inherited), spots, unbuilt, totals };
}

// How far beyond run r's own strip, and beyond every piece of a host it can
// split, the ground it is fitted on is kept. The check reads a line it changed a base length on either side, and needs the
// ground a base length and a step beyond that (changedStretches).
const AROUND_BASES = 6;
const NOTHING = { pieces: [], travel: [], parts: 0, points: [], others: [], lines: [], sections: [], stations: [] };

// The ground run r is fitted on: of its hosts, and of theirs in turn, what
// lies near its strip (way-surface.mjs, trimmed), in the runs' order. Hosts
// further up are there for the edges its own hosts share with them, which
// it splits too. Returns [{ run, near }], near the plain data it reads.
function groundOfRun({ parts, joints, ordered, hostRuns, beside }, r, results, base) {
  const above = new Set();
  const climb = (run) => hostRuns[run].forEach((host) => {
    if (above.has(host)) return;
    above.add(host);
    climb(host);
  });
  climb(r);
  const strip = new BoxIndex();
  for (const { pieces } of [parts[r], ...(joints.has(r) ? [joints.get(r)] : [])]) for (const { stations, cyclic } of pieces) for (let j = cyclic ? 0 : 1; j < stations.length; j += 1) {
    const [a, b] = [stations.at(j - 1), stations[j]];
    strip.add(grow(boxAround([a.L, a.R, b.L, b.R]), 1), null);
  }
  const reach = new BoxIndex();
  const around = (box) => reach.add(grow(box, AROUND_BASES * base), null);
  for (const { box } of strip.items) around(box);
  for (const run of above) for (const box of boxesOf(results.get(run))) if (strip.near(box).length) around(box);
  return [...above].sort((a, b) => ordered.pos[a] - ordered.pos[b]).flatMap((run) => {
    const near = trimmed(results.get(run), (box) => reach.near(box).length > 0);
    if (!near && !beside[r].has(run)) return [];
    const { unbuilt, conflicts } = results.get(run);
    return [{ run, near: { ...(near ?? NOTHING), unbuilt: beside[r].has(run) ? unbuilt : [], conflicts: [...new Set(conflicts.map(({ source_key }) => source_key))].map((source_key) => ({ source_key })) } }];
  });
}

// Puts fitted runs on a surface, each against those of its hosts there.
function placing(surface, { joined, names, hostRuns }) {
  const [ids, origin] = [new Map(), new Map()];
  return {
    origin,
    add(r, result) {
      const own = joined.runs[r].parts.map(({ way }) => way);
      const points = surface.add(result, r, hostRuns[r], { ids, way: (k) => own[k] });
      ids.set(names[r], points);
      points.forEach((id, at) => { if (!origin.has(id) && id !== undefined) origin.set(id, [names[r], at]); });
    },
  };
}

// Everything run r's result depends on, as plain data: its drawing, the
// ground under it (the survey's grid heights the mesher's triangles join,
// each as its way reads it), and the fitted ground it is drawn on.
function inputsOf(plan, r, grounds, elevation, groundOf, settings) {
  const { mapped, ways, hostRuns, beside, names } = plan;
  const { used, strips, drawing } = drawingOf(plan, r);
  const place = new Map(used.map((way, k) => [way, k]));
  const G = settings.surveyM;
  const nodes = new Map();
  for (const { stations, cyclic } of strips) for (let j = cyclic ? 0 : 1; j < stations.length; j += 1) {
    const [a, b] = [stations.at(j - 1), stations[j]];
    const box = boxAround([a.c, a.L, a.R, b.c, b.L, b.R]);
    for (let x = Math.floor(box[0] / G); x <= Math.floor(box[2] / G) + 1; x += 1) for (let y = Math.floor(box[1] / G); y <= Math.floor(box[3] / G) + 1; y += 1) for (const way of new Set([a.way, b.way])) nodes.set(`${place.get(way)} ${x} ${y}`, [way, x, y]);
  }
  return {
    settings,
    ...drawing,
    own: used.map((way) => groundOf(ways[way].source_key)),
    survey: [...nodes.values()].map(([way, x, y]) => elevation(x * G, y * G, ways[way].source_key) ?? null),
    // A way can read another height than the survey's at a node (a passage, a
    // drop beside the road), and between two nodes what it reads still turns
    // on the survey itself, so that counts too.
    // Which side of a drop is the road's turns on its nearest stretch, and in
    // a hairpin that can be another limb of the same road.
    limbs: used.map((way) => {
      const { source_key, line, width_m } = ways[way], near = grow(boxAround(line), width_m);
      return mapped.filter((m) => m.source_key === source_key).flatMap((m) => m.line.slice(1).map((b, k) => [m.line[k], b])).filter((segment) => boxesMeet(boxAround(segment), near));
    }),
    under: [...nodes.values()].map(([, x, y]) => elevation(x * G, y * G) ?? null),
    grounds: grounds.map(({ run, near }) => ({ name: names[run], host: hostRuns[r].has(run), joint: beside[r].has(run), hosts: grounds.filter((other) => hostRuns[run].has(other.run)).map((other) => names[other.run]), near })),
  };
}

function solveWays(input, elevation, settings, { reuse, groundOf }) {
  const { gridM, limits, noiseM } = settings;
  const plan = planWays(input, gridM, limits.grade_change_base_m);
  const { mapped, ways, joined, ordered, relations, joints } = plan;
  const results = new Map();
  for (const r of ordered.order) {
    const grounds = groundOfRun(plan, r, results, limits.grade_change_base_m);
    results.set(r, reuse(() => inputsOf(plan, r, grounds, elevation, groundOf, settings), () => solveRunAlone(plan, r, grounds, elevation, settings)));
  }
  const surface = new Surface();
  const placed = placing(surface, plan);
  for (const r of ordered.order) placed.add(r, results.get(r));
  const all = ordered.order.map((r) => results.get(r));
  const conflicts = all.flatMap((result) => result.conflicts);
  const inPlace = (r, list) => list.map(({ part, from_m, to_m, ...rest }) => {
    const { source_key, from_m: start } = ways[joined.runs[r].parts[part].way];
    return { source_key, ...rest, from_m: start + from_m, to_m: start + to_m };
  });
  const spots = all.flatMap((result) => result.spots);
  const unbuilt = joined.empty.map((way) => ({ source_key: ways[way].source_key, reason: "has no length", from_m: 0, to_m: 0, at: joined.lines[way][0] }));
  // What a joint leaves out both spans over it list too: once is enough.
  for (const u of ordered.order.flatMap((r) => inPlace(r, results.get(r).unbuilt))) {
    const alike = (v) => v.source_key === u.source_key && v.reason === u.reason;
    if (unbuilt.some((v) => alike(v) && v.from_m <= u.from_m + ON_EDGE_M && v.to_m >= u.to_m - ON_EDGE_M)) continue;
    // A stretch refused cell by cell is one stretch.
    const before = unbuilt.at(-1);
    if (before && alike(before) && Math.abs(before.to_m - u.from_m) <= ON_EDGE_M) unbuilt[unbuilt.length - 1] = { ...before, to_m: u.to_m };
    else unbuilt.push(u);
  }
  const totals = { samples: 0, rows: 0, imposed: 0, unknowns: 0, largest_run: 0 };
  for (const result of all) for (const [name, value] of Object.entries(result.totals)) totals[name] = name === "largest_run" ? Math.max(totals[name], value) : totals[name] + value;
  checkThin(surface);
  const mesh = surface.mesh(ways, plan);
  const faults = atFault(measureRibbon(surface.mesh(ways, plan, { quantum: QUANTUM_M }), limits, { noiseM, overlaps: false }).failures, conflicts).map(({ source_key, measure, value, at }) => ({ source_key, measure, value, at }));
  // Each run's reading covers every line its fitting can change, so the
  // place read whole as it ships fails nothing unreported: a fault here is
  // a fault of this code, never shipped.
  if (faults.length) throw new Error(`the place as shipped fails unreported: ${faults.map(({ source_key, measure, value, at }) => `${source_key} ${measure}${value === null ? "" : ` ${value}`} at ${at[0]}, ${at[1]}`).join("; ")}`);
  // Every stretch of every centre line is drawn or listed: drawPart lists
  // each stretch it leaves undrawn, so one that is neither is a fault of
  // this code, never shipped silently.
  const [gap] = uncovered(mesh, mapped, unbuilt);
  if (gap) throw new Error(`${gap.source_key}'s centre line is neither drawn nor listed from ${gap.from_m} to ${gap.to_m} m, at ${gap.at[0]}, ${gap.at[1]}`);
  return {
    gridM,
    ways: mapped.map(({ source_key, road_class, width_m }) => ({ source_key, road_class, width_m })),
    unbuilt,
    spots,
    junctions: junctionsOf(relations, ways),
    conflicts,
    stats: { ways: mapped.length, joints: joints.size, runs: joined.runs.length, pieces: surface.pieces.length, triangles: mesh.triangles.length / 3, points: surface.x.length, ...totals },
    mesh,
    boxes: surface.index.items.map(({ box, item }) => [box, surface.pieces[item.piece].draw.length]),
  };
}

// The place at arc s of a line.
function alongLine(line, s) {
  for (let i = 0; i + 2 < line.length; i += 1) {
    const length = distance(line[i], line[i + 1]);
    if (s <= length) return lerp(line[i], line[i + 1], s / length);
    s -= length;
  }
  return lerp(line.at(-2), line.at(-1), Math.min(1, s / distance(line.at(-2), line.at(-1))));
}

// The stations of a piece (runPieces) either side of the stretch between two
// places on its centre line, or null where it does not run there.
function stationsRound({ stations, cyclic }, ends) {
  const cells = cyclic ? stations.length : stations.length - 1;
  const at = ends.map((p) => {
    let best = null;
    for (let j = 0; j < cells; j += 1) {
      const d = nearestOn(p, stations[j].c, stations[(j + 1) % stations.length].c).d;
      if (!best || d < best.d) best = { d, j };
    }
    return best;
  });
  if (!cells || at.some(({ d }) => d > 0.05)) return null;
  const near = (p, j) => distance(p, stations[j % stations.length].c) <= ON_EDGE_M;
  const pair = at.map(({ j }, i) => [near(ends[i], j) ? j : near(ends[i], j + 1) ? j + 1 : j, near(ends[i], j) ? j : j + 1]);
  // Along the piece, whichever way its line runs.
  const [a, b] = pair[0][0] <= pair[1][0] ? [pair[0][0], pair[1][1]] : [pair[1][0], pair[0][1]];
  return [stations[a % stations.length], stations[b % stations.length]];
}

// The mapped ways that share ground, each two once, however many of their
// stretches do. A way's own stretches are no junction.
function junctionsOf(relations, ways) {
  const found = new Map();
  for (const { host, lower, kind, at } of relations) {
    const pair = [ways[host].source_key, ways[lower].source_key];
    const key = pair.toSorted().join(" ");
    if (pair[0] !== pair[1] && !found.has(key)) found.set(key, { ways: pair, kind, at });
  }
  return [...found.values()];
}

// The check on run r just fitted (pieces, travel lines and cross-sections
// from `first`, splits from `mark`), read as fitted and as the place
// ships (rounded to QUANTUM_M) on everything its drawing changed, found from what it did,
// not from which runs it is related to: every travel line, of any run (its
// own included), over each stretch that passes over a triangle created or
// changed since its mark (drawn by it, or split by it directly or through
// the cascade), and the base length either side (changedStretches), and
// nothing else. A reading of the change of grade at s over a chord
// b depends only on the heights at s and s ± b (b at most the base
// length), each on the triangle the line lies on there: a reading none of
// whose three places lies on a changed triangle reads as before. A line it
// cannot read, or a limit it fails on a way `conflicts` does not name; or
// a stretch of the centre line of one of its ways (`own`) neither drawn
// nor `listed`, which the place's coverage invariant would otherwise stop
// the build on. Each as an Undrawable at the cell of the run's own piece
// under (or nearest) the place; or null.
function readRun(surface, r, first, mark, { ways, own, listed, plan, limits, noiseM, conflicts }) {
  const stretches = changedStretches(surface, surface.changedSince(first.pieces, mark), surface.travel, limits.grade_change_base_m);
  const travel = [...stretches].map(([line, segments]) => ({ ...line, segments }));
  // The triangles each read stretch can lie on or be cut by.
  const pieces = new Set();
  const reach = READ_M + 2 * QUANTUM_M;
  for (const line of travel) {
    const { points, cyclic, segments } = line;
    for (let k = 0; k < (cyclic ? points.length : points.length - 1); k += 1) {
      if (segments && !segments.need[k]) continue;
      for (const item of surface.index.near(grow(boxAround([points[k], points[(k + 1) % points.length]]), reach))) pieces.add(item.piece);
    }
  }
  // Read as fitted and as shipped: the check judges both.
  let failure = null;
  for (const quantum of [QUANTUM_M, 0]) {
    const mesh = surface.partMesh(ways, plan, { pieces: [...pieces].sort((a, b) => a - b), travel, sections: first.sections, quantum });
    [failure = null] = atFault(measureRibbon(mesh, limits, { noiseM, overlaps: false }).failures, conflicts);
    if (failure) break;
  }
  if (!failure) {
    const near = new Set();
    for (const { line } of own) for (let k = 0; k + 1 < line.length; k += 1) for (const item of surface.index.near(grow(boxAround([line[k], line[k + 1]]), ON_EDGE_M))) near.add(item.piece);
    const [gap] = uncovered(surface.partMesh(ways, plan, { pieces: [...near].sort((a, b) => a - b), travel: [] }), own, listed);
    if (gap) failure = { measure: "uncovered", at: gap.at };
  }
  if (!failure) return null;
  let best = null;
  for (let k = first.pieces; k < surface.pieces.length; k += 1) {
    for (const T of surface.pieces[k].draw) {
      const depth = depthIn(T.map((id) => surface.at(id)), failure.at);
      if (!best || depth > best.depth) best = { depth, piece: surface.pieces[k] };
    }
  }
  // No piece of its own drawn (none to take back): left to the last
  // reading of the whole place, which stops the build on it.
  if (!best) return null;
  const reason = { unread: "a line of its ground as shipped lies on nothing drawn", uncovered: "a stretch of its centre line is left neither drawn nor listed" }[failure.measure] ?? `its ground as shipped fails the ${failure.measure} limit unreported`;
  return new Undrawable(reason, best.piece.cell, { part: best.piece.part });
}

// Of the travel lines `lines`, those that pass over a triangle of
// `changed` (point ids on `surface`), within READ_M of it and the
// millimetre rounding either way: each with its segments to read (those
// within `base` along the line of a segment that passes over one) and the
// segments its profile needs (within `base` of a segment read, and the
// one after each such: way-check.mjs, profileOf). A Map line → { read, need }.
export function changedStretches(surface, changed, lines, base) {
  const out = new Map();
  if (!changed.length) return out;
  const reach = READ_M + 2 * QUANTUM_M;
  const grid = new Map();
  const triangles = changed.map((T) => T.map((id) => surface.at(id)));
  triangles.forEach((P, t) => {
    const box = grow(boxAround(P), reach);
    for (let i = Math.floor(box[0] / CELL_M); i <= Math.floor(box[2] / CELL_M); i += 1) {
      for (let j = Math.floor(box[1] / CELL_M); j <= Math.floor(box[3] / CELL_M); j += 1) {
        const key = `${i},${j}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(t);
      }
    }
  });
  const area = grow(boxAround(triangles.flat()), reach);
  for (const line of lines) {
    const { points, cyclic } = line;
    line.box ??= boxAround(points);
    if (!boxesMeet(line.box, area)) continue;
    const count = cyclic ? points.length : points.length - 1;
    const touched = new Uint8Array(count);
    let any = false;
    for (let k = 0; k < count; k += 1) {
      const [p, q] = [points[k], points[(k + 1) % points.length]];
      const box = grow(boxAround([p, q]), reach);
      const seen = new Set();
      search: for (let i = Math.floor(box[0] / CELL_M); i <= Math.floor(box[2] / CELL_M); i += 1) {
        for (let j = Math.floor(box[1] / CELL_M); j <= Math.floor(box[3] / CELL_M); j += 1) {
          for (const t of grid.get(`${i},${j}`) ?? []) {
            if (seen.has(t)) continue;
            seen.add(t);
            if (segmentNear(p, q, triangles[t], reach)) {
              touched[k] = 1;
              any = true;
              break search;
            }
          }
        }
      }
    }
    if (!any) continue;
    const read = Uint8Array.from(alongFrom(points, cyclic, touched), (d) => (d <= base + ARC_SLACK_M ? 1 : 0));
    const near = alongFrom(points, cyclic, read);
    // A segment's profile ends at the next one's first breakpoint, and an
    // open line's start goes on at its first step's grade, which ends
    // there too: the segment after each needed one is needed.
    const within = (k) => near[k] <= base + ARC_SLACK_M;
    const need = Uint8Array.from(near, (_, k) => (within(k) || ((cyclic || k > 0) && within((k - 1 + count) % count)) ? 1 : 0));
    out.set(line, { read, need });
  }
  return out;
}

// How far along a line (its points, cyclic or not) each segment lies from
// the nearest segment flagged in `touched`: 0 for those, and otherwise
// the arc between their nearer ends.
function alongFrom(points, cyclic, touched) {
  const count = touched.length;
  const length = Array.from({ length: count }, (_, k) => distance(points[k], points[(k + 1) % points.length]));
  const apart = new Float64Array(count).fill(Infinity);
  // Forward and back, twice round a cyclic line.
  for (const forward of [true, false]) {
    let since = Infinity;
    for (let n = 0; n < (cyclic ? 2 * count : count); n += 1) {
      const k = forward ? n % count : count - 1 - (n % count);
      if (touched[k]) [apart[k], since] = [0, 0];
      else [apart[k], since] = [Math.min(apart[k], since), since + length[k]];
    }
  }
  return apart;
}

// Whether segment pq passes within `by` of triangle P (inside it, or
// within `by` of an edge).
function segmentNear(p, q, P, by) {
  const side = Math.sign(cross(sub(P[1], P[0]), sub(P[2], P[0])));
  const inside = (x) => [0, 1, 2].every((e) => side * cross(sub(P[(e + 1) % 3], P[e]), sub(x, P[e])) >= 0);
  if (inside(p) || inside(q)) return true;
  for (let e = 0; e < 3; e += 1) {
    const [a, b] = [P[e], P[(e + 1) % 3]];
    if (segmentsMeet(p, q, a, b)) return true;
    if (nearestOn(a, p, q).d <= by || nearestOn(p, a, b).d <= by || nearestOn(q, a, b).d <= by) return true;
  }
  return false;
}

// Arcs along a line are measured here on its points as drawn and read on
// them rounded to the millimetre, each moved by up to √2 / 2 of one: a
// stretch of the base length differs by far less than this between the
// two.
const ARC_SLACK_M = 0.1;

// Cells of the changed-triangle grid.
const CELL_M = 4;

// The box around points, however many.
function boxAround(points) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  return box;
}

// Two places this close, relative to their distance from the origin, are
// one for finding the triangle under a point: rounding, not ground.
const NEAR_M = 1e-9;

// p's weights on a triangle's three corners.
function barycentric([A, B, C], p) {
  const det = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]);
  const b = ((p[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (p[1] - A[1])) / det;
  const c = ((B[0] - A[0]) * (p[1] - A[1]) - (p[0] - A[0]) * (B[1] - A[1])) / det;
  return [1 - b - c, b, c];
}

// No drawn triangle is as thin as THINNEST_M (way-geometry.mjs: rounded to
// the shipped millimetre, it could flip or flatten), and so none has an
// edge that short: a broken invariant is a fault.
function checkThin(surface) {
  for (const { draw } of surface.pieces) {
    for (const T of draw) {
      const [a, b, c] = T.map((id) => surface.at(id));
      const height = heightOf(a, b, c);
      if (!(height > THINNEST_M)) throw new Error(`a drawn triangle of a way's ribbon at ${a[0]}, ${a[1]} is ${height} m thick, under ${THINNEST_M} m`);
    }
  }
}
