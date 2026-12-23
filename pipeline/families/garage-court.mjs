// Two triple garages flanking an open court with stairs to the upper landings.
import { checked, colour, between, edge, frontage, windowBay, flight, trim, rail } from "../kit/frontage.mjs";

export const name = "garage-court";
export const version = 1;
export function readConfig(input, fail) {
  const config = checked(
    input,
    {
      front: edge,
      wall_m: between(5, 7),
      rise_m: between(0.35, 2),
      roof: colour,
      siding: colour,
      garage: colour,
      trim: colour,
      shutters: (x) => typeof x === "boolean",
    },
    fail,
  );
  return { ...config, listed: [] };
}

export function generate(c, site) {
  if (site.outline.length !== 12) throw Error(site.key + ": expected a 12-edge garage court");
  const kit = frontage(site, c.front, "garage-court.mjs");
  const { points: p, wall, solid, box, volumes, frame } = kit;
  const h = c.wall_m,
    floor = h * 0.47;
  const guess = "guess: returns and rear use the front opening rhythm";
  if (
    wall(0).L < 9 ||
    wall(4).L < 9 ||
    wall(2).L < 6 ||
    p[2][1] < 5 ||
    p[3][1] - p[4][1] < 5 ||
    p[3][0] <= p[2][0] ||
    p[8][1] <= p[7][1] ||
    p[9][1] <= p[10][1]
  )
    throw Error(site.key + ": expected projecting wings flanking a recessed court and rear extension");
  // Rear loggias over recessed patios. Their rhythm is inferred on
  // unphotographed returns from the examples with a clear rear elevation.
  const rear = wall(8);
  const patios = [rear.L * 0.23, rear.L * 0.77];
  const shell = p.slice(0, 9);
  const balconies = solid("loggias", "none", "guess: twin rear recesses and rails by family rule");
  for (const x of patios) {
    const a = x - 2.05,
      b = x + 2.05;
    for (const [s, d] of [
      [a, 0],
      [a, -1.37],
      [b, -1.37],
      [b, 0],
    ])
      shell.push(rear.at(s, d, 0).slice(0, 2));
    balconies.shell(c.trim, box(rear, a - 0.015, b + 0.015, -1.38, 0.017, floor - 0.19, floor));
    for (const z of [0, floor]) {
      balconies.shell(c.garage, box(rear, a + 0.003, b - 0.003, -1.39, -1.35, z + 0.011, z + floor - 0.012));
      balconies.shell(rail, box(rear, x - 1.1, x - 0.18, -1.36, -1.33, z + 0.025, z + 2.07));
      balconies.shell("glass.0", box(rear, x + 0.13, x + 1.28, -1.36, -1.31, z + 0.91, z + 2.06));
    }
    for (let j = 0; j < 19; j++) {
      const s = a + 0.07 + (j * (b - a - 0.14)) / 18;
      balconies.shell(rail, box(rear, s - 0.018, s + 0.018, -0.078, -0.033, floor - 0.01, floor + 1));
    }
    balconies.shell(rail, box(rear, a - 0.01, b + 0.01, -0.104, -0.016, floor + 0.982, floor + 1.045));
  }
  balconies.store();
  shell.push(...p.slice(9));
  volumes.push({ kind: "prism", id: "house", plan: { polygon: shell }, z: [0, h], swatch: c.siding, ev: c.ev });
  const roof = c.roof;
  // The cross roof over the link meets the inner slopes of the two gables.
  const link = solid("link", "plan", c.ev);
  const back = Math.max(p[8][1], p[9][1]) + 0.32;
  link.shell(
    roof,
    kit.prismU(
      [
        [p[2][1] - 0.35, h - 0.06],
        [back, h - 0.06],
        [back, h + 0.1],
        [(back + p[2][1]) / 2, h + c.rise_m * 0.75],
        [p[2][1] - 0.35, h + 0.1],
      ],
      p[9][0] - 0.32,
      p[8][0] + 0.32,
    ),
  );
  link.store();
  for (const i of [0, 4]) {
    const W = wall(i),
      length = W.L,
      half = length / 2,
      bay = length / 3;
    const top = solid("wing-" + i, "plan", c.ev);
    const depth = (i === 0 ? p[11][1] : p[6][1]) - p[i][1] + 0.3;
    const a = -0.36,
      b = length + 0.36;
    const gable = kit.prismU(
      [
        [a, h - 0.045],
        [b, h - 0.045],
        [b, h + 0.15],
        [half, h + c.rise_m],
        [a, h + 0.15],
      ],
      -depth,
      0.32,
    );
    top.shell(
      (n) => (n[2] > 0.45 ? roof : c.trim),
      gable.map((t) => t.map(([d, s, z]) => W.at(s, d, z))),
    );
    top.store();
    const face = solid("wing-face-" + i, "none", c.ev);
    face.shell(c.trim, box(W, -0.04, length + 0.04, -0.01, 0.18, floor - 0.12, floor + 0.04));
    for (let j = 0; j < 3; j++) {
      const x = bay * (j + 0.5),
        w = bay * 0.84;
      face.shell(c.trim, kit.ringTris(W, x - w / 2 - 0.1, x + w / 2 + 0.1, 0.012, floor - 0.15, 0.115, -0.02, 0.143));
      face.shell(c.garage, box(W, x - w / 2, x + w / 2, -0.03, 0.038, 0.01, floor - 0.22));
      for (let k = 1; k <= 4; k++) {
        const z = ((floor - 0.26) * k) / 5;
        face.shell(c.trim, box(W, x - w / 2 + 0.05, x + w / 2 - 0.05, 0.032, 0.051, z, z + 0.027));
      }
      windowBay(kit, face, W, x, 1.67, floor + 1.03, h - 0.5);
      if (c.shutters)
        for (const s of [-1, 1]) {
          const at = x + s * 1.13;
          face.shell(c.trim, box(W, at - 0.17, at + 0.17, -0.008, 0.052, floor + 0.97, h - 0.44));
        }
    }
    face.store();
  }
  const W = wall(2);
  for (const side of [0, 1]) {
    const x = side ? W.L - 1.47 : 0.1;
    const stairs = solid("flight-" + side, "none", c.ev);
    stairs.shell(c.trim, box(W, x - 0.05, x + 1.32, -0.025, 1.202, floor - 0.18, floor + 0.003));
    flight(kit, stairs, W, x, 1.28, 5.39, 4.19, 0, floor, c.trim);
    stairs.shell(rail, box(W, x + 0.16, x + 1.16, -0.015, 0.039, floor + 0.005, floor + 2.07));
    const s = side ? W.L * 0.65 : W.L * 0.35;
    for (const z of [0, floor]) windowBay(kit, stairs, W, s, 1.55, z + 0.85, z + 2.08);
    stairs.store();
  }
  const sides = solid("returns", "none", guess);
  for (const i of [5, 8, 11]) {
    const w = wall(i),
      count = Math.floor(w.L / 4);
    if (i === 8) {
      for (const s of [-1.44, 1.44]) for (const z of [0, floor]) windowBay(kit, sides, w, w.L / 2 + s, 1.45, z + 1, z + 2.12);
      continue;
    }
    for (let j = 0; j < count; j++)
      for (const z of [0, floor]) windowBay(kit, sides, w, (w.L * (j + 0.5)) / count, 1.66, z + 1, z + 2.12);
  }
  sides.store();
  return { frame, volumes };
}
