// Authoring only. This family produces a regular building file with a single
// row of round posts, forked arms, transverse ribs and a thin planar cover.
// The place supplies the fitted outline, absolute heights and survey. It also
// checks these against its own terrain, paths and roads before placement.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import earcut from "earcut";

import { distanceToLine, pointInRing } from "../../pipeline/lib/geometry.mjs";
import { fitRecord } from "../../pipeline/lib/look-facade.mjs";
import { MIN_EAVE_M } from "../../pipeline/lib/roof-shapes.mjs";

const madeBy = "tools/lib/forked-shelter.mjs sha256:" + createHash("sha256").update(readFileSync(import.meta.filename)).digest("hex");
const fix = (x) => Number(x.toFixed(6));
const round = (a) => a.map(fix);
const radians = (degrees) => degrees * Math.PI / 180;
const frameEvidence = "inferred: round supports, forked arms and rail with estimated sections and spacing";
const depth = 0.09;

// The longest straight edge is the front. The opposite edge may be
// scalloped. Sample its actual width at each transverse rib.
function widthAt(rim, u) {
  const cuts = rim.flatMap(([a, b], j) => {
    const [d, e] = rim[(j + 1) % rim.length];
    return (a > u) !== (d > u) ? [b + (u - a) * (e - b) / (d - a)] : [];
  }).sort((a, b) => a - b);
  if (cuts.length !== 2 || Math.abs(cuts[0]) > 1e-5 || cuts[1] <= 4) throw new Error("forked shelter: unsupported width at " + u + " m");
  return cuts[1];
}

function sheetFaces(rim) {
  const n = rim.length;
  const indices = earcut(rim.flat());
  const faces = [];
  for (let j = 0; j < indices.length; j += 3) {
    const [a, b, c] = indices.slice(j, j + 3);
    faces.push([a + n, b + n, c + n], [a, c, b]);
  }
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    faces.push([j, k, k + n], [j, k + n, j + n]);
  }
  return faces;
}

/** One open shelter on ground. Heights of the high edge and all feet are
 * absolute metres. Feet are ordered along the front after CCW winding.
 * row_m runs inward from that edge, inset_m from either end of it. */
