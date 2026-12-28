// Street objects (docs/CHUNK_FORMAT.md, Street objects; pipeline/lib/street-objects.mjs): the one
// kind table, the variant each tag or palette entry picks, the position
// checks in their order, the heading rules and their evidence, on made-up
// plan geometry (metres east and north, no real place). The build's use of
// them, the tile section and the library are in
// tests/street-objects-build.test.mjs and tests/object-models.test.mjs.

import assert from "node:assert/strict";
import test from "node:test";

import { OBJECT_KINDS, objectKind } from "../pipeline/lib/object-kinds.mjs";
import { FLAGS, chooseVariant, headingUnits, judgeObjects, readDirection } from "../pipeline/lib/street-objects.mjs";

const box = (x0, y0, x1, y1) => [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]];
const point = (id, at, tags) => ({ id, at, tags });

// A made-up street scene: a two-way street along y 60 (6 m), a divided
// street along y 100 and 108 (two 6 m one-way carriageways, a 2 m median
// between y 103 and 105), a footway along y 50, a building, a pond, a
// deck, and a palette area in the east; everything in one quarter "q"
// (x -100 to 100, y 0 to 200) but x below -100, outside the cells built.
const SCENE = () => {
  const ways = [
    { key: "w1", line: [[-90, 60], [90, 60]], vehicle: true, width_m: 6 },
    { key: "w2", line: [[-90, 100], [90, 100]], vehicle: true, width_m: 6 },
    { key: "w3", line: [[90, 108], [-90, 108]], vehicle: true, width_m: 6 },
    { key: "w4", line: [[-90, 50], [90, 50]], vehicle: false, width_m: 2 },
  ];
  const ribbon = ({ line: [[x0, y], [x1]], width_m }) => box(Math.min(x0, x1), y - width_m / 2, Math.max(x0, x1), y + width_m / 2);
  return {
    quarterAt: ([x, y]) => (x >= -100 && x < 100 && y >= 0 && y < 200 ? { name: "q", code: "C" } : null),
    buildings: [{ key: "w10", shape: box(30, 70, 45, 85) }],
    pieces: [], openings: [],
    water: [{ key: "w11", shape: box(-60, 70, -40, 90) }],
    seaAt: () => null,
    shores: [],
    decks: [{ key: "w12", shape: box(59, 20, 61, 40) }],
    carriageways: ways.filter((w) => w.vehicle).map((w) => ({ key: w.key, shape: ribbon(w) })),
    ways,
    palette: [{ name: "east-end", shape: box(70, 55, 95, 115), choices: { street_lamp: "L2", fire_hydrant: "ochre" } }],
  };
};
const judge = (points, scene = SCENE()) => judgeObjects(points, scene);
const only = (result, id) => result.drawn.find((o) => o.id === id) ?? result.listed.find((o) => o.id === id) ?? null;

test("the one kind table: each kind its map tags; the three with models first (their tile index), the others listed by kind, the tree added last; an unknown point no kind", () => {
  assert.deepEqual(OBJECT_KINDS.slice(0, 3).map((k) => [k.kind, k.model]), [["street_lamp", true], ["bench", true], ["fire_hydrant", true]]);
  assert.ok(OBJECT_KINDS.slice(3, -1).every((k) => k.model === false));
  // The tree, added after them (a kind's index never changes), drawn by the species studies.
  assert.deepEqual([OBJECT_KINDS.at(-1).kind, OBJECT_KINDS.at(-1).model], ["tree", "study"]);
  assert.equal(new Set(OBJECT_KINDS.map((k) => k.kind)).size, OBJECT_KINDS.length);
  const kindOf = (tags) => objectKind(tags)?.kind ?? null;
  assert.equal(kindOf({ highway: "street_lamp" }), "street_lamp");
  assert.equal(kindOf({ amenity: "bench" }), "bench");
  assert.equal(kindOf({ emergency: "fire_hydrant" }), "fire_hydrant");
  // What classify.mjs FURNITURE_CLASSES held, every one still a kind.
  for (const [tags, kind] of [[{ amenity: "waste_basket" }, "waste_basket"], [{ amenity: "bicycle_parking" }, "bicycle_parking"], [{ barrier: "bollard" }, "bollard"],
    [{ amenity: "drinking_water" }, "drinking_water"], [{ leisure: "picnic_table" }, "picnic_table"], [{ amenity: "post_box" }, "post_box"]]) assert.equal(kindOf(tags), kind);
  // Poles, speed bumps, traffic signs, traffic lights, bus stops, boards, cabinets.
  for (const [tags, kind] of [[{ power: "pole" }, "utility_pole"], [{ traffic_calming: "bump" }, "traffic_calming"], [{ traffic_sign: "US:R1" }, "traffic_sign"],
    [{ highway: "stop" }, "traffic_sign"], [{ highway: "give_way" }, "traffic_sign"], [{ highway: "traffic_signals" }, "traffic_signals"], [{ highway: "bus_stop" }, "bus_stop"],
    [{ tourism: "information", information: "board" }, "information_board"], [{ tourism: "information", information: "map" }, "information_board"], [{ man_made: "street_cabinet" }, "street_cabinet"]]) assert.equal(kindOf(tags), kind, JSON.stringify(tags));
  // A tree: its kind (placed from the place's tree list, never from the map's points directly: derive-trees.mjs treePoints).
  assert.equal(kindOf({ natural: "tree" }), "tree");
  // Unknown: a camera, an information office, nothing.
  for (const tags of [{ man_made: "surveillance" }, { tourism: "information", information: "office" }, {}]) assert.equal(kindOf(tags), null, JSON.stringify(tags));
  // Every modelled kind states its radius, its tile levels and a default variant.
  for (const k of OBJECT_KINDS.filter((x) => x.model)) {
    assert.ok(k.radius_m > 0 && k.draw_m > 0, k.kind);
    assert.ok(k.variants.length > 0 && k.variants.some((v) => v.default), k.kind);
  }
  assert.deepEqual(OBJECT_KINDS.slice(0, 3).map((k) => k.levels), [[0, 1], [0], [0]]);
});

