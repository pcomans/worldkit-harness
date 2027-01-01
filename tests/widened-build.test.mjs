// The real build of a made-up place across a line where the grid's tiles
// widen (pipeline/lib/quad-grid.mjs span): a wide tile's side is there two
// narrow tiles' sides, and the place's street and house stand on both.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";

import { createProjection } from "../pipeline/lib/projection.mjs";
import { cellOf, contentUri, lineLat, tileId, tilesBeside } from "../pipeline/lib/quad-grid.mjs";
import { tileFiles } from "../pipeline/lib/tile-files.mjs";
import { sideMismatches } from "../pipeline/lib/tiles3d-write.mjs";
import { execBuild } from "./fixtures/slice-synthetic.mjs";
import { markMadeUp } from "./fixtures/made-up.mjs";
import { writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { temporaryDir } from "./helpers.mjs";
import { planWorld } from "../tools/lib/world-host.mjs";
import { validate } from "../tools/world-release.mjs";

const LINE = lineLat(7, 107);
const ORIGIN = { lon: -78.7497, lat: LINE };
const projection = createProjection(ORIGIN);
const lonLat = (p) => projection.toLonLat(p).map((v) => Number(v.toFixed(7)));
const WAYS = [
  { points: [[-60, -90], [-20, -20], [30, 25], [70, 90]], tags: { highway: "residential", name: "Test Street" } },
  { points: [[-60, 0], [70, -4]], tags: { highway: "service" } },
  { points: [[-50, -8], [-38, -8], [-38, 9], [-50, 9], [-50, -8]], tags: { building: "house", height: "7" } },
];

function osm() {
  const nodes = [], ref = (p) => { const [lon, lat] = lonLat(p); nodes.push(`<node id="${nodes.length + 1}" lat="${lat}" lon="${lon}"/>`); return nodes.length; };
  const ways = WAYS.map(({ points, tags }, k) => {
    const ring = String(points[0]) === String(points.at(-1)), refs = points.slice(0, ring ? -1 : undefined).map(ref);
    return `<way id="${k + 1}">${[...refs, ...(ring ? [refs[0]] : [])].map((r) => `<nd ref="${r}"/>`).join("")}${Object.entries(tags).map(([key, v]) => `<tag k="${key}" v="${v}"/>`).join("")}</way>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="hand-written">\n${[...nodes, ...ways].join("\n")}\n</osm>\n`;
}

test("a place across the line where tiles widen builds whole: every shared side the same, one wide tile against two narrow ones", { timeout: 300_000 }, async () => {
  const dir = temporaryDir(), input = join(dir, "input"), out = join(dir, "out");
  mkdirSync(input);
  const place = join(input, "place.json");
  writeFileSync(place, JSON.stringify({
    id: "widened-test", display_name: "A made-up place where tiles widen", origin: ORIGIN,
    clip_polygon: [[-70, -100], [80, -100], [80, 100], [-70, 100]].map(lonLat),
    osm: "place.osm", terrain: "terrain.tif", terrain_grid_m: 2, water_level_m: "none",
  }));
  markMadeUp(input, "tests/widened-build.test.mjs");
  writeFileSync(join(input, "place.osm"), osm());
  writeTerrain(join(input, "terrain.tif"), (e, n) => 20 + 0.03 * e + 2 * Math.sin(n / 40) + Math.sin(e / 17), { origin: ORIGIN, extent: { halfEastM: 480, halfNorthM: 460, pixelM: 2 } });
  const { code, output } = await execBuild(place, out, [`--start=${cellOf(LINE + 0.0002, ORIGIN.lon)}`]);
  assert.equal(code, 0, output.slice(-3000));

  const tiles = [14, 15, 16, 17, 18].flatMap((L) => tileFiles(join(out, "tiles"), L));
  const at = new Map(tiles.map((t) => [tileId(t.L, t.x, t.y), t]));
  let pairs = 0;
  for (const t of tiles) {
    const { south } = tilesBeside(t.L, t.x, t.y);
    if (south.length === 2 && south.every((n) => at.has(tileId(n.L, n.x, n.y)))) pairs += 1;
  }
  assert.ok(pairs >= 5, `${pairs} wide tiles with both narrow tiles beside them`);
  assert.deepEqual(sideMismatches(tiles.map((t) => ({ ...t, glb: readFileSync(t.path) }))), []);

  // The release reads the same tree: a page for every tile, a root for the widened band.
  const files = { assets: {} };
  for (const { variants } of JSON.parse(readFileSync(join(out, "tiles/library.json"), "utf8")).kinds)
    for (const [folder, models] of variants.flatMap((v) => [["trees", v.models ?? []], ["models/structures", v.lods ?? []]]))
      for (const { file, sha256 } of models) {
        const path = join(out, "assets", folder, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, "");
        files.assets[`${folder}/${file}`] = sha256;
      }
  const pages = new Map(), read = [];
  validate(out, files, { page: (path, bytes) => pages.set(path, { bytes, tiles: {}, streets: {} }), tile: (_, path) => read.push(path) });
  assert.deepEqual(read.sort(), tiles.map((t) => contentUri(t.L, t.x, t.y)).sort());
  const { roots } = JSON.parse(planWorld(new Map(), pages, {}).bytes);
  assert.deepEqual(Object.keys(roots).sort(), ["7/35/107/s/0/0/0.subtree", "7/36/107/s/0/0/0.subtree", "e/s/0/0/0.subtree", "w/s/0/0/0.subtree"]);
  assert.match(output, /ground check, level 0: \d+ triangles, 0 open edges, 0 T-junctions/);
});
