// A tile's drawn meshes, made by the build (PHP-218): ground, skirts, faces, buildings, barrier boxes and pieces, in
// one shape (the "stage": per tile its palette, its parts and at T0 its
// convex collision), the input of the tile writer
// (pipeline/lib/tiles3d-write.mjs tileGlb).
//
// Skirts (owner, 2026-12-03; docs/TILES3D_FORMAT.md, Node tree and
// placement) hang under every ground and water edge
// on the tile's rectangle at every level, `skirt_m` deep, drawn and never
// collided with.
//
// Units. The build's records are kept in the units the tiles have always
// stored them in (docs/CHUNK_FORMAT.md, Tiles), which the build itself
// counts on (an opening's ceiling meets its building's top in whole
// decimetres, build-slice.mjs nearBoxes): plan positions in whole
// millimetres, heights in tenths of a millimetre, a building's base in
// millimetres and its height in decimetres, a barrier's height in
// decimetres and thickness in centimetres. Positions out are world metres,
// x east, y up, z south (z = -north), 64-bit, so a whole millimetre reaches
// the writer unmoved however far the tile lies from the place's origin (a
// 32-bit metre is 2 to 8 mm wide 16 to 131 km out; the writer decides a
// side by the whole millimetre: tiles3d-write.mjs sideFractions,
// docs/TILES3D_DECISIONS.md D25); triangles
// clockwise seen from their front.

import earcut from "earcut";

import { readFileSync } from "node:fs";

import { canonicalMultiPolygon, orient } from "./geometry.mjs";
import { PALETTE } from "./look-file.mjs";
import { MIN_CORNER_M } from "./pieces.mjs";
import { MIN_EAVE_M, roofHeightAt } from "./roof-shapes.mjs";
import { tileId } from "./quad-grid.mjs";
import { FLAT_SWATCH_MATERIALS, swatchMaterial } from "./swatch-library.mjs";

/** The game's own materials, without the buildings' textures. */
export const MATERIALS = JSON.parse(readFileSync(new URL("../../assets/materials.json", import.meta.url), "utf8")).materials;
export const BARRIER_CLASSES = Object.freeze(["fence", "wall", "retaining_wall", "hedge", "guard_rail"]);
const HEIGHT_UNITS = 10_000;
const KINDS = ["pieces", "decks"];
// createTileWriter validates the texture set for the selected game.
const SWATCH_MATERIAL = new Map(PALETTE.swatches.map((s) => [s.id, s.material]));

/** Whether a tile level draws buildings' undersides (only where a player can stand under them). */
export const drawsUndersides = (level) => level <= 1;

const fail = (where, why) => {
  throw new Error(`tile ${where}: ${why}`);
};
const mm = (m) => Math.round(m * 1000);

/** A building box's base and top as the tiles store them: its base in whole millimetres, its height in whole decimetres. { base_mm, top_mm }. */
export const storedSpan = (b) => ({ base_mm: mm(b.base_elevation_m), top_mm: mm(b.base_elevation_m) + Math.round(b.height_m * 10) * 100 });
const tenthMm = (m) => Math.round(m * HEIGHT_UNITS) / HEIGHT_UNITS;

/**
 * mesh: a tile at one level as the build makes it (slice.mjs buildQuarters'
 * { vertices: [{ point: [east, north] whole mm, height m }], triangles: [{
 * key, corners }] counter-clockwise from their front }, with palette [{ key,
 * material }], buildings [{ footprint: [polygon] plan metres,
 * base_elevation_m, height_m, colour? [r, g, b] 0 to 255, roughness?,
 * metallic? (with a colour only) }], barriers [{ barrier_class, height_m,
 * thickness_m, lines: [[[x, y, z] world metres]] }], pieces and decks [{
 * positions [[x, y, z]], groups [{ colour [r, g, b], roughness, metallic,
 * triangles [[a, b, c]] }] }], objects []); level: the tile level 0 to 4;
 * rect: its rectangle, plan mm [west, south, east, north]; skirt_m: the
 * level's skirt depth (> 0); name: said in every refusal.
 *
 * Returns the stage tile: { name, level, rect (world metres [x min, z min,
 * x max, z max]), skirt_m, palette [[key, material]], parts: [{ node,
 * feature (a palette index for ground and water, else a material), group
 * (-1 ground and water, else the building's, barrier box's or solid's
 * index), skirt? (true: a ground or water entry's skirts, a part after its
 * entry's), positions Float64Array, normals Float64Array, colors?
 * Float32Array (rgba: pieces, decks and a box with a colour, whose feature is
 * then "piece"), indices Int32Array, roughness?,
 * metallic? (a solid group's or a coloured box's own, 0 to 1; absent: the
 * material's) }],
 * buildings, barrier_boxes, objects? (the street objects in it), collision? (T0 only: {
 * convex: [{ node, group, points Float64Array }] }, the buildings' prisms
 * and the barrier boxes' corners; ground, water, pieces and decks collide as
 * their drawn parts, skirts left out: pipeline/lib/tiles3d-write.mjs) }.
 */
