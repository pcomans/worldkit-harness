// The shape of mapped rock (natural=bare_rock, scree) as the survey measured
// it (docs/GRADING.md, Mapped rock). The terrain the ground is built on is a
// bare-earth grid a metre apart: most of a knob of rock was left out of it as
// "not ground". Here every echo of the laser counts but noise and what grows:
// a bush lets part of a pulse through and rock does not.
//
// Everything is decided within ROCK_REACH_M of where it is used, so two
// blocks that both see a rock measure it alike.

import { reach } from "./reach.mjs";

/** The grid's spacing: the survey has about six echoes in each of its squares. */
export const ROCK_GRID_M = 0.25;
/** An echo that stands this far over the ground echoes is rock or a plant. */
const STANDS_M = 0.3;
/** Rock is followed from the ground echoes from square to square, up this much a step at most: a crag is climbed, a bridge or a wire is not. */
const CLIMB_M = 4;
/** And this many squares far. */
const CLIMB_FAR = 160;
/** A plant: at least this share of such echoes within PLANT_REACH came of a pulse that gave more than one. */
const PLANT_SHARE = 0.2;
const PLANT_REACH = 5;
/** Where up to this share of the squares within BUSHY_REACH are under plants the measured shape counts in full, and from the other on not at all: a steep face parts pulses as a bush does, few ground echoes are left on it, and where they meet the surface they leave upright steps. */
const BUSHY = [0.1, 0.3];
const BUSHY_REACH = 32;
/** A square this far off the middle height of those within STRAY_REACH of it is a slit or a spike of the measuring: on a steep face its few echoes lie high or low. */
const STRAY_M = 0.5;
const STRAY_REACH = 2;
/** A square without an echo takes its neighbours' height, this many squares in at most. */
const FILL = 4;
/** The ground echoes under a bush are few: filled further in. */
const FILL_GROUND = 16;
/** Rock, not trodden earth: this steep over 75 cm, or this far off the plane through 75 cm (RMS). */
export const ROCK_SLOPE = Math.tan((35 * Math.PI) / 180);
export const ROCK_ROUGH_M = 0.04;
const PLANE_REACH = 1;
/** Flats narrower than twice this many squares, on top of a knob, are rock too. */
const CLOSE = 2;
/** Trodden earth lies among rough rock: where less than this share of the 8 m about a flat is rough, it is a smooth ledge. */
const LEAST_ROCKY = 0.05;
const LEDGE_REACH = 32;
/** Beside squares the survey holds nothing for, a height counts in full this many squares away. */
const EASE = 3;
/** All of the above, one after the other: two blocks that both see this far round a place measure it alike. */
export const ROCK_REACH_M = reach((CLIMB_FAR + FILL_GROUND + PLANT_REACH + STRAY_REACH + FILL + PLANE_REACH + 2 * CLOSE + LEDGE_REACH + EASE) * ROCK_GRID_M, "the shape of mapped rock");

function median(list) {
  list.sort((a, b) => a - b);
  const k = list.length >> 1;
  return list.length % 2 ? list[k] : (list[k - 1] + list[k]) / 2;
}

/** Holes (NaN) filled from their rim inwards, each with the mean of the neighbours filled before it. */
function filled(z, nx, ny, times) {
  let from = z;
  for (let n = 0; n < times; n += 1) {
    const to = from.slice();
    let left = false;
    for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) {
      if (!Number.isNaN(from[j * nx + i])) continue;
      let [sum, count] = [0, 0];
      for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b += 1) for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a += 1) {
        const v = from[b * nx + a];
        if (!Number.isNaN(v)) { sum += v; count += 1; }
      }
      if (count) to[j * nx + i] = sum / count; else left = true;
    }
    from = to;
    if (!left) break;
  }
  return from;
}

/** Slits and spikes (STRAY_M) taken to the middle height of the squares about them. A slope has as much over as under it, and stays. */
function smoothed(z, nx, ny) {
  return z.map((v, cell) => {
    if (Number.isNaN(v)) return v;
    const i = cell % nx, j = (cell - i) / nx, about = [];
    for (let b = Math.max(0, j - STRAY_REACH); b <= Math.min(ny - 1, j + STRAY_REACH); b += 1) for (let a = Math.max(0, i - STRAY_REACH); a <= Math.min(nx - 1, i + STRAY_REACH); a += 1) if (!Number.isNaN(z[b * nx + a])) about.push(z[b * nx + a]);
    const middle = median(about);
    return Math.abs(v - middle) > STRAY_M ? middle : v;
  });
}

