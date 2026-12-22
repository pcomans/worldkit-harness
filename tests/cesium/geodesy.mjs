// A reference for the translated geodesy tests (PHP-241): CesiumJS's own
// WGS84 conversions, translated line for line from CesiumJS 1.148
// (packages/core/Source/Ellipsoid.js: geodeticSurfaceNormalCartographic,
// geodeticSurfaceNormal, cartographicToCartesian, cartesianToCartographic;
// packages/core/Source/scaleToGeodeticSurface.js; Math.equalsEpsilon;
// Axis.Y_UP_TO_Z_UP). Apache License 2.0, Copyright 2011-2026 CesiumJS
// Contributors (its text: tests/cesium/LICENSE). Our writer has its own
// code; this is what it is checked against, and
// tests/cesium-geodesy.test.mjs checks this reference against the values
// Cesium's specs hold (from STK).

export const WGS84 = Object.freeze({ a: 6378137.0, b: 6356752.3142451793 });
const R2 = [WGS84.a ** 2, WGS84.a ** 2, WGS84.b ** 2];
const ONE_OVER_R = [1 / WGS84.a, 1 / WGS84.a, 1 / WGS84.b];
const ONE_OVER_R2 = R2.map((r) => 1 / r);
const CENTER_TOLERANCE_SQUARED = 0.1; // CesiumMath.EPSILON1
const EPSILON12 = 1e-12;

const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const norm = (u) => {
  const m = Math.hypot(...u);
  return u.map((c) => c / m);
};

/** Ellipsoid.geodeticSurfaceNormalCartographic (radians). */
export function normalCartographic(lon, lat) {
  const c = Math.cos(lat);
  return norm([c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)]);
}

/** Ellipsoid.geodeticSurfaceNormal (undefined at the centre). */
export function normalCartesian(p) {
  if (p.every((c) => Math.abs(c) <= 1e-14)) return undefined;
  return norm(p.map((c, i) => c * ONE_OVER_R2[i]));
}

/** Ellipsoid.cartographicToCartesian (radians, metres). */
export function toCartesian(lon, lat, h) {
  const n = normalCartographic(lon, lat);
  const k = n.map((c, i) => c * R2[i]);
  const gamma = Math.sqrt(dot(n, k));
  return k.map((c, i) => c / gamma + n[i] * h);
}

/** scaleToGeodeticSurface (undefined when it does not converge at the centre). */
export function scaleToSurface(p) {
  const [x2, y2, z2] = p.map((c, i) => c * c * ONE_OVER_R[i] * ONE_OVER_R[i]);
  const squaredNorm = x2 + y2 + z2;
  const ratio = Math.sqrt(1 / squaredNorm);
  const intersection = p.map((c) => c * ratio);
  if (squaredNorm < CENTER_TOLERANCE_SQUARED) return Number.isFinite(ratio) ? intersection : undefined;
  const gradient = intersection.map((c, i) => c * ONE_OVER_R2[i] * 2);
  let lambda = ((1 - ratio) * Math.hypot(...p)) / (0.5 * Math.hypot(...gradient));
  let correction = 0;
  let func;
  let m;
  do {
    lambda -= correction;
    m = ONE_OVER_R2.map((o) => 1 / (1 + lambda * o));
    func = x2 * m[0] ** 2 + y2 * m[1] ** 2 + z2 * m[2] ** 2 - 1;
    const denominator = x2 * m[0] ** 3 * ONE_OVER_R2[0] + y2 * m[1] ** 3 * ONE_OVER_R2[1] + z2 * m[2] ** 3 * ONE_OVER_R2[2];
    correction = func / (-2 * denominator);
  } while (Math.abs(func) > EPSILON12);
  return p.map((c, i) => c * m[i]);
}

/** Ellipsoid.cartesianToCartographic: { lon, lat (radians), h } or undefined. */
export function toCartographic(p) {
  const s = scaleToSurface(p);
  if (!s) return undefined;
  const n = normalCartesian(s);
  if (!n) return undefined;
  const d = p.map((c, i) => c - s[i]);
  return { lon: Math.atan2(n[1], n[0]), lat: Math.asin(n[2]), h: Math.sign(dot(d, p)) * Math.hypot(...d) };
}

/** CesiumMath.equalsEpsilon(left, right, relative, absolute = relative). */
export function equalsEpsilon(left, right, relative, absolute = relative) {
  const diff = Math.abs(left - right);
  return diff <= absolute || diff <= relative * Math.max(Math.abs(left), Math.abs(right));
}

/** 3D Tiles' turn of glTF's y-up to z-up (Axis.Y_UP_TO_Z_UP): (x, y, z) -> (x, −z, y). */
export const yUpToZUp = ([x, y, z]) => [x, -z, y];

/** A column-major 4x4's column k (0..3) as three numbers. */
export const column = (m, k) => [m[4 * k], m[4 * k + 1], m[4 * k + 2]];
