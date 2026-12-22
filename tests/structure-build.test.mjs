// A structure file end to end (docs/STRUCTURES.md; the reviewer's structure
// cases A1, version 2 as ruled in round 3), on the made-up places of
// tests/fixtures/structures/: built, its carried stations drawn once by its
// roadways and never by the build, the rest drawn by the build; refused by
// name, nothing written, where the file does not fit the map or the plan.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { lineDigest } from "../pipeline/lib/decks.mjs";
import { DECKS_FILE, DECKS_FORMAT, DECK_METHOD_VERSION } from "../pipeline/lib/decks.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileAt, tileBounds, tileId } from "../pipeline/lib/quad-grid.mjs";
import { tilePoint } from "../pipeline/lib/tile-meshes.mjs";
import { squareOfPoints, structureFolderOf, writeDecksFiles } from "../pipeline/lib/world-tree.mjs";
import { writeDeckPlace } from "./fixtures/deck-place.mjs";
import { ORIGIN } from "./fixtures/world-place.mjs";
import { F1_STRUCTURE, F1r, F1rLong, F3, F4, F5r, ROAD_Z, WALK_Z } from "./fixtures/structures/fixtures.mjs";
import { writeStructurePlace } from "./fixtures/structures/structure-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

const run = (args, script = "pipeline/build-slice.mjs") => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

// Builds a fixture; returns { code, output, out, todo, written (tile files), place }.
// The tiles a build wrote: their paths under <out>/tiles (tiles/<root>/t/<L>/<x>/<y>.glb).
const glbsOf = (out) => (existsSync(join(out, "tiles")) ? readdirSync(join(out, "tiles"), { recursive: true }).filter((f) => f.endsWith(".glb")).sort() : []);
async function build(fixture, { lattice = "A", args = [], before = null } = {}) {
  const dir = temporaryDir();
  const place = writeStructurePlace(dir, fixture, { lattice });
  if (before) before(place);
  const out = join(dir, "out");
  const start = tileAt(16,...place.projection.toLonLat([20,70]));
  const b = await run([place.place, out, ...(args.some(a=>a.startsWith("--cells=")) ? [] : [`--start=${tileId(16,start.x,start.y)}`]), ...args]);
  const tiles = glbsOf(out);
  return { ...b, out, place, written: tiles, todo: existsSync(join(out, "todo.json")) && tiles.length ? readJson(join(out, "todo.json")) : null };
}
// A refusal: the build stops, writes no tile, and names every token.
async function refused(fixture, names, options) {
  const b = await build(fixture, options);
  assert.notEqual(b.code, 0, `built: ${b.output.slice(-1500)}`);
  assert.deepEqual(b.written, [], "a refused build writes no tile");
  for (const name of names) assert.ok(b.output.includes(name), `the refusal does not name ${name}: ${b.output.slice(-2000)}`);
  return b;
}
async function builds(fixture, options) {
  const b = await build(fixture, options);
  assert.equal(b.code, 0, b.output.slice(-3000));
  assert.ok(b.written.length > 0);
  return b;
}
const deckOf = (todo, key) => todo.decks.decks.find((d) => d.key === key);
// drawn_by against the case's, its stations to 1 mm (the made-up nodes are
// read back from the map's seven decimals, a few millimetres off).
const drawnByIs = (actual, expected) => {
  assert.equal(actual.length, expected.length, JSON.stringify(actual));
  actual.forEach(([owner, [a, b]], k) => {
    assert.equal(owner, expected[k][0]);
    assert.ok(Math.abs(a - expected[k][1][0]) <= 1e-3 + 1e-9 && Math.abs(b - expected[k][1][1]) <= 1e-3 + 1e-9, `${JSON.stringify(actual)} against ${JSON.stringify(expected)}`);
  });
};
// The metres along a line at each of its points.
const cumulative = (line) => line.reduce((acc, q, k) => [...acc, k ? acc[k - 1] + Math.hypot(q[0] - line[k - 1][0], q[1] - line[k - 1][1]) : 0], []);
const withStructure = (f, edit) => {
  edit(f.structures[0]);
  return f;
};

// A tile level's decks of a build (build's result), read back from the world tree through its place's
// projection (tests/reader.mjs: a deck's triangles in a tile joined by their shared points), as
// { positions, groups: [{ colour, triangles }], quarter (its tile) }.
const decksAt = ({ out, place: { projection } }, T) => treeTiles(out, { T, projection }).flatMap((t) => t.decks.map((d) => {
  const groups = new Map();
  d.triangles.forEach((tri, k) => {
    const c = tri.colour.join();
    if (!groups.has(c)) groups.set(c, { colour: tri.colour, triangles: [] });
    groups.get(c).triangles.push([3 * k, 3 * k + 1, 3 * k + 2]);
  });
  const positions = d.triangles.flatMap((tri) => tri.points);
  // The points a row reads: not those the tile's side cut makes (decks are
  // cut on the tile's sides as the ground is, owner 2026-12-03, D24): a
  // point on a side of the tile (its longitude or latitude a side's, to 1e-9°: the reader decodes it
  // there exactly, from the tile's address) is a cut, not a row.
  const side = tileBounds(t.L, t.x, t.y);
  const onSide = (p) => {
    const [lon, lat] = projection.toLonLat([p[0], -p[2]]);
    return [lon - side.west, lon - side.east, lat - side.south, lat - side.north].some((v) => Math.abs(v) < 1e-9);
  };
  // Each colour's own row points too: the reader joins a tile's triangles
  // that share points into one deck, so a roadway's piece and the build's
  // slab meeting it on a row are one deck there.
  const gs = [...groups.values()].map((g) => ({ ...g, rows: g.triangles.flat().map((v) => positions[v]).filter((p) => !onSide(p)) }));
  return { positions, rows: positions.filter((p) => !onSide(p)), cuts: positions.filter(onSide), groups: gs, quarter: t.id, steps: t.steps.decks };
}));
// Half the 16-bit step (KHR_mesh_quantization; tests/reader.mjs steps) of
// some decks' nodes, per axis of a row point [east, north, up], the largest
// over their tiles: a point read back lies within it of where the build put
// it. Decks are cut on the tile's sides (n = 0, D24), so east is the T0
// tile's width over 65535 (lattice B's about 66.2 m: 1.01 mm) and north its
// height over 65535 (about 76.4 m: 1.17 mm); up, the decks node's own height
// range over 65535 (a few metres here: under 0.1 mm).
const halfSteps = (decks) => [0, 2, 1].map((a) => Math.max(...decks.map((d) => d.steps[a])) / 2);
// Every T0 tile's decks.
const decksOf = (b) => decksAt(b, 0);
// The slab tops over plan point [x, y]: one per deck entry whose upward
// triangles hold it, with its height there.
function topsAt(decks, [x, y]) {
  const out = [];
  decks.forEach((d, k) => {
    for (const g of d.groups) for (const t of g.triangles) {
      const [a, b, c] = t.map((v) => d.positions[v]).map((p) => [p[0], -p[2], p[1]]);
      const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(den) < 1e-12) continue;
      // Upward faces only (the top): counter-clockwise in plan.
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0) continue;
      const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / den;
      const l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / den;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      if (!out.some((o) => o.deck === k)) out.push({ deck: k, z: l1 * a[2] + l2 * b[2] + l3 * c[2], colour: g.colour });
    }
  });
  return out;
}
// The distinct slab tops over plan point p (to 0.1 mm: one slab cut at a
// quarter side shows once), and those within NEAR_M of z (the road there).
const NEAR_M = 0.5;
const distinct = (decks, p, z) => [...new Set(topsAt(decks, p).filter((t) => z == null || Math.abs(t.z - z) <= NEAR_M).map((t) => Math.round(t.z * 10000)))].map((v) => v / 10000);
// Every 1 m along a way's line from s `from` to `to` (s along x from the
// line's first point, at its y), every top there (no other way's slab lies
// on these lines, so each belongs to the way's own slabs): exactly one
// distinct top in `mine`, equal to 1 mm to the one top the build itself
// draws there in `theirs` (the same fixture built without the structure);
// with `colour`, every top in `mine` of that colour (the roadway's, not
// the build's). Returns what differs.
function perMetre(mine, theirs, [x0, y0], from, to, { colour = null } = {}) {
  const bad = [];
  for (let s = from; s <= to; s += 1) {
    const p = [x0 + s, y0];
    const [a, b] = [distinct(mine, p), distinct(theirs, p)];
    if (a.length !== 1 || b.length !== 1 || Math.abs(a[0] - b[0]) > 1e-3 + 1e-9) bad.push(`s ${s}: the structure's tops ${JSON.stringify(a)}, the build's ${JSON.stringify(b)}`);
    const others = colour ? topsAt(mine, p).filter((t) => t.colour.join() !== colour) : [];
    if (others.length) bad.push(`s ${s}: tops of another colour ${JSON.stringify(others)}`);
  }
  return bad;
}
const ROAD = "85,86,90";
const WALK = "138,135,128";
const withColour = (decks, colour) => decks.filter((d) => d.groups.some((g) => g.colour.join() === colour));
const buildDrawn = (decks) => decks.filter((d) => !d.groups.some((g) => [ROAD, WALK].includes(g.colour.join())));
// Each row's centre top (the mean of its top vertices, keyed by x to 1 mm),
// of the vertices within `half` of the line at y0.
function centreTops(decks, y0, half) {
  const byX = new Map();
  for (const d of decks) for (const p of d.rows) {
    if (Math.abs(-p[2] - y0) > half + 0.01) continue;
    const k = Math.round(p[0] * 1000);
    if (!byX.has(k)) byX.set(k, []);
    byX.get(k).push(p);
  }
  return new Map([...byX].map(([k, ps]) => {
    const top = ps.filter((p) => p[1] >= Math.max(...ps.map((q) => q[1])) - 0.15);
    return [k, top.reduce((n, p) => n + p[1], 0) / top.length];
  }));
}
// The plan of a way as todo.json lists it, without who draws it (a
// carried way's structure_file and drawn_by).
const planOf = (todo, key) => {
  const { structure_file: _f, drawn_by: _d, text: _t, ...rest } = deckOf(todo, key);
  return rest;
};

