// The whole Earth's heights and sea in one file, 30 cells a degree, for the levels from which more of it is seen
// than can be held in the heights' own 90 m (docs/BARE_LAND.md). Made from the smallest copy in each degree's files.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { meanOver } from "./mean-over.mjs";
import { degreeFiles, degreeName, smallestEnds, unpack } from "./world-terrain.mjs";
import { invariant } from "./util.mjs";

const CELLS = 30, [WIDE, HIGH] = [360 * CELLS, 180 * CELLS], HEAD = 16_384;

/** A degree as CELLS by CELLS cells, rows from the north: heights (m, of the land alone) and sea (0 to 255, how much of a cell). */
export function cellsOf(heights, water) {
  const out = { heights: new Int16Array(CELLS * CELLS), sea: new Uint8Array(CELLS * CELLS) }, { width, height } = heights;
  invariant(water.width === width && water.height === height && height % CELLS === 0, `${width} by ${height} heights and ${water.width} by ${water.height} of water`);
  for (let r = 0; r < CELLS; r += 1) for (let c = 0; c < CELLS; c += 1) {
    const [x0, x1] = [Math.floor((c * width) / CELLS), Math.max(Math.floor((c * width) / CELLS) + 1, Math.floor(((c + 1) * width) / CELLS))], side = height / CELLS;
    let [sum, land, all] = [0, 0, 0];
    for (let y = r * side; y < (r + 1) * side; y += 1) for (let x = x0; x < x1; x += 1) {
      all += 1;
      if (water.values[y * width + x] === 1) continue;
      land += 1;
      sum += heights.values[y * width + x];
    }
    out.heights[r * CELLS + c] = land ? Math.round(sum / land) : 0;
    out.sea[r * CELLS + c] = Math.round(((all - land) / all) * 255);
  }
  return out;
}

/** Writes the file, if it is not there. get(path, bytes): the first bytes of a file of the store. */
export async function fetchOverview(path, known, get, say = () => {}) {
  if (existsSync(path)) return;
  const heights = new Int16Array(WIDE * HIGH), sea = new Uint8Array(WIDE * HIGH).fill(255), names = [];
  for (let lat = -90; lat < 90; lat += 1) for (let lon = -180; lon < 180; lon += 1) if (known.has(degreeName(lon, lat))) names.push([lon, lat]);
  invariant(names.length === known.size, `${known.size} degrees in the list, ${names.length} of them on the Earth`);
  let done = 0;
  await Promise.all(Array.from({ length: 96 }, async () => {
    for (let next; (next = names.pop());) {
      const [lon, lat] = next;
      const [land, water] = await Promise.all(degreeFiles(degreeName(lon, lat)).map(async ([file]) => {
        const head = await get(file, HEAD), ends = smallestEnds(head, file);
        return unpack(ends > head.length ? await get(file, ends) : head, file, { smallest: true });
      }));
      const cells = cellsOf(land, water);
      for (let r = 0; r < CELLS; r += 1) {
        const at = ((89 - lat) * CELLS + r) * WIDE + (lon + 180) * CELLS;
        heights.set(cells.heights.subarray(r * CELLS, (r + 1) * CELLS), at);
        sea.set(cells.sea.subarray(r * CELLS, (r + 1) * CELLS), at);
      }
      if ((done += 1) % 2000 === 0) say(`${done} of ${known.size} degrees`);
    }
  }));
  writeFileSync(`${path}.part`, Buffer.concat([Buffer.from(heights.buffer), sea]));
  renameSync(`${path}.part`, path);
}

/** The same as a terrain: mean(lon, lat, size) over a square that many degrees wide. */
export function openOverview(path) {
  const file = readFileSync(path);
  invariant(file.length === WIDE * HIGH * 3, `${path}: ${file.length} bytes`);
  const bytes = new Uint8Array(file).buffer, heights = new Int16Array(bytes, 0, WIDE * HIGH), sea = new Uint8Array(bytes, WIDE * HIGH * 2);
  return { mean: meanOver((row, column) => {
    const at = Math.min(HIGH - 1, Math.max(0, row)) * WIDE + (((column % WIDE) + WIDE) % WIDE);
    return [heights[at], sea[at] / 255];
  }, CELLS, 0.5) };
}
