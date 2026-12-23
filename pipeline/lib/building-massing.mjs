// A building file's massing (docs/BUILDINGS.md, Massing): its prisms and
// stacks drawn as one closed solid where they touch or overlap, and its
// solids as given (never unioned), in the file's frame, each triangle
// carrying its state (measured or invented) and the volume it comes from.
// Pure: no tile, no build (the build draws it: building-draw.mjs).
//
// The union's method, columns over one plan triangulation:
//   1. Every edge of every part's plan (each prism, each stack stage) is
//      cut where it meets another, and the points within ARRANGEMENT_M of
//      one another are taken as one: the plans' arrangement.
//   2. One constrained Delaunay triangulation of it (delaunator and
//      constrainautor, as far-mesh.mjs uses them), inside a box around it,
//      so no plan triangle crosses a plan edge.
//   3. The heights of every part's bottom and top cut the height into
//      slabs; a plan triangle is filled in a slab when a part whose plan
//      holds it spans that slab.
//   4. A horizontal face where a plan triangle turns from empty to filled
//      between two slabs (a roof, an underside), a wall on a plan edge in a
//      slab filled on one side only. Faces between two filled cells are
//      never drawn, so nothing is drawn twice and no hidden face is left
//      in; every face's corners are points of the one triangulation at the
//      slabs' heights, so no corner lies on another face's edge.
// It cannot draw volumes that meet along an edge only (a filled slab
// beside an empty one above it, and the reverse: an edge of four faces);
// the generator refuses that, naming where. Its walls are vertical and its
// tops flat: sloped roofs are NOT YET BUILT. Every face is cut at every
// height any part starts or ends at, so walls carry more triangles than
// they need.

import Constrainautor from "@kninnug/constrainautor";
import Delaunator from "delaunator";

import { intersect } from "./booleans.mjs";
import { BUILDING_TRIANGLES, buildingFrame, buildingPlans } from "./building-file.mjs";
import { area, pointInMultiPolygon } from "./geometry.mjs";
import { OVERLAP_M2, closedSolidFaults, coplanarOverlapFaults, coplanarOverlaps, openEdges } from "./solid-checks.mjs";
import { round3 } from "./util.mjs";

// Plan points nearer than this are one point; a point nearer than this to
// a plan edge lies on it.
// SECOND-PATH(PHP-309): a weld of near points; goes once shared points are one.
export const ARRANGEMENT_M = 1e-6;

