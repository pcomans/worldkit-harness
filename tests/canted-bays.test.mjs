import test from "node:test";
import assert from "node:assert/strict";
import { fitRecord } from "../pipeline/lib/look-facade.mjs";
import { generateMember, readMemberFile } from "../pipeline/lib/member-file.mjs";
import { readBuildingFile, fitCheck } from "../pipeline/lib/building-file.mjs";
import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";

const ev = "measured: synthetic survey";
const base = { elevation_m: 4, ev };
const key = { map_id: "w123456", snapshot: "2026-01-20" };
const config = {
  front: "e0",
  end: "e1",
  bays: 2,
  upper: 2,
  lower: 2,
  garage: "left",
  garage_style: "panel",
  finish: "brackets",
  entry: "right",
  portal: "gate",
  centre: "blind",
  lower_panes: 3,
  wall: "wood_siding.0",
  plinth: "brick.1",
  trim: "painted_smooth.1",
  left_m: 0.8,
  right_m: 0.15,
  ev: "seen: synthetic test facade",
};

function draw(outline, changes, version = 3) {
  const fit = { outline: { ...fitRecord(outline).outline, ev }, stands_on: "ground", members: [] };
  const member = readMemberFile(
    {
      format: "worldkit/member",
      version: 1,
      key,
      fit,
      written: { model: "fixture", date: "2026-01-21", description: "Two projecting stacks" },
      family: { name: "canted-bays", version },
      membership: { photos: ["p1"], matches: "Canted bays above the entry", differs: "Brick lower floor" },
      config: { ...config, ...changes },
    },
    "sample",
  );
  const { raw } = generateMember(member, { outline, base, height: { m: 12, ev } });
  const file = readBuildingFile(raw, "generated");
  const check = fitCheck(file, { ...key, outline, base, members: [], stands_on: "ground" });
  assert.ok(check.fits, check.failures.join("; "));
  const { triangles, massing } = buildingFileSolids(raw, file, check);
  assert.ok(triangles.near > triangles.far && triangles.far > 0);
  assert.deepEqual(massing.not_drawn, []);
  return Object.fromEntries(raw.volumes.map((v) => [v.id, v]));
}

test("a straight front grows two bays only above the garage", () => {
  const v = draw(
    [
      [0, 0],
      [8, 0],
      [8, 16],
      [0, 16],
    ],
    {},
  );
  assert.equal(v.plinth.plan.polygon.length, 4);
  assert.equal(v.flats.plan.polygon.length, 10);
  assert.equal(v.plinth.z[1], v.flats.z[0]);
  assert.ok(v.cornice && v.garage && v.entrance);
});

test("mapped bay angles determine the upper plan, leaving a flat base", () => {
  const outline = [
    [0, 0],
    [0.6, -0.9],
    [2.6, -0.9],
    [3.2, 0],
    [4.8, 0],
    [5.4, -1],
    [7.4, -1],
    [8, 0],
    [8, 16],
    [0, 16],
  ];
  const v = draw(outline, { end: "e7", finish: "escape" });
  assert.equal(v.plinth.plan.polygon.length, 4);
  assert.equal(v.flats.plan.polygon.length, outline.length);
  assert.ok(v.escape);
});

const straight = [[0, 0], [9, 0], [9, 15], [0, 15]];
const extent = (volume, i) => {
  const values = volume.vertices.map(p => p[i]);
  return [Math.min(...values), Math.max(...values)];
};

test("a continuation carries the pediment beyond the outer bay and leaves a blind middle", () => {
  const v = draw([[0, 0], [9, 0], [11, 0.1], [11, 14], [0, 14]], {
    finish: "diamonds", garage: "right", entry: "extension", portal: "pediment", lower_panes: 2,
  });
  assert.ok(extent(v.entrance, 0)[0] > 9);
  assert.ok(extent(v.garage, 0)[1] < 9);
  assert.equal(v["stair-lights"], undefined);
  assert.ok(v.diamonds);
  assert.throws(() => draw(straight, { entry: "extension"}), /continuation/);
});

