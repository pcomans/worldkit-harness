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
    Math.max(...solids.flatMap((s) => s.positions.filter((p) => Math.abs(p[0] - x) <= 0.35).map((p) => p[1] - p[0] / 20)));
  assert.ok(top(-20) > 0.89 && top(0) < 0.17 && top(-3) > 0.2 && top(-3) < 0.85);
});

test("a road without a curb gets a barrier on the side where the ground drops away, and only there", () => {
  const drop = (depth) => ({ ground: ([x, y]) => (x > 15 && x < 45 ? -depth * Math.max(0, Math.min(1, (y - 3) / 3)) : 0) });
  const bus = road("a", [[0, 0], [60, 0]], "busway"), kinds = (roads, depth) => groundEdges({ roads, ...drop(depth) }).reports.map((r) => r.kind);
  const { solids, reports } = generate([bus], drop(2));
  assert.deepEqual(reports.map((r) => r.kind), ["barrier"]);
  assert.ok(solids[0].positions.every(([x, , z]) => x > 13 && x < 47 && -z >= 3 - 1e-6));
  assert.deepEqual(kinds([bus], 1), []);
  // Not for a drop a few steps long.
  assert.deepEqual(groundEdges({ roads: [bus], ground: ([x, y]) => (x > 28 && x < 31 ? -2 * Math.max(0, Math.min(1, (y - 3) / 3)) : 0) }).reports, []);
  // A street with a curb keeps it, a path beside the drop needs none, and one said to have no edge gets none.
  assert.ok(!kinds([main], 2).includes("barrier"));
  assert.deepEqual(kinds([road("a", [[0, 0], [60, 0]], "busway", 6, { kerb: "no" })], 2), []);
  assert.deepEqual(kinds([road("a", [[0, 0], [60, 0]], "track", 6, { surface: "dirt" })], 2), []);
});

test("a barrier over a drop is left out where something stands in it, on unpaved ways and lanes to a door, and never left as stubs", () => {
  const ground = ([x, y]) => -2 * Math.max(0, Math.min(1, (y - 3) / 3)), bus = road("a", [[0, 0], [60, 0]], "busway");
  const long = (roads, obstacles = []) => groundEdges({ roads, ground, obstacles }).reports.filter((r) => r.kind === "barrier").map((r) => Math.round(Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1])));
  assert.deepEqual(long([bus]), [60]);
  // A building or a wall in the drop, right beside the road or 2 m off, keeps a car from it.
  for (const y of [3.2, 5]) assert.deepEqual(long([bus], [{ shape: ribbonParts([[-5, y + 2], [65, y + 2]], 4)[0], stands: true }]), []);
  for (const tags of [{}, { surface: "grass" }, { surface: "compacted" }]) assert.deepEqual(long([road("a", [[0, 0], [60, 0]], "track", 6, tags)]), []);
  assert.deepEqual(long([road("a", [[0, 0], [60, 0]], "track", 6, { surface: "asphalt" })]), [60]);
  assert.deepEqual(long([road("a", [[0, 0], [60, 0]], "service", 6, { service: "driveway" })]), []);
  assert.deepEqual(long([road("a", [[0, 0], [60, 0]], "service")]), [60]);
  // Paths every 5 m leave nothing between them long enough.
  const paths = [10, 15, 20, 25].map((x) => road(`p${x}`, [[x, 3], [x, 20]], "footway", 2));
  assert.ok(long([bus, ...paths]).every((m) => m >= 4), String(long([bus, ...paths])));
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
    [50, 50],
    [80, 50],
    [80, 80],
    [50, 80],
    [50, 50],
  ]);
  const { solids } = generate([loop]);
  assert.equal(solids.length, 2);
});

