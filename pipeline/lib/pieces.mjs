// Hand-made pieces (docs/PIECES.md): a place's own piece of world where the
// automatic ground cannot be right (a tunnel's portal, a retaining wall, a
// trench), written as a small declarative file kept in its own folder of
// the world tree (docs/WORLD.md).
//
// A piece has a footprint (one plan ring) inside which it owns the ground:
// the graded field (ground-field.mjs) takes the piece's ground there, at
// every level that reads the field, and does not grade or blend it; the
// ground outside blends into the piece's edge as it does into a road's. Its
// ground is ground patches, polygons with a height at each corner (or null:
// the build's own ground at that corner, the survey or a road's fit),
// blended between them (patchHeight); where no patch lies, the footprint keeps
// the survey. Its solids (walls, a portal's face with its opening, a dark
// stub) are prisms and faces turned into triangles here, shipped in the
// tile of the quarter that holds the footprint's centroid (levels 0 to 2)
// and collided by the game exactly as drawn (level 0). The map's barriers
// and buildings in its footprint are left out only where its `replaces`
// lists them (pieceReplacements); every unsolved spot its footprint
// touches (touchedItems) is acknowledged, by a piece decision (the piece
// resolves it) or in its `touches` (it does not; unsolved.mjs). It declares
// the largest move off the survey it makes (`max_move_m`).
//
// A piece file's points are [lon, lat] (version 2): every footprint,
// ground and solid point is a place on the Earth, read in whatever frame
// the build plans in (readPiece takes them to the place's world x (east)
// and z (south) with the place's projection; pieceToFile writes them
// back). Heights are absolute, the survey's datum; a face's outline is
// [along, height] and stays as it is. In this module a piece is that world
// x, z form, and plan [east, north] is north = −z.

import { readFileSync } from "node:fs";

import earcut from "earcut";

import { area, clipLine, lineLength, pointInRing, segmentsIntersect, signedRingArea } from "./geometry.mjs";
import { intersect } from "./booleans.mjs";
import { invariant } from "./util.mjs";

export const PIECE_FORMAT = "world-harness/piece";
export const PIECE_VERSION = 2;
// How steeply the piece's move off the survey may change across one field
// cell of its footprint's edge (docs/PIECES.md, The join): the move's
// difference across the cell edge, per metre of that edge's length. 0.3:
// 0.15 m across a side of a 0.5 m field's cell (0.21 m across its
// diagonal), the limit the join had as a length before it became a slope.
// The brush outside a footprint is the build's own and is not held
// towards it, so a piece meets the ground round it with null corners
// (which read the moves beside them) where its edge crosses a road's brush;
// the join flags a piece that does not. Measured against the
// survey's own step (the survey is the same on both sides), so a footprint
// edge on a real survey cliff keeps the cliff.
export const JOIN_SLOPE = 0.3;
// The steepest the piece's ground may make itself between neighbouring
// field vertices inside its footprint (docs/PIECES.md, Inside the
// footprint), where the survey is not as steep and no solid of the piece
// hides the step: 1 in 1 (45°), about the steepest loose ground stands and
// four times the brush's 1 in 4. Anything steeper is a wall, and a wall is
// one of the piece's solids, which hides the step it stands over (hides).
export const STEP_SLOPE = 1;
// How far the ground inside a footprint may move past the piece's declared
// max_move_m before the build fails: a centimetre (the field keeps heights
// in single precision, a millimetre or so at these heights).
export const MOVE_TOLERANCE_M = 0.01;
// The narrowest a shape may be (ringWidth): a footprint 1 m (narrower, it
// holds a field vertex or two across and owns no ground worth the name), a
// ground patch 0.1 m, a solid 0.2 m (thinner is a sheet, not a wall). Any
// two corners of a shape at least 5 cm apart.
export const MIN_WIDTH_M = Object.freeze({ footprint: 1, patch: 0.1, solid: 0.2 });
export const MIN_CORNER_M = 0.05;
// How far a solid may stand out of its footprint in plan (pieceSolidFaults
// allows this much area per metre of its outline: rounding, a solid laid
// along the footprint's edge).
const OUTSIDE_M = 0.02;
// A solid's heights against the piece's ground under it (ground-field.mjs):
// no lower than SOLID_BELOW_M under its lowest (a foundation deeper than
// 30 m is no grey box's), no higher than SOLID_ABOVE_M over its highest (a
// portal stands 15 m over its floor, a deck 10 m over a road), and not
// wholly under the ground (its top above the lowest ground under it:
// otherwise it is drawn nowhere a player sees).
export const SOLID_BELOW_M = 30;
export const SOLID_ABOVE_M = 50;

const FIELDS = ["format", "version", "id", "note", "footprint", "max_move_m", "replaces", "under", "touches", "ground", "solids", "model"];
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const isRing = (ring) => Array.isArray(ring) && ring.length >= 3 && ring.every(isPoint);
const isColour = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/iu.test(c);
const isHeights = (top, n) => Number.isFinite(top) || (Array.isArray(top) && top.length === n && top.every(Number.isFinite));
const isKeys = (list) => Array.isArray(list) && list.every((key) => typeof key === "string" && key !== "") && new Set(list).size === list.length;
const isText = (value) => typeof value === "string" && value.trim() !== "";
const PHOTO_DATE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/u;

