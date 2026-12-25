// The synthetic place (tests/fixtures/synthetic) through the real build
// (pipeline/build-slice.mjs; tests/fixtures/slice-synthetic.mjs), read back
// from its world tree (tests/built-place-check.mjs). These checks ran on
// the chunk build (the retired pipeline/build.mjs) before; each now holds
// the real build to the same behaviour: the same input builds to the same
// bytes; every cell is built whole and same-level tiles sharing a side
// share its points; the land lies on the survey; barriers open at gates
// and crossings; buildings follow their tags and the outline; roads and
// areas show by precedence; a one-point way is said; the sea is water at
// the water level at every level.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";

import { buildingHeight } from "../pipeline/lib/classify.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { round3 } from "../pipeline/lib/util.mjs";
import { loadPlace } from "../pipeline/lib/place.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { createTerrainSurface } from "../pipeline/lib/terrain-surface.mjs";
import { loadTerrainRaster } from "../pipeline/lib/terrain-raster.mjs";
import { checkBuiltPlace } from "./built-place-check.mjs";
import { buildSlice, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { SYNTHETIC_EXTENT } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";
import { surveyAt, verticalError } from "./slice-checks.mjs";

// The builds, one after another: the place as it is (twice), at a 2 m
// grid, with a water level over its lower part, with two ways whose nodes
// all coincide, and with the synthetic raster, which covers the outline but
// not the place's cells whole (the build refuses it).
const ONE_POINT = (text) => text
  .replace('  <node id="9001"', '  <node id="96" lat="39.9994596" lon="-29.9989226"/>\n  <node id="97" lat="39.9994596" lon="-29.9989226"/>\n  <node id="9001"')
  .replace('  <relation id="301">', '  <way id="505"><nd ref="96"/><nd ref="97"/><tag k="highway" v="residential"/></way>\n  <way id="506"><nd ref="96"/><nd ref="97"/><tag k="barrier" v="fence"/></way>\n  <relation id="301">');
const CASES = { plain: {}, again: {}, grid2: { settings: { terrain_grid_m: 2 } }, sea: { settings: { water_level_m: 55 } }, onePoint: { osm: ONE_POINT }, uncovered: { extent: SYNTHETIC_EXTENT } };
const root = temporaryDir();
const built = {};
for (const [name, options] of Object.entries(CASES)) {
  const dir = join(root, name);
  const place = writeSliceSynthetic(dir, options);
  const run = await buildSlice(place, join(dir, "out"));
  if (name !== "uncovered") assert.equal(run.code, 0, `${name}: ${run.output.slice(-3000)}`);
  built[name] = { dir, out: join(dir, "out"), place: loadPlace(place), output: run.output, code: run.code };
}
const checked = new Map();
const checkOf = (name) => {
  if (!checked.has(name)) checked.set(name, checkBuiltPlace(built[name].out, createProjection(built[name].place.origin)));
  return checked.get(name);
};
const levelTiles = (name, tag) => checkOf(name).tiles.filter((t) => t.tag === tag);

// Every file under a folder, path -> bytes.
function files(dir) {
  return new Map(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => [relative(dir, join(e.parentPath, e.name)), readFileSync(join(e.parentPath, e.name))]));
}

test("two builds of the same input are byte-identical, but for the times in stats.json", () => {
  const [a, b] = [files(built.plain.out), files(built.again.out)];
  assert.deepEqual([...b.keys()].sort(), [...a.keys()].sort());
  assert.ok(a.size > 40 && [...a.keys()].some((name) => name.startsWith("tiles/")), `${a.size} files`);
  for (const [name, bytes] of a) {
    if (name === "stats.json") continue;
    assert.ok(bytes.equals(b.get(name)), `${name} differs between builds`);
  }
});