test("a single offset stair light crosses the bay sill over a central gate", () => {
  const v = draw(straight, { upper: 1, entry: "centre", centre: "stair", garage: "right" });
  const [lo, hi] = extent(v["stair-lights"], 2);
  assert.ok(lo < v.flats.z[0] && hi > v.flats.z[0]);
  const [l, r] = extent(v.entrance, 0);
  assert.equal((l + r) / 2, 4.5);
});

test("paired arched stair gates sit between the three stacks", () => {
  const v = draw([[0, 0], [15, 0], [15, 12], [0, 12]], {
    bays: 3, entry: "paired", garage: "middle", portal: "arch", centre: "stair", finish: "plain",
  });
  const [l, r] = extent(v.entrance, 0);
  assert.ok(l > 3.5 && r < 11.5);
  assert.ok(v["stair-lights"]);
  assert.equal(v.plinth.plan.polygon.length, 12);
});

test("a high arched porch cuts into the base and shows a flight behind the gate", () => {
  const v = draw(straight, { portal: "arched-porch", finish: "escape", centre: "single" });
  assert.equal(v.plinth.plan.polygon.length, 8);
  assert.ok(extent(v.steps, 1)[1] > 1);
  assert.ok(extent(v.entrance, 2)[1] >= v.flats.z[0] - 0.1);
  assert.ok(v.escape);
});

test("unequal bays can stand over a broad garage with a narrow end gate", () => {
  const v = draw(straight, { lower: 1, finish: "stepped", garage: "wide-left", upper_roof_m: 12 });
  const [l, r] = extent(v.garage, 0);
  assert.ok(r - l > 5 && r < extent(v.entrance, 0)[0]);
  assert.ok(v["short-bay"]);
});

test("the earlier family version and impossible assignments fail by name", () => {
  assert.throws(() => draw(straight, {}, 2), /family.version.*version 3/);
  assert.throws(() => draw(straight, { entry: "paired"}), /paired/);
  assert.throws(() => draw(straight, { centre: "undocumented"}), /config.centre/);
});

test("a side entrance continues upward with its own sash stack", () => {
  const v = draw([[0, 0], [9, 0], [10.8, 0], [10.8, 15], [0, 15]], {
    entry: "extension", portal: "pediment", garage: "right", finish: "diamonds",
  });
  assert.ok(extent(v.lights, 0)[1] > 10);
});

test("the stair light on an inset wall is visible across the lower and upper levels", () => {
  const v = draw([[0, 0], [0.8, -1], [2.5, -1], [3.4, 0.06], [5.6, 0.05],
    [6.5, -1], [8.2, -1], [9, 0], [9, 15], [0, 15]], {
    end: "e7", entry: "centre", portal: "gate", centre: "stair", garage: "right",
  });
  const bottomLights = v["stair-lights"].vertices.filter(p => p[2] < v.flats.z[0]);
  const [[a, b], [x, y]] = v.plinth.plan.polygon;
  const length = Math.hypot(x - a, y - b);
  assert.ok(bottomLights.length > 0);
  assert.ok(bottomLights.every(([u, v]) => ((x - a) * (v - b) - (y - b) * (u - a)) / length < 0.03));
});

test("the paired masonry arches frame the stair and a glazed light, with roof escape above", () => {
  const v = draw(straight, { portal: "arched-porch", finish: "escape", centre: "single" });
  assert.ok(v["arched-window"]);
  assert.ok(extent(v.escape, 2)[1] > v.flats.z[1]);
});

test("a shutter has horizontal slats without upper glazing or contrasting door panels", () => {
  const v = draw(straight, { garage_style: "shutter" });
  assert.equal(v.garage.parts.some(p => p.swatch === "glass.0"), false);
  const levels = new Set(v.garage.vertices.map(p => p[2]));
  assert.ok(levels.size > 22);
});

test("a single gate and its garage cannot occupy the same bay", () => {
  assert.throws(() => draw(straight, { garage: "right", entry: "right" }), /garage overlaps/);
});

