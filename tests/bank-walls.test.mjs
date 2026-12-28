// Concrete walls where a road's bank is steeper than earth (bank-walls.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { inTheWay, mappedWalls, planBankWalls } from "../pipeline/lib/bank-walls.mjs";
import { intersect } from "../pipeline/lib/booleans.mjs";
import { area, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { planVehicleEntrances } from "../pipeline/steps/plan-vehicle-entrances.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const roadOf = (line, width = 6, key = "w1") => ({ feature: { source_key: key, line, tags: { highway: "residential" } }, road_class: "vehicle", width_m: width, parts: ribbonParts(line, width, key) });
const straight = roadOf([[0, 0], [40, 0]]);
// Ground at `low` on the road, rising to `high` over `run` metres from its north edge.
const bank = (high, run) => (x, y) => Math.max(0, Math.min(1, (y - 3) / run)) * high;
const plan = (height, { roads = [straight], ...rest } = {}) => planBankWalls({ roads, height, survey: height, inPlace: () => true, obstacles: [], barriers: [], rails: [], ...rest });
const xs = (wall) => { const x = wall.footprint[0].map((p) => p[0]); return [Math.min(...x), Math.max(...x)]; };
const topAt = (wall) => Math.max(...wall.solid.positions.map((p) => p[1]));

test("a steep bank gets one closed wall as high as the bank, on its side only", () => {
  const walls = plan(bank(4, 1.5));
  assert.equal(walls.length, 1);
  assert.equal(walls[0].report.side, "left");
  assert.ok(walls[0].report.length_m > 38 && Math.abs(topAt(walls[0]) - 4) < 0.2, JSON.stringify(walls[0].report));
  assert.deepEqual(closedSolidFaults({ positions: walls[0].solid.positions, triangles: walls[0].solid.groups.flatMap((g) => g.triangles) }), []);
  // It hides the whole slope: no ground inside its footprint stands above it.
  assert.ok(walls[0].report.depth_m >= 1.5);
});

test("ground that earth can hold, or a low bank, gets none", () => {
  assert.deepEqual(plan(bank(4, 8)), []);
  assert.deepEqual(plan(bank(0.8, 0.5)), []);
  assert.deepEqual(plan(() => 7), []);
});

test("a bank the survey shows as a slope gets no wall, however steep, and a step gets one", () => {
  // 50 degrees for five metres: a planted bank. The same height in one metre: a wall.
  const slope = bank(6, 5), step = bank(6, 1);
  assert.deepEqual(plan(slope), []);
  assert.equal(plan(step).length, 1);
  // The survey decides, not the ground as the road's grading left it.
  assert.deepEqual(plan(step, { survey: slope }), []);
  assert.equal(plan(slope, { survey: step }).length, 1);
  // Most of the wall's length decides: a rough patch does not, either way.
  const mixed = (from) => (x, y) => (x < from ? step : slope)(x, y);
  assert.equal(plan(step, { survey: mixed(30) }).length, 1);
  assert.deepEqual(plan(step, { survey: mixed(10) }), []);
  assert.deepEqual(plan(step, { survey: () => null }), []);
  // A road 30 m wide: its wall stands past where a narrow road's would be looked for.
  const far = (x, y) => step(x, y - 12);
  assert.equal(plan(far, { roads: [roadOf([[0, 0], [40, 0]], 30)] }).length, 1);
});

test("the bank beside an underground garage's door is walled though the survey blurs it into a slope", () => {
  const slope = bank(6, 5), door = { way: "w1", at: [2, 0] };
  const [wall, ...more] = plan(slope, { doors: [door] });
  assert.deepEqual([wall?.report.side, more.length], ["left", 0]);
  // Along the ramp, not the whole street behind it.
  const [ramp] = plan(slope, { doors: [door], roads: [roadOf([[0, 0], [200, 0]])] });
  assert.ok(ramp.report.length_m > 20 && ramp.report.length_m <= 32, `${ramp.report.length_m}`);
  assert.deepEqual(plan(slope, { doors: [{ ...door, way: "w2" }] }), []); // another road's door
  assert.deepEqual(plan(slope, { doors: [{ ...door, at: [-20, 0] }] }), []); // too far from it
  assert.deepEqual(plan(bank(4, 8), { doors: [door] }), []); // earth can hold it
  assert.deepEqual(plan((x, y) => -slope(x, y), { doors: [door] }), []); // the ground falls away
});

test("a short bank that starts at a garage's door is walled up to its frame, and one elsewhere is left", () => {
  // Ground 2 m up beside the road, only over the 3 m from `from`.
  const short = (from) => (x, y) => (x >= from - 0.01 && x <= from + 3.01 ? bank(2, 1)(x, y) : 0);
  const at = (from, doors = [{ way: "w1", at: [0, 0] }]) => plan(short(from), { doors }).map((w) => w.report.length_m);
  assert.deepEqual(at(1), [3]);
  assert.deepEqual(at(1, []), []); // no door
  assert.deepEqual(at(1, [{ way: "w2", at: [0, 0] }]), []); // another road's door
  // A wide ramp too, its door as the planner sets it.
  const wide = { feature: { source_key: "w1", line: [[0, 0], [30, 0]], tags: { highway: "service" } }, road_class: "vehicle", width_m: 8, parts: ribbonParts([[0, 0], [30, 0]], 8, "w1") };
  const height = (x, y) => Math.max(0, x) * 0.15 + (x > 0.99 && x < 4.01 ? 2 * Math.max(0, Math.min(1, Math.abs(y) - 4)) : 0);
  const { gates: [gate] } = planVehicleEntrances({ features: [{ source_key: "n1", point: [0, 0], tags: { amenity: "parking_entrance" } }, wide.feature], roads: [wide], buildings: [{ drawn: [[[[-9, -5], [-1, -5], [-1, 5], [-9, 5]]]] }], openings: [], garages: new Set(), height, inPlace: () => true });
  assert.equal(plan(height, { roads: [wide], doors: [{ way: "w1", at: gate.middle }] }).length, 2);
  assert.deepEqual(at(5), []); // away from the frame
  assert.deepEqual(plan((x, y) => (x >= 1 && x <= 2 ? bank(2, 1)(x, y) : 0), { doors: [{ way: "w1", at: [0, 0] }] }), []); // a post, no wall
});

test("under a bridge the bank is walled though the survey blurs it into a slope, also behind a sidewalk", () => {
  // A bridge 10 m wide across the middle of the road, 6 m up.
  const slope = bank(6, 5), deckOver = ([x]) => (Math.abs(x - 100) <= 5 ? 6 : null), long = [[0, 0], [200, 0]];
  const [wall, ...more] = plan(slope, { deckOver, roads: [roadOf(long)] });
  assert.deepEqual([wall?.report.side, more.length], ["left", 0]);
  // The bridge and a wing on either side of it, not the whole street.
  assert.ok(xs(wall)[0] > 70 && xs(wall)[0] < 90 && xs(wall)[1] > 110 && xs(wall)[1] < 130, `${xs(wall)}`);
  assert.deepEqual(plan(slope, { deckOver: (p) => (deckOver(p) ? 1 : null), roads: [roadOf(long)] }), []); // no room to pass under it
  assert.deepEqual(plan(bank(4, 8), { deckOver, roads: [roadOf(long)] }), []); // earth can hold it
  assert.deepEqual(plan((x, y) => slope(x, y) - 20, { roads: [roadOf(long)] }), []); // no bridge, on ground below sea level
  // The bank starts within the sidewalk's mapped width: the wall stands at its foot all the same. Another path stops it.
  const walk = (tags) => ({ feature: { source_key: "w2", line: long.map(([x]) => [x, 5]), tags: { highway: "footway", ...tags } }, road_class: "pedestrian", width_m: 2, parts: ribbonParts(long.map(([x]) => [x, 5]), 2, "w2") });
  const behind = (tags) => plan((x, y) => slope(x, y - 2), { deckOver, roads: [roadOf(long), walk(tags)] });
  const [back, ...others] = behind({ footway: "sidewalk" });
  assert.equal(others.length, 0);
  assert.ok(Math.abs(topAt(back) - 6) < 0.2 && Math.min(...back.footprint[0].map((p) => p[1])) > 4.5, JSON.stringify(back.report));
  assert.deepEqual(behind({}), []);
});

test("under a bridge a wall holds up the road on top of its bank, and stops at one across it", () => {
  const long = [[0, 0], [200, 0]], deckOver = ([x]) => (Math.abs(x - 100) <= 5 ? 9 : null), height = bank(6, 2);
  const upper = roadOf([[0, 7], [200, 7]], 5, "w2"); // its edge 1.5 m up the 2 m slope
  const walls = plan(height, { deckOver, survey: bank(6, 5), roads: [roadOf(long), upper] });
  assert.equal(walls.length, 1);
  // As high as the road on it, and not through its surface.
  assert.ok(topAt(walls[0]) < 6 && topAt(walls[0]) > 5.9, `${topAt(walls[0])}`);
  const across = roadOf([[100, -40], [100, 40]], 5, "w3");
  assert.ok(plan(height, { deckOver, survey: bank(6, 5), roads: [roadOf(long), across] }).every((wall) => area(intersect([wall.footprint], across.parts[0])) === 0));
});

const long = [[0, 0], [200, 0]];
const deckAt = (z) => ([x]) => (Math.abs(x - 100) <= 5 ? z : null);
const sidewalk = (line) => ({ feature: { source_key: "w3", line, tags: { highway: "footway", footway: "sidewalk" } }, road_class: "pedestrian", width_m: 2, parts: ribbonParts(line, 2, "w3") });
const crestAt = (walls, x) => Math.max(...walls.flatMap((w) => w.solid.positions).filter((p) => Math.abs(p[0] - x) < 0.6).map((p) => p[1]));

test("a wall under a bridge does not come through the road on it", () => {
  // The bank reaches the deck's top, level or sloping away from the road.
  for (const top of [() => 6, (y) => 5.4 + 0.06 * (y - 3)]) {
    const walls = plan(bank(6, 5), { deckOver: ([x, y]) => (Math.abs(x - 100) <= 5 ? top(y) : null), roads: [roadOf(long)] });
    assert.ok(walls.length > 0 && crestAt(walls, 100) < top(3) && crestAt(walls, 100) > top(3) - 0.1, `${crestAt(walls, 100)}`);
  }
  // Nor where the deck's edge lies between two of the wall's rows.
  const edge = plan(bank(6, 5), { deckOver: ([x]) => (x >= 94.1 && x <= 105 ? 5.4 : null), roads: [roadOf(long)] });
  assert.ok(crestAt(edge, 94) < 5.4 && crestAt(edge, 92) > 6, `${crestAt(edge, 94)}`);
});

test("a tunnel under a road, the road's own deck, or a low one beside it does not lower its wall", () => {
  const solids = (deckOver) => plan(bank(4, 1), { deckOver, roads: [roadOf(long)] }).map((w) => w.solid.positions);
  for (const top of [-8, 0, 1]) assert.deepEqual(solids(deckAt(top)), solids(() => null), `a deck at ${top} m`);
});

test("under a bridge only the sidewalk at the bank's foot lets a wall by", () => {
  const under = (line) => plan(bank(6, 2), { deckOver: deckAt(9), survey: bank(6, 5), roads: [roadOf(long), sidewalk(line)] });
  // On top of the bank it is held up like a road there.
  const above = under([[0, 5.8], [200, 5.8]]);
  assert.ok(above.length === 1 && topAt(above[0]) < 6 && topAt(above[0]) > 5.9, `${above.map(topAt)}`);
  // Also where its guessed width hangs over the slope.
  assert.equal(under([[0, 5], [200, 5]]).length, 1);
  // Up the bank and across it, it is not built over.
  const walls = under([[108, -20], [108, 40]]), strip = ribbonParts([[108, -20], [108, 40]], 2, "w3")[0];
  assert.ok(walls.length > 0 && walls.every((wall) => area(intersect([wall.footprint], strip)) === 0));
});

test("under a bridge a bank at the road's edge keeps its own wall, whatever rises behind it", () => {
  const step = (y, from, run) => Math.max(0, Math.min(1, (y - from) / run));
  // A terrace between two banks, and a drop with a bank past it.
  for (const height of [(x, y) => 1.5 * step(y, 3, 0.5) + 3 * step(y, 9, 1), (x, y) => -2 * step(y, 3, 1) + 4 * step(y, 8, 1.5)]) {
    const shapes = [{}, { deckOver: deckAt(9) }].map((rest) => plan(height, { roads: [roadOf(long)], ...rest }).map((w) => w.solid.positions));
    assert.ok(shapes[0].length > 0);
    assert.deepEqual(shapes[1], shapes[0]);
  }
  // Where the lower bank grows too low to need one, the wall goes on at the upper bank, and the terrace stays open.
  const fading = (x, y) => (x < 100 ? 1.5 : 0.9) * step(y, 3, 0.5) + 3 * step(y, 9, 1);
  const walls = plan(fading, { roads: [roadOf(long)], deckOver: deckAt(9) });
  assert.ok(walls.length > 1 && walls.every((w) => { const y = w.footprint[0].map((p) => p[1]); return Math.max(...y) < 6 || Math.min(...y) > 7; }), JSON.stringify(walls.map((w) => w.report)));
});

test("a deck over ground nobody measured is no bridge over the road", () => {
  const height = (x, y) => (Math.abs(x - 100) <= 6 ? null : 38 + bank(6, 5)(x, y));
  assert.deepEqual(plan(height, { deckOver: deckAt(40), roads: [roadOf(long)] }), []);
});

test("a wall ends where its bank eases to a slope earth can stand at", () => {
  // Two steep metres, then 1 in 1.5 to the end of the reach and beyond.
  const eased = (x, y) => { const d = Math.max(0, y - 3); return d < 1 ? 2 * d : 2 + (d - 1) / 1.5; };
  const [wall, ...more] = plan(eased);
  assert.equal(more.length, 0);
  assert.ok(wall.report.depth_m < 2.1, JSON.stringify(wall.report));
  // Its top meets the slope behind it, so nothing is left standing over the ground.
  assert.ok(Math.abs(topAt(wall) - eased(0, 3 + wall.report.depth_m)) < 0.1);
});

test("a wall runs out at its free ends, narrow and low, and keeps its depth against a garage's door", () => {
  // Ground 4 m up over 2 m beside the road, from 10 to 30 m along it.
  const height = (x, y) => (x >= 10 && x <= 30 ? bank(4, 2)(x, y) : 0);
  const rowsOf = ([wall]) => { const { positions: p } = wall.solid; return Array.from({ length: p.length / 5 }, (_, k) => ({ x: p[5 * k][0], deep: Math.abs(p[5 * k + 3][2] - p[5 * k][2]), top: p[5 * k + 3][1] })); };
  const free = rowsOf(plan(height)), mid = free[free.length >> 1];
  assert.ok(mid.deep > 1.8 && mid.top > 3.9, JSON.stringify(mid));
  for (const end of [free[0], free.at(-1)]) assert.ok(end.deep < 0.5 && end.top < 1.2, JSON.stringify(end));
  for (const { x, deep, top } of free) assert.ok(top >= height(x, 3 + deep), `${x}: ${top}`); // no ground stands over it
  // Nor between its rows, where the bank has a ledge.
  const ledge = (x, y) => { const d = y - 3; return x < 10 || x > 30 ? 0 : d < 0 ? 0 : d < 1 ? 2 * d : d < 2 ? 2 : d < 3 ? 2 + 2 * (d - 2) : 4; };
  const rows = rowsOf(plan(ledge));
  for (let m = 1; m < rows.length; m += 1) for (const share of [0.25, 0.5, 0.75]) {
    const at = (key) => rows[m - 1][key] * (1 - share) + rows[m][key] * share;
    for (let d = 0.05; d <= at("deep"); d += 0.05) assert.ok(ledge(at("x"), 3 + d) <= at("top") + 0.05, `${at("x")}, ${d}`);
  }
  // Up a near-vertical step no row rises over the bank for its neighbour's sake.
  for (const { x, top } of rowsOf(plan((x, y) => (x >= 10 && x <= 30 ? bank(4, 0.05)(x, y - 0.5) : 0)))) assert.ok(top <= 4.06, `${x}: ${top}`);
  // It stays full where the next road's wall, a building or a mapped wall takes over.
  const [w1, w2] = [roadOf([[0, 0], [20, 0]]), roadOf([[20, 0], [40, 0]], 6, "w2")], side = roadOf([[20, 0], [20, -30]], 6, "w3");
  const joint = plan(bank(4, 2), { roads: [w1, w2, side] }).filter((w) => w.report.way !== "w3");
  assert.equal(joint.length, 2);
  for (const wall of joint) assert.ok(rowsOf([wall]).filter(({ x }) => Math.abs(x - 20) < 1.5).every(({ top }) => top > 3.9), wall.report.way);
  const house = [[[[[20, 3.5], [24, 3.5], [24, 9], [20, 9]]]]];
  for (const wall of plan(bank(4, 2), { obstacles: house })) assert.ok(rowsOf([wall]).every(({ top }) => top > 3.9));
  const framed = rowsOf(plan(height, { doors: [{ way: "w1", at: [9, 0] }] }));
  assert.ok(framed[0].deep > 1.8 && framed.at(-1).deep < 0.5, JSON.stringify([framed[0], framed.at(-1)]));
});

test("a wall shows a narrow coping on its open side, and ground behind it", () => {
  for (const [height, open] of [[bank(4, 2), 3.05], [(x, y) => -bank(4, 2)(x, y), 5]]) {
    const [{ report, solid }] = plan(height);
    const [, coping, fill] = solid.groups;
    const across = ({ triangles }) => { const y = triangles.flat().map((k) => -solid.positions[k][2]); return [Math.min(...y), Math.max(...y)]; };
    assert.ok(report.depth_m > 1.5);
    assert.ok(across(coping)[1] - across(coping)[0] < 0.45);
    assert.ok(across(coping).some((y) => Math.abs(y - open) < 0.1), `${across(coping)}`);
    assert.ok(across(fill)[1] - across(fill)[0] > 1);
    assert.notDeepEqual(fill.colour, coping.colour);
    assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) }), []);
  }
});

