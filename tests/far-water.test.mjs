import assert from "node:assert/strict";
import test from "node:test";

import { FAR_LEVELS, levelLayers, levelSea } from "../pipeline/lib/far-levels.mjs";
import { intersect } from "../pipeline/lib/booleans.mjs";
import { area, distanceToLine, rectangle } from "../pipeline/lib/geometry.mjs";
import { round3 } from "../pipeline/lib/util.mjs";
import { assertWithinTolerance, buildLevelTiles, buildNoisy, orient, surveyAt, trianglesOf } from "./far-helpers.mjs";

// Water as shapes (docs/SHAPES.md, Water): each level's sea is drawn as
// triangles flat at the water level; land is drawn only landward of the
// level's waterline, whose vertices land and water share at the water
// level; inside the place every point is land or water, and the waterline
// is generalised only as far as the ground is flat.

const noise = (i, j, phase = 0) => (Math.sin(i * 12.9898 + j * 78.233 + phase) * 43758.5453) % 1;
const SQUARE = rectangle(0.5, 0.5, 255.5, 255.5);

// Every level of a place around a water level of 0, its survey
// height(i, j) at grid vertices 1 m apart: per level { level, tiles, sea }
// (sea: the level's sea parts as the build took them).
function waterLevels(height, place = SQUARE) {
  const heights = new Map();
  const vertex = (i, j) => {
    if (!heights.has(`${i},${j}`)) heights.set(`${i},${j}`, round3(height(i, j)));
    return heights.get(`${i},${j}`);
  };
  const surface = { vertexElevation: vertex };
  return {
    vertex,
    levels: FAR_LEVELS.map((level, index) => {
      const [tiles, sea] = [[], []];
      const { id, bands } = levelSea(surface, place, 1, 0, 16, level, 32 * level.tile_chunks);
      const recorded = (function* record() {
        for (const band of bands) {
          sea.push(...band.parts);
          yield band;
        }
      })();
      buildLevelTiles({
        level, number: index + 1, clip: place, layers: levelLayers(level, { turning: new Set(), sea: { id, bands: recorded }, roads: [], areas: [] }),
        gridM: 1, chunkCells: 32, surface, water: 0, write: (tile) => tiles.push(tile),
      });
      return { level, tiles, sea };
    }),
  };
}

// The vertices land and water triangles share (plan millimetres) with
// their heights: the waterline's.
function waterline(tiles) {
  const of = (key) => new Map(tiles.flatMap((tile) => trianglesOf(tile).filter((t) => (t.key === "sea") === key)
    .flatMap(({ mm, points }) => mm.map((p, k) => [`${p[0]},${p[1]}`, { p, height: points[k][1] }]))));
  const [water, land] = [of(true), of(false)];
  return [...water].filter(([at]) => land.has(at)).map(([, vertex]) => vertex);
}

// Whether plan point p (metres) lies in a triangle of the given kind
// (water or land), and the mesh's height there.
function drawnAt(tiles, p) {
  const q = p.map((value) => value * 1000);
  for (const tile of tiles) {
    for (const { key, mm, points } of trianglesOf(tile)) {
      const w = [orient(mm[1], mm[2], q), orient(mm[2], mm[0], q), orient(mm[0], mm[1], q)];
      if (w.some((value) => value < 0)) continue;
      return { water: key === "sea", height: (w[0] * points[0][1] + w[1] * points[1][1] + w[2] * points[2][1]) / orient(...mm) };
    }
  }
  return null;
}

// The re-check's shores, a waterline near x = 120 m.
const SHORES = {
  beach: (i, j) => 0.02 * (i - 120) + 0.02 * noise(i, j, 1),
  ripples: (i, j) => 0.02 * (i - 120) + 0.25 * Math.sin(j / 5) + 0.02 * noise(i, j, 1),
  bars: (i, j) => 0.02 * (i - 120) + 0.15 * Math.sin(i / 3) * (1 + 0.5 * Math.sin(j / 17)) + 0.02 * noise(i, j, 1),
  steep: (i, j) => 0.5 * (i - 120) + 0.05 * noise(i, j, 1),
  seawall: (i, j) => (i < 120 ? -2.5 + 0.05 * noise(i, j, 1) : 2 + 0.002 * j + 0.05 * noise(i, j, 1)),
};
const built = Object.fromEntries(Object.entries(SHORES).map(([name, height]) => [name, waterLevels(height)]));