/**
 * What is wrong with a part's evidence (docs/WORLD.md, Photo evidence), or
 * null: { "seen": { "source", "date" (YYYY-MM or YYYY-MM-DD), "shows" (what
 * the photo shows of this part), "inferred" and "settle" (together or
 * neither: what of its shape is inferred, not seen, and what a photo would
 * have to show to settle it) } }, or { "guess": "why, and from what it was
 * inferred", "settle": "what a photo would have to show" }. Text only.
 */
export function evidenceFault(evidence) {
  const shape = 'evidence is { "seen": { "source", "date", "shows", and "inferred" with "settle" where any of its shape is inferred } } or { "guess": "why, from what", "settle": "what a photo would have to show" }';
  if (evidence == null || typeof evidence !== "object" || Array.isArray(evidence)) return shape;
  const keys = Object.keys(evidence).sort().join();
  if (keys === "seen") {
    const seen = evidence.seen;
    if (seen == null || typeof seen !== "object" || Array.isArray(seen) || !Object.keys(seen).every((k) => ["source", "date", "shows", "inferred", "settle"].includes(k))) return shape;
    if (!isText(seen.source)) return "evidence.seen.source: the photo's source (Street View, Maps photos, satellite top view, a web page …)";
    if (!(typeof seen.date === "string" && PHOTO_DATE.test(seen.date))) return "evidence.seen.date: the photo's date, YYYY-MM or YYYY-MM-DD";
    if (!isText(seen.shows)) return "evidence.seen.shows: what the photo shows of this part";
    if (seen.inferred !== undefined && !isText(seen.inferred)) return "evidence.seen.inferred: text, what of the part is inferred rather than seen";
    if ((seen.inferred !== undefined) !== (seen.settle !== undefined)) return "evidence.seen: inferred and settle go together: a part whose shape is partly inferred says what a photo would have to show to settle it (it is listed in photos needed)";
    if (seen.settle !== undefined && !isText(seen.settle)) return "evidence.seen.settle: text, what a photo would have to show";
    return null;
  }
  if (keys === "guess,settle") return isText(evidence.guess) && isText(evidence.settle) ? null : "evidence.guess and evidence.settle: text (why and from what; what a photo would have to show)";
  return shape;
}

/**
 * A piece file (version 2, every point [lon, lat]) as the place's world x,
 * z: each point through `projection` (the place's: createProjection of its
 * origin), x east and z south. A version-1 file (plan x, z) is refused by
 * name, as is any point that is no [lon, lat]; no reader of the old form
 * is kept.
 */
export function readPiece(path, projection) {
  invariant(projection?.toPlan, `${path}: a piece file is read with the place's projection (its points are [lon, lat])`);
  return parsePiece(JSON.parse(readFileSync(path, "utf8")), projection, path);
}

export function parsePiece(file, projection, path) {
  invariant(file != null && typeof file === "object" && !Array.isArray(file), `${path}: a piece must be an object`);
  invariant(file.version !== 1, `${path}: version 1 of the piece file holds plan x, z, which this harness no longer reads; version ${PIECE_VERSION} holds every point as [lon, lat] (docs/PIECES.md): migrate the file`);
  invariant(file.format === PIECE_FORMAT && file.version === PIECE_VERSION, `${path}: format must be "${PIECE_FORMAT}", version ${PIECE_VERSION}`);
  const toWorld = (p) => {
    const [east, north] = projection.toPlan(p);
    return [east, -north];
  };
  const piece = mapPiecePoints(file, (p, field) => {
    invariant(isLonLat(p), `${path}: ${field} must be [lon, lat] points (degrees), not ${JSON.stringify(p)}`);
    return toWorld(p);
  });
  if (file.model != null) {
    const p = file.model.position;
    invariant(Array.isArray(p) && p.length === 3 && isLonLat(p.slice(0, 2)), `${path}: model.position needs [lon, lat, elevation]`);
    const [x, z] = toWorld(p);
    piece.model = { ...file.model, position: [x, p[2], z] };
  }
  validatePiece(piece, path);
  return piece;
}

/**
 * A piece in world x, z (as readPiece gives it and the build reads it) as
 * its file: every point [lon, lat] through `projection`, to 9 decimals
 * (0.11 mm), heights and a face's outline as they are.
 */
export function pieceToFile(piece, projection) {
  invariant(projection?.toLonLat, "pieceToFile: the place's projection (a piece file's points are [lon, lat])");
  const ll = ([x, z]) => projection.toLonLat([x, -z]).map((v) => Number(v.toFixed(9)));
  const file = mapPiecePoints(piece, ll);
  if (piece.model) {
    const [x, h, z] = piece.model.position;
    file.model = { ...piece.model, position: [...ll([x, z]), h] };
  }
  return file;
}

const isLonLat = (p) => isPoint(p) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

