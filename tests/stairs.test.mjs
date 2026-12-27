// Outdoor stairs from the map's flights (stairs.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { RISER_M, groundOnStairs, solidsOnStairs, stairsTooLow, planStairs } from "../pipeline/lib/stairs.mjs";
import { area, bounds, distanceToLine, pointInMultiPolygon } from "../pipeline/lib/geometry.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const flight = (line, tags = {}) => ({ feature: { source_key: "w1", line, tags: { highway: "steps", ...tags } }, width_m: 2 });
const plan = (height, line = [[0, 0], [12, 0]], tags) => planStairs({ flights: [flight(line, tags)], height, inPlace: () => true, obstacles: [] });
const hill = (x) => Math.max(0, Math.min(12, x)) * 0.4;
const closed = (solid) => closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) });
// The top of the stairs over a point of the line.
const topAt = (solid, x) => {
  const tops = solid.positions.filter((p) => Math.abs(p[0] - x) < 0.6).map((p) => p[1]);
  return Math.max(...tops);
};

test("a flight climbs its slope in even risers, over the ground and never far off it", () => {
  for (const line of [[[0, 0], [12, 0]], [[12, 0], [0, 0]]]) {
    const { stairs: [stair], left } = plan(hill, line);
    assert.deepEqual(left, []);
    assert.deepEqual(closed(stair.solid), []);
    assert.equal(stair.report.steps, Math.round(4.8 / RISER_M));
    assert.ok(Math.abs(stair.report.riser_m - RISER_M) < 0.02);
    for (let x = 1; x < 12; x += 1) assert.ok(topAt(stair.solid, x) >= hill(x) && topAt(stair.solid, x) < hill(x) + 0.75, `${x}`);
  }
});

test("level ground along a flight becomes a landing", () => {
  const terrace = (x) => (x < 5 ? 0.4 * x : x < 9 ? 2 : 2 + 0.4 * (x - 9));
  const { stairs: [stair] } = plan(terrace, [[0, 0], [14, 0]]);
  assert.ok(stair.report.longest_tread_m > 3, JSON.stringify(stair.report));
});

test("a flight turns with its line and stays closed", () => {
  for (const line of [[[0, 0], [6, 0], [6, 6]], [[6, 6], [6, 0], [0, 0]], [[0, 0], [5.3, 0], [9, 4]]]) for (const slope of [0.3, 0.4, 0.55]) {
    const { stairs: [stair] } = plan((x, y) => slope * (x + y), line);
    assert.deepEqual(closed(stair.solid), []);
    // No tread lies over another.
    const laid = stair.bays.reduce((sum, ring) => sum + area([[ring]]), 0);
    assert.ok(Math.abs(laid - area([stair.footprint])) < 0.01, `${laid} ${area([stair.footprint])}`);
  }
});

test("no stairs on level ground, up a cliff, indoors, on a bridge or for an escalator; each left out says why", () => {
  for (const [height, tags] of [[() => 3, {}], [(x) => (x > 6 ? 9 : 0), {}], [hill, { indoor: "yes" }], [hill, { bridge: "yes" }], [hill, { conveying: "forward" }], [hill, { tunnel: "yes" }], [hill, { layer: "1" }], [hill, { level: "-1;0" }], [() => null, {}]]) {
    const { stairs, left } = plan(height, undefined, tags);
    assert.equal(stairs.length, 0, JSON.stringify(tags));
    assert.ok(left.length === 1 && left[0].why, JSON.stringify(tags));
  }
});

test("a building in the way leaves the flight out", () => {
  const { stairs, left } = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: hill, inPlace: () => true, obstacles: [{ what: "the building w2", shape: [[[[5, -3], [7, -3], [7, 3], [5, 3]]]] }] });
  assert.equal(stairs.length, 0);
  assert.match(left[0].why, /the building w2/u);
});

test("a flight over a crest is left out, not built level into the air; a small dip is a landing", () => {
  const over = plan((x) => (x < 6 ? 0.8 * x : 4.8 - 0.7 * (x - 6)));
  assert.equal(over.stairs.length, 0);
  assert.match(over.left[0].why, /falls more than 1 m/u);
  assert.equal(plan((x) => hill(x) - (x > 5 && x < 6 ? 0.6 : 0)).stairs.length, 1);
});

test("a flight mapped into a road or up to a door ends at the edge; one mostly in the way is left out", () => {
  const box = (a, b) => [[[[a, -5], [b, -5], [b, 5], [a, 5], [a, -5]]]];
  const built = (obstacles, line = [[0, 0], [12, 0]]) => planStairs({ flights: [flight(line)], height: hill, inPlace: () => true, obstacles: obstacles.map((shape, k) => ({ what: `the road w${k + 2}`, shape })) });
  for (const line of [[[0, 0], [12, 0]], [[12, 0], [0, 0]]]) {
    const { stairs: [stair], left } = built([box(-4, 2), box(11.99, 20)], line);
    assert.deepEqual(left, []);
    assert.deepEqual(closed(stair.solid), []);
    const xs = stair.solid.positions.map((p) => p[0]);
    assert.ok(Math.min(...xs) >= 2 && Math.min(...xs) < 2.5 && Math.max(...xs) <= 12 && Math.max(...xs) > 11.5, `${Math.min(...xs)} ${Math.max(...xs)}`);
  }
  for (const shapes of [[box(-4, 7)], [box(5, 6)]]) {
    const { stairs, left } = built(shapes);
    assert.equal(stairs.length, 0);
    assert.match(left[0].why, /the road w2/u);
  }
});

