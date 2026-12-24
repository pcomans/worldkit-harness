// A local measurement applies to one specific version of a mapped road.
// Apply in geographic coordinates, before projection, so the street
// painter and the ground reader use exactly the same centre and width.
import { roadWidth, SURVEY_WIDTH, MAX_ROAD_WIDTH_M } from "./classify.mjs";
import { invariant } from "./util.mjs";

const position = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
  Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const FIELDS = ["key", "mapped", "line", "terminal", "width_m", "evidence", "highway", "stair_join"];
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

export function applyRoadSurveys(roads, surveys) {
  invariant(Array.isArray(surveys), "road_surveys must be an array");
  const byKey = new Map(roads.map(r => [r.id, r]));
  const seen = new Set();
  for (const survey of surveys) {
    const { key, mapped, line, terminal, width_m, evidence, highway, stair_join } = survey;
    const unread = Object.keys(survey).filter(k => !FIELDS.includes(k));
    invariant(!unread.length, key + ": road survey has unknown fields " + unread.join(", "));
    invariant(line !== undefined || terminal === undefined, key + ": terminal needs a surveyed line");
    const road = byKey.get(key);
    invariant(road, key + ": surveyed road missing from map");
    invariant(!seen.has(key), key + ": duplicate road survey");
    seen.add(key);
    const width = roadWidth(road.tags);
    invariant(width?.road_class === "vehicle" && !width.not_read.length && road.tags.width == null,
      key + ": survey needs a mapped vehicle road with an inferred width and readable tags");
    invariant(typeof evidence === "string" && evidence.trim(), key + ": road survey needs evidence");
    invariant(Array.isArray(mapped) && mapped.length === road.line.length &&
      mapped.every((p, i) => position(p) && same(p, road.line[i])), key + ": road survey no longer matches map");
    invariant(Number.isFinite(width_m) && width_m > 0.5 && width_m < MAX_ROAD_WIDTH_M, key + ": road survey needs width_m");
    invariant(highway === undefined || highway === "footway", key + ": unsupported highway correction");
    road.tags = { ...road.tags, highway: highway ?? road.tags.highway, [SURVEY_WIDTH]: width_m };
    invariant(!stair_join || (highway === "footway" && line && ["start", "finish"].includes(terminal)),
      key + ": a surveyed stair join needs a walking route and named end");
    if (line === undefined) continue;
    invariant(Array.isArray(line) && line.length >= 2 && line.every(position) &&
      (terminal === "start" || same(mapped[0], line[0])) &&
      (terminal === "finish" || same(mapped.at(-1), line.at(-1))), key + ": road survey moves an undeclared end");
    // A measured stair head is one node in both lines. Move the end
    // of the steps with it. Any other incident way still pins the node.
    if (stair_join) {
      const end = terminal === "start" ? 0 : line.length - 1;
      const old = terminal === "start" ? mapped[0] : mapped.at(-1);
      const flight = byKey.get(stair_join);
      invariant(flight?.tags.highway === "steps", key + ": missing stair flight " + stair_join);
      const i = flight.line.findIndex(p => same(p, old));
      invariant(i === 0 || i === flight.line.length - 1, key + ": no shared stair end");
      flight.line = flight.line.with(i, line[end]);
    }
    const fixed = mapped.filter(p => roads.some(r => r !== road && r.line.some(q => same(p, q))));
    let j = 0;
    for (const p of line) if (j < fixed.length && same(p, fixed[j])) j++;
    invariant(j === fixed.length, key + ": survey would break a mapped junction");
    road.line = line;
  }
}
