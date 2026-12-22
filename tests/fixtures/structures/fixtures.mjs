// The made-up fixtures of the structure cases (the reviewer's
// structure-step-a cases, version 2 as ruled in round 3), as data for
// structure-place.mjs: F1r (F1 with no parts: a girder road bridge and its
// footway, straight along x over a dry valley), F4 (a deck chain with a
// ramp joining at an interior node), F5r (a stacked pair whose lower road
// slides out sideways), F3 (a viaduct on a curve). Every way, key and
// coordinate is made up.

// F1r: the road bridge w900101 (0,0)-(120,0) and its footway w900102 at y
// 6.1, between the ground roads w900090 (west) and w900091 (east); the
// ground 10.0 for x <= 6, 12.4 for x >= 114, 2.0 between (the valley's sides
// 6 m inside the bridge's ends, so the 2 m terrain raster puts each end node
// on flat ground at its road's height).
const valley = (x, west, east, high) => (x <= west ? 10 : x >= east ? high : 2);
export const F1_GROUND = (x) => valley(x, 6, 114, 12.4);
// The start road: the build refuses a start cell with no ground vehicle
// road; its segments lie inside lattice A's cell and both of lattice B's.
export const START_ROAD = { tags: { highway: "residential" }, nodes: [[-150, 70], [-100, 70], [20, 70], [60, 70], [100, 70]] };
export const ROAD_Z = (s) => 10 + 0.02 * s;
export const WALK_Z = (s) => 10.2 + 0.02 * s;
// The made-up ground ways carry a mapped width (classify.mjs roadWidth reads
// it as the width), so every structure case keeps the way widths it was
// written at; a deck way keeps its class's width (classify.mjs
// structureWidth, until PHP-141); the lane rule has its own cases
// (tests/road-widths.test.mjs).
export const F1_STRUCTURE = () => ({
  format: "world-harness/structure", version: 1, id: "girder-crossing", note: "made-up girder bridge",
  written: { model: "test-model", date: "2026-01-20", description: "made-up fixture, revision 1" },
  roadways: [
    { id: "road", ways: [{ key: "w900101", line_digest: "<digest>" }], width_m: 9.0, u_m: 0.0, thickness_m: 0.4, clearance_m: 4.5, colour: "#55565a",
      ev: "measured: made-up deck edges", ev_by: { thickness_m: "seen: made-up photo p2", clearance_m: "seen: made-up sign" } },
    { id: "walk", ways: [{ key: "w900102", line_digest: "<digest>" }], width_m: 2.0, u_m: 0.0, thickness_m: 0.2, clearance_m: 2.4, colour: "#8a8780", ev: "seen: made-up photo p1" },
  ],
  frame: { roadway: "road", offset_m: 0.0, ev: "measured: deck middle on the map line" },
  crosses: [], panels: {}, parts: [],
});
export const F1r = () => ({
  ways: {
    w900101: { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: [[0, 0], [20, 0], [40, 0], [60, 0], [80, 0], [100, 0], [120, 0]] },
    w900102: { tags: { highway: "footway", bridge: "yes", layer: "1" }, nodes: [[0, 6.1], [60, 6.1], [120, 6.1]] },
    w900090: { tags: { highway: "primary", width: "10" }, nodes: [[-60, 0], [0, 0]] },
    w900091: { tags: { highway: "primary", width: "10" }, nodes: [[120, 0], [180, 0]] },
    w900094: START_ROAD,
  },
  ground: F1_GROUND,
  profiles: { w900101: ROAD_Z, w900102: WALK_Z },
  structures: [F1_STRUCTURE()],
});
// A1-40's map: w900101 on to x 200, the east ground road from there, the
// ground 2.0 to x 200 and 14.0 beyond.
export const F1rLong = () => {
  const f = F1r();
  f.ways.w900101.nodes = Array.from({ length: 11 }, (_, k) => [20 * k, 0]);
  f.ways.w900091.nodes = [[200, 0], [260, 0]];
  f.ground = (x) => valley(x, 6, 194, 14);
  return f;
};

// F4: w900401 (0,0)-(100,0), w900402 (100,0)-(200,0), the ramp w900403 from
// (100,0) by (150,15) to (200,30); all flat at 15.0, measured.
const roadway = (ways) => ({ id: "road", ways, width_m: 12, u_m: 0, thickness_m: 0.4, clearance_m: 4.9, colour: "#55565a", ev: "measured: made-up" });
export const F4 = (ways) => ({
  ways: {
    w900401: { tags: { highway: "motorway", bridge: "yes", layer: "1" }, nodes: [[0, 0], [100, 0]] },
    w900402: { tags: { highway: "motorway", bridge: "yes", layer: "1" }, nodes: [[100, 0], [200, 0]] },
    w900403: { tags: { highway: "motorway_link", bridge: "yes", layer: "1" }, nodes: [[100, 0], [150, 15], [200, 30]] },
    w900094: START_ROAD,
  },
  ground: () => 2,
  profiles: { w900401: () => 15, w900402: () => 15, w900403: () => 15 },
  structures: [{ ...F1_STRUCTURE(), id: "chain-crossing", roadways: [roadway(ways.map((w) => ({ line_digest: "<digest>", ...w })))] }],
});

// F5r: the upper w900501 straight at 30.0 (measured), the lower w900502
// from (0, -1), sharing no node with the upper, sliding out to y -20 at
// x 200, at 22.0 (seen: written measured in the
// profile, as the fixture's evidence word is not read in A1).
export const F5r = () => ({
  ways: {
    w900501: { tags: { highway: "motorway", bridge: "yes", layer: "2" }, nodes: [[0, 0], [100, 0], [200, 0]] },
    w900502: { tags: { highway: "motorway", bridge: "yes", layer: "1" }, nodes: [[0, -1], [50, -1], [100, -5], [150, -12], [200, -20]] },
    w900094: START_ROAD,
  },
  ground: () => 2,
  profiles: { w900501: () => 30, w900502: () => 22 },
  structures: [{ ...F1_STRUCTURE(), id: "slide-out", roadways: [
    { ...roadway([{ key: "w900501", line_digest: "<digest>" }]), id: "upper" },
    { ...roadway([{ key: "w900502", line_digest: "<digest>" }]), id: "lower", ev: "seen: made-up" },
  ], frame: { roadway: "upper", offset_m: 0, ev: "measured: made-up" } }],
});

// F3: the viaduct w900301 on a circular curve of radius 100 m, its 13
// nodes (100 sin t, 100 - 100 cos t) for t = 0, 5, ..., 60 degrees; flat
// at 30.0 (measured); the ground at 2.0. The structure carries it whole,
// its roadway 9 m wide.
export const F3 = () => ({
  ways: {
    w900301: { tags: { highway: "primary", bridge: "yes", layer: "1" }, nodes: Array.from({ length: 13 }, (_, k) => [100 * Math.sin((5 * k * Math.PI) / 180), 100 - 100 * Math.cos((5 * k * Math.PI) / 180)]) },
    w900094: START_ROAD,
  },
  ground: () => 2,
  profiles: { w900301: () => 30 },
  structures: [{ ...F1_STRUCTURE(), id: "curve-crossing", roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w900301", line_digest: "<digest>" }] }] }],
});
