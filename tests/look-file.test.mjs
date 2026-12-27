// The look reader and the kit (docs/LOOKS.md): a look is read failing
// closed, naming the file and the path; same_as_body is resolved; material
// and colour words map to one palette swatch or are listed as not drawn.
// Made-up looks only (tests/fixtures/look-outlines.mjs).

import assert from "node:assert/strict";
import { test } from "node:test";

import { CATALOGUE, PALETTE, readLook } from "../pipeline/lib/look-file.mjs";
import { answers, look, zoned } from "./fixtures/look-outlines.mjs";

const FIT = { outline: { lengths_m: [30, 18, 30, 18], turns_deg: [90, 90, 90, 90], e0_bearing_deg: 70 } };
const made = (options = {}) => look({ fit: FIT, ...options });
const refused = (input, pattern) => assert.throws(() => readLook(input, "made-up/look.json"), (e) => {
  assert.match(e.message, /^made-up\/look\.json: /u);
  assert.match(e.message, pattern);
  return true;
});

test("a made-up look reads; same_as_body takes the body's material and colour and swatch", () => {
  const read = readLook(made(), "made-up/look.json");
  assert.equal(read.key.map_id, "w900300");
  assert.deepEqual(read.walls.top, { material: "brick", colour: "red_brick", swatch: "brick.1", from: "same_as_body" });
  assert.deepEqual(read.walls.body, { material: "brick", colour: "red_brick", swatch: "brick.1", from: "picked" });
  assert.equal(read.walls.base.swatch, "stone_terracotta.2");
  assert.deepEqual(read.picks.ground_frontage, ["large_glazing", "blank_wall"]);
  assert.deepEqual(read.not_drawn, []);
});

test("an unknown value id is refused, naming the path", () => {
  refused(made({ overrides: { relief: { pick: ["wavy"] } } }), /parts\[0\]\.answers\.relief\.pick\.0: "wavy" is not a value of relief/u);
  refused(made({ overrides: { wall_colour: { base: { pick: ["beige"] }, body: { pick: ["purple"] }, top: { pick: ["same_as_body"] } } } }), /answers\.wall_colour\.body\.pick\.0: "purple" is not a value of wall_colour/u);
});

test("same_as_body in the body is refused; in the base and top it is resolved", () => {
  refused(made({ overrides: { wall_material: { base: { pick: ["brick"] }, body: { pick: ["same_as_body"] }, top: { pick: ["brick"] } } } }), /answers\.wall_material\.body\.pick\.0: same_as_body is allowed only in the base and top zones/u);
  refused(made({ overrides: { relief: { pick: ["same_as_body"] } } }), /answers\.relief\.pick\.0: "same_as_body" is not a value of relief/u);
});

test("a test palette with a missing glass + red_brick swatch: drawn in the default stone and listed, never a nearest colour", () => {
  const palette = structuredClone(PALETTE);
  palette.wall.glass.red_brick = null;
  palette.wall.brick.green = null;
  const read = readLook(made({ overrides: { wall_material: { base: { pick: ["glass"] }, body: { pick: ["brick"] }, top: { pick: ["same_as_body"] } }, wall_colour: { base: { pick: ["red_brick"] }, body: { pick: ["red_brick"] }, top: { pick: ["same_as_body"] } } } }), "made-up/look.json", { palette });
  assert.equal(read.walls.base.swatch, PALETTE.default);
  assert.deepEqual(read.not_drawn, [{ param: "wall", zones: ["base"], value: "glass + red_brick", reason: "the palette has no swatch for glass in red_brick: the wall is drawn in the default stone (massing.default)" }]);
  // One fact, one line: the same pair in three zones is one entry naming them.
  const all3 = readLook(made({ overrides: { wall_material: { base: { pick: ["brick"] }, body: { pick: ["brick"] }, top: { pick: ["same_as_body"] } }, wall_colour: { base: { pick: ["green"] }, body: { pick: ["green"] }, top: { pick: ["same_as_body"] } } } }), "made-up/look.json", { palette });
  assert.deepEqual(all3.not_drawn.map((n) => [n.value, n.zones]), [["brick + green", ["base", "body", "top"]]]);
});

test("look version 1 is retired (pre-alpha): refused by name; version 2's provenance must be real", () => {
  refused({ ...made(), version: 1 }, /version: 1 is retired \(pre-alpha\): this harness reads look version 2 only/u);
  refused({ ...made(), written: { ...made().written, model: "sonnet via a Claude Code subagent (exact model id to be set by the lead)" } }, /written\.model: "sonnet via a Claude Code subagent .*" is not a model id/u);
  refused({ ...made(), written: { ...made().written, run_record: `sha256:${"0".repeat(64)}` } }, /written\.run_record: a placeholder/u);
  refused({ ...made(), written: { ...made().written, run_record: `sha256:${"a".repeat(64)}` } }, /written\.run_record: a placeholder/u);
});

test("every parameter exactly once; no other; one pick for a one-pick parameter; none, bare and cannot_tell alone", () => {
  const without = answers();
  delete without.ornament;
  const input = made();
  input.parts[0].answers = without;
  refused(input, /answers\.ornament: missing/u);
  refused(made({ overrides: { colour_scheme: { pick: ["none"] } } }), /answers\.colour_scheme: unknown field/u);
  refused(made({ overrides: { relief: { pick: ["flat", "grid"] } } }), /answers\.relief\.pick: relief takes exactly one pick, given 2/u);
  refused(made({ overrides: { projections: { pick: ["none", "awning"] } } }), /answers\.projections\.pick: "none" is never combined with another pick/u);
  refused(made({ overrides: { rooftop_features: { pick: ["cannot_tell", "equipment"] } } }), /answers\.rooftop_features\.pick: "cannot_tell" is never combined with another pick/u);
  refused(made({ overrides: { relief: { pick: ["flat", "flat"] } } }), /answers\.relief\.pick/u);
  refused(made({ overrides: { relief: { pick: ["flat"], note: "a note" } } }), /answers\.relief\.note: a note is allowed only on the family answer/u);
  refused(made({ overrides: { relief: { pick: ["flat"], missing_description: "a thing" } } }), /answers\.relief\.missing_description: unknown field/u);
});

