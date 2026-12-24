// A building file's surfaces (docs/BUILDINGS.md, Colours): one way, a
// palette swatch (`swatch`, pipeline/kit/palette.json) on a prism, a stack,
// a stage or a solid, and on a free solid's named triangle ranges
// (`parts`); a surface naming none is massing.default's (the rule plain
// boxes take: assets/materials.json building). A `colour`, `roughness` or
// `metallic` anywhere in the file is refused with its reason. Read and
// refused failing closed, and carried by the build into the tiles' solid
// section as one group per swatch, near and far. Made-up buildings only
// (tests/fixtures/world-place.mjs BUILDING_FILE,
// tests/fixtures/building-files.mjs).

import assert from "node:assert/strict";
import test from "node:test";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { DEFAULT_SWATCH, buildingPlans, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { buildingMassing } from "../pipeline/lib/building-massing.mjs";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { blockNow, blockWithTower, wheelOnly } from "./fixtures/building-files.mjs";
import { BUILDING_FILE, BUILDING_FILE_WAYS } from "./fixtures/world-place.mjs";

const NOW = { map_id: "w200", snapshot: "unknown", outline: BUILDING_FILE_WAYS[0].points.slice(0, -1), members: ["w201", "w202", "w203"], stands_on: "ground" };
const hex = (rgb) => `#${rgb.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
const swatch = (id) => PALETTE.swatches.find((s) => s.id === id);
const refused = (file, pattern) => assert.throws(() => readBuildingFile(file, "made-up.json"), (error) => {
  assert.match(error.message, /^made-up\.json: /u, "the refusal names the file");
  assert.match(error.message, pattern);
  return true;
});
const drawn = (raw) => {
  const building = readBuildingFile(raw, "the file");
  const fit = fitCheck(building, NOW);
  return { building, fit, massing: buildingMassing(building, fit), solids: buildingFileSolids(raw, building, fit) };
};
// The fixture's file naming no swatch anywhere.
const unnamed = () => {
  const raw = BUILDING_FILE();
  for (const volume of raw.volumes) {
    delete volume.swatch;
    delete volume.parts;
    for (const stage of volume.stages ?? []) delete stage.swatch;
  }
  return raw;
};
// Per triangle of a solid of the tiles' section, its group's swatch.
const perTriangle = (solid) => solid.groups.flatMap((g) => g.triangles.map(() => g.swatch));

test("the default surface is massing.default, a textured swatch of the palette (the plain boxes' set)", () => {
  assert.equal(DEFAULT_SWATCH, "massing.default");
  assert.ok(swatch(DEFAULT_SWATCH), "massing.default is in the palette");
});

test("swatches are read on a prism, a stack, a stage, a solid and a solid's part, each in the palette's colour, roughness and metallic; a stage's own wins over its stack's; a surface naming none is massing.default's", () => {
  const file = blockWithTower();
  file.volumes[0].swatch = "brick.1";
  file.volumes[2].swatch = "stone_terracotta.1";
  file.volumes[2].stages[4].swatch = "glass.4";
  const building = readBuildingFile(file, "made-up.json");
  const plans = buildingPlans(building, fitCheck(building, blockNow()));
  const as = (id) => [id, swatch(id).colour, swatch(id).roughness, swatch(id).metallic];
  assert.deepEqual(plans.map((p) => [p.id, p.swatch, p.colour, p.roughness, p.metallic]), [
    ["range", ...as("brick.1")], ["centre", ...as(DEFAULT_SWATCH)],
    ...["shaft", "band", "cornice", "upper"].map((s) => [`tower/${s}`, ...as("stone_terracotta.1")]), ["tower/lantern", ...as("glass.4")],
  ]);
  const wheel = wheelOnly();
  wheel.volumes[0].swatch = "metal_sheet.1";
  wheel.volumes[0].parts = [{ id: "hub", swatch: "smooth_panel.5", ranges: [[0, 12]] }, { id: "cars", swatch: "painted_smooth.7", ranges: [[12, 72], [84, 72]] }];
  const solid = readBuildingFile(wheel, "made-up.json").volumes[0];
  assert.deepEqual([solid.swatch, solid.colour, solid.roughness, solid.metallic], as("metal_sheet.1"));
  assert.deepEqual(solid.parts.map((p) => [p.id, p.swatch, p.colour, p.roughness, p.metallic]), [["hub", ...as("smooth_panel.5")], ["cars", ...as("painted_smooth.7")]]);
  const plain = readBuildingFile(wheelOnly(), "made-up.json").volumes[0];
  assert.deepEqual([plain.swatch, plain.colour, plain.roughness, plain.metallic], as(DEFAULT_SWATCH));
});

test("refused: a colour, roughness or metallic anywhere in the file (one way: a swatch), naming the file, the path, the volume and the reason", () => {
  const reason = (field) => `a building file names a palette swatch for a surface \\(swatch, docs/BUILDINGS\\.md, Colours\\), never a ${field} of its own`;
  for (const [field, value] of [["colour", "#8a6f5a"], ["roughness", 0.5], ["metallic", 0]]) {
    const prism = blockWithTower();
    prism.volumes[0][field] = value;
    refused(prism, new RegExp(`^made-up\\.json: volumes\\[0\\]\\.${field}: range: ${reason(field)}$`, "u"));
    const stack = blockWithTower();
    stack.volumes[2][field] = value;
    refused(stack, new RegExp(`volumes\\[2\\]\\.${field}: tower: ${reason(field)}$`, "u"));
    const stage = blockWithTower();
    stage.volumes[2].stages[1][field] = value;
    refused(stage, new RegExp(`volumes\\[2\\]\\.stages\\[1\\]\\.${field}: tower/band: ${reason(field)}$`, "u"));
    const solid = wheelOnly();
    solid.volumes[0][field] = value;
    refused(solid, new RegExp(`volumes\\[0\\]\\.${field}: wheel: ${reason(field)}$`, "u"));
    const part = wheelOnly();
    part.volumes[0].parts = [{ id: "hub", swatch: "brick.0", [field]: value, ranges: [[0, 12]] }];
    refused(part, new RegExp(`volumes\\[0\\]\\.parts\\[0\\]\\.${field}: wheel/hub: ${reason(field)}$`, "u"));
    // In place of a swatch, too.
    const alone = wheelOnly();
    alone.volumes[0].parts = [{ id: "hub", [field]: value, ranges: [[0, 12]] }];
    refused(alone, new RegExp(`volumes\\[0\\]\\.parts\\[0\\]\\.${field}: wheel/hub: ${reason(field)}$`, "u"));
  }
});

test("refused: a swatch the palette lacks or not a string, naming the file, the path and the volume", () => {
  for (const bad of ["brick.9", "Brick.0", "", 7, null, ["brick.0"]]) {
    const prism = blockWithTower();
    prism.volumes[0].swatch = bad;
    refused(prism, /^made-up\.json: volumes\[0\]\.swatch: range: .* is not a swatch of pipeline\/kit\/palette\.json$/u);
  }
  const stage = blockWithTower();
  stage.volumes[2].stages[1].swatch = "red";
  refused(stage, /volumes\[2\]\.stages\[1\]\.swatch: tower\/band: "red" is not a swatch of pipeline\/kit\/palette\.json/u);
  const stack = blockWithTower();
  stack.volumes[2].swatch = "brick";
  refused(stack, /volumes\[2\]\.swatch: tower: "brick" is not a swatch/u);
  const solid = wheelOnly();
  solid.volumes[0].swatch = "roof.7";
  refused(solid, /volumes\[0\]\.swatch: wheel: "roof\.7" is not a swatch/u);
  const part = wheelOnly();
  part.volumes[0].parts = [{ id: "hub", swatch: "glass.9", ranges: [[0, 12]] }];
  refused(part, /volumes\[0\]\.parts\[0\]\.swatch: wheel\/hub: "glass\.9" is not a swatch/u);
});

test("refused: a solid's named ranges outside the solid, overlapping, empty, or malformed, naming the file, the volume and the reason", () => {
  const wheel = (parts) => {
    const file = wheelOnly();
    file.volumes[0].parts = parts;
    return file;
  };
  const n = wheelOnly().volumes[0].triangles.length; // 168: 14 boxes of 12
  const hub = { id: "hub", swatch: "smooth_panel.5", ranges: [[0, 12]] };
  refused(wheel([{ ...hub, ranges: [[160, 12]] }]), new RegExp(`volumes\\[0\\]\\.parts\\[0\\]\\.ranges\\.0: wheel/hub: triangles 160 to 171 are not all the solid's \\(it has ${n}: 0 to ${n - 1}\\)`, "u"));
  // The solid's last triangle is n - 1: a range ending there is read; one past it, refused.
  readBuildingFile(wheel([{ ...hub, ranges: [[n - 1, 1]] }]), "made-up.json");
  refused(wheel([{ ...hub, ranges: [[n - 1, 2]] }]), new RegExp(`parts\\[0\\]\\.ranges\\.0: wheel/hub: triangles ${n - 1} to ${n} are not all the solid's \\(it has ${n}: 0 to ${n - 1}\\)`, "u"));
  refused(wheel([{ ...hub, ranges: [[n, 1]] }]), new RegExp(`parts\\[0\\]\\.ranges\\.0: wheel/hub: triangles ${n} to ${n} are not all the solid's`, "u"));
  refused(wheel([{ ...hub, ranges: [[-1, 2]] }]), /parts\[0\]\.ranges\.0: wheel\/hub: \[-1, 2\] is not \[first, count\]/u);
  refused(wheel([{ ...hub, ranges: [[0, 0]] }]), /parts\[0\]\.ranges\.0: wheel\/hub: \[0, 0\] is not \[first, count\]/u);
  refused(wheel([{ ...hub, ranges: [[0.5, 2]] }]), /parts\[0\]\.ranges\.0: wheel\/hub: \[0\.5, 2\] is not \[first, count\]/u);
  refused(wheel([{ ...hub, ranges: [[0, 2, 3]] }]), /parts\[0\]\.ranges\.0: wheel\/hub: \[0, 2, 3\] is not \[first, count\]/u);
  refused(wheel([{ ...hub, ranges: [] }]), /parts\[0\]\.ranges: wheel\/hub: not a list of at least one \[first, count\]/u);
  // Overlapping: within one part, and across two.
  refused(wheel([{ ...hub, ranges: [[0, 12], [11, 2]] }]), /parts\[0\]\.ranges\.1: wheel\/hub: triangles 11 to 12 overlap triangles 0 to 11 of wheel\/hub: a triangle has one surface/u);
  refused(wheel([hub, { id: "post", swatch: "metal_sheet.3", ranges: [[156, 12], [5, 1]] }]), /parts\[1\]\.ranges\.1: wheel\/post: triangles 5 to 5 overlap triangles 0 to 11 of wheel\/hub: a triangle has one surface/u);
  // An empty list, two parts of one id, a part with no swatch, an unknown field, parts on a prism.
  refused(wheel([]), /volumes\[0\]\.parts: wheel: not a list of at least one part/u);
  refused(wheel([hub, { ...hub, ranges: [[12, 1]] }]), /volumes\[0\]\.parts\[1\]\.id: "hub" names two parts/u);
  refused(wheel([{ id: "hub", ranges: [[0, 12]] }]), /volumes\[0\]\.parts\[0\]\.swatch: missing/u);
  refused(wheel([{ ...hub, shade: "#000000" }]), /volumes\[0\]\.parts\[0\]\.shade: unknown field/u);
  refused(wheel([{ ...hub, id: "Hub" }]), /volumes\[0\]\.parts\[0\]\.id: "Hub" is not an id/u);
  refused(wheel({ hub }), /volumes\[0\]\.parts: wheel: not a list of at least one part/u);
  const prism = blockWithTower();
  prism.volumes[0].parts = [hub];
  refused(prism, /volumes\[0\]\.parts: unknown field/u);
  const stage = blockWithTower();
  stage.volumes[2].stages[0].parts = [hub];
  refused(stage, /volumes\[2\]\.stages\[0\]\.parts: unknown field/u);
});

