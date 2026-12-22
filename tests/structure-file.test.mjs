// The structure file's reader (docs/STRUCTURES.md, The file; the reviewer's
// structure cases A1, the file's own form): refused by name, naming the
// file and where, before any map is read. Made-up fixture F1r only.

import assert from "node:assert/strict";
import test from "node:test";

import { memberTriangleLimit } from "../pipeline/lib/bridge-members.mjs";
import { PART_KINDS, readStructureFile } from "../pipeline/lib/structure-file.mjs";
import { F1_STRUCTURE } from "./fixtures/structures/fixtures.mjs";

const LABEL = "8422/22/66/structures/girder-crossing/structure.json";
const good = () => {
  const body = F1_STRUCTURE();
  for (const r of body.roadways) for (const w of r.ways) w.line_digest = `sha256:${"1".repeat(32)}`;
  return body;
};
const read = (body) => readStructureFile(body, LABEL, "girder-crossing");
// A refusal whose message holds every token (the cases' `names`).
const refused = (edit, names) => {
  const body = good();
  edit(body);
  let message = null;
  try {
    read(body);
  } catch (error) {
    message = error.message;
  }
  assert.ok(message != null, `not refused: ${JSON.stringify(body).slice(0, 200)}`);
  for (const name of names) assert.ok(message.includes(name), `the refusal does not name ${name}: ${message}`);
  assert.ok(message.startsWith(`${LABEL}: `), `the refusal does not name the file first: ${message}`);
  return message;
};

test("the fixture F1r is read as it is", () => {
  assert.deepEqual(read(good()), good());
});

test("A1-02 to A1-04: an unknown field, another version, another format, refused by name", () => {
  assert.match(refused((b) => (b.roadways[0].lanes = 2), ["girder-crossing", "roadways", "lanes"]), /roadways\[0\] \(road\)\.lanes: unknown field$/u);
  assert.match(refused((b) => (b.version = 2), ["girder-crossing", "version", "2"]), /version: 2 is not read: this harness reads version 1 only$/u);
  refused((b) => (b.format = "world-harness/piece"), ["girder-crossing", "format"]);
  // A second case: an unknown field at the top and in the frame.
  refused((b) => (b.lanes = 2), ["lanes", "unknown field"]);
  refused((b) => (b.frame.angle = 2), ["frame.angle", "unknown field"]);
});

test("A1-05 to A1-08: every number marked, every ev_by path covering a number, marks from the list with a note", () => {
  refused((b) => delete b.roadways[1].ev, ["girder-crossing", "walk", "width_m"]);
  refused((b) => (b.roadways[1].ev_by = { colour: "seen: p1" }), ["walk", "colour"]);
  refused((b) => (b.roadways[1].ev = "estimated: by eye"), ["walk", "estimated"]);
  refused((b) => (b.roadways[1].ev = "seen:"), ["walk"]);
  // Second cases: an ev_by entry gone from the road (its thickness then
  // takes the roadway's ev, which covers it: read), the frame's offset
  // unmarked, a mark with only a space after it.
  const body = good();
  delete body.roadways[0].ev_by.thickness_m;
  assert.equal(read(body).roadways[0].ev_by.thickness_m, undefined);
  refused((b) => delete b.frame.ev, ["frame.offset_m", "no evidence mark"]);
  refused((b) => (b.roadways[0].ev_by.clearance_m = "seen: "), ["road", "clearance_m"]);
  refused((b) => (b.roadways[0].ev_by = { lanes: "seen: p1" }), ["road", "lanes", "names no number"]);
});

test("A1-20: clearance_m is required on every roadway, and a positive number", () => {
  refused((b) => delete b.roadways[1].clearance_m, ["walk", "clearance_m", "missing"]);
  refused((b) => (b.roadways[0].clearance_m = 0), ["road", "clearance_m"]);
  refused((b) => (b.roadways[0].clearance_m = "4.5"), ["road", "clearance_m"]);
});

