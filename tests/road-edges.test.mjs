import test from "node:test";
import assert from "node:assert/strict";
import { pointInMultiPolygon, ribbonParts } from "../pipeline/lib/geometry.mjs";
import { closedSolidFaults } from "../pipeline/lib/solid-checks.mjs";
import { groundEdges, seatCrossings } from "../pipeline/steps/road-edges.mjs";

function road(key, line, highway = "residential", width = 6, tags = {}) {
  return {
    feature: { source_key: key, tags: { highway, ...tags }, line },
    width_m: width,
    road_class: highway === "footway" ? "pedestrian" : "vehicle",
    parts: ribbonParts(line, width),
  };
}
const main = road("a", [[0, 0], [60, 0]]);
function generate(roads, options = {}) {
  const result = groundEdges({ roads, ground: ([x]) => x / 20, ...options });
  assert.ok(result.solids.length);
  for (const s of result.solids) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups[0].triangles }), []);
  return result;
}
const spans = (s, x) => s.positions.some((p) => p[0] <= x) && s.positions.some((p) => p[0] >= x);
test("the outside curb follows grade and leaves street mouths, paths and driveways open", () => {
  const { solids } = generate([
    main,
    road("b", [[15, -15], [15, 15]]),
    road("c", [[30, 0], [30, 12]], "service"),
    road("d", [[45, -15], [45, 15]], "footway", 2),
  ]);
  for (const x of [6, 24, 38, 53]) assert.equal(solids.filter((s) => spans(s, x)).length, 2);
  for (const x of [15, 45]) assert.ok(!solids.some((s) => spans(s, x)));
  assert.equal(solids.filter((s) => spans(s, 30)).length, 1);
  assert.ok(solids.every((s) => s.positions.every(([x, y, z]) => Math.abs(z) >= 2.999 && y <= x / 20 + 0.161)));
});

test("a change of way and class leaves no transverse cap and tapers the barrier to curb height", () => {
  const { solids, reports } = generate([
    road("r", [[-40, 0], [0, 0]], "motorway_link"),
    main,
  ]);
  assert.ok(reports.every((r) => r.invented));
  assert.ok(solids.every((s) => s.positions.every((p) => Math.abs(p[2]) >= 2.999)));
  const top = (x) =>
    Math.max(...solids.flatMap((s) => s.positions.filter((p) => Math.abs(p[0] - x) < 1).map((p) => p[1] - p[0] / 20)));
  assert.ok(top(-20) > 0.89 && top(0) < 0.17 && top(-3) > 0.2 && top(-3) < 0.85);
});

test("mapped barriers and negative curb evidence take priority", () => {
  const { solids } = generate(
    [
      main,
      road("b", [[0, 20], [60, 20]], "residential", 6, { kerb: "no" }),
    ],
    {
      obstacles: [
        {
          shape: ribbonParts([[10, 3], [30, 3]], 1)[0],
        },
      ],
    },
  );
  assert.ok(solids.every((s) => s.positions.every((p) => Math.abs(p[2]) < 4)));
  assert.equal(solids.filter((s) => spans(s, 20)).length, 1);
});

test("a curved street carries the curb around its outer bend, leaving its ends open", () => {
  const { solids } = generate([
    road("a", [
      [0, 0],
      [20, 0],
      [20, 20],
    ]),
  ]);
  assert.ok(solids.some((s) => s.positions.some(([x, , z]) => x > 21.5 && z > 1.5)));
  assert.ok(solids.every((s) => s.positions.every(([x, , z]) => x > -0.1 && z > -20.1)));
});

test("facing strips yield in a gap too narrow for both", () => {
  const { solids } = generate([
    main,
    road("b", [[0, 6.3], [60, 6.3]]),
  ]);
  assert.ok(solids.every((s) => s.positions.every(([, , z]) => z > 0 || z < -9)));
});

test("a separately mapped parallel sidewalk is evidence for the curb on that side", () => {
  const { solids } = generate([
    road("a", [[0, 0], [60, 0]], "secondary"),
    road("b", [[0, 5], [60, 5]], "footway", 1.5, { footway: "sidewalk" }),
  ]);
  assert.ok(solids.every((s) => s.positions.every(([, , z]) => z < 0)));
});

test("respect an explicitly one-sided sidewalk on a reversed way", () => {
  const { solids } = generate([
    road("a", [[60, 0], [0, 0]], "secondary", 6, { sidewalk: "left" }),
  ]);
  assert.ok(solids.every((s) => s.positions.every(([, , z]) => z > 0)));
});

