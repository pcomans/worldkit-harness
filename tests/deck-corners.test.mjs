// A deck's slab at a sharp corner of its line (docs/DECKS.md, The slab): made-up decks 4 m wide.
import assert from "node:assert/strict";
import test from "node:test";

import { deckMesh, sharpCorners, slabRows, stationsOf } from "../pipeline/lib/decks.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const deck = (line, width_m = 4) => {
  const stations = stationsOf(line, sharpCorners(line)).map((x) => ({ ...x, z: 10 }));
  return { width_m, stations, parts: [stations.map((_, k) => k)], lists: {} };
};
// The slab's top as drawn: whether a triangle of it covers p.
const covers = (plan) => {
  const mesh = deckMesh(plan), at = (k) => [mesh.positions[k][0], -mesh.positions[k][2]];
  return (p) => mesh.groups[0].triangles.some((t) => {
    const [a, b, c] = t.map(at), turn = (u, v) => (v[0] - u[0]) * (p[1] - u[1]) - (v[1] - u[1]) * (p[0] - u[0]);
    const turns = [turn(a, b), turn(b, c), turn(c, a)];
    return turns.every((v) => v >= -0.01) || turns.every((v) => v <= 0.01);
  });
};

test("a slab follows its line round a sharp corner and on", () => {
  for (const [name, line] of [["left", [[0, 0], [30, 0], [30, 40]]], ["right", [[0, 0], [30, 0], [30, -40]]], ["sharper than square", [[0, 0], [30, 0], [15, 40]]], ["two", [[0, 0], [30, 0], [30, 30], [60, 30]]]]) {
    const plan = deck(line), on = covers(plan);
    const missed = plan.stations.filter((x) => !on(x.p)).map((x) => x.p.map(Math.round).join());
    assert.deepEqual(missed, [], `${name}: its own line off the slab`);
    const rows = slabRows(plan, plan.parts[0]);
    const gaps = rows.slice(1).map((row, k) => plan.stations[row.m].s - plan.stations[rows[k].m].s);
    assert.ok(Math.max(...gaps) <= 8, `${name}: ${Math.max(...gaps)} m with no row`);
    const mesh = deckMesh(plan);
    assert.deepEqual(closedSolidFaults({ positions: mesh.positions, triangles: mesh.groups.flatMap((g) => g.triangles) }), [], name);
  }
});

// A line from (0, 0) of legs [turn in degrees, length].
const path = (legs) => legs.reduce(({ at, line }, [turn, length]) => {
  const to = at + (turn * Math.PI) / 180, [x, y] = line.at(-1);
  return { at: to, line: [...line, [x + length * Math.cos(to), y + length * Math.sin(to)]] };
}, { at: 0, line: [[0, 0]] }).line;

test("a corner between two stations is mitred as one on a station is", () => {
  for (const line of [[[0, 0], [31, 0], [31, 31]], path([[0, 15.35], [97.04, 30]]), path([[0, 21.3], [-75, 18]]), path([[0, 36.39], [99.97, 30]]), path([[0, 16.28], [82.9, 30]])]) {
    const plan = deck(line, 8), mesh = deckMesh(plan);
    assert.deepEqual(closedSolidFaults({ positions: mesh.positions, triangles: mesh.groups.flatMap((g) => g.triangles) }), []);
    assert.ok(plan.stations.every((x) => covers(plan)(x.p)));
  }
  assert.deepEqual(sharpCorners([[0, 0], [10, 0], [20, 4], [20, 30]]).map(Math.round), [21]);
});

test("a turn too tight for its width keeps the rows on both sides of it", () => {
  for (const [line, width] of [[path([[0, 13.36], [152.83, 30]]), 12], [path([[0, 31], [90, 5], [90, 31]]), 15], [path([[0, 31], [180, 31]]), 4]]) {
    const plan = deck(line, width);
    assert.ok(slabRows(plan, plan.parts[0]).length >= 6, `${line.length} points, ${width} m wide`);
    assert.ok(plan.stations.filter((x) => !covers(plan)(x.p)).length <= 5);
  }
});
