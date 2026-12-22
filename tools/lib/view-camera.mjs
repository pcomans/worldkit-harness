// The camera maths of a matched view (docs/SHOOTOUTS.md, Matched views),
// written apart from the game's so each checks the other: where a latitude,
// longitude and height land in the game's image, how a photo's recorded
// camera becomes the game's --view= request, and where small magenta marks
// were found in a shot.
//
// Frames. The world's frame is the game's frame the shot was drawn in, its
// origin the sidecar's place.frame ([lat, lon], view_shot.gd), through the
// harness's one projection (pipeline/lib/projection.mjs: the WGS84
// ellipsoid's two radii at the origin, as the game's EarthFrame draws);
// +X east, +Y up, -Z north, metres. A camera is turned to a
// heading (degrees clockwise from north) and tilted by a pitch (degrees up
// from level); no roll. Pixels count from the image's top-left corner, u to
// the right and v down, and a pixel's centre is at (i + 0.5, j + 0.5).

import { createProjection, metresPerDegree } from "../../pipeline/lib/projection.mjs";

const DEG = Math.PI / 180;

/** The game's frame a sidecar records (place.frame: [lat, lon]); a sidecar without it refused by name. */
export function frameOf(sidecar) {
  const f = sidecar?.place?.frame;
  if (!Array.isArray(f) || f.length !== 2 || !f.every(Number.isFinite)) {
    throw new Error(`the sidecar has no place.frame ([lat, lon] of the game's frame, as game/scripts/view_shot.gd writes it): ${JSON.stringify(sidecar?.place ?? null)?.slice(0, 200)}`);
  }
  return f;
}

/** World x, z of (lat, lon) in the frame at [lat, lon]. */
export function toWorld(frame, lat, lon) {
  const [east, north] = createProjection({ lat: frame[0], lon: frame[1] }).toPlan([lon, lat]);
  return { x: east, z: -north };
}

