// [Street study] Paints bare earth, seen straight from above: packed soil with clods, grit and half buried
// stones. A study tool: nothing in the build reads its output.
//   node tools/street-study/earth.mjs <originals>/earth
//
// Writes what litter.mjs writes. It is painted pale and grey: the player gives each ground its own colour.
// Nothing is copied from a photograph, and what lies on any real ground is inferred.
import { N, periodic, rgb, rng, write } from "./painted.mjs";

const OUT = process.argv[2];
if (!OUT) throw new Error("usage: earth.mjs <output path without its ending>");
// The player's LAYERS holds the same size.
const TILE_M = 3;
const MM = (TILE_M * 1000) / N;
const SEED = 20261228;
const random = rng(SEED);
const between = (low, high) => low + (high - low) * random();

const crumbs = periodic(600, SEED + 1);
const lumps = periodic(130, SEED + 2);
const swells = periodic(11, SEED + 3);
const drifts = periodic(5, SEED + 4);
const bends = [periodic(37, SEED + 5), periodic(37, SEED + 6)];
const grain = periodic(256, SEED + 7);

const colour = new Float32Array(N * N * 3);
const height = new Float32Array(N * N);
const rough = new Float32Array(N * N).fill(0.55);
const SOIL = rgb(204, 205, 204);
for (let y = 0; y < N; y += 1) {
  for (let x = 0; x < N; x += 1) {
    // Bent, so that the noise shows no rows.
    const [u, v] = [x / N, y / N];
    const [a, b] = bends.map((bend) => (bend(u * 37, v * 37) - 0.5) / 45);
    const at = (noise, cells) => noise((u + a) * cells, (v + b) * cells);
    const [fine, lump, swell] = [at(crumbs, 600), at(lumps, 130), at(swells, 11)];
    const i = y * N + x;
    const shade = 0.5 + 0.3 * fine + 0.22 * lump + 0.3 * swell;
    for (let c = 0; c < 3; c += 1) colour[i * 3 + c] = SOIL[c] * shade;
    height[i] = 0.06 * fine + 0.12 * lump + 0.2 * swell;
  }
}

/// Lays one lump with straight sides from corner to corner, sunk into what lies there. Sizes are in millimetres.
function lay(x, y, size, sunk, tone) {
  const half = size / 2 / MM;
  const [turn, flat, tilt] = [random() * Math.PI, between(0.6, 1), between(-0.3, 0.3)];
  const [ax, ay, offset] = [Math.cos(turn), Math.sin(turn), random() * 256];
  const sides = 5 + Math.floor(random() * 3);
  const corners = Array.from({ length: sides }, () => between(0.62, 1));
  const reach = Math.ceil(half) + 1;
  const ground = height[Math.floor(y) * N + Math.floor(x)];
  for (let py = Math.floor(y) - reach; py <= y + reach; py += 1) {
    for (let px = Math.floor(x) - reach; px <= x + reach; px += 1) {
      const [dx, dy] = [px + 0.5 - x, py + 0.5 - y];
      const [s, t] = [(dx * ax + dy * ay) / half, (dy * ax - dx * ay) / half / flat];
      const around = ((Math.atan2(t, s) / (2 * Math.PI) + 1) % 1) * sides;
      const a = Math.floor(around) % sides;
      const edge = corners[a] + (corners[(a + 1) % sides] - corners[a]) * (around - Math.floor(around));
      const out = Math.hypot(s, t) / edge;
      if (out >= 1) continue;
      const h = ground + (size / 60) * (Math.sqrt(1 - out ** 3) * (1 + tilt * s) - sunk);
      const i = (((py % N) + N) % N) * N + (((px % N) + N) % N);
      if (h < height[i]) continue;
      const light = 0.78 + 0.34 * grain(offset + (dx * MM) / 5, offset + (dy * MM) / 5);
      for (let c = 0; c < 3; c += 1) colour[i * 3 + c] = tone[c] * light;
      height[i] = h;
    }
  }
}

// Crumbs and clods of the soil itself, loose in some places and trodden flat in others.
for (let k = 0; k < 5200 * TILE_M * TILE_M; k += 1) {
  const [x, y] = [random() * N, random() * N];
  if (drifts((x / N) * 5, (y / N) * 5) < between(0.1, 0.8)) continue;
  const bright = between(0.94, 1.14);
  lay(x, y, Math.min(48, 7 * (1 - random()) ** -0.42), between(0.35, 0.8), SOIL.map((c) => c * bright));
}
// Grit and stones, the largest a fist.
const STONES = [rgb(232, 228, 221), rgb(220, 220, 220), rgb(226, 214, 202), rgb(204, 204, 207), rgb(240, 238, 234)];
for (let k = 0; k < 1500 * TILE_M * TILE_M; k += 1) {
  const bright = between(0.8, 1.12);
  const tone = STONES[Math.floor(random() * STONES.length)].map((c) => c * bright);
  lay(random() * N, random() * N, Math.min(80, 6 * (1 - random()) ** -0.5), between(0.25, 0.75), tone);
}

// Kept so that packed ground lies at about 0.65, as the player's sums on ragged edges take it.
const mean = write(OUT, { colour, height, rough }, Math.round(2 / MM), (h) => Math.max(0, Math.min(1, 0.51 + 0.6 * h)));
console.log(`earth: ${TILE_M} m, mean colour ${mean.map((c) => c.toFixed(4)).join(" ")}`);
