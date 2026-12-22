// Subtree files for the translated subtree tests (PHP-241): the one
// builder. subtreeFile writes a file from a description, as CesiumJS's test
// helper writes them (CesiumJS 1.148, Specs/ImplicitTilingTester.js:
// generateSubtreeBuffers, translated): a descriptor is a string of "0"/"1"
// (bit i is character i) or a constant 0 or 1; each bitstream is padded to
// 8 bytes, its view's byteLength unpadded; one internal buffer. Changes:
// contentAvailability is written as 3D Tiles 1.1's array (the helper writes
// one content as an object, the pre-1.1 form), every buffer internal, and
// `omit` drops a field from the JSON (a broken or legacy file). Every
// constant and bitstream carries its availableCount, as our writer writes
// them and the contract asks (Cesium's helper writes it only when asked);
// `availableCount: false` leaves it out. fileOf,
// partsOf and edited put a file together from its JSON and body, take it
// apart, and change it (cesium-native's tests build files by hand the same
// way). morton, tileIndex and fromTileIndex: the one Morton order (x in the
// even bits) of the tests. Apache License 2.0; tests/cesium/support.mjs.

/**
 * desc: { tile, content?, child, lengthTile, lengthChild, shareContent?,
 * availableCount?: false (leave it out), omit?: [["bufferViews", 0,
 * "byteOffset"], ...] }. Returns the file's bytes.
 */
export function subtreeFile(desc) {
  const json = {};
  const views = [];
  const chunks = [];
  let at = 0;
  const entry = (descriptor, lengthBits) => {
    if (typeof descriptor === "number") return desc.availableCount === false ? { constant: descriptor } : { constant: descriptor, availableCount: descriptor * lengthBits };
    const bits = descriptor.split("").map(Number);
    if (bits.length !== lengthBits) throw new Error(`descriptor ${descriptor}: ${bits.length} bits for ${lengthBits}`);
    const byteLength = Math.ceil(bits.length / 8);
    const padded = Buffer.alloc(Math.ceil(byteLength / 8) * 8);
    let count = 0;
    bits.forEach((b, i) => {
      count += b;
      padded[i >> 3] |= b << (i % 8);
    });
    views.push({ buffer: 0, byteOffset: at, byteLength });
    chunks.push(padded);
    at += padded.length;
    return desc.availableCount === false ? { bitstream: views.length - 1 } : { bitstream: views.length - 1, availableCount: count };
  };
  json.tileAvailability = entry(desc.tile, desc.lengthTile);
  if (desc.content !== undefined) json.contentAvailability = [desc.shareContent ? { ...json.tileAvailability } : entry(desc.content, desc.lengthTile)];
  json.childSubtreeAvailability = entry(desc.child, desc.lengthChild);
  if (views.length) Object.assign(json, { buffers: [{ byteLength: at }], bufferViews: views });
  for (const path of desc.omit ?? []) {
    let o = json;
    for (const k of path.slice(0, -1)) o = o[k];
    delete o[path.at(-1)];
  }
  return fileOf(json, Buffer.concat(chunks));
}

/** Cesium's descriptions (ImplicitSubtreeSpec.js), subtreeLevels 2: 5 tile bits, 16 child bits. */
export const INTERNAL_QUADTREE = Object.freeze({ tile: "11010", content: "11000", child: "1111000010100000", lengthTile: 5, lengthChild: 16 });
export const CONSTANT_QUADTREE = Object.freeze({ tile: 1, content: 1, child: 0, lengthTile: 5, lengthChild: 16 });

/** Bit i of a descriptor (a string or a constant). */
export const descriptorBit = (descriptor, i) => (typeof descriptor === "number" ? descriptor === 1 : descriptor[i] === "1");

/** (d, x, y) of tile index i in a quadtree subtree (ImplicitTileCoordinates.fromTileIndex). */
export function fromTileIndex(i) {
  let d = 0;
  while ((4 ** (d + 1) - 1) / 3 <= i) d += 1;
  let m = i - (4 ** d - 1) / 3;
  let x = 0;
  let y = 0;
  for (let b = 0; m > 0; b += 1, m = Math.floor(m / 4)) {
    x |= (m & 1) << b;
    y |= ((m >> 1) & 1) << b;
  }
  return { d, x, y };
}

/** Morton index of (x, y), x in the even bits (any non-negative whole numbers below 2^26). */
export function morton(x, y) {
  let m = 0;
  for (let b = 0; b < 26; b += 1) m += ((x >> b) & 1) * 2 ** (2 * b) + ((y >> b) & 1) * 2 ** (2 * b + 1);
  return m;
}

/** Bit of tile (d, x, y) in a quadtree subtree: (4^d − 1)/3 + Morton(x, y). */
export const tileIndex = (d, x, y) => (4 ** d - 1) / 3 + morton(x, y);

/** A descriptor ("0"/"1" text) of `n` bits with the given indices set. */
export function bitsOf(n, indices) {
  const bits = Array(n).fill("0");
  for (const i of indices) {
    if (!(i >= 0 && i < n)) throw new Error(`bit ${i} outside ${n} bits`);
    bits[i] = "1";
  }
  return bits.join("");
}

/** Tile descriptor of a subtree of `levels` levels with tiles [d, x, y] available. */
export const tilesOf = (levels, ids) => bitsOf((4 ** levels - 1) / 3, ids.map(([d, x, y]) => tileIndex(d, x, y)));

/** Child-subtree descriptor of a subtree of `levels` levels with child subtrees [x, y] available. */
export const childrenOf = (levels, ids) => bitsOf(4 ** levels, ids.map(([x, y]) => morton(x, y)));

/** The first `n` bits of `bytes` (bit i in byte i/8 at bit i mod 8) as a descriptor. */
export function bitsOfBytes(bytes, n) {
  let out = "";
  for (let i = 0; i < n; i += 1) out += (bytes[i >> 3] >> (i & 7)) & 1 ? "1" : "0";
  return out;
}

/** A subtree file's JSON (an object) and binary body (a Buffer). */
export function partsOf(bytes) {
  const jsonLength = Number(bytes.readBigUInt64LE(8));
  const binLength = Number(bytes.readBigUInt64LE(16));
  return { json: JSON.parse(bytes.toString("utf8", 24, 24 + jsonLength)), body: Buffer.from(bytes.subarray(24 + jsonLength, 24 + jsonLength + binLength)) };
}

/** A subtree file of `json` (an object, or a string written as it is) and `body` (padded to 8 bytes here). */
export function fileOf(json, body = Buffer.alloc(0)) {
  let text = Buffer.from(typeof json === "string" ? json : JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((8 - (text.length % 8)) % 8, 0x20)]);
  const bin = Buffer.concat([body, Buffer.alloc((8 - (body.length % 8)) % 8)]);
  const head = Buffer.alloc(24);
  head.writeUInt32LE(0x74627573, 0);
  head.writeUInt32LE(1, 4);
  head.writeBigUInt64LE(BigInt(text.length), 8);
  head.writeBigUInt64LE(BigInt(bin.length), 16);
  return Buffer.concat([head, text, bin]);
}

/** `bytes` with its JSON changed by edit(json, body) (in place); the body as it was unless edit returns a new Buffer. */
export function edited(bytes, edit) {
  const { json, body } = partsOf(bytes);
  const out = edit(json, body);
  return fileOf(json, Buffer.isBuffer(out) ? out : body);
}