// A copy of a piece with each of its points (footprint, ground corners,
// prism rings, a face's from and to) through `f(point, field)`; a ground
// corner's height kept. Fields of the wrong shape are passed as they are,
// for validatePiece to name.
function mapPiecePoints(piece, f) {
  const ring = (r, field) => (Array.isArray(r) ? r.map((p) => f(p, field)) : r);
  const label = (list, k) => `${list}[${k}]${typeof (list === "ground" ? piece.ground : piece.solids)?.[k]?.name === "string" ? ` ("${(list === "ground" ? piece.ground : piece.solids)[k].name}")` : ""}`;
  const out = { ...piece };
  if (piece.footprint !== undefined) out.footprint = ring(piece.footprint, "footprint");
  if (Array.isArray(piece.ground)) out.ground = piece.ground.map((patch, k) => (patch != null && typeof patch === "object" && Array.isArray(patch.polygon)
    ? { ...patch, polygon: patch.polygon.map((p) => (Array.isArray(p) && p.length === 3 ? [...f([p[0], p[1]], `${label("ground", k)}.polygon`), p[2]] : f(p, `${label("ground", k)}.polygon`))) }
    : patch));
  if (Array.isArray(piece.solids)) out.solids = piece.solids.map((solid, k) => {
    if (solid == null || typeof solid !== "object") return solid;
    if (solid.prism != null && typeof solid.prism === "object") return { ...solid, prism: { ...solid.prism, ring: ring(solid.prism.ring, `${label("solids", k)}.prism.ring`) } };
    if (solid.face != null && typeof solid.face === "object") {
      const face = { ...solid.face };
      for (const end of ["from", "to"]) if (face[end] !== undefined) face[end] = f(face[end], `${label("solids", k)}.face.${end}`);
      return { ...solid, face };
    }
    return solid;
  });
  return out;
}

/**
 * What is wrong with a ring of [x, y] points as a simple polygon, or null:
 * two corners in a row closer than MIN_CORNER_M (a corner repeated), an
 * edge that turns straight back along the one before (a spike), two edges
 * that cross or touch other than at the corner they share, or (with
 * `width`) a corner nearer than that to an edge it is not on (ringWidth: a
 * sliver).
 */
export function ringFault(ring, width = 0) {
  const n = ring.length;
  for (let e = 0; e < n; e += 1) {
    const [a, b] = [ring[e], ring[(e + 1) % n]];
    if (!(Math.hypot(b[0] - a[0], b[1] - a[1]) >= MIN_CORNER_M)) return `its corners ${e} and ${(e + 1) % n} lie less than ${MIN_CORNER_M} m apart`;
  }
  for (let e = 0; e < n; e += 1) {
    const [a, b, c] = [ring[e], ring[(e + 1) % n], ring[(e + 2) % n]];
    const [u, v] = [[b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]];
    if (Math.abs(u[0] * v[1] - u[1] * v[0]) <= 1e-9 * Math.hypot(...u) * Math.hypot(...v) && u[0] * v[0] + u[1] * v[1] < 0) return `it turns straight back at its corner ${(e + 1) % n}`;
  }
  for (let e = 0; e < n; e += 1) {
    for (let f = e + 1; f < n; f += 1) {
      if (f === e + 1 || (e === 0 && f === n - 1)) continue;
      if (segmentsIntersect(ring[e], ring[(e + 1) % n], ring[f], ring[(f + 1) % n])) return `its edges ${e} and ${f} cross or touch`;
    }
  }
  const narrow = ringWidth(ring);
  if (!(narrow.width >= width)) return `it is ${Math.round(narrow.width * 1000) / 1000} m wide at its corner ${narrow.corner}, under ${width} m`;
  return null;
}

// The distance from p to segment ab.
function toSegment(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
}

/**
 * A simple ring's narrowest: { width, corner }, the least distance from a
 * corner to an edge it is not on (a sliver's width; a ring's thickness
 * where its sides run parallel).
 */
export function ringWidth(ring) {
  const n = ring.length;
  let best = { width: Infinity, corner: null };
  for (let k = 0; k < n; k += 1) {
    for (let e = 0; e < n; e += 1) {
      if (e === k || (e + 1) % n === k) continue;
      const d = toSegment(ring[k], ring[e], ring[(e + 1) % n]);
      if (d < best.width) best = { width: d, corner: k };
    }
  }
  return best;
}

// Whether any edge of ring a crosses or touches any edge of ring b.
function ringsMeet(a, b) {
  for (let e = 0; e < a.length; e += 1) for (let f = 0; f < b.length; f += 1) {
    if (segmentsIntersect(a[e], a[(e + 1) % a.length], b[f], b[(f + 1) % b.length])) return true;
  }
  return false;
}

