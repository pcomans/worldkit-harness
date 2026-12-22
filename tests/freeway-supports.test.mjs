import test from "node:test";
import assert from "node:assert/strict";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { slabRows } from "../pipeline/lib/decks.mjs";
import { generateSupports, freeway } from "../pipeline/lib/freeway-supports.mjs";

function deck(key = "w1", height = () => 10) {
  const stations = Array.from({ length: 41 }, (_, i) => ({ p: [i * 2, 0], z: height(i * 2) }));
  return { key, width_m: 10, stations, parts: [stations.map((_, i) => i)] };
}
const run = (plan, options = {}) =>
  generateSupports({ plans: [plan], eligible: new Set([plan.key]), ground: () => 0, ...options });
const pier = { source_key: "n3", point: [40, 0], tags: { "bridge:support": "pier" } };
const of = (result, kind) => result.solids.filter((s) => s.kind === kind);

test("sloped approach gets attached girders but no invented ground supports without changing the slab", () => {
  const plan = deck("w1", (x) => 1 + x * 0.12);
  const before = structuredClone(plan);
  const result = run(plan);
  assert.deepEqual(plan, before);
  assert.ok(result.solids.length);
  assert.ok(result.solids.every((s) => s.kind === "girder"));
  for (const solid of result.solids) {
    assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups[0].triangles }), []);
    assert.ok(solid.positions.every(([x, y]) => y < 1 + x * 0.12));
  }
});

test("only mapped piers produce columns and beams even with inventory and survey candidates", () => {
  const inventory = [{ key: "w1", records: [{ id: "a", structure_length_m: 80, main_spans: 4, approach_spans: 0 }] }];
  const features = [
    { source_key: "n1", tags: { "bridge:support": "pier" }, point: [19, 1] },
    { source_key: "n2", tags: { "bridge:support": "pier", disused: "yes" }, point: [50, 0] },
  ];
  const { reports } = run(deck(), {
    inventory,
    columns: new Map([["w1", { points: [[43, 0]] }]]),
    features,
  });

  assert.deepEqual(
    reports[0].sites.map((s) => s.source),
    ["n1"],
  );
  assert.deepEqual(reports[0].sites[0].at, [19, 1]);
});

test("no columns through roads or buildings, no beams or girders in protected clearance", () => {
  const obstacles = [{ shape: rectangle(14, -8, 28, 8), clearance: 5 }, { shape: rectangle(36, -8, 64, 8) }];
  const result = run(
    deck("w1", () => 6.3),
    { obstacles },
  );
  assert.ok(result.solids.length);
  for (const solid of result.solids) {
    const xs = solid.positions.map((p) => p[0]);
    for (const [a, b] of [
      [14, 28],
      [36, 64],
    ])
      assert.ok(Math.max(...xs) <= a || Math.min(...xs) >= b);
  }
});

test("a stacked carriageway cannot receive columns through the lower deck", () => {
  const upper = deck();
  const result = run(upper, { plans: [upper, deck("w2", () => 5)] });
  assert.equal(result.solids.length, 0);
  assert.equal(run(upper, { eligible: new Set() }).solids.length, 0);
});

test("map splits and clipped edges never receive a wall", () => {
  const plan = deck("w1", (x) => 1 + Math.min(x, 80 - x) * 0.12);
  plan.lists = { ends: [{ what: "joint" }, { what: "place_edge" }] };
  assert.equal(of(run(plan), "abutment").length, 0);
});

test("off-centre street under the cap keeps its clearance, including a raised middle", () => {
  const result = run(
    deck("w1", () => 8),
    {
      features: [pier],
      ground: ([x, y]) => (Math.abs(y - 2) < 0.55 ? 1 : 0),
      obstacles: [{ shape: rectangle(-1, 1, 81, 3), clearance: 5 }],
    },
  );
  assert.equal(of(result, "beam").length, 0);
});

test("expressways can be mapped by function, and signature structures stay clear", () => {
  for (const highway of ["motorway", "motorway_link", "trunk", "trunk_link"]) assert.ok(freeway({ highway }));
  assert.ok(freeway({ highway: "primary", expressway: "yes" }));
  for (const tags of [
    { highway: "footway" },
    { highway: "residential" },
    { highway: "motorway", tunnel: "yes" },
    { highway: "trunk", "bridge:structure": "suspension" },
    { highway: "motorway", bridge: "movable" },
  ])
    assert.ok(!freeway(tags));
});