// The plans' arrangement: points (one for each place within ARRANGEMENT_M)
// and the plan edges between them, cut at every point on them.
function arrangement(rings) {
  const points = [];
  const cell = 1e-3;
  const grid = new Map();
  const pointIndex = ([x, y]) => {
    const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
    for (let a = i - 1; a <= i + 1; a += 1) {
      for (let b = j - 1; b <= j + 1; b += 1) {
        for (const k of grid.get(`${a},${b}`) ?? []) if (Math.hypot(points[k][0] - x, points[k][1] - y) <= ARRANGEMENT_M) return k;
      }
    }
    points.push([x, y]);
    const key = `${i},${j}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(points.length - 1);
    return points.length - 1;
  };
  const segments = rings.flatMap((ring) => ring.map((p, k) => [p, ring[(k + 1) % ring.length]]));
  for (const [a, b] of segments) pointIndex(a), pointIndex(b);
  segments.forEach(([a, b], s) => {
    for (let t = s + 1; t < segments.length; t += 1) {
      const [c, d] = segments[t];
      const [r, q] = [[b[0] - a[0], b[1] - a[1]], [d[0] - c[0], d[1] - c[1]]];
      // Two edges whose ends lie within ARRANGEMENT_M of the other's line
      // are on one line: met at the points on them (below), never at a
      // crossing worked out from two lines a hair off parallel, which can
      // land anywhere along them.
      const off = (p, from, along) => Math.abs(along[0] * (p[1] - from[1]) - along[1] * (p[0] - from[0])) / Math.hypot(...along);
      if ((off(c, a, r) <= ARRANGEMENT_M && off(d, a, r) <= ARRANGEMENT_M) || (off(a, c, q) <= ARRANGEMENT_M && off(b, c, q) <= ARRANGEMENT_M)) continue;
      const den = r[0] * q[1] - r[1] * q[0];
      if (den === 0) continue; // parallel, apart: they never meet
      const e = [c[0] - a[0], c[1] - a[1]];
      const u = (e[0] * q[1] - e[1] * q[0]) / den;
      const v = (e[0] * r[1] - e[1] * r[0]) / den;
      if (u > 0 && u < 1 && v > 0 && v < 1) pointIndex([a[0] + u * r[0], a[1] + u * r[1]]);
    }
  });
  const edges = new Map();
  for (const [a, b] of segments) {
    const [i, j] = [pointIndex(a), pointIndex(b)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const along = (p) => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length;
    const on = points.map((p, k) => k).filter((k) => {
      if (k === i || k === j) return false;
      const t = along(points[k]);
      return t > 0 && t < length && Math.abs((b[0] - a[0]) * (points[k][1] - a[1]) - (b[1] - a[1]) * (points[k][0] - a[0])) / length <= ARRANGEMENT_M;
    });
    const stops = [i, ...on.sort((p, q) => along(points[p]) - along(points[q])), j];
    for (let k = 1; k < stops.length; k += 1) {
      const [p, q] = [Math.min(stops[k - 1], stops[k]), Math.max(stops[k - 1], stops[k])];
      if (p !== q) edges.set(`${p},${q}`, [p, q]);
    }
  }
  return { points, edges: [...edges.values()] };
}

// The prisms' and stages' union as one closed solid (the method above):
// { positions, triangles, state, source, colour, roughness, metallic, notDrawn }.
function unionMassing(key, parts, base) {
  if (parts.length === 0) return { positions: [], triangles: [], state: [], source: [], colour: [], roughness: [], metallic: [], swatch: [], notDrawn: [] };
  const { points, edges } = arrangement(parts.flatMap((part) => part.plan.flatMap((polygon) => polygon)));

  // One constrained triangulation, inside a box 10 m round the plans.
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs) - 10, Math.min(...ys) - 10, Math.max(...xs) + 10, Math.max(...ys) + 10];
  const all = [...points, [x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const del = new Delaunator(all.flat());
  try {
    const con = new Constrainautor(del);
    for (const [p, q] of edges) con.constrainOne(p, q);
  } catch (error) {
    throw new Error(`${key}: the volumes' plans could not be triangulated (${error.message})`);
  }
  const { triangles: corners, halfedges } = del;
  const count = corners.length / 3;
  const [a0, b0, c0] = [0, 1, 2].map((k) => all[corners[k]]);
  const counterClockwise = (b0[0] - a0[0]) * (c0[1] - a0[1]) - (b0[1] - a0[1]) * (c0[0] - a0[0]) > 0;

  // Slabs and what fills each plan triangle in each.
  const levels = [...new Set(parts.flatMap((part) => part.z))].sort((p, q) => p - q);
  const slabs = levels.length - 1;
  const filled = Array.from({ length: count }, (_, t) => {
    const [p, q, r] = [0, 1, 2].map((k) => all[corners[3 * t + k]]);
    const centre = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3];
    const holding = parts.map((part, k) => k).filter((k) => pointInMultiPolygon(centre, parts[k].plan));
    return Array.from({ length: slabs }, (__, s) => holding.filter((k) => parts[k].z[0] <= levels[s] && parts[k].z[1] >= levels[s + 1]));
  });

  const positions = [];
  const vertexOf = new Map();
  const vertex = (point, level) => {
    const id = point * levels.length + level;
    if (!vertexOf.has(id)) {
      vertexOf.set(id, positions.length);
      positions.push([all[point][0], all[point][1], base + levels[level]]);
    }
    return vertexOf.get(id);
  };
  const triangles = [];
  const state = [];
  const source = [];
  const colour = [];
  const roughness = [];
  const metallic = [];
  const swatch = [];
  const deciding = new Set();
  // A face decided by these parts: its source, and so its swatch, the first
  // of them in file order, whatever the marks; invented when any of them is.
  const face = (list, deciders) => {
    const invented = deciders.some((k) => parts[k].invented);
    const first = parts[Math.min(...deciders)];
    for (const k of deciders) deciding.add(k);
    for (const t of list) {
      triangles.push(t);
      state.push(invented ? "invented" : "measured");
      source.push(first.id);
      colour.push(first.colour);
      roughness.push(first.roughness);
      metallic.push(first.metallic);
      swatch.push(first.swatch);
    }
  };
  const planCorners = (t) => {
    const [p, q, r] = [0, 1, 2].map((k) => corners[3 * t + k]);
    return counterClockwise ? [p, q, r] : [p, r, q];
  };
  for (let level = 0; level < levels.length; level += 1) {
    for (let t = 0; t < count; t += 1) {
      const below = level > 0 ? filled[t][level - 1] : [];
      const above = level < slabs ? filled[t][level] : [];
      if ((below.length > 0) === (above.length > 0)) continue;
      const [p, q, r] = planCorners(t).map((k) => vertex(k, level));
      if (below.length > 0) face([[p, q, r]], below); // a top, facing up
      else face([[p, r, q]], above); // an underside, facing down
    }
  }
  for (let slab = 0; slab < slabs; slab += 1) {
    for (let t = 0; t < count; t += 1) {
      if (filled[t][slab].length === 0) continue;
      for (let e = 3 * t; e < 3 * t + 3; e += 1) {
        const across = halfedges[e];
        if (across >= 0 && filled[Math.floor(across / 3)][slab].length > 0) continue;
        // The half-edge runs a -> b with t on its left when the
        // triangulation is counter-clockwise; the wall faces the other side.
        let [a, b] = [corners[e], corners[e % 3 === 2 ? e - 2 : e + 1]];
        if (!counterClockwise) [a, b] = [b, a];
        const [a0v, b0v, a1v, b1v] = [vertex(a, slab), vertex(b, slab), vertex(a, slab + 1), vertex(b, slab + 1)];
        face([[a0v, b0v, b1v], [a0v, b1v, a1v]], filled[t][slab]);
      }
    }
  }

  const mesh = { positions, triangles };
  const closed = closedSolidFaults(mesh);
  if (closed.length > 0) {
    const [edge] = openEdges(mesh);
    if (edge && edge.triangles.length === 4) {
      const names = [...new Set(edge.triangles.map((k) => source[k]))].join(", ");
      throw new Error(`${key}: the volumes do not make one closed solid (they meet along an edge only, which this generator cannot draw): at u ${round3(edge.from[0])}, v ${round3(edge.from[1])}, height ${round3(edge.from[2])} m, an edge of 4 triangles (${names})`);
    }
    throw new Error(`${key}: the massing fails its own closed-solid check: ${closed.join("; ")}`);
  }
  const overlaps = coplanarOverlapFaults(mesh);
  if (overlaps.length > 0) throw new Error(`${key}: the massing fails its own coplanar check: ${overlaps.join("; ")}`);
  return {
    positions,
    triangles,
    state,
    source,
    colour,
    roughness,
    metallic,
    swatch,
    notDrawn: parts.filter((part, k) => !deciding.has(k)).map((part) => ({ id: part.id, why: "inside other volumes: no face of it is on the solid's outside" })),
  };
}