test("a slope across the flight does not make it too steep", () => {
  const wide = { ...flight([[0, 0], [12, 0]]), width_m: 4 };
  const { stairs, left } = planStairs({ flights: [wide], height: (x, y) => hill(x) + 0.25 * y, inPlace: () => true, obstacles: [] });
  assert.deepEqual(left, []);
  assert.ok(Math.abs(stairs[0].report.rise_m - 4.8) < 0.5);
});

test("any level below the ground leaves a flight out, in whatever order they are written", () => {
  for (const level of ["-1;0", "0;-1", "-2--1"]) assert.equal(plan(hill, undefined, { level }).stairs.length, 0, level);
  for (const level of ["0", "0;1", "1-2"]) assert.equal(plan(hill, undefined, { level }).stairs.length, 1, level);
});

test("two bends close together: each side fans round its own, and what cannot be laid is left out with why", () => {
  const close = (line, width_m, height = (x, y) => 0.4 * (x + y)) => planStairs({ flights: [{ ...flight(line), width_m }], height, inPlace: () => true, obstacles: [] });
  for (const [line, width] of [[[[0, 0], [5, 0], [5, 1.5], [10, 1.5]], 2], [[[0, 0], [6, 0], [6, 2.5], [12, 2.5]], 4]]) {
    const { stairs: [stair] } = close(line, width);
    assert.deepEqual(closed(stair.solid), []);
    const signed = (ring) => ring.reduce((sum, [x, y], k) => sum + x * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * y, 0);
    assert.equal(new Set(stair.bays.map((ring) => Math.sign(signed(ring)))).size, 1);
  }
  // Back on itself: the two inside corners are one place.
  const { stairs, left } = close([[0, 0], [5, 0], [5, 2], [0, 2.2]], 3, (x, y) => y + 0.05 * x);
  assert.equal(stairs.length, 0);
  assert.match(left[0].why, /bends/u);
});

// The highest the ground left standing lies over the flight's treads, a
// hand's breadth in from its edges and its ends.
const groundOver = ({ solid, opening }, height, [x0, x1], half) => {
  let most = -Infinity;
  for (let x = x0 + 0.3; x < x1 - 0.3; x += 0.1) for (let y = -half + 0.2; y <= half - 0.2; y += 0.1) {
    if (opening && pointInMultiPolygon([x, y], [opening.polygon])) continue;
    const tread = Math.max(...solid.groups[0].triangles.map((t) => t.map((i) => solid.positions[i])).flatMap(([a, b, c]) => {
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-9) return [];
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (-y - c[2])) / d, v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (-y - c[2])) / d;
      return u >= 0 && v >= 0 && u + v <= 1 ? [u * a[1] + v * b[1] + (1 - u - v) * c[1]] : [];
    }));
    most = Math.max(most, height(x, y) - tread);
  }
  return most;
};

test("a flight across a hillside is dug in: no ground over its treads, a wall at each side as high as the bank", () => {
  for (const cross of [0.5, -0.5, 0.9]) {
    const slope = (x, y) => hill(x) + cross * y;
    const { stairs: [stair] } = plan(slope);
    assert.ok(stair.opening, `${cross}: nothing opened`);
    assert.ok(groundOver(stair, slope, [0, 12], 1) < 0.02, `${cross}: ${groundOver(stair, slope, [0, 12], 1)}`);
    for (const wall of stair.walls) assert.deepEqual(closed(wall), []);
    // The ground's cut edge ends in a wall: under its top, over its foot.
    for (const [x, y] of stair.opening.polygon[0]) {
      const near = stair.walls.filter(({ positions: p }) => p.some(([px, , pz]) => Math.hypot(px - x, -pz - y) < 0.4)).flatMap(({ positions }) => positions.filter(([px, , pz]) => Math.hypot(px - x, -pz - y) < 0.4).map((p) => p[1]));
      assert.ok(Math.max(...near) > slope(x, y) - 0.06 && Math.min(...near) < slope(x, y), `${cross}: the cut's edge at ${x},${y} is open`);
    }
    assert.equal(stair.report.dug_in, true);
  }
});

test("a dug flight turns with its line; one that lies clean on its slope opens nothing", () => {
  const { stairs: [bent] } = plan((x, y) => 0.4 * x + 0.75 * y, [[0, 0], [6, 0], [10, 3]]);
  assert.ok(bent.opening && bent.walls.every((wall) => closed(wall).length === 0));
  assert.ok(area([bent.opening.polygon]) < area([bent.footprint]));
  const { stairs: [clean] } = plan(hill);
  assert.deepEqual([clean.opening, clean.walls, clean.report.dug_in], [undefined, [], undefined]);
});

test("ground left on a flight's treads is found, with how high and how much; a flight clear of it, or dug in, is not", () => {
  const { stairs } = plan(hill);
  // The finished ground: a strip of triangles over the flight, at `over` above the slope.
  const ground = (over, y0 = -3, y1 = 3) => Array.from({ length: 12 }, (_, x) => {
    const p = (px, py) => [px, py, hill(px) + over];
    return [{ key: "a", corners: [p(x, y0), p(x + 1, y0), p(x + 1, y1)] }, { key: "a", corners: [p(x, y0), p(x + 1, y1), p(x, y1)] }];
  }).flat();
  assert.deepEqual(groundOnStairs(stairs, ground(0)), []);
  const [found] = groundOnStairs(stairs, ground(1));
  assert.equal(found.way, "w1");
  assert.ok(found.over_m > 0.6 && found.over_m < 1.1, `${found.over_m}`);
  assert.ok(found.area_m2 > 10, `${found.area_m2}`);
  assert.deepEqual(groundOnStairs(stairs, ground(1, 0.9, 3)), [], "earth against its side is no earth on it");
});

