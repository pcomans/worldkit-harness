// Decks that end in mid-air (ends-in-air.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { endsInAir, noteEndsInAir } from "../pipeline/lib/ends-in-air.mjs";
import { failReason } from "../pipeline/lib/unsolved.mjs";

const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const deck = (over_ground_m = 6) => ({ key: "w1", reason: "bridge", lists: { ends_above: [{ at: [0, 7], height_m: 9, over_ground_m }] } });
const ends = (more = {}, plan = deck()) => endsInAir({ decks: [plan], stairs: [], buildings: [], onPiece: () => false, topAt: () => () => null, dry: () => true, onward: () => ["w8"], ...more });

test("a deck's end over the ground with nothing there is found, and fails its bridge until accepted", () => {
  assert.deepEqual(ends(), [{ way: "w1", at: [0, -7], over_m: 6, onward: ["w8"] }]);
  const items = [{ kind: "bridge_end", ways: ["w0", "w1"], size_m: 0 }, { kind: "bridge_end", ways: ["w2"], size_m: 0 }];
  noteEndsInAir(items, ends());
  assert.match(failReason(items[0], 1), /w1 ends in mid-air .* 6 m over the ground: w8 goes on there/u);
  assert.equal(failReason(items[1], 1), null);
});

test("an end at a building, a flight up to it, a piece, another deck at its height, over water, or low over the ground is none", () => {
  assert.deepEqual(ends({ buildings: [box(0.8, -9, 9, -5)] }), []);
  assert.equal(ends({ buildings: [box(3, -9, 9, -5)] }).length, 1);
  const flight = (to_deck, top = 9) => [{ report: { to_deck }, footprint: box(0, -8, 5, -6)[0], solid: { positions: [[0, 3, 7], [5, top, 7]] } }];
  assert.equal(ends({ stairs: flight(true, 6) }).length, 1, "one that passes under it");
  assert.deepEqual(ends({ stairs: flight(true) }), []);
  assert.equal(ends({ stairs: flight(false) }).length, 1, "a flight on the ground under it");
  assert.deepEqual(ends({ onPiece: () => true }), []);
  assert.deepEqual(ends({ topAt: () => () => 9.3 }), []);
  assert.equal(ends({ topAt: () => () => 5 }).length, 1);
  assert.deepEqual(ends({}, deck(1.2)), []);
  assert.deepEqual(ends({ onward: () => [] }), [], "the map ends there too");
  assert.deepEqual(ends({ dry: () => false }), [], "a gangway to a float");
});
