// The street objects' models (pipeline/lib/object-models.mjs, docs/CHUNK_FORMAT.md, Street objects):
// each variant a solid in the building file's form, the hydrants' modelled in
// Blender, the others' generated (vertices, triangle groups by colour with roughness and metallic), the
// library the build writes once per place. Each within its budget, closed
// and facing outward, its front toward -Z, its sizes those of the
// place's reference notes, the same bytes every time.

import assert from "node:assert/strict";
import test from "node:test";

import { BUDGETS, BURY_M, OBJECT_LIBRARY_VERSION, objectLibrary, readSolids, variantSolid as solidOf } from "../pipeline/lib/object-models.mjs";
import { closedSolidFaults, shells } from "../pipeline/lib/solid-checks.mjs";
import { OBJECT_KINDS } from "../pipeline/lib/object-kinds.mjs";

const SOLIDS = readSolids();
const variantSolid = (kind, variant) => solidOf(kind, variant, SOLIDS);
const meshOf = (solid) => ({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) });
const triangles = (solid) => solid.groups.reduce((n, g) => n + g.triangles.length, 0);
const span = (solid, axis) => [Math.min(...solid.positions.map((p) => p[axis])), Math.max(...solid.positions.map((p) => p[axis]))];

test("every variant of every modelled kind: within its kind's budget (the default at least its floor), closed and facing outward, its footings closed below the ground to at least 0.3 m and nothing below 0.35 m", () => {
  for (const kind of OBJECT_KINDS.filter((k) => k.model === true)) {
    const [low, high] = BUDGETS[kind.kind];
    for (const v of kind.variants) {
      const solid = variantSolid(kind.kind, v.name);
      const n = triangles(solid);
      assert.ok(n <= high, `${kind.kind} ${v.name}: ${n} triangles, over ${high}`);
      if (v.default) assert.ok(n >= low, `${kind.kind} ${v.name}: ${n} triangles, under ${low}`);
      assert.deepEqual(closedSolidFaults(meshOf(solid)), [], `${kind.kind} ${v.name}`);
      // Buried, so nothing floats on a slope: every shell
      // that meets the ground plane reaches at least BURY_M below it, none past 0.35 m.
      assert.equal(BURY_M, 0.3);
      const mesh = meshOf(solid);
      const parts = shells(mesh).map((list) => list.flatMap((k) => mesh.triangles[k].map((i) => mesh.positions[i][1])));
      const grounded = parts.filter((ys) => Math.min(...ys) <= 0);
      assert.ok(grounded.length > 0, `${kind.kind} ${v.name}: nothing stands on the ground`);
      for (const ys of grounded) assert.ok(Math.min(...ys) <= -0.3 + 1e-9 && Math.min(...ys) >= -0.35, `${kind.kind} ${v.name}: a footing reaching only ${Math.min(...ys)} m`);
      assert.ok(span(solid, 1)[0] >= -0.35, `${kind.kind} ${v.name}: a part ${span(solid, 1)[0]} m below the ground`);
      for (const g of solid.groups) {
        assert.match(g.colour, /^#[0-9a-f]{6}$/u);
        for (const s of ["roughness", "metallic"]) assert.ok(g[s] == null || (g[s] >= 0 && g[s] <= 1), `${kind.kind} ${v.name} ${s}`);
      }
      // Every vertex in a triangle, every index a vertex; millimetres.
      const used = new Set(solid.groups.flatMap((g) => g.triangles.flat()));
      assert.equal(used.size, solid.positions.length, `${kind.kind} ${v.name}: a vertex in no triangle`);
      assert.ok(solid.positions.flat().every((x) => Math.abs(x * 1000 - Math.round(x * 1000)) < 1e-6));
    }
  }
});

test("the forms of the reference notes: L1 8.5 m with its head toward -Z at 2.4 m, galvanised; L2 two lanterns either side; the bench's seat toward -Z, its back 0.82 m; the hydrant 0.79 m, its pumper toward -Z", () => {
  const near = (a, b, tol, why) => assert.ok(Math.abs(a - b) <= tol, `${why}: ${a}, not ${b}`);
  const l1 = variantSolid("street_lamp", "L1");
  near(span(l1, 1)[1], 8.5, 0.15, "L1 height");
  near(span(l1, 2)[0], -2.4 - 0.33, 0.15, "L1 reach toward -Z (the head's far end)");
  assert.ok(span(l1, 2)[1] < 0.2, "L1 reaches nothing toward +Z");
  const pole = l1.groups.find((g) => g.colour === "#9a9fa3");
  assert.ok(pole && pole.metallic > 0.5 && pole.roughness > 0.3, "L1's pole galvanised steel: metallic, matte");
  const l2 = variantSolid("street_lamp", "L2");
  near(span(l2, 2)[0], -1.2, 0.25, "L2's lantern toward -Z");
  near(span(l2, 2)[1], 1.2, 0.25, "L2's lantern toward +Z");
  assert.ok(l2.groups.some((g) => g.colour === "#3e5a6e" && g.metallic === 0), "L2 painted slate blue");
  const bench = variantSolid("bench", "back_wood");
  near(span(bench, 1)[1], 0.82, 0.03, "the back's top");
  near(span(bench, 0)[1] - span(bench, 0)[0], 1.8, 0.13, "the bench's length along X");
  assert.ok(bench.groups.some((g) => g.colour === "#9c7a55"), "wood slats");
  // The seat's front edge lies toward -Z of the back.
  const seatFront = span(bench, 2)[0];
  assert.ok(seatFront < -0.2 && span(bench, 2)[1] > 0.1, `the seat toward -Z, the back toward +Z (${span(bench, 2)})`);
  const backless = variantSolid("bench", "backless_metal");
  near(span(backless, 1)[1], 0.45, 0.03, "a backless bench's seat height");
  const hydrant = variantSolid("fire_hydrant", "white");
  near(span(hydrant, 1)[1], 0.79, 0.04, "the hydrant's height");
  assert.ok(-span(hydrant, 2)[0] > span(hydrant, 2)[1] + 0.05, "its pumper toward -Z");
  // The high-pressure one: taller, stouter, its top in the colour of its name, the rest as the others'.
  const colours = (name) => variantSolid("fire_hydrant", name).groups.map((g) => g.colour);
  const [blue, red, black] = ["high_blue", "high_red", "high_black"].map(colours);
  for (const name of ["high_blue", "high_red", "high_black"]) {
    const high = variantSolid("fire_hydrant", name);
    near(span(high, 1)[1], 0.91, 0.04, `${name}: its height`);
    assert.ok(span(high, 0)[1] - span(high, 0)[0] > 0.4, `${name}: its breadth`);
  }
  assert.equal(new Set([...blue, ...red, ...black]).size, new Set(blue).size + 2, "one colour each of its own");
});

// Made-up tree models: two of each variant, their sizes as a study's.
const TREE_VARIANTS = OBJECT_KINDS.find((k) => k.kind === "tree").variants.map((v) => v.name);
const TREE_MODELS = () => new Map(TREE_VARIANTS.map((name) => [name, [10, 40].map((dbh, i) => ({
  file: `${name}/${i}.glb`, bytes: 100 + i, sha256: `${i}`.repeat(64), seed: i + 1, dbh_cm: dbh, height_m: 4 + dbh / 5, crown_radius_m: 2, trunk_radius_m: dbh / 200,
  bark_triangles: 1000, cards: 50,
}))]));

test("the library: every modelled kind and variant at its index, its collision shape and draw range; the same text every time", () => {
  const library = objectLibrary(TREE_MODELS());
  assert.equal(library.format, "world-harness/object-library");
  assert.equal(library.version, OBJECT_LIBRARY_VERSION);
  assert.equal(OBJECT_LIBRARY_VERSION, 3);
  // Every kind with a model: the harness's own and the tree.
  const models = OBJECT_KINDS.map((k, index) => [k, index]).filter(([k]) => k.model);
  assert.deepEqual(library.kinds.map((k) => [k.kind, k.index]), models.map(([k, index]) => [k.kind, index]));
  // The tree's variants: each its models as listed, with a trunk collision standing on the ground.
  const tree = library.kinds.find((k) => k.kind === "tree");
  assert.deepEqual(tree.variants.map((v) => v.name), TREE_VARIANTS);
  for (const v of tree.variants) {
    assert.deepEqual(v.models.map((m) => [m.file, m.sha256, m.dbh_cm]), [[`${v.name}/0.glb`, "0".repeat(64), 10], [`${v.name}/1.glb`, "1".repeat(64), 40]]);
    for (const m of v.models) {
      assert.equal(m.collision.shape, "cylinder");
      assert.equal(m.collision.radius_m, m.dbh_cm / 200);
      assert.ok(Math.abs(m.collision.centre_m[1] - m.collision.height_m / 2) < 1e-9, `${v.name}: its trunk does not stand on the ground`);
      assert.ok(m.collision.height_m <= 3 && m.collision.height_m < m.height_m);
    }
  }
  // A tree variant without models: refused, named.
  const missing = TREE_MODELS();
  missing.delete("london_plane");
  assert.throws(() => objectLibrary(missing), /no tree models of london_plane/);
  for (const entry of library.kinds.filter((k) => k.kind !== "tree")) {
    const kind = OBJECT_KINDS[entry.index];
    assert.deepEqual(entry.variants.map((v) => [v.name, v.index]), kind.variants.map((v, k) => [v.name, k]));
    assert.deepEqual([entry.radius_m, entry.levels, entry.draw_m, entry.shadow], [kind.radius_m, kind.levels, kind.draw_m, kind.shadow]);
    for (const v of entry.variants) {
      assert.ok(["seen", "guess"].includes(v.form_evidence), `${entry.kind} ${v.name}`);
      assert.ok(["capsule", "box", "cylinder"].includes(v.collision.shape), `${entry.kind} ${v.name}`);
      // Its centre stated, standing on the ground (its lowest point at 0), within the model's own extent.
      const c = v.collision;
      assert.equal(c.centre_m.length, 3, `${entry.kind} ${v.name}: centre_m`);
      const half = c.shape === "box" ? c.size_m[1] / 2 : c.height_m / 2;
      assert.ok(Math.abs(c.centre_m[1] - half) < 1e-9, `${entry.kind} ${v.name}: its shape does not stand on the ground`);
      assert.ok(Math.abs(c.centre_m[2]) <= (span(v.solid, 2)[1] - span(v.solid, 2)[0]) / 2 + 1e-9, `${entry.kind} ${v.name}: its shape's centre off the model`);
      assert.equal(v.triangles, triangles(v.solid));
    }
  }
  assert.equal(JSON.stringify(objectLibrary(TREE_MODELS())), JSON.stringify(library));
  // Lamps and trees cast a shadow; the small objects do not.
  assert.deepEqual(library.kinds.map((k) => [k.kind, k.draw_m, k.shadow]), [["street_lamp", 320, true], ["bench", 100, false], ["fire_hydrant", 100, false], ["tree", 400, true]]);
  // The bench's form was guessed (no photo of one at the places); the lamps' and the hydrant's seen.
  assert.ok(library.kinds.find((k) => k.kind === "bench").variants.every((v) => v.form_evidence === "guess"));
  assert.ok(library.kinds.find((k) => k.kind === "fire_hydrant").variants.every((v) => v.form_evidence === "seen"));
});