test("no ground stands through a wall's top, and its crest stays near the ground, where the bank's slope changes", () => {
  // Past the first metre the bank runs from just over 45° to just under it.
  const height = (x, y) => { const d = Math.max(0, y - 3); return d < 1 ? 1.3 * d : 1.3 + (d - 1) * (1.1 - (0.2 * x) / 60); };
  const walls = plan(height, { roads: [roadOf([[0, 0], [60, 0]])] });
  assert.equal(walls.length, 1);
  const { positions } = walls[0].solid;
  for (let k = 0; k < positions.length; k += 5) {
    const [x, y, z] = positions[k + 3], ground = height(x, -z);
    assert.ok(y - ground > 0 && y - ground < 0.4, `${x}: ${y - ground}`);
  }
});

test("a wall stands at the foot of its bank, not at the road's edge, and as far out as its road is told to look", () => {
  // Level ground for 2 m, then 5 m up in 2 m; and the same bank 5 m out.
  const [near] = plan((x, y) => Math.max(0, Math.min(5, 2.5 * (y - 5))));
  const inner = Math.min(...near.solid.positions.map((p) => -p[2]));
  assert.ok(inner > 4.5 && inner <= 5.01, `${inner}`);
  const out = (x, y) => Math.max(0, Math.min(5, 2.5 * (y - 8)));
  assert.deepEqual(plan(out), []);
  const [wall] = plan(out, { roads: [{ ...straight, reach_m: 8 }] });
  assert.ok(Math.abs(topAt(wall) - 5) < 0.2);
});

