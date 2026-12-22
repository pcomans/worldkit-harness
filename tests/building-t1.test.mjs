// The cheap T1 form (docs/BUILDINGS.md, In the build, The levels): at
// tile level T1 a hero's building file draws its far form, the stand-in
// T2 to T4 already draw, not its near form. A look's generated file is
// drawn at T0 only: from T1 on the building is its record's boxes in the
// look's colours (docs/LOOKS.md, From afar; PHP-222 branch 1;
// tests/look-wiring.test.mjs checks those boxes against the plain
// build's). T0 draws the near form as before; neither leaves a hole at the
// switch. Made-up place only (tests/fixtures/world-place.mjs: the hero
// w200 and the looks of w300 to w380).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { ClipType, combine, shrunkBy } from "../pipeline/lib/booleans.mjs";
import { area, signedRingArea } from "../pipeline/lib/geometry.mjs";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { lookSet } from "./fixtures/look-set.mjs";
import { BUILDING_FILE_WAYS, EAST_CELL, LOOK_RINGS, PROJECTION, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";
import { treeTiles } from "./reader.mjs";

// A building file's triangle's swatch (docs/BUILDINGS.md, Colours): a textured
// one's from its material (swatch_<id>, no vertex colours); a flat one (glass,
// frame) in the piece material has its colour per vertex.
const swatchOfTriangle = (t) => (t.material.startsWith("swatch_") ? PALETTE.swatches.find((s) => `swatch_${s.id}` === t.material) : null);
const colourOf = (t) => swatchOfTriangle(t)?.colour ?? hex(t.colour);

const run = (args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
// Every tile of a build's world tree per tile level (T0 to T4; tests/reader.mjs).
const tilesOf = (out) => [0, 1, 2, 3, 4].map((T) => treeTiles(out, { T, projection: PROJECTION }));
// A building's box (world x, z), with the cornice's 0.6 m round it.
const BOXES = {
  w200: [40, 92, 120, 120],
  ...Object.fromEntries(["w300", "w310", "w320", "w330", "w370", "w380"].map((k) => {
    const xs = LOOK_RINGS[k].map((p) => p[0]);
    const ys = LOOK_RINGS[k].map((p) => p[1]);
    return [k, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]];
  })),
};
const inBox = ([x0, y0, x1, y1]) => ([x, , z]) => x >= x0 - 0.7 && x <= x1 + 0.7 && -z >= y0 - 0.7 && -z <= y1 + 0.7;
// The solid of building `key` in a tile level: the pieces wholly in its box whose plan centre (their
// points' mean) lies in the box itself, in one tile (the tile keeps a piece's triangles, not which
// solid each was: tests/reader.mjs; a neighbour's facade on a shared wall lies in both boxes'
// margins, its centre on its own side).
const centreIn = ([x0, y0, x1, y1]) => (p) => {
  const points = p.triangles.flatMap((t) => t.points);
  const [x, n] = [points.reduce((s, q) => s + q[0], 0) / points.length, -points.reduce((s, q) => s + q[2], 0) / points.length];
  return x >= x0 && x <= x1 && n >= y0 && n <= y1;
};
function solidOf(level, key) {
  const found = level.map((t) => ({ tile: t.id, piece: { triangles: t.pieces.filter((p) => p.triangles.every((tri) => tri.points.every(inBox(BOXES[key]))) && centreIn(BOXES[key])(p)).flatMap((p) => p.triangles) } })).filter((f) => f.piece.triangles.length);
  assert.equal(found.length, 1, `${key}: one tile with its solid at this tile level (found ${found.length})`);
  return found[0];
}
// Each building's outline in plan (east, north).
const OUTLINES = { w200: BUILDING_FILE_WAYS.find((w) => w.id === 200).points.slice(0, -1), w300: LOOK_RINGS.w300, w310: LOOK_RINGS.w310, w320: LOOK_RINGS.w320, w330: LOOK_RINGS.w330, w370: LOOK_RINGS.w370, w380: LOOK_RINGS.w380 };
const ccw = (ring) => (signedRingArea(ring) < 0 ? [...ring].reverse() : ring);
const round = (v) => Math.round(v * 100) / 100;
const triangles = (piece) => piece.triangles.length;
const hex = (c) => `#${c.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
// A solid seen from above: the union of its triangles' plans (world x, -z).
function planOf(piece) {
  const flat = piece.triangles.map((t) => t.points.map(([x, , z]) => [x, -z]))
    .filter((ring) => Math.abs(signedRingArea(ring)) > 1e-9).map((ring) => [signedRingArea(ring) < 0 ? [...ring].reverse() : ring]);
  return combine(ClipType.Union, flat, []);
}

test("T1 draws a hero's far form (the near form at T0, the far form at T1 as at T2, its colours) and a look's boxes in its far colours; no hole at the switch; two builds the same bytes", { timeout: 900_000 }, async () => {
  const dir = temporaryDir();
  const { place } = writeWorldPlace(join(dir, "set"), { buildingFile: "drawn", looks: "set", lookFiles: lookSet() });
  const outs = [join(dir, "out"), join(dir, "again")];
  for (const out of outs) {
    const built = await run([place, out, "--grade", `--start=${EAST_CELL}`]);
    assert.equal(built.code, 0, built.output.slice(-4000));
  }
  const todo = readJson(join(outs[0], "todo.json"));
  const entries = new Map([...todo.building_files, ...todo.looks].map((e) => [e.key, e]));
  assert.deepEqual([...entries.keys()].sort(), ["w200", "w300", "w310", "w320", "w330", "w370", "w380"]);
  const levels = tilesOf(outs[0]);
  const heroes = new Set(todo.building_files.map((e) => e.key));
  assert.deepEqual([...heroes], ["w200"]);
  for (const [key, e] of entries) {
    const near = solidOf(levels[0], key);
    // T0: the near form, in its owner tile.
    assert.equal(near.tile, e.owner, `${key}: T0 in its owner tile`);
    assert.equal(triangles(near.piece), e.triangles.near, `${key}: T0 is the near form`);
    let farPlan;
    if (heroes.has(key)) {
      // A hero at T1: its far form, in its owner tile's parent.
      const t1 = solidOf(levels[1], key);
      const t2 = solidOf(levels[2], key);
      const [, ox, oy] = e.owner.split("/").map(Number);
      assert.equal(t1.tile, `17/${Math.floor(ox / 2)}/${Math.floor(oy / 2)}`, `${key}: T1 in its owner tile's parent`);
      assert.equal(triangles(t1.piece), e.triangles.far, `${key}: T1 is the far form (${triangles(t1.piece)} triangles, the far form has ${e.triangles.far})`);
      assert.deepEqual([...new Set(t1.piece.triangles.map(colourOf))].sort(), [...e.colours.far].sort(), `${key}: T1 in the far colours`);
      // The same far form as T2 draws: as many triangles, each T1 point on a T2 point (the tiles quantize over their own rectangles, T2's a few millimetres a step).
      assert.equal(triangles(t2.piece), triangles(t1.piece), `${key}: T1's far form is T2's`);
      const t2Points = t2.piece.triangles.flatMap((t) => t.points);
      for (const p of t1.piece.triangles.flatMap((t) => t.points)) assert.ok(t2Points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.02), `${key}: T1's point ${p} on no T2 point`);
      // Each triangle in its swatch's material (the fixture's far form is all textured swatches), its roughness and metallic the palette's.
      for (const g of t1.piece.triangles) {
        const sw = swatchOfTriangle(g);
        assert.ok(sw, `${key}: a T1 triangle in ${g.material}, not a textured swatch's material`);
        assert.deepEqual([g.roughness, g.metallic], [sw.roughness, sw.metallic], `${key}: ${g.material}'s roughness and metallic`);
      }
      farPlan = planOf(t1.piece);
    } else {
      // A look at T1: no piece of its file; its record's boxes, in its far colours.
      assert.equal(e.triangles.far, undefined, `${key}: a look's file has no far form`);
      assert.ok(!levels[1].some((t) => t.pieces.some((p) => p.triangles.every((tri) => tri.points.every(inBox(BOXES[key]))) && centreIn(BOXES[key])(p))), `${key}: a piece of its file at T1`);
      const boxes = levels[1].flatMap((t) => t.buildings).filter((b) => b.rings.every((r) => r.every(([x, z]) => inBox(BOXES[key])([x, 0, z]))));
      assert.ok(boxes.length > 0, `${key}: no box at T1`);
      for (const b of boxes) {
        for (const t of b.triangles) {
          assert.ok(t.colour && e.colours.far.includes(hex(t.colour)), `${key}: a box triangle at T1 in ${t.colour && hex(t.colour)}, not one of its far colours ${e.colours.far}`);
          // Its band's largest far swatch's roughness and metallic (look-facade.mjs farSurfaces).
          assert.ok(PALETTE.swatches.some((sw) => t.roughness === sw.roughness && t.metallic === sw.metallic), `${key}: box triangle ${hex(t.colour)} roughness ${t.roughness}, metallic ${t.metallic}: no swatch's`);
        }
      }
      farPlan = combine(ClipType.Union, boxes.map((b) => b.rings.map((r, k) => {
        const ring = ccw(r.map(([x, z]) => [x, -z]));
        return k === 0 ? ring : [...ring].reverse();
      })), []);
    }
    // No hole where T0 hands over to T1: the far form covers the building's
    // outline (2 cm in from the map's ring: its points are degrees to seven
    // places); what of the near form it does not cover is detail standing
    // out of the wall (sills, cornices, frames: OVERHANG within 0.65 m), which
    // the far form leaves out at T1 as it does at T2.
    const outline = [[ccw(OUTLINES[key])]];
    const hole = area(combine(ClipType.Difference, shrunkBy(outline, 0.02), farPlan));
    assert.ok(hole < 0.01, `${key}: ${hole} m² of its outline not covered by the far form at T1`);
    const dropped = combine(ClipType.Difference, planOf(near.piece), farPlan);
    const beyond = area(combine(ClipType.Difference, dropped, shrunkBy(outline, -0.65)));
    assert.ok(beyond < 0.01, `${key}: ${beyond} m² of the near form not under the far form lies more than 0.65 m out of the outline`);
    console.log(`${key}: the near form's plan ${round(area(planOf(near.piece)))} m², the far form's ${round(area(farPlan))} m²; ${round(area(dropped))} m² of the near form (details out of the wall) not under the far form`);
  }
  // Two builds of one place: the same bytes.
  const files = (root) => readdirSync(root, { recursive: true }).filter((f) => /^tiles\//u.test(f) || ["world.json", "todo.json"].includes(f)).sort();
  assert.deepEqual(files(outs[1]), files(outs[0]));
  for (const f of files(outs[0])) if (statSync(join(outs[0], f)).isFile()) assert.ok(readFileSync(join(outs[0], f)).equals(readFileSync(join(outs[1], f))), `${f} differs between two builds`);
});
