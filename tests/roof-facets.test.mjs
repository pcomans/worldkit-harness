import assert from "node:assert/strict";
import test from "node:test";

import { fitRecord, lookFacade } from "../pipeline/lib/look-facade.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { MIN_EAVE_M } from "../pipeline/lib/roof-shapes.mjs";
import { slopedRoof, tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { look, massing } from "./fixtures/look-outlines.mjs";

// Four walls, one split eave, an interior peak. Facets are in east, north,
// height relative to the top. Input order and winding can vary per triangle.
const outline = [[1, 1], [13, 1], [13, 9], [1, 9]];
const ring = outline.map(([x, y]) => [x, -y]);
const boundary = [[1, 1, -2], [6, 1, -1], [13, 1, -2], [13, 9, -3], [1, 9, -2]];
const facets = boundary.map((p, i) => [p, boundary[(i + 1) % boundary.length], [7, 5, 0]]);
facets[2].reverse();
const draw = (faces = facets, walls = ring) => slopedRoof([walls], { facets: faces }, 1, 11, "example");

test("facet cap follows a rounded wall in either direction, including the eave break", () => {
  const shifted = facets.map((face) => face.map(([e, n, d]) => [e + 0.001, n, d]));
  for (const walls of [ring, [...ring].reverse()]) {
    const roof = draw(shifted, walls);
    const cuts = roof.cutsAlong(ring[0], ring[1]);
    assert.deepEqual(cuts, [ring[0], [6.001, -1], ring[1]]);
    assert.deepEqual(roof.cutsAlong(ring[1], ring[0]), [...cuts].reverse());
    assert.deepEqual(cuts.map(roof.at), [9, 10, 9]);
    assert.equal(roof.cut[0].length, 5);
    assert.equal(roof.cut[0].reduce((s, [x, z], i, r) => s + x * r[(i + 1) % r.length][1] - z * r[(i + 1) % r.length][0], 0), 192);
    assert.ok(Math.abs(roof.at([6.501, -3]) - 10.5) < 1e-10);
    assert.equal(roof.verts.length, facets.length * 3);
    for (const normal of roof.normals) assert.ok(normal[1] > 0 && Math.abs(Math.hypot(...normal) - 1) < 1e-12);
  }
});

test("the look's closed cap and far box share the interior peak and wall cuts", () => {
  const gable = { planes: { facets }, rise_m: 3 };
  const file = readLook(look({ fit: fitRecord(outline) }), "example");
  const near = lookFacade(file, massing({ outline, height: 10 }), { gable });
  const cap = near.solids.find((s) => s.id === "gable");
  assert.equal(cap.triangles.length, 2 * facets.length + 2 * boundary.length);
  const building = { footprint: [[outline]], base_elevation_m: 1, height_m: 10, roof: gable };
  const stage = (level, box) => tileStage({ vertices: [], triangles: [], palette: [], buildings: [box], barriers: [], pieces: [], decks: [], objects: [] },
    { level, rect: [0, 0, 20000, 20000], skirt_m: 0.5, name: "example" });
  const far = stage(2, { ...building, colour: [90, 90, 95] });
  const roof = draw();
  assert.deepEqual([...far.parts[0].positions].slice(-roof.verts.length * 3), roof.verts.flat());
  const tile = stage(0, building);
  assert.equal(tile.collision.convex.length, facets.length);
  for (const [i, cloud] of tile.collision.convex.entries()) {
    const top = roof.verts.slice(3 * i, 3 * i + 3);
    assert.deepEqual([...cloud.points], top.flatMap(([x, y, z]) => [x, 1, z, x, y, z]));
  }
});

test("custom roofs refuse gaps, folds, bad seams, off-wall cuts and invalid heights", () => {
  const bad = (faces) => assert.throws(() => draw(faces), /example: .*facet/u);
  bad([]);
  bad(facets.map((face) => face.map(([e, n, d]) => [e === 6 ? 1.01 : e, n, d])));
  bad(facets.map((face) => face.map(([e, n, d]) => [e, n, d - 0.1])));
  assert.throws(() => slopedRoof([ring, ring], { facets }, 1, 11, "example"), /example: .*facet/u);
  bad(facets.slice(1));
  bad([...facets, facets[0]]);
  bad(facets.map((face) => face.map(([e, n, d]) => [e + 0.003, n, d])));
  bad(facets.map((face) => face.map(([e, n, d]) => e === 6 ? [6, 1.003, d] : [e, n, d])));
  bad(facets.map((face) => face.map(([e, n, d]) => e === 7 ? [17, n, d] : [e, n, d])));
  const torn = structuredClone(facets);
  torn[0][2][2] = -0.1;
  bad(torn);
  for (const height of [NaN, Infinity, 1, MIN_EAVE_M - 10.001]) {
    bad(facets.map((face) => face.map(([e, n, d]) => [e, n, e === 6 ? height : d])));
  }
  assert.throws(() => draw(facets, [ring[0], [4, -1], ...ring.slice(1)]), /example: .*facet/u);
});