test("A1-18, A1-19, A1-19b: every part kind refused by its name, a later kind with its step; never ignored", () => {
  refused((b) => b.parts.push({ id: "t1", kind: "tower", colour: "#000000", ev: "guess: x" }), ["t1", "tower"]);
  refused((b) => b.parts.push({ id: "c1", kind: "cable", colour: "#000000", ev: "guess: x" }), ["c1", "cable", "span"]);
  refused((b) => b.parts.push({ id: "girder-n", kind: "sweep", s: [0, 120], base: { under: "road" }, section: [[3.2, 0], [4.2, 0], [4.2, -2], [3.2, -2]], step: "panels:girder", colour: "#6b7a6e", far: "bounds", ev: "seen: p2" }), ["girder-n", "sweep", "A2"]);
  // Every kind of the design not read yet, each with its step; a kind read (the tube) refused for what it lacks, never ignored.
  for (const [kind, step] of Object.entries(PART_KINDS)) {
    if (step === "this step") refused((b) => b.parts.push({ id: "p1", kind }), ["p1", "missing"]);
    else refused((b) => b.parts.push({ id: "p1", kind }), ["p1", kind, step]);
  }
});

test("the rest of the form: ids, ranges, the frame's roadway, crosses, colours, made_by", () => {
  refused((b) => (b.id = "other"), ["id", "other", "girder-crossing"]);
  refused((b) => (b.roadways[1].id = "road"), ["road", "two roadways"]);
  refused((b) => (b.roadways[0].ways[0].s = [120, 0]), ["road", "s", "not after"]);
  refused((b) => (b.roadways[0].ways[0].key = "900101"), ["road", "key"]);
  refused((b) => (b.roadways[0].ways[0].line_digest = "abc"), ["road", "line_digest"]);
  refused((b) => (b.roadways[0].ways = []), ["road", "ways"]);
  refused((b) => (b.frame.roadway = "deck"), ["frame.roadway", "deck"]);
  refused((b) => b.crosses.push("w1", "w1"), ["crosses", "w1", "twice"]);
  refused((b) => (b.roadways[0].colour = "#FFF"), ["road", "colour"]);
  refused((b) => (b.made_by = { script: "make.mjs" }), ["made_by", "sha256", "missing"]);
  refused((b) => delete b.crosses, ["crosses", "missing"]);
  refused((b) => (b.panels = { girder: [{ s: [0, 120], length_m: 6 }] }), ["panels.girder[0]", "no evidence mark"]);
});