test("a wall leaves a platform in front of its bank alone, and does not jump where a slope passes 45°", () => {
  // A 1.1 m platform 4 m wide, then the 5 m bank.
  const platform = (x, y) => { const d = y - 3; return d < 0.5 ? 0 : d < 4.5 ? 1.1 : Math.min(5, 1.1 + 2 * (d - 4.5)); };
  const [wall] = plan(platform, { roads: [{ ...straight, reach_m: 8 }] });
  assert.ok(Math.min(...wall.solid.positions.map((p) => -p[2])) > 6.5);
  // The bank's lower part turns from just under to just over 45° along the road.
  const turning = (x, y) => { const d = Math.max(0, y - 3), a = 0.8 + (0.4 * x) / 40; return Math.min(4.5, d < 2 ? a * d : 2 * a + 1.6 * (d - 2)); };
  const [bend] = plan(turning, { survey: bank(4.5, 1) });
  const inner = []; for (let k = 0; k < bend.solid.positions.length; k += 5) inner.push(-bend.solid.positions[k][2]);
  for (let k = 1; k < inner.length; k += 1) assert.ok(Math.abs(inner[k] - inner[k - 1]) < 0.6, `${inner}`);
});

test("a wall at the brink of a falling shoulder ends level with the shoulder there", () => {
  const shoulder = (x, y) => { const d = Math.max(0, y - 3); return d < 2 ? -0.25 * d : -0.5 - Math.min(4, 3 * (d - 2)); };
  const [wall] = plan(shoulder);
  assert.ok(topAt(wall) < -0.2 && topAt(wall) > -0.6, `${topAt(wall)}`);
});

