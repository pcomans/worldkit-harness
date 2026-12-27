// The spots a general rule cannot solve (docs/GRADING.md, Unsolved spots):
// one list per build (todo.json), each needing a person's decision for the
// place or a hand-made piece. A spot is listed only where no rule solves
// it; the list is a standing one that later work adds to.
//
// - tunnel_mouth: a tunnel's end in the place (tunnels are not drawn: a gap,
//   the ground road ending square there);
// - bridge_end: one item per connected structure (bridges, decks,
//   approaches joined at their nodes, gangways tagged bridge=* among them;
//   a viaduct with its ramps is one item): not drawn, a gap; where its
//   ends meet the ground or stop in mid-air, and the ground roads that pass
//   under it (covered.mjs);
// - road_moved_too_far: a graded road whose centre line the fit moves
//   farther than the move limit off the ground it reads (way-check.mjs
//   movesOverLimit);
// - ground_moved_too_far: a patch of the graded field moved farther than
//   the move limit off the survey that nothing else listed explains
//   (ground-moves.mjs);
// - road_under_structure: a ground road's covered stretch under a
//   structure (covered.mjs), every one, its survey not read over it;
// - retaining_wall: a mapped barrier=retaining_wall, or a barrier line the
//   survey steps across (wall-steps.mjs: a suspected retaining wall, or a
//   suspected wall under a fence), one per wall (ways joined at their ends
//   are one). The survey describes the input step. The item distinguishes
//   fitted spans from ordinary barriers and remaining omissions;
// - odd_water: an inland water whose outline's ground varies too much to
//   lie flat, and every stormwater basin (drawn as ground);
// - sidewalk_in_hole: a mapped sidewalk the survey drops away under
//   (sidewalk-holes.mjs), as over a building site open when it was flown;
// - ground_on_wall: a building whose ground still climbs its wall, or falls
//   away from it (climbing-ground.mjs), off where the survey hit the ground
//   there, or where it hit none, off what the open ground leads to;
// - ground_on_stairs: a flight with finished ground left on its treads
//   (stairs.mjs groundOnStairs). It always fails until accepted;
// - solid_on_stairs: a flight with a wall, a deck or a building on its treads,
//   or too low over them (stairs.mjs solidsOnStairs). It always fails until accepted;
// - stairs_too_low: a flight whose ground climbs far too little for the steps the map counts
//   (stairs.mjs stairsTooLow). It always fails until accepted.
//
// Each item: { id (kind and map object: stable between builds while the
// map's ways are unchanged), kind, at (plan), did (what the build did
// there), size_m, size (what the size measures), status }, status "open",
// or "decided" with its decision (its decision.json in the world tree). For a
// tunnel_mouth, bridge_end, retaining_wall, road_under_structure or
// road_moved_too_far the size is the largest move of the ground the build
// makes within its reach (ground-moves.mjs; for a road_moved_too_far at
// least its centre line's move); for a ground_moved_too_far, its patch's;
// for a sidewalk_in_hole, the hole's depth in the ground as drawn; for a
// ground_on_wall, how far the ground at the wall lies off the survey's hits or the open ground's line; for a
// ground_on_stairs, how far it stands over a tread; for a solid_on_stairs, how
// much of a walker's headroom it takes; for a stairs_too_low, how
// much more its steps would climb.
//
// An item fails the build until a decision accepts it when: it is a
// road_moved_too_far or a ground_moved_too_far; it is a tunnel_mouth,
// bridge_end, retaining_wall or road_under_structure whose size is past
// the move limit (a covered stretch's own road cut or filled past it, an
// 8 m crest cut under a deck among them, fails like any other move: the
// accept records that someone looked); it is a sidewalk_in_hole deeper than
// the move limit, or a ground_on_wall past it; it is a retaining_wall the survey
// steps across by the move limit or more where the build put no wall
// (`missing_wall_m`; its accept states that step as `step_m`); or the build found a problem with
// it (`problem`: a rail ramp left without its tunnel mouth
// (plan-rail-ramps.mjs), a deck that ends in mid-air (ends-in-air.mjs), a covered stretch longer than COVER_LIMIT_M, or one with
// an end on no open ground); or it is a ground_on_stairs, a
// solid_on_stairs or a stairs_too_low.
//
// An item's patches (`patches`: each patch of the ground past the move
// limit put to it, ground-moves.mjs: { at (its largest move's point),
// move_m, area_m2, excess_m3, box, by, step_m, step_at }) are accepted one
// by one. An accept is `"decision": "accept"` with the item's size
// (`size_m`) and every patch it covers (`patches`: [{ at, size_m, box,
// excess_m3, by }], the patch's `at`, its move's size, its box, its excess
// and the keys of the ways and waters that make it, as todo.json lists
// them; `to_accept` there is that accept, ready to read and copy). An
// accepted patch binds:
//
// - which patch: the one the accepted point lies on, within MATCH_M of one
//   of its field vertices (`covers`, given by the build), or, on a patch
//   given without them, inside its box grown by MATCH_M. A point on two
//   patches is the one whose largest move is nearer.
// - its extent: every vertex of the patch lies inside the accepted box
//   grown by MATCH_M (`outside`, given by the build; on a patch given
//   without it, the patch's box inside the grown box). The road lengthened,
//   or ground joined to it, beyond that fails.
// - its excess: the sum over its vertices of the move past the limit times
//   the field cell's area (`excess_m3`) no more than EXCESS_MARGIN past the
//   accepted. A box binds a patch along a road that runs with the grid
//   tightly, but one along a diagonal road covers a square of ground the
//   patch does not; the excess binds that: the road widened, or filled
//   deeper below its peak, inside the box is more.
// - its peak move: no more than ACCEPT_MARGIN_M past size_m.
// - its causes: every way or water that makes it (`by`) is one the accept
//   names; a new road beside it, or another road in its place, is not.
//
// Builds are deterministic: an unchanged place rebuilds the same patches
// to the millimetre, and the accept holds. A patch changes only when the
// place's inputs do (a map edit or a new survey), and a change that takes
// it past what its accept binds is to be looked at again: the build fails.
//
// Several accepted points on one patch (two accepted patches joined) give
// it their sizes' largest, their boxes together (each vertex inside one of
// them) and their excesses' sum, and their causes together; new ground
// joining them outside every box fails. The build fails and names the
// patch when a patch is found that no accepted point lies on (a new patch,
// or one moved off its point), or one reaching past its boxes, past its
// excess or its peak move, or made by a way or water the accept does not
// name; and names the accepted entry when an accepted point lies on no
// patch the build finds: that problem is gone, and the entry is to be
// removed (left, it would later cover a new patch at that spot). A
// decision whose item the build no longer finds (`stale`) fails the build
// too, to be removed.

