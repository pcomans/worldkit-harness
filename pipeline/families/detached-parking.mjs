// A roof beyond the house wall has its own surveyed rectangle, never an
// enlarged house fit. Plan axes are east/north in metres from fitted e0.
import { checked, between } from "../kit/frontage.mjs";
import { shells } from "../kit/shells.mjs";
import { intersect } from "../lib/booleans.mjs";
import { area } from "../lib/geometry.mjs";
import {
  closedSolidFaults,
  coplanarOverlapFaults,
} from "../lib/solid-checks.mjs";
import { tilePoint } from "../lib/tile-meshes.mjs";

const tuple = (n, limit) => (x) =>
  Array.isArray(x) && x.length === n && x.every(between(-limit, limit));
export function readParking(input, fail, path) {
  const r = checked(
    input,
    {
      kind: (v) => v === "detached_parking",
      axis: (v) => tuple(2, 1)(v) && Math.abs(Math.hypot(...v) - 1) < 1e-6,
      offset_m: tuple(2, 100),
      length_m: between(5, 40),
      depth_m: between(4.8, 9),
      roof_m: Number.isFinite,
      slope: tuple(2, 0.08),
      stalls: (v) => Number.isInteger(v) && v >= 2 && v <= 12 && v % 2 === 0,
      pavement_m: tuple(3, 14),
    },
    fail,
    path,
  );
  const [back, end, walk] = r.pavement_m;
  if (!between(2.3, 3.8)((r.length_m - 0.64) / r.stalls))
    fail(path + ".stalls", "expected paired parking bays");
  if (
    back < 0 ||
    back > 1.2 ||
    end < r.depth_m ||
    end > r.depth_m + 5 ||
    walk < 0.25 ||
    walk > 3
  )
    fail(path + ".pavement_m", "expected back, street edge and walk width");
  return r;
}

