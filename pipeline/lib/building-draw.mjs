// A building file drawn in the build (docs/BUILDINGS.md, In the build):
// its massing at the near levels and its far form at the far ones, in world
// coordinates, as solids in the tiles' solid section (docs/CHUNK_FORMAT.md,
// Tiles), one group per colour (docs/BUILDINGS.md, Colours); and the steps between its
// stored base and the ground drawn along each edge of its outline. Pure:
// the build (build-slice.mjs) reads the files, runs the fit check and ships
// what this returns.

import { worldLandscape } from "./landscape.mjs";
import { readBuildingFile } from "./building-file.mjs";
import { buildingMassing, prepareMassing } from "./building-massing.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { DEGENERATE_M2, triangleArea } from "./solid-checks.mjs";
import { tilePoint } from "./tile-meshes.mjs";
import { round3 } from "./util.mjs";

// A step between the base and the drawn ground is listed where they differ
// by more than this along an edge: level 0's vertical tolerance, the drawn
// ground's own error against the ground it is drawn from (slice.mjs LEVELS).
export const STEP_LISTED_M = 0.03;

// The massing (positions in the frame: u, v, height) in world metres [x,
// y, z] (x east, y up, z south) as one solid of the tiles' section, one
// group per swatch (docs/BUILDINGS.md, Colours: every triangle has one), in
// the palette's colour, roughness and metallic, in the order of each
// group's first triangle, the triangles in massing order within it. A turn of (u, v, up) into (east, up, south) keeps a triangle's winding,
// so counter-clockwise seen from outside stays so.
const rgb = (hex) => [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16));
const worldOf = ({ origin, u, v }) => ([pu, pv, h]) => [origin[0] + pu * u[0] + pv * v[0], h, -(origin[1] + pu * u[1] + pv * v[1])];
function worldSolid(massing, frame, key) {
  const positions = massing.positions.map(worldOf(frame));
  const groups = new Map();
  massing.triangles.forEach((t, k) => {
    const swatch = massing.swatch[k];
    if (!groups.has(swatch)) groups.set(swatch, { colour: rgb(massing.colour[k]), roughness: massing.roughness[k], metallic: massing.metallic[k], swatch, triangles: [] });
    groups.get(swatch).triangles.push(t);
  });
  return { source_key: key, positions, groups: [...groups.values()] };
}
const hexOf = (colour) => `#${colour.map((n) => n.toString(16).padStart(2, "0")).join("")}`;

// The far form's file: the file as written, each free solid replaced by the
// prism standing in for it (its `far`: "bounds", its bounding box in the
// frame; "footprint", the footprint; "plan", the outline of its own
// triangles seen from above, as a prism's polygon) over the solid's
// heights, in the
// solid's own swatch (its named ranges are near detail), so that the
// prisms, stacks and stand-ins are drawn as one union (no face drawn twice
// where a stand-in meets a prism); a solid marked "none" (a detail) left
// out. A file with nothing left at the far levels is refused: every
// building has a far form.
function farFile(raw, building, parts) {
  const kept = raw.volumes.filter((volume, k) => !(volume.kind === "solid" && parts.find((p) => p.path === `volumes[${k}]`).far === "none"));
  if (kept.length === 0) throw new Error(`${building.key.map_id}: every volume is a solid marked far "none": the building would have no far form (levels 2 to 4); give one volume a far form`);
  const volumes = kept.map((volume) => {
    if (volume.kind !== "solid") return volume;
    const part = parts.find((p) => p.path === `volumes[${raw.volumes.indexOf(volume)}]`);
    const us = volume.vertices.map((p) => p[0]);
    const vs = volume.vertices.map((p) => p[1]);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const plan = part.far === "footprint" ? { footprint: { u: [null, null], v: [null, null] } }
      : part.far === "plan" ? { polygon: part.plan[0][0] }
        : { polygon: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]] };
    const ev = `inferred: the far levels' stand-in for the solid ${volume.id} (its ${part.far})`;
    return { id: volume.id, kind: "prism", plan, z: part.z, ...(volume.swatch === undefined ? {} : { swatch: volume.swatch }), ev };
  });
  return readBuildingFile({ ...raw, volumes }, `${building.key.map_id}'s far form`);
}