export const KINDS = Object.freeze(["tunnel_mouth", "bridge_end", "road_moved_too_far", "ground_moved_too_far", "road_under_structure", "retaining_wall", "odd_water", "sidewalk_in_hole", "ground_on_wall", "ground_on_stairs", "solid_on_stairs", "stairs_too_low"]);
// The kinds that fail the build for their move until accepted.
export const FAILING = Object.freeze(["road_moved_too_far", "ground_moved_too_far"]);
// The kinds that fail the build until accepted when their size (the ground
// moved within their reach) is past the move limit.
export const FAILING_BY_MOVE = Object.freeze(["tunnel_mouth", "bridge_end", "retaining_wall", "road_under_structure"]);
// How far an accepted size may grow before the build fails again.
export const ACCEPT_MARGIN_M = 0.1;
// How far an accepted patch's excess may grow (see the top): a few per
// cent, not noise (builds are deterministic) but room for a vertex near the
// limit to flip with a change of Node's floating-point functions; the
// box's MATCH_M is the same room for its edge.
export const EXCESS_MARGIN = 0.05;
// How near a patch's ground an accepted patch's point must lie, and how far
// its ground may reach past the accepted box (two field cells at the
// halved 1 m survey).
export const MATCH_M = 1;

const grown = (box) => [box[0] - MATCH_M, box[1] - MATCH_M, box[2] + MATCH_M, box[3] + MATCH_M];
const inBox = (box, [x, y]) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
// Whether an accepted point lies on a patch (see the top).
const onPatch = (patch, at) => (typeof patch.covers === "function" ? patch.covers(at) : inBox(grown(patch.box), at));
// What of a patch lies outside the accepted boxes grown by MATCH_M (see the
// top): { vertices, of, farthest_m } or null.
const outsideOf = (patch, boxes) => {
  if (typeof patch.outside === "function") return patch.outside(boxes.map(grown));
  const corners = [[patch.box[0], patch.box[1]], [patch.box[2], patch.box[3]]];
  if (boxes.some((box) => corners.every((p) => inBox(grown(box), p)))) return null;
  return { vertices: null, of: null, farthest_m: Math.min(...boxes.map((box) => Math.max(...corners.map((p) => distanceToBox(grown(box), p))))) };
};
const distanceToBox = (box, [x, y]) => Math.hypot(Math.max(0, box[0] - x, x - box[2]), Math.max(0, box[1] - y, y - box[3]));