test("continuous ribs on a curve have no internal caps or seams", () => {
  const plan = deck();
  for (const station of plan.stations) station.p[1] = station.p[0] ** 2 / 300;
  const girders = of(run(plan), "girder");
  assert.equal(girders.length, 2);
  for (const girder of girders)
    assert.deepEqual(closedSolidFaults({ positions: girder.positions, triangles: girder.groups[0].triangles }), []);
});

test("map-only placement is invariant to local origin, bearing and terrain datum", () => {
  const reference = run(deck(), { features: [pier] }).reports[0].sites;
  assert.ok(reference.length);
  for (const angle of [0.73, 1.57, 3.14, 4.2]) {
    const plan = deck();
    const transform = ([x, y]) => [
      -12495 + x * Math.cos(angle) - y * Math.sin(angle),
      23456 + x * Math.sin(angle) + y * Math.cos(angle),
    ];
    for (const st of plan.stations) {
      st.p = transform(st.p);
      st.z -= 55;
    }
    const result = run(plan, { ground: () => -55, features: [{ ...pier, point: transform(pier.point) }] });
    assert.ok(result.reports[0].sites.every((site) => site.base_m < -55 && site.top_m < 0));
    assert.deepEqual(
      result.reports[0].sites.map((s) => s.s_m),
      reference.map((s) => s.s_m),
    );
    for (const solid of result.solids)
      assert.deepEqual(closedSolidFaults({ positions: solid.positions, triangles: solid.groups[0].triangles }), []);
  }
});

test("blocked mapped candidates are reported and cannot push a shaft into a road", () => {
  const shape = rectangle(17, -5, 22, 5);
  const features = [{ source_key: "w8", tags: { "bridge:support": "pier" }, area: rectangle(18, -1, 20, 1) }];
  const result = run(deck(), { features, obstacles: [{ shape, clearance: 5 }] });
  assert.deepEqual(result.reports[0].sites, []);
  assert.deepEqual(
    result.reports[0].rejected.map((s) => s.source),
    ["w8"],
  );
});

test("an open mapped pier line and a footprint use their own centres", () => {
  const features = [
    {
      source_key: "w4",
      line: [
        [20, -2],
        [20, 2],
      ],
      tags: pier.tags,
    },
    { source_key: "w5", area: rectangle(59, -1, 61, 1), tags: pier.tags },
  ];
  const result = run(deck(), { features });
  assert.deepEqual(
    result.reports[0].sites.map((s) => s.at),
    [
      [20, 0],
      [60, 0],
    ],
  );
  assert.equal(of(result, "beam").length, 2);
  assert.equal(of(result, "column").length, 2);
});

test("two mapped columns at one station share a cap, duplicate points add nothing", () => {
  const features = [-2, 2, 2].map((y, i) => ({ ...pier, source_key: "n" + i, point: [40, y] }));
  const result = run(deck(), { features });
  assert.equal(of(result, "column").length, 2);
  assert.equal(of(result, "beam").length, 1);
  assert.deepEqual(
    result.reports[0].sites.map((s) => s.at),
    [
      [40, -2],
      [40, 2],
    ],
  );
});

test("mapped columns respect the shifted authored width only within the borne range", () => {
  const upper = deck("w1", () => 15), lower = deck("w2", () => 5);
  for (const station of lower.stations) station.p[1] = 8;
  const part = lower.parts[0], rowsAt = [10, 30];
  const roadway = { width_m: 14, u_m: -2, thickness_m: 1 };
  const rows = slabRows({ ...lower, width_m: roadway.width_m }, part, { u_m: roadway.u_m, rowsAt });
  const owners = new Map([[lower.key, [{ part, from: 10, to: 30, rowsAt, rows, stretch: { roadway } }]]]);
  const features = [pier, { ...pier, point: [10, 0], source_key: "n4" }];
  const sites = run(upper, { plans: [upper, lower], owners, features }).reports[0].sites;
  assert.deepEqual(sites.map(s => s.source), ["n4"]);
});