test("a ditch beside the road does not break a wall", () => {
  const steep = (d) => Math.min(3, 2 * d);
  const ditch = (d) => (d < 0.75 ? -0.8 * d : d < 1.75 ? -0.6 + 0.95 * (d - 0.75) : 0.35 + 0.85 * (d - 1.75));
  const walls = plan((x, y) => (x > 20 && x < 40 ? ditch : steep)(Math.max(0, y - 3)), { roads: [roadOf([[0, 0], [60, 0]])] });
  assert.equal(walls.length, 1, JSON.stringify(walls.map((w) => w.report)));
});

test("a wall follows a bend and never crosses its own road", () => {
  const line = Array.from({ length: 19 }, (_, k) => [20 * Math.sin((k * Math.PI) / 36), 20 - 20 * Math.cos((k * Math.PI) / 36)]);
  const bent = roadOf(line);
  // High ground inside the curve, whose centre is (0, 20), and outside it.
  for (const height of [(x, y) => (Math.hypot(x, y - 20) < 16 ? 3 : 0), (x, y) => (Math.hypot(x, y - 20) > 24 ? 3 : 0)]) {
    const [wall, ...more] = plan(height, { roads: [bent] });
    assert.equal(more.length, 0);
    assert.ok(wall.report.length_m > 20);
    for (const [x, , z] of wall.solid.positions) assert.ok(Math.abs(Math.hypot(x, -z - 20) - 20) > 2.9);
    assert.deepEqual(closedSolidFaults({ positions: wall.solid.positions, triangles: wall.solid.groups.flatMap((g) => g.triangles) }), []);
  }
});

