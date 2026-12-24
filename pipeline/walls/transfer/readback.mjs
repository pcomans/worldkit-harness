// Verify the encoded surfaces, feature labels and world collision against the fit.
import assert from "node:assert/strict";

export function checkPiecesCollision(meshes, shapes) {
  const collision = shapes.filter((c) => c.kind === "pieces");
  assert.ok(
    collision.length &&
      collision.every(
        (c) =>
          c.shape === "trimesh_backface" &&
          c.layer === "world" &&
          c.faces.length,
      ),
    "Missing world collider for fitted pieces",
  );
  assert.deepEqual(
    collision.flatMap((c) => c.faces),
    meshes.filter((m) => m.kind === "pieces").flatMap((m) => m.triangles),
  );
}

export function wallTriangles(row) {
  if (!Object.hasOwn(row, "footprint")) return 12 * row.sections;
  // A simple polygon with n corners has two (n-2)-triangle caps and n quads.
  const n = row.footprint?.vertices;
  if (!Number.isInteger(n) || n < 3 || n > row.sections)
    throw Error("Invalid physical footprint corner count");
  return 4 * n - 4;
}

export function labels(tile, meshes, rows) {
  const expected = new Map();
  for (const item of rows) {
    const name =
      (item.support ? "support/" : item.changed ? "fit/" : "same/") + item.key;
    expected.set(name, (expected.get(name) ?? 0) + item.vertices.length / 9);
  }
  const found = new Map();
  for (const mesh of meshes)
    for (const prim of mesh.primitives) {
      if (!prim.feature_ids) continue;
      for (let j = 0; j < prim.indices.length; j += 3) {
        const name = tile.features[prim.feature_ids[prim.indices[j]]].key;
        if (!/^(fit|same|support)\//.test(name)) continue;
        if (mesh.kind !== "pieces") throw Error("Wrong mesh for " + name);
        found.set(name, (found.get(name) ?? 0) + 1);
      }
    }
  assert.deepEqual(found, expected);
  return found;
}

// Mesh compression can permute triangles and rotate their corners, but must
// preserve both the oriented face and its owner. Compare against the plan
// independently of whether the two player variants agree with each other.
function faceKey(name, a, b, c) {
  const k = [
    a + "," + b + "," + c,
    b + "," + c + "," + a,
    c + "," + a + "," + b,
  ];
  return name + "|" + k.sort()[0];
}
function quantizer(lines, mesh) {
  const [west, south, east, north] = lines;
  const [w, s, e, n] = lines.map((v) => Math.round(v) / 1000);
  const span = 2 * mesh.n + 1;
  const side = (f) => Math.round(((f + mesh.n) * 65535) / span);
  return (x, y, z) =>
    [
      side(x === w ? 0 : x === e ? 1 : (1000 * x - west) / (east - west)),
      Math.round((z - mesh.translation[1]) / mesh.scale[1]),
      side(y === n ? 0 : y === s ? 1 : (north - y * 1000) / (north - south)),
    ].join(",");
}
export function checkGeometry(tile, meshes, { pieces, ground }, lines) {
  for (const [kind, rows] of [
    ["pieces", pieces],
    ["ground", ground],
  ]) {
    if (!rows.length) continue;
    const mesh = meshes.find((m) => m.kind === kind);
    if (!mesh) throw Error("Missing geometry for " + kind);
    const q = quantizer(lines, mesh);
    const needed = new Map();
    function expect(name, a, b, c) {
      const key = faceKey(name, a, b, c);
      needed.set(key, (needed.get(key) ?? 0) + 1);
    }
    // GLB reverses the stage's winding. Pieces also pass through addPieces,
    // which already reversed the plan. Ground indices start in the stage's order.
    for (const r of rows) {
      if (kind === "pieces") {
        const name =
          (r.support ? "support/" : r.changed ? "fit/" : "same/") + r.key;
        const v = r.vertices;
        const point = (i) => q(v[i], v[i + 1], v[i + 2]);
        for (let i = 0; i < v.length; i += 9)
          expect(name, point(i), point(i + 3), point(i + 6));
      } else {
        const v = r.positions;
        const point = (i) => q(v[i], -v[i + 2], v[i + 1]);
        const vs = Array.from({ length: v.length / 3 }, (_, i) => point(3 * i));
        const idx = r.indices;
        for (let i = 0; i < idx.length; i += 3)
          expect("", vs[idx[i]], vs[idx[i + 2]], vs[idx[i + 1]]);
      }
    }
    for (const p of mesh.primitives) {
      const vs = Array.from({ length: p.q.length / 3 }, (_, i) =>
        [p.q[3 * i], p.q[3 * i + 1], p.q[3 * i + 2]].join(","),
      );
      const idx = p.indices;
      for (let t = 0; t < idx.length; t += 3) {
        const name =
          kind === "ground" ? "" : tile.features[p.feature_ids[idx[t]]].key;
        const key = faceKey(name, vs[idx[t]], vs[idx[t + 1]], vs[idx[t + 2]]);
        const n = needed.get(key);
        if (n === 1) needed.delete(key);
        else if (n) needed.set(key, n - 1);
      }
    }
    if (needed.size)
      throw Error(
        "Missing planned " +
          kind +
          " geometry, first face " +
          needed.keys().next().value,
      );
  }
}
