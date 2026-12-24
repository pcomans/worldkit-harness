// Road widths (docs/CHUNK_FORMAT.md, Road widths): a vehicle road's drawn
// width is read from its tags by one rule, classify.mjs roadWidth: the
// map's width where it gives one, else lanes × the class's lane width +
// the edges, plus the parking and painted bike lanes the map puts on the
// carriageway. Every ground reader (the ribbon, a passage, the drive check)
// takes the one width classify gives; a deck or tunnel way keeps its
// class's width until PHP-141 (classify.mjs structureWidth). Made-up tags and
// lines only.

import assert from "node:assert/strict";
import test from "node:test";

import { EDGE_M, ONE_WAY_LANES, ROAD_CLASSES, STRUCTURE_WIDTHS_M, classify, roadWidth, roadWidthFailures, roadWidthsNotRead, structureWidth } from "../pipeline/lib/classify.mjs";
import { deckWays, roadNetwork } from "../pipeline/lib/decks.mjs";
import { bridgeRoutes } from "../pipeline/lib/drive-routes.mjs";
import { bounds } from "../pipeline/lib/geometry.mjs";
import { asDrawn, planPassages } from "../pipeline/lib/passages.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";

const way = (id, tags, line = [[0, 0], [100, 0]]) => ({ source_key: `w${id}`, tags, point: null, line, area: null });
const width = (tags) => roadWidth(tags).width_m;

test("a five-lane motorway is five motorway lanes and its edges wide on the ground; as a deck its class's width until PHP-141", () => {
  const tags = { highway: "motorway", oneway: "yes", lanes: "5" };
  assert.equal(EDGE_M, 2);
  assert.equal(ROAD_CLASSES.vehicle.motorway, 3.6);
  assert.equal(width(tags), 20);
  assert.deepEqual(classify(way(1, tags)), { kind: "road", road_class: "vehicle", width_m: 20 });
  assert.match(roadWidth(tags).from, /^5 lanes \(lanes=5\) × 3\.6 m \+ 2 m$/u);
  // The same way as a bridge: the deck is planned and drawn at its class's
  // width, not the lane rule (the second path, until PHP-141).
  const bridge = way(2, { ...tags, bridge: "yes", layer: "1" });
  const [deck] = deckWays([bridge], findStructures([bridge]));
  assert.equal(deck.width_m, 12);
});

test("a structure way keeps its class's width, as before the lane rule, until PHP-141: the deck, its reading strip, the road read beyond its end and the drive check's deck widths", () => {
  // The table is the class widths every road had before the lane rule.
  assert.deepEqual(STRUCTURE_WIDTHS_M, {
    motorway: 12, trunk: 10, primary: 10, secondary: 9, tertiary: 8,
    motorway_link: 6, trunk_link: 6, primary_link: 6, secondary_link: 6, tertiary_link: 6,
    busway: 6, unclassified: 6, residential: 6, road: 6, living_street: 5, service: 4, track: 3,
  });
  const lanes = { highway: "residential", lanes: "4", "parking:lane:both": "parallel", "cycleway:both": "lane" };
  assert.deepEqual(structureWidth(lanes), { road_class: "vehicle", width_m: 6, from: "the class's width (highway=residential; a structure way: STRUCTURE_WIDTHS_M until PHP-141, lanes not read)", not_read: [] });
  assert.equal(structureWidth({ highway: "footway" }).width_m, 2);
  // A mapped width is the width, as on the ground; an unreadable one is not read, and said.
  assert.equal(structureWidth({ highway: "primary", lanes: "4", width: "7.5" }).width_m, 7.5);
  assert.deepEqual(structureWidth({ highway: "primary", width: "wide" }).not_read, ["width=wide"]);
  assert.equal(structureWidth({ highway: "steps" }), null);
  // Two bridge ways end to end: each at the class's width.
  const bridge = way(1, { ...lanes, bridge: "yes", layer: "1" }, [[0, 0], [100, 0]]);
  const approach = way(2, { ...lanes, bridge: "yes", layer: "1" }, [[100, 0], [150, 0]]);
  const ground = way(3, lanes, [[150, 0], [250, 0]]);
  const before = way(4, lanes, [[-100, 0], [0, 0]]);
  const features = [bridge, approach, ground, before];
  const structures = findStructures(features);
  assert.deepEqual([...structures.ways].sort(), [["w1", "bridge"], ["w2", "bridge"]]);
  assert.deepEqual(deckWays(features, structures).map((d) => [d.key, d.width_m]), [["w1", 6], ["w2", 6]]);
  // A ground road draws by the lane rule, and a deck reads the road beyond its end at the class's width.
  assert.equal(classify(ground).width_m, 21.4);
  assert.deepEqual([...roadNetwork(features, structures).roads].map(([key, r]) => [key, r.width_m]), [["w3", 6], ["w4", 6]]);
  // The drive check: a deck way's stretch at the class's width, a ground road's at the lane rule's.
  const routes = bridgeRoutes({ features, structures, index: { at: () => [] }, inPlace: () => true, intended: new Set(["w1", "w2"]) });
  const segs = routes.flatMap((b) => b.routes.flatMap((r) => r.segments));
  assert.deepEqual([...new Set(segs.map((x) => `${x.key} ${x.deck} ${x.width_m}`))].sort(), ["w1 true 6", "w2 true 6", "w3 false 21.4", "w4 false 21.4"]);
  assert.deepEqual([routes.deckWaysAt([50, 2.9], "w2"), routes.deckWaysAt([50, 3.1], "w2")], [["w1"], []]);
  assert.deepEqual([routes.deckClassAt([50, 2.9], "w2"), routes.deckClassAt([50, 3.1], "w2")], ["residential", null]);
  assert.deepEqual([routes.roadsAt([200, 10.6], "w1"), routes.roadsAt([200, 10.8], "w1")], [["w3"], []]);
  // A tag a structure way does not read (its lanes) is not listed; an unreadable width is.
  const odd = [way(5, { highway: "residential", lanes: "2;3", bridge: "yes", layer: "1" }), way(6, { highway: "residential", width: "wide", bridge: "yes", layer: "1" }, [[0, 50], [100, 50]])];
  assert.deepEqual(roadWidthsNotRead(odd, () => true, findStructures(odd)).map((m) => [m.key, m.not_read, m.width_m]), [["w6", ["width=wide"], 6]]);
});