test("A1-01, A1-34, A1-35, A1-36: F1r builds; every carried station drawn once by its roadway, never by the build; the plan as without the structure; heights only from the plan", { timeout: 900_000 }, async () => {
  const b = await builds(F1r());
  const without = await builds({ ...F1r(), structures: [] });
  assert.equal(b.todo.structures[0].id, "girder-crossing");
  // A1-01: status and structure as the build lists them without the
  // structure (the plan's status, the way's structure reason); the file
  // in structure_file, who draws what in drawn_by.
  for (const key of ["w900101", "w900102"]) {
    const [d, w] = [deckOf(b.todo, key), deckOf(without.todo, key)];
    assert.deepEqual([d.status, d.structure, d.structure_file], [w.status, w.structure, "girder-crossing"], key);
    assert.equal(d.status, "measured", key);
    assert.equal(d.planned, undefined, key);
    assert.equal(w.structure_file, undefined, key);
    assert.equal(w.drawn_by, undefined, key);
  }
  drawnByIs(deckOf(b.todo, "w900101").drawn_by, [["structure:girder-crossing", [0, 119.997]]]);
  // A1-34: exactly one deck top at the plan's height every 1 m along each carried line, in the roadway's colour.
  const decks = decksOf(b);
  assert.deepEqual(topsAt(decks, [60.25, 0]).map((t) => t.colour), [[0x55, 0x56, 0x5a]]);
  assert.deepEqual(topsAt(decks, [60.25, 6.1]).map((t) => t.colour), [[0x8a, 0x87, 0x80]]);
  // The road slab 9 m wide (not the way's 10): a top at 4.4 m off its line, none at 4.6.
  assert.equal(topsAt(decks, [60.25, 4.4]).length, 1);
  assert.equal(topsAt(decks, [60.25, -4.6]).length, 0);
  // Its own thickness: 0.4 m for the road, 0.2 m for the walk, at every row.
  for (const [colour, thick] of [["85,86,90", 0.4], ["138,135,128", 0.2]]) {
    const byX = new Map();
    for (const d of decks) if (d.groups.some((g) => g.colour.join() === colour)) for (const p of d.positions) byX.set(Math.round(p[0] * 1000), [...(byX.get(Math.round(p[0] * 1000)) ?? []), p[1]]);
    for (const [x, ys] of byX) assert.equal(Math.round((Math.max(...ys) - Math.min(...ys)) * 1000) / 1000, thick, `${colour} at x ${x / 1000}`);
  }

  // A1-35: the plan exactly as the build's without the structure, at the ways' own widths.
  for (const key of ["w900101", "w900102"]) assert.deepEqual(planOf(b.todo, key), planOf(without.todo, key), key);
  assert.deepEqual([deckOf(b.todo, "w900101").width_m, deckOf(b.todo, "w900102").width_m], [10, 2]);
  assert.equal(without.todo.structures, undefined);

  // A1-34: every 1 m along each carried line, s 1 to 119, one distinct top,
  // the build's own drawn top there without the structure.
  const y0 = b.place.lines.get("w900101")[0][1];
  const yw = b.place.lines.get("w900102")[0][1];
  const theirs = decksOf(without);
  assert.deepEqual(perMetre(decks, theirs, [0, y0], 1, 119, { colour: ROAD }), []);
  assert.deepEqual(perMetre(decks, theirs, [0, yw], 1, 119, { colour: WALK }), []);

  // A1-36: the road's profile 0.5 m higher. Heights only from the plan: (a)
  // each row's shift equals the build's own slab's shift; (b) each row is the
  // build's own drawn top at that station; (c) the walk unchanged; (d) the
  // joins as the build lists them, both ends joined.
  const raised = () => {
    const f = F1r();
    f.profiles.w900101 = (s) => ROAD_Z(s) + 0.5;
    return f;
  };
  const r = await builds(raised());
  const rWithout = await builds({ ...raised(), structures: [] });
  const [m0, m1] = [centreTops(withColour(decks, ROAD), y0, 4.5), centreTops(withColour(decksOf(r), ROAD), y0, 4.5)];
  const [t0, t1] = [centreTops(buildDrawn(theirs), y0, 5), centreTops(buildDrawn(decksOf(rWithout)), y0, 5)];
  let rows = 0;
  for (const [k, z] of m0) {
    if (k < 1000 || k > 119000) continue;
    assert.ok(t0.has(k) && m1.has(k) && t1.has(k), `a row at x ${k / 1000} in all four builds`);
    assert.ok(Math.abs(z - t0.get(k)) <= 1e-3, `(b) at x ${k / 1000}: the structure's ${z}, the build's ${t0.get(k)}`);
    assert.ok(Math.abs(m1.get(k) - t1.get(k)) <= 1e-3, `(b) raised, at x ${k / 1000}: the structure's ${m1.get(k)}, the build's ${t1.get(k)}`);
    assert.ok(Math.abs((m1.get(k) - z) - (t1.get(k) - t0.get(k))) <= 1e-3, `(a) at x ${k / 1000}: the structure moved ${m1.get(k) - z}, the build ${t1.get(k) - t0.get(k)}`);
    rows += 1;
  }
  assert.ok(rows >= 59, `rows: ${rows}`);
  // Every vertex's plan unchanged, tile by tile: each tile's road deck's
  // plan points, sorted (the world tree's writer orders a tile's triangles
  // its own way, so the raised build lists the same points in another
  // order: measured, 857 of 1500 at the same index, the sorted lists equal).
  const planPoints = (ds) => ds.map((d) => [d.quarter, d.positions.map((p) => [p[0], p[2]]).sort((u, v) => u[0] - v[0] || u[1] - v[1])]);
  const [road0, road1] = [planPoints(withColour(decks, ROAD)), planPoints(withColour(decksOf(r), ROAD))];
  assert.equal(road0.length, road1.length);
  road0.forEach(([tile, ps], k) => {
    assert.equal(road1[k][0], tile);
    assert.equal(road1[k][1].length, ps.length, `${tile}: the vertices`);
    ps.forEach((p, m) => assert.deepEqual(road1[k][1][m], p, `${tile} vertex ${m} (sorted): plan x and y unchanged`));
  });
  // (c) The walk unchanged, tile by tile: its points (of its triangles, in
  // whatever deck the reader joins them into), sorted. Their plan the same
  // to the bit (the same tiles, the same grid: decks n = 0, each T0 tile's
  // width and height over 65535); their heights within half a step of each
  // build's tile, up (each tile's decks node quantizes heights over its own
  // range, which the road's raise changes: that range over 65535 a step).
  // The heights, read back through two separate roundings, catch only an
  // error larger than the two half-steps added together.
  const walkPoints = (ds) => {
    const byTile = new Map();
    for (const d of ds) for (const g of d.groups.filter((x) => x.colour.join() === WALK)) {
      if (!byTile.has(d.quarter)) byTile.set(d.quarter, { step: d.steps[1], points: [] });
      byTile.get(d.quarter).points.push(...g.triangles.flat().map((v) => d.positions[v]));
    }
    return [...byTile].sort(([a], [b]) => (a < b ? -1 : 1)).map(([tile, { step, points }]) => ({ tile, step, points: points.sort((u, v) => u[0] - v[0] || u[2] - v[2] || u[1] - v[1]) }));
  };
  const [walk0, walk1] = [walkPoints(decks), walkPoints(decksOf(r))];
  assert.ok(walk0.length > 0 && walk0.every((t) => t.points.length > 0), "(c) a walk read");
  assert.deepEqual(walk1.map((t) => [t.tile, t.points.map((p) => [p[0], p[2]])]), walk0.map((t) => [t.tile, t.points.map((p) => [p[0], p[2]])]), "(c) the walk's plan unchanged");
  const walkOff = walk0.flatMap((t, k) => t.points.map((p, m) => Math.abs(walk1[k].points[m][1] - p[1]) - (t.step + walk1[k].step) / 2)).filter((v) => v > 1e-9);
  assert.deepEqual(walkOff, [], "(c) the walk's heights unchanged, to half a step of each build's tile");
  const joins = (todo) => deckOf(todo, "w900101").lists.joins.map((j) => [j.end, j.status, j.road_m, j.deck_m]);
  assert.deepEqual(joins(r.todo), joins(rWithout.todo));
  assert.deepEqual(joins(r.todo), [["start", "joined", 10, 10.5], ["end", "joined", 12.4, 12.9]]);
});

test("A1-02 to A1-08, A1-18 to A1-20: the file's own form refused by the build, nothing written", { timeout: 900_000 }, async () => {
  const f = (edit) => withStructure(F1r(), edit);
  await refused(f((s) => (s.roadways[0].lanes = 2)), ["girder-crossing", "roadways", "lanes"]);
  await refused(f((s) => (s.version = 2)), ["girder-crossing", "version", "2"]);
  await refused(f((s) => (s.format = "world-harness/piece")), ["girder-crossing", "format"]);
  await refused(f((s) => delete s.roadways[1].ev), ["girder-crossing", "walk", "width_m"]);
  await refused(f((s) => (s.roadways[1].ev_by = { colour: "seen: p1" })), ["walk", "colour"]);
  await refused(f((s) => (s.roadways[1].ev = "estimated: by eye")), ["walk", "estimated"]);
  await refused(f((s) => (s.roadways[1].ev = "seen:")), ["walk"]);
  await refused(f((s) => s.parts.push({ id: "t1", kind: "tower", colour: "#000000", ev: "guess: x" })), ["t1", "tower"]);
  await refused(f((s) => s.parts.push({ id: "c1", kind: "cable", colour: "#000000", ev: "guess: x" })), ["c1", "cable", "span"]);
  await refused(f((s) => delete s.roadways[1].clearance_m), ["walk", "clearance_m"]);
});

test("A1-19b: F1 itself (its parts) refused in this step, the A2 kinds with their step", { timeout: 900_000 }, async () => {
  const f = withStructure(F1r(), (s) => {
    s.panels = { girder: [{ s: [0, 120], length_m: 6.0, ev: "seen: made-up photo p3" }] };
    s.parts = [{ id: "girder-n", kind: "sweep", s: [0, 120], base: { under: "road" }, section: [[3.2, 0], [4.2, 0], [4.2, -2.0], [3.2, -2.0]], step: "panels:girder", colour: "#6b7a6e", far: "bounds", ev: "seen: made-up photo p2", ev_by: { section: "inferred: depth from p2" } }];
  });
  await refused(f, ["girder-n", "sweep", "A2"]);
});

test("A1-09, A1-10: a file written against another map refused (its line digest, a way the map lacks)", { timeout: 900_000 }, async () => {
  // The digest of w900101's line as it was, the node at x 60 then moved 0.1 m.
  const first = writeStructurePlace(temporaryDir(), F1r());
  const moved = withStructure(F1r(), (s) => (s.roadways[0].ways[0].line_digest = lineDigest(first.lines.get("w900101"))));
  moved.ways.w900101.nodes[3] = [60, 0.1];
  await refused(moved, ["girder-crossing", "w900101", "line"]);
  await refused(withStructure(F1r(), (s) => (s.roadways[1].ways[0].key = "w900199")), ["w900199"]);
});