test("water is triangles flat at the water level, and land and water cover each tile's part of the place with no gap and no overlap", () => {
  for (const [name, { levels }] of Object.entries(built)) {
    for (const { level, tiles } of levels) {
      let wet = 0;
      for (const tile of tiles) {
        const triangles = trianglesOf(tile);
        let covered = 0;
        for (const { key, mm, points } of triangles) {
          const doubled = orient(...mm);
          assert.ok(doubled > 0, `${name}, level ${level.tile_chunks}: a triangle not counter-clockwise`);
          covered += doubled / 2e6;
          if (key !== "sea") continue;
          wet += 1;
          for (const p of points) assert.equal(p[1], 0, `${name}: water at ${p[1]} m`);
        }
        const size = tile.size_m;
        const part = area(intersect(SQUARE, rectangle(tile.x * size, -(tile.z + 1) * size, (tile.x + 1) * size, -tile.z * size)));
        // The partition rounds the place's outline to the millimetre.
        assert.ok(Math.abs(covered - part) <= 4 * size * 0.001, `${name}, tile ${tile.x},${tile.z} of size ${size}: ${covered} m² drawn of ${part} m²`);
      }
      assert.ok(wet > 0, `${name}: no water triangles at the level with ${level.tile_chunks}-chunk tiles`);
    }
  }
});

test("the visible shore is the level's waterline: land and water share its vertices, at the water level, on the level's sea outline", () => {
  for (const [name, { vertex, levels }] of Object.entries(built)) {
    levels.forEach(({ level, tiles, sea }, index) => {
      const rings = sea.flat(2).map((ring) => [...ring, ring[0]]);
      const line = waterline(tiles);
      assert.ok(line.length > 0, `${name}, level ${index + 1}: land and water share no vertex`);
      for (const { p, height } of line) {
        const at = p.map((value) => value / 1000);
        assert.equal(height, 0, `${name}, level ${index + 1}: the waterline at ${at} lies at ${height} m`);
        const off = Math.min(...rings.map((ring) => distanceToLine(at, ring)));
        assert.ok(off <= 0.002, `${name}, level ${index + 1}: the waterline at ${at} is ${off.toFixed(4)} m off the level's sea`);
        // Generalised only as far as the ground is flat.
        assert.ok(Math.abs(surveyAt(vertex, ...at)) <= level.vertical_tolerance_m, `${name}, level ${index + 1}: the survey at ${at} is ${surveyAt(vertex, ...at)} m`);
      }
      // Drawn land at no survey vertex on the water's other side from it,
      // beyond the band the waterline is generalised in.
      for (const tile of tiles) {
        for (const { key, mm, points } of trianglesOf(tile)) {
          if (key === "sea") continue;
          const [xs, ys] = [mm.map((p) => p[0] / 1000), mm.map((p) => p[1] / 1000)];
          for (let i = Math.ceil(Math.min(...xs)); i <= Math.max(...xs); i += 1) {
            for (let j = Math.ceil(Math.min(...ys)); j <= Math.max(...ys); j += 1) {
              const q = [i * 1000, j * 1000];
              const w = [orient(mm[1], mm[2], q), orient(mm[2], mm[0], q), orient(mm[0], mm[1], q)];
              if (w.some((value) => value < 0)) continue;
              const mesh = (w[0] * points[0][1] + w[1] * points[1][1] + w[2] * points[2][1]) / orient(...mm);
              const survey = vertex(i, j);
              const band = level.vertical_tolerance_m / 2;
              assert.ok(!(mesh < 0 && survey > band) && !(mesh > 0 && survey < -band), `${name}, level ${index + 1}: land drawn at ${mesh.toFixed(3)} m where the survey is ${survey} m, at ${i},${j}`);
            }
          }
        }
      }
    });
  }
});