// The union of the pavement decides where an outline starts: here at one of
// the block's outer corners, each in the middle of a street, which no curb
// may be cut at.
test("a street's curb is one run wherever its outline starts", () => {
  const streets = [[[1, 30], [1, 1], [90, 1]], [[90, 1], [120, 1], [120, 30]], [[120, 30], [120, 60], [90, 60]], [[90, 60], [1, 60], [1, 30]]];
  const turns = [([x, y]) => [x, y], ([x, y]) => [-y, x], ([x, y]) => [-x, -y], ([x, y]) => [y, -x]];
  // Clear of the lines long runs are cut at, turned or not.
  const place = ([x, y]) => [x + 60, y + 60];
  for (const [quarters, turn] of turns.entries()) {
    const { solids } = generate(streets.map((line, k) => road(`w${k + 1}`, line.map((p) => turn(place(p))))), { ground: () => 0 });
    assert.deepEqual(solids.map((s) => s.key), [1, 1, 2, 2, 3, 3, 4, 4].map((k) => `support:w${k}`), `${quarters} quarter turns: one run inside the block and one outside for each street, by street`);
  }
});

test("a curb is the same whatever streets far off are in the place", () => {
  const near = [road("w1", [[-40, 7], [1700, 7]]), road("w2", [[300, 7], [300, 90]]), road("w3", [[700, -200], [700, 200]])];
  const far = [road("w4", [[1500, 7], [1500, -300]]), road("w5", [[1700, 7], [1700, 400], [-300, 400]])];
  const curbs = (roads) => {
    const { solids, reports } = generate(roads, { ground: () => 0 });
    return solids.filter((_, i) => reports[i].source_key < "w4" && Math.max(reports[i].from[0], reports[i].to[0]) < 710).map(({ key, positions, groups }) => ({ key, positions, triangles: groups[0].triangles }));
  };
  const alone = curbs(near);
  assert.ok(alone.length > 8);
  assert.deepEqual(curbs([...near, ...far]), alone);
});

test("a curb with no end is the same however its road's points are turned round", () => {
  const ring = Array.from({ length: 24 }, (_, k) => [100 + 20 * Math.cos((k * Math.PI) / 12), 100 + 20 * Math.sin((k * Math.PI) / 12)]);
  const runs = (from) => {
    const line = [...ring.slice(from), ...ring.slice(0, from)];
    return generate([road("w1", [...line, line[0]])], { ground: () => 0 }).reports;
  };
  const whole = runs(0);
  assert.equal(whole.length, 2);
  for (const r of whole) assert.deepEqual(r.from, r.to);
  for (const from of [5, 11, 17]) assert.deepEqual(runs(from).map(({ from: p }) => p.map((v) => v.toFixed(3))), whole.map(({ from: p }) => p.map((v) => v.toFixed(3))));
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
  assert.ok(seated.some(s => s.positions.some(([x, y, z]) => Math.abs(x - 30) <= 0.35 && z > 3 && y === 0.008)));
  for (const s of seated) assert.deepEqual(closedSolidFaults({ positions: s.positions, triangles: s.groups[0].triangles }), []);
});

test("inferred raised curbs yield to mapped flush and lowered edges", () => {
  for (const tags of [{ kerb: "flush" }, { kerb: "lowered" }, { curb: "flush" }, { curb: "lowered" }]) {
    const roads = [road("a", [[0, 0], [60, 0]], "residential", 6, tags)];
    assert.equal(groundEdges({ roads, ...flat }).solids.length, 0);
  }
});

