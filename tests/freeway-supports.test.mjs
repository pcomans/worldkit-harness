import test from "node:test";
import assert from "node:assert/strict";
import { pieceGround } from "../pipeline/lib/pieces.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { rectangle } from "../pipeline/lib/geometry.mjs";
import { freewayEdges } from "../pipeline/steps/road-edges.mjs";
import { deckMesh, slabRows, supportText } from "../pipeline/lib/decks.mjs";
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

function runEdges(plan, { plans = [plan], ground = () => 0, obstacles = [] } = {}) {
  const { reports } = run(plan, { plans, ground, obstacles });
  const decks = plans.map(p => ({ key: p.key, ...deckMesh(p) }));
  return { reports, solids: freewayEdges({ plans, reports, eligible: new Set([plan.key]), decks, ground, obstacles }) };
}

test("exposed edges follow crossfall without narrowing the road and leave a joining ramp open", () => {
  const plan = deck();
  for (const s of plan.stations) s.tilt = [0.2, -0.2];
  const ramp = deck("w2");
  for (const s of ramp.stations) s.p = [40 + s.p[0] * 0.6, s.p[0] * 0.8];
  const result = runEdges(plan, { plans: [plan, ramp] });
  const edges = of(result, "parapet");
  assert.equal(edges.length, 3);
  assert.equal(result.reports[0].parapets, 3);
  for (const edge of edges) {
    const left = edge.positions[0][2] < 0;
    const xs = edge.positions.map(p => p[0]);
    if (left) assert.ok(Math.max(...xs) <= 37.5 || Math.min(...xs) >= 50);
    else assert.deepEqual([Math.min(...xs), Math.max(...xs)], [0, 80]);
    assert.ok(edge.positions.every(p => Math.abs(p[2]) >= 5));
    assert.ok(Math.abs(Math.max(...edge.positions.map(p => p[1])) - (left ? 10.2 : 9.8) - 0.9) < 1e-6);
    assert.deepEqual(closedSolidFaults({ positions: edge.positions, triangles: edge.groups[0].triangles }), []);
  }
});

test("a lower crossing leaves both edges intact, a flush approach gets none", () => {
  const plan = deck();
  const crossing = deck("w2", () => 2);
  for (const s of crossing.stations) s.p = [40, s.p[0] - 40];
  assert.equal(of(runEdges(plan, { plans: [plan, crossing] }), "parapet").length, 2);
  assert.equal(of(runEdges(plan, { ground: () => 10 }), "parapet").length, 0);
});

test("continue across end joints but never overlap barriers in a narrow gap", () => {
  const a = deck(), b = deck("w2");
  for (const s of b.stations) s.p[0] += 80;
  const joined = runEdges(a, { plans: [a, b] });
  assert.equal(joined.solids.length, 2);
  assert.ok(joined.solids.every(s => s.positions.some(p => p[0] === 80)));
  const c = deck("w3");
  for (const s of c.stations) s.p[1] += 10.8;
  const plans = [a, c];
  const reports = plans.map(p => ({ key: p.key, part: 0 }));
  const solids = freewayEdges({ plans, reports, eligible: new Set(plans.map(p => p.key)),
    decks: plans.map(p => ({ key: p.key, ...deckMesh(p) })), ground: () => 0 });
  assert.equal(solids.length, 2);
  assert.ok(solids.every(s => s.positions.every(p => p[2] > 0 || p[2] < -15)));
});

test("a raised ramp keeps its concrete edge all the way down to a flush join", () => {
  const edges = runEdges(deck("w1", x => x / 10)).solids;
  assert.equal(edges.length, 2);
  assert.ok(edges.every(e => e.positions.some(([x,y]) => x === 0 && y === 0.9)));
});

test("mapped pillars survive while retired and proposed supports stay absent", () => {
  const features = ["abandoned", "disused", "demolished", "removed", "proposed", "construction"].map((flag, i) => ({
    ...pier,
    source_key: "n" + (i + 10),
    point: [6 + 5 * i, 0],
    tags: { ...pier.tags, [flag]: "yes" },
  }));
  features.push({ ...pier, tags: { "bridge:support": "pillar", diameter: "1.8", abandoned: "no" } });
  const result = run(deck(), { features });
  assert.deepEqual(
    result.reports[0].sites.map((s) => s.source),
    ["n3"],
  );
  const shaft = of(result, "column")[0];
  assert.equal(Math.max(...shaft.positions.map((p) => p[0])), 40.9);
  assert.ok(shaft.positions.length >= 16);
  assert.ok(of(result, "beam")[0].positions.length > 8);
});

