// Three-storey slabs with open stairs recessed into the street elevation.
import { checked, edge, frontage, windowBay, flight, trim, rail } from "../kit/frontage.mjs";

export const name = "stair-slab";
export const version = 1;
export function readConfig(input, fail) {
  return {
    ...checked(
      input,
      {
        front: edge,
        stairs: (a) =>
          Array.isArray(a) && a.length > 0 && a.every((x, i) => Number.isFinite(x) && (i ? x - a[i - 1] > 8 : x > 2.5)),
      },
      fail,
    ),
    listed: [],
  };
}
export function generate(c, site) {
  const kit = frontage(site, c.front, "stair-slab.mjs");
  const { points, wall, solid, box, frame, volumes } = kit;
  const W = wall(0),
    H = 3.6,
    wallColour = "painted_smooth.18",
    dark = "painted_smooth.8";
  if (W.L - c.stairs.at(-1) < 8 || points.some((p) => p[1] < -0.05))
    throw Error(site.key + ": stairs need a clear front elevation");
  const outline = [points[0]];
  for (const [i, s] of c.stairs.entries()) {
    outline.push([s - 2.45, 0], [s - 2.45, 2.96], [s + 2.45, 2.96], [s + 2.45, 0]);
    const stairs = solid("stair-" + i, "none", c.ev);
    const side = kit.wallAxes([s - 2.45, 0], [s - 2.45, 2.96]);
    for (let j = 0; j < 2; j++) {
      const z = j * H;
      flight(kit, stairs, side, 0.25, 1.13, 3.84, 2.8, z, H / 2, trim);
      const opposite = kit.wallAxes([s + 2.45, 2.96], [s + 2.45, 0]);
      flight(kit, stairs, opposite, 0.22, 1.16, 3.84, 2.8, z + H / 2, H / 2, trim);
      stairs.shell(trim, box(W, s - 2.46, s - 1.4, -2.94, -0.04, z + H / 2 - 0.16, z + H / 2 + 0.005));
      stairs.shell(trim, box(W, s + 1.4, s + 2.46, -2.94, -0.05, z + H - 0.16, z + H + 0.005));
    }
    for (let j = 0; j < 3; j++) stairs.shell(dark, box(W, s + 1.42, s + 2.39, -2.98, -2.91, j * H + 0.01, j * H + 2.33));
    stairs.store();
  }
  volumes.push({
    id: "block",
    kind: "prism",
    plan: { polygon: outline.concat(points.slice(1)) },
    z: [0, 3 * H],
    swatch: wallColour,
    ev: c.ev,
  });
  volumes.push({ id: "cap", kind: "prism", plan: { polygon: points }, z: [3 * H, 3 * H + 0.18], swatch: "roof.0", ev: c.ev });
  for (let i = 0; i < points.length; i++) {
    const w = wall(i);
    const face = solid("grid-" + i, "none", i ? "guess: wing bays repeat the front module" : c.ev);
    const runs = i
      ? [[0, w.L]]
      : [0, ...c.stairs.map((s) => s + 2.45)].map((x, j) => [x, j < c.stairs.length ? c.stairs[j] - 2.45 : w.L]);
    for (const [a, b] of runs) {
      if (b - a < 1) continue;
      const bays = Math.max(1, Math.round((b - a) / 5.35)),
        pitch = (b - a) / bays;
      face.shell(trim, box(w, a + 0.02, a + 0.22, -0.02, 0.39, 0.012 + i * 0.002, H * 3 + 0.14 - i * 0.002));
      for (let level = 0; level < 3; level++) {
        const z = H * level;
        face.shell(trim, box(w, a + 0.01, b - 0.01, -0.03, 0.38, z + H - 0.17 - i * 0.002, z + H + 0.03 - i * 0.002));
        for (let j = 0; j < bays; j++) {
          if (j % 5 === 1) continue;
          const s = a + pitch * (j + 0.5),
            width = pitch * 0.74;
          if (level === 0 && j % 5 === 2) {
            face.shell(dark, box(w, s - 1.12, s + 1.12, -0.01, 0.05, 0.02, 2.42));
            face.shell(trim, box(w, s - 0.025, s + 0.025, 0.01, 0.09, 0.03, 2.44));
          } else {
            windowBay(kit, face, w, s, width, z + 1.17, z + 2.81, 4, rail);
            face.shell(rail, box(w, s - width / 2 + 0.019, s + width / 2 - 0.019, 0.008, 0.051, z + 1.85, z + 1.91));
          }
        }
      }
    }
    face.store();
  }
  return { frame, volumes };
}
