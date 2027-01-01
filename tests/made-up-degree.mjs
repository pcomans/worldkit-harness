// A made-up degree of worldwide heights (pipeline/lib/world-terrain.mjs), for the tests of bare land.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// A made-up degree as the real ones are stored: one deflated block, each row's differences, floats byte by byte.
// `off`: how far north of its true place the file says it lies.
export function degree(path, lon, lat, width, { float, value, off = 0 }) {
  const height = 1200, [across, down] = [1216, 1216], size = float ? 4 : 1, rows = Buffer.alloc(across * down * size);
  const word = Buffer.alloc(4);
  for (let r = 0; r < height; r += 1) {
    const at = r * across * size;
    for (let c = 0; c < width; c += 1) {
      const v = value(lon + c / width, lat + 1 - r / height);
      if (float) { word.writeFloatBE(v); for (let b = 0; b < 4; b += 1) rows[at + b * across + c] = word[b]; } else rows[at + c] = v;
    }
    for (let k = across * size - 1; k > 0; k -= 1) rows[at + k] = (rows[at + k] - rows[at + k - 1]) & 255;
  }
  const block = deflateSync(rows), more = [];
  let end = 8 + 2 + 15 * 12 + 4;
  const far = (bytes) => { const at = end; more.push(bytes); end += bytes.length; return at; };
  const shorts = (...v) => { const b = Buffer.alloc(2 * v.length); v.forEach((n, k) => b.writeUInt16LE(n, 2 * k)); return b; };
  const doubles = (...v) => { const b = Buffer.alloc(8 * v.length); v.forEach((n, k) => b.writeDoubleLE(n, 8 * k)); return b; };
  const keys = [1, 1, 0, 3, 1024, 0, 1, 2, 1025, 0, 1, 2, 2048, 0, 1, 4326];
  const scale = far(doubles(1 / width, 1 / height, 0)), tie = far(doubles(0, 0, 0, lon, lat + 1 + off, 0)), geo = far(shorts(...keys)), data = far(block);
  const entries = [[256, 3, 1, width], [257, 3, 1, height], [258, 3, 1, size * 8], [259, 3, 1, 8], [277, 3, 1, 1], [284, 3, 1, 1], [317, 3, 1, float ? 3 : 2], [322, 3, 1, across], [323, 3, 1, down], [324, 4, 1, data], [325, 4, 1, block.length], [339, 3, 1, float ? 3 : 1], [33550, 12, 3, scale], [33922, 12, 6, tie], [34735, 3, keys.length, geo]];
  const head = Buffer.alloc(8 + 2 + 15 * 12 + 4);
  head.write("II*\0", 0, "latin1"); head.writeUInt32LE(8, 4); head.writeUInt16LE(entries.length, 8);
  entries.forEach(([tag, type, count, v], k) => { const at = 10 + 12 * k; head.writeUInt16LE(tag, at); head.writeUInt16LE(type, at + 2); head.writeUInt32LE(count, at + 4); if (type === 3 && count === 1) head.writeUInt16LE(v, at + 8); else head.writeUInt32LE(v, at + 8); });
  writeFileSync(path, Buffer.concat([head, ...more]));
}
