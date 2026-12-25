// A structure file's tube end to end (docs/STRUCTURES.md, A tube): the
// tunnel cases' slice 1, the closed bore (world-harness-data
// world-test-plan/tunnel-cases/CASES.md, version 2, sections 4 and 5), on
// the made-up places of tests/fixtures/structures/tunnel-fixtures.mjs.
//
// Not here (the lead, 2026-12-09, Q2: the drive proof is native play; the
// drive check's lines are listed until P2-3): TF1-12, TF1-13 and TF2-11.
// TF2-09 is checked on the hand-over function itself (a piece in a place
// is built with --grade); TF2-10's stale decisions with accept decisions
// on the carried tunnel's mouths (a piece decision needs its piece).

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { groundOverSlabs } from "../pipeline/lib/drive-check.mjs";
import { readBuildSurfaces } from "../pipeline/lib/drive-routes.mjs";
import { piecesInShells, planTubes, seeThroughClasses } from "../pipeline/lib/tube.mjs";
import { squareOfPoints, squarePath } from "../pipeline/lib/world-tree.mjs";
import { TF1, TF1_BASE, TF2, TF2_PROFILE_Z, tf1Ground } from "./fixtures/structures/tunnel-fixtures.mjs";
import { build, builds, facing, groundAt, once, refused, sample, trianglesAt } from "./fixtures/structures/tube-readers.mjs";
import { treeTiles } from "./reader.mjs";

const tf1 = once(() => builds(TF1(), { lattice: "C" }));
const tf2 = once(() => builds(TF2(), { lattice: "D" }));
const withPart = (f, edit) => {
  edit(f.structures[0].parts[0], f.structures[0]);
  return f;
};

const ROAD = "85,86,90";
const OUTER = "143,139,132";
const ORANGE = "255,128,0";

// The survey's bilinear height at p: the fixture's ground at the 2 m grid's
// vertices, bilinear between (the raster's pixel centres on them).
const bilinear = (ground, [x, y]) => {
  const [i, j] = [Math.floor(x / 2), Math.floor(y / 2)];
  const [u, v] = [x / 2 - i, y / 2 - j];
  const g = (a, c) => ground(2 * a, 2 * c);
  return (1 - u) * (1 - v) * g(i, j) + u * (1 - v) * g(i + 1, j) + (1 - u) * v * g(i, j + 1) + u * v * g(i + 1, j + 1);
};

// The ground's own edges (not on its tile's sides): the openings' edges,
// as [east, north, up] points.
function holeEdgePoints(b, T = 0) {
  const out = [];
  for (const t of trianglesAt(b, T)) {
    const [w, s, e, n] = t.rect.map((v) => v / 1000);
    const count = new Map();
    const key = (p) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
    for (const tri of t.ground) for (let k = 0; k < 3; k += 1) {
      const [a, c] = [tri.points[k], tri.points[(k + 1) % 3]];
      const id = [key(a), key(c)].sort().join("|");
      count.set(id, { n: (count.get(id)?.n ?? 0) + 1, a, c });
    }
    const onSide = (p) => Math.abs(p[0] - w) < 0.01 || Math.abs(p[0] - e) < 0.01 || Math.abs(p[1] - s) < 0.01 || Math.abs(p[1] - n) < 0.01;
    for (const { n: m, a, c } of count.values()) if (m === 1 && !(onSide(a) && onSide(c))) out.push(a, c);
  }
  return out;
}
const openingsIn = (b, level) => b.stats.tiles.filter((t) => t.level === level && t.openings).map((t) => ({ tile: t.name, openings: t.openings }));

// A straight way's frame as the build reads it (its nodes read back from
// the map, a few millimetres off the fixture's): s along it, u to its left.
const frameOf = (line) => {
  const [a, c] = [line[0], line.at(-1)];
  const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
  const d = [(c[0] - a[0]) / L, (c[1] - a[1]) / L];
  return { L, a, at: ([x, y]) => ({ s: (x - a[0]) * d[0] + (y - a[1]) * d[1], u: -(x - a[0]) * d[1] + (y - a[1]) * d[0] }) };
};

// --- TF1 -------------------------------------------------------------------------

// The shell (CASES.md section 3): |u| <= 5.8; from the floor less 1.2 to the floor plus 6.0.
const tf1Floor = (s) => 10 + (2 * s) / 80;
const insideTf1Shell = (b, [x, y, z], ds = 1e-3) => {
  const f = frameOf(b.place.lines.get("w910002"));
  const { s, u } = f.at([x, y]);
  return s > ds && s < f.L - ds && Math.abs(u) < 5.8 - 1e-3 && z > tf1Floor(s) - 1.2 + 1e-3 && z < tf1Floor(s) + 6 - 1e-3;
};

test("TF1-01: TF1 builds; the tube listed a guess; w910002 drawn by it; no mouth item for the carried tunnel", { timeout: 900_000 }, async () => {
  const b = await tf1();
  const listed = b.todo.structures[0];
  assert.equal(listed.id, "ridge-bore");
  assert.deepEqual(listed.parts.map((p) => [p.id, p.kind, p.evidence]), [["tube", "tube", "guess"]]);
  const d = b.todo.decks.decks.find((x) => x.key === "w910002");
  assert.equal(d.status, "guess");
  assert.equal(d.structure_file, "ridge-bore");
  assert.equal(d.drawn_by.length, 1);
  assert.equal(d.drawn_by[0][0], "structure:ridge-bore");
  const L = frameOf(b.place.lines.get("w910002")).L;
  assert.ok(Math.abs(d.drawn_by[0][1][0]) <= 1e-3 && Math.abs(d.drawn_by[0][1][1] - L) <= 1e-3, `${JSON.stringify(d.drawn_by)} against its length ${L}`);
  assert.deepEqual(b.todo.items.filter((i) => i.id.startsWith("tunnel_mouth:w910002")), []);
  // No bridge item for the tube's way: the tube draws its own faces (unsolved.mjs, bored; review F4).
  assert.deepEqual(b.todo.items.filter((i) => i.kind === "bridge_end").map((i) => i.id), []);
  // Check 5: every tube solid closed before it is cut; the build refuses one that is not (it stopped otherwise).
  assert.match(b.output, /structure ridge-bore: tube tube along w910002/u);
});

