// A street's width from the sidewalks mapped on both its sides
// (docs/CHUNK_FORMAT.md, Road widths). Made-up streets only.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { roadWidth, structureWidth } from "../pipeline/lib/classify.mjs";
import { readOsmExport, readPlaceMap } from "../pipeline/lib/osm.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { keepOffBanks, measureStreetRoom } from "../pipeline/lib/street-room.mjs";

const street = (tags = {}, line = [[0, 0], [100, 0]]) => ({ tags: { highway: "residential", ...tags }, line });
const walk = (y, [from, to] = [0, 100], tags = {}) => ({ tags: { highway: "footway", footway: "sidewalk", ...tags }, line: [[from, y], [to, y]] });
const width = (way, ...others) => { measureStreetRoom([way, ...others]); return roadWidth(way.tags).width_m; };

test("a street with a sidewalk mapped on each side reaches to 2 m before them, and says so", () => {
  const way = street();
  assert.equal(width(way, walk(7), walk(-7.5)), 10.5);
  assert.match(roadWidth(way.tags).from, /^2 lanes \(untagged two-way\) × 3 m \+ 2 m, widened to the room between its sidewalks \(14\.5 m less 4 m\)$/u);
});

test("the room never narrows a street, and widens it by a parking lane a side at most", () => {
  assert.equal(width(street(), walk(5), walk(-5)), 8);
  assert.equal(width(street(), walk(15), walk(-15)), 12.4);
  assert.equal(width(street({ "parking:both": "lane" }), walk(8.5), walk(-8.5)), 13);
});

test("a mapped width stays, and so do a service road's and a deck's", () => {
  assert.equal(width(street({ width: "6" }), walk(7), walk(-7)), 6);
  assert.equal(width(street({ highway: "service" }), walk(7), walk(-7)), 5);
  const way = street({ bridge: "yes" });
  measureStreetRoom([way, walk(7), walk(-7)]);
  assert.equal(structureWidth(way.tags).width_m, 6);
});

test("sidewalks count only on both sides, along at least half the street, on the ground, and with no other street before them", () => {
  assert.equal(width(street(), walk(7)), 8);
  assert.equal(width(street(), walk(7), walk(-7, [0, 40])), 8);
  assert.equal(width(street(), walk(7), walk(-7, [0, 60])), 10);
  assert.equal(width(street(), walk(7), walk(-7, [0, 100], { bridge: "yes", layer: "1" })), 8);
  assert.equal(width(street(), walk(7), walk(-9), street({}, [[0, -6], [100, -6]])), 8);
  assert.equal(width(street(), walk(7), walk(-9), street({ highway: "service" }, [[0, -6], [100, -6]])), 12);
  assert.equal(width(street(), { tags: walk(0).tags, line: [[50, -30], [50, 30]] }), 8);
});

test("a piece of a named street without its own sidewalks takes the room of a measured piece it joins, and hands it no further", () => {
  const piece = (name, from, to) => street(name ? { name } : {}, [[from, 0], [to, 0]]);
  const widths = (...pieces) => { measureStreetRoom([...pieces, walk(7), walk(-7), walk(6.5, [300, 400]), walk(-6.5, [300, 400])]); return pieces.map((w) => roadWidth(w.tags).width_m); };
  assert.deepEqual(widths(piece("Long Street", 0, 100), piece("Long Street", 200, 100), piece("Long Street", 200, 250)), [10, 10, 8]);
  assert.deepEqual(widths(piece("Long Street", 0, 100), piece("Other Street", 100, 200)), [10, 8]);
  assert.deepEqual(widths(piece(null, 0, 100), piece(null, 100, 200)), [10, 8]);
  // Between two, the narrower.
  assert.deepEqual(widths(piece("Long Street", 0, 100), piece("Long Street", 100, 300), piece("Long Street", 300, 400)), [10, 9, 9]);
});

test("two carriageways do not each take the room of the undivided street they part from", () => {
  const long = (tags, line) => street({ name: "Long Avenue", ...tags }, line), half = { oneway: "yes", lanes: "2" };
  const ways = [long({ lanes: "2" }, [[0, 0], [100, 0]]), ...[6, -6].map((y) => long(half, [[100, 0], [110, y], [300, y]]))];
  measureStreetRoom([...ways, walk(12, [0, 300]), walk(-12, [0, 300])]);
  assert.deepEqual(ways.map((way) => roadWidth(way.tags).width_m), [12.4, 8, 8]);
});

