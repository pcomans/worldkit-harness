// Reads a PNG of 8-bit greyscale, grey + alpha, RGB or RGBA, not interlaced
// (what Godot's save_png writes), with Node's zlib only.

import { crc32, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 4: 2, 2: 3, 6: 4 };

export function readPng(bytes, { pixelsOnly = false } = {}) {
  const buf = Buffer.from(bytes);
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  let at = 8;
  let header = null, ended = false;
  const data = [];
  while (at < buf.length) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + length);
    if (pixelsOnly) {
      // A photo packet may carry only image data, including inside IDAT.
      if (crc32(buf.subarray(at + 4, at + 8 + length)) !== buf.readUInt32BE(at + 8 + length))
        throw Error("Invalid PNG checksum");
    }
    if (type === "IHDR") {
      if (pixelsOnly && (at !== 8 || length !== 13 || body[10] || body[11])) throw Error("Invalid PNG header");
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlace: body[12] };
    } else if (type === "IDAT") {
      if (pixelsOnly && !header) throw Error("PNG data before header");
      data.push(body);
    } else if (type === "IEND") {
      if (pixelsOnly && (!data.length || length || at + 12 !== buf.length)) throw Error("Unexpected PNG end or trailing bytes");
      ended = true;
      break;
    } else if (pixelsOnly) throw Error("Expected PNG pixels without metadata");
    at += 12 + length;
  }
  if (pixelsOnly && !ended) throw Error("Missing PNG end");
  if (!header) throw new Error("PNG without a header");
  const channels = CHANNELS[header.colour];
  if (header.depth !== 8 || !channels || header.interlace !== 0) {
    throw new Error(`PNG kind not read here: depth ${header.depth}, colour type ${header.colour}, interlace ${header.interlace}`);
  }
  const stride = header.width * channels;
  const compressed = Buffer.concat(data);
  const { buffer: raw, engine } = inflateSync(compressed, { info: true });
  if (pixelsOnly && (!stride || !header.height || engine.bytesWritten !== compressed.length ||
      raw.length !== header.height * (stride + 1))) throw Error("Unexpected PNG data length");
  const out = new Uint8Array(header.height * stride);
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[y * stride + x - channels] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? out[(y - 1) * stride + x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`PNG row filter ${filter} unknown`);
      out[y * stride + x] = (row[x] + add) & 255;
    }
  }
  return { width: header.width, height: header.height, channels, data: out };
}