// A1-15: a carried way with no plan heights. A way hidden all along under a
// deck on a higher layer, with no hand profile, is not drawn (docs/DECKS.md,
// A way hidden under a deck): carried, it is refused, the profile named.
// Made up as deck-profile.test.mjs's stacked pair: w1 (layer 2) over w3.
test("A1-15: a carried way with no plan heights (hidden, not measured, no profile) refused, naming the way and the profile", async () => {
  const { STATION_M, deckWays, hiddenUnder, lineDigest, planDecks } = await import("../pipeline/lib/decks.mjs");
  const { findStructures } = await import("../pipeline/lib/structures.mjs");
  const { checkCarried, checkPlanned } = await import("../pipeline/lib/structure-file.mjs");
  const feature = (key, line, layer) => ({ source_key: key, line, tags: { highway: "primary", bridge: "yes", width: "12", layer } });
  const U = feature("w1", [[0, 0], [100, 0]], "2");
  const H = feature("w3", [[0, -3], [100, -3]], "1");
  const entryOf = (f) => ({ source_key: f.source_key, line_digest: lineDigest(f.line), width_m: 12, corridor_m: 16, unseen: [], unchecked_sources: [], beyond: [],
    stations: Array.from({ length: 51 }, (_, k) => [k * STATION_M, 400, 20 + 0.03 * k * STATION_M, 20 + 0.03 * k * STATION_M - 0.05, 20 + 0.03 * k * STATION_M + 0.05, 0, null]) });
  const features = [U, H];
  const structures = findStructures(features);
  const decks = deckWays(features, structures);
  const entries = hiddenUnder(features, structures, new Map(features.map((f) => [f.source_key, entryOf(f)])));
  const plans = planDecks({ decks, entries, flown: "2024-01-01", groundAt: () => 0, surveyAt: () => 0, inPlace: () => true }).decks;
  assert.equal(plans.find((p) => p.key === "w3").status, "not_drawn");
  const body = { ...F1_STRUCTURE(), roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w3", line_digest: lineDigest(H.line) }] }] };
  const files = [{ id: "girder-crossing", folder: "8422/structures/girder-crossing", code: "8422", body }];
  const carried = checkCarried({ files, features, decks });
  assert.deepEqual(carried.failures, []);
  const { failures } = checkPlanned({ stretches: carried.stretches, plans, groundAt: () => 0 });
  assert.equal(failures.length, 1);
  for (const name of ["girder-crossing", "w3", "profile", "hidden: not measured"]) assert.ok(failures[0].includes(name), failures[0]);
  // A second case: the upper way w1, measured, carried: planned, no refusal.
  const upper = { ...body, roadways: [{ ...body.roadways[0], width_m: 12, ways: [{ key: "w1", line_digest: lineDigest(U.line) }] }] };
  const c1 = checkCarried({ files: [{ ...files[0], body: upper }], features, decks });
  assert.deepEqual(checkPlanned({ stretches: c1.stretches, plans, groundAt: () => 0 }).failures, []);
});

// The map checks at unit level (checkCarried), on F1r's and F4's lines as
// plan metres: the same rules the build runs before anything is planned.
test("checkCarried: the line digest and the map's ways (A1-09, A1-10), one owner (A1-11, A1-12), in order (A1-13), a structure way (A1-14), a fork (A1-43 to A1-45), a landmark (A1-16), a range outside the way (A1-42)", async () => {
  const { deckWays, lineDigest } = await import("../pipeline/lib/decks.mjs");
  const { findStructures } = await import("../pipeline/lib/structures.mjs");
  const { checkCarried } = await import("../pipeline/lib/structure-file.mjs");
  const { F1r, F4 } = await import("./fixtures/structures/fixtures.mjs");
  const featuresOf = (f) => Object.entries(f.ways).map(([key, w]) => ({ source_key: key, line: w.nodes, tags: w.tags }));
  const check = (f, files = f.structures) => {
    const features = featuresOf(f);
    const decks = deckWays(features, findStructures(features));
    const filled = files.map((body) => {
      const b = structuredClone(body);
      for (const r of b.roadways) for (const w of r.ways) if (w.line_digest === "<digest>") w.line_digest = lineDigest(f.ways[w.key]?.nodes ?? [[0, 0], [1, 0]]);
      return { id: b.id, folder: `8422/structures/${b.id}`, code: "8422", body: b };
    });
    return checkCarried({ files: filled, features, decks, landmarks: f.landmarks ?? new Map() }).failures;
  };
  const one = (failures, names) => {
    assert.ok(failures.length >= 1, "not refused");
    for (const name of names) assert.ok(failures.join("\n").includes(name), `${name} not named: ${failures.join("\n")}`);
  };
  assert.deepEqual(check(F1r()), []);
  // A1-09: the node at x 60 moved 0.1 m after the file was made; and a node other than the first moved (the digest reads every node).
  const moved = F1r();
  const made = lineDigest(moved.ways.w900101.nodes);
  moved.ways.w900101.nodes = moved.ways.w900101.nodes.map(([x, y]) => (x === 60 ? [60, 0.1] : [x, y]));
  moved.structures[0].roadways[0].ways[0].line_digest = made;
  one(check(moved), ["girder-crossing", "w900101", "line"]);
  const last = F1r();
  last.structures[0].roadways[0].ways[0].line_digest = made;
  last.ways.w900101.nodes = last.ways.w900101.nodes.map(([x, y]) => (x === 120 ? [120, 0.01] : [x, y]));
  one(check(last), ["w900101", "line"]);
  // A1-10.
  const lacks = F1r();
  lacks.structures[0].roadways[1].ways[0].key = "w900199";
  one(check(lacks), ["w900199"]);
  // A1-11 and A1-12.
  const twice = F1r();
  twice.structures[0].roadways[1].ways[0].key = "w900101";
  one(check(twice), ["w900101", "road", "walk"]);
  const copy = F1r();
  one(check(copy, [...copy.structures, { ...copy.structures[0], id: "girder-copy" }]), ["w900101", "girder-crossing", "girder-copy"]);
  // Disjoint ranges: no refusal; overlapping by 2 m: refused.
  const ranges = (a, b) => {
    const f = F1r();
    const s1 = structuredClone(f.structures[0]);
    s1.roadways = [{ ...s1.roadways[0], ways: [{ key: "w900101", line_digest: "<digest>", s: a }] }];
    return check(f, [s1, { ...s1, id: "girder-east", roadways: [{ ...s1.roadways[0], ways: [{ key: "w900101", line_digest: "<digest>", s: b }] }] }]);
  };
  assert.deepEqual(ranges([0, 60], [60, 120]), []);
  one(ranges([0, 62], [60, 120]), ["w900101", "borne twice", "girder-crossing", "girder-east"]);
  // A1-13, A1-43, A1-44, A1-45.
  one(check(F4([{ key: "w900402" }, { key: "w900401" }])), ["road", "w900402", "w900401"]);
  one(check(F4([{ key: "w900401" }, { key: "w900402" }])), ["road", "w900403", "fork"]);
  assert.deepEqual(check(F4([{ key: "w900401" }])), []);
  assert.deepEqual(check(F4([{ key: "w900401", s: [0, 90] }])), []);
  // A fork at an interior node of one way (w900403 moved to start at x 50 on w900401).
  const inner = F4([{ key: "w900401" }]);
  inner.ways.w900401.nodes = [[0, 0], [50, 0], [100, 0]];
  inner.ways.w900403.nodes = [[50, 0], [150, 15], [200, 30]];
  one(check(inner), ["w900403", "fork"]);
  // A1-14, A1-16, A1-42.
  const ground = F1r();
  ground.structures[0].roadways[1].ways[0].key = "w900090";
  one(check(ground), ["w900090", "not a structure way"]);
  one(check({ ...F1r(), landmarks: new Map([["w900101", { folder: "8422/spots/deck.w900101" }]]) }), ["w900101", "landmark", "girder-crossing"]);
  const outside = F1r();
  outside.structures[0].roadways[0].ways[0].s = [0, 220];
  one(check(outside), ["w900101", "220"]);
});

// A1-31u, A1-32u: the two-way check's 2 m boundary on plan heights: a
// roadway planned flat at 10.000 and a deck way in its strip planned flat
// at 11.990 (must be carried) or 12.010 (must be in crosses). Made-up
// lines 4.5 m apart, measured hand profiles.
test("A1-31u, A1-32u: the two-way check's 2 m boundary, on plan heights", async () => {
  const { applyDeckProfiles } = await import("../pipeline/lib/deck-profile.mjs");
  const { deckWays, lineDigest, planDecks } = await import("../pipeline/lib/decks.mjs");
  const { findStructures } = await import("../pipeline/lib/structures.mjs");
  const { checkCarried, checkPlanned } = await import("../pipeline/lib/structure-file.mjs");
  const way = (key, y) => ({ source_key: key, line: [[0, y], [60, y], [120, y]], tags: { highway: "primary", bridge: "yes", layer: "1" } });
  const judge = (z, crosses = []) => {
    const features = [way("w1", 0), way("w2", -4.5)];
    const decks = deckWays(features, findStructures(features));
    const profile = (f, h) => ({ folder: `x/${f.source_key}`, body: { format: "world-harness/deck-profile", version: 1, way: f.source_key, line_digest: lineDigest(f.line), sources: ["made up"], stations: Array.from({ length: 61 }, (_, k) => [2 * k, h, "measured", "made up"]) } });
    const { entries, failures } = applyDeckProfiles({ decks, features, entries: new Map(), profiles: new Map([["w1", profile(features[0], 10)], ["w2", profile(features[1], z)]]) });
    assert.deepEqual(failures, []);
    // The ground 0.2 m over the roadway along its line (the build draws it
    // lifted onto the ground there, 0.05 m over it: drawn 10.25) and far
    // below the other way: the check reads plan heights, never drawn tops.
    const ground = (p) => (Math.abs(p[1]) < 3 ? 10.2 : 0);
    const plans = planDecks({ decks, entries, flown: null, groundAt: ground, surveyAt: ground, inPlace: () => true }).decks;
    assert.ok(plans.find((p) => p.key === "w1").stations.some((x) => x.draw_z != null && Math.abs(x.draw_z - 10.25) < 1e-6), "the roadway drawn lifted");
    assert.ok(plans.every((p) => p.stations.every((x) => x.z == null || Math.abs(x.z - (p.key === "w1" ? 10 : z)) < 1e-9)), "planned flat");
    const body = { ...F1_STRUCTURE(), crosses, roadways: [{ ...F1_STRUCTURE().roadways[0], ways: [{ key: "w1", line_digest: lineDigest(features[0].line) }] }] };
    const carried = checkCarried({ files: [{ id: "girder-crossing", folder: "8422/structures/girder-crossing", code: "8422", body }], features, decks });
    assert.deepEqual(carried.failures, []);
    return checkPlanned({ stretches: carried.stretches, plans, groundAt: ground }).failures;
  };
  const near = judge(11.99);
  assert.equal(near.length, 1, near.join("\n"));
  assert.ok(near[0].includes("must be borne") && near[0].includes("w2"), near[0]);
  const far = judge(12.01);
  assert.equal(far.length, 1, far.join("\n"));
  assert.ok(far[0].includes("crosses") && far[0].includes("w2"), far[0]);
  assert.deepEqual(judge(12.01, ["w2"]), []);
});

// The cold review's findings at unit level (REVIEW-a1-cold.md): made-up
// lines as plan metres, measured hand profiles, the map and plan checks.
const plannedWith = async (features, heights, files, { inPlace = () => true, placeSquare = () => true } = {}) => {
  const { applyDeckProfiles } = await import("../pipeline/lib/deck-profile.mjs");
  const { deckWays, lineDigest, planDecks } = await import("../pipeline/lib/decks.mjs");
  const { findStructures } = await import("../pipeline/lib/structures.mjs");
  const { checkCarried, checkPlanned } = await import("../pipeline/lib/structure-file.mjs");
  const length = (line) => line.slice(1).reduce((n, q, k) => n + Math.hypot(q[0] - line[k][0], q[1] - line[k][1]), 0);
  const profile = (f, h) => {
    const L = length(f.line);
    const s = [];
    for (let at = 0; at < L - 1e-9; at += 2) s.push(at);
    s.push(Math.round(L * 1000) / 1000);
    return { folder: `x/${f.source_key}`, body: { format: "world-harness/deck-profile", version: 1, way: f.source_key, line_digest: lineDigest(f.line), sources: ["made up"], stations: s.map((at) => [at, Math.round((typeof h === "function" ? h(at) : h) * 1000) / 1000, "measured", "made up"]) } };
  };
  const decks = deckWays(features, findStructures(features));
  const { entries, failures } = applyDeckProfiles({ decks, features, entries: new Map(), profiles: new Map(Object.entries(heights).map(([k, h]) => [k, profile(features.find((f) => f.source_key === k), h)])) });
  assert.deepEqual(failures, []);
  const ground = () => 0;
  const plans = planDecks({ decks, entries, flown: null, groundAt: ground, surveyAt: ground, inPlace }).decks;
  const filled = files.map((f) => ({ ...f, body: { ...f.body, roadways: f.body.roadways.map((r) => ({ ...r, ways: r.ways.map((w) => ({ line_digest: lineDigest(features.find((x) => x.source_key === w.key)?.line ?? [[0, 0], [1, 0]]), ...w })) })) } }));
  const carried = checkCarried({ files: filled, features, decks, placeSquare });
  if (carried.failures.length) return { failures: carried.failures, carried };
  return { ...checkPlanned({ stretches: carried.stretches, plans, groundAt: ground, inPlace }), carried, plans };
};
const deckWay = (key, line, tags = {}) => ({ source_key: key, line, tags: { highway: "primary", bridge: "yes", layer: "1", ...tags } });
const fileOf = (id, roadways, extra = {}) => ({ id, folder: `8422/structures/${id}`, code: "8422", body: { ...F1_STRUCTURE(), id, ...extra, roadways } });
const roadwayOf = (id, ways, width = 9, u = 0) => ({ ...F1_STRUCTURE().roadways[0], id, width_m: width, u_m: u, ways });
const W1 = deckWay("w1", [[0, 0], [60, 0], [120, 0]]);

test("cold review 1: a range shorter than one station spacing refused by the reader, naming the file, the field and its length", () => {
  const m = refused((b) => (b.roadways[0].ways[0].s = [60, 60.0005]), ["roadways[0] (road).ways[0].s", "0.001 m", "STATION_M"]);
  assert.match(m, /shorter than one station spacing/u);
  refused((b) => (b.roadways[0].ways[0].s = [0, 1.9]), ["ways[0].s", "1.9 m"]);
  const ok = good();
  ok.roadways[0].ways[0].s = [0, 2];
  assert.deepEqual(read(ok).roadways[0].ways[0].s, [0, 2]);
});

test("cold review 1: a stretch that ends up owning no station refused at the plan", async () => {
  const { checkCarried, checkPlanned } = await import("../pipeline/lib/structure-file.mjs");
  // The reader refuses so short a range: the plan check is fed the stretch directly.
  const { carried, plans } = await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1", s: [0, 60] }])])]);
  const st = { ...carried.stretches[0], from: 60, to: 60.0005 };
  const { failures } = checkPlanned({ stretches: [st], plans, groundAt: () => 0 });
  assert.equal(failures.length, 1, failures.join("\n"));
  for (const name of ["8422/structures/a", "w1", "owns no station"]) assert.ok(failures[0].includes(name), failures[0]);
  assert.ok(checkCarried);
});

test("cold review 2: a width step at a join to another way's deck listed; two roadways of one file hand over once", async () => {
  const W3 = deckWay("w3", [[120, 0], [200, 0]]);
  const join = await plannedWith([W1, W3], { w1: 10, w3: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])])]);
  assert.deepEqual(join.failures, []);
  assert.deepEqual(join.handovers.get("a"), [{ way: "w1", s: 120, structure_width_m: 9, other_way: "w3", build_width_m: 10 }]);
  // At the way's own width: nothing listed.
  const same = await plannedWith([W1, W3], { w1: 10, w3: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }], 10)])]);
  assert.deepEqual(same.handovers.get("a"), []);
  // Two roadways of one file meeting at s 60: once, naming the other roadway.
  const two = await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1", s: [0, 60] }]), roadwayOf("road2", [{ key: "w1", s: [60, 120] }], 7)])]);
  assert.deepEqual(two.failures, []);
  assert.deepEqual(two.handovers.get("a"), [{ way: "w1", s: 60, structure_width_m: 9, other_roadway: "road2", other_width_m: 7 }]);
  // Two files meeting at s 60: each lists it, naming the other file.
  const files = await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1", s: [0, 60] }])]), fileOf("b", [roadwayOf("road", [{ key: "w1", s: [60, 120] }], 7)])]);
  assert.deepEqual([files.handovers.get("a"), files.handovers.get("b")], [[{ way: "w1", s: 60, structure_width_m: 9, other_structure: "b", other_width_m: 7 }], [{ way: "w1", s: 60, structure_width_m: 7, other_structure: "a", other_width_m: 9 }]]);
});