test("the look's frame: format, version, catalogue version, one part covering the outline, seen faces on its edges", () => {
  refused({ ...made(), version: 3 }, /version: 3 is not read/u);
  refused({ ...made(), written: { ...made().written, catalogue: "1.0" } }, /written\.catalogue: catalogue 1\.0, the kit's is 1\.6/u);
  const two = made();
  two.parts.push({ ...two.parts[0], id: "other" });
  refused(two, /parts\[1\]\.covers: a second part covering the outline/u);
  refused(made({ seen: ["e4"] }), /seen_faces\.0: "e4" is not an edge of the 4-edge outline/u);
  refused({ ...made(), colour: "red" }, /colour: unknown field/u);
  refused(made({ extra: { second_part_details: {} } }), /second_part_details: given though second_part is none/u);
});

test("second_part_details and second_part go together: a second part without its details is refused, and details put inside answers are refused (PHP-365)", () => {
  refused(made({ overrides: { second_part: { pick: ["lower_part"] } } }), /second_part_details: missing: second_part is lower_part/u);
  refused(made({ overrides: { second_part_details: { wall_material: { pick: ["brick"] } } } }), /answers\.second_part_details/u);
});

test("the catalogue in the kit holds no map data: no coordinates, map ids or addresses", () => {
  const text = JSON.stringify(CATALOGUE);
  assert.doesNotMatch(text, /-?\d{1,3}\.\d{4,}/u, "a coordinate-like number");
  assert.doesNotMatch(text, /\b[nwr]\d{5,}\b/u, "a map id");
  assert.doesNotMatch(text, /\b\d+ [A-Z][a-z]+ (Street|St|Avenue|Ave)\b/u, "an address");
  assert.equal(CATALOGUE.version, "1.6");
});

// The words whose walls are drawn as measured in photos, not in the catalogue's hex
// (docs/LOOKS.md, The palette). Brick was measured by itself for some of them.
const MEASURED = ["beige", "blue_grey", "brown", "cream", "green", "mid_grey", "red_brick", "tan", "taupe"];
const MEASURED_BRICK = ["beige", "brown", "red_brick", "tan"];
test("the palette: colours (their textures in the game's library: swatch-library.test.mjs), every material and colour word mapped to a swatch of that material or to null; a seed is the word a tone is drawn for", () => {
  const ids = new Map(PALETTE.swatches.map((s) => [s.id, s]));
  assert.equal(ids.size, PALETTE.swatches.length, "swatch ids are unique");
  for (const s of PALETTE.swatches) {
    assert.deepEqual(Object.keys(s).filter((f) => f !== "tile_m").sort(), ["colour", "id", "material", "metallic", "name", "roughness", "seed", "tone"], `${s.id}: its fields (no textures field: the library is the game's; tile_m where its maps were made for it)`);
    assert.match(s.colour, /^#[0-9a-f]{6}$/u, s.id);
    if ("tile_m" in s) assert.ok(Number.isFinite(s.tile_m) && s.tile_m > 0, `${s.id}: tile_m in metres`);
  }
  const param = (id) => CATALOGUE.parameters.find((p) => p.id === id);
  const hex = new Map(param("wall_colour").values.filter((v) => v.hex).map((v) => [v.id, v.hex.toLowerCase()]));
  const walls = Object.entries(PALETTE.wall).filter(([material]) => material !== "glass");
  const measured = new Set(walls.flatMap(([, row]) => MEASURED.map((word) => row[word])));
  for (const s of PALETTE.swatches) if (s.seed && !measured.has(s.id)) assert.equal(s.colour, hex.get(s.seed), `${s.id}: the catalogue's ${s.seed}`);
  for (const word of MEASURED) {
    const drawn = new Map(walls.map(([material, row]) => [material, ids.get(row[word])]));
    for (const [material, s] of drawn) assert.equal(s.seed, word, `${s.id}: ${material} in ${word}`);
    const brick = drawn.get("brick").colour;
    if (MEASURED_BRICK.includes(word)) drawn.delete("brick");
    const tones = new Set([...drawn.values()].map((s) => s.colour));
    assert.equal(tones.size, 1, `${word}: one tone on every wall: ${[...tones]}`);
    if (MEASURED_BRICK.includes(word)) assert.ok(!tones.has(brick), `${word}: brick has a tone of its own`);
    assert.ok(!tones.has(hex.get(word)), `${word}: the measured tone, not the catalogue's`);
  }
  const materials = param("wall_material").values.map((v) => v.id).filter((id) => id !== "same_as_body");
  assert.deepEqual(Object.keys(PALETTE.wall).sort(), [...materials].sort());
  for (const material of materials) {
    assert.deepEqual(Object.keys(PALETTE.wall[material]).sort(), [...hex.keys()].sort(), `${material}: every colour word`);
    for (const [word, id] of Object.entries(PALETTE.wall[material])) {
      assert.ok(ids.has(id), `${material} ${word}: ${id} is a swatch`);
      assert.equal(ids.get(id).material, material === "glass" ? "frame" : material, `${material} ${word}: a swatch of its material`);
    }
  }
  assert.deepEqual(Object.keys(PALETTE.glass).sort(), param("glass_look").values.map((v) => v.id).sort());
  assert.deepEqual(Object.keys(PALETTE.frame).sort(), param("frame_colour").values.map((v) => v.id).sort());
  for (const id of [...Object.values(PALETTE.glass), ...Object.values(PALETTE.frame), PALETTE.roof_default, PALETTE.default]) if (id !== null) assert.ok(ids.has(id), id);
  for (const material of new Set(PALETTE.swatches.map((s) => s.material))) {
    const tones = PALETTE.swatches.filter((s) => s.material === material);
    assert.equal(new Set(tones.map((s) => s.colour)).size, tones.length, `${material}: its tones differ`);
  }
});

// The palette gap (PHP-359, the owner 2026-12-10: "1. Yes"; measured over
// the places' 363 looks, shootouts/2026-12-10-next-200/GAPS-ALL.md): the
// seven most-picked wall pairs with no swatch, 29 buildings drawn in the
// default stone, each get a swatch of their own material seeded by their
// colour word (and its texture set in swatch-library.test.mjs).
const GAP_WALLS = [["wood_siding", "mid_grey"], ["brick", "charcoal"], ["brick", "cream"], ["wood_siding", "charcoal"], ["brick", "light_grey"], ["exposed_concrete", "beige"], ["painted_smooth", "black"]];
const GAP_ROOFS = [["membrane", "terracotta_orange", "roof_membrane.5"], ["metal", "terracotta_orange", "roof_metal.5"], ["metal", "green", "roof_metal.6"]];
test("the seven original wall gaps and the green metal roof all resolve", () => {
  for (const [material, colour] of GAP_WALLS) {
    const id = PALETTE.wall[material][colour];
    const s = PALETTE.swatches.find((x) => x.id === id);
    assert.ok(s, `${material} + ${colour}: a swatch (${id})`);
    assert.deepEqual([s.material, s.seed], [material, colour], `${id}: its material, for ${colour}`);
    assert.equal(s.roughness, PALETTE.swatches.find((x) => x.material === material && x.id !== id).roughness, `${id}: its material's roughness`);
    const read = readLook(made({ overrides: { wall_material: { base: { pick: [material] }, body: { pick: [material] }, top: { pick: ["same_as_body"] } }, wall_colour: { base: { pick: [colour] }, body: { pick: [colour] }, top: { pick: ["same_as_body"] } } } }), "made-up/look.json");
    assert.deepEqual(Object.values(read.walls).map((w) => w.swatch), [id, id, id], `${material} + ${colour}: every zone in ${id}`);
    assert.deepEqual(read.not_drawn, [], `${material} + ${colour}: nothing listed`);
  }
  for (const [material, colour, id] of GAP_ROOFS) {
    assert.equal(PALETTE.roof[material][colour], id, `a ${material} roof in ${colour}`);
    const read = readLook(made({ overrides: { roof_material: { pick: [material] }, roof_colour: { pick: [colour] } } }), "made-up/look.json");
    assert.deepEqual([read.roof.swatch, read.not_drawn], [id, []], `a ${material} roof in ${colour}: drawn in ${id}, nothing listed`);
  }
});

// ---- Round 3: looks per part, and look-format version 2 -----------------

const MEMBER_FIT = { outline: { lengths_m: [16, 16, 16, 16], turns_deg: [90, 90, 90, 90], e0_bearing_deg: 70 }, stands_on: "ground" };
const withMember = (extra = {}) => {
  const input = made();
  input.parts.push({ id: "tower", covers: "w900302", fit: MEMBER_FIT, seen_faces: ["e0"], answers: answers({ window_arrangement: zoned("curtain_wall") }), ...extra });
  return input;
};

test("a look with a part per map member: each its own fit record and seen faces, read and resolved", () => {
  const read = readLook(withMember(), "made-up/look.json");
  assert.deepEqual(read.parts.map((p) => [p.id, p.covers]), [["whole", "outline"], ["tower", "w900302"]]);
  assert.deepEqual(read.parts[1].seen_faces, [0]);
  assert.deepEqual(read.parts[1].picks.window_arrangement, { base: ["curtain_wall"], body: ["curtain_wall"], top: ["curtain_wall"] });
  assert.equal(read.parts[1].fit.outline.lengths_m.length, 4);
  assert.deepEqual(read.parts[0].picks.window_arrangement, { base: ["punched"], body: ["punched"], top: ["punched"] });
  const noFit = withMember();
  delete noFit.parts[1].fit;
  refused(noFit, /parts\[1\]\.fit: missing/u);
  refused(withMember({ seen_faces: ["e7"] }), /parts\[1\]\.seen_faces\.0: "e7" is not an edge of the 4-edge outline/u);
  refused(withMember({ covers: "w900302 " }), /parts\[1\]\.covers: "w900302 " is not "outline" or a map id/u);
  const twice = withMember();
  twice.parts.push({ ...twice.parts[1], id: "tower-2" });
  refused(twice, /parts\[2\]\.covers: w900302 is covered twice/u);
  const outlineWithFit = made();
  outlineWithFit.parts[0].fit = MEMBER_FIT;
  refused(outlineWithFit, /parts\[0\]\.fit: the outline part takes the look's own fit and seen_faces/u);
});

// Version 2 (the owner, 2026-11-28, for the next catalogue): every
// parameter a forced pick, plus an optional better_option saying what
// better value is missing; cannot_tell stays; missing is gone.
const v2 = (overrides = {}) => ({ ...made({ overrides }), version: 2 });

test("look version 2: forced picks with an optional better_option; no missing; requests listed per part, parameter and zone", () => {
  const read = readLook(v2({ roofline: { pick: ["plain_parapet"], better_option: "A stepped brick parapet with a stone coping." }, wall_colour: { base: { pick: ["beige"], better_option: "A pinkish granite." }, body: { pick: ["red_brick"] }, top: { pick: ["same_as_body"] } } }), "made-up/look.json");
  assert.equal(read.version, 2);
  assert.deepEqual(read.requests, [
    { part: "whole", param: "wall_colour", zone: "base", pick: ["beige"], request: "A pinkish granite." },
    { part: "whole", param: "roofline", zone: null, pick: ["plain_parapet"], request: "A stepped brick parapet with a stone coping." },
  ]);
  refused(v2({ roofline: { pick: ["missing"] } }), /answers\.roofline\.pick\.0: version 2 has no "missing": pick the nearest value and say what is missing in better_option/u);
  refused(v2({ roofline: { pick: ["cannot_tell"], better_option: "A thing." } }), /answers\.roofline\.better_option: not with cannot_tell/u);
  refused(v2({ roofline: { pick: ["plain_parapet"], better_option: "" } }), /answers\.roofline\.better_option: not a non-empty string/u);
  assert.deepEqual(readLook(made(), "made-up/look.json").requests, []);
});

test("every swatch carries a roughness and a metallic from 0 to 1 (guesses, said in the palette's note)", () => {
  for (const s of PALETTE.swatches) {
    for (const field of ["roughness", "metallic"]) assert.ok(typeof s[field] === "number" && s[field] >= 0 && s[field] <= 1, `${s.id}.${field}`);
  }
  assert.match(PALETTE.note, /metallic .*guess/u);
  // The treasure-island values (W1 review R4): light mirror glass 0.8, no dark metallic anywhere; frames (a glass wall's spandrels too) painted, 0.
  assert.equal(PALETTE.swatches.find((s) => s.id === "glass.4").metallic, 0.8, "mirror glass");
  assert.deepEqual(PALETTE.swatches.filter((s) => s.metallic > 0).map((s) => s.id), ["glass.4"], "only the mirror glass is metallic");
  assert.equal(PALETTE.swatches.find((s) => s.id === "brick.1").metallic, 0);
});

// ---- PHP-330: a base height given in storeys (catalogue 1.2) --------------
// multi_storey carries a whole count of storeys, `storeys`, from the
// catalogue value's range; nothing else carries one. One way only: there is
// no multi_storey without a count and no count without multi_storey.

const multi = (storeys) => made({ overrides: { base_height: storeys === undefined ? { pick: ["multi_storey"], tall_ground_storey: false } : { pick: ["multi_storey"], storeys, tall_ground_storey: false } } });

test("PHP-330 R1: catalogue 1.2: multi_storey carries a whole storey count in its range; the read look and each part give it as base_storeys", () => {
  assert.equal(CATALOGUE.version, "1.6");
  const value = CATALOGUE.parameters.find((p) => p.id === "base_height").values.find((v) => v.id === "multi_storey");
  assert.deepEqual(value.answered_with.storeys, { kind: "whole_number", min: 2, max: 20 });
  const read = readLook(multi(7), "made-up/look.json");
  assert.deepEqual(read.picks.base_height, ["multi_storey"]);
  assert.equal(read.base_storeys, 7);
  assert.equal(read.parts[0].base_storeys, 7);
  for (const n of [2, 20]) assert.equal(readLook(multi(n), "made-up/look.json").base_storeys, n);
  // one_storey is one storey; no base and an unseen one have no count.
  assert.equal(readLook(made(), "made-up/look.json").base_storeys, 1);
  assert.equal(readLook(made({ overrides: { base_height: { pick: ["no_distinct_base"] } } }), "made-up/look.json").base_storeys, 0);
  assert.equal(readLook(made({ overrides: { base_height: { pick: ["cannot_tell"] } } }), "made-up/look.json").base_storeys, null);
});

test("PHP-330 R2: a multi_storey base with no count, a count out of range or not whole, or a count on another pick is refused by name", () => {
  refused(multi(), /answers\.base_height\.storeys: missing: multi_storey is answered with storeys, a whole number from 2 to 20/u);
  for (const bad of [1, 21, 0, -3, 2.5, "7", null]) refused(multi(bad), /answers\.base_height\.storeys: .* is not a whole number from 2 to 20/u);
  for (const pick of ["one_storey", "no_distinct_base", "cannot_tell"]) refused(made({ overrides: { base_height: { pick: [pick], storeys: 3 } } }), new RegExp(`answers\\.base_height\\.storeys: given with ${pick}: only multi_storey answers it`, "u"));
  refused(made({ overrides: { roofline: { pick: ["plain_parapet"], storeys: 3 } } }), /answers\.roofline\.storeys: unknown field/u);
  // A look picked from catalogue 1.1 (whose multi_storey had no count) is refused by its version.
  refused({ ...made(), written: { ...made().written, catalogue: "1.1" } }, /written\.catalogue: catalogue 1\.1, the kit's is 1\.6/u);
});

// ---- Catalogue 1.2 bundle (PHP-334): a tall ground storey -------------------
// One yes/no answer, `tall_ground_storey`, on a base that has a ground row
// (one_storey, multi_storey): true when the street storey is tall, about two
// ordinary storeys (a double-height colonnade or lobby). Required there, as
// every answer is; nothing else carries it. No count: tall is one height.

const tallBase = (pick, flag, extra = {}) => made({ overrides: { base_height: { pick: [pick], ...extra, ...(flag === undefined ? {} : { tall_ground_storey: flag }) } } });

test("TG-R1: catalogue 1.2: one_storey and multi_storey ask whether the ground storey is tall; the read look and each part give tall_ground_storey", () => {
  const p = CATALOGUE.parameters.find((x) => x.id === "base_height");
  for (const id of ["one_storey", "multi_storey"]) assert.deepEqual(p.values.find((v) => v.id === id).answered_with.tall_ground_storey, { kind: "true_or_false" }, id);
  assert.equal(p.values.find((v) => v.id === "no_distinct_base").answered_with, undefined);
  assert.match(p.how_to_answer, /tall_ground_storey/u);
  for (const flag of [true, false]) {
    const one = readLook(tallBase("one_storey", flag), "made-up/look.json");
    assert.equal(one.tall_ground_storey, flag);
    assert.equal(one.parts[0].tall_ground_storey, flag);
    const multi = readLook(tallBase("multi_storey", flag, { storeys: 4 }), "made-up/look.json");
    assert.equal(multi.tall_ground_storey, flag);
    assert.equal(multi.base_storeys, 4);
  }
  // No ground row of a base: no answer, read as null.
  for (const pick of ["no_distinct_base", "cannot_tell"]) assert.equal(readLook(tallBase(pick), "made-up/look.json").tall_ground_storey, null, pick);
});

test("TG-R2: a ground-row base without the answer, a non-boolean answer, or the answer on another pick or parameter is refused by name", () => {
  refused(tallBase("one_storey"), /answers\.base_height\.tall_ground_storey: missing: one_storey is answered with tall_ground_storey, true, false or cannot_tell/u);
  refused(tallBase("multi_storey", undefined, { storeys: 3 }), /answers\.base_height\.tall_ground_storey: missing: multi_storey is answered with tall_ground_storey, true, false or cannot_tell/u);
  for (const bad of ["yes", 1, 0, null, "true"]) refused(tallBase("one_storey", bad), /answers\.base_height\.tall_ground_storey: .* is not true, false or cannot_tell/u);
  for (const pick of ["no_distinct_base", "cannot_tell"]) {
    for (const flag of [true, false]) refused(tallBase(pick, flag), new RegExp(`answers\\.base_height\\.tall_ground_storey: given with ${pick}: only one_storey, multi_storey answer it`, "u"));
  }
  refused(made({ overrides: { roofline: { pick: ["plain_parapet"], tall_ground_storey: true } } }), /answers\.roofline\.tall_ground_storey: unknown field/u);
});

// ---- One way to mark a value's extra answer fields --------------------------
// A catalogue value that is answered with more than its pick lists those
// fields in `answered_with` ({ field: { kind, ... } }); the reader finds them
// there and nowhere else (no value id is named in the reader), and a value's
// marker never shares a name with an answer field.

const withCatalogue = (edit) => {
  const c = structuredClone(CATALOGUE);
  edit(c.parameters.find((x) => x.id === "base_height"));
  return c;
};

test("AW1: the reader takes a value's extra fields from its answered_with alone: a field moved to another value moves with it", () => {
  const p = CATALOGUE.parameters.find((x) => x.id === "base_height");
  for (const v of p.values) for (const f of ["storeys", "tall_ground_storey"]) assert.equal(v[f], undefined, `${v.id}.${f}: the marker is answered_with, never the answer's own name`);
  // Move storeys from multi_storey to one_storey in a copy: one_storey must now carry it, multi_storey must not.
  const moved = withCatalogue((b) => {
    const one = b.values.find((v) => v.id === "one_storey"), multi = b.values.find((v) => v.id === "multi_storey");
    one.answered_with = { ...one.answered_with, storeys: { kind: "whole_number", min: 1, max: 1 } };
    delete multi.answered_with.storeys;
  });
  const read = (bh) => readLook(made({ overrides: { base_height: bh } }), "made-up/look.json", { catalogue: moved });
  assert.throws(() => read({ pick: ["one_storey"], tall_ground_storey: false }), /answers\.base_height\.storeys: missing: one_storey is answered with storeys, a whole number from 1 to 1/u);
  assert.equal(read({ pick: ["one_storey"], storeys: 1, tall_ground_storey: false }).picks.base_height[0], "one_storey");
  assert.throws(() => read({ pick: ["multi_storey"], storeys: 3, tall_ground_storey: false }), /answers\.base_height\.storeys: given with multi_storey: only one_storey answers it/u);
});

test("AW2: a catalogue value whose answered_with names an unknown kind, or a kind with no range, is refused loudly", () => {
  for (const [bad, why] of [[{ kind: "colour" }, /answered_with\.tall_ground_storey: kind "colour" is not whole_number or true_or_false/u], [{ kind: "whole_number", min: 2 }, /answered_with\.storeys: a whole_number needs whole min and max/u]]) {
    const field = bad.kind === "colour" ? "tall_ground_storey" : "storeys";
    const c = withCatalogue((b) => { b.values.find((v) => v.id === "multi_storey").answered_with[field] = bad; });
    assert.throws(() => readLook(made(), "made-up/look.json", { catalogue: c }), why);
  }
});

// ---- Catalogue 1.2 bundle: window_arrangement per zone ---------------------
// A parameter whose catalogue zones are more than one is answered per zone
// (wall_material, wall_colour, and now window_arrangement): one rule, the
// same shape, same_as_body only in the base and top, resolved to the body's.

test("Z1: window_arrangement is answered per zone like the wall; same_as_body resolves to the body's; one unzoned pick is refused", () => {
  const p = CATALOGUE.parameters.find((x) => x.id === "window_arrangement");
  assert.deepEqual(p.zones, ["base", "body", "top"]);
  assert.ok(p.values.some((v) => v.id === "same_as_body"));
  const read = readLook(made({ overrides: { window_arrangement: zoned("curtain_wall", { base: "punched" }) } }), "made-up/look.json");
  assert.deepEqual(read.picks.window_arrangement, { base: ["punched"], body: ["curtain_wall"], top: ["curtain_wall"] });
  refused(made({ overrides: { window_arrangement: { pick: ["punched"] } } }), /answers\.window_arrangement\.pick: unknown field/u);
  refused(made({ overrides: { window_arrangement: zoned("same_as_body") } }), /answers\.window_arrangement\.body\.pick\.0: same_as_body is allowed only in the base and top zones/u);
  refused(made({ overrides: { window_arrangement: { base: { pick: ["punched"] }, body: { pick: ["punched"] } } } }), /answers\.window_arrangement\.top: missing/u);
  // Every parameter with more than one zone is zoned; the rest are not.
  for (const x of CATALOGUE.parameters) assert.equal(x.zones?.length > 1, ["wall_material", "wall_colour", "window_arrangement"].includes(x.id), x.id);
});

// ---- Catalogue 1.2 bundle: one pinkish-brown colour and the panel's brown --
// taupe (PHP-331): a muted warm grey-brown with a pink cast between beige
// and brown. smooth_panel in brown gets its swatch (n25's
// maroon panels were drawn in the default stone).

test("C1: taupe is a wall colour (#9E8A80) with a seeded swatch for every wall material", () => {
  const colour = CATALOGUE.parameters.find((p) => p.id === "wall_colour").values.find((v) => v.id === "taupe");
  assert.equal(colour?.hex, "#9E8A80");
  for (const material of Object.keys(PALETTE.wall)) {
    const id = PALETTE.wall[material].taupe;
    const swatch = PALETTE.swatches.find((s) => s.id === id);
    assert.ok(swatch && swatch.material === (material === "glass" ? "frame" : material), `${material}: ${id}`);
    assert.equal(swatch.seed, "taupe");
  }
  const read = readLook(made({ overrides: { wall_material: { base: { pick: ["stone_terracotta"] }, body: { pick: ["painted_smooth"] }, top: { pick: ["same_as_body"] } }, wall_colour: { base: { pick: ["taupe"] }, body: { pick: ["taupe"] }, top: { pick: ["same_as_body"] } } } }), "made-up/look.json");
  assert.deepEqual([read.walls.base.swatch, read.walls.body.swatch], [PALETTE.wall.stone_terracotta.taupe, PALETTE.wall.painted_smooth.taupe]);
  assert.deepEqual(read.not_drawn, []);
});

test("C2: smooth_panel in brown is drawn in its own swatch, not the default stone", () => {
  const id = PALETTE.wall.smooth_panel.brown;
  const swatch = PALETTE.swatches.find((s) => s.id === id);
  assert.deepEqual([swatch?.material, swatch?.seed], ["smooth_panel", "brown"]);
  const read = readLook(made({ overrides: { wall_material: { base: { pick: ["smooth_panel"] }, body: { pick: ["smooth_panel"] }, top: { pick: ["same_as_body"] } }, wall_colour: { base: { pick: ["cream"] }, body: { pick: ["brown"] }, top: { pick: ["same_as_body"] } } } }), "made-up/look.json");
  assert.equal(read.walls.body.swatch, id);
  assert.deepEqual(read.not_drawn, []);
});

// ---- Catalogue migrations: one place for each answer's provenance ----------
// A look converted by a migration lists it in written.migrations ({ from, to,
// by, date }, a chain from written.catalogue to the kit's version); each
// answer it touched carries `migrated`: { by, marks: { field: carried |
// inferred | not_asked }, from?, quote?, was } (docs/LOOKS.md). The reader
// reads only the kit's version, checks the marks against the values, and
// gives them out, with every cannot_tell, as `provenance`.

const MIG = { from: "1.1", to: "1.2", by: "catalogue-1.1-to-1.2", date: "2026-12-09" };
const MIG_1_3 = { from: "1.2", to: "1.3", by: "catalogue-1.2-to-1.3", date: "2026-12-10" };
const MIG_1_6 = { from: "1.5", to: "1.6", by: "catalogue-1.5-to-1.6", date: "2026-12-14" };
const MIG_1_5 = { from: "1.4", to: "1.5", by: "catalogue-1.4-to-1.5", date: "2026-12-13" };
const MIG_1_4 = { from: "1.3", to: "1.4", by: "catalogue-1.3-to-1.4", date: "2026-12-13" };
const converted = (overrides = {}, written = {}) => {
  const l = made({ overrides });
  l.written = { ...l.written, catalogue: "1.1", migrations: [MIG, MIG_1_3, MIG_1_4, MIG_1_5, MIG_1_6], ...written };
  return l;
};
const mark = (marks, extra = {}) => ({ by: MIG.by, marks, was: { pick: ["multi_storey"] }, ...extra });

test("MK1: a converted look reads at the kit's version; its marks and every cannot_tell come out as provenance, a model's cannot_tell kept apart from not_asked", () => {
  const l = converted({
    base_height: { pick: ["cannot_tell"], migrated: mark({ pick: "not_asked" }) },
    window_arrangement: { base: { pick: ["cannot_tell"], migrated: mark({ pick: "not_asked" }) }, body: { pick: ["punched"], migrated: mark({ pick: "carried" }) }, top: { pick: ["cannot_tell"], migrated: mark({ pick: "not_asked" }) } },
    roofline: { pick: ["overhanging_eave"], migrated: mark({ pick: "inferred" }, { from: "roofline.better_option", quote: "a lid jutting past the walls" }) },
    rooftop_features: { pick: ["cannot_tell"] },
  });
  const read = readLook(l, "made-up/look.json");
  assert.equal(read.catalogue, "1.6");
  const by = (param, zone = null) => read.provenance.filter((p) => p.param === param && p.zone === zone).map(({ field, mark: m, cannot_tell }) => [field, m, cannot_tell]);
  assert.deepEqual(by("base_height"), [["pick", "not_asked", true]]);
  assert.deepEqual(by("window_arrangement", "body"), [["pick", "carried", false]]);
  assert.deepEqual(by("window_arrangement", "top"), [["pick", "not_asked", true]]);
  assert.deepEqual(by("roofline"), [["pick", "inferred", false]]);
  assert.deepEqual(by("rooftop_features"), [["pick", null, true]], "the model's own cannot_tell: no mark");
  assert.ok(read.provenance.every((p) => p.part === "whole"));
  // A tall_ground_storey not asked is cannot_tell, marked on its own.
  const t = readLook(converted({ base_height: { pick: ["multi_storey"], storeys: 3, tall_ground_storey: "cannot_tell", migrated: mark({ pick: "inferred", storeys: "inferred", tall_ground_storey: "not_asked" }, { from: "summary", quote: "a three-storey podium" }) } }), "made-up/look.json");
  assert.deepEqual(t.provenance.filter((p) => p.param === "base_height").map((p) => [p.field, p.mark, p.cannot_tell]).sort(), [["pick", "inferred", false], ["storeys", "inferred", false], ["tall_ground_storey", "not_asked", true]]);
  // A look written at the kit's version has no migrations and no marks (its
  // unseen roof is the made-up model's own cannot_tell, unmarked).
  assert.deepEqual(readLook(made(), "made-up/look.json").provenance.filter((p) => p.mark !== null), []);
});

test("MK2: the migration chain must run from written.catalogue to the kit's version; a 1.1 look with none is refused, naming the migration to run", () => {
  refused({ ...made(), written: { ...made().written, catalogue: "1.1" } }, /written\.catalogue: catalogue 1\.1, the kit's is 1\.6: a look is read only at the kit's version; convert it with its migration \(pipeline\/migrations\)/u);
  refused(converted({}, { migrations: [{ ...MIG, from: "1.0" }] }), /written\.migrations\.0\.from: 1\.0 does not follow catalogue 1\.1/u);
  refused(converted({}, { migrations: [{ ...MIG, to: "1.7" }] }), /written\.catalogue: catalogue 1\.7, the kit's is 1\.6/u);
  refused(converted({}, { migrations: [] }), /written\.migrations: an empty list/u);
  refused(converted({}, { migrations: [{ ...MIG, date: "soon" }] }), /written\.migrations\.0\.date: "soon" is not a date/u);
  refused(converted({}, { migrations: [{ ...MIG, by: "" }] }), /written\.migrations\.0\.by: not a non-empty string/u);
  refused(converted({}, { migrations: [{ ...MIG, extra: 1 }] }), /written\.migrations\.0\.extra: unknown field/u);
});

test("MK3: a mark must agree with its answer: not_asked only with cannot_tell, inferred never with it and always quoted, a mark per touched field, the migration listed", () => {
  const bh = (answer) => converted({ base_height: answer });
  refused(bh({ pick: ["one_storey"], tall_ground_storey: false, migrated: mark({ pick: "not_asked", tall_ground_storey: "carried" }) }), /answers\.base_height\.migrated\.marks\.pick: not_asked, but the answer is one_storey: not_asked is cannot_tell/u);
  refused(bh({ pick: ["cannot_tell"], migrated: mark({ pick: "inferred" }, { from: "summary", quote: "a podium" }) }), /answers\.base_height\.migrated\.marks\.pick: inferred, but the answer is cannot_tell/u);
  refused(bh({ pick: ["one_storey"], tall_ground_storey: true, migrated: mark({ pick: "inferred", tall_ground_storey: "inferred" }) }), /answers\.base_height\.migrated\.quote: missing: an inferred answer quotes the look's own text/u);
  refused(bh({ pick: ["one_storey"], tall_ground_storey: true, migrated: mark({ pick: "carried" }) }), /answers\.base_height\.migrated\.marks\.tall_ground_storey: missing: every field of a migrated answer is marked/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: mark({ pick: "carried", storeys: "carried" }) }), /answers\.base_height\.migrated\.marks\.storeys: the answer has no storeys/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: mark({ pick: "guessed" }) }), /answers\.base_height\.migrated\.marks\.pick: "guessed" is not carried, inferred, not_asked or asked/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: { ...mark({ pick: "carried" }), by: "catalogue-1.0-to-1.1" } }), /answers\.base_height\.migrated\.by: "catalogue-1\.0-to-1\.1" is not a migration in written\.migrations/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: { by: MIG.by, marks: { pick: "carried" } } }), /answers\.base_height\.migrated\.was: missing/u);
  // not_asked on a seen extra field (review of 39235e86, X2), and a `was` that is not the old answer (X7).
  refused(bh({ pick: ["one_storey"], tall_ground_storey: true, migrated: mark({ pick: "carried", tall_ground_storey: "not_asked" }) }), /answers\.base_height\.migrated\.marks\.tall_ground_storey: not_asked, but the answer is true: not_asked is cannot_tell/u);
  refused(bh({ pick: ["multi_storey"], storeys: 3, tall_ground_storey: false, migrated: mark({ pick: "carried", storeys: "not_asked", tall_ground_storey: "carried" }) }), /answers\.base_height\.migrated\.marks\.storeys: not_asked, but the answer is 3: not_asked is cannot_tell/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: { ...mark({ pick: "carried" }), was: "multi_storey" } }), /answers\.base_height\.migrated\.was: not an object \(the old answer, as it was\)/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: mark({ pick: "carried" }, { from: "the photos", quote: "a podium" }) }), /answers\.base_height\.migrated\.from: "the photos" is not summary or a <param>\[\.<zone>\]\.note or \.better_option/u);
  refused(bh({ pick: ["no_distinct_base"], migrated: mark({ pick: "carried" }, { quote: "a podium" }) }), /answers\.base_height\.migrated\.from: missing: a quote names where it is from/u);
  // A mark on a look no migration converted.
  refused(made({ overrides: { base_height: { pick: ["no_distinct_base"], migrated: mark({ pick: "carried" }) } } }), /answers\.base_height\.migrated: the look lists no migration in written\.migrations/u);
});

