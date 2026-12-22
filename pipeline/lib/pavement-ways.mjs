// The ways the fit along each way grades (way-fit.mjs) and its check
// (way-check.mjs) measures: the roads cars drive on, where smoothness is
// felt (docs/GRADING.md, What is graded). A place lists their classes
// (`graded_road_classes`, docs/PLACE.md); by default every vehicle class
// classify.mjs draws. Footways, sidewalks, cycleways, pedestrian areas,
// platforms, steps and crossings are not graded: this stage ignores them
// entirely. Bridges and tunnels, and the ways structures.mjs finds on a
// structure untagged, are skipped and listed. A way on another `layer`
// otherwise (a ramp, a cutting) is drawn on the ground like any other, so
// it is graded like any other.

import { ROAD_CLASSES, classify } from "./classify.mjs";

const tagged = (value) => value != null && value !== "no";

// The highway values graded when a place lists none: every class
// classify.mjs draws for vehicles (service includes parking aisles and
// driveways).
export const DEFAULT_GRADED_CLASSES = Object.freeze(Object.keys(ROAD_CLASSES.vehicle));

// The check's limits when a place sets none (docs/GRADING.md, The check):
// the change of grade over any chord from the least chord to the base
// length; the base length (the 4 m span the limit has always been read
// over, half a long vehicle's wheelbase); the least chord (half the
// shortest wheelbase on a road, a bicycle's, about 1 m: a vehicle feels the
// break-over between its wheels, so no shorter chord is felt as one); and
// the cross-fall.
export const DEFAULT_LIMITS = Object.freeze({ grade_change: 0.1, grade_change_base_m: 4, grade_change_least_m: 0.5, crossfall: 0.4 });

// Where two ways share ground, the way of the higher class owns the surface
// there (docs/GRADING.md, Ways that share ground). Highest first; the
// classes in one entry are equal. Every vehicle class classify.mjs draws
// has a rank (tested). A busway, a carriageway of its own for buses, ranks
// under the classified roads and over the local streets it crosses; a road
// of unknown type (highway=road) with the unclassified roads it is drawn as.
export const CLASS_ORDER = Object.freeze([
  ["motorway"], ["motorway_link"], ["trunk"], ["trunk_link"], ["primary"], ["primary_link"],
  ["secondary"], ["secondary_link"], ["tertiary"], ["tertiary_link"], ["busway"],
  ["unclassified", "residential", "road"], ["living_street"], ["service"], ["track"],
  ["service:parking_aisle"], ["service:driveway"],
]);
const CLASS_RANK = new Map(CLASS_ORDER.flatMap((names, rank) => names.map((name) => [name, rank])));
// A way's road class: its highway value, a parking aisle or driveway apart.
export const roadClass = (tags) => (tags.highway === "service" && (tags.service === "parking_aisle" || tags.service === "driveway") ? `service:${tags.service}` : tags.highway);
// Lower is higher.
export const classRank = (way) => CLASS_RANK.get(way.road_class);

// { ways: [{ source_key, line, width_m, road_class }], skipped: [{
// source_key, reason: "bridge" | "tunnel" | "deck" | "approach" }] }, in the
// features' order: the ways whose highway value is one of `classes`.
// classify.mjs draws no tunnel, so a tunnel is recognised by its tags;
// structures: findStructures' ways (source key -> reason), when given.
export function pavementWays(features, classes = DEFAULT_GRADED_CLASSES, structures = new Map()) {
  const graded = new Set(classes);
  const ways = [];
  const skipped = [];
  for (const feature of features) {
    if (!feature.line || feature.line.length < 2 || !graded.has(feature.tags.highway) || feature.tags.area === "yes") continue;
    if (tagged(feature.tags.tunnel)) {
      skipped.push({ source_key: feature.source_key, reason: "tunnel" });
      continue;
    }
    const classified = classify(feature);
    if (classified?.kind !== "road") continue;
    if (tagged(feature.tags.bridge)) skipped.push({ source_key: feature.source_key, reason: "bridge" });
    else if (structures.has(feature.source_key)) skipped.push({ source_key: feature.source_key, reason: structures.get(feature.source_key) });
    else ways.push({ source_key: feature.source_key, line: feature.line, width_m: classified.width_m, road_class: roadClass(feature.tags) });
  }
  return { ways, skipped };
}
