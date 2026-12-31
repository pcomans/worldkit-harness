// [Street study] The mapped streets of an area, for paint.py: every ground
// vehicle road and flight of steps with the width the world build gives it,
// the crossings, and the street points. A study tool: nothing in the build reads its output.
//   node tools/street-study/roads.mjs <osmium geojsonseq export> <out.json> <place.json>
import { readFileSync, writeFileSync } from "node:fs";
import { classify, roadWidth } from "../../pipeline/lib/classify.mjs";
import { loadPlace, surveyWater } from "../../pipeline/lib/place.mjs";

import { createProjection } from "../../pipeline/lib/projection.mjs";
import { applyRoadSurveys } from "../../pipeline/lib/road-surveys.mjs";
import { keepOffBanks, measureStreetRoom } from "../../pipeline/lib/street-room.mjs";
import { loadPlaceTerrain } from "../../pipeline/lib/terrain-raster.mjs";

const [from, to, placePath] = process.argv.slice(2);
if (!from || !to || !placePath) throw new Error("usage: node tools/street-study/roads.mjs <export.geojsonl> <out.json> <place.json>");
const out = { roads: [], crossings: [], steps: [], points: [], buildings: [] };
const buried = tags => (tags.tunnel && tags.tunnel !== "no") || Number(tags.layer) < 0;
const raised = tags => (tags.bridge && tags.bridge !== "no") || Number(tags.layer) > 0;
const mapped = [];
const POINTS = ["amenity", "highway", "emergency", "barrier", "man_made", "crossing", "public_transport", "tactile_paving", "kerb"];
for (const raw of readFileSync(from, "utf8").split("\n")) {
  const line = raw.replace(/^\u001e/u, "").trim();
  if (!line) continue;
  const { geometry: g, properties: tags, id } = JSON.parse(line);
  if (!id) throw new Error("the export has no ids: run osmium export with --add-unique-id=type_id");
  if (g.type === "LineString" && tags.highway) mapped.push({ id, tags, line: g.coordinates });
  else if (g.type === "Point" && POINTS.some((k) => tags[k])) out.points.push({ id, tags, at: g.coordinates });
  else if (g.type === "MultiPolygon" && tags.building && !buried(tags)) out.buildings.push(...g.coordinates.map((p) => p[0]));
}
// The surveys and the room between sidewalks apply to every mapped way, as in the build, before the ways off the ground are left out.
const place = loadPlace(placePath), { toPlan, toLonLat } = createProjection(place.origin), survey = loadPlaceTerrain(place, surveyWater(place));
applyRoadSurveys(mapped, place.road_surveys ?? []);
const inPlan = mapped.map(({ tags, line }) => ({ tags, line: line.map((p) => toPlan(p)) }));
measureStreetRoom(inPlan);
keepOffBanks(inPlan, (p) => survey.sampleLonLat(...toLonLat(p)));
for (const { id, tags, line } of mapped) {
  if (buried(tags) || raised(tags) || tags.indoor === "yes") continue;
  const flight = classify({ tags, line });
  if (flight?.kind === "steps") out.steps.push({ id, line, width_m: flight.width_m });
  const width = roadWidth(tags);
  if (width?.road_class === "vehicle") out.roads.push({ id, tags, line, width_m: width.width_m });
  else if (tags.footway === "crossing" || tags.path === "crossing") out.crossings.push({ id, tags, line });
}
writeFileSync(to, JSON.stringify(out));
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(", "));