/**
 * The massing of a validated building file (readBuildingFile) on the
 * outline its fit check fitted (fitCheck): { key, positions: [[u, v,
 * height], ...] (u, v in the file's frame, height the base elevation plus
 * the file's z), triangles: [[a, b, c], ...] (counter-clockwise seen from
 * outside), state: per triangle "measured" or "invented", source: per
 * triangle the part it comes from ("<volume>" or "<volume>/<stage>"),
 * swatch: per triangle the palette swatch it is drawn in (its part's, the
 * default where the file names none; docs/BUILDINGS.md, Colours), and
 * colour ("#rrggbb"), roughness and metallic: per triangle the palette's
 * for that swatch,
 * report: { not_drawn: [{ id, why }], plain_adds_shape: ["<path> = <value>"],
 * solid_overlaps: [{ solid, other, plan_m2, heights: [from, to] }],
 * faces_touching: [{ volumes: [a, b], area_m2 }] (faces of two volumes in
 * one plane facing each other) } }.
 *
 * The prisms and stacks are drawn first, as one solid (unionMassing); then
 * each solid as given, its heights on the base, never unioned with anything:
 * where a solid's plan and heights meet another volume's, that is listed in
 * solid_overlaps (heights equal: they touch), not refused; but faces of two
 * volumes in one plane facing the same way are refused (they would flicker),
 * and facing each other listed in faces_touching. A solid's
 * triangle takes the weakest mark of its three corners' numbers and the
 * base. Refuses a file that did not fit, a union that fails its own checks,
 * and more than BUILDING_TRIANGLES triangles in all.
 */
export function buildingMassing(building, fit) {
  return prepareMassing(building, fit).massing;
}

// The far stand-ins and the report need the same checked plans as the union.
export function prepareMassing(building, fit) {
  const frame = buildingFrame(building, fit);
  const plans = buildingPlans(building, fit, frame);
  return { frame, plans, massing: meshPlans(building, plans) };
}

