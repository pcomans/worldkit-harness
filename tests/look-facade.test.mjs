// The look generator (docs/LOOKS.md): a look plus a made-up measured box
// in, a version-1 building file out that the existing reader, fit check
// and drawing take (readBuildingFile, fitCheck, buildingFileSolids: the
// solid checks, the overhang rule and the far forms run there). Made-up
// outlines only (tests/fixtures/look-outlines.mjs).

import assert from "node:assert/strict";
import { test } from "node:test";

import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { BUILDING_TRIANGLES, MARKS, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { pointInRing } from "../pipeline/lib/geometry.mjs";
import { COVERAGE, checkGenerated, farSurfaces, fitRecord, lookFacade, mixColour, toBuildingFile } from "../pipeline/lib/look-facade.mjs";
import { CATALOGUE, PALETTE, readLook } from "../pipeline/lib/look-file.mjs";
import { BLOCK, COLLINEAR, HARD, NOISY_BAY, answers, PAIR_EAST, PAIR_OUTLINE, PAIR_STREET, PAIR_WEST, PODIUM_OUTLINE, PODIUM_STREET, COURT, FRONT, TALL_FLAT, TALL_OUTLINE, TALL_SET_BACK, TALL_STREET, TOWER_RING, WING, fin, L_SHAPE, NEAR_COLLINEAR, RECT, ROUND, ROUND_64, ROW_EAST, ROW_MIDDLE, ROW_STREET, ROW_WEST, box, look, massing, zoned } from "./fixtures/look-outlines.mjs";

const one = (id) => ({ pick: [id] });
// The second conversion a look written at 1.1 went through (catalogue 1.3: the roof).
const MIG_1_3 = { from: "1.2", to: "1.3", by: "catalogue-1.2-to-1.3", date: "2026-12-10" };
const MIG_1_6 = { from: "1.5", to: "1.6", by: "catalogue-1.5-to-1.6", date: "2026-12-14" };
const MIG_1_5 = { from: "1.4", to: "1.5", by: "catalogue-1.4-to-1.5", date: "2026-12-13" };
const MIG_1_4 = { from: "1.3", to: "1.4", by: "catalogue-1.3-to-1.4", date: "2026-12-13" };
// A street 8 m off a ring's edge k, parallel to it, as long as the edge.
function streetBy(ring, k, off = 8) {
  const [a, b] = [ring[k], ring[(k + 1) % ring.length]];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = Math.hypot(dx, dy);
  const out = [dy / l, -dx / l]; // right of a counter-clockwise ring: outward
  return { id: "s1", line: [[a[0] + out[0] * off - (dx / l) * 10, a[1] + out[1] * off - (dy / l) * 10], [b[0] + out[0] * off + (dx / l) * 10, b[1] + out[1] * off + (dy / l) * 10]] };
}

// The whole path: look -> generator -> building file -> reader, fit check
// and its massing (near only: from afar a look's building is its record's
// boxes, farSurfaces).
function generate(ring, { groundAt, seen, overrides, palette = PALETTE, height = 30, levels = null, neighbours = [], streets = [] } = {}) {
  const fit = fitRecord(ring);
  const read = readLook(look({ fit, seen, overrides }), "made-up/look.json", { palette });
  const out = lookFacade(read, massing({ outline: ring, height, levels, neighbours, streets }), { palette, groundAt });
  const file = toBuildingFile(out);
  const building = readBuildingFile(file, "made-up/building.json");
  const fitted = fitCheck(building, { map_id: "w900300", snapshot: "unknown", outline: ring, members: [], stands_on: "ground" });
  assert.ok(fitted.fits, fitted.failures.join("; "));
  const drawn = buildingFileSolids(file, building, fitted, { far: false });
  // The generator ran the same checks itself (checkGenerated).
  assert.deepEqual(out.report.checked, { near: drawn.triangles.near });
  return { fit, out, file, building, drawn };
}
const openings = (out, edge, storey) => out.report.openings.filter((o) => o.edge === edge && o.storey === storey).length;

test("fitRecord: a clockwise ring is recorded counter-clockwise; lengths, turns adding to 360 and e0's bearing", () => {
  const record = fitRecord([...RECT].reverse());
  assert.equal(record.outline.lengths_m.length, 4);
  assert.equal(record.outline.turns_deg.reduce((a, b) => a + b, 0), 360);
  const ccw = fitRecord(RECT);
  assert.deepEqual(ccw.outline.lengths_m, [30, 18, 30, 18]);
  assert.equal(ccw.outline.e0_bearing_deg, 70);
});

test("faces: runs, street faces by the normal rule, seen and dressed-by-rule faces counted (owner 2026-11-28: all sides)", () => {
  const { out } = generate(RECT, { seen: ["e0"], streets: [streetBy(RECT, 0)] });
  assert.deepEqual(out.report.faces.map((f) => [f.edge, f.kind, f.dressed_by]), [["e0", "street", "seen"], ["e1", "side", "rule"], ["e2", "side", "rule"], ["e3", "side", "rule"]]);
  assert.deepEqual(out.report.counts, { faces: 4, seen: 1, dressed_by_rule: 3, party: 0, street: 1 });
  for (const f of out.report.faces) assert.equal(f.ev, f.dressed_by === "seen" ? "seen: look made-up-model 2026-01-20" : "guess: dressed by rule from the seen faces");
  // An unseen face is dressed like a seen one: the same openings a storey.
  assert.equal(openings(out, "e2", 3), openings(out, "e0", 3));
  assert.ok(openings(out, "e1", 3) > 0);
  // No street: no street face, the base's frontage on none.
  const lone = generate(RECT, { seen: [] }).out;
  assert.equal(lone.report.counts.street, 0);
  assert.equal(lone.report.counts.dressed_by_rule, 4);
  assert.equal(lone.report.counts.seen, 0);
  for (const face of lone.report.faces) assert.equal(face.ev, "guess: dressed by rule with no faces seen");
});

test("a street hidden behind another building is not faced", () => {
  const blocker = { id: "w900399", outline: [[0, 0], [30, 0], [30, 2], [0, 2]], top_m: 40 };
  const ring = [[0, 10], [30, 10], [30, 28], [0, 28]];
  const { out } = generate(ring, { streets: [{ id: "s1", line: [[-20, -5], [50, -5]] }], neighbours: [blocker] });
  assert.equal(out.report.faces[0].kind, "side");
  const open = generate(ring, { streets: [{ id: "s1", line: [[-20, -5], [50, -5]] }] }).out;
  assert.equal(open.report.faces[0].kind, "street");
});

test("storeys: the measured height is never changed; levels give the storey height, else the family's guess", () => {
  const { out, drawn } = generate(RECT, { height: 30 });
  const storeys = out.report.storeys;
  assert.equal(storeys[0].z[0], 0);
  assert.equal(storeys.at(-1).z[1], 30);
  for (let k = 1; k < storeys.length; k += 1) assert.equal(storeys[k].z[0], storeys[k - 1].z[1]);
  assert.equal(out.report.marks.storey_m.value, 3.8);
  assert.match(out.report.marks.storey_m.ev, /^guess: family masonry_block default/u);
  const top = storeys.at(-1).z[1] - storeys.at(-1).z[0];
  assert.ok(top >= 0.5 * 3.8 && top <= 1.5 * 3.8, `the top storey takes the remainder (${top})`);
  assert.equal(storeys[0].zone, "base");
  assert.ok(Math.abs(storeys[0].z[1] - 1.3 * 3.8) < 1e-9, "a one-storey base is 1.3 storeys high");
  assert.equal(storeys.at(-1).zone, "top");
  const zs = out.solids.flatMap((s) => s.vertices.map((p) => p[2]));
  assert.equal(Math.max(...zs), 30);
  assert.equal(Math.min(...zs), 0);
  assert.ok(drawn.parts.every((p) => p.top_m <= 10 + 30 + 1e-9 && p.bottom_m >= 10 - 1e-9));
  const tagged = generate(RECT, { height: 30, levels: 8 }).out;
  assert.equal(tagged.report.marks.storey_m.value, 3.75);
  assert.match(tagged.report.marks.storey_m.ev, /^inferred: the measured height over the map's 8 levels/u);
  assert.equal(tagged.report.storeys.length, 8);
});

test("bays: laid along each run between the corner margins; a round tower's bays evenly round it", () => {
  const { out } = generate(RECT, { streets: [streetBy(RECT, 0)] });
  // 30 m edge, 0.5 m corner margins, 3 m bays: round(29 / 3) = 10 windows a storey.
  assert.equal(openings(out, "e0", 3), 10);
  assert.equal(openings(out, "e1", 3), 6); // round(17 / 3)
  for (const o of out.report.openings) assert.ok(o.from > 0 && o.to < o.run_length_m, `${o.edge}: an opening stays inside its run`);
  const round = generate(ROUND, { streets: [streetBy(ROUND, 8, 12)] }).out;
  assert.equal(round.report.runs.length, 1, "one run of 32 short facets");
  const ring = round.report.openings.filter((o) => o.storey === 3);
  assert.equal(ring.length, Math.round(round.report.runs[0].length_m / 3));
});

test("party walls: plain up to the neighbour's drawn height; above it the side_walls pick (blank, some windows, else the body's)", () => {
  // The middle block: its base at 10 m; the west neighbour's top at 19 m
  // (9 m up), the east one's at 45 m (over its 30 m top).
  const neighbours = [{ id: "w900301", outline: ROW_WEST, top_m: 19 }, { id: "w900302", outline: ROW_EAST, top_m: 45 }];
  const row = (sideWalls) => generate(ROW_MIDDLE, { neighbours, streets: [{ id: "s1", line: ROW_STREET }], overrides: { side_walls: one(sideWalls) } }).out;
  const out = row("not_exposed");
  const faces = Object.fromEntries(out.report.faces.map((f) => [f.edge, f]));
  assert.equal(faces.e0.kind, "street");
  assert.equal(faces.e1.kind, "party");
  assert.equal(faces.e3.kind, "party");
  assert.deepEqual(faces.e3.party.map((p) => p.up_to_m), [9]);
  const storeyAt = (z) => out.report.storeys.findIndex((s) => s.z[0] <= z && z < s.z[1]);
  for (let k = 0; k < out.report.storeys.length; k += 1) {
    assert.equal(openings(out, "e1", k), 0, `e1 storey ${k}: party all the way up`);
    if (out.report.storeys[k].z[0] < 9) assert.equal(openings(out, "e3", k), 0, `e3 storey ${k}: party below 9 m`);
  }
  const above = storeyAt(15);
  assert.ok(openings(out, "e3", above) > 0, "above the lower neighbour: the body's treatment");
  assert.equal(openings(row("blank"), "e3", above), 0);
  const half = openings(row("some_windows"), "e3", above);
  assert.ok(half > 0 && half < openings(out, "e3", above), "some_windows: about half");
  assert.equal(out.report.counts.party, 2);
});

test("every fixture and arrangement makes a valid version-1 file: closed solids, no overlap, within the overhang, drawn near", () => {
  const counts = {};
  const cases = [
    ["rect", RECT, {}], ["l", L_SHAPE, {}], ["round", ROUND, {}], ["row", ROW_MIDDLE, { neighbours: [{ id: "w900301", outline: ROW_WEST, top_m: 19 }, { id: "w900302", outline: ROW_EAST, top_m: 45 }], streets: [{ id: "s1", line: ROW_STREET }] }],
  ];
  const kinds = [
    ["punched-flat", { window_arrangement: zoned("punched"), relief: one("flat") }],
    ["grid-vertical", { window_arrangement: zoned("grid_infill"), relief: one("vertical"), window_shape: one("full_height") }],
    ["ribbon-horizontal", { window_arrangement: zoned("ribbon"), relief: one("horizontal"), window_shape: one("wide"), roofline: one("plain_parapet") }],
    ["curtain-grid", { window_arrangement: zoned("curtain_wall"), relief: one("grid"), window_shape: one("full_height"), wall_material: { base: one("glass"), body: one("glass"), top: one("same_as_body") }, wall_colour: { base: one("charcoal"), body: one("charcoal"), top: one("same_as_body") } }],
    ["blank", { window_arrangement: zoned("none_blank"), window_shape: one("none"), ground_frontage: one("blank_wall") }],
  ];
  for (const [name, ring, options] of cases) {
    for (const [kind, overrides] of kinds) {
      const { out, drawn } = generate(ring, { ...options, overrides, streets: options.streets ?? [streetBy(ring, 0)] });
      assert.ok(drawn.triangles.near <= BUILDING_TRIANGLES);
      assert.equal(drawn.massing.not_drawn.length, 0);
      counts[`${name} ${kind}`] = { near: drawn.triangles.near, generated: out.report.triangles };
    }
  }
  console.log(JSON.stringify(counts));
});

test("the outline is the outer face: nothing outside it but the cornice, within its 0.6 m; nothing below the base or above the measured top", () => {
  const { out, fit } = generate(L_SHAPE, { streets: [streetBy(L_SHAPE, 0)] });
  const toFrame = out.frame.toFrame;
  const footprint = fit.ring.map(toFrame);
  const distance = (p) => Math.min(...footprint.map((a, k) => {
    const b = footprint[(k + 1) % footprint.length];
    const d = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
    return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
  }));
  let cornice = 0;
  for (const solid of out.solids) {
    for (const p of solid.vertices) {
      const outside = !pointInRing(p, footprint) && distance(p) > 1e-6;
      if (solid.id.startsWith("cornice")) {
        cornice += 1;
        assert.ok(!outside || distance(p) <= 0.6 + 1e-9, `the cornice reaches ${distance(p)} m out`);
      } else assert.ok(!outside, `${solid.id}: a vertex ${distance(p)} m outside the outline`);
      assert.ok(p[2] >= 0 && p[2] <= 30);
    }
  }
  assert.ok(cornice > 0, "the projecting cornice is drawn on the street face");
});

test("every number the generator invents carries its mark; the look's values are seen, the box's measured", () => {
  const { out, file } = generate(RECT, { streets: [streetBy(RECT, 0)] });
  const marks = Object.entries(out.report.marks);
  assert.ok(marks.length >= 10);
  for (const [name, { value, ev }] of marks) {
    assert.equal(typeof value, "number", name);
    const match = /^([a-z]+): \S/u.exec(ev);
    assert.ok(match && MARKS.includes(match[1]), `${name}: "${ev}"`);
  }
  assert.match(out.report.marks.height_m.ev, /^measured: /u);
  assert.match(out.report.marks.bay_m.ev, /^guess: /u);
  for (const entry of out.report.honoured) assert.equal(entry.ev, "seen: look made-up-model 2026-01-20", entry.param);
  for (const volume of file.volumes) assert.match(volume.ev, /^guess: /u);
  assert.match(file.fit.base.ev, /^measured: /u);
});

test("far colours: a curtain wall reads as glass from afar (farSurfaces, the face-area mix of its swatches)", () => {
  const curtain = { window_arrangement: zoned("curtain_wall"), window_shape: one("full_height"), wall_material: { base: one("glass"), body: one("glass"), top: one("same_as_body") }, wall_colour: { base: one("light_grey"), body: one("light_grey"), top: one("same_as_body") }, glass_look: one("tinted_blue_green") };
  const { out } = generate(RECT, { overrides: curtain });
  const rgb = (id) => [1, 3, 5].map((k) => Number.parseInt(PALETTE.swatches.find((s) => s.id === id).colour.slice(k, k + 2), 16));
  const gap = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
  const [far] = farSurfaces(out, null);
  assert.ok(gap(far.colour, rgb("glass.1")) < gap(far.colour, rgb("frame.1")), `${far.colour} nearer the glass`);
  assert.equal(mixColour([{ colour: "#000000", weight: 1 }, { colour: "#ffffff", weight: 1 }]), "#bcbcbc", "mixed in linear light");
});

test("a wall pair with no swatch is drawn in the default stone and listed, in the report too", () => {
  const palette = structuredClone(PALETTE);
  palette.wall.glass.red_brick = null;
  const { out, file } = generate(RECT, { palette, overrides: { wall_material: { base: one("glass"), body: one("brick"), top: one("same_as_body") }, wall_colour: { base: one("red_brick"), body: one("red_brick"), top: one("same_as_body") } } });
  assert.ok(out.report.not_drawn.some((n) => n.param === "wall" && n.zones.includes("base") && /no swatch for glass in red_brick/u.test(n.reason)));
  assert.equal(out.report.not_drawn.filter((n) => /no swatch/u.test(n.reason)).length, 1, "one fact, one line");
  const base = file.volumes.find((v) => v.id.startsWith("base-") && v.id.endsWith("-core"));
  assert.ok(base.parts.some((p) => p.swatch === "massing.default"), "the default stone");
});

test("the coverage table names every catalogue value, and nothing else", () => {
  const ids = CATALOGUE.parameters.flatMap((p) => p.values.map((v) => `${p.id}.${v.id}`));
  const special = CATALOGUE.special_answers.map((s) => `*.${s.id}`);
  for (const id of [...ids, ...special]) {
    assert.ok(COVERAGE[id], `${id} has no entry in the coverage table`);
    assert.ok(typeof COVERAGE[id].drawn === "boolean" && typeof COVERAGE[id].how === "string" && COVERAGE[id].how.length > 0, id);
  }
  assert.deepEqual(Object.keys(COVERAGE).sort(), [...ids, ...special].sort(), "no entry for a value the catalogue does not have");
  const drawn = Object.values(COVERAGE).filter((c) => c.drawn).length;
  console.log(`coverage: ${drawn} honoured, ${Object.keys(COVERAGE).length - drawn} not drawn, of ${Object.keys(COVERAGE).length}`);
});

test("the report accounts for every pick once: honoured or not drawn with its reason", () => {
  const { out } = generate(RECT, { streets: [streetBy(RECT, 0)], overrides: { projections: { pick: ["awning"], better_option: "A made-up thing." }, ornament: one("cannot_tell"), wall_material: { base: one("stone_terracotta"), body: one("brick"), top: one("same_as_body") }, wall_colour: { base: one("beige"), body: one("charcoal"), top: one("same_as_body") } } });
  const key = (e) => `${e.param}${e.zone ? `.${e.zone}` : ""}=${e.value}`;
  // A wall pair with no swatch is one line for its zones: it accounts for both picks of each.
  const entries = [...out.report.honoured, ...out.report.not_drawn].flatMap((n) => (n.param === "wall" ? n.zones.flatMap((z) => [`wall_material.${z}=${n.value.split(" + ")[0]}`, `wall_colour.${z}=${n.value.split(" + ")[1]}`]) : [key(n)]));
  const picks = [];
  for (const p of CATALOGUE.parameters) {
    const given = out.look.picks[p.id];
    if (Array.isArray(given)) for (const v of given) picks.push(`${p.id}=${v}`);
    else for (const zone of ["base", "body", "top"]) for (const v of given[zone]) picks.push(`${p.id}.${zone}=${v}`);
  }
  assert.deepEqual([...entries].sort(), [...picks].sort());
  for (const n of out.report.not_drawn) assert.ok(n.reason.length > 10, key(n));
  assert.ok(out.report.requests.some((r) => r.param === "projections" && r.request === "A made-up thing."));
  assert.ok(out.report.not_drawn.some((n) => n.param === "ground_frontage" && n.value === "blank_wall" && /no share or position/u.test(n.reason)));
});

test("refused loudly: a building in map parts, a stale look, another building's look, too many triangles", () => {
  const fit = fitRecord(RECT);
  const read = readLook(look({ fit }), "made-up/look.json");
  assert.throws(() => lookFacade(read, { ...massing({ outline: RECT }), members: ["w900309"] }), /w900300: members\[0\] is not \{ id, outline, lo_m, hi_m, levels \}/u);
  const moved = RECT.map(([x, y], k) => (k === 1 ? [x + 1, y] : [x, y]));
  assert.throws(() => lookFacade(read, massing({ outline: moved })), /w900300: the look does not fit the map's outline: .*stale/u);
  assert.throws(() => lookFacade(read, massing({ mapId: "w900301", outline: RECT })), /w900300: the look is for w900300, the massing is w900301/u);
  // A round tower of 200 storeys: a ring of 32 facets every storey.
  const huge = readLook(look({ fit: fitRecord(ROUND), overrides: { window_panes: one("plain") } }), "made-up/look.json");
  // A single piece meets the per-solid limit (25,000) before the building's (31,000: the owner, 2026-12-09); the building's is refused below, over several pieces.
  assert.throws(() => lookFacade(huge, massing({ outline: ROUND, height: 760 })), /w900300: the generated solid body-1-frame fails the building file's checks .*: \d+ triangles, over the 25000 a solid may have \(PROVISIONAL\)/u);
});

// ---- Round 2: the review of a9884fd (required changes 1 to 8) ----------

const KINDS = {
  "punched-flat-cornice": {},
  "grid-vertical": { window_arrangement: zoned("grid_infill"), relief: one("vertical"), window_shape: one("full_height") },
  "grid-grid-cornice": { window_arrangement: zoned("grid_infill"), relief: one("grid"), window_shape: one("full_height") },
  "ribbon-horizontal": { window_arrangement: zoned("ribbon"), relief: one("horizontal"), window_shape: one("wide"), roofline: one("plain_parapet") },
  "curtain-grid": { window_arrangement: zoned("curtain_wall"), relief: one("grid"), window_shape: one("full_height"), roofline: one("plain_parapet"), wall_material: { base: one("glass"), body: one("glass"), top: one("same_as_body") }, wall_colour: { base: one("charcoal"), body: one("charcoal"), top: one("same_as_body") } },
  blank: { window_arrangement: zoned("none_blank"), window_shape: one("none"), ground_frontage: one("blank_wall") },
};
// Streets: one along e0, or a loop round the whole block (every face a street face).
const around = (ring, off = 8) => {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs) - off, Math.max(...xs) + off, Math.min(...ys) - off, Math.max(...ys) + off];
  return [{ id: "s1", line: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] }];
};
// How far a frame point lies outside the footprint (0 inside).
function outside(out, fit, p) {
  const foot = fit.ring.map(out.frame.toFrame);
  if (pointInRing(p, foot)) return 0;
  return Math.min(...foot.map((a, k) => {
    const b = foot[(k + 1) % foot.length];
    const d = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
    return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
  }));
}
// Every vertex and three points along every triangle edge (a chord between
// two vertices on the outline can pass outside it with both ends on it).
function outerFaceHolds(out, fit, height) {
  for (const solid of out.solids) {
    const points = [...solid.vertices];
    for (const t of solid.triangles) for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) for (const f of [0.25, 0.5, 0.75]) {
      const [a, b] = [solid.vertices[t[i]], solid.vertices[t[j]]];
      points.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])]);
    }
    for (const p of points) {
      const off = outside(out, fit, p);
      if (solid.id.startsWith("cornice")) assert.ok(off <= 0.6 + 1e-4, `the cornice reaches ${off} m out`);
      else assert.ok(off <= 1e-4, `${solid.id}: a vertex ${off} m outside the outline`);
      assert.ok(p[2] >= 0 && p[2] <= height + 1e-9);
    }
  }
}

