// Two made-up building files (docs/BUILDINGS.md), different in kind so that
// nothing is tuned to one, with the outlines they were fitted to. Every id,
// coordinate and number here is made up.
//
// (a) blockWithTower: a long low block (120 x 20 m) with a centre block
//     projecting 8 m from its front, both clipped from the footprint, and a
//     tower as a stack of five stages: a shaft rising through the block's
//     roof, a band, a wider cornice, an upper stage (marked guess) and a
//     round lantern.
// (b) lWithGallery: an L-shaped block, its north wing taller (a footprint
//     clip overlapping the whole), and a gallery along the inner side of the
//     L, given as a polygon in the frame, raised 3 m with open air beneath,
//     reaching 1.2 m outside the footprint (marked guess).

// A ring in the frame (u, v) placed in plan: turned by `degrees`
// counter-clockwise, then moved by [x, y].
export function placed(ringUV, degrees, [x, y]) {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return ringUV.map(([u, v]) => [x + c * u - s * v, y + s * u + c * v]);
}

// (a) The outline in its own frame: e0 runs along +u from the origin, the
// building on its left (+v), the centre block's front at v -8.
export const BLOCK_UV = [[0, 0], [45, 0], [45, -8], [75, -8], [75, 0], [120, 0], [120, 20], [0, 20]];
export const BLOCK_PLAN = placed(BLOCK_UV, 30, [500, -300]);

export const blockWithTower = () => ({
  format: "worldkit/building",
  version: 1,
  key: { map_id: "w900100", snapshot: "2026-01-15" },
  written: { model: "made-up-model-1", date: "2026-01-20", description: "description of w900100, revision 1, 2026-01-18 (made up)" },
  fit: {
    outline: { lengths_m: [45, 8, 30, 8, 45, 20, 120, 20], turns_deg: [90, -90, 90, 90, -90, 90, 90, 90], e0_bearing_deg: 60, ev: "measured: the map's outline at the snapshot" },
    members: ["w900101", "w900102"],
    stands_on: "ground",
    base: { elevation_m: 12.5, ev: "measured: survey ground along the front (made up)" },
  },
  frame: { origin: "e0.start", u_along: ["e0", "e4"] },
  volumes: [
    { id: "range", kind: "prism", plan: { footprint: { u: [null, null], v: [0, null] } }, z: [0, 9], ev: "measured: survey roof over the block (made up)" },
    {
      id: "centre", kind: "prism", plan: { footprint: { u: [null, null], v: [null, 0] } }, z: [0, 12],
      ev: "measured: survey roof (made up)", ev_by: { "z.1": "seen: photo p1 shows it rising above the block" },
    },
    {
      id: "tower", kind: "stack", centre: [60, 10], ev: "measured: the map part's centre (made up)",
      stages: [
        { id: "shaft", plan: { rect: [10, 10] }, z: [0, 30], ev: "measured: map part and survey (made up)" },
        { id: "band", plan: { rect: [10, 10] }, z: [30, 34], ev: "inferred: photo p1, its height from the shaft's" },
        { id: "cornice", plan: { rect: [12, 12] }, z: [34, 35], ev: "seen: photo p1", ev_by: { "plan.rect": "inferred: from the band's width in p1" } },
        { id: "upper", plan: { rect: [8, 8] }, z: [35, 42], ev: "guess: no photo shows it" },
        { id: "lantern", plan: { round: 5 }, z: [42, 46], ev: "seen: photo p2" },
      ],
    },
  ],
});

// Its volume, worked out by hand: the block, the centre block, the shaft
// above the block's roof, the band, the cornice, the upper stage and the
// lantern (a 16-sided polygon with its corners on the 2.5 m circle).
export const BLOCK_VOLUME_M3 = 120 * 20 * 9 + 30 * 8 * 12 + 10 * 10 * (30 - 9) + 10 * 10 * 4 + 12 * 12 * 1 + 8 * 8 * 7 + 0.5 * 16 * 2.5 ** 2 * Math.sin((2 * Math.PI) / 16) * 4;

// (b) The L in its frame: the south wing along e0 (40 x 15 m), the north
// wing up the west side (15 x 35 m).
export const L_UV = [[0, 0], [40, 0], [40, 15], [15, 15], [15, 35], [0, 35]];
export const L_PLAN = placed(L_UV, -70, [-250, 830]);

