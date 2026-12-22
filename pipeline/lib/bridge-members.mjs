// Cross sections sweep along paths in the borne roadway's station frame.
// World coordinates here are east, up, south. Heights follow the live slab.
import { closedSolidFaults } from "./solid-checks.mjs";

const plus = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, k) => a.map((v) => v * k);
const sub = (a, b) => plus(a, scale(b, -1));
const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
const unit = (v) => {
  const n = Math.hypot(...v);
  if (n < 1e-7) throw new Error("zero length or reversed member segment");
  return scale(v, 1 / n);
};

// Keep the same section frame through a bend, including vertical legs.
export function memberMesh(part, points, colour, lateral = [0, 0, 1]) {
  const positions = [],
    triangles = [];
  const section =
    part.kind === "bar"
      ? [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([x, y]) => [(x * part.size_m[0]) / 2, (y * part.size_m[1]) / 2])
      : Array.from({ length: 8 }, (_, i) =>
          [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)].map((v) => (v * part.diameter_m) / 2),
        );
  const n = section.length;
  const dirs = points.slice(1).map((p, i) => unit(sub(p, points[i])));
  let up = Math.abs(dirs[0][1]) > 0.99 ? lateral : [0, 1, 0];
  for (const [i, p] of points.entries()) {
    const direction = i === 0 ? dirs[0] : i === dirs.length ? dirs[i - 1] : unit(plus(dirs[i - 1], dirs[i]));
    const side = unit(cross(up, direction));
    up = cross(direction, side);
    for (const [u, v] of section) positions.push(plus(p, plus(scale(side, u), scale(up, v))));
    if (i)
      for (let j = 0; j < n; j++) {
        const a = (i - 1) * n + j,
          b = (i - 1) * n + ((j + 1) % n);
        triangles.push([a, b, b + n], [a, b + n, a + n]);
      }
  }
  const last = positions.length - n;
  for (let j = 1; j < n - 1; j++) triangles.push([0, j + 1, j], [last, last + j, last + j + 1]);
  const faults = closedSolidFaults({ positions, triangles });
  if (faults.length) throw new Error(faults.join(", "));
  return { positions, groups: [{ colour, triangles }], through: part.through_level ?? 4, support: true };
}

function locate(rows, [s, u, z], water) {
  let lo = 0,
    hi = rows.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].x.s <= s) lo = mid;
    else hi = mid;
  }
  const a = rows[lo],
    b = rows[hi];
  const t = Math.max(0, Math.min(1, (s - a.x.s) / (b.x.s - a.x.s)));
  const at = (r) => {
    const tilt = ((u > 0 ? r.tl : r.tr) * Math.abs(u)) / r.w;
    if (z === "water" && water == null) throw new Error("a water footing needs a water level");
    return [r.c[0] + u * r.n[0], z === "water" ? water - 1 : r.zTop + tilt + z, -r.c[1] - u * r.n[1]];
  };
  return plus(scale(at(a), 1 - t), scale(at(b), t));
}

// A bridge can be kilometres long. Charge detail to each structure,
// independently of a building's massing budget.
export const STRUCTURE_TRIANGLES = 4_000_000;
export function memberTriangleLimit(body) {
  return body.geometry_budget === "unlimited" ? Infinity : STRUCTURE_TRIANGLES;
}

export function bridgeMembers(files, stretches, owners, water, colourOf) {
  const solids = [],
    reports = new Map();
  for (const file of files) {
    const limit = memberTriangleLimit(file.body);
    let count = 0;
    const list = [];
    reports.set(file, list);
    for (const part of file.body.parts) {
      if (part.kind === "tube") continue;
      const stretch = stretches.find((o) => o.file === file && o.key === part.way && o.roadway.id === part.along);
      const runs = (owners.get(part.way) ?? []).filter(
        (o) => o.stretch.file === file && o.stretch.roadway.id === part.along,
      );
      const report = {
        id: part.id,
        kind: part.kind,
        along: part.along,
        way: part.way,
        through_level: part.through_level ?? 4,
        triangles: 0,
        outside: 0,
        ev: part.ev,
      };
      list.push(report);
      for (const [index, path] of part.paths.entries()) {
        const label = file.id + " " + part.id + " path " + index;
        if (stretch && path.some(([s]) => s < stretch.from - 0.001 || s > stretch.to + 0.001))
          throw new Error(label + " outside roadway range");
        const run = runs.find((o) => path.every(([s]) => s >= o.stretch.from - 0.001 && s <= o.stretch.to + 0.001));
        if (!run) {
          if (runs.some((o) => path.some(([s]) => s >= o.stretch.from && s <= o.stretch.to)))
            throw new Error(label + " crosses the end of its drawn roadway");
          report.outside++;
          continue;
        }
        try {
          const points = path.map((p) => locate(run.rows, p, water));
          const [s, u, z] = path[0];
          const lateral = sub(locate(run.rows, [s, u + 1, z], water), points[0]);
          lateral[1] = 0;
          const mesh = memberMesh(part, points, colourOf(part.colour), lateral);
          report.triangles += mesh.groups[0].triangles.length;
          count += mesh.groups[0].triangles.length;
          if (count > limit)
            throw new Error("exceeds " + STRUCTURE_TRIANGLES + " triangles per structure");
          solids.push(mesh);
        } catch (error) {
          throw new Error(label + ": " + error.message, { cause: error });
        }
      }
    }
  }
  return { solids, reports };
}