export function toLatLon(frame, x, z) {
  const [lon, lat] = createProjection({ lat: frame[0], lon: frame[1] }).toLonLat([x, -z]);
  return { lat, lon };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// The camera's forward, right and up in the world's frame.
export function cameraAxes(headingDeg, pitchDeg) {
  const h = headingDeg * DEG;
  const p = pitchDeg * DEG;
  const forward = [Math.sin(h) * Math.cos(p), Math.sin(p), -Math.cos(h) * Math.cos(p)];
  const right = [Math.cos(h), 0, Math.sin(h)];
  return { forward, right, up: cross(right, forward) };
}

export const hfovFromVfov = (vfovDeg, width, height) => 2 * Math.atan(Math.tan(vfovDeg * DEG / 2) * width / height) / DEG;
export const vfovFromHfov = (hfovDeg, width, height) => 2 * Math.atan(Math.tan(hfovDeg * DEG / 2) * height / width) / DEG;
export const focalPx = (width, hfovDeg) => width / 2 / Math.tan(hfovDeg * DEG / 2);

// A perspective camera: { world: [x, y, z], heading, pitch, hfov, size: [w, h] }.
// Returns { u, v, depth } (depth: metres along forward), or null for a
// point at or behind the camera's plane.
export function projectView(cam, point) {
  const { forward, right, up } = cameraAxes(cam.heading, cam.pitch);
  const d = [point[0] - cam.world[0], point[1] - cam.world[1], point[2] - cam.world[2]];
  const depth = dot(d, forward);
  if (depth <= 1e-9) return null;
  const f = focalPx(cam.size[0], cam.hfov);
  return { u: cam.size[0] / 2 + f * dot(d, right) / depth, v: cam.size[1] / 2 - f * dot(d, up) / depth, depth };
}

// A straight-down orthographic camera, north up: { centre: [x, z], width_m, size: [w, h] }.
export function projectTop(cam, point) {
  const mpp = cam.width_m / cam.size[0];
  return { u: cam.size[0] / 2 + (point[0] - cam.centre[0]) / mpp, v: cam.size[1] / 2 + (point[2] - cam.centre[1]) / mpp };
}

// The camera a shot's sidecar (game/scripts/view_shot.gd) records, in the
// form the projections above take, rebuilt from its latitude, longitude and
// heights through this file's own maths (not the world point it records).
export function cameraFromSidecar(sidecar) {
  const c = sidecar.camera;
  const { x, z } = toWorld(frameOf(sidecar), c.lat, c.lon);
  if (sidecar.kind === "top") return { kind: "top", centre: [x, z], width_m: c.width_m, size: sidecar.size };
  return { kind: "view", world: [x, c.alt_m, z], heading: c.heading_deg, pitch: c.pitch_deg, hfov: c.hfov_deg, size: sidecar.size };
}

export function project(cam, point) {
  return cam.kind === "top" ? projectTop(cam, point) : projectView(cam, point);
}

// Moves a latitude and longitude by metres north and east on the WGS84
// ellipsoid (the metres a degree there; fine for a few hundred metres).
export function offsetLatLon(lat, lon, north, east) {
  const [kEast, kNorth] = metresPerDegree(lat);
  return { lat: lat + north / kNorth, lon: lon + east / kEast };
}

// A web 3D-globe view address of the form `@<lat>,<lon>,<alt>a,<range>d,<fov>y,<heading>h,<tilt>t,<roll>r`.
// lat, lon and alt are the point looked at (alt in metres above sea level),
// range the camera's distance from it, fov the vertical field of view of
// the whole drawing area, tilt 0 straight down and 90 level.
export function parseGlobeUrl(url) {
  const m = String(url).match(/@(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)a,([\d.]+)d,([\d.]+)y,(-?[\d.]+)h,([\d.]+)t,(-?[\d.]+)r/u);
  if (!m) throw new Error(`not a globe view address with @lat,lon,alt a,range d,fov y,heading h,tilt t,roll r: ${url}`);
  const [lat, lon, alt, range, vfov, heading, tilt, roll] = m.slice(1).map(Number);
  return { target: { lat, lon, alt }, range, vfov, heading, tilt, roll };
}

// The camera of such a view: `range` metres from the point looked at along
// the line of sight, that is range × sin(tilt) back horizontally (against
// the heading) and range × cos(tilt) up; pitch = tilt − 90. The game's
// camera has no roll: a view with roll is refused by the command line
// (tools/view-camera.mjs) unless told to ignore it. The address's altitude
// (metres above sea level as the globe reports it) is used unchanged as
// the game's height: that assumes the globe's sea level and the survey's
// height datum agree, which may be off by about a metre.
export function globeCamera(view) {
  const back = view.range * Math.sin(view.tilt * DEG);
  const h = view.heading * DEG;
  const at = offsetLatLon(view.target.lat, view.target.lon, -back * Math.cos(h), -back * Math.sin(h));
  return {
    lat: at.lat, lon: at.lon, alt: view.target.alt + view.range * Math.cos(view.tilt * DEG),
    heading: ((view.heading % 360) + 360) % 360, pitch: view.tilt - 90, vfov: view.vfov, roll: view.roll,
  };
}

// The game's --view= request for a camera { lat, lon, alt | ground, heading, pitch, hfov | vfov }.
export function viewArg(camera) {
  const n = (v, digits) => Number(v.toFixed(digits));
  const parts = [`lat=${n(camera.lat, 8)}`, `lon=${n(camera.lon, 8)}`];
  parts.push(camera.ground !== undefined ? `ground=${n(camera.ground, 2)}` : `alt=${n(camera.alt, 2)}`);
  parts.push(`heading=${n(camera.heading, 3)}`, `pitch=${n(camera.pitch, 3)}`);
  parts.push(camera.hfov !== undefined ? `hfov=${n(camera.hfov, 4)}` : `vfov=${n(camera.vfov, 4)}`);
  return `--view=${parts.join(",")}`;
}

// A mark's pixels: strong magenta (the game's marks are unshaded 1, 0, 1).
export const isMarkPixel = (r, g, b) => r >= 200 && b >= 200 && g <= 90;

// The centroid of mark pixels within `radius` pixels (a circle) of (u, v)
// in a decoded image ({ width, height, channels, data }), or null if there
// are none.
export function findMark(image, u, v, radius) {
  let n = 0;
  let su = 0;
  let sv = 0;
  const x0 = Math.max(0, Math.floor(u - radius));
  const x1 = Math.min(image.width - 1, Math.ceil(u + radius));
  const y0 = Math.max(0, Math.floor(v - radius));
  const y1 = Math.min(image.height - 1, Math.ceil(v + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x + 0.5 - u) ** 2 + (y + 0.5 - v) ** 2 > radius * radius) continue;
      const k = (y * image.width + x) * image.channels;
      if (isMarkPixel(image.data[k], image.data[k + 1], image.data[k + 2])) {
        n++;
        su += x + 0.5;
        sv += y + 0.5;
      }
    }
  }
  return n === 0 ? null : { u: su / n, v: sv / n, pixels: n };
}

