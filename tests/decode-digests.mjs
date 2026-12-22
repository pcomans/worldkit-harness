// Reference digests of every meshopt-compressed buffer view of every tile of
// a world tree (every .glb under its folder), decoded by the official decoder
// (npm `meshoptimizer`, the version package.json pins):
// game/tests/tiles3d_decoder_test.gd decodes the same views with the game's
// native extension and compares them byte for byte through these (ported
// from tools/tiles3d/decode-digests.mjs, gone with the converter, PHP-218).
//
//   node tests/decode-digests.mjs <world folder> --out=<file.json>
//
// Writes {tiles: {<path under the folder>: {<view index>: <sha256 hex of the
// decoded bytes>}}, views}. Refuses a folder with no tile, or with no
// compressed view at all (nothing to compare is not a pass).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { MeshoptDecoder } from "meshoptimizer";

import { parseGlb } from "../pipeline/lib/glb-read.mjs";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const out = args.find((a) => a.startsWith("--out="))?.slice(6);
if (!dir || !out || args.length !== 2) {
  console.error("usage: node tests/decode-digests.mjs <world folder> --out=<file.json>");
  process.exit(2);
}
await MeshoptDecoder.ready;
const files = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".glb")).sort();
if (files.length === 0) throw new Error(`${dir}: no .glb tile under it`);
const tiles = {};
let views = 0;
for (const file of files) {
  const { json, bin } = parseGlb(readFileSync(join(dir, file)));
  const digests = {};
  (json.bufferViews ?? []).forEach((v, i) => {
    const mo = v.extensions?.EXT_meshopt_compression;
    if (!mo) return;
    const target = new Uint8Array(mo.count * mo.byteStride);
    MeshoptDecoder.decodeGltfBuffer(target, mo.count, mo.byteStride, bin.subarray(mo.byteOffset ?? 0, (mo.byteOffset ?? 0) + mo.byteLength), mo.mode, mo.filter ?? "NONE");
    digests[i] = createHash("sha256").update(target).digest("hex");
    views += 1;
  });
  tiles[relative(dir, join(dir, file))] = digests;
}
if (views === 0) throw new Error(`${dir}: ${files.length} tiles and no meshopt-compressed view: nothing to compare`);
writeFileSync(out, JSON.stringify({ tiles, views }));
console.log(`${files.length} tiles, ${views} compressed views -> ${out}`);
