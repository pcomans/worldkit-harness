// Sea cells (docs/PLACE.md, sea_area): the halving grid's cells (T2, grid
// level 16, each 16/<x>/<y>) that the sea area takes in whole, off the
// place's land, that the map's coastline says are water and that hold
// nothing mapped but water and what may stand in the sea. Each is built as
// the water at the water level at every tile level, its sides matching its
// neighbours'; a shore cell that is mostly water is built as sea too; another shore cell, a land, refused or undecided one is not built. A
// deck is planned anywhere in the place's grid cells, land or sea
// (docs/DECKS.md, Where a deck is drawn): over the sea cells, and over the
// part of a land cell outside the outline. A sea area whose map the extract
// was not cut to take in is refused, writing nothing; a cell whose nearest
// coastline lies past the extract's edge (the sea area does not reach the
// coastline there) is undecided like any other, listed with why and not
// built. The place file's own checks of a sea area run first;
// the fetch's extract polygon takes the sea area in. Each rule is tried on
// two made-up places (tests/fixtures/sea-place.mjs): the open row and the
// span between two shores; the deck rule on the span and on a land cell's
// water outside the outline with no sea area at all.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { loadPlace, validatePlace } from "../pipeline/lib/place.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { contentUri, tileAt } from "../pipeline/lib/quad-grid.mjs";
import { clipGeoJson } from "../tools/lib/fetch-plan.mjs";
import { ClipType, combine, difference } from "../pipeline/lib/booleans.mjs";
import { area } from "../pipeline/lib/geometry.mjs";
import { CELLS, LINE_LON, OPEN, SPAN_AREAS, WATER, lonLat, writeSeaPlace } from "./fixtures/sea-place.mjs";
import { checkBuiltPlace } from "./built-place-check.mjs";
import { planBox, treeTiles } from "./reader.mjs";
import { ORIGIN } from "./fixtures/sea-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const BUILD = fileURLToPath(new URL("../pipeline/build-slice.mjs", import.meta.url));
const build = (place, out, extra = []) => new Promise((done) => {
  execFile(process.execPath, [BUILD, place, out, ...(extra.some((a) => /^--(start|block)=/u.test(a)) ? [] : [`--start=${JSON.parse(readFileSync(place)).id === "sea-corner" ? CELLS.N : CELLS.SW}`]), ...extra], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const refusedBy = async (dir, name, options, pattern, extra = []) => {
  const result = await build(writeSeaPlace(join(dir, name), options), join(dir, name, "out"), extra);
  assert.notEqual(result.code, 0, `${name}: built`);
  assert.match(result.output, pattern, `${name}: ${result.output.slice(-3000)}`);
  assert.ok(!existsSync(join(dir, name, "out", "world.json")) && !existsSync(join(dir, name, "out", "tiles")), `${name}: wrote a world`);
};
const projection = createProjection(ORIGIN);
const GRID_ID = /^16\/\d+\/\d+$/u;
const cellOfId = (id) => id.split("/").slice(1).map(Number);
// A plan point's grid cell (T2).
const gridIdAt = (p) => {
  const [lon, lat] = projection.toLonLat(p);
  const { x, y } = tileAt(16, lon, lat);
  return `16/${x}/${y}`;
};
// Whether a plan point lies in (or on) a plan triangle.
const inTriangle = (p, [a, b, c]) => {
  const side = (u, v) => (v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0]);
  const [d1, d2, d3] = [side(a, b), side(b, c), side(c, a)];
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
// A triangle's middle in plan metres.
const middle = (tri) => [0, 1].map((k) => tri.mm.reduce((s, p) => s + p[k], 0) / 3000);
// The places tried: the open row's sea area grown to take whole grid cells
// in (shore cells at the island and the mainland, a refused cell at the
// water that is also a land use), and the span between two shores.
const OPEN_GROWN = [[205, -400], [3350, -400], [3350, 700], [205, 700]].map(lonLat);
const PLACES = {
  open: { layout: "open", fields: { sea_area: OPEN_GROWN } },
  span: { layout: "span", fields: { clip_polygon: undefined, areas: SPAN_AREAS } },
};

// Built, read back: todo.json, and every tile T0 to T4 (checkBuiltPlace).
async function builtSea(dir, name, options) {
  const out = join(dir, name, "out");
  const result = await build(writeSeaPlace(join(dir, name), options), out);
  assert.equal(result.code, 0, `${name}: ${result.output.slice(-3000)}`);
  const todo = JSON.parse(readFileSync(join(out, "todo.json"), "utf8"));
  return { out, result, todo, ...checkBuiltPlace(out, projection) };
}

test("a sea area's grid cells (T2, 16/<x>/<y>) are built as the water at the water level at every tile level, every side matching, and so is a shore cell that is mostly water; other shore cells, refused and undecided ones are not built (the open row and the span)", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  for (const [name, options] of Object.entries(PLACES)) {
    const { out, todo, report, problems, tiles, result, world } = await builtSea(dir, name, options);
    const sea = [...todo.sea_area.sea, ...todo.sea_area.shore_built].sort();
    const stats = JSON.parse(readFileSync(join(out, "stats.json"))).tiles;
    assert(stats.some(t => t.open_water), name + ": no open water generated");
    for (const t of stats.filter(t => t.open_water)) {
      assert.equal(t.bytes, 0);
      assert.equal(t.brotli_bytes, 0);
      assert.deepEqual(t.triangles_by_key, { "sea:outside": 2 });
      assert(!existsSync(join(out, "tiles", contentUri(...t.name.split("/").map(Number)))));
    }
    for (const id of sea) assert.match(id, GRID_ID, `${name}: the sea cell ${id} is not a grid cell`);
    assert.ok(sea.length >= 6, `${name}: sea cells ${sea.join(", ")}`);
    assert.deepEqual(problems, [], name);
    assert.deepEqual(report.side_mismatches, { l0: 0, l1: 0, l2: 0, l3: 0, l4: 0 }, name);
    const notBuilt = [...todo.sea_area.shore.filter((id) => !sea.includes(id)), ...todo.sea_area.land, ...todo.sea_area.refused.map((r) => r.code), ...todo.sea_area.undecided.map((u) => u.code)];
    if (name === "open") {
      assert.ok(todo.sea_area.shore_built.length >= 1 && todo.sea_area.shore.length > todo.sea_area.shore_built.length && todo.sea_area.refused.length >= 1, `${name}: shore ${todo.sea_area.shore.join(", ")}; refused ${todo.sea_area.refused.map((r) => r.code).join(", ")}`);
    }
    const t2 = new Set(tiles.filter((t) => t.level === 2).map((t) => t.id));
    for (const id of sea) assert.ok(t2.has(id), `${name}: the sea cell ${id} has no T2 tile`);
    for (const id of notBuilt) assert.ok(!t2.has(id), `${name}: the cell ${id} is built`);
    assert.ok(result.output.includes(`sea cells (place.sea_area): ${sea.join(", ")}, built as the water at ${WATER} m`), `${name}: the build does not say its sea cells`);
    assert.deepEqual(world.sea_cells, sea, `${name}: world.json sea_cells`);
    // At T0 to T4, every ground and water triangle whose middle lies in a
    // sea cell (a metre inside its plan box) is the sea outside, flat at the
    // water; and nine points spread over each sea cell lie, at every level,
    // on such a triangle (none left open, none drawn otherwise).
    for (const id of sea) {
      const [x0, y0, x1, y1] = planBox(16, ...cellOfId(id), projection).map((v) => v / 1000);
      const inCell = ([mx, my]) => mx > x0 + 1 && mx < x1 - 1 && my > y0 + 1 && my < y1 - 1;
      for (const T of [0, 1, 2, 3, 4]) {
        const level = tiles.filter((t) => t.level === T).flatMap((t) => t.triangles.map((tri) => ({ t, tri })));
        for (const { t, tri } of level.filter(({ tri }) => inCell(middle(tri)))) {
          assert.equal(tri.key, "sea:outside", `${name}: T${T} ${t.id}: a ${tri.key} triangle in the sea cell ${id}`);
          for (const h of tri.h) assert.equal(h, WATER, `${name}: T${T} ${t.id}: a height ${h} in the sea cell ${id}`);
        }
        for (const u of [0.1, 0.5, 0.9]) {
          for (const v of [0.1, 0.5, 0.9]) {
            const p = [x0 + u * (x1 - x0), y0 + v * (y1 - y0)];
            const on = level.filter(({ tri }) => inTriangle(p, tri.mm.map(([a, b]) => [a / 1000, b / 1000])));
            assert.ok(on.length > 0, `${name}: T${T}: no triangle under ${p.map((c) => c.toFixed(1))} in the sea cell ${id}`);
            for (const { t, tri } of on) {
              assert.equal(tri.key, "sea:outside", `${name}: T${T} ${t.id}: a ${tri.key} triangle under ${p} in the sea cell ${id}`);
              for (const h of tri.h) assert.equal(h, WATER, `${name}: T${T} ${t.id}: a height ${h} under ${p} in the sea cell ${id}`);
            }
          }
        }
      }
    }
  }
});

test("land that ends on the line between two grid cells meets the water of the next: its face comes down to it", { timeout: 600_000 }, async () => {
  const [south, north] = [[0, 15], [0, 260]].map((p) => lonLat(p)[1]);
  const west = lonLat([15, 15])[0];
  const dir = temporaryDir();
  const place = writeSeaPlace(dir, { layout: "wharf", fields: { clip_polygon: [[west, south], [LINE_LON, south], [LINE_LON, north], [west, north]] } });
  const { code, output } = await build(place, join(dir, "out"), [`--start=${CELLS.SW}`]);
  assert.equal(code, 0, output.slice(-3000));
  const world = JSON.parse(readFileSync(join(dir, "out", "world.json"), "utf8"));
  assert.deepEqual(world.grid_cells.map((cell) => cellOfId(cell)[0]), [CELLS.SW, CELLS.E].map((cell) => cellOfId(cell)[0]));
});

// The decks' T0 triangles' corners, in plan: { x, y, h, tile }.
const deckPoints = (out) => treeTiles(out, { T: 0, projection }).flatMap((t) => t.decks.flatMap((d) => d.triangles.flatMap((tri) => tri.points.map(([x, h, z]) => ({ x, y: -z, h, tile: t.id })))));

test("a deck is drawn over the sea cells, whole from shore to shore (the span's bridge w61, from the west street's end to the island's street)", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  {
    const { out, todo } = await builtSea(dir, "span", PLACES.span);
    const deck = todo.decks.decks.find((d) => d.key === "w61");
    assert.ok(deck, "w61 is no deck");
    assert.deepEqual(deck.lists.ends.filter((e) => e.what === "place_edge"), [], "the deck leaves the place");
    const points = deckPoints(out).filter((p) => Math.abs(p.y - 120) < 10);
    const sea = new Set(todo.sea_area.sea);
    const inSea = new Set(points.filter((p) => sea.has(gridIdAt([p.x, p.y]))).map((p) => p.tile));
    assert.ok(inSea.size >= 15, `${inSea.size} T0 tiles of sea cells hold the deck`);
    // No gap along it: a deck point within 20 m of every station.
    for (let x = 220; x <= 1490; x += 20) assert.ok(points.some((p) => Math.abs(p.x - x) < 20), `no deck near x ${x}`);
  }
});

test("with no sea area, a deck is drawn over a land cell's water outside the outline, up to the edge of the place's grid cells, and ends there at the place's edge", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  // A bridge from the street's end east over the water, past the outline
  // (x 200) and on past the grid cells meeting it.
  {
    const ways = [{ id: 62, points: [[140, 120], [900, 120]], tags: { highway: "primary", bridge: "yes", layer: "1" } }];
    const { out, todo } = await builtSea(dir, "beside", { layout: "beside", fields: { sea_area: undefined }, ways });
    const deck = todo.decks.decks.find((d) => d.key === "w62");
    assert.ok(deck, "w62 is no deck");
    // The east edge of the place's grid cell the way leaves by.
    const [, , east] = planBox(16, ...cellOfId(gridIdAt([199, 120])), projection).map((v) => v / 1000);
    assert.ok(east > 230, `the land cell's east edge at ${east}`);
    const far = Math.max(...deckPoints(out).filter((p) => Math.abs(p.y - 120) < 10).map((p) => p.x));
    assert.ok(far > east - 2 && far < east + 0.01, `the deck ends at x ${far}, the place's grid cells at ${east}`);
    assert.equal(deck.lists.ends.filter((e) => e.what === "place_edge").length, 1, JSON.stringify(deck.lists.ends));
  }
});

