// [Street study] Bakes the wave tile of the player's moving water (player/src/water.wesl): 64
// moments of a looping, seamless 128 x 128 tile of wind waves, as an 8 x 8 sheet. A study tool:
// nothing in the build reads its output.
//   node tools/street-study/waves.mjs <streets folder>/waves.png
//
// The tile is a sum of deep-water waves on its own integer lattice, each a whole number of
// cycles a loop, so it wraps in space and time. The shader repeats SIZE, FRAMES, CLIP, the loop
// times that follow from BAND and LOOP_CYCLES, and the printed `mip_retained`: change both.
// Red and green hold the slope along x and z, blue the height, alpha how sharp the crest is.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const SIZE = 128;
const FRAMES = 64;
const ATLAS_COLUMNS = 8;
const BAND = [4, 11.3];
const LOOP_CYCLES = 6;
const SPREAD_S = 3;
const CLIP = 3;
const SEED = 20261107;

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The wave set: [{nx, nz, cycles, amplitude, phase}], phase in table steps.
function waveSet() {
  const random = rng(SEED);
  const waves = [];
  const reach = Math.ceil(BAND[1]);
  for (let nz = -reach; nz <= reach; nz += 1) {
    for (let nx = -reach; nx <= reach; nx += 1) {
      const n = Math.hypot(nx, nz);
      if (n < BAND[0] || n > BAND[1]) continue;
      const angle = Math.atan2(nz, nx);
      const spread = Math.pow(Math.cos(angle / 2), 2 * SPREAD_S);
      // Elevation spectrum ~ k^-4 per unit area (k^-3 per unit k): amplitude ~ k^-2.
      const amplitude = Math.pow(n, -2) * Math.sqrt(spread) * Math.sqrt(-2 * Math.log(1 - random()));
      const phase = Math.floor(random() * SIZE);
      const cycles = Math.round(LOOP_CYCLES * Math.sqrt(n / BAND[0]));
      if (amplitude > 0) waves.push({ nx, nz, cycles, amplitude, phase });
    }
  }
  return waves;
}

// Raw height, slopes and crest (minus the Laplacian) for every frame, as Float32Arrays.
function bakeFields(waves) {
  const count = SIZE * SIZE * FRAMES;
  const height = new Float32Array(count);
  const slopeX = new Float32Array(count);
  const slopeZ = new Float32Array(count);
  const crest = new Float32Array(count);
  const cos = new Float64Array(SIZE);
  const sin = new Float64Array(SIZE);
  for (let k = 0; k < SIZE; k += 1) {
    cos[k] = Math.cos((2 * Math.PI * k) / SIZE);
    sin[k] = Math.sin((2 * Math.PI * k) / SIZE);
  }
  const timeStep = SIZE / FRAMES;
  for (const wave of waves) {
    const tau = 2 * Math.PI;
    const a = wave.amplitude;
    const gx = -a * tau * wave.nx;
    const gz = -a * tau * wave.nz;
    const lap = a * tau * tau * (wave.nx * wave.nx + wave.nz * wave.nz);
    for (let f = 0; f < FRAMES; f += 1) {
      const shift = ((wave.phase - wave.cycles * f * timeStep) % SIZE + SIZE * FRAMES) % SIZE;
      const base = f * SIZE * SIZE;
      for (let j = 0; j < SIZE; j += 1) {
        const row = base + j * SIZE;
        let index = ((wave.nz * j + shift) % SIZE + SIZE) % SIZE;
        const stepX = ((wave.nx % SIZE) + SIZE) % SIZE;
        for (let i = 0; i < SIZE; i += 1) {
          const c = cos[index];
          const s = sin[index];
          height[row + i] += a * c;
          slopeX[row + i] += gx * s;
          slopeZ[row + i] += gz * s;
          crest[row + i] += lap * c;
          index += stepX;
          if (index >= SIZE) index -= SIZE;
        }
      }
    }
  }
  return { height, slopeX, slopeZ, crest };
}

function rms(values) {
  let sum = 0;
  for (const value of values) sum += value * value;
  return Math.sqrt(sum / values.length);
}