test("a parking orientation on one side overrides both, independently of the lane tag", () => {
  const tags = { highway: "residential", "parking:both": "lane", "parking:both:orientation": "parallel" };
  assert.equal(width({ ...tags, "parking:right:orientation": "perpendicular" }), 15.2);
  assert.equal(width({ ...tags, "parking:left:orientation": "diagonal" }), 14.7);
  assert.equal(width({ highway: "residential", "parking:left": "lane", "parking:both:orientation": "perpendicular" }), 13);
});

test("a two-lane street with parking on both sides is two lanes, its edges and two parking lanes wide", () => {
  assert.equal(width({ highway: "residential", "parking:both": "lane", "parking:both:orientation": "parallel" }), 12.4);
  assert.equal(width({ highway: "residential", lanes: "2", "parking:lane:both": "parallel" }), 12.4);
  assert.equal(width({ highway: "residential", "parking:lanes:left": "parallel", "parking:lanes:right": "parallel" }), 12.4);
  assert.match(roadWidth({ highway: "residential", "parking:lane:both": "parallel" }).from, /2 lanes \(untagged two-way\) × 3 m \+ 2 m \+ parking 4\.4 m/u);
  // One side only, and each orientation.
  assert.equal(width({ highway: "residential", "parking:lane:right": "parallel" }), 10.2);
  assert.equal(width({ highway: "residential", "parking:lane:right": "diagonal" }), 12.5);
  // A position that only repeats the orientation says nothing of where: read as none given.
  assert.equal(width({ highway: "residential", lanes: "2", "parking:lane:both": "parallel", "parking:lane:both:parallel": "parallel" }), 12.4);
  assert.deepEqual(roadWidth({ highway: "residential", lanes: "2", "parking:lane:both": "parallel", "parking:lane:both:parallel": "parallel" }).not_read, []);
  assert.deepEqual(roadWidth({ highway: "residential", lanes: "2", "parking:lane:both": "parallel", "parking:lane:both:parallel": "diagonal" }).not_read, ["parking:lane:both:parallel=diagonal"]);
  assert.equal(width({ highway: "residential", "parking:right": "lane", "parking:right:orientation": "perpendicular" }), 13);
  assert.equal(width({ highway: "residential", "parking:right": "half_on_kerb" }), 9);
  // Parking off the carriageway adds nothing.
  for (const tags of [{ "parking:both": "street_side" }, { "parking:both": "on_kerb" }, { "parking:both": "no" }, { "parking:lane:both": "no" }, { "parking:lane:right": "parallel", "parking:lane:right:parallel": "street_side" }]) {
    assert.equal(width({ highway: "residential", ...tags }), 8, JSON.stringify(tags));
  }
});