for (const name of ["plain", "grid2"]) {
  test(`every T2 cell is built whole (its four T1 and sixteen T0 tiles), and same-level neighbours put the same points on their shared sides (${name})`, () => {
    const { report, problems } = checkOf(name);
    assert.deepEqual(problems, []);
    // (The tiles of different levels sharing a border are not compared here: the old layout's check of that was deleted with it.)
    const t = report.tiles_per_tag;
    assert.ok(t.l2 > 0 && t.l1 === 4 * t.l2 && t.l0 === 16 * t.l2 && t.l3 > 0 && t.l4 > 0, JSON.stringify(t));
    assert.deepEqual(Object.values(report.side_mismatches), [0, 0, 0, 0, 0], JSON.stringify(report.side_mismatches));
  });

  test(`the land lies on the survey at every level, each within its own tolerance, its vertices survey points (${name})`, () => {
    const { place } = built[name];
    const surface = createTerrainSurface({ raster: loadTerrainRaster(place.terrain), projection: createProjection(place.origin), gridM: place.terrain_grid_m });
    const vertex = (i, j) => surface.vertexElevation(i, j);
    const world = JSON.parse(readFileSync(join(built[name].out, "world.json"), "utf8"));
    // The levels' tolerances as documented (docs/SHAPES.md, The levels):
    // levels 3 and 4 their own, not a finer level's.
    assert.deepEqual(world.levels.map((l) => l.vertical_tolerance_m), [0.03, 0.15, 0.4, 0.8, 1.6]);
    for (const level of [0, 1, 2, 3, 4]) {
      const tolerance = world.levels[level].vertical_tolerance_m;
      const tiles = checkOf(name).tiles.filter((t) => t.level === level);
      const error = verticalError(tiles, vertex, place.terrain_grid_m, null);
      assert.ok(error.worstBeyondSlackInside <= tolerance + 1e-6, `level ${level}: ${JSON.stringify(error)} against ${tolerance} m`);
      assert.ok(error.worst <= 2 * tolerance + 1e-6, `level ${level} near a border: ${JSON.stringify(error)}`);
      assert.ok(error.worst > 0, `level ${level}: nothing measured`);
      // Every vertex of the land is a point of the survey (the mesher moves
      // none off it; docs/SHAPES.md, Meshing a tile), to what the tile keeps: its heights to 0.1 mm and its 16-bit height step, its
      // plan points to its 16-bit step (its width over 65535: half a step either way), so the survey
      // there is known to its change over half a step.
      let vertices = 0;
      for (const t of tiles) for (const { key, mm, h } of t.triangles) {
        if (key === "skirt" || key.startsWith("sea")) continue;
        const half = (t.bounds[2] - t.bounds[0]) / 65535 / 2;
        const hs = t.triangles.flatMap((x) => x.h);
        const halfHeight = (Math.max(...hs) - Math.min(...hs)) / 65535 / 2; // its heights 16 bits over the tile's own range
        mm.forEach((p, k) => {
          const at = surveyAt(vertex, place.terrain_grid_m, p);
          // (Its x and y each off by up to half a step: the survey's change along each, added.)
          const along = (d) => Math.max(...[d, d.map((v) => -v)].map(([dx, dy]) => Math.abs(surveyAt(vertex, place.terrain_grid_m, [p[0] + dx, p[1] + dy]) - at)));
          const slack = along([half, 0]) + along([0, half]);
          const off = Math.abs(h[k] - at);
          assert.ok(off <= 0.0002 + halfHeight + slack, `level ${level}: a vertex at ${p} lies ${off} m off the survey (slack ${slack} m)`);
          vertices += 1;
        });
      }
      assert.ok(vertices > 100, `level ${level}: ${vertices} vertices`);
    }
  });
}