test("a wide flight dug in leaves no ground on its treads, its sills' strip at the ends not counted", () => {
  const slope = (x, y) => hill(x) + 0.6 * y;
  const { stairs: [stair] } = planStairs({ flights: [{ ...flight([[0, 0], [12, 0]]), width_m: 8 }], height: slope, inPlace: () => true, obstacles: [] });
  assert.ok(stair.opening);
  // The ground left standing before and after the cut.
  const xs = stair.opening.polygon[0].map(([x]) => x), p = (x, y) => [x, y, slope(x, y)];
  const left = [[-1, Math.min(...xs)], [Math.max(...xs), 13]].flatMap(([x0, x1]) => [{ corners: [p(x0, -5), p(x1, -5), p(x1, 5)] }, { corners: [p(x0, -5), p(x1, 5), p(x0, 5)] }]);
  assert.deepEqual(groundOnStairs([stair], left), []);
});

test("two bends too close for the walls: not dug in, and says so", () => {
  const { stairs: [stair] } = planStairs({ flights: [{ ...flight([[0, 0], [5.891, 1.98], [7.121, 0.889], [9.161, -5.506]]), width_m: 4 }], height: (x, y) => 0.59 * x - 0.73 * y, inPlace: () => true, obstacles: [] });
  assert.deepEqual([stair.opening, stair.walls], [undefined, []]);
  assert.match(stair.report.not_dug_in, /bends/u);
});

test("a line is split where it turns too sharply for treads to fan; a leg within half the flight's width goes, listed; a curve of short pieces stays one", () => {
  const legs = (line, height = (x, y) => 0.4 * x + 0.5 * y) => planStairs({ flights: [{ ...flight(line), width_m: 2 }], height, inPlace: () => true, obstacles: [] });
  assert.deepEqual(legs([[0, 0], [6, 1.5], [0, 4]]).stairs.map((s) => [s.id, s.report.way, s.report.leg]), [["w1", "w1", 1], ["w1:2", "w1", 2]]);
  const { stairs: [tail, ...rest], left } = legs([[0, 0], [6, 0], [6, 0.9]]);
  assert.deepEqual([rest.length, tail.report.length_m], [0, 6]);
  assert.deepEqual(left.map((l) => l.way), ["w1"]);
  assert.match(left[0].why, /0\.9 m/u);
  const curve = Array.from({ length: 31 }, (_, k) => [6 * Math.sin(k / 20), 6 - 6 * Math.cos(k / 20)]);
  assert.deepEqual(legs(curve).stairs.map((s) => [s.id, s.report.leg]), [["w1", undefined]]);
  // A leg too flat for a flight of its own: the line stays whole, as it can be built.
  const flat = legs([[0, 0], [6, 0], [6.07, 0.5], [0.2, 1.4]], (x, y) => 0.1 * x + 0.45 * y);
  assert.deepEqual([flat.stairs.map((s) => s.id), flat.left], [["w1"], []]);
  // Legs all too short to be flights: whole again.
  assert.deepEqual(legs([[0, 0], [0.9, 0], [0.9, 0.9]]).stairs.map((s) => s.id), ["w1"]);
  // One leg dug in digs the other, so neither's wall stands on the other's treads.
  const both = legs([[0, 0], [-1.35, -1.87], [0.06, -3.19], [-2.68, -1.5]], (x, y) => 0.32 * x - 0.13 * y).stairs;
  assert.ok(both.length > 1 && (both.every((s) => s.opening) || both.every((s) => !s.opening)), JSON.stringify(both.map((s) => s.report)));
});

test("where dug flights meet, the cut's edge ends in a wall and no wall stands on the other's treads", () => {
  let slope = (x, y) => 0.4 * x + 0.5 * y;
  const plan = (...lines) => planStairs({ flights: lines.map(([line, width_m = 2], k) => ({ feature: { ...flight(line).feature, source_key: `w${k + 1}` }, width_m })), height: slope, inPlace: () => true, obstacles: [] }).stairs;
  const cases = {
    "end to end": plan([[[0, 0], [6, 0]]], [[[6, 0], [12, 0]]]),
    "wide to narrow": plan([[[0, 0], [6, 0]], 4], [[[6, 0], [12, 0]]]),
    "a turn at the joint": plan([[[0, 0], [6, 0]]], [[[6, 0], [6, 6]]]),
    "from the middle": plan([[[0, 0], [12, 0]]], [[[6, 0], [6, 8]]]),
    "a hairpin in one line": plan([[[0, 0], [6, 1.5], [0, 4]]]),
    "a turn back 0.5 m on": plan([[[0, 0], [8, 0], [8, 0.5], [0, 4]]]),
    crossing: plan([[[0, 0], [12, 0]]], [[[4, 4], [8, -4]]]),
  };
  for (const [name, stairs] of Object.entries(cases)) {
    assert.equal(new Set(stairs.map((s) => s.opening?.id)).size, 2, name);
    check(name, stairs);
  }
  slope = (x, y) => 0.42 * x + 0.43 * y;
  check("beside an outside corner", plan([[[0, 0], [5.886, -1.412], [6.41, -3.142]], 4], [[[6.41, -3.142], [9.438, -2.508]], 4]));
  // Two rows a hair apart: the tread's boundary is the corner.
  slope = (x, y) => 0.3 * x + 0.36 * y;
  for (const d of [-0.0005, 0, 0.0005]) check(`a corner ${d} m off a station`, plan([[[0, 0], [4 + d, 0], [4 + d + (4 - d) * Math.cos(1), (4 - d) * Math.sin(1)]], 3]));

  function check(name, stairs) {
    assert.ok(stairs.length && stairs.every((s) => s.opening), name);
    for (const stair of stairs) {
      for (const wall of stair.walls) assert.deepEqual(closed(wall), [], name);
      // Something lies under every spot of the cut.
      const { min_x, min_y, max_x, max_y } = bounds([stair.opening.polygon]);
      for (let x = min_x + 0.013; x < max_x; x += 0.03) for (let y = min_y + 0.013; y < max_y; y += 0.11) {
        if (pointInMultiPolygon([x, y], [stair.opening.polygon])) assert.ok(stairs.some((s) => [s.solid, ...s.walls].some((solid) => topOver(solid, [x, y]) > -Infinity)), `${name}: a slot at ${x}, ${y}`);
      }
      const others = stairs.filter((s) => s !== stair), solids = stairs.flatMap((s) => [s.solid, ...s.walls]);
      const ring = stair.opening.polygon[0];
      ring.forEach((a, k) => { for (let t = 0.05; t < 1; t += 0.1) {
        const b = ring[(k + 1) % ring.length], p = [0, 1].map((c) => a[c] + t * (b[c] - a[c]));
        if (others.some((o) => pointInMultiPolygon(p, [o.opening.polygon]) || distanceToLine(p, [...o.opening.polygon[0], o.opening.polygon[0][0]]) < 0.01)) continue;
        const top = Math.max(...solids.map((solid) => topOver(solid, p)));
        assert.ok(top > slope(...p) - 0.05, `${name}: a slit of ${(slope(...p) - top).toFixed(2)} m at ${p}`);
      } });
      // Nothing of its walls stands over the treads where the other flight runs.
      for (const other of others) for (const [r0, r1, l1, l0] of other.bays) for (const u of [0.15, 0.3, 0.5, 0.7, 0.85]) {
        const p = [0, 1].map((c) => ((1 - u) * (r0[c] + r1[c]) + u * (l0[c] + l1[c])) / 2), tread = Math.max(...stairs.map((s) => topOver(s.solid, p))), top = Math.max(...stair.walls.map((wall) => topOver(wall, p)));
        assert.ok(top < tread + 0.2, `${name}: a wall ${(top - tread).toFixed(2)} m over a tread`);
      }
    }
  }
});

