// Walkways the map raises and names no bridge (docs/DECKS.md, Raised
// walkways). On a made-up map: b1 a footbridge from (0, 0) to (20, 0); r1 a
// raised plaza path from there to (60, 0); r2 on from r1; r3 raised, joined
// to nothing; r4 raised from b1 inside a building; r8 from r2 to a door. The terrain lies at 4 m.
import assert from "node:assert/strict";
import test from "node:test";

import { createDeckAccumulator, deckWays, lineDigest, raisedMeasured, raisedWays, stationsOf } from "../pipeline/lib/decks.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { structureWidth } from "../pipeline/lib/classify.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";

const way = (source_key, line, tags = {}) => ({ source_key, line, tags: { highway: "footway", layer: "1", ...tags } });
const BRIDGE = way("b1", [[0, 0], [20, 0]], { bridge: "yes" });
const R1 = way("r1", [[20, 0], [60, 0]]);
const MAP = [
  BRIDGE, R1, way("r2", [[60, 0], [60, 30]]), way("r3", [[0, 50], [40, 50]]), way("r4", [[0, 0], [-30, 0]]),
  way("r5", [[20, 0], [20, 9]], { highway: "steps" }), way("r6", [[20, 0], [20, -30]], { layer: "0" }), way("r7", [[20, 0], [50, -30]], { tunnel: "yes" }), way("r9", [[20, 0], [50, -40]], { layer: "0.5" }),
  way("r8", [[60, 30], [60, 31.5]]), { source_key: "h2", area: rectangle(55, 31, 65, 40), tags: { building: "yes" } },
  { source_key: "h1", area: rectangle(-40, -5, -2, 5), tags: { building: "yes" } },
];

// Points on a 0.25 m grid along r1, each { z, cls } or null.
function read(at, d = raisedWays(MAP, findStructures(MAP)).find((w) => w.key === "r1")) {
  const acc = createDeckAccumulator([{ key: d.key, line: d.feature.line, width_m: d.width_m, inPlace: () => true, terrainAt: () => 4, openAt: () => true }]);
  for (let x = 19; x <= 61; x += 0.25) for (let y = -0.875; y < 1; y += 0.25) for (const p of [at(x, y)].flat()) if (p) acc.add(x, y, p.z, p.cls);
  const entries = new Map(acc.measure().map((e) => [e.source_key, e]));
  return { entry: entries.get("r1"), unchecked: acc.measure({ unchecked: [{ index: 0, name: "tile" }] })[0].unchecked_sources, drawn: raisedMeasured([d], entries, { decks: deckWays(MAP, findStructures(MAP)), flown: "2024-01-01" }).drawn };
}
const levels = ({ entry }) => new Set(entry.stations.filter((s) => s[1]).map((s) => s[2]));

test("a walkway the map raises is found where it joins a bridge, on through others, and not in a building", () => {
  const raised = raisedWays(MAP, findStructures(MAP));
  assert.deepEqual(raised.map((d) => [d.key, d.reason]), [["r1", "raised"], ["r2", "raised"], ["r8", "raised"]]);
  assert.deepEqual(raisedWays(MAP.slice(1), findStructures(MAP.slice(1))), []);
  const structures = findStructures(MAP, { raised: new Set(["r1"]) });
  assert.equal(structures.ways.get("r1"), "raised");
  assert.deepEqual(deckWays(MAP, structures).map((d) => d.key), ["b1", "r1"]);
});