test("TF1-02, TF1-03: the floor on the guess rule between the ground roads; one road top a station, the roof's underside 5.0 over it", { timeout: 900_000 }, async () => {
  const b = await tf1();
  // zW and zE: the ground roads' drawn tops in front of the faces' outer planes (the opening runs on under each
  // face's slab, 1 m deep; the roads are level there, at 10.0 and 12.0).
  const f = frameOf(b.place.lines.get("w910002"));
  const at = (s) => [f.a[0] + s, f.a[1]];
  const roadTop = (p) => Math.max(...groundAt(b, p).filter((g) => g.key?.startsWith("road")).map((g) => g.z));
  const [zW, zE] = [roadTop(at(-1.002)), roadTop(at(f.L + 1.002))];
  assert.ok(Math.abs(zW - 10) <= 0.05 && Math.abs(zE - 12) <= 0.05, `${zW} ${zE}`);
  const bad = [];
  for (let s = 0; s <= 80; s += 1) {
    const t = Math.min(Math.max(s, 0.002), f.L - 0.002);
    const want = zW + ((zE - zW) * t) / f.L;
    const tops = sample(b, at(t)).filter((x) => x.facing === "up" && Math.abs(x.z - want) <= 0.1);
    if (tops.length !== 1 || Math.abs(tops[0].z - want) > 1e-3 + 2e-4 || tops[0].colour !== ROAD) bad.push(`s ${s}: ${JSON.stringify(tops)} against ${want}`);
  }
  assert.deepEqual(bad, []);
  assert.equal(b.todo.decks.decks.find((x) => x.key === "w910002").status, "guess");
  for (const s of [5, 40, 75]) {
    const z = zW + ((zE - zW) * s) / f.L;
    const over = sample(b, at(s)).filter((t) => t.z > z + 0.01).sort((p, q) => p.z - q.z);
    assert.equal(over[0].facing, "down", `s ${s}: ${JSON.stringify(over)}`);
    assert.ok(Math.abs(over[0].z - (z + 5)) <= 1e-3 + 2e-4, `s ${s}: the roof's underside ${over[0].z}, the floor ${z}`);
  }
});

test("TF1-04: openings at the two portals only; the hill untouched over the shell; 0.5 m over its top at the east end", { timeout: 900_000 }, async () => {
  const b = await tf1();
  const ids = [...new Set(openingsIn(b, 0).flatMap((t) => t.openings.map((o) => o.id)))].sort();
  assert.deepEqual(ids, ["opening:ridge-bore:tube:end", "opening:ridge-bore:tube:start"]);
  const listed = b.todo.structures[0].parts[0].openings;
  const [west, east] = ["start", "end"].map((e) => listed.find((o) => o.end === e));
  assert.ok(west.s[0] >= -1e-3 && west.s[1] <= 6 + 2, JSON.stringify(west));
  const L = frameOf(b.place.lines.get("w910002")).L;
  assert.ok(Math.abs(east.s[1] - L) <= 1e-3 && east.s[0] >= L - 2 - 2, JSON.stringify(east));
  // The openings: no ground at (61, 0) nor (139.5, 0), nor under the faces' slabs (1 m deep, in front of each
  // face's plane: the opening runs on to the slab's outer surface); the ground whole in front of each slab.
  assert.deepEqual(groundAt(b, [61, 0]), []);
  assert.deepEqual(groundAt(b, [139.5, 0]), []);
  for (const x of [59.5, 140.5]) for (const y of [-5.7, 0, 5.7]) assert.deepEqual(groundAt(b, [x, y]), [], `ground under a face's slab at (${x}, ${y})`);
  for (const x of [58.995, 58, 57, 141.005, 142, 143]) for (const y of [-5.7, -3, 0, 3, 5.7]) assert.ok(groundAt(b, [x, y]).length > 0, `a hole in front of a face at (${x}, ${y})`);
  // No ground point inside the shell outside the openings (each vertex and centroid of every ground triangle near it).
  const inside = [];
  for (const t of trianglesAt(b, 0)) for (const tri of t.ground) {
    const c = [0, 1, 2].map((a) => tri.points.reduce((n, p) => n + p[a], 0) / 3);
    for (const p of [...tri.points, c]) if (insideTf1Shell(b, p)) inside.push(p);
  }
  assert.deepEqual(inside, []);
  // Untouched: the drawn ground within 0.05 m of the survey's bilinear height.
  const ground = tf1Ground();
  const points = [[80, 0], [100, 0], [115, 0], [134, 0]];
  for (let s = 10; s <= 75; s += 1) points.push([60 + s, 0]);
  const off = points.map((p) => [p, Math.max(...groundAt(b, p).map((g) => g.z)), bilinear(ground, p)]).filter(([, g, v]) => !(Math.abs(g - v) <= 0.05));
  assert.deepEqual(off, []);
  const g134 = Math.max(...groundAt(b, [134, 0]).map((g) => g.z));
  assert.ok(Math.abs(g134 - (tf1Floor(74) + 6) - 0.5) <= 0.05, `${g134}`);
});

test("TF1-05: each face hides its opening's edge, wider than the shell, a guess; a face smaller than the shell refused", { timeout: 900_000 }, async () => {
  const b = await tf1();
  // Every edge point of the openings, seen along the axis from its end: (u, height over the roadway's top at the face) within u ±7, −1.5 to 7.5.
  const edges = holeEdgePoints(b, 0).filter((p) => p[0] > 50 && p[0] < 150 && Math.abs(p[1]) < 10);
  assert.ok(edges.length > 0, "no opening edge read");
  const out = edges.filter((p) => {
    const top = p[0] < 100 ? 10 : 12;
    return !(Math.abs(p[1]) <= 7 + 1e-3 && p[2] - top >= -1.5 - 1e-3 && p[2] - top <= 7.5 + 1e-3);
  });
  assert.deepEqual(out, []);
  assert.deepEqual(b.todo.structures[0].parts[0].faces.map((f) => [f.end, f.evidence]), [["start", "guess"], ["end", "guess"]]);
  const small = withPart(TF1(), (part) => {
    for (const e of ["start", "end"]) part.ends[e].portal.outline = [[-4, 0], [4, 0], [4, 5], [-4, 5]];
  });
  await refused(small, ["ridge-bore", "tube", "ends.start", "ends.end", "face"], { lattice: "C" });
});