// The highest point of a solid over a spot of the plan; -Infinity off it.
function topOver({ positions, groups }, [x, y]) {
  let top = -Infinity;
  for (const { triangles } of groups) for (const t of triangles) {
    const [a, b, c] = t.map((k) => [positions[k][0], -positions[k][2], positions[k][1]]);
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
    if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9) top = Math.max(top, u * a[2] + v * b[2] + (1 - u - v) * c[2]);
  }
  return top;
}

test("a flight of no mapped width makes room for a building beside it, and one of a mapped width or through a building is left out", () => {
  // The building's front lies `gap` from the line, on its left or its right, past a bend too.
  const beside = (gap, side, tags = {}, line = [[0, 0], [12, 0]]) => planStairs({ flights: [flight(line, tags)], height: hill, inPlace: () => true,
    obstacles: [{ what: "the building b", building: true, shape: [[side > 0 ? [[-5, gap], [20, gap], [20, 9], [-5, 9]] : [[-5, -9], [20, -9], [20, -gap], [-5, -gap]]]] }] });
  for (const side of [1, -1]) for (const gap of [0.1, 0.5, 0.95]) {
    const { stairs: [stair], left } = beside(gap, side);
    assert.deepEqual(left, []);
    const { min_y, max_y } = bounds([stair.footprint]), [near, far] = side > 0 ? [max_y, min_y] : [-min_y, -max_y];
    assert.ok(near <= gap && near > gap - 0.11 && Math.abs(far + 1) < 0.01, `${side} ${gap}: ${near} ${far}`);
    assert.deepEqual(closed(stair.solid), []);
  }
  assert.equal(beside(3, 1).stairs[0].report.width_m, 2);
  assert.match(beside(0.5, 1, { width: "2" }).left[0].why, /the building b is in its way/u);
  assert.match(beside(-1, 1).left[0].why, /the building b is in its way/u);
  const bent = beside(0.5, 1, {}, [[0, 0], [6, 0], [12, -4]]);
  assert.deepEqual([bent.left, closed(bent.stairs[0].solid)], [[], []]);
  // Nearly all of it in a building: left out, by name.
  const short = planStairs({ flights: [flight([[0, 0], [1, 0]])], height: (x) => x, inPlace: () => true, obstacles: [{ what: "the building b", building: true, shape: [[[[-2, -4], [0.75, -4], [0.75, 0.25], [-2, 0.25]]]] }] });
  assert.match(short.left[0].why, /the building b is in its way/u);
  // Into a building up to just before a point of its line, and beside another from there on.
  const from = planStairs({ flights: [flight([[0, 0], [4, 0], [12, 0]])], height: hill, inPlace: () => true, obstacles: [[[-5, -9], [3.9, -9], [3.9, 9], [-5, 9]], [[3.9, 0.5], [20, 0.5], [20, 9], [3.9, 9]]].map((ring) => ({ what: "the building b", building: true, shape: [[ring]] })) });
  assert.deepEqual([from.left, closed(from.stairs[0].solid)], [[], []]);
  assert.ok(Math.abs(from.stairs[0].report.width_m - 1.45) < 0.06, `${from.stairs[0].report.width_m}`);
});

test("a flight makes room for buildings on both sides down to 0.9 m, and for nothing but a building", () => {
  const between = (right, left, building = true) => planStairs({ flights: [flight([[0, 0], [12, 0]])], height: hill, inPlace: () => true,
    obstacles: [[-9, -right], [left, 9]].map(([low, high]) => ({ what: "the thing b", building, shape: [[[[-5, low], [20, low], [20, high], [-5, high]]]] })) });
  for (const [right, left] of [[0.32, 0.62], [0.47, 0.52]]) {
    const { stairs: [stair] } = between(right, left), { min_y, max_y } = bounds([stair.footprint]);
    assert.ok(Math.abs(stair.report.width_m - 0.9) < 0.051 && min_y >= -right && max_y <= left, `${min_y} ${max_y}`);
  }
  assert.match(between(0.4, 0.42).left[0].why, /the thing b is in its way/u);
  assert.match(between(0.8, 0.8, false).left[0].why, /the thing b is in its way/u);
});