export function tileStage(mesh, { level, rect, skirt_m, name }) {
  const where = name ?? "(unnamed)";
  if (!Number.isInteger(level) || level < 0 || level > 18) fail(where, `level ${level}: a tile level, 0 to 18`);
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isInteger) || !(rect[0] < rect[2] && rect[1] < rect[3])) fail(where, `rect ${JSON.stringify(rect)}: [west, south, east, north] in whole plan millimetres`);
  if (!(typeof skirt_m === "number" && skirt_m > 0)) fail(where, `skirt depth ${skirt_m}: skirts hang under every tile edge at every level, so it is a depth above 0 m`);
  const palette = mesh.palette.map(({ key, material }) => {
    if (!MATERIALS[material]) fail(where, `palette key ${key}: material ${material} is not in assets/materials.json`);
    return [key, material];
  });
  const paletteOf = new Map(palette.map(([key], p) => [key, p]));
  const positions = mesh.vertices.map(({ point: [east, north], height }) => {
    if (!Number.isInteger(east) || !Number.isInteger(north)) fail(where, `a ground vertex at plan ${east}, ${north} mm is not on whole millimetres`);
    if (!Number.isFinite(height)) fail(where, `the ground's height at plan ${east / 1000}, ${north / 1000} m is not a number: the survey must cover the ground a tile keeps (survey-gaps.mjs)`);
    // (0 - north) / 1000: z is +0, not -0, on the line north 0 (as the game decoded it).
    return [east / 1000, tenthMm(height), (0 - north) / 1000];
  });
  const groups = palette.map(() => []);
  for (const t of mesh.triangles) {
    const p = paletteOf.get(t.key);
    if (p === undefined) fail(where, `a ground triangle's key ${t.key} is not in the tile's palette`);
    if (t.corners.some((v) => !Number.isInteger(v) || v < 0 || v >= positions.length)) fail(where, `a ground triangle names vertex ${t.corners.join(", ")} of ${positions.length}`);
    groups[p].push(t.corners);
  }
  const parts = [];
  // Ground and water: a part per palette entry, its skirts with it.
  const [west, south, east, north] = rect;
  const onSide = (a, b) => {
    const [pa, pb] = [mesh.vertices[a].point, mesh.vertices[b].point];
    return (pa[0] === pb[0] && (pa[0] === west || pa[0] === east)) || (pa[1] === pb[1] && (pa[1] === south || pa[1] === north));
  };
  palette.forEach(([key], p) => {
    const tris = groups[p];
    const remap = new Map();
    const verts = [];
    const normals = [];
    const indices = [];
    for (const [i0, i1, i2] of tris) {
      const surface = [i0, i2, i1].map((v) => {
        if (!remap.has(v)) {
          remap.set(v, verts.length);
          verts.push(positions[v]);
          normals.push([0, 0, 0]);
        }
        return remap.get(v);
      });
      indices.push(...surface);
      // Area-weighted: smooth within the entry.
      const n = cross(sub(verts[surface[2]], verts[surface[0]]), sub(verts[surface[1]], verts[surface[0]]));
      for (const s of surface) for (let k = 0; k < 3; k += 1) normals[s][k] += n[k];
    }
    const skirt = { verts: [], normals: [] };
    if (key !== "skirt") {
      for (const corners of tris) {
        for (let e = 0; e < 3; e += 1) {
          const [a, b] = [corners[e], corners[(e + 1) % 3]];
          if (!onSide(a, b)) continue;
          const [pa, pb] = [positions[a], positions[b]];
          const [qa, qb] = [down(pa, skirt_m), down(pb, skirt_m)];
          const more = [pa, pb, qb, pa, qb, qa, pa, qb, pb, pa, qa, qb];
          for (let t = 0; t < more.length; t += 3) {
            const n = unit(cross(sub(more[t + 2], more[t]), sub(more[t + 1], more[t])));
            for (let c = 0; c < 3; c += 1) {
              skirt.verts.push(more[t + c]);
              skirt.normals.push(n);
            }
          }
        }
      }
    }
    const node = palette[p][1] === "water" ? "water" : "ground";
    if (indices.length) parts.push({ node, feature: p, group: -1, positions: flat(verts), normals: flat(normals.map(unit)), indices: Int32Array.from(indices) });
    // Its skirts: a part of their own, flagged (drawn, never collided with).
    if (skirt.verts.length) parts.push({ node, feature: p, group: -1, skirt: true, positions: flat(skirt.verts), normals: flat(skirt.normals), indices: Int32Array.from(skirt.verts.keys()) });
  });
  // Buildings: one part each; their convex prisms for collision.
  const convex = [];
  const undersides = drawsUndersides(level);
  mesh.buildings.forEach((b, i) => {
    if (b.footprint.length !== 1) fail(where, `building ${i}: its footprint is ${b.footprint.length} polygons, not one polygon (an outer ring and its holes)`);
    // SECOND-PATH(PHP-309): decimetre heights are quantized here (storedSpan) and in building-parts.
    const stored = storedSpan(b);
    const base = stored.base_mm / 1000;
    const top = base + (stored.top_mm - stored.base_mm) / 1000;
    if (!Number.isFinite(base) || !Number.isFinite(top)) fail(where, `building ${i}: base ${b.base_elevation_m} or height ${b.height_m} m is not a number`);
    const rings = b.footprint[0].map((ring) => ring.map(([e, n]) => [mm(e) / 1000, (0 - mm(n)) / 1000]));
    const verts = [];
    const normals = [];
    const own = boxSurface(b, `${where}: building ${i}`);
    // A sloped roof (roof-shapes.mjs roofPlanes; docs/HEIGHTS.md, Roof
    // shapes): its ridge at the box's top, each wall up to the roof over it
    // (a gable end in the walls' material up to the ridge), the slopes in
    // the roof swatch or the far box's colour, the prisms up to the roof.
    const sloped = b.roof ? slopedRoof(rings, b.roof.planes, base, top, `${where}: building ${i}`) : null;
    // Canopy planes fall along the survey bearing in east/north. A post's
    // upper face follows the slab's underside, its foot remains horizontal.
    const canopy = b.canopy;
    const onPlane = (x, y, z) => {
      if (!canopy || (!canopy.slab && y === base)) return [x, y, z];
      const h = y + (canopy.start - canopy.east * x + canopy.north * z);
      if (!Number.isFinite(h) || (!canopy.slab && h <= base)) fail(where, `building ${i}: invalid canopy span`);
      return [x, h, z];
    };
    const up = canopy ? unit([canopy.east, 1, -canopy.north]) : [0, 1, 0];
    const downNormal = canopy?.slab ? up.map((v) => -v) : [0, -1, 0];
    if (sloped && own && level === 0) fail(where, `building ${i}: a sloped roof on a box with its own colour at level 0: a look draws solids here`);
    for (const ring of rings) {
      for (let k = 0; k < ring.length; k += 1) {
        const [a, c] = [ring[k], ring[(k + 1) % ring.length]];
        const n = unit([-(c[1] - a[1]), 0, c[0] - a[0]]);
        if (!sloped) {
          quad(verts, normals, onPlane(a[0], base, a[1]), onPlane(c[0], base, c[1]), onPlane(c[0], top, c[1]), onPlane(a[0], top, a[1]), n);
          continue;
        }
        const cuts = sloped.cutsAlong(a, c);
        for (let s = 0; s + 1 < cuts.length; s += 1) {
          const [p, q] = [cuts[s], cuts[s + 1]];
          quad(verts, normals, [p[0], base, p[1]], [q[0], base, q[1]], [q[0], sloped.at(q), q[1]], [p[0], sloped.at(p), p[1]], n);
        }
      }
    }
    // Facets can have interior vertices. Use their base triangles too, so
    // every collision point belongs to the shell, including the underside.
    const { coords, roof } = b.roof?.planes?.facets
      ? { coords: sloped.coords, roof: sloped.sides.flat() }
      : triangulate(rings, `${where}, building ${i}`);
    const at = (v, y) => onPlane(coords[2 * v], y, coords[2 * v + 1]);
    for (let t = 0; t < roof.length; t += 3) {
      if (!sloped) tri(verts, normals, at(roof[t], top), at(roof[t + 1], top), at(roof[t + 2], top), up);
      if (undersides) tri(verts, normals, at(roof[t], base), at(roof[t + 1], base), at(roof[t + 2], base), downNormal);
    }
    if (sloped) {
      // Collision: each slope's own triangles (the slopes' one split
      // triangulation) in convex pieces, each from the base up to the roof
      // at its corners (the slopes' vertices: a hull's points are its
      // primitive's). A piece lies under one plane, so its top is the roof.
      for (const side of sloped.sides) {
        for (const piece of convexPieces(sloped.coords, side)) {
          const cloud = [];
          for (const v of piece) {
            const p = [sloped.coords[2 * v], sloped.coords[2 * v + 1]];
            cloud.push(p[0], base, p[1], p[0], sloped.at(p), p[1]);
          }
          convex.push({ node: "buildings", group: i, points: Float64Array.from(cloud) });
        }
      }
      // A look's far surface covers the whole box, including the slopes.
      if (own) {
        for (const v of sloped.verts) verts.push(v);
        for (const n of sloped.normals) normals.push(n);
      } else parts.push({ node: "buildings", feature: swatchMaterial(PALETTE.roof_default), group: i, positions: flat(sloped.verts), normals: flat(sloped.normals), indices: Int32Array.from(sloped.verts.keys()) });
    } else {
      for (const piece of convexPieces(coords, roof)) {
        const cloud = [];
        for (const v of piece) cloud.push(...at(v, base), ...at(v, top));
        convex.push({ node: "buildings", group: i, points: Float64Array.from(cloud) });
      }
    }
    if (!verts.length) return;
    const part = { node: "buildings", feature: "building", group: i, positions: flat(verts), normals: flat(normals), indices: Int32Array.from(verts.keys()) };
    if (own) {
      // A box with its own colour: the white piece material, the colour per vertex.
      const rgba = [...own.colour.map((c) => c / 255), 1];
      Object.assign(part, { feature: "piece", colors: Float32Array.from({ length: verts.length * 4 }, (_, k) => rgba[k % 4]) });
      if (own.roughness !== undefined) part.roughness = own.roughness;
      if (own.metallic !== undefined) part.metallic = own.metallic;
    }
    parts.push(part);
  });
  // Barriers: a box per segment.
  const boxes = barrierBoxes(mesh.barriers, where);
  boxes.forEach((box, i) => {
    const { verts, normals } = boxTriangles(box.draw);
    parts.push({ node: `barriers_${box.kind}`, feature: box.material, group: i, positions: flat(verts), normals: flat(normals), indices: Int32Array.from(verts.keys()) });
    convex.push({ node: `barriers_${box.kind}`, group: i, points: flat(box.corners) });
  });
  // Pieces and decks: a part per solid and surface (roughness, metallic),
  // and per textured swatch (a building file's named part: the material
  // swatch_<id>, no vertex colours). Separate panes from opaque frames
  // and each other even when they share roughness and metallic.
  // A solid marked unseen is only collided with: the landmark model over it is drawn instead.
  const unseen = [];
  for (const kind of KINDS) {
    (mesh[kind] ?? []).forEach((solid, i) => {
      if (solid.unseen) {
        unseen.push({ positions: flat(solid.positions.map((p) => solidPoint(p, where, kind))), indices: Int32Array.from(solid.groups.flatMap((g) => g.triangles.flatMap(([a, b, c]) => [a, c, b]))) });
        return;
      }
      const bySurface = new Map();
      for (const g of solid.groups) {
        if (g.cover) {
          const verts = solid.positions.map((p) => solidPoint(p, where, kind));
          parts.push({ node: kind, feature: g.cover, group: i, positions: flat(verts),
            normals: flat(verts.map(() => [0, 1, 0])), indices: Int32Array.from(g.triangles.flatMap(([a,b,c]) => [a,c,b])) });
          continue;
        }
        for (const what of ["roughness", "metallic"]) if (!(g[what] === null || g[what] === undefined || (typeof g[what] === "number" && g[what] >= 0 && g[what] <= 1))) fail(where, `a ${kind} group's ${what} ${g[what]} is not a number from 0 to 1`);
        const surface = [g.roughness ?? null, g.metallic ?? null];
        let flatMaterial = "piece";
        let textured = null;
        if (g.swatch !== undefined && g.swatch !== null) {
          if (!SWATCH_MATERIAL.has(g.swatch)) fail(where, `a ${kind} group in swatch ${g.swatch}, which is not a swatch of pipeline/kit/palette.json`);
          const material = SWATCH_MATERIAL.get(g.swatch);
          if (material === "glass") {
            flatMaterial = g.swatch === "glass.6" ? "glass_clear" : "glass";
          } else if (!FLAT_SWATCH_MATERIALS.includes(material)) {
            textured = g.swatch;
          }
        }
        const id = textured === null ? `${flatMaterial} ${surface.join(",")}` : `swatch ${textured}`;
        if (!bySurface.has(id)) bySurface.set(id, { surface, flatMaterial, textured, verts: [], normals: [], colors: [] });
        const out = bySurface.get(id);
        const colour = [...g.colour.map((c) => c / 255), 1];
        for (const [i0, i1, i2] of g.triangles) {
          for (const v of [i0, i1, i2]) if (!(v >= 0 && v < solid.positions.length)) fail(where, `a ${kind} triangle names vertex ${v} of ${solid.positions.length}`);
          const [a, b, c] = [i0, i2, i1].map((v) => solidPoint(solid.positions[v], where, kind));
          const n = unit(cross(sub(c, a), sub(b, a)));
          for (const q of [a, b, c]) {
            out.verts.push(q);
            out.normals.push(n);
            out.colors.push(colour);
          }
        }
      }
      for (const { surface: [roughness, metallic], flatMaterial, textured, verts, normals, colors } of bySurface.values()) {
        if (!verts.length) continue;
        const part = textured === null
          ? { node: kind, feature: flatMaterial, group: i, positions: flat(verts), normals: flat(normals), colors: Float32Array.from(colors.flat()), indices: Int32Array.from(verts.keys()) }
          : { node: kind, feature: swatchMaterial(textured), group: i, positions: flat(verts), normals: flat(normals), indices: Int32Array.from(verts.keys()) };
        if (roughness !== null) part.roughness = roughness;
        if (metallic !== null) part.metallic = metallic;
        parts.push(part);
      }
    });
  }
  const stage = {
    name: where, level, rect: [west / 1000, (0 - north) / 1000, east / 1000, (0 - south) / 1000], skirt_m, palette, parts,
    buildings: mesh.buildings.length, barrier_boxes: boxes.length,
  };
  // The street objects standing in this tile (levels 0 and 1): each by its
  // kind, variant and model in the library, its flags, its heading (65536ths
  // of a turn clockwise from north) and its anchor (east, height, south).
  if (mesh.objects?.length) {
    stage.objects = mesh.objects.map((o) => ({ kind: o.kind_index, variant: o.variant_index, model: o.model_index, flags: o.flags, heading: o.heading, scale: o.scale, at: o.position, ...(o.facade && { facade: o.facade }) }));
  }
  // At T0 the records' convex shapes; the ground, water, pieces and decks
  // collide as their drawn parts (skirts left out), which the writer reads.
  if (level === 0) stage.collision = { convex, ...(unseen.length && { unseen }) };
  const lights = mesh.pieces?.flatMap((piece) => piece.lights ?? []);
  if (lights?.length) stage.lights = lights;
  return stage;
}