export const lWithGallery = () => ({
  format: "worldkit/building",
  version: 1,
  key: { map_id: "w900200", snapshot: "2026-02-01" },
  written: { model: "made-up-model-2", date: "2026-02-03", description: "description of w900200, revision 2 (made up)" },
  fit: {
    outline: { lengths_m: [40, 15, 25, 20, 15, 35], turns_deg: [90, 90, 90, -90, 90, 90], e0_bearing_deg: 160, ev: "measured: the map's outline at the snapshot" },
    members: [],
    stands_on: "w900290",
    base: { elevation_m: -0.8, ev: "measured: survey ground at the entrance (made up)" },
  },
  frame: { origin: "e0.start", u_along: ["e0"] },
  volumes: [
    { id: "wings", kind: "prism", plan: { footprint: { u: [null, null], v: [null, null] } }, z: [0, 7], ev: "measured: survey roof (made up)" },
    { id: "north", kind: "prism", plan: { footprint: { u: [null, 15], v: [null, null] } }, z: [0, 10], ev: "measured: survey roof (made up)" },
    { id: "gallery", kind: "prism", plan: { polygon: [[15, 15], [40, 15], [40, 16.2], [15, 16.2]] }, z: [3, 6], ev: "guess: only its roof is seen, from above" },
  ],
});

export const L_VOLUME_M3 = 900 * 7 + 15 * 35 * (10 - 7) + 25 * 1.2 * 3;

// What the build would find now, for the fit check: the outline as the
// file was fitted to it.
export const blockNow = () => ({ map_id: "w900100", snapshot: "2026-01-15", outline: BLOCK_PLAN.map((p) => [...p]), members: ["w900101", "w900102"], stands_on: "ground" });
export const lNow = () => ({ map_id: "w900200", snapshot: "2026-02-01", outline: L_PLAN.map((p) => [...p]), members: [], stands_on: "w900290" });

// (c) wheelOnly: a file of one free solid that is none of the named shapes,
// a wheel: a hub, twelve cars on a 10 m circle in the u-z plane, and a post
// under the hub (0.1 m clear of it), on a 30 x 6 m footprint. The data is
// what a modeller's script kept with the place would write; the harness
// never runs it.

// Boxes [[u0, v0, z0], [u1, v1, z1]] as one mesh, each box's 12 triangles
// facing outward.
export function boxesSolid(boxes) {
  const vertices = [];
  const triangles = [];
  for (const [[u0, v0, z0], [u1, v1, z1]] of boxes) {
    const k = vertices.length;
    vertices.push([u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], [u0, v0, z1], [u1, v0, z1], [u1, v1, z1], [u0, v1, z1]);
    for (const t of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) triangles.push(t.map((i) => i + k));
  }
  return { vertices, triangles };
}

export const WHEEL_BOXES = [
  [[13.5, 1.5, 10.5], [16.5, 4.5, 13.5]], // the hub, vertices 0 to 7
  ...Array.from({ length: 12 }, (_, k) => {
    const a = ((15 + 30 * k) * Math.PI) / 180;
    const [u, z] = [15 + 10 * Math.cos(a), 12 + 10 * Math.sin(a)];
    return [[u - 1, 2, z - 1], [u + 1, 4, z + 1]];
  }),
  [[14.5, 2.5, 0], [15.5, 3.5, 10.4]], // the post
];
export const WHEEL_UV = [[0, 0], [30, 0], [30, 6], [0, 6]];
export const WHEEL_PLAN = placed(WHEEL_UV, 115, [40, 60]);
export const WHEEL_SCRIPT = "wheel.mjs sha256:0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";

export const wheelOnly = () => ({
  format: "worldkit/building",
  version: 1,
  key: { map_id: "w900600", snapshot: "2026-03-01" },
  written: { model: "made-up-model-3", date: "2026-03-02", description: "description of w900600, revision 1 (made up)" },
  fit: {
    outline: { lengths_m: [30, 6, 30, 6], turns_deg: [90, 90, 90, 90], e0_bearing_deg: 335, ev: "measured: the map's outline at the snapshot" },
    members: [],
    stands_on: "ground",
    base: { elevation_m: 4, ev: "measured: survey ground under the post (made up)" },
  },
  frame: { origin: "e0.start", u_along: ["e0"] },
  volumes: [{
    id: "wheel", kind: "solid", ...boxesSolid(WHEEL_BOXES), far: "bounds", made_by: WHEEL_SCRIPT,
    ev: "seen: photo p5, sizes inferred from the cars' doors", ev_by: Object.fromEntries(Array.from({ length: 8 }, (_, k) => [`vertices.${k}`, "guess: the hub is hidden in every photo"])),
  }],
});
export const wheelNow = () => ({ map_id: "w900600", snapshot: "2026-03-01", outline: WHEEL_PLAN.map((p) => [...p]), members: [], stands_on: "ground" });