test("hard outlines dress (changes 1, 2, 3): Z jogs, a bump, a V-notch, a reflex corner past 90 deg, acute 30 and 45 deg corners, Ls of 104 and 76 deg", () => {
  for (const [name, ring] of Object.entries(HARD)) {
    for (const [kind, overrides] of Object.entries(KINDS)) {
      for (const streets of [[], [streetBy(ring, 0)], around(ring)]) {
        let result;
        try {
          result = generate(ring, { overrides, streets });
        } catch (error) {
          assert.fail(`${name} ${kind}: ${error.message}`);
        }
        outerFaceHolds(result.out, result.fit, 30);
      }
    }
  }
});

test("the outline is the outer face for every arrangement and relief (a pier outward would fail)", () => {
  for (const arrangement of ["punched", "grid_infill", "ribbon", "curtain_wall"]) {
    for (const relief of ["flat", "vertical", "horizontal", "grid"]) {
      const { out, fit } = generate(L_SHAPE, { streets: around(L_SHAPE), overrides: { window_arrangement: zoned(arrangement), relief: one(relief), window_shape: one("full_height") } });
      outerFaceHolds(out, fit, 30);
    }
  }
});

test("the cornice stays 0.6 m out everywhere: convex corners bevelled, ends on the next wall's line", () => {
  for (const ring of [RECT, HARD["acute-30"], HARD["v-notch-60"], HARD["jog-reflex-90.05"]]) {
    const { out, fit } = generate(ring, { streets: around(ring) });
    const cornice = out.solids.filter((s) => s.id.startsWith("cornice"));
    assert.ok(cornice.length > 0, "a cornice is drawn");
    const reach = Math.max(...cornice.flatMap((s) => s.vertices.map((p) => outside(out, fit, p))));
    assert.ok(reach <= 0.6 + 1e-4 && reach >= 0.6 - 1e-4, `reach ${reach}`);
  }
});

test("the bay rhythm holds across collinear and near-collinear vertices; a 64-facet tower gets windows all round", () => {
  for (const ring of [COLLINEAR, NEAR_COLLINEAR]) {
    const { out } = generate(ring, { streets: [streetBy(ring, 0)] });
    const run = out.report.runs.find((r) => r.edges.includes("e0"));
    const row = out.report.openings.filter((o) => o.storey === 3 && o.run === run.id).sort((a, b) => a.from - b.from);
    assert.equal(row.length, 13, "round(39 / 3) windows along the 40 m face");
    const piers = row.slice(1).map((o, j) => o.from - row[j].to);
    assert.ok(Math.max(...piers) - Math.min(...piers) < 1e-3, `even piers: ${piers.join(", ")}`);
  }
  for (const overrides of [{}, { window_arrangement: zoned("grid_infill"), relief: one("vertical"), window_shape: one("full_height") }]) {
    const { out } = generate(ROUND_64, { overrides });
    const row = out.report.openings.filter((o) => o.storey === 3);
    assert.equal(row.length, Math.round(out.report.runs[0].length_m / 3));
  }
});

test("base glazing is drawn on street faces, the body's bays on the base's other faces", () => {
  const { out } = generate(RECT, { streets: [streetBy(RECT, 0)] });
  const base = out.report.openings.filter((o) => o.storey === 0);
  const street = base.filter((o) => o.edge === "e0");
  // The margin at a square corner for the glazing's 0.303 m deep strips:
  // its inner corner 0.303 m along, plus a 0.25 m pier.
  const usable = 30 - 2 * (0.303 + 0.25);
  assert.equal(street.length, Math.round(usable / 6));
  for (const o of street) assert.ok(Math.abs(o.to - o.from - (usable / Math.round(usable / 6) - 0.6)) < 1e-3, "a 6 m glazing bay less its pier");
  assert.equal(base.filter((o) => o.edge === "e2").length, 10, "the body's bays on the back face");
});

test("the marks each look must produce are there", () => {
  const { out } = generate(RECT, { streets: [streetBy(RECT, 0)] });
  for (const name of ["height_m", "base_elevation_m", "storey_m", "base_storey_m", "bay_m", "glass_depth_m", "ring_set_back_m", "pier_set_back_m", "corner_margin_m", "set_back_m", "sill_of_storey", "head_of_storey", "window_of_bay", "cornice_out_m", "cornice_m", "glazing_bay_m", "glazing_pier_m", "glazing_sill_m", "glazing_head_of_storey", "glazing_depth_m", "min_window_m", "run_turn_deg", "party_m", "party_deg", "party_min_m", "street_m", "levels_storey_range_m", "closed_inset_m"]) {
    assert.ok(out.report.marks[name], `the mark ${name}`);
  }
  const parapet = generate(RECT, { overrides: { roofline: one("plain_parapet") } }).out;
  assert.ok(parapet.report.marks.parapet_m);
  assert.equal(parapet.report.marks.cornice_out_m, undefined);
});

test("the report says what was drawn: unknown picks name the default drawn; honoured only where geometry shows it", () => {
  const unknown = generate(RECT, { overrides: { side_walls: one("cannot_tell"), family: one("cannot_tell"), relief: one("cannot_tell"), glass_look: one("cannot_tell") } }).out;
  const reason = (param) => unknown.report.not_drawn.find((n) => n.param === param).reason;
  assert.match(reason("family"), /generic defaults are drawn/u);
  // Round 6 (the owner: unseen sides get detail by rule, recorded as guessed):
  // the other unseen picks take the generic family's default, marked guessed.
  for (const param of ["side_walls", "relief", "glass_look"]) assert.match(unknown.report.honoured.find((h) => h.param === param).ev, /^guess: the family \(none known: the generic\)'s default/u, param);
  assert.ok(unknown.report.openings.some((o) => o.edge === "e2"), "the side faces are dressed");
  // A tower too slender for any window: the arrangement is not honoured.
  const slender = [[0, 0], [1.2, 0], [1.2, 1.2], [0, 1.2]];
  const thin = generate(slender, {}).out;
  assert.equal(thin.report.openings.length, 0);
  assert.ok(thin.report.not_drawn.some((n) => n.param === "window_arrangement" && /no window fits/u.test(n.reason)));
  // plain_parapet: honoured where its band shows above the last windows; not on a blank box.
  const band = generate(RECT, { overrides: { roofline: one("plain_parapet") } }).out;
  assert.ok(band.report.honoured.some((h) => h.param === "roofline"));
  const blank = generate(RECT, { overrides: { roofline: one("plain_parapet"), window_arrangement: zoned("none_blank"), window_shape: one("none") } }).out;
  assert.ok(blank.report.not_drawn.some((n) => n.param === "roofline" && /a plain wall/u.test(n.reason)));
  // Nothing is honoured that the coverage table says slice 1 cannot draw.
  for (const h of [...unknown.report.honoured, ...band.report.honoured]) assert.ok(COVERAGE[`${h.param}.${h.value}`]?.drawn, `${h.param}.${h.value}`);
});

test("a storey height from the map's levels outside 2.4 to 6 m is not used: the family default, listed", () => {
  for (const levels of [1, 60]) {
    const { out } = generate(RECT, { height: 30, levels });
    assert.equal(out.report.marks.storey_m.value, 3.8, `levels ${levels}`);
    assert.ok(out.report.listed.some((l) => l.what === "levels" && l.reason.includes(`${levels} levels`)));
    assert.ok(out.report.openings.length > 0);
  }
});

test("a neighbour overlapping the outline deeper than a party wall, or inside it, refuses the building; 0.2 m is a party wall", () => {
  const read = readLook(look({ fit: fitRecord(BLOCK) }), "made-up/look.json");
  assert.throws(() => lookFacade(read, massing({ outline: BLOCK, neighbours: [{ id: "w900311", outline: box(11.5, 0, 22, 15), top_m: 70 }] })), /w900300: the neighbour w900311 overlaps the outline 0\.5 m deep .*not dressed/u);
  assert.throws(() => lookFacade(read, massing({ outline: BLOCK, neighbours: [{ id: "w900312", outline: box(3, 3, 9, 9), top_m: 110 }] })), /w900300: the neighbour w900312 overlaps the outline 6 m deep \(36 m²/u);
  const { out } = generate(BLOCK, { neighbours: [{ id: "w900313", outline: box(11.8, 0, 22, 15), top_m: 70 }] });
  assert.equal(out.report.faces[1].kind, "party");
});

test("a box too low for a base and a storey is drawn whole as the base, listed", () => {
  const { out } = generate(RECT, { height: 6 });
  assert.deepEqual(out.report.storeys, [{ zone: "base", z: [0, 6] }]);
  assert.ok(out.report.listed.some((l) => l.what === "base_height"));
  assert.ok(out.report.honoured.some((h) => h.param === "base_height" && h.value === "one_storey"));
  assert.ok(out.report.openings.some((o) => o.storey === 0));
});

test("the generator checks its own file and refuses naming the tier and the nearest edge", () => {
  const { out } = generate(RECT, { streets: [streetBy(RECT, 0)] });
  const broken = { ...out, solids: out.solids.map((s, i) => (i === 1 ? { ...s, triangles: s.triangles.slice(0, -1) } : s)) };
  assert.throws(() => checkGenerated(broken), /w900300: the generated solid [a-z]+-\d+-(core|frame) fails the building file's checks near e\d: /u);
  assert.ok(out.report.checked.near > 0 && !("far" in out.report.checked));
});

test("the palette has a swatch for every pair the stored answers use, and the unseen roof its own material", () => {
  for (const [material, colour] of [["glass", "beige"], ["brick", "white"], ["smooth_panel", "cream"], ["smooth_panel", "terracotta_orange"], ["metal_sheet", "cream"]]) assert.ok(PALETTE.wall[material][colour], `${material} + ${colour}`);
  assert.equal(PALETTE.swatches.find((s) => s.id === PALETTE.roof_default).material, "roof");
  for (const p of CATALOGUE.parameters) for (const v of p.values) assert.doesNotMatch(v.definition ?? "", /San Francisco/u, `${p.id}.${v.id} names a city`);
});

// ---- Round 3: the review's second pass ----------------------------------

test("a noisy rectilinear front with a bay dresses in every look, the cornice and the top sharing their corners", () => {
  for (const [kind, overrides] of Object.entries(KINDS)) {
    for (const streets of [[], [streetBy(NOISY_BAY, 0)], around(NOISY_BAY)]) {
      let result;
      try {
        result = generate(NOISY_BAY, { overrides, streets });
      } catch (error) {
        assert.fail(`${kind} (${streets.length ? "streets" : "no street"}): ${error.message}`);
      }
      outerFaceHolds(result.out, result.fit, 30);
    }
  }
});

test("a fin too narrow for windows on both sides keeps its core: its windows are dropped and listed", () => {
  for (const street of [false, true]) {
    const streets = street ? [{ id: "s1", line: [[850, 930], [990, 930]] }] : [];
    const { out } = generate(fin(0.6), { streets });
    // The glazed base's 0.3 m from both sides closes a 0.6 m fin; the
    // body's flat 0.15 m does not.
    const sides = (storey) => out.report.openings.filter((o) => ["e3", "e5"].includes(o.edge) && o.storey === storey);
    assert.equal(sides(0).length, 0, "no window on the fin's sides in the base");
    assert.ok(sides(3).length > 0, "the body's windows stay");
    assert.ok(out.report.listed.some((l) => l.what === "windows" && /e3|e5/u.test(l.reason)), JSON.stringify(out.report.listed));
  }
  const wide = generate(fin(1.0), {}).out;
  assert.ok(wide.report.openings.some((o) => ["e3", "e5"].includes(o.edge)), "a 1 m fin keeps its windows");
  assert.ok(!wide.report.listed.some((l) => l.what === "windows"));
});

// ---- Round 3, step 2: looks per part ------------------------------------

// A look with a part per member (each its own fit record) and the massing
// with its members; through the generator, the reader, the fit check with
// the members, and its massing (near only).
function generateParts({ outline, members, parts, streets = [], height = 12, version = 2, whole = {} }) {
  const base = look({ fit: fitRecord(outline), seen: [], overrides: whole });
  base.version = version;
  for (const p of parts) base.parts.push({ id: p.id, covers: p.covers, fit: { outline: fitRecord(p.ring).outline, stands_on: "ground" }, seen_faces: p.seen ?? [], answers: answers(p.overrides ?? {}) });
  const read = readLook(base, "made-up/look.json");
  const m = { ...massing({ outline, height, streets }), members };
  const out = lookFacade(read, m);
  const file = toBuildingFile(out);
  const building = readBuildingFile(file, "made-up/building.json");
  const fitted = fitCheck(building, { map_id: "w900300", snapshot: "unknown", outline, members: members.map((x) => x.id), stands_on: "ground" });
  assert.ok(fitted.fits, fitted.failures.join("; "));
  const drawn = buildingFileSolids(file, building, fitted, { far: false });
  assert.deepEqual(out.report.checked, { near: drawn.triangles.near });
  return { out, file, drawn };
}
const PODIUM_MEMBERS = [
  { id: "w900301", outline: PODIUM_OUTLINE, lo_m: 0, hi_m: 12, levels: 3, ev: "measured: the member's height tag (made up)" },
  { id: "w900302", outline: TOWER_RING, lo_m: 12, hi_m: 60, levels: 13, ev: "measured: the member's height tag (made up)" },
];
const CURTAIN = { window_arrangement: zoned("curtain_wall"), window_shape: one("full_height"), roofline: one("plain_parapet"), wall_material: { base: one("glass"), body: one("glass"), top: one("same_as_body") }, wall_colour: { base: one("charcoal"), body: one("charcoal"), top: one("same_as_body") } };

test("a tower on a podium, flush with the street face: two pieces, the podium's cornice stopping under the tower, the tower with no base and a street face", () => {
  const { out, drawn } = generateParts({
    outline: PODIUM_OUTLINE,
    members: PODIUM_MEMBERS,
    parts: [{ id: "podium", covers: "w900301", ring: PODIUM_OUTLINE, seen: ["e0"] }, { id: "tower", covers: "w900302", ring: TOWER_RING, overrides: CURTAIN }],
    streets: [PODIUM_STREET],
  });
  const pieces = out.report.parts;
  assert.deepEqual(pieces.map((p) => [p.part, p.covers, p.z]), [["podium", "w900301", [0, 12]], ["tower", "w900302", [12, 60]]]);
  const tower = pieces.find((p) => p.part === "tower");
  assert.ok(!tower.report.storeys.some((s) => s.zone === "base"), "the tower has no base zone");
  assert.equal(tower.report.storeys[0].z[0], 12);
  assert.ok(Math.abs(tower.report.marks.storey_m.value - 48 / 13) < 1e-3, "the tower's storeys from its own levels");
  assert.equal(tower.report.counts.street, 1, "the tower's face over the podium's street face is a street face (the podium below it hides no street)");
  // The podium's cornice: along e0 west and east of the tower, never under it.
  const cornice = out.solids.find((s) => s.id === "podium-cornice");
  assert.ok(cornice, "the podium has a cornice");
  // Whether the cornice's top covers a point 0.3 m out from the street face.
  const covers = ([pu, pv]) => cornice.triangles.some((t) => {
    const [a, b, c] = t.map((k) => cornice.vertices[k]);
    if (![a, b, c].every((q) => Math.abs(q[2] - 12) < 1e-6)) return false;
    const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const x = [pu, pv];
    const [d1, d2, d3] = [side(a, b, x), side(b, c, x), side(c, a, x)];
    return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
  });
  assert.ok(covers([6, -0.3]) && covers([34, -0.3]), "it runs either side of the tower");
  assert.ok(!covers([20, -0.3]) && !covers([12.5, -0.3]) && !covers([27.5, -0.3]), "it stops under the tower");
  // From afar (tile levels T1 to T4) the building is its bands' boxes (the build's), each in the mix of the pieces standing in it: the podium's band in its own colours, the tower's in its curtain wall's.
  const [podiumFar, towerFar] = farSurfaces(out, [{ lo_m: 0, hi_m: 12 }, { lo_m: 12, hi_m: 60 }]);
  const mixOf = (ids) => {
    const w = new Map();
    for (const s of out.solids.filter((x) => ids.some((id) => x.id.startsWith(`${id}-`)))) for (const m of s.far_swatch_mix) w.set(m.swatch, (w.get(m.swatch) ?? 0) + m.area_m2);
    return [1, 3, 5].map((k) => Number.parseInt(mixColour([...w].map(([sw, weight]) => ({ colour: PALETTE.swatches.find((x) => x.id === sw).colour, weight }))).slice(k, k + 2), 16));
  };
  assert.deepEqual([podiumFar.colour, towerFar.colour], [mixOf(["podium"]), mixOf(["tower"])]);
  assert.notDeepEqual(podiumFar.colour, towerFar.colour);
  assert.ok(out.report.listed.some((l) => l.what === "parts" && /outline/u.test(l.reason)), "the outline's part covers nothing: listed");
  console.log(`podium and tower: ${drawn.triangles.near} triangles near`);
  assert.ok(drawn.triangles.near < 25000);
});

test("two members side by side in one band, two looks: two pieces with a plain party wall between them", () => {
  const { out } = generateParts({
    outline: PAIR_OUTLINE,
    height: 20,
    members: [{ id: "w900311", outline: PAIR_WEST, lo_m: 0, hi_m: 20, levels: 5, ev: "measured: made up" }, { id: "w900312", outline: PAIR_EAST, lo_m: 0, hi_m: 20, levels: 5, ev: "measured: made up" }],
    parts: [{ id: "west", covers: "w900311", ring: PAIR_WEST }, { id: "east", covers: "w900312", ring: PAIR_EAST, overrides: { window_arrangement: zoned("ribbon"), window_shape: one("wide") } }],
    streets: [PAIR_STREET],
  });
  const [west, east] = ["west", "east"].map((id) => out.report.parts.find((p) => p.part === id));
  assert.deepEqual([west.z, east.z], [[0, 20], [0, 20]]);
  assert.ok(west.report.honoured.some((h) => h.param === "window_arrangement" && h.value === "punched"));
  assert.ok(east.report.honoured.some((h) => h.param === "window_arrangement" && h.value === "ribbon"));
  for (const piece of [west, east]) {
    const wall = piece.report.faces.filter((f) => f.kind === "party");
    assert.equal(wall.length, 1, `${piece.part}: one party wall`);
    assert.equal(piece.report.openings.filter((o) => o.edge === wall[0].edge).length, 0, `${piece.part}: no window on it`);
  }
});

test("members: one with no part of its own takes the outline's look, listed; a stale member part or one for no member is refused", () => {
  const plain = generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, parts: [{ id: "tower", covers: "w900302", ring: TOWER_RING }], streets: [PODIUM_STREET] }).out;
  assert.ok(plain.report.listed.some((l) => l.what === "parts" && /w900301/u.test(l.reason) && /outline's look/u.test(l.reason)));
  const moved = TOWER_RING.map(([x, y], k) => (k === 2 ? [x + 1, y] : [x, y]));
  assert.throws(() => generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, parts: [{ id: "tower", covers: "w900302", ring: moved }] }), /w900300: the part tower \(w900302\) does not fit its member's ring: .*stale/u);
  assert.throws(() => generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, parts: [{ id: "ghost", covers: "w900399", ring: TOWER_RING }] }), /w900300: the part ghost covers w900399, which is not a member of the building/u);
});

test("a member the map draws as two polygons apart is a piece in each place, and no part of a look can be fitted to it", () => {
  const [west, east] = [rect(0, 0, 12, 24), rect(28, 0, 40, 24)].map(SHIFT);
  const member = { ...flatMem("w1", rect(0, 0, 12, 24), 0, 8, 2), more: [[east]] };
  const { out } = flat({ height: 20, members: [member], parts: [] });
  const low = out.report.parts.filter((p) => p.z[1] === 8);
  assert.equal(low.length, 2);
  assert.deepEqual(out.report.parts.filter((p) => p.z[1] === 20).map((p) => p.z[0]), [0]);
  assert.throws(() => generateParts({ outline: SHIFT(P40), height: 20, members: [member], parts: [{ id: "wings", covers: "w1", ring: west }] }), /the part wings covers w1, which is 2 polygons apart/u);
});

test("a version-2 look's requests for better options reach the report, by part", () => {
  const { out } = generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, version: 2, parts: [{ id: "tower", covers: "w900302", ring: TOWER_RING, overrides: { ...CURTAIN, roofline: { pick: ["plain_parapet"], better_option: "A made-up crown of glass fins." } } }], streets: [PODIUM_STREET] });
  assert.deepEqual(out.report.requests, [{ part: "tower", param: "roofline", zone: null, pick: ["plain_parapet"], request: "A made-up crown of glass fins." }]);
});

// ---- Round 4: the third review pass: parts turned to an odd angle ---------

const { placed, turn23, rect, round32 } = await import("./fixtures/look-outlines.mjs");
const GRIDV = { window_arrangement: zoned("grid_infill"), relief: one("vertical"), window_shape: one("full_height") };
const ALL_ROUND = { id: "loop", line: turn23([[-8, -8], [58, -8], [58, 48], [-8, 48], [-8, -8]]) };
const mem = (id, ring, lo, hi, levels = null) => ({ id, outline: turn23(ring), lo_m: lo, hi_m: hi, levels, ev: "measured: made up" });
const partOf = (id, covers, ring, overrides = {}) => ({ id, covers, ring: turn23(ring), overrides });
const P40 = rect(0, 0, 40, 24);
const turned = (c) => generateParts({ outline: turn23(c.outline ?? P40), height: c.height ?? 12, members: c.members, parts: c.parts, streets: c.streets ?? [ALL_ROUND] });
// Looks placed far from the origin, not turned (SHIFT, flat, flatMem,
// flatPart): the same shapes at a second placement.
const SHIFT = (pts) => pts.map(([x, y]) => [x + 8000, y + 8000]);
const flatMem = (id, ring, lo, hi, levels = null) => ({ id, outline: SHIFT(ring), lo_m: lo, hi_m: hi, levels, ev: "measured: made up" });
const flatPart = (id, covers, ring, overrides = {}) => ({ id, covers, ring: SHIFT(ring), overrides });
const flat = (c) => generateParts({ outline: SHIFT(c.outline ?? P40), height: c.height ?? 12, members: c.members, parts: c.parts, streets: c.streets ?? [{ id: "loop", line: SHIFT([[-8, -8], [58, -8], [58, 48], [-8, 48], [-8, -8]]) }] });