export function parkingOf(key, row, site, records) {
  const result = [];
  for (const r of records) {
    const { outline, groundHeight } = site,
      id = key + "-parking-" + result.length;
    const [tx, ty] = r.axis,
      [x, y] = r.offset_m.map((v, i) => v + outline[0][i]);
    const [sx, dx] = r.slope,
      h = r.roof_m,
      b = r.length_m,
      v = r.depth_m,
      stalls = r.stalls;
    const W = {
      at: (s, d, z) => [
        x + s * tx - d * ty,
        y + s * ty + d * tx,
        h + s * sx + d * dx + z,
      ],
    };
    const point = (s, d) => W.at(s, d, 0).slice(0, 2);
    const rect = (l, r, p, q) => [
      [[point(l, p), point(r, p), point(r, q), point(l, q)]],
    ];
    const footprint = rect(0, b, 0, v);
    const [back, end, walk] = r.pavement_m;
    const apron = rect(-0.22, b + 0.22, back - walk, end);
    const overlaps = (shape) => area(intersect(shape, [[outline]])) > 0;
    if (
      overlaps(footprint) ||
      overlaps(apron) ||
      result.some(
        (p) =>
          area(intersect(p.footprint, footprint)) > 0 ||
          area(intersect(p.apron, apron)) > 0,
      )
    )
      throw Error(id + ": parking overlap with house or another shelter");
    const mid = point(b / 2, 0);
    const faces = row.front.some(([start, last]) => {
      const [a, c] = outline[start],
        [e, f] = outline[(last + 1) % outline.length],
        L = Math.hypot(e - a, f - c);
      const dot = ((a - e) * tx + (c - f) * ty) / L;
      const along = ((mid[0] - a) * (e - a) + (mid[1] - c) * (f - c)) / L;
      const out = ((mid[0] - a) * (f - c) - (mid[1] - c) * (e - a)) / L;
      return dot > 0.94 && out > 0 && out < 14 && along >= -1 && along <= L + 1;
    });
    if (!faces) throw Error(id + ": parking must face a nearby front wall");
    if (typeof groundHeight !== "function")
      throw Error(id + ": missing ground sampler");
    const volumes = [],
      { box, solid } = shells(key, volumes, "detached parking");
    const M = solid(id, "none", r.ev);
    const a = 0,
      u = 0;
    const B = (c, l, r, p, q, z, Z) => M.shell(c, box(W, l, r, p, q, z, Z));
    const steel = "steel",
      edge = "edge";
    B((n) => (n[2] < -0.5 ? "soffit" : "cap"), a, b, u, v, -0.105, 0);
    for (const d of [u + 0.12, v - 0.12]) {
      B("beam", a + 0.02, b - 0.02, d - 0.055, d + 0.055, -0.355, -0.104);
      B("lip", a + 0.01, b - 0.01, d - 0.08, d + 0.08, -0.366, -0.339);
    }
    for (const d of [u + 0.012, v - 0.012]) {
      B(edge, a - 0.006, b + 0.006, d - 0.019, d + 0.019, -0.194, 0.012);
      B("rim", a - 0.008, b + 0.008, d - 0.024, d + 0.024, -0.025, 0.021);
    }
    const spans = Math.ceil(stalls / 2),
      span = (b - a - 0.64) / spans,
      feet = [];
    for (let j = 0; j <= spans; j++) {
      const s = a + 0.32 + j * span;
      B("beam", s - 0.071, s + 0.071, u + 0.177, v - 0.177, -0.306, -0.103);
      for (const d of [u + 0.71, v - 1.23]) {
        const [x, y, z] = W.at(s, d, 0),
          floor = groundHeight(x, y);
        if (!Number.isFinite(floor) || z - floor < 2.45 || z - floor > 4.5)
          throw Error(id + ": missing ground or invalid post clearance");
        feet.push([x, y]);
        B(
          steel,
          s - 0.053,
          s + 0.053,
          d - 0.053,
          d + 0.053,
          floor - z - 0.05,
          -0.299,
        );
        B(
          "plate",
          s - 0.114,
          s + 0.114,
          d - 0.105,
          d + 0.105,
          floor - z - 0.02,
          floor - z + 0.059,
        );
        B("plate", s - 0.082, s + 0.082, d - 0.106, d + 0.106, -0.34, -0.298);
      }
    }
    M.store();
    const colors = {
      cap: [168, 166, 157],
      soffit: [94, 92, 85],
      edge: [150, 144, 134],
      rim: [191, 186, 175],
      steel: [210, 204, 190],
      beam: [109, 106, 98],
      plate: [120, 114, 102],
      lip: [129, 125, 114],
    };
    const m = volumes[0],
      groups = [],
      add = (colour, triangles) =>
        groups.push({ colour: colors[colour], triangles });
    add(m.swatch, m.triangles.slice(0, m.parts[0].ranges[0][0]));
    for (const p of m.parts)
      for (const [start, n] of p.ranges)
        add(p.swatch, m.triangles.slice(start, start + n));
    const positions = m.vertices.map(([x, y, z]) => [x, z, -y]);
    const faults = [
      ...closedSolidFaults({
        positions: positions.map(tilePoint),
        triangles: m.triangles,
      }),
      ...coplanarOverlapFaults({ positions, triangles: m.triangles }),
    ];
    if (faults.length) throw Error(id + ": " + faults.join("; "));
    // Area precedence cuts the paint and walk out of the pad. Roads and paths
    // already have priority over all areas. No extra plane or collision slab.
    const stripes = [];
    for (let j = 0; j <= stalls; j++) {
      const s = 0.32 + ((b - 0.64) * j) / stalls;
      stripes.push(...rect(s - 0.042, s + 0.042, back + 0.18, v - 0.1));
    }
    const layer = (suffix, material, shape) => ({
      feature: { source_key: id + "-" + suffix },
      material,
      shape,
      size: area(shape),
    });
    const areas = [
      layer("lines", "area_paved", stripes),
      layer(
        "walk",
        "road_pedestrian",
        rect(-0.22, b + 0.22, back - walk, back),
      ),
      layer("pad", "road_vehicle", apron),
    ];
    result.push({
      id,
      footprint,
      apron,
      areas,
      posts: feet,
      mesh: { id, positions, groups, through: 1 },
    });
  }
  return result;
}
