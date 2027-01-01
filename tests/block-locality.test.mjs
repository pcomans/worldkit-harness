// Two blocks that meet must decide the same about what stands on their border.
// Each is cut out of the place with one cell round it, so a rule that looks
// farther than that, or that lets a long thing decide by its whole length,
// answers differently in the two. Here a rule is asked twice, once with what
// each block holds, about things in the last block's first tiles.

import assert from "node:assert/strict";
import test from "node:test";

import { BANK_WALLS, planBankWalls } from "../pipeline/lib/bank-walls.mjs";
import { centroid, rectangle, area, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { inferredLook, plainAnswers } from "../pipeline/lib/inferred-look.mjs";
import { blockCells } from "../pipeline/lib/place-cells.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { createPlanLattice, lineLat, lineLon } from "../pipeline/lib/quad-grid.mjs";
import { REACH_M, aboutBlock, within } from "../pipeline/lib/reach.mjs";
import { FACES, findUnmappedWalls, steepSpots } from "../pipeline/lib/unmapped-walls.mjs";

// The border is x = 0: a made-up row of ten cells, two blocks and what each holds of the other.
const [X, Y] = [54616, 46490];
const lattice = createPlanLattice(createProjection({ lon: lineLon(16, X), lat: lineLat(16, Y) }));
const land = new Set(Array.from({ length: 10 }, (_, k) => `16/${X - 5 + k}/${Y}`));
const [WEST, EAST] = [X / 4 - 1, X / 4].map((x) => {
  const row = blockCells(`14/${x}/${Y >> 2}`, land, lattice).map((id) => lattice.rect(...id.split("/").map(Number)).map((mm) => mm / 1000));
  return { from: row[0][0], to: row.at(-1)[2] };
});
const [, , TILE] = lattice.rect(18, X * 4, Y * 4).map((mm) => mm / 1000); // the first tile past the border, which both blocks draw
const holds = (cut) => ([x]) => x >= cut.from && x < cut.to;
/** What a rule says in each of the two blocks. */
const both = (rule) => [WEST, EAST].map((cut) => rule(holds(cut)));

const house = (key, x) => {
  const footprint = rectangle(x - 6, 100, x + 6, 120);
  const size = { key, at: centroid(footprint), height_m: 10, area_m2: area(footprint) };
  return { ...size, answers: plainAnswers(size), snapshot: "2026-01-15", written: { model: "made-up-model", date: "2026-01-20", catalogue: "1.6", run_record: `sha256:${"3b1c4a09".repeat(8)}` } };
};

test("both blocks give a building on their border the same guessed front, however far off the one it is taken from", () => {
  const x = TILE - 6, ring = [[x - 6, 100], [x + 6, 100], [x + 6, 120], [x - 6, 120]];
  const from = (metres) => both((held) => inferredLook(house("w1", x), { ring, stands_on: "ground" }, [painted("w2", x + metres)].filter((h) => held(h.at)), { white: 2, green: 1 })).map(({ from: key, look }) => key && `${key} ${look.walls.body.colour}`);
  const painted = (key, at) => { const h = house(key, at); h.answers.wall_material.body.pick = ["wood_siding"]; h.answers.wall_colour.body.pick = ["navy"]; return h; };
  for (let metres = 20; metres <= 400; metres += 10) {
    const [west, east] = from(metres);
    assert.equal(west, east, `a dressed building ${metres} m away`);
  }
  assert.ok(from(50)[0]?.startsWith("w2 "), "one near enough is still taken");
});

const road = (key, line, width = 6) => ({ feature: { source_key: key, line, tags: { highway: "residential" } }, road_class: "vehicle", width_m: width, parts: ribbonParts(line, width, key) });
/** The walls in each block, those in the border's tiles, corner by corner and in order. A block has the roads that run into it, each whole. */
const wallsAtBorder = ({ roads, deckOver = () => null, ...ground }) => both((held) => planBankWalls({ inPlace: held, obstacles: [], barriers: [], rails: [], ...ground, deckOver: (p) => (held(p) ? deckOver(p) : null), roads: roads.filter((r) => r.feature.line.some(held)) })
  .flatMap(({ report, solid, guards }) => [solid, ...guards].flatMap(({ positions }, k) => positions.filter(([x]) => x > -TILE && x < TILE).map((p) => `${report.way} ${report.side} ${k && "guard"} ${p}`))));

test("both blocks draw the walls on their border alike, whatever the banks, roads, doors, bridges and buildings along them", () => {
  let seed = 1, walled = 0, guarded = 0;
  const random = (low, high) => low + (high - low) * ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const some = (low, high, make) => Array.from({ length: Math.floor(random(low, high + 1)) }, make);
  for (let round = 0; round < 300; round += 1) {
    // Banks along the row: each changes its height and how steep it stands, on the ground and in the survey, every so often.
    const banks = some(1, 3, () => ({ y: random(20, 60), at: some(6, 6, () => random(-300, 900)), kinds: some(7, 7, () => ({ rise: Math.max(0, random(-2, 6)), ground: random(0.5, 3.5), survey: random(0.5, 6.5) })) }));
    const level = (which) => (x, y) => banks.reduce((sum, bank) => { const kind = bank.kinds[bank.at.filter((c) => c <= x).length]; return sum + kind.rise * Math.max(0, Math.min(1, (y - bank.y) / kind[which])); }, 0);
    // A road or two beside each, split into ways at random, each drawn either way round.
    const roads = banks.flatMap(({ y }) => [y - 3.5, ...some(0, 1, () => y + random(9.5, 12.5))]).flatMap((y) => {
      const line = [[-250, y]], ways = [];
      while (line.at(-1)[0] < 880) line.push([line.at(-1)[0] + random(15, 75), y + Math.max(0, random(-2, 0.6))]);
      for (let from = 0, to; from < line.length - 1; from = to) {
        to = Math.min(line.length - 1, from + Math.floor(random(1, 7)));
        const way = line.slice(from, to + 1);
        ways.push(road(`w${Math.floor(random(1, 1e6))}`, random(0, 1) < 0.5 ? way : way.toReversed()));
      }
      return ways;
    }).map((way) => [random(0, 1), way]).sort(([a], [b]) => a - b).map(([, way]) => way);
    const obstacles = some(0, 6, () => { const [x, y] = [random(-250, 850), random(15, 65)]; return rectangle(x, y, x + 3, y + 3); });
    const doors = some(0, 3, () => { const { source_key, line } = roads[Math.floor(random(0, roads.length))].feature; return { way: source_key, at: [line[0][0] + 1, line[0][1]], open: true }; });
    const bridges = some(0, 3, () => { const x = random(-250, 850); return [x, x + random(3, 25)]; });
    const deckOver = ([x]) => (bridges.some(([from, to]) => x >= from && x <= to) ? 12 : null);
    const [west, east] = wallsAtBorder({ roads, height: level("ground"), survey: level("survey"), buildings: obstacles.slice(1), obstacles: obstacles.slice(0, 1), doors, deckOver });
    walled += west.length > 0;
    guarded += west.some((corner) => corner.includes(" guard "));
    assert.deepEqual(west, east, `round ${round}`);
  }
  assert.ok(walled > 80 && guarded > 5, `${walled} rounds with a wall on the border, ${guarded} with a guard on it`);
});

test("both blocks draw a wall alike where the road comes back beside itself from a turn, and a side road there, that only one of them holds", () => {
  const height = (x, y) => 3 * Math.max(0, Math.min(1, (y - 33.6) / 1.5));
  const [west, east] = wallsAtBorder({ height, survey: height, roads: [road("w1", [[-200, 30], [250, 30]]), road("w2", [[250, 30], [262, 34], [250, 38], [-200, 38]]), road("w3", [[250, 30], [600, 30]])] });
  assert.ok(west.length);
  assert.deepEqual(west, east);
});

test("a garage door a road reaches only out of a block's sight makes no ramp of it", () => {
  const height = (x, y) => 4 * Math.max(0, Math.min(1, (y - 52.5) / 1.5));
  const path = { ...road("w9", [[-300, 54.8], [300, 54.8]], 2), road_class: "foot" };
  const [west, east] = wallsAtBorder({ height, survey: height, doors: [{ way: "w1", at: [0, 30] }], roads: [road("w1", [[0, 30], [300, 30]], 5), road("w2", [[300, 30], [360, 30], [360, 50], [300, 50]], 5), road("w3", [[300, 50], [-60, 50]], 5), path] });
  assert.deepEqual(west, east);
});

test("a rule that looks farther than two blocks both see is refused, by its name and the distance", () => {
  assert.throws(() => within(300, [[0, 0]], [], "a made-up rule"), /a made-up rule looks 300 m away.*150 m/);
  assert.throws(() => planBankWalls({ roads: [], obstacles: [], barriers: [], rails: [], settings: { ...BANK_WALLS, evidence_m: 200 } }), /a wall beside a road looks 247 m away/);
  assert.deepEqual(within(REACH_M, [[0, 0], [10, 0]], [{ at: [150, 0] }, { at: [-145, 0] }], "a made-up rule"), [{ at: [150, 0] }]);
});

test("a block holds as many cells round it as its rules may look, more where cells are narrow", () => {
  const ring = (lat) => {
    const y = Math.floor(((lat + 90) * 2 ** 14) / 180), grid = createPlanLattice(createProjection({ lon: 0, lat }));
    const everywhere = { has: () => true };
    return (Math.sqrt(blockCells(`14/16384/${y}`, everywhere, grid).length) - 4) / 2;
  };
  assert.deepEqual([0, 38, 48, 51, 60, 61, 70].map(ring), [1, 1, 1, 2, 2, 1, 1]);
});

test("a block asks about what is near its cells and near the whole of a road or a row of joined bridges that runs into them, and nothing farther off", () => {
  const block = [[0, 0, 200, 200], [200, 0, 400, 200]];
  const building = (key, x, y) => ({ source_key: key, tags: { building: "yes" }, area: rectangle(x, y, x + 10, y + 10), line: null, point: null });
  const way = (key, line) => ({ source_key: key, tags: { highway: "residential" }, line, area: null, point: null });
  const gate = (key, x, y) => ({ source_key: key, tags: { barrier: "gate" }, point: [x, y], line: null, area: null });
  // Three bridges end to end, of which the first runs in, and one that only passes near the last.
  const bridge = (key, line) => ({ ...way(key, line), tags: { highway: "footway", bridge: "yes" } });
  const decks = [bridge("w13", [[50, 50], [50, -400]]), bridge("w14", [[50, -400], [60, -700]]), bridge("w15", [[60, -700], [60, -1100]]), bridge("w17", [[-900, 1400], [-900, 1900]])];
  const about = [
    building("w1", 100, 100), building("w2", 400 + REACH_M - 20, 100), gate("n1", -REACH_M + 5, 50),
    way("w3", [[300, 100], [300, 900], [1500, 900]]), // runs in, and turns off far away
    building("w4", 1200, 900 + REACH_M - 20),
    way("w5", [[-500, 150], [900, 150]]), // crosses, with no point of it inside
    building("w6", 850, 160),
    ...decks.slice(0, 3), building("w16", 100, -1090),
  ];
  const farther = [
    building("w7", 400 + REACH_M + 200, 700), building("w8", 900, 500), gate("n2", 100, 200 + REACH_M + 60),
    way("w9", [[1700, 0], [1700, 600]]), building("w10", 1690, 300),
    { source_key: "w11", tags: { route: "ferry" }, line: [[100, 100], [100, -3000]], area: null, point: null }, building("w12", 100, -2500), decks[3], building("w18", -890, 1880),
  ];
  const ferry = "w11"; // runs in, and is itself near, but nothing along it is
  assert.deepEqual(aboutBlock([...farther, ...about], block, decks).map((f) => f.source_key), [ferry, ...about.map((f) => f.source_key)]);
});

test("both blocks find the same walls the map lacks near their border, however far each goes on", () => {
  let seed = 7, near = 0, runOn = 0;
  const random = (low, high) => low + (high - low) * ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let round = 0; round < 2; round += 1) {
    // One long step that winds past where both blocks end; its height, and whether it is a face or a bank, change every so often.
    const bends = Array.from({ length: 200 }, () => random(12, 28)), kinds = Array.from({ length: 120 }, () => ({ rise: random(1, 6), wide: random(0, 1) < 0.7 ? 0 : random(1, 5) }));
    const foot = (x) => { const u = x / 20 + 100, k = Math.floor(u); return bends[k] + (u - k) * (bends[k + 1] - bends[k]); };
    const ground = (x, y, smear = 0) => { const { rise, wide } = kinds[Math.floor(x / 30 + 60)]; return Math.abs(x) > EAST.from * -1 + 80 ? 3 : 3 + rise * Math.max(0, Math.min(1, (y - foot(x) + smear / 2) / (wide + smear || 1e-9))); };
    const hits = [], toHouse = (x) => Math.abs(x - 30 * Math.round(x / 30)) - 1; // a narrow house wherever that changes, and no hits beside it
    for (let x = WEST.from; x < EAST.to; x += 1) for (let y = 2; y < 38; y += 1) { const [a, b] = [x + random(-0.2, 0.2), y + random(-0.2, 0.2)]; if (toHouse(a) > 1) hits.push([a, b, ground(a, b)]); }
    const heightAt = (x, y) => ground(x, y, 2);
    const [west, east] = both((held) => findUnmappedWalls({
      spots: steepSpots([WEST, EAST].filter(({ from, to }) => held([from]) && held([to - 1])).map(({ from, to }) => [from, 5, to, 35]), heightAt),
      heightAt, hits: Float32Array.from(hits.filter(held).flat()), all: Float32Array.from(hits.filter(held).flat()),
      taken: (x) => toHouse(x) <= 0, toBuilding: (x) => (toHouse(x) > FACES.run_on_m ? Infinity : toHouse(x)),
    }).walls.filter(({ line }) => line.some(([x]) => x > -TILE - 60 && x < TILE + 60)).map(({ source_key, line, found }) => ({ source_key, line, found })));
    assert.deepEqual(west, east);
    near += west.length;
    runOn += west.filter((w) => w.found.run_on_m > 0).length;
  }
  assert.ok(near > 8 && runOn > 4, `${near} lines near the border, ${runOn} run on to a house`);
});