test("an unclassified level over the terrain is the walkway; gaps say nothing, the ground does", () => {
  const flat = read(() => ({ z: 11, cls: 1 }));
  assert.deepEqual([[...levels(flat)], flat.entry.surface_class, [...flat.drawn.keys()]], [[11], 1, ["r1"]]);
  // Trees over more than half of it.
  assert.equal(read((x) => (x > 36 ? null : { z: 11, cls: 1 })).drawn.size, 1);
  // The ground read along most of it: it lies there.
  assert.equal(read((x) => (x > 36 ? { z: 4, cls: 2 } : { z: 11, cls: 1 })).drawn.size, 0);
  // Low things on the ground, and a cloud of leaves with no level.
  assert.equal(read(() => ({ z: 5, cls: 1 })).drawn.size, 0);
  assert.equal(read((x, y) => ({ z: 6 + ((x * 7 + y * 13) % 5), cls: 1 })).drawn.size, 0);
  // As many points as a level needs, but most of them leaves.
  assert.equal(read((x, y) => [11, 6 + ((x * 7 + y * 13) % 5), 12 + ((x * 5 + y * 11) % 6)].map((z) => ({ z, cls: 1 }))).drawn.size, 0);
  // Classified deck returns are used as they are.
  assert.equal(read(() => ({ z: 9, cls: 17 })).entry.surface_class, undefined);
  assert.equal(read((x) => ({ z: 11, cls: x < 40 ? 17 : 1 })).entry.stations.filter((s) => s[1]).length, 21);
  // A kerb or a rail among the deck's own returns, in whatever order they come, moves no station.
  let n = 0;
  assert.equal(read(() => ({ z: (n = (n * 7 + 3) % 101) % 5 ? 11 : 11.6, cls: 17 })).entry.stations.filter((s) => s[1]).length, 21);
  // A bridge over it, given a class where the walkway has none, is not its level.
  const crossed = read((x) => [{ z: 11, cls: 1 }, ...(x > 36 && x < 42 ? [{ z: 15, cls: 17 }] : [])]);
  assert.deepEqual([[...levels(crossed)], crossed.drawn.size], [[11], 1]);
  assert.deepEqual(flat.unchecked, ["tile"]);
  // Beside a classified bridge, whose own returns reach its first station, and with a stray one farther on.
  const beside = read((x) => ({ z: 11, cls: x < 20 ? 17 : 1 })), stray = read((x, y) => [{ z: 11, cls: 1 }, ...(x === 40 && y === 0.125 ? [{ z: 14, cls: 17 }] : [])]);
  assert.deepEqual([beside, stray].map((v) => [v.drawn.size, [...levels(v)]]), [[1, [11]], [1, [11]]]);
  assert.equal(stray.entry.stations.filter((s) => s[1]).length, 21);
});

test("a walkway is drawn at the level of the deck it joins, on through others", () => {
  const entry = (key, line, z) => [key, { source_key: key, line_digest: lineDigest(line), width_m: structureWidth({ highway: "footway" }).width_m, corridor_m: 5, stations: stationsOf(line).map(({ s }) => [s, 200, z, z - 0.1, z + 0.1, 0, null]), unseen: [], unchecked_sources: [], beyond: [] }];
  const structures = findStructures(MAP);
  const judge = (z, bridge = (rows) => rows) => raisedMeasured(raisedWays(MAP, structures), new Map(MAP.slice(0, 3).map((f, k) => entry(f.source_key, f.line, z[k])).map(([key, e]) => [key, key === "b1" ? { ...e, stations: bridge(e.stations) } : e])), { decks: deckWays(MAP, structures), flown: "2024-01-01" });
  const drawn = (...of) => [...judge(...of).drawn.keys()];
  assert.deepEqual(drawn([11, 11, 11]), ["r1", "r2"]);
  // On the ground beside its bridge's low end, under another bridge; and nothing beyond it is reached.
  assert.deepEqual(drawn([4.5, 11, 11]), []);
  assert.deepEqual(drawn([11, 11, 15]), ["r1"]);
  assert.match(judge([11, 11, 15]).not.get("r2"), /^read at 15 m, where it joins r1 at 11 m/u);
  assert.match(judge([4.5, 11, 11]).not.get("r2"), /^it reaches no deck/u);
  // The bridge has come down to the ground where they join; and one the survey gives no class has no level.
  const down = (rows) => rows.map((row) => (row[0] < 8 ? [row[0], 200, 8, 8, 8, 0, null] : [row[0], 0, null, null, null, 200, 4]));
  assert.deepEqual(drawn([8, 8, 8], down), []);
  assert.deepEqual(drawn([8, 8, 8], (rows) => rows.map(([s]) => [s, 0, null, null, null, 200, 4])), ["r1", "r2"]);
  // One stray return, deck or ground, says nothing of the bridge's level.
  const stray = (row, m) => (m === 3 ? [row[0], 1, 9, 9, 9, 200, 4] : [row[0], 0, null, null, null, 200, 4]);
  assert.deepEqual(drawn([8, 8, 8], (rows) => rows.map(stray)), ["r1", "r2"]);
  assert.deepEqual(drawn([8, 8, 8], (rows) => rows.map((row, m) => (m === rows.length - 1 ? [row[0], 0, null, null, null, 1, 4] : row))), ["r1", "r2"]);
});