const encode = (value) => Math.max(0, Math.min(255, Math.round((0.5 + value / (2 * CLIP)) * 255)));

// The atlas RGBA and the normalization used.
function bakeAtlas() {
  const waves = waveSet();
  const fields = bakeFields(waves);
  const slopeRms = Math.hypot(rms(fields.slopeX), rms(fields.slopeZ));
  const heightRms = rms(fields.height);
  const crestRms = rms(fields.crest);
  const width = SIZE * ATLAS_COLUMNS;
  const rows = FRAMES / ATLAS_COLUMNS;
  const rgba = new Uint8Array(width * SIZE * rows * 4);
  for (let f = 0; f < FRAMES; f += 1) {
    const ox = (f % ATLAS_COLUMNS) * SIZE;
    const oy = Math.floor(f / ATLAS_COLUMNS) * SIZE;
    for (let j = 0; j < SIZE; j += 1) {
      for (let i = 0; i < SIZE; i += 1) {
        const source = f * SIZE * SIZE + j * SIZE + i;
        const target = ((oy + j) * width + ox + i) * 4;
        rgba[target] = encode(fields.slopeX[source] / slopeRms);
        rgba[target + 1] = encode(fields.slopeZ[source] / slopeRms);
        rgba[target + 2] = encode(fields.height[source] / heightRms);
        rgba[target + 3] = Math.max(0, Math.min(255, Math.round(Math.min(1, Math.max(0, fields.crest[source] / crestRms) / CLIP) * 255)));
      }
    }
  }
  return { waves, rgba, width, height: SIZE * rows, slopeRms, heightRms, crestRms, fields };
}

// Share of the decoded slope variance each mip level keeps, averaged over frames
// (the player's smaller copies average 2 x 2 texels of the 8-bit values, rounding).
function mipRetained(atlas) {
  const levels = Math.log2(SIZE) + 1;
  const kept = new Float64Array(levels);
  for (let f = 0; f < FRAMES; f += 1) {
    const ox = (f % ATLAS_COLUMNS) * SIZE;
    const oy = Math.floor(f / ATLAS_COLUMNS) * SIZE;
    let size = SIZE;
    let r = new Float64Array(SIZE * SIZE);
    let g = new Float64Array(SIZE * SIZE);
    for (let j = 0; j < SIZE; j += 1) {
      for (let i = 0; i < SIZE; i += 1) {
        const index = ((oy + j) * atlas.width + ox + i) * 4;
        r[j * SIZE + i] = atlas.rgba[index];
        g[j * SIZE + i] = atlas.rgba[index + 1];
      }
    }
    for (let level = 0; level < levels; level += 1) {
      let variance = 0;
      for (let k = 0; k < size * size; k += 1) {
        const x = (r[k] / 255 - 0.5) * 2 * CLIP;
        const z = (g[k] / 255 - 0.5) * 2 * CLIP;
        variance += x * x + z * z;
      }
      kept[level] += variance / (size * size) / FRAMES;
      if (size === 1) break;
      const half = size / 2;
      const nr = new Float64Array(half * half);
      const ng = new Float64Array(half * half);
      for (let j = 0; j < half; j += 1) {
        for (let i = 0; i < half; i += 1) {
          const a = 2 * j * size + 2 * i;
          nr[j * half + i] = Math.floor((r[a] + r[a + 1] + r[a + size] + r[a + size + 1] + 2) / 4);
          ng[j * half + i] = Math.floor((g[a] + g[a + 1] + g[a + size] + g[a + size + 1] + 2) / 4);
        }
      }
      r = nr;
      g = ng;
      size = half;
    }
  }
  return Array.from(kept, (value) => +(value / kept[0]).toFixed(4));
}

function png(width, height, rgba) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([start, chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const [to] = process.argv.slice(2);
if (!to) throw new Error("usage: node tools/street-study/waves.mjs <out.png>");
const atlas = bakeAtlas();
writeFileSync(to, png(atlas.width, atlas.height, atlas.rgba));
console.log(JSON.stringify({ waves: atlas.waves.length, mip_retained: mipRetained(atlas) }));