/**
 * A building box's own surface (docs/TILES3D_FORMAT.md, Materials): null for
 * a box drawn in the `building` material, else { colour [r, g, b] whole
 * 0 to 255, roughness?, metallic? (0 to 1) }. Refuses, naming `where`, a
 * malformed colour, and roughness or metallic without a colour.
 */
function boxSurface(b, where) {
  const has = (k) => Object.hasOwn(b, k) && b[k] !== undefined;
  if (!has("colour")) {
    if (has("roughness") || has("metallic")) throw new Error(`${where}: roughness or metallic without a colour (a box without one is drawn in the building material's)`);
    return null;
  }
  const { colour } = b;
  if (!Array.isArray(colour) || colour.length !== 3 || !colour.every((c) => Number.isInteger(c) && c >= 0 && c <= 255)) throw new Error(`${where}: its colour ${JSON.stringify(colour)} is not [r, g, b], each a whole number from 0 to 255`);
  const own = { colour };
  for (const k of ["roughness", "metallic"]) {
    if (!has(k)) continue;
    if (!(typeof b[k] === "number" && b[k] >= 0 && b[k] <= 1)) throw new Error(`${where}: its ${k} ${JSON.stringify(b[k])} is not a number from 0 to 1`);
    own[k] = b[k];
  }
  return own;
}

