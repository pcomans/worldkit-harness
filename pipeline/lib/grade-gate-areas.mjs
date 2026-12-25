// The gate on the shipped roads (way-check.mjs gradeGate) read a stretch of
// roads at a time. Read at once it holds every half metre of every graded
// road, twice over: more than the build's heap in a place of 1,600 road
// sections. A reading takes in only what lies beside its line, so each
// stretch is given the triangles round it, in the order the whole lists have
// them, and reads what the whole gate reads. The stretches are read on the
// build's workers (tile-worker.mjs readRoads) and put together in order.
//
// This is a module of its own because the road and ground solves are bound
// to way-check.mjs: a change there solves every road again.
import { gateGround } from "./gate-ground.mjs";
import { openSurface } from "./shared-surface.mjs";
import { gradeGate } from "./way-check.mjs";

const TILE_M = 32;
// How many tiles a stretch may reach before the next begins.
const STRETCH_TILES = 64;
// How many road triangles are held to the field at once, for each such tile.
const ROAD_PER_TILE = 1000;

/** The tiles a box in plan metres touches, each as one number. */
function* tilesOf([left, bottom, right, top]) {
  for (let i = Math.floor(left / TILE_M); i <= Math.floor(right / TILE_M); i += 1)
    for (let j = Math.floor(bottom / TILE_M); j <= Math.floor(top / TILE_M); j += 1) yield i * 4194304 + j;
}

const boxOf = (points, margin = 0) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    box[0] = Math.min(box[0], x - margin);
    box[1] = Math.min(box[1], y - margin);
    box[2] = Math.max(box[2], x + margin);
    box[3] = Math.max(box[3], y + margin);
  }
  return box;
};

/** Of `count` triangles, those near a set of tiles, by number in order. */
function nearTiles(count, cornersOf) {
  const byTile = new Map();
  for (let t = 0; t < count; t += 1)
    for (const tile of tilesOf(boxOf(cornersOf(t)))) {
      if (!byTile.has(tile)) byTile.set(tile, []);
      byTile.get(tile).push(t);
    }
  return (tiles) => {
    const found = new Set();
    for (const tile of tiles) for (const t of byTile.get(tile) ?? []) found.add(t);
    return Uint32Array.from(found).sort();
  };
}

/** `items` in order, cut into stretches of at most `most` tiles (or one item). */
function* stretches(items, boxesOf, most) {
  let [list, tiles] = [[], new Set()];
  for (const item of items) {
    const own = new Set();
    for (const box of boxesOf(item)) for (const tile of tilesOf(box)) own.add(tile);
    const both = tiles.union(own);
    if (list.length && both.size > most) {
      yield { list, tiles };
      [list, tiles] = [[item], own];
    } else {
      list.push(item);
      tiles = both;
    }
  }
  if (list.length) yield { list, tiles };
}

const inShared = (list) => {
  const held = new Float64Array(new SharedArrayBuffer(8 * list.length));
  held.set(list);
  return held;
};

/** What every stretch reads (gradeGateByArea shares it), opened in a worker. */
export function openGate({ field, ground, ...input }) {
  return { input: { ...input, fieldAt: openSurface(field).vertexElevation }, ...gateGround(ground) };
}

/** One stretch read: gradeGate's report, and the points left out (gateGround). */
export function readStretch({ input, ground, left }, { mesh, key, corners }) {
  left.carried = left.profiled = 0;
  const triangles = Array.from({ length: corners.length / 9 }, (_, t) => ({
    key,
    corners: [0, 3, 6].map((c) => [corners[9 * t + c], corners[9 * t + c + 1], corners[9 * t + c + 2]]),
  }));
  const report = gradeGate({ ...input, ground, worst: Infinity, fitMesh: { ...input.points, ...mesh }, shipped: { triangles } });
  return { report, left: { ...left } };
}

/**
 * gradeGate's report for the same input (shipped.triangles may be a
 * TriangleStore, triangle-store.mjs), but for field_triangles (what was
 * held at once, no finding), and `left`, gateGround's points not read.
 * field: the graded field's `shared` (ground-field.mjs). ground: gateGround's
 * input. `tiles`: how far one stretch may reach.
 */
