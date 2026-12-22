// The swatch texture library (docs/LOOKS.md, Textures): one texture set per
// textured swatch of pipeline/kit/palette.json in game/textures/swatches/<id>/,
// read and refused failing closed; the tiles' materials it adds. The real
// library is checked here pixel by pixel (sizes, the roughness map's mean);
// the refusals on made-up libraries in this test's scratch folder.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { FLAT_SWATCH_MATERIALS, ROUGHNESS_TOLERANCE, SWATCH_DIR, readPng, readSwatchLibrary, swatchMaterial, tileMaterials } from "../pipeline/lib/swatch-library.mjs";
import { crc32 } from "node:zlib";

const GAME_MATERIALS = JSON.parse(readFileSync(new URL("../game/materials.json", import.meta.url), "utf8")).materials;
// The real-world size each set was generated at: the recipe's tile size per
// material (the catalogue-textures run, its tool/materials.json `tile_m`;
// docs/LOOKS.md, Textures). A set drawn at another size draws its bricks
// or blocks at the wrong size.
const RECIPE_TILE_M = { brick: 2, stone_terracotta: 3, smooth_panel: 3, painted_smooth: 2, concrete_block: 2, exposed_concrete: 3, wood_siding: 2, metal_sheet: 2, rubber: 0.45, roof: 4, roof_membrane: 4, roof_gravel_or_pavers: 2, roof_tile: 2, roof_shingle: 2, roof_metal: 3, roof_planted: 2, massing: 3 };

const DIR = fileURLToPath(SWATCH_DIR);
const scratchRoot = join(fileURLToPath(new URL("..", import.meta.url)), "build", "test-scratch");
const scratch = () => {
  mkdirSync(scratchRoot, { recursive: true });
  return mkdtempSync(join(scratchRoot, "swatches-"));
};

// A PNG of w × h, 8-bit, colour type `ctype` (0 grey, 2 RGB, 6 RGBA), each
// row with filter `filter`, pixel (x, y) channel c = f(x, y, c).
function png(w, h, ctype, f, filter = 0) {
  const channels = { 0: 1, 2: 3, 6: 4 }[ctype];
  const raw = [];
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    const row = [];
    for (let x = 0; x < w; x += 1) for (let c = 0; c < channels; c += 1) row.push(f(x, y, c) & 255);
    rows.push(row);
  }
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  rows.forEach((row, y) => {
    raw.push(filter);
    const up = y > 0 ? rows[y - 1] : row.map(() => 0);
    row.forEach((v, i) => {
      const a = i >= channels ? row[i - channels] : 0;
      const b = up[i];
      const c = i >= channels ? up[i - channels] : 0;
      const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
      raw.push((v - pred) & 255);
    });
  });
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = ctype;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from(raw))), chunk("IEND", Buffer.alloc(0))]);
}

test("readPng: 8-bit grey, RGB and RGBA under every row filter, read back pixel for pixel; other forms refused by name", () => {
  for (const ctype of [0, 2, 6]) {
    for (const filter of [0, 1, 2, 3, 4]) {
      const f = (x, y, c) => (x * 37 + y * 11 + c * 101 + x * y) % 256;
      const img = readPng(png(7, 5, ctype, f, filter), "made-up.png");
      const channels = { 0: 1, 2: 3, 6: 4 }[ctype];
      assert.deepEqual([img.width, img.height, img.channels], [7, 5, channels]);
      for (let y = 0; y < 5; y += 1) for (let x = 0; x < 7; x += 1) for (let c = 0; c < channels; c += 1) assert.equal(img.data[(y * 7 + x) * channels + c], f(x, y, c), `ctype ${ctype} filter ${filter} at ${x}, ${y}, ${c}`);
    }
  }
  assert.throws(() => readPng(Buffer.from("not a png"), "made-up.png"), /^Error: made-up\.png: not a PNG/u);
  const sixteen = png(2, 2, 2, () => 0);
  sixteen[24] = 16;
  assert.throws(() => readPng(sixteen, "made-up.png"), /made-up\.png: bit depth 16, colour type 2.*not 8-bit grey, RGB or RGBA/u);
});