test("a flight that made room for a building is as far off its mapped line on both sides of a bend", () => {
  for (const turn of [-6, 6]) {
    const line = [[0, 0], [6, 0], [6, turn]], { stairs: [stair] } = planStairs({ flights: [flight(line)], height: (x, y) => 0.4 * (x + Math.abs(y)), inPlace: () => true,
      obstacles: [{ what: "the building b", building: true, shape: [[[[0.5, 0.5], [4, 0.5], [4, 3], [0.5, 3]]]] }] });
    // One side 0.45 m off, the other its full metre, and more only round the outer corner.
    for (const p of stair.footprint[0]) { const off = distanceToLine(p, line); assert.ok([0.45, 0.45 * Math.SQRT2].some((d) => Math.abs(off - d) < 0.01) || off > 0.99, `${turn}: ${p} is ${off} off`); }
  }
});

test("a second try beside a building builds no stub of a flight that something else cuts", () => {
  const { stairs, left } = planStairs({ flights: [flight([[0, 0], [10, 0]])], height: hill, inPlace: () => true, obstacles: [
    { what: "the building b", building: true, shape: [[[[-5, -9], [4, -9], [4, 9], [-5, 9]]]] }, { what: "the road r", shape: [[[[4, -9], [6, -9], [6, 9], [4, 9]]]] }] });
  assert.deepEqual([stairs, left.map((x) => x.why)], [[], ["the road r is in its way"]]);
});

test("a flight of no mapped width makes room for a mapped wall beside it, not for one across it", () => {
  const by = (walls, { tags, obstacles = [], line = [[0, 0], [12, 0]] } = {}) => planStairs({ flights: [flight(line, tags)], height: hill, inPlace: () => true, obstacles, walls });
  const across = ({ stairs: [stair], left }) => { assert.deepEqual([left, closed(stair.solid)], [[], []]); const { min_y, max_y } = bounds([stair.footprint]); return [min_y, max_y].map((v) => Math.round(v * 100) / 100); };
  // Its face is 0.15 m off its line; along a part of the flight is enough.
  assert.deepEqual(across(by([[[2, 0.5], [5, 0.5]]])), [-1, 0.3]);
  assert.deepEqual(across(by([[[2, -0.5], [5, -0.5]]])), [-0.3, 1]);
  const building = [{ what: "the building b", building: true, shape: [[[[-5, -9], [20, -9], [20, -0.72], [-5, -0.72]]]] }];
  assert.deepEqual(across(by([[[2, 0.5], [5, 0.5]]], { obstacles: building })), [-0.7, 0.3]);
  // Across it, too close to leave room, farther than its width, or beside one of a mapped width: as before.
  for (const [walls, tags] of [[[[[6, -3], [6, 3]]], {}], [[[[2, 0.5], [5, 0.5]], [[2, -0.5], [5, -0.5]]], {}], [[[[2, 1.3], [5, 1.3]]], {}], [[[[2, 0.5], [5, 0.5]]], { width: "2" }]]) assert.deepEqual(across(by(walls, { tags })), [-1, 1]);
  // One across it does not hide one beside it.
  assert.deepEqual(across(by([[[8, -3], [8, 3]], [[2, 0.5], [5, 0.5]]])), [-1, 0.3]);
  // A steep flight's treads are short: the wall counts along all of it.
  const steep = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: (x) => 0.8 * Math.max(0, Math.min(12, x)), inPlace: () => true, obstacles: [], walls: [[[0, 1], [12, 1]]] });
  assert.ok(steep.stairs[0].report.width_m < 1.9, steep.stairs[0].report.width_m);
  // Moved, it finds no place: it stays as it stood.
  const kept = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: hill, inPlace: (p) => p[1] > -0.2, obstacles: [], walls: [[[2, 0.5], [5, 0.5]]] });
  assert.deepEqual(across(kept), [-1, 1]);
  // Too little room for the wall and the building: the building's alone.
  assert.deepEqual(across(by([[[2, 0.2], [5, 0.2]]], { obstacles: building })), [-0.7, 1]);
});

test("a flight up a bank too steep for its treads climbs it evenly, dug in, where its ends are far enough apart", () => {
  // 6 m up in the first 3 m or 4 m of 12.
  for (const from of [0, 1]) {
    const bank = (x) => 6 * Math.min(1, Math.max(0, (x - from) / 3)), { stairs: [stair], left } = plan(bank);
    assert.deepEqual([left, closed(stair.solid), stair.report.evenly], [[], [], true]);
    assert.ok(stair.report.longest_tread_m < 0.6 && Math.abs(stair.report.rise_m - 6) < 0.2, JSON.stringify(stair.report));
    assert.equal(stair.report.dug_in, true);
  }
  // It ends level with the ground at its head, not with a crest on the way.
  assert.equal(plan((x) => Math.min(2 * x, 6, 6 - 0.8 * (x - 11))).stairs[0].report.rise_m, 5.2);
  assert.equal(plan(hill).stairs[0].report.evenly, undefined);
  assert.match(plan((x) => 9 * Math.min(1, x / 3)).left[0].why, /too steep/u);
});

