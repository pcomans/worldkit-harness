// A batch has the joined map and selection measurements but no graded terrain,
// neighbour edits or deck elevations. Pass those inputs to the build itself.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bounds, rectangle } from "../../pipeline/lib/geometry.mjs";
import { openingPlan, readAsDrawn } from "../../pipeline/lib/passages.mjs";
import { deckSurface } from "../../pipeline/lib/pier-decks.mjs";
import { landOf, pierTag } from "../../pipeline/lib/piers.mjs";
import { placeClip } from "../../pipeline/lib/place.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { resolveBuildingFiles } from "../../pipeline/steps/resolve-building-files.mjs";
import { lookNeighbourhood, shapeBuildings } from "../../pipeline/steps/shape-buildings.mjs";
import { joinedFeatures, surveyOf } from "./looks-map.mjs";

export function previewLook(inputs, key, look) {
  const place = JSON.parse(readFileSync(join(inputs, "joined-place.json"), "utf8"));
  const projection = createProjection(place.origin);
  const mapFeatures = joinedFeatures(inputs, projection);
  const { heights, roofShapes } = surveyOf(inputs);
  const foot = heights?.entries.get(key)?.ground_m;
  const top = foot ?? 0;
  // Resolve every neighbour at its own measured foot. A shared level would
  // make the build reject good measurements on a slope as changed ground.
  const surfaceOf = (id) => {
    const base = heights?.entries.get(id)?.ground_m ?? top;
    return { ...deckSurface({ top: base }), elevationAt: () => base,
      evidence: `guess: level at ${base} m, without grading or deck heights` };
  };
  const surface = surfaceOf(key);
  // Some batches provide only the joined origin. In that case the map
  // extract itself supplies the extent of the preview.
  const extent = bounds(mapFeatures.flatMap(f => f.area ?? []));
  const outline = place.areas || place.clip_polygon ? placeClip(place, projection, { round: true, validate: true })
    : rectangle(extent.min_x, extent.min_y, extent.max_x, extent.max_y);
  // The fit uses mapped piers. Only a full build can check their support.
  const clip = landOf(outline, mapFeatures.filter(f => f.area && pierTag(f.tags)));
  const site = { place, projection, surface, surfaceOf, mapFeatures, piers: { decks: [] }, clip };
  const { plan, ruled, outlines, partsNotDrawn, partShapes, overlaps } = readAsDrawn(mapFeatures, clip);
  const target = ruled.find(b => b.feature.source_key === key);
  const near = target && lookNeighbourhood(target.footprint);
  const allBuildings = ruled.filter(b => b === target || (near && b.drawn.length && near(bounds(b.drawn))));
  const layers = {
    partsNotDrawn, partShapes, overlaps, ruledBuildings: ruled, allBuildings,
    replaced: { buildings: new Set() }, all: { roads: [] }, passagePlan: plan,
    passageLines: new Map(mapFeatures.filter(f => plan.drawn.has(f.source_key)).map(f => [f.source_key, f])),
    openingsPlanned: openingPlan(plan.passages.filter(p => p.status === "drawn"), outlines.filter(b => b.key === key)),
  };
  const tree = { lookFiles: { [key]: "look.json" }, buildingFolders: new Map([[key, { folder: key }]]), heightDeclarations: {} };
  const world = { tree, heights, roofShapes: roofShapes ?? { entries: new Map() }, roofChoices: new Map(), pieces: [] };
  const files = resolveBuildingFiles({ site, world, layers, readRecord: () => look });
  let generated;
  const onDressed = (id, made) => { if (id === key) generated = made; };
  shapeBuildings({ site, world, layers, files, terrain: { nearSurface: surface }, plans: { groundHeight: surface.elevationAt }, onDressed });
  return {
    generated,
    roof: world.roofChoices.get(key),
    ground: surface.evidence,
  };
}