export function forkedShelter({
  key, written, ring: input, bays, top_m: top, base, survey,
  feet_m: feet, row_m: row = 2.38, inset_m: inset = 0.52,
  frame_swatch: metal = "metal_sheet.0", cover_swatch: cover = "painted_smooth.0",
}) {
  const { ring, outline } = fitRecord(input);
  const i = outline.lengths_m.indexOf(Math.max(...outline.lengths_m));
  const [x, y] = ring[i];
  const [x1, y1] = ring[(i + 1) % ring.length];
  const length = Math.hypot(x1 - x, y1 - y);
  const floor = base.elevation_m;
  if (!Number.isInteger(bays) || bays < 1 || !Number.isFinite(inset) || inset < 0.3 || (length - 2 * inset) / bays < 1) throw new Error("forked shelter: invalid bays or inset");
  if (!Number.isFinite(row)) throw new Error("forked shelter: invalid post row");
  if (!Number.isFinite(top) || !Number.isFinite(floor) || top <= floor) throw new Error("forked shelter: invalid elevations");
  if (feet !== undefined && (!Array.isArray(feet) || feet.length !== bays + 1 || feet.some((v) => !Number.isFinite(v) || v < floor))) throw new Error("forked shelter: feet must give an elevation at or above the base for every post");
  const c = (x1 - x) / length;
  const s = (y1 - y) / length;
  const rim = ring.map(([a, b]) => round([(a - x) * c + (b - y) * s, (b - y) * c - (a - x) * s]));
  let bearing = 0;
  let gradient = 0;
  if (survey?.shape === "skillion") {
    if (!Number.isFinite(survey.downhill_bearing_deg) || !Number.isFinite(survey.pitch_deg) || survey.pitch_deg <= 0 || survey.pitch_deg >= 90) throw new Error("forked shelter: invalid survey slope");
    bearing = radians(survey.downhill_bearing_deg);
    gradient = Math.tan(radians(survey.pitch_deg));
  } else if (survey?.shape !== "flat") throw new Error("forked shelter: expected flat or skillion survey");
  // The bearing is clockwise from north in map coordinates, not local u/v.
  const fall = (u, v) => gradient * ((u * c - v * s) * Math.sin(bearing) + (u * s + v * c) * Math.cos(bearing));
  const high = Math.min(...rim.map((p) => fall(...p)));
  const roof = (u, v) => top - floor - fall(u, v) + high;
  const underside = (u, v) => roof(u, v) - depth;

  const volumes = [];
  function solid(id, vertices, triangles, swatch = metal, far = "none", ev = frameEvidence) {
    volumes.push({ kind: "solid", id, vertices: vertices.map(round), triangles, swatch, far, made_by: madeBy, ev });
  }
  solid("cover", [-depth, 0].flatMap((h) => rim.map((p) => [...p, roof(...p) + h])), sheetFaces(rim), cover, "footprint",
    "inferred: fitted outline, supplied high edge and " + survey.shape + " plane with estimated sheet thickness");

  // Swept rectangular section with vertical sides. Both endpoints lie on
  // its top face. The ends of the braces enter the post and rib slightly.
  function member(id, [a, b, h], [d, e, z], width, thickness) {
    const span = Math.hypot(d - a, e - b);
    const du = (b - e) * width / (2 * span);
    const dv = (d - a) * width / (2 * span);
    const corners = [[a - du, b - dv, h], [d - du, e - dv, z], [d + du, e + dv, z], [a + du, b + dv, h]];
    solid(id, [-thickness, 0].flatMap((dz) => corners.map(([u, v, p]) => [u, v, p + dz])), [
      [4, 5, 6], [4, 6, 7], [0, 2, 1], [0, 3, 2], [0, 1, 5], [0, 5, 4],
      [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
    ]);
  }

  for (let j = 0; j <= bays; j++) {
    const u = inset + j * (length - 2 * inset) / bays;
    const end = widthAt(rim, u) - 0.17;
    const centre = round([u, row]);
    if (!(row > 1 && row < end - 0.8) || !pointInRing(centre, rim) || distanceToLine(centre, [...rim, rim[0]]) <= 0.18) throw new Error("forked shelter: post outside usable width");
    const h = underside(u, row);
    const z = round([(feet?.[j] ?? floor) - floor, h + 0.02]);
    volumes.push({ kind: "stack", id: "post" + j, centre, ev: frameEvidence,
      stages: [{ id: "shaft" + j, plan: { round: 0.36 }, z, swatch: metal, ev: frameEvidence }] });
    member("rib" + j, [u, 0.08, underside(u, 0.08) + 0.01], [u, end, underside(u, end) + 0.01], 0.15, 0.15);
    for (const [side, v] of [["front", 0.66], ["back", end - 0.44]]) {
      member(side + j, [u, row + Math.sign(v - row) * 0.075, h - 0.87], [u, v, underside(u, v) - 0.065], 0.115, 0.125);
    }
  }
  member("spine", ...[inset - 0.07, length - inset + 0.07].map((u) => [u, row, underside(u, row) - 0.775]), 0.135, 0.19);
  member("lip", ...[0.31, length - 0.31].map((u) => [u, 0.047, underside(u, 0.047) + 0.017]), 0.09, 0.115);
  const lowest = Math.min(...volumes.filter((v) => v.kind === "solid").flatMap((v) => v.vertices.map((p) => p[2])));
  if (floor + lowest - Math.max(...(feet ?? [floor])) < MIN_EAVE_M) throw new Error("forked shelter: insufficient clearance above feet");
  return {
    format: "worldkit/building", version: 1, key, written,
    fit: { outline: { ...outline, ev: "measured: mapped outline" }, members: [], stands_on: "ground", base },
    frame: { origin: "e" + i + ".start", u_along: ["e" + i] }, volumes,
  };
}
