// The massing generator and the two solid checks (docs/BUILDINGS.md), on
// the two made-up files of different kinds (tests/fixtures/building-files.mjs),
// and the faults the checks must catch, planted on both.

import assert from "node:assert/strict";
import test from "node:test";

import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { buildingMassing } from "../pipeline/lib/building-massing.mjs";
import { closedSolidFaults, coplanarOverlapFaults, signedVolume } from "../pipeline/lib/solid-checks.mjs";
import { BLOCK_VOLUME_M3, L_VOLUME_M3, blockNow, blockWithTower, lNow, lWithGallery } from "./fixtures/building-files.mjs";

const massing = (file, now) => {
  const building = readBuildingFile(file, "made-up.json");
  return buildingMassing(building, fitCheck(building, now));
};

const CASES = [
  { name: "(a) block, centre block and five-stage tower", file: blockWithTower, now: blockNow, volume: BLOCK_VOLUME_M3, base: 12.5, top: 46, guessed: ["tower/upper"], sources: ["range", "centre", "tower/shaft", "tower/band", "tower/cornice", "tower/upper", "tower/lantern"] },
  { name: "(b) L-shaped block with a raised gallery", file: lWithGallery, now: lNow, volume: L_VOLUME_M3, base: -0.8, top: 10, guessed: ["gallery"], sources: ["wings", "north", "gallery"] },
];

for (const c of CASES) {
  test(`massing ${c.name}: one closed solid, no coplanar overlap, no degenerate triangle`, () => {
    const mesh = massing(c.file(), c.now());
    assert.ok(mesh.triangles.length > 0);
    assert.deepEqual(closedSolidFaults(mesh), []);
    assert.deepEqual(coplanarOverlapFaults(mesh), []);
  });

  test(`massing ${c.name}: its volume is the volumes' union worked out by hand`, () => {
    const mesh = massing(c.file(), c.now());
    assert.ok(Math.abs(signedVolume(mesh) - c.volume) <= 1e-6 * c.volume, `${signedVolume(mesh)} m³ against ${c.volume} m³`);
  });

  test(`massing ${c.name}: its heights run from the base elevation to the base plus the file's top`, () => {
    const mesh = massing(c.file(), c.now());
    const heights = mesh.positions.map((p) => p[2]);
    assert.equal(Math.min(...heights), c.base);
    assert.equal(Math.max(...heights), c.base + c.top);
  });

  test(`massing ${c.name}: every triangle names its volume; a volume marked guess gives invented triangles, and only it`, () => {
    const mesh = massing(c.file(), c.now());
    assert.equal(mesh.state.length, mesh.triangles.length);
    assert.equal(mesh.source.length, mesh.triangles.length);
    assert.deepEqual([...new Set(mesh.source)].sort(), [...c.sources].sort());
    const invented = new Set(mesh.source.filter((s, k) => mesh.state[k] === "invented"));
    assert.deepEqual([...invented], c.guessed);
    mesh.source.forEach((s, k) => assert.equal(mesh.state[k], c.guessed.includes(s) ? "invented" : "measured", `triangle ${k} of ${s}`));
    // Undo the guess: nothing is invented.
    const file = c.file();
    for (const id of c.guessed) {
      const [volume, stage] = id.split("/");
      const object = file.volumes.find((v) => v.id === volume);
      (stage ? object.stages.find((s) => s.id === stage) : object).ev = "seen: photo p9";
    }
    assert.deepEqual([...new Set(massing(file, c.now()).state)], ["measured"]);
  });

  test(`massing ${c.name}: two runs give the same bytes`, () => {
    assert.equal(JSON.stringify(massing(c.file(), c.now())), JSON.stringify(massing(c.file(), c.now())));
  });

  test(`massing ${c.name}: a re-indexed, reversed outline of the same shape draws the same solid`, () => {
    const now = c.now();
    now.outline = [...now.outline.slice(2), ...now.outline.slice(0, 2)].reverse();
    const mesh = massing(c.file(), now);
    assert.deepEqual(closedSolidFaults(mesh), []);
    assert.ok(Math.abs(signedVolume(mesh) - c.volume) <= 1e-6 * c.volume);
  });
}

test("massing: a plain value that adds shape is drawn invented and reported; a plain zero adds nothing", () => {
  const file = lWithGallery();
  file.volumes[0].ev_by = { "z.0": "plain: stands on the base" };
  const zero = massing(file, lNow());
  assert.deepEqual(zero.report.plain_adds_shape, []);
  assert.ok(zero.source.every((s, k) => s === "gallery" || zero.state[k] === "measured"));
  file.volumes[1].ev_by = { "z.1": "plain: the default storey" };
  const adds = massing(file, lNow());
  assert.deepEqual(adds.report.plain_adds_shape, ["volumes[1].z.1 = 10"]);
  assert.ok(adds.source.every((s, k) => s !== "north" || adds.state[k] === "invented"));
  assert.ok(adds.source.some((s, k) => s === "wings" && adds.state[k] === "measured"));
});

