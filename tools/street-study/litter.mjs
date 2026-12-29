// [Street study] Paints the ground under trees, seen straight from above: fallen leaves, strips of
// shed bark and twigs over dark soil. A study tool: nothing in the build reads its output.
//   node tools/street-study/litter.mjs <originals>/litter
//
// Writes <out>.color.png (colour, and height in alpha) and <out>.relief.png (slope to the right and
// up the picture, roughness, height), as ground.py packs its generated grounds. The tile is seamless: every piece
// wraps round the edges. The same seed paints the same picture. After the wood chips of
// pcomans/treasure-island (tools/bake_mulch_chips.mjs, MIT). Nothing is copied from a photograph:
// the pieces are of no one species, and what lies in any real wood is inferred.
import { N, periodic, rgb, rng, write } from "./painted.mjs";

const OUT = process.argv[2];
if (!OUT) throw new Error("usage: litter.mjs <output path without its ending>");
// The player's LAYERS holds the same size.
const TILE_M = 1.8;
const MM = (TILE_M * 1000) / N;
const SEED = 20261226;

const random = rng(SEED);
const between = (low, high) => low + (high - low) * random();
const gauss = () => (random() + random() + random() + random() - 2) / 0.577;

const crumbs = periodic(320, SEED + 1);
const clods = periodic(40, SEED + 2);
const drifts = periodic(5, SEED + 3);
const grain = periodic(64, SEED + 4);

const colour = new Float32Array(N * N * 3);
const height = new Float32Array(N * N);
const rough = new Float32Array(N * N).fill(0.97);
const SOIL = rgb(58, 47, 37);
for (let y = 0; y < N; y += 1) {
  for (let x = 0; x < N; x += 1) {
    const fine = crumbs((x / N) * 320, (y / N) * 320);
    const lump = clods((x / N) * 40, (y / N) * 40);
    const shade = 0.55 + 0.55 * fine + 0.45 * lump;
    const i = y * N + x;
    for (let c = 0; c < 3; c += 1) colour[i * 3 + c] = SOIL[c] * shade;
    height[i] = 0.05 * fine + 0.1 * lump;
  }
}

// Leaves: colour, spread, and the share at the top of the litter and at its bottom, where they rot.
const LEAVES = [
  [rgb(150, 116, 78), 0.16, 0.34, 0.12],
  [rgb(121, 84, 54), 0.18, 0.28, 0.24],
  [rgb(166, 145, 112), 0.14, 0.16, 0.04],
  [rgb(112, 108, 62), 0.16, 0.1, 0.02],
  [rgb(74, 55, 40), 0.18, 0.12, 0.58],
];
const BARK = [rgb(112, 91, 72), rgb(88, 67, 50), rgb(134, 116, 96)];
const TWIG = [rgb(76, 58, 44), rgb(100, 84, 68)];

/// Lays one bent piece: half its width at `along` from -1 to 1 comes from `outline`.
function lay({ x, y, turn, length, width, bow, lift, tilt, dome, outline, shade, tone, dull }) {
  const [ax, ay] = [Math.cos(turn), Math.sin(turn)];
  const reach = length / 2 + width + Math.abs(bow) + 2;
  for (let py = Math.floor(y - reach); py <= y + reach; py += 1) {
    for (let px = Math.floor(x - reach); px <= x + reach; px += 1) {
      const [dx, dy] = [px + 0.5 - x, py + 0.5 - y];
      const s = (dx * ax + dy * ay) / (length / 2);
      if (s < -1 || s > 1) continue;
      const half = Math.max(0.6, outline(s) * width * 0.5);
      const t = (-dx * ay + dy * ax - bow * (1 - s * s)) / half;
      if (t < -1 || t > 1) continue;
      const i = (((py % N) + N) % N) * N + (((px % N) + N) % N);
      const h = lift + tilt * s + dome * (1 - t * t);
      if (h < height[i] - 0.02) continue;
      const light = shade(s, t, half * t * MM);
      for (let c = 0; c < 3; c += 1) colour[i * 3 + c] = tone[c] * light;
      height[i] = h;
      rough[i] = dull;
    }
  }
}

