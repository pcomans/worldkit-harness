import { pierUnder } from "../lib/pier-decks.mjs";
// The roof-height derive step (docs/HEIGHTS.md): reads a survey's point
// cloud from files on disk once, measures each building's roof on 1 m
// cells inside its outline, and returns the heights files the world tree
// keeps (one per square holding buildings, each building filed in the
// smallest square holding its outline, as a lifted building is). No
// network: the files must be on disk. pipeline/derive-heights.mjs is its
// command.

import { basename } from "node:path";

import { area, canonicalMultiPolygon, centroid, pointInMultiPolygon } from "./geometry.mjs";
import { shrunkBy } from "./booleans.mjs";
import { buildingOnLand } from "./building-rules.mjs";
import { groundProfile } from "./buildings.mjs";
import { classify } from "./classify.mjs";
import { readOsmFeatures } from "./osm.mjs";
import { datumOfWkt } from "./datum.mjs";
import { eptNodeBounds, planTransform, readEpt, readEptBinary, readLas } from "./point-cloud.mjs";
import {
  CELL_M, GROUND_CLASSES, HEIGHTS_FORMAT, HEIGHTS_VERSION, METHOD_VERSION, MIDDLE_HIGH, MIDDLE_LOW, NOISE_CLASSES, ROOF_ABOVE_GROUND_M, ROOF_CLASSES, SHRINK_FALLBACK_M, SHRINK_KEEP_SHARE, SHRINK_M, STEP_SHARE, TOP_PERCENTILE,
  measurementFlags, outlineDigest, validateHeights,
} from "./roof-heights.mjs";
import { AXIS_MAX_DEG, FLAT_MAD_M, GAIN_MAX, HIP_OVER_GABLE, MAD_MAX_M, MIN_ACROSS_LINE_M2, MIN_RISE_M, MIN_ROOF_CELLS, PITCH_MAX_DEG, PITCH_MIN_DEG, ROOF_METHOD_VERSION, ROOF_SHAPES_FORMAT, ROOF_SHAPES_VERSION, SKILLION_MIN_DEG, SKILLION_OVER_GABLE, measureRoofShape, validateRoofShapes } from "./roof-shapes.mjs";
import { findStructures } from "./structures.mjs";
import { sliceDraws } from "./slice-draws.mjs";
import { invariant, round3 } from "./util.mjs";
import { squareOfPoints } from "./world-tree.mjs";

// The survey's ground returns against the place's terrain: one in
// GROUND_SAMPLE of them read; their median difference past DATUM_LIMIT_M
// means the survey's heights are not on the terrain's datum (or not of its
// ground), and the step stops.
// It is checked for each source on its own too (each tile, the EPT as a
// whole), so a source on another datum is not hidden among good ones: its
// median within SOURCE_DATUM_LIMIT_M (wider than the whole's: on the first
// test place a tile of steep slopes read a median of −0.23 m, the slopes
// against the terrain's 1 m grid, every other source within 0.02 m; a
// datum mistake is metres); a source whose ground returns spread more than
// DATUM_SPREAD_M (its 95th less its 5th percentile off the terrain; 1.18 m
// at most there) holds ground on more than one datum, or not the
// terrain's, and stops it too. A source with too few ground returns on
// the place for a sample of DATUM_MIN_SAMPLES is checked on every one of
// them instead; one with fewer than DATUM_MIN_SAMPLES in all cannot be
// checked: said, and every building measured with any of its points is not
// trusted (its heights could be on another datum), the heights file naming
// the source for each.
export const GROUND_SAMPLE = 50;
export const DATUM_LIMIT_M = 0.25;
export const SOURCE_DATUM_LIMIT_M = 0.5;
export const DATUM_SPREAD_M = 1.5;
export const DATUM_MIN_SAMPLES = 20;

/**
 * The place's buildings as the build draws them (build-slice.mjs): every
 * feature the slice draws as a building that is the place's (rule 0,
 * building-rules.mjs buildingOnLand, on `land`: piers.mjs placeLand), its
 * footprint canonical and to the millimetre. [{ key, tags, footprint }],
 * by key.
 */