test("A1-11, A1-12, A1-12b: one owner a station; two files on disjoint ranges of one way", { timeout: 900_000 }, async () => {
  await refused(withStructure(F1r(), (s) => (s.roadways[1].ways[0].key = "w900101")), ["w900101", "road", "walk"]);
  const copy = F1r();
  copy.structures.push({ ...F1_STRUCTURE(), id: "girder-copy" });
  await refused(copy, ["w900101", "girder-crossing", "girder-copy"]);
  // A1-12b: girder-crossing carries s 0 to 120, girder-east 120 to 200.
  const two = withStructure(F1rLong(), (s) => {
    s.roadways[0].ways[0].s = [0, 120];
    s.roadways.splice(1, 1);
  });
  delete two.profiles.w900102;
  delete two.ways.w900102;
  two.profiles.w900101 = ROAD_Z;
  two.structures.push({ ...F1_STRUCTURE(), id: "girder-east", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900101", line_digest: "<digest>", s: [120, 200] }] }] });
  const b = await builds(two);
  const d = deckOf(b.todo, "w900101");
  drawnByIs(d.drawn_by, [["structure:girder-crossing", [0, 120]], ["structure:girder-east", [120, 199.995]]]);
  assert.deepEqual(d.structure_file, ["girder-crossing", "girder-east"]);
  const w = await builds({ ...two, structures: [] });
  assert.deepEqual([d.status, d.structure], [deckOf(w.todo, "w900101").status, deckOf(w.todo, "w900101").structure]);
  assert.equal(d.status, "measured");
  assert.deepEqual(perMetre(decksOf(b), decksOf(w), [0, b.place.lines.get("w900101")[0][1]], 1, 199), []);
});

test("A1-13, A1-43, A1-44, A1-45: stretches end to end in order; a fork inside a carried stretch refused; a branch at its end, or a range stopping before the fork, the build's ordinary join", { timeout: 900_000 }, async () => {
  await refused(F4([{ key: "w900402" }, { key: "w900401" }]), ["road", "w900402", "w900401"]);
  await refused(F4([{ key: "w900401" }, { key: "w900402" }]), ["road", "w900403", "fork"]);
  const b = await builds(F4([{ key: "w900401" }]));
  const w401 = deckOf(b.todo, "w900401");
  assert.deepEqual([w401.status, w401.structure_file], ["measured", "chain-crossing"]);
  drawnByIs(w401.drawn_by, [["structure:chain-crossing", [0, 99.998]]]);
  for (const key of ["w900402", "w900403"]) {
    assert.equal(deckOf(b.todo, key).status, "measured", `${key} drawn by the build`);
    assert.equal(deckOf(b.todo, key).drawn_by, undefined);
    assert.equal(deckOf(b.todo, key).structure_file, undefined);
  }
  await builds(F4([{ key: "w900401", s: [0, 90] }]));
});

test("A1-14, A1-16, A1-17: a ground road carried, a landmark on a carried way, a folder in the wrong square, refused by name", { timeout: 900_000 }, async () => {
  await refused(withStructure(F1r(), (s) => (s.roadways[1].ways[0].key = "w900090")), ["w900090", "not a structure way"]);
  await refused({ ...F1r(), landmarks: ["w900101"] }, ["w900101", "landmark", "girder-crossing"]);
  const wrong = F1r();
  wrong.structures[0].square = "16/14568/43694";
  const b = await refused(wrong, ["girder-crossing", "square"]);
  assert.match(b.output, /is in the wrong square: .* the square 16\/14567\/43694; move it to 16\/14567\/43694\/structures\/girder-crossing/u);
});

test("A1-21, A1-22, A1-46: a carried way's map line on its own surface; each roadway's slab along its own way's drawn line", { timeout: 900_000 }, async () => {
  await refused(withStructure(F1r(), (s) => (s.roadways[1].u_m = 0.6)), ["walk", "w900102"]);
  const b = await builds(withStructure(F1r(), (s) => (s.roadways[1].u_m = 0.4)));
  // The walk's slab is the build's own walk slab moved 0.4 m left (north, as
  // it runs east): its top at every 1 m, across it, equals the build's 0.4 m
  // south of there; nothing of it 0.05 m outside its moved edges.
  const w = await builds({ ...F1r(), structures: [] });
  const yw = b.place.lines.get("w900102")[0][1];
  const [mine, theirs] = [withColour(decksOf(b), WALK), buildDrawn(decksOf(w))];
  const bad = [];
  for (let x = 1; x <= 119; x += 1) for (const d of [-0.95, -0.5, 0, 0.5, 0.95]) {
    const [a1, b1] = [distinct(mine, [x, yw + 0.4 + d], WALK_Z(x)), distinct(theirs, [x, yw + d], WALK_Z(x))];
    if (a1.length !== 1 || b1.length !== 1 || Math.abs(a1[0] - b1[0]) > 1e-3 + 1e-9) bad.push(`x ${x}, ${d}: ${a1} against ${b1}`);
  }
  assert.deepEqual(bad, []);
  for (const x of [10.5, 60.5, 110.5]) {
    assert.equal(distinct(mine, [x, yw + 0.4 - 1.05], WALK_Z(x)).length, 0, `${x}: nothing south of its moved edge`);
    assert.equal(distinct(mine, [x, yw + 0.4 + 1.05], WALK_Z(x)).length, 0, `${x}: nothing north of its moved edge`);
  }
  // A1-46: the lower road slides 20 m off the frame's axis: its slab follows
  // its own line. Every 1 m along w900502's drawn line, at the line and
  // across it (inside and just outside the 12 m slab, the way's own width
  // too), every distinct top equals, to 1 mm, the build's own without the
  // structure (the upper slab, where it lies over the lower line, in both);
  // the lower slab's tops are the structure's.
  const f5 = await builds(F5r());
  const f5w = await builds({ ...F5r(), structures: [] });
  const [mine5, theirs5] = [decksOf(f5), decksOf(f5w)];
  assert.equal(deckOf(f5w.todo, "w900502").width_m, 12);
  const line = f5.place.lines.get("w900502");
  const S = cumulative(line);
  const wrong = [];
  let lowerSeen = 0;
  for (let s1 = 1; s1 <= S.at(-1) - 1; s1 += 1) {
    const k = Math.max(1, S.findIndex((x) => x >= s1));
    const t = (s1 - S[k - 1]) / (S[k] - S[k - 1]);
    const [a, c] = [line[k - 1], line[k]];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const n = [-(c[1] - a[1]) / len, (c[0] - a[0]) / len];
    for (const d of [-6.2, -5.5, -3, 0, 3, 5.5, 6.2]) {
      const q = [a[0] + t * (c[0] - a[0]) + d * n[0], a[1] + t * (c[1] - a[1]) + d * n[1]];
      const [m, w] = [distinct(mine5, q), distinct(theirs5, q)];
      if (m.length !== w.length || m.some((z, j) => Math.abs(z - w[j]) > 1e-3 + 1e-9)) wrong.push(`s ${s1}, ${d} off: ${JSON.stringify(m)} against ${JSON.stringify(w)}`);
      const low = topsAt(mine5, q).filter((top) => Math.abs(top.z - 22) < 1);
      if (Math.abs(d) < 6 && (low.length === 0 || low.some((top) => top.colour.join() !== ROAD))) wrong.push(`s ${s1}, ${d} off: the lower tops ${JSON.stringify(low)}, not the structure's alone`);
      lowerSeen += low.length > 0;
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(lowerSeen >= 5 * 190, `lower tops seen: ${lowerSeen}`);
});

test("A1-30 to A1-33, A1-37, A1-38: the two-way check", { timeout: 900_000 }, async () => {
  const beside = (z) => {
    const f = F1r();
    f.ways.w900104 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[0, -4.5], [120, -4.5]] };
    f.profiles.w900104 = z;
    return f;
  };
  await refused(beside(ROAD_Z), ["w900104", "girder-crossing"]);
  // A1-31: 1.5 m over the roadway, within SAME_ROAD_M: refused as the same road, to be carried.
  await refused(beside((s) => 11.5 + 0.02 * s), ["w900104", "borne"]);
  await refused(beside((s) => 12.5 + 0.02 * s), ["w900104", "crosses"]);
  const listed = withStructure(beside((s) => 17.5 + 0.02 * s), (s) => s.crosses.push("w900104"));
  const b = await builds(listed);
  assert.equal(deckOf(b.todo, "w900104").status, "measured");
  assert.equal(deckOf(b.todo, "w900104").drawn_by, undefined);
  const far = withStructure(F1r(), (s) => s.crosses.push("w900103"));
  far.ways.w900103 = { tags: { highway: "primary", bridge: "yes" }, nodes: [[60, -200], [60, -150]] };
  await refused(far, ["w900103", "crosses"]);
  // A1-37: a street on the valley floor under the bridge: neither carried nor listed.
  const street = F1r();
  street.ways.w900092 = { tags: { highway: "residential" }, nodes: [[60, -30], [60, 30]] };
  const s = await builds(street);
  assert.equal(deckOf(s.todo, "w900092"), undefined);
  assert.deepEqual(s.todo.structures[0].crosses, []);
  // A1-38: a service road on a bench at the road's height, in its strip.
  const bench = F1r();
  bench.ground = (x, y) => (y <= -4 && x >= 0 && x <= 60 ? 10 + 0.02 * x : F1r().ground(x, y));
  bench.ways.w900107 = { tags: { highway: "service" }, nodes: [[0, -4.6], [60, -4.6]] };
  await refused(bench, ["w900107", "girder-crossing"]);
});

test("A1-40, A1-40b, A1-41, A1-42: a roadway carries a station range; the build draws the rest; one shared row; the width step listed", { timeout: 900_000 }, async (t) => {
  const ranged = (s, width = 9) => withStructure(F1rLong(), (st) => {
    st.roadways[0].ways[0].s = s;
    st.roadways[0].width_m = width;
  });
  const b = await builds(ranged([0, 120]));
  const d = deckOf(b.todo, "w900101");
  drawnByIs(d.drawn_by, [["structure:girder-crossing", [0, 120]], ["build", [120, 199.995]]]);
  assert.equal(d.status, "measured");
  assert.deepEqual(b.todo.structures[0].handovers, [{ way: "w900101", s: 120, structure_width_m: 9, build_width_m: 10 }]);
  const decks = decksOf(b);
  // The row at s 120: the structure's last and the build's first share the line point and the heights across.
  // s 120 along the way's line as the build reads it (the made-up nodes read back from the map's seven
  // decimals, a few millimetres off x = s).
  const S = cumulative(b.place.lines.get("w900101"));
  const k = S.findIndex((v) => v >= 120);
  const [p0, p1] = [b.place.lines.get("w900101")[k - 1], b.place.lines.get("w900101")[k]];
  const x120 = p0[0] + ((120 - S[k - 1]) / (S[k] - S[k - 1])) * (p1[0] - p0[0]);
  const rowAt = (colour) => decks.filter((x) => x.groups.some((g) => (g.colour.join() === "85,86,90") === colour)).flatMap((x) => x.positions.map((p) => Object.assign([...p], { steps: x.steps }))).filter((p) => Math.abs(p[0] - x120) < 1e-3 && Math.abs(p[2]) < 6);
  const [mine, theirs] = [rowAt(true), rowAt(false)];
  assert.ok(mine.length > 0 && theirs.length > 0, "both slabs have a row at s 120");
  const topOf = (rows) => Math.max(...rows.map((p) => p[1]));
  assert.ok(Math.abs(topOf(mine) - topOf(theirs)) <= 1e-3, `${topOf(mine)} ${topOf(theirs)}`);
  // Their half widths about the way's line (read back from the map, a few
  // millimetres off y 0; its north at the row, s 120): each within half a
  // 16-bit step north of the tile holding its outermost point
  // (tests/reader.mjs steps: the writer's own quantization of that tile's
  // decks), what 16 bits hold.
  const line = b.place.lines.get("w900101");
  const k120 = line.findIndex((p, k) => k > 0 && p[0] >= 120);
  const [la, lb] = [line[k120 - 1], line[k120]];
  const y0 = la[1] + ((120 - la[0]) / (lb[0] - la[0])) * (lb[1] - la[1]);
  t.diagnostic(`A1-40: the way's line from ${la.map((v) => v.toFixed(6))} to ${lb.map((v) => v.toFixed(6))}; at s 120 north ${y0.toFixed(6)} (its first point ${line[0][1].toFixed(6)})`);
  // The edge's vertex goes through two roundings: deckMesh's 0.1 mm, then
  // the tile stage's whole millimetre (tilePoint), both on z = -north, where
  // a half rounds up (y0 + 4.5 = 4.494531: -4.4945, then -4.494, measured);
  // each edge is read against that point.
  for (const [rows, want] of [[mine, 4.5], [theirs, 5]]) {
    const edge = rows.reduce((m, p) => (-p[2] > -m[2] ? p : m));
    const drawn = -tilePoint([0, 0, Math.round(-(y0 + want) * 10000) / 10000])[2];
    const half = edge.steps[2] / 2;
    t.diagnostic(`A1-40 half width ${want} m: its edge read at north ${(-edge[2]).toFixed(6)}, drawn at ${drawn}: off ${(Math.abs(-edge[2] - drawn) * 1000).toFixed(3)} mm, half a step ${(half * 1000).toFixed(3)} mm`);
    assert.ok(Math.abs(-edge[2] - drawn) <= half + 1e-9, `half width ${want} m: its edge read at north ${-edge[2]}, drawn at ${drawn}: more than half a step north (${half} m) off`);
  }
  // A1-40b: at the way's own width the same vertices, nothing listed.
  const same = await builds(ranged([0, 120], 10));
  assert.deepEqual(same.todo.structures[0].handovers, []);
  const sd = decksOf(same);
  // The shared row at s 120 (x120 above: the same map, so the same line).
  const tops = (colour) => sd.filter((x) => x.groups.some((g) => (g.colour.join() === "85,86,90") === colour)).flatMap((x) => x.positions).filter((p) => Math.abs(p[0] - x120) < 1e-3 && p[1] > ROAD_Z(120) - 0.1).map((p) => p.map((v) => Math.round(v * 1000)).join()).sort();
  assert.ok(tops(true).length > 0, "the structure's slab has its row at s 120");
  assert.deepEqual(tops(true), tops(false));
  await refused(ranged([0, 121]), ["w900101", "121"]);
  await refused(ranged([0, 220]), ["w900101", "220"]);
  // Every 1 m along s 1 to 199, one distinct top, the build's own drawn top there without the structure.
  const w = await builds({ ...ranged([0, 120]), structures: [] });
  assert.deepEqual(perMetre(decks, decksOf(w), [0, y0], 1, 199), []);
});

test("A1-39: two carried ways overlapping at their own widths keep the plan's overlap tilt; the structure draws the plan", { timeout: 900_000 }, async () => {
  const close = () => {
    const f = F1r();
    f.ways.w900102.nodes = f.ways.w900102.nodes.map(([x]) => [x, 5.6]);
    return f;
  };
  const b = await builds(close());
  const without = await builds({ ...close(), structures: [] });
  for (const key of ["w900101", "w900102"]) assert.deepEqual(planOf(b.todo, key), planOf(without.todo, key), key);
  assert.ok(deckOf(b.todo, "w900102").lists.overlaps.length > 0, "the plan holds the overlap");
  // Where both the structure's slab and the build's own slab (without the
  // structure) cover a plan point, their tops agree to 1 mm: the road at 9 m
  // inside the build's 10 m, the walk at 2 m on the build's 2 m; sampled
  // across each slab on every station row (x 2 to 118). Between rows each
  // slab is its own triangulation of the plan at its own width (docs/STRUCTURES.md).
  const xs = Array.from({ length: 59 }, (_, k) => 2 + 2 * k);
  const y0 = b.place.lines.get("w900101")[0][1];
  const yw = b.place.lines.get("w900102")[0][1];
  const theirs = buildDrawn(decksOf(without));
  const bad = [];
  let both = 0;
  for (const [colour, y, z, half] of [[ROAD, y0, ROAD_Z, 4.4], [WALK, yw, WALK_Z, 0.95]]) {
    const mine = withColour(decksOf(b), colour);
    for (const x of xs) for (let d = -half; d <= half + 1e-9; d += half / 4) {
      const p = [x, y + d];
      const [m, t] = [distinct(mine, p, z(x)), distinct(theirs, p, z(x))];
      if (m.length === 0 || t.length === 0) continue;
      both += 1;
      // The build's two slabs overlap here: its tops of both ways; the structure's slab of this way.
      if (!t.some((v) => m.every((u) => Math.abs(u - v) <= 1e-3 + 1e-9))) bad.push(`${colour === ROAD ? "road" : "walk"} at x ${x}, ${Math.round(d * 1000) / 1000} off its line: ${m} against ${t}`);
    }
  }
  assert.ok(both > 500, `points compared: ${both}`);
  assert.deepEqual(bad, []);
  // Then the road raised 0.5 m: the walk's change equals the build's own walk's change (its tilt flips, as the build's plan flips it).
  const raised = () => {
    const f = close();
    f.profiles.w900101 = (s1) => ROAD_Z(s1) + 0.5;
    return f;
  };
  const [r, rw] = [await builds(raised()), await builds({ ...raised(), structures: [] })];
  const change = [];
  // Sampled where the build's own road slab (to 5 m off its line) does not also cover the walk.
  for (let x = 1; x <= 119; x += 1) for (const d of [-0.5, 0, 0.95]) {
    const p = [x, yw + d];
    const at = (decks0) => distinct(decks0, p, WALK_Z(x));
    const [m0, m1] = [at(withColour(decksOf(b), WALK)), at(withColour(decksOf(r), WALK))];
    // The build's walk alone: the top nearest the walk's own height.
    const near = (zs) => zs.reduce((u, v) => (Math.abs(v - WALK_Z(x)) < Math.abs(u - WALK_Z(x)) ? v : u));
    const [t0, t1] = [near(at(buildDrawn(decksOf(without)))), near(at(buildDrawn(decksOf(rw))))];
    if (m0.length !== 1 || m1.length !== 1 || Math.abs((m1[0] - m0[0]) - (t1 - t0)) > 1e-3 + 1e-9) change.push(`x ${x}, ${d}: the structure's walk moved ${m1[0] - m0[0]}, the build's ${t1 - t0}`);
  }
  assert.deepEqual(change, []);
  // The walk's tilt across, at x 60, flips sign (measured by the author: -0.019 to +0.019).
  const tilt = (decks0) => distinct(decks0, [60, yw - 0.95], WALK_Z(60))[0] - distinct(decks0, [60, yw], WALK_Z(60))[0];
  assert.ok(tilt(withColour(decksOf(b), WALK)) < -0.01 && tilt(withColour(decksOf(r), WALK)) > 0.01, `${tilt(withColour(decksOf(b), WALK))} ${tilt(withColour(decksOf(r), WALK))}`);
});

test("A1-49: a roadway wider than its way changes neither the reading nor the plan; its slab drawn at its own width", { timeout: 900_000 }, async () => {
  const wide = () => {
    const f = withStructure(F1r(), (s) => {
      s.roadways.splice(1, 1);
      s.roadways[0].width_m = 20;
    });
    delete f.ways.w900102;
    delete f.profiles.w900102;
    delete f.profiles.w900101;
    return f;
  };
  // A decks file reading w900101's deck at its own 10 m width (as the derive step writes one).
  const before = ({ root, lines, projection }) => {
    const line = lines.get("w900101");
    const stations = [];
    for (let s = 0; s < 120; s += 2) stations.push(s);
    stations.push(120.003);
    const body = { format: DECKS_FORMAT, version: 1, place: "structure-test", square: squareOfPoints(projection, line), survey: { id: "MADE_UP", flown: "2024-01-01", vertical_datum: "NAVD88", credit: "made up" }, method: { version: DECK_METHOD_VERSION },
      station_fields: ["s", "deck_returns", "deck_m", "deck_p10_m", "deck_p90_m", "ground_returns", "ground_m"], checks: {},
      decks: [{ source_key: "w900101", line_digest: lineDigest(line), width_m: 10, corridor_m: 15, stations: stations.map((s) => { const z = Math.round(ROAD_Z(s) * 1000) / 1000; return [s, 400, z, z - 0.02, z + 0.02, 0, null]; }), unseen: [], unchecked_sources: [], beyond: [] }] };
    assert.deepEqual(writeDecksFiles(join(root,"selections/structure-test"), [body], { placeSquares: new Set([body.square]) }).failures, []);
    decksFiles.set(root, readdirSync(root, { recursive: true }).filter((f) => f.split("/").at(-1) === DECKS_FILE).map((f) => [f, readFileSync(join(root, f))]));
  };
  const decksFiles = new Map();
  const b = await builds(wide(), { before });
  const without = await builds({ ...wide(), structures: [] }, { before });
  assert.deepEqual(planOf(b.todo, "w900101"), planOf(without.todo, "w900101"));
  // The reading used as written, at the way's own width: read, not refused
  // as changed; the decks file on disk records 10 m and is the bytes written.
  const d = deckOf(b.todo, "w900101");
  assert.deepEqual([d.status, d.width_m, d.measurement.read, d.measurement.unread, d.measurement.source ?? null], ["measured", 10, true, null, null]);
  assert.deepEqual(b.todo.decks.files, without.todo.decks.files);
  const written = decksFiles.get(b.place.root);
  assert.equal(written.length, 1, "one decks file written");
  for (const [f, bytes] of written) {
    const now = readFileSync(join(b.place.root, f));
    assert.ok(now.equals(bytes), `${f} unchanged by the build`);
    const entry = JSON.parse(now.toString()).decks.find((x) => x.source_key === "w900101");
    assert.equal(entry.width_m, 10, `${f}: its recorded width`);
  }
  const decks = decksOf(b);
  assert.equal(topsAt(decks, [60.25, 9.9]).length, 1, "a top 9.9 m off the line: the slab 20 m wide");
  assert.equal(topsAt(decks, [60.25, -10.1]).length, 0);
});

test("A1-47: a cut-down build writes the whole build's bytes for what it builds (lattice B, the grid cell holding the origin)", { timeout: 900_000 }, async () => {
  const f = { ...F1r(), clip: [-155, -45, 215, 85] };
  const full = await builds(f, { lattice: "B" });
  const at = tileAt(16, ...full.place.projection.toLonLat([0, 0]));
  const cell = tileId(16, at.x, at.y);
  // The full build builds more grid cells than the one cut: the cut leaves some out.
  const fullCells = JSON.parse(readFileSync(join(full.out, "world.json"), "utf8")).grid_cells;
  assert.ok(fullCells.includes(cell) && fullCells.length > 1, JSON.stringify(fullCells));
  const cut = await builds(f, { lattice: "B", args: [`--cells=${cell}`] });
  assert.deepEqual(JSON.parse(readFileSync(join(cut.out, "world.json"), "utf8")).grid_cells, [cell]);
  // The cut build's T0, T1 and T2 tiles (its cell's): the same bytes at the same address in the full build.
  const names = glbsOf(cut.out).filter((f) => /^[we]\/t\/1[678]\//u.test(f));
  assert.ok(names.length > 0, "nothing compared");
  const differ = names.filter((n) => !existsSync(join(full.out, "tiles", n)) || !readFileSync(join(full.out, "tiles", n)).equals(readFileSync(join(cut.out, "tiles", n))));
  assert.deepEqual(differ, [], `${names.length} compared`);
  // And the cut build drew carried stations east of x 37 nowhere: its decks are the full build's in its quarters.
  assert.ok(decksOf(cut).length > 0);
});

// A1-15 (a carried way with no plan heights) is in structure-file.test.mjs,
// at unit level: a way hidden all along under a higher deck needs a measured
// decks file under a deck on a higher layer, which F1's geometry does not
// give. A1-51 is the same rule in a build, on the stacked deck place.

test("A1-15 (then): a carried way the build plans as a guess is carried; its slab the build's own guessed walk", { timeout: 900_000 }, async () => {
  const guessed = () => {
    const f = F1r();
    delete f.profiles.w900102;
    return f;
  };
  const b = await builds(guessed());
  const w = await builds({ ...guessed(), structures: [] });
  assert.deepEqual([deckOf(b.todo, "w900102").status, deckOf(b.todo, "w900102").structure_file], ["guess", "girder-crossing"]);
  assert.equal(deckOf(w.todo, "w900102").status, "guess");
  const yw = b.place.lines.get("w900102")[0][1];
  const [mine, theirs] = [withColour(decksOf(b), WALK), buildDrawn(decksOf(w))];
  const bad = [];
  let compared = 0;
  for (let x = 1; x <= 119; x += 1) for (const d of [-0.95, 0, 0.95]) {
    const m = distinct(mine, [x, yw + d]);
    const t = distinct(theirs, [x, yw + d]);
    if (m.length !== 1) bad.push(`x ${x}, ${d}: the structure's tops ${m}`);
    else if (!t.some((v) => Math.abs(v - m[0]) <= 1e-3 + 1e-9)) bad.push(`x ${x}, ${d}: ${m} against ${t}`);
    compared += 1;
  }
  assert.ok(compared > 300);
  assert.deepEqual(bad, []);
});


test("A1-50: a roadway more than twice its way's own width refused, naming both widths; twice it builds", { timeout: 900_000 }, async () => {
  const wide = (width) => {
    const f = withStructure(F1r(), (st) => {
      st.roadways.splice(1, 1);
      st.roadways[0].width_m = width;
    });
    delete f.ways.w900102;
    delete f.profiles.w900102;
    return f;
  };
  await refused(wide(25), ["road", "w900101", "25", "10"]);
  await builds(wide(20));
});

// The roadway-coloured deck pieces of every tile a build wrote, by its tile level (T).
function roadPiecesByLevel(b) {
  const byLevel = {};
  for (const T of [0, 1, 2, 3, 4]) for (const d of decksAt(b, T)) if (d.groups.some((g) => g.colour.join() === ROAD)) (byLevel[T] ??= []).push(d);
  return byLevel;
}

// A slab's rows on F3's curve (centre (0, 100) in plan): its top vertices
// (the highest at each plan point, to 1 mm), the inner edge's (radius under
// 100) and the outer edge's each in order of angle, paired in that order
// (rows never cross). Returns [{ a (the angle), c (the row's middle, plan
// and height), inner, outer }] by angle.
function curveRows(decks) {
  const top = new Map();
  for (const d of decks) for (const p of d.rows) {
    const k = `${Math.round(p[0] * 1000)},${Math.round(p[2] * 1000)}`;
    // Each point keeps its tile's decks steps (tests/reader.mjs steps: [east, up, north], metres).
    if (!top.has(k) || top.get(k)[2] < p[1]) top.set(k, Object.assign([p[0], -p[2], p[1]], { steps: d.steps }));
  }
  const angle = (q) => Math.atan2(q[0], 100 - q[1]);
  const radius = (q) => Math.hypot(q[0], 100 - q[1]);
  const byAngle = (u, v) => angle(u) - angle(v);
  const inner = [...top.values()].filter((q) => radius(q) < 100).sort(byAngle);
  const outer = [...top.values()].filter((q) => radius(q) >= 100).sort(byAngle);
  assert.equal(inner.length, outer.length, "every row has an inner and an outer top vertex");
  // half: how far the centre may lie from where the build put it, in plan: half a
  // step on each axis of the coarser of its two points' tiles (their mean is within it).
  const half = (u, v) => Math.hypot(Math.max(u.steps[0], v.steps[0]) / 2, Math.max(u.steps[2], v.steps[2]) / 2);
  return inner.map((q, k) => ({ a: angle(q), inner: q, outer: outer[k], c: [0, 1, 2].map((m) => (q[m] + outer[k][m]) / 2), half: half(q, outer[k]) }));
}

test("A1-53: a carried curve cut by a quarter side (lattice B, x 37) is meshed from the whole run: its two pieces share their row at the cut; every row the build's own", { timeout: 900_000 }, async () => {
  const b = await builds(F3(), { lattice: "B" });
  const w = await builds({ ...F3(), structures: [] }, { lattice: "B" });
  const mine = withColour(decksOf(b), ROAD);
  // The two pieces beside x 37: the vertices of each within 3 m of it, and those the two share to 1 mm.
  const near37 = mine.filter((d) => d.positions.some((p) => Math.abs(p[0] - 37) <= 3));
  assert.equal(near37.length, 2, `pieces beside x 37: ${near37.map((d) => d.quarter)}`);
  assert.notEqual(near37[0].quarter, near37[1].quarter);
  // Cut on the tiles' shared side as the ground is (owner 2026-12-03, D24):
  // every point either piece has on the cut, the other has too (to 1 mm),
  // the slab's top and bottom edges among them (at least 4).
  const keys = (d) => new Set(d.cuts.filter((p) => Math.abs(p[0] - 37) <= 3).map((p) => p.map((v) => Math.round(v * 1000)).join()));
  const [k0, k1] = near37.map(keys);
  assert.ok(k0.size >= 4, `the cut's points: ${k0.size}`);
  assert.deepEqual([...k0].sort(), [...k1].sort(), "the cut's points, shared");
  // The same at every tile level, T0 to T4: two of the roadway's pieces beside x 37, sharing the cut.
  const levels = roadPiecesByLevel(b);
  assert.deepEqual(Object.keys(levels).sort(), ["0", "1", "2", "3", "4"]);
  for (const [level, pieces] of Object.entries(levels)) {
    const beside = pieces.filter((d) => d.positions.some((p) => Math.abs(p[0] - 37) <= 3));
    // In one tile the two pieces share the cut's points exactly, so the
    // reader (which joins triangles sharing points) reads them as one deck
    // there: one deck, holding the cut inside it (points on both sides of it).
    if (beside.length === 1) {
      const xs = beside[0].positions.map((p) => p[0]);
      const cutX = near37[0].cuts.find((p) => Math.abs(p[0] - 37) <= 3)[0];
      assert.ok(Math.min(...xs) < cutX - 1 && Math.max(...xs) > cutX + 1, `T${level}: one deck beside x 37 not across the cut at ${cutX}`);
      continue;
    }
    assert.equal(beside.length, 2, `T${level}: pieces beside x 37`);
    const [l0, l1] = beside.map(keys);
    assert.ok(l0.size >= 4, `T${level}: the cut's points: ${l0.size}`);
    assert.deepEqual([...l0].sort(), [...l1].sort(), `T${level}: the cut's points, shared`);
  }
  // Every row: its middle the build's own row's middle (plan and height), its
  // edges the build's at 9/10 of the way's 10 m from it, to 1 mm.
  const [rs, rb] = [curveRows(mine), curveRows(decksOf(w))];
  assert.equal(deckOf(w.todo, "w900301").width_m, 10);
  assert.ok(rs.length >= 50, `rows: ${rs.length}`);
  assert.equal(rs.length, rb.length);
  // Two roundings lie between a row and its read back. The build puts every
  // deck point on whole millimetres, so a structure row and the build's own
  // agree to 1 mm (half a millimetre each; measured, before the writer:
  // 0.95 mm the worst, an edge, 0.50 mm a centre). The writer then puts it
  // on the format's 16-bit grid, within half a step (halfSteps; measured:
  // 0.503 mm east against half a step of 0.505, 0.578 mm north against
  // 0.583). So each axis: 1 mm and half a step of each build's tiles (east
  // 1.01 mm and north 1.17 mm a step here; up, the decks node's height range
  // over 65535). A centre (the mean of two points) and an edge scaled from
  // it are within the same. What this can and cannot catch: the two builds
  // are read back through two separate roundings, so the check only catches
  // an error larger than both builds' half-steps (and the 1 mm) added
  // together; an error a little over one half-step can hide between the two
  // roundings. (c)'s plan check below is exact and has no such gap.
  const tolerance = ((a, b) => a.map((h, axis) => 1e-3 + h + b[axis]))(halfSteps(mine), halfSteps(decksOf(w)));
  assert.ok(tolerance[0] < 2.1e-3 && tolerance[1] < 2.25e-3 && tolerance[2] < 1.1e-3, `the steps: ${tolerance}`);
  const bad = [];
  const off = (u, v) => u.map((x, axis) => Math.abs(x - v[axis]) - tolerance[axis]);
  rs.forEach((r, k) => {
    const t = rb[k];
    const scaled = (e) => t.c.map((x, m) => (m === 2 ? e[2] : x + 0.9 * (e[m] - x)));
    const past = [off(r.c, t.c), off(r.inner, scaled(t.inner)), off(r.outer, scaled(t.outer))].flat();
    if (past.some((v) => v > 1e-9)) bad.push(`row ${k} at angle ${(r.a * 180 / Math.PI).toFixed(2)}: ${(Math.max(...past) * 1000).toFixed(4)} mm past 1 mm and half a step of each build`);
  });
  assert.deepEqual(bad, []);
});

// The repository's stacked deck place (tests/fixtures/deck-place.mjs,
// { stacked: true }), derived once: w112 hidden all along under w110, w111
// hidden from s 0 to 100 and drawn from s 102 to its end at 120.
async function stackedPlace() {
  const dir = temporaryDir();
  const p = writeDeckPlace(dir, { stacked: true });
  const d = await run([p.place, p.points, `--survey=${p.survey}`], "pipeline/derive-decks.mjs");
  assert.equal(d.code, 0, d.output.slice(-2000));
  const projection = createProjection(ORIGIN);
  const lines = new Map([...readOsmFeatures(join(dir, "place.osm"), projection)].filter((f) => f.line).map((f) => [f.source_key, f.line]));
  let n = 0;
  // Writes one structure file carrying `key` (over `s` when given), builds
  // with --grade; returns the build as build() does, the file's id and the folder.
  const carry = async (key, s = null, { width_m = 10 } = {}) => {
    const id = `stacked-carry-${(n += 1)}`;
    const line = lines.get(key);
    const S = cumulative(line);
    const [from, to] = s ?? [0, S.at(-1)];
    const at = (v) => {
      const k = Math.max(1, S.findIndex((x) => x >= v - 1e-9));
      const t = (v - S[k - 1]) / (S[k] - S[k - 1]);
      return [line[k - 1][0] + t * (line[k][0] - line[k - 1][0]), line[k - 1][1] + t * (line[k][1] - line[k - 1][1])];
    };
    const points = [at(from), at(to), ...line.filter((_, k) => S[k] > from && S[k] < to)];
    const folder = join(p.root, structureFolderOf(squareOfPoints(projection, points), id));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder,"frame.json"),JSON.stringify({format:"world-harness/world-frame",version:1,origin:ORIGIN}));
    writeFileSync(join(folder, "structure.json"), JSON.stringify({
      ...F1_STRUCTURE(), id, note: "made-up structure on the stacked deck place",
      roadways: [{ id: "road", ways: [{ key, line_digest: lineDigest(line), ...(s ? { s } : {}) }], width_m, u_m: 0, thickness_m: 0.4, clearance_m: 4.5, colour: "#55565a", ev: "guess: made up" }],
    }));
    const out = join(dir, `out-${id}`);
    const b = await run([p.place, out, "--grade"]);
    rmSync(folder, { recursive: true });
    const tiles = glbsOf(out);
    return { ...b, id, out, written: tiles, todo: existsSync(join(out, "todo.json")) && tiles.length ? readJson(join(out, "todo.json")) : null };
  };
  return { ...p, dir, lines, carry };
}

test("A1-51, A1-52: on the stacked deck place, a way hidden all along refused; a range over a hidden cut refused; a range over the drawn run built, check-decks agreeing with the build", { timeout: 900_000 }, async () => {
  const place = await stackedPlace();
  const isRefused = (b, names) => {
    assert.notEqual(b.code, 0, `built: ${b.output.slice(-1500)}`);
    assert.deepEqual(b.written, [], "a refused build writes no tile");
    for (const name of names) assert.ok(b.output.includes(name), `the refusal does not name ${name}: ${b.output.slice(-2000)}`);
  };
  // A1-51: w112, listed by the build "hidden: not measured", carried whole.
  isRefused(await place.carry("w112"), ["w112", "no plan heights", "profile"]);
  // A1-52: w111 whole (its stations 0 to 100 hidden, not drawn).
  isRefused(await place.carry("w111"), ["w111", "not drawn in one run"]);
  // Then over its drawn run, s 102 to its end (120 m made up, read back from
  // the map's seven decimals a few millimetres off).
  const end = cumulative(place.lines.get("w111")).at(-1);
  assert.ok(Math.abs(end - 120) < 0.01, `w111 ${end} m`);
  const b = await place.carry("w111", [102, end]);
  assert.ok(b.written.length > 0 && b.todo, b.output.slice(-3000));
  assert.doesNotMatch(b.output, /structure files/u, "not refused");
  const d = deckOf(b.todo, "w111");
  drawnByIs(d.drawn_by, [[`structure:${b.id}`, [102, end]]]);
  assert.deepEqual(b.todo.structures[0].handovers, [{ way: "w111", s: Math.round(end * 1000) / 1000, structure_width_m: 10, build_width_m: d.width_m }]);
  // check-decks.mjs on the build: the same verdict and criteria for every bridge as the build's own drive check.
  const json = join(place.dir, "drive-check.json");
  await run([place.place, b.out, `--json=${json}`], "pipeline/check-decks.mjs");
  const verdicts = (bridges) => Object.fromEntries(bridges.map((x) => [x.id, [x.verdict, [...x.criteria].sort()]]));
  const own = verdicts(b.todo.drive_check.bridges);
  assert.ok(Object.keys(own).length > 0, "no bridge judged");
  assert.deepEqual(verdicts(readJson(json).bridges), own);
});

// --- The cold review's findings in a build (REVIEW-a1-cold.md) ---------------

// F1rLong with the road alone (no walk): its roadway's ranges edited.
const roadOnly = (edit) => {
  const f = F1rLong();
  delete f.ways.w900102;
  delete f.profiles.w900102;
  f.structures[0].roadways.splice(1, 1);
  edit(f);
  return f;
};
const BUILD_TOP = "92,96,112";
// Every 0.25 m along w900101 (s from 0.25 to 199.75, not on the hand-over
// rows `rows`), at its line and 4.4 m to each side: exactly one top (its
// height and colour), of the roadway's colour inside `range` and the build's
// outside it, its height the build's own without the structure to 1 mm.
function quarterMetres(mine, theirs, y0, [from, to], rows, dys = [-4.4, 0, 4.4], skip = []) {
  const bad = [];
  for (let s = 0.25; s < 200; s += 0.25) {
    if (rows.some((r) => Math.abs(s - r) < 0.01) || skip.some(([a, b]) => s > a && s < b)) continue;
    for (const dy of dys) {
      const p = [s, y0 + dy];
      const m = [...new Map(topsAt(mine, p).map((t) => [`${Math.round(t.z * 10000)}|${t.colour.join()}`, t])).values()];
      const t = distinct(theirs, p);
      const colour = s > from && s < to ? ROAD : BUILD_TOP;
      if (m.length !== 1 || m[0].colour.join() !== colour || t.length !== 1 || Math.abs(m[0].z - t[0]) > 1e-3 + 1e-9) bad.push(`s ${s}, ${dy}: ${JSON.stringify(m.map((x) => [x.z, x.colour.join()]))} against ${JSON.stringify(t)}`);
    }
  }
  return bad;
}

test("A1-54, cold review 4 (break 3): a range of almost no length refused by the build; a range end 5 mm off a station refused", { timeout: 900_000 }, async () => {
  await refused(roadOnly((f) => (f.structures[0].roadways[0].ways[0].s = [60, 60.0005])), ["girder-crossing", "w900101", "60", "ways[0].s", "0.001 m", "shorter than one station spacing"]);
  await refused(roadOnly((f) => (f.structures[0].roadways[0].ways[0].s = [0, 0.0005])), ["w900101", "station"]);
  await refused(roadOnly((f) => {
    f.structures[0].roadways[0].ways[0].s = [0, 60];
    f.structures.push({ ...F1_STRUCTURE(), id: "girder-tail", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900101", line_digest: "<digest>", s: [60, 60.0009] }] }] });
  }), ["girder-tail", "w900101", "station"]);
  await refused(roadOnly((f) => (f.structures[0].roadways[0].ways[0].s = [0, 60.005])), ["girder-crossing", "w900101", "60.005", "not a station"]);
});

test("A1-59, cold review 4 (break 9): a range starting inside a way: the build draws up to it, the roadway from it; hand-overs at both ends", { timeout: 900_000 }, async () => {
  const f = roadOnly((x) => (x.structures[0].roadways[0].ways[0].s = [40, 120]));
  const b = await builds(f);
  const w = await builds({ ...f, structures: [] });
  drawnByIs(deckOf(b.todo, "w900101").drawn_by, [["build", [0, 40]], ["structure:girder-crossing", [40, 120]], ["build", [120, 199.995]]]);
  assert.deepEqual(b.todo.structures[0].handovers.map((h) => [h.s, h.build_width_m]), [[40, 10], [120, 10]]);
  assert.deepEqual(quarterMetres(decksOf(b), decksOf(w), b.place.lines.get("w900101")[0][1], [40, 120], [40, 120]), []);
});

test("A1-60, cold review 4 (breaks 5, 7): a range ending on a node 0.3 m past a station, shared with a deck branch: both slabs draw their row there, none within the mesh gap of it; an unshared node no station", { timeout: 900_000 }, async () => {
  const f = roadOnly((x) => {
    // The node at x 60.3, shared with the made-up deck branch w900130 (a station of the plan).
    x.ways.w900101.nodes.splice(4, 0, [60.3, 0]);
    x.ways.w900130 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[60.3, 0], [100, 40]] };
    x.profiles.w900130 = () => ROAD_Z(60.3);
    x.structures[0].roadways[0].ways[0].s = [0, 60.3];
  });
  // The range's end at the node as the map is read back (a millimetre or so off 60.3).
  const atNode = { before: (place) => {
    const file = join(place.squares["girder-crossing"], "structure.json");
    const body = readJson(file);
    body.roadways[0].ways[0].s = [0, Math.round(cumulative(place.lines.get("w900101"))[4] * 1000) / 1000];
    writeFileSync(file, JSON.stringify(body));
  } };
  const b = await builds(f, atNode);
  const w = await builds({ ...f, structures: [] });
  const y0 = b.place.lines.get("w900101")[0][1];
  const decks = decksOf(b);
  // South of the line, and not where the branch's own 10 m slab lies over the road east of the node.
  assert.deepEqual(quarterMetres(decks, decksOf(w), y0, [0, 60.3], [60.3], [-1, -2.5, -4.4], [[60.3, 68]]), []);
  // The rows near the hand-over (x of the south half's vertices, 1 mm): the
  // roadway's last and the build's first at 60.3, sharing the line point
  // and the heights; no row of either within MESH_GAP_M (0.5 m) of it.
  const near = (colour) => decks.flatMap((d) => d.groups.filter((g) => g.colour.join() === colour).flatMap((g) => g.rows)).filter((p) => p[0] > 58.5 && p[0] < 62.5 && -p[2] - y0 < 0.01 && -p[2] - y0 > -6);
  // A row's vertices to 1 mm in x, gathered within 5 cm (a joint's row runs along the two ways, a millimetre or so askew).
  const rowsOf = (ps) => [...new Set(ps.map((p) => Math.round(p[0] * 1000)))].sort((a, c) => a - c).reduce((rows, x) => (rows.length && x - rows.at(-1).at(-1) <= 50 ? rows.at(-1).push(x) : rows.push([x]), rows), []).map((r) => r[0]);
  const [mine, theirs] = [rowsOf(near(ROAD)), rowsOf(near(BUILD_TOP))];
  // (The node at 60.3 as the map is read back, a few millimetres off.)
  const nodeX = Math.round(b.place.lines.get("w900101")[4][0] * 1000);
  assert.ok(mine.length === 1 && Math.abs(mine[0] - nodeX) <= 2, `the roadway's rows past 58.5: ${mine}, the node at ${nodeX}`);
  assert.ok(Math.abs(theirs[0] - mine[0]) <= 2 && theirs[1] - theirs[0] >= 500, `the build's rows: ${theirs}`);
  const at = (ps) => ps.filter((p) => Math.abs(Math.round(p[0] * 1000) - mine[0]) <= 50);
  const top = (ps) => Math.max(...at(ps).map((p) => p[1]));
  const middle = (ps) => at(ps).filter((p) => Math.abs(-p[2] - y0) < 1e-3);
  assert.ok(Math.abs(top(near(ROAD)) - top(near(BUILD_TOP))) <= 1e-3, `${top(near(ROAD))} ${top(near(BUILD_TOP))}`);
  assert.ok(middle(near(ROAD)).length > 0 || at(near(ROAD)).length > 0, "the row's vertices");
  // The node not shared (no branch): no station of the plan, the range end refused.
  await refused(roadOnly((x) => {
    x.ways.w900101.nodes.splice(4, 0, [60.3, 0]);
    x.structures[0].roadways[0].ways[0].s = [0, 60.3];
  }), ["w900101", "60.3", "station"]);
});

test("A1-55, cold review 2: a width step where a borne way meets another way's deck at a join listed", { timeout: 900_000 }, async () => {
  const f = F4([{ key: "w900401" }]);
  f.structures[0].roadways[0].width_m = 9;
  const b = await builds(f);
  const h = b.todo.structures[0].handovers;
  assert.deepEqual(h.map((x) => [x.way, x.other_way, x.structure_width_m, x.build_width_m]).sort(), [["w900401", "w900402", 9, 12], ["w900401", "w900403", 9, 6]]);
  assert.ok(h.every((x) => Math.abs(x.s - 100) <= 2e-3), JSON.stringify(h));
  // At 12 m, w900402's own width: only w900403's (6 m) listed.
  const g = F4([{ key: "w900401" }]);
  const b12 = await builds(g);
  assert.equal(deckOf(b12.todo, "w900403").width_m, 6);
  assert.deepEqual(b12.todo.structures[0].handovers.map((x) => [x.other_way, x.structure_width_m, x.build_width_m]), [["w900403", 12, 6]]);
});

test("A1-56: two roadways of one file meeting on one way: the width step listed once, with other_roadway", { timeout: 900_000 }, async () => {
  const f = roadOnly((x) => {
    const r = x.structures[0].roadways[0];
    x.structures[0].roadways = [{ ...r, id: "road-a", ways: [{ key: "w900101", line_digest: "<digest>", s: [0, 60] }], width_m: 9 }, { ...r, id: "road-b", ways: [{ key: "w900101", line_digest: "<digest>", s: [60, 200] }], width_m: 10 }];
    x.structures[0].frame.roadway = "road-a";
  });
  const b = await builds(f);
  assert.deepEqual(b.todo.structures[0].handovers, [{ way: "w900101", s: 60, structure_width_m: 9, other_roadway: "road-b", other_width_m: 10 }]);
});

test("A1-57: the same-height and crossing rules across two structure files, naming both", { timeout: 900_000 }, async () => {
  const two = (z, crosses = [[], []]) => {
    const f = F1r();
    f.ways.w900104 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[0, -4.5], [120, -4.5]] };
    f.profiles.w900104 = z;
    f.structures[0].crosses = crosses[0];
    f.structures.push({ ...F1_STRUCTURE(), id: "beside", crosses: crosses[1], roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900104", line_digest: "<digest>" }] }] });
    return f;
  };
  await refused(two(ROAD_Z), ["w900104", "girder-crossing", "beside"]);
  await refused(two((s) => 12.5 + 0.02 * s), ["w900104", "crosses", "girder-crossing", "beside"]);
  await builds(two((s) => 12.5 + 0.02 * s, [["w900104"], ["w900101"]]));
});

test("A1-58: a structure wholly outside the build listed, not drawn; one partly inside drawn inside, the rest listed; a malformed one refused wherever it lies", { timeout: 900_000 }, async () => {
  const far = () => {
    const f = F1r();
    // Past the place's grid cells (lattice A: x -72.6 to 457.3 m, y -143.6 to 160.8 m; decks are
    // planned anywhere in them, docs/DECKS.md, Where a deck is drawn).
    f.ways.w900120 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[500, 0], [550, 0]] };
    f.profiles.w900120 = () => 10;
    // Its crosses name a way of its own ground, which this build does not judge.
    f.structures.push({ ...F1_STRUCTURE(), id: "far-away", crosses: ["w900101"], roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900120", line_digest: "<digest>" }] }] });
    return f;
  };
  const b = await builds(far());
  assert.equal(b.todo.structures.find((x) => x.id === "far-away").outside_this_build, true);
  assert.equal(deckOf(b.todo, "w900101").structure_file, "girder-crossing");
  // No slab in far-away's colour beyond the girder's: every road-coloured vertex within the girder's x range.
  assert.ok(withColour(decksOf(b), ROAD).every((d) => d.positions.every((p) => p[0] < 125)));
  const bad = far();
  bad.structures[1].roadways[0].lanes = 2;
  await refused(bad, ["far-away", "unknown field"]);
  // Half in: w900121 across the place's grid cells' east side at x 457.3.
  const half = () => {
    const f = F1r();
    f.ways.w900121 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[420, 30], [500, 30]] };
    // Over F1r's ground out here (12.4 m for x >= 114): a slab under the ground fails the build (DRIVE-CHECK.md, ground in a drawn road's room).
    f.profiles.w900121 = () => 12.5;
    f.structures.push({ ...F1_STRUCTURE(), id: "half-in", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900121", line_digest: "<digest>" }] }] });
    return f;
  };
  const h = await builds(half());
  const w = await builds({ ...half(), structures: [F1_STRUCTURE()] });
  const y = h.place.lines.get("w900121")[0][1];
  // To x 455: x 456 is the end row of both slabs, where neither has a top a sample can hold (measured).
  assert.deepEqual(perMetre(withColour(decksOf(h), ROAD), buildDrawn(decksOf(w)), [420, y], 1, 35), []);
  const way = h.todo.structures.find((x) => x.id === "half-in").roadways[0].ways[0];
  assert.ok(way.outside_this_build.length === 1 && Math.abs(way.outside_this_build[0][1] - 80) <= 5e-3, JSON.stringify(way));
});

test("A1-62: u_m on a curve: every row's middle 1 m from the build's own drawn line (to the two decodes' half steps), across each segment meeting at the row", { timeout: 900_000 }, async (t) => {
  const f = F3();
  f.structures[0].roadways[0].u_m = 1;
  const b = await builds(f, { lattice: "B" });
  const w = await builds({ ...F3(), structures: [] }, { lattice: "B" });
  const [rs, rb] = [curveRows(withColour(decksOf(b), ROAD)), curveRows(decksOf(w))];
  assert.ok(rs.length >= 50 && rs.length === rb.length, `${rs.length} ${rb.length}`);
  const across = (q, a, c) => Math.abs(((c[0] - a[0]) * (q[1] - a[1]) - (c[1] - a[1]) * (q[0] - a[0])) / Math.hypot(c[0] - a[0], c[1] - a[1]));
  const bad = [];
  // Two separate decodes compared: the sum of their half steps (this row's
  // centre's, and the coarser of the other build's two), each from its
  // tiles' own quantization; 16 bits hold no more.
  let worst = [0, 0];
  rs.forEach((r, k) => {
    for (const [a, c] of [[rb[k - 1], rb[k]], [rb[k], rb[k + 1]]]) {
      if (!a || !c) continue;
      const tolerance = r.half + Math.max(a.half, c.half);
      if (Math.abs(across(r.c, a.c, c.c) - 1) > worst[0]) worst = [Math.abs(across(r.c, a.c, c.c) - 1), tolerance];
      if (Math.abs(across(r.c, a.c, c.c) - 1) > tolerance + 1e-9) bad.push(`row ${k}: ${across(r.c, a.c, c.c).toFixed(4)} m (within ${tolerance.toFixed(5)} m of 1)`);
    }
  });
  t.diagnostic(`A1-62 worst row: off ${(worst[0] * 1000).toFixed(3)} mm, the two half steps ${(worst[1] * 1000).toFixed(3)} mm`);
  assert.deepEqual(bad, []);
});

test("A1-61, cold review 3: the structure folder's tree checks refused by name: made_by's digest, its script missing, a stray file, a subfolder, a folder name, one id in two folders", { timeout: 900_000 }, async () => {
  const { createHash } = await import("node:crypto");
  const withScript = (digestOf, { script = true } = {}) => ({ before: (place) => {
    const folder = place.squares["girder-crossing"];
    const body = readJson(join(folder, "structure.json"));
    const text = "// made up: writes the structure file\n";
    if (script) writeFileSync(join(folder, "make.mjs"), text);
    writeFileSync(join(folder, "structure.json"), JSON.stringify({ ...body, made_by: { script: "make.mjs", sha256: digestOf(text) } }));
  } });
  const sha = (t) => createHash("sha256").update(t).digest("hex");
  await builds(F1r(), withScript(sha));
  await refused(F1r(), ["girder-crossing", "made_by.sha256", "make.mjs"], withScript(() => "0".repeat(64)));
  await refused(F1r(), ["girder-crossing", "make.mjs", "not in the folder"], withScript(sha, { script: false }));
  const add = (edit) => ({ before: (place) => edit(place.squares["girder-crossing"], place) });
  await refused(F1r(), ["girder-crossing/other.txt", "stray file"], add((folder) => writeFileSync(join(folder, "other.txt"), "x")));
  await refused(F1r(), ["girder-crossing/sub", "files only"], add((folder) => mkdirSync(join(folder, "sub"))));
  await refused({ ...F1r(), structures: [{ ...F1_STRUCTURE(), folder: "Girder" }] }, ["Girder", "not a structure's folder"]);
  await refused(F1r(), ["girder-crossing", "Duplicate structures"], add((folder, place) => {
    const other = join(place.root, "16/14568/43694", "structures", "girder-crossing");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "structure.json"), readFileSync(join(folder, "structure.json")));
  }));
});

