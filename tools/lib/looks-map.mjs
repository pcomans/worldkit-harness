// Bundle and preview fit in the joined map, not the selection's building-only extract.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openRing } from "../../pipeline/lib/building-file.mjs";
import { member } from "../../pipeline/lib/file-inventory.mjs";
import { canonicalMultiPolygon } from "../../pipeline/lib/geometry.mjs";
import { readOsmExport } from "../../pipeline/lib/osm.mjs";
import { mappedSupport } from "../../pipeline/lib/piers.mjs";
import { readHeights, readRoofShapes, scanTree } from "../../pipeline/lib/world-tree.mjs";

export function surveyOf(inputs) {
  const place = JSON.parse(readFileSync(join(inputs, "place/place.json"), "utf8"));
  const root = join(inputs, "place/world");
  // A batch can carry just the selected squares, or the world's selections.
  let selection = root;
  if (existsSync(join(root, "selections"))) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(place.id ?? "")) throw Error("Invalid selection id: " + place.id);
    selection = member(root, "selections/" + place.id);
  }
  const tree = scanTree(selection);
  const heights = readHeights(tree, place.id);
  const roofShapes = readRoofShapes(tree, place.id);
  const failures = [...tree.problems, ...(heights?.failures ?? []), ...(roofShapes?.failures ?? [])];
  if (failures.length) throw Error(selection + ": " + failures.join("; "));
  return { heights, roofShapes };
}

export function joinedFeatures(inputs, projection) {
  return readOsmExport(readFileSync(join(inputs, "osm/world.geojsonseq"), "utf8").split("\n"), projection);
}

export function joinedBuildings(inputs, projection) {
  const file = join(inputs, "osm/world.geojsonseq");
  const features = joinedFeatures(inputs, projection);
  const supportOf = mappedSupport(features);
  const buildings = new Map(features.filter((f) => f.tags.building && f.area).map((f) => [f.source_key, f.area]));
  return (key) => {
    const area = buildings.get(key);
    if (area?.length !== 1 || !area[0].length) throw new Error(`${key}: no single building ring in ${file}`);
    const support = supportOf(canonicalMultiPolygon(area, { label: key, round: true, validate: true }));
    if (support.error) throw new Error(`${key} (${file}): ${support.error}`);
    return { ring: openRing(area[0][0]), courtyards: area[0].slice(1).map(openRing), stands_on: support.stands_on };
  };
}