// The barrier pieces of level 0 lying along a map line (plan metres), as
// [{ from, to, height_m, barrier_class }] in metres along it, sorted; and
// the gaps between them: [{ at, length }] (at: the gap's middle, plan).
function along(line) {
  const [a, b] = [line[0], line.at(-1)];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const unit = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const offset = ([x, y]) => Math.abs((x - a[0]) * unit[1] - (y - a[1]) * unit[0]);
  const position = ([x, y]) => (x - a[0]) * unit[0] + (y - a[1]) * unit[1];
  const pieces = levelTiles("plain", "l0").flatMap((t) => t.barriers)
    .map((b) => ({ ...b, plan: b.lines[0].map(([x, , z]) => [x, -z]) }))
    .filter(({ plan }) => plan.every((p) => offset(p) < 0.01 && position(p) > -0.01 && position(p) < length + 0.01))
    .map(({ plan, height_m, barrier_class }) => ({ from: position(plan[0]), to: position(plan.at(-1)), height_m, barrier_class }))
    .sort((p, q) => p.from - q.from);
  assert.ok(pieces.length > 0, `no barrier along ${JSON.stringify(line)}`);
  const gaps = pieces.slice(1).map((p, k) => ({ length: p.from - pieces[k].to, at: (p.from + pieces[k].to) / 2 }))
    // (Shorter than 2 cm: where two pieces meet at a tile's side, each to its own tile's 16-bit step.)
    .filter((gap) => gap.length > 0.02)
    .map(({ length: gapLength, at }) => ({ length: gapLength, at: [a[0] + unit[0] * at, a[1] + unit[1] * at] }));
  return { pieces, gaps };
}
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, expected ${expected} ± ${tolerance}`);
const gapAt = (gaps, x, tolerance = 0.5) => gaps.find((gap) => Math.abs(gap.at[0] - x) < tolerance);

test("a fence is open at its gate and where a path crosses it, and closed elsewhere", () => {
  // w401 runs east along north 55 from x -95, then north up x -5.
  const { gaps } = along([[-95, 55], [-5, 55]]);
  assert.equal(gaps.length, 2, JSON.stringify(gaps));
  // The gate (default width 1.5 m) at x = -60; the 2 m footway crossing near x = -19.
  near(gapAt(gaps, -60, 0.1).length, 1.5, 0.05, "gate gap");
  near(gapAt(gaps, -19, 1).length, 2, 0.05, "footway gap");
  assert.equal(along([[-5, 55], [-5, 75]]).gaps.length, 0, "the fence's northward stretch has no gap");
});

test("a gate's width tag sets its gap; an oblique crossing opens width / sin(angle); a footbridge passes over", () => {
  const { pieces, gaps } = along([[84, -40], [108, -40]]);
  assert.equal(gaps.length, 2, JSON.stringify(gaps));
  near(gapAt(gaps, 90).length, 3, 0.05, "gate width=3");
  near(gapAt(gaps, 100).length, 4, 0.1, "2 m footway at 30°");
  // The footbridge at x = 105 passes over: the fence runs on under it.
  assert.ok(!gaps.some((gap) => Math.abs(gap.at[0] - 105) < 1.5), "no gap under the footbridge");
  assert.ok(pieces.some((p) => p.from < 105 - 84 - 1 && p.to > 105 - 84 + 1), "one piece runs on under the footbridge");
});

test("a crossing flatter than about 14° opens a gap of width / 0.25, not width / sin(angle)", () => {
  const { gaps } = along([[84, -20], [108, -20]]);
  assert.equal(gaps.length, 1, JSON.stringify(gaps));
  near(gaps[0].at[0], 96, 0.2, "gap centre");
  near(gaps[0].length, 8, 0.15, "2 m path at 8°");
});

test("a gate where the map splits a fence into two ways opens its full width between them", () => {
  // The fence runs obliquely from (84, 6) through the gate at (95, 10) to (106, 14).
  const fromGate = (position, [a, b]) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const p = [a[0] + ((b[0] - a[0]) * position) / length, a[1] + ((b[1] - a[1]) * position) / length];
    return Math.hypot(p[0] - 95, p[1] - 10);
  };
  const west = along([[84, 6], [95, 10]]);
  const east = along([[95, 10], [106, 14]]);
  near(fromGate(west.pieces.at(-1).to, [[84, 6], [95, 10]]), 0.75, 0.03, "west half ends half a gate short");
  near(fromGate(east.pieces[0].from, [[95, 10], [106, 14]]), 0.75, 0.03, "east half starts half a gate on");
});

test("a wall is cut where a T0 tile's side crosses it, the pieces meeting there, and keeps its tagged height", () => {
  // w402, a 2.5 m wall (its height tag) from (-10, 85) to (15, 85).
  const wall = along([[-10, 85], [15, 85]]);
  // The T0 tiles' west sides crossing it (metres along it from its west end).
  const cuts = [...new Set(levelTiles("plain", "l0").filter((t) => t.bounds[1] <= 85_000 && 85_000 < t.bounds[3]).map((t) => t.bounds[0] / 1000))].filter((x) => x > -10 && x < 15).map((x) => x + 10).sort((a, b) => a - b);
  assert.equal(wall.pieces.length, cuts.length + 1, JSON.stringify({ pieces: wall.pieces, cuts }));
  assert.equal(wall.gaps.length, 0);
  cuts.forEach((c, k) => {
    near(wall.pieces[k].to, c, 1e-3, `piece ${k} ends on the tile side`);
    near(wall.pieces[k + 1].from, c, 1e-3, `piece ${k + 1} starts on it`);
  });
  for (const piece of wall.pieces) near(piece.height_m, wall.pieces[0].height_m, 1e-3, "each piece its height");
  // Drawn taller than a fence without a height tag by the wall's tag, 2.5 m,
  // against the fence's default, 1.5 m (classify.mjs; docs/CHUNK_FORMAT.md).
  const fence = along([[84, -20], [108, -20]]).pieces[0];
  near(wall.pieces[0].height_m - fence.height_m, 2.5 - 1.5, 1e-3, "tagged height over the default fence's");
});

test("fences and walls stand at levels 0, 1 and 2, cut at their gates there too; levels 3 and 4 draw none", () => {
  for (const tag of ["l0", "l1", "l2"]) {
    const tiles = levelTiles("plain", tag);
    // The fence w404 and its one opening, 8 m (a 2 m path at 8°), at every level that draws barriers.
    const lines = tiles.flatMap((t) => t.barriers).filter((b) => b.lines[0].every(([, , z]) => Math.abs(-z + 20) < 0.01));
    assert.ok(lines.length >= 2, `${tag}: ${lines.length} pieces of w404`);
    const xs = lines.flatMap((b) => [b.lines[0][0][0], b.lines[0].at(-1)[0]]).sort((a, b) => a - b);
    assert.ok(xs.some((x) => Math.abs(x - 92) < 0.3) && xs.some((x) => Math.abs(x - 100) < 0.3), `${tag}: the opening's ends ${xs}`);
    assert.ok(tiles.flatMap((t) => t.barriers).some((b) => b.barrier_class === "wall"), `${tag}: the wall w402`);
  }
  for (const tag of ["l3", "l4"]) assert.deepEqual(levelTiles("plain", tag).flatMap((t) => t.barriers), [], tag);
  // Their feet under the ground: at levels 0 and 1 by at least level 1's
  // tolerance (0.15 m, so a barrier meets either level's ground), at level 2
  // by at least its own (0.4 m).
  const { place } = built.plain;
  const surface = createTerrainSurface({ raster: loadTerrainRaster(place.terrain), projection: createProjection(place.origin), gridM: place.terrain_grid_m });
  const vertex = (i, j) => surface.vertexElevation(i, j);
  for (const [tag, under] of [["l0", 0.15], ["l1", 0.15], ["l2", 0.4]]) {
    let points = 0;
    for (const { lines } of levelTiles("plain", tag).flatMap((t) => t.barriers)) {
      for (const [x, y, z] of lines[0]) {
        const ground = surveyAt(vertex, place.terrain_grid_m, [Math.round(x * 1000), Math.round(-z * 1000)]);
        assert.ok(y <= ground - under + 1e-4, `${tag}: a barrier's foot at ${x}, ${z} is ${round3(y - ground)} m from the ground`);
        points += 1;
      }
    }
    assert.ok(points > 20, `${tag}: ${points} barrier points`);
  }
});