test("a block with no land in or near it is built: the sea, and the bridge over it", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const ways = [{ id: 62, points: [[140, 120], [3080, 120]], tags: { highway: "primary", bridge: "yes", layer: "1" } }];
  const [, x, y] = OPEN.cells[8].split("/").map(Number);
  const out = join(dir, "out");
  const result = await build(writeSeaPlace(join(dir, "open"), { layout: "open", ways }), out, ["--grade", `--block=14/${x >> 2}/${y >> 2}`]);
  assert.equal(result.code, 0, result.output.slice(-3000));
  const world = JSON.parse(readFileSync(join(out, "world.json"), "utf8"));
  assert.deepEqual([world.cells, world.car_starts], [[], []]);
  assert.ok(deckPoints(out).some((p) => gridIdAt([p.x, p.y]) === OPEN.cells[8]), "no bridge");
  const { problems, tiles } = checkBuiltPlace(out, projection);
  assert.deepEqual(problems, []);
  const sea = tiles.filter((t) => t.level === 2 && world.sea_cells.includes(t.id));
  assert.deepEqual(sea.map((t) => t.id).sort(), world.grid_cells);
  for (const t of sea) assert.ok(t.triangles.some((tri) => tri.key === "sea:outside" && tri.h.every((h) => h === WATER)), `${t.id}: no sea`);
});

