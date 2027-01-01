// A small made-up world as the publisher hosts it (tools/lib/world-host.mjs), for both sides to be held to:
// the publisher writes these files (tests/world-host.test.mjs), the player reads the same back
// (player/src/release.rs). Its tiles and pictures are a line of text each. After a change of the format:
//   node tests/fixtures/hosted-world.mjs > tests/fixtures/hosted-world.json
import { digest } from "../../pipeline/lib/file-inventory.mjs";
import { contentUri, subtreeUri } from "../../pipeline/lib/quad-grid.mjs";
import { objectAt, planWorld } from "../../tools/lib/world-host.mjs";

/** A subtree file with these tiles, each [levels below its root, x, y in it], and no more. */
function subtree(tiles) {
  const bits = Buffer.alloc(688);
  for (const [down, x, y] of tiles) {
    let at = (4 ** down - 1) / 3;
    for (let i = 0; i < down; i++) at += ((x >> i) & 1) * 4 ** i + ((y >> i) & 1) * 2 * 4 ** i;
    bits[at >> 3] |= 1 << (at & 7);
  }
  let json = JSON.stringify({ buffers: [{ byteLength: bits.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bits.length }], tileAvailability: { bitstream: 0 } });
  json = json.padEnd(Math.ceil(json.length / 8) * 8);
  const head = Buffer.alloc(24);
  head.write("subt");
  head.writeUInt32LE(1, 4);
  head.writeBigUInt64LE(BigInt(json.length), 8);
  head.writeBigUInt64LE(BigInt(bits.length), 16);
  return Buffer.concat([head, Buffer.from(json), bits]);
}

export const part = (text) => ({ id: digest(text), size: Buffer.byteLength(text), read: () => Buffer.from(text) });

export function hostedWorld() {
  const pages = new Map(), tiles = {}, streets = {}, water = [];
  for (const x of [0, 1]) pages.set(subtreeUri(0, x, 0), { bytes: subtree([]), tiles: {}, streets: {} });
  // Three coarsest tiles in a row, where the middle one goes down a level: one part of it painted, one open water.
  // Then one in the east, and one where tiles are widened, under a root of its own.
  const [x, y] = [4096, 9008];
  for (const [bx, by, below] of [[x, y, []], [x + 1, y, [[1, 0, 0], [1, 1, 0]]], [x + 2, y, []], [3 * 2 ** 13, y, []], [36 * 2 ** 7 + 5, 107 * 2 ** 7 + 20, []]]) {
    const page = { bytes: subtree([[0, 0, 0], ...below]), tiles: {}, streets: {} };
    pages.set(subtreeUri(14, bx, by), page);
    pages.set(subtreeUri(7, bx >> 7, by >> 7), { bytes: subtree([]), tiles: {}, streets: {} });
    for (const [down, i, j] of [[0, 0, 0], ...below]) {
      const path = contentUri(14 + down, bx * 2 ** down + i, by * 2 ** down + j);
      if (i) { water.push(path); continue; }
      page.tiles[path] = part(tiles[path] = `the tile ${path}`);
      if (!down) continue;
      streets[path] = Object.fromEntries(["paint", "direction", "detail"].map((kind) => [kind, `the ${kind} of ${path}`]));
      page.streets[path] = Object.fromEntries(Object.entries(streets[path]).map(([kind, text]) => [kind, part(text)]));
    }
  }
  const plan = planWorld(new Map(), pages, {});
  const files = { [plan.id]: plan.bytes.toString("base64") };
  for (const id of [...plan.objects.keys()].sort()) files[id] = plan.objects.get(id)().toString("base64");
  return { about: "A made-up world as it is hosted, by tests/fixtures/hosted-world.mjs: each file by its digest, where the store has one of them, and what its tiles and street maps say.", release: plan.id, address: objectAt([...plan.objects.keys()].sort()[0]), files, tiles, streets, water };
}

if (import.meta.main) console.log(JSON.stringify(hostedWorld(), null, 1));
