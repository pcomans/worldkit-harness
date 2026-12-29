// [Street study] What the painted grounds share: chance, noise that repeats, and packing a picture the way
// ground.py packs its generated grounds. The same seed paints the same picture.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

/// The side of the finished picture. It is painted at twice the size, then averaged, for clean edges.
const SIZE = 1024;
const SUPER = 2;
export const N = SIZE * SUPER;

export function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const linear = (c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const srgb = (v) => Math.max(0, Math.min(255, Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))));
export const rgb = (...c) => c.map(linear);

// Noise that repeats after `period` cells.
export function periodic(period, seed) {
  const next = rng(seed);
  const cells = Float32Array.from({ length: period * period }, next);
  const at = (i, j) => cells[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
  return (x, y) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [f, g] = [x - i, y - j];
    const [u, v] = [f * f * (3 - 2 * f), g * g * (3 - 2 * g)];
    const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

// A gap is darker the deeper it lies below what is round it. No sun is painted in.
function highest(field, radius) {
  let from = field;
  for (const step of [1, N]) {
    const to = new Float32Array(N * N);
    for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) {
      let most = -1;
      for (let d = -radius; d <= radius; d += 1) {
        const i = step === 1 ? y * N + ((x + d + N) % N) : ((y + d + N) % N) * N + x;
        if (from[i] > most) most = from[i];
      }
      to[y * N + x] = most;
    }
    from = to;
  }
  return from;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const frame = Buffer.alloc(8);
  frame.writeUInt32BE(data.length, 0);
  frame.writeUInt32BE(crc32(body), 4);
  return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
}

/// Writes <out>.color.png (colour, and height in alpha) and <out>.relief.png (slope to the right and up the
/// picture, roughness, height). Gaps are shaded by what stands within `reach` of them. `lies` turns a height,
/// and the lowest and highest there are, into what is kept of it. Returns the mean colour.
export function write(out, { colour, height, rough }, reach, lies = (h, low, high) => (h - low) / (high - low)) {
  const around = highest(height, reach);
  const small = new Float32Array(SIZE * SIZE * 5);
  let [low, high] = [Infinity, -Infinity];
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const o = (y * SIZE + x) * 5;
    for (let v = 0; v < SUPER; v += 1) for (let u = 0; u < SUPER; u += 1) {
      const i = (y * SUPER + v) * N + x * SUPER + u;
      const cavity = Math.max(0.3, 1 - 1.15 * Math.max(0, around[i] - height[i]));
      for (let c = 0; c < 3; c += 1) small[o + c] += (colour[i * 3 + c] * cavity) / SUPER ** 2;
      small[o + 3] += height[i] / SUPER ** 2;
      small[o + 4] += rough[i] / SUPER ** 2;
    }
    low = Math.min(low, small[o + 3]);
    high = Math.max(high, small[o + 3]);
  }
  const pictures = { color: Buffer.alloc(SIZE * SIZE * 4), relief: Buffer.alloc(SIZE * SIZE * 4) };
  const mean = [0, 0, 0];
  const lie = (x, y) => small[(((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 5 + 3];
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const [i, o] = [(y * SIZE + x) * 5, (y * SIZE + x) * 4];
    for (let c = 0; c < 3; c += 1) {
      pictures.color[o + c] = srgb(small[i + c]);
      mean[c] += small[i + c] / SIZE ** 2;
    }
    const h = Math.round(255 * lies(small[i + 3], low, high));
    pictures.color[o + 3] = h;
    const slope = (a, b) => Math.max(-0.85, Math.min(0.85, (a - b) * 1.6));
    const [nx, ny] = [slope(lie(x - 1, y), lie(x + 1, y)), slope(lie(x, y + 1), lie(x, y - 1))];
    pictures.relief.set([Math.round((nx * 0.5 + 0.5) * 255), Math.round((ny * 0.5 + 0.5) * 255), Math.round(small[i + 4] * 255), h], o);
  }
  for (const [name, pixels] of Object.entries(pictures)) {
    const head = Buffer.alloc(13);
    head.writeUInt32BE(SIZE, 0);
    head.writeUInt32BE(SIZE, 4);
    head.set([8, 6, 0, 0, 0], 8);
    const rows = Buffer.alloc(SIZE * (SIZE * 4 + 1));
    for (let y = 0; y < SIZE; y += 1) pixels.copy(rows, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
    writeFileSync(`${out}.${name}.png`, Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
    ]));
  }
  return mean;
}