/** Checks a piece file's fields (docs/PIECES.md); throws naming the piece and the field or shape. */
export function validatePiece(piece, label = "piece") {
  invariant(piece != null && typeof piece === "object" && !Array.isArray(piece), `${label}: a piece must be an object`);
  for (const key of Object.keys(piece)) invariant(FIELDS.includes(key), `${label}: unknown field "${key}"`);
  invariant(piece.format === PIECE_FORMAT && piece.version === PIECE_VERSION, `${label}: format must be "${PIECE_FORMAT}", version ${PIECE_VERSION}`);
  invariant(typeof piece.id === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(piece.id), `${label}: id must be lowercase letters, digits and hyphens`);
  const name = `${label} (the piece "${piece.id}")`;
  invariant(isRing(piece.footprint) && Math.abs(signedRingArea(piece.footprint)) > 0, `${name}: footprint must be one ring of at least three [x, z] points with an area`);
  const footprintFault = ringFault(piece.footprint, MIN_WIDTH_M.footprint);
  invariant(footprintFault == null, `${name}: its footprint is not a simple polygon: ${footprintFault}`);
  invariant(Number.isFinite(piece.max_move_m) && piece.max_move_m >= 0, `${name}: max_move_m must be a number of metres, at least 0: the largest move off the survey its ground makes anywhere in its footprint`);
  if (piece.model !== undefined) {
    const m = piece.model;
    invariant(m && Object.keys(m).every(k => ["name", "position", "heading_deg"].includes(k)) &&
      typeof m.name === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(m.name) &&
      Number.isFinite(m.heading_deg) && m.heading_deg >= 0 && m.heading_deg < 360 &&
      Array.isArray(m.position) && m.position.length === 3 && m.position.every(Number.isFinite) &&
      pointInRing([m.position[0], m.position[2]], piece.footprint),
    `${name}: model needs a name, position inside the footprint and heading_deg in [0, 360)`);
    invariant(piece.solids?.length, `${name}: a model needs collision solids`);
  }
  invariant(piece.replaces === undefined || isKeys(piece.replaces), `${name}: replaces must be a list of map keys, each once`);
  invariant(piece.under === undefined || isKeys(piece.under), `${name}: under must be a list of map keys, each once`);
  invariant(piece.touches === undefined || isKeys(piece.touches), `${name}: touches must be a list of unsolved spots' ids, each once`);
  invariant(Array.isArray(piece.ground ?? []), `${name}: ground must be a list`);
  (piece.ground ?? []).forEach((patch, k) => {
    const at = `${name}: ground[${k}]${patch?.name ? ` ("${patch.name}")` : ""}`;
    invariant(patch != null && typeof patch === "object" && Object.keys(patch).every((key) => ["name", "polygon", "evidence"].includes(key)), `${at} has only name, polygon and evidence`);
    invariant(patch.evidence === undefined || evidenceFault(patch.evidence) == null, `${at}: ${evidenceFault(patch.evidence)}`);
    invariant(Array.isArray(patch.polygon) && patch.polygon.length >= 3
      && patch.polygon.every((p) => Array.isArray(p) && p.length === 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && (p[2] === null || Number.isFinite(p[2]))),
    `${at}.polygon must be at least three [x, z, height or null] corners`);
    const plan = patch.polygon.map(([x, z]) => [x, z]);
    invariant(Math.abs(signedRingArea(plan)) > 0, `${at}.polygon has no area`);
    const fault = ringFault(plan, MIN_WIDTH_M.patch);
    invariant(fault == null, `${at}.polygon is not a simple polygon: ${fault}`);
    for (const [x, z] of patch.polygon) invariant(insideOrOn([x, z], piece.footprint), `${at}: the corner ${x}, ${z} lies outside the footprint`);
  });
  invariant(Array.isArray(piece.solids ?? []), `${name}: solids must be a list`);
  (piece.solids ?? []).forEach((solid, k) => {
    const at = `${name}: solids[${k}]${solid?.name ? ` ("${solid.name}")` : ""}`;
    invariant(solid != null && typeof solid === "object", `${at} must be an object`);
    for (const key of Object.keys(solid)) invariant(["name", "colour", "inner_colour", "prism", "face", "evidence"].includes(key), `${at} has unknown field "${key}"`);
    invariant(solid.evidence === undefined || evidenceFault(solid.evidence) == null, `${at}: ${evidenceFault(solid.evidence)}`);
    invariant(isColour(solid.colour), `${at}.colour must be "#rrggbb"`);
    invariant(solid.inner_colour === undefined || isColour(solid.inner_colour), `${at}.inner_colour must be "#rrggbb"`);
    invariant((solid.prism === undefined) !== (solid.face === undefined), `${at} needs a prism or a face, not both`);
    if (solid.prism) {
      const p = solid.prism;
      invariant(p != null && typeof p === "object" && Object.keys(p).sort().join() === "bottom,ring,top", `${at}.prism needs exactly ring, bottom and top`);
      invariant(isRing(p.ring) && Math.abs(signedRingArea(p.ring)) > 0, `${at}.prism.ring must be at least three [x, z] points with an area`);
      const fault = ringFault(p.ring, MIN_WIDTH_M.solid);
      invariant(fault == null, `${at}.prism.ring is not a simple polygon: ${fault}`);
      invariant(Number.isFinite(p.bottom), `${at}.prism.bottom must be a height`);
      invariant(isHeights(p.top, p.ring.length), `${at}.prism.top must be a height, or one per corner of the ring`);
      const tops = Array.isArray(p.top) ? p.top : [p.top];
      invariant(tops.every((t) => t > p.bottom), `${at}.prism: its top must lie above its bottom`);
    } else {
      const f = solid.face;
      invariant(f != null && typeof f === "object", `${at}.face must be an object`);
      for (const key of Object.keys(f)) invariant(["from", "to", "outline", "holes", "depth"].includes(key), `${at}.face has unknown field "${key}"`);
      invariant(isPoint(f.from) && isPoint(f.to) && Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1]) > 0, `${at}.face needs from and to, two different [x, z] points`);
      invariant(isRing(f.outline) && Math.abs(signedRingArea(f.outline)) > 0, `${at}.face.outline must be at least three [along, height] points with an area`);
      const fault = ringFault(f.outline, MIN_WIDTH_M.solid);
      invariant(fault == null, `${at}.face.outline is not a simple polygon: ${fault}`);
      invariant(f.holes === undefined || (Array.isArray(f.holes) && f.holes.every((h) => isRing(h) && Math.abs(signedRingArea(h)) > 0)), `${at}.face.holes must be rings of [along, height] points`);
      (f.holes ?? []).forEach((hole, h) => {
        const holeFault = ringFault(hole, MIN_WIDTH_M.patch);
        invariant(holeFault == null, `${at}.face.holes[${h}] is not a simple polygon: ${holeFault}`);
        for (const p of hole) invariant(pointInRing(p, f.outline), `${at}.face: the point ${p} of holes[${h}] lies outside the outline`);
        invariant(!ringsMeet(hole, f.outline), `${at}.face: holes[${h}] crosses or touches the outline (an opening that reaches the outline is a notch in it)`);
        for (let g = 0; g < h; g += 1) {
          const other = f.holes[g];
          invariant(!ringsMeet(hole, other) && !pointInRing(hole[0], other) && !pointInRing(other[0], hole), `${at}.face: holes[${g}] and holes[${h}] cross, touch or lie one inside the other`);
        }
      });
      invariant(Number.isFinite(f.depth) && f.depth >= MIN_WIDTH_M.solid, `${at}.face.depth must be at least ${MIN_WIDTH_M.solid} m`);
    }
    // In plan, inside the footprint.
    const plan = solidPlan(solid);
    const outside = area([[plan]]) - area(intersect([[plan]], [[piece.footprint]]));
    const perimeter = plan.reduce((sum, q, e) => sum + Math.hypot(plan[(e + 1) % plan.length][0] - q[0], plan[(e + 1) % plan.length][1] - q[1]), 0);
    invariant(!(outside > OUTSIDE_M * perimeter), `${at} stands ${Math.round(outside * 100) / 100} m² outside the footprint in plan: a piece's solids stand on its own ground`);
  });
}