test("a plain path into the road is a ramp in the walk, not a cut through it", () => {
  const roads = [streetWithWalks("a", [[0, 0], [60, 0]])];
  for (const [x, highway] of [[26, "footway"], [31, "cycleway"], [36, "path"]]) roads.push({ ...walk(`p${x}`, [[x, 0], [x, 20]]), feature: { source_key: `p${x}`, tags: { highway }, line: [[x, 0], [x, 20]] } });
  const { solids, reports } = generate(roads, flat);
  const north = solids.filter((s) => s.positions.some(([, , z]) => z < -3.01));
  assert.equal(north.length, 1, "one walk, with no scraps between the paths");
  const top = north[0].positions.filter(([, y]) => y > 0);
  for (const x of [26, 31, 36]) {
    const ramp = top.filter((p) => Math.abs(p[0] - x) < 0.9);
    assert.ok(ramp.length && ramp.every(([, y]) => y <= 0.02), `lowered at ${x}`);
  }
  assert.ok(top.some(([x, y]) => x < 20 && y > 0.14));
  assert.ok(reports.some((r) => r.sidewalk && r.lowered));
});

// The curb's rows ([x, z of the plan, height, how far out it goes]), from the six points of each section.
const rowsOf = (solids) => solids.flatMap(({ positions: p }) => Array.from({ length: p.length / 6 }, (_, k) => {
  const [foot, , back, front] = p.slice(6 * k, 6 * k + 4);
  return { x: foot[0], y: -foot[2], top: front[1], out: Math.hypot(back[0] - foot[0], back[2] - foot[2]) };
}));

test("a path lowers the curb it crosses, however slanting, and no other", () => {
  const street = road("a", [[0, 0], [60, 0]], "secondary", 5, { sidewalk: "both" });
  for (const degrees of [90, 35, 15]) {
    const slope = degrees * Math.PI / 180, end = [30 + 20 * Math.cos(slope), 20 * Math.sin(slope)];
    const rows = rowsOf(generate([street, walk("p", [[30, 0], end])], flat).solids);
    const at = 30 + 2.5 / Math.tan(slope);
    assert.ok(rows.some(({ x, y, top }) => y > 0 && Math.abs(x - at) < 1 && top < 0.02), `${degrees} degrees`);
    assert.ok(rows.every(({ y, top }) => y > 0 || top > 0.149), "the curb across the street");
  }
  // A sidewalk beside the curb crosses a driveway, not the curb.
  const rows = rowsOf(generate([street, walk("s", [[0, 7], [60, 7]], "sidewalk"), road("d", [[40, 0], [40, 20]], "service", 4)], flat).solids);
  assert.ok(rows.length && rows.every(({ top }) => top > 0.149));
});

test("walks from two curbs meet halfway, at a block's corner and across a median, and never overlap", () => {
  const corner = [
    road("ew", [[-60, 0], [60, 0]], "residential", 6, { sidewalk: "both" }),
    road("ns", [[0, -60], [0, 60]], "residential", 6, { sidewalk: "both" }),
    walk("s1", [[9, 9], [60, 9]], "sidewalk"),
    walk("s2", [[9, 9], [9, 60]], "sidewalk"),
  ];
  for (const { x, y, out } of rowsOf(generate(corner, flat).solids).filter(({ x, y }) => x > 2 && y > 2)) {
    // Behind the rounding the back stays on its own street's side of the corner's diagonal,
    // but for the little the rounding moves that.
    if (x > 8) assert.ok(out <= x - 2.9, `x ${x}: ${out}`);
    if (y > 8) assert.ok(out <= y - 2.9, `y ${y}: ${out}`);
    if (Math.max(x, y) > 12 && Math.max(x, y) < 55) assert.ok(out > 6.9, `${x},${y}: over the sidewalk`);
  }
  for (const median of [3, 5, 8]) {
    const far = 6 + median, both = (key, y) => road(key, [[0, y], [60, y]], "secondary", 6, { sidewalk: "both" });
    const rows = rowsOf(generate([both("a", 0), both("b", far), walk("p", [[0, far / 2], [60, far / 2]])], flat).solids).filter(({ x, y }) => x > 20 && x < 40 && y > 0 && y < far);
    for (const { out } of rows) assert.ok(out <= median / 2 && out > median / 2 - 0.02, `median ${median}: ${out}`);
  }
});