test("A1-58, cold review 6, 11: a structure outside this build's place skipped and listed; one partly inside drawn inside and the rest listed", { timeout: 900_000 }, async () => {
  // A file in a far square for a way the map lacks, and one for a way in the map outside the place.
  const twoOutside = () => {
    const f = F1r();
    f.ways.w900120 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[500, 0], [540, 0]] };
    f.structures.push({ ...F1_STRUCTURE(), id: "far-away", square: "16/3/9", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900555", line_digest: "<digest>" }] }] });
    f.structures.push({ ...F1_STRUCTURE(), id: "outside", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900120", line_digest: "<digest>" }] }] });
    return f;
  };
  const b = await builds(twoOutside());
  const listed = Object.fromEntries(b.todo.structures.map((s) => [s.id, s]));
  assert.deepEqual([listed["far-away"].outside_this_build, listed.outside.outside_this_build, listed["girder-crossing"].outside_this_build], [true, true, undefined]);
  assert.match(b.output, /structure far-away \([^)]*\): outside this build/u);
  assert.equal(deckOf(b.todo, "w900101").structure_file, "girder-crossing");
  // A malformed file outside the place is still refused.
  const bad = twoOutside();
  bad.structures[1].roadways[0].lanes = 2;
  await refused(bad, ["far-away", "lanes", "unknown field"]);
  // A way crossing the place's edge (its grid cells' east side, x 457.3), with a profile: borne up to its last station in the place, the rest listed.
  const across = F1r();
  across.ways.w900120 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[400, 40], [440, 40], [500, 40]] };
  across.profiles.w900120 = () => 12;
  across.structures.push({ ...F1_STRUCTURE(), id: "across", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900120", line_digest: "<digest>" }] }] });
  const a = await builds(across);
  drawnByIs(deckOf(a.todo, "w900120").drawn_by, [["structure:across", [0, 56]]]);
  const way = a.todo.structures.find((s) => s.id === "across").roadways[0].ways[0];
  assert.equal(way.outside_this_build.length, 1);
  assert.ok(Math.abs(way.outside_this_build[0][0] - 56) <= 1e-3 && Math.abs(way.outside_this_build[0][1] - 99.997) <= 5e-3, JSON.stringify(way));
});

// --- The confirming pass on the outside-this-build clamp (REVIEW-a1-cold-confirm.md) ---

// F1r whose file bears only w900120 (nodes given, a measured hand profile
// flat at 12), the road and walk drawn by the build; the place's edge (its grid cells', lattice A;
// docs/DECKS.md, Where a deck is drawn) at x 457.3, y 160.8.
const bearsOnly = (nodes, { s = null, square = null } = {}) => {
  const f = F1r();
  f.structures[0].roadways.splice(1, 1);
  f.structures[0].roadways[0].ways = [{ key: "w900120", line_digest: "<digest>", ...(s ? { s } : {}) }];
  if (square) f.structures[0].square = square;
  f.ways.w900120 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes };
  f.profiles.w900120 = () => 12;
  return f;
};
const listedOf = (b) => b.todo.structures.find((x) => x.id === "girder-crossing");

