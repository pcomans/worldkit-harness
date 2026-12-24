// What a drawn building box rests on (pipeline/lib/rests-on.mjs, PHP-317):
// the ground, the top of another box, or a box beside it reaching over its
// whole height; a box resting on nothing fails the build. On made-up boxes
// over made-up ground.

import assert from "node:assert/strict";
import test from "node:test";

import { boxesOnNothing } from "../pipeline/lib/rests-on.mjs";

const square = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const at = (key, footprint, base, height, extra = {}) => ({ key, footprint, base_elevation_m: base, height_m: height, ...extra });
// Ground 10 m high, rising 1 m a metre east of x 50.
const lowestGround = (footprint) => Math.min(...footprint[0][0].map(([x]) => 10 + Math.max(0, x - 50)));

test("a box rests on the ground where its base is at or under the lowest ground under it (within the level's vertical tolerance)", () => {
  const tolerance = 0.03;
  assert.deepEqual(boxesOnNothing([at("a", square(0, 0, 10, 10), 9.97, 5)], { lowestGround, tolerance }), []);
  // Its base level with the ground plus the tolerance: the drawn ground may lie that far over the survey.
  assert.deepEqual(boxesOnNothing([at("a", square(0, 0, 10, 10), 10.03, 5)], { lowestGround, tolerance }), []);
  // 1 mm more: on nothing.
  assert.deepEqual(boxesOnNothing([at("a", square(0, 0, 10, 10), 10.031, 5)], { lowestGround, tolerance }).map((b) => b.key), ["a"]);
  // On the slope: the lowest ground under it (12 m, at its west side) decides.
  assert.deepEqual(boxesOnNothing([at("b", square(52, 0, 60, 10), 11.97, 5)], { lowestGround, tolerance }), []);
  assert.deepEqual(boxesOnNothing([at("b", square(52, 0, 60, 10), 12.031, 5)], { lowestGround, tolerance }).map((b) => b.key), ["b"]);
});

test("a slab rests on posts whose top is its base to the millimetre and whose plans it covers; a slab with nothing under it, or a millimetre over its posts, rests on nothing", () => {
  const options = { lowestGround, tolerance: 0.03 };
  const slab = at("roof", square(0, 0, 16, 10), 14.67, 0.3);
  const posts = [at("roof", square(3.8, 4.8, 4.2, 5.2), 9.97, 4.7), at("roof", square(11.8, 4.8, 12.2, 5.2), 9.97, 4.7)];
  assert.deepEqual(boxesOnNothing([slab], options).map((b) => b.key), ["roof"]);
  assert.deepEqual(boxesOnNothing([slab, ...posts], options), []);
  assert.deepEqual(boxesOnNothing([{ ...slab, base_elevation_m: 14.671 }, ...posts], options).map((b) => b.base_elevation_m), [14.671]);
  // A box on another building's box (a band of its own on a neighbour's roof) rests on it.
  assert.deepEqual(boxesOnNothing([at("low", square(0, 0, 10, 10), 9.97, 8), at("high", square(5, 5, 15, 15), 17.97, 4)], options), []);
  // Touching another's top only along an edge holds nothing.
  assert.deepEqual(boxesOnNothing([at("low", square(0, 0, 10, 10), 9.97, 8), at("beside", square(10, 0, 20, 10), 17.97, 4)], options).map((b) => b.key), ["beside"]);
  // The tiles' heights: a base in millimetres, a height in decimetres; a top read so.
  assert.deepEqual(boxesOnNothing([at("low", square(0, 0, 10, 10), 9.97, 8.04), at("high", square(0, 0, 10, 10), 17.97, 4)], options), []);
});

test("a box held at its side: wall to wall over a stretch with a box reaching from its base to its top or past both (a bridge between two buildings, a passage opening's slab); a lower neighbour, a corner or a gap holds nothing", () => {
  const options = { lowestGround, tolerance: 0.03 };
  // A passage opening's slab between its building's walls (the walls' top its top).
  assert.deepEqual(boxesOnNothing([at("w1", square(0, 0, 4, 10), 9.97, 10), at("w1", square(4, 0, 8, 10), 13.97, 6), at("w1", square(8, 0, 12, 10), 9.97, 10)], options), []);
  // A bridge 6-12 m over the street between two towers of other buildings, its ends on their walls.
  const towers = [at("a", square(0, 0, 10, 10), 9.97, 30), at("b", square(20, 0, 30, 10), 9.97, 30)];
  assert.deepEqual(boxesOnNothing([...towers, at("bridge", square(10, 2, 20, 8), 16, 6)], options), []);
  // Its outline mapped a few millimetres off a tower's wall (outlines on shared nodes, rounded): still held.
  assert.deepEqual(boxesOnNothing([towers[0], at("bridge", square(10.004, 2, 20, 8), 16, 6)], options), []);
  // Alone, beside a building lower than its top, beside one starting over its base, or a hand's width from a wall: on nothing.
  const bridge = at("bridge", square(10, 2, 20, 8), 16, 6);
  assert.deepEqual(boxesOnNothing([bridge], options).map((b) => b.key), ["bridge"]);
  assert.deepEqual(boxesOnNothing([at("low", square(0, 0, 10, 10), 9.97, 10), bridge], options).map((b) => b.key), ["bridge"]);
  assert.deepEqual(boxesOnNothing([at("hung", square(0, 0, 10, 10), 17, 20), bridge], options).map((b) => b.key), ["hung", "bridge"]);
  assert.deepEqual(boxesOnNothing([towers[0], at("bridge", square(10.1, 2, 20, 8), 16, 6)], options).map((b) => b.key), ["bridge"]);
  // Touching a tower at a corner only: on nothing.
  assert.deepEqual(boxesOnNothing([towers[0], at("bridge", square(10, 10, 20, 16), 16, 6)], options).map((b) => b.key), ["bridge"]);
  const [lone] = boxesOnNothing([at("w2", square(30, 30, 40, 40), 13, 6)], options);
  assert.deepEqual([lone.key, lone.base_elevation_m, lone.ground_m], ["w2", 13, 10]);
});