test("a wall stops at a side road, a building or a mapped wall, and goes on after it", () => {
  const side = roadOf([[20, 3], [20, 30]], 4, "w2");
  const house = [[[[18, 3], [22, 3], [22, 9], [18, 9]]]];
  for (const rest of [{ roads: [straight, side] }, { obstacles: [house] }, { barriers: [[[20, 0], [20, 12]]] }, { rails: [[[20, 0], [20, 12]]] }]) {
    const walls = plan(bank(4, 1.5), rest).filter((w) => w.report.way === "w1");
    assert.equal(walls.length, 2, JSON.stringify(walls.map((w) => w.report)));
  }
});

test("missing ground beside the road ends the wall", () => {
  const walls = plan((x, y) => (x > 25 && y > 3 ? null : bank(4, 1.5)(x, y)));
  assert.equal(walls.length, 1);
  assert.ok(xs(walls[0])[1] <= 25);
});

test("ground that drops steeply away from the road is held by a wall level with the road", () => {
  const walls = plan((x, y) => 0.1 * x - bank(4, 1.5)(x, y));
  assert.equal(walls.length, 1);
  const [{ report, solid }] = walls;
  assert.deepEqual([report.side, report.bank], ["left", "falls"]);
  assert.ok(Math.abs(report.height_m - 4) < 0.01);
  assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) }), []);
  // Its top follows the road's own slope, no lip over it and no gap under it.
  for (const [x, y] of solid.positions) if (y > 0.1 * x - 2) assert.ok(Math.abs(y - 0.1 * x) < 0.1, `${x} ${y}`);
  assert.deepEqual(plan((x, y) => -bank(4, 8)(x, y)), []);
});

const none = { features: [], buildings: [], water: [], pieces: [], openings: [] };
const closed = (wall) => assert.deepEqual(closedSolidFaults({ positions: wall.solid.positions, triangles: wall.solid.groups.flatMap((g) => g.triangles) }), []);