test("A1-58 (confirm A): the clamp ends on the plan's stations in the place, wherever the way's nodes fall", { timeout: 900_000 }, async () => {
  // A node at x 456.8, inside the edge, that is no station of the plan.
  const b = await builds(bearsOnly([[400, 40], [456.8, 40], [500, 40]]));
  drawnByIs(deckOf(b.todo, "w900120").drawn_by, [["structure:girder-crossing", [0, 56]]]);
  const out = listedOf(b).roadways[0].ways[0].outside_this_build;
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0][0] - 56) <= 1e-3, JSON.stringify(out));
});

test("A1-58 (confirm B): nothing drawable in the place listed, not refused; a way leaving the place and coming back drawn on each run inside, every run outside listed", { timeout: 900_000 }, async () => {
  // 1 m inside the edge: one station in the place, nothing to draw.
  const short = await builds(bearsOnly([[456.3, 40], [500, 40]]));
  assert.doesNotMatch(short.output, /hand deck profile/u);
  assert.equal(deckOf(short.todo, "w900120").drawn_by, undefined);
  const s1 = listedOf(short).roadways[0].ways[0].outside_this_build;
  assert.ok(s1.length === 1 && s1[0][0] === 0 && Math.abs(s1[0][1] - 43.704) <= 1e-3, JSON.stringify(s1));
  // Its one station lies in the place: the listed reason says so.
  assert.equal(listedOf(short).roadways[0].ways[0].outside_why, "outside the place, or in it at one station only: too short to draw");
  // Out over the edge at y 160.8 and back: two runs inside, the middle outside.
  const re = await builds(bearsOnly([[100, 140], [100, 180], [150, 180], [150, 140]]));
  assert.doesNotMatch(re.output, /hand deck profile/u);
  const by = deckOf(re.todo, "w900120").drawn_by;
  assert.deepEqual(by.map(([o]) => o), ["structure:girder-crossing", "structure:girder-crossing"], JSON.stringify(by));
  assert.ok(Math.abs(by[0][1][0]) <= 1e-3 && Math.abs(by[1][1][1] - 130) <= 0.05, JSON.stringify(by));
  assert.equal(listedOf(re).roadways[0].ways[0].outside_why, "outside the place");
  const s2 = listedOf(re).roadways[0].ways[0].outside_this_build;
  assert.equal(s2.length, 1, JSON.stringify(s2));
  assert.ok(Math.abs(s2[0][0] - by[0][1][1]) <= 1e-3 && Math.abs(s2[0][1] - by[1][1][0]) <= 1e-3, `${JSON.stringify(s2)} against ${JSON.stringify(by)}`);
});