test("turned 23 deg: side by side at 20 and 35 m, two towers overlapping, a round tower on a podium, a U beside a filler all dress, naming what they list", () => {
  const d = turned({ height: 20, members: [mem("w1", rect(0, 0, 20, 24), 0, 20, 5), mem("w2", rect(20, 0, 40, 24), 0, 35, 9)], parts: [partOf("west", "w1", rect(0, 0, 20, 24)), partOf("east", "w2", rect(20, 0, 40, 24), GRIDV)] }).out;
  assert.deepEqual(d.report.parts.map((p) => [p.part, p.z]), [["west", [0, 20]], ["east", [0, 35]]], "the east member is one piece: merged across the band line by the build's samePlan");
  // Two towers overlapping (once refused turned, PHP-222: its far form's slivers; a look has no far form of its own now), turned and shifted.
  const f = turned({ members: [mem("w1", P40, 0, 12, 3), mem("w2", rect(4, 4, 20, 20), 12, 60, 13), mem("w3", rect(17, 4, 36, 20), 12, 45, 9)], parts: [partOf("podium", "w1", P40), partOf("t1", "w2", rect(4, 4, 20, 20), CURTAIN), partOf("t2", "w3", rect(17, 4, 36, 20), GRIDV)] }).out;
  assert.ok(f.report.listed.some((l) => l.what === "parts" && /w2 and w3 overlap 48 m²/u.test(l.reason) && /w2's look/u.test(l.reason)), JSON.stringify(f.report.listed.filter((l) => l.what === "parts")));
  const fs = flat({ members: [flatMem("w1", P40, 0, 12, 3), flatMem("w2", rect(4, 4, 20, 20), 12, 60, 13), flatMem("w3", rect(17, 4, 36, 20), 12, 45, 9)], parts: [flatPart("podium", "w1", P40), flatPart("t1", "w2", rect(4, 4, 20, 20), CURTAIN), flatPart("t2", "w3", rect(17, 4, 36, 20), GRIDV)] }).out;
  assert.ok(fs.report.listed.some((l) => l.what === "parts" && /w2 and w3 overlap 48 m²/u.test(l.reason) && /w2's look/u.test(l.reason)), JSON.stringify(fs.report.listed.filter((l) => l.what === "parts")));
  const round = round32(25, 20, 14);
  turned({ outline: rect(0, 0, 50, 40), members: [mem("w1", rect(0, 0, 50, 40), 0, 14, 3), mem("w2", round, 14, 60, 12)], parts: [partOf("podium", "w1", rect(0, 0, 50, 40)), partOf("tower", "w2", round, CURTAIN)], streets: [{ id: "loop", line: turn23([[-8, -8], [58, -8], [58, 48], [-8, 48], [-8, -8]]) }] });
  // A U member and a filler in its slot, one top: the U's cornice is clipped by the filler beside it.
  const u = [[4, 4], [36, 4], [36, 20], [22, 20], [22, 10], [18, 10], [18, 20], [4, 20]];
  turned({ members: [mem("w1", P40, 0, 12, 3), mem("w2", u, 12, 40, 7), mem("w3", rect(17, 16, 23, 24), 12, 40, 7)], parts: [partOf("podium", "w1", P40)] });
  // Siblings beside one another at one storey grid, under part of a street edge,
  // and the outline's rest beside them: their walls and roofs never meet edge to edge.
  const m = flat({ height: 20, members: [flatMem("w1", rect(0, 10, 40, 24), 0, 20, 5), flatMem("w2", rect(0, 0, 15, 10), 0, 12, 3)], parts: [flatPart("a", "w1", rect(0, 10, 40, 24)), flatPart("b", "w2", rect(0, 0, 15, 10), GRIDV)], streets: [{ id: "s1", line: SHIFT([[-30, -8], [80, -8]]) }] }).out;
  assert.deepEqual(m.report.parts.map((p) => [p.part, p.z]), [["a", [0, 20]], ["b", [0, 12]], ["whole", [0, 20]]], "the outline's rest one piece, not split at the band line");
});

test("a piece with a hole is cut into simple pieces through the hole, listed, and the building is drawn", () => {
  // The outline's rest round a tower standing from the ground, with no podium member.
  const r = turned({ members: [mem("w2", rect(12, 4, 28, 20), 0, 60, 15)], parts: [partOf("tower", "w2", rect(12, 4, 28, 20))] }).out;
  assert.deepEqual(r.report.parts.map((p) => [p.part, p.z]), [["tower", [0, 60]], ["whole", [0, 12]], ["whole-2", [0, 12]]]);
  assert.ok(r.report.listed.some((l) => l.what === "parts" && /the piece of outline from 0 to 12 m has a hole round w2: cut into 2 simple pieces/u.test(l.reason)), JSON.stringify(r.report.listed));
  // The cut runs along the outline's longest edge or square to it, whichever cuts less (here square, 8 m of cut walls
  // against 24 m), and does not depend on where the ring starts.
  const per = (out) => out.report.parts.filter((p) => p.part.startsWith("whole")).map((p) => Math.round(p.report.faces.reduce((sum, f) => sum + f.length_m, 0) * 100) / 100);
  const offCentre = (ol) => {
    const t = rect(8, 4, 24, 20);
    return per(generateParts({ outline: ol, height: 40, members: [{ id: "w2", outline: t, lo_m: 0, hi_m: 40, levels: 10, ev: "measured: made up" }], parts: [{ id: "tower", covers: "w2", ring: t }] }).out);
  };
  assert.deepEqual(offCentre(P40), [96, 112], "cut square to the long side, through the hole: 96 and 112 m round, not 120 and 120");
  const slant = [[0, 0], [40, 0], [40, 24], [1, 24]];
  assert.deepEqual(offCentre([slant[3], ...slant.slice(0, 3)]), offCentre(slant), "the same cut, the ring started on its slanted short edge");
  assert.equal(offCentre(slant).length, 2, "the slanted outline, its ring started at its first corner, is drawn: cut into two");
  // A part of the cut under 1 m² (a small tab across the cut line) is listed, not dropped silently.
  const tab = [[0, 0], [40, 0], [40, 24], [22, 24], [22, 22], [18, 22], [18, 23], [20.6, 23], [20.6, 23.4], [18, 23.4], [18, 24], [0, 24]];
  const tabbed = flat({ outline: tab, members: [flatMem("w2", rect(15, 8, 25, 16), 0, 60, 15)], parts: [flatPart("tower", "w2", rect(15, 8, 25, 16))] }).out;
  assert.ok(tabbed.report.listed.some((l) => l.what === "parts" && /a part of its cut through a hole, 0\.24 m², under 1 m², is not drawn/u.test(l.reason)), JSON.stringify(tabbed.report.listed));
  // A member's piece with a hole: a podium member round a tower member hosted first.
  const c = flat({ members: [flatMem("w2", rect(12, 4, 28, 20), 0, 60, 15), flatMem("w1", P40, 0, 12, 3)], parts: [flatPart("tower", "w2", rect(12, 4, 28, 20)), flatPart("podium", "w1", P40)] }).out;
  assert.deepEqual(c.report.parts.map((p) => [p.part, p.z]), [["tower", [0, 60]], ["podium", [0, 12]], ["podium-2", [0, 12]]]);
  assert.ok(c.report.listed.some((l) => l.what === "parts" && /the piece of w1 from 0 to 12 m has a hole round w2: cut into 2 simple pieces/u.test(l.reason)), JSON.stringify(c.report.listed));
});


// A look's building file is drawn near only (PHP-222 branch 1): every
// volume far "none", whole outline or not, each case also turned 23 deg
// (the L tower turned was refused while pieces stood in afar as their own
// plans: PHP-222).
test("far none: a look's file stands in nothing afar, its far form its record's boxes; every case placed shifted and turned", () => {
  const ell = [[0, 0], [40, 0], [40, 12], [12, 12], [12, 40], [0, 40]];
  const towerL = [[0, 0], [30, 0], [30, 8], [8, 8], [8, 30], [0, 30]];
  const round = round32(25, 20, 14);
  const cases = {
    "podium and tower": { members: [["w1", P40, 0, 12, 3], ["w2", rect(12, 0, 28, 16), 12, 60, 13]], parts: [["podium", "w1", P40], ["tower", "w2", rect(12, 0, 28, 16), CURTAIN]], outline: P40 },
    "three tiers": { members: [["w1", P40, 0, 12, 3], ["w2", rect(4, 4, 36, 20), 12, 40, 7], ["w3", rect(10, 8, 30, 16), 40, 80, 10]], parts: [["podium", "w1", P40], ["mid", "w2", rect(4, 4, 36, 20)], ["top", "w3", rect(10, 8, 30, 16), CURTAIN]], outline: P40 },
    "an L tower": { members: [["w1", ell, 0, 12, 3], ["w2", towerL, 12, 60, 13]], parts: [["tower", "w2", towerL]], outline: ell },
    "a round tower": { members: [["w1", rect(0, 0, 50, 40), 0, 14, 3], ["w2", round, 14, 60, 12]], parts: [["podium", "w1", rect(0, 0, 50, 40)], ["tower", "w2", round, CURTAIN]], outline: rect(0, 0, 50, 40) },
  };
  for (const [name, c] of Object.entries(cases)) {
    for (const turnIt of [false, true]) {
      const t = turnIt ? turn23 : (pts) => pts.map(([x, y]) => [x + 8000, y + 8000]);
      const { out, file, drawn } = generateParts({
        outline: t(c.outline),
        members: c.members.map(([id, ring, lo, hi, levels]) => ({ id, outline: t(ring), lo_m: lo, hi_m: hi, levels, ev: "measured: made up" })),
        parts: c.parts.map(([id, covers, ring, overrides]) => ({ id, covers, ring: t(ring), overrides })),
        streets: [{ id: "s1", line: t([[-20, -8], [70, -8]]) }],
      });
      const where = `${name}${turnIt ? " turned" : ""}`;
      for (const v of file.volumes) assert.equal(v.far, "none", `${where}: ${v.id}`);
      assert.equal(drawn.far, null, where);
      // Each band of the build has its colour: the members' spans.
      const heights = [...new Set(c.members.flatMap(([, , lo, hi]) => [lo, hi]))].sort((p, q) => p - q);
      const bands = heights.slice(1).map((hi, k) => ({ lo_m: heights[k], hi_m: hi }));
      assert.equal(farSurfaces(out, bands).length, bands.length, where);
    }
  }
});

test("listed, not silent: a member clipped to the outline, open air under a raised tower, a notch the cornice bridges", () => {
  const e = turned({ members: [mem("w1", P40, 0, 12, 3), mem("w2", rect(12, -1, 28, 15), 12, 60, 13)], parts: [partOf("podium", "w1", P40), partOf("tower", "w2", rect(12, -1, 28, 15))] }).out;
  assert.ok(e.report.listed.some((l) => l.what === "parts" && /w2 reaches 16 m² past the outline, up to 1 m: clipped to it/u.test(l.reason)), JSON.stringify(e.report.listed));
  const k = generateParts({ outline: P40.map(([x, y]) => [x + 7000, y + 7000]), height: 12, members: [{ id: "w2", outline: rect(12, 0, 28, 16).map(([x, y]) => [x + 7000, y + 7000]), lo_m: 12, hi_m: 60, levels: 12, ev: "measured: made up" }], parts: [{ id: "tower", covers: "w2", ring: rect(12, 0, 28, 16).map(([x, y]) => [x + 7000, y + 7000]) }], streets: [] }).out;
  assert.ok(k.report.listed.some((l) => l.what === "parts" && /under w2 from 0 to 12 m, 256 m² is open air/u.test(l.reason)), JSON.stringify(k.report.listed));
  const notched = turn23([[0, 0], [12, 0], [12, 1], [13, 1], [13, 0], [30, 0], [30, 18], [0, 18]]);
  const n = generate(notched, { streets: [{ id: "s1", line: turn23([[-20, -8], [50, -8]]) }] }).out;
  assert.ok(n.report.listed.some((l) => l.what === "roofline" && /bridges/u.test(l.reason)), JSON.stringify(n.report.listed));
});

// Round 9 (seventh review, N3): the earlier reviewer's case K, turned 23
// deg: a raised tower with no podium member, open air under it. Without the
// despike before the build's cleaning its whole piece fails in the
// triangulation library ("Edge intersects already constrained edge").
test("turned 23 deg: a raised tower with no podium member (case K) dresses, the open air under it listed", () => {
  // Once refused turned (PHP-222: its far form failed its closed-solid check); a look has no far form of its own now. Turned and shifted.
  for (const k of [turned({ members: [mem("w2", rect(12, 0, 28, 16), 12, 60, 12)], parts: [partOf("tower", "w2", rect(12, 0, 28, 16))] }).out, flat({ members: [flatMem("w2", rect(12, 0, 28, 16), 12, 60, 12)], parts: [flatPart("tower", "w2", rect(12, 0, 28, 16))] }).out]) {
    assert.deepEqual(k.report.parts.map((p) => [p.part, p.covers, p.z]), [["whole", "outline", [0, 12]], ["tower", "w2", [12, 60]]]);
    assert.ok(k.report.listed.some((l) => l.what === "parts" && /under w2 from 0 to 12 m, 256 m² is open air/u.test(l.reason)), JSON.stringify(k.report.listed));
  }
});

// Round 9 (seventh review, N4): a member past the outline is listed by how
// deep it reaches (past CLEAN_M, 1 cm), whatever its area; millimetre
// rounding along a shared edge is not.
test("a member past the outline: listed when it reaches past 1 cm, whatever its area; millimetre rounding along an edge is not", () => {
  const T = (pts) => placed(pts, 17, [6100, 6100]);
  const outline = T(rect(0, 0, 30, 20));
  const past = (podium) => {
    const members = [{ id: "w1", outline: T(podium), lo_m: 0, hi_m: 12, levels: 3, ev: "measured: made up" }, { id: "w2", outline: T(rect(8, 6, 22, 16)), lo_m: 12, hi_m: 40, levels: 8, ev: "measured: made up" }];
    return generateParts({ outline, members, parts: [] }).out.report.listed.filter((l) => /past the outline/u.test(l.reason)).map((l) => l.reason);
  };
  assert.deepEqual(past([[0, 0], [14, 0], [14, -0.5], [15.5, -0.5], [15.5, 0], [30, 0], [30, 20], [0, 20]]), ["the member w1 reaches 0.75 m² past the outline, up to 0.5 m: clipped to it (as the build draws it)"], "a bay 0.5 m deep along 1.5 m");
  assert.deepEqual(past(rect(0, -0.02, 30, 20)), ["the member w1 reaches 0.6 m² past the outline, up to 0.02 m: clipped to it (as the build draws it)"], "2 cm along 30 m");
  assert.deepEqual(past(rect(0, -0.004, 30, 20)), [], "4 mm along 30 m (0.12 m²): the rounding of two rings, not listed");
});

test("a raised neighbour's bottom_m is absolute, like its top_m: only the storeys beside it are closed", () => {
  // The block's base is 10 m; the neighbour stands from 25 to 40 m (15 to 30 over the base).
  const neighbours = [{ id: "w900321", outline: ROW_EAST, top_m: 40, bottom_m: 25 }];
  const { out } = generate(ROW_MIDDLE, { neighbours, height: 40 });
  const e1 = out.report.storeys.map((s, i) => [s.z, openings(out, "e1", i)]);
  for (const [[z0, z1], count] of e1) {
    if (z1 <= 15 || z0 >= 30) assert.ok(count > 0 || z0 === 0, `storey ${z0}-${z1} beside no neighbour keeps its windows`);
    else assert.equal(count, 0, `storey ${z0}-${z1} beside the neighbour is closed`);
  }
});

test("the slit between side-by-side pieces is listed per pair", () => {
  const side = turned({ height: 20, members: [mem("w1", rect(0, 0, 20, 24), 0, 20, 5), mem("w2", rect(20, 0, 40, 24), 0, 35, 9)], parts: [partOf("west", "w1", rect(0, 0, 20, 24)), partOf("east", "w2", rect(20, 0, 40, 24), GRIDV)] }).out;
  assert.ok(side.report.listed.some((l) => l.what === "slit" && /west and east/u.test(l.reason) && /6 mm/u.test(l.reason)), JSON.stringify(side.report.listed.filter((l) => l.what === "slit")));
});

// ---- Round 6: many-facet rings; one storey grid per member; unseen parts dressed by rule ----

const { curved150 } = await import("./fixtures/look-outlines.mjs");

test("a curved tower of 150 short facets: its rings run along a simplified outline within 5 cm, never outside the measured one, and it fits under 25,000 triangles", () => {
  for (const t of [(pts) => pts, turn23]) {
    const ring = t(curved150(0, 0, 24));
    const { out, fit, drawn } = generate(ring, { height: 120, overrides: CURTAIN });
    outerFaceHolds(out, fit, 120);
    assert.equal(out.report.marks.ring_simplify_m.value, 0.05);
    assert.match(out.report.marks.ring_simplify_m.ev, /^guess: /u);
    assert.ok(drawn.triangles.near < 25000, `${drawn.triangles.near} triangles`);
    console.log(`150 facets, 120 m: ${drawn.triangles.near} near`);
  }
});

test("one member's pieces share its storey grid: a tower cut at the podium's top keeps its windows' rhythm across the cut", () => {
  // The podium (earlier in member order) takes part of the tower's plan in
  // the lowest band, so the tower is two pieces, 0-12 and 12-60 m. Turned
  // 23 deg (once refused there, PHP-222: its far form's slivers) and shifted.
  for (const { out } of [turned({ members: [mem("w1", P40, 0, 12, 3), mem("w2", rect(24, 4, 44, 20), 0, 60, 15)], outline: [[0, 0], [40, 0], [40, 4], [44, 4], [44, 20], [40, 20], [40, 24], [0, 24]], parts: [partOf("podium", "w1", P40), partOf("tower", "w2", rect(24, 4, 44, 20))] }),
    flat({ members: [flatMem("w1", P40, 0, 12, 3), flatMem("w2", rect(24, 4, 44, 20), 0, 60, 15)], outline: [[0, 0], [40, 0], [40, 4], [44, 4], [44, 20], [40, 20], [40, 24], [0, 24]], parts: [flatPart("podium", "w1", P40), flatPart("tower", "w2", rect(24, 4, 44, 20))] })]) {
    const pieces = out.report.parts.filter((p) => p.covers === "w2");
    assert.deepEqual(pieces.map((p) => p.z), [[0, 12], [12, 60]]);
    // The member's grid: storeys of 60 / 15 = 4 m, a base storey of 5.2 m: lines at 5.2, 9.2, 13.2, 17.2 ...
    const lines = pieces.flatMap((p) => p.report.storeys.map((s) => s.z[0])).filter((z) => z !== 0 && z !== 12);
    for (const z of lines) assert.ok(Math.abs(((z - 5.2) / 4) - Math.round((z - 5.2) / 4)) < 1e-6, `${z} m is on the member's grid`);
    assert.ok(out.report.listed.some((l) => l.what === "parts" && /w2 is cut at 12 m/u.test(l.reason)), JSON.stringify(out.report.listed.filter((l) => l.what === "parts")));
    // Only the piece holding the member's top has a roofline: no cornice on the lower piece.
    const lower = pieces[0].part;
    assert.ok(!out.solids.some((x) => x.id === `${lower}-cornice`), `no cornice on ${lower}`);
    assert.ok(out.solids.some((x) => x.id === `${pieces[1].part}-cornice`), "the top piece has its cornice");
  }
});

test("a part the photos do not show is dressed by rule from the outline's part, marked guessed and listed; one cannot_tell answer takes its family's default", () => {
  const unseen = Object.fromEntries(Object.keys(answers()).map((k) => [k, ["wall_material", "wall_colour", "window_arrangement"].includes(k) ? { base: one("cannot_tell"), body: one("cannot_tell"), top: one("cannot_tell") } : k === "second_part" ? one("none") : one("cannot_tell")]));
  const { out } = generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, parts: [{ id: "podium", covers: "w900301", ring: PODIUM_OUTLINE }, { id: "tower", covers: "w900302", ring: TOWER_RING, overrides: unseen }], streets: [PODIUM_STREET] });
  const tower = out.report.parts.find((p) => p.part === "tower");
  assert.ok(tower.report.openings.length > 0, "the unseen tower has windows by rule");
  assert.ok(out.report.listed.some((l) => l.part === "tower" && l.what === "dressed by rule" && /from the part whole/u.test(l.reason)), JSON.stringify(out.report.listed));
  const ruled = tower.report.honoured.filter((h) => h.param === "window_arrangement");
  // One per zone the tower draws (no base: it stands on the podium).
  assert.deepEqual(ruled.map((h) => h.zone).sort(), ["body", "top"]);
  for (const h of ruled) assert.equal(h.ev, "guess: dressed by rule from the part whole");
  // One cannot_tell on an answered part: its family's default, guessed, listed.
  const one1 = generate(RECT, { overrides: { relief: one("cannot_tell") } }).out;
  assert.ok(one1.report.honoured.some((h) => h.param === "relief" && /^guess: the family masonry_block's default/u.test(h.ev)));
  assert.ok(one1.report.listed.some((l) => l.what === "dressed by rule" && /relief/u.test(l.reason)));
});

// ---- Round 7: the fifth review ---------------------------------------------

test("a wall dressed by rule whose pair has no swatch is listed, one line, never honoured", () => {
  const palette = structuredClone(PALETTE);
  palette.wall.brick.green = null;
  const unseen = Object.fromEntries(Object.keys(answers()).map((k) => [k, ["wall_material", "wall_colour", "window_arrangement"].includes(k) ? { base: one("cannot_tell"), body: one("cannot_tell"), top: one("cannot_tell") } : k === "second_part" ? one("none") : one("cannot_tell")]));
  const base = look({ fit: fitRecord(PODIUM_OUTLINE), seen: [], overrides: { wall_material: { base: one("brick"), body: one("brick"), top: one("same_as_body") }, wall_colour: { base: one("green"), body: one("green"), top: one("same_as_body") } } });
  base.parts.push({ id: "tower", covers: "w900302", fit: { outline: fitRecord(TOWER_RING).outline, stands_on: "ground" }, seen_faces: [], answers: answers(unseen) });
  base.parts.push({ id: "podium", covers: "w900301", fit: { outline: fitRecord(PODIUM_OUTLINE).outline, stands_on: "ground" }, seen_faces: [], answers: answers() });
  const out = lookFacade(readLook(base, "made-up/look.json", { palette }), { ...massing({ outline: PODIUM_OUTLINE, height: 12, streets: [PODIUM_STREET] }), members: PODIUM_MEMBERS }, { palette });
  const tower = out.report.parts.find((p) => p.part === "tower").report;
  assert.ok(!tower.honoured.some((h) => h.param === "wall_colour" || h.param === "wall_material"), "no wall pick honoured");
  const lines = tower.not_drawn.filter((n) => n.param === "wall");
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0].zones, ["base", "body", "top"]);
  assert.match(lines[0].reason, /no swatch for brick in green.*dressed by rule from the part whole/u);
});

test("a concave arc of short facets: the rings' chords never stand outside the outline (sampled along every edge)", () => {
  const arc = [];
  for (let k = 0; k <= 40; k += 1) {
    const x = k;
    arc.push([x, (60 - Math.sqrt(3600 - 400)) - (60 - Math.sqrt(3600 - (x - 20) ** 2)) + 0.003 * Math.sin(5 * k)]);
  }
  for (const t of [(pts) => pts.map(([x, y]) => [x + 7700, y + 7700]), turn23]) {
    const ring = t([...arc, [40, 25], [0, 25]]);
    for (const arrangement of ["curtain_wall", "punched"]) {
      const { out, fit } = generate(ring, { height: 40, overrides: { window_arrangement: zoned(arrangement), roofline: one("plain_parapet") } });
      outerFaceHolds(out, fit, 40);
    }
  }
});

test("a building of several pieces over 31,000 triangles in all is refused, though each piece is under it", () => {
  // Two towers of 150 short facets, their corners wavering enough for the fit check to tell their starts apart.
  const tower = (cx) => Array.from({ length: 150 }, (_, k) => {
    const t = (2 * Math.PI * k) / 150 + 0.012 * Math.sin(7 * k);
    return [cx + 12 * Math.cos(t), 20 + 12 * Math.sin(t)];
  });
  const [a, b] = [tower(14), tower(46)];
  const outline = rect(0, 0, 60, 40);
  assert.throws(() => turned({ outline, members: [mem("w1", outline, 0, 12, 3), mem("w2", a, 12, 360, 90), mem("w3", b, 12, 360, 90)], parts: [partOf("podium", "w1", outline), partOf("t1", "w2", a, CURTAIN), partOf("t2", "w3", b, CURTAIN)] }), /w900300: \d+ triangles, over the 31000 a building may have.*podium-.*t1-.*t2-/u);
});

// ---- generator-fix: what kept 8 downtown looks from building ------------

test("storeys drawn alike are one tier: a top the same as the body joins the body", () => {
  const { out } = generate(RECT, { height: 30 });
  assert.deepEqual(out.report.tiers.map((t) => [t.id, t.storeys.length]), [["base-0", 1], ["body-1", 7]], "the top storey (top same_as_body) is drawn with the body");
});

test("a ring between two window bands is a solid slab; a tier's first and last rings go round the core", () => {
  const { out } = generate(RECT, { height: 30 });
  const frame = out.solids.find((x) => x.id === "body-1-frame");
  const up = new Map();
  for (const t of frame.triangles) {
    const [a, b, c] = t.map((k) => frame.vertices[k]);
    if (a[2] !== b[2] || b[2] !== c[2]) continue;
    const area = ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    if (area > 0) up.set(a[2], (up.get(a[2]) ?? 0) + area);
  }
  const areas = [...up.values()];
  assert.ok(areas.filter((a) => a > 500).length >= 5, `slab tops over the whole 540 m² plan: ${JSON.stringify([...up])}`);
  assert.ok(up.get(Math.min(...up.keys())) < 20 && up.get(30) < 20, `the tier's bottom and top rings are rings round the core: ${JSON.stringify([...up])}`);
});

test("pieces side by side whose shared corners come out a hair apart dress: no far form of theirs to cut a sliver (once refused, PHP-222)", () => {
  // Made up: three members in a row at 14, 44 and 21 m, their shared walls a few millimetres off straight, turned about 3 deg.
  const outline = [[0, 0], [17.338, 0.917], [43.398, 2.277], [62.888, 3.306], [61.784, 24.13], [42.298, 23.109], [16.243, 21.734], [-1.094, 20.827]];
  const rings = [[outline[0], outline[1], outline[6], outline[7]], [outline[1], outline[2], outline[5], outline[6]], [outline[2], outline[3], outline[4], outline[5]]];
  const members = [["w1", 14, 4], ["w2", 44, 13], ["w3", 21, 6]].map(([id, hi, levels], k) => ({ id, outline: rings[k], lo_m: 0, hi_m: hi, levels, ev: "measured: made up" }));
  const { out } = generateParts({ outline, height: 44, members, parts: members.map((m, k) => ({ id: `p${k}`, covers: m.id, ring: rings[k] })) });
  // Dressed: each member has its pieces, up to its own top.
  for (const m of members) assert.equal(Math.max(...out.report.parts.filter((p) => p.covers === m.id).map((p) => p.z[1])), m.hi_m, m.id);
});

test("a building in pieces whose whole fails its checks is refused as the check said it", () => {
  // Made up: a podium with a tower on it whose corners meet exactly, checked with a palette whose roughness is out of range.
  const outline = [[0, 0], [40, 0], [40, 24], [0, 24]];
  const tower = [[0, 0], [20, 0], [20, 24], [0, 24]];
  const members = [{ id: "w1", outline, lo_m: 0, hi_m: 12, levels: 3, ev: "measured: made up" }, { id: "w2", outline: tower, lo_m: 12, hi_m: 40, levels: 7, ev: "measured: made up" }];
  const base = look({ fit: fitRecord(outline), seen: [] });
  base.version = 2;
  for (const [id, covers, ring] of [["podium", "w1", outline], ["tower", "w2", tower]]) base.parts.push({ id, covers, fit: { outline: fitRecord(ring).outline, stands_on: "ground" }, seen_faces: [], answers: answers() });
  const rough = { ...PALETTE, swatches: PALETTE.swatches.map((s) => ({ ...s, roughness: 2 })) };
  assert.throws(
    () => lookFacade(readLook(base, "made-up/look.json"), { ...massing({ outline, height: 40 }), members }, { palette: rough }),
    (error) => /fails the building file's checks/u.test(error.message) && /roughness/u.test(error.message),
  );
});

test("a near-straight reflex corner the build's cleaning drops does not push a piece into its sibling (the cut's corner is put back)", () => {
  // Made up: w1's wall against w2 bends 8.8 mm out at a reflex corner where w2 ends.
  const a = [[0, 0], [11.27, 0], [11.33, 59.13], [11.342, 61.9], [0, 61.9]];
  const b = [[11.27, 0], [25, 0], [25, 59.13], [11.33, 59.13]];
  const outline = [[0, 0], [25, 0], [25, 59.13], [11.33, 59.13], [11.342, 61.9], [0, 61.9]];
  const { out } = turned({ outline, height: 21, members: [mem("w1", a, 0, 21, 7), mem("w2", b, 0, 15, 5)], parts: [partOf("p0", "w1", a), partOf("p1", "w2", b)] });
  assert.deepEqual(out.report.parts.map((p) => [p.part, p.z]), [["p0", [0, 21]], ["p1", [0, 15]]]);
});

// ---- Round 8: the sixth review --------------------------------------------

test("massing.drawn is retired: refused by name on both paths, with members and without", () => {
  const single = readLook(look({ fit: fitRecord(RECT) }), "made-up/look.json");
  assert.throws(() => lookFacade(single, { ...massing({ outline: RECT }), drawn: [[RECT]] }), /w900300: the massing's drawn is retired \(pre-alpha\)/u);
  const base = look({ fit: fitRecord(PODIUM_OUTLINE) });
  base.parts.push({ id: "tower", covers: "w900302", fit: { outline: fitRecord(TOWER_RING).outline, stands_on: "ground" }, seen_faces: [], answers: answers() });
  assert.throws(() => lookFacade(readLook(base, "made-up/look.json"), { ...massing({ outline: PODIUM_OUTLINE, height: 12 }), members: PODIUM_MEMBERS, drawn: [[PODIUM_OUTLINE]] }), /w900300: the massing's drawn is retired \(pre-alpha\)/u);
});

// ---- Wiring, step W1: the swatches' roughness and metallic in the file ----

test("toBuildingFile: each part names its swatch (read as the swatch's colour, roughness and metallic); a volume has no colour of its own, every triangle in a part; one outside them refused", () => {
  const { file, out, building } = generate(RECT, { overrides: CURTAIN });
  const bySwatch = new Map(PALETTE.swatches.map((s) => [s.id.replaceAll(".", "-"), s]));
  for (const [k, v] of file.volumes.entries()) {
    for (const [j, p] of v.parts.entries()) {
      const s = bySwatch.get(p.id);
      assert.equal(p.swatch, s.id, `${v.id}/${p.id}`);
      assert.ok(!("colour" in p) && !("roughness" in p) && !("metallic" in p), `${v.id}/${p.id}: the swatch alone, its colour, roughness and metallic the palette's`);
      const read = building.volumes[k].parts[j];
      assert.deepEqual([read.colour, read.roughness, read.metallic], [s.colour, s.roughness, s.metallic], `${v.id}/${p.id} as read`);
    }
    assert.ok(!("colour" in v) && !("roughness" in v) && !("metallic" in v), `${v.id}: a colour of its own`);
    assert.equal(v.parts.reduce((n, p) => n + p.ranges.reduce((m, [, count]) => m + count, 0), 0), v.triangles.length, `${v.id}: every triangle in a part`);
  }
  const short = { ...out, solids: out.solids.map((x, i) => (i === 0 ? { ...x, triangles: [...x.triangles, x.triangles[0]] } : x)) };
  assert.throws(() => toBuildingFile(short), /w900300: the generated solid [^ ]+ has \d+ triangles, \d+ of them in its swatches' parts: a volume has no colour of its own/u);
});

// ---- A lower piece beside a taller one hides the street only up to its top ----
// (docs/LOOKS.md parts step 4: "a lower one hides no street"; the party
// filter already closes windows per storey up to a neighbour's top.) A
// low building (9 m) with a tall member standing in it and no look of its
// own: the outline's look is drawn on the member, side_walls blank.

const TALL = { family: one("postmodern_clad"), base_height: { pick: ["multi_storey"], storeys: 2, tall_ground_storey: false }, window_arrangement: zoned("grid_infill"), relief: one("grid"), side_walls: one("blank") };
const tallMember = (ring, lo = 0) => ({ id: "w900352", outline: ring, lo_m: lo, hi_m: 45, levels: lo ? 10 : 12, ev: "measured: the member's height tag (made up)" });
const tall = ({ outline = TALL_OUTLINE, tower, lo = 0, streets = [TALL_STREET], whole = TALL }) => generateParts({ outline, height: 9, members: [tallMember(tower, lo)], parts: [], streets, whole }).out;
// The tower's piece and, per face length (rounded to the metre), its openings in storeys from `from` m up and under `below` m.
function towerOpenings(out, { from = 0, below = Infinity } = {}) {
  const piece = out.report.parts.find((p) => p.z[1] === 45);
  assert.ok(piece, "the tower is a piece of its own");
  const byLength = {};
  for (const f of piece.report.faces) byLength[Math.round(f.length_m)] = 0;
  for (const o of piece.report.openings) {
    const z = piece.report.storeys[o.storey].z;
    if (z[0] < from - 1e-6 || z[1] > below + 1e-6) continue;
    byLength[Math.round(piece.report.faces.find((f) => f.edge === o.edge).length_m)] += 1;
  }
  return { piece, byLength };
}

test("a tower set back behind a lower piece beside it: above the lower piece's top its street face takes windows (case A)", () => {
  const out = tall({ tower: TALL_SET_BACK });
  const { piece, byLength } = towerOpenings(out, { from: 9 });
  assert.deepEqual(piece.z, [0, 45]);
  assert.ok(byLength[26] > 0, `the 26 m face over the low piece, 16 m from the street, has windows above 9 m (got ${JSON.stringify(byLength)})`);
  for (const len of [18, 22]) assert.equal(byLength[len], 0, `the ${len} m face sees no street: plain (side_walls blank)`);
  const low = towerOpenings(out, { below: 9 });
  assert.equal(Object.values(low.byLength).reduce((a, b) => a + b, 0), 0, "beside the low piece, up to its top, the tower is closed (party)");
});

test("a lower piece beside the tower on one face only: that face takes windows above its top, the street face at every height (wing case)", () => {
  const out = tall({ outline: WING.outline, tower: WING.tower, streets: WING.streets });
  const up = towerOpenings(out, { from: 9 }).byLength;
  const down = towerOpenings(out, { below: 9 }).byLength;
  assert.ok(up[20] > 0, `the 20 m east face, over the 9 m wing and 26 m from the east street, has windows above 9 m (got ${JSON.stringify(up)})`);
  assert.equal(down[20], 0, "the 20 m east face is closed beside the wing");
  assert.ok(up[24] > 0 && down[24] > 0, "the 24 m south face stands on the street: windows at every height");
  for (const len of [25, 26]) assert.equal(up[len] + down[len], 0, `the ${len} m face sees no street: plain (side_walls blank)`);
});

test("unchanged by the per-height street test: side_walls not_exposed (B), a lower piece wholly below (D); a tower flush with its street (C) is the wing case's south face", () => {
  const flat = (c) => tall({ outline: TALL_FLAT.outline, streets: [TALL_FLAT.street], ...c });
  // B: every face of the tower takes the body's windows above the low piece, street or not.
  const b = towerOpenings(flat({ tower: TALL_FLAT.setBack, whole: { ...TALL, side_walls: one("not_exposed") } }), { from: 9 }).byLength;
  for (const len of [18, 22, 26]) assert.ok(b[len] > 0, `B: the ${len} m face has windows above 9 m (got ${JSON.stringify(b)})`);
  // D: the tower stands on the low piece (from 9 m), which hides no street: its 26 m face has windows, and only it.
  const dTower = flat({ tower: TALL_FLAT.setBack, lo: 9 }).report.parts.find((p) => p.z[1] === 45);
  assert.deepEqual(dTower.z, [9, 45]);
  const dFaces = Object.fromEntries(dTower.report.faces.map((f) => [f.edge, Math.round(f.length_m)]));
  assert.ok(dTower.report.openings.some((o) => dFaces[o.edge] === 26), "D: the 26 m face has windows");
  assert.ok(!dTower.report.openings.some((o) => dFaces[o.edge] !== 26), "D: only the street face has windows (side_walls blank)");
  // C on its own, a tower flush with its street, the low rest behind it, and the wing case, each turned 31 deg (once
  // refused at most angles, PHP-222: their far form's slivers; a look has no far form of its own now): they dress,
  // the street face with windows below and above the low rest's 9 m.
  const turn31 = (pts) => placed(pts.map(([x, y]) => [x - 9000, y - 4000]), 31, [7000, 3000]);
  // (TALL_FLAT's tower moved 6 m south onto the street face: T6's [[8, 0], [34, 0], [30, 24], [8, 24]].)
  const cOut = tall({ tower: turn31([[9008, 4000], [9034, 4000], [9030, 4024], [9008, 4024]]) });
  const [cLow, cHigh] = [towerOpenings(cOut, { below: 9 }).byLength, towerOpenings(cOut, { from: 9 }).byLength];
  assert.ok(cLow[26] > 0 && cHigh[26] > 0, `C: the flush 26 m street face has windows below and above 9 m (got ${JSON.stringify([cLow, cHigh])})`);
  const wing = tall({ outline: turn31(WING.outline), tower: turn31(WING.tower), streets: WING.streets.map((x) => ({ ...x, line: turn31(x.line) })) });
  const wingSouth = towerOpenings(wing, { below: 9 }).byLength[24];
  assert.ok(wingSouth > 0, "the wing case turned: its 24 m south face on the street has windows below 9 m");
});

test("a sibling piece in front of a face, not against it, hides its street per storey: only up to its top", () => {
  const out = generateParts({ outline: FRONT.outline, height: 3, members: [{ id: "w900353", outline: FRONT.tower, lo_m: 0, hi_m: 30, levels: 8, ev: "measured: made up" }, { id: "w900354", outline: FRONT.block, lo_m: 0, hi_m: 15, levels: 4, ev: "measured: made up" }], parts: [], streets: [FRONT.street], whole: TALL }).out;
  const tower = out.report.parts.find((p) => p.z[1] === 30);
  assert.deepEqual(tower.z, [0, 30]);
  const south = tower.report.faces.filter((f) => Math.round(f.length_m) === 20 && tower.report.openings.some((o) => o.edge === f.edge)).map((f) => f.edge);
  assert.equal(south.length, 1, "one 20 m face has windows (the south one)");
  const z0s = tower.report.openings.filter((o) => o.edge === south[0]).map((o) => tower.report.storeys[o.storey].z[0]);
  assert.ok(z0s.every((z) => z >= 15 - 1e-6), `windows only in storeys above the 15 m block in front (got storeys from ${[...new Set(z0s)].join(", ")} m)`);
});

test("another building hides a street at every height of a face it stands beside: a lot-line wall above a lower neighbour stays plain (side_walls blank), a lower building in front hides the street", () => {
  // A row: a 6 m corner building against the middle one's west face, a cross street 8 m past it.
  const mid = [[10, 0], [22, 0], [22, 15], [10, 15]];
  const corner = { id: "w900398", outline: [[0, 0], [10, 0], [10, 15], [0, 15]], top_m: 10 + 6 };
  const row = generate(mid, { height: 20, overrides: { side_walls: one("blank") }, neighbours: [corner], streets: [{ id: "main", line: [[-30, -8], [60, -8]] }, { id: "cross", line: [[-8, -30], [-8, 60]] }] }).out;
  assert.equal(row.report.faces[3].kind, "party");
  assert.deepEqual(row.report.openings.filter((o) => o.edge === "e3"), [], "no window on the lot-line wall above the corner building");
  // A 12 m building 8 m in front of a 30 m face, the street 7 m past it: no window on that face at any storey.
  const ring = [[0, 10], [30, 10], [30, 28], [0, 28]];
  const front = generate(ring, { height: 30, overrides: { side_walls: one("blank") }, neighbours: [{ id: "w900399", outline: [[0, 0], [30, 0], [30, 2], [0, 2]], top_m: 10 + 12 }], streets: [{ id: "s1", line: [[-20, -5], [50, -5]] }] }).out;
  assert.deepEqual(front.report.openings.filter((o) => o.edge === "e0"), [], "no window on the face behind the lower building");
});

// ---- One answer to "does this run face a street": per storey ----
// The windows, the report and the roofline all read it: a run is a street
// run when any storey of it faces a street; the cornice goes where the top
// storey faces one; the ground frontage where a base storey does.

// The roofline and ground_frontage verdicts of a piece: { honoured, reason }.
const verdict = (piece, param) => {
  const ok = piece.report.honoured.find((x) => x.param === param);
  return ok ? { honoured: true } : { honoured: false, reason: piece.report.not_drawn.find((x) => x.param === param)?.reason };
};
// With side_walls blank, a run with windows is a street run, and says so.
function assertOneAnswer(piece, label) {
  const r = piece.report;
  for (const run of r.runs) {
    const open = r.openings.filter((o) => o.run === run.id).length;
    if (open) assert.equal(run.street, true, `${label}: run ${run.id} has ${open} windows (side_walls blank) but reports street ${run.street}`);
  }
  for (const f of r.faces) if (f.kind === "street") assert.ok(f.streets?.length, `${label}: the street face ${f.edge} names its streets`);
  assert.equal(r.counts.street, r.faces.filter((f) => f.kind === "street").length, `${label}: counts.street counts the street faces`);
}
// FRONT: the low rest wraps the tower (its faces party over their whole
// height, PHP-302); COURT: the tower's south face against no piece.
const towerAndBlockOut = (shape, whole, blockLo = 0, streets = [shape.street]) => generateParts({ outline: shape.outline, height: 3, members: [{ id: "w900353", outline: shape.tower, lo_m: 0, hi_m: 30, levels: 8, ev: "measured: made up" }, { id: "w900354", outline: shape.block, lo_m: blockLo, hi_m: blockLo ? 30 : 15, levels: blockLo ? 3 : 4, ev: "measured: made up" }], parts: [], streets, whole: { ...TALL, ...whole } }).out;
const towerOf = (out) => out.report.parts.find((p) => p.z[0] === 0 && p.z[1] === 30);
const front = (whole, blockLo) => towerOf(towerAndBlockOut(FRONT, whole, blockLo));
const court = (whole, blockLo) => towerOf(towerAndBlockOut(COURT, whole, blockLo));

test("one answer: a run with street windows is a street run in the report (case A, the wing case, a sibling in front)", () => {
  const a = tall({ tower: TALL_FLAT.setBack, outline: TALL_FLAT.outline, streets: [TALL_FLAT.street] }).report.parts.find((p) => p.z[1] === 45);
  assertOneAnswer(a, "case A");
  assert.ok(a.report.runs.some((run) => run.street), "case A: the tower's street run (above the low piece) is a street run");
  assertOneAnswer(tall({ outline: WING.outline, tower: WING.tower, streets: WING.streets }).report.parts.find((p) => p.z[1] === 45), "wing");
  const f = front({});
  assertOneAnswer(f, "front");
  const fSouth = f.report.faces.filter((x) => f.report.openings.some((o) => o.edge === x.edge));
  assert.deepEqual(fSouth.map((x) => x.kind), ["party"], "front: the south face, windowed above the block, is party (the low rest against it; a kind is over the whole height, PHP-302)");
  const c = court({});
  assertOneAnswer(c, "court");
  const cSouth = c.report.faces.filter((x) => c.report.openings.some((o) => o.edge === x.edge));
  assert.deepEqual(cSouth.map((x) => [x.kind, x.streets]), [["street", ["s8"]]], "court: the tower's south face, windowed above the block, is a street face on s8");
});

test("the cornice goes where the top storey faces a street: over a lower sibling in front, not under a raised one", () => {
  const cornice = { roofline: one("projecting_cornice") };
  // The 15 m block in front hides the street below its top only: the tower's top storey faces it, the cornice is drawn.
  assert.deepEqual(verdict(court(cornice), "roofline"), { honoured: true });
  // A block raised from 20 to 30 m in front: the storeys under it face the street (windows there), the top storey does not: no cornice.
  const raised = court(cornice, 20);
  const z0s = [...new Set(raised.report.openings.map((o) => raised.report.storeys[o.storey].z[0]))];
  assert.ok(z0s.length > 0 && z0s.every((z) => z < 20 - 1e-6), `windows only in storeys under the raised block (got storeys from ${z0s.join(", ")} m)`);
  assertOneAnswer(raised, "raised");
  assert.deepEqual(verdict(raised, "roofline"), { honoured: false, reason: "no street face at the top storey to carry it" });
  // With a second street the tower's east face sees at every height: the cornice runs along the east face, not along the south one (a street face under the raised block only).
  const out = towerAndBlockOut(COURT, cornice, 20, [COURT.street, COURT.east]);
  const tower = towerOf(out);
  assert.deepEqual(verdict(tower, "roofline"), { honoured: true });
  assert.deepEqual(tower.report.faces.filter((f) => f.kind === "street").map((f) => f.streets), [["s8"], ["s9"]], "both faces are street faces");
  // Whether a cornice's top (at 30 m) covers a point in the building's frame (e0 = the court's south edge: u east, v north from its west end).
  const covers = ([pu, pv]) => out.solids.filter((x) => x.id.endsWith("cornice")).some((c) => c.triangles.some((t) => {
    const [a, b, d] = t.map((k) => c.vertices[k]);
    if (![a, b, d].every((q) => Math.abs(q[2] - 30) < 1e-6)) return false;
    const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const [d1, d2, d3] = [side(a, b, [pu, pv]), side(b, d, [pu, pv]), side(d, a, [pu, pv])];
    return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
  }));
  assert.ok(covers([30.3, 24]), "the cornice runs 0.3 m out along the tower's east face");
  assert.ok(!covers([20, 15.7]), "no cornice 0.3 m out from the tower's south face");
});

test("the roofline verdict says why a street run at the top gets no cornice: its faces are party walls over their whole height (PHP-302)", () => {
  const a = tall({ tower: TALL_FLAT.setBack, outline: TALL_FLAT.outline, streets: [TALL_FLAT.street], whole: { ...TALL, roofline: one("projecting_cornice") } }).report.parts.find((p) => p.z[1] === 45);
  const why = { honoured: false, reason: "the top storey's street faces are party faces (a lower piece stands against them; a face's kind is over its whole height: PHP-302)" };
  assert.deepEqual(verdict(a, "roofline"), why);
  assert.deepEqual(verdict(front({ roofline: one("projecting_cornice") }), "roofline"), why);
});

test("the ground frontage goes where a base storey faces a street: none on a tower whose base a lower sibling hides", () => {
  for (const value of ["blank_wall", "large_glazing"]) {
    const c = court({ ground_frontage: one(value) });
    assert.ok(c.report.storeys.some((s) => s.zone === "base"), "the tower has a base zone");
    assert.equal(c.report.faces.filter((x) => x.kind === "street").length, 1, "the tower has a street face (above the block)");
    assert.deepEqual(verdict(c, "ground_frontage"), { honoured: false, reason: "no street face to carry it" }, `${value}: the tower's base stands behind the 15 m block`);
  }
  // side_walls not_exposed: the street face's base storeys, behind the block, take the body's windows, not the glazing: large_glazing is still not honoured.
  const c = court({ ground_frontage: one("large_glazing"), side_walls: one("not_exposed") });
  const street = c.report.faces.find((x) => x.kind === "street").edge;
  const baseOpenings = c.report.openings.filter((o) => o.edge === street && c.report.storeys[o.storey].zone === "base").length;
  assert.ok(baseOpenings > 0, "the street face has windows in its base (side_walls not_exposed)");
  assert.deepEqual(verdict(c, "ground_frontage"), { honoured: false, reason: "no street face to carry it" }, `not_exposed: ${baseOpenings} body windows in the base behind the block are no ground frontage`);
});

// ---- PHP-299: a multi_storey base is one row of the storey grid ------------
// The base's storeys are laid out by the same grid and layout code as every
// other storey; a multi_storey base is one row 2.3 storeys high (a guess, as
// its two rows of 1.3 and 1 storeys were), so the street glazing is one tall
// band, not two rows of windows with a spandrel ring between them.

const MULTI = { base_height: { pick: ["multi_storey"], storeys: 2, tall_ground_storey: false } };
// The heights of a solid's up-facing horizontal faces, with their areas.
function upFaces(solid) {
  const up = new Map();
  for (const t of solid.triangles) {
    const [a, b, c] = t.map((k) => solid.vertices[k]);
    if (a[2] !== b[2] || b[2] !== c[2]) continue;
    const area = ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    if (area > 1e-9) up.set(a[2], (up.get(a[2]) ?? 0) + area);
  }
  return up;
}
// Up-facing frame faces strictly between lo and hi: a ring standing between two bands of glass.
const ringsBetween = (solid, lo, hi) => [...upFaces(solid).keys()].filter((z) => z > lo && z < hi);

test("ground doors reserve separate bays in a glazed front, with estimated positions", () => {
  const doors = ["vehicle_entry", "service_doors"];
  const overrides = { ground_frontage: { pick: ["large_glazing", ...doors] } };
  const { out } = generate(RECT, { height: 6, levels: 2, streets: [streetBy(RECT, 0)], overrides });
  const spans = doors.map((value) => {
    const door = out.solids.find((s) => s.id === value);
    assert.ok(door, value);
    assert.match(door.ev, /^guess:/u);
    assert.ok(out.report.honoured.some((h) => h.param === "ground_frontage" && h.value === value));
    assert.equal(out.report.marks[value + "_edge"].value, 0);
    const xs = door.vertices.map(([x]) => x);
    return [Math.min(...xs), Math.max(...xs)];
  });
  const windows = out.report.openings.filter((o) => o.storey === 0 && o.edge === "e0");
  assert.ok(windows.length && openings(out, "e0", 1));
  assert.ok(spans[0][1] < spans[1][0] || spans[1][1] < spans[0][0]);
  for (const [lo, hi] of spans) assert.ok(windows.every((o) => o.to < lo || o.from > hi));
});

test("a door without a known location finds exposed ground even without a distinct base", () => {
  const overrides = { ground_frontage: one("service_doors"), base_height: one("no_distinct_base") };
  const neighbours = [{ id: "w900301", outline: ROW_WEST, top_m: 45 }, { id: "w900302", outline: ROW_EAST, top_m: 45 }];
  const { out } = generate(ROW_MIDDLE, { seen: ["e1"], neighbours, overrides });
  assert.ok([0, 2].includes(out.report.marks.service_doors_edge?.value));
  assert.ok(out.solids.some((s) => s.id === "service_doors"));
});

test("a narrow shop keeps both doors on the only photographed front when they fit", () => {
  const ring = [[0, 0], [4.5, 0], [4.5, 8], [0, 8]];
  const overrides = { ground_frontage: { pick: ["service_doors", "vehicle_entry"] } };
  const { out } = generate(ring, { overrides, seen: ["e0"], height: 4 });
  assert.equal(out.report.marks.vehicle_entry_edge.value, 0);
  assert.equal(out.report.marks.service_doors_edge.value, 0);
  assert.ok(out.report.marks.vehicle_entry_width_m.value >= 2.4);
  assert.ok(out.report.marks.service_doors_width_m.value >= 0.8);
});

test("a map vertex in a straight wall does not split the garage bay", () => {
  const overrides = { ground_frontage: one("vehicle_entry") };
  const ring = [[0, 0], [2, 0], [4, 0], [4, 8], [0, 8]];
  const { out } = generate(ring, { overrides, seen: ["e0", "e1"], height: 4 });
  const door = out.solids.find((s) => s.id === "vehicle_entry");
  assert.ok(door.vertices.every(([, y]) => Math.abs(y) < 0.2));
  const xs = door.vertices.map(([x]) => x);
  assert.ok(Math.min(...xs) < 1 && Math.max(...xs) > 3);
});

test("splitting one look into adjacent members does not duplicate its garage", () => {
  const members = [PAIR_WEST, PAIR_EAST].map((outline, i) => ({ id: "w90031" + i, outline, lo_m: 0, hi_m: 20, levels: 5, ev: "measured: made up" }));
  const { out } = generateParts({ outline: PAIR_OUTLINE, members, parts: [], streets: [PAIR_STREET], whole: { ground_frontage: one("vehicle_entry") } });
  assert.equal(out.solids.filter((s) => s.id.endsWith("vehicle_entry")).length, 1);
});

test("a short frontage fits a shutter with narrow jambs but never wraps it round a corner", () => {
  const overrides = { ground_frontage: one("vehicle_entry") };
  const draw = (w) => generate([[0, 0], [w, 0], [w, 2.5], [0, 2.5]], { height: 4, overrides }).out;
  assert.ok(draw(2.7).report.marks.vehicle_entry_width_m.value >= 2.4);
  const tiny = draw(2.3);
  assert.ok(!tiny.solids.some((s) => s.id === "vehicle_entry"));
  assert.ok(tiny.report.not_drawn.some((n) => n.value === "vehicle_entry" && /no clear/u.test(n.reason)));
});

test("two mapped floors keep the windows above an ordinary garage", () => {
  const overrides = { ground_frontage: one("vehicle_entry") };
  const { out } = generate(RECT, { height: 6, levels: 2, streets: [streetBy(RECT, 0)], overrides });
  assert.deepEqual(out.report.storeys, [{ zone: "base", z: [0, 3] }, { zone: "body", z: [3, 6] }]);
  assert.ok(openings(out, "e0", 1) > 0);
  assert.equal(out.report.marks.base_storey_m.value, 3);
  assert.match(out.report.marks.base_storey_m.ev, /^inferred: /u);
  assert.ok(!out.report.listed.some((l) => l.what === "base_height"));
});

test("the two-floor rule preserves tall entrances and skips unknown or implausible floor heights", () => {
  const tall = { base_height: { pick: ["one_storey"], tall_ground_storey: true } };
  for (const options of [{ height: 6, levels: 2, overrides: tall }, { height: 6 }, { height: 4, levels: 2 }]) {
    assert.equal(generate(RECT, options).out.report.storeys.length, 1);
  }
  const raw = readLook(look({ fit: fitRecord(RECT) }), "made-up/look.json");
  const box = massing({ outline: RECT, height: 6, levels: 2, heightEv: "guess: default height" });
  assert.equal(lookFacade(raw, box).report.storeys.length, 1);
});

test("PHP-299 T1 (PHP-330): a 2-storey base's ground row takes one tall band of glazing; the storey over it the body's bays", () => {
  const { out } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: MULTI });
  const s = 3.8;
  const storeys = out.report.storeys;
  assert.deepEqual(storeys.slice(0, 3).map((x) => x.zone), ["base", "base", "body"]);
  assert.ok(Math.abs(storeys[0].z[1] - 1.3 * s) < 1e-9, `the ground row is 1.3 storeys high: ${storeys[0].z}`);
  assert.ok(Math.abs(storeys[2].z[0] - 2.3 * s) < 1e-9, "the body starts 2.3 storeys up, as 1.1's multi_storey row ended");
  assert.equal(storeys.at(-1).z[1], 30, "the measured top is never moved");
  assert.ok(Math.abs(out.report.marks.base_storey_m.value - 1.3 * s) < 1e-4);
  assert.match(out.report.marks.base_storey_m.ev, /^guess: /u);
  // The glazing's bays along e0, as on a one-storey base, all in the ground row.
  const usable = 30 - 2 * (0.303 + 0.25);
  const wide = out.report.openings.filter((o) => o.edge === "e0" && o.to - o.from > 4);
  assert.equal(wide.length, Math.round(usable / 6));
  assert.ok(wide.every((o) => o.storey === 0));
  const frame = out.solids.find((x) => x.id === "base-0-frame");
  assert.deepEqual(ringsBetween(frame, 0.3 + 1e-6, 0.8 * 1.3 * s - 1e-6), [], "no ring inside the ground row's glazing");
  for (const [param, value] of [["base_height", "multi_storey"], ["ground_frontage", "large_glazing"]]) assert.ok(out.report.honoured.some((h) => h.param === param && h.value === value), param);
});

test("PHP-299 T2: a one_storey base is unchanged: 1.3 storeys high, the same glazing bays, the body's storeys above", () => {
  const { out } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)] });
  const s = 3.8;
  const storeys = out.report.storeys;
  assert.deepEqual(storeys.slice(0, 2).map((x) => [x.zone, x.z.map((z) => Math.round(z * 1e6) / 1e6)]), [["base", [0, 4.94]], ["body", [4.94, 8.74]]]);
  assert.ok(Math.abs(out.report.marks.base_storey_m.value - 1.3 * s) < 1e-9);
  const multi = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: MULTI }).out;
  const along = (o) => o.report.openings.filter((x) => x.edge === "e0" && x.storey === 0).map((x) => [x.from, x.to]);
  assert.deepEqual(along(multi), along(out), "the same glazing bays along the street face");
  const frame = out.solids.find((x) => x.id === "base-0-frame");
  assert.deepEqual(ringsBetween(frame, 0.3 + 1e-6, 0.8 * 1.3 * s - 1e-6), []);
});