test("a flight whose bank runs on past its foot is carried on down to the ground there", () => {
  // Level at 6 m from x = 3 on, the foot of the bank at x = -1.5.
  const bank = (x) => 6 * Math.min(1, Math.max(0, (x + 1.5) / 4.5)), line = [[0, 0], [12, 0]];
  const at = (options = {}, l = line) => { const { stairs: [stair], left } = planStairs({ flights: [flight(l)], height: bank, inPlace: () => true, obstacles: [], ...options }); assert.deepEqual([left, closed(stair.solid)], [[], []]); const { min_x, max_x } = bounds([stair.footprint]); return [min_x, max_x, stair.report.rise_m, stair.report.carried_on_m]; };
  for (const l of [line, line.toReversed()]) assert.deepEqual(at({}, l), [-1.5, 12, 6, 1.5]);
  // Something there, or the end of the place: it ends where the map ends it.
  const [start, end, rise] = at({ obstacles: [{ what: "the road r", shape: [[[[-3, -9], [-0.5, -9], [-0.5, 9], [-3, 9]]]] }] });
  assert.ok(start >= -0.51 && end === 12 && rise < 5, `${start} ${end} ${rise}`);
  assert.deepEqual(at({ inPlace: ([x]) => x >= -0.9 }).slice(0, 2), [-0.75, 12]);
  assert.ok(at({ walls: [[[-3, 0.4], [-0.6, 0.4]]] })[0] > -0.6);
  // On past the bank only while it is steeper than a walk.
  for (const [slope, to] of [[0.2, 0], [0.45, -2.5]]) assert.equal(at({ height: (x) => (x < 0 ? slope * x : Math.min(6, 2 * x)) })[0], to, slope);
  // Too steep all the way down: as mapped.
  assert.equal(at({ height: (x) => 13 * Math.min(1, Math.max(0, (x + 2) / 4)) })[0], 0);
  // No farther than 2.5 m.
  assert.equal(at({ height: (x) => 9 * Math.min(1, Math.max(0, (x + 4) / 6)) })[0], -2.5);
});

test("a flight up a bank is not carried on over the next one in line", () => {
  const { stairs, left } = planStairs({ flights: [flight([[-4, 0], [8, 0]]), { ...flight([[8, 0], [20, 0]]), feature: { ...flight([[8, 0], [20, 0]]).feature, source_key: "w9" } }], height: (x) => Math.min(8, Math.max(0, 2 * (x - 6))), inPlace: () => true, obstacles: [] });
  assert.deepEqual(left, []);
  assert.equal(stairs[1].report.evenly, true);
  assert.ok(Math.abs(bounds([stairs[1].footprint]).min_x - 8) < 1e-6);
});

test("treads are even only where a flight stands in no other way", () => {
  const height = (x, y) => 0.3 * Math.min(x, 12) + 6 * Math.min(1, Math.max(0, y / 2.5)), { stairs } = plan(height, [[0, 0], [12, 0], [12.5, -0.6], [12, 8]]);
  assert.equal(stairs.length, 1);
  assert.equal(stairs[0].report.evenly, undefined);
});

test("the walls of a flight dug in do not rise through a deck over them", () => {
  const bank = (x) => 6 * Math.min(1, Math.max(0, x / 3));
  const tops = (deckOver) => {
    const { stairs: [stair] } = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: bank, inPlace: () => true, obstacles: [], deckOver });
    assert.deepEqual(stair.walls.flatMap(closed), []);
    return [1, -1].map((side) => Math.max(...stair.walls.flatMap((w) => w.positions).filter(([x, , z]) => x > 5 && x < 11 && Math.sign(z) === side).map(([, y]) => y)));
  };
  const [left, right] = tops(() => null);
  assert.ok(left > 6 && right > 6);
  // A deck over one side, its top level with the bank.
  const [far, near] = tops(([, y]) => (y > 0.3 ? 6.02 : null));
  assert.ok(near < 6.02 && near > 5.8 && far === left, `${near} ${far}`);
  // Its edge across the walls, between two rows of them: not over it there either.
  const { stairs: [stair] } = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: bank, inPlace: () => true, obstacles: [], deckOver: ([x]) => (x > 6.02 ? 5.8 : null) });
  for (const { positions } of stair.walls) for (const [x, y, z] of positions) for (const [x2, y2, z2] of positions) {
    const t = (6.03 - x) / (x2 - x);
    if (x < 6.03 && x2 > 6.03 && x2 - x < 0.3 && z === z2) assert.ok(y + t * (y2 - y) < 5.8, `${x} ${y} ${x2} ${y2}`);
  }
  // One the flight stands on, or in the bank under its treads, leaves the bank its wall.
  const walls = (height, deckOver) => planStairs({ flights: [flight([[0, 0], [10, 0]])], height, inPlace: () => true, obstacles: [], deckOver }).stairs[0].walls.map((w) => w.positions);
  const beside = (x, y) => 0.4 * Math.max(0, x) + (y > 0.5 ? 1.2 : 0);
  assert.deepEqual(walls(beside, ([x]) => (x < 1 ? 0 : null)), walls(beside, () => null));
  assert.deepEqual(walls(bank, ([x]) => (x > 5 && x < 7 ? 2 : null)), walls(bank, () => null));
  // One deep in the ground changes nothing.
  assert.deepEqual(tops(() => -9), [left, right]);
});