export async function gradeGateByArea({ workers, fitMesh: mesh, shipped, field, ground, worst = 20, tiles: most = STRETCH_TILES, ...input }) {
  const { g, ribbons = null } = input;
  const T = mesh.triangles;
  const point = (id) => [mesh.x[id], mesh.y[id]];
  // A reading looks in the 2 m squares its box touches, and the field's
  // cells there come from fit triangles up to two cells farther.
  const margin = 4 + 2 * g;
  const fitNear = nearTiles(T.length / 3, (t) => [point(T[3 * t]), point(T[3 * t + 1]), point(T[3 * t + 2])]);
  const shippedNear = nearTiles(shipped.triangles.length, (t) => shipped.triangles.at(t).corners);
  const part = (near, travel, sections) => ({
    triangles: Uint32Array.from({ length: 3 * near.length }, (_, k) => T[3 * near[Math.floor(k / 3)] + (k % 3)]),
    triangleRun: Array.from(near, (t) => mesh.triangleRun[t]),
    trianglePart: Array.from(near, (t) => mesh.trianglePart[t]),
    triangleCells: Array.from({ length: 2 * near.length }, (_, k) => mesh.triangleCells[2 * near[Math.floor(k / 2)] + (k % 2)]),
    travel,
    sections,
  });
  const cornersOf = (list) => {
    const corners = new Float64Array(9 * list.length);
    list.forEach((t, k) => shipped.triangles.at(t).corners.forEach((p, c) => corners.set(p, 9 * k + 3 * c)));
    return corners;
  };
  using gate = workers.share("road gate", { ...input, field, ground, points: { x: inShared(mesh.x), y: inShared(mesh.y), z: inShared(mesh.z) } });
  const left = { carried: 0, profiled: 0 };
  const read = (name, parts, take) => workers.inOrder(parts.length, (k) => ({ name: `the road check, ${name} ${k + 1} of ${parts.length}`, task: "readRoads", data: { gate, stretch: parts[k]() } }), (_, one) => {
    for (const why of Object.keys(left)) left[why] += one.left[why];
    take(one.report);
  });

  // The road against the field, with no line to read.
  const { field_triangles: _, ...report } = gradeGate({ ...input, worst: Infinity, fitMesh: { ...mesh, ...part([], [], []) }, shipped: { triangles: [] } });
  const road = [];
  for (let t = 0; t < shipped.triangles.length; t += 1) if (shipped.triangles.at(t).key === "road:vehicle") road.push(t);
  const patches = [];
  for (let from = 0; from < road.length; from += most * ROAD_PER_TILE) patches.push(() => ({ mesh: part([], [], []), key: "road:vehicle", corners: cornersOf(road.slice(from, from + most * ROAD_PER_TILE)) }));
  await read("road surface", patches, ({ faults, road_off_field_m: off }) => {
    for (const fault of faults) report.faults.push(fault);
    report.road_off_field_m = Math.max(report.road_off_field_m, off);
  });
  const meshFaults = [];
  const worstOf = new Map();
  const add = (one) => {
    report.faults.push(...one.faults.filter((f) => f.measure === "unread"));
    meshFaults.push(...one.faults.filter((f) => f.measure !== "unread"));
    report.undrivable.push(...one.undrivable);
    for (const way of one.worst_ways) {
      const known = worstOf.get(way.source_key);
      if (!known || way.value / way.bound > known.value / known.bound) worstOf.set(way.source_key, way);
    }
    for (const measure of Object.keys(report.shipped_failures)) report.shipped_failures[measure] += one.shipped_failures[measure];
    for (const [measure, sum] of Object.entries(report.field_excess)) {
      const more = one.field_excess[measure];
      sum.count += more.count;
      if (more.worst && (!sum.worst || more.worst.value > sum.worst.value)) sum.worst = more.worst;
      for (const [way, value] of Object.entries(more.ways)) sum.ways[way] = Math.max(sum.ways[way] ?? 0, value);
    }
    report.outer_sections += one.outer_sections;
  };
  const lineBoxes = ({ points, cyclic }) => points.flatMap((p, k) => (k + 1 < points.length || cyclic ? [boxOf([p, points[(k + 1) % points.length]], margin)] : []));
  // (No key: the road against the field is read once, above.)
  const stretch = (tiles, travel, sections) => () => ({ mesh: part(fitNear(tiles), travel, sections), corners: cornersOf(shippedNear(tiles)) });
  await read("lines", Array.from(stretches(mesh.travel, lineBoxes, most), ({ list, tiles }) => stretch(tiles, list, [])), add);
  // (A section is also read out to its way's outline, outerSections.)
  const sectionBoxes = ({ ids, way }) => [boxOf(ids.map(point), margin + (ribbons?.widths[way] ?? 0) / 2)];
  await read("cross-sections", Array.from(stretches(mesh.sections, sectionBoxes, most), ({ list, tiles }) => stretch(tiles, [], list)), add);
  report.faults.push(...meshFaults);
  report.worst_ways = [...worstOf.values()].sort((a, b) => b.value / b.bound - a.value / a.bound || (a.source_key < b.source_key ? -1 : 1)).slice(0, worst);
  return { ...report, left };
}