test("a sea area refused, writing nothing: its map not in the extract (the record of the outline only); a start cell with no land", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const notCut = /Error: sea area: the map extract was not cut to take it in: its record \(.*clip\.geojson\) leaves out [\d.]+ % of it/u;
  await refusedBy(dir, "open-outline", { ...PLACES.open, record: "outline" }, notCut);
  await refusedBy(dir, "span-outline", { ...PLACES.span, record: "outline" }, notCut);
  // A start in the water: a T2 cell with no land.
  await refusedBy(dir, "start", { ...PLACES.open }, /the start cell \S+ has no land in the grid cells built/u, [`--start=${CELLS.E}`]);
});

// Not reaching the coastline: the open row's far half, its nearest
// coastlines (the island's, the mainland's) outside it; the span's west
// part, the island's coastline beyond it. Such a cell is undecided (a
// coastline the extract left out could be nearer), listed with why, not
// built; the build goes on.
test("a sea area not reaching the coastline: a cell whose nearest coastline lies past the extract's edge is undecided, listed with why, and not built; the build goes on (the open row's far half, the span's west part)", { timeout: 600_000 }, async () => {
  const dir = temporaryDir();
  const short = {
    "open-far": { layout: "open", fields: { sea_area: [[1300, -400], [2400, -400], [2400, 700], [1300, 700]].map(lonLat) } },
    "span-west": { ...PLACES.span, fields: { ...PLACES.span.fields, sea_area: [[205, -400], [1200, -400], [1200, 700], [205, 700]].map(lonLat) } },
  };
  for (const [name, options] of Object.entries(short)) {
    const { todo, tiles, result } = await builtSea(dir, name, options);
    const past = todo.sea_area.undecided.filter((u) => /^the coastline nearest its middle \(.*\) lies past the map extract's edge on the way there/u.test(u.why));
    assert.ok(past.length > 0, `${name}: no cell undecided for a coastline past the extract's edge: ${JSON.stringify(todo.sea_area.undecided)}`);
    const t2 = new Set(tiles.filter((t) => t.level === 2).map((t) => t.id));
    for (const { code } of past) {
      assert.ok(!t2.has(code), `${name}: the undecided cell ${code} is built`);
      assert.match(result.output, new RegExp(`sea area: cell ${code} is UNDECIDED \\(not built, unknown ground\\): the coastline nearest its middle`, "u"), name);
    }
  }
});

test("a sea area: the place file's own checks of a sea area run first; a water level of 0 is one", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  await refusedBy(dir, "dry", { fields: { water_level_m: "none" } }, /place\.sea_area: a sea cell is built as the water at water_level_m, which the place says is "none"/u);
  await refusedBy(dir, "listed", { fields: { sea_cells: [CELLS.E] } }, /place\.sea_cells was replaced by sea_area \(docs\/PLACE\.md\)/u);
  await refusedBy(dir, "two-points", { fields: { sea_area: [lonLat([205, -1]), lonLat([427, 279])] } }, /place\.sea_area needs at least three \[lon, lat\] points/u);
  validatePlace(loadPlace(writeSeaPlace(join(dir, "zero"), { fields: { water_level_m: 0 } })));
});

test("the fetch's extract polygon is the union of the outline and the sea area, overlapping or not", () => {
  const dir = temporaryDir();
  const toPlan = (polygons) => polygons.map((polygon) => polygon.map((ring) => ring.map((p) => projection.toPlan(p))));
  for (const [name, fields] of [["apart", {}], ["over", { sea_area: [[0, 0], [427, 0], [427, 278], [0, 278]].map(lonLat) }]]) {
    const place = loadPlace(writeSeaPlace(join(dir, name), { fields }));
    const { geometry } = clipGeoJson(place).features[0];
    const parts = toPlan(geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates);
    const wanted = combine(ClipType.Union, toPlan([[place.clip_polygon]]), toPlan([[place.sea_area]]));
    const sum = parts.reduce((total, polygon) => total + area([polygon]), 0);
    assert.ok(Math.abs(sum - area(wanted)) < 1e-3, `${name}: the parts sum to ${sum} m², their union is ${area(wanted)} m²`);
    assert.ok(area(difference(wanted, parts)) < 1e-3 && area(difference(parts, wanted)) < 1e-3, `${name}: the record is not the outline and the sea area`);
  }
});