/**
 * A solid's ground plan, world [x, z]: a prism's ring; a face's slab, from
 * the least to the greatest `along` of its outline, `depth` to the right of
 * from → to.
 */
export function solidPlan(solid) {
  if (solid.prism) return solid.prism.ring;
  const { from, to, outline, depth } = solid.face;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const d = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  const right = [-d[1], d[0]];
  const [u0, u1] = [Math.min(...outline.map((q) => q[0])), Math.max(...outline.map((q) => q[0]))];
  const at = (u, w) => [from[0] + u * d[0] + w * right[0], from[1] + u * d[1] + w * right[1]];
  return [at(u0, 0), at(u1, 0), at(u1, depth), at(u0, depth)];
}

/**
 * Throws, naming both, when two of the pieces' footprints overlap
 * (pieces: [{ id, footprint }] as in the piece files, world [x, z]). Each
 * piece owns the ground in its footprint, so no ground may be two pieces'.
 */
export function checkFootprints(pieces) {
  for (let a = 0; a < pieces.length; a += 1) {
    for (let b = a + 1; b < pieces.length; b += 1) {
      const [p, q] = [pieces[a], pieces[b]];
      const overlap = area(intersect([[p.footprint]], [[q.footprint]]));
      invariant(!(overlap > 1e-4), `the pieces "${p.id}" and "${q.id}": their footprints overlap (${Math.round(overlap * 100) / 100} m²); a field vertex can be only one piece's`);
    }
  }
}

function insideOrOn(p, ring) {
  if (pointInRing(p, ring)) return true;
  for (let e = 0; e < ring.length; e += 1) {
    const [a, b] = [ring[e], ring[(e + 1) % ring.length]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
    if (Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]) < 0.005) return true;
  }
  return false;
}

const plan = ([x, z]) => [x, -z];

/**
 * The piece in plan coordinates for the field (ground-field.mjs, `pieces`):
 * { id, max_move_m, footprint (a plan multipolygon, one ring), patches:
 * [{ name, corners [[east, north, height or null]] }], solids: [{ name,
 * plan (its ground plan, solidPlan's, a plan ring), extent(p) (the height
 * intervals [low, high] the solid fills over plan point p in its plan),
 * bottom and top (its lowest and highest) }] }.
 */
export function pieceGround(piece) {
  const footprint = [[piece.footprint.map(plan)]];
  const patches = (piece.ground ?? []).map((patch) => ({ name: patch.name ?? null, corners: patch.polygon.map(([x, z, h]) => [x, -z, h]) }));
  const solids = (piece.solids ?? []).map((solid, k) => {
    const heights = solid.prism ? [solid.prism.bottom, ...[solid.prism.top].flat()] : solid.face.outline.map((q) => q[1]);
    return { name: solid.name ?? `solids[${k}]`, plan: solidPlan(solid).map(plan), extent: extentOf(solid), bottom: Math.min(...heights), top: Math.max(...heights) };
  });
  return { id: piece.id, max_move_m: piece.max_move_m ?? null, footprint, patches, solids };
}