test("massing: a regular polygon stage is drawn with its stated sides", () => {
  const file = lWithGallery();
  file.volumes[2] = { id: "lantern", kind: "stack", centre: [30, 7], ev: "seen: photo p3", stages: [{ id: "drum", plan: { regular: { sides: 8, d: 6 } }, z: [7, 12], ev: "inferred: photo p3, from the wing's height" }] };
  const mesh = massing(file, lNow());
  assert.deepEqual(closedSolidFaults(mesh), []);
  assert.deepEqual(coplanarOverlapFaults(mesh), []);
  const expected = 900 * 7 + 15 * 35 * 3 + 0.5 * 8 * 3 ** 2 * Math.sin(Math.PI / 4) * 5;
  assert.ok(Math.abs(signedVolume(mesh) - expected) <= 1e-6 * expected);
});

test("massing: a volume hidden inside others draws nothing and is reported", () => {
  const file = lWithGallery();
  file.volumes.push({ id: "inner", kind: "prism", plan: { polygon: [[2, 2], [8, 2], [8, 8], [2, 8]] }, z: [1, 5], ev: "seen: photo p4" });
  const mesh = massing(file, lNow());
  assert.deepEqual(mesh.report.not_drawn, [{ id: "inner", why: "inside other volumes: no face of it is on the solid's outside" }]);
  assert.ok(!mesh.source.includes("inner"));
});

test("massing: volumes meeting only along an edge are refused, naming where", () => {
  const file = lWithGallery();
  file.volumes = [
    { id: "low", kind: "prism", plan: { polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] }, z: [0, 5], ev: "seen: p1" },
    { id: "high", kind: "prism", plan: { polygon: [[10, 0], [20, 0], [20, 10], [10, 10]] }, z: [5, 9], ev: "seen: p1" },
  ];
  assert.throws(() => massing(file, lNow()), /w900200: the volumes do not make one closed solid \(they meet along an edge only, which this generator cannot draw\): at u 10, v [0-9.]+, height 4\.2 m, an edge of 4 triangles \(low, high\)/);
});

test("massing: a file that does not fit its outline is not drawn", () => {
  const now = blockNow();
  now.members = [];
  const building = readBuildingFile(blockWithTower(), "made-up.json");
  assert.throws(() => buildingMassing(building, fitCheck(building, now)), /w900100: not drawn: the fit check failed: .*w900101/);
});

// The faults the checks must catch, planted on both cases' solids.

// The vertex of `mesh` at frame point [u, v] and height h (within 1 mm).
const vertexAt = (mesh, [u, v, h]) => {
  const k = mesh.positions.findIndex((p) => Math.abs(p[0] - u) < 1e-3 && Math.abs(p[1] - v) < 1e-3 && Math.abs(p[2] - h) < 1e-3);
  assert.ok(k >= 0, `no vertex at ${u}, ${v}, ${h}`);
  return k;
};
const withTriangles = (mesh, triangles) => ({ positions: mesh.positions, triangles });
// Meshes drawn together, each closed on its own.
const joined = (meshes) => {
  const positions = [];
  const triangles = [];
  for (const mesh of meshes) {
    triangles.push(...mesh.triangles.map((t) => t.map((k) => k + positions.length)));
    positions.push(...mesh.positions);
  }
  return { positions, triangles };
};