test("A1-58 (confirm D, E): a file in the place's square whose way keys all miss the map refused naming them; a file filed away from its ways' square refused for its square wherever they lie", { timeout: 900_000 }, async () => {
  const typo = F1r();
  typo.structures[0].roadways[0].ways[0].key = "w900198";
  typo.structures[0].roadways[1].ways[0].key = "w900199";
  await refused(typo, ["girder-crossing", "w900198", "w900199", "not in the map"]);
  // Its only way in the map outside the place, the file filed in the place's cell.
  await refused(bearsOnly([[500, 40], [540, 40]], { square: "16/14567/43694" }), ["girder-crossing", "wrong square"]);
});

test("A1-58 (confirm 2): a file with one roadway in the place and one wholly outside builds, the outside way listed whole by its plan", { timeout: 900_000 }, async () => {
  const f = F1r();
  f.ways.w900120 = { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[500, 40], [540, 40]] };
  f.profiles.w900120 = () => 12;
  // The walk's roadway now bears w900120, outside the place; the road stays.
  f.structures[0].roadways[1].ways = [{ key: "w900120", line_digest: "<digest>" }];
  const b = await builds(f);
  assert.doesNotMatch(b.output, /hand deck profile/u);
  const listed = b.todo.structures[0];
  assert.equal(listed.outside_this_build, undefined);
  const way = listed.roadways[1].ways[0];
  assert.ok(way.outside_this_build.length === 1 && way.outside_this_build[0][0] === 0 && Math.abs(way.outside_this_build[0][1] - 39.999) <= 5e-3, JSON.stringify(way));
  assert.equal(way.outside_why, "outside the place");
  assert.equal(deckOf(b.todo, "w900101").structure_file, "girder-crossing");
});