// A solid's extent(p): the height intervals it fills over plan point p.
function extentOf(solid) {
  if (solid.prism) {
    const { ring, bottom, top } = solid.prism;
    if (!Array.isArray(top)) return () => [[bottom, top]];
    const corners = ring.map(plan);
    const T = earcut(corners.flat());
    return (p) => {
      for (let t = 0; t < T.length; t += 3) {
        const [a, b, c] = [T[t], T[t + 1], T[t + 2]].map((k) => corners[k]);
        const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        const l1 = ((b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1])) / det;
        const l2 = ((c[1] - a[1]) * (p[0] - c[0]) + (a[0] - c[0]) * (p[1] - c[1])) / det;
        const l3 = 1 - l1 - l2;
        if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return [[bottom, l1 * top[T[t]] + l2 * top[T[t + 1]] + l3 * top[T[t + 2]]]];
      }
      return [];
    };
  }
  // A face: where the vertical line at p's `along` crosses its outline and
  // holes, in turn in and out of the slab.
  const { from, to, outline, holes = [] } = solid.face;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const d = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  return ([e, n]) => {
    const u = (e - from[0]) * d[0] + (-n - from[1]) * d[1];
    const ys = [];
    for (const ring of [outline, ...holes]) {
      for (let k = 0; k < ring.length; k += 1) {
        const [a, b] = [ring[k], ring[(k + 1) % ring.length]];
        if ((a[0] > u) === (b[0] > u)) continue;
        ys.push(a[1] + ((u - a[0]) * (b[1] - a[1])) / (b[0] - a[0]));
      }
    }
    ys.sort((x, y) => x - y);
    const out = [];
    for (let k = 0; k + 1 < ys.length; k += 2) out.push([ys[k], ys[k + 1]]);
    return out;
  };
}

// Points along a step a hiding solid must stand over: its two ends and
// HIDE_SAMPLES − 2 between, evenly (8 gaps: 6 cm on a 0.5 m field's side,
// under the narrowest hole a face may have, 0.1 m), so a hole, notch, slot
// or inside corner between the ends does not count as hiding.
const HIDE_SAMPLES = 9;

/**
 * The solid of the piece (its ground, pieceGround's) that hides the step of
 * the ground between plan points a and b, heights ha and hb, or null: one
 * whose plan holds the whole step (both ends and the points between, so a
 * solid thinner than the step, a field cell or more, cannot hide it),
 * filling over each of those points from at or below the step's low side
 * to at or above its high side.
 */
export function hides(piece, a, b, ha, hb) {
  const [low, high] = [Math.min(ha, hb), Math.max(ha, hb)];
  const along = Array.from({ length: HIDE_SAMPLES }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / (HIDE_SAMPLES - 1), a[1] + ((b[1] - a[1]) * k) / (HIDE_SAMPLES - 1)]);
  return piece.solids.find((solid) => along.every((p) => insideOrOn(p, solid.plan)
    && solid.extent(p).some(([lo, hi]) => lo <= low + 1e-6 && hi >= high - 1e-6))) ?? null;
}

/**
 * Which of the unsolved spots the piece's footprint touches (its ground,
 * pieceGround's; docs/PIECES.md, What a footprint touches): those with any
 * part of their geometry in it (on its edge counts). items: [{ id,
 * geometry: { points [plan], lines [plan lines: every way of the item],
 * ground [plan point lists: its ground past the move limit] } }]. Returns
 * their ids.
 */
export function touchedItems(piece, items) {
  const ring = piece.footprint[0][0];
  const crosses = (a, b) => ring.some((p, k) => segmentsIntersect(a, b, p, ring[(k + 1) % ring.length]));
  const lineIn = (line) => line.some((p, k) => holds(piece, p) || (k > 0 && crosses(line[k - 1], p)));
  return items.filter(({ geometry: g }) => (g.points ?? []).some((p) => holds(piece, p))
    || (g.lines ?? []).some(lineIn) || (g.ground ?? []).some((points) => points.some((p) => holds(piece, p)))).map((item) => item.id);
}

/**
 * The failures of the pieces' decisions against their piece files
 * (docs/PIECES.md): each piece decision repeats its piece's max_move_m, so
 * whoever signs it sees how far the piece moves the ground. pieces: the
 * piece files; decisions: the place's. Returns [{ id (the item), why }].
 */
export function pieceDecisionFailures(pieces, decisions) {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  return Object.entries(decisions).filter(([, d]) => d.decision === "piece" && byId.has(d.piece)).flatMap(([id, d]) => {
    const declared = byId.get(d.piece).max_move_m;
    return d.max_move_m === declared ? [] : [{ id, why: `its piece decision states max_move_m ${d.max_move_m ?? "nothing"}, its piece "${d.piece}" declares ${declared}: state the piece's number in the decision` }];
  });
}