test("the walk reaches over a path beside it, leaving no strip of ground between them", () => {
  const back = (path, options = flat) => {
    const { solids } = generate([streetWithWalks("a", [[0, 0], [60, 0]]), path], options);
    const middle = solids.flatMap((s) => s.positions).filter(([x, , z]) => x > 20 && x < 40 && z < 0);
    assert.ok(middle.some(([, y]) => y > 0.14), "a path beside the road lowers nothing");
    return Math.max(...middle.map(([, , z]) => -z));
  };
  const cycleway = (y, width = 2) => ({ ...walk("p", [[0, y], [60, y]]), feature: { source_key: "p", tags: { highway: "cycleway" }, line: [[0, y], [60, y]] }, width_m: width, parts: ribbonParts([[0, y], [60, y]], width) });
  // Its near side 1.5, 2.5 and 5 m from the curb at y = 3: covered to its far side.
  for (const y of [5.5, 6.5, 9]) assert.ok(Math.abs(back(cycleway(y)) - (y + 1)) < 0.01, `path at ${y}`);
  assert.ok(Math.abs(back(walk("s", [[0, 6.5], [60, 6.5]], "sidewalk")) - 7.5) < 0.01);
  // Past a verge it is a path of its own, and a wide one is only met.
  assert.ok(Math.abs(back(cycleway(10)) - 5.4) < 0.01);
  assert.ok(Math.abs(back(cycleway(10, 6)) - 7.05) < 0.01);
  // What stands in the path keeps the walk just onto it.
  assert.ok(back(cycleway(6.5), { ...flat, obstacles: [{ shape: ribbonParts([[0, 7], [60, 7]], 1)[0] }] }) < 6.5);
});

test("in a park a path mapped apart from the road keeps the planting before it, but for a landing at a crossing", () => {
  const separate = road("a", [[0, 0], [60, 0]], "secondary", 6, { "sidewalk:left": "separate" });
  const cycleway = { ...walk("p", [[0, 7.5], [60, 7.5]]), feature: { source_key: "p", tags: { highway: "cycleway" }, line: [[0, 7.5], [60, 7.5]] } };
  const parks = [[[[[-10, 3], [70, 3], [70, 40], [-10, 40]]]]];
  const back = (roads, x, options) => Math.max(...generate(roads, { ...flat, ...options }).solids.flatMap((s) => s.positions).filter((p) => Math.abs(p[0] - x) < 1).map(([, , z]) => -z));
  assert.ok(back([separate, cycleway], 30) > 8.4, "along a street it is one pavement");
  assert.ok(Math.abs(back([separate, cycleway], 30, { parks }) - 3.2) < 0.01, "the curb alone");
  assert.ok(back([separate, walk("s", [[0, 6.5], [60, 6.5]], "sidewalk")], 30, { parks }) > 7.4, "a mapped sidewalk along the curb");
  const crossing = walk("c", [[10, -8], [10, 7.5]], "crossing");
  assert.ok(back([separate, cycleway, crossing], 10, { parks }) > 5);
  assert.ok(back([separate, cycleway, crossing], 40, { parks }) < 3.3);
});

test("a driveway narrows no walk beside it", () => {
  const street = [road("a", [[0, 0], [60, 0]], "secondary", 6, { sidewalk: "both" }), walk("s", [[0, 7.5], [60, 7.5]], "sidewalk")];
  const rows = rowsOf(generate([...street, road("d", [[30, 0], [30, 20]], "service", 4)], flat).solids).filter(({ x, y }) => y > 0 && x > 10 && x < 26.7);
  assert.ok(rows.length > 20 && rows.every(({ out }) => Math.abs(out - 5.5) < 0.01));
});