test("each roof material has its own surface relief across all its colours", () => {
  const normal = (id) => createHash("sha256").update(readFileSync(join(DIR, id, "normal.png"))).digest("hex");
  const used = new Set(PALETTE.swatches.filter(s => !s.material.startsWith("roof_") && !FLAT_SWATCH_MATERIALS.includes(s.material)).map(s => normal(s.id)));
  for (const [material, colours] of Object.entries(PALETTE.roof)) {
    const maps = new Set(Object.values(colours).map(normal));
    if (material === "tile") assert.equal(maps.size, Object.keys(colours).length, "each tile colour has its own relief");
    for (const map of maps) {
      assert.ok(!used.has(map), `${material} shares another material's normal map`);
      used.add(map);
    }
  }
});

test("navy brick uses a brick texture dialled to the navy seed", () => {
  const id = PALETTE.wall.brick.navy;
  const swatch = PALETTE.swatches.find((s) => s.id === id);
  assert.equal(swatch?.material, "brick");
  assert.equal(swatch.seed, "navy");
  const { data, channels } = readPng(readFileSync(join(DIR, id, "basecolor.png")), id);
  const sums = [0, 0, 0];
  for (let i = 0; i < data.length; i += channels)
    for (let c = 0; c < 3; c += 1) sums[c] += data[i + c];
  assert.deepEqual(sums.map((sum) => Math.round(sum / (data.length / channels))), [...Buffer.from(swatch.colour.slice(1), "hex")]);
});

test("the game's library: every palette swatch but glass and frame has a set, read whole (three 1024² maps, its tile size the recipe's, its roughness map's mean the palette's within 0.01, measured)", () => {
  const library = readSwatchLibrary(PALETTE, SWATCH_DIR, { pixels: true });
  const want = PALETTE.swatches.filter((s) => !FLAT_SWATCH_MATERIALS.includes(s.material)).map((s) => s.id).sort();
  assert.deepEqual([...library.keys()].sort(), want);
  for (const s of PALETTE.swatches) {
    if (!library.has(s.id)) continue;
    const set = library.get(s.id);
    assert.equal(set.tile_m, RECIPE_TILE_M[s.material], `${s.id}: tile size`);
    assert.ok(Math.abs(set.roughness_mean - s.roughness) <= ROUGHNESS_TOLERANCE, `${s.id}: roughness map mean ${set.roughness_mean}, palette ${s.roughness}`);
    // dial.json, the dial's record, agrees with the palette it was dialled to.
    const dial = JSON.parse(readFileSync(join(DIR, s.id, "dial.json"), "utf8"));
    assert.equal(dial.swatch, s.id);
    assert.equal(dial.target_colour, s.colour, `${s.id}: dialled to the palette's colour`);
    assert.equal(dial.roughness_target, s.roughness, `${s.id}: dialled to the palette's roughness`);
  }
});

test("tileMaterials: a textured swatch is the material swatch_<id> in the palette's colour, roughness and metallic; glass and frame add none; building is massing.default's", () => {
  const library = readSwatchLibrary(PALETTE);
  const all = tileMaterials(GAME_MATERIALS, PALETTE, library);
  for (const s of PALETTE.swatches) {
    const m = all[swatchMaterial(s.id)];
    if (FLAT_SWATCH_MATERIALS.includes(s.material)) {
      assert.equal(m, undefined, `${s.id} is drawn flat`);
      continue;
    }
    assert.deepEqual(m, { colour: [1, 3, 5].map((k) => Number.parseInt(s.colour.slice(k, k + 2), 16) / 255), roughness: s.roughness, metallic: s.metallic, swatch: s.id });
  }
  for (const name of Object.keys(GAME_MATERIALS)) assert.deepEqual(all[name], GAME_MATERIALS[name]);
  assert.equal(GAME_MATERIALS.building.swatch, "massing.default");
  const wrong = structuredClone(GAME_MATERIALS);
  wrong.building.roughness = 0.5;
  assert.throws(() => tileMaterials(wrong, PALETTE, library), /game\/materials\.json: building is drawn in massing\.default's texture set: its roughness 0\.5 is not the palette's 0\.92/u);
  const named = structuredClone(GAME_MATERIALS);
  named.building.swatch = "brick.9";
  assert.throws(() => tileMaterials(named, PALETTE, library), /game\/materials\.json: building names swatch brick\.9, which has no texture set/u);
});