test("a file naming no swatch is drawn in massing.default, near and far: one group in its colour, roughness and metallic", () => {
  const { massing, solids } = drawn(unnamed());
  const s = swatch(DEFAULT_SWATCH);
  for (const solid of [solids.near, solids.far]) {
    assert.deepEqual(solid.groups.map((g) => [g.swatch, hex(g.colour), g.roughness, g.metallic]), [[DEFAULT_SWATCH, s.colour, s.roughness, s.metallic]]);
  }
  assert.equal(solids.near.groups[0].triangles.length, massing.triangles.length);
});

test("near: one group per swatch, each triangle in the swatch of the part it is drawn for; a solid's named ranges in theirs, the rest of it in its own", () => {
  const raw = BUILDING_FILE();
  const { building, massing, solids } = drawn(raw);
  // The fixture's swatches: block, front, the tower (its lantern its own), the spire (two of its triangles a named part); bridge and east none.
  const swatchOf = { block: "brick.1", front: "stone_terracotta.2", bridge: DEFAULT_SWATCH, east: DEFAULT_SWATCH, "tower/shaft": "stone_terracotta.1", "tower/band": "stone_terracotta.1", "tower/cornice": "stone_terracotta.1", "tower/upper": "stone_terracotta.1", "tower/lantern": "painted_smooth.9", spire: "metal_sheet.3" };
  const spire = building.volumes.find((v) => v.id === "spire");
  assert.deepEqual(spire.parts.map((p) => [p.id, p.swatch, p.ranges]), [["gilded", "glass.3", [[3, 1], [1, 1]]]]);
  const firstSpire = massing.source.indexOf("spire");
  const expected = massing.source.map((s, k) => (s === "spire" && [1, 3].includes(k - firstSpire) ? "glass.3" : swatchOf[s]));
  // The groups in order of their swatch's first triangle; the triangles in massing order within each.
  const order = [...new Set(expected)];
  assert.deepEqual(solids.near.groups.map((g) => g.swatch), order);
  assert.deepEqual(solids.near.groups.map((g) => hex(g.colour)), order.map((id) => swatch(id).colour));
  assert.deepEqual(solids.near.groups.map((g) => g.triangles), order.map((id) => massing.triangles.filter((t, k) => expected[k] === id)));
  assert.deepEqual(massing.swatch, expected);
  assert.deepEqual(massing.colour, expected.map((id) => swatch(id).colour));
  // Every part listed with the swatch and colour it is drawn in.
  assert.deepEqual(Object.fromEntries(solids.parts.map((p) => [p.id, p.swatch])), swatchOf);
  assert.deepEqual(Object.fromEntries(solids.parts.map((p) => [p.id, p.colour])), Object.fromEntries(Object.entries(swatchOf).map(([id, s]) => [id, swatch(s).colour])));
  assert.deepEqual(solids.parts.find((p) => p.id === "spire").ranges, [{ id: "gilded", swatch: "glass.3", colour: swatch("glass.3").colour, triangles: 2 }]);
  assert.deepEqual(solids.colours, { near: [...new Set(order.map((id) => swatch(id).colour))], far: [...new Set(solids.far.groups.map((g) => hex(g.colour)))] });
});

