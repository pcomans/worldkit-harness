import assert from "node:assert/strict";
import { test } from "node:test";
import { fitCheck, readBuildingFile } from "../pipeline/lib/building-file.mjs";
import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { pointInRing } from "../pipeline/lib/geometry.mjs";
import { fitRecord, lookFacade, toBuildingFile } from "../pipeline/lib/look-facade.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { look, massing } from "./fixtures/look-outlines.mjs";

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const outline = rect(100, 200, 40, 25);
const courts = [rect(105, 205, 10, 15), rect(120, 210, 14, 8)];
function example(courtyards = courts) {
  const mapId = "r900320";
  const fit = fitRecord(outline, courtyards);
  const input = look({ mapId, fit, overrides: { roofline: { pick: ["overhanging_eave"] } } });
  if (fit.courtyards) input.fit.courtyards = fit.courtyards;
  const now = { ...massing({ mapId, outline }), courtyards };
  return { input, now };
}

test("courtyard fit follows the outer start, accepts reversed/reordered courts and rejects changed or missing holes", () => {
  const { input, now } = example();
  assert.deepEqual(input.fit.courtyards?.[0][0], [5, 5]);
  const read = readLook(input, "input");
  const fits = (m) => fitCheck({ key: read.key, fit: { ...read.fit, members: [] } }, m);
  assert.ok(fits({ ...now, outline: [...outline].reverse(), courtyards: [...courts].reverse().map(r => [...r].reverse()) }).fits);
  assert.equal(fits({ ...now, courtyards: [] }).fits, false);
  assert.equal(fits({ ...now, courtyards: [courts[0], rect(121, 210, 14, 8)] }).fits, false);
  delete input.fit.courtyards;
  assert.throws(() => lookFacade(readLook(input, "stale"), now), /courtyard/iu);
});

test("every level of near and collision geometry leaves the courts clear, including intermediate frame slabs and ledge", () => {
  const { input, now } = example();
  now.neighbours.push({ id: "w914", outline: rect(106, 206, 4, 5), top_m: 20 });
  const out = lookFacade(readLook(input, "input"), now);
  const raw = toBuildingFile(out), file = readBuildingFile(raw, "generated");
  const fit = fitCheck(file, now);
  assert.ok(fit.fits);
  const { near } = buildingFileSolids(raw, file, fit, { far: false });
  const hits = ([x, y]) => near.groups.flatMap(g => g.triangles).some(t => pointInRing([x, y], t.map(j => [near.positions[j][0], -near.positions[j][2]])));
  assert.ok(hits([103.21, 212.345]));
  for (const [a, , b] of courts) {
    for (let x = a[0] + 0.19; x < b[0]; x += 1.3) {
      for (let y = a[1] + 0.23; y < b[1]; y += 1.6) assert.equal(hits([x, y]), false);
    }
  }
});

test("a court crossing a wall or another court is refused before triangulation", () => {
  for (const c of [[rect(99, 206, 8, 8)], [courts[0], rect(110, 210, 10, 10)]]) {
    assert.throws(() => { const { input, now } = example(c); lookFacade(readLook(input, "bad"), now); }, /courtyard/iu);
  }
});

test("a neighbour at a courtyard wall has the same overlap tolerance as one at an outside wall", () => {
  const { input, now } = example();
  const read = readLook(input, "input");
  const atWall = depth => lookFacade(read, { ...now, neighbours: [{ id: "w915", outline: rect(110, 208, 5 + depth, 6), top_m: 12 }] });
  assert.throws(() => atWall(0.5), /overlaps the outline 0\.5 m deep \(3 m²/u);
  atWall(0.2);
});

test("a neighbour's courtyard contributes no overlap area but its inner edges reveal a conflict", () => {
  const { input, now } = example([]);
  now.neighbours.push({ id: "w916", outline, courtyards: [rect(110, 210, 10, 5)], top_m: 12 });
  assert.throws(() => lookFacade(readLook(input, "input"), now), /overlaps the outline 12\.5 m deep \(950 m²/u);
});

test("the glass cannot intrude into a court behind a very thin wing", () => {
  const { input, now } = example([rect(100.1, 202, 4, 5)]);
  const out = lookFacade(readLook(input, "thin"), now);
  assert.ok(out.report.openings.length);
  assert.ok(!out.report.openings.some(o => o.edge === "e3"));
  assert.ok(out.report.listed.some(item => item.what === "windows" && /courtyard/u.test(item.reason)));
});

test("a second building in a court sees its party wall and the wall hiding a street", () => {
  const ring = rect(109, 208, 6, 6);
  const input = look({ fit: fitRecord(ring) });
  const now = massing({
    outline: ring,
    neighbours: [{ id: "r900320", outline, courtyards: courts, top_m: 50 }],
    streets: [{ id: "w901", line: [[100, 223], [140, 223]] }],
  });
  const { report } = lookFacade(readLook(input, "in court"), now);
  assert.equal(report.faces[1].kind, "party");
  assert.equal(report.faces[2].kind, "side");
  assert.equal(report.openings.filter(o => o.edge === "e1").length, 0);
});