/**
 * Gives a patch (as listed) its `covers(at)`: whether point `at` lies
 * within MATCH_M of one of its field vertices, and its `outside(boxes)`:
 * which of its field vertices lie in none of `boxes` ([x0, z0, x1, z1] as
 * listed), { vertices, of, farthest_m (the farthest of them from the
 * nearest box) } or null (xy: their plan points, x and y in turn;
 * toPlan(at): the listed point in plan). Not enumerable, so they are not
 * written to todo.json.
 */
export function withCovers(patch, xy, toPlan = (at) => at) {
  Object.defineProperty(patch, "covers", { enumerable: false, value: (at) => {
    const [x, y] = toPlan(at);
    for (let v = 0; v < xy.length; v += 2) if (Math.hypot(xy[v] - x, xy[v + 1] - y) <= MATCH_M) return true;
    return false;
  } });
  Object.defineProperty(patch, "outside", { enumerable: false, value: (boxes) => {
    const plan = boxes.map((box) => {
      const [a, b] = [toPlan([box[0], box[1]]), toPlan([box[2], box[3]])];
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    });
    let [count, farthest] = [0, 0];
    for (let v = 0; v < xy.length; v += 2) {
      const p = [xy[v], xy[v + 1]];
      if (plan.some((box) => inBox(box, p))) continue;
      count += 1;
      farthest = Math.max(farthest, Math.min(...plan.map((box) => distanceToBox(box, p))));
    }
    return count ? { vertices: count, of: xy.length / 2, farthest_m: farthest } : null;
  } });
  return patch;
}

// A patch as an accept lists it (see the top).
export const acceptedPatch = (patch) => ({ at: patch.at, size_m: Math.abs(patch.move_m), box: patch.box, excess_m3: patch.excess_m3, by: (patch.by ?? []).map((b) => b.key) });
const isBox = (box) => Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) && box[0] <= box[2] && box[1] <= box[3];

/**
 * What an accept's patches leave uncovered (see the top): [{ patch, why }]
 * for each patch found that the accept does not cover, [{ entry, why }]
 * for each accepted patch that lies on no patch found. item: { patches };
 * accepted: the accept's patches ([{ at, size_m, box, excess_m3, by }]).
 */