test("a flight far lower than the steps the map counts is found; so is one left out as too flat; joined flights share a count", () => {
  const steps = (key, line, step_count) => ({ source_key: key, line, tags: { highway: "steps", step_count } }), built = (way, rise_m) => ({ report: { way, rise_m } });
  const [a, b] = [steps("w1", [[0, 0], [5, 0]], "40"), steps("w2", [[5, 0], [9, 3]], "40")];
  assert.deepEqual(stairsTooLow([a], [built("w1", 1.3)], []), [{ ways: ["w1"], at: [0, 0], steps: 40, rise_m: 1.3, short_m: 5.9 }]);
  assert.deepEqual(stairsTooLow([a], [built("w1", 4)], []), []);
  assert.deepEqual(stairsTooLow([a], [built("w1", 0.7), built("w1", 2)], []), [], "its legs climb together");
  assert.deepEqual(stairsTooLow([a, b], [built("w1", 1.3), built("w2", 4.9)], []), []);
  assert.deepEqual(stairsTooLow([a, b], [built("w1", 0.6), built("w2", 0.7)], []).map((f) => [f.ways, f.rise_m]), [[["w1", "w2"], 1.3]]);
  assert.deepEqual(stairsTooLow([a, b], [built("w1", 1.3)], []), [], "the other's climb is unknown");
  assert.deepEqual(stairsTooLow([a, steps("w3", [[5, 0], [9, 3]], "20")], [built("w1", 1.3), built("w3", 4)], []).map((f) => f.ways), [["w1"]]);
  assert.deepEqual(stairsTooLow([steps("w1", [[0, 0], [5, 0]], "many"), steps("w2", [[0, 9], [5, 9]])], [built("w1", 1), built("w2", 1)], []), []);
  const why = planStairs({ flights: [{ feature: a, width_m: 2 }], height: () => 5, inPlace: () => true, obstacles: [] }).left;
  assert.deepEqual(stairsTooLow([a], [], why).map((f) => [f.ways, f.rise_m]), [[["w1"], 0.3]]);
  assert.deepEqual(stairsTooLow([steps("w1", a.line, "4")], [], why), [], "four low steps may be 0.3 m");
  assert.deepEqual(stairsTooLow([a, b], [built("w2", 4.9)], why), []);
  assert.deepEqual(stairsTooLow([a], [], [{ way: "w1", why: "indoors" }]), []);
  const high = planStairs({ flights: [{ feature: a, width_m: 2 }], height: () => 0, inPlace: () => true, obstacles: [], deckEnd: (p) => (p[0] === 0 ? 10 : null) }).left;
  assert.equal(stairsTooLow([a], [], high).length, 1, high[0].why);
});

test("a flight that meets the end of a drawn deck climbs to it, whichever way it is drawn", () => {
  const deck = (p) => (p[0] === 12 ? 5 : null), bank = (x) => (x < 8 ? 1 : 1.2);
  for (const line of [[[0, 0], [12, 0]], [[12, 0], [0, 0]], [[0, 6], [0, 0], [12, 0]]]) {
    const { stairs: [stair, ...more], left } = planStairs({ flights: [flight(line)], height: bank, inPlace: () => true, obstacles: [], deckEnd: deck });
    assert.deepEqual([left, more], [[], []]);
    assert.deepEqual(closed(stair.solid), []);
    assert.ok(stair.report.to_deck && Math.abs(stair.report.rise_m - 4) < 0.01 && stair.report.longest_tread_m < 1.2, JSON.stringify(stair.report));
    assert.ok(Math.abs(topAt(stair.solid, 12) - 5) < 0.05 && Math.min(...stair.heights) < 1.3);
  }
  const { stairs, left } = planStairs({ flights: [flight([[0, 0], [12, 0]])], height: () => 1, inPlace: () => true, obstacles: [], deckEnd: (p) => (p[0] === 12 ? 11 : null) });
  assert.equal(stairs.length, 0);
  assert.match(left[0].why, /the level it leads to stands 10 m over its foot/u);
});

test("a flight hangs between a deck and the roof a raised way runs on, and climbs from the ground to such a roof", () => {
  const roof = { key: "w5", top_m: 4 }, podium = [{ key: "w5", what: "the building w5", building: true, shape: [[[[-20, -5], [2, -5], [2, 5], [-20, 5]]]] }];
  const line = [[0, 0], [6, 0]], up = (tags, more) => planStairs({ flights: [flight(line, tags)], height: () => 0, inPlace: () => true, obstacles: podium, roofAt: (p) => (p[0] === 0 ? roof : null), ...more });
  const { stairs: [stair], left } = up({ bridge: "yes", layer: "1" }, { deckEnd: (p) => (p[0] === 6 ? 7 : null) });
  assert.deepEqual(left, []);
  assert.deepEqual(closed(stair.solid), []);
  assert.ok(stair.report.hung && Math.abs(stair.report.rise_m - 3) < 0.01, JSON.stringify(stair.report));
  const heights = stair.solid.positions.map((p) => p[1]);
  assert.ok(Math.min(...heights) > 3.5 && Math.abs(Math.max(...heights) - 7) < 0.05, "a slab under its treads, not down to the ground");
  const { stairs: [ground] } = up({ layer: "1" }, { obstacles: [{ ...podium[0], shape: [[[[-20, -5], [0.05, -5], [0.05, 5], [-20, 5]]]] }] });
  assert.ok(Math.max(...ground.solid.positions.filter(([x]) => Math.abs(x) < 0.1).map((p) => p[1])) > 3.9, "at the roof where it meets the wall");
  assert.ok(!ground.report.hung && Math.abs(ground.report.rise_m - 4) < 0.01 && Math.min(...ground.solid.positions.map((p) => p[1])) < 0);
  assert.match(up({ layer: "-1" }).left[0].why, /layer=-1/u);
  const walled = (x, more) => up({ layer: "1" }, { obstacles: [{ ...podium[0], shape: [[[[-20, -5], [x, -5], [x, 5], [-20, 5]]]] }], ...more });
  assert.match(walled(4).left[0].why, /too steep/u);
  assert.match(walled(7).left[0].why, /runs inside the building w5/u, "a stairwell in the solid building");
  // Nothing drawn at its upper end, or a roof out of reach: as it was.
  assert.match(up({ bridge: "yes" }, { raisedAt: (p) => (p[0] === 6 ? "w9" : null) }).left[0].why, /bridge=yes/u);
  assert.match(up({}, { roofAt: (p) => (p[0] === 0 ? { ...roof, top_m: 40 } : null) }).left[0].why, /too steep/u);
});