/** Each square's `pick` (Math.max, a sum) over the squares within `far` of it, along x and then y. */
function over(z, nx, ny, far, pick) {
  let from = z;
  for (const [along, step, across, stride] of [[nx, 1, ny, nx], [ny, nx, nx, 1]]) {
    const to = new Float32Array(from.length);
    for (let c = 0; c < across; c += 1) for (let k = 0; k < along; k += 1) {
      let v = from[c * stride + k * step];
      for (let m = Math.max(0, k - far); m <= Math.min(along - 1, k + far); m += 1) if (m !== k) v = pick(v, from[c * stride + m * step]);
      to[c * stride + k * step] = v;
    }
    from = to;
  }
  return from;
}
const add = (a, b) => a + b;

/**
 * The surface that hangs together with the ground: from every square with a
 * ground echo to the squares round it, and on from those. Each takes the
 * middle of its echoes no more than CLIMB_M over what it is reached from. A
 * square without an echo is passed over. All of one step at once, so that the
 * order the squares are held in decides nothing.
 */
function climbed(lists, ground, nx, ny) {
  const z = new Float32Array(nx * ny).fill(NaN), level = new Float32Array(nx * ny).fill(NaN);
  const take = (cell, from) => {
    const list = lists[cell]?.filter((v) => v <= from + CLIMB_M);
    if (!list) return from;
    return list.length ? (z[cell] = median(list)) : NaN;
  };
  let edge = [];
  ground.forEach((v, cell) => { if (!Number.isNaN(v)) { level[cell] = take(cell, v); edge.push(cell); } });
  for (let n = 0; n < CLIMB_FAR && edge.length; n += 1) {
    const from = new Map();
    for (const cell of edge) {
      const i = cell % nx, j = (cell - i) / nx;
      for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b += 1) for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a += 1) {
        const next = b * nx + a;
        if (Number.isNaN(level[next])) from.set(next, Math.max(from.get(next) ?? -Infinity, level[cell]));
      }
    }
    edge = [];
    for (const [cell, v] of from) if (!Number.isNaN(level[cell] = take(cell, v))) edge.push(cell);
  }
  return z;
}

/**
 * A rock's grid. points: [x, y, z, kind, ...] (kind: 1 for a ground echo, 2
 * added where its pulse gave more than one); box: [west, south, east, north],
 * plan metres. Returns { i0, j0, nx, ny, z (each corner's height, NaN where the
 * survey holds nothing near), sure (how much that height counts: from 0 beside
 * such a place to 1), rocky (over 0 where it is rock, under 0 where
 * trodden earth), measured, plants (how many corners) }.
 */