test("the lane count: lanes, else forward + backward (+ both ways), else two for a two-way road, one for a service road or a track, and a one-way road its class's ONE_WAY_LANES", () => {
  assert.equal(width({ highway: "residential" }), 8);
  assert.equal(width({ highway: "residential", oneway: "yes" }), 5);
  assert.equal(width({ highway: "tertiary", "lanes:forward": "2", "lanes:backward": "1" }), 11);
  assert.equal(width({ highway: "tertiary", "lanes:forward": "2", "lanes:backward": "1", "lanes:both_ways": "1" }), 14);
  // A direction not tagged on a two-way road is one lane, not none; on a one-way road, none.
  assert.equal(width({ highway: "residential", "lanes:forward": "2" }), 11);
  assert.match(roadWidth({ highway: "residential", "lanes:forward": "2" }).from, /^3 lanes \(lanes:forward=2\) × 3 m \+ 2 m$/u);
  assert.equal(width({ highway: "residential", oneway: "yes", "lanes:forward": "2" }), 8);
  assert.equal(width({ highway: "service" }), 5);
  assert.equal(width({ highway: "track" }), 4.5);
  assert.equal(width({ highway: "motorway_link", oneway: "yes" }), 5.6);
  // oneway=-1 is one-way (against the line's direction), as yes is: its untagged count, and no backward lane added.
  assert.equal(width({ highway: "residential", oneway: "-1" }), 5);
  assert.equal(width({ highway: "residential", oneway: "-1", "lanes:forward": "2" }), 8);
  assert.equal(width({ highway: "residential", oneway: "no" }), 8);
  // An untagged one-way road takes its class's lanes (ONE_WAY_LANES: the
  // tagged one-way ways' median in the measured places), else one.
  assert.deepEqual(ONE_WAY_LANES, { motorway: 2, trunk: 2, primary: 2, secondary: 3, tertiary: 2 });
  assert.equal(width({ highway: "motorway" }), 9.2);
  assert.equal(width({ highway: "trunk", oneway: "yes" }), 8);
  assert.equal(width({ highway: "primary", oneway: "yes" }), 8);
  assert.equal(width({ highway: "secondary", oneway: "yes" }), 11);
  assert.match(roadWidth({ highway: "secondary", oneway: "yes" }).from, /^3 lanes \(untagged one-way secondary\) × 3 m \+ 2 m$/u);
  assert.equal(width({ highway: "tertiary", junction: "roundabout" }), 8);
  for (const highway of ["unclassified", "busway", "secondary_link", "living_street"]) assert.equal(width({ highway, oneway: "yes" }), 5, highway);
});

test("a painted bike lane is 1.5 m a side on the carriageway (OSM wiki Key:width counts it in); a track, a separate way or a shared lane adds nothing", () => {
  assert.equal(width({ highway: "primary", lanes: "4", "cycleway:both": "lane" }), 17);
  assert.equal(width({ highway: "secondary", oneway: "yes", lanes: "3", cycleway: "lane" }), 12.5);
  assert.equal(width({ highway: "secondary", lanes: "2", cycleway: "lane" }), 11);
  assert.equal(width({ highway: "residential", "cycleway:right": "opposite_lane" }), 9.5);
  assert.match(roadWidth({ highway: "secondary", lanes: "2", cycleway: "lane" }).from, /^2 lanes \(lanes=2\) × 3 m \+ 2 m \+ bike lanes 3 m$/u);
  for (const v of ["track", "separate", "shared_lane", "no"]) assert.equal(width({ highway: "residential", "cycleway:right": v }), 8, v);
});