test("cold review 5: the two-way check across files: what one file may not leave to the build, it may not leave to another file", async () => {
  const W4 = deckWay("w4", [[0, -4.5], [60, -4.5], [120, -4.5]]);
  // One file carrying w1, w4 beside it at its height drawn by the build: refused (as before).
  const one = await plannedWith([W1, W4], { w1: 10, w4: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])])]);
  assert.ok(one.failures.some((f) => f.includes("w4") && f.includes("8422/structures/a")), one.failures.join("\n"));
  // Each carried by its own file: refused, naming both files.
  const both = await plannedWith([W1, W4], { w1: 10, w4: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])]), fileOf("b", [roadwayOf("road", [{ key: "w4" }])])]);
  assert.ok(both.failures.length > 0 && both.failures.every((f) => f.includes("8422/structures/a") && f.includes("8422/structures/b")), both.failures.join("\n"));
  // One file carrying both, as two roadways: its own design, not refused.
  assert.deepEqual((await plannedWith([W1, W4], { w1: 10, w4: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }]), roadwayOf("road2", [{ key: "w4" }])])])).failures, []);
  // A way crossing w1 1 m over it, carried by another file: refused as one road surface.
  const W5 = deckWay("w5", [[60, -30], [60, 30]], { layer: "2" });
  const low = await plannedWith([W1, W5], { w1: 10, w5: 11 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])]), fileOf("b", [roadwayOf("road", [{ key: "w5" }])])]);
  assert.ok(low.failures.some((f) => f.includes("w5") && f.includes("8422/structures/a") && f.includes("8422/structures/b")), low.failures.join("\n"));
  // 10 m over it, carried by another file: in each file's crosses, as a way the build draws would be.
  const high = (ca, cb) => plannedWith([W1, W5], { w1: 10, w5: 20 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])], { crosses: ca }), fileOf("b", [roadwayOf("road", [{ key: "w5" }])], { crosses: cb })]);
  const unlisted = await high([], []);
  assert.ok(unlisted.failures.some((f) => f.includes("8422/structures/a") && f.includes("w5") && f.includes("crosses")), unlisted.failures.join("\n"));
  assert.ok(unlisted.failures.some((f) => f.includes("8422/structures/b") && f.includes("w1") && f.includes("crosses")), unlisted.failures.join("\n"));
  assert.deepEqual((await high(["w5"], ["w1"])).failures, []);
});