test("the inside and outside of a closed block join without coincident end caps", () => {
  const loop = road("a", [
    [0, 0],
    [30, 0],
    [30, 30],
    [0, 30],
    [0, 0],
  ]);
  const { solids } = generate([loop]);
  assert.equal(solids.length, 2);
});

test("polygon rounding does not lose a side of an axis-aligned street", () => {
  for (const y of [60.000000000001, 60.001239621473]) {
    const { solids } = generate([
      road("a", [ [-40, y], [105, y], [180, y], ], "residential", 8),
    ]);
    for (const sign of [-1, 1]) {
      assert.ok(solids.some((s) => spans(s, 20) && s.positions.every(([, , z]) => sign * (z + y) > 3.99)));
    }
  }
});

const walk = (key, line, footway) => road(key, line, "footway", 2, { footway });
const streetWithWalks = (key, line) => road(key, line, "secondary", 6, { sidewalk: "both" });
const flat = { ground: () => 0 };

test("a mapped sidewalk gets a raised walking surface and a flush ramp at the crosswalk", () => {
  const { solids, reports } = generate(
    [
      main,
      walk("s", [[0, 5], [60, 5]], "sidewalk"),
      walk("x", [[30, -6], [30, 5]], "crossing"),
    ],
    flat,
  );
  assert.ok(reports.some((r) => r.sidewalk && r.lowered));
  const top = solids.flatMap((s) => s.positions).filter(([, , z]) => z < -2.99);
  assert.ok(top.some(([x, y, z]) => x < 20 && y >= 0.14 && z <= -5));
  const ramp = top.filter(([x]) => Math.abs(x - 30) < 1);
  assert.ok(ramp.length && ramp.every(([, y]) => y <= 0.02));
  assert.ok(top.some(([x, y]) => Math.abs(x - 30) < 4 && y > 0.03 && y < 0.14));
});

test("two sidewalk streets round their inside corner without projecting into either street", () => {
  const roads = [
    streetWithWalks("a", [[0, 0], [60, 0]]),
    streetWithWalks("b", [[30, 0], [30, 30]]),
  ];
  const { solids, reports } = generate(roads, flat);
  assert.ok(reports.some((r) => r.corner && r.sidewalk));
  const points = solids.flatMap((s) => s.positions);
  assert.ok(points.every(([x, , z]) => Math.abs(z) >= 2.999 && (z > 0 || Math.abs(x - 30) >= 2.999)));
  const corner = points.filter(([x, , z]) => x > 23 && x < 27.01 && z < -2.99 && z > -7);
  assert.ok(corner.length && corner.every(([x, , z]) => Math.hypot(x - 27, z + 3) > 0.8));
});

test("a ramp with a mapped urban crossing starts at curb height before the barrier rises", () => {
  const { solids } = generate(
    [
      road("r", [[0, 0], [60, 0]], "motorway_link"),
      walk("x", [[10, -7], [10, 7]], "crossing"),
    ],
    flat,
  );
  const top = (x) =>
    Math.max(
      ...solids
        .flatMap((s) => s.positions)
        .filter(([u]) => Math.abs(u - x) < 0.8)
        .map(([, y]) => y),
    );
  assert.ok(top(10) >= 0 && top(10) < 0.02 && top(15) <= 0.16 && top(40) > 0.89);
});

test("the back of the walk yields to a building and the driveway stays open", () => {
  const { solids } = generate(
    [
      streetWithWalks("a", [[0, 0], [60, 0]]),
      road("b", [[40, 0], [40, 15]], "service"),
    ],
    {
      ...flat,
      obstacles: [
        {
          shape: ribbonParts([[10, 5], [20, 5]], 2)[0],
        },
      ],
    },
  );
  const north = solids.filter((s) => s.positions.some(([, , z]) => z < 0));
  assert.ok(north.some((s) => spans(s, 15)));
  assert.ok(!north.some((s) => spans(s, 40)));
  assert.ok(north.flatMap((s) => s.positions).every(([x, , z]) => x < 10 || x > 20 || z >= -4));
  assert.ok(north.flatMap((s) => s.positions).some(([x, , z]) => x > 25 && x < 35 && z <= -5));
});

