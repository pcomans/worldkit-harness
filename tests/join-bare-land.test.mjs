// Bare land joined to a built world (docs/BARE_LAND.md, Joining): made-up cells by a made-up shore, on both sides of
// the latitude where tiles widen, through the command itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { openBuilt } from "../pipeline/lib/built-ground.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { inventory } from "../pipeline/lib/file-inventory.mjs";
import { NO_OBJECTS, OBJECT_LIBRARY_FILE } from "../pipeline/lib/object-models.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { childTiles, createPlanLattice, span, tileAt, tileBounds, tileId, tileLonLat, tileSizeM, tilesUnder } from "../pipeline/lib/quad-grid.mjs";
import { MATERIALS, tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { sideMismatches, tileGlb, writeWorld } from "../pipeline/lib/tiles3d-write.mjs";
import { degreeFiles, degreeName } from "../pipeline/lib/world-terrain.mjs";
import { validate } from "../tools/world-release.mjs";
import { degree } from "./made-up-degree.mjs";

const SEA = 0.9, LINE = 60.46875, SHORE = 19.9, LOWER = 6;
const hill = (lon, lat) => 40 * Math.sin(lon * 90) * Math.cos(lat * 110) + 60;
/** The built world's ground: its own, LOWER than the worldwide heights, and at each level a little different. */
const ground = (lon, lat, L) => hill(lon, lat) + SEA - LOWER + 0.1 * (18 - L) * Math.sin(lon * 3000 + lat * 2000);
const METADATA = { level_vertical_tolerance_m: [0.03, 0.15, 0.4, 0.8, 1.6], level_skirt_m: [0.55, 0.55, 1.2, 1.2, 2.4], draw_hysteresis_m: 440 };

const narrow = { L: 14, ...tileAt(14, 20.3, LINE - 0.001) }, wide = { L: 14, ...tileAt(14, 20.3, LINE + 0.001) }, shore = { L: 14, ...tileAt(14, SHORE - 0.001, 60.3) };
const cell = (t, i, j) => [`${4 * t.x + i}/${4 * t.y + j}`];
const CELLS = new Map([
  // Up to the line from the south and from the north, one on each side of it side by side, and alone in a corner.
  ...[[1, 3], [2, 3], [2, 2], [0, 0]].map(([i, j]) => [...cell(narrow, i, j), "land"]),
  ...[[1, 0], [2, 0], [2, 1], [3, 3]].map(([i, j]) => [...cell(wide, i, j), "land"]),
  // At the shore: sea, and by itself a quay, whose ground ends in a wall over the sea.
  ...[[0, 0], [1, 0], [1, 1]].map(([i, j]) => [...cell(shore, i, j), "sea"]), [...cell(shore, 3, 2), "quay"],
]);

/** The made-up world: every tile of its cells. Ground has points at thirds of a cell, not where bare land has its own. */
function makeCity(out, water = SEA) {
  const b = tileBounds(14, narrow.x, narrow.y), projection = createProjection({ lon: b.west, lat: b.north }), lattice = createPlanLattice(projection), tiles = [];
  const wanted = new Map();
  for (const key of CELLS.keys()) {
    const [x, y] = key.split("/").map(Number);
    for (const t of [{ L: 14, x: x >> 2, y: y >> 2 }, { L: 15, x: x >> 1, y: y >> 1 }, { L: 16, x, y }, ...tilesUnder(16, x, y, 17), ...tilesUnder(16, x, y, 18)]) wanted.set(tileId(t.L, t.x, t.y), t);
  }
  for (const { L, x, y } of wanted.values()) {
    const over = L < 16 ? tilesUnder(L, x, y, 16).filter((c) => CELLS.has(`${c.x}/${c.y}`)) : [{ x: x >> (L - 16), y: y >> (L - 16) }];
    if (L >= 16 && CELLS.get(`${over[0].x}/${over[0].y}`) === "sea") { tiles.push({ L, x, y, openWater: true }); continue; }
    const vertices = [], triangles = [], known = new Map(), [id, rect] = [tileId(L, x, y), lattice.rect(L, x, y)];
    const vertex = (point, height) => { const key = `${point},${height}`; if (!known.has(key)) known.set(key, vertices.push({ point, height }) - 1); return known.get(key); };
    for (const c of over) {
      const kind = CELLS.get(`${c.x}/${c.y}`), [w, s, e, n] = L < 16 ? lattice.rect(16, c.x, c.y) : rect, across = span(16, c.y) > 1 ? 6 : 3;
      // Up its sides, two points are one step of the file apart.
      const ups = L <= 16 ? [0, 1 / 3, 1 / 3 + (rect[3] - rect[1]) / 65535 / (n - s), 2 / 3, 1] : [0, 1 / 3, 2 / 3, 1], up = ups.length - 1;
      const at = (i, j) => [Math.round(w + ((e - w) * i) / across), Math.round(s + (n - s) * ups[j])];
      const high = (p) => (kind === "quay" ? 5 : ground(...projection.toLonLat([p[0] / 1000, p[1] / 1000]), L));
      for (let j = 0; j < up; j += 1) for (let i = 0; i < across; i += 1) {
        const sea = kind === "sea" || (kind === "quay" && L <= 16 && i < across / 3), four = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)].map((p) => vertex(p, sea ? SEA : high(p))), key = sea ? "sea:outside" : "yard";
        triangles.push({ key, corners: [four[0], four[1], four[2]] }, { key, corners: [four[0], four[2], four[3]] });
        if (kind === "quay" && L <= 16 && i === across / 3) { const [p, q] = [at(i, j), at(i, j + 1)], foot = vertex(p, SEA); triangles.push({ key: "skirt", corners: [foot, vertex(p, 5), vertex(q, 5)] }, { key: "skirt", corners: [foot, vertex(q, 5), vertex(q, SEA)] }); }
      }
    }
    const used = new Set(triangles.map((t) => t.key)), palette = [["yard", "area_yard"], ["sea:outside", "water"], ["skirt", "skirt"]].filter(([key]) => used.has(key)).map(([key, material]) => ({ key, material }));
    const box = L === 14 ? [{ footprint: [[[[0, 0], [9, 0], [9, 9], [0, 9]].map(([i, j]) => [rect[0] / 1000 + 5 + i, rect[1] / 1000 + 5 + j])]], base_elevation_m: 20, height_m: 7 }] : [];
    const stage = tileStage({ vertices, triangles, palette, buildings: box, barriers: [], pieces: [], decks: [] }, { level: 18 - L, rect, skirt_m: METADATA.level_skirt_m[18 - L], name: id });
    tiles.push({ L, x, y, glb: tileGlb(stage, { L, x, y, rectMm: rect, projection, materials: MATERIALS }) });
  }
  assert.deepEqual(sideMismatches(tiles, SEA), [], "the made-up world is a good one");
  writeWorld({ out, tiles, metadata: { ...METADATA, water_level_m: water, starts: [{ name: "a", lat: LINE, lon: 20.3, height_m: 9, heading_deg: 0 }] } });
  writeFileSync(join(out, OBJECT_LIBRARY_FILE), JSON.stringify(NO_OBJECTS));
}

