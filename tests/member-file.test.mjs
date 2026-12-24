// The member file (docs/FAMILIES.md): a family hero's one input, read and
// validated against its family, and the building file its family
// generates from it, read and fitted as any building file is. Made-up ids,
// rings and members only.

import assert from "node:assert/strict";
import test from "node:test";

import { buildingFrame, fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { generateMember, readMemberFile } from "../pipeline/lib/member-file.mjs";
import { FAMILIES } from "../pipeline/families/index.mjs";
import { housingConfig } from "./fixtures/housing-member.mjs";

// A made-up row of two blocks, the second stepped 1 m forward: e0 the west
// end (front to rear), e1 and e3 the rears, e2 and e6 the steps, e4 the east
// end (rear to front), e5 and e7 the fronts.
const RING = [[0, 10], [0, 0], [14, 0], [14, 1], [28, 1], [28, 11], [14, 11], [14, 10]];
const SITE = {
  outline: RING,
  base: { elevation_m: 12, ev: "measured: the lowest survey ground along the outline (made up)" },
  height: { m: 6, ev: "measured: the survey's roof (made up)" },
};
const ROW = { rear: ["e1", "e3"], front: [["e7", "e7"], ["e5", "e5"]], ends: ["e0", "e4"] };
const member = () => ({
  format: "worldkit/member", version: 1,
  key: { map_id: "w900200", snapshot: "2026-01-15" },
  family: { name: "housing", version: 2 },
  written: { model: "made-up-model", date: "2026-01-20", description: "description of w900200, revision 1 (made up)" },
  fit: { outline: { lengths_m: [10, 14, 1, 14, 10, 14, 1, 14], turns_deg: [90, 90, 90, -90, 90, 90, 90, -90], e0_bearing_deg: 180, ev: "measured: the map's outline (made up)" }, members: [], stands_on: "ground" },
  membership: { photos: ["p1", "p2"], matches: "a two-storey row of two stepped blocks under shallow gables (made up)", differs: "none seen (made up)" },
  config: structuredClone(housingConfig(ROW)),
});
const with_ = (change) => {
  const m = member();
  change(m);
  return m;
};
const refused = (file, pattern) => assert.throws(() => readMemberFile(file, "made-up/member.json"), (error) => {
  assert.match(error.message, /^made-up\/member\.json: /u, "the refusal names the file");
  assert.match(error.message, pattern);
  return true;
});
const NOW = { map_id: "w900200", snapshot: "unknown", outline: RING, members: [], stands_on: "ground" };

test("the family index holds the housing family, by its name and version", () => {
  assert.deepEqual([...FAMILIES.keys()], ["housing", "garage-court", "screened-row", "stair-slab", "canted-bays"]);
  assert.equal(FAMILIES.get("housing").version, 2);
});

test("a member is read and its family generates a building file the reader takes and the fit check fits", () => {
  const read = readMemberFile(member(), "made-up/member.json");
  assert.deepEqual(read.family, { name: "housing", version: 2 });
  assert.equal(read.membership.reviewed, null, "no review yet: said, not refused");
  const { raw, listed } = generateMember(read, SITE);
  assert.deepEqual(listed.map((l) => l.what), ["swatches"], "the swatches the member leaves out");
  const building = readBuildingFile(raw, "made-up/member.json, generated");
  assert.deepEqual(raw.key, { map_id: "w900200", snapshot: "2026-01-15" });
  assert.match(raw.written.description, /pipeline\/families\/housing\.mjs, version 2/u);
  assert.deepEqual(raw.fit.base, SITE.base, "the base is the build's, as measured");
  assert.deepEqual(raw.frame, { origin: "e1.start", u_along: ["e1", "e3"] }, "the frame along the rears");
  assert.deepEqual(raw.volumes.map((v) => v.id), ["roof-0", "gable-0", "eaves-0", "roof-1", "gable-1", "eaves-1", "ground-floor", "upper-storey", "front-0", "rear-0", "front-1", "rear-1", "ends", "corners", "vents"]);
  const byId = Object.fromEntries(raw.volumes.map((v) => [v.id, v]));
  assert.deepEqual(byId["ground-floor"].z, [0, 2.4]);
  assert.deepEqual(byId["upper-storey"].z, [2.4, 5.5]);
  assert.deepEqual(byId["ground-floor"].plan.polygon.map(([, v]) => v), [9.55, 0, 0, 1, 1, 10.55, 10.55, 9.55], "the fronts' corners stand back 0.45 m at the ground floor");
  assert.equal(byId["upper-storey"].swatch, "painted_smooth.13");
  assert.ok(byId["front-0"].parts.some((p) => p.swatch === "painted_smooth.8"), "the doors in the member's swatch");
  const index = (id) => raw.volumes.findIndex((v) => v.id === id);
  assert.equal(building.marks.get(`volumes[${index("upper-storey")}].z.1`).mark, "seen");
  assert.equal(building.marks.get(`volumes[${index("rear-0")}].vertices.0.0`).mark, "guess", "the rear by rule, marked guess");
  const fit = fitCheck(building, NOW);
  assert.ok(fit.fits, fit.failures.join("; "));
});

test("walls not square to the row: the ground floor's corners stay on the end walls' and steps' lines, and the tiles take its forms", () => {
  // The west end leans 3 cm over its 10 m and the step 5 mm over its 1 m (a map's outline is never square).
  const ring = [[0.03, 10], [0, 0], [14, 0], [14, 1], [28, 1], [28, 11], [14.035, 11], [14.03, 10]]; // the front step 3 cm east of the rear one, as on the map
  const now = { ...NOW, outline: ring };
  const read = readMemberFile(member(), "made-up/member.json");
  const { raw } = generateMember(read, { ...SITE, outline: ring, base: { ...SITE.base, elevation_m: 12.3456 } });
  const building = readBuildingFile(raw, "made-up/member.json, generated");
  const fit = fitCheck(building, now);
  assert.ok(fit.fits, fit.failures.join("; "));
  const ground = raw.volumes.find((v) => v.id === "ground-floor").plan.polygon;
  const footprint = buildingFrame(building, fit).footprint;
  const onLine = (p, i) => {
    const [a, b] = [footprint[i], footprint[(i + 1) % footprint.length]];
    return Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
  };
  for (const [corner, wall] of [[0, 0], [7, 6], [6, 6]]) assert.ok(onLine(ground[corner], wall) < 1e-9, `the ground floor's corner ${corner} on e${wall}'s line (${onLine(ground[corner], wall)} m off)`);
  assert.doesNotThrow(() => buildingFileSolids(raw, building, fit));
});

test("steps lined up front and rear: the roofs' ends stay out of the step walls' plane, and the tiles take its forms", () => {
  const read = readMemberFile(member(), "made-up/member.json");
  const { raw } = generateMember(read, SITE);
  const building = readBuildingFile(raw, "made-up/member.json, generated");
  const fit = fitCheck(building, NOW);
  assert.ok(fit.fits, fit.failures.join("; "));
  assert.doesNotThrow(() => buildingFileSolids(raw, building, fit));
});

test("a front traced with a corner off its line: the walls are drawn on the straight front the openings stand on", () => {
  // The first block's front traced through a corner 4 cm out of its line (a map's tracing of a straight wall).
  const ring = [[0, 10], [0, 0], [14, 0], [14, 1], [28, 1], [28, 11], [14, 11], [14, 10], [7, 10.04]];
  const shape = ring.map((a, i) => {
    const [p, b] = [ring[(i + ring.length - 1) % ring.length], ring[(i + 1) % ring.length]];
    const [d0, d1] = [[a[0] - p[0], a[1] - p[1]], [b[0] - a[0], b[1] - a[1]]];
    return { length: Math.hypot(...d1), turn: (Math.atan2(d0[0] * d1[1] - d0[1] * d1[0], d0[0] * d1[0] + d0[1] * d1[1]) * 180) / Math.PI };
  });
  const file = with_((m) => {
    m.fit.outline = { ...m.fit.outline, lengths_m: shape.map((e) => +e.length.toFixed(3)), turns_deg: shape.map((e) => +e.turn.toFixed(3)) };
    m.config.row.front = [["e7", "e8"], ["e5", "e5"]];
  });
  const read = readMemberFile(file, "made-up/member.json");
  const { raw } = generateMember(read, { ...SITE, outline: ring });
  const building = readBuildingFile(raw, "made-up/member.json, generated");
  const fit = fitCheck(building, { ...NOW, outline: ring });
  assert.ok(fit.fits, fit.failures.join("; "));
  for (const id of ["ground-floor", "upper-storey"]) {
    const polygon = raw.volumes.find((v) => v.id === id).plan.polygon;
    assert.ok(polygon, `${id}: drawn on a plan of its own, not the traced footprint`);
    // No corner along the first block's front between its ends: the wall runs straight from end to end.
    const inner = polygon.filter(([u, v]) => u > 0.5 && u < 13.5 && v > 5);
    assert.deepEqual(inner, [], `${id}: a corner inside the first block's front`);
  }
  assert.doesNotThrow(() => buildingFileSolids(raw, building, fit));
  // A corner farther off than tracing is a step the family does not draw: refused, naming the building and the edge.
  const stepped = ring.map((p, i) => (i === 8 ? [7, 10.4] : p));
  assert.throws(() => generateMember(read, { ...SITE, outline: stepped }), /w900200: the front of block 0 \(e7 to e8\) turns at its corner 8, 0\.4\d* m off its straight wall/u);
});

test("what the member leaves out takes the family's default and is listed: swatches, blinds", () => {
  const read = readMemberFile(with_((m) => { delete m.config.swatches; delete m.config.blinds; }), "made-up/member.json");
  const { raw, listed } = generateMember(read, SITE);
  readBuildingFile(raw, "generated");
  assert.deepEqual(listed.map((l) => l.what), ["swatches", "blinds"]);
  assert.ok(listed.every((l) => /the housing family's default/u.test(l.reason)), JSON.stringify(listed));
  assert.equal(raw.volumes.find((v) => v.id === "upper-storey").swatch, "wood_siding.14");
});

test("refused, naming the file and the path: another format version, an unknown family or version, an unknown field, attachments, a base, a bad config", () => {
  refused(with_((m) => { m.version = 2; }), /version: 2 is not read: this harness reads member files of version 1 only/u);
  refused(with_((m) => { m.family.name = "terrace"; }), /family\.name: "terrace" is not a family of this harness \(housing, garage-court, screened-row, stair-slab, canted-bays\)/u);
  refused(with_((m) => { m.family.version = 1; }), /family\.version: 1 is not read: the housing family reads version 2 only/u);
  refused(with_((m) => { m.extra = []; }), /extra: unknown field/u);
  refused(with_((m) => { m.attachments = []; }), /attachments: expected a nonempty list/u);
  refused(with_((m) => { m.fit.base = { elevation_m: 12 }; }), /fit\.base: unknown field/u);
  refused(with_((m) => { m.membership.photos = []; }), /membership\.photos: not a list of at least one dated photo/u);
  refused(with_((m) => { m.membership.reviewed = { model: "made-up-reviewer" }; }), /membership\.reviewed\.date: missing/u);
  refused(with_((m) => { m.config.garage = {}; }), /config\.garage: unknown field/u);
  refused(with_((m) => { delete m.config.roof; }), /config\.roof: missing/u);
  refused(with_((m) => { delete m.config.storeys.ev; }), /config\.storeys\.wall_top_m: a number with no evidence mark/u);
  refused(with_((m) => { m.config.swatches.siding = "neon.1"; }), /config\.swatches\.siding: "neon\.1" is not a swatch of pipeline\/kit\/palette\.json/u);
  refused(with_((m) => { m.config.storeys.wall_top_m = 2; }), /config\.storeys\.wall_top_m: 2 m is not above the overhang's underside \(2\.4 m\)/u);
  refused(with_((m) => { m.config.row.front.pop(); }), /config\.row\.front: 1 fronts for 2 rears/u);
  refused(with_((m) => { m.config.row.rear[1] = "east"; }), /config\.row\.rear\.1: "east" is not an edge/u);
  refused(with_((m) => { m.config.front.lower[0].side = 0.4; }), /config\.front\.lower\.0\.side: a sidelight belongs to an entry/u);
  refused(with_((m) => { m.config.ends.walls[0].edge = "e2"; }), /config\.ends\.walls\.0\.edge: e2 is not one of the row's end walls/u);
  refused(with_((m) => { m.config.blinds.drops = [1.5]; }), /config\.blinds\.drops\.0: 1\.5 is not a share from 0 to 1/u);
  refused(with_((m) => { m.config.doors = { units: ["painted_smooth.8", "painted_smooth.8", "painted_smooth.8"], ev: "seen: p1 (made up)" }; }), /config\.doors\.units: 3 doors for 4 units \(two a block\), left to right as seen from the front/u);
  refused(with_((m) => { m.config.doors = { units: ["painted_smooth.8", "neon.1", "painted_smooth.8", "painted_smooth.8"], ev: "seen: p1 (made up)" }; }), /config\.doors\.units\.1: "neon\.1" is not a swatch of pipeline\/kit\/palette\.json/u);
  refused(with_((m) => { m.config.front.variants = [{ blocks: [2], upper: [] }]; }), /config\.front\.variants\.0\.blocks\.0: 2 is not a block of the row \(0 to 1, in the order of config\.row\.rear\)/u);
  refused(with_((m) => { m.config.front.variants = [{ blocks: [1], upper: [] }, { blocks: [1], upper: [] }]; }), /config\.front\.variants\.1\.blocks\.0: block 1 is in another variant/u);
  refused(with_((m) => { m.config.front.variants = [{ blocks: [1], lower: [] }]; }), /config\.front\.variants\.0\.lower: unknown field \(blocks, upper\)/u);
});

// The triangles of one volume's part in a swatch, as frame points.
const partPoints = (volume, swatch) => {
  const ranges = volume.swatch === swatch ? [[0, volume.triangles.length - volume.parts.reduce((s, p) => s + p.ranges.reduce((t, r) => t + r[1], 0), 0)]] : (volume.parts ?? []).filter((p) => p.swatch === swatch).flatMap((p) => p.ranges);
  return ranges.flatMap(([from, count]) => volume.triangles.slice(from, from + count).flat().map((k) => volume.vertices[k]));
};

test("doors by unit: each unit's door in its own swatch, units counted left to right as seen from the front", () => {
  const units = ["painted_smooth.15", "painted_smooth.9", "painted_smooth.7", "painted_smooth.12"];
  const read = readMemberFile(with_((m) => { m.config.doors = { units, ev: "seen: p1 (made up)" }; }), "made-up/member.json");
  const { raw } = generateMember(read, SITE);
  readBuildingFile(raw, "generated");
  const byId = Object.fromEntries(raw.volumes.map((v) => [v.id, v]));
  const swatches = (id) => new Set((byId[id].parts ?? []).map((p) => p.swatch));
  // Seen from the front (north), left is east: block 1 (u 14 to 28) holds units 0 and 1, block 0 units 2 and 3.
  for (const s of ["painted_smooth.15", "painted_smooth.9"]) assert.ok(swatches("front-1").has(s) && !swatches("front-0").has(s), `${s} on block 1 only`);
  for (const s of ["painted_smooth.7", "painted_smooth.12"]) assert.ok(swatches("front-0").has(s) && !swatches("front-1").has(s), `${s} on block 0 only`);
  assert.ok(![...swatches("front-0"), ...swatches("front-1")].includes("painted_smooth.8"), "no door in the row's one door swatch");
  const meanU = (id, s) => { const p = partPoints(byId[id], s); return p.reduce((a, q) => a + q[0], 0) / p.length; };
  assert.ok(meanU("front-1", "painted_smooth.15") > 21 && meanU("front-1", "painted_smooth.9") < 21, "unit 0 the east half of block 1");
  assert.ok(meanU("front-0", "painted_smooth.7") > 7 && meanU("front-0", "painted_smooth.12") < 7, "unit 2 the east half of block 0");
});

test("front variants: the blocks a variant names take its upper windows, the others the front's", () => {
  const small = { at: 1.2, w: 0.85, sill: 4.3, head: 5.2 };
  const read = readMemberFile(with_((m) => { m.config.front.variants = [{ blocks: [1], upper: [small, m.config.front.upper[1]] }]; }), "made-up/member.json");
  const { raw } = generateMember(read, SITE);
  readBuildingFile(raw, "generated");
  const byId = Object.fromEntries(raw.volumes.map((v) => [v.id, v]));
  const glassTops = (id) => new Set(partPoints(byId[id], "glass.0").map((p) => +p[2].toFixed(3)));
  assert.ok(glassTops("front-1").has(4.305), "block 1's small windows, sill 4.3 m");
  assert.ok(!glassTops("front-0").has(4.305), "block 0 keeps the front's windows");
  assert.ok(glassTops("front-0").has(4.005) && glassTops("front-1").has(4.005), "the outer windows on both");
});

test("the family refuses what it cannot draw, naming the building: a courtyard, an edge the outline lacks, a front behind its rear", () => {
  const generated = (change) => () => generateMember(readMemberFile(with_(change), "made-up/member.json"), SITE);
  assert.throws(generated((m) => { m.fit.courtyards = [[[4, 3], [8, 3], [8, 6], [4, 6]]]; }), /w900200: a courtyard \(the housing family draws a row of blocks: NOT YET BUILT\)/u);
  assert.throws(generated((m) => { m.config.row.ends[1] = "e9"; m.config.ends.walls[0].edge = "e9"; }), /w900200: e9 of the config is not an edge of its outline \(e0 to e7\)/u);
  assert.throws(generated((m) => { m.config.row.front[0] = ["e1", "e1"]; }), /w900200: block 0 \(rear e1\): its front does not stand in front of its rear/u);
});

test("a garage court uses two wings, an inset landing and paired flights", () => {
  const m = member();
  m.family = { name: "garage-court", version: 1 };
  m.config = { front: "e0", wall_m: 5.6, rise_m: 1, roof: "roof_shingle.2", siding: "painted_smooth.0", garage: "painted_smooth.2", trim: "painted_smooth.1", shutters: true, ev: "inferred: p1" };
  const outline = [[0,0],[11,0],[11,6],[21,6],[21,0],[32,0],[32,14],[28,14],[28,17],[4,17],[4,14],[0,14]];
  const { raw } = generateMember(readMemberFile(m, "court"), { ...SITE, outline });
  readBuildingFile(raw, "court");
  assert.equal(raw.volumes.filter(v => v.id.startsWith("flight-")).length, 2);
  assert.throws(() => generateMember(readMemberFile(m, "court"), SITE), /w900200.*12/);
  m.config.extra = true;
  assert.throws(() => readMemberFile(m, "court"), /config.extra/);
});

test("a mapped parking projection stays open under either roof, only when recorded", () => {
  const outline = [[0,0],[15,0],[15,11],[11,11],[11,18],[4,18],[4,11],[0,11]];
  for (const roof of ["flat","gable"]) {
    const m = member();
    m.fit.outline = {lengths_m:[15,11,4,7,7,7,4,11],turns_deg:[90,90,90,-90,90,90,-90,90],e0_bearing_deg:90,ev:"measured: made up"};
    m.config = housingConfig({rear:["e0"],front:[["e2","e6"]],ends:["e7","e1"]});
    const draw = () => generateMember(readMemberFile(m, "row"), {...SITE,outline});
    assert.throws(draw, /turns at its corner/);
    m.attachments = [{kind:"carport", edge:"e4", roof, ev:"inferred: p1"}];
    const { raw } = draw();
    const building = readBuildingFile(raw, "row");
    const fit = fitCheck(building, {...NOW,outline});
    assert.ok(fit.fits);
    buildingFileSolids(raw,building,fit);
    const canopy = raw.volumes.find(v => v.id === "carport-0");
    assert.equal(Math.max(...canopy.vertices.map(p => p[2])) > 3, roof === "gable");
    assert.equal(Math.max(...raw.volumes.find(v=>v.id==="upper-storey").plan.polygon.map(p=>p[1])),11);
    m.attachments[0].edge="e2";
    assert.throws(draw,/projection/);
    m.attachments[0].extra=1;
    assert.throws(draw,/attachments.0.extra/);
  }
});

test("screened rows and open stair slabs retain their own frontage construction", () => {
  for(const [name, config, id] of [
    ["screened-row",{front:"e0", wall_m:5.5, door:"painted_smooth.8", screen:"painted_smooth.4", siding:"wood_siding.0", roof:"roof_shingle.2", ev:"inferred: p1"},"screen-0"],
    ["stair-slab",{front:"e0", stairs:[16,48], ev:"inferred: p1"},"stair-0"],
  ]) {
    const m=member();
    m.family={name,version:1};
    m.config=config;
    const outline=[[0,0],[name==="stair-slab"?64:28,0],[name==="stair-slab"?64:28,11],[0,11]];
    const {raw}=generateMember(readMemberFile(m,"test"),{...SITE,outline});
    readBuildingFile(raw,"test");
    assert.ok(raw.volumes.some(v=>v.id===id));
    m.config.front="e7";
    assert.throws(()=>generateMember(readMemberFile(m,"test"),{...SITE,outline}),/w900200/);
  }
});

test("detached parking fits the ground separately from the house and refuses unsafe placements", () => {
  const m = member();
  const port = {
    kind: "detached_parking", axis: [1, 0], offset_m: [3, 4],
    length_m: 12.4, depth_m: 6.3, roof_m: 15, slope: [0.01, -0.01],
    stalls: 4, pavement_m: [0.5, 7, 1.5], ev: "inferred: p1, measured roof and estimated posts",
  };
  const make = (changes, groundHeight = () => 12) => generateMember(
    readMemberFile({ ...m, attachments: [{ ...port, ...changes }] }, "row"),
    { ...SITE, groundHeight },
  );
  const { raw, parking } = make({});
  assert.deepEqual(raw, generateMember(readMemberFile(m, "row"), SITE).raw);
  assert.equal(parking.length, 1);
  assert.equal(parking[0].posts.length, 6);
  assert.equal(parking[0].areas.length, 3);
  assert.ok(parking[0].mesh.positions.some(([x,y,z]) => x > 3 && y > 15 && z < -14));
  assert.throws(() => make({ axis: [1, 1] }), /axis/);
  assert.throws(() => make({ stalls: 8 }), /stall/);
  assert.throws(() => make({ pavement_m: [0, -1, 1] }), /pavement/);
  assert.throws(() => make({ offset_m: [3, -2] }), /overlap/);
  assert.throws(() => make({ offset_m: [3, 35] }), /front/);
  assert.throws(() => make({}, () => null), /ground/);
  assert.throws(() => make({}, () => 14), /clearance/);
  assert.throws(() => generateMember(readMemberFile({ ...m, attachments: [port,port] }, "row"), { ...SITE, groundHeight: () => 12 }), /overlap/);
});