// A not_asked field re-asked later (the owner, 2026-12-09: "re-ask before
// landing"): the mark becomes `asked`, the answer is the re-asking model's,
// quoted from the photo it looked at, and `asked` names the model and date.
// The same `migrated` holds it (one place); `was` keeps the old answer.
const ASKED = { model: "made-up-model", date: "2026-12-09" };
const asked = (marks, extra = {}) => mark(marks, { asked: ASKED, from: "x01-s2.jpg", quote: "a double-height columned arcade", ...extra });

test("MK4: a re-asked field is marked asked, with the photo it was seen in, a quote of what was seen and who asked when; given out as provenance", () => {
  const read = readLook(converted({
    base_height: { pick: ["one_storey"], tall_ground_storey: true, migrated: asked({ pick: "asked", tall_ground_storey: "asked" }) },
    window_arrangement: { base: { pick: ["same_as_body"], migrated: asked({ pick: "asked" }, { quote: "one storey, then the body's windows" }) }, body: { pick: ["punched"], migrated: mark({ pick: "carried" }) }, top: { pick: ["cannot_tell"], migrated: mark({ pick: "not_asked" }) } },
  }), "made-up/look.json");
  assert.equal(read.base_storeys, 1);
  assert.equal(read.tall_ground_storey, true);
  const by = (param, zone = null) => read.provenance.filter((p) => p.param === param && p.zone === zone).map(({ field, mark: m, cannot_tell }) => [field, m, cannot_tell]);
  assert.deepEqual(by("base_height"), [["pick", "asked", false], ["tall_ground_storey", "asked", false]]);
  assert.deepEqual(by("window_arrangement", "base"), [["pick", "asked", false]]);
  // Looked again and could not tell: asked, cannot_tell (apart from not_asked).
  const unseen = readLook(converted({ base_height: { pick: ["one_storey"], tall_ground_storey: "cannot_tell", migrated: asked({ pick: "asked", tall_ground_storey: "asked" }) } }), "made-up/look.json");
  assert.deepEqual(unseen.provenance.filter((p) => p.param === "base_height").map((p) => [p.field, p.mark, p.cannot_tell]), [["pick", "asked", false], ["tall_ground_storey", "asked", true]]);
  // Refused: an asked mark with no asker, no photo or no quote; an asker with no asked mark; a text source for a photo; asked mixed with inferred.
  const bh = (answer) => converted({ base_height: answer });
  const tall = (migrated) => bh({ pick: ["one_storey"], tall_ground_storey: true, migrated });
  const drop = (m, key) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== key));
  refused(tall(drop(asked({ pick: "asked", tall_ground_storey: "asked" }), "asked")), /answers\.base_height\.migrated\.asked: missing: an asked answer names the model that asked and the date/u);
  refused(tall(drop(drop(asked({ pick: "asked", tall_ground_storey: "asked" }), "quote"), "from")), /answers\.base_height\.migrated\.quote: missing: an asked answer quotes what was seen/u);
  refused(tall(asked({ pick: "carried", tall_ground_storey: "carried" })), /answers\.base_height\.migrated\.asked: given, but no field is marked asked/u);
  refused(tall(asked({ pick: "asked", tall_ground_storey: "asked" }, { from: "summary" })), /answers\.base_height\.migrated\.from: "summary" is not a photo file \(\.jpg\): an asked answer is quoted from the photo it was seen in/u);
  refused(tall(asked({ pick: "inferred", tall_ground_storey: "asked" })), /answers\.base_height\.migrated\.marks: asked and inferred in one answer: one quote cannot be from the look's text and a photo/u);
  refused(tall(asked({ pick: "asked", tall_ground_storey: "asked" }, { asked: { ...ASKED, model: "Opus, high effort" } })), /answers\.base_height\.migrated\.asked\.model: "Opus, high effort" is not a model id/u);
  refused(tall(asked({ pick: "asked", tall_ground_storey: "asked" }, { asked: { ...ASKED, date: "tonight" } })), /answers\.base_height\.migrated\.asked\.date: "tonight" is not a date/u);
  refused(tall(asked({ pick: "asked", tall_ground_storey: "asked" }, { asked: { ...ASKED, run: 1 } })), /answers\.base_height\.migrated\.asked\.run: unknown field/u);
  // A photo is no source for an inferred answer.
  refused(tall(mark({ pick: "inferred", tall_ground_storey: "inferred" }, { from: "x01-s2.jpg", quote: "a tall lobby" })), /answers\.base_height\.migrated\.from: "x01-s2\.jpg" is not summary or a <param>\[\.<zone>\]\.note or \.better_option/u);
});

