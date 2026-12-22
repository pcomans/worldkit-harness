// Large moves of the ground (docs/GRADING.md, Large moves): every connected
// patch of the graded field moved more than the place's max_move_m off the
// survey, road surface, edge or blend alike, measured on the field the
// levels draw. Each patch is listed on the unsolved list (unsolved.mjs)
// under the item that explains it, with its place, size, the roads or
// waters whose moves make it and the largest one-cell step in it; an
// accept names each patch (unsolved.mjs). Each is attributed to:
//
// 1. A covered stretch (covered.mjs): the ground the field moves for that
//    way's own road surface along the stretch, and that surface's blend:
//    every field vertex whose move comes from an anchor of that way
//    (ground-field.mjs, causeAt) lying along the stretch. Nothing else
//    near it is its (a pond, a wall, another road beside it go by the
//    rules below). Its size is the largest move there; its patches those
//    of its own vertices past the limit.
// 2. A road the fit moves past the limit (way-check.mjs movesOverLimit):
//    a patch reaching its ribbon over a stretch it moves too far.
// 3. A tunnel's mouth, then a structure's end (unsolved.mjs structureSpots),
//    then a retaining wall: a patch reaching within ATTACH_M of it, the
//    nearest of them.
// 4. Otherwise a ground_moved_too_far item, one per way or water whose
//    move makes the patch's largest (or, where nothing does, the nearest
//    way named), with every such patch.
//
// Every attributed item's size is the largest move within its reach: its
// patches, or the largest smaller move near it (ATTACH_M of a point or a
// wall, the ribbon of a road's stretch, a covered stretch's own ground).

// A patch this near a structure's point or a wall is put to it (as far as
// a road's move is put to a structure near it: the move limit's likely
// cause, build-slice.mjs).
export const ATTACH_M = 15;

// The nearest point of a line to p: { s (along), d (distance), off (signed, to the left) }.
export function project(line, p) {
  let best = null;
  let along = 0;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const l2 = d[0] ** 2 + d[1] ** 2;
    const length = Math.sqrt(l2);
    if (l2 > 0) {
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2));
      const dist = Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
      if (!best || dist < best.d) best = { s: along + t * length, d: dist, off: (d[0] * (p[1] - a[1]) - d[1] * (p[0] - a[0])) / length };
    }
    along += length;
  }
  return best;
}

const boxOf = (lines, pad) => {
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const line of lines) for (const [x, y] of line) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  return [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
};
const inside = (box, x, y) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

/**
 * field: gradedField's (movedPatches, largestMove, causeAt, reach_m);
 * limit: the place's max_move_m. covered: [{ item, key, line, from_m,
 * to_m }] (a stretch of way `key`'s line); roads: [{ item, line, stretches
 * [[from_m, to_m]], half_m }]; points: [{ item, kind ("tunnel_mouth" |
 * "bridge_end"), points [[x, y]] }]; walls: [{ item, lines }]; named:
 * [{ key, line }] to name a patch nothing explains by, where nothing
 * moves its largest. Returns { sizes: Map item → { move_m, at, patches },
 * extra: [{ id, kind: "ground_moved_too_far", key, at, move_m, area_m2,
 * patches }] }, each patch { at, move_m, area_m2, excess_m3, box, by, step_m,
 * step_at, xy } (ground-field.mjs movedPatches), the largest first.
 */