test("support reaches the ground: two floating boxes do not hold each other up, side by side or one on the other; a box on a held box is held", () => {
  const options = { lowestGround, tolerance: 0.03 };
  // Two slabs of one height side by side over a road, nothing under them (an opening's two pieces with no walls).
  assert.deepEqual(boxesOnNothing([at("w3", square(0, 0, 4, 5), 15, 0.5), at("w3", square(0, 5, 4, 10), 15, 0.5)], options).map((b) => b.footprint[0][0][0]), [[0, 0], [0, 5]]);
  // A floating box with another standing on it: both on nothing.
  assert.deepEqual(boxesOnNothing([at("low", square(0, 0, 10, 10), 15, 3), at("up", square(0, 0, 10, 10), 18, 3)], options).map((b) => b.key), ["low", "up"]);
  // A chain to the ground: a slab on posts, a lantern on the slab, a canopy beside the lantern over its height: all held.
  const chain = [at("p", square(0, 0, 1, 1), 9.97, 5), at("slab", square(0, 0, 10, 10), 14.97, 0.3), at("lantern", square(4, 4, 6, 6), 15.27, 2), at("wing", square(6, 4, 9, 6), 15.27, 2)];
  assert.deepEqual(boxesOnNothing(chain, options), []);
  // The same with the posts gone: every box of it on nothing.
  assert.deepEqual(boxesOnNothing(chain.slice(1), options).map((b) => b.key), ["slab", "lantern", "wing"]);
});

test("a box against the drawn wall of a building with a file is held (it has no box); a gap, a corner, or a wall above or below holds nothing", () => {
  const options = { lowestGround, tolerance: 0.03 };
  const bridge = at("bridge", square(10, 2, 20, 8), 16, 6);
  // A wall drawn at x, from y0 to y1 and from low to high (world: x, height, -y).
  const wall = (x, y0, y1, low, high) => ({ positions: [[x, low, -y0], [x, low, -y1], [x, high, -y1], [x, high, -y0]], groups: [{ triangles: [[0, 1, 2], [0, 2, 3]] }] });
  const on = (...solids) => boxesOnNothing([bridge], { ...options, solids }).map((b) => b.key);
  assert.deepEqual(on(wall(10, 0, 10, 0, 30)), []);
  // A floor's edge against it is enough, a centimetre off, where its building reaches over the box's height.
  const floors = { positions: [...wall(9.99, 0, 10, 18, 18.5).positions, [5, 0, -5], [5, 30, -5], [5, 30, -6]], groups: [{ triangles: [[0, 1, 2], [0, 2, 3], [4, 5, 6]] }] };
  assert.deepEqual(on(floors), []);
  assert.deepEqual(on(wall(10, 0, 10, 0, 16.001)), ["bridge"]);
  assert.deepEqual(on(wall(10, 0, 10, 0, 21.9)), ["bridge"]);
  assert.deepEqual(on(wall(9.95, 0, 10, 0, 30)), ["bridge"]);
  assert.deepEqual(on(wall(10, 7.7, 10, 0, 30)), ["bridge"]);
  assert.deepEqual(on(wall(10, 0, 10, 0, 15.9)), ["bridge"]);
  assert.deepEqual(on(wall(10, 0, 10, 22.1, 30)), ["bridge"]);
  assert.deepEqual(on(wall(9, 0, 10, 0, 30), wall(10, 8, 12, 0, 30)), ["bridge"]);
  // A face across the wall touches it on a line, not along it.
  assert.deepEqual(on({ positions: [[5, 0, -5], [15, 0, -5], [15, 30, -5], [5, 30, -5]], groups: [{ triangles: [[0, 1, 2], [0, 2, 3]] }] }), ["bridge"]);
});
