// V8 handles topology and small values. The six dense terrain columns travel
// separately, in this fixed order. Neither a column nor the archive needs
// to fit in a single zstd call (which can truncate input at 2^32 bytes).
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, openSync, readSync, writeFileSync, writeSync } from "node:fs";
import { endianness } from "node:os";
import { deserialize, serialize } from "node:v8";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";

const magic = Buffer.from("WKSC2" + endianness() + "\n");
const frame = 8 * 1024 ** 2;
// The length prefix describes the V8 section only. Road topology can be
// much larger than the small amount of metadata left after splitting a field.
const metadataLimit = fields => fields.length ? 512 * 1024 ** 2 : 0xffffffff;
const columns = Object.entries({
  kind: Uint8Array, D: Float32Array, inRoad: Uint8Array,
  pieceOf: Int16Array, owner: Int32Array, from: Int32Array,
});

function layout(stage, vertices) {
  if (stage !== "field" && stage !== "automatic") return [];
  if (!Number.isSafeInteger(vertices) || vertices < 0 || vertices > 0x7fffffff)
    throw Error("Invalid terrain vertex count");
  return columns;
}

function validate(meta, vertices) {
  if (meta?.stats?.vertices !== vertices) throw Error("Wrong terrain vertex count");
  if (Object.keys(meta).length !== columns.length + 4 ||
      columns.some(([name]) => meta[name] !== null) ||
      ![meta.owners, meta.waters, meta.steps].every(Array.isArray))
    throw Error("Invalid terrain metadata");
}

function u32(n) {
  const buffer = Buffer.allocUnsafe(4);
  buffer.writeUInt32LE(n);
  return buffer;
}

export function writeArchive(file, key, stage, vertices, value) {
  const fields = layout(stage, vertices);
  const meta = fields.length ? { ...value } : value;
  for (const [name, Type] of fields) {
    if (value[name]?.constructor !== Type || value[name].length !== vertices)
      throw Error("Invalid terrain column " + name);
    meta[name] = null;
  }
  if (fields.length) validate(meta, vertices);
  const bytes = serialize(meta);
  if (bytes.length > metadataLimit(fields)) throw Error(stage + " solution exceeds the V8 section length limit");
  const stored = createHash("sha256"), raw = createHash("sha256");
  const fd = openSync(file, "wx", 0o600);
  function put(data) {
    stored.update(data);
    writeFileSync(fd, data);
  }
  function section(view) {
    for (let at = 0; at < view.byteLength; at += frame) {
      const block = Buffer.from(view.buffer, view.byteOffset + at, Math.min(frame, view.byteLength - at));
      raw.update(block);
      const compressed = zstdCompressSync(block);
      put(u32(compressed.length));
      put(compressed);
    }
  }
  try {
    writeFileSync(fd, Buffer.alloc(64));
    put(Buffer.from(key));
    put(magic);
    put(u32(bytes.length));
    section(bytes);
    for (const [name] of fields) section(value[name]);
    put(raw.digest());
    const checksum = Buffer.from(stored.digest("hex"));
    for (let at = 0; at < checksum.length;) {
      const n = writeSync(fd, checksum, at, checksum.length - at, at);
      if (!n) throw Error("Short solution checksum write");
      at += n;
    }
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

// During staging and concurrent publication, compare each column directly
// against the caller's array. Never allocate a second grid for verification.
export function readArchive(file, key, stage, vertices, compare) {
  const fields = layout(stage, vertices);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  let at = 0;
  const raw = createHash("sha256");
  function take(size, buffer = Buffer.allocUnsafe(size)) {
    for (let pos = 0; pos < size;) {
      const n = readSync(fd, buffer, pos, size - pos, at);
      if (!n) throw Error("Truncated solution");
      at += n;
      pos += n;
    }
    return buffer.subarray(0, size);
  }
  function section(size, target, checkOnly = false) {
    for (let offset = 0; offset < size; offset += frame) {
      const length = take(4).readUInt32LE();
      if (!length || length > frame + 1024 ** 2) throw Error("Invalid compressed frame length");
      const expected = Math.min(frame, size - offset);
      const block = zstdDecompressSync(take(length), { maxOutputLength: expected });
      if (block.length !== expected) throw Error("Wrong decoded frame length");
      raw.update(block);
      const view = Buffer.from(target.buffer, target.byteOffset + offset, expected);
      if (checkOnly) {
        if (!view.equals(block)) compare.equal = false;
      } else view.set(block);
    }
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !Number.isSafeInteger(stat.size)) throw Error("Invalid solution file");
    const checksum = take(64).toString("latin1");
    const stored = createHash("sha256");
    const buffer = Buffer.allocUnsafe(Math.min(frame, stat.size));
    while (at < stat.size) stored.update(take(Math.min(frame, stat.size - at), buffer));
    if (stored.digest("hex") !== checksum) throw Error("Storage checksum mismatch");
    at = 64;
    if (take(64).toString("latin1") !== key) throw Error("Wrong solution key");
    if (!take(magic.length).equals(magic)) throw Error("Unsupported solution archive format");
    const length = take(4).readUInt32LE();
    if (!length || length > metadataLimit(fields)) throw Error("Invalid metadata length");
    const metadata = Buffer.allocUnsafe(length);
    section(length, metadata);
    const result = deserialize(metadata);
    if (fields.length) validate(result, vertices);
    for (const [name, Type] of fields) {
      const array = compare ? compare.value[name] : new Type(vertices);
      section(vertices * Type.BYTES_PER_ELEMENT, array, !!compare);
      result[name] = array;
    }
    if (!raw.digest().equals(take(32))) throw Error("Decoded solution checksum mismatch");
    if (at !== stat.size) throw Error("Trailing solution data");
    return result;
  } finally { closeSync(fd); }
}