test("a wall leaves an entrance open, as its planner returns it, and the foot of a flight of steps", () => {
  const entrance = [[[15, 3], [25, 3], [25, 9], [15, 9]]]; // one polygon
  const steps = { source_key: "w3", tags: { highway: "steps" }, line: [[20, 1], [20, 12]] };
  for (const [blocked, gap] of [[{ openings: [entrance] }, 10], [{ features: [steps] }, 3], [{ features: [{ ...steps, tags: { ...steps.tags, width: "8" } }] }, 8]]) {
    const walls = plan(bank(4, 1.5), inTheWay({ ...none, ...blocked }));
    assert.equal(walls.length, 2, JSON.stringify(walls.map((w) => w.report)));
    assert.ok(xs(walls[1])[0] - xs(walls[0])[1] >= gap);
  }
});

test("a mapped wall just inside the road's guessed width takes the wall's place; tram rails in the road do not", () => {
  assert.deepEqual(plan(bank(4, 1.5), { barriers: [[[-5, 2.8], [45, 2.8]]] }), []);
  assert.equal(plan(bank(4, 1.5), { rails: [[[-5, 1], [45, 1]]] }).length, 1);
});

test("between the legs of a sharp turn no wall stands on the road", () => {
  const turn = roadOf([[0, 0], [60, 0], [0, 15]]);
  const climb = (x, y) => (y < 7.5 * (x / 60) ? 0.12 * x : 7.2 + 0.12 * (60 - x));
  const walls = plan(climb, { roads: [turn] });
  assert.ok(walls.length > 0);
  for (const wall of walls) assert.ok(area(intersect([wall.footprint], turn.parts.flat())) < 1, JSON.stringify(wall.report));
});

test("a long wall down a slope keeps to its bank, and does not reach down to the lowest point of the road", () => {
  const road = roadOf([[0, 0], [300, 0]]);
  const [wall] = plan((x, y) => -0.1 * x + bank(2, 1)(x, y), { roads: [road] });
  closed(wall);
  for (const [x, y] of wall.solid.positions) assert.ok(y > -0.1 * x - 1.5, `${x} ${y}`);
});

// The corners two walls have in common: all five of a wall's section where they meet.
const sharedEnds = ([a, b]) => a.solid.positions.filter((p) => b.solid.positions.some((q) => String(p) === String(q)));

test("a wall goes on where the map splits its road, in a curve, against the line's direction and over short ways", () => {
  const R = 30, on = (deg) => [R * Math.sin((deg * Math.PI) / 180), -R * Math.cos((deg * Math.PI) / 180)];
  const arc = (from, to) => Array.from({ length: 10 }, (_, k) => on(from + ((to - from) * k) / 9));
  // The bank rises toward the curve's centre.
  const inside = (x, y) => Math.max(0, Math.min(1, R - 3 - Math.hypot(x, y))) * 3;
  const whole = plan(inside, { roads: [roadOf([...arc(0, 45), ...arc(45, 90).slice(1)])] });
  const split = [arc(0, 45), arc(45, 90)];
  for (const lines of [split, [split[0], split[1].toReversed()], split.toReversed()]) {
    const walls = plan(inside, { roads: lines.map((line, k) => roadOf(line, 6, `w${k}`)) });
    // One closed wall for each way, meeting end to end in the same shape.
    assert.deepEqual(walls.map((w) => w.report.way).sort(), ["w0", "w1"]);
    for (const wall of walls) closed(wall);
    assert.ok(Math.abs(walls[0].report.length_m + walls[1].report.length_m - whole[0].report.length_m) < 0.1);
    assert.equal(sharedEnds(walls).length, 5);
  }
  const short = [0, 3.5, 7, 10.5].map((x, k) => roadOf([[x, 0], [x + 3.5, 0]], 6, `w${k}`));
  assert.ok(Math.abs(plan(bank(4, 1.5), { roads: short }).reduce((sum, w) => sum + w.report.length_m, 0) - 14) < 1e-6);
  // Reported by its way, on that way's own side.
  const back = plan(bank(4, 1.5), { roads: [roadOf([[40, 0], [10, 0]], 6, "w8"), roadOf([[0, 0], [10, 0]], 6, "w9")] });
  assert.deepEqual(back.map(({ report }) => [report.way, report.side]), [["w8", "right"], ["w9", "left"]]);
});

test("what crosses on a bridge or below the ground does not cut a wall; what crosses on the ground does", () => {
  const over = (tags) => plan(bank(4, 1.5), inTheWay({ features: [{ line: [[20, -10], [20, 10]], tags }], buildings: [], water: [], pieces: [], openings: [] })).length;
  for (const tags of [{ railway: "rail" }, { barrier: "retaining_wall" }, { highway: "steps" }]) {
    assert.equal(over(tags), 2, JSON.stringify(tags));
    assert.equal(over({ ...tags, bridge: "yes" }), 1);
    assert.equal(over({ ...tags, tunnel: "yes", layer: "-1" }), 1);
  }
});