export function attributeMoves({ field, limit, covered = [], roads = [], points = [], walls = [], named = [] }) {
  const reach = field.reach_m;
  const coveredZones = covered.map((r) => ({ ...r, box: boxOf([r.line], reach + 2 * field.gridM + (r.half_m ?? 0)) }));
  // A covered stretch's own ground: moved by an anchor of its way along the stretch.
  const claims = (r, x, y) => {
    if (!inside(r.box, x, y)) return false;
    const cause = field.causeAt([x, y]);
    if (!cause || cause.key !== r.key) return false;
    const s = project(r.line, cause.at).s;
    return s >= r.from_m && s <= r.to_m;
  };
  const coveredAt = (x, y) => coveredZones.some((r) => claims(r, x, y));
  const sizes = new Map();
  const grow = (item, move, at, patch = null) => {
    const known = sizes.get(item) ?? { move_m: 0, at: null, patches: [] };
    if (Math.abs(move) > Math.abs(known.move_m)) [known.move_m, known.at] = [move, at];
    if (patch) known.patches.push(patch);
    sizes.set(item, known);
  };
  const record = (patch) => ({ at: patch.at, move_m: patch.move_m, area_m2: patch.area_m2, excess_m3: patch.excess_m3, box: patch.box, by: patch.by, step_m: patch.step_m, step_at: patch.step_at, xy: patch.xy });
  // 1. Covered stretches: their own ground's largest move, and its patches.
  for (const r of coveredZones) {
    const best = field.largestMove(r.box, (x, y) => claims(r, x, y));
    grow(r.item, best?.move_m ?? 0, best?.at ?? null);
    for (const patch of field.movedPatches(limit, (x, y) => !claims(r, x, y))) grow(r.item, patch.move_m, patch.at, record(patch));
  }
  // The patches the covered stretches do not explain.
  const patches = field.movedPatches(limit, coveredAt);
  const onRoad = (r, p) => {
    const at = project(r.line, p);
    return at.d <= r.half_m + field.gridM * Math.SQRT2 && r.stretches.some(([a, b]) => at.s >= a && at.s <= b);
  };
  const pointDistance = (p) => (c) => Math.min(...c.points.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])));
  const wallDistance = (p) => (c) => Math.min(...c.lines.map((line) => project(line, p)?.d ?? Infinity));
  const roadBoxes = roads.map((r) => boxOf([r.line], r.half_m + field.gridM * 2));
  const pointBoxes = points.map((c) => boxOf([c.points], ATTACH_M));
  const wallBoxes = walls.map((c) => boxOf(c.lines, ATTACH_M));
  const overlaps = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
  // The nearest of the candidates (by its distance to the patch's nearest vertex) within ATTACH_M.
  const nearest = (patch, candidates, boxes, distance) => {
    let best = null;
    candidates.forEach((c, k) => {
      if (!overlaps(boxes[k], patch.box)) return;
      for (let v = 0; v < patch.xy.length; v += 2) {
        const d = distance([patch.xy[v], patch.xy[v + 1]])(c);
        if (d <= ATTACH_M && (!best || d < best.d)) best = { c, d };
      }
    });
    return best?.c ?? null;
  };
  const extra = new Map();
  for (const patch of patches) {
    const p = patch.at;
    const reaches = (r, k) => {
      if (!overlaps(roadBoxes[k], patch.box)) return false;
      for (let v = 0; v < patch.xy.length; v += 2) if (onRoad(r, [patch.xy[v], patch.xy[v + 1]])) return true;
      return false;
    };
    const mouths = points.map((c, k) => [c, k]).filter(([c]) => c.kind === "tunnel_mouth");
    const ends = points.map((c, k) => [c, k]).filter(([c]) => c.kind === "bridge_end");
    const owner = roads.find(reaches)
      ?? nearest(patch, mouths.map(([c]) => c), mouths.map(([, k]) => pointBoxes[k]), pointDistance)
      ?? nearest(patch, ends.map(([c]) => c), ends.map(([, k]) => pointBoxes[k]), pointDistance)
      ?? nearest(patch, walls, wallBoxes, wallDistance);
    if (owner) {
      grow(owner.item, patch.move_m, p, record(patch));
      continue;
    }
    // Named by what moves its largest; where nothing does, the nearest way named.
    let key = patch.by?.[0]?.key ?? null;
    if (key == null) {
      let by = null;
      for (const n of named) {
        const at = project(n.line, p);
        if (at && (!by || at.d < by.d || (at.d === by.d && n.key < by.key))) by = { key: n.key, d: at.d };
      }
      key = by?.key ?? null;
    }
    if (!extra.has(key)) extra.set(key, { key, at: p, move_m: patch.move_m, area_m2: 0, patches: [] });
    const item = extra.get(key);
    if (Math.abs(patch.move_m) > Math.abs(item.move_m)) [item.move_m, item.at] = [patch.move_m, p];
    item.area_m2 += patch.area_m2;
    item.patches.push(record(patch));
  }
  // The smaller moves near every item a patch may be put to (none of them in a patch).
  const small = (x, y, move) => Math.abs(move) <= limit && !coveredAt(x, y);
  for (const r of roads) {
    const best = field.largestMove(boxOf([r.line], r.half_m + field.gridM * 2), (x, y, move) => small(x, y, move) && onRoad(r, [x, y]));
    if (best) grow(r.item, best.move_m, best.at);
  }
  for (const c of points) {
    const best = field.largestMove(boxOf([c.points], ATTACH_M), (x, y, move) => small(x, y, move) && pointDistance([x, y])(c) <= ATTACH_M);
    grow(c.item, best?.move_m ?? 0, best?.at ?? null);
  }
  for (const c of walls) {
    const best = field.largestMove(boxOf(c.lines, ATTACH_M), (x, y, move) => small(x, y, move) && c.lines.some((line) => project(line, [x, y]).d <= ATTACH_M));
    grow(c.item, best?.move_m ?? 0, best?.at ?? null);
  }
  // Ids by the way or water named: stable while the map's ways are.
  const listed = [...extra.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const e of listed) {
    e.id = `ground_moved_too_far:${e.key}`;
    e.kind = "ground_moved_too_far";
  }
  return { sizes, extra: listed };
}
