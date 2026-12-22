// The target building's aimed face(s) in a street photo, by geometry alone (PHP-373; no model, no height, no terrain).
// A photo's pose is known: the panorama's position, heading, tilt and fov (the capture sidecar, tools/lib/looks-capture.mjs).
// So is the building's outline, and which of its faces the photo was aimed at (the sidecar's faces). A vertical wall edge at
// the leftmost and rightmost corner of those faces is a straight line in the image; the face lies between the two lines.
// markPhoto draws them and dims what is outside. The whole outline's silhouette is NOT used: on a deep building seen
// obliquely its far corner is hidden behind a neighbour and the band would take the neighbour in (measured, PHP-373).
//
// The camera model is Street View in the Maps page, as the capture frames it (FRAME in looks-capture.mjs): a pinhole whose
// image is the 1600 x 1000 viewport, the photo being the 1200 x 860 clip of it, so the view's centre is not the photo's
// centre. The `y` of the page's address (the sidecar's fov) is the VERTICAL field of view: focal length = 500 / tan(fov/2)
// pixels. Measured on the kimi-2 photos (the check in PHP-373's report), not taken from a manual. The tilt `t` is 90 for a
// level view: pitch = tilt - 90, positive looking up. Looking up leans vertical edges towards the zenith's image, so the
// lines are drawn slanted, not vertical, when the camera is tilted.
//
// Refuses (throws; never guesses, never falls back to the outline) on: a pose field missing or out of range, a position or
// ring that is not numbers, no aimed face, a camera inside the outline, an aimed face that is not in the view.
import { execFileSync } from "node:child_process";
import { FRAME } from "./looks-capture.mjs";

const DEG = Math.PI / 180;
const [VW, VH] = FRAME.viewport;
const [CLIP_X, CLIP_Y, W, H] = FRAME.clip;
const CX = VW / 2 - CLIP_X, CY = VH / 2 - CLIP_Y; // the view's centre, in the photo's pixels
const NEAR = 0.5; // m: the part of the outline closer than this to the camera's plane is cut off before the extreme corners are taken
const MAX_PITCH = 80;
const finite = (v) => typeof v === "number" && Number.isFinite(v);

/** The pose of a sidecar's loaded panorama: { heading, pitch, fov }. Throws naming the photo and the missing field. */
export function poseOfSidecar(side, name) {
  const p = side?.pano;
  if (!p || typeof p !== "object") throw new Error(`${name}: no pano pose in the capture sidecar: cannot mark the target`);
  for (const k of ["lat", "lon", "heading", "tilt", "fov"]) if (!finite(p[k])) throw new Error(`${name}: the sidecar's pano.${k} is ${JSON.stringify(p[k])}, not a number: cannot mark the target`);
  return { heading: p.heading, pitch: p.tilt - 90, fov: p.fov };
}

function checkPose(pose) {
  if (!pose || typeof pose !== "object") throw new Error("targetBand: pose missing");
  for (const k of ["heading", "pitch", "fov"]) if (!finite(pose[k])) throw new Error(`targetBand: pose.${k} is ${JSON.stringify(pose[k])}, not a number`);
  if (pose.fov < 10 || pose.fov > 120) throw new Error(`targetBand: pose.fov ${pose.fov} is outside 10..120 degrees`);
  if (Math.abs(pose.pitch) > MAX_PITCH) throw new Error(`targetBand: pose.pitch ${pose.pitch} is beyond ${MAX_PITCH} degrees`);
}