test("A1-63, cold review 4: the strip's height read between rows (a steep roadway, a way beside it at mid-rows 1.99 m over it)", async () => {
  // w1 rises 0.5 m a metre (rows at s 0 h 10, s 2 h 11, ...); w2 4.5 m beside it, its stations 1 m past w1's rows,
  // 1.99 m over w1 there (2.49 m over w1's row before it): the same road, refused as one, not as a crossing.
  const W2 = deckWay("w2", [[1, -4.5], [61, -4.5], [121, -4.5]]);
  const r = await plannedWith([W1, W2], { w1: (s) => 10 + 0.5 * s, w2: (s) => 10 + 0.5 * (s + 1) + 1.99 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])])]);
  assert.ok(r.failures.length > 0 && r.failures.every((f) => f.includes("w2") && f.includes("at its height") && !f.includes("crosses")), r.failures.join("\n"));
});

test("cold review 11: a structure outside this build's place skipped and listed; one partly inside draws what is inside", async () => {
  // Every carried way outside the place: no refusal, nothing owned, the file listed outside.
  const away = await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])])], { inPlace: (p) => p[0] > 500 });
  assert.deepEqual(away.failures, []);
  assert.deepEqual([away.carried.outside, away.outsideFiles.map((f) => f.id)], [[], ["a"]]);
  assert.equal(away.owners.size, 0);
  // A way the map lacks, in a file filed outside the place's squares: outside, not refused.
  const lacks = await plannedWith([W1], { w1: 10 }, [fileOf("b", [roadwayOf("road", [{ key: "w9" }])])], { placeSquare: () => false });
  assert.deepEqual(lacks.failures, []);
  assert.deepEqual(lacks.carried.outside.map((f) => f.id), ["b"]);
  // Filed in the place's square: refused, naming the key (A1-58, confirm D).
  const typo = await plannedWith([W1], { w1: 10 }, [fileOf("b", [roadwayOf("road", [{ key: "w9" }])])]);
  assert.ok(typo.failures.length === 1 && typo.failures[0].includes("w9") && typo.failures[0].includes("not in the map"), typo.failures.join("\n"));
  // One way here, another the map lacks: refused (A1-10).
  const half = await plannedWith([W1], { w1: 10 }, [fileOf("c", [roadwayOf("road", [{ key: "w1" }]), roadwayOf("road2", [{ key: "w9" }])])]);
  assert.ok(half.failures.some((f) => f.includes("w9")), half.failures.join("\n"));
  // Partly inside (x up to 100): owned from 0 to 100, the rest listed outside this build.
  const part = await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }])])], { inPlace: (p) => p[0] <= 100 });
  assert.deepEqual(part.failures, []);
  const o = part.owners.get("w1")[0];
  assert.deepEqual([o.plan.stations[o.part[o.from]].s, o.plan.stations[o.part[o.to]].s], [0, 100]);
  assert.deepEqual([...part.outside.values()], [{ ranges: [[100, 120]], why: "outside the place" }]);
});