test("PHP-299 T3 (PHP-330): a 2-storey base's side faces take the body's bays in both its rows; the 1.1 row's 11 m box now keeps its rows", () => {
  const { out } = generate(RECT, { height: 30, overrides: MULTI });
  assert.equal(out.report.counts.street, 0);
  assert.equal(out.report.storeys.filter((x) => x.zone === "base").length, 2);
  for (const i of [0, 1]) assert.equal(out.report.openings.filter((o) => o.edge === "e2" && o.storey === i).length, 10, `the body's bays on the back face, base row ${i}`);
  // 11 m: the ground row (4.94 m) and 0.75 of a storey fit, the whole base (8.74 m) and 0.75 do not: every storey is the base, listed.
  const low = generate(RECT, { height: 11, overrides: MULTI }).out;
  assert.deepEqual(low.report.storeys.map((x) => [x.zone, x.z.map((z) => Math.round(z * 1e6) / 1e6)]), [["base", [0, 4.94]], ["base", [4.94, 8.74]], ["base", [8.74, 11]]]);
  assert.ok(low.report.listed.some((l) => l.what === "base_height" && /2-storey multi_storey/u.test(l.reason)));
  const twelve = generate(RECT, { height: 12, overrides: MULTI }).out;
  assert.deepEqual(twelve.report.storeys.map((x) => [x.zone, x.z.map((z) => Math.round(z * 1e6) / 1e6)]), [["base", [0, 4.94]], ["base", [4.94, 8.74]], ["body", [8.74, 12]]]);
  assert.ok(!twelve.report.listed.some((l) => l.what === "base_height"));
});

