// [Building looks] Copies a dialled texture run into the game's swatch library.
//
// Copies a dialled texture run into the game's swatch library
// (docs/LOOKS.md, Textures): for each palette swatch drawn textured (every
// one but glass and frame), basecolor.png, normal.png, roughness.png and
// dial.json from <from>/<id>/, and a texture.json with the recipe's tile
// size for the swatch's material and the roughness map's measured mean.
// The roughness map is written as 8-bit grey (it is imported lossless, one
// byte a texel); a source whose texels are not grey (R = G = B) is refused.
// Then reads the library back whole (pixels included); refuses, naming the
// swatch, anything missing.
//   node tools/swatch-textures.mjs --from=<dialled folder> --recipe=<materials.json of the run>

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";

import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { FLAT_SWATCH_MATERIALS, SWATCH_DIR, SWATCH_MAPS, SWATCH_TEXTURE_FORMAT, readPng, readSwatchLibrary } from "../pipeline/lib/swatch-library.mjs";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const from = arg("from");
const recipePath = arg("recipe");
if (!from || !recipePath) {
  console.error("usage: node tools/swatch-textures.mjs --from=<dialled folder> --recipe=<materials.json>");
  process.exit(2);
}
const recipe = JSON.parse(readFileSync(recipePath, "utf8")).materials;
const root = fileURLToPath(SWATCH_DIR);
for (const s of PALETTE.swatches) {
  if (FLAT_SWATCH_MATERIALS.includes(s.material)) continue;
  const src = join(from, s.id);
  const tile_m = recipe[s.material]?.tile_m;
  if (!(tile_m > 0)) throw new Error(`${recipePath}: no tile_m for material ${s.material} (swatch ${s.id})`);
  for (const f of [...SWATCH_MAPS.map((m) => `${m}.png`), "dial.json"]) if (!existsSync(join(src, f))) throw new Error(`swatch ${s.id}: no ${join(src, f)}`);
  const dst = join(root, s.id);
  mkdirSync(dst, { recursive: true });
  for (const f of ["basecolor.png", "normal.png", "dial.json"]) copyFileSync(join(src, f), join(dst, f));
  writeFileSync(join(dst, "roughness.png"), greyPng(readPng(readFileSync(join(src, "roughness.png")), join(src, "roughness.png")), join(src, "roughness.png")));
  const img = readPng(readFileSync(join(dst, "roughness.png")), `${s.id}/roughness.png`);
  let sum = 0;
  for (let i = 0; i < img.data.length; i += img.channels) sum += img.data[i];
  const roughness_mean = +(sum / (img.data.length / img.channels) / 255).toFixed(3);
  writeFileSync(join(dst, "texture.json"), `${JSON.stringify({ format: SWATCH_TEXTURE_FORMAT, version: 1, swatch: s.id, tile_m, roughness_mean, source: "fal PATINA, dialled to the palette's colour and roughness (dial.json)" }, null, 1)}\n`);
  console.log(`${s.id}: tile ${tile_m} m, roughness mean ${roughness_mean} (palette ${s.roughness})`);
}
const library = readSwatchLibrary(PALETTE, SWATCH_DIR, { pixels: true });
console.log(`library: ${library.size} sets, read whole`);

// An image whose texels are all grey (R = G = B), as an 8-bit grey PNG.
function greyPng(img, where) {
  const { width, height, channels, data } = img;
  const raw = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * channels;
      if (channels >= 3 && (data[i] !== data[i + 1] || data[i] !== data[i + 2])) throw new Error(`${where}: texel ${x}, ${y} is ${data[i]}, ${data[i + 1]}, ${data[i + 2]}, not grey: a roughness map is one value a texel`);
      raw[y * (width + 1) + 1 + x] = data[i];
    }
  const chunk = (type, body) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const typed = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typed));
    return Buffer.concat([head, typed, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
