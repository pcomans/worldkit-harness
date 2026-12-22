// Local software rasterizer. Pass buildingFileSolids(...).near unchanged.
import { createRequire } from "node:module";
const sharp = createRequire(new URL("../validate/package.json", import.meta.url))("sharp");
const rad = Math.PI / 180;
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit(p) {
  const d = Math.hypot(...p);
  if (!(d > 0)) throw Error("Degenerate direction or face");
  return p.map((v) => v / d);
}
function triangles(mesh) {
  const P = mesh.positions,
    faces = [];
  for (const group of mesh.groups)
    for (const t of group.triangles) {
      const [a, b, c] = t.map((i) => P[i]);
      const normal = cross(sub(b, a), sub(c, a));
      faces.push({ t, normal: unit(normal), area: Math.hypot(...normal) / 2, col: group.colour });
    }
  return faces;
}
function extent(points, i) {
  let lo = Infinity,
    hi = -Infinity;
  for (const p of points) {
    lo = Math.min(lo, p[i]);
    hi = Math.max(hi, p[i]);
  }
  if (!Number.isFinite(lo + hi)) throw Error("Invalid mesh extent");
  return [lo, hi];
}
// Screen coordinates plus depth (larger is closer). A separate mask pass
// projects only a soft shadow onto a neutral floor for the overview.
function raster({ W, H, rgb, depth }, [ax, ay, az], [x1, y1, z1], [x2, y2, z2], col) {
  const bx = x1 - ax,
    by = y1 - ay,
    cx = x2 - ax,
    cy = y2 - ay,
    den = bx * cy - cx * by;
  if (!den) return;
  const x0 = Math.max(0, Math.floor(Math.min(ax, x1, x2))),
    xMax = Math.min(W - 1, Math.ceil(Math.max(ax, x1, x2)));
  const y0 = Math.max(0, Math.floor(Math.min(ay, y1, y2))),
    yMax = Math.min(H - 1, Math.ceil(Math.max(ay, y1, y2)));
  if (x0 > xMax || y0 > yMax) return;
  const du = cy / den,
    dv = -by / den;
  for (let j = y0; j <= yMax; j++) {
    let u = ((x0 - ax) * cy - (j - ay) * cx) / den,
      v = (bx * (j - ay) - by * (x0 - ax)) / den;
    for (let i = x0; i <= xMax; i++, u += du, v += dv) {
      if (u < -1e-8 || v < -1e-8 || u + v > 1.00000001) continue;
      const k = i + W * j;
      if (!depth) {
        rgb[k] = 255;
        continue;
      }
      const d = az + u * (z1 - az) + v * (z2 - az);
      if (d <= depth[k]) continue;
      depth[k] = d;
      rgb[3 * k] = col[0];
      rgb[3 * k + 1] = col[1];
      rgb[3 * k + 2] = col[2];
    }
  }
}
function canvas(W, H, street = false) {
  const rgb = Buffer.alloc(W * H * 3),
    depth = new Float64Array(W * H).fill(-Infinity);
  for (let y = 0; y < H; y++) {
    const l = street ? 228 + (13 * y) / H : 244 - (13 * y) / H;
    rgb.fill(Buffer.from([l - 4, l, l + 3]), 3 * y * W, 3 * (y + 1) * W);
  }
  return { W, H, rgb, depth };
}
function save({ rgb, W, H }, filename) {
  return sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
    .resize(W / 2)
    .png({ compressionLevel: 4 })
    .toFile(filename);
}
function shade({ normal: n, col }, sun) {
  const key = Math.max(0, dot(n, sun));
  const gain = 0.715 + 0.08 * n[1] + 0.36 * key;
  return col.map((v, i) => Math.min(255, Math.round(v * gain + (i - 1) * (1 - key) * 3)));
}
export async function render({ mesh, dir, filename, pitchDeg = 21 }) {
  const P = mesh.positions,
    faces = triangles(mesh);
  const street = unit([dir[0], 0, -dir[1]]);
  // Prefer an oblique view to the broadest street-facing wall plane.
  const bearing = Math.atan2(street[0], street[2]);
  const planes = new Map();
  for (const { normal: n, area } of faces) {
    const d = dot(n, street);
    if (Math.abs(n[1]) > 0.05 || d < 0.55) continue;
    const a = Math.round(Math.atan2(n[0], n[2]) / rad);
    planes.set(a, (planes.get(a) || 0) + area * d * d);
  }
  const major = [...planes].sort((a, b) => b[1] - a[1])[0];
  const front = major ? major[0] * rad : bearing;
  const delta = Math.atan2(Math.sin(bearing - front), Math.cos(bearing - front));
  const angle = bearing + Math.max(-29 * rad, Math.min(29 * rad, (delta < 0 ? -29 : 29) * rad - delta));
  const ca = Math.cos(angle),
    sa = Math.sin(angle),
    pitch = pitchDeg * rad;
  const right = [ca, 0, -sa],
    eye = [sa * Math.cos(pitch), Math.sin(pitch), ca * Math.cos(pitch)],
    up = cross(eye, right);
  const [minY] = extent(P, 1);
  const center = [P[0][0], minY, P[0][2]];
  const coords = P.map((p) => sub(p, center));
  const Q = coords.map((p) => [dot(right, p), -dot(up, p), dot(eye, p)]);
  const [xmin, xmax] = extent(Q, 0),
    [ymin, ymax] = extent(Q, 1);
  const frame = canvas(2000, 1400),
    { W, H } = frame;
  const scale = Math.min((0.865 * W) / (xmax - xmin), (0.82 * H) / (ymax - ymin));
  const screen = ([x, y, z]) => [W * 0.5 + scale * (x - (xmin + xmax) / 2), H * 0.487 + scale * (y - (ymin + ymax) / 2), z];
  const points = Q.map(screen);
  // A low-contrast cast shadow plus a smaller contact shadow.
  for (const [shift, blur, alpha] of [
    [0.37, 13, 0.13],
    [0, 6, 0.19],
  ]) {
    const mask = { W, H, rgb: Buffer.alloc(W * H) };
    const shadow = coords.map((p) => {
      const d = shift * Math.min(p[1], (0.45 * W) / scale);
      return screen([dot(right, p) + d, Math.sin(pitch) * (p[0] * sa + p[2] * ca - 0.72 * d), 0]);
    });
    for (const {
      t: [a, b, c],
    } of faces)
      raster(mask, shadow[a], shadow[b], shadow[c]);
    const data = await sharp(mask.rgb, { raw: { width: W, height: H, channels: 1 } })
      .blur(blur)
      .greyscale()
      .raw()
      .toBuffer();
    for (let i = 0; i < data.length; i++)
      if (data[i]) {
        const v = data[i] * alpha;
        frame.rgb[3 * i] -= v;
        frame.rgb[3 * i + 1] -= v * 0.93;
        frame.rgb[3 * i + 2] -= v * 0.85;
      }
  }
  const sun = unit([-0.78 * ca + 0.48 * sa, 1, 0.78 * sa + 0.48 * ca]);
  for (const face of faces) {
    const [a, b, c] = face.t;
    raster(frame, points[a], points[b], points[c], shade(face, sun));
  }
  await save(frame, filename);
}
// pos is the plan-space camera [east,north], elevation is ground in metres.
// Pano heading is clockwise from north. Tilt 90 is horizontal.
export async function renderStreet({ mesh, filename, pos, cam, elevation }) {
  const frame = canvas(2400, 1720, true),
    { W, H } = frame;
  const a = cam.heading * rad,
    b = ((cam.tilt ?? 90) - 90) * rad;
  const s = Math.sin(a),
    c = Math.cos(a),
    f = 1000 / Math.tan((cam.fov * rad) / 2);
  if (!Number.isFinite(elevation + pos[0] + pos[1] + a + b + f) || f <= 0) throw Error("Invalid camera");
  const right = [c, 0, s],
    forward = [s * Math.cos(b), Math.sin(b), -c * Math.cos(b)],
    up = cross(right, forward);
  const camera = [pos[0], elevation + 2.5, -pos[1]];
  const points = mesh.positions.map((p) => {
    const v = sub(p, camera);
    return [dot(right, v), dot(up, v), dot(forward, v)];
  });
  // looks-mark.mjs uses the vertical FOV of a 1600 x 1000 viewport,
  // cropped at (330,70) to 1200 x 860, here rendered at 2x.
  const project = ([x, y, d]) => [2 * (800 - 330) + (f * x) / d, H / 2 - (f * y) / d, 1 / d];
  const sun = unit([-0.72 * c - 0.5 * s, 1, -0.72 * s + 0.5 * c]);
  for (const face of triangles(mesh)) {
    const cut = [],
      near = 0.08;
    for (let j = 0; j < 3; j++) {
      const u = points[face.t[j]],
        v = points[face.t[(j + 1) % 3]];
      if (u[2] >= near) cut.push(project(u));
      if (u[2] >= near !== v[2] >= near) {
        const t = (near - u[2]) / (v[2] - u[2]);
        cut.push(project([u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1]), near]));
      }
    }
    for (let j = 2; j < cut.length; j++) raster(frame, cut[0], cut[j - 1], cut[j], shade(face, sun));
  }
  await save(frame, filename);
}