test("every key's material is its key's: terrain, a road class's, an area's by its tags, the sea's water", () => {
  const MATERIAL = { terrain: "terrain", "road:vehicle": "road_vehicle", "road:pedestrian": "road_pedestrian", "area:w301": "area_park", "area:w302": "area_leisure", "area:w303": "area_grass", skirt: "skirt" };
  const seen = new Set();
  for (const name of ["plain", "sea"]) {
    for (const { key, material } of checkOf(name).tiles.flatMap((t) => t.triangles)) {
      assert.equal(material, key.startsWith("sea") ? "water" : MATERIAL[key], `${name}: ${key}`);
      seen.add(key.startsWith("sea") ? "sea" : key);
    }
  }
  assert.deepEqual([...seen].sort(), [...Object.keys(MATERIAL), "sea"].sort());
});

test("levels 3 and 4 are made by their own settings: areas, paths and buildings each level keeps", () => {
  const keys = (tag) => new Set(levelTiles("plain", tag).flatMap((t) => t.triangles.map((x) => x.key)));
  // The park (2 750 m²) is kept by level 3 (areas from 2 000 m²), not by level 4 (from 8 000 m²);
  // the grass (1 200 m²) by neither.
  assert.ok(keys("l3").has("area:w301") && !keys("l4").has("area:w301"), JSON.stringify([[...keys("l3")], [...keys("l4")]]));
  assert.ok(!keys("l3").has("area:w303") && keys("l2").has("area:w303"));
  // Paths: drawn at levels 0 to 2, at neither coarse level (min_path_width_m
  // null). Level 2 keeping the 2 m paths is the design, not a lapse: it is
  // meshed from the same partition and shared borders as levels 0 and 1
  // (exact borders between them), so it keeps every area and way; a place
  // cannot ask it to drop any (place.mjs refuses far_levels[1]'s
  // min_path_width_m, docs/SHAPES.md, The levels).
  for (const tag of ["l0", "l1", "l2"]) assert.ok(keys(tag).has("road:pedestrian"), tag);
  for (const tag of ["l3", "l4"]) assert.ok(!keys(tag).has("road:pedestrian") && keys(tag).has("road:vehicle"), tag);
  // Buildings: every one at levels 0 to 2; level 3 leaves out those under
  // 50 m² (the shed w111, 36 m²), level 4 those under 100 m² (and w112, 81 m²).
  const areaOf = (ring) => Math.abs(ring.reduce((sum, p, k) => sum + p[0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * p[1], 0)) / 2;
  const sizes = (tag) => levelTiles("plain", tag).flatMap((t) => t.buildings.map((b) => Math.round(areaOf(b.rings[0]) - b.rings.slice(1).reduce((sum, r) => sum + areaOf(r), 0)))).sort((a, b) => a - b);
  const near = sizes("l0");
  assert.ok(near.includes(36) && near.includes(81) && near.length === 10, JSON.stringify(near));
  // Each level's areas the near ones to its 16-bit step (a T0 tile's width · 2^T over 65535, three
  // tiles wide for a building grown by one: the area to 4 · √area · step and half a square metre).
  const width = (levelTiles("plain", "l0")[0].bounds[2] - levelTiles("plain", "l0")[0].bounds[0]) / 1000;
  const same = (got, want, T, tag) => {
    assert.equal(got.length, want.length, `${tag}: ${JSON.stringify(got)}`);
    got.forEach((a, k) => assert.ok(Math.abs(a - want[k]) <= 0.5 + 4 * Math.sqrt(want[k]) * (3 * width * 2 ** T) / 65535, `${tag}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`));
  };
  for (const [T, tag] of [[1, "l1"], [2, "l2"]]) same(sizes(tag), near, T, tag);
  same(sizes("l3"), near.filter((a) => a >= 50), 3, "l3");
  same(sizes("l4"), near.filter((a) => a >= 100), 4, "l4");
});

test("without a water level, a raster that does not cover every built cell whole and 10 m round it is refused up front, naming the cells", () => {
  assert.notEqual(built.uncovered.code, 0);
  // The synthetic raster covers the outline only (±160 m, ±140 m): both T2 cells built lack data.
  const match = built.uncovered.output.match(/the terrain raster has no data at \d+ survey vertices the build meshes as land, in the cells built and 10 m round them [^:]*: ((?:\d+\/\d+\/\d+ \d+(?:, )?)+);/u);
  assert.ok(match, built.uncovered.output.slice(-1500));
  assert.equal(match[1].split(", ").length, 2, match[1]);
  assert.doesNotMatch(built.uncovered.output, /quarters 1 \//u, "refused before any meshing");
});

test("buildings follow the tag rules and the outline (to the tile's half step): one tile each, the one holding the centroid", (t) => {
  const place = built.plain.place;
  const projection = createProjection(place.origin);
  const features = new Map([...readOsmFeatures(place.osm, projection)].map((f) => [f.source_key, f]));
  const drawn = levelTiles("plain", "l0").flatMap((t) => t.buildings.map((b) => ({ tile: t, ...b })));
  // The drawn buildings with a map outline: its points (each rounded to the
  // millimetre, as the build draws a footprint: buildings.mjs) and theirs
  // the same, to half a 16-bit step on each axis of the tile drawing it (its
  // buildings node's own quantization, tests/reader.mjs steps), what 16 bits hold.
  const byKey = (key) => {
    const outline = features.get(key).area.flat(2).map((p) => p.map((v) => Math.round(v * 1000) / 1000));
    return drawn.filter((b) => {
      const [hx, , hn] = b.tile.steps.buildings.map((v) => v / 2 + 1e-9);
      const same = (p, list) => list.some((q) => Math.abs(p[0] - q[0]) <= hx && Math.abs(p[1] - q[1]) <= hn);
      const points = b.rings.flat().map(([x, z]) => [x, -z]);
      const match = points.every((p) => same(p, outline)) && outline.every((p) => same(p, points));
      if (match && key === "w110") {
        const off = (p, list) => Math.min(...list.map((q) => Math.max(Math.abs(p[0] - q[0]) / hx, Math.abs(p[1] - q[1]) / hn)));
        t.diagnostic(`w110: worst point ${Math.max(...points.map((p) => off(p, outline)), ...outline.map((p) => off(p, points))).toFixed(3)} of half a step (half a step ${(hx * 1000).toFixed(3)} mm east, ${(hn * 1000).toFixed(3)} mm north)`);
      }
      return match;
    });
  };
  const todo = JSON.parse(readFileSync(join(built.plain.out, "todo.json"), "utf8"));
  const lifted = new Map(todo.buildings_lifted.map((l) => [l.source_key, l]));
  // By the height tag, by building:levels (3 m a level), the default guess.
  assert.deepEqual([buildingHeight(features.get("w101").tags), buildingHeight(features.get("w102").tags), buildingHeight(features.get("w103").tags)],
    [{ height_m: 9, height_rule: "osm_height" }, { height_m: 9, height_rule: "osm_levels" }, { height_m: 6, height_rule: "default" }]);
  for (const key of ["w101", "w102"]) {
    assert.ok(!lifted.has(key));
    assert.deepEqual(byKey(key).map((b) => Math.round(b.height_m * 1000) / 1000), [9], `${key} (to the tile's millimetre)`);
  }
  assert.deepEqual([lifted.get("w103").height_m, lifted.get("w103").height_rule], [6, "default"]);
  assert.equal(byKey("w103").length, 1);
  // The courtyard multipolygon keeps its hole.
  assert.deepEqual(byKey("r301").map((b) => b.rings.length), [2]);
  // Centroid outside the outline: not drawn.
  assert.deepEqual(byKey("w107"), []);
  // Across the cell border x = 0, its centroid at x = -1: drawn once, by the T0 tile holding its centroid.
  const straddling = byKey("w106");
  assert.equal(straddling.length, 1);
  const [w, , e] = straddling[0].tile.bounds;
  assert.ok(w <= -1000 && -1000 < e, straddling[0].tile.name);
  // Every building of the map with its centroid inside is drawn, once.
  for (const key of ["w101", "w102", "w103", "w106", "w108", "w109", "w110", "w111", "w112", "r301"]) assert.equal(byKey(key).length, 1, key);
});

test("roads and areas show in the ground by precedence: the smaller area over the larger, a road over an area", () => {
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const shownAt = (east, north) => {
    const p = [east * 1000, north * 1000];
    const hits = levelTiles("plain", "l0").flatMap((t) => t.triangles).filter(({ mm: [a, b, c] }) => orient(a, b, p) >= 0 && orient(b, c, p) >= 0 && orient(c, a, p) >= 0);
    assert.equal(new Set(hits.map((h) => h.key)).size, 1, `${east}, ${north}: ${hits.map((h) => h.key)}`);
    return hits[0].key;
  };
  assert.equal(shownAt(-70, -72), "area:w302", "the playground shows over the park");
  assert.equal(shownAt(-40, -72), "area:w301", "the park shows around it");
  assert.equal(shownAt(-19.5, -72), "road:pedestrian", "the footway shows over the park");
  assert.equal(shownAt(0, 3), "road:vehicle", "the street");
  // A tunnel is underground: not drawn on the ground (w203 runs from (30, -80) to (35, -70)).
  assert.equal(shownAt(32.5, -75), "terrain");
});

test("a way whose nodes all coincide is drawn as nothing, and said by name", () => {
  assert.match(built.onePoint.output, /^not drawn, their line one point long: w505 w506$/mu);
  assert.doesNotMatch(built.plain.output, /their line one point long/u);
});

test("steps are no road, and the build's report says how they are drawn", () => {
  const { road_types: types } = JSON.parse(readFileSync(join(built.plain.out, "todo.json"), "utf8"));
  // The four flights w501 to w504, all in the place.
  assert.equal(types.not_drawn.steps, undefined);
  assert.equal(types.steps, 4);
  const { stairs = [], stairs_left_out: left = [] } = JSON.parse(readFileSync(join(built.plain.out, "todo.json"), "utf8"));
  assert.equal(stairs.length + left.length, 4);
  assert.match(built.plain.output, /flights of steps 4 \(todo\.json stairs, stairs_left_out\)/u);
});

test("the sea is water at the water level at every level, its palette keys sea, material water", () => {
  const levels = new Set();
  const world = JSON.parse(readFileSync(join(built.sea.out, "world.json"), "utf8"));
  assert.equal(world.water_level_m, 55);
  for (const tile of checkOf("sea").tiles) {
    const sea = tile.triangles.filter((t) => t.key.startsWith("sea"));
    if (sea.length === 0) continue;
    levels.add(tile.level);
    for (const { h } of sea) for (const y of h) assert.equal(y, 55, tile.name);
  }
  assert.deepEqual([...levels].sort(), [0, 1, 2, 3, 4]);
  // Their material: water.
  const materials = new Set(checkOf("sea").tiles.flatMap((t) => t.triangles).filter((t) => t.key.startsWith("sea")).map((t) => t.material));
  assert.deepEqual([...materials], ["water"]);
});