// A form (`what`: its massing, or its far form) refused when the tiles'
// rounding (tile-meshes.mjs tilePoint: plan to the millimetre, heights to
// 0.1 mm) would leave any of its triangles with no area: a zero normal the
// tile writer refuses, or a triangle drawn as nothing. Points two parts
// state a hair apart make them; no point is moved to save the form (the
// owner, 2026-12-02: nothing moves points afterwards; PHP-222). Named: the
// part, where (frame and world), the triangle's shortest side.
function refuseSlivers(key, what, massing, frame) {
  const world = massing.positions.map(worldOf(frame));
  const stored = { positions: world.map(tilePoint), triangles: massing.triangles };
  const bad = massing.triangles.flatMap((t, k) => (triangleArea(stored, t) >= DEGENERATE_M2 ? [] : [k]));
  if (bad.length === 0) return;
  // Each place once (the triangles of one sliver are cut at every height and in every face round it), the first three.
  const places = [...new Set(bad.map((k) => {
    const t = massing.triangles[k];
    const [p, q, r] = t.map((i) => massing.positions[i]);
    const side = Math.min(...[[p, q], [q, r], [r, p]].map(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])));
    return `${massing.source[k]} at u ${round3(p[0])}, v ${round3(p[1])}, height ${round3(p[2])} m (world ${world[t[0]].map(round3).join(", ")}), its shortest side ${Math.round(side * 1e7) / 10} µm`;
  }))];
  throw new Error(`${key}: ${what}: ${bad.length} triangle${bad.length === 1 ? "" : "s"} with no area at the tiles' units (plan to the millimetre, heights to 0.1 mm): ${places.slice(0, 3).join("; ")}${places.length > 3 ? `; and ${places.length - 3} more place${places.length === 4 ? "" : "s"}` : ""}; two parts' points lie a hair apart: state them as one point, or keep them more than √2 mm apart in plan and 0.1 mm in height`);
}

/**
 * A validated building file (`raw`, its JSON as read; `building`,
 * readBuildingFile's) on the outline its fit check fitted (`fit`, fitCheck's,
 * fits): { near: the massing as a solid of the tiles' section (source_key, positions
 * world [x, y, z] metres, groups [{ colour, roughness, metallic, swatch,
 * triangles }]), far: the far form
 * likewise (the prisms and stacks, each free solid's stand-in prism, as one
 * union), massing: buildingMassing's report, triangles: { near, far },
 * colours: { near, far }, each the groups' colours ("#rrggbb") in order,
 * one entry per colour,
 * parts: per prism, stage and solid its id, kind, bottom_m and top_m
 * (absolute), triangles (near), swatch and colour (the swatch it is drawn
 * in, the default where the file names none, and its "#rrggbb"; a solid's
 * named ranges apart: ranges, [{ id, swatch, colour, triangles }]),
 * ring (a prism's or stage's plan's outer ring, world [x, z]), top_at (the
 * middle of its largest roof triangle drawn, world [x, z], or null) and
 * under_at (of its largest underside drawn over the base with no other
 * part below it there: open to the ground; or null) }.
 * With { far: false } (a look's generated file: its far form is its
 * record's boxes, look-facade.mjs farSurfaces) no far form is made: far
 * null, triangles and colours near only.
 */
export function buildingFileSolids(raw, building, fit, { far: withFar = true } = {}) {
  const { frame, plans, massing } = prepareMassing(building, fit);
  let far = null;
  if (withFar) {
    try {
      far = buildingMassing(farFile(raw, building, plans), fit);
    } catch (error) {
      throw new Error(`${building.key.map_id}: its far form (tile levels T1 to T4): ${error.message}`, { cause: error });
    }
  }
  refuseSlivers(building.key.map_id, "its massing (tile level T0)", massing, frame);
  if (far) refuseSlivers(building.key.map_id, "its far form (tile levels T1 to T4)", far, frame);
  const base = building.fit.base.elevation_m;
  const world = ([pu, pv]) => [round3(frame.origin[0] + pu * frame.u[0] + pv * frame.v[0]), round3(-(frame.origin[1] + pu * frame.u[1] + pv * frame.v[1]))];
  // The middle of a part's largest horizontal triangle at `height`, facing
  // `up`; an underside only where no other part stands below it there (open
  // to the ground).
  const faceAt = (part, height, up) => {
    let best = null;
    massing.triangles.forEach((t, k) => {
      if (massing.source[k] !== part.id) return;
      const [a, b, c] = t.map((i) => massing.positions[i]);
      if (![a, b, c].every((p) => Math.abs(p[2] - height) < 1e-6)) return;
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (up ? cross <= 0 : cross >= 0) return;
      const at = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
      if (!up && plans.some((other) => other !== part && other.z[0] < part.z[0] && pointInMultiPolygon(at, other.plan))) return;
      if (!best || Math.abs(cross) > best.size) best = { size: Math.abs(cross), at };
    });
    return best ? world(best.at) : null;
  };
  const parts = plans.map((part) => {
    const mine = massing.source.map((s, k) => (s === part.id ? k : -1)).filter((k) => k >= 0);
    return {
      id: part.id, kind: part.kind === "solid" ? "solid" : part.id.includes("/") ? "stage" : "prism",
      bottom_m: round3(base + part.z[0]), top_m: round3(base + part.z[1]),
      triangles: mine.length,
      swatch: part.swatch, colour: part.colour,
      ...(part.kind === "solid" ? { far: part.far, ...(part.parts.length ? { ranges: part.parts.map((r) => ({ id: r.id, swatch: r.swatch, colour: r.colour, triangles: r.ranges.reduce((n, [, count]) => n + count, 0) })) } : {}) } : { ring: part.plan[0][0].map(world) }),
      top_at: faceAt(part, base + part.z[1], true),
      under_at: part.z[0] > 0 ? faceAt(part, base + part.z[0], false) : null,
    };
  });
  const nearSolid = worldSolid(massing, frame, building.key.map_id);
  if (building.lights) {
    nearSolid.lights = building.lights.map(({ at, rgb, energy, range_m, cone_deg }) => {
      const [x, z] = world(at);
      return { at: [x, round3(base + at[2]), z], rgb, energy, range_m, ...(cone_deg === undefined ? {} : { cone_deg }) };
    });
  }
  const farSolid = far ? worldSolid(far, frame, building.key.map_id) : null;
  // One entry per colour, in the order of first use: two groups may share a colour (two swatches of one colour).
  const coloursOf = (solid) => [...new Set(solid.groups.map((g) => hexOf(g.colour)))];
  return {
    near: nearSolid,
    far: farSolid,
    ...(building.landscape && { landscape: worldLandscape(building.key.map_id, building.landscape, world, base, Math.atan2(-frame.u[1], frame.u[0]) * 180 / Math.PI) }),
    // Where a library model stands: its frame's origin at the base, u to the right.
    ...(building.model && { model: { name: building.model, position: [frame.origin[0], base, -frame.origin[1]], heading_deg: Math.atan2(-frame.u[1], frame.u[0]) * 180 / Math.PI } }),
    massing: massing.report,
    triangles: { near: massing.triangles.length, ...(far ? { far: far.triangles.length } : {}) },
    colours: { near: coloursOf(nearSolid), ...(farSolid ? { far: coloursOf(farSolid) } : {}) },
    parts,
  };
}