export function placeBuildings(place, projection, land) {
  const features = [...readOsmFeatures(place.osm, projection, place.road_surveys)];
  const structures = findStructures(features);
  const out = [];
  for (const feature of features) {
    if (sliceDraws(feature, classify(feature), structures) !== "building") continue;
    const footprint = canonicalMultiPolygon(feature.area, { label: feature.source_key, round: true, validate: true });
    if (buildingOnLand(footprint, land)) out.push({ key: feature.source_key, tags: feature.tags, area: feature.area, footprint });
  }
  return out;
}

// A percentile of sorted values, linear between ranks (as numpy's default).
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const at = ((sorted.length - 1) * p) / 100;
  const lo = Math.floor(at);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

// The 1 m cells (i, j: plan east and north, floor) whose middle lies inside
// a multipolygon.
function cellsInside(shape) {
  const cells = [];
  const pts = shape.flat(2);
  const [x0, x1] = [Math.floor(Math.min(...pts.map((p) => p[0])) / CELL_M), Math.floor(Math.max(...pts.map((p) => p[0])) / CELL_M)];
  const [y0, y1] = [Math.floor(Math.min(...pts.map((p) => p[1])) / CELL_M), Math.floor(Math.max(...pts.map((p) => p[1])) / CELL_M)];
  for (let j = y0; j <= y1; j += 1) for (let i = x0; i <= x1; i += 1) if (pointInMultiPolygon([(i + 0.5) * CELL_M, (j + 0.5) * CELL_M], shape)) cells.push([i, j]);
  return cells;
}

/**
 * Where each building is read: its outline shrunk SHRINK_M inward (or
 * SHRINK_FALLBACK_M, or not at all, where that leaves too little), the 1 m
 * cells whose middle lies inside, and the lowest ground of its outline
 * (groundProfile, as the build places its box). [{ key, tags, footprint,
 * outline_m2, shrink_m, cells, ground_m, digest }].
 */
export function readingAreas(buildings, surface, projection, decks = []) {
  const offTerrain = [];
  const areas = buildings.map((b) => {
    const whole = area(b.footprint);
    let shrink = SHRINK_M;
    let shape = shrunkBy(b.footprint, SHRINK_M);
    if (area(shape) < SHRINK_KEEP_SHARE * whole) [shrink, shape] = [SHRINK_FALLBACK_M, shrunkBy(b.footprint, SHRINK_FALLBACK_M)];
    if (shape.length === 0 || area(shape) === 0) [shrink, shape] = [0, b.footprint];
    let cells = cellsInside(shape);
    // An outline too small for any cell's middle: the cell under its centroid.
    if (cells.length === 0) cells = [centroid(b.footprint).map((v) => Math.floor(v / CELL_M))];
    let ground;
    try {
      ground = pierUnder(b.footprint, decks)?.top ?? groundProfile(b.footprint, surface).base_elevation_m;
    } catch (error) {
      if (!error.noTerrain) throw error;
      offTerrain.push(offTerrainText(b, error.noTerrain, surface.extent));
      return null;
    }
    return { ...b, outline_m2: round3(whole), shrink_m: shrink, cells, ground_m: ground, digest: outlineDigest(b.footprint, projection) };
  });
  if (offTerrain.length) {
    const shown = offTerrain.slice(0, OFF_TERRAIN_SHOWN);
    throw Object.assign(new Error(
      `the terrain raster does not hold the ground of ${offTerrain.length} building${offTerrain.length === 1 ? "" : "s"} the place draws (its whole outline is read, as the build places its box): ` +
        `${shown.join("; ")}${offTerrain.length > shown.length ? `; and ${offTerrain.length - shown.length} more` : ""}. ` +
        "The place's terrain must hold every building it draws, whole (docs/FETCH.md, Terrain, Area: fetch it again)",
    ), { offTerrain });
  }
  return areas;
}

// The buildings named in full when the terrain misses some.
const OFF_TERRAIN_SHOWN = 20;