test("no wall stands in another road's wall", () => {
  // Two roads 7 m apart, the ground between them 4 m higher.
  const ridge = (x, y) => Math.max(0, Math.min(1, Math.min(y - 3, 8 - y) / 1.2)) * 4;
  const walls = plan(ridge, { roads: [straight, roadOf([[0, 11], [40, 11]], 6, "w2")] });
  assert.ok(walls.length >= 1);
  for (const [k, a] of walls.entries()) for (const b of walls.slice(k + 1)) assert.equal(area(intersect([a.footprint], [b.footprint])), 0);
});

test("of two walls that want one place the one that holds the higher bank stands, whichever road has the lower number", () => {
  // A road under a bridge, and one at the top of the bank behind it. From far below, the lower road's
  // wall holds all of the bank, the upper one's its top; past a ditch it is the upper one that holds more.
  const between = (points) => (x, y) => { const k = points.findIndex(([at]) => at >= y); if (k <= 0) return points.at(k)[1]; const [a, b] = [points[k - 1], points[k]]; return a[1] + ((b[1] - a[1]) * (y - a[0])) / (b[0] - a[0]); };
  const deckOver = ([x, y]) => (x > 10 && x < 30 && Math.abs(y) < 5 ? 12 : null);
  const middle = (walls) => walls.filter((w) => { const [a, b] = xs(w); return a < 20 && b > 20; });
  for (const [bank, stands] of [[[[5, 0], [8.5, 4.2], [10, 8.7]], "lower"], [[[3, 0], [7.5, -1.8], [8.5, -1.8], [10, 4]], "upper"]]) for (const lower of ["w1", "w2"]) {
    const upper = lower === "w1" ? "w2" : "w1", height = between(bank);
    const roads = [roadOf([[0, 0], [40, 0]], 6, lower), roadOf([[0, 15], [40, 15]], 8, upper)];
    const alone = roads.map((road) => middle(plan(height, { roads: [road], deckOver })));
    assert.deepEqual(alone.map((walls) => walls.length), [1, 1]);
    assert.ok(area(intersect([alone[0][0].footprint], [alone[1][0].footprint])) > 1);
    assert.deepEqual(middle(plan(height, { roads, deckOver })).map((w) => w.report.way), [stands === "lower" ? lower : upper], JSON.stringify(alone.flat().map((w) => w.report)));
  }
});

test("two roads over one bank share one whole wall, however rough the ground", () => {
  // Level roads 3 m apart in height, a step between them, and 2 cm of ripple on the ground.
  const height = (x, y) => 3 * Math.max(0, Math.min(1, y - 4)) + 0.02 * Math.sin(2 * x + 3 * y);
  for (const [low, high] of [["w1", "w2"], ["w2", "w1"]]) {
    const walls = plan(height, { roads: [roadOf([[0, 0], [40, 0]], 6, low), roadOf([[0, 9], [40, 9]], 6, high)] });
    assert.deepEqual(walls.map((w) => [w.report.way, w.report.length_m]), [["w1", 40]]);
  }
});

// A ramp 4 m deep at its door (0, 0), cut 5 m wide into level ground, bending or straight.
const rampAt = (line, slope = 1.5) => {
  const ramp = roadOf(line, 5), far = (x, y) => Math.min(...line.slice(1).map((b, k) => { const a = line[k], d = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (y - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2))); return Math.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1]); }));
  ramp.feature.tags = { highway: "service" };
  const height = (x, y) => { const floor = Math.min(4, Math.max(0, Math.hypot(x, y) * 0.2)); return x < 0 ? 4 : floor + (4 - floor) * Math.max(0, Math.min(1, (far(x, y) - 2.5) / slope)); };
  return { ramp, height, doors: [{ way: "w1", at: [0, 0] }] };
};
const CURVED = Array.from({ length: 11 }, (_, k) => [15 * Math.sin(k * 0.12), 15 * (1 - Math.cos(k * 0.12))]);

test("a garage ramp is walled on both sides, round its bend, and its door keeps clear", () => {
  for (const line of [[[0, 0], [20, 0]], [[20, 0], [0, 0]], CURVED]) {
    const { ramp, height } = rampAt(line);
    const door = { source_key: "n1", point: [0, 0], tags: { amenity: "parking_entrance" } };
    const { gates: [gate] } = planVehicleEntrances({ features: [door, ramp.feature], roads: [ramp], buildings: [], openings: [], garages: new Set(), height, inPlace: () => true });
    const walls = plan(height, { roads: [ramp], doors: [{ way: "w1", at: gate.middle }], ...inTheWay({ ...none, openings: [gate.footprint] }) });
    assert.deepEqual(walls.map((w) => w.report.side).sort(), ["left", "right"]);
    for (const wall of walls) {
      closed(wall);
      assert.ok(wall.report.length_m > 10, JSON.stringify(wall.report));
      assert.equal(area(intersect([wall.footprint], [gate.footprint])), 0);
      assert.equal(area(intersect([wall.footprint], ramp.parts[0])), 0);
    }
  }
});