export function acceptGaps(item, accepted = []) {
  const patches = item.patches ?? [];
  for (const patch of patches) {
    if (!(isBox(patch.box) && Number.isFinite(patch.excess_m3))) throw new Error(`unsolved spots: ${item.id}'s patch at ${patch.at.join(", ")} has no box or excess_m3`);
  }
  const given = patches.map(() => []);
  const out = [];
  const peak = (k, entry) => Math.hypot(patches[k].at[0] - entry.at[0], patches[k].at[1] - entry.at[1]);
  for (const entry of accepted) {
    const named = `the accepted patch at ${entry.at.join(", ")} (${entry.size_m} m)`;
    if (!(isBox(entry.box) && Number.isFinite(entry.excess_m3) && Array.isArray(entry.by))) {
      out.push({ entry, why: `${named} states no box, excess_m3 or by: copy the patch from to_accept` });
      continue;
    }
    let best = -1;
    patches.forEach((patch, k) => {
      if (onPatch(patch, entry.at) && (best < 0 || peak(k, entry) < peak(best, entry))) best = k;
    });
    if (best >= 0) given[best].push(entry);
    else out.push({ entry, why: `${named} lies on no patch the build finds: that problem is gone; remove the entry from the accept` });
  }
  patches.forEach((patch, k) => {
    const size = Math.abs(patch.move_m);
    const where = `the patch at ${patch.at.join(", ")} (${size} m, ${patch.area_m2} m²)`;
    const mine = given[k];
    if (mine.length === 0) {
      out.push({ patch, why: `${where} is not in the accept` });
      return;
    }
    const sizeM = Math.max(...mine.map((e) => e.size_m));
    const excess = mine.reduce((sum, e) => sum + e.excess_m3, 0);
    const named = new Set(mine.flatMap((e) => e.by));
    const added = [...new Set((patch.by ?? []).map((b) => b.key))].filter((key) => !named.has(key));
    if (size > sizeM + ACCEPT_MARGIN_M) out.push({ patch, why: `${where} is past its accepted ${sizeM} m` });
    const outside = outsideOf(patch, mine.map((e) => e.box));
    if (outside) out.push({ patch, why: `${where} reaches outside its accepted box${mine.length > 1 ? "es" : ""} ${mine.map((e) => e.box.join(", ")).join("; ")} grown by ${MATCH_M} m${outside.vertices ? ` (${outside.vertices} of its ${outside.of} field vertices` : " (its box"}, up to ${Math.round(outside.farthest_m * 1000) / 1000} m beyond)` });
    if (patch.excess_m3 > excess * (1 + EXCESS_MARGIN)) out.push({ patch, why: `${where} moves ${patch.excess_m3} m³ past the limit, past its accepted ${Math.round(excess * 1000) / 1000} m³ (by more than ${EXCESS_MARGIN * 100} %)` });
    if (added.length) out.push({ patch, why: `${where} is made by ${added.map((key) => key ?? "nothing graded").join(", ")} too, which the accept does not name` });
  });
  return out;
}

const length = (line) => line.slice(1).reduce((sum, p, k) => sum + Math.hypot(p[0] - line[k][0], p[1] - line[k][1]), 0);
const compareKeys = (a, b) => {
  const [x, y] = [Number(a.slice(1)), Number(b.slice(1))];
  return a[0] !== b[0] ? (a < b ? -1 : 1) : x - y;
};

/**
 * The structures in the place: { tunnel_mouth, bridge_end } items.
 * features: readOsmFeatures'; structures: findStructures'; inPlace(p);
 * covered: covered.mjs coveredStretches' Map (ground way → stretches),
 * optional; decks: Map way key → how the build draws it as a deck
 * (decks.mjs planDecks: "measured" or "guess"), optional (none drawn);
 * joins: Map "x,y" of a deck end → how it meets its road (decks.mjs
 * carryEnds' status), optional.
 */
export function structureSpots(features, structures, inPlace, covered = new Map(), decks = new Map(), joins = new Map()) {
  const key = (p) => `${p[0]},${p[1]}`;
  const highways = features.filter((f) => f.line && f.line.length >= 2 && f.tags.highway != null && f.tags.area !== "yes");
  const atNode = new Map(); // node -> [feature]
  for (const f of highways) for (const p of f.line) {
    if (!atNode.has(key(p))) atNode.set(key(p), []);
    atNode.get(key(p)).push(f);
  }
  const reasonOf = (f) => structures.ways.get(f.source_key);
  // Ground ways under each structure way (covered.mjs).
  const under = new Map();
  for (const [ground, stretches] of covered) for (const r of stretches) for (const by of r.by) {
    if (!under.has(by)) under.set(by, []);
    under.get(by).push({ ground, ...r });
  }
  const items = [];
  // Tunnel mouths: where a tunnel meets no other tunnel.
  for (const f of highways) {
    if (reasonOf(f) !== "tunnel") continue;
    for (const [end, p] of [["start", f.line[0]], ["end", f.line.at(-1)]]) {
      if (!inPlace(p)) continue;
      const others = (atNode.get(key(p)) ?? []).filter((o) => o !== f);
      if (others.some((o) => reasonOf(o) === "tunnel")) continue;
      const ground = others.filter((o) => !structures.ways.has(o.source_key));
      const carried = (under.get(f.source_key) ?? []).filter((r) => r.kind === "mouth" && ground.some((o) => o.source_key === r.ground));
      items.push({ id: `tunnel_mouth:${f.source_key}:${end}`, kind: "tunnel_mouth", at: p, line: end === "start" ? f.line : [...f.line].reverse(),
        did: (ground.length ? "left a gap: the tunnel is not drawn, the ground road ends square at its mouth" : "left a gap: the tunnel is not drawn")
          + (carried.length ? `; the ground road's last ${carried.map((r) => Math.round(r.to_m - r.from_m)).join(", ")} m (${carried.map((r) => r.ground).join(", ")}) graded on its own grade, not on the survey's hillside over the headwall` : ""),
        size_m: 0, size: "the largest ground move within its reach", length_m: length(f.line) });
    }
  }
  // Bridges: the structure ways (not tunnels, not a structure file's tube,
  // which draws its own faces: docs/STRUCTURES.md, A tube) joined at shared
  // nodes, one item each.
  const bored = (f) => reasonOf(f) === "tunnel" || reasonOf(f) === "tube";
  const bridgeWays = highways.filter((f) => structures.ways.has(f.source_key) && !bored(f));
  const seen = new Set();
  for (const start of [...bridgeWays].sort((a, b) => compareKeys(a.source_key, b.source_key))) {
    if (seen.has(start.source_key)) continue;
    const group = [];
    const queue = [start];
    seen.add(start.source_key);
    while (queue.length) {
      const f = queue.pop();
      group.push(f);
      for (const p of f.line) for (const o of atNode.get(key(p)) ?? []) {
        if (seen.has(o.source_key) || !structures.ways.has(o.source_key) || bored(o)) continue;
        seen.add(o.source_key);
        queue.push(o);
      }
    }
    const inside = group.filter((f) => f.line.some(inPlace));
    if (inside.length === 0) continue;
    group.sort((a, b) => compareKeys(a.source_key, b.source_key));
    // Its ends: a node of one of its ways at a way's end that no other of its ways shares.
    const members = new Set(group.map((f) => f.source_key));
    const ends = [];
    for (const f of group) for (const p of [f.line[0], f.line.at(-1)]) {
      if (!inPlace(p)) continue;
      const others = (atNode.get(key(p)) ?? []).filter((o) => o !== f);
      if (others.some((o) => members.has(o.source_key))) continue;
      ends.push({ p, ground: others.filter((o) => !structures.ways.has(o.source_key)).map((o) => o.source_key), tunnel: others.some(bored) });
    }
    const names = [...new Set(group.map((f) => f.tags.name ?? f.tags["bridge:name"]).filter(Boolean))];
    // Its length in the place (every metre of its ways, sampled).
    let total = 0;
    for (const f of group) for (let k = 1; k < f.line.length; k += 1) {
      const [a, b] = [f.line[k - 1], f.line[k]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(l));
      for (let m = 0; m < n; m += 1) if (inPlace([a[0] + ((m + 0.5) / n) * (b[0] - a[0]), a[1] + ((m + 0.5) / n) * (b[1] - a[1])])) total += l / n;
    }
    // Where: the point of its ways nearest the middle of its nodes in the place.
    const nodes = inside.flatMap((f) => f.line.filter(inPlace));
    const mid = [nodes.reduce((s, p) => s + p[0], 0) / nodes.length, nodes.reduce((s, p) => s + p[1], 0) / nodes.length];
    const at = nodes.reduce((best, p) => (Math.hypot(p[0] - mid[0], p[1] - mid[1]) < Math.hypot(best[0] - mid[0], best[1] - mid[1]) ? p : best), nodes[0]);
    const onGround = ends.filter((e) => e.ground.length > 0);
    const midAir = ends.filter((e) => e.ground.length === 0 && !e.tunnel);
    const passing = [...new Map(group.flatMap((f) => (under.get(f.source_key) ?? []).filter((r) => r.kind === "under")).map((r) => [`${r.ground}:${Math.round(r.from_m * 10)}`, r])).values()];
    const reasons = [...new Set(group.map(reasonOf))].sort();
    const label = names.length ? names.join(" / ") : `${group[0].tags.highway} ${reasons.join(", ")}`;
    // Drawn as decks (docs/DECKS.md): how many of its ways, measured or a guess.
    const drawnAs = group.map((f) => decks.get(f.source_key)).filter(Boolean);
    const drawnWords = drawnAs.length === 0 ? "is not drawn: a gap over the surveyed ground"
      : `is drawn as plain decks (${["measured", "guess"].map((s) => [s, drawnAs.filter((x) => x === s).length]).filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s === "guess" ? "a guess" : s}`).join(", ")}${drawnAs.length < group.length ? `; ${group.length - drawnAs.length} not drawn` : ""}; todo.json decks)`;
    // How each end meets its road (decks.mjs carryEnds), by its point.
    const joinAt = (p) => [...joins].find(([k]) => {
      const [x, y] = k.split(",").map(Number);
      return Math.abs(x - p[0]) < 1e-3 && Math.abs(y - p[1]) < 1e-3;
    })?.[1] ?? null;
    items.push({
      id: `bridge_end:${group[0].source_key}`, kind: "bridge_end", at, line: inside[0].line,
      name: label, ways: group.map((f) => f.source_key),
      did: `${label} (${group.length} way${group.length > 1 ? "s" : ""}: ${reasons.join(", ")}) ${drawnWords}. Of its ${ends.length} end${ends.length === 1 ? "" : "s"} in the place, ${onGround.length} meet${onGround.length === 1 ? "s" : ""} a ground road, which ends square there${drawnAs.length ? (() => {
        const n = (status) => onGround.filter((e) => joinAt(e.p) === status).length;
        const [carried, apart] = [n("measured_continuation") + n("guessed_transition"), n("not_joined")];
        return ` (the deck taking the road's height at ${onGround.length - carried - apart}${carried ? `; ${carried} carried on along the road as deck to meet it, the road's ribbon ending square there instead: todo.json decks` : ""}${apart ? `; ${apart} not joined, the road and the deck apart: todo.json decks` : ""})`;
      })() : ""}; ${midAir.length} stop${midAir.length === 1 ? "s" : ""} with nothing on the ground (mid-air, or where it leaves the map's ways).`
        + (passing.length ? ` Ground roads pass under it: ${passing.map((r) => `${r.ground} (${Math.round(r.to_m - r.from_m)} m graded on its own grade, the survey there not read)`).join(", ")}.` : ""),
      size_m: 0, size: "the largest ground move within its reach", length_m: total, ends: ends.map((e) => e.p),
    });
  }
  return items;
}