test("a canopy over part of a walkway is not its level", () => {
  const under = read((x) => ({ z: x > 40 && x < 48 ? 14 : 11, cls: 1 }));
  assert.deepEqual([...levels(under)], [11]);
  assert.equal(under.drawn.size, 1);
  // Nor one past a stretch with no returns, however far.
  assert.deepEqual([...levels(read((x) => (x > 34 && x < 54 ? null : { z: x >= 54 ? 13.5 : 11, cls: 1 })))], [11]);
});

// The level around r1 (its deck 2 m wide): each 1 m cell given four points a side of what at(x, y) reads there.
function around(at, { openAt = () => true, terrainAt = () => 4 } = {}) {
  const d = raisedWays(MAP, findStructures(MAP)).find((w) => w.key === "r1");
  const acc = createDeckAccumulator([{ key: d.key, line: d.feature.line, width_m: d.width_m, inPlace: () => true, terrainAt, openAt }]);
  for (let x = 0.125; x < 80; x += 0.25) for (let y = -29.875; y < 30; y += 0.25) for (const p of [at(x, y)].flat()) if (p) acc.add(x, y, p.z, p.cls);
  const cells = new Set(acc.measure()[0].level.flatMap(([j, a, b]) => Array.from({ length: b - a + 1 }, (_, k) => `${a + k},${j}`)));
  return { cells, has: (x, y) => cells.has(`${Math.floor(x)},${Math.floor(y)}`) };
}
const FLOOR = { z: 11, cls: 1 }, STREET = { z: 4, cls: 2 };

test("the level a walkway crosses is measured to where it ends", () => {
  // A terrace 40 by 16 m with a court open to the street in it.
  const court = (x, y) => x > 30 && x < 36 && y > 3 && y < 7;
  const terrace = around((x, y) => (x > 20 && x < 60 && Math.abs(y) < 8 && !court(x, y) ? FLOOR : STREET));
  assert.equal(terrace.cells.size, 40 * 16 - 6 * 4);
  assert.ok(terrace.has(50, 7.5) && !terrace.has(33, 5) && !terrace.has(50, 8.5));
  // Another level at the same height, across the street from it, is not this one.
  const apart = around((x, y) => (x > 20 && x < 60 && (Math.abs(y) < 3 || y > 6 && y < 12) ? FLOOR : STREET));
  assert.ok(apart.has(40, 2.5) && !apart.has(40, 9));
  // Nor is a roof a storey over it, or what lies in a building.
  assert.ok(!around((x, y) => ({ z: y > 3 ? 15 : 11, cls: 1 })).has(40, 5));
  assert.ok(!around(() => FLOOR, { openAt: ([, y]) => y < 3 }).has(40, 5));
  // Trees over it, with the floor read between their leaves, hide none of it; too few points to tell are no floor.
  assert.ok(around((x, y) => (y > 3 ? [FLOOR, { z: 16, cls: 1 }, { z: 17, cls: 1 }] : FLOOR)).has(40, 5));
  assert.ok(!around((x, y) => (y > 3 && (x % 1 > 0.5 || y % 1 > 0.5) ? null : FLOOR)).has(40, 5));
  // Nor is the hillside it lands on: the ground there draws itself.
  const lands = around((x, y) => (x > 50 ? { z: 11, cls: 2 } : Math.abs(y) < 4 ? FLOOR : STREET), { terrainAt: ([x]) => (x > 50 ? 11 : 4) });
  assert.ok(lands.has(40, 3.5) && !lands.has(55, 0) && !lands.has(55, 10));
  // A walkway the survey does not show up there has no level.
  assert.equal(around(() => STREET).cells.size, 0);
});