test("hero members follow the planned deck, crossing tile edges and dropping fine work at distance", async () => {
  const result = await builds(withStructure(F1r(), s => {
    const common = { along: "road", way: "w900101", ev: "inferred: fixture", colour: "#123456" };
    s.parts = [
      { ...common, kind: "bar", id: "beam", size_m: [1, 2], paths: [[[15,-6,2],[105,-6,2]]] },
      { ...common, kind: "cable", id: "rope", diameter_m: 0.3, colour: "#345678", through_level: 1,
        paths: [[[10,-6,12],[60,-6,6],[100,-6,12]]] },
    ];
  }));
  for (let T = 0; T <= 4; T++) {
    const tris = treeTiles(result.out, { projection: result.place.projection, T }).flatMap(t => t.pieces.flatMap(p => p.triangles));
    const beam = tris.filter(t => t.colour?.join() === "18,52,86");
    assert.ok(beam.length);
    assert.equal(tris.some(t => t.colour?.join() === "52,86,120"), T <= 1);
    for (const [x,y] of beam.flatMap(t => t.points)) assert.ok(Math.abs(y - (12 + x * 0.02)) < 1.02, JSON.stringify({T,x,y}));
  }
});

test("a member entirely beyond the mapped way is an authoring error", async () => {
  await refused(withStructure(F1r(), s => {
    s.parts = [{ kind: "bar", id: "beam", along: "road", way: "w900101", ev: "inferred: fixture",
      colour: "#123456", size_m: [1, 2], paths: [[[5000, 0, 1], [5010, 0, 1]]] }];
  }), ["beam", "outside roadway range"]);
});
