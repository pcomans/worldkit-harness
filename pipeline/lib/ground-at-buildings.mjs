// The survey beside a building (docs/GRADING.md, The survey beside a building).
// A survey from the air has no ground under a building: its bare-earth grid
// holds a guess there, often metres off, and the grid's own smoothing carries
// that guess out through the walls. Drawn as it is, the ground climbs up the
// wall or falls away from it. Here every pixel near a wall is held close to
// the ground a few metres out, where the survey saw it.
import { openBeneath } from "./building-parts.mjs";
import { belowGround, classify } from "./classify.mjs";
import { pointInMultiPolygon } from "./geometry.mjs";
import { doorsAndRoads, groundBehindDoors, doorsAtFoot } from "./ground-behind-doors.mjs";
import { BoxIndex, boxOf } from "./way-geometry.mjs";
import { reach } from "./reach.mjs";

export const AT_BUILDINGS = Object.freeze({
  // The survey is not trusted this near a wall, outside it,
  skirt_m: 3,
  // and is set as well this far inside, where the ground meets the wall.
  inside_m: 2,
  // Trusted ground is taken from this far round a pixel.
  from_m: 7,
  // What a pixel may keep of its own height over or under that ground: a
  // yard on a slope, a step at a door.
  keep_m: 0.4,
});
const BLOCK = 128;
// This near water the survey smears the shore into a slope, and is left as it is.
const SMEAR_M = 2.5;
// The slope ground usually has, and the steepest carried to a wall, as steep as earth stands.
const USUAL = 0.2, STEEPEST = 1;
// Ground this far off what that slope allows lies past a step.
const STEP_M = 0.3;

/** The buildings that hide the ground under them from a survey: drawn, and not open beneath. */
export const hidesGround = ({ area, tags }) => area != null && tags.building != null && tags.building !== "no" && !openBeneath(tags) && !belowGround(tags)?.underground;

/** Corrects a place's loaded survey (terrain-raster.mjs loadPlaceTerrain) in
 * place, for the build and every tool that compares it with the ground:
 * { hiding (the features), pixels, moved, most_m, doors, roads (doorsAndRoads()), raised (groundBehindDoors()) }. */
export function correctSurvey({ raster, projection, mapFeatures: mapped, water }) {
  const hiding = mapped.filter(hidesGround), footprints = hiding.map((f) => f.area);
  const done = raster.grids.map((grid) => groundAtBuildings({ raster: grid, toPlan: projection.toPlan, toLonLat: projection.toLonLat, footprints, water }));
  // After the buildings: their guess on a wall is no step.
  const atFoot = doorsAtFoot(mapped, (p) => raster.sampleLonLat(...projection.toLonLat(p)));
  const mapFeatures = atFoot.size ? mapped.map((f) => atFoot.get(f.source_key) ?? f) : mapped;
  const sum = (of) => done.reduce((total, d) => total + of(d), 0);
  const { doors, roads } = doorsAndRoads(mapFeatures), index = new BoxIndex();
  const wet = doors.length ? mapFeatures.filter((f) => f.area && classify(f)?.material === "area_water").map((f) => f.area) : [];
  if (doors.length) for (const area of [...footprints, ...wet]) index.add(boxOf(area.flat(2)), area);
  const built = (p) => index.near([p[0], p[1], p[0], p[1]]).some((area) => pointInMultiPolygon(p, area));
  const raised = raster.grids.flatMap((grid) => groundBehindDoors({ raster: grid, toPlan: projection.toPlan, toLonLat: projection.toLonLat, doors, roads, built }));
  return { hiding, pixels: sum((d) => d.pixels), moved: sum((d) => d.moved), most_m: Math.max(0, ...done.map((d) => d.most_m)), doors, roads, wet, raised, atFoot, mapFeatures };
}

/**
 * raster: one survey's grid (terrain-raster.mjs gridAt()); toPlan([lon,
 * lat]) and toLonLat([x, y]); footprints: the buildings that hide their
 * ground (multipolygons, plan metres); water: the level
 * water is drawn at, or null: ground below it is under water. Writes the corrected heights into the
 * raster and returns { pixels, moved, most_m }.
 */