test("variants: a tag that names one wins, then the place's palette, then the default, listed as a guess", () => {
  const lamp = objectKind({ highway: "street_lamp" });
  const pick = (kind, tags, palette = null) => {
    const v = chooseVariant(kind, tags, palette);
    return [v.variant, v.form];
  };
  assert.deepEqual(pick(lamp, { highway: "street_lamp", lamp_mount: "bent_mast" }), ["L1", "tag"]);
  assert.deepEqual(pick(lamp, { highway: "street_lamp", lamp_mount: "bent_mast" }, "L2"), ["L1", "tag"]);
  assert.deepEqual(pick(lamp, { highway: "street_lamp", lamp_mount: "straight_mast" }, "L2"), ["L2", "palette"]);
  // A form the map names but no model draws: L1, its form a guess, the reason said.
  const straight = chooseVariant(lamp, { highway: "street_lamp", lamp_mount: "straight_mast" }, null);
  assert.deepEqual([straight.variant, straight.form], ["L1", "guess"]);
  assert.match(straight.why, /lamp_mount=straight_mast/u);
  assert.deepEqual(pick(lamp, { highway: "street_lamp" }), ["L1", "guess"]);
  const hydrant = objectKind({ emergency: "fire_hydrant" });
  assert.deepEqual(pick(hydrant, { emergency: "fire_hydrant" }), ["white", "guess"]);
  assert.deepEqual(pick(hydrant, { emergency: "fire_hydrant" }, "ochre"), ["ochre", "palette"]);
  assert.deepEqual(pick(hydrant, { emergency: "fire_hydrant", colour: "white" }, "ochre"), ["white", "tag"]);
  const bench = objectKind({ amenity: "bench" });
  assert.deepEqual(pick(bench, { amenity: "bench", backrest: "no", material: "wood" }), ["backless_wood", "tag"]);
  assert.deepEqual(pick(bench, { amenity: "bench", backrest: "yes", material: "metal" }), ["back_metal", "tag"]);
  assert.deepEqual(pick(bench, { amenity: "bench", material: "concrete" }), ["concrete", "tag"]);
  assert.deepEqual(pick(bench, { amenity: "bench", backrest: "yes" }), ["back_metal", "guess"]);
  assert.deepEqual(pick(bench, { amenity: "bench" }), ["back_metal", "guess"]);
  // A tag value no variant answers is never quietly overruled:
  // drawn as the palette's or the default variant, a guess, the tag listed.
  const told = (kind, tags, palette = null) => {
    const v = chooseVariant(kind, tags, palette);
    return [v.variant, v.form, v.not_read];
  };
  assert.deepEqual(told(hydrant, { emergency: "fire_hydrant", colour: "red" }, "ochre"), ["ochre", "guess", ["colour=red"]]);
  assert.deepEqual(told(hydrant, { emergency: "fire_hydrant", colour: "red" }), ["white", "guess", ["colour=red"]]);
  assert.deepEqual(told(lamp, { highway: "street_lamp", lamp_mount: "wall" }, "L2"), ["L2", "guess", ["lamp_mount=wall"]]);
  assert.deepEqual(told(lamp, { highway: "street_lamp", lamp_mount: "straight_mast" }), ["L1", "guess", ["lamp_mount=straight_mast"]]);
  assert.deepEqual(told(lamp, { highway: "street_lamp", lamp_mount: "straight_mast" }, "L2"), ["L2", "palette", []]);
  assert.deepEqual(told(bench, { amenity: "bench", material: "stone", backrest: "maybe" }), ["back_metal", "guess", ["backrest=maybe", "material=stone"]]);
  assert.deepEqual(told(hydrant, { emergency: "fire_hydrant" }, "ochre"), ["ochre", "palette", []]);
  // A palette entry naming a variant the kind does not have is refused, naming both.
  assert.throws(() => chooseVariant(lamp, { highway: "street_lamp" }, "L9"), /street_lamp: the palette names L9, which is not one of L1, L2/u);
});

