import { test } from "node:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import opentype from "opentype.js";
import { temporaryDir } from "./helpers.mjs";
import assert from "node:assert/strict";
import { lettering, fontOutlines } from "../pipeline/lib/hero-lettering.mjs";
import { signedVolume, closedSolidFaults, coplanarOverlapFaults, triangleArea } from "../pipeline/lib/solid-checks.mjs";

const square = (r) => [
  [-r, -r],
  [r, -r],
  [r, r],
  [-r, r],
];
// A square O with an island. Winding and ring order are not significant.
const rings = [square(1), square(2).reverse(), square(0.5)];
const valid = (mesh) => {
  assert.deepEqual(closedSolidFaults(mesh), []);
  assert.deepEqual(coplanarOverlapFaults(mesh), []);
};
test("raised type keeps counters, islands, outward winding and metric depth", () => {
  const mesh = lettering(rings, { height: 4, depth: 0.05 });
  valid(mesh);
  assert.ok(Math.abs(signedVolume(mesh) - 13 * 0.05) < 1e-8);
  assert.equal(mesh.inkCount, mesh.triangles.length);
});
test("printed type shares a closed board face without overlapping it", () => {
  const mesh = lettering(rings, { height: 4, depth: 0.2, board: [6, 5] });
  valid(mesh);
  assert.ok(Math.abs(signedVolume(mesh) - 6) < 1e-8);
  assert.ok(Math.abs(mesh.triangles.slice(0, mesh.inkCount).reduce((s, t) => s + triangleArea(mesh, t), 0) - 13) < 1e-8);
  assert.ok(mesh.triangles.slice(0, mesh.inkCount).every((t) => t.every((k) => mesh.positions[k][2] === 0.2)));
});
test("refuse empty, malformed, oversized and zero depth type", () => {
  const options = { height: 1, depth: 0.05 };
  for (const bad of [
    [],
    [
      [
        [0, 0],
        [1, 1],
      ],
    ],
    [square(NaN)],
    [
      [
        [0, 0],
        [1, 1],
        [0, 1],
        [1, 0],
      ],
    ],
  ])
    assert.throws(() => lettering(bad, options));
  for (const changed of [{ height: 0 }, { depth: 0 }, { board: [1, 1] }, { tolerance: -1 }])
    assert.throws(() => lettering(rings, { ...options, ...changed }));
});

// A made-up font of block letters: O a ring with an island and a round hole, I a bar, and a kerned pair.
function madeUpFont() {
  const box = (path, x, y, X, Y) => {
    path.moveTo(x, y);
    for (const p of [[X, y], [X, Y], [x, Y]]) path.lineTo(...p);
    path.close();
  };
  const glyph = (name, unicode, advanceWidth, draw) => {
    const path = new opentype.Path();
    draw(path);
    return new opentype.Glyph({ name, unicode, advanceWidth, path });
  };
  const o = glyph("O", 79, 700, (path) => {
    box(path, 100, 0, 600, 700);
    path.moveTo(200, 350);
    path.quadraticCurveTo(200, 600, 350, 600);
    path.quadraticCurveTo(500, 600, 500, 350);
    path.quadraticCurveTo(500, 100, 350, 100);
    path.quadraticCurveTo(200, 100, 200, 350);
    path.close();
    box(path, 300, 300, 400, 400);
  });
  const font = new opentype.Font({ familyName: "Made up", styleName: "Bold", unitsPerEm: 1000, ascender: 800, descender: -200,
    glyphs: [glyph(".notdef", 0, 500, () => {}), glyph("space", 32, 300, () => {}), glyph("I", 73, 300, (path) => box(path, 100, 0, 200, 700)), o] });
  const file = join(temporaryDir(), "made-up.otf");
  writeFileSync(file, Buffer.from(font.toArrayBuffer()));
  return file;
}
test("a font's outlines are closed, stand where the letters do, and make solid type", () => {
  const font = madeUpFont();
  const batch = fontOutlines(["I", "OI I", "I"], { font, tracking: 3 });
  assert.deepEqual([...batch.keys()], ["I", "OI I"]);
  const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-6, `${got} is not ${want}`));
  const box = (ring) => [0, 1].flatMap((k) => [Math.min(...ring.map((p) => p[k])), Math.max(...ring.map((p) => p[k]))]);
  const em = 48 / 1000;
  near(box(batch.get("I")[0]), [100 * em, 200 * em, 0, 700 * em]);
  const rings = batch.get("OI I");
  assert.equal(rings.length, 5);
  assert.ok(rings[1].length > 40, "a round hole keeps its curve");
  near(box(rings[1]), [200, 500, 100, 600].map((v) => v * em));
  // Each letter begins where those before it end, each 3 further along; a space has no outline but its width.
  near(box(rings[4]).slice(0, 2), [(700 + 300 + 300 + 100) * em + 9, (700 + 300 + 300 + 200) * em + 9]);
  valid(lettering(rings, { height: 0.6, depth: 0.08 }));
  const plate = lettering(rings, { height: 0.3, depth: 0.1, board: [1.6, 0.4], tolerance: 0.0045 });
  valid(plate);
  assert.ok(plate.inkCount > 0 && plate.inkCount < plate.triangles.length);
  assert.throws(() => fontOutlines(["IX"], { font }), /Missing glyph X in IX/);
  assert.throws(() => fontOutlines(["I"]), /font file/);
});
test("a board contains its whole label and tracking is explicit", () => {
  assert.throws(() => fontOutlines([""]), /nonempty/);
  assert.throws(() => fontOutlines(["A\nB"]), /single-line/);
  assert.throws(() => fontOutlines(["A"], { tracking: -1 }), /Tracking/);
  assert.throws(() => lettering([square(1)], { height: 0.4, depth: 0.1, board: [0.8, 0.4] }), /inside board/);
});