const FAULTS = [
  {
    name: "a face drawn twice (a roof triangle repeated)",
    plant: (mesh, c) => {
      const roof = mesh.triangles.findIndex((t) => t.every((k) => mesh.positions[k][2] === c.base + c.roof));
      return withTriangles(mesh, [...mesh.triangles, mesh.triangles[roof]]);
    },
    closed: false, coplanar: false,
  },
  {
    name: "one volume a closed solid of its own on the rest (the faces where they touch drawn twice, facing each other)",
    plant: (mesh, c) => joined(c.split(c.file()).map((file) => massing(file, c.now()))),
    closed: true, coplanar: false,
  },
  {
    name: "every volume a closed solid of its own (also sharing edges, so four faces meet on them)",
    plant: (mesh, c) => joined(c.file().volumes.map((volume) => massing({ ...c.file(), volumes: [volume] }, c.now()))),
    closed: false, coplanar: false,
  },
  {
    name: "a missing end wall",
    plant: (mesh) => withTriangles(mesh, mesh.triangles.filter((t) => !t.every((k) => Math.abs(mesh.positions[k][0]) < 1e-6))),
    closed: false, coplanar: true,
  },
  {
    name: "a hidden face left in (a wall where two volumes meet)",
    plant: (mesh, c) => {
      const [a, b, low, high] = c.hidden;
      const corners = [[a[0], a[1], c.base + low], [b[0], b[1], c.base + low], [b[0], b[1], c.base + high], [a[0], a[1], c.base + high]].map((p) => vertexAt(mesh, p));
      return withTriangles(mesh, [...mesh.triangles, [corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]]);
    },
    closed: false, coplanar: true,
  },
];
// Per case: a roof's height, a hidden wall ([u, v] to [u, v], from and to
// heights), and the file split into the rest and one volume alone.
const PLANTED = [
  {
    ...CASES[0], roof: 9, hidden: [[45, 0], [75, 0], 0, 9], // the block's front wall behind the centre block
    split: (file) => {
      const tower = file.volumes[2];
      return [{ ...file, volumes: [file.volumes[0], file.volumes[1], { ...tower, stages: tower.stages.slice(0, -1) }] }, { ...file, volumes: [{ ...tower, stages: tower.stages.slice(-1) }] }];
    },
  },
  {
    ...CASES[1], roof: 7, hidden: [[40, 15], [15, 15], 3, 6], // the south wing's wall behind the gallery
    split: (file) => [{ ...file, volumes: file.volumes.slice(0, 2) }, { ...file, volumes: file.volumes.slice(2) }],
  },
];

for (const c of PLANTED) {
  for (const fault of FAULTS) {
    test(`checks on ${c.name}: ${fault.name} is caught (closed ${fault.closed ? "passes" : "fails"}, coplanar ${fault.coplanar ? "passes" : "fails"})`, () => {
      const broken = fault.plant(massing(c.file(), c.now()), c);
      assert.equal(closedSolidFaults(broken).length === 0, fault.closed, closedSolidFaults(broken).join("; "));
      assert.equal(coplanarOverlapFaults(broken).length === 0, fault.coplanar, coplanarOverlapFaults(broken).join("; "));
    });
  }
}

for (const c of PLANTED) {
  test(`checks on ${c.name}: one shell inside out among outward ones is not closed, though the whole volume is positive`, () => {
    const [rest, alone] = c.split(c.file()).map((file) => massing(file, c.now()));
    const flipped = { positions: alone.positions, triangles: alone.triangles.map(([a, b, d]) => [a, d, b]) };
    const broken = joined([rest, flipped]);
    assert.ok(signedVolume(broken) > 0);
    assert.match(closedSolidFaults(broken).join("\n"), new RegExp(`inside out: shell 2 of 2 \\(its first triangle ${rest.triangles.length},`));
  });
}

test("checks: neither check alone catches all the planted faults; both together do", () => {
  assert.ok(FAULTS.some((f) => f.closed) && FAULTS.some((f) => f.coplanar));
  assert.ok(FAULTS.every((f) => !f.closed || !f.coplanar));
});

test("checks: a degenerate triangle is refused, naming it, not dropped", () => {
  const mesh = massing(lWithGallery(), lNow());
  const [a, b] = mesh.triangles[0];
  const broken = withTriangles(mesh, [...mesh.triangles, [a, b, a]]);
  assert.match(closedSolidFaults(broken).join("\n"), new RegExp(`triangle ${mesh.triangles.length} is degenerate`));
  const flat = { positions: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0]], triangles: [[0, 1, 2]] };
  assert.match(closedSolidFaults(flat).join("\n"), /triangle 0 is degenerate \(area 0 m²\)/);
});

test("checks: a solid turned inside out is not closed", () => {
  const mesh = massing(lWithGallery(), lNow());
  const inside = withTriangles(mesh, mesh.triangles.map(([a, b, c]) => [a, c, b]));
  assert.match(closedSolidFaults(inside).join("\n"), /inside out: shell 1 of 1 \(its first triangle 0, at [-0-9., ]+\): its volume is -7965/);
});

test("checks: one triangle turned over is not closed (its edges run the same way as its neighbours')", () => {
  const mesh = massing(blockWithTower(), blockNow());
  const [a, b, c] = mesh.triangles[5];
  const broken = withTriangles(mesh, mesh.triangles.map((t, k) => (k === 5 ? [a, c, b] : t)));
  assert.match(closedSolidFaults(broken).join("\n"), /an edge run the same way by both its triangles/);
});