/**
 * What the pieces' footprints hold of the map's barriers and buildings, and
 * what each piece replaces (docs/PIECES.md, What it replaces). pieces: the
 * piece files; barriers: [{ key, line (plan) }]; buildings: [{ key,
 * footprint (plan multipolygon) }]. A barrier is held where a stretch of its
 * line (a centimetre or more) lies in a footprint, a building where its
 * footprint overlaps one. Returns { failing: [{ id, why }] (a barrier or
 * building held but not in the piece's `replaces`; a key in `replaces` the
 * footprint does not hold), buildings: Set of the keys replaced (left out
 * whole), barriers: Map of key -> the footprints (plan multipolygon) whose
 * stretch of it is left out }. Nothing is left out that a piece does not
 * list.
 */
export function pieceReplacements(pieces, { barriers = [], buildings = [] }) {
  const failing = [];
  const replacedBuildings = new Set();
  const replacedBarriers = new Map();
  for (const piece of pieces) {
    const footprint = [[piece.footprint.map(plan)]];
    const listed = new Set(piece.replaces ?? []);
    const under = new Set(piece.under ?? []);
    const held = new Set();
    const heldBarriers = barriers.filter(({ line }) => clipLine(line, footprint).some((part) => lineLength(part) >= 0.01)).map((b) => b.key);
    const heldBuildings = buildings.filter(({ footprint: f }) => area(intersect(f, footprint)) > 1e-4).map((b) => b.key);
    for (const key of heldBarriers) {
      held.add(key);
      if (!listed.has(key)) failing.push({ id: piece.id, why: `its footprint holds a stretch of the barrier ${key}, which it does not list in replaces: list it (the piece draws what stands there) or move the footprint off it` });
      else replacedBarriers.set(key, [...(replacedBarriers.get(key) ?? []), ...footprint]);
    }
    for (const key of heldBuildings) {
      held.add(key);
      if (listed.has(key) && under.has(key)) failing.push({ id: piece.id, why: `it lists the building ${key} in both replaces and under: one or the other` });
      else if (listed.has(key)) replacedBuildings.add(key);
      else if (!under.has(key)) failing.push({ id: piece.id, why: `its footprint overlaps the building ${key}, which it lists in neither replaces (the building is then left out whole) nor under (it stays, on the piece's ground): list it or move the footprint off it` });
    }
    for (const key of listed) if (!held.has(key)) failing.push({ id: piece.id, why: `it lists ${key} in replaces, but its footprint holds no barrier or building ${key}: remove it from replaces` });
    for (const key of under) if (!heldBuildings.includes(key)) failing.push({ id: piece.id, why: `it lists ${key} in under, but its footprint holds no building ${key}: remove it from under` });
  }
  return { failing, buildings: replacedBuildings, barriers: replacedBarriers };
}

/**
 * The piece's ground at plan p: { height, patch } on the first patch that
 * holds p, null where none does (the footprint keeps the survey there). A
 * null corner's height is read from ground(east, north), the build's own
 * ground there. Between its corners a patch's height is their mean value
 * interpolation (Floater 2003): linear along each edge, a plane wherever
 * the corners lie on one, smooth between, whatever the polygon's shape, so
 * a floor whose corners follow a road along one edge and lie level along
 * another blends from one to the other, not along whatever triangles a
 * triangulation would choose (a fan from one corner, say).
 */
export function patchHeight(patches, p, ground) {
  for (const patch of patches) {
    const C = patch.corners;
    if (!insideOrOn(p, C)) continue;
    const heights = C.map((c) => c[2] ?? ground(c[0], c[1]));
    if (heights.some((h) => h == null)) return null;
    const n = C.length;
    const d = C.map((c) => [c[0] - p[0], c[1] - p[1]]);
    const r = d.map(([x, y]) => Math.hypot(x, y));
    // On a corner or an edge: the edge's own line.
    for (let k = 0; k < n; k += 1) {
      const m = (k + 1) % n;
      if (r[k] < 1e-9) return { height: heights[k], patch: patch.name };
      const cross = d[k][0] * d[m][1] - d[k][1] * d[m][0];
      const dot = d[k][0] * d[m][0] + d[k][1] * d[m][1];
      if (Math.abs(cross) < 1e-9 * r[k] * r[m] && dot < 0) return { height: (r[m] * heights[k] + r[k] * heights[m]) / (r[k] + r[m]), patch: patch.name };
    }
    // tan(α/2) of the angle at p between corners k and k + 1.
    const half = C.map((_, k) => {
      const m = (k + 1) % n;
      const cross = d[k][0] * d[m][1] - d[k][1] * d[m][0];
      const dot = d[k][0] * d[m][0] + d[k][1] * d[m][1];
      return (r[k] * r[m] - dot) / cross;
    });
    let [sum, weights] = [0, 0];
    for (let k = 0; k < n; k += 1) {
      const w = (half[(k + n - 1) % n] + half[k]) / r[k];
      sum += w * heights[k];
      weights += w;
    }
    return { height: sum / weights, patch: patch.name };
  }
  return null;
}

/** Whether the piece's footprint holds plan point p (on its edge counts; its ground, pieceGround's). */
export const holds = (piece, p) => pointInRing(p, piece.footprint[0][0]);