const dir = mkdtempSync(join(tmpdir(), "join-bare-")), heights = join(dir, "heights"), command = fileURLToPath(new URL("../pipeline/build-bare-land.mjs", import.meta.url));
const boxes = [narrow, shore].map((t) => { const b = tileBounds(14, t.x, t.y), s = b.east - b.west; return [b.west - s / 2, b.south - s / 2, b.east + s / 2, b.north + 1.5 * s]; });
const build = (out, ...more) => spawnSync(process.execPath, [command, ...boxes.map((b) => `--box=${b}`), `--heights=${heights}`, `--out=${join(dir, out)}`, "--workers=2", ...more], { encoding: "utf8" });
let city, joined, old, now;
before(() => {
  mkdirSync(heights);
  const names = [];
  for (const lon of [19, 20]) {
    const name = degreeName(lon, 60), [raw, water] = degreeFiles(name).map(([, file]) => join(heights, file));
    degree(raw, lon, 60, 600, { float: true, value: (x, y) => (x < SHORE ? 0 : hill(x, y)) });
    degree(water, lon, 60, 600, { float: false, value: (x) => (x < SHORE ? 1 : 0) });
    names.push(name);
  }
  writeFileSync(join(heights, "tileList.txt"), names.join("\n"));
  [city, joined] = [join(dir, "city"), join(dir, "joined")];
  makeCity(join(city, "tiles"));
  const { status, stderr } = build("joined", `--world=${city}`);
  assert.equal(status, 0, stderr);
  old = openBuilt(join(city, "tiles"));
  now = openBuilt(join(joined, "tiles"));
});
after(() => rmSync(dir, { recursive: true }));