/**
 * Why an item fails the build until accepted, or null (see the top):
 * maxMove, the place's move limit.
 */
export function failReason(item, maxMove) {
  // A ground_moved_too_far is listed with size 0 where a piece's footprint
  // covers all its ground (build-slice.mjs: found only without the pieces).
  if (FAILING.includes(item.kind) && !(item.kind === "ground_moved_too_far" && !(item.size_m > maxMove))) return `${item.kind.replaceAll("_", " ")}: ${item.size_m} m past the move limit of ${maxMove} m${causeOf(item)}`;
  if (item.problem) return item.problem;
  if (item.kind === "ground_on_stairs") return `ground stands up to ${item.size_m} m over the flight's treads`;
  if (item.kind === "solid_on_stairs") return `something solid takes up to ${item.size_m} m of the 2 m a walker needs over the flight's treads`;
  if (item.kind === "stairs_too_low") return `the ground climbs ${item.rise_m} m at most along the flight, but the map counts ${item.step_count} steps`;
  if (item.kind === "ground_on_wall" && item.size_m > maxMove) return `the ground at the building's wall lies ${item.size_m} m off the ground a few metres out, past the limit of ${maxMove} m`;
  if (item.kind === "sidewalk_in_hole" && item.size_m > maxMove) return `the sidewalk runs through a hole ${item.size_m} m deep, past the limit of ${maxMove} m: a street's sidewalk is rarely so far below its street, so look at a photo newer than the survey`;
  return [
    FAILING_BY_MOVE.includes(item.kind) && item.size_m > maxMove && `the ground within its reach lies ${item.size_m} m off the survey, past the move limit of ${maxMove} m${causeOf(item)}`,
    missingWall(item, maxMove) && `the survey steps ${item.missing_wall_m} m across a line where nothing is built to hold the ground, at or past the limit of ${maxMove} m`,
  ].filter(Boolean).join("; and ") || null;
}
const missingWall = (item, maxMove) => item.missing_wall_m >= maxMove;