test("on cliffs, seawalls, steep valleys, spikes and ponds every level's waterline lies on survey within its vertical tolerance of the water", () => {
  // The opening and closing would move it metres up a cliff (24
  // tolerances at level 1 before): they move it only where the ground is
  // flat (docs/SHAPES.md, The land outline and the waterline).
  const clip = rectangle(1.3, 2.7, 250.1, 248.2);
  const ring = [...clip[0][0], clip[0][0][0]];
  for (const ground of ["cliff", "seawall", "steep", "spikes", "cornerpond", "noisy"]) {
    const { vertex } = buildNoisy(1, { ground, levels: [] });
    for (const level of FAR_LEVELS) {
      for (const band of levelSea({ vertexElevation: vertex }, clip, 1, 0, 16, level, 32 * level.tile_chunks).bands) {
        for (const polygon of band.parts.flat()) {
          for (const r of polygon) {
            r.forEach((a, k) => {
              const b = r[(k + 1) % r.length];
              // Along the place's outline and the band lines it is no waterline.
              if (distanceToLine(a, ring) < 1e-3 && distanceToLine(b, ring) < 1e-3) return;
              if (a[1] === b[1] && a[1] % (32 * level.tile_chunks) === 0) return;
              const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 8);
              for (let s = 0; s <= steps; s += 1) {
                const p = [a[0] + (s / steps) * (b[0] - a[0]), a[1] + (s / steps) * (b[1] - a[1])];
                if (distanceToLine(p, ring) < 1e-3) continue;
                assert.ok(Math.abs(surveyAt(vertex, ...p)) <= level.vertical_tolerance_m / 2 + 1e-9, `${ground}, tolerance ${level.vertical_tolerance_m}: the waterline at ${p} lies on survey ${surveyAt(vertex, ...p).toFixed(3)} m`);
              }
            });
          }
        }
      }
    }
  }
  // And the levels keep their bound with the waterline at the water level.
  for (const ground of ["cliff", "seawall"]) assertWithinTolerance(1, buildNoisy(1, { ground }), assert);
});

test("a rock and a pier standing above the water stay land at every level; a speck at the water becomes water", () => {
  // Sea at -2 m west of a 2 % beach; in it a 4 m rock and a pier 2 m
  // wide and 60 m long, both 2 m above the water, and a 4 m speck 5 cm
  // above it. Each is under every level's smallest area from level 2 on,
  // and the pier narrower than twice its outline tolerance.
  const height = (i, j) => {
    if (i >= 60 && i <= 63 && j >= 60 && j <= 63) return 2;
    if (i >= 40 && i <= 100 && j >= 150 && j <= 151) return 2; // about 2 m wide
    if (i >= 60 && i <= 63 && j >= 200 && j <= 203) return 0.05;
    return i < 160 ? -2 : 0.02 * (i - 160);
  };
  const { levels } = waterLevels(height);
  levels.forEach(({ tiles }, index) => {
    assert.equal(drawnAt(tiles, [61.5, 61.5])?.water, false, `level ${index + 1}: the rock`);
    assert.equal(drawnAt(tiles, [70.5, 150.5]).water, false, `level ${index + 1}: the pier`);
    assert.equal(drawnAt(tiles, [61.5, 201.5]).water, true, `level ${index + 1}: the speck`);
    assert.equal(drawnAt(tiles, [30.5, 30.5]).water, true, `level ${index + 1}: the sea`);
  });
});

test("flattened ponds and creeks at the water level build at every level: a pond a level keeps is water, one it drops land at the survey", () => {
  // The re-check's cases, behind a seawall over sea flattened 0.15 m
  // under the water: a 30 m tidal pond 5 cm under the water level, a park
  // pond 5 cm above it, a 6 m creek 5 cm under it reaching inland from
  // the sea. The far levels stopped the build on each. Level 1 keeps the
  // tidal pond as water; a level that drops a pond or the creek (its
  // smoothing lifts them out of the water or shrinks them under its
  // smallest area, its opening closes them) draws land there at the
  // survey, a few centimetres under the water level.
  const wall = (i, inner) => (i < 60 ? -0.15 : inner ?? 1.5 + 0.05 * noise(i, 0));
  const pond = (level) => (i, j) => wall(i, Math.hypot(i - 160, j - 128) < 15 ? level : undefined);
  const cases = {
    "tidal pond": [pond(-0.05), [160, 128], true],
    "park pond": [pond(0.05), [160, 128], false],
    creek: [(i, j) => wall(i, Math.abs(j - 128) < 3 ? -0.05 : undefined), [150, 128], null],
  };
  for (const [name, [height, at, wet]] of Object.entries(cases)) {
    const { levels } = waterLevels(height);
    levels.forEach(({ tiles }, index) => {
      const drawn = drawnAt(tiles, at);
      if (wet === false || (wet && index === 0)) assert.equal(drawn.water, wet, `${name}, level ${index + 1}: water ${drawn.water}`);
      if (!drawn.water) assert.ok(Math.abs(drawn.height - height(...at)) <= FAR_LEVELS[index].vertical_tolerance_m, `${name}, level ${index + 1}: land at ${drawn.height} m`);
    });
  }
});