test("a ledge of centimetres where a street bends does not pinch the walk beside it", () => {
  // The bend's outline has edges of a centimetre, right where a crossing meets it.
  const rows = rowsOf(generate([
    road("a", [[0, 0], [-25.82, -36.9], [-30.95, -43.46]], "residential", 8),
    road("b", [[-123.58, 21.63], [-30.95, -43.46]], "secondary", 10, { "sidewalk:both": "separate" }),
    walk("c", [[-23.01, -39.2], [-27.7, -35.62]], "crossing"),
  ], flat).solids).filter(({ x, y }) => Math.hypot(x + 25.82, y + 36.9) < 5);
  assert.ok(rows.length > 4 && rows.every(({ out }) => out > 2.2), `narrowest ${Math.min(...rows.map(({ out }) => out))}`);
});

test("a walk comes down to a path that leaves it by its end or its back, and a curb further off stays up", () => {
  const separate = road("a", [[0, 0], [60, 0]], "secondary", 6, { "sidewalk:left": "separate" });
  const parks = [[[[[-10, 3], [70, 3], [70, 40], [-10, 40]]]]];
  const heights = (roads, options) => generate(roads, { ...flat, ...options }).solids.flatMap(({ positions: p }) => Array.from({ length: p.length / 6 }, (_, k) => {
    const [foot, , back, front] = p.slice(6 * k, 6 * k + 4);
    return { x: foot[0], y: -foot[2], front: front[1], back: back[1], out: Math.abs(back[2] - foot[2]) };
  })).filter(({ y }) => y > 0);
  // The landing at a crossing covers a piece of the path beside it: no step across the path at either end.
  const landing = heights([separate, walk("p", [[0, 7], [60, 7]]), walk("c", [[30, -8], [30, 7]], "crossing")], { parks }).filter(({ out }) => out > 1);
  assert.ok(landing.length);
  for (const x of [Math.min(...landing.map((r) => r.x)), Math.max(...landing.map((r) => r.x))]) assert.ok(landing.find((r) => r.x === x).back < 0.02, `end at ${x}`);
  // A path from behind meets the walk's back.
  const rows = heights([road("a", [[0, 0], [60, 0]], "secondary", 6, { sidewalk: "both" }), walk("s", [[0, 7], [60, 7]], "sidewalk"), walk("p", [[30, 7], [30, 30]])]);
  const near = rows.reduce((a, b) => Math.abs(b.x - 30) < Math.abs(a.x - 30) ? b : a);
  assert.ok(near.back < 0.02 && near.front > 0.149);
  assert.ok(rows.filter(({ x }) => Math.abs(x - 30) > 4 && x > 5 && x < 55).every(({ back }) => back > 0.149));
});

test("a landing narrows to the bare curb it ends at, and lies on the ground beside it", () => {
  const separate = road("a", [[0, 0], [60, 0]], "secondary", 6, { "sidewalk:left": "separate" });
  const parks = [[[[[-10, 3], [70, 3], [70, 40], [-10, 40]]]]];
  const { solids } = generate([separate, walk("c", [[30, -8], [30, 12]], "crossing")], { ...flat, parks });
  const rows = solids.flatMap(({ positions: p }) => Array.from({ length: p.length / 6 }, (_, k) => {
    const [foot, , back, front] = p.slice(6 * k, 6 * k + 4);
    return { x: foot[0], y: -foot[2], front: front[1], back: back[1], out: Math.abs(back[2] - foot[2]) };
  })).filter(({ y }) => y > 0).sort((a, b) => a.x - b.x);
  const wide = rows.filter(({ out }) => out > 0.21), [from, to] = [wide[0].x, wide.at(-1).x];
  assert.ok(Math.max(...wide.map(({ out }) => out)) > 2.39);
  for (const { x, front, back, out } of wide) {
    const end = Math.min(x - from, to - x);
    if (end < 0.8) assert.ok(out < 2 && back < 0.02 && front > 0.149, `${x}: ${[out, back, front]}`);
  }
  assert.ok(rows.filter(({ out }) => out < 0.21).every(({ back }) => back > 0.149));
});