// Where a plan segment a -> b crosses the lines of a grid of `gridM` and
// its diagonals (x - y a multiple of gridM: the split of each grid square
// the drawn ground's triangles take, build-slice.mjs groundHeight): the
// fractions along it, ends included, in order.
function crossings(a, b, gridM) {
  const ts = [0, 1];
  const along = (p, q) => {
    const [lo, hi] = [Math.min(p, q), Math.max(p, q)];
    for (let k = Math.ceil(lo / gridM); k * gridM <= hi; k += 1) if (q !== p) ts.push((k * gridM - p) / (q - p));
  };
  along(a[0], b[0]);
  along(a[1], b[1]);
  along(a[0] - a[1], b[0] - b[1]);
  return [...new Set(ts.filter((t) => t >= 0 && t <= 1))].sort((p, q) => p - q);
}

/**
 * The steps between a building file's stored base and the ground drawn,
 * along each edge of its fitted outline (`ring`, plan [x, y], in the file's
 * order: edge k from vertex k to k + 1). groundAt(x, y): the drawn near
 * ground, piecewise linear over a grid of gridM and its diagonals, so it is
 * read exactly at every crossing. Returns per edge, in order, { edge
 * ("e<k>"), from, to (world [x, z]), length_m, ground_m: [lowest, highest],
 * gap_m (how far the base stands over the lowest ground: open beneath the
 * wall there), gap_at (world [x, z]), buried_m (how far the highest ground
 * stands over the base), listed (either over STEP_LISTED_M) }. Throws where
 * the ground is not known (off the survey), naming the edge.
 */
export function edgeSteps(key, ring, base, groundAt, gridM) {
  const n = ring.length;
  const world = (p) => [round3(p[0]), round3(-p[1])];
  return ring.map((a, k) => {
    const b = ring[(k + 1) % n];
    let [low, high, lowAt] = [Infinity, -Infinity, null];
    for (const t of crossings(a, b, gridM)) {
      const p = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      const h = groundAt(p[0], p[1]);
      if (!Number.isFinite(h)) throw new Error(`${key}: the ground drawn along its edge e${k} is not known at plan ${round3(p[0])}, ${round3(p[1])} (off the survey): the step under the building file's base there cannot be measured`);
      if (h < low) [low, lowAt] = [h, p];
      high = Math.max(high, h);
    }
    const gap = Math.max(0, base - low);
    const buried = Math.max(0, high - base);
    return {
      edge: `e${k}`, from: world(a), to: world(b), length_m: round3(Math.hypot(b[0] - a[0], b[1] - a[1])), ground_m: [round3(low), round3(high)],
      gap_m: round3(gap), gap_at: world(lowAt), buried_m: round3(buried), listed: gap > STEP_LISTED_M || buried > STEP_LISTED_M,
    };
  });
}