function inside(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// Sutherland-Hodgman against one half-plane f(p) >= 0 (f linear).
function clipHalf(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/**
 * The two side edges of the aimed face(s) in the photo. pos is the camera's plan position [east, north] m, ring the outline's
 * plan points (any winding), faces the indices of the ring edges the photo was aimed at (edge k runs ring[k] to ring[k+1]),
 * pose { heading (deg clockwise from north), pitch (deg, up positive), fov (deg, vertical) }.
 * Returns { left, right, left_deg, right_deg }: each line { xAt(y), visible, p0, p1 } in photo pixels (visible: the line
 * crosses the photo), the degrees the bearings to the extreme corners, relative to the heading. Throws as the header says.
 */
export function targetBand({ pos, ring, faces, pose }) {
  checkPose(pose);
  if (!Array.isArray(pos) || pos.length !== 2 || !pos.every(finite)) throw new Error(`targetBand: the camera position ${JSON.stringify(pos)} is not [east, north] numbers`);
  if (!Array.isArray(ring) || ring.length < 3 || !ring.every((q) => Array.isArray(q) && q.length === 2 && q.every(finite))) throw new Error("targetBand: the ring is not at least three [east, north] number pairs");
  if (!Array.isArray(faces) || !faces.length || !faces.every((k) => Number.isInteger(k) && k >= 0 && k < ring.length)) throw new Error(`targetBand: no aimed face: faces ${JSON.stringify(faces)} is not a list of edge indices of the ${ring.length}-edge ring`);
  if (inside(pos, ring)) throw new Error("targetBand: the camera is inside the outline: no side edges to mark");
  const h = pose.heading * DEG, p = pose.pitch * DEG;
  const fwd = [Math.sin(h), Math.cos(h)], rgt = [Math.cos(h), -Math.sin(h)];
  const F = VH / 2 / Math.tan((pose.fov * DEG) / 2);
  const rel = ring.map((q) => [q[0] - pos[0], q[1] - pos[1]]);
  // The aimed edges' parts in front of the camera's plane: a face the camera stands beside is cut at NEAR, its far part kept.
  const depth = (q) => q[0] * fwd[0] + q[1] * fwd[1];
  const ahead = [];
  for (const k of new Set(faces)) {
    let [a, b] = [rel[k], rel[(k + 1) % rel.length]];
    const [da, db] = [depth(a) - NEAR, depth(b) - NEAR];
    if (da < 0 && db < 0) continue;
    if (da < 0) a = [a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)];
    if (db < 0) b = [b[0] + ((a[0] - b[0]) * db) / (db - da), b[1] + ((a[1] - b[1]) * db) / (db - da)];
    ahead.push(a, b);
  }
  if (!ahead.length) throw new Error(`targetBand: the aimed face is not in the view: all of it is behind the camera (heading ${pose.heading} deg)`);
  const at = (q) => Math.atan2(q[0] * rgt[0] + q[1] * rgt[1], q[0] * fwd[0] + q[1] * fwd[1]);
  const angs = ahead.map(at);
  const [iL, iR] = [angs.indexOf(Math.min(...angs)), angs.indexOf(Math.max(...angs))];
  // A vertical line through the corner: its image at two heights (camera height, and 30 m above it) fixes the line.
  const proj = (q, z) => {
    const a = q[0] * rgt[0] + q[1] * rgt[1], b = q[0] * fwd[0] + q[1] * fwd[1];
    const w = b * Math.cos(p) + z * Math.sin(p);
    return [CX + (F * a) / w, CY - (F * (-b * Math.sin(p) + z * Math.cos(p))) / w];
  };
  const line = (q) => {
    const p0 = proj(q, 0), p1 = proj(q, 30);
    const xAt = (y) => p0[0] + ((y - p0[1]) * (p1[0] - p0[0])) / (p1[1] - p0[1]);
    const [x0, x1] = [xAt(0), xAt(H)];
    return { xAt, p0, p1, visible: Math.max(x0, x1) >= 0 && Math.min(x0, x1) <= W };
  };
  const left = line(ahead[iL]), right = line(ahead[iR]);
  let overlaps = false;
  for (let y = 0; y <= H && !overlaps; y += 1) overlaps = left.xAt(y) <= W && right.xAt(y) >= 0;
  const [left_deg, right_deg] = [angs[iL] / DEG, angs[iR] / DEG];
  if (!overlaps) throw new Error(`targetBand: the aimed face is not in the view: its edges are at ${left_deg.toFixed(1)} and ${right_deg.toFixed(1)} deg from the heading, the photo takes in about ${(Math.atan((-CX) / F) / DEG).toFixed(0)} to ${(Math.atan((W - CX) / F) / DEG).toFixed(0)} deg level`);
  return { left, right, left_deg, right_deg };
}

// The marked section's shape on the photo (PHP-373; owner, 2026-12-11: "we need to give kimi the option to say: this photo is
// too bad. The aspect ratio of the highlighted section is also an indicator"). Where the section is a thin strip, the writer
// describes the bigger neighbour beside it, marks or not (measured on q168-s1). The shape is the section's mean width on the
// photo (its area between the two lines and inside the photo, over the photo's height) against the photo's height, so a line
// off the photo and a tilted camera's slanted lines are counted as they fall. No model.
/** { width_px, height_px, ratio }: the band's mean width on the photo, the photo's height, and width over height. */
export function sectionShape(band) {
  const rect = [[0, 0], [W, 0], [W, H], [0, H]];
  const poly = clipHalf(clipHalf(rect, (q) => q[0] - band.left.xAt(q[1])), (q) => band.right.xAt(q[1]) - q[0]);
  let area = 0;
  for (let i = 0; i < poly.length; i++) { const [a, b] = [poly[i], poly[(i + 1) % poly.length]]; area += a[0] * b[1] - b[0] * a[1]; }
  const width = Math.abs(area) / 2 / H;
  return { width_px: width, height_px: H, ratio: width / H };
}

// The cut, from the 59 photos of the PHP-373 check and the 13 writer-test buildings (scratch/mark-target/unusable/ratios.json,
// measured): the thin strips are 0.003 to 0.153 (p44-s3, q140-o, m12-s2, q151-o, q157-o, q117-o, m12-s1, q168-s1, p121-o,
// q107-s1, q110-o, q004-o); the next is 0.217 and the lowest control photo 0.265 (q070-o). 0.2 is in the widest gap, about
// 0.05 (some 40 px, a few degrees of heading error) from either side.
export const MIN_SECTION_RATIO = 0.2;

/**
 * Splits a building's photos ({ file, shape } each, shape from sectionShape) into the kept and the dropped (too thin: each
 * dropped one named with its ratio and why). no_photo: null, or the reason the building gets no look from photos when every
 * photo is dropped. Throws on a photo without a shape: a photo is never kept by default.
 */
export function splitThinPhotos(photos) {
  for (const p of photos) if (!p?.shape || !finite(p.shape.ratio)) throw new Error(`splitThinPhotos: ${p?.file ?? "a photo"} has no section shape: cannot tell whether it shows enough of the building`);
  const kept = [], dropped = [];
  for (const p of photos) {
    if (p.shape.ratio >= MIN_SECTION_RATIO) kept.push(p);
    else dropped.push({ ...p, why: `its marked section is ${p.shape.width_px.toFixed(0)} px wide on a ${p.shape.height_px} px photo (width/height ${p.shape.ratio.toFixed(3)}), thinner than ${MIN_SECTION_RATIO}` });
  }
  const no_photo = kept.length ? null : `no look from photos: every photo's marked section is too thin (${dropped.map((p) => `${p.file} ${p.shape.ratio.toFixed(3)}`).join(", ")})`;
  return { kept, dropped, no_photo };
}

const FADE = 0.9; // how far outside the band is faded toward black: one value, no second mode (owner, 2026-12-11: the writer does not need to see the neighbours)
const DIM = `rgba(0,0,0,${FADE})`;
const MARK = "#ffd400";
const pt = (q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;

/** Writes dst: src with everything outside the band dimmed and the two edge lines drawn (dark under yellow). src must be the capture's clip size. */
export function markPhoto({ src, dst, band }) {
  const size = execFileSync("magick", ["identify", "-format", "%wx%h", src], { encoding: "utf8" }).trim();
  if (size !== `${W}x${H}`) throw new Error(`markPhoto: ${src} is ${size}, the capture's photo is ${W}x${H}: the geometry would not fit it`);
  const rect = [[0, 0], [W, 0], [W, H], [0, H]];
  const args = [src, "-fill", DIM, "-stroke", "none"];
  const out = [clipHalf(rect, (q) => band.left.xAt(q[1]) - q[0]), clipHalf(rect, (q) => q[0] - band.right.xAt(q[1]))];
  for (const r of out) if (r.length >= 3) args.push("-draw", `polygon ${r.map(pt).join(" ")}`);
  const ext = (l) => `line ${pt([l.xAt(-20), -20])} ${pt([l.xAt(H + 20), H + 20])}`;
  const vis = [band.left, band.right].filter((l) => l.visible);
  for (const [colour, width] of [["black", 7], [MARK, 3]]) { args.push("-stroke", colour, "-strokewidth", String(width), "-fill", "none"); for (const l of vis) args.push("-draw", ext(l)); }
  if (/\.jpe?g$/iu.test(dst)) args.push("-quality", "92");
  execFileSync("magick", [...args, dst]);
}