// What moves an item's patches: the roads or waters whose surface or blend
// makes them, and the largest step across one field cell in them.
export function causeOf(item) {
  const patches = item.patches ?? [];
  if (patches.length === 0) return "";
  const by = new Map();
  for (const p of patches) for (const b of p.by ?? []) if (!by.has(b.key) || Math.abs(b.move_m) > Math.abs(by.get(b.key))) by.set(b.key, b.move_m);
  const step = patches.reduce((best, p) => (p.step_m > best.step_m ? p : best), patches[0]);
  const keys = [...by].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).map(([key, move]) => `${key ?? "nothing graded"} ${move > 0 ? "+" : ""}${move} m`);
  return ` (${patches.length} patch${patches.length === 1 ? "" : "es"}, made by the surface or blend of ${keys.join(", ")}; the largest step across one field cell ${step.step_m} m${step.step_at ? ` at ${step.step_at.join(", ")}` : ""})`;
}

/**
 * The list with the place's decisions: every item's status, the decisions
 * whose item no longer exists (stale, each with why it fails the build),
 * and the items that fail the build without an accept that covers them
 * (failReason, acceptGaps): an accept states its size (size_m), and holds
 * while the item's size is no more than ACCEPT_MARGIN_M past it and its
 * patches cover the item's (see the top). An accepted patch that lies on
 * no patch fails the build even where the item no longer would. Each
 * failing item says why (`failing`). graded: false for a build that does
 * not grade, which finds no moves of the ground: a stale decision is then
 * only listed, not failed, and accepted patches are not checked.
 * pieces: { [piece id]: { touched: [the ids of the items its footprint
 * touches], touches: [the ids its piece file lists in `touches`] } }
 * (docs/PIECES.md, What a footprint touches). Every item a footprint
 * touches is acknowledged by that piece in exactly one way: a `"decision":
 * "piece"` naming it (the piece resolves the item: it passes while nothing
 * past the limit lies outside the footprint, the field giving no moves
 * inside one), or the piece's `touches` (it does not: the item is judged as
 * any other, on the ground outside footprints, by its own decision). An
 * item touched and acknowledged in neither way, or in both, fails; so does
 * a piece decision or a `touches` entry for an item the footprint does not
 * touch (pieceFailing, for a `touches` entry; a piece's own failure). A
 * touched item carries its size without the pieces (`size_before_piece_m`):
 * one that fails without them and not with them is the piece's doing, so
 * `touches` (a piece that does not change it) fails for it: it needs the
 * piece's decision.
 */
