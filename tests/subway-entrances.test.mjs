import test from "node:test";
import assert from "node:assert/strict";
import { buildQuarters, groundUnder, LEVELS } from "../pipeline/lib/slice.mjs";
import { planEntrances, blendEntrances } from "../pipeline/steps/plan-entrances.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";

const node = { source_key: "n1", point: [0, 0], tags: { railway: "subway_entrance", level: "0" } };
const way = {
  source_key: "w2",
  line: [
    [0, 0],
    [6, 8],
  ],
  tags: { highway: "steps", incline: "down", conveying: "reversible", level: "-1;0" },
};
const plan = (features, options = {}) =>
  planEntrances({ features, inPlace: () => true, height: () => 4, roads: [], buildings: [], openings: [], ...options });

test("a flat survey still needs a closed well at a mapped escalator", () => {
  const [well] = plan([node, way]);
  assert.equal(well.opening.id, "opening:subway:w2");
  assert.ok(well.solids.length > 10);
  for (const s of well.solids)
    assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups.flatMap((g) => g.triangles) }), []);
  assert.equal(well.report.inferred_depth, true);
  const [measured] = plan([node, way], { height: (x, y) => 4 - y / 2 });
  assert.equal(measured.report.depth_m, well.report.depth_m);
  assert.equal(measured.report.inferred_depth, true);
});

test("do not cut for unrelated, conflicting or ambiguous features", () => {
  for (const features of [
    [way],
    [node],
    [node, node, way],
    [node, way, way],
    [node, { ...way, tags: { ...way.tags, tunnel: "yes" } }],
    [node, { ...way, tags: { ...way.tags, highway: "service" } }],
    [{ ...node, point: [0, 0.1] }, way],
  ])
    assert.deepEqual(plan(features), []);
  const shape = [
    [
      [
        [2, 2],
        [4, 2],
        [4, 5],
        [2, 5],
      ],
    ],
  ];
  assert.deepEqual(plan([node, way], { roads: [{ road_class: "vehicle", parts: [shape] }] }), []);
  assert.deepEqual(plan([node, way], { buildings: [{ drawn: shape }] }), []);
});

test("a mapped return keeps its parapet and the lower end clear of the opening", () => {
  const wall = {
    source_key: "w3",
    tags: { barrier: "retaining_wall" },
    line: [
      [0, -1.7],
      [10, -1.7],
      [10, 0],
      [10, 1.7],
      [0, 1.7],
    ],
  };
  const straight = {
    ...way,
    line: [
      [0, 0],
      [10, 0],
    ],
  };
  const [well] = plan([node, straight, wall]);
  assert.equal(well.report.retaining_wall, "w3");
  assert.ok(well.opening.polygon[0].every(([x]) => x < 10));
  assert.deepEqual(plan([node, straight], { openings: [well.opening] }), []);
  assert.deepEqual(plan([node, straight], { inPlace: ([x]) => x < 9 }), []);
  assert.throws(() => plan([node, straight], { height: () => null }), /w2: missing entrance elevations/);
});

test("sidewalk meets the landing, tapers to the outer edge and leaves nearby ground alone", () => {
  const straight = { ...way, line: [[0, 0], [10, 0]] };
  const wells = plan([node, straight]);
  const vertices = [[0, 0], [5000, 1020], [-300, 0], [-600, 0], [5000, 1300], [5000, 1600]]
    .map(point => ({ point, height: 3 }));
  blendEntrances({ vertices, triangles: [] }, wells);
  assert.deepEqual(vertices.map(v => v.height), [4, 4, 3.5, 3, 3, 3]);
  assert.deepEqual(wells[0].pavement.polygon, wells[0].footprint);
});

test("a wider mapped footway keeps its grade beyond the apron", () => {
  const height = x => 6 - 0.1 * x;
  const wells = plan([{ ...node, point: [10, 16] }, { ...way, line: [[10, 16], [20, 16]] }], { height });
  const [well] = wells;
  const path = [[[[6, 12], [26, 12], [26, 20], [6, 20]]]];
  buildQuarters({
    quarters: [{ name: "q", keepOff: [2,2,2,2], rect: [0, 0, 32000, 32000] }],
    clip: [[[[-5, -5], [37, -5], [37, 37], [-5, 37]]]],
    gridM: 1, surface: { vertexElevation: height }, water: null,
    roads: [{ road_class: "pedestrian", parts: [path] }],
    areas: [], openings: [well.opening, well.pavement], levels: LEVELS,
    onQuarter: (_, meshes) => {
      for (const mesh of meshes) {
        blendEntrances(mesh, wells);
        assert.ok(Math.abs(groundUnder(mesh, [18, 18]).height - height(18)) < 0.001);
        assert.ok(Math.abs(groundUnder(mesh, [18, 17.02]).height - height(10)) < 0.001);
        assert.equal(groundUnder(mesh, [18, 17.15]).key, "road:pedestrian");
      }
    },
  });
});