test("cold review 7, 8: a part kind not of the list refused as unknown, whatever its name; an impossible date refused", () => {
  for (const kind of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    const m = refused((b) => b.parts.push({ id: "p", kind }), ["parts[0] (p).kind", "unknown part kind"]);
    assert.doesNotMatch(m, /native code|\[object Object\]|function/u, m);
  }
  refused((b) => (b.written.date = "2026-02-30"), ["written.date", "2026-02-30"]);
  refused((b) => (b.written.date = "2026-13-01"), ["written.date"]);
  const ok = good();
  ok.written.date = "2024-02-29";
  assert.equal(read(ok).written.date, "2024-02-29");
});

test("A1-62u, cold review 4 (break 4): u_m at a 20-degree joint: the end row mitred, its middle 1.0154 m along the row and 1.000 m off the way's line", async () => {
  // w1 along x to its node at x 60, where w2 goes on turning 20 degrees:
  // the plan's end row at the joint runs along the two ways' direction
  // (jointRows). The roadway on w1, 1 m to its left.
  const turn = (20 * Math.PI) / 180;
  const W2 = deckWay("w2", [[60, 0], [60 + 50 * Math.cos(turn), 50 * Math.sin(turn)]]);
  const r = await plannedWith([deckWay("w1", [[0, 0], [60, 0]]), W2], { w1: 30, w2: 30 }, [fileOf("a", [roadwayOf("road", [{ key: "w1" }], 9, 1)])]);
  assert.deepEqual(r.failures, []);
  const rows = r.owners.get("w1")[0].rows;
  const end = rows.at(-1);
  assert.deepEqual(end.x.p, [60, 0]);
  assert.ok(Math.abs(end.uo - 1.0154) < 1e-4 && Math.abs(Math.hypot(end.c[0] - 60, end.c[1]) - 1.0154) < 1e-3, `the joint's row mitred: ${end.uo}`);
  // Every row's middle 1 m north of w1's line (y 0), the joint's row too.
  assert.deepEqual(rows.filter((g) => Math.abs(g.c[1] - 1) > 1e-3).map((g) => `s ${g.x.s}: ${g.c}`), []);
  assert.ok(rows.length >= 30);
});

test("cold review 4 (break 10): a range end 0.3 m past the way's end refused as outside the way, by name, before the plan", async () => {
  const r = await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1", s: [0, 120.3] }])])]);
  assert.equal(r.failures.length, 1, r.failures.join("\n"));
  for (const name of ["8422/structures/a", "w1", "120.3", "outside the way"]) assert.ok(r.failures[0].includes(name), r.failures[0]);
  assert.deepEqual((await plannedWith([W1], { w1: 10 }, [fileOf("a", [roadwayOf("road", [{ key: "w1", s: [0, 120.0009] }])])])).failures, []);
});

test("only an explicit unlimited geometry budget lifts the hero member limit", () => {
  const body = good();
  for (const bad of [false, 0, null, "off"]) refused(b => b.geometry_budget = bad, ["geometry_budget", "unlimited"]);
  assert.equal(memberTriangleLimit(read(body)), 4_000_000);
  body.geometry_budget = "unlimited";
  assert.equal(memberTriangleLimit(read(body)), Infinity);
});