// A building whose outline reads terrain the raster lacks: its key, the
// first spot missing, its outline's extent and how far it reaches past
// each edge of the raster's extent (plan [west, south, east, north], or
// null: not known), or that it lies inside it (no data there).
function offTerrainText(b, spot, extent) {
  const points = b.footprint.flat(2);
  const [x0, y0, x1, y1] = [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
  const at = `no terrain at east ${round3(spot.east)}, north ${round3(spot.north)} (lon ${spot.lon.toFixed(7)}, lat ${spot.lat.toFixed(7)})`;
  const outline = `its outline spans east ${round3(x0)} to ${round3(x1)}, north ${round3(y0)} to ${round3(y1)}`;
  if (!extent) return `${b.key}: ${at}; ${outline}`;
  const past = [["west", extent[0] - x0], ["south", extent[1] - y0], ["east", x1 - extent[2]], ["north", y1 - extent[3]]].filter(([, m]) => m > 0);
  const where = past.length
    ? `reaching ${past.map(([edge, m]) => `${round3(m)} m past its ${edge} edge`).join(" and ")}`
    : "inside its extent (the raster has no data there, or none a pixel inside its edge)";
  return `${b.key}: ${at}; ${outline}, ${where} (the raster: east ${round3(extent[0])} to ${round3(extent[2])}, north ${round3(extent[1])} to ${round3(extent[3])})`;
}

/**
 * The accumulator: every point read is put to the cells of the buildings
 * it lies in. add(east, north, z, cls) after the noise and withheld points
 * are left out. measure() → one measurement per building.
 */
export function createAccumulator(areas, sourceCount = 1) {
  let [i0, j0, i1, j1] = [Infinity, Infinity, -Infinity, -Infinity];
  let slots = 0;
  for (const a of areas) for (const [i, j] of a.cells) {
    [i0, j0, i1, j1] = [Math.min(i0, i), Math.min(j0, j), Math.max(i1, i), Math.max(j1, j)];
    slots += 1;
  }
  const nx = areas.length ? i1 - i0 + 1 : 0;
  const ny = areas.length ? j1 - j0 + 1 : 0;
  const head = new Int32Array(nx * ny).fill(-1);
  const next = new Int32Array(slots);
  const owner = new Int32Array(slots);
  const low = new Float64Array(slots).fill(Infinity);
  const high = new Float64Array(slots).fill(-Infinity);
  const roof = new Uint32Array(slots);
  const all = new Uint32Array(slots);
  const groundCount = new Uint32Array(slots);
  const threshold = areas.map((a) => a.ground_m + ROOF_ABOVE_GROUND_M);
  // Which sources put any point in each building's cells.
  const seen = new Uint8Array(areas.length * sourceCount);
  let s = 0;
  areas.forEach((a, b) => {
    for (const [i, j] of a.cells) {
      const k = (j - j0) * nx + (i - i0);
      owner[s] = b;
      next[s] = head[k];
      head[k] = s;
      s += 1;
    }
  });
  const isRoof = new Uint8Array(256);
  for (const c of ROOF_CLASSES) isRoof[c] = 1;
  const isGround = new Uint8Array(256);
  for (const c of GROUND_CLASSES) isGround[c] = 1;
  return {
    add(east, north, z, cls, source = 0) {
      const i = Math.floor(east / CELL_M) - i0;
      const j = Math.floor(north / CELL_M) - j0;
      if (i < 0 || j < 0 || i >= nx || j >= ny) return;
      for (let t = head[j * nx + i]; t >= 0; t = next[t]) {
        all[t] += 1;
        seen[owner[t] * sourceCount + source] = 1;
        if (isGround[cls]) groundCount[t] += 1;
        else if (isRoof[cls] && z > threshold[owner[t]]) {
          roof[t] += 1;
          if (z < low[t]) low[t] = z;
          if (z > high[t]) high[t] = z;
        }
      }
    },
    // Each building's roof cells (roof-shapes.mjs measureRoofShape): [{ e,
    // n (plan, the cell's middle), z (its highest roof return over the
    // building's lowest outline ground) }], a list per building.
    roofCells() {
      const out = areas.map(() => []);
      let t = 0;
      areas.forEach((a, b) => {
        for (const [i, j] of a.cells) {
          if (roof[t] > 0) out[b].push({ e: (i + 0.5) * CELL_M, n: (j + 0.5) * CELL_M, z: high[t] - a.ground_m });
          t += 1;
        }
      });
      return out;
    },
    // unchecked: [{ index, name }] of sources whose ground could not be
    // checked: each building names those that put a point in it.
    measure({ unchecked = [] } = {}) {
      const per = areas.map(() => ({ lows: [], highs: [], roof: 0, all: 0, ground: 0, cells: 0 }));
      for (let t = 0; t < slots; t += 1) {
        const m = per[owner[t]];
        m.cells += 1;
        m.all += all[t];
        m.ground += groundCount[t];
        m.roof += roof[t];
        if (roof[t] > 0) {
          m.lows.push(low[t]);
          m.highs.push(high[t]);
        }
      }
      return areas.map((a, b) => {
        const m = per[b];
        const lows = m.lows.map((z) => z - a.ground_m).sort((x, y) => x - y);
        const highs = m.highs.map((z) => z - a.ground_m).sort((x, y) => x - y);
        const measured = lows.length > 0;
        const roof_m = measured ? round3(percentile(lows, 50)) : null;
        const out = {
          source_key: a.key, outline_digest: a.digest, outline_m2: a.outline_m2, shrink_m: a.shrink_m, cells: m.cells, ground_m: round3(a.ground_m),
          unchecked_sources: unchecked.filter((u) => seen[b * sourceCount + u.index]).map((u) => u.name),
          points: m.all, roof_points: m.roof, ground_share: m.all ? round3(m.ground / m.all) : 0, roof_cells: lows.length,
          roof_m,
          roof_high_m: measured ? round3(percentile(highs, 50)) : null,
          middle_spread_m: measured ? round3(percentile(lows, MIDDLE_HIGH) - percentile(lows, MIDDLE_LOW)) : null,
          top_m: measured ? round3(percentile(lows, TOP_PERCENTILE)) : null,
          spread_m: measured ? round3(percentile(lows, 100 - STEP_SHARE) - percentile(lows, STEP_SHARE)) : null,
          low_level_m: measured ? round3(percentile(lows, STEP_SHARE)) : null,
        };
        return { ...out, flags: measurementFlags(out) };
      });
    },
  };
}

// A GPS time as the UTC day it falls on: adjusted standard GPS time (LAS
// global encoding bit 0) is GPS seconds less 1e9 from 1980-01-06; GPS runs
// ahead of UTC by its leap seconds (18 since 2017), which moves no day by
// more than 18 s.
const GPS_EPOCH_MS = Date.UTC(1980, 0, 6);
export const gpsDay = (t) => new Date(GPS_EPOCH_MS + (t + 1e9 - 18) * 1000).toISOString().slice(0, 10);

/** The names of a survey's sources (point-cloud.mjs findSources), as the checks name them. */
export const sourceNamesOf = (sources) => [...sources.tiles.map((p) => basename(p)), ...(sources.ept ? ["EPT"] : [])];

/**
 * Reads a survey's point cloud once (shared by the roof heights and the
 * decks, docs/HEIGHTS.md and docs/DECKS.md): every point not withheld and
 * not noise goes to add(east, north, z, cls, source index) in the place's
 * plan; an EPT's points inside a tile already read are not read again.
 * Then the checks: the survey's ground against the place's terrain, whole
 * and per source (DATUM_LIMIT_M, SOURCE_DATUM_LIMIT_M, DATUM_SPREAD_M; a
 * source too thin to check is named, unchecked), and the flight's day
 * among its points' days. Throws where a check fails. Returns { checks,
 * sourceNames }.
 */
// eptDatum: the EPT's datum as its fetch recorded it (point-cloud.mjs
// eptDatumOf), given whenever the sources hold an EPT; a LAS file's is its
// WKT's (datum.mjs datumOfWkt), horizontal and vertical, both stated.
export async function readSurvey({ projection, surface, clip, sources, survey, crs = null, eptDatum = null, log = () => {}, add }) {
  const sourceNames = sourceNamesOf(sources);
  invariant(!sources.ept || eptDatum, `${sources.ept?.path}: no datum given for the EPT: its fetch's record (sources.json point_cloud.datum, point-cloud.mjs eptDatumOf) states it`);
  const isNoise = new Uint8Array(256);
  for (const c of NOISE_CLASSES) isNoise[c] = 1;
  const checks = { tiles: sources.tiles.length, ept_nodes: sources.ept?.nodes.length ?? 0, points_read: 0, points_withheld_or_noise: 0, ept_points_in_tiles: 0, lattice_error_mm: 0, gps: { first: null, last: null, undated_sources: 0 } };
  // Each source's ground against the terrain: one in GROUND_SAMPLE of its
  // ground returns on the place (sampled), and every one of the first
  // DATUM_MIN_SAMPLES × GROUND_SAMPLE (every: all of a thin source's).
  const EVERY_CAP = DATUM_MIN_SAMPLES * GROUND_SAMPLE;
  const sourceGround = sourceNames.map(() => ({ seen: 0, sampled: [], every: [] }));
  // dated: whether the source's GPS times are adjusted standard GPS time
  // (a day can be read off them); the others' are not read for the day.
  const visitor = (toPlan, { skip = null, dated = true, source }) => {
    const out = [0, 0];
    const index = sourceNames.indexOf(source);
    const mine = sourceGround[index];
    return (p) => {
      checks.points_read += 1;
      if (p.withheld || isNoise[p.cls]) {
        checks.points_withheld_or_noise += 1;
        return;
      }
      toPlan(p.x, p.y, out);
      if (skip && skip(out[0], out[1])) {
        checks.ept_points_in_tiles += 1;
        return;
      }
      add(out[0], out[1], p.z, p.cls, index);
      if (dated && p.gps != null) {
        if (checks.gps.first == null || p.gps < checks.gps.first) checks.gps.first = p.gps;
        if (checks.gps.last == null || p.gps > checks.gps.last) checks.gps.last = p.gps;
      }
      if (p.cls === 2) {
        mine.seen += 1;
        const sampled = mine.seen % GROUND_SAMPLE === 0;
        const every = mine.every.length < EVERY_CAP;
        if ((sampled || every) && pointInMultiPolygon(out, clip)) {
          const h = surface.elevationAt(out[0], out[1]);
          if (Number.isFinite(h)) {
            if (sampled) mine.sampled.push(p.z - h);
            if (every) mine.every.push(p.z - h);
          }
        }
      }
    };
  };
  // The tiles: each read whole; its data extent, in the plan, kept so an
  // EPT's points inside it are not read twice.
  const tileQuads = [];
  for (const path of sources.tiles) {
    const started = performance.now();
    let t;
    const h = await readLas(path, (header) => {
      const wkt = crs ?? header.wkt;
      invariant(wkt, `${path}: no WKT coordinate system in the file${header.geoKeys ? " (only GeoTIFF keys, which the harness does not resolve)" : ""}: give it with --crs=<file of WKT>`);
      if (!header.adjustedGps) checks.gps.undated_sources += 1;
      const datum = datumOfWkt(wkt, path);
      t = planTransform(wkt, datum.horizontal, projection, { min: [header.min[0] - 1, header.min[1] - 1], max: [header.max[0] + 1, header.max[1] + 1] }, path);
      checks.lattice_error_mm = Math.max(checks.lattice_error_mm, Math.round(t.error_m * 1e5) / 100);
      return visitor(t.toPlan, { dated: header.adjustedGps, source: basename(path) });
    });
    // Its extent grown by a centimetre, so an EPT copy of a point on the
    // tile's edge (its extent is its outermost points) is not read twice.
    const [x0, y0, x1, y1] = [h.min[0] - 0.01, h.min[1] - 0.01, h.max[0] + 0.01, h.max[1] + 0.01];
    tileQuads.push([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [...t.toPlan(x, y, [0, 0])]));
    log(`${path}: ${h.count} points (${round3((performance.now() - started) / 1000)} s)`);
  }
  if (sources.ept) {
    const started = performance.now();
    const ept = readEpt(sources.ept.path);
    const wkt = crs ?? ept.srs.wkt;
    const t = planTransform(wkt, eptDatum.horizontal, projection, { min: [ept.bounds[0] - 1, ept.bounds[1] - 1], max: [ept.bounds[3] + 1, ept.bounds[4] + 1] }, sources.ept.path);
    checks.lattice_error_mm = Math.max(checks.lattice_error_mm, Math.round(t.error_m * 1e5) / 100);
    const quadBoxes = tileQuads.map((q) => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))]);
    const inQuad = (x, y, q) => {
      let inside = false;
      for (let k = 0, m = q.length - 1; k < q.length; m = k, k += 1) if ((q[k][1] > y) !== (q[m][1] > y) && x < ((q[m][0] - q[k][0]) * (y - q[k][1])) / (q[m][1] - q[k][1]) + q[k][0]) inside = !inside;
      return inside;
    };
    const skip = tileQuads.length ? (x, y) => quadBoxes.some((b, k) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inQuad(x, y, tileQuads[k])) : null;
    // A LAZ node's header says whether its times are dated; a binary
    // node has none, so its times are not read for the day.
    const visitDated = visitor(t.toPlan, { skip, dated: true, source: "EPT" });
    const visitUndated = visitor(t.toPlan, { skip, dated: false, source: "EPT" });
    let n = 0;
    for (const node of sources.ept.nodes) {
      const box = eptNodeBounds(ept, node.key);
      invariant(box.min[0] >= ept.bounds[0] - 1e-6 && box.max[0] <= ept.bounds[3] + 1e-6, `${node.path}: a node outside its EPT's bounds`);
      if (ept.dataType === "laszip") {
        await readLas(node.path, (header) => {
          if (!header.adjustedGps) checks.gps.undated_sources += 1;
          return header.adjustedGps ? visitDated : visitUndated;
        });
      } else {
        readEptBinary(node.path, ept, visitUndated);
        checks.gps.undated_sources += 1;
      }
      n += 1;
      if (n % 500 === 0) log(`${sources.ept.path}: ${n} of ${sources.ept.nodes.length} nodes read (${round3((performance.now() - started) / 1000)} s)`);
    }
    log(`${sources.ept.path}: ${sources.ept.nodes.length} nodes (${round3((performance.now() - started) / 1000)} s); ${checks.ept_points_in_tiles} of its points lay in a tile already read, and were not read again`);
  }
  // The checks: the ground against the terrain (the same datum and the same
  // ground), the flight's day among the points' days.
  // A source read by its sample where that is large enough, else by every
  // ground return it has on the place; all together for the whole.
  const used = sourceGround.map((g) => (g.sampled.length >= DATUM_MIN_SAMPLES ? g.sampled : g.every));
  const groundDiffs = used.flat().sort((a, b) => a - b);
  checks.ground = { sampled: groundDiffs.length, median_m: round3(percentile(groundDiffs, 50) ?? Number.NaN), p05_m: round3(percentile(groundDiffs, 5) ?? Number.NaN), p95_m: round3(percentile(groundDiffs, 95) ?? Number.NaN) };
  invariant(groundDiffs.length > 0, "no ground return (class 2) of the point cloud lies on the place's terrain: is it the place's survey, in the coordinate system its files say?");
  invariant(Math.abs(checks.ground.median_m) <= DATUM_LIMIT_M, `the survey's ground lies ${checks.ground.median_m} m off the place's terrain (median of ${groundDiffs.length} ground returns; at most ${DATUM_LIMIT_M} m): its heights are not on the terrain's datum, or it is not the terrain's ground. The heights would be wrong by that much; nothing is written`);
  // Each source on its own: its median, and its spread.
  checks.ground.sources = sourceNames.map((source, k) => {
    const diffs = [...used[k]].sort((a, b) => a - b);
    const q = (p) => round3(percentile(diffs, p));
    const read = { source, sampled: diffs.length, ...(sourceGround[k].sampled.length < DATUM_MIN_SAMPLES ? { every_return: true } : {}) };
    return diffs.length < DATUM_MIN_SAMPLES ? { ...read, checked: false } : { ...read, checked: true, median_m: q(50), p05_m: q(5), p95_m: q(95) };
  });
  const bad = checks.ground.sources.filter((s) => s.checked && (Math.abs(s.median_m) > SOURCE_DATUM_LIMIT_M || s.p95_m - s.p05_m > DATUM_SPREAD_M));
  invariant(bad.length === 0, `the ground of ${bad.map((s) => `${s.source} lies ${s.median_m} m off the place's terrain (median of ${s.sampled}; 5th to 95th percentile ${s.p05_m} to ${s.p95_m} m)`).join("; ")}: each source's median at most ${SOURCE_DATUM_LIMIT_M} m off and its 5th to 95th percentile within ${DATUM_SPREAD_M} m. Its heights are not on the terrain's datum (or not one datum), or it is not the terrain's ground; nothing is written`);
  // The days read off the dated points (adjusted standard GPS time); a
  // file or node whose times are not dated is counted, not read.
  checks.point_days = checks.gps.first != null ? [gpsDay(checks.gps.first), gpsDay(checks.gps.last)] : null;
  checks.undated_sources = checks.gps.undated_sources;
  if (checks.point_days) invariant(survey.flown >= checks.point_days[0] && survey.flown <= checks.point_days[1], `the survey says it was flown on ${survey.flown}; its dated points were taken from ${checks.point_days[0]} to ${checks.point_days[1]} (GPS time)`);
  delete checks.gps;
  return { checks, sourceNames };
}

/**
 * Derives the heights of the place's buildings from the point-cloud sources
 * (point-cloud.mjs findSources). Returns { files: [heights file bodies, one
 * per square], checks (what was read and the checks made), measurements }.
 * Stops (throws) when the survey's ground is not the terrain's (DATUM_LIMIT_M)
 * or its flight day is not among its points' days.
 */
export async function deriveHeights({ place, projection, surface, clip, decks = [], sources, survey, crs = null, eptDatum = null, log = () => {} }) {
  const buildings = placeBuildings(place, projection, clip);
  const areas = readingAreas(buildings, surface, projection, decks);
  const acc = createAccumulator(areas, sourceNamesOf(sources).length);
  const { checks } = await readSurvey({ projection, surface, clip, sources, survey, crs, eptDatum, log, add: (east, north, z, cls, source) => acc.add(east, north, z, cls, source) });
  // A building with no return at all lies outside what the survey covers
  // (or its files): it gets no measurement, and is named.
  // Every building with a point of a source that could not be checked
  // names it (and is not trusted: roof-heights.mjs trustFailures).
  const all = acc.measure({ unchecked: checks.ground.sources.map((g, index) => ({ index, name: g.source, checked: g.checked })).filter((g) => !g.checked) });
  const measurements = all.filter((m) => m.points > 0);
  checks.not_covered = all.filter((m) => m.points === 0).map((m) => m.source_key);
  // Filed as a lifted building is: the smallest square holding its outline.
  const bySquare = new Map();
  const areaOf = new Map(areas.map((a) => [a.key, a]));
  measurements.forEach((m) => {
    const square = squareOfPoints(projection, areaOf.get(m.source_key).area.flatMap((polygon) => polygon[0]));
    if (!bySquare.has(square)) bySquare.set(square, []);
    bySquare.get(square).push(m);
  });
  const method = {
    version: METHOD_VERSION,
    text: `Each building's outline shrunk ${SHRINK_M} m inward (${SHRINK_FALLBACK_M} m where that leaves under ${SHRINK_KEEP_SHARE * 100} % of it; not at all where that leaves nothing), read on ${CELL_M} m cells whose middle lies inside. A roof return: classes ${ROOF_CLASSES.join(", ")}, more than ${ROOF_ABOVE_GROUND_M} m over the lowest ground of the outline (the place's terrain, as the build places its box). Each cell's lowest roof return; the roof (roof_m) the median of those over the lowest ground, its top (top_m) their ${TOP_PERCENTILE}th percentile, its spread (spread_m) their ${100 - STEP_SHARE}th less their ${STEP_SHARE}th percentile, its lowest level (low_level_m) their ${STEP_SHARE}th percentile, its middle (middle_spread_m) their ${MIDDLE_HIGH}th less their ${MIDDLE_LOW}th; beside it, the median of each cell's highest roof return over the lowest ground (roof_high_m). Roof cells (roof_cells): the cells with a roof return; coverage is their share of the cells. Ground share: classes ${GROUND_CLASSES.join(", ")} among all returns in the cells. Withheld returns and classes ${NOISE_CLASSES.join(", ")} (noise) are not read.`,
  };
  const files = [...bySquare.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([square, list]) => validateHeights({
    format: HEIGHTS_FORMAT, version: HEIGHTS_VERSION, place: place.id, square, survey, method, checks,
    buildings: list.sort((a, b) => (a.source_key < b.source_key ? -1 : 1)),
  }, `the heights of ${square || "the root"}`));
  return { files, checks, measurements };
}

/**
 * The roof-shape derive step (docs/HEIGHTS.md, Roof shapes): the survey
 * read as deriveHeights reads it (the same cells and checks), each
 * building's roof cells read for its shape (roof-shapes.mjs
 * measureRoofShape). Returns { files (roof-shapes bodies, one per square,
 * filed as the heights are), checks, readings }.
 */
export async function deriveRoofShapes({ place, projection, surface, clip, decks = [], sources, survey, crs = null, eptDatum = null, log = () => {} }) {
  const buildings = placeBuildings(place, projection, clip);
  const areas = readingAreas(buildings, surface, projection, decks);
  const acc = createAccumulator(areas, sourceNamesOf(sources).length);
  const { checks } = await readSurvey({ projection, surface, clip, sources, survey, crs, eptDatum, log, add: (east, north, z, cls, source) => acc.add(east, north, z, cls, source) });
  const all = acc.measure();
  const cells = acc.roofCells();
  const readings = [];
  const bySquare = new Map();
  areas.forEach((a, b) => {
    // A building with no return at all lies outside what the survey covers: no reading.
    if (all[b].points === 0) return;
    const shape = measureRoofShape(cells[b], a.footprint);
    const entry = { source_key: a.key, outline_digest: a.digest, cells: all[b].cells, ...shape };
    readings.push(entry);
    const square = squareOfPoints(projection, a.area.flatMap((polygon) => polygon[0]));
    if (!bySquare.has(square)) bySquare.set(square, []);
    bySquare.get(square).push(entry);
  });
  const method = {
    version: ROOF_METHOD_VERSION,
    text: `The cells the roof heights are read on (derive-heights.mjs); each roof cell's highest roof return over the lowest outline ground. Fitted: flat (the median), one plane, a gable and a hip along the outline's long axis (its minimum-area rectangle's long side, through its middle), and a gable free in direction (every 2 degrees), its ridge's direction recorded (ridge_vs_axis_deg) only where it is a sloped fit; a gable falling less than a nanometre a metre is rounding and is not fitted. Not read under ${MIN_ROOF_CELLS} roof cells (few_cells), or where the roof cells lie on or near one line (their squared distances from their best line, each counted to at most one cell's spacing squared so that a far cell has one cell's say, sum to under ${round3(MIN_ACROSS_LINE_M2)} m2: (${FLAT_MAD_M} m / tan ${SKILLION_MIN_DEG} degrees) squared, under which cells scattering as a flat roof's may could alone tilt the plane to a skillion), too few off it to fix the roof's fall across it (cells_on_one_line). The plane is fitted on the cells' places from their middle, so it does not depend on where the building stands. A sloped fit: a rise of at least ${MIN_RISE_M} m, a pitch of ${PITCH_MIN_DEG} to ${PITCH_MAX_DEG} degrees, its RMS at most ${GAIN_MAX} of the flat fit's and its median absolute residual at most ${MAD_MAX_M} m. A skillion: one plane of at least ${SKILLION_MIN_DEG} degrees fitting so, within ${SKILLION_OVER_GABLE} of the free gable's RMS. A hip: its fit sloped and under ${HIP_OVER_GABLE} of the long-axis gable's RMS. A free gable's ridge more than ${AXIS_MAX_DEG} degrees off the long axis: not read (off_axis). Flat: a median absolute deviation of at most ${FLAT_MAD_M} m. Else not read (no_single_shape).`,
  };
  const files = [...bySquare.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([square, list]) => validateRoofShapes({
    format: ROOF_SHAPES_FORMAT, version: ROOF_SHAPES_VERSION, place: place.id, square, survey, method,
    buildings: list.sort((a, b) => (a.source_key < b.source_key ? -1 : 1)),
  }, `the roof shapes of ${square || "the root"}`));
  return { files, checks, readings };
}
