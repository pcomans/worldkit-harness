// [Street study] The mapped streets of an area, for paint.py: every ground
// vehicle road with the width the world build gives it, the crossings, and
// the street points. A study tool: nothing in the build reads its output.
//   node tools/street-study/roads.mjs <osmium geojsonseq export> <out.json>
import { readFileSync, writeFileSync } from "node:fs";
import { roadWidth } from "../../pipeline/lib/classify.mjs";

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error("usage: node tools/street-study/roads.mjs <export.geojsonl> <out.json>");
const out = { roads: [], crossings: [], points: [], buildings: [] };
const POINTS = ["amenity", "highway", "emergency", "barrier", "man_made", "crossing", "public_transport"];
for (const raw of readFileSync(from, "utf8").split("\n")) {
  const line = raw.replace(/^\u001e/u, "").trim();
  if (!line) continue;
  const { geometry: g, properties: tags, id } = JSON.parse(line);
  if (!id) throw new Error("the export has no ids: run osmium export with --add-unique-id=type_id");
  const buried = (tags.tunnel && tags.tunnel !== "no") || Number(tags.layer) < 0;
  const raised = (tags.bridge && tags.bridge !== "no") || Number(tags.layer) > 0;
  if (g.type === "LineString" && tags.highway && !buried && !raised && tags.indoor !== "yes") {
    const width = roadWidth(tags);
    if (width?.road_class === "vehicle") out.roads.push({ id, tags, line: g.coordinates, width_m: width.width_m });
    else if (tags.footway === "crossing" || tags.path === "crossing") out.crossings.push({ id, tags, line: g.coordinates });
  } else if (g.type === "Point" && POINTS.some((k) => tags[k])) out.points.push({ id, tags, at: g.coordinates });
  else if (g.type === "MultiPolygon" && tags.building && !buried) out.buildings.push(...g.coordinates.map((p) => p[0]));
}
writeFileSync(to, JSON.stringify(out));
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(", "));