// The game draws each mark as a ball `mark_px` pixels in radius (the
// sidecar's mark_px, 5). A mark is looked for within WINDOW × mark_px of
// where the maths puts it: the ball, stretched by up to about 1.5 towards
// the edges of a wide view, and a few pixels of error. Two marks whose
// balls could fall in each other's window (closer than twice that) cannot
// be told apart and are not checked.
export const WINDOW = 2.5;

// Compares each mark of a shot (its sidecar's `marks`) three ways: this
// file's projection of its latitude, longitude and height; the pixel Godot
// projected it to; and where its magenta ball is in the image. Each row's
// status: "ok"; "off" or "missing" (failures); or not checked: "not placed"
// (the game had no ground for it), "not in view" (behind the camera, or
// its window not wholly inside the picture), "too close" (another mark's
// ball could fall in its window: its ball is not searched for, but the
// pixel Godot projected it to is still compared with the maths, and a
// disagreement is "off").
export function checkMarks(sidecar, image, tolerancePx = 2) {
  const cam = cameraFromSidecar(sidecar);
  const cs = frameOf(sidecar);
  const window = WINDOW * (sidecar.mark_px ?? 5);
  const rows = (sidecar.marks || []).map((mark) => {
    if (mark.skipped) return { name: mark.name, status: "not placed", why: mark.skipped };
    const { x, z } = toWorld(cs, mark.lat, mark.lon);
    return { name: mark.name, mark, expected: project(cam, [x, mark.alt, z]) };
  });
  // Every ball that can show in the picture, for the closeness test.
  const drawn = rows.filter((r) => r.expected && r.expected.u > -window && r.expected.v > -window && r.expected.u < image.width + window && r.expected.v < image.height + window);
  for (const r of rows) {
    if (r.status) continue;
    const e = r.expected;
    if (!e || e.u < window || e.v < window || e.u > image.width - window || e.v > image.height - window) {
      r.status = "not in view";
      r.why = e ? "its window is not wholly inside the picture" : "behind the camera";
      continue;
    }
    const near = drawn.find((o) => o !== r && Math.hypot(o.expected.u - e.u, o.expected.v - e.v) < 2 * window);
    r.godot = r.mark.godot_pixel ? { u: r.mark.godot_pixel[0], v: r.mark.godot_pixel[1] } : null;
    r.godot_off = r.godot ? Math.hypot(r.godot.u - e.u, r.godot.v - e.v) : Infinity;
    if (near) {
      r.status = r.godot_off <= tolerancePx ? "too close" : "off";
      r.why = `within ${(2 * window).toFixed(1)} px of ${near.name}: ball not searched${r.status === "off" ? "; Godot's pixel disagrees with the maths" : ""}`;
      continue;
    }
    r.found = findMark(image, e.u, e.v, window);
    r.off = r.found ? Math.hypot(r.found.u - e.u, r.found.v - e.v) : Infinity;
    r.status = !r.found ? "missing" : r.off <= tolerancePx && r.godot_off <= tolerancePx ? "ok" : "off";
  }
  for (const r of rows) {
    delete r.mark;
    r.ok = r.status === "ok" ? true : r.status === "off" || r.status === "missing" ? false : null;
  }
  return rows;
}