const MASK = 256;
/** Two closed intervals [lo1, hi1] and [lo2, hi2] apart: a strict gap between them (touching is not apart). */
const apart = (lo1, hi1, lo2, hi2) => hi1 < lo2 || hi2 < lo1;

/**
 * The tile's water mask (docs/TILES3D_FORMAT.md, The water mask): 256 × 256
 * texels over its rectangle, 255 water and 0 land, rows north to south,
 * columns west to east. Not yet called by the build (the water node goes
 * in P3). Made in two steps:
 *
 * 1. Closed overlap: a texel is water where a water triangle (a palette
 *    entry of material `water`) meets its closed square, touching
 *    included (a shared edge or a point counts; only a strict gap
 *    separates), so every point of the water, its edges included, lies in
 *    a water texel. The triangles are the build's, before any skirt.
 * 2. Texels of grid cells (T2, grid level 16) the tile was not built for are 0:
 *    a tile's water lies only in its built cells (docs/TILES3D_FORMAT.md),
 *    and water triangles cross a T3's or T4's cell lines by millimetres.
 *    256 texels a side line up with the cell lines at every tile level.
 *
 * mesh: the build's tile (tileStage's input: vertices on whole plan mm,
 * triangles, palette); L, x, y: its grid address (T4 to T0, levels 14 to
 * 18); rect: its plan rectangle [west, south, east, north], whole mm;
 * built: the ids (16/<x>/<y>) of the cells built. Returns the mask, or null
 * when no texel is water (a tile without water carries no mask).
 *
 * Exact: corners are scaled by 256 so texel lines are whole numbers, and
 * every product stays under 2^53 for tiles up to about 2 km a side (a T4
 * is about 1.2 km).
 */