export function unsolvedSpots(items, decisions = {}, maxMove = 2, { graded = true, pieces = {}, unchecked = new Map() } = {}) {
  const ids = new Set(items.map((item) => item.id));
  const listed = items.map((item) => (decisions[item.id] ? { ...item, status: "decided", decision: decisions[item.id] } : { ...item, status: "open" }))
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || (a.id < b.id ? -1 : 1));
  const duplicate = listed.find((item, k) => k > 0 && listed[k - 1].id === item.id);
  if (duplicate) throw new Error(`unsolved spots: the id ${duplicate.id} is listed twice`);
  const stale = Object.keys(decisions).filter((id) => !ids.has(id)).sort()
    .map((id) => ({ id, ...decisions[id], ...(!graded ? {} : unchecked.has(id) ? { not_checked: unchecked.get(id) } : { failing: "the build no longer finds this spot (the problem is gone, or its id changed with the map): remove the decision (its folder in the world tree)" }) }));
  // Which pieces' footprints touch each item.
  const touchedBy = new Map();
  for (const [piece, { touched = [] }] of Object.entries(pieces)) for (const id of touched) touchedBy.set(id, [...(touchedBy.get(id) ?? []), piece]);
  const listedIn = (piece, id) => (pieces[piece]?.touches ?? []).includes(id);
  // A piece's `touches` entry for an item its footprint does not touch.
  const pieceFailing = Object.entries(pieces).flatMap(([piece, { touched = [], touches = [] }]) => touches.filter((id) => !touched.includes(id))
    .map((id) => ({ piece, why: `it lists ${id} in touches, but its footprint does not touch ${ids.has(id) ? "it" : "it (the build finds no such spot)"}: remove it` })));
  const failing = listed.filter((item) => {
    const reason = failReason(item, maxMove);
    const decision = item.status === "decided" ? item.decision : null;
    const entries = decision?.decision === "accept" && Array.isArray(decision.patches) ? decision.patches : [];
    const touching = touchedBy.get(item.id) ?? [];
    const resolvedBy = decision?.decision === "piece" ? decision.piece : null;
    const unacknowledged = touching.filter((piece) => piece !== resolvedBy && !listedIn(piece, item.id));
    const twice = touching.filter((piece) => piece === resolvedBy && listedIn(piece, item.id));
    if (unacknowledged.length > 0 || twice.length > 0) {
      // A footprint over part of the item that says nothing about it would
      // decide it silently (its ground and what stands there).
      const why = [
        ...unacknowledged.map((piece) => `the piece "${piece}"'s footprint touches it, unacknowledged: decide it { "decision": "piece", "piece": "${piece}", "max_move_m": … } if the piece resolves it, or list it in that piece's touches if it does not`),
        ...twice.map((piece) => `it is both decided by the piece "${piece}" and listed in its touches: one or the other`),
      ];
      item.failing = `${reason ? `${reason}; and ` : ""}${why.join("; ")}`;
      return true;
    }
    // Listed in a piece's touches, but the piece changes whether it fails.
    const reasonBefore = item.size_before_piece_m == null ? reason : failReason({ ...item, size_m: item.size_before_piece_m }, maxMove);
    const changes = touching.filter((piece) => listedIn(piece, item.id) && piece !== resolvedBy);
    if (reasonBefore && !reason && changes.length > 0) {
      item.failing = `without the piece it fails (${reasonBefore}), with it not: the piece ${changes.map((p) => `"${p}"`).join(", ")} changes it, so touches (a spot the piece does not change) will not do: decide it { "decision": "piece", "piece": "${changes[0]}", "max_move_m": … }`;
      return true;
    }
    if (decision?.decision === "piece") {
      if (!touching.includes(decision.piece)) {
        item.failing = `its decision is the piece "${decision.piece}", whose footprint does not touch it (moved, or the map changed): move the piece or decide again`;
        return true;
      }
      // The fit's move of a road's own centre line is not the ground's: no
      // piece changes it.
      if (item.kind === "road_moved_too_far") item.failing = `${reason}; a piece cannot resolve it: the fit moves the road's own centre line, which a piece's footprint does not change (list it in the piece's touches and accept it, or change the map)`;
      else if (reason && item.kind === "sidewalk_in_hole") item.failing = `${reason}; its piece "${decision.piece}" leaves that much of the hole: raise its ground or widen its footprint`;
      else if (reason) item.failing = `${reason}; its piece "${decision.piece}" owns only the ground inside its footprint, and this lies outside it (if the piece does not resolve it, list it in its touches and decide it on its own)`;
      return reason != null;
    }
    // An accepted step left over would cover a wall that goes missing later.
    if (graded && decision?.step_m != null && !missingWall(item, maxMove)) {
      item.failing = `no wall is missing here now, but its accept states step_m ${decision.step_m}: remove it`;
      return true;
    }
    if (!reason) {
      // Nothing to accept: an accepted patch left over still fails.
      const left = graded ? acceptGaps(item, entries).filter((gap) => gap.entry) : [];
      if (left.length) item.failing = `it no longer fails the build, but its accept names patches: ${left.map((gap) => gap.why).join("; ")}`;
      return left.length > 0;
    }
    if (!decision) {
      item.failing = reason;
      return true;
    }
    if (decision.decision !== "accept") {
      item.failing = `${reason}; its decision is "${decision.decision}", and only "accept" (in lower case) lets the build pass`;
      return true;
    }
    if (missingWall(item, maxMove)) {
      if (!Number.isFinite(decision.step_m)) item.failing = `${reason}; the accept states no step_m`;
      else if (item.missing_wall_m > decision.step_m + ACCEPT_MARGIN_M) item.failing = `${reason}; its step of ${item.missing_wall_m} m is past the accepted ${decision.step_m} m`;
      if (item.failing) return true;
    }
    // A missing wall over ground that did not move has no size to accept.
    const sized = !missingWall(item, maxMove) || item.size_m > maxMove;
    if (sized && !(Number.isFinite(decision.size_m) && decision.size_m >= 0)) {
      item.failing = `${reason}; the accept states no size_m`;
      return true;
    }
    if (sized && item.size_m > decision.size_m + ACCEPT_MARGIN_M) {
      item.failing = `${reason}; ${item.size_m} m is past the accepted ${decision.size_m} m`;
      return true;
    }
    const gaps = acceptGaps(item, entries);
    if (gaps.length) {
      item.failing = `${reason}; ${gaps.map((gap) => gap.why).join("; ")}`;
      return true;
    }
    return false;
  });
  // A spot a piece makes fail (it passes without the pieces, measured
  // without them) says so: the piece is to be looked at, not only the spot.
  for (const item of failing) {
    const touching = touchedBy.get(item.id) ?? [];
    if (touching.length === 0 || item.size_before_piece_m == null || !failReason(item, maxMove)) continue;
    if (failReason({ ...item, size_m: item.size_before_piece_m, patches: [], problem: undefined }, maxMove)) continue;
    item.failing += `; without the piece${touching.length > 1 ? "s" : ""} ${touching.map((p) => `"${p}"`).join(", ")} it passes (size ${item.size_before_piece_m} m), with ${touching.length > 1 ? "them" : "it"} ${item.size_m} m: the piece makes it fail`;
  }
  // The accept a failing item needs, to read and copy into the place.
  for (const item of failing) if (failReason(item, maxMove)) item.to_accept = { decision: "accept", ...((item.size_m > 0 || !missingWall(item, maxMove)) && { size_m: item.size_m }), ...(missingWall(item, maxMove) && { step_m: item.missing_wall_m }), patches: (item.patches ?? []).map(acceptedPatch) };
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, { open: listed.filter((i) => i.kind === kind && i.status === "open").length, decided: listed.filter((i) => i.kind === kind && i.status === "decided").length }]));
  return { items: listed, stale, failing, counts, pieceFailing };
}
