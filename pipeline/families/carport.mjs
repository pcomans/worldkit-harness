// Explicitly placed parking shelters. A mapped canopy is the rectangular
// projection between two wall segments. Its end edge faces the street.
import { checked, edge, trim, rail } from "../kit/frontage.mjs";
import { shells } from "../kit/shells.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const source =
  "pipeline/families/carport.mjs sha256:" +
  createHash("sha256")
    .update(readFileSync(new URL(import.meta.url)))
    .digest("hex");
export function readCarport(input, fail, path) {
  const rules = { kind: (k) => k === "carport", edge, roof: (r) => ["flat", "gable"].includes(r) };
  return checked(input, rules, fail, path);
}

export function projectCarports(attachments, row, points, key) {
  const n = points.length;
  const edges = new Set();
  return attachments.map((a) => {
    const i = Number(a.edge.slice(1));
    const error = (why) => {
      throw Error(key + ": carport " + a.edge + ": " + why);
    };
    if (edges.has(i)) error("duplicate attachment");
    edges.add(i);
    if (i >= n) error("edge missing");
    const W = shells(key, [], source).wallAxes(points[i], points[(i + 1) % n]);
    if (!row.front.some(([lo, hi]) => (lo + 2) % n === i && (i + 2) % n === hi))
      error("expected a projection between two front wall segments");
    const legs = [points[(i + n - 1) % n], points[(i + 2) % n]];
    const depths = legs.map((p, k) => {
      const q = points[(i + k) % n],
        dx = q[0] - p[0],
        dy = q[1] - p[1];
      if (Math.abs(dx * W.t[0] + dy * W.t[1]) > 0.45) error("side returns must be square");
      return dx * W.n[0] + dy * W.n[1];
    });
    if (depths.some((d) => d < 3 || d > 11) || Math.abs(depths[0] - depths[1]) > 0.5) error("expected matching outward returns");
    return { ...a, W, s: [0, W.L], offset_m: -Math.min(...depths) + 0.25, depth_m: Math.min(...depths) - 0.25 };
  });
}

export function drawCarports(key, volumes, ports) {
  const { solid, box, boxTris, prismU } = shells(key, volumes, source);
  ports.forEach(({ W, s: [a, b], offset_m: d, depth_m: length, roof, ev }, i) => {
    const mesh = solid("carport-" + i, "none", ev);
    const end = d + length,
      centre = (a + b) / 2,
      h = 2.43;
    const spans = Math.max(1, Math.round((b - a) / 7));
    for (let j = 0; j <= spans; j++) {
      const x = a + 0.18 + ((b - a - 0.36) * j) / spans;
      for (const y of [d + 0.32, end - 0.32]) mesh.shell(rail, box(W, x - 0.065, x + 0.065, y - 0.065, y + 0.065, 0, h + 0.025));
      mesh.shell(trim, box(W, x - 0.084, x + 0.084, d + 0.04, end - 0.04, h - 0.14, h + 0.04));
    }
    if (roof === "flat") mesh.shell(trim, box(W, a, b, d, end, h, h + 0.2));
    else {
      const rise = Math.min(1.45, (b - a) * 0.16);
      for (const [x, y, z, t] of [
        [a, centre, h, h + rise],
        [centre, b, h + rise, h],
      ]) {
        mesh.shell(
          trim,
          boxTris((j, k, l) =>
            W.at(j ? y + 0.004 : x - 0.004, k ? end + (x === a ? 0.002 : 0) : d - (x === a ? 0.002 : 0), (j ? t : z) + l * 0.16),
          ),
        );
      }
      for (const e of [d + 0.01, end - 0.12]) {
        const face = prismU(
          [
            [a + 0.015, h - 0.012],
            [b - 0.015, h - 0.012],
            [centre, h + rise + 0.03],
          ],
          e,
          e + 0.11,
        );
        mesh.shell(
          trim,
          face.map((t) => t.map(([y, x, z]) => W.at(x, y, z))),
        );
      }
    }
    mesh.store();
  });
}