test("the map's width is the width, read as measured; a path keeps its class's width", () => {
  assert.equal(width({ highway: "primary", lanes: "4", width: "11.5" }), 11.5);
  // Metres, and feet (and inches) the map's way.
  for (const [tag, m] of [["11.5 m", 11.5], ["16'", 4.877], ["12'6\"", 3.81]]) {
    assert.equal(Math.round(width({ highway: "residential", width: tag }) * 1000) / 1000, m, tag);
  }
  assert.match(roadWidth({ highway: "primary", width: "11.5" }).from, /the map's width=11\.5/u);
  assert.equal(width({ highway: "footway" }), 2);
  assert.equal(width({ highway: "pedestrian", lanes: "3" }), 4);
  assert.equal(roadWidth({ highway: "test_unknown_type" }), null);
});

test("a tag the rule cannot read adds nothing: said in the width's from and listed by the build", () => {
  for (const [tags, said] of [
    [{ highway: "residential", lanes: "2;3" }, "lanes=2;3"],
    [{ highway: "residential", lanes: "0" }, "lanes=0"],
    [{ highway: "residential", "lanes:forward": "x" }, "lanes:forward=x"],
    [{ highway: "residential", "parking:lane:both": "sideways" }, "parking:lane:both=sideways"],
    [{ highway: "residential", "parking:both": "lane", "parking:both:orientation": "sideways" }, "parking:both:orientation=sideways"],
    [{ highway: "residential", width: "wide" }, "width=wide"],
    // A decimal comma is not the map's spelling (OSM wiki Key:width): not read, as any other.
    [{ highway: "residential", width: "5,5" }, "width=5,5"],
    [{ highway: "residential", width: "16 ft" }, "width=16 ft"],
    // A tagged lane count giving a width of 50 m or more (the mapped width's own bound).
    [{ highway: "residential", lanes: "20" }, "lanes=20"],
  ]) {
    const r = roadWidth(tags);
    assert.deepEqual(r.not_read, [said], JSON.stringify(tags));
    assert.match(r.from, new RegExp(`${said.replace(/\./gu, "\\.")} not read`, "u"));
  }
  const features = [way(1, { highway: "residential", lanes: "2;3" }), way(2, { highway: "residential", lanes: "2" }), way(3, { highway: "footway" })];
  assert.deepEqual(roadWidthsNotRead(features, () => true).map(({ text, ...rest }) => rest), [{ key: "w1", highway: "residential", not_read: ["lanes=2;3"], width_m: 8 }]);
  assert.match(roadWidthsNotRead(features)[0].text, /^w1 \(residential\): lanes=2;3 not read: 8 m/u);
  assert.deepEqual(roadWidthsNotRead(features, () => false), []);
  // Each fails the build, named: the map says something about the width the build could not use.
  assert.deepEqual(roadWidthFailures(roadWidthsNotRead(features)), ["road width tags not read (classify.mjs roadWidth): w1 (residential): lanes=2;3 not read: 8 m (2 lanes (untagged two-way) × 3 m + 2 m; lanes=2;3 not read)"]);
  assert.deepEqual(roadWidthFailures([]), []);
});

test("a building passage keeps its class's width until PHP-141, as a structure way: its opening, its drawn road and the drive check read it so", () => {
  const footprint = [[[[10, -20], [60, -20], [60, 20], [10, 20]]]];
  const passage = way(5, { highway: "residential", tunnel: "building_passage", lanes: "3", "parking:lane:right": "parallel" });
  const { passages, drawn } = planPassages({ features: [passage], buildings: [{ key: "w900", footprint, box: bounds(footprint) }] });
  assert.equal(passages[0].width_m, 6);
  assert.equal(passages[0].width_source, structureWidth(passage.tags).from);
  // Drawn as a ground road (passages.mjs asDrawn: its tunnel tag read as the passage): still the class's width.
  const [asRoad] = asDrawn([passage], drawn);
  assert.deepEqual(classify(asRoad), { kind: "road", road_class: "vehicle", width_m: 6 });
  // The same street off the building: the lane rule.
  assert.equal(classify(way(6, { highway: "residential", lanes: "3", "parking:lane:right": "parallel" })).width_m, 13.2);
  // Its lanes are not read, so not listed; an unreadable width is.
  const odd = [way(7, { highway: "residential", tunnel: "building_passage", lanes: "2;3" }), way(8, { highway: "residential", tunnel: "building_passage", width: "wide" })];
  assert.deepEqual(roadWidthsNotRead(odd).map((m) => [m.key, m.not_read]), [["w8", ["width=wide"]]]);
});

test("half-metre paths use their mapped width throughout the pedestrian class", () => {
  for (const highway of Object.keys(ROAD_CLASSES.pedestrian)) {
    const mapped = roadWidth({ highway, width: "0.50 m" });
    assert.equal(mapped.width_m, 0.5, highway);
    assert.deepEqual(mapped.not_read, []);
    for (const width of ["0.499", "50"]) assert.deepEqual(roadWidth({ highway, width }).not_read, ["width=" + width]);
  }
  assert.deepEqual(roadWidth({ highway: "service", width: "0.5" }).not_read, ["width=0.5"]);
});

test("parking orientation given directly on both sides contributes to width", () => {
  const tags = { highway: "tertiary", lanes: "2", "parking:both": "parallel" };
  assert.equal(width(tags), 12.4);
  assert.deepEqual(roadWidth(tags).not_read, []);
  assert.equal(width({ ...tags, "parking:left": "no" }), 10.2);
});