const place = (keep) => {
  for (;;) {
    const at = { x: random() * N, y: random() * N, turn: random() * Math.PI * 2 };
    // Litter lies in drifts, thinner between them.
    if (keep > random() || drifts((at.x / N) * 5, (at.y / N) * 5) > random()) return at;
  }
};
const PIECES = Math.round(2500 * TILE_M * TILE_M);
for (let k = 0; k < PIECES; k += 1) {
  const depth = k / PIECES;
  const lift = 0.14 + 0.72 * depth + between(-0.05, 0.05);
  const roll = random();
  if (roll < 0.91) {
    let pick = random();
    const kind = LEAVES.find(([, , top, bottom]) => (pick -= bottom + (top - bottom) * depth) < 0) ?? LEAVES[4];
    const bright = Math.exp(gauss() * kind[1]);
    const warm = 1 + gauss() * 0.05;
    // Long curved leaves, short broad ones, and pieces of both.
    const long = random() < 0.58;
    const length = (long ? between(70, 150) : between(28, 62)) / MM;
    const width = (long ? between(11, 21) : between(14, 30)) / MM;
    const broken = random() < 0.3 ? between(0.1, 0.75) : 1;
    const curl = gauss() * 0.22;
    const offset = random() * 64;
    lay({
      ...place(0.35), length, width, lift, dull: between(0.62, 0.86),
      bow: long ? between(-0.13, 0.13) * length : gauss() * 0.04 * length,
      tilt: gauss() * 0.05, dome: between(-0.05, 0.08),
      tone: [kind[0][0] * bright * warm, kind[0][1] * bright, (kind[0][2] * bright) / warm],
      outline: (s) => (s > broken ? 0 : Math.max(0, 1 - Math.abs(s + 0.12) ** 2.2 / 1.15) ** 0.8),
      shade: (s, t) => {
        const rib = Math.abs(t) < 0.09 ? 1.22 : 1;
        const veins = 0.94 + 0.1 * Math.sin((s * 26 + Math.abs(t) * 5) * 2);
        return rib * veins * (1 + curl * t) * (0.84 + 0.32 * grain(offset + s * 5, offset + t * 3)) * (1 - 0.22 * Math.max(0, Math.abs(t) - 0.75) * 4);
      },
    });
  } else if (roll < 0.96) {
    const tone = BARK[Math.floor(random() * 3)].map((c) => c * Math.exp(gauss() * 0.05));
    const knots = Array.from({ length: 6 }, () => between(0.55, 1.05));
    const offset = random() * 64;
    lay({
      ...place(0.6), length: between(90, 340) / MM, width: between(9, 30) / MM, lift: lift + 0.05, dull: 0.9,
      bow: gauss() * 24 / MM, tilt: gauss() * 0.05, dome: 0.12, tone,
      outline: (s) => { const p = (s + 1) * 2.5; const i = Math.min(4, Math.floor(p)); return knots[i] + (knots[i + 1] - knots[i]) * (p - i); },
      shade: (s, t, mm) => { const f = grain(offset + mm / 1.7, offset + s * 3); return (f < 0.2 ? 0.55 : 0.72 + 0.5 * f) * (1 - 0.3 * Math.abs(t) ** 3); },
    });
  } else {
    const tone = TWIG[Math.floor(random() * 2)];
    lay({
      ...place(0.6), length: between(60, 260) / MM, width: between(2.2, 6.5) / MM, lift: lift + 0.1, dull: 0.92,
      bow: gauss() * 14 / MM, tilt: gauss() * 0.06, dome: 0.12, tone,
      outline: (s) => 1 - 0.35 * (s + 1) * 0.5,
      shade: (s, t) => 0.72 + 0.42 * (1 - t * t),
    });
  }
}

const mean = write(OUT, { colour, height, rough }, Math.round(7 / MM));
console.log(`litter: ${TILE_M} m, mean colour ${mean.map((c) => c.toFixed(4)).join(" ")}`);
