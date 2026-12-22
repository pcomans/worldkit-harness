// The high-detail grade gate reads the same triangles as the game.
// The partition check alone includes the triangles closing a tube mouth.
export function acceptGround(check, mesh, graded) {
  check.add(mesh);
  if (!graded) return;
  const at = (v) => {
    const { point: [x, y], height } = mesh.vertices[v];
    return [x / 1000, y / 1000, height];
  };
  for (const { key, corners } of mesh.triangles) {
    if (key !== "skirt" && key !== "sea:outside" && !key.startsWith("opening:"))
      graded.shipped.push({ key, corners: corners.map(at) });
  }
}

// Reconstitute east/north coordinates and winding from the edited tile.
// The fitted interior samples lie on a finer lattice than the partition,
// so rounding all of them to whole millimetres would change the test.
export function checkedSurface(stage, { name, bounds }) {
  const vertices = [], triangles = [], ids = new Map();
  const mm = x => {
    const whole = Math.round(x * 1000);
    return whole / 1000 === x ? whole : x * 1000;
  };
  for (const p of stage.parts) {
    if (p.skirt || !["ground", "water"].includes(p.node)) continue;
    const key = stage.palette[p.feature][0];
    const local = [];
    for (let i = 0; i < p.positions.length; i += 3) {
      const x = mm(p.positions[i]), y = mm(-p.positions[i + 2]), height = p.positions[i + 1];
      const id = `${x},${y},${height}`;
      if (!ids.has(id)) ids.set(id, vertices.push({ point: [x, y], height }) - 1);
      local.push(ids.get(id));
    }
    const a = p.indices;
    for (let i = 0; i < a.length; i += 3)
      triangles.push({ key, corners: [local[a[i]], local[a[i + 2]], local[a[i + 1]]] });
  }
  return { name, bounds, vertices, triangles };
}
