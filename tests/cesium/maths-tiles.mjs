// Made-up tiles for the "maths" group of translated Cesium tests (PHP-241):
// a grid tile staged under a projection centred on it, with whatever parts a
// test gives (ground fans with extra points on a side, buildings with
// chosen normals, heights), written by the build's writer
// (pipeline/lib/tiles3d-write.mjs tileGlb). No real place. Translated from
// CesiumJS 1.148 and cesium-native v0.67.0, Apache License 2.0; sources,
// copyright and changes in tests/cesium/support.mjs.

import { readFileSync } from "node:fs";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { T_LEVELS, tileBounds } from "../../pipeline/lib/quad-grid.mjs";
import { tileGlb } from "../../pipeline/lib/tiles3d-write.mjs";

export const MATERIALS = JSON.parse(readFileSync(new URL("../../game/materials.json", import.meta.url), "utf8")).materials;

/** Tile (L, x, y)'s projection (centred on it) and rectangle (plan mm: exactMm its lines, rectMm rounded as the build rounds them). */
export function tileFrame(L, x, y) {
  const b = tileBounds(L, x, y);
  const projection = createProjection({ lon: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 });
  const exactMm = [projection.toPlan([b.west, 0])[0], projection.toPlan([0, b.south])[1], projection.toPlan([b.east, 0])[0], projection.toPlan([0, b.north])[1]].map((v) => v * 1000);
  return { projection, exactMm, rectMm: exactMm.map((v) => Math.round(v)) };
}

/** A plan point (east, north mm) at height h as the stage's [x, y, z] (metres: x east, y up, z south). */
export const P = (eMm, nMm, h) => [eMm / 1000, h, -nMm / 1000];

/**
 * A ground part over `ring` (plan mm points round the rectangle, in order,
 * counter-clockwise seen from above) fanned from the rectangle's middle, every
 * point at height h (a number, or a function of the ring index).
 */
export function groundFan(rectMm, ring, h = 0) {
  const [w, s, e, n] = rectMm;
  const mid = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const at = (k) => (typeof h === "function" ? h(k) : h);
  const part = { node: "ground", feature: 0, group: -1, positions: [], normals: [], indices: [] };
  const push = (p) => {
    part.positions.push(...p);
    part.normals.push(0, 1, 0);
    return part.positions.length / 3 - 1;
  };
  for (let k = 0; k < ring.length; k += 1) {
    const a = push(P(...mid, at(-1)));
    const b = push(P(...ring[k], at(k)));
    const c = push(P(...ring[(k + 1) % ring.length], at((k + 1) % ring.length)));
    part.indices.push(a, c, b); // Godot's clockwise front, seen from above
  }
  return part;
}

/** The rectangle's corners and side middles, counter-clockwise from the south-west corner (the flat tiles' ring). */
export function ringOf([w, s, e, n], extraEast = []) {
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const east = [[e, s], ...extraEast.map((nMm) => [e, nMm]).filter(([, v]) => v < my), [e, my], ...extraEast.map((nMm) => [e, nMm]).filter(([, v]) => v > my), [e, n]];
  return [[w, s], [mx, s], ...east, [mx, n], [w, n], [w, my]];
}

/**
 * A building part: one triangle per normal in `normals`, each a small
 * triangle in the rectangle's middle at height h (its own normal given, as
 * the build gives a wall's or roof's).
 */
export function buildingWithNormals(rectMm, normals, h = 5) {
  const [w, s, e, n] = rectMm;
  const [mx, my] = [Math.round((w + e) / 2), Math.round((s + n) / 2)];
  const part = { node: "buildings", feature: 0, group: -1, positions: [], normals: [], indices: [] };
  normals.forEach((nrm, k) => {
    const base = part.positions.length / 3;
    for (const p of [P(mx + 1000 * k, my, h), P(mx + 1000 * k + 500, my, h + 1), P(mx + 1000 * k, my + 500, h + 2)]) {
      part.positions.push(...p);
      part.normals.push(...nrm);
    }
    part.indices.push(base, base + 1, base + 2);
  });
  return part;
}

/** Tile (L, x, y)'s GLB, written by the writer from `parts` (a function of the tile's rectangle, plan mm). */
export function tileWith(L, x, y, parts) {
  const { projection, rectMm } = tileFrame(L, x, y);
  const T = T_LEVELS.indexOf(L);
  const stage = { level: T, palette: [["area:grass", "area_grass"]], parts: parts(rectMm), ...(T === 0 ? { collision: { convex: [] } } : {}) };
  return tileGlb(stage, { L, x, y, rectMm, projection, materials: MATERIALS });
}