test("direction: degrees or a compass point, else not read (said)", () => {
  assert.equal(readDirection("45"), 45);
  assert.equal(readDirection("NE"), 45);
  assert.equal(readDirection("WSW"), 247.5);
  assert.equal(readDirection("360"), 0);
  // Outside 0 to 360, or not a number or compass point: not read.
  for (const v of ["370", "400", "-30", "forward", "45-90", "", undefined, "north", "45;135", " 90"]) assert.equal(readDirection(v), null, String(v));
  assert.equal(headingUnits(0), 0);
  assert.equal(headingUnits(90), 16384);
  assert.equal(headingUnits(359.999), 0);
  assert.equal(headingUnits(45), 8192);
});

test("drawn where the map puts them: kind, variant, quarter, heading and its evidence by rule", () => {
  const r = judge([
    point("n1", [20, 52.5], { amenity: "bench" }),
    point("n2", [-20, 45], { amenity: "bench", direction: "45", backrest: "no", material: "wood" }),
    point("n3", [-37, 80], { amenity: "bench" }),
    point("n4", [10, 104.5], { highway: "street_lamp", lamp_mount: "bent_mast" }),
    point("n5", [-20, 66], { highway: "street_lamp", lamp_mount: "straight_mast" }),
    point("n6", [50, 64], { emergency: "fire_hydrant" }),
    point("n7", [80, 65], { emergency: "fire_hydrant" }),
    point("n8", [80, 113.5], { highway: "street_lamp" }),
  ]);
  assert.deepEqual(r.listed, []);
  const o = (id) => only(r, id);
  // Beside the footway (2.5 m south; the street 7.5 m): faces it, south; a guess by rule.
  assert.deepEqual([o("n1").kind, o("n1").variant, o("n1").quarter, o("n1").heading_deg, o("n1").evidence.heading, o("n1").flags], ["bench", "back_metal", "q", 180, "guess", FLAGS.heading_guess | FLAGS.form_guess]);
  assert.match(o("n1").heading_from, /faces the way w4, 2\.5 m/u);
  // direction=45: measured, and its form from its tags.
  assert.deepEqual([o("n2").variant, o("n2").heading_deg, o("n2").evidence.heading, o("n2").evidence.form, o("n2").flags], ["backless_wood", 45, "measured", "tag", 0]);
  // By the pond (3 m to its east edge; the nearest way 20 m off): faces the water, west.
  assert.deepEqual([o("n3").heading_deg, o("n3").evidence.heading], [270, "guess"]);
  assert.match(o("n3").heading_from, /faces the water w11, 3 m/u);
  // The lamp on the median (mapped, so drawn): its arm toward the nearer carriageway, w3 (3.5 m north).
  assert.deepEqual([o("n4").variant, o("n4").evidence.form, o("n4").heading_deg], ["L1", "tag", 0]);
  assert.match(o("n4").heading_from, /toward the vehicle road w3, 3\.5 m/u);
  // The straight mast: drawn as L1, its form a guess; its arm toward the street, south.
  assert.deepEqual([o("n5").variant, o("n5").evidence.form, o("n5").heading_deg, o("n5").flags], ["L1", "guess", 180, FLAGS.heading_guess | FLAGS.form_guess]);
  // A hydrant has no heading rule: 0, recorded as a guess; white by default, a guess too; ochre by the palette.
  assert.deepEqual([o("n6").heading_deg, o("n6").evidence.heading, o("n6").variant, o("n6").evidence.form], [0, "guess", "white", "guess"]);
  assert.match(o("n6").heading_from, /no heading rule/u);
  assert.deepEqual([o("n7").variant, o("n7").evidence.form, o("n7").flags], ["ochre", "palette", FLAGS.heading_guess]);
  assert.deepEqual([o("n8").variant, o("n8").evidence.form], ["L2", "palette"]);
  // Sorted by id, positions as mapped (nothing moved).
  assert.deepEqual(r.drawn.map((x) => x.id), ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"]);
  assert.deepEqual(o("n4").at, [10, 104.5]);
});

test("listed and not drawn, each with its reason and map id; the checks in their order; outside the cells built ignored; an unknown point ignored", () => {
  const r = judge([
    point("n20", [37, 77], { amenity: "bench" }),
    point("n21", [0, 59], { emergency: "fire_hydrant" }),
    point("n22", [-50, 80], { emergency: "fire_hydrant" }),
    point("n23", [60, 30], { amenity: "bench" }),
    point("n24", [-80, 30], { amenity: "bench", indoor: "yes" }),
    point("n25", [-70, 30], { amenity: "bench", level: "2" }),
    point("n26", [0, 30], { tourism: "information", information: "board" }),
    point("n27", [5, 30], { man_made: "surveillance" }),
    point("n28", [-150, 30], { amenity: "bench" }),
    // The disc, not only the anchor: 0.5 m north of the street's edge, the bench's 0.9 m radius reaches it.
    point("n29", [-30, 63.5], { amenity: "bench" }),
    // A building over water: the building first.
    point("n30", [-55, 85], { amenity: "bench" }),
    // A building over the street's edge: the building before the carriageway (the order, not only each check).
    point("n31", [-72.5, 62.5], { emergency: "fire_hydrant" }),
    // 0.5 m outside the pond: the bench's 0.9 m disc reaches the water.
    point("n32", [-39.5, 75], { amenity: "bench" }),
    // 1 m outside the pond: drawn.
    point("n33", [-39, 72], { amenity: "bench" }),
  ], { ...SCENE(), buildings: [{ key: "w10", shape: box(30, 70, 45, 85) }, { key: "w13", shape: box(-58, 83, -52, 88) }, { key: "w14", shape: box(-75, 62, -70, 68) }] });
  const reason = (id) => only(r, id)?.reason ?? null;
  assert.deepEqual(["n20", "n21", "n22", "n23", "n24", "n25", "n26", "n29", "n30", "n31", "n32"].map(reason),
    ["inside_building", "on_carriageway", "on_water", "on_deck", "indoor", "indoor", "no_model", "on_carriageway", "inside_building", "inside_building", "on_water"]);
  assert.match(only(r, "n31").why, /w14/u);
  assert.match(only(r, "n20").why, /w10/u);
  assert.match(only(r, "n21").why, /w1/u);
  assert.match(only(r, "n22").why, /w11/u);
  assert.match(only(r, "n23").why, /w12/u);
  assert.match(only(r, "n25").why, /level=2/u);
  assert.equal(only(r, "n26").kind, "information_board");
  assert.equal(only(r, "n27"), null);
  assert.equal(only(r, "n28"), null);
  assert.deepEqual(r.drawn.map((o) => o.id), ["n33"]);
  assert.deepEqual(r.counts.information_board, { drawn: 0, listed: { no_model: 1 } });
  assert.deepEqual(r.counts.bench, { drawn: 1, listed: { inside_building: 2, on_deck: 1, indoor: 2, on_carriageway: 1, on_water: 1 } });
});

test("the sea: what the place's water says at the anchor's disc lists it on_water", () => {
  const r = judge([point("n40", [0, 20], { emergency: "fire_hydrant" }), point("n41", [0, 25], { emergency: "fire_hydrant" })],
    { ...SCENE(), seaAt: ([x, y], radius) => (y - radius < 20.1 ? "the sea (outside the place's land)" : null) });
  assert.deepEqual([only(r, "n40").reason, only(r, "n41").kind], ["on_water", "fire_hydrant"]);
  assert.equal(only(r, "n41").reason, undefined);
  assert.match(only(r, "n40").why, /the sea/u);
});

test("a bench with nothing within reach faces 0, its heading a guess saying so; a direction not read is said and the rule used", () => {
  const r = judge([point("n50", [-90, 190], { amenity: "bench" }), point("n51", [20, 52.5], { amenity: "bench", direction: "forward" })]);
  assert.deepEqual([only(r, "n50").heading_deg, only(r, "n50").evidence.heading], [0, "guess"]);
  assert.match(only(r, "n50").heading_from, /no way within 30 m and no water within 25 m/u);
  assert.deepEqual([only(r, "n51").heading_deg, only(r, "n51").evidence.heading], [180, "guess"]);
  assert.match(only(r, "n51").heading_from, /direction=forward not read/u);
  assert.deepEqual(only(r, "n51").tags_not_read, ["direction=forward"]);
  assert.equal(only(r, "n50").tags_not_read, undefined);
  const far = judge([point("n52", [20, 52.5], { amenity: "bench", direction: "400" })]);
  assert.deepEqual([only(far, "n52").heading_deg, only(far, "n52").evidence.heading, only(far, "n52").tags_not_read], [180, "guess", ["direction=400"]]);
});

test("the place's palette (docs/PLACE.md, object_palette): read; refused naming the entry for an unknown kind, a kind without a model, a variant not its kind's, a name used twice, an area naming no kind", async () => {
  const { validatePlace } = await import("../pipeline/lib/place.mjs");
  const base = { id: "p", display_name: "Made-up", origin: { lon: -30, lat: 40 }, clip_polygon: [[-30, 40], [-29.99, 40], [-29.99, 40.01]], osm: "x.osm", terrain: "x.tif", terrain_grid_m: 1, chunk_size_m: 128, water_level_m: "none" };
  const ring = [[-30, 40], [-29.999, 40], [-29.999, 40.001]];
  const check = (palette) => validatePlace({ ...base, object_palette: palette }, { files: false });
  check([{ name: "a", outline: ring, street_lamp: "L2", fire_hydrant: "ochre" }]);
  check([{ name: "a", outline: ring, wood: { blue_gum: 15.9, monterey_pine: 8.4 } }]);
  for (const [palette, why] of [
    [[{ name: "a", outline: ring, lamp: "L2" }], /object_palette\[0\]\.lamp is not a street object's kind with a model/u],
    [[{ name: "a", outline: ring, waste_basket: "x" }], /object_palette\[0\]\.waste_basket is not a street object's kind with a model/u],
    [[{ name: "a", outline: ring, street_lamp: "L9" }], /object_palette\[0\]\.street_lamp "L9" is not one of its variants \(L1, L2\)/u],
    [[{ name: "a", outline: ring, street_lamp: "L2" }, { name: "a", outline: ring, fire_hydrant: "white" }], /object_palette\[1\]\.name "a" is used twice/u],
    [[{ name: "a", outline: ring }], /object_palette\[0\] names no kind's variant/u],
    [[], /object_palette must be a non-empty array/u],
    ...[{ made_up: 1 }, { blue_gum: 0 }, {}, null].map((wood) => [[{ name: "a", outline: ring, wood }], /object_palette\[0\]\.wood must give kinds of tree their shares/u]),
  ]) assert.throws(() => check(palette), why);
});

test("a piece with solids draws what stands on it; one of ground alone leaves the street's objects standing", () => {
  const hydrant = [{ id: "n900", at: [0, 54], tags: { emergency: "fire_hydrant" } }];
  const on = (solids) => judge(hydrant, { ...SCENE(), pieces: [{ key: "dig", shape: box(-5, 52, 5, 65), solids }] });
  assert.deepEqual(on(1).listed.map((o) => o.reason), ["in_piece"]);
  assert.deepEqual([on(0).listed, on(0).drawn.map((o) => o.id)], [[], ["n900"]]);
});

test("what stands where the ground is cut out is listed: it has nothing to stand on", () => {
  const hydrant = [{ id: "n900", at: [0, 54], tags: { emergency: "fire_hydrant" } }];
  const { drawn, listed } = judge(hydrant, { ...SCENE(), openings: [{ key: "opening:stairs:w5", shape: box(-5, 52, 5, 65) }] });
  assert.deepEqual([drawn, listed.map((o) => o.reason)], [[], ["in_opening"]]);
  assert.match(listed[0].why, /opening:stairs:w5/u);
});

test("a shape whose box the disc is clear of is not read edge by edge", () => {
  const scene = SCENE();
  const read = () => assert.fail("the far building was read");
  scene.buildings.unshift({ key: "far", box: { min_x: 5000, min_y: 5000, max_x: 5010, max_y: 5010 }, shape: { some: read, flatMap: read } });
  const { drawn, listed } = judge([point("n1", [50, 50], { highway: "street_lamp" })], scene);
  assert.equal(drawn.length + listed.length, 1);
});