export function waterMask(mesh, { L, x, y, rect, built }) {
  const where = tileId(L, x, y);
  if (!Number.isInteger(L) || L < 14 || L > 18) fail(where, `grid level ${L}: not a tile's (grid levels 14, T4, to 18, T0)`);
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isInteger) || !(rect[0] < rect[2] && rect[1] < rect[3])) fail(where, `rect ${JSON.stringify(rect)}: [west, south, east, north] in whole plan millimetres`);
  if (!(built instanceof Set)) fail(where, "built: the set of the built cells' ids (16/<x>/<y>)");
  const [w, s, e, n] = rect;
  const [Wd, Hd] = [e - w, n - s];
  const water = new Set(mesh.palette.filter((p) => p.material === "water").map((p) => p.key));
  const mask = new Uint8Array(MASK * MASK);
  for (const t of mesh.triangles) {
    if (!water.has(t.key)) continue;
    // U = 256 (east - west), V = 256 (north side - north): texel (c, r) is [c Wd, (c + 1) Wd] × [r Hd, (r + 1) Hd].
    const P = t.corners.map((v) => {
      const [east, north] = mesh.vertices[v].point;
      if (!Number.isInteger(east) || !Number.isInteger(north)) fail(where, `a water vertex at plan ${east}, ${north} mm is not on whole millimetres`);
      return [(east - w) * MASK, (n - north) * MASK];
    });
    const [u0, u1] = [Math.min(P[0][0], P[1][0], P[2][0]), Math.max(P[0][0], P[1][0], P[2][0])];
    const [v0, v1] = [Math.min(P[0][1], P[1][1], P[2][1]), Math.max(P[0][1], P[1][1], P[2][1])];
    // Each edge's normal (from the unscaled edge) and the triangle's extent along it, from the edge's start.
    const axes = [0, 1, 2].map((i) => {
      const [a, b, c] = [P[i], P[(i + 1) % 3], P[(i + 2) % 3]];
      const normal = [(a[1] - b[1]) / MASK, (b[0] - a[0]) / MASK];
      const along = normal[0] * (c[0] - a[0]) + normal[1] * (c[1] - a[1]);
      return { a, normal, lo: Math.min(0, along), hi: Math.max(0, along) };
    });
    const [c0, c1] = [Math.max(0, Math.floor(u0 / Wd) - 1), Math.min(MASK - 1, Math.floor(u1 / Wd) + 1)];
    const [r0, r1] = [Math.max(0, Math.floor(v0 / Hd) - 1), Math.min(MASK - 1, Math.floor(v1 / Hd) + 1)];
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const [x0, x1, y0, y1] = [c * Wd, (c + 1) * Wd, r * Hd, (r + 1) * Hd];
        // Separating axes: the square's two, then the triangle's three edge normals.
        if (apart(x0, x1, u0, u1) || apart(y0, y1, v0, v1)) continue;
        const separated = axes.some(({ a, normal, lo, hi }) => {
          const along = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([px, py]) => normal[0] * (px - a[0]) + normal[1] * (py - a[1]));
          return apart(Math.min(...along), Math.max(...along), lo, hi);
        });
        if (!separated) mask[r * MASK + c] = 255;
      }
    }
  }
  // The cells: k a side (4 at T4, 2 at T3, 1 at T2 and finer), each MASK / k texels.
  const k = L < 16 ? 2 ** (16 - L) : 1;
  const [cx, cy] = L < 16 ? [x * k, y * k] : [x >> (L - 16), y >> (L - 16)];
  const side = MASK / k;
  for (let j = 0; j < k; j += 1) {
    for (let i = 0; i < k; i += 1) {
      // Rows run north to south, grid y south to north.
      if (built.has(tileId(16, cx + i, cy + k - 1 - j))) continue;
      for (let r = j * side; r < (j + 1) * side; r += 1) mask.fill(0, r * MASK + i * side, r * MASK + (i + 1) * side);
    }
  }
  return mask.includes(255) ? mask : null;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
};
const down = (p, d) => [p[0], p[1] - d, p[2]];
const flat = (points) => {
  const out = new Float64Array(points.length * 3);
  points.forEach((p, i) => out.set(p, 3 * i));
  return out;
};
/**
 * A point of a piece or deck (world metres [x, y, z]) as the tiles store it:
 * its plan to the whole millimetre, its height to 0.1 mm (Units, above).
 * The one rounding: the tile stage's, and the building files' check that
 * no triangle loses its area to it (building-draw.mjs).
 */
export const tilePoint = (p) => [mm(p[0]) / 1000, tenthMm(p[1]), mm(p[2]) / 1000];
const solidPoint = (p, where, kind) => {
  if (!p.every(Number.isFinite)) fail(where, `a ${kind} point ${p.join(", ")} is not a number`);
  return tilePoint(p);
};

// Custom roofs supply their triangulation in east, north and height relative
// to the peak. Turn every face positive in x,z. Opposite directed edges then
// cancel exactly at seams. The remaining cycle must follow the walls once,
// including each corner and any extra eave cuts. With all triangles positive
// this boundary has winding one inside and zero outside, proving coverage
// without trusting an area sum that could hide a gap behind an overlap.
function facetRoof(rings, facets, base, top, where) {
  const refuse = (why) => fail(where, `roof facets: ${why}`);
  if (rings.length !== 1 || !Array.isArray(facets) || !facets.length) refuse("expected triangles over one simple ring");
  const [[ring]] = canonicalMultiPolygon([rings], { label: `${where}: roof facets`, validate: true });
  if (ring.length !== rings[0].length) refuse("repeated wall corner");
  const points = [], heights = [], ids = new Map();
  const id = (vertex) => {
    if (!Array.isArray(vertex) || vertex.length !== 3 || !vertex.every(Number.isFinite)) refuse("expected finite east, north and height");
    const [e, n, delta] = vertex;
    const p = [e, -n], y = top + delta;
    if (!(Number.isFinite(y) && delta <= 0 && y >= base + MIN_EAVE_M - 1e-9)) refuse(`height ${y} at ${p} outside [${base + MIN_EAVE_M}, ${top}]`);
    const v = ids.get(String(p));
    if (v !== undefined) {
      if (Math.abs(heights[v] - y) > 1e-9) refuse(`inconsistent seam height at ${p}`);
      return v;
    }
    ids.set(String(p), points.length);
    heights.push(y);
    return points.push(p) - 1;
  };
  const edges = new Map();
  const sides = facets.map((face) => {
    if (!Array.isArray(face) || face.length !== 3) refuse("expected three vertices per triangle");
    const vertices = face.map(id);
    const area = orient(...vertices.map((v) => points[v]));
    if (!Number.isFinite(area) || !area) refuse("degenerate triangle");
    if (area < 0) vertices.reverse();
    vertices.forEach((a, i) => {
      const b = vertices[(i + 1) % 3];
      if (!edges.has(a)) edges.set(a, new Set());
      if (edges.get(a).has(b)) refuse(`overlap at edge ${a},${b}`);
      edges.get(a).add(b);
    });
    return vertices;
  });
  if (!heights.includes(top)) refuse("no vertex at the peak");
  const next = new Map();
  for (const [a, ends] of edges) {
    for (const b of ends) {
      if (edges.get(b).has(a)) continue;
      if (next.has(a)) refuse(`open seam at ${points[a]}`);
      next.set(a, b);
    }
  }

  // Near geometry uses the source ring, far boxes use millimetre positions.
  // Snap only the boundary to the caller's actual wall, never across a gap.
  const tolerance = 0.002 + 1e-10;
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const corners = ring.map((p) => {
    const matches = [...next.keys()].filter((v) => distance(points[v], p) <= tolerance);
    if (matches.length !== 1) refuse(`expected one boundary corner within 2 mm of ${p}`);
    return matches[0];
  });
  const walls = new Map(), boundary = [];
  ring.forEach((a, i) => {
    const j = (i + 1) % ring.length, b = ring[j];
    const dx = b[0] - a[0], dz = b[1] - a[1], length = distance(a, b);
    const cuts = [a];
    let v = corners[i], previous = 0;
    points[v] = a;
    while (v !== corners[j]) {
      if (!next.has(v)) refuse(`boundary does not follow wall ${a} to ${b}`);
      const w = next.get(v);
      next.delete(v);
      v = w;
      if (v === corners[j]) break;
      const p = points[v];
      const along = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / length;
      const offset = orient(a, b, p) / (length * length);
      const q = [p[0] + dz * offset, p[1] - dx * offset];
      if (!(along > previous && along < length && distance(p, q) <= tolerance)) refuse(`boundary at ${p} off wall ${a} to ${b}`);
      points[v] = q;
      cuts.push(q);
      previous = along;
    }
    boundary.push(...cuts);
    cuts.push(b);
    // A short split can collapse when the tile writer encodes positions.
    // Merging it would discard an authored change of slope.
    if (cuts.length > 2 && cuts.some((p, k) => k && distance(cuts[k - 1], p) < MIN_CORNER_M - 1e-9)) {
      refuse(`cut on wall ${a} to ${b} leaves less than ${MIN_CORNER_M} m`);
    }
    walls.set(`${a}|${b}`, cuts);
    walls.set(`${b}|${a}`, [...cuts].reverse());
  });
  if (next.size) refuse("extra boundary or open seam");
  const cutsAlong = (a, b) => walls.get(`${a}|${b}`) ?? refuse(`unknown wall ${a} to ${b}`);
  const coords = points.flat(), verts = [], normals = [];
  ids.clear();
  points.forEach((p, v) => ids.set(String(p), v));
  if (ids.size !== points.length) refuse("coincident points after aligning walls");
  const lift = (v) => [points[v][0], heights[v], points[v][1]];
  for (const side of sides) {
    const [a, b, c] = side.map(lift);
    const normal = unit(cross(sub(c, a), sub(b, a)));
    if (!(normal[1] > 0)) refuse("triangle folded after aligning walls");
    tri(verts, normals, a, b, c, normal);
  }
  const at = (p) => {
    const v = ids.get(String(p));
    if (v !== undefined) return heights[v];
    for (const [i, j, k] of sides) {
      const a = points[i], b = points[j], c = points[k];
      const area = orient(a, b, c);
      const u = orient(b, c, p) / area, v = orient(c, a, p) / area, w = 1 - u - v;
      if (Math.min(u, v, w) >= -1e-10) return u * heights[i] + v * heights[j] + w * heights[k];
    }
    refuse(`point ${p} outside roof`);
  };
  return { at, cutsAlong, verts, normals, coords, sides, cut: [boundary] };
}