test("adjacent walks share a narrow gap without overlapping", () => {
  const streets = [0, 9].map((y, i) => streetWithWalks(String(i), [[0, y], [60, y]]));
  const { solids } = generate(streets, flat);
  for (const s of solids) {
    const ys = s.positions.map(([, , z]) => -z);
    assert.ok(Math.min(...ys) >= 4.5 || Math.max(...ys) <= 4.5);
  }
});

test("a split way with a tiny kink keeps a continuous crossing", () => {
  const roads = [
    streetWithWalks("a", [[0, 0], [20, 0]]),
    streetWithWalks("b", [[20, 0], [40, 0.03]]),
    walk("c", [[20, -6], [20, 6]], "crossing"),
  ];
  const { solids } = generate(roads, flat);
  assert.ok(solids.flatMap((s) => s.positions).some(([x, y, z]) => Math.abs(x - 20) < 0.5 && z > 4.5 && y > 0 && y < 0.02));
});

test("a sub-micrometre offset at a way join cannot notch the back of the walk", () => {
  const { solids } = generate([
    streetWithWalks("a", [[0, 0], [20, 0]]),
    streetWithWalks("b", [[20 + 1e-8, 0], [40, 0.03]]),
  ], flat);
  for (const side of [-1, 1]) {
    const ends = solids.filter(s => s.positions.every(([,,z]) => z * side > 0));
    assert.deepEqual(new Set(ends.map(s => s.key)), new Set(["support:a", "support:b"]));
    for (const s of ends) {
      assert.ok(s.positions.some(([x,,z]) => Math.abs(x-20)<0.1 && z*side>5.35));
    }
  }
});

test("the pavement reaches both rounded returns and stops at the sidewalk", () => {
  const roads = [
    streetWithWalks("a", [[0, 0], [60, 0]]),
    streetWithWalks("b", [[30, 0], [30, 30]]),
  ];
  const { cornerParts } = generate(roads, flat);
  const filled = (p) => cornerParts.some((part) => pointInMultiPolygon(p, part));
  for (const sign of [-1, 1]) {
    for (const offset of [0.01, 0.5, 1]) assert.ok(filled([30 + sign * (3 + offset), 3 + offset]));
    assert.ok(!filled([30 + sign * 4.5, 4.5]));
  }
  const blocked = [[[[26, 3], [27, 3], [27, 4], [26, 4]]]];
  const result = generate(roads, { ...flat, obstacles: [{ shape: blocked }] });
  assert.ok(!result.cornerParts.some((part) => pointInMultiPolygon([26.5, 3.5], part)));
  assert.ok(result.cornerParts.some((part) => pointInMultiPolygon([33.5, 3.5], part)));
});

test("a crest inside a crossing cannot poke through the walk between its sampled edges", () => {
  const { solids } = generate([streetWithWalks("a", [[0, 0], [60, 0]]),
    walk("cross", [[30, -6], [30, 6]], "crossing")], flat);
  // A 17 mm peak inside a single tread triangle. Neither sidewalk edge
  // and none of the original section samples see the peak.
  const vertices = [[29000, 3000], [31000, 3000], [31000, 5400], [29000, 5400], [30300, 4100]]
    .map((point, i) => ({ point, height: i === 4 ? 0.017 : 0 }));
  const triangles = [0, 1, 2, 3].map(i => ({ corners: [i, (i + 1) % 4, 4], key: "road:pedestrian" }));
  const before = JSON.stringify(solids);
  const seated = seatCrossings(solids, { vertices, triangles, bounds: [-1000, -10000, 61000, 10000] });
  assert.equal(JSON.stringify(solids), before, "preserve the source shared with other levels");
  const top = seated.flatMap(s => s.positions).filter(([, y, z]) => y > 0 && z < -3.02);
  const near = top.filter(([x]) => x >= 30 && x <= 31);
  assert.ok(near.length && near.every(([, y]) => y > 0.017 && y < 0.025));
  assert.ok(seated.some(s => s.positions.some(([x, y, z]) => x === 30 && z > 3 && y === 0.008)));
  for (const s of seated) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups[0].triangles }), []);
});

test("inferred raised curbs yield to mapped flush and lowered edges", () => {
  for (const tags of [{ kerb: "flush" }, { kerb: "lowered" }, { curb: "flush" }, { curb: "lowered" }]) {
    const roads = [road("a", [[0, 0], [60, 0]], "residential", 6, tags)];
    assert.equal(groundEdges({ roads, ...flat }).solids.length, 0);
  }
});