test("PHP-299 T5 (PHP-330): in pieces, a piece standing on another has no base; a member's ground row cut by a band line keeps one clipped band, its street answered over the piece's own heights", () => {
  // The podium (0 to 3 m) takes part of the tower's plan in the lowest band,
  // so the tower (0 to 60 m, 15 levels: 4 m storeys, a 2-storey base: a
  // 5.2 m ground row and a storey) is two pieces, 0-3 and 3-60 m; the band
  // line at 3 m cuts its ground row.
  const tower = rect(24, 4, 44, 20);
  const { out } = flat({ outline: [[0, 0], [40, 0], [40, 4], [44, 4], [44, 20], [40, 20], [40, 24], [0, 24]], members: [flatMem("w1", P40, 0, 3, 1), flatMem("w2", tower, 0, 60, 15)], parts: [flatPart("podium", "w1", P40), flatPart("tower", "w2", tower, MULTI)] });
  const pieces = out.report.parts.filter((p) => p.covers === "w2");
  assert.deepEqual(pieces.map((p) => p.z), [[0, 3], [3, 60]]);
  const [lower, upper] = pieces;
  const r6 = (z) => Math.round(z * 1e6) / 1e6;
  assert.deepEqual(lower.report.storeys.map((x) => [x.zone, x.z.map(r6)]), [["base", [0, 3]]], "the lower piece: the ground row clipped at 3 m");
  assert.deepEqual(upper.report.storeys.slice(0, 3).map((x) => [x.zone, x.z.map(r6)]), [["base", [3, 5.2]], ["base", [5.2, 9.2]], ["body", [9.2, 13.2]]], "the upper piece: the rest of the ground row, the base's storey, then the member's grid");
  // The upper piece's south face stands over the podium's roof (3 m): above
  // the podium's top the street in front is seen, so its ground row is
  // glazed there (a mutant asking the street over the row's whole height,
  // 0 to 5.2 m, finds the podium in front and gives it the body's bays).
  // Its south and north faces (the 20 m runs) both stand over the podium's roof.
  const glazed = (len) => upper.report.openings.filter((o) => o.storey === 0 && Math.abs(o.run_length_m - len) < 0.1 && o.to - o.from > 4).length;
  assert.equal(glazed(16), Math.round((16 - 2 * (0.303 + 0.25)) / 6), "the east face's base row glazed (the west face's street lies 32 m off)");
  assert.equal(glazed(20), 2 * Math.round((20 - 2 * (0.303 + 0.25)) / 6), `the south and north faces' base row glazed over the podium's roof: ${JSON.stringify(upper.report.openings.filter((o) => o.storey === 0))}`);
  // Glazing only in a ground row: every piece's wide openings lie in a storey starting under 5.2 m.
  for (const p of out.report.parts) for (const o of p.report.openings.filter((x) => x.to - x.from > 4)) assert.ok(p.report.storeys[o.storey].z[0] < 5.2 - 1e-9, `${p.part}: glazing in storey ${o.storey}`);
  // A piece standing on another member has no base: the tower over a 12 m podium.
  const { out: stacked } = generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, parts: [{ id: "podium", covers: "w900301", ring: PODIUM_OUTLINE }, { id: "tower", covers: "w900302", ring: TOWER_RING, overrides: { ...CURTAIN, ...MULTI } }], streets: [PODIUM_STREET] });
  const top = stacked.report.parts.find((p) => p.part === "tower");
  assert.ok(!top.report.storeys.some((x) => x.zone === "base"), "the tower standing on the podium has no base");
});

// ---- PHP-330: a base height given in storeys (catalogue 1.2) --------------
// A base of N storeys is N rows of the storey grid: the ground row (1.3
// storeys, a guess, as before; it alone carries the ground frontage) and
// N - 1 ordinary storeys over it, in the base's wall, taking the body's
// windows on every face. One way only: the count is the look's.

const BASE = (n) => ({ base_height: { pick: ["multi_storey"], storeys: n, tall_ground_storey: false } });
const r6 = (z) => Math.round(z * 1e6) / 1e6;
const rows = (out) => out.report.storeys.map((x) => [x.zone, x.z.map(r6)]);

test("PHP-330 G1: a 7-storey base is a 1.3-storey ground row and 6 storeys over it, then the body; the measured top never moves", () => {
  const { out } = generate(RECT, { height: 60, streets: [streetBy(RECT, 0)], overrides: BASE(7) });
  const s = 3.8;
  const storeys = out.report.storeys;
  const base = storeys.filter((x) => x.zone === "base");
  assert.equal(base.length, 7, JSON.stringify(rows(out)));
  assert.deepEqual(base[0].z.map(r6), [0, r6(1.3 * s)], "the ground row");
  for (let k = 1; k < 7; k += 1) assert.ok(Math.abs(base[k].z[1] - base[k].z[0] - s) < 1e-9, `base storey ${k} is one storey high`);
  assert.equal(storeys[7].zone, "body");
  assert.ok(Math.abs(storeys[7].z[0] - 7.3 * s) < 1e-9, "the body starts over the base's 7.3 storeys");
  assert.equal(storeys.at(-1).z[1], 60);
  assert.deepEqual(out.report.marks.base_storeys, { value: 7, ev: "seen: look made-up-model 2026-01-20" });
  assert.ok(Math.abs(out.report.marks.base_storey_m.value - r4x(1.3 * s)) < 1e-9, "base_storey_m is the ground row's height");
  assert.ok(out.report.honoured.some((h) => h.param === "base_height" && h.value === "multi_storey"));
});
const r4x = (v) => Math.round(v * 1e4) / 1e4;

test("PHP-330 G2: only the ground row carries the ground frontage; the base's storeys over it take the body's windows, in the base's wall", () => {
  const { out } = generate(RECT, { height: 60, streets: [streetBy(RECT, 0)], overrides: BASE(7) });
  const usable = 30 - 2 * (0.303 + 0.25);
  const street = (i) => out.report.openings.filter((o) => o.edge === "e0" && o.storey === i);
  assert.equal(street(0).length, Math.round(usable / 6), "the ground row glazed in 6 m bays");
  assert.ok(street(0).every((o) => o.to - o.from > 4), "glazing bays");
  for (let i = 1; i < 7; i += 1) {
    assert.equal(street(i).length, 10, `base storey ${i}: the body's punched bays on the street face`);
    assert.ok(street(i).every((o) => o.to - o.from < 2), `base storey ${i}: punched windows, not glazing`);
  }
  // The base's storeys are drawn in the base's wall (stone), the body's in brick.
  const wallOfStorey = (i) => {
    const tier = out.report.tiers.find((t) => t.storeys.includes(i));
    return out.solids.find((x) => x.id === `${tier.id}-core`).far_swatch_mix.map((m) => m.swatch);
  };
  for (const i of [1, 6]) assert.ok(wallOfStorey(i).includes("stone_terracotta.2") && !wallOfStorey(i).includes("brick.1"), `storey ${i}: ${wallOfStorey(i)}`);
  assert.ok(wallOfStorey(7).includes("brick.1") && !wallOfStorey(7).includes("stone_terracotta.2"), `storey 7: ${wallOfStorey(7)}`);
  // The ground frontage is honoured on the ground row's street face.
  assert.ok(out.report.honoured.some((h) => h.param === "ground_frontage" && h.value === "large_glazing"));
});