const bytesOf = (t) => readFileSync(t.from), coarse = (tiles) => [...tiles.values()].filter((t) => t.L <= 16);
const has = (world, { L, x, y }) => world.tiles.has(tileId(L, x, y));
const isAlone = (t) => t.L <= 16 && !childTiles(t.L, t.x, t.y).some((c) => has(now, c));
const given = () => coarse(now.tiles).map((t) => (isAlone(t) ? { ...t, alone: true } : t));
const mixed = () => coarse(old.tiles).filter((t) => t.L < 16 && tilesUnder(t.L, t.x, t.y, 16).some((c) => !old.built(c.x, c.y)));
/** Its ground and water but the faces that stand, in the tile's metres. */
const lying = (t) => readTile(bytesOf(t), t).meshes().filter(({ kind }) => kind === "ground" || kind === "water").flatMap(({ kind, triangles }) => triangles.map((corners) => ({ kind, corners, area: ((corners[1][2] - corners[0][2]) * (corners[2][0] - corners[0][0]) - (corners[1][0] - corners[0][0]) * (corners[2][2] - corners[0][2])) / 2 }))).filter(({ area }) => area);

test("the built world's own tiles stay as they are, but for the land added to those partly built", () => {
  const changed = new Set(mixed().map((t) => tileId(t.L, t.x, t.y)));
  assert.equal(changed.size, 3 + 3 + 3 + 2);
  for (const [id, t] of old.tiles) {
    const u = now.tiles.get(id);
    assert.ok(u, id);
    if (t.openWater) assert.ok(u.openWater, id);
    else assert.equal(bytesOf(t).equals(bytesOf(u)), !changed.has(id), id);
  }
});

test("a partly built tile keeps all it had", () => {
  const all = (t) => readTile(bytesOf(t), t).meshes().flatMap(({ kind, primitives }) => primitives.flatMap(({ material, q, p, indices }) => Array.from({ length: indices.length / 3 }, (_, k) => [0, 1, 2].map((c) => 3 * indices[3 * k + c]).map((v) => ({ key: `${kind} ${material.name} ${q[v]},${q[v + 2]}`, h: p[v + 1] })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.h - b.h)))));
  for (const t of mixed()) {
    const there = Map.groupBy(all(now.tiles.get(tileId(t.L, t.x, t.y))), (c) => c.map(({ key }) => key).join());
    for (const c of all(t)) assert.ok(there.get(c.map(({ key }) => key).join())?.some((u) => u.every(({ h }, k) => Math.abs(h - c[k].h) < 0.002)), `${tileId(t.L, t.x, t.y)}: ${c.map(({ key, h }) => `${key} ${h}`).join("; ")}`);
  }
});

test("nothing is left unbuilt round it, and no place is covered twice", () => {
  const made = given().filter((t) => !t.openWater && !(has(old, t) && tilesUnder(t.L, t.x, t.y, 18).every((c) => has(old, c))));
  assert.ok(made.length > 40);
  for (const t of made) {
    const { W, H } = tileSizeM(t.L, t.y), faces = lying(t);
    assert.ok(faces.every(({ area }) => area > -0.05), `${tileId(t.L, t.x, t.y)}: a face is turned over`);
    const sum = faces.reduce((a, { area }) => a + area, 0);
    assert.ok(Math.abs(sum / (W * H) - 1) < 1e-4, `${tileId(t.L, t.x, t.y)}: ${sum} of ${W * H} m²`);
  }
  for (const t of [narrow, wide, shore]) for (const c of tilesUnder(14, t.x, t.y, 16)) assert.ok(has(now, { L: 16, ...c }) || has(now, { L: 15, x: c.x >> 1, y: c.y >> 1 }), `${c.x}/${c.y}`);
});

test("every side is the same in both its tiles, where built and bare land meet and where tiles widen", () => {
  assert.deepEqual(sideMismatches(given(), SEA).filter((d) => d.only_a + d.only_b || d.gap_mm > 1), []);
});