test("what stands on a ramp's bank does not stop its wall: a sidewalk, the next lane, a house behind its face", () => {
  const { ramp, height, doors } = rampAt([[0, 0], [20, 0]], 2.5);
  const lengthOf = (rest, side = "left") => plan(height, { roads: [ramp], doors, ...rest }).find((w) => w.report.side === side)?.report.length_m ?? 0;
  const free = lengthOf({}), walk = roadOf([[-5, 5.5], [30, 5.5]], 2, "w3");
  Object.assign(walk, { road_class: "foot" }); walk.feature.tags = { highway: "footway", footway: "sidewalk" };
  assert.ok(free > 10);
  assert.equal(lengthOf({ roads: [ramp, walk] }), free);
  assert.equal(lengthOf({ roads: [ramp, roadOf([[-5, 7], [30, 7]], 5, "w4")] }), free);
  const house = (y) => [[[[-5, y], [45, y], [45, 20], [-5, 20]]]];
  assert.equal(lengthOf({ buildings: [house(4)] }), free);
  // One part way up would lose its front, and a path in the slope's middle its surface.
  const beside = plan(height, { roads: [ramp], doors, buildings: [house(3.4)] }).filter((w) => w.report.side === "left");
  assert.ok(beside.every((w) => xs(w)[0] > 5), JSON.stringify(beside.map(xs))); // where the ramp is deep
  const steps = (x, y) => Math.max(height(x, y), y > 6 ? 5.5 : 0), path = Object.assign(roadOf([[-5, 5.2], [30, 5.2]], 1.5, "w5"), { road_class: "foot" });
  const held = plan(steps, { roads: [ramp, path], doors }).find((w) => w.report.side === "left");
  assert.ok(topAt(held) < 4, `its top is at ${topAt(held)}, the path at 4`);
  // One right at the road's edge holds the bank itself. On a road that is no ramp a house stops the wall.
  assert.equal(lengthOf({ buildings: [house(2.6)] }), 0);
  assert.deepEqual(plan(bank(4, 2.5), { buildings: [house(4.5)] }), []);
});

test("the next ramp, beyond a ridge its guessed width runs over, does not lower a wall", () => {
  const line = [[0, 0], [20, 0]], ramp = roadOf(line, 5), doors = [{ way: "w1", at: [0, 0] }];
  // The other ramp's middle at y = 7, as deep as this one; the ridge between them from 3.3 to 4.7.
  const height = (x, y) => 4 * Math.max(0, Math.min(1, (y - 2.5) / 0.8, y < 4.7 ? 1 : (5.5 - y) / 0.8));
  const walls = plan(height, { roads: [ramp, roadOf([[0, 7], [20, 7]], 7.6, "w2")], doors }).filter((w) => w.report.way === "w1");
  for (const wall of walls) assert.ok(topAt(wall) > 3.9, `${topAt(wall)}`);
});

test("the mapped walls are those on the ground with a line, not a point", () => {
  const wall = (line, tags) => ({ line, tags: { barrier: "retaining_wall", ...tags } }), line = [[0, 0], [5, 0]];
  assert.deepEqual(mappedWalls([wall(line), wall([[9, 9]]), wall(line, { bridge: "yes" }), { line, tags: { barrier: "fence" } }, { area: [], tags: { barrier: "wall" } }]), [line]);
});

test("the walls beside a ramp down to an open entrance go on as a guard, and those to a door in a building do not", () => {
  const { ramp, height, doors: [door] } = rampAt([[0, 0], [20, 0]]);
  const beside = (open, rest = {}) => plan(height, { roads: [ramp], doors: [{ ...door, open }], ...rest });
  const walls = beside(true), bare = beside(false);
  assert.equal(walls.length, 2);
  assert.deepEqual(walls.map(({ solid }) => solid), bare.map(({ solid }) => solid)); // the wall itself is the same
  assert.ok(bare.every(({ guards, report }) => guards.length === 0 && !("guard_m" in report)));
  const lengths = (guards) => guards.map(({ positions }) => positions.map((p) => p[0])).map((x) => Math.max(...x) - Math.min(...x));
  for (const { guards, footprint, report } of walls) {
    assert.equal(guards.length, 1);
    assert.deepEqual([report.guard_m, /guard/u.test(report.invented)], [report.length_m, true]);
    closed({ solid: guards[0] });
    assert.ok(Math.abs(lengths(guards)[0] - report.length_m) < 0.01);
    const y = guards[0].positions.map((p) => p[1]), wide = guards[0].positions.map((p) => Math.abs(p[2]));
    assert.ok(Math.abs(Math.max(...y) - 4 - 1.05) < 0.1 && Math.min(...y) > 3.5, `${Math.min(...y)} to ${Math.max(...y)}`); // its end goes into the bank with the wall's
    assert.ok(Math.max(...wide) - Math.min(...wide) < 0.41 && footprint.length === 1);
  }
  // A house right behind the wall leaves the guard out, and the wall stays.
  const left = (rest) => { const wall = beside(true, rest).find((w) => w.report.side === "left"); assert.ok(wall); return lengths(wall.guards); };
  assert.equal(left({}).length, 1);
  assert.deepEqual(left({ buildings: [[[[[-5, 3.9], [45, 3.9], [45, 20], [-5, 20]]]]] }), []);
});