test("PHP-330 G3: a 2-storey base stands as high as 1.1's multi_storey row (2.3 storeys) but is two rows: glazing under, the body's bays over", () => {
  const { out } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: BASE(2) });
  assert.deepEqual(rows(out).slice(0, 3), [["base", [0, 4.94]], ["base", [4.94, 8.74]], ["body", [8.74, 12.54]]]);
  assert.ok(out.report.openings.filter((o) => o.edge === "e0" && o.storey === 0).every((o) => o.to - o.from > 4));
  assert.equal(out.report.openings.filter((o) => o.edge === "e0" && o.storey === 1).length, 10);
  // one_storey is unchanged: the ground row alone, 1.3 storeys.
  assert.deepEqual(rows(generate(RECT, { height: 30 }).out).slice(0, 2), [["base", [0, 4.94]], ["body", [4.94, 8.74]]]);
  assert.equal(generate(RECT, { height: 30 }).out.report.marks.base_storeys.value, 1);
});

test("PHP-330 G4: a box lower than its base and 0.75 of a storey: every storey over the ground row is the base, listed; a box too low for the ground row is one row as before", () => {
  // 30 m holds the ground row and round(25.06 / 3.8) = 7 rows over it (the
  // last 2.26 m); a 7-storey base needs 27.74 m and 2.85 more.
  const low = generate(RECT, { height: 30, overrides: BASE(7) }).out;
  assert.ok(low.report.storeys.every((x) => x.zone === "base"), JSON.stringify(rows(low)));
  assert.equal(low.report.storeys.length, 8);
  assert.deepEqual(low.report.storeys[0].z.map(r6), [0, 4.94]);
  assert.equal(low.report.storeys.at(-1).z[1], 30);
  assert.ok(low.report.listed.some((l) => l.what === "base_height" && /7-storey multi_storey base/u.test(l.reason)), JSON.stringify(low.report.listed));
  // 31 m: 3.26 m over the base, at least 0.75 of a storey: a body storey, nothing listed.
  const enough = generate(RECT, { height: 31, overrides: BASE(7) }).out;
  assert.deepEqual(enough.report.storeys.map((x) => x.zone), [...Array(7).fill("base"), "body"]);
  assert.ok(!enough.report.listed.some((l) => l.what === "base_height"));
  // Too low for even the ground row and 0.75 of a storey: drawn whole as one base row (as for one_storey).
  const tiny = generate(RECT, { height: 7, overrides: BASE(7) }).out;
  assert.deepEqual(tiny.report.storeys, [{ zone: "base", z: [0, 7] }]);
  assert.ok(tiny.report.listed.some((l) => l.what === "base_height"));
});

test("PHP-330 G5: a part whose family is unseen takes the base and its storey count by rule from the outline's part", () => {
  const { out } = generateParts({ outline: PODIUM_OUTLINE, height: 60, members: [{ id: "w900301", outline: PODIUM_OUTLINE, lo_m: 0, hi_m: 60, levels: null, ev: "measured: made up" }], parts: [{ id: "unseen", covers: "w900301", ring: PODIUM_OUTLINE, overrides: { family: one("cannot_tell"), base_height: one("cannot_tell") } }], whole: BASE(5), streets: [PODIUM_STREET] });
  const piece = out.report.parts.find((p) => p.part === "unseen");
  assert.equal(piece.report.storeys.filter((x) => x.zone === "base").length, 5, JSON.stringify(piece.report.storeys));
  assert.deepEqual(piece.report.marks.base_storeys, { value: 5, ev: "guess: dressed by rule from the part whole" });
});

// ---- Catalogue 1.2 bundle (PHP-334): a tall ground storey ------------------
// One yes/no answer: a tall ground storey's row is drawn 2.3 storeys high (a
// guess, as the 1.3 of an ordinary one), the base's other storeys and the
// body over it as before. The measured top never moves.

const TALL_ONE = { base_height: { pick: ["one_storey"], tall_ground_storey: true } };
const TALL_BASE = (n) => ({ base_height: { pick: ["multi_storey"], storeys: n, tall_ground_storey: true } });

test("TG-G1: a tall ground storey is one row 2.3 storeys high, carrying the ground frontage; the body starts over it; marked seen", () => {
  const s = 3.8;
  const { out } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: TALL_ONE });
  assert.deepEqual(rows(out).slice(0, 2), [["base", [0, r6(2.3 * s)]], ["body", [r6(2.3 * s), r6(3.3 * s)]]]);
  assert.equal(out.report.storeys.filter((x) => x.zone === "base").length, 1);
  assert.equal(out.report.storeys.at(-1).z[1], 30);
  assert.ok(Math.abs(out.report.marks.base_storey_m.value - r4x(2.3 * s)) < 1e-9, "base_storey_m is the tall ground row's height");
  assert.match(out.report.marks.base_storey_m.ev, /^guess: .*tall ground storey 2\.3 storeys/u);
  assert.deepEqual(out.report.marks.tall_ground_storey, { value: 1, ev: "seen: look made-up-model 2026-01-20" }, "marks are numbers: 1 yes, 0 no");
  assert.ok(out.report.openings.filter((o) => o.edge === "e0" && o.storey === 0).every((o) => o.to - o.from > 4), "the ground row's glazing bays");
  assert.ok(out.report.honoured.some((h) => h.param === "base_height" && h.value === "one_storey"));
  // Answered false it is the ordinary 1.3-storey row, also marked.
  const plain = generate(RECT, { height: 30, overrides: { base_height: { pick: ["one_storey"], tall_ground_storey: false } } }).out;
  assert.deepEqual(rows(plain)[0], ["base", [0, 4.94]]);
  assert.deepEqual(plain.report.marks.tall_ground_storey, { value: 0, ev: "seen: look made-up-model 2026-01-20" });
});

test("TG-G2: a tall ground storey under a 3-storey base: the tall row, then two ordinary base storeys, then the body", () => {
  const s = 3.8;
  const { out } = generate(RECT, { height: 40, streets: [streetBy(RECT, 0)], overrides: TALL_BASE(3) });
  assert.deepEqual(rows(out).slice(0, 4), [["base", [0, r6(2.3 * s)]], ["base", [r6(2.3 * s), r6(3.3 * s)]], ["base", [r6(3.3 * s), r6(4.3 * s)]], ["body", [r6(4.3 * s), r6(5.3 * s)]]]);
  for (const i of [1, 2]) assert.equal(out.report.openings.filter((o) => o.edge === "e0" && o.storey === i).length, 10, `base storey ${i}: the body's punched bays`);
});

test("TG-G3: a box too low for the tall row and 0.75 of a storey is drawn whole as the base, listed naming the tall ground storey", () => {
  // 2.3 * 3.8 = 8.74 m, and 2.85 m over it: 11.59 m.
  const low = generate(RECT, { height: 11, overrides: TALL_ONE }).out;
  assert.deepEqual(low.report.storeys, [{ zone: "base", z: [0, 11] }]);
  assert.ok(low.report.listed.some((l) => l.what === "base_height" && /tall ground storey/u.test(l.reason)), JSON.stringify(low.report.listed));
  const enough = generate(RECT, { height: 12, overrides: TALL_ONE }).out;
  assert.deepEqual(rows(enough), [["base", [0, 8.74]], ["body", [8.74, 12]]]);
  assert.ok(!enough.report.listed.some((l) => l.what === "base_height"));
  // The same box with an ordinary ground storey keeps its rows.
  assert.deepEqual(rows(generate(RECT, { height: 11 }).out).map((x) => x[0]), ["base", "body", "top"]);
});

test("TG-G4: a part whose family is unseen takes the tall ground storey by rule from the outline's part; a family default base is not tall, marked guessed", () => {
  const { out } = generateParts({ outline: PODIUM_OUTLINE, height: 60, members: [{ id: "w900301", outline: PODIUM_OUTLINE, lo_m: 0, hi_m: 60, levels: null, ev: "measured: made up" }], parts: [{ id: "unseen", covers: "w900301", ring: PODIUM_OUTLINE, overrides: { family: one("cannot_tell"), base_height: one("cannot_tell") } }], whole: TALL_BASE(2), streets: [PODIUM_STREET] });
  const piece = out.report.parts.find((p) => p.part === "unseen");
  assert.deepEqual(piece.report.marks.tall_ground_storey, { value: 1, ev: "guess: dressed by rule from the part whole" });
  const ground = piece.report.storeys[0];
  assert.ok(Math.abs(ground.z[1] - ground.z[0] - 2.3 * piece.report.marks.storey_m.value) < 1e-3, JSON.stringify(piece.report.storeys));
  // A seen family, an unseen base: the family's default base, one ordinary storey.
  const fam = generate(RECT, { height: 30, overrides: { base_height: one("cannot_tell") } }).out;
  assert.equal(fam.report.marks.tall_ground_storey.value, 0);
  assert.match(fam.report.marks.tall_ground_storey.ev, /^guess: the family masonry_block's default base_height/u);
  assert.deepEqual(rows(fam)[0], ["base", [0, 4.94]]);
});

test("TG-G6: a tall ground storey under a 3-storey base in a box just too low for the whole base and 0.75 of a storey: every storey is the base, listed (break K5)", () => {
  // Tall: 8.74 + 2 x 3.8 + 2.85 = 19.19 m needed; 17 m is too low (an ordinary row would need only 15.39 m).
  const { out } = generate(RECT, { height: 17, overrides: TALL_BASE(3) });
  assert.ok(out.report.storeys.every((x) => x.zone === "base"), JSON.stringify(rows(out)));
  assert.deepEqual(rows(out)[0], ["base", [0, 8.74]]);
  assert.ok(out.report.listed.some((l) => l.what === "base_height" && /3-storey multi_storey base on a tall ground storey \(16\.34 m\)/u.test(l.reason)), JSON.stringify(out.report.listed));
});

test("TG-G7: a part whose family is unseen, with an unseen outline part, takes the tall ground storey from the sibling part sharing its wall (break K7)", () => {
  const A = [[0, 0], [20, 0], [20, 15], [0, 15]];
  const B = [[20, 0], [40, 0], [40, 15], [20, 15]];
  const outline = [[0, 0], [40, 0], [40, 15], [0, 15]];
  const { out } = generateParts({ outline: SHIFT(outline), height: 20, members: [flatMem("w1", A, 0, 20), flatMem("w2", B, 0, 20)], parts: [flatPart("seen", "w1", A, TALL_ONE), flatPart("unseen", "w2", B, { family: one("cannot_tell"), base_height: one("cannot_tell") })], whole: { family: one("cannot_tell"), base_height: one("cannot_tell") }, streets: [{ id: "loop", line: SHIFT([[-8, -8], [48, -8], [48, 23], [-8, 23], [-8, -8]]) }] });
  const piece = out.report.parts.find((p) => p.part === "unseen");
  assert.deepEqual(piece.report.marks.tall_ground_storey, { value: 1, ev: "guess: dressed by rule from the part seen" });
  const ground = piece.report.storeys[0];
  assert.ok(Math.abs(ground.z[1] - ground.z[0] - 2.3 * piece.report.marks.storey_m.value) < 1e-3, JSON.stringify(piece.report.storeys));
});

test("TG-G5: a read look whose base has no tall_ground_storey answer is refused by the generator, never taken as an ordinary storey (break T10)", () => {
  const read = readLook(look({ fit: fitRecord(RECT) }), "made-up/look.json");
  for (const bad of [undefined, null, 1]) {
    const broken = { ...read, tall_ground_storey: bad, parts: read.parts.map((p) => ({ ...p, tall_ground_storey: bad })) };
    assert.throws(() => lookFacade(broken, massing({ outline: RECT, height: 30 })), /base_height one_storey gives no tall_ground_storey answer/u, String(bad));
  }
});

// ---- Catalogue 1.2 bundle: the base's own window arrangement -------------
// window_arrangement is answered per zone (base, body, top) like the wall;
// each storey takes its zone's arrangement, so a podium of punched stone
// stands under a curtain-wall body.

const PODIUM_LOOK = { ...BASE(7), window_arrangement: zoned("curtain_wall", { base: "punched" }), window_shape: one("upright"), wall_material: { base: one("stone_terracotta"), body: one("glass"), top: one("same_as_body") }, wall_colour: { base: one("tan"), body: one("charcoal"), top: one("same_as_body") }, frame_colour: one("dark") };

test("Z2: each storey takes its zone's arrangement: a 7-storey punched base under a curtain-wall body", () => {
  const { out } = generate(RECT, { height: 60, streets: [streetBy(RECT, 0)], overrides: PODIUM_LOOK });
  const at = (i) => out.report.openings.filter((o) => o.edge === "e2" && o.storey === i);
  for (let i = 1; i < 7; i += 1) assert.equal(at(i).length, 10, `base storey ${i}: punched, 10 bays of 3 m`);
  const body = at(8);
  assert.ok(body.length >= 18, `the body: curtain-wall mullion bays of 1.5 m (${body.length})`);
  // The base storeys' cores are the stone wall's colour, never the glass wall's.
  const mixOf = (i) => out.solids.find((x) => x.id === `${out.report.tiers.find((t) => t.storeys.includes(i)).id}-core`).far_swatch_mix.map((m) => m.swatch);
  assert.ok(mixOf(3).includes("stone_terracotta.3"), JSON.stringify(mixOf(3)));
  // No tier joins a base storey and a body storey.
  for (const t of out.report.tiers) assert.ok(t.storeys.every((i) => out.report.storeys[i].zone === "base") || t.storeys.every((i) => out.report.storeys[i].zone !== "base"), JSON.stringify(t));
});

test("Z3: the report gives the arrangement per zone, honoured where that zone has windows; an absent zone is not drawn", () => {
  const { out } = generate(RECT, { height: 60, streets: [streetBy(RECT, 0)], overrides: PODIUM_LOOK });
  const v = (zone) => out.report.honoured.find((h) => h.param === "window_arrangement" && h.zone === zone)?.value;
  assert.deepEqual([v("base"), v("body"), v("top")], ["punched", "curtain_wall", "curtain_wall"]);
  // A 5 m box: drawn whole as its base, so no body or top zone.
  const low = generate(RECT, { height: 5, overrides: PODIUM_LOOK }).out;
  assert.ok(low.report.not_drawn.some((n) => n.param === "window_arrangement" && n.zone === "body" && /no body zone is drawn/u.test(n.reason)), JSON.stringify(low.report.not_drawn));
});

test("Z4: an unseen base arrangement takes the body's by rule, marked guessed; an unseen body its family's default", () => {
  const { out } = generate(RECT, { height: 60, streets: [streetBy(RECT, 0)], overrides: { ...PODIUM_LOOK, window_arrangement: zoned("curtain_wall", { base: "cannot_tell" }) } });
  const base = out.report.honoured.find((h) => h.param === "window_arrangement" && h.zone === "base");
  assert.deepEqual([base.value, base.ev], ["curtain_wall", "guess: the body's window arrangement, by rule"]);
  const unseen = generate(RECT, { height: 60, overrides: { window_arrangement: zoned("cannot_tell") } }).out;
  const body = unseen.report.honoured.find((h) => h.param === "window_arrangement" && h.zone === "body");
  assert.deepEqual([body.value, body.ev], ["punched", "guess: the family masonry_block's default window_arrangement (body)"]);
});

test("Z5: storeys of one wall but two arrangements are two tiers, even with no windows to tell them apart", () => {
  const SAME_WALL = { ...BASE(3), window_arrangement: zoned("punched", { base: "grid_infill" }), wall_material: { base: one("same_as_body"), body: one("stone_terracotta"), top: one("same_as_body") }, wall_colour: { base: one("same_as_body"), body: one("tan"), top: one("same_as_body") } };
  const { out } = generate(RECT, { height: 30, overrides: { ...SAME_WALL, side_walls: one("blank") } });
  const zoneOf = (i) => out.report.storeys[i].zone;
  for (const t of out.report.tiers) assert.ok(t.storeys.every((i) => zoneOf(i) === "base") || t.storeys.every((i) => zoneOf(i) !== "base"), JSON.stringify(out.report.tiers));
});

// ---- Catalogue 1.2 bundle: roofline overhanging_eave ---------------------
// A thin roof slab overhanging the top wall on every exposed (non-party)
// face, drawn by the cornice's path: the outline united with strips outside
// those edges, bevelled at convex corners; the top storey's glass runs up
// under it.

const EAVE = { roofline: one("overhanging_eave") };

test("E1: an overhanging eave is a 0.3 m slab 1.2 m out round every exposed face, street or not; the top storey's windows run up under it", () => {
  const { out, fit } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: EAVE });
  const eave = out.solids.find((s) => s.id === "eave");
  assert.ok(eave, `an eave solid: ${out.solids.map((s) => s.id).join(", ")}`);
  assert.ok(!out.solids.some((s) => s.id === "cornice"));
  const zs = eave.vertices.map((p) => p[2]);
  assert.deepEqual([Math.min(...zs), Math.max(...zs)].map((z) => Math.round(z * 1e6) / 1e6), [29.7, 30]);
  const reach = Math.max(...eave.vertices.map((p) => outside(out, fit, p)));
  assert.ok(Math.abs(reach - 1.2) < 1e-4, `reach ${reach}`);
  // Out along all four faces, the three non-street ones too: every corner of the outline lies inside the eave's plan by 1.2 m both ways.
  const us = eave.vertices.map((p) => p[0]);
  const vs = eave.vertices.map((p) => p[1]);
  assert.ok(Math.abs(Math.max(...us) - Math.min(...us) - 32.4) < 1e-4, `along e0: ${Math.max(...us) - Math.min(...us)}`);
  assert.ok(Math.abs(Math.max(...vs) - Math.min(...vs) - 20.4) < 1e-4, `across: ${Math.max(...vs) - Math.min(...vs)}`);
  assert.deepEqual([out.report.marks.eave_out_m.value, out.report.marks.eave_m.value], [1.2, 0.3]);
  assert.match(out.report.marks.eave_out_m.ev, /^guess: /u);
  assert.ok(out.report.honoured.some((h) => h.param === "roofline" && h.value === "overhanging_eave"));
  // The top tier stops under the slab and still has windows.
  const last = out.report.tiers.at(-1);
  const lastSolids = out.solids.filter((s) => s.id === `${last.id}-core` || s.id === `${last.id}-frame`);
  assert.equal(lastSolids.length, 2, "the top tier has a core and a frame (windows)");
  for (const s of lastSolids) assert.ok(Math.abs(Math.max(...s.vertices.map((p) => p[2])) - 29.7) < 1e-6, s.id);
  assert.equal(out.report.marks.cornice_out_m, undefined);
});

test("E2: no eave strip along a party wall; the eave stays inside the building file's overhang", () => {
  const neighbours = [{ id: "w900301", outline: ROW_WEST, top_m: 45 }, { id: "w900302", outline: ROW_EAST, top_m: 45 }];
  const { out, fit } = generate(ROW_MIDDLE, { neighbours, streets: [{ id: "s1", line: ROW_STREET }], overrides: EAVE });
  const eave = out.solids.find((s) => s.id === "eave");
  assert.ok(eave);
  // The party faces (east and west, x 60 and 72 in plan) get no strip: the slab spans only the 12 m between them along the street.
  const us = eave.vertices.map((p) => p[0]);
  assert.ok(Math.abs(Math.max(...us) - Math.min(...us) - 12) < 1e-3, `along the street: ${Math.max(...us) - Math.min(...us)}`);
  assert.ok(Math.max(...eave.vertices.map((p) => outside(out, fit, p))) <= 1.2 + 1e-4);
});

// ---- Catalogue 1.2 bundle: a ledge gives way to a sibling (rule C, owner 2026-12-08) ----
// Both ledges (cornice and eave), one rule: along each face, the stretch
// within the ledge's reach and 1 cm of a sibling beside it at the ledge's
// height has no ledge, cut across the face; a stub shorter than twice the
// reach that the cut leaves is dropped. Every kept strip starts at its own
// wall, so a sibling's clearance can no longer leave open air between a
// strip and the wall (n08's pocket); any gap inside a ledge is refused.

// The thin-wing case (n08's, made up): the outline's rest (0 to 30 m) is a
// block and a wing 0.7 to 2 m wide up the east side of a 50 m tower whose
// east face leans. The rest's faces: e0 south, e1 east (x 41.5), e2 north
// stub (2 m, beside the tower's corner), e3 and e4 against the tower, e5 west.
const WING_OUTLINE = [[0, 0], [41.5, 0], [41.5, 48], [0, 48]];
const WING_TOWER = [[0, 21], [40.8, 21], [39.5, 48], [0, 48]];
const wing = (roof) => generateParts({ outline: SHIFT(WING_OUTLINE), height: 30, members: [flatMem("w1", WING_TOWER, 0, 50, 12)], parts: [flatPart("tower", "w1", WING_TOWER, roof)], whole: roof, streets: [{ id: "loop", line: SHIFT([[-8, -8], [58, -8], [58, 56], [-8, 56], [-8, -8]]) }] });
// Whether a plan point (made-up metres, before SHIFT) lies under a ledge solid's top.
function underTop(out, solid, [x, y]) {
  const p = out.frame.toFrame([x + 8000, y + 8000]);
  const zTop = Math.max(...solid.vertices.map((v) => v[2]));
  return solid.triangles.some((t) => {
    const [a, b, c] = t.map((k) => solid.vertices[k]);
    if ([a, b, c].some((v) => Math.abs(v[2] - zTop) > 1e-6)) return false;
    const d = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (w[0] - u[0]) * (v[1] - u[1]);
    const [s1, s2, s3] = [d(a, b, p), d(b, c, p), d(c, a, p)];
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  });
}