function meshPlans(building, parts) {
  const key = building.key.map_id;
  const base = building.fit.base.elevation_m;
  const union = unionMassing(key, parts.filter((part) => part.kind === "union"), base);
  const { positions, triangles, state, source, colour, roughness, metallic, swatch } = union;
  const solids = parts.filter((part) => part.kind === "solid");
  const stateOf = (m) => (m.mark === "guess" || (m.mark === "plain" && m.value !== 0) ? "invented" : "measured");
  const baseInvented = [...building.marks].some(([at, m]) => at.startsWith("fit.base.") && stateOf(m) === "invented");
  for (const part of solids) {
    const volume = building.volumes[Number(/^volumes\[(\d+)\]$/u.exec(part.path)[1])];
    const offset = positions.length;
    for (const [u, v, z] of volume.vertices) positions.push([u, v, base + z]);
    // Each triangle's surface: its named part's, else the solid's own
    // (docs/BUILDINGS.md, Colours; each a swatch and the palette's colour,
    // roughness and metallic for it, readBuildingFile).
    const surfaces = new Array(volume.triangles.length).fill(volume);
    for (const named of part.parts) for (const [first, count] of named.ranges) surfaces.fill(named, first, first + count);
    volume.triangles.forEach((t, j) => {
      colour.push(surfaces[j].colour);
      swatch.push(surfaces[j].swatch);
      roughness.push(surfaces[j].roughness);
      metallic.push(surfaces[j].metallic);
      triangles.push(t.map((k) => k + offset));
      const invented = baseInvented || t.some((k) => [0, 1, 2].some((i) => stateOf(building.marks.get(`${part.path}.vertices.${k}.${i}`)) === "invented"));
      state.push(invented ? "invented" : "measured");
      source.push(part.id);
    });
  }
  // Faces of different volumes in one plane (a solid against a prism, or
  // another solid): facing the same way they would flicker, so refused;
  // facing each other they touch (a statue on a roof), listed.
  const together = new Map();
  // The union was checked above and the reader checked each free solid.
  const contacts = solids.length && parts.length > 1 ? coplanarOverlaps({ positions, triangles }, source) : [];
  for (const pair of contacts) {
    const names = [source[pair.a], source[pair.b]];
    const id = `${pair.facing} ${names.join(" ")}`;
    if (!together.has(id)) together.set(id, { facing: pair.facing, volumes: names, area_m2: 0, at: positions[triangles[pair.a][0]] });
    together.get(id).area_m2 += pair.area_m2;
  }
  const flicker = [...together.values()].filter((t) => t.facing === "same");
  if (flicker.length > 0) {
    throw new Error(`${key}: ${flicker.map((t) => `${t.volumes.join(" and ")} have faces in one plane facing the same way (${round3(t.area_m2)} m², the first at u ${round3(t.at[0])}, v ${round3(t.at[1])}, height ${round3(t.at[2])} m)`).join("; ")}: drawn twice they would flicker; set one off the other, or make them one volume`);
  }
  const touching = [...together.values()].map((t) => ({ volumes: t.volumes, area_m2: round3(t.area_m2) }));
  if (building.geometry_budget !== "unlimited" && triangles.length > BUILDING_TRIANGLES) throw new Error(`${key}: its massing has ${triangles.length} triangles, over the ${BUILDING_TRIANGLES} a building may have (PROVISIONAL)`);
  const overlapsOf = [];
  solids.forEach((solid) => {
    for (const other of parts) {
      if (other === solid || (other.kind === "solid" && parts.indexOf(other) < parts.indexOf(solid))) continue;
      const heights = [Math.max(solid.z[0], other.z[0]), Math.min(solid.z[1], other.z[1])];
      if (heights[0] > heights[1]) continue;
      const planM2 = area(intersect(solid.plan, other.plan));
      if (planM2 > OVERLAP_M2) overlapsOf.push({ solid: solid.id, other: other.id, plan_m2: round3(planM2), heights: heights.map(round3) });
    }
  });
  return {
    key,
    positions,
    triangles,
    state,
    source,
    colour,
    roughness,
    metallic,
    swatch,
    report: {
      not_drawn: union.notDrawn,
      plain_adds_shape: [...new Set(parts.flatMap((part) => part.plainAdds))],
      solid_overlaps: overlapsOf,
      faces_touching: touching,
    },
  };
}