export function groundAtBuildings({ raster, toPlan, toLonLat, footprints, water = null, settings = AT_BUILDINGS }) {
  const { skirt_m, inside_m, from_m, keep_m } = settings;
  const margin = reach(skirt_m + from_m, "the survey beside a building") + (water == null ? 0 : SMEAR_M);
  const pixelOf = (p) => { const [lon, lat] = toLonLat(p); return [(lon - raster.left) / raster.dx - 0.5, (raster.top - lat) / raster.dy - 0.5]; };
  const index = new BoxIndex(), blocks = new Set();
  for (const polygon of footprints.flat()) {
    const ring = polygon[0], xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    const box = [Math.min(...xs) - margin, Math.min(...ys) - margin, Math.max(...xs) + margin, Math.max(...ys) + margin];
    index.add(box, polygon);
    const [c0, r1] = pixelOf([box[0], box[1]]), [c1, r0] = pixelOf([box[2], box[3]]);
    const last = (size) => Math.floor((size - 1) / BLOCK);
    for (let r = Math.max(0, Math.floor(r0 / BLOCK)); r <= Math.min(last(raster.height), Math.floor(r1 / BLOCK)); r += 1) for (let c = Math.max(0, Math.floor(c0 / BLOCK)); c <= Math.min(last(raster.width), Math.floor(c1 / BLOCK)); c += 1) blocks.add(`${c},${r}`);
  }
  const writes = [];
  for (const id of [...blocks].sort()) {
    const [bc, br] = id.split(",").map(Number);
    correctBlock(bc, br);
  }
  let most_m = 0, moved = 0;
  for (const [column, row, value, move] of writes) {
    raster.correct(column, row, value);
    if (Math.abs(move) > 0.1) moved += 1;
    most_m = Math.max(most_m, Math.abs(move));
  }
  return { pixels: writes.length, moved, most_m };

  function correctBlock(bc, br) {
    // Metres a pixel, here.
    const [x0, y0] = toPlan([raster.left + (bc * BLOCK + 0.5) * raster.dx, raster.top - (br * BLOCK + 0.5) * raster.dy]);
    const [x1, y1] = toPlan([raster.left + (bc * BLOCK + 1.5) * raster.dx, raster.top - (br * BLOCK + 1.5) * raster.dy]);
    const [mx, my] = [x1 - x0, y0 - y1];
    const pad = Math.ceil(margin / Math.min(mx, my)) + 1, size = BLOCK + 2 * pad;
    const at = (c, r) => [x0 + (c - pad) * mx, y0 - (r - pad) * my];
    const [w, n] = at(0, 0), [e, s] = at(size - 1, size - 1);
    const near = index.near([w, s, e, n]);
    if (!near.length) return;
    // Signed distance to the nearest wall, inside a building negative.
    const wall = new Float32Array(size * size).fill(Infinity), inside = new Uint8Array(size * size);
    // Two outlines over each other are both inside.
    for (const polygon of near) {
      const own = new Uint8Array(size * size);
      for (const ring of polygon) {
        for (let r = 0; r < size; r += 1) {
          const y = at(0, r)[1], cuts = [];
          for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) if ((ring[k][1] > y) !== (ring[j][1] > y)) cuts.push((ring[j][0] - ring[k][0]) * (y - ring[k][1]) / (ring[j][1] - ring[k][1]) + ring[k][0]);
          cuts.sort((a, b) => a - b);
          for (let k = 0; k + 1 < cuts.length; k += 2) for (let c = Math.max(0, Math.ceil((cuts[k] - w) / mx)); c < size && w + c * mx < cuts[k + 1]; c += 1) own[r * size + c] ^= 1;
        }
        const span = Math.max(from_m, skirt_m, inside_m) + 1;
        for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
          const [a, b] = [ring[j], ring[k]], d = [b[0] - a[0], b[1] - a[1]], l2 = d[0] ** 2 + d[1] ** 2 || 1;
          const cs = [a[0], b[0]].map((x) => (x - w) / mx), rs = [a[1], b[1]].map((y) => (n - y) / my);
          for (let r = Math.max(0, Math.floor(Math.min(...rs) - span / my)); r <= Math.min(size - 1, Math.ceil(Math.max(...rs) + span / my)); r += 1) for (let c = Math.max(0, Math.floor(Math.min(...cs) - span / mx)); c <= Math.min(size - 1, Math.ceil(Math.max(...cs) + span / mx)); c += 1) {
            const [x, y] = at(c, r), t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / l2));
            const m = Math.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1]);
            if (m < wall[r * size + c]) wall[r * size + c] = m;
          }
        }
      }
      for (let k = 0; k < own.length; k += 1) inside[k] |= own[k];
    }
    const value = (c, r) => raster.value(bc * BLOCK + c - pad, br * BLOCK + r - pad);
    // The trusted ground, each pixel as far as it lies from a wall (between two
    // close walls the middle is all there is).
    const [h, trust] = [new Float64Array(size * size), new Float64Array(size * size)];
    const shore = new Uint8Array(size * size), [sr, sc] = [Math.floor(SMEAR_M / my), Math.floor(SMEAR_M / mx)];
    if (water != null) for (let r = 0; r < size; r += 1) for (let c = 0; c < size; c += 1) {
      const own = value(c, r);
      if (inside[r * size + c] || own == null || own > water) continue;
      for (let q = Math.max(0, r - sr); q <= Math.min(size - 1, r + sr); q += 1) for (let p = Math.max(0, c - sc); p <= Math.min(size - 1, c + sc); p += 1)
        if (Math.hypot((p - c) * mx, (q - r) * my) <= SMEAR_M) shore[q * size + p] = 1;
    }
    for (let r = 0; r < size; r += 1) for (let c = 0; c < size; c += 1) {
      const k = r * size + c, own = value(c, r);
      h[k] = own ?? NaN;
      trust[k] = inside[k] || own == null || shore[k] ? 0 : Math.min(1, wall[k] / skirt_m) ** 8;
    }
    const around = [];
    const fine = mx < 0.75;
    for (let q = -Math.ceil(from_m / my); q <= from_m / my; q += 1) for (let p = -Math.ceil(from_m / mx); p <= from_m / mx; p += 1) {
      const [x, y] = [p * mx, -q * my], d = Math.hypot(x, y);
      if (d < from_m) around.push([p, q, x, y, (1 - d / from_m) ** 2]);
    }
    for (let r = pad; r < pad + BLOCK; r += 1) for (let c = pad; c < pad + BLOCK; c += 1) {
      const k = r * size + c, own = h[k];
      if ((inside[k] ? wall[k] > inside_m : wall[k] >= skirt_m) || !Number.isFinite(own) || (!inside[k] && shore[k])) continue;
      // The plane through it, by least squares, read here: a hillside keeps its slope.
      // What a step parts from the best of it (a quay's edge, a retaining wall) is other ground.
      let best = null;
      for (const spot of around) {
        const g = spot[4] * trust[k + spot[1] * size + spot[0]];
        if (g > (best?.g ?? 0)) best = { g, x: spot[2], y: spot[3], h: h[k + spot[1] * size + spot[0]] };
      }
      if (!best) continue;
      let [w0, wx, wy, wxx, wxy, wyy, wh, wxh, wyh, whh] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const [p, q, x, y, near] of around) {
        // Of a fine survey one pixel of four is enough, the same ones whatever is asked.
        if (fine && ((c + p + bc * BLOCK - pad) | (r + q + br * BLOCK - pad)) & 1) continue;
        const m = k + q * size + p, g = near * trust[m];
        if (!g || Math.abs(h[m] - best.h) > STEP_M + STEEPEST * Math.hypot(x - best.x, y - best.y)) continue;
        w0 += g; wx += g * x; wy += g * y; wxx += g * x * x; wxy += g * x * y; wyy += g * y * y;
        wh += g * h[m]; wxh += g * x * h[m]; wyh += g * y * h[m]; whh += g * h[m] * h[m];
      }
      if (w0 < 1e-9) continue;
      const [ax, ay, ah] = [wx / w0, wy / w0, wh / w0];
      const [sxh, syh] = [wxh / w0 - ax * ah, wyh / w0 - ay * ah];
      const slopeWith = (level) => {
        const [sxx, sxy, syy] = [wxx / w0 - ax * ax + level, wxy / w0 - ax * ay, wyy / w0 - ay * ay + level], det = sxx * syy - sxy * sxy;
        return [(sxh * syy - syh * sxy) / det, (syh * sxx - sxh * sxy) / det];
      };
      // The slope counts as far as a plane fits the ground read: a hillside keeps its own, and a thin
      // strip with a guess bled into it is held to level.
      const [fx, fy] = slopeWith(1e-3), off = Math.max(0, whh / w0 - ah * ah - fx * sxh - fy * syh);
      const [gx, gy] = slopeWith(1e-3 + off / USUAL ** 2);
      const ground = ah - (ax * gx + ay * gy) * Math.min(1, STEEPEST / Math.hypot(gx, gy) || 1);
      const kept = Math.max(ground - keep_m, Math.min(ground + keep_m, own));
      if (Math.abs(kept - own) > 0.005) writes.push([bc * BLOCK + c - pad, br * BLOCK + r - pad, kept, kept - own]);
    }
  }
}

/** The lowest height a survey reads along an outline, every half metre. */
export function lowestAlong(area, raster, projection) {
  let low = Infinity;
  for (const ring of area.flat()) for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
    const [a, b] = [ring[j], ring[k]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5);
    for (let m = 0; m < n; m += 1) low = Math.min(low, raster.sampleLonLat(...projection.toLonLat([a[0] + ((b[0] - a[0]) * m) / n, a[1] + ((b[1] - a[1]) * m) / n])) ?? Infinity);
  }
  return low;
}