test("preserve a closed, clockwise mapped shaft and check its full extent", () => {
  const ring = [
    [39, -2],
    [39, 1],
    [40, 2],
    [41, 1],
    [41, -2],
    [39, -2],
  ];
  const features = [{ source_key: "w7", area: [[ring]], tags: pier.tags }];
  const result = run(deck(), { features });
  const shaft = of(result, "column")[0];
  assert.deepEqual(new Set(shaft.positions.map(([x, , z]) => [x, -z].join())), new Set(ring.map((p) => p.join())));
  for (const s of result.solids)
    assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups[0].triangles }), []);
  const blocked = run(deck(), { features, obstacles: [{ shape: rectangle(39.9, 1.5, 40.1, 1.8), clearance: 4 }] });
  assert.equal(blocked.reports[0].rejected.length, 1);
  assert.equal(of(blocked, "column").length, 0);
});

test("a diagonal pier line keeps both ends and its tagged thickness", () => {
  const features = [
    {
      source_key: "w8",
      line: [
        [39, -2],
        [41, 2],
      ],
      tags: { ...pier.tags, width: "0.6" },
    },
  ];
  const shaft = of(run(deck(), { features }), "column")[0];
  for (const [x, , z] of shaft.positions) assert.ok(Math.abs(Math.abs(2 * (x - 40) + z) / Math.sqrt(5) - 0.3) < 1e-5);
});

test("oversized and multipart foundations are never replaced by guessed columns", () => {
  for (const area of [rectangle(36, -9, 44, 9), [...rectangle(39, -2, 41, -1), ...rectangle(39, 1, 41, 2)]]) {
    const result = run(deck(), { features: [{ source_key: "w7", area, tags: pier.tags }] });
    assert.equal(of(result, "column").length, 0);
    assert.equal(result.reports[0].rejected.length, 1);
  }
});

test("report which parts still have no mapped column, even when another part has one", () => {
  const supports = [run(deck(), { features: [pier] }).reports[0], { ...run(deck()).reports[0], part: 1 }];
  assert.match(supportText({ supports }), /no mapped column drawn on parts: 1$/);
  assert.doesNotMatch(supportText({ supports: supports.slice(0, 1) }), /no mapped column/);
});

test("a mapped footprint with an authored seat is reported only on the deck it meets", () => {
  const area = rectangle(37, -9, 43, 9);
  const features = [{ source_key: "w7", area, tags: pier.tags }];
  const lower = deck(), upper = deck("w2", () => 18);
  const piece = pieceGround({
    id: "portal",
    footprint: area[0][0].map(([x, y]) => [x, -y]).reverse(),
    solids: [{ prism: { ring: [[39,-7],[41,-7],[41,7],[39,7]], bottom: 0, top: 9.01 } }],
  });
  const options = { plans: [lower, upper], eligible: new Set(["w1", "w2"]), features };
  const result = run(lower, { ...options, obstacles: [{ shape: piece.footprint, piece }] });
  const [a, b] = result.reports;
  assert.deepEqual(a.rejected, []);
  assert.equal(a.authored[0].piece, "portal");
  assert.equal(a.authored[0].source, "w7");
  assert.deepEqual(a.sites, []);
  assert.match(supportText({ supports: [a] }), /portal/);
  assert.doesNotMatch(supportText({ supports: [a] }), /no mapped column/);
  assert.equal(b.rejected[0].reason, "shaft exceeds crossbeam width");
  assert.match(supportText({ supports: [b] }), /shaft exceeds crossbeam width/);
  const original = run(lower, { ...options, obstacles: [{ shape: piece.footprint }] });
  assert.deepEqual(result.solids, original.solids);
  const nearby = [{ ...features[0], area: rectangle(38, -9, 42, 9) }];
  assert.equal(run(lower, { features: nearby, obstacles: [{ shape: piece.footprint, piece }] }).reports[0].rejected.length, 1);
});

test("rejections explain a missing terrain sample and a blocked shaft separately", () => {
  const options = { features: [pier] };
  const missing = run(deck(), { ...options, ground: () => null });
  const blocked = run(deck(), { ...options, obstacles: [{ shape: rectangle(39, -1, 41, 1) }] });
  assert.equal(missing.reports[0].rejected[0].reason, "ground unavailable");
  assert.equal(blocked.reports[0].rejected[0].reason, "shaft obstructed");
});

test("a matching piece beyond a deck end is not a seat on that deck", () => {
  const area = rectangle(80.5, -2, 83.5, 2);
  const ring = area[0][0].map(([x, y]) => [x, -y]);
  const piece = pieceGround({ id: "next-span", footprint: ring, solids: [{ prism: { ring, bottom: 0, top: 9 } }] });
  const plan = deck();
  plan.stations.at(-1).joint_dir = [0.8, 0.6];
  const features = [{ source_key: "w3", area, tags: pier.tags }];
  const result = run(plan, { features, obstacles: [{ shape: piece.footprint, piece }] });
  assert.equal(result.reports[0].rejected[0]?.reason, "too close to deck end");
});

test("a busway on a bridge is built like a ramp, one on the ground is not", () => {
  assert.ok(freeway({ highway: "busway", bridge: "yes" }));
  assert.ok(!freeway({ highway: "busway" }) && !freeway({ highway: "busway", bridge: "no" }));
});