test("invalid tall porch and garage layouts name the conflicting field", () => {
  assert.throws(() => draw(straight, { garage: "none" }), /garage_style/);
  assert.throws(() => draw(straight, { portal: "porch", entry: "centre" }), /config.portal/);
  assert.throws(() => draw(straight, { portal: "arch", lower: 1 }), /two-storey base/);
});

test("a stepped front uses the measured upper roof instead of the single map box", () => {
  const v = draw(straight, { lower: 1, finish: "stepped", garage: "wide-left", upper_roof_m: 10.35 });
  assert.equal(v.flats.z[1], 10.35);
  assert.throws(() => draw(straight, { lower: 1, finish: "stepped", garage: "wide-left" }), /upper_roof_m/);
  assert.throws(() => draw(straight, { lower: 1, finish: "stepped", garage: "wide-left", upper_roof_m: 6 }), /insufficient room/);
});

function pointsFor(mesh, swatch) {
  const part = mesh.parts.find(p => p.swatch === swatch);
  assert.ok(part, mesh.id + " missing " + swatch);
  return part.ranges.flatMap(([a, n]) => mesh.triangles.slice(a, a + n).flat().map(i => mesh.vertices[i]));
}

test("the pale sash and transom stand out from dark pediment and diamond trim", () => {
  const v = draw([[0, 0], [9, 0], [11, 0.1], [11, 14], [0, 14]], {
    finish: "diamonds", garage: "right", entry: "extension", portal: "pediment", lower_panes: 2,
    trim: "painted_smooth.8",
  });
  assert.ok(v.diamonds);
  assert.ok(pointsFor(v.lights, "frame.1").some(([, y]) => y < -0.84));
  assert.ok(pointsFor(v.entrance, "frame.1").some(([, , z]) => z > 2.3));
});

test("tall front lights leave room for the return trim and separate paired lower sashes", () => {
  const v = draw(straight, { finish: "diamonds", lower_panes: 2 });
  const glass = pointsFor(v.lights, "glass.0");
  const front = glass.filter(([x, y]) => x < 4.1 && y < -0.78).map(([x]) => x);
  assert.ok(front.length);
  assert.ok(Math.max(...front) - Math.min(...front) < 1.55);
  const low = glass.filter(([x, , z]) => x < 4.1 && z < v.flats.z[0]);
  assert.equal(new Set(low.map(([x]) => x)).size, 4);
});

test("a tall central grille has a narrow panel leaf beside it under the decorated bays", () => {
  const v = draw(straight, {
    finish: "panels", garage: "right", upper: 1, entry: "centre", centre: "stair", lower_panes: 2,
  });
  assert.ok(v["side-door"]);
  const [left, right] = extent(v["side-door"], 0);
  assert.ok(left > 4.5 && right < extent(v.garage, 0)[0]);
  assert.ok(v["panel-relief"]);
  assert.ok(extent(v["panel-relief"], 1)[0] < -0.84);
});

test("an open stair has a pale inner edge to the central arch", () => {
  const v = draw(straight, {
    garage: "both", entry: "centre", portal: "stair", finish: "escape", centre: "single",
    trim: "painted_smooth.6", plinth: "painted_smooth.5",
  });
  assert.ok(pointsFor(v.entrance, "frame.1").some(([, , z]) => z > 4));
});

test("a dark roller shutter has a light casing and distinct slat faces", () => {
  const v = draw(straight, { garage_style: "shutter", trim: "painted_smooth.8" });
  assert.equal(v.garage.swatch, "frame.1");
  assert.ok(pointsFor(v.garage, "painted_smooth.6").length > 20);
});

test("the panel garage matches the narrow leaf beside the tall grille", () => {
  const v = draw(straight, { entry: "centre", garage: "right", finish: "panels", wall: "wood_siding.2" });
  assert.ok(pointsFor(v.garage, "wood_siding.2").length > 20);
  assert.equal(v["side-door"].swatch, "wood_siding.2");
});