/**
 * A gable over a box's rings (world x, z): planes (roof-shapes.mjs
 * roofPlanes, its two: z = a + b·east + c·north under the ridge, the roof
 * the lower), the box's base and top (the ridge). { at(p) the roof's
 * height over p [x, z], cutsAlong(a, c) (a wall edge's points: its ends
 * and where the ridge crosses it), verts and normals (the slopes), coords
 * (flat x, z of the walls' points) and sides (each slope's triangles, as
 * indices into coords), cut (the turned rings split at the ridge) }.
 *
 * The outline is split along the ridge into each slope's region, whose
 * corners are the walls' own points: the rings cut where the ridge crosses
 * a wall, joined along the ridge between two crossings wherever the ridge
 * runs inside the outline. Each region is triangulated on its own, so a
 * slope's triangles and the collision's pieces lie on one plane and every
 * corner of them is a wall vertex (a hull's points are its primitive's,
 * docs/TILES3D_FORMAT.md). Refuses, naming `where`: eaves under MIN_EAVE_M
 * over the base, and a slope whose edges do not close into rings.
 */
export function slopedRoof(rings, planes, base, top, where) {
  if (!Array.isArray(planes)) return facetRoof(rings, planes?.facets, base, top, where);
  if (planes.length !== 2) fail(where, `a sloped roof of ${planes.length} planes, not a gable's two`);
  const h = ([x, z]) => roofHeightAt(planes, x, -z);
  const at = (p) => top + h(p);
  const low = Math.min(...rings.flat().map(at));
  if (low < base + MIN_EAVE_M - 1e-9) throw new Error(`${where}: its sloped roof's eaves at ${Math.round(low * 1000) / 1000} m, under ${MIN_EAVE_M} m over its base (${base} m)`);
  // Which side of the ridge a point lies on: below 0 the first plane is the roof there, above 0 the second.
  const [gx, gz] = [planes[0].b - planes[1].b, -(planes[0].c - planes[1].c)];
  const side = ([x, z]) => planes[0].a - planes[1].a + gx * x + gz * z;
  // The points on the ridge's line: where it crosses a wall, and every corner
  // nearer it than two corners of a shape may lie (pieces.mjs MIN_CORNER_M),
  // so that a wall along the ridge has both its ends on it.
  const key = ([x, z]) => `${x},${z}`;
  const onRidge = new Set(rings.flat().filter((p) => Math.abs(side(p)) < MIN_CORNER_M * Math.hypot(gx, gz)).map(key));
  const cutsAlong = (a, c) => {
    const [da, dc] = [side(a), side(c)];
    if (!(da * dc < 0) || onRidge.has(key(a)) || onRidge.has(key(c))) return [a, c];
    const t = da / (da - dc);
    const p = [a[0] + t * (c[0] - a[0]), a[1] + t * (c[1] - a[1])];
    onRidge.add(key(p));
    return [a, p, c];
  };
  // Each ring turned so that the outline's inside lies on its left (the outer
  // ring counter-clockwise in x, z, its holes clockwise), then cut.
  const ringArea = (ring) => ring.reduce((sum, p, k) => sum + p[0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * p[1], 0) / 2;
  const turned = rings.map((ring, k) => ((ringArea(ring) > 0) === (k === 0) ? ring : [...ring].reverse()));
  const cut = turned.map((ring) => ring.flatMap((a, k) => cutsAlong(a, ring[(k + 1) % ring.length]).slice(0, -1)));
  const points = cut.flat();
  const sign = (p) => (onRidge.has(key(p)) ? 0 : Math.sign(side(p)));
  // Inside a ring (even-odd); inside the outline: inside an odd number of its rings.
  const within = (ring, [x, z]) => {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [p, q] = [ring[i], ring[j]];
      if ((p[1] > z) !== (q[1] > z) && x < ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1]) + p[0]) odd = !odd;
    }
    return odd;
  };
  const inside = (p) => cut.filter((ring) => within(ring, p)).length % 2 === 1;
  // The joins along the ridge: between two ridge points next along it, where the ridge runs inside
  // (a wall between them, along the ridge, is that wall: the region its middle lies in takes it).
  const walls = new Set(cut.flatMap((ring) => ring.flatMap((p, k) => [`${key(p)}|${key(ring[(k + 1) % ring.length])}`, `${key(ring[(k + 1) % ring.length])}|${key(p)}`])));
  const along = (p) => -gz * p[0] + gx * p[1];
  const ridgePoints = [...new Map(points.filter((p) => sign(p) === 0).map((p) => [key(p), p])).values()].sort((p, q) => along(p) - along(q));
  const joins = [];
  for (let k = 0; k + 1 < ridgePoints.length; k += 1) {
    const [p, q] = [ridgePoints[k], ridgePoints[k + 1]];
    if (!walls.has(`${key(p)}|${key(q)}`) && inside([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2])) joins.push([p, q]);
  }
  const coords = [];
  const index = new Map();
  const id = (p) => {
    if (!index.has(key(p))) {
      index.set(key(p), coords.length / 2);
      coords.push(p[0], p[1]);
    }
    return index.get(key(p));
  };
  const verts = [];
  const normals = [];
  const sides = [];
  for (const [r, s] of [[0, -1], [1, 1]]) {
    // The region's edges, each with the region on its left: the walls' on its side (a wall along the
    // ridge the region on its inside takes), and the joins. An edge p -> q along the ridge has region
    // s on its left where its left normal points to side s.
    const leftIs = (p, q) => Math.sign(-(q[1] - p[1]) * gx + (q[0] - p[0]) * gz) === s;
    const out = new Map();
    const at2 = new Map();
    const edge = (p, q) => {
      at2.set(key(p), p);
      at2.set(key(q), q);
      if (!out.has(key(p))) out.set(key(p), []);
      out.get(key(p)).push(q);
    };
    for (const ring of cut) {
      ring.forEach((p, k) => {
        const q = ring[(k + 1) % ring.length];
        const ss = [sign(p), sign(q)];
        const mine = ss.every((x) => x === 0) ? leftIs(p, q) : ss.every((x) => x === 0 || x === s);
        if (mine) edge(p, q);
      });
    }
    for (const [p, q] of joins) {
      if (leftIs(p, q)) edge(p, q);
      else edge(q, p);
    }
    // The region's rings, walked; outer rings (counter-clockwise) with the holes inside them. Where two
    // pieces of the region touch at a point (the ridge through a corner), the walk goes on along the
    // first edge clockwise from the way it came, which keeps the region on its left.
    const used = new Set();
    const outers = [];
    const holes = [];
    const angle = (from, to) => Math.atan2(to[1] - from[1], to[0] - from[0]);
    for (const [start, firsts] of out) {
      for (const first of firsts) {
        if (used.has(`${start}|${key(first)}`)) continue;
        const ring = [];
        let [p, q] = [at2.get(start), first];
        while (!used.has(`${key(p)}|${key(q)}`)) {
          used.add(`${key(p)}|${key(q)}`);
          ring.push(p);
          const ways = (out.get(key(q)) ?? []).filter((r) => !used.has(`${key(q)}|${key(r)}`));
          if (!ways.length) break;
          const back = angle(q, p);
          const turn = (r) => (((back - angle(q, r)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
          [p, q] = [q, ways.reduce((x, y) => (turn(y) < turn(x) ? y : x))];
        }
        if (key(q) !== start) fail(where, `the ridge leaves the slope's ring open at ${q[0]}, ${-q[1]}`);
        (ringArea(ring) > 0 ? outers : holes).push(ring);
      }
    }
    const triangles = [];
    for (const outer of outers) {
      const own = holes.filter((hole) => within(outer, hole[0]));
      const t = triangulate([outer, ...own], where);
      const ids = [];
      for (let v = 0; v < t.coords.length / 2; v += 1) ids.push(id([t.coords[2 * v], t.coords[2 * v + 1]]));
      for (let k = 0; k < t.roof.length; k += 3) {
        const tri3 = [ids[t.roof[k]], ids[t.roof[k + 1]], ids[t.roof[k + 2]]];
        triangles.push(...tri3);
        const lift = (v) => [coords[2 * v], at([coords[2 * v], coords[2 * v + 1]]), coords[2 * v + 1]];
        tri(verts, normals, ...tri3.map(lift), unit([-planes[r].b, 1, planes[r].c]));
      }
    }
    sides.push(triangles);
  }
  return { at, cutsAlong, verts, normals, coords, sides, cut };
}

// A triangle facing n: clockwise seen from there.
function tri(verts, normals, a, b, c, n) {
  if (dot(cross(sub(b, a), sub(c, a)), n) > 0) verts.push(a, c, b);
  else verts.push(a, b, c);
  normals.push(n, n, n);
}
function quad(verts, normals, a, b, c, d, n) {
  tri(verts, normals, a, b, c, n);
  tri(verts, normals, a, c, d, n);
}

/**
 * A footprint (rings in world x, z: the outer first, then its holes) as
 * triangles with earcut: { coords (flat x, z), roof (indices) }. Refused
 * when the triangles do not cover exactly its area (outer less holes): a
 * ring crossing itself or another.
 */
export function triangulate(rings, where) {
  const coords = [];
  const holes = [];
  for (const [k, ring] of rings.entries()) {
    if (ring.length < 3) fail(where, `a footprint ring of ${ring.length} points`);
    if (k > 0) holes.push(coords.length / 2);
    for (const [x, z] of ring) coords.push(x, z);
  }
  const roof = earcut(coords, holes);
  // Measure from a vertex. Products of world coordinates lose the area of
  // millimetre-sized paint clips when the tile is far from the origin.
  const ringArea = (ring) => {
    let twice = 0;
    for (let k = 2; k < ring.length; k += 1) twice += orient(ring[0], ring[k - 1], ring[k]);
    return Math.abs(twice) / 2;
  };
  const want = ringArea(rings[0]) - rings.slice(1).reduce((s, r) => s + ringArea(r), 0);
  let got = 0;
  for (let t = 0; t < roof.length; t += 3) got += Math.abs(triArea(coords, roof[t], roof[t + 1], roof[t + 2]));
  if (!(want > 0) || Math.abs(got - want) > 1e-6 * want + 1e-9) fail(where, `its footprint does not triangulate to its area (${got} against ${want} m²): a ring crosses itself or another`);
  return { coords, roof };
}

const triArea = (c, a, b, d) => ((c[2 * b] - c[2 * a]) * (c[2 * d + 1] - c[2 * a + 1]) - (c[2 * d] - c[2 * a]) * (c[2 * b + 1] - c[2 * a + 1])) / 2;

/**
 * Convex pieces of a triangulated footprint (Hertel–Mehlhorn: a diagonal
 * between two pieces is removed where both its ends stay convex): lists of
 * vertex indices, each piece counter-clockwise in x, z. Pieces of no area
 * are left out (they cover nothing).
 */
function convexPieces(coords, triangles) {
  const pieces = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const s = triArea(coords, a, b, c);
    if (s === 0) continue;
    pieces.push(s > 0 ? [a, b, c] : [a, c, b]);
  }
  const turn = (a, b, c) => (coords[2 * b] - coords[2 * a]) * (coords[2 * c + 1] - coords[2 * b + 1]) - (coords[2 * b + 1] - coords[2 * a + 1]) * (coords[2 * c] - coords[2 * b]);
  const isConvex = (poly) => poly.every((v, k) => turn(poly[(k + poly.length - 1) % poly.length], v, poly[(k + 1) % poly.length]) >= 0);
  // Merge pieces across a shared edge while the result stays convex.
  for (let merged = true; merged; ) {
    merged = false;
    const edgeOf = new Map();
    pieces.forEach((poly, p) => poly.forEach((v, k) => edgeOf.set(`${v},${poly[(k + 1) % poly.length]}`, [p, k])));
    for (let p = 0; p < pieces.length && !merged; p += 1) {
      const poly = pieces[p];
      for (let k = 0; k < poly.length && !merged; k += 1) {
        const [u, v] = [poly[k], poly[(k + 1) % poly.length]];
        const other = edgeOf.get(`${v},${u}`);
        if (!other || other[0] === p) continue;
        const [q, j] = other;
        const second = pieces[q];
        // poly: ... u v ...; second: ... v u ...; joined: poly from v round to u, then second from u round to v (without the ends).
        const joined = [];
        for (let i = 0; i < poly.length; i += 1) joined.push(poly[(k + 1 + i) % poly.length]);
        for (let i = 2; i < second.length; i += 1) joined.push(second[(j + i) % second.length]);
        // Long, almost collinear runs can defeat Jolt's convex builder
        // in tile coordinates. Keep the triangulation's shared edge once
        // merging would exceed five pairs of base and roof vertices.
        if (joined.length > 5 || !isConvex(joined)) continue;
        pieces[p] = joined;
        pieces.splice(q, 1);
        merged = true;
      }
    }
  }
  return pieces;
}

/**
 * Barriers as thin boxes per segment: `draw`, the
 * unit box's transform { basis: [X, Y, Z] columns, origin }, sheared so its
 * ends and sides stay vertical, running on half its thickness past each
 * end; `corners`, its eight corners (x from bit 4, y bit 2, z bit 1). A
 * segment under a centimetre in plan stands none.
 */
function barrierBoxes(barriers, where) {
  const boxes = [];
  for (const b of barriers) {
    if (!BARRIER_CLASSES.includes(b.barrier_class)) fail(where, `barrier class ${b.barrier_class}: one of ${BARRIER_CLASSES.join(", ")}`);
    const height = Math.round(b.height_m * 10) / 10;
    const thickness = Math.round(b.thickness_m * 100) / 100;
    for (const line of b.lines) {
      const points = line.map((p) => {
        if (!p.every(Number.isFinite)) fail(where, `a barrier point ${p.join(", ")} is not a number`);
        return [mm(p[0]) / 1000, tenthMm(p[1]), mm(p[2]) / 1000];
      });
      for (let k = 0; k + 1 < points.length; k += 1) {
        const [a, c] = [points[k], points[k + 1]];
        const along = sub(c, a);
        const length = Math.hypot(...along);
        if (Math.hypot(along[0], along[2]) < 0.01) continue;
        const flatDir = unit([along[0], 0, along[2]]);
        const across = unit(cross(flatDir, [0, 1, 0]));
        const s = (length + thickness) / length;
        const draw = { basis: [along.map((v) => v * s), [0, height, 0], across.map((v) => v * thickness)], origin: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 + height / 2, (a[2] + c[2]) / 2] };
        boxes.push({ kind: b.barrier_class, material: b.fence_finish ?? b.barrier_class, draw, corners: boxCorners(draw) });
      }
    }
  }
  return boxes;
}

