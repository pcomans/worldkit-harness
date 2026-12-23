// Two-level terraces with projecting opaque entry enclosures, a horizontal
// belt and a continuous wall plane. Every long front run fits whole bays.
import { checked, edge, colour, between, frontage, windowBay, trim } from "../kit/frontage.mjs";

export const name = "screened-row";
export const version = 1;
export function readConfig(input, fail) {
  return {
    ...checked(input, { front: edge, wall_m: between(5, 6.5), door: colour, screen: colour, siding: colour, roof: colour }, fail),
    listed: [],
  };
}

export function generate(c, site) {
  const kit = frontage(site, c.front, "screened-row.mjs");
  const { points, wall, solid, box, volumes, frame } = kit;
  const h = c.wall_m;
  if (wall(0).L < 12) throw Error(site.key + ": expected the long entry elevation");
  volumes.push({ kind: "prism", id: "terrace", plan: { polygon: points }, swatch: c.siding, z: [0, h], ev: c.ev });
  const guess = "guess: other elevations follow the street window rhythm";
  for (let i = 0; i < points.length; i++) {
    const W = wall(i),
      length = W.L;
    if (length < 8) continue;
    const front = W.t[0] > 0.97,
      rear = W.t[0] < -0.97;
    const face = solid("face-" + i, "none", front ? c.ev : guess);
    face.shell(trim, box(W, 0.012, length - 0.012, -0.01, 0.064, 2.68, 2.79));
    if (!front && !rear) {
      windowBay(kit, face, W, length * 0.32, 1.09, h - 1.65, h - 0.57);
      face.store();
      continue;
    }
    const count = Math.round(length / 13.8),
      pitch = length / count;
    if (!count || pitch < 11 || pitch > 20) throw Error(site.key + ": unsupported bay width " + pitch);
    const screens = front ? solid("screen-" + i, "none", c.ev) : null;
    for (let j = 0; j < count; j++) {
      const x = (j + 0.5) * pitch;
      windowBay(kit, face, W, x - pitch * 0.28, 1.42, h - 1.32, h - 0.42);
      windowBay(kit, face, W, x + pitch * 0.2, 2.37, h - 1.75, h - 0.42, 3);
      windowBay(kit, face, W, x - pitch * 0.29, 1.52, 0.94, 2.13);
      windowBay(kit, face, W, x + pitch * 0.24, 2.07, 0.78, 2.13, 3);
      if (!front) continue;
      face.shell(c.door, box(W, x - 1.86, x - 0.87, -0.03, 0.045, 0.02, 2.13));
      face.shell(trim, kit.ringTris(W, x - 1.95, x - 0.78, 0.01, 2.22, 0.095, -0.02, 0.08));
      const a = x - 0.55,
        b = x + pitch * 0.34;
      screens.shell(c.screen, box(W, a, b, 1.21, 1.34, 0.012, 1.84));
      for (const s of [a + 0.06, b - 0.06]) {
        screens.shell(c.screen, box(W, s - 0.045, s + 0.045, -0.02, 1.28, 0.006, 2.08));
        screens.shell(trim, box(W, s - 0.066, s + 0.066, 0.01, 1.31, 2.07, 2.14));
      }
      screens.shell(trim, box(W, a - 0.03, b + 0.03, 1.2, 1.37, 2.065, 2.17));
    }
    face.store();
    screens?.store();
    if (!front) continue;
    // Match the rear segment across the middle of this run.
    const x = points[i][0] + length / 2;
    const back = points.find((p, k) => p[0] >= x && points[(k + 1) % points.length][0] < x && wall(k).t[0] < -0.97);
    const depth = back?.[1] - points[i][1];
    if (!(depth > 8 && depth < 13)) throw Error(site.key + ": no corresponding rear wall for run " + i);
    const roof = solid("roof-" + i, "bounds", c.ev);
    const eave = 0.29,
      ridge = h + 0.76,
      z = h - 0.045 - i * 0.002;
    const tris = kit.prismU(
      [
        [-depth - eave, z],
        [eave, z],
        [eave, z + 0.16],
        [-depth / 2, ridge],
        [-depth - eave, z + 0.16],
      ],
      -0.23,
      length + 0.23,
    );
    roof.shell(
      (n) => (n[2] > 0.5 ? c.roof : trim),
      tris.map((t) => t.map(([s, d, z]) => W.at(s, d, z))),
    );
    roof.store();
  }
  return { frame, volumes };
}