const hex = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
const sub = (a, b) => a.map((v, k) => v - b[k]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The piece's solids as triangles (docs/PIECES.md, Solids): { positions
 * [[x, y, z] world metres], groups: [{ colour [r, g, b] (0–255), triangles
 * [[a, b, c] position indices] }] }, each triangle counter-clockwise seen
 * from outside the solid (its normal (b − a) × (c − a) points out), one
 * group per colour in the order first used.
 *
 * - prism: a plan ring (world [x, z]), its bottom at `bottom` and its top at
 *   `top` (one height, or one per corner: the top is then flat on each of
 *   its triangles), walls between: top, bottom and every side.
 * - face: a vertical slab along the plan line from → to, its outline in
 *   [along, height] (along: metres from `from` towards `to`), with holes
 *   (openings through it), `depth` metres thick to the right of from → to
 *   seen from above (x east, z south: right of the direction (dx, dz) is
 *   (−dz, dx)). The hole's sides take `inner_colour` when given.
 */
export function pieceMesh(piece) {
  const positions = [];
  const groups = [];
  const groupOf = (colour) => {
    const rgb = hex(colour.toLowerCase());
    let group = groups.find((g) => g.colour.every((v, k) => v === rgb[k]));
    if (!group) groups.push((group = { colour: rgb, triangles: [] }));
    return group;
  };
  const vertex = (p) => positions.push(p.map((v) => Math.round(v * 10000) / 10000)) - 1;
  // A triangle, wound so its normal points along `out`.
  const tri = (group, a, b, c, out) => {
    const n = cross(sub(positions[b], positions[a]), sub(positions[c], positions[a]));
    if (Math.hypot(...n) < 1e-9) return;
    group.triangles.push(dot(n, out) >= 0 ? [a, b, c] : [a, c, b]);
  };
  for (const solid of piece.solids ?? []) {
    const outer = groupOf(solid.colour);
    if (solid.prism) {
      const { ring, bottom, top } = solid.prism;
      const tops = Array.isArray(top) ? top : ring.map(() => top);
      const lower = ring.map(([x, z]) => vertex([x, bottom, z]));
      const upper = ring.map(([x, z], k) => vertex([x, tops[k], z]));
      const T = earcut(ring.flat());
      for (let t = 0; t < T.length; t += 3) {
        tri(outer, upper[T[t]], upper[T[t + 1]], upper[T[t + 2]], [0, 1, 0]);
        tri(outer, lower[T[t]], lower[T[t + 1]], lower[T[t + 2]], [0, -1, 0]);
      }
      sides(outer, ring, lower, upper);
    } else {
      const { from, to, outline, holes = [], depth } = solid.face;
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const d = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
      const right = [-d[1], d[0]];
      const at = ([u, y], w) => [from[0] + u * d[0] + w * right[0], y, from[1] + u * d[1] + w * right[1]];
      const front = [-right[0], 0, -right[1]];
      const rings = [outline, ...holes];
      const flat = rings.flat();
      const T = earcut(flat.flat(), rings.slice(0, -1).reduce((starts, r) => [...starts, starts.at(-1) + r.length], [0]).slice(1));
      const near = flat.map((p) => vertex(at(p, 0)));
      const far = flat.map((p) => vertex(at(p, depth)));
      for (let t = 0; t < T.length; t += 3) {
        tri(outer, near[T[t]], near[T[t + 1]], near[T[t + 2]], front);
        tri(outer, far[T[t]], far[T[t + 1]], far[T[t + 2]], [-front[0], 0, -front[2]]);
      }
      // Sides: the outline's outward, each hole's into the hole.
      let start = 0;
      rings.forEach((r, k) => {
        const idx = r.map((_, m) => start + m);
        start += r.length;
        const group = k === 0 ? outer : groupOf(solid.inner_colour ?? solid.colour);
        for (let e = 0; e < r.length; e += 1) {
          const [a, b] = [idx[e], idx[(e + 1) % r.length]];
          const [p, q] = [r[e], r[(e + 1) % r.length]];
          // In the face's plane, the side's normal away from the solid:
          // out of the outline, into a hole.
          const along = [q[0] - p[0], q[1] - p[1]];
          let n2 = [along[1], -along[0]];
          const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          if (pointInRing([mid[0] + n2[0] * 1e-4, mid[1] + n2[1] * 1e-4], r) === (k === 0)) n2 = [-n2[0], -n2[1]];
          const out = [n2[0] * d[0], n2[1], n2[0] * d[1]];
          tri(group, near[a], near[b], far[b], out);
          tri(group, near[a], far[b], far[a], out);
        }
      });
    }
  }

  // A prism's walls, each facing away from the ring's inside.
  function sides(group, ring, lower, upper) {
    for (let e = 0; e < ring.length; e += 1) {
      const f = (e + 1) % ring.length;
      const [dx, dz] = [ring[f][0] - ring[e][0], ring[f][1] - ring[e][1]];
      const mid = [(ring[e][0] + ring[f][0]) / 2, (ring[e][1] + ring[f][1]) / 2];
      const inward = pointInRing([mid[0] + dz * 1e-4, mid[1] - dx * 1e-4], ring);
      const out = inward ? [-dz, 0, dx] : [dz, 0, -dx];
      tri(group, lower[e], lower[f], upper[f], out);
      tri(group, lower[e], upper[f], upper[e], out);
    }
  }
  return { positions, groups: groups.filter((g) => g.triangles.length > 0) };
}