// The swatches of a solid's flat triangles at `height` over the base whose middle lies between x0 and x1 (world x).
const flatAt = (solid, height, x0, x1) => {
  const swatches = perTriangle(solid);
  const found = solid.groups.flatMap((g) => g.triangles).map((t, k) => [t.map((i) => solid.positions[i]), swatches[k]])
    .filter(([p]) => p.every((q) => Math.abs(q[1] - 22 - height) < 1e-9) && (p[0][0] + p[1][0] + p[2][0]) / 3 > x0 && (p[0][0] + p[1][0] + p[2][0]) / 3 < x1);
  assert.ok(found.length > 0, `a flat triangle at ${height} m between x ${x0} and ${x1}`);
  return [...new Set(found.map(([, c]) => c))];
};

test("far: the prisms and stacks in their swatches, a free solid's stand-in in the solid's own (its named ranges not drawn there)", () => {
  const { solids } = drawn(BUILDING_FILE());
  // The spire's stand-in: the box from 9 to 13 m over x 108 to 112, its top in the spire's swatch.
  assert.deepEqual(flatAt(solids.far, 13, 107, 113), ["metal_sheet.3"]);
  assert.ok(!perTriangle(solids.far).includes("glass.3"), "a named range is not drawn far");
  // The lantern's top at 58 m in the lantern's swatch, the block's roof at 9 m in the block's.
  assert.deepEqual(flatAt(solids.far, 58, 55, 65), ["painted_smooth.9"]);
  assert.deepEqual(flatAt(solids.far, 9, 40, 55), ["brick.1"]);
  // Near, the same roofs alike.
  assert.deepEqual(flatAt(solids.near, 58, 55, 65), ["painted_smooth.9"]);
  assert.deepEqual(flatAt(solids.near, 9, 40, 55), ["brick.1"]);
  // A solid naming no swatch of its own: its stand-in in the default, whatever its ranges say.
  const plainSpire = BUILDING_FILE();
  delete plainSpire.volumes.find((v) => v.id === "spire").swatch;
  assert.deepEqual(flatAt(drawn(plainSpire).solids.far, 13, 107, 113), [DEFAULT_SWATCH]);
});