// A made-up library: the real sets of brick.0 and roof.0 copied, under a
// palette of those two and glass.0.
const madeUp = () => {
  const dir = scratch();
  for (const id of ["brick.0", "roof.0"]) cpSync(join(DIR, id), join(dir, id), { recursive: true });
  const palette = { ...PALETTE, swatches: PALETTE.swatches.filter((s) => ["brick.0", "roof.0", "glass.0"].includes(s.id)) };
  return { dir, palette };
};

test("refused, naming the swatch and the file: a swatch with no set, a missing map, a set for a flat or unknown swatch, a malformed texture.json, a tile size, an inverted roughness map", () => {
  const cases = [
    ["a missing set", ({ dir }) => rmSync(join(dir, "roof.0"), { recursive: true }), /swatch roof\.0 has no texture set: no .*roof\.0\/texture\.json/u],
    ["a missing map", ({ dir }) => rmSync(join(dir, "brick.0", "normal.png")), /swatch brick\.0: no .*brick\.0\/normal\.png/u],
    ["a set for a flat swatch", ({ dir }) => cpSync(join(dir, "roof.0"), join(dir, "glass.0"), { recursive: true }), /glass\.0: a texture set for a swatch drawn flat \(glass and frame\)/u],
    ["a set for no swatch", ({ dir }) => cpSync(join(dir, "roof.0"), join(dir, "roof.7"), { recursive: true }), /roof\.7: a texture set for no swatch of the palette/u],
    ["another swatch's texture.json", ({ dir }) => cpSync(join(dir, "roof.0", "texture.json"), join(dir, "brick.0", "texture.json")), /brick\.0\/texture\.json: names swatch roof\.0, not brick\.0/u],
    ["no tile size", ({ dir }) => edit(dir, "brick.0", (t) => delete t.tile_m), /brick\.0\/texture\.json: tile_m undefined is not a size in metres/u],
    ["a roughness mean off the palette", ({ dir }) => edit(dir, "brick.0", (t) => (t.roughness_mean = 0.1)), /brick\.0\/texture\.json: roughness_mean 0\.1 is not the palette's 0\.9 within 0\.01/u],
  ];
  for (const [what, breakIt, pattern] of cases) {
    const lib = madeUp();
    readSwatchLibrary(lib.palette, lib.dir);
    breakIt(lib);
    assert.throws(() => readSwatchLibrary(lib.palette, lib.dir), pattern, what);
    rmSync(lib.dir, { recursive: true });
  }
  // The pixels: an inverted roughness map (its mean 1 - 0.9) under the
  // texture.json that says 0.9, and a map of another size.
  const lib = madeUp();
  const rough = readPng(readFileSync(join(lib.dir, "brick.0", "roughness.png")), "roughness.png");
  writeFileSync(join(lib.dir, "brick.0", "roughness.png"), png(rough.width, rough.height, 0, (x, y) => 255 - rough.data[(y * rough.width + x) * rough.channels]));
  readSwatchLibrary(lib.palette, lib.dir);
  assert.throws(() => readSwatchLibrary(lib.palette, lib.dir, { pixels: true }), /brick\.0\/roughness\.png: its mean 0\.10\d+ is not texture\.json's roughness_mean 0\.899/u);
  writeFileSync(join(lib.dir, "brick.0", "roughness.png"), png(16, 16, 0, () => 230));
  assert.throws(() => readSwatchLibrary(lib.palette, lib.dir, { pixels: true }), /brick\.0\/roughness\.png: 16 × 16, not 1024 × 1024/u);
  // Block compression works in 4 × 4 texels: a side that is not a multiple
  // of 4 is padded and slides the texture on its wall (treasure-island,
  // LEARNINGS.md). Refused by that reason before the size.
  writeFileSync(join(lib.dir, "brick.0", "roughness.png"), png(1022, 1022, 0, () => 230));
  assert.throws(() => readSwatchLibrary(lib.palette, lib.dir, { pixels: true }), /brick\.0\/roughness\.png: 1022 × 1022, a side not a multiple of 4/u);
  // The roughness map is imported lossless, one byte a texel: 8-bit grey.
  writeFileSync(join(lib.dir, "brick.0", "roughness.png"), png(1024, 1024, 2, () => 230));
  assert.throws(() => readSwatchLibrary(lib.palette, lib.dir, { pixels: true }), /brick\.0\/roughness\.png: 3 channels, not 8-bit grey/u);
  rmSync(lib.dir, { recursive: true });
});

function edit(dir, id, change) {
  const file = join(dir, id, "texture.json");
  const t = JSON.parse(readFileSync(file, "utf8"));
  change(t);
  writeFileSync(file, JSON.stringify(t));
}

// How Godot imports each map (docs/LOOKS.md, Textures; treasure-island's
// scheme, project.godot [importer_defaults]): VRAM-compressed with mipmaps
// and Detect 3D off (the editor can otherwise rewrite the mode); normal maps
// as normal maps (BC5). The roughness map is the one data texture: lossless
// (one byte a texel, grey), since DXT1 drew 11 of the 50 maps' means more
// than the 0.01 the game holds them to off (the worst 0.0187; measured,
// Metal).
const IMPORT = {
  basecolor: { "compress/mode": "2", "compress/high_quality": "false", "compress/normal_map": "2", "detect_3d/compress_to": "0", "mipmaps/generate": "true" },
  normal: { "compress/mode": "2", "compress/high_quality": "false", "compress/normal_map": "1", "detect_3d/compress_to": "0", "mipmaps/generate": "true" },
  roughness: { "compress/mode": "0", "compress/normal_map": "2", "detect_3d/compress_to": "0", "mipmaps/generate": "true" },
};
test("the game's library imports: base colour and normal VRAM-compressed, roughness lossless, all with mipmaps and Detect 3D off", () => {
  const library = readSwatchLibrary(PALETTE);
  assert.ok(library.size > 0, "no sets read");
  const wrong = [];
  for (const id of library.keys())
    for (const [map, want] of Object.entries(IMPORT)) {
      const file = join(DIR, id, `${map}.png.import`);
      const params = Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[a-z0-9_/]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      for (const [k, v] of Object.entries(want)) if (params[k] !== v) wrong.push(`${id}/${map}: ${k}=${params[k]}, not ${v}`);
    }
  assert.deepEqual(wrong, []);
});

// The project's import settings the sets rely on (docs/LOOKS.md, Textures;
// treasure-island's scheme): [importer_defaults] texture VRAM-compressed
// with mipmaps and Detect 3D off, and ETC2/ASTC imported too (the web
// export on phones needs them; without the setting they are never made).
test("the game's project.godot: texture import defaults VRAM-compressed, mipmapped, Detect 3D off; ETC2/ASTC imported", () => {
  const file = new URL("../game/project.godot", import.meta.url);
  const sections = {};
  let at = "";
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const head = /^\[([a-z_]+)\]$/u.exec(line);
    if (head) at = head[1];
    else (sections[at] ??= []).push(line);
  }
  const body = (name) => {
    assert.ok(sections[name], `game/project.godot: no [${name}] section`);
    return sections[name].join("\n");
  };
  const defaults = /^texture=(\{[^}]*\})$/mu.exec(body("importer_defaults"));
  assert.ok(defaults, "game/project.godot [importer_defaults]: no texture={...}");
  assert.deepEqual(JSON.parse(defaults[1]), { "compress/mode": 2, "detect_3d/compress_to": 0, "mipmaps/generate": true }, "game/project.godot [importer_defaults] texture");
  assert.match(body("rendering"), /^textures\/vram_compression\/import_etc2_astc=true$/mu, "game/project.godot [rendering]: textures/vram_compression/import_etc2_astc=true");
});
