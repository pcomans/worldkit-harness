// Browser equivalents for the tile reader's Buffer, JSON comparison and PNG checks.
export { Buffer } from "buffer";
export { default as isDeepStrictEqual } from "fast-deep-equal";
export { inflate as inflateSync } from "pako";
import crc from "crc-32";
export const crc32 = bytes => crc.buf(bytes) >>> 0;