test("a face two parts both decide (a shared wall) takes the first one's swatch and source in file order, whatever their evidence marks; invented when either is", () => {
  // Two prisms on the same footprint half, the second 0 to 9 m as the first: every face decided by both.
  const make = (secondEv) => {
    const raw = unnamed();
    raw.volumes = [
      { id: "first", kind: "prism", plan: { footprint: { u: [null, null], v: [0, null] } }, z: [0, 9], swatch: "brick.0", ev: "measured: survey roof (made up)" },
      { id: "second", kind: "prism", plan: { footprint: { u: [null, null], v: [0, null] } }, z: [0, 9], swatch: "brick.1", ev: secondEv },
    ];
    return drawn(raw);
  };
  for (const ev of ["measured: survey roof (made up)", "guess: nothing shows it (made up)"]) {
    const { massing, solids } = make(ev);
    assert.deepEqual(solids.near.groups.map((g) => g.swatch), ["brick.0"], ev);
    // The face's source agrees with its swatch: the first part, so the parts' triangle counts (todo.json) agree too.
    assert.deepEqual([...new Set(massing.source)], ["first"], ev);
    assert.deepEqual(solids.parts.map((p) => [p.id, p.triangles]), [["first", massing.triangles.length], ["second", 0]], ev);
  }
  // Marked invented when either part is.
  assert.ok(make("guess: nothing shows it (made up)").massing.state.every((x) => x === "invented"));
  assert.ok(make("measured: survey roof (made up)").massing.state.every((x) => x === "measured"));
});

test("a swatch carries no evidence mark and changes no mark or state", () => {
  const raw = BUILDING_FILE();
  raw.volumes[0].swatch = "brick.4";
  const { building, massing } = drawn(raw);
  assert.ok(![...building.marks.keys()].some((at) => at.includes("swatch")), "no mark for it");
  assert.deepEqual(massing.state, drawn(BUILDING_FILE()).massing.state);
});

test("todo.json's colours stay one entry per colour, in the order of first use, when two swatches share a colour (brick.5 and stone_terracotta.0, both #f2f0eb)", () => {
  assert.equal(swatch("brick.5").colour, swatch("stone_terracotta.0").colour);
  const raw = BUILDING_FILE();
  raw.volumes.find((v) => v.id === "east").swatch = "brick.5";
  raw.volumes.find((v) => v.id === "bridge").swatch = "stone_terracotta.0";
  const { solids } = drawn(raw);
  const groups = solids.near.groups.map((g) => hex(g.colour));
  assert.ok(groups.length > new Set(groups).size, "two groups share a colour");
  assert.deepEqual(solids.colours.near, [...new Set(groups)]);
  assert.deepEqual(solids.colours.far, [...new Set(solids.far.groups.map((g) => hex(g.colour)))]);
});