test("TF1-06, TF1-09: T1 and T2 opened at the portals only; T3 and T4 whole, no opening, no tube; ground + water + openings = each tile's area", { timeout: 900_000 }, async () => {
  const b = await tf1();
  for (const T of [1, 2]) {
    assert.deepEqual([...new Set(openingsIn(b, T).flatMap((t) => t.openings.map((o) => o.id)))].sort(), ["opening:ridge-bore:tube:end", "opening:ridge-bore:tube:start"], `T${T}`);
    assert.deepEqual(groundAt(b, [61, 0], T), [], `T${T}: the west opening`);
    // (A point at a face within the level's 16-bit step of its plane, about 2 mm at T2, is on it.)
    const inside = [];
    for (const t of trianglesAt(b, T)) for (const tri of t.ground) for (const p of tri.points) if (insideTf1Shell(b, p, 5e-3)) inside.push(p);
    assert.deepEqual(inside, [], `T${T}`);
  }
  for (const T of [3, 4]) {
    assert.deepEqual(openingsIn(b, T), [], `T${T}`);
    assert.ok(groundAt(b, [61, 0], T).length > 0, `T${T}: the ground whole`);
    const tube = trianglesAt(b, T).flatMap((t) => t.decks).filter((d) => [OUTER, ORANGE].includes(d.colour));
    assert.equal(tube.length, 0, `T${T} draws the tube`);
  }
  // Coverage: every tile touching an opening (T0 to T2): its ground and
  // water read back plus its openings listed against the ground and water
  // of a tile of the same row and level with none (the same size; a
  // tile's plan area itself is not a rectangle's, and the reader's 16-bit
  // steps move it by about 8e-6 of it, measured, alike in every tile of a row).
  const area = (tri) => Math.abs((tri.points[1][0] - tri.points[0][0]) * (tri.points[2][1] - tri.points[0][1]) - (tri.points[1][1] - tri.points[0][1]) * (tri.points[2][0] - tri.points[0][0])) / 2;
  let checked = 0;
  for (const T of [0, 1, 2]) {
    const tiles = trianglesAt(b, T);
    const listed = (t) => b.stats.tiles.find((x) => x.level === T && x.name === t.id)?.openings ?? [];
    for (const t of tiles) {
      if (!listed(t).length) continue;
      const row = t.id.split("/")[2];
      const twin = tiles.find((o) => o.id.split("/")[2] === row && !listed(o).length && o.ground.length);
      assert.ok(twin, `T${T} ${t.id}: no tile of its row without an opening`);
      const [mine, theirs] = [t, twin].map((x) => x.ground.reduce((n, tri) => n + area(tri), 0));
      const openings = listed(t).reduce((n, o) => n + o.area_m2, 0);
      // Beside the row's 8e-6, the ground's edge along each opening read back within half a 16-bit step of the
      // tile's side (the openings' outer edges under the faces' slabs lie on no grid line: 0.006 m² measured).
      const step = (t.rect[2] - t.rect[0]) / 1000 / 65535;
      const edges = b.todo.structures[0].parts[0].openings.reduce((n, o) => n + 2 * (o.s[1] - o.s[0] + 1) + 2 * 11.6, 0);
      assert.ok(Math.abs(mine + openings - theirs) <= 1e-6 * theirs + (edges * step) / 2, `T${T} ${t.id}: ground and water ${mine} + openings ${openings} against ${twin.id}'s ${theirs}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 4, `${checked} tiles with an opening checked`);
});

test("TF1-07, TF1-08: the west opening across the side at x 63, listed in both tiles; the tube cut there, whole between the tiles", { timeout: 900_000 }, async () => {
  const b = await tf1();
  for (const T of [0, 1]) {
    const tiles = openingsIn(b, T).filter((t) => t.openings.some((o) => o.id === "opening:ridge-bore:tube:start"));
    assert.equal(tiles.length, 2, `T${T}: ${JSON.stringify(tiles)}`);
  }
  const tiles = trianglesAt(b, 0);
  const west = tiles.find((t) => Math.abs(t.rect[2] / 1000 - 63) < 0.01 && t.rect[1] / 1000 < 0 && t.rect[3] / 1000 > 0);
  const east = tiles.find((t) => Math.abs(t.rect[0] / 1000 - 63) < 0.01 && t.rect[1] / 1000 < 0 && t.rect[3] / 1000 > 0);
  assert.ok(west && east, "the tiles either side of x 63");
  const onSide = (t) => new Set(t.decks.filter((d) => d.colour !== ROAD).flatMap((d) => d.points).filter((p) => Math.abs(p[0] - 63) < 2e-3).map((p) => `${Math.round(p[1] * 100)},${Math.round(p[2] * 100)}`));
  const [a, c] = [onSide(west), onSide(east)];
  assert.ok(a.size > 0);
  assert.deepEqual([...a].filter((k) => !c.has(k)), []);
  assert.deepEqual([...c].filter((k) => !a.has(k)), []);
  // The roof's top (the shell's outer colour, facing up, over the floor plus 5.5) over the T0 tiles: its length times 11.6.
  const length = b.todo.structures[0].parts[0].s[1];
  const area = tiles.flatMap((t) => t.decks).filter((d) => d.colour === OUTER && facing(d.points) === "up" && d.points[0][2] > tf1Floor(d.points[0][0] - 60) + 5.5)
    .reduce((n, d) => n + Math.abs((d.points[1][0] - d.points[0][0]) * (d.points[2][1] - d.points[0][1]) - (d.points[1][1] - d.points[0][1]) * (d.points[2][0] - d.points[0][0])) / 2, 0);
  // To 0.01 m² and the decks' 16-bit steps (tests/reader.mjs: a point
  // within half a step on each plan axis, so the roof's length and width
  // each within a step): measured, 80 m by a step of about 1.2 mm north is
  // 0.05 m², past the case's 0.01 alone.
  const [se, , sn] = [0, 1, 2].map((a) => Math.max(...tiles.filter((t) => t.steps).map((t) => t.steps[a])));
  assert.ok(Math.abs(area - length * 11.6) <= 0.01 + length * sn + 11.6 * se, `${area} against ${length} × 11.6`);
  // Each face once.
  for (const x of [59.5, 140.5]) {
    const hits = sample(b, [x, 6.5]).filter((t) => t.colour === ORANGE && t.facing === "up");
    assert.equal(hits.length, 1, `the face at x ${x}: ${JSON.stringify(hits)}`);
  }
});

test("TF1-10: ground inside the tube away from the portals refused by station; right behind the west zone too", { timeout: 900_000 }, async () => {
  // The gully's floor over x 96 to 104, its sides 2 m wide (fixtures.json TF1 ground, "gully").
  const b = await refused(TF1({ gully: [94, 106] }), ["ridge-bore", "tube", "ground inside", "T0"], { lattice: "C" });
  const m = /from s ([\d.]+) to ([\d.]+) m/u.exec(b.output);
  assert.ok(m && Math.abs(Number(m[1]) - 35.3) <= 1 && Math.abs(Number(m[2]) - 44.7) <= 1, b.output.slice(-1500));
  // Its floor over x 66 to 74, right behind the west zone.
  await refused(TF1({ gully: [64, 76] }), ["ridge-bore", "tube", "ground inside", "T0"], { lattice: "C" });
});

// Found on the island build (2026-12-10): a graded road over the hill, crossing the bore in plan, was taken as a
// ground road under a deck (covered.mjs): the tube's way covers nothing, it is in the hill.
test("TF1-11b: a road over the hill crossing the bore is not under a structure", { timeout: 900_000 }, async () => {
  const f = TF1();
  f.ways.w910011 = { tags: { highway: "residential" }, nodes: [[100, -30], [100, 30]] };
  // Graded (the fit, which reads covered stretches, runs with --grade only); a graded build may fail on other
  // items, so its todo is read whatever its exit.
  const b = await build(f, { lattice: "C", args: ["--grade"] });
  assert.ok(b.todo, b.output.slice(-3000));
  assert.ok(!/covered: w910011 /.test(b.output), b.output.split("\n").filter((l) => l.startsWith("covered:")).join("\n"));
  assert.deepEqual(b.todo.items.filter((i) => i.kind === "road_under_structure" && i.way === "w910011").map((i) => i.id), []);
});

// Found in native play on the island (2026-12-10): the map draws a portal's headwall as a wall across the road
// (barrier=retaining_wall through the tunnel way's end); drawn, it stood across the carriageway and stopped the car.
// The tube draws its own faces: a wall crossing a tube's way is the face's, not drawn, and listed with the part.
// Review F3 (2026-12-10): a portal face holds the map's walls as a piece's footprint does (docs/PIECES.md, What it
// replaces): the stretch in its plan footprint (its slab: from its plane outward by its depth, its outline's width)
// cut out, the rest drawn; the walls listed in the portal's replaces, checked both ways.
const walled = () => {
  const f = TF1();
  // The east one 0.3 m in front of its face, running 2 m past the face's width (u ±7) on both sides: the wings.
  f.ways.w910020 = { tags: { barrier: "retaining_wall" }, nodes: [[140.3, -9], [140.3, 9]] };
  f.ways.w910021 = { tags: { barrier: "wall" }, nodes: [[59.7, 6], [59.7, -6]] };
  // 2.5 m in front of the east face: outside its footprint, drawn.
  f.ways.w910024 = { tags: { barrier: "wall" }, nodes: [[142.5, -6], [142.5, 6]] };
  f.ways.w910022 = { tags: { barrier: "wall" }, nodes: [[250, 40], [250, 50]] };
  // A wall on the hill crossing the bore far from its portals (the island has one 26 m in) is the hill's: drawn.
  f.ways.w910023 = { tags: { barrier: "wall" }, nodes: [[100, -9], [100, 9]] };
  // The island's east headwall's kind: slantwise across the west portal, from 0.2 m in front of the face's plane
  // (x 60) at one side to 0.3 m behind it at the other, across the lanes: cut where the ground is opened (the
  // west opening, x 60 to 66) and under the slab; its ends past the face's width drawn.
  f.ways.w910025 = { tags: { barrier: "retaining_wall" }, nodes: [[59.8, -9], [60.3, 9]] };
  // Across the bore 1 m past the west opening's inner edge (x 66): over the hill, drawn.
  f.ways.w910026 = { tags: { barrier: "wall" }, nodes: [[67, -9], [67, 9]] };
  const ends = f.structures[0].parts[0].ends;
  ends.start.portal.replaces = ["w910021", "w910025"];
  ends.end.portal.replaces = ["w910020"];
  return f;
};
test("TF1-11c: a map wall's stretch in a face's footprint (its slab and its opening) cut out and listed in its replaces; a wing past the face's width, a wall 2.5 m off, one past the opening and walls elsewhere drawn", { timeout: 900_000 }, async () => {
  const b = await builds(walled(), { lattice: "C" });
  assert.deepEqual(b.todo.structures[0].parts[0].faces.map((x) => [x.end, x.replaces]), [["start", ["w910021", "w910025"]], ["end", ["w910020"]]]);
  const barriers = treeTiles(b.out, { T: 0, projection: b.place.projection }).flatMap((t) => t.barriers.flatMap((x) => x.triangles ?? []));
  // A drawn wall's corners stand within its half-width (0.15 to 0.2 m) and end cap of its line's points.
  const near = (x, y) => barriers.some((t) => t.points.some((p) => Math.abs(p[0] - x) < 0.25 && Math.abs(-p[2] - y) < 0.25));
  const any = (pred) => barriers.some((t) => t.points.some((p) => pred(p[0], -p[2])));
  assert.ok(any((x) => x > 240), "the wall away from the tube is drawn");
  assert.ok(any((x) => Math.abs(x - 100) < 1), "the wall on the hill over the bore is drawn");
  // (Open where the ground road crosses it, as any wall.)
  assert.ok(near(142.5, -6) && near(142.5, 6), "the wall 2.5 m off the east face is drawn");
  // The east wall's wings, u 7 to 9 on both sides, drawn; nothing of it between.
  for (const y of [-9, -7, 7, 9]) assert.ok(near(140.3, y), `the east wall's wing drawn at y ${y}`);
  assert.ok(!any((x, y) => Math.abs(x - 140.3) < 0.3 && Math.abs(y) < 6.75), "the east wall drawn inside the face's footprint");
  assert.ok(!any((x, y) => x > 58 && x < 61 && Math.abs(y) < 6.75), "a west wall drawn inside its face's footprint");
  // The slanted one: nothing behind the face's plane across the face's width; its ends past the width drawn.
  for (const y of [-9, 9]) assert.ok(near(59.8 + (0.5 * (y + 9)) / 18, y), `the slanted wall's end drawn at y ${y}`);
  // Past the west opening's inner edge: drawn across the bore.
  // Past the west opening's inner edge: drawn across the bore (a triangle of it spanning the lanes, u −5 to 5).
  assert.ok(barriers.some((t) => t.points.every((p) => Math.abs(p[0] - 67) < 0.3) && Math.min(...t.points.map((p) => -p[2])) < -5 && Math.max(...t.points.map((p) => -p[2])) > 5), "the wall past the opening's reach, over the bore, drawn across it");
});

test("TF1-11c: a face's replaces checked both ways: a wall held and not listed, or listed and not held, refused by name", { timeout: 900_000 }, async () => {
  const unlisted = walled();
  delete unlisted.structures[0].parts[0].ends.end.portal.replaces;
  await refused(unlisted, ["ridge-bore", "w910020", "replaces"], { lattice: "C" });
  const extra = walled();
  extra.structures[0].parts[0].ends.end.portal.replaces = ["w910020", "w910024"];
  await refused(extra, ["ridge-bore", "w910024", "replaces"], { lattice: "C" });
});

// Review F2 (2026-12-10): a ground road ending on a tube's way meets it at a mouth, as at a tunnel's: the survey
// over its first metres is the hillside over the headwall, not the road (covered.mjs, At a tunnel's mouth).
test("TF1-11d: a survey lip in front of a face on a ground road: the road read on its own grade from the mouth", { timeout: 900_000 }, async () => {
  const f = TF1();
  const plain = f.ground;
  // 0.8 m over the east road (12.0) at the survey's grid points x 142 and 144, across the cutting.
  f.ground = (x, y) => (x >= 141.5 && x <= 144.5 && Math.abs(y) <= 8 ? 12.8 : plain(x, y));
  const b = await build(f, { lattice: "C", args: ["--grade"] });
  assert.ok(b.output.includes("structure ridge-bore: tube"), b.output.slice(-3000));
  const roadTop = (p) => Math.max(...groundAt(b, p).filter((g) => g.key?.startsWith("road")).map((g) => g.z));
  for (const x of [141.5, 142, 143, 144]) assert.ok(Math.abs(roadTop([x, 0]) - 12) <= 0.1, `the road at x ${x}: ${roadTop([x, 0])}`);
  assert.ok(b.output.split("\n").some((l) => /^covered: w910003 mouth w910002 /.test(l)), b.output.split("\n").filter((l) => l.startsWith("covered:")).join("\n"));
});

test("TF1-11: refusals that guard the route; a path over the hill neither carried nor listed", { timeout: 900_000 }, async () => {
  const path = (x) => {
    const f = TF1();
    f.ways.w910010 = { tags: { highway: "footway" }, nodes: [[x, -20], [x, 20]] };
    return f;
  };
  await refused(path(63), ["w910010", "ridge-bore", "tube", "station"], { lattice: "C" });
  const a2 = await builds(path(80), { lattice: "C" });
  const s = a2.todo.structures[0];
  assert.ok(!s.roadways.some((r) => r.ways.some((w) => w.key === "w910010")) && !JSON.stringify(s.crosses).includes("w910010"));
  for (const y of [-5, 0, 5]) assert.ok(Math.abs(Math.max(...groundAt(a2, [80, y]).map((g) => g.z)) - bilinear(tf1Ground(), [80, y])) <= 0.05);
  await refused(withPart(TF1(), (part) => (part.section.inner_width_m = 7.6)), ["tube", "bore", "at s "], { lattice: "C" });
  await refused(withPart(TF1(), (part) => (part.levels[0].clear_m = 4.5)), ["tube", "bore", "clear_m", "s 0 to 80"], { lattice: "C" });
  const h = TF1();
  h.structures = [];
  h.profiles = { w910002: () => 11 };
  await refused(h, ["w910002", "profile"], { lattice: "C" });
});

// --- TF2 -------------------------------------------------------------------------

test("TF2-01, TF2-02, TF2-03: TF2 builds; the upper by the guess rule, the lower by its profile; the street over it raises nothing", { timeout: 900_000 }, async () => {
  const b = await tf2();
  const deck = (k) => b.todo.decks.decks.find((x) => x.key === k);
  assert.equal(deck("w930002").structure_file, "stacked-box");
  assert.equal(deck("w930002").status, "guess");
  assert.ok(Math.abs(deck("w930002").drawn_by[0][1][1] - 100) <= 3e-3);
  assert.equal(deck("w930012").drawn_by[0][0], "structure:stacked-box");
  assert.equal(deck("w930012").measurement.source, "profile");
  assert.deepEqual(b.todo.items.filter((i) => i.kind === "tunnel_mouth"), []);
  const listed = JSON.stringify(b.todo.structures);
  assert.ok(!listed.includes("w930010"), "the street in a structure listing");
  assert.equal(deck("w930010"), undefined);
  // The upper and its viaducts on one line between the bench roads' drawn ends; the lower at its profile.
  const roadTop = (x) => Math.max(...groundAt(b, [x, 0]).filter((g) => g.key?.startsWith("road")).map((g) => g.z));
  const [zW, zE] = [roadTop(-40.01), roadTop(140.01)];
  assert.ok(Math.abs(zW - 10) <= 0.05 && Math.abs(zE - 10) <= 0.05, `${zW} ${zE}`);
  const bad = [];
  // (Within 2 m of a viaduct's ground end, the deck's join draws its end row up to 0.05 m over the road: docs/DECKS.md, not the tube's.)
  for (let x = -38; x <= 138; x += 1) {
    const want = zW + ((zE - zW) * (x + 40)) / 180;
    const tops = sample(b, [x, 0.5]).filter((t) => t.facing === "up" && Math.abs(t.z - want) <= 0.1);
    if (tops.length !== 1 || Math.abs(tops[0].z - want) > 1e-3 + 2e-4) bad.push(`x ${x}: ${JSON.stringify(tops)} against ${want}`);
  }
  for (let x = 1; x <= 99; x += 1) {
    const tops = sample(b, [x, -1.5]).filter((t) => t.facing === "up" && Math.abs(t.z - TF2_PROFILE_Z) <= 0.1);
    if (tops.length !== 1 || Math.abs(tops[0].z - TF2_PROFILE_Z) > 1e-3 + 2e-4) bad.push(`lower x ${x}: ${JSON.stringify(tops)}`);
  }
  assert.deepEqual(bad, []);
  // The street at 22 on untouched ground over the box.
  for (const p of [[50, 0], [50, 20], [50, -20]]) assert.ok(Math.abs(Math.max(...groundAt(b, p).map((g) => g.z)) - 22) <= 0.05, `${p}`);
});

test("TF2-04: the levels and the slab between, top down; the slab across the whole inner width", { timeout: 900_000 }, async () => {
  const b = await tf2();
  // The upper's top at s 50 (the guess between the bench roads' read-back heights, about 10.0 to 3 mm).
  const upper = sample(b, [50, 0.5]).find((x) => x.colour === ROAD && Math.abs(x.z - 10) <= 0.01).z;
  for (const p of [[50, 0], [50, -1], [50, 5.5], [50, -5.5]]) {
    const all = sample(b, p);
    const want = [[22, "up", 0.1], [upper + 6, "up"], [upper + 5, "down"], [upper, "up"], [8, "down"], [3, "up"], [1.8, "down"]];
    let k = 0;
    for (const [z, f, tol = 2e-3] of want) {
      while (k < all.length && !(all[k].facing === f && Math.abs(all[k].z - z) <= tol)) k += 1;
      assert.ok(k < all.length, `at ${p}: no ${f} face at ${z} in order: ${JSON.stringify(all.map((x) => [Math.round(x.z * 1000) / 1000, x.facing]))}`);
    }
    // The rooms: nothing between the roof's underside and the upper's top, nor between the slab's down face and the lower's top.
    for (const [lo, hi] of [[upper, upper + 5], [3, 8]]) assert.deepEqual(all.filter((x) => x.z > lo + 2e-3 && x.z < hi - 2e-3), [], `at ${p}: in the room ${lo} to ${hi}`);
  }
});

// The room made to yield by the lower level's clear_m (5.0 + 1.29: the
// lower's room's top at 9.29, as the case's profile raised by 1.29). The
// case raises the lower's profile; measured, the deck planner smooths a
// profile with a step at its ends by up to 0.05 m (docs/DECKS.md), past
// the case's 0.01 m margin, where the clear height moves nothing else.
const roomy = (by) => withPart(TF2(), (part) => (part.levels[0].clear_m = 5 + by));
test("TF2-05: the slab between yields to 0.31 m; at 0.29 m refused", { timeout: 900_000 }, async () => {
  const b = await builds(roomy(1.29), { lattice: "D" });
  const all = sample(b, [50, 0]);
  const upper = all.find((x) => x.facing === "up" && Math.abs(x.z - 10) <= 0.01).z;
  const down = all.find((x) => x.facing === "down" && Math.abs(x.z - 9.29) <= 2e-3);
  assert.ok(down, JSON.stringify(all.map((x) => [x.z, x.facing])));
  const slab = upper - 0.4 - down.z;
  assert.ok(Math.abs(slab - (upper - 0.4 - (TF2_PROFILE_Z + 1.29 + 5))) <= 1e-3 + 2e-4 && Math.abs(slab - 0.31) <= 0.005, `${slab}`);
  const r = await refused(roomy(1.31), ["stacked-box", "bore", "lower", "upper", "at s ", "MIN_SLAB_M"], { lattice: "D" });
  const m = /at s ([\d.]+) is ([\d.]+) m/u.exec(r.output);
  assert.ok(m && Math.abs(Number(m[2]) - 0.29) <= 0.005, r.output.slice(-1500));
});

test("TF2-06: a level under another without its profile refused", { timeout: 900_000 }, async () => {
  const f = TF2();
  delete f.profiles.w930012;
  await refused(f, ["w930012", "profile", "stacked-box"], { lattice: "D" });
});

test("TF2-07: openings only behind the two faces and under their slabs, the plateau's steps in them; the east one's zone in the tile west of x 100, its slab's part east of it", { timeout: 900_000 }, async () => {
  const b = await tf2();
  const listed = b.todo.structures[0].parts[0].openings;
  assert.deepEqual(listed.map((o) => o.end), ["start", "end"]);
  assert.ok(listed[0].s[0] >= -1e-3 && listed[0].s[1] <= 2 + 2 && listed[1].s[0] >= 98 - 2 && listed[1].s[1] <= 100 + 1e-3, JSON.stringify(listed));
  for (const x of [1, 99]) assert.deepEqual(groundAt(b, [x, 0]), [], `the step at x ${x} in its opening`);
  // No ground stands in the roads' room in front of either face (a trench and a bench): no room (PHP-363).
  assert.deepEqual(b.todo.structures[0].parts[0].rooms, []);
  // In front of each face's slab (1 m deep) the ground whole; under it, opened.
  for (const x of [-0.5, 100.5]) assert.deepEqual(groundAt(b, [x, 0]), [], `ground under a face's slab at x ${x}`);
  for (const x of [-1.005, -2, 101.005, 102]) assert.ok(groundAt(b, [x, 0]).length > 0, `a hole in front of a face at x ${x}`);
  const f = frameOf(b.place.lines.get("w930002"));
  const inShell = ([x, y, z]) => {
    const { s, u } = f.at([x, y]);
    return s > 1e-3 && s < f.L - 1e-3 && Math.abs(u) < 6.8 - 1e-3 && z > 1.8 + 1e-3 && z < 16 - 2e-3;
  };
  for (const T of [0, 1, 2]) {
    const inside = [];
    for (const t of trianglesAt(b, T)) for (const tri of t.ground) for (const p of tri.points) if (inShell(p)) inside.push(p);
    assert.deepEqual(inside, [], `T${T}`);
  }
  for (let x = 10; x <= 90; x += 1) assert.ok(Math.abs(Math.max(...groundAt(b, [x, 0]).map((g) => g.z)) - 22) <= 0.05, `x ${x}`);
  // The east opening's zone ends on the tile side at x 100 (its face's plane); the part under the face's slab,
  // x 100 to 101 (1 m deep, the shell's 13.6 m wide), is listed in the tile east of it.
  const east = openingsIn(b, 0).filter((t) => t.openings.some((o) => o.id === "opening:stacked-box:bore:end"));
  assert.equal(east.length, 2, JSON.stringify(east));
  const [west, slab] = east.map((e) => ({ tile: trianglesAt(b, 0).find((t) => t.id === e.tile), area: e.openings.find((o) => o.id === "opening:stacked-box:bore:end").area_m2 })).sort((p, q) => p.tile.rect[0] - q.tile.rect[0]);
  assert.ok(Math.abs(west.tile.rect[2] / 1000 - 100) < 0.01, `the east opening's zone's tile ${west.tile.id} ends at x ${west.tile.rect[2] / 1000}`);
  assert.ok(Math.abs(slab.tile.rect[0] / 1000 - 100) < 0.01 && Math.abs(slab.area - 13.6 * (f.a[0] + f.L + 1 - 100)) < 0.005, `under the slab: ${slab.tile.id}, ${slab.area} m², the way's read-back end at x ${f.a[0] + f.L}`);
});

test("TF2-08: one face at each end, a hole per level the inner width wide, solid between; listed a guess", { timeout: 900_000 }, async () => {
  const b = await tf2();
  const tris = trianglesAt(b, 0).flatMap((t) => [...t.ground, ...t.decks]);
  // A segment along x at (y, z) from x0 to x1: the triangles it meets.
  const hits = (y, z, x0, x1) => tris.filter((t) => {
    const [a, c, d] = t.points;
    // The triangle in the (y, z) plane holds the point; its plane's x there between x0 and x1.
    const den = (c[1] - d[1]) * (a[2] - d[2]) + (d[2] - c[2]) * (a[1] - d[1]);
    if (Math.abs(den) < 1e-12) return false;
    const l1 = ((c[1] - d[1]) * (z - d[2]) + (d[2] - c[2]) * (y - d[1])) / den;
    const l2 = ((d[1] - a[1]) * (z - d[2]) + (a[2] - d[2]) * (y - d[1])) / den;
    const l3 = 1 - l1 - l2;
    if (l1 < 0 || l2 < 0 || l3 < 0) return false;
    const x = l1 * a[0] + l2 * c[0] + l3 * d[0];
    return x >= x0 && x <= x1;
  });
  for (const [x0, x1] of [[-5, 5], [95, 105]]) {
    assert.deepEqual(hits(0, 12.5, x0, x1), [], `the upper's ray at x ${x0} to ${x1}`);
    assert.deepEqual(hits(-1, 5.5, x0, x1), [], `the lower's ray at x ${x0} to ${x1}`);
    assert.ok(hits(0, 15.5, x0, x1).some((t) => t.colour === ORANGE), `the face in the roof's band at x ${x0} to ${x1}`);
    for (const [y, z] of [[5.9, 3.1], [-5.9, 7.9], [5.9, 10.1], [-5.9, 14.9]]) assert.ok(!hits(y, z, x0 < 0 ? -1.5 : 99.5, x0 < 0 ? 0.5 : 101.5).some((t) => t.colour === ORANGE), `the face in a hole at (${y}, ${z})`);
    for (const [y, z] of [[6.5, 5], [-6.5, 12], [0, 9], [5, 8.5]]) assert.ok(hits(y, z, x0 < 0 ? -1.5 : 99.5, x0 < 0 ? 0.5 : 101.5).some((t) => t.colour === ORANGE), `no face at (${y}, ${z})`);
  }
  assert.deepEqual(b.todo.structures[0].parts[0].faces.map((f) => f.evidence), ["guess", "guess"]);
  const edges = holeEdgePoints(b, 0).filter((p) => p[0] > -10 && p[0] < 110 && Math.abs(p[1]) < 10);
  assert.ok(edges.length > 0);
  assert.deepEqual(edges.filter((p) => !(Math.abs(p[1]) <= 8 + 1e-3 && p[2] - 10 >= -9 - 2e-3 && p[2] - 10 <= 7 + 2e-3)), []);
});

// A piece's solids are optional (docs/PIECES.md; pieces.mjs reads `solids ?? []`): a piece of ground only has
// no solid to stand in a shell (the landing gate, 2026-12-10: world-build's piece "west" has none).
test("TF2-09b: a piece without solids stands in no shell", () => {
  assert.deepEqual(piecesInShells([], [{ id: "ground-only", footprint: [[0, 0], [1, 0], [1, 1]], ground: [] }]), []);
});

test("TF2-09: a piece's solid inside a shell refused, naming the piece, its solid, the file and the part", { timeout: 900_000 }, async () => {
  const { piecesInShells } = await import("../pipeline/lib/tube.mjs");
  assert.equal(typeof piecesInShells, "function", "no hand-over check");
  // The tube as planTubes gives it, read back from TF2's build: its frame along y 0 from x 0 to 100, its shell |u| <= 6.8, z 1.8 to 16.
  const section = (s) => ({ s, p: [s, 0], d: [1, 0], n: [0, 1], bottom: 1.8, top: 16 });
  const tube = { file: { id: "stacked-box" }, part: { id: "bore" }, frame: { key: "w930002", line: [[0, 0], [100, 0]] }, ends: [0, 100], H: 6.8, samples: [section(0), section(100)], sectionOf: section };
  const piece = { id: "east-face", solids: [
    { name: "face", colour: "#888888", prism: { ring: [[98.5, 9], [100, 9], [100, -9], [98.5, -9]], bottom: 1.8, top: 17 } },
    { name: "lining", colour: "#888888", prism: { ring: [[96, -6.5], [100, -6.5], [100, -6], [96, -6]], bottom: 1.8, top: 16 } },
    { name: "outside", colour: "#888888", prism: { ring: [[101, -9], [112, -9], [112, -8], [101, -8]], bottom: 3, top: 4 } },
  ] };
  const failures = piecesInShells([tube], [piece]);
  assert.equal(failures.length, 2, failures.join("\n"));
  for (const [k, name] of [[0, "face"], [1, "lining"]]) for (const token of ["east-face", `"${name}"`, "stacked-box", "bore"]) assert.ok(failures[k].includes(token), failures[k]);
});

test("TF2-10: decisions on a carried tunnel's mouths are stale; without them TF2 builds", { timeout: 900_000 }, async () => {
  const before = (place) => {
    for (const key of ["w930002", "w930012"]) {
      const at = key === "w930002" ? [100, 0] : [100, -1];
      const dir = join(place.root, squarePath(squareOfPoints(place.projection, [at])), "spots", `tunnel_mouth.${key}.end`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "decision.json"), JSON.stringify({ spot: `tunnel_mouth:${key}:end`, decision: "accept", size_m: 1, reason: "made up", date: "2026-12-09" }));
    }
  };
  // (A stale decision fails a graded build: unsolved.mjs.)
  const b = await build(TF2(), { lattice: "D", before, args: ["--grade"] });
  assert.notEqual(b.code, 0, b.output.slice(-1500));
  for (const token of ["tunnel_mouth:w930002:end", "tunnel_mouth:w930012:end"]) assert.ok(b.output.includes(token), b.output.slice(-2500));
  assert.match(b.output, /no longer found|stale/u);
  await tf2();
});

// TF2-11 (the owner's review of the island tunnel, 2026-12-10: the sky
// through the hill beside a portal). A level whose way runs against the
// frame's: its roadway's u_m is to the left along its own way, as its slab
// is drawn (decks.mjs slabRows; docs/STRUCTURES.md); the tube planned it
// to the frame's left, so it passed a slab the build then drew through the
// shell's wall, under the hill. The slab the tube plans is the slab drawn:
// past the inner faces refused; inside, drawn there, no ground over any
// roadway's top (drive-check.mjs groundOverSlabs, the see-through check).
const tf2Reversed = (u_m) => {
  const f = TF2();
  f.ways.w930012.nodes = [[100, -1], [50, -1], [0, -1]];
  f.structures[0].roadways[1].u_m = u_m;
  return f;
};
test("TF2-11: a level whose way runs against the frame's: its u_m to its own left, as drawn; through the wall refused, inside drawn there with no ground over a roadway's top", { timeout: 900_000 }, async () => {
  // 2.4 m to its own left, the frame's right: at u -7.898 to 1.102, through the inner face (-6) and the wall (-6.8).
  const through = await build(tf2Reversed(2.4), { lattice: "D" });
  const listed = through.code === 0 ? groundOverSlabs(readBuildSurfaces(through.out, { projection: through.place.projection })) : null;
  assert.notEqual(through.code, 0, `built, its see-through spots: ${JSON.stringify(listed)}`);
  assert.deepEqual(through.written, [], "a refused build writes no tile");
  for (const name of ["level lower (w930012)", "u -7.898 to 1.102", "inner faces at u ±6"]) assert.ok(through.output.includes(name), through.output.slice(-2500));
  // 2.4 m to its own right, the frame's left: at u -3.1 to 5.9, inside: builds.
  const b = await builds(tf2Reversed(-2.4), { lattice: "D" });
  const index = readBuildSurfaces(b.out, { projection: b.place.projection });
  // The lower level's top across the bore at x 50 (the roadway's slab and
  // the shell's floor beside it to the inner faces, one solid): within the
  // shell's outer faces (u ±6.8), nothing of it beyond the wall.
  const lower = [];
  for (let y = -9; y <= 9 + 1e-9; y += 0.05) if (index.at([50, y]).some((q) => q.kind === "deck" && q.up && Math.abs(q.z - TF2_PROFILE_Z) < 0.01)) lower.push(y);
  assert.ok(Math.min(...lower) > -6.85 && Math.max(...lower) < 6.85, `the lower level's top drawn over y ${Math.min(...lower)} to ${Math.max(...lower)}`);
  // No ground over a roadway's top (the roof's top, 16 m, under the hill
  // behind each opening, is listed apart: drive_check see_through).
  const spots = groundOverSlabs(index);
  assert.deepEqual(spots.filter((x) => x.top_m < 15), [], JSON.stringify(spots));
  assert.deepEqual(b.todo.drive_check.see_through.map(({ cell, class: c, ...x }) => x), spots);
  // Each spot classed (the review: a new one shows among the roof's): here all the roof's.
  assert.deepEqual([...new Set(b.todo.drive_check.see_through.map((x) => x.class))], ["roof"]);
  assert.match(b.output, /see-through: \d+ spots? where the drawn ground stands over a slab's top \(roof \d+, approach 0, other 0;/u);
  assert.match(b.output, new RegExp(`see-through: ${spots.length} spots? where the drawn ground stands over a slab's top`, "u"));
});

// TF2-11b: the same with the level running the frame's way (the review: a
// u_m always turned for a level not the frame's passed TF2-11): its own
// left is the frame's left.
const tf2Shifted = (u_m) => {
  const f = TF2();
  f.structures[0].roadways[1].u_m = u_m;
  return f;
};
test("TF2-11b: a level running the frame's way: its u_m to its own left, the frame's; through the wall refused, inside built with no ground over a roadway's top", { timeout: 900_000 }, async () => {
  // 2.4 m to its right (its way at u -1): at u -7.898 to 1.102, through the inner face (-6).
  await refused(tf2Shifted(-2.4), ["level lower (w930012)", "u -7.898 to 1.102", "inner faces at u ±6"], { lattice: "D" });
  // 1.4 m to its left: at u -4.1 to 4.9, inside.
  const b = await builds(tf2Shifted(1.4), { lattice: "D" });
  const spots = groundOverSlabs(readBuildSurfaces(b.out, { projection: b.place.projection }));
  assert.deepEqual(spots.filter((x) => x.top_m < 15), [], JSON.stringify(spots));
});

// The see-through spots by class (the review, 2026-12-10): a tube's roof
// under the hill (inside its shell, at its top); an approach (outside the
// shell, along a level's way or a way meeting it at an end, within the
// shell's half width); anything else other, so a new spot shows.
test("TF2-11c, seeThroughClasses: roof inside the shell at its top; approach along a level's way or one meeting it, outside the shell; other elsewhere", () => {
  const levels = [[[0, 0], [100, 0]], [[100, -1], [0, -1]]].map((line, k) => ({ line, S: [0, 100], clear_m: 5, plan: { stations: [0, 100].map((s) => ({ s, z: 5 * (k + 1) })) } }));
  const tube = { frame: levels[0], ends: [0, 100], H: 6.8, levels, roof: 1 };
  const ways = [{ key: "w1", line: [[-60, -1], [0, -1]] }, { key: "w2", line: [[100, 0], [160, 0]] }, { key: "w3", line: [[-60, 40], [0, 40]] }];
  const classOf = seeThroughClasses([tube], ways);
  assert.equal(classOf({ at: [50, 3], top_m: 16 }), "roof");
  // Inside the shell, not at its top (a slab through the wall): other.
  assert.equal(classOf({ at: [50, 6], top_m: 3 }), "other");
  // Beside the shell along its length (a slab through the wall, out under the hill), within 6.8 m of a level's way: other, not an approach.
  assert.equal(classOf({ at: [50, -7.5], top_m: 3 }), "other");
  // Inside the shell 4 m under its top (an upper level's slab, say): other, not the roof.
  assert.equal(classOf({ at: [50, 2], top_m: 12 }), "other");
  // Outside the shell along a way meeting a level at its end, within 6.8 m: approach; 7 m off: other.
  assert.equal(classOf({ at: [-30, 5], top_m: 3 }), "approach");
  assert.equal(classOf({ at: [130, 6.7], top_m: 3 }), "approach");
  assert.equal(classOf({ at: [130, 7], top_m: 3 }), "other");
  // Along a way meeting nothing of the tube: other.
  assert.equal(classOf({ at: [-30, 40], top_m: 3 }), "other");
  assert.equal(seeThroughClasses([], ways)({ at: [50, 3], top_m: 16 }), "other");
});

// TF2-12 (the re-review): a level's way ending short of the frame's end,
// its slab's edges read on past its end rows MESH_GAP_M (0.5 m) and no
// further: 0.06 m short (the island's lower way at its east portal)
// builds; 1 m short is refused by name.
const tf2Short = (dx) => {
  const f = TF2();
  f.ways.w930012.nodes = [[dx, -1], [50, -1], [100, -1]];
  f.ways.w930011.nodes = [...f.ways.w930011.nodes.slice(0, -1), [dx, -1]];
  return f;
};
test("TF2-12: a level's way ending 0.06 m short of the frame's end builds (its edges read on past its end rows); 1 m short refused by name", { timeout: 900_000 }, async () => {
  await builds(tf2Short(0.06), { lattice: "D" });
  await refused(tf2Short(1), ["level lower (w930012) at s 0", "does not reach across the section", "MESH_GAP_M 0.5 m"], { lattice: "D" });
});

// TF2-13 (the re-review): a level reads its roadway's one drawn stretch;
// none, or two, refused by name (never a TypeError, never the first taken).
test("TF2-13: a level whose roadway has no drawn stretch on its way, or two, is refused by name", () => {
  const plan = { key: "w1", status: "measured", line: [[0, 0], [10, 0]], stations: [{ s: 0, p: [0, 0], z: 0 }, { s: 10, p: [10, 0], z: 0 }] };
  const roadway = { id: "a", ways: [{ key: "w1" }], width_m: 4, u_m: 0, thickness_m: 0.4, clearance_m: 5 };
  const file = { id: "made-up", body: { roadways: [roadway], parts: [{ id: "bore", kind: "tube", along: "a", s: [0, 10], section: { kind: "box", inner_width_m: 6, wall_m: 0.5, invert_m: 0.5 }, levels: [{ roadway: "a", clear_m: 5, top: { roof_m: 1 } }] }] } };
  const stretch = { file, roadway, key: "w1" };
  const run = (owners) => planTubes({ files: [file], plans: [plan], entries: new Map(), owners, groundAt: () => 0 });
  const none = run(new Map());
  assert.ok(none.failures.some((x) => x.includes("level a (w1): 0 drawn stretches of its roadway")), JSON.stringify(none.failures));
  assert.deepEqual(none.tubes, []);
  const two = run(new Map([["w1", [{ stretch, rows: [], from: 0, to: 1 }, { stretch, rows: [], from: 1, to: 2 }]]]));
  assert.ok(two.failures.some((x) => x.includes("level a (w1): 2 drawn stretches of its roadway")), JSON.stringify(two.failures));
  assert.deepEqual(two.tubes, []);
});

test("an authored portal uses its own finish and leaves the other stand-in marked", async () => {
  const f = TF1();
  Object.assign(f.structures[0].parts[0].ends.start.portal, { colour: "#123456", ev: "inferred: fictional concrete headwall" });
  const b = await builds(f, { lattice: "C" });
  assert.deepEqual(b.todo.structures[0].parts[0].faces.map(x => x.colour), ["#123456", "orange (invented)"]);
  const colours = treeTiles(b.out, { T: 0, projection: b.place.projection })
    .flatMap(t => t.decks.flatMap(d => d.triangles.map(tri => tri.colour?.join())));
  assert.ok(colours.includes("18,52,86"));
  assert.ok(colours.includes("255,128,0"));
});