test("TG-R3: tall_ground_storey may be cannot_tell (not seen, or not asked), read as cannot_tell; a count may not", () => {
  const read = readLook(tallBase("one_storey", "cannot_tell"), "made-up/look.json");
  assert.equal(read.tall_ground_storey, "cannot_tell");
  assert.equal(read.base_storeys, 1);
  refused(tallBase("multi_storey", false, { storeys: "cannot_tell" }), /answers\.base_height\.storeys: "cannot_tell" is not a whole number from 2 to 20/u);
  refused(tallBase("one_storey", "unknown"), /answers\.base_height\.tall_ground_storey: "unknown" is not true, false or cannot_tell/u);
});

test("AW3: answered_with on a value of a several-pick parameter is refused loudly (one pick, one set of extra fields)", () => {
  const c = structuredClone(CATALOGUE);
  c.parameters.find((x) => x.id === "ground_frontage").values[0].answered_with = { tall_ground_storey: { kind: "true_or_false" } };
  assert.throws(() => readLook(made(), "made-up/look.json", { catalogue: c }), /catalogue 1\.6 ground_frontage\.large_glazing\.answered_with: ground_frontage takes several picks: only a one-pick parameter's values are answered with more than their pick/u);
});

// ---- Catalogue 1.3: roof colour and material, from the aerial ------------
// Two parameters for the whole building, answered from the top-down aerial
// (aerial.jpg), never the street photos. readLook maps the pair to one
// palette swatch by the palette's roof table, as it maps a wall's; a pair
// with no swatch is listed and drawn in roof_default (today's roof), as is a
// roof not seen. The pairs are taken from the table, not named, so these
// tests do not pin the palette's choices.
const roofParam = (id) => CATALOGUE.parameters.find((p) => p.id === id);
const roofPairs = () => Object.entries(PALETTE.roof).flatMap(([m, row]) => Object.entries(row).map(([c, id]) => [m, c, id]));
const roofed = (material, colour) => made({ overrides: { roof_material: { pick: [material] }, roof_colour: { pick: [colour] } } });

test("RC1: catalogue 1.6 asks roof_material and roof_colour, one pick each for the whole building, from the aerial (aerial.jpg), not the street photos", () => {
  assert.equal(CATALOGUE.version, "1.6");
  for (const id of ["roof_material", "roof_colour"]) {
    const p = roofParam(id);
    assert.ok(p, `${id} is a parameter`);
    assert.equal(p.select, "one", id);
    assert.equal(p.zones, null, id);
    assert.match(p.how_to_answer, /aerial\.jpg/u, id);
    assert.match(p.how_to_answer, /not (from )?the street photos/u, id);
    assert.ok(!p.values.some((v) => ["cannot_tell", "same_as_body", "none"].includes(v.id)), `${id}: cannot_tell is the reader's, not a value`);
  }
  // The roof's colour words are the wall's (one set of colour words; the palette's seeds).
  const wallWords = new Set(roofParam("wall_colour").values.map((v) => v.id));
  for (const v of roofParam("roof_colour").values) assert.ok(wallWords.has(v.id), `roof_colour.${v.id} is a wall colour word`);
  assert.ok(CATALOGUE.changes_since_1_2.some((c) => /roof_colour/u.test(c)) && CATALOGUE.changes_since_1_2.some((c) => /roof_material/u.test(c)));
});

test("RC2: the palette's roof table names every roof material and colour of the catalogue, each a swatch or null; roof_default is the roof swatch", () => {
  const ids = new Map(PALETTE.swatches.map((s) => [s.id, s]));
  const materials = roofParam("roof_material").values.map((v) => v.id);
  const colours = roofParam("roof_colour").values.map((v) => v.id);
  assert.deepEqual(Object.keys(PALETTE.roof).sort(), [...materials].sort());
  for (const m of materials) {
    assert.deepEqual(Object.keys(PALETTE.roof[m]).sort(), [...colours].sort(), m);
    for (const [c, id] of Object.entries(PALETTE.roof[m])) if (id !== null) assert.ok(ids.has(id), `${m} ${c}: ${id} is a swatch`);
  }
  assert.equal(ids.get(PALETTE.roof_default)?.material, "roof");
});

test("RC3: a picked roof reads to one swatch by the table; a pair with no swatch is listed and drawn in roof_default; a roof not seen is roof_default, unlisted by the reader", () => {
  const drawn = roofPairs().find(([, , id]) => id !== null);
  const read = readLook(roofed(drawn[0], drawn[1]), "made-up/look.json");
  assert.deepEqual(read.roof, { material: drawn[0], colour: drawn[1], swatch: drawn[2] });
  assert.deepEqual(read.not_drawn, []);
  assert.deepEqual(read.parts[0].roof, read.roof, "each part carries its own roof");
  const none = roofPairs()[0];
  const palette = structuredClone(PALETTE);
  palette.roof[none[0]][none[1]] = null;
  const listed = readLook(roofed(none[0], none[1]), "made-up/look.json", { palette });
  assert.equal(listed.roof.swatch, PALETTE.roof_default);
  assert.deepEqual(listed.not_drawn, [{ param: "roof", value: `${none[0]} + ${none[1]}`, reason: `the palette has no swatch for a ${none[0]} roof in ${none[1]}: the roof is drawn in today's roof (${PALETTE.roof_default})` }]);
  for (const [m, c] of [["cannot_tell", "cannot_tell"], [drawn[0], "cannot_tell"], ["cannot_tell", drawn[1]]]) {
    const unseen = readLook(roofed(m, c), "made-up/look.json");
    assert.deepEqual(unseen.roof, { material: m, colour: c, swatch: PALETTE.roof_default }, `${m} + ${c}`);
    assert.deepEqual(unseen.not_drawn, []);
  }
});

test("RC4: a roof value the catalogue does not have is refused, naming the path; so are two picks, a roof answered per zone, and a pair the palette's roof table lacks", () => {
  const colours = roofParam("roof_colour").values.map((v) => v.id);
  const notRoof = roofParam("wall_colour").values.map((v) => v.id).find((id) => id !== "same_as_body" && !colours.includes(id));
  assert.ok(notRoof, "a wall colour word the roof does not take");
  refused(made({ overrides: { roof_colour: { pick: [notRoof] } } }), new RegExp(`answers\\.roof_colour\\.pick\\.0: "${notRoof}" is not a value of roof_colour`, "u"));
  refused(made({ overrides: { roof_colour: { pick: ["purple"] } } }), /answers\.roof_colour\.pick\.0: "purple" is not a value of roof_colour/u);
  refused(made({ overrides: { roof_material: { pick: ["thatch"] } } }), /answers\.roof_material\.pick\.0: "thatch" is not a value of roof_material/u);
  refused(made({ overrides: { roof_material: { pick: ["same_as_body"] } } }), /answers\.roof_material\.pick\.0: "same_as_body" is not a value of roof_material/u);
  const [m, c] = roofPairs()[0];
  refused(made({ overrides: { roof_colour: { pick: [c, "cannot_tell"] } } }), /answers\.roof_colour\.pick: roof_colour takes exactly one pick, given 2/u);
  refused(made({ overrides: { roof_material: { base: { pick: [m] }, body: { pick: [m] }, top: { pick: [m] } } } }), /answers\.roof_material\.base: unknown field/u);
  const without = answers();
  delete without.roof_colour;
  const input = made();
  input.parts[0].answers = without;
  refused(input, /answers\.roof_colour: missing/u);
  // A palette whose roof table lacks a pair the catalogue has is refused
  // when that pair is picked: a material's row deleted, and one cell.
  for (const [cut, pick] of [[(t) => delete t.roof[m], [m, c]], [(t) => delete t.roof[m][c], [m, c]]]) {
    const palette = structuredClone(PALETTE);
    cut(palette);
    assert.throws(() => readLook(roofed(...pick), "made-up/look.json", { palette }), (e) => {
      assert.match(e.message, new RegExp(`^made-up/look\\.json: parts\\[0\\]\\.answers\\.roof_colour: the palette's roof table has no entry for ${pick[0]} in ${pick[1]}$`, "u"));
      return true;
    });
  }
});

test("catalogue 1.6 records shape and ridge separately from roofline and refuses an axis without a ridge", () => {
  const roof = (shape, axis) => made({ overrides: { roof_shape: { pick: [shape] }, ridge_axis: { pick: [axis] } } });
  for (const shape of ["flat", "gabled", "stepped_gable", "hipped", "skillion", "complex", "other", "cannot_tell"]) {
    for (const axis of ["long_axis", "short_axis", "oblique", "cannot_tell"]) {
      const input = roof(shape, axis);
      if (axis !== "cannot_tell" && !["gabled", "stepped_gable", "hipped"].includes(shape)) {
        refused(input, /answers\.ridge_axis\.pick:/u);
        continue;
      }
      const read = readLook(input, "made-up/look.json");
      assert.deepEqual(read.picks.roof_shape, [shape]);
      assert.deepEqual(read.parts[0].picks.ridge_axis, [axis]);
    }
  }
  const bad = roof("gabled", "long_axis");
  bad.parts[0].answers.roof_shape.pick.push("flat");
  refused(bad, /roof_shape takes exactly one/u);
  for (const id of ["roof_shape", "ridge_axis"]) {
    const a = made();
    delete a.parts[0].answers[id];
    refused(a, new RegExp(`answers\\.${id}: missing`, "u"));
  }
  const old = made();
  old.written.catalogue = "1.3";
  refused(old, /catalogue 1\.3, the kit's is 1\.6/u);
});

test("every wall and roof pair resolves through the shipped palette, including terracotta shingle and paint", () => {
  const swatches = new Map(PALETTE.swatches.map((s) => [s.id, s]));
  for (const [material, row] of Object.entries(PALETTE.wall)) {
    for (const [colour, id] of Object.entries(row)) {
      const wall_material = zoned(material), wall_colour = zoned(colour);
      const read = readLook(made({ overrides: { wall_material, wall_colour } }), "made-up/look.json");
      assert.ok(swatches.has(id), `${material} in ${colour}`);
      assert.deepEqual(Object.values(read.walls).map((w) => w.swatch), [id, id, id]);
      assert.deepEqual(read.not_drawn, []);
    }
  }
  for (const [material, colour, id] of roofPairs()) {
    assert.equal(swatches.get(id)?.material, `roof_${material}`);
    assert.equal(swatches.get(id)?.seed, colour, `${material} in ${colour}`);
    const read = readLook(roofed(material, colour), "made-up/look.json");
    assert.equal(read.roof.swatch, id);
    assert.deepEqual(read.not_drawn, []);
  }
  assert.equal(PALETTE.roof.shingle.terracotta_orange, "roof_shingle.5");
  assert.equal(PALETTE.wall.brick.beige, "brick.19");
  assert.equal(PALETTE.roof.tile.terracotta_orange, "roof_tile.5");
});