export function rockGrid(points, [west, south, east, north]) {
  const [i0, j0] = [Math.floor(west / ROCK_GRID_M), Math.floor(south / ROCK_GRID_M)];
  const [nx, ny] = [Math.ceil(east / ROCK_GRID_M) - i0 + 1, Math.ceil(north / ROCK_GRID_M) - j0 + 1];
  const cellOf = (k) => {
    const [i, j] = [Math.round(points[k] / ROCK_GRID_M) - i0, Math.round(points[k + 1] / ROCK_GRID_M) - j0];
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
  };
  const isGround = (k) => (points[k + 3] & 1) === 1;
  const [every, grounds] = [[], []];
  for (let k = 0; k < points.length; k += 4) {
    const cell = cellOf(k);
    if (cell < 0) continue;
    (every[cell] ??= []).push(points[k + 2]);
    if (isGround(k)) (grounds[cell] ??= []).push(points[k + 2]);
  }
  const hit = new Float32Array(nx * ny).fill(NaN);
  grounds.forEach((list, cell) => { hit[cell] = median(list); });
  const ground = filled(hit, nx, ny, FILL_GROUND);
  const [standing, parted] = [new Float32Array(nx * ny), new Float32Array(nx * ny)];
  for (let k = 0; k < points.length; k += 4) {
    const cell = cellOf(k);
    if (cell < 0 || isGround(k) || points[k + 2] <= ground[cell] + STANDS_M) continue; // no ground near: it stands
    standing[cell] += 1;
    if (points[k + 3] & 2) parted[cell] += 1;
  }
  const [all, some] = [over(standing, nx, ny, PLANT_REACH, add), over(parted, nx, ny, PLANT_REACH, add)];
  let [measured, plants] = [0, 0];
  const [seen, bush] = [new Float32Array(nx * ny), new Float32Array(nx * ny)];
  const z = climbed(every, hit, nx, ny).map((v, cell) => {
    if (Number.isNaN(v)) return v;
    measured += seen[cell] = 1;
    if (some[cell] < PLANT_SHARE * all[cell] || all[cell] === 0) return v;
    plants += bush[cell] = 1;
    return ground[cell];
  });
  const heights = filled(smoothed(z, nx, ny), nx, ny, FILL);
  let known = heights.map((v) => (Number.isNaN(v) ? 0 : 1)), sure = new Float32Array(nx * ny);
  for (let n = 0; n < EASE; n += 1) {
    known = over(known, nx, ny, 1, Math.min);
    sure = sure.map((v, k) => v + known[k] / EASE);
  }
  const [near, bushes] = [over(seen, nx, ny, BUSHY_REACH, add), over(bush, nx, ny, BUSHY_REACH, add)];
  sure = sure.map((v, k) => (v === 0 ? 0 : v * Math.min(1, Math.max(0, (BUSHY[1] - bushes[k] / near[k]) / (BUSHY[1] - BUSHY[0])))));
  // Where the measured shape does not count, its flats say nothing about the ground that is drawn: rock, as the map has it.
  const rocky = rockyOf(heights, nx, ny).map((v, k) => (sure[k] < 0.5 ? 1 : v));
  return { i0, j0, nx, ny, z: heights, sure, rocky, measured, plants };
}

// How much each corner looks like rock: the steeper or rougher of the two against its limit, less one. Rock too where that could not be read.
function rockyOf(z, nx, ny) {
  const own = new Float32Array(nx * ny).fill(1), read = new Float32Array(nx * ny);
  const r = PLANE_REACH, n = (2 * r + 1) ** 2, spread = ((2 * r + 1) * r * (r + 1) * (2 * r + 1)) / 3;
  for (let j = r; j < ny - r; j += 1) for (let i = r; i < nx - r; i += 1) {
    let [sum, sx, sy, squares] = [0, 0, 0, 0];
    const middle = z[j * nx + i];
    for (let b = -r; b <= r; b += 1) for (let a = -r; a <= r; a += 1) {
      const v = z[(j + b) * nx + i + a] - middle;
      sum += v; sx += a * v; sy += b * v; squares += v * v;
    }
    if (Number.isNaN(sum)) continue;
    const off = Math.sqrt(Math.max(0, squares - (sum * sum) / n - (sx * sx + sy * sy) / spread) / n);
    read[j * nx + i] = 1;
    own[j * nx + i] = Math.max(Math.hypot(sx, sy) / spread / ROCK_GRID_M / ROCK_SLOPE, off / ROCK_ROUGH_M) - 1;
  }
  const rocky = over(over(own, nx, ny, CLOSE, Math.max), nx, ny, CLOSE, Math.min);
  const [some, all] = [rocky.map((v, k) => (v > 0 ? read[k] : 0)), read].map((of) => over(of, nx, ny, LEDGE_REACH, add));
  return rocky.map((v, k) => (some[k] < LEAST_ROCKY * all[k] ? 1 : v));
}

/** A grid's value at a plan point (`of`: its z or rocky), between its four corners; NaN off the grid or where one is not known. */
export function gridAt({ i0, j0, nx, ny }, of, x, y) {
  const [u, v] = [x / ROCK_GRID_M, y / ROCK_GRID_M], [west, south] = [Math.floor(u), Math.floor(v)];
  const [i, j] = [west - i0, south - j0];
  if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return NaN;
  const [fx, fy, k] = [u - west, v - south, j * nx + i]; // the same to the last bit whatever box the grid has
  return (1 - fy) * ((1 - fx) * of[k] + fx * of[k + 1]) + fy * ((1 - fx) * of[k + nx] + fx * of[k + nx + 1]);
}