test("L1: the thin wing's eave gives way along the face where the tower is within 1.21 m, the cut's 0.79 m stub dropped, said with its length; no gap is closed over (n08's pocket cannot arise)", () => {
  const { out } = wing(EAVE);
  const eave = out.solids.find((s) => s.id === "whole-eave");
  assert.ok(eave, out.solids.map((s) => s.id).join(", "));
  const roof = out.report.listed.filter((l) => l.what === "roofline");
  // Expected, sampled independently against the tower ring: e1 cut 20.013 to 31.621 m (11.608 m), e2 cut 1.211 m and its 0.789 m stub dropped (2 m), e5 cut 1.21 m.
  const said = roof.map((l) => l.reason.match(/^the eave gives way to a sibling beside it: ([\d.]+) m of (\d+) faces? without it, (\d+) stubs? under 2\.4 m dropped$/u)).find(Boolean);
  assert.ok(said, JSON.stringify(roof));
  assert.ok(Math.abs(Number(said[1]) - 14.818) < 0.02, said[0]);
  assert.deepEqual([said[2], said[3]], ["3", "1"]);
  assert.ok(!roof.some((l) => /closes over/u.test(l.reason)), "the ledge-gap rule is gone");
  // Where the eave is: out from the wing's face below and above the cut, not along the cut; none on the north stub; the west face up to 1.21 m short of the tower.
  for (const [p, under, what] of [[[42.1, 10], true, "e1 below the cut"], [[42.1, 40], true, "e1 above the cut"], [[42.1, 26], false, "e1 along the cut"], [[42.1, 20.5], false, "e1 just inside the cut"], [[41.0, 48.6], false, "the dropped stub on e2"], [[-0.6, 10], true, "e5"], [[-0.6, 20.5], false, "e5 within 1.21 m of the tower"], [[41.8, 48.3], false, "no corner bevel where e2's strip was dropped (break K10)"]]) {
    assert.equal(underTop(out, eave, p), under, what);
  }
});

test("L2: both caps of a projecting eave span a narrow mouth and leave the court open", () => {
  const court = [[0, 0], [30, 0], [30, 30], [16, 30], [16, 20], [20, 20], [20, 10], [10, 10], [10, 20], [14, 20], [14, 30], [0, 30]];
  const { out } = generateParts({ outline: SHIFT(court), height: 20, members: [], parts: [], whole: EAVE, streets: [{ id: "loop", line: SHIFT([[-8, -8], [38, -8], [38, 38], [-8, 38], [-8, -8]]) }] });
  const eave = out.solids.find((s) => s.id === "eave");
  assert.ok(eave);
  const underside = { ...eave, vertices: eave.vertices.map(([x, y, z]) => [x, y, -z]) };
  for (const cap of [eave, underside]) {
    assert.equal(underTop(out, cap, [15, 26]), true, "the returns meet across the mouth");
    assert.equal(underTop(out, cap, [15, 15]), false, "the cap leaves the court open");
    assert.equal(underTop(out, cap, [10.6, 15]), true, "the strip continues along the court");
  }
  assert.ok(out.report.listed.some((l) => l.what === "roofline" && /leaves 1 open well/u.test(l.reason)));
});

test("L3: the cornice gives way by the same rule at its own reach (0.61 m): the wing's face keeps it, the stub and the west face's end do not", () => {
  const { out } = wing({ roofline: one("projecting_cornice") });
  const cornice = out.solids.find((s) => s.id === "whole-cornice");
  assert.ok(cornice, out.solids.map((s) => s.id).join(", "));
  const roof = out.report.listed.filter((l) => l.what === "roofline");
  // Expected: e2 cut 0.611 m (its 1.389 m rest kept, not under 1.2 m), e5 cut 0.61 m; e1 is 0.7 m or more from the tower.
  const said = roof.map((l) => l.reason.match(/^the cornice gives way to a sibling beside it: ([\d.]+) m of (\d+) faces? without it$/u)).find(Boolean);
  assert.ok(said, JSON.stringify(roof));
  assert.ok(Math.abs(Number(said[1]) - 1.221) < 0.02, said[0]);
  assert.equal(said[2], "2");
  for (const [p, under, what] of [[[41.8, 26], true, "e1 along the whole wing"], [[40.7, 48.3], true, "e2's kept 1.389 m"], [[39.7, 48.3], false, "e2 within 0.61 m of the tower"], [[-0.3, 20.6], false, "e5 within 0.61 m"]]) {
    assert.equal(underTop(out, cornice, p), under, what);
  }
});

test("L5: a face across a 1.5 m notch from a sibling is not cut (beyond the reach) but its strip is kept 1.21 m clear of the sibling, so two siblings' ledges never meet in open air (break R8)", () => {
  // The outline's rest: a block and a link along the north over a tower
  // member standing 1.5 m east of the block across a notch open to the south.
  const outline = [[0, 0], [10, 0], [10, 10], [11.5, 10], [11.5, 0], [20, 0], [20, 12], [0, 12]];
  const tower = [[11.5, 0], [20, 0], [20, 10], [11.5, 10]];
  const { out } = generateParts({ outline: SHIFT(outline), height: 30, members: [flatMem("w1", tower, 0, 50, 12)], parts: [flatPart("tower", "w1", tower, EAVE)], whole: EAVE, streets: [{ id: "loop", line: SHIFT([[-8, -8], [28, -8], [28, 20], [-8, 20], [-8, -8]]) }] });
  const eave = out.solids.find((s) => s.id === "whole-eave");
  assert.ok(eave, out.solids.map((s) => s.id).join(", "));
  const frame = (r) => r.map(([x, y]) => out.frame.toFrame([x + 8000, y + 8000]));
  const dist = (v, ring) => (pointInRing(v, ring) ? 0 : Math.min(...ring.map((a, k) => {
    const b = ring[(k + 1) % ring.length], d = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((v[0] - a[0]) * d[0] + (v[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
    return Math.hypot(v[0] - a[0] - t * d[0], v[1] - a[1] - t * d[1]);
  })));
  // The rest's own roof touches the tower along their shared wall: only the eave out past the rest's walls counts.
  const rest = frame([[0, 0], [10, 0], [10, 10], [20, 10], [20, 12], [0, 12]]);
  const ring = frame(tower);
  const past = eave.vertices.filter((v) => dist(v, rest) > 1e-3);
  assert.ok(past.length > 0);
  const gap = Math.min(...past.map((v) => dist(v, ring)));
  assert.ok(gap >= 1.2 - 1e-3, `the eave comes ${gap} m from the tower`);
  // The block's east face keeps a strip into the notch (0.29 m of it).
  assert.ok(underTop(out, eave, [10.15, 5]), "the block's east face keeps its trimmed strip");
});

test("L6: a stub between 1.2 and 2.4 m that a cut leaves is dropped: the limit is 2 x out, not 1 x (break K2)", () => {
  // The wing 1.9 to 3.2 m wide (out of the tower's reach) and a 3.2 m north face beside the tower's corner:
  // its cut (1.211 m, sampled independently) leaves a 1.989 m stub, dropped; e5's end is cut 1.21 m.
  const outline = [[0, 0], [42.7, 0], [42.7, 48], [0, 48]];
  const { out } = generateParts({ outline: SHIFT(outline), height: 30, members: [flatMem("w1", WING_TOWER, 0, 50, 12)], parts: [flatPart("tower", "w1", WING_TOWER, EAVE)], whole: EAVE, streets: [{ id: "loop", line: SHIFT([[-8, -8], [58, -8], [58, 56], [-8, 56], [-8, -8]]) }] });
  const eave = out.solids.find((s) => s.id === "whole-eave");
  const said = out.report.listed.map((l) => l.reason.match(/^the eave gives way to a sibling beside it: ([\d.]+) m of (\d+) faces? without it, (\d+) stubs? under 2\.4 m dropped$/u)).find(Boolean);
  assert.ok(said, JSON.stringify(out.report.listed.filter((l) => l.what === "roofline")));
  assert.ok(Math.abs(Number(said[1]) - 4.41) < 0.02, said[0]);
  assert.deepEqual([said[2], said[3]], ["2", "1"]);
  assert.equal(underTop(out, eave, [41.5, 48.6]), false, "the 1.989 m stub is dropped");
  assert.equal(underTop(out, eave, [43.3, 30]), true, "the wing's east face keeps its eave");
});

test("L7: a sibling lower than the ledge does not cut it: only one standing through the ledge's height gives way (break K3)", () => {
  // The thin wing again, the tower only 20 m high under the rest's 30 m eave.
  const { out } = generateParts({ outline: SHIFT(WING_OUTLINE), height: 30, members: [flatMem("w1", WING_TOWER, 0, 20, 5)], parts: [flatPart("tower", "w1", WING_TOWER, EAVE)], whole: EAVE, streets: [{ id: "loop", line: SHIFT([[-8, -8], [58, -8], [58, 56], [-8, 56], [-8, -8]]) }] });
  const eave = out.solids.find((s) => s.id === "whole-eave");
  assert.ok(eave, out.solids.map((s) => s.id).join(", "));
  assert.ok(!out.report.listed.some((l) => l.part === "whole" && /gives way/u.test(l.reason)), JSON.stringify(out.report.listed.filter((l) => l.what === "roofline")));
  assert.equal(underTop(out, eave, [42.1, 26]), true, "e1 keeps its eave beside the low tower");
});

test("L4: a short face no sibling cuts keeps its ledge: only a stub a cut leaves is dropped", () => {
  const chamfer = [[0, 0], [30, 0], [30, 17], [29, 18], [0, 18]];
  const { out } = generate(chamfer, { height: 30, overrides: EAVE });
  const eave = out.solids.find((s) => s.id === "eave");
  // The 1.41 m chamfer's strip: 0.6 m out from its middle.
  const p = out.frame.toFrame([29.5 + 0.6 * Math.SQRT1_2, 17.5 + 0.6 * Math.SQRT1_2]);
  const zTop = Math.max(...eave.vertices.map((v) => v[2]));
  const d = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (w[0] - u[0]) * (v[1] - u[1]);
  assert.ok(eave.triangles.some((t) => {
    const [a, b, c] = t.map((k) => eave.vertices[k]);
    if ([a, b, c].some((v) => Math.abs(v[2] - zTop) > 1e-6)) return false;
    const [s1, s2, s3] = [d(a, b, p), d(b, c, p), d(c, a, p)];
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  }), "the chamfer has its strip");
  assert.ok(!out.report.listed.some((l) => /gives way/u.test(l.reason)));
});

test("E3: the podium's eave stops under the tower standing on it, said; the tower has its own", () => {
  const { out } = generateParts({ outline: PODIUM_OUTLINE, members: PODIUM_MEMBERS, parts: [{ id: "podium", covers: "w900301", ring: PODIUM_OUTLINE, overrides: EAVE }, { id: "tower", covers: "w900302", ring: TOWER_RING, overrides: EAVE }], streets: [PODIUM_STREET] });
  assert.ok(out.solids.some((s) => s.id === "tower-eave"), out.solids.map((s) => s.id).join(", "));
  // The podium's eave stops under the tower (its strips only where the tower does not stand).
  assert.ok(out.solids.some((s) => s.id === "podium-eave"));
  assert.ok(out.report.listed.some((l) => l.part === "podium" && l.what === "roofline" && /eave stops under/u.test(l.reason)), JSON.stringify(out.report.listed.filter((l) => l.what === "roofline")));
});

// ---- Catalogue 1.2 bundle: window_arrangement vertical_strips ------------
// Tall glass strips between full-height piers at the wall's face; between
// floors the strip's spandrel stands back in the plane of the glass, in the
// frame colour, so the piers dominate.

const STRIPS = { window_arrangement: zoned("vertical_strips"), relief: one("flat"), frame_colour: one("dark") };
// How far a frame point lies inside a convex footprint (0 on or outside).
function insideDepth(out, fit, p) {
  const foot = fit.ring.map(out.frame.toFrame);
  if (!pointInRing(p, foot)) return 0;
  return Math.min(...foot.map((a, k) => {
    const b = foot[(k + 1) % foot.length];
    const d = [b[0] - a[0], b[1] - a[1]];
    return Math.abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) / Math.hypot(...d);
  }));
}

test("V1: vertical strips: the family's bays, each a strip between 1 m piers; honoured", () => {
  const { out } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: STRIPS });
  const row = out.report.openings.filter((o) => o.edge === "e2" && o.storey === 3);
  assert.equal(row.length, 10, "round(29 / 3) strips along the 30 m face");
  const piers = row.slice(1).map((o, j) => o.from - row[j].to);
  for (const pier of piers) assert.ok(Math.abs(pier - 1) < 1e-6, `pier ${pier}`);
  assert.equal(out.report.marks.strip_pier_m.value, 1);
  assert.ok(out.report.honoured.some((h) => h.param === "window_arrangement" && h.zone === "body" && h.value === "vertical_strips"));
  assert.ok(out.report.honoured.some((h) => h.param === "frame_colour" && h.value === "dark"), "the spandrels carry the frame colour");
});

test("V2: the spandrels between floors stand back in the glass's plane in the frame colour; the piers stay at the wall's face", () => {
  const { out, fit } = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: STRIPS });
  const tier = out.report.tiers.find((t) => t.storeys.length >= 3 && t.zone === "body");
  const frame = out.solids.find((s) => s.id === `${tier.id}-frame`);
  const zs = frame.vertices.map((p) => p[2]);
  const [lo, hi] = [Math.min(...zs), Math.max(...zs)];
  // The piers' vertices lie at their bottom and top (the tier's middle storeys hold only spandrel slabs).
  const pierZ = [...new Set(zs)].sort((a, b) => a - b);
  const inner = frame.vertices.filter((p) => p[2] > pierZ[1] + 1e-6 && p[2] < pierZ.at(-2) - 1e-6);
  assert.ok(inner.length > 0, "spandrel slabs between the floors");
  for (const p of inner) assert.ok(insideDepth(out, fit, p) >= 0.12 - 1e-6, `a spandrel point ${insideDepth(out, fit, p)} m in, at ${p[2]} (tier ${lo} to ${hi})`);
  // The piers reach the wall's face (within the pier set-back).
  assert.ok(frame.vertices.some((p) => insideDepth(out, fit, p) <= 0.02 + 1e-6));
  // The spandrels are drawn in the frame swatch.
  assert.ok(frame.ranges.some((r) => r.swatch === PALETTE.frame.dark), JSON.stringify(frame.ranges.map((r) => r.swatch)));
  // A framed grid's floor bands stand at the face: the contrast.
  const grid = generate(RECT, { height: 30, streets: [streetBy(RECT, 0)], overrides: { ...STRIPS, window_arrangement: zoned("grid_infill") } });
  const gTier = grid.out.report.tiers.find((t) => t.storeys.length >= 3 && t.zone === "body");
  const gFrame = grid.out.solids.find((s) => s.id === `${gTier.id}-frame`);
  const gz = [...new Set(gFrame.vertices.map((p) => p[2]))].sort((a, b) => a - b);
  assert.ok(gFrame.vertices.some((p) => p[2] > gz[1] + 1e-6 && p[2] < gz.at(-2) - 1e-6 && insideDepth(grid.out, grid.fit, p) < 0.05));
});

// ---- Catalogue migrations: what a converted look draws ---------------------
// A field the migration did not ask is cannot_tell and drawn by the unseen
// rule, marked as a guess; a tall_ground_storey not seen or not asked is
// drawn not tall, as the family default one_storey is.

test("TG-G8: a seen one_storey whose tall_ground_storey is cannot_tell is drawn with the ordinary row, marked guessed and listed", () => {
  const s = 3.8;
  const { out } = generate(RECT, { height: 30, overrides: { base_height: { pick: ["one_storey"], tall_ground_storey: "cannot_tell" } } });
  assert.deepEqual(rows(out)[0], ["base", [0, r6(1.3 * s)]]);
  assert.deepEqual(out.report.marks.tall_ground_storey, { value: 0, ev: "guess: the family masonry_block's default tall_ground_storey (not tall)" });
  assert.deepEqual(out.report.marks.base_storeys, { value: 1, ev: "seen: look made-up-model 2026-01-20" }, "the pick was seen; only the tall answer is a guess");
  assert.ok(out.report.listed.some((l) => l.what === "dressed by rule" && /tall_ground_storey/u.test(l.reason)), JSON.stringify(out.report.listed));
  // A seen multi_storey count with an unseen tall answer (a second case): the count stands, the row is ordinary.
  const m = generate(RECT, { height: 40, overrides: { base_height: { pick: ["multi_storey"], storeys: 3, tall_ground_storey: "cannot_tell" } } }).out;
  assert.deepEqual(rows(m).slice(0, 3).map((x) => x[0]), ["base", "base", "base"]);
  assert.deepEqual(rows(m)[0], ["base", [0, r6(1.3 * s)]]);
  assert.equal(m.report.marks.tall_ground_storey.value, 0);
  assert.match(m.report.marks.tall_ground_storey.ev, /^guess: /u);
});

test("MG-G1: a converted look's building file says which catalogue it was written against and by which migration it was converted", () => {
  const fit = fitRecord(RECT);
  const l = look({ fit, overrides: { base_height: { pick: ["cannot_tell"], migrated: { by: "catalogue-1.1-to-1.2", marks: { pick: "not_asked" }, was: { pick: ["multi_storey"] } } } } });
  l.written = { ...l.written, catalogue: "1.1", migrations: [{ from: "1.1", to: "1.2", by: "catalogue-1.1-to-1.2", date: "2026-12-09" }, MIG_1_3, MIG_1_4, MIG_1_5, MIG_1_6] };
  const out = lookFacade(readLook(l, "made-up/look.json"), massing({ outline: RECT, height: 30 }));
  assert.match(toBuildingFile(out).written.description, /catalogue 1\.1, converted to 1\.2 by catalogue-1\.1-to-1\.2 \(2026-12-09\)/u);
  // Its not-asked base is the family default's one ordinary storey, marked guessed.
  assert.deepEqual(out.report.marks.base_storeys, { value: 1, ev: "guess: the family masonry_block's default base_height" });
  assert.equal(out.report.marks.tall_ground_storey.value, 0);
});