const apply = ({ basis: [X, Y, Z], origin }, [x, y, z]) => [0, 1, 2].map((k) => origin[k] + X[k] * x + Y[k] * y + Z[k] * z);
const boxCorners = (t) => [-0.5, 0.5].flatMap((x) => [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].map((z) => apply(t, [x, y, z]))));

// A box as twelve triangles with face normals, outward, clockwise from outside.
function boxTriangles(t) {
  const c = boxCorners(t);
  const faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  const verts = [];
  const normals = [];
  for (const f of faces) {
    const [a, b, cc, d] = f.map((i) => c[i]);
    let n = unit(cross(sub(b, a), sub(cc, a)));
    const mid = [(a[0] + cc[0]) / 2 - t.origin[0], (a[1] + cc[1]) / 2 - t.origin[1], (a[2] + cc[2]) / 2 - t.origin[2]];
    if (dot(n, mid) < 0) n = n.map((v) => -v);
    const q = [a, b, cc, a, cc, d];
    for (let k = 0; k < 6; k += 3) {
      const [p, r, s] = [q[k], q[k + 1], q[k + 2]];
      if (dot(cross(sub(r, p), sub(s, p)), n) > 0) verts.push(p, s, r);
      else verts.push(p, r, s);
      normals.push(n, n, n);
    }
  }
  return { verts, normals };
}