test("beside built land the tiles of bare land are cells, each alone; farther off one is a whole block", () => {
  for (const key of CELLS.keys()) {
    if (CELLS.get(key) === "sea") continue;
    const [x, y] = key.split("/").map(Number);
    for (const [i, j] of [[x - 1, y], [x + 1, y]]) assert.ok(has(now, { L: 16, x: i, y: j }), `${i}/${j}`);
  }
  assert.ok(given().some((t) => t.L === 14 && t.alone && !t.openWater));
  for (const t of given()) if (!t.openWater) assert.equal(readTile(bytesOf(t), t).json.asset.extras.alone ?? false, t.alone ?? false, tileId(t.L, t.x, t.y));
});

/** How far a tile's land lies off the worldwide heights at each of its points, with how far that is from built land (m). */
const off = (t) => {
  const at = tileLonLat(t.L, t.x, t.y);
  return readTile(bytesOf(t), t).meshes().filter(({ kind }) => kind === "ground").flatMap(({ points }) => points.map(({ tile: [x, h, z] }) => { const [lon, lat] = at(x, z); return { lon, lat, d: h - hill(lon, lat) - SEA }; }));
};
test("bare land comes down to lower built land, and goes back to its own height", () => {
  const near = now.tiles.get(tileId(16, 4 * narrow.x + 3, 4 * narrow.y + 2)), inner = off(near).filter(({ lon, lat, d }) => { const b = tileBounds(16, near.x, near.y); return d > -7.5 && lon > b.west + 1e-5 && lon < b.east - 1e-5 && lat > b.south + 1e-5 && lat < b.north - 1e-5; });
  assert.ok(inner.length > 4 && inner.every(({ d }) => d < -2), inner.map(({ d }) => d.toFixed(1)).join());
  const far = given().filter((t) => t.L === 14 && t.alone && !t.openWater && t.y < narrow.y && t.x > shore.x + 9);
  const middle = far.flatMap((t) => { const b = tileBounds(14, t.x, t.y); return off(t).filter(({ lat }) => lat > b.south + 1e-4 && lat < b.south + (b.north - b.south) / 3); });
  assert.ok(middle.length && middle.every(({ d }) => Math.abs(d) < 3), "the worldwide heights, raised by what the seas differ by");
});

test("where built ground ends in a wall over the sea, so does the bare land beside it", () => {
  const south = { L: 16, x: 4 * shore.x + 3, y: 4 * shore.y + 1 }, t = now.tiles.get(tileId(16, south.x, south.y)), tile = readTile(bytesOf(t), t);
  assert.ok(tile.features.some(({ key }) => key === "skirt"));
  const side = tile.meshes().flatMap(({ kind, points }) => points.filter(({ q }) => q[2] === 0).map(({ q, tile: [, h] }) => ({ kind, q: q[0], h })));
  const foot = Math.round(65535 / 3), at = side.filter(({ q }) => Math.abs(q - foot) <= 1).map(({ h }) => h);
  assert.ok(at.some((h) => Math.abs(h - 5) < 0.01) && at.some((h) => Math.abs(h - SEA) < 0.01), at.join());
});

test("the joined world can be published", () => {
  const ends = given().filter((t) => t.openWater && t.alone);
  assert.ok([14, 16].every((L) => ends.some((t) => t.L === L)), "sea alone, a block and a cell");
  const files = { assets: {}, tiles: inventory(join(joined, "tiles")) };
  cpSync(join(joined, "tiles"), join(dir, "release", "tiles"), { recursive: true });
  validate(join(dir, "release"), files);
});

test("refused: a world that has bare land already, one without a sea level, and a folder with a world in it", () => {
  assert.match(build("again", `--world=${joined}`).stderr, /is bare land: join the world it was made round/);
  assert.match(build("joined", `--world=${city}`).stderr, /holds a world already/);
  const dry = join(dir, "dry"), tileset = JSON.parse(readFileSync(join(city, "tiles", "tileset.json"), "utf8"));
  delete tileset.metadata.properties.water_level_m;
  spawnSync("cp", ["-R", city, dry]);
  writeFileSync(join(dry, "tiles", "tileset.json"), JSON.stringify(tileset));
  assert.match(build("dried", `--world=${dry}`).stderr, /has no water level/);
  assert.ok(!existsSync(join(dir, "dried")));
});