test("a flight up to a raised way that is not drawn is left out where it would lie almost flat", () => {
  const to = (height) => planStairs({ flights: [flight([[0, 0], [12, 0]])], height, inPlace: () => true, obstacles: [], raisedAt: (p) => (p[0] === 12 ? "w9" : null) });
  const flat = to((x) => x * 0.04);
  assert.equal(flat.stairs.length, 0);
  assert.match(flat.left[0].why, /w9/u);
  // It still counts as lower than its mapped steps.
  assert.equal(stairsTooLow([flight([[0, 0], [12, 0]], { step_count: "40" }).feature], flat.stairs, flat.left).length, 1);
  assert.equal(to((x) => 1 - x * 0.04).stairs.length, 1, "it climbs away from the raised way");
  assert.equal(to(hill).stairs.length, 1);
  assert.equal(plan((x) => x * 0.04).stairs.length, 1);
});

test("a flight cut short of its deck, or folded over itself on the way up, is not built", () => {
  const up = (line, more = {}) => planStairs({ flights: [flight(line)], height: () => 1, inPlace: () => true, obstacles: [], deckEnd: (p) => (String(p) === String(line.at(-1)) ? 5 : null), ...more });
  const road = [{ what: "the road w2", shape: [[[[8, -4], [13, -4], [13, 4], [8, 4]]]] }], line = [[0, 0], [12, 0]];
  assert.match(up(line, { obstacles: road }).left[0].why, /between it and the deck/u);
  assert.equal(up(line, { obstacles: road, deckOver: () => 5 }).stairs.length, 1);
  assert.match(up([[0, 0], [8, 0], [8, 1.5], [0, 1.5]]).left[0].why, /bends lie too close/u);
});

test("a solid that stands on a flight's treads, or hangs too low over them, is found; one beside it, under it or high over it is not", () => {
  const { stairs } = plan(hill);
  // A box's faces, seen from outside, over x0..x1, y0..y1.
  const box = (x0, x1, y0, y1, low, high) => {
    const p = [low, high].map((z) => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]), [a, b] = p, quad = (q, r, s, t) => [[q, r, s], [q, s, t]];
    return [quad(...b), quad(...a.toReversed()), ...[0, 1, 2, 3].map((k) => quad(a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k]))].flat();
  };
  const found = (...boxes) => solidsOnStairs(stairs, { faces: boxes.flat(), solids: [] });
  // The tread at x = 6 lies at about 2.4.
  const [wall] = found(box(5.5, 6.5, -2, 2, -1, 9));
  assert.deepEqual([wall.way, wall.over_m], ["w1", 2]);
  assert.ok(wall.area_m2 > 1 && wall.area_m2 < 2, `${wall.area_m2}`);
  const [slab] = found(box(5, 7, -2, 2, 4, 4.3));
  assert.ok(slab.over_m > 0.3 && slab.over_m < 1.1, `${slab.over_m}`);
  assert.deepEqual(found(box(5, 7, 1, 3, -1, 9), box(5, 7, -2, 2, 7, 7.3), box(5, 7, -2, 2, -2, 1)), []);
  assert.deepEqual(found(stairs[0].solid.groups.flatMap((g) => g.triangles.map((t) => t.map((v) => { const [x, y, z] = stairs[0].solid.positions[v]; return [x, -z, y]; })))), [], "its own treads");
  // A convex shape: the same, by its outline and its height.
  const convex = (y0, y1, base_m, top_m) => solidsOnStairs(stairs, { faces: [], solids: [{ rings: [[[5, y0], [7, y0], [7, y1], [5, y1]]], base_m, top_m }] }).length;
  assert.deepEqual([convex(-2, 2, 0, 9), convex(-2, 2, 7, 9), convex(-2, 2, 0, 1), convex(1, 3, 0, 9)], [1, 0, 0, 0]);
});

test("a wall that runs up into a deck still blocks the flight; a flight that meets it at a corner does not", () => {
  const { stairs } = plan(hill);
  const box = (x0, x1, y0, y1, low, high) => {
    const p = [low, high].map((z) => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]), [a, b] = p, quad = (q, r, s, t) => [[q, r, s], [q, s, t]];
    return [quad(...b), quad(...a.toReversed()), ...[0, 1, 2, 3].map((k) => quad(a[k], a[(k + 1) % 4], b[(k + 1) % 4], b[k]))].flat();
  };
  const [found] = solidsOnStairs(stairs, { faces: [...box(5.5, 6.5, -2, 2, -1, 7.8), ...box(3, 9, -3, 3, 7.4, 8)], solids: [] });
  assert.equal(found?.over_m, 2);
  const slope = (x, y) => 0.24 * (x + y);
  const { stairs: two } = planStairs({ flights: [[[0, 0], [6, 0]], [[6, 0], [6, 6]]].map((line, k) => ({ feature: { ...flight(line).feature, source_key: `w${k + 1}` }, width_m: 2.5 })), height: slope, inPlace: () => true, obstacles: [] });
  assert.equal(two.length, 2);
  const own = two.flatMap(({ solid, walls }) => [solid, ...walls]).flatMap(({ positions, groups }) => groups.flatMap((g) => g.triangles.map((t) => t.map((v) => [positions[v][0], -positions[v][2], positions[v][1]]))));
  assert.deepEqual(solidsOnStairs(two, { faces: own, solids: [] }), []);
});
