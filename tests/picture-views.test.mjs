// The picture check's views from a build's lists (tools/lib/picture-views.mjs):
// made-up todo.json and world.json.

import assert from "node:assert/strict";
import test from "node:test";

import { controlView, pictureViews, readOwnerViews } from "../tools/lib/picture-views.mjs";
import { toLatLon } from "../tools/lib/view-camera.mjs";

const world = { coordinate_system: { origin_lat: 10, origin_lon: 20 } };
const deck = (key, ends, status = "guess") => ({ key, status, at: [0, 0], lists: { ends: ends.map(([x, z, s, what, h = 5]) => ({ at: [x, z], s, what, height_m: h, joins: [] })) } });
const todo = (more = {}) => ({
  structures: [{ id: "ridge", parts: [{ id: "bore", kind: "tube", levels: [{ key: "w1", roadway: "upper" }] }] }],
  decks: { decks: [
    deck("w1", [[0, 0, 0, "joint"], [0, -100, 100, "joint"]]),
    deck("w2", [[200, 0, 0, "end"], [300, 0, 100, "end"]]),
    deck("w3", [[500, 0, 0, "end", 8], [500, 50, 50, "joint"]]),
    deck("w4", [[900, 0, 0, "end"], [950, 0, 50, "end"]], "not_drawn"),
  ] },
  drive_check: { bridges: [{ keys: ["w2"], routes: [{ length_m: 100 }] }, { keys: ["w3"], routes: [{ length_m: 400 }] }] },
  ...more,
});
const parse = (arg) => Object.fromEntries(arg.replace(/^--view=/u, "").split(",").map((kv) => kv.split("=")).map(([k, v]) => [k, Number(v)]));

test("owner views first, then the tube level's two ends, then bridge ends longest bridge first, in and out at eye height", () => {
  const owner = readOwnerViews("# a comment\nfoot --view=lat=1,lon=2,alt=3,heading=4,pitch=0,hfov=75\n\nabove --top=lat=1,lon=2,width=90\n", "views.txt");
  const { views, left_out } = pictureViews({ todo: todo(), world, owner });
  assert.deepEqual(views.map((v) => v.name), ["foot", "above",
    "tube-ridge-bore-upper-s0-in", "tube-ridge-bore-upper-s0-out", "tube-ridge-bore-upper-s100-in", "tube-ridge-bore-upper-s100-out",
    "bridge-w3-s0-in", "bridge-w3-s0-out", "bridge-w2-s0-in", "bridge-w2-s0-out", "bridge-w2-s100-in", "bridge-w2-s100-out"]);
  assert.deepEqual(left_out, []);
  // The tube's s0 end at world (0, 0) looks north (z -100) in, south out; 1.7 m over the end's height.
  const s0in = parse(views[2].arg);
  const at = toLatLon([10, 20], 0, 0);
  assert.ok(Math.abs(s0in.lat - at.lat) < 1e-7 && Math.abs(s0in.lon - at.lon) < 1e-7, views[2].arg);
  assert.equal(s0in.alt, 6.7);
  assert.equal(s0in.heading, 0);
  assert.equal(parse(views[3].arg).heading, 180);
  // w3's end at (500, 0) looks toward its other end (500, 50): south (z grows south).
  assert.equal(parse(views[6].arg).heading, 180);
  assert.equal(parse(views[6].arg).alt, 9.7);
  // w2's s100 end at (300, 0) looks west in.
  assert.equal(parse(views[10].arg).heading, 270);
});

test("the cap leaves out the shortest bridges' ends, named", () => {
  const { views, left_out } = pictureViews({ todo: todo(), world, max: 7 });
  assert.equal(views.length, 6);
  assert.deepEqual(left_out, ["bridge-w2-s0", "bridge-w2-s100"]);
});

test("a wrong owner line, a tube level with no deck or no ends, and a world without its frame are refused", () => {
  assert.throws(() => readOwnerViews("foot lat=1\n", "views.txt"), /views\.txt:1: not/u);
  assert.throws(() => pictureViews({ todo: todo({ decks: { decks: [] } }), world }), /no deck w1/u);
  const noEnds = todo();
  delete noEnds.decks.decks[0].lists;
  assert.throws(() => pictureViews({ todo: noEnds, world }), /lists no ends/u);
  assert.throws(() => pictureViews({ todo: todo(), world: {} }), /no coordinate_system/u);
});

test("the control: 1.5 m under the car start, looking up; a world without one refused", () => {
  const c = controlView({ ...world, car_start: { position: [10, 7, -20] } });
  assert.equal(c.kind, "control");
  const at = toLatLon([10, 20], 10, -20);
  const v = parse(c.arg);
  assert.ok(Math.abs(v.lat - at.lat) < 1e-7 && Math.abs(v.lon - at.lon) < 1e-7, c.arg);
  assert.deepEqual([v.alt, v.pitch], [5.5, 89]);
  assert.throws(() => controlView(world), /no car_start/u);
});