test("a walk keeps its width up to a corner where a side street has a bare curb", () => {
  const rows = rowsOf(generate([road("a", [[0, 0], [60, 0]], "tertiary", 6, { sidewalk: "both" }), road("b", [[33.3, 0], [33.3, 40]])], flat).solids)
    .filter(({ x, y }) => y > 0 && y < 3.01 && ((x > 5 && x < 29.3) || (x > 37.3 && x < 55)));
  assert.ok(rows.length > 40 && rows.every(({ out }) => out > 2.39), `narrowest ${Math.min(...rows.map(({ out }) => out))}`);
});

test("a walk of a few metres between two bare curbs narrows to the nearer one", () => {
  const rows = rowsOf(generate([road("a", [[0, 0], [20, 0]]), road("b", [[20, 0], [23, 0]], "residential", 6, { sidewalk: "left" }), road("c", [[23, 0], [50, 0]])], flat).solids)
    .filter(({ x, y }) => y > 0 && x > 20.31 && x < 22.99); // the walk's first row lies at 20.3
  assert.ok(rows.length > 2);
  for (const { x, out } of rows) assert.ok(Math.abs(out - Math.max(0.2, 2.4 * Math.min(1, (x - 20.3) / 1.8, (23 - x) / 1.8))) < 0.01, `${x}: ${out}`);
});

test("a bare curb a few metres long between two landings carries the walk on", () => {
  const separate = road("a", [[0, 0], [60, 0]], "secondary", 6, { "sidewalk:left": "separate" });
  const parks = [[[[[-10, 3], [70, 3], [70, 40], [-10, 40]]]]];
  const crossings = (x) => [walk("c", [[20, -8], [20, 7]], "crossing"), walk("d", [[x, -8], [x, 7]], "crossing")];
  const bare = (x) => rowsOf(generate([separate, ...crossings(x)], { ...flat, parks }).solids).filter((r) => r.y > 0 && r.x > 20 && r.x < x && r.out < 1);
  assert.equal(bare(32).length, 0);
  assert.ok(bare(45).length > 5);
});

test("the walk runs on where a street narrows right beside a corner", () => {
  // The wide part ends in a round shoulder 1.5 m past the cross street's edge.
  const { solids } = generate([
    road("cross", [[0, -40], [0, 40]], "secondary", 10, { sidewalk: "both" }),
    road("wide", [[0, 0], [6.5, 0]], "residential", 10, { sidewalk: "both" }),
    road("narrow", [[6.5, 0], [50, 0]], "residential", 6, { sidewalk: "both" }),
  ], flat);
  for (const side of [-1, 1]) for (const x of [8, 9, 10, 11, 12, 13, 14, 16])
    assert.ok(solids.some((s) => s.positions.every(([, , z]) => z * side > 0) && spans(s, x)), `side ${side}, x ${x}`);
});

test("points of the outline a few centimetres apart do not notch the back of the walk", () => {
  // Two ways joined at a slight turn, one a little wider than the other.
  const roads = [
    road("a", [[0, 0], [30, 0]], "secondary", 6, { sidewalk: "both" }),
    road("b", [[30, 0], [60, -1.2]], "secondary", 6.01, { sidewalk: "both" }),
  ];
  for (const path of [[], [walk("s", [[0, 6.5], [60, 6.5]], "sidewalk")]]) {
    const { solids } = generate([...roads, ...path], flat);
    for (const side of [-1, 1]) {
      const rows = solids.flatMap((s) => s.positions).filter(([x, y, z]) => Math.abs(x - 30) < 1.5 && y > 0.14 && z * side > 0);
      const back = rows.filter(([, , z]) => Math.abs(z) > 3.4);
      assert.ok(back.length && back.every(([, , z]) => Math.abs(z) > 5.3), `side ${side}: ${back.map(([x, , z]) => [x.toFixed(2), z.toFixed(2)])}`);
    }
  }
});
