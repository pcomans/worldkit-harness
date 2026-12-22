// Bundle and preview fit in the joined map, not the selection's building-only extract.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openRing } from "../../pipeline/lib/building-file.mjs";
import { canonicalMultiPolygon } from "../../pipeline/lib/geometry.mjs";
import { readOsmExport } from "../../pipeline/lib/osm.mjs";
import { mappedSupport } from "../../pipeline/lib/piers.mjs";

export function joinedBuildings(inputs, projection) {
  const file = join(inputs, "osm/world.geojsonseq");
  const features = readOsmExport(readFileSync(file, "utf8").split("\n"), projection);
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