test("W6: the coverage text says a multi-storey base's upper storeys take the base's own window arrangement, not the body's", () => {
  assert.match(COVERAGE["base_height.multi_storey"].how, /the base's own window arrangement/u);
  assert.doesNotMatch(COVERAGE["base_height.multi_storey"].how, /body's windows/u);
});

// A seen answer's evidence line names its own source, from the reader's
// provenance (one place; review of 39235e86, H2): asked again from a photo,
// inferred by a migration from the look's own text, else the look's model.
test("EV1: a seen answer's evidence names its source: asked (asker, date, photo), inferred (the look's text, model and date, the migration), else the look's model", () => {
  const by = "catalogue-1.1-to-1.2";
  const ASKER = { model: "made-up-asker", date: "2026-12-09" };
  const asked = (marks, was) => ({ by, marks, asked: ASKER, from: "x01-s2.jpg", quote: "a double-height arcade", was });
  const converted = (overrides) => {
    const l = look({ fit: fitRecord(RECT), overrides });
    l.written = { ...l.written, catalogue: "1.1", migrations: [{ from: "1.1", to: "1.2", by, date: "2026-12-09" }, MIG_1_3, MIG_1_4, MIG_1_5, MIG_1_6] };
    return lookFacade(readLook(l, "made-up/look.json"), massing({ outline: RECT, height: 30 }));
  };
  const out = converted({
    base_height: { pick: ["one_storey"], tall_ground_storey: true, migrated: asked({ pick: "asked", tall_ground_storey: "asked" }, { pick: ["multi_storey"] }) },
    window_arrangement: {
      base: { pick: ["same_as_body"], migrated: asked({ pick: "asked" }, { pick: ["punched"] }) },
      body: { pick: ["punched"], migrated: { by, marks: { pick: "inferred" }, from: "summary", quote: "punched windows", was: { pick: ["punched"] } } },
      top: { pick: ["same_as_body"] },
    },
  });
  const ev = (param, zone = null) => out.report.honoured.find((h) => h.param === param && (h.zone ?? null) === zone)?.ev;
  const ASKED_EV = "seen: asked made-up-asker 2026-12-09 (x01-s2.jpg)";
  assert.equal(ev("base_height"), ASKED_EV);
  assert.equal(out.report.marks.base_storeys.ev, ASKED_EV);
  assert.equal(out.report.marks.tall_ground_storey.ev, ASKED_EV);
  assert.equal(ev("window_arrangement", "body"), "inferred: summary of look made-up-model 2026-01-20, by catalogue-1.1-to-1.2");
  assert.equal(ev("window_arrangement", "top"), "seen: look made-up-model 2026-01-20");
  assert.equal(ev("family"), "seen: look made-up-model 2026-01-20");
  // The building file's reader takes every line.
  readBuildingFile(toBuildingFile(out), "made-up/building.json");
  // Per field: a pick carried, its tall re-asked.
  const mixed = converted({ base_height: { pick: ["one_storey"], tall_ground_storey: true, migrated: asked({ pick: "carried", tall_ground_storey: "asked" }, { pick: ["one_storey"] }) } });
  assert.equal(mixed.report.marks.base_storeys.ev, "seen: look made-up-model 2026-01-20");
  assert.equal(mixed.report.marks.tall_ground_storey.ev, ASKED_EV);
});

// N6 (review round 2): evidence is the piece's own part's provenance, never a
// sibling part's: a podium's answer asked from a photo, its tower's inferred.
test("N6: each piece's evidence comes from its own part's provenance, not another part's", () => {
  const by = "catalogue-1.1-to-1.2";
  const l = look({ fit: fitRecord(PODIUM_OUTLINE), seen: [] });
  l.written = { ...l.written, catalogue: "1.1", migrations: [{ from: "1.1", to: "1.2", by, date: "2026-12-09" }, MIG_1_3, MIG_1_4, MIG_1_5, MIG_1_6] };
  const podium = { window_arrangement: { ...zoned("punched"), body: { pick: ["punched"], migrated: { by, marks: { pick: "asked" }, from: "x06-s1.jpg", quote: "separate windows", asked: { model: "made-up-asker", date: "2026-12-09" }, was: { pick: ["punched"] } } } } };
  const tower = { ...CURTAIN, window_arrangement: { ...zoned("curtain_wall"), body: { pick: ["curtain_wall"], migrated: { by, marks: { pick: "inferred" }, from: "summary", quote: "a glass tower", was: { pick: ["curtain_wall"] } } } } };
  l.parts.push({ id: "podium", covers: "w900301", fit: { outline: fitRecord(PODIUM_OUTLINE).outline, stands_on: "ground" }, seen_faces: ["e0"], answers: answers(podium) });
  l.parts.push({ id: "tower", covers: "w900302", fit: { outline: fitRecord(TOWER_RING).outline, stands_on: "ground" }, seen_faces: [], answers: answers(tower) });
  const out = lookFacade(readLook(l, "made-up/look.json"), { ...massing({ outline: PODIUM_OUTLINE, height: 12, streets: [PODIUM_STREET] }), members: PODIUM_MEMBERS });
  const ev = (part) => out.report.parts.find((p) => p.part === part).report.honoured.find((h) => h.param === "window_arrangement" && h.zone === "body")?.ev;
  assert.equal(ev("podium"), "seen: asked made-up-asker 2026-12-09 (x06-s1.jpg)");
  assert.equal(ev("tower"), "inferred: summary of look made-up-model 2026-01-20, by catalogue-1.1-to-1.2");
});

// ---- Catalogue 1.3: roof colour and material, from the aerial ------------
// The roof (the top tier's top, and the top of a cornice or eave) takes the
// swatch the palette's roof table gives the look's roof_material and
// roof_colour; a roof not seen (cannot_tell, or not asked by the migration)
// keeps today's roof, the palette's roof_default, as does a pair the table
// has no swatch for (listed). The pairs are found in the table, never named
// here, so the test does not pin the palette's choices.
const ROOF_PAIRS = Object.entries(PALETTE.roof).flatMap(([m, row]) => Object.entries(row).map(([c, id]) => [m, c, id]));
const DRAWN_ROOF = ROOF_PAIRS.find(([, , id]) => id !== null && id !== PALETTE.roof_default);
// The roof's swatches: every face at the building's top of the solids that
// carry the roof (a tier's core, a cornice or an eave); the frame's rings
// round the core stand to the top in the wall's or frame's swatch, a coping.
function topSwatches(out) {
  const found = new Set();
  const H = Math.max(...out.solids.flatMap((s) => s.vertices.map((p) => p[2])));
  for (const s of out.solids.filter((x) => /(core|cornice|eave)$/u.test(x.id))) {
    s.ranges.forEach(({ swatch, ranges }) => {
      for (const [first, count] of ranges) {
        for (let t = first; t < first + count; t += 1) {
          const [a, b, c] = s.triangles[t].map((i) => s.vertices[i]);
          if ([a, b, c].every((p) => Math.abs(p[2] - H) < 1e-6)) found.add(swatch);
        }
      }
    });
  }
  return found;
}
const roofLook = (material, colour, extra = {}) => ({ roof_material: one(material), roof_colour: one(colour), ...extra });

test("aerial only: wall and opening picks and base dimensions are guesses, roof observations keep their evidence", () => {
  const [material, colour] = DRAWN_ROOF;
  const overrides = roofLook(material, colour, { roof_shape: one("flat"), rooftop_features: one("bare"), roofline: one("plain_parapet") });
  const { out } = generate(RECT, { seen: [], streets: [streetBy(RECT, 0)], overrides });
  const { honoured, marks } = out.report;
  const seenRoof = ["roof_material", "roof_colour", "roof_shape", "rooftop_features"];
  for (const param of [...seenRoof, "wall_material", "wall_colour", "window_arrangement", "ground_frontage", "roofline"]) {
    assert.ok(honoured.some((h) => h.param === param), param);
  }
  for (const { param, ev } of honoured) assert.match(ev, seenRoof.includes(param) ? /^seen: look /u : /^guess: /u, param);
  assert.match(marks.base_storeys.ev, /^guess: /u);
  assert.match(marks.tall_ground_storey.ev, /^guess: /u);
  assert.match(marks.height_m.ev, /^measured: /u);
});

test("RF1: a picked roof colour and material reach the top faces, under a plain parapet and on a cornice; honoured with the look's evidence", () => {
  assert.ok(DRAWN_ROOF, "the roof table has a pair drawn in a swatch other than roof_default");
  const [material, colour, id] = DRAWN_ROOF;
  for (const roofline of ["plain_parapet", "projecting_cornice", "overhanging_eave"]) {
    const { out } = generate(RECT, { streets: [streetBy(RECT, 0)], overrides: roofLook(material, colour, { roofline: one(roofline) }) });
    assert.deepEqual([...topSwatches(out)], [id], `${roofline}: every top face in the picked roof's swatch`);
    const honoured = (param) => out.report.honoured.find((h) => h.param === param);
    assert.deepEqual(honoured("roof_material"), { param: "roof_material", value: material, ev: "seen: look made-up-model 2026-01-20" });
    assert.deepEqual(honoured("roof_colour"), { param: "roof_colour", value: colour, ev: "seen: look made-up-model 2026-01-20" });
  }
});

test("RF2: a roof not seen (cannot_tell, either field) keeps today's roof, roof_default, reported not drawn with what is drawn instead; a pair with no swatch is listed once", () => {
  const [material, colour] = DRAWN_ROOF;
  for (const overrides of [roofLook("cannot_tell", "cannot_tell"), roofLook(material, "cannot_tell"), roofLook("cannot_tell", colour)]) {
    const { out } = generate(RECT, { streets: [streetBy(RECT, 0)], overrides });
    assert.deepEqual([...topSwatches(out)], [PALETTE.roof_default]);
    for (const param of ["roof_material", "roof_colour"]) {
      assert.ok(!out.report.honoured.some((h) => h.param === param), `${param} not honoured`);
      const line = out.report.not_drawn.find((x) => x.param === param);
      assert.match(line.reason, new RegExp(`today's roof \\(${PALETTE.roof_default.replace(".", "\\.")}\\)`, "u"), `${param}: ${line.reason}`);
    }
  }
  const [m2, c2] = DRAWN_ROOF;
  const palette = structuredClone(PALETTE);
  palette.roof[m2][c2] = null;
  const { out } = generate(RECT, { palette, streets: [streetBy(RECT, 0)], overrides: roofLook(m2, c2) });
  assert.deepEqual([...topSwatches(out)], [PALETTE.roof_default]);
  assert.deepEqual(out.report.not_drawn.filter((x) => x.param === "roof").map((x) => x.value), [`${m2} + ${c2}`]);
  assert.ok(!out.report.honoured.some((h) => h.param === "roof_colour" || h.param === "roof_material"));
});

test("RF3: each piece of a building in parts takes its own part's roof", () => {
  const [material, colour, id] = DRAWN_ROOF;
  const l = look({ fit: fitRecord(PODIUM_OUTLINE), seen: [] });
  l.parts.push({ id: "podium", covers: "w900301", fit: { outline: fitRecord(PODIUM_OUTLINE).outline, stands_on: "ground" }, seen_faces: ["e0"], answers: answers(roofLook(material, colour)) });
  l.parts.push({ id: "tower", covers: "w900302", fit: { outline: fitRecord(TOWER_RING).outline, stands_on: "ground" }, seen_faces: [], answers: answers({ ...CURTAIN }) });
  const out = lookFacade(readLook(l, "made-up/look.json"), { ...massing({ outline: PODIUM_OUTLINE, height: 12, streets: [PODIUM_STREET] }), members: PODIUM_MEMBERS });
  const tower = { ...out, solids: out.solids.filter((s) => s.id.startsWith("tower")) };
  const podium = { ...out, solids: out.solids.filter((s) => s.id.startsWith("podium")) };
  assert.ok(tower.solids.length && podium.solids.length, out.solids.map((s) => s.id).join(", "));
  assert.deepEqual([...topSwatches(tower)], [PALETTE.roof_default], "the tower's roof is not seen");
  assert.deepEqual([...topSwatches(podium)], [id], "the podium's roof is its part's pick");
});

// A sash is part of the glass plane. Inspect the actual swatch triangles,
// not just the credit in the report.
function swatchFaces(solid, swatch) {
  return (solid.ranges.find((r) => r.swatch === swatch)?.ranges ?? []).flatMap(([at, n]) =>
    solid.triangles.slice(at, at + n).map((t) => t.map((i) => solid.vertices[i])));
}

test("sash: shared body and top, exactly two common cuts per body row, conserved front area", () => {
  const ring = box(0, 0, 19, 13);
  const build = (overrides) => generate(ring, { height: 16, levels: 4, streets: [streetBy(ring, 0)], overrides }).out;
  for (const pick of ["light", "dark", "cannot_tell"]) {
    const plain = build({ window_panes: one("plain"), frame_colour: one(pick) });
    const out = build({ frame_colour: one(pick) });
    const swatch = PALETTE.frame[pick === "light" ? "light" : "dark"];
    const r = out.report;
    assert.deepEqual(r.tiers.map((t) => t.storeys), [[0], [1, 2, 3]]);
    assert.deepEqual(r.openings, plain.report.openings);
    const core = out.solids.find((s) => s.id === "body-1-core");
    const old = plain.solids.find((s) => s.id === core.id);
    const rail = [7.47, 7.53, 11.47, 11.53];
    const faces = swatchFaces(core, swatch).filter((f) => f.every((p) => rail.includes(p[2])));
    assert.equal(faces.length, 16);
    assert.deepEqual([...new Set(faces.flat().map((p) => p[2]))].sort((a, b) => a - b), [7.47, 7.53, 11.47, 11.53]);
    assert.equal(core.triangles.length, old.triangles.length + 32);
    for (const z of [7.47, 7.53, 11.47, 11.53]) assert.equal(core.vertices.filter((v) => v[2] === z).length, 4);
    for (const s of out.solids.filter((s) => s !== core)) assert.deepEqual(s, plain.solids.find((p) => p.id === s.id));
    // Four runs with half of the width between 0.5 m margins glazed.
    const area = (s, id) => s.far_swatch_mix.find((a) => a.swatch === id)?.area_m2 ?? 0;
    const glass = PALETTE.glass.ordinary;
    // The rail's 3.6 m², less where it meets the frame's upright bars.
    const rails = area(core, swatch) - area(old, swatch);
    assert.ok(rails > 3 && rails < 3.6, String(rails));
    assert.ok(Math.abs(area(old, glass) - area(core, glass) - rails) < 1e-9);
    assert.deepEqual(farSurfaces(out, null)[0].colour, pick === "light" ? [152, 128, 115] : [147, 121, 108]);
    const taller = (overrides) => generate(ring, { height: 16.8, levels: 4, streets: [streetBy(ring, 0)], overrides }).out;
    const far = farSurfaces(taller({ frame_colour: one(pick) }), null);
    // The frames around the glass already carry a dark rail's tone.
    if (pick === "light") assert.notDeepEqual(far, farSurfaces(taller({ window_panes: one("plain"), frame_colour: one(pick) }), null));
    assert.deepEqual(far[0].colour, pick === "light" ? [151, 128, 115] : [147, 121, 108]);
    assert.equal(r.marks.sash_height_m.value, 0.06);
    assert.match(r.marks.sash_height_m.ev, /^guess:/u);
    assert.match(r.honoured.find((h) => h.param === "window_panes").ev, /^seen:/u);
    assert.match(r.honoured.find((h) => h.param === "frame_colour").ev, pick === "cannot_tell" ? /^guess:/u : /^seen:/u);
  }
});

test("a window's glass is framed on all four sides, in every zone; a storefront and a wall without windows are not", () => {
  const ring = box(0, 0, 19, 13), light = PALETTE.frame.light;
  const build = (overrides) => generate(ring, { height: 16, levels: 4, streets: [streetBy(ring, 0)], overrides: { window_panes: one("plain"), ...overrides } }).out;
  const out = build({});
  assert.equal(out.report.marks.window_frame_m.value, 0.08);
  assert.ok(out.report.honoured.some((h) => h.param === "frame_colour"));
  const bars = swatchFaces(out.solids.find((s) => s.id === "body-1-frame"), light);
  for (const o of out.report.openings.filter((o) => o.run === 0 && o.storey === 1)) {
    for (const x of [o.from + 0.08, o.to - 0.08]) assert.ok(bars.some((f) => f.every((p) => Math.abs(p[0] - x) < 1e-6)), `an upright bar's inner side at ${x} m`);
  }
  // Below and above the glass the core's face is the frame's.
  const glass = swatchFaces(out.solids.find((s) => s.id === "body-1-core"), PALETTE.glass.ordinary).flat().map((p) => p[2]);
  const plain = build({ frame_colour: one("none") });
  assert.equal(plain.report.marks.window_frame_m, undefined);
  const [lo, hi] = plain.report.storeys[1].z;
  const row = glass.filter((z) => z > lo && z < hi);
  assert.ok(Math.min(...row) > lo + 0.08 && Math.max(...row) < hi - 0.08);
  for (const id of ["blank_wall", "large_glazing"]) assert.equal(swatchFaces(build({ ground_frontage: one(id) }).solids.find((s) => s.id === "base-0-frame") ?? { ranges: [] }, light).filter((f) => f.every((p) => p[1] < 1)).length, 0, id);
});

test("sash: omitted with a reason when no punched body glass can take a frame", () => {
  for (const [overrides, reason, ring = RECT, height = 20] of [
    [{ frame_colour: one("coloured") }, /hue/u],
    [{ frame_colour: one("none") }, /frame/u],
    [{ glass_look: one("none") }, /glass/u],
    [{ window_arrangement: zoned("ribbon") }, /punched/u],
    [{}, /no body/u, RECT, 3],
    [{}, /no window fits/u, box(0, 0, 1, 1)],
  ]) {
    const out = generate(ring, { overrides, height }).out;
    assert.match(out.report.not_drawn.find((n) => n.param === "window_panes").reason, reason);
    assert.equal(out.report.marks.sash_height_m, undefined);
    assert.deepEqual(out.solids, generate(ring, { overrides: { ...overrides, window_panes: one("plain") }, height }).out.solids);
  }
});

test("sash: piers mask skipped bays on a bent half run, party sides stay wall", () => {
  const ring = box(0, 0, 25, 13);
  ring.splice(1, 0, [58, 50.02], [67, 50.021]);
  const out = generate(ring, { levels: 4, height: 16, overrides: { side_walls: one("some_windows") },
    neighbours: [{ id: "w900301", outline: box(25, 0, 31, 13), top_m: 40 }] }).out;
  const core = out.solids.find((s) => s.id === "body-1-core");
  assert.ok(swatchFaces(core, PALETTE.frame.light).length);
  assert.equal(swatchFaces(core, PALETTE.frame.light).some((f) => f.every(([x]) => x > 24.8)), false);
  const bays = out.report.openings.filter((o) => o.run === 0 && o.storey === 1);
  assert.ok(bays.length >= 3);
  // Cast from outside along +y. At each x,z the nearest triangle wins.
  const hits = [];
  for (const s of out.solids) for (const { swatch } of s.ranges) for (const [a, b, c] of swatchFaces(s, swatch)) {
    const u = b.map((v, i) => v - a[i]), v = c.map((w, i) => w - a[i]);
    const det = u[0] * v[2] - u[2] * v[0];
    if (det) hits.push((x, z) => {
      const p = ((x - a[0]) * v[2] - (z - a[2]) * v[0]) / det;
      const q = ((z - a[2]) * u[0] - (x - a[0]) * u[2]) / det;
      if (p >= 0 && q >= 0 && p + q <= 1) return { y: a[1] + p * u[1] + q * v[1], swatch };
    });
  }
  for (let x = 0.1; x < 24.9; x += 0.1) {
    if (bays.some((o) => Math.min(Math.abs(x - o.from), Math.abs(x - o.to)) < 0.12)) continue; // the frame's upright bars
    const inside = bays.some((o) => x > o.from && x < o.to);
    const first = (z) => hits.map((h) => h(x, z)).filter(Boolean).sort((a, b) => a.y - b.y)[0].swatch;
    assert.equal(first(7.5) === PALETTE.frame.light, inside, String(x));
    assert.equal(first(7.55) === PALETTE.glass.ordinary, inside, String(x));
  }
});

test("sash: the extra cuts count toward the building limit before checking each solid", () => {
  const huge = readLook(look({ fit: fitRecord(ROUND) }), "made-up/look.json");
  assert.throws(() => lookFacade(huge, massing({ outline: ROUND, height: 760 })), /w900300: 52200 triangles, over the 31000 a building may have .*body-1-core 25468, body-1-frame 25580/u);
});

test("sash: a sibling clips the body band and a donor supplies only the frame", () => {
  const tower = rect(24, 4, 44, 20);
  const build = (panes) => flat({
    outline: [[0, 0], [40, 0], [40, 4], [44, 4], [44, 20], [40, 20], [40, 24], [0, 24]],
    members: [flatMem("w1", P40, 0, 7.5, 2), flatMem("w2", tower, 0, 20, 5)],
    parts: [flatPart("podium", "w1", P40), flatPart("tower", "w2", tower, {
      family: one("cannot_tell"), frame_colour: one("cannot_tell"), window_panes: one(panes), roofline: one("plain_parapet"),
    })],
  }).out;
  const out = build("sash");
  const pieces = out.report.parts.filter((p) => p.covers === "w2");
  assert.deepEqual(pieces.map((p) => p.z), [[0, 7.5], [7.5, 20]]);
  // The 6.4 to 8.6 m band splits into 6.4–7.44 and 7.56–8.6.
  for (const [i, mid] of [6.92, 8.08].entries()) {
    const { part, report } = pieces[i];
    const credit = report.honoured.find((h) => h.param === "frame_colour");
    assert.match(credit.ev, /^guess: dressed by rule from the part whole/u);
    assert.equal(credit.value, "light");
    const faces = out.solids.filter((s) => s.id.startsWith(part + "-body-")).flatMap((s) => swatchFaces(s, PALETTE.frame.light));
    const zs = faces.flat().map((v) => v[2]);
    for (const dz of [-0.03, 0.03]) assert.ok(zs.includes(Number((mid + dz).toFixed(2))), part);
  }
  for (const p of build("cannot_tell").report.parts.filter((a) => a.covers === "w2")) {
    assert.equal(p.report.marks.sash_height_m, undefined);
    assert.ok(p.report.not_drawn.some((a) => a.param === "window_panes"));
  }
});

test("a photo roof pick alone cannot create a ridge and every unsupported geometry is named", () => {
  const flat = generate(RECT).out;
  for (const shape of ["gabled", "hipped", "skillion", "complex", "other"]) {
    const axis = ["gabled", "hipped"].includes(shape) ? "long_axis" : "cannot_tell";
    const out = generate(RECT, { overrides: { roof_shape: one(shape), ridge_axis: one(axis) } }).out;
    assert.deepEqual(out.solids, flat.solids);
    assert.ok(out.report.not_drawn.some((x) => x.param === "roof_shape" && x.value === shape && x.reason.length));
    assert.ok(out.report.not_drawn.some((x) => x.param === "ridge_axis" && x.value === axis && x.reason.length));
  }
});

test("street sills and thresholds follow grade without moving upper floors", () => {
  const ring = [[0, 0], [24, 0], [24, 10], [0, 10]];
  const overrides = { ground_frontage: { pick: ["large_glazing", "service_doors"] } };
  const draw = (groundAt) => generate(ring, { height: 10, levels: 2, streets: [streetBy(ring, 0)], overrides, groundAt }).out;
  const original = draw();
  assert.deepEqual(draw(() => 0).solids, original.solids);
  const slope = draw((x, y) => y === 0 ? x / 12 : 0);
  assert.deepEqual(slope.report.storeys, original.report.storeys);
  assert.deepEqual(slope.report.openings.filter(o => o.storey > 0), original.report.openings.filter(o => o.storey > 0));
  const door = slope.solids.find(s => s.id === "service_doors");
  const lift = slope.report.marks.service_doors_lift_m.value;
  assert.ok(lift > 1 && lift < 1.1);
  assert.ok(Math.abs(Math.min(...door.vertices.map(p => p[2])) - lift - .02) < .001);
  const sills = slope.report.openings.filter(o => o.sill_lift_m);
  assert.ok(sills.length >= 2 && sills[0].sill_lift_m < sills.at(-1).sill_lift_m);
  const steep = draw(() => 6);
  assert.ok(steep.report.listed.some(l => l.reason.includes("insufficient clearance")));
  assert.ok(!steep.solids.some(s => s.id === "service_doors"));
  assert.ok(steep.report.listed.some(l => l.reason.includes("no storefront fits")));
});

test("the build keeps the checked mesh and reports map members missing from the generated file", async () => {
  const { prepareLook } = await import("../pipeline/lib/look-facade.mjs");
  const { out, file, drawn } = generate(RECT);
  const prepared = prepareLook(out.look, out.massing, { mapMembers: ["w900399"] });
  assert.deepEqual(prepared.raw, file);
  assert.deepEqual(prepared.solids.near, drawn.near);
  assert.deepEqual(prepared.generated.report.checked, out.report.checked);
  assert.ok(prepared.fit.reports.some((r) => r.includes("w900399")));
});

test("an upper member with its own courtyard retains the opening over the podium", () => {
  const top = { ...mem("r51", rect(6, 4, 34, 20), 12, 24, 3), courtyards: [turn23(rect(10, 8, 30, 16)).reverse()] };
  const members = [mem("w50", P40, 0, 12, 3), top];
  const { out } = turned({ members, parts: [] });
  assert.ok(out.report.listed.some(l => /piece of r51 .*has a hole \(a courtyard\)/.test(l.reason)));
  assert.equal(out.report.parts.filter(p => p.z[0] === 12).length, 2);
});

test("window frames are left out where they alone would take the building over its triangles, counted over all its pieces", () => {
  // A row of towers with gaps between them, each piece's frames well under the limit of an outline.
  const build = (count, frame) => {
    const looks = { window_panes: one("plain"), frame_colour: one(frame) };
    const ring = rect(0, 0, 40 * count - 5, 40);
    const towers = Array.from({ length: count }, (_, i) => ({ id: `t${i}`, covers: `w9003${10 + i}`, ring: rect(40 * i, 0, 40 * i + 35, 40) }));
    return generateParts({
      outline: SHIFT(ring), height: 60, whole: looks,
      members: towers.map((t) => flatMem(t.covers, t.ring, 0, 60, 20)),
      parts: towers.map((t) => flatPart(t.id, t.covers, t.ring, looks)),
    }).out;
  };
  const framed = (out) => out.report.parts.filter((p) => p.report.marks.window_frame_m).length;
  const left = (out) => out.report.listed.filter((l) => l.what === "window frames");
  const low = build(4, "light");
  assert.ok(framed(low) >= 4);
  assert.deepEqual(left(low), []);
  const row = build(15, "light");
  assert.equal(framed(row), 0, "all of the building's pieces or none");
  assert.ok(left(row).length >= 15);
  assert.match(left(row)[0].reason, /^left out: with them the building would take \d+ triangles, over 31000$/u);
  const shapes = (out) => out.solids.map(({ id, vertices, triangles }) => ({ id, vertices, triangles }));
  assert.deepEqual(shapes(row), shapes(build(15, "none")), "nothing else changes");
});