test("a street keeps today's width where the wider one would reach into a bank or over a drop", () => {
  // The ground's height over 5 m, with the sidewalks this far to each side.
  const widthOn = (heightAt, side = 7) => {
    const way = street();
    measureStreetRoom([way, walk(side), walk(-side)]);
    keepOffBanks([way], (p) => { const h = heightAt(p); return h === null ? null : 5 + h; });
    return roadWidth(way.tags).width_m;
  };
  assert.equal(widthOn(() => 0), 10);
  // A street across a slope, and one up a hill: no bank.
  assert.equal(widthOn(([, y]) => 0.15 * y), 10);
  assert.equal(widthOn(([x]) => 0.25 * x), 10);
  // From today's edge on, over 10 m of one side.
  const bank = (rise, side = 1) => ([x, y]) => (x > 40 && x < 50 && side * y > 4 ? rise * (side * y - 4) : 0);
  for (const side of [1, -1]) {
    assert.equal(widthOn(bank(0.6, side)), 8);
    assert.equal(widthOn(bank(-0.6, side)), 8);
    assert.equal(widthOn(bank(0.4, side)), 10);
  }
  // Half a metre wider: a rise of 0.3 m there is the survey's noise, 0.75 m a bank.
  assert.equal(widthOn(bank(0.6), 6.5), 9);
  assert.equal(widthOn(bank(1.5), 6.5), 8);
  // A wall right behind today's edge, well inside the wider street.
  assert.equal(widthOn(([, y]) => (y > 4.5 ? 3 : 0), 8.2), 8);
  // A planted mound 3 m long whose foot is inside today's edge, up to the build's own limit for moved ground.
  const mound = (height, from = 3, to = 7) => ([x, y]) => (x > 51 && x < 54 && y > from && y < to ? height : 0);
  assert.equal(widthOn(mound(2.5)), 8);
  assert.equal(widthOn(mound(-2.5)), 8);
  assert.equal(widthOn(mound(1.5)), 10);
  // On the other side; between the two edges; only on the wider one; inside today's.
  assert.equal(widthOn(mound(2.5, -7, -3)), 8);
  assert.equal(widthOn(mound(2.5, 4.3, 4.7)), 8);
  assert.equal(widthOn(mound(2.5, 5.05, 7), 7.1), 8);
  assert.equal(widthOn(mound(2.5, 2, 3.5)), 10);
  // Steeper across than any street may lean, and a steep street, which climbs as far ahead of its end.
  assert.equal(widthOn(([, y]) => 0.45 * y), 8);
  assert.equal(widthOn(([x]) => 0.45 * x), 10);
  // Either rounded end of the street, against a hill ahead or at its corner.
  assert.equal(widthOn(([x]) => 2 * Math.max(0, x - 104)), 8);
  assert.equal(widthOn(([x]) => 2 * Math.max(0, -4 - x)), 8);
  assert.equal(widthOn(([x, y]) => (x > 102 && y > 3.6 ? 2 : 0)), 8);
  // A bank past the wider street is not in its way, nor is ground the survey does not hold.
  assert.equal(widthOn(([, y]) => (Math.abs(y) > 5.5 ? 6 : 0)), 10);
  assert.equal(widthOn(([, y]) => (y > 4 ? null : 0)), 10);
});

test("a place's map comes with the widths its ground allows", () => {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-map-")), osm = join(dir, "place.osm");
  const projection = createProjection({ lon: 0, lat: 0 }), nodes = [], ways = [];
  for (const { tags, line } of [street(), walk(7), walk(-7)]) {
    const refs = line.map((p) => { const [lon, lat] = projection.toLonLat(p); return nodes.push(`<node id="${nodes.length + 1}" version="1" lon="${lon}" lat="${lat}"/>`); });
    ways.push(`<way id="${ways.length + 1}" version="1">${refs.map((r) => `<nd ref="${r}"/>`).join("")}${Object.entries(tags).map(([k, v]) => `<tag k="${k}" v="${v}"/>`).join("")}</way>`);
  }
  writeFileSync(osm, `<osm version="0.6">${nodes.join("")}${ways.join("")}</osm>`);
  const widthOn = (height) => roadWidth(readPlaceMap({ osm }, projection, { sampleLonLat: (...p) => height(projection.toPlan(p)) }).find((f) => f.source_key === "w1").tags).width_m;
  assert.equal(widthOn(() => 5), 10);
  assert.equal(widthOn(([, y]) => (y > 4.5 ? 8 : 5)), 8);
  rmSync(dir, { recursive: true });
});

test("the map reader measures the room, whether or not the place has road surveys", () => {
  const projection = { toPlan: ([x, y]) => [x * 1e5, y * 1e5] };
  const feature = (id, { tags, line }) => JSON.stringify({ properties: { "@type": "way", "@id": id, ...tags }, geometry: { type: "LineString", coordinates: line.map(([x, y]) => [x / 1e5, y / 1e5]) } });
  const read = readOsmExport([feature(1, street()), feature(2, walk(7)), feature(3, walk(-7))], projection);
  assert.equal(roadWidth(read.find((f) => f.source_key === "w1").tags).width_m, 10);
});
