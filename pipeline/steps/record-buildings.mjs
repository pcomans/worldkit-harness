import { pierUnder } from "../lib/pier-decks.mjs";
import { polysOf } from "../lib/building-parts.mjs";
import { centroid } from "../lib/geometry.mjs";

// A simple, uncut mass. The runtime fitter can use this same record as
// soon as the roof decision is known, before generating a static look.
export function plainRecord(key, drawn, box) {
  return {
    source_key: key, footprint: drawn, base_elevation_m: box.base_elevation_m,
    height_m: box.height_m, polys: polysOf({ drawn }), ...(box.raised ? { raised: true } : {}),
  };
}

/** The record of every building the build draws from the map, by the quarter
 * holding its footprint's centroid: what every level's boxes are made from. */
export function recordBuildings({
  site: { piers },
  layers: { buildings },
  files,
  decks: { ownerAt },
  shapes: { raisedOf, boxOf, bandsOf, canopyOf, roofOf, openingsOf, lookBandsOf, modeled },
}) {
  // The land pass (files === null) needs the original massing. Only the
  // final pass draws reviewed structure models instead of these buildings.
  const quarterRecords = new Map(); // quarter name -> records
  for (const { feature, footprint, drawn } of buildings) {
    // A hero, drawn from its building file, has no record (below); a look's
    // building has its record as the plain build's, drawn from T1 to T4 in
    // its look's colours (`look`, `surfaces`), its building file at T0.
    const file = files?.fileBuildings.get(feature.source_key);
    if (files && modeled.has(feature.source_key)) {
      if (file) throw Error(feature.source_key + ": both a structure and a building file");
      continue;
    }
    if (file && !file.look) continue;
    // Nothing left to draw: wholly inside larger outlines (rule b), a
    // raised base its top does not stand over (rule c), or a building in
    // parts with no band (rule e); each listed.
    const banded = bandsOf.get(feature.source_key) ?? lookBandsOf.get(feature.source_key);
    if (drawn.length === 0 || (banded ? !banded.bands.length : raisedOf.get(feature.source_key)?.drawable === false)) continue;
    const [x, y] = centroid(footprint);
    const painted = file && !file.runtime ? { look: true, surfaces: file.surfaces } : {};
    const pier = pierUnder(footprint, piers.decks);
    const record = () => {
      const box = boxOf.get(feature.source_key);
      // A building in parts (rule e): its bands, from its foot; `polys`, every band's polygons.
      if (banded) {
        const canopy = !file && drawn === footprint && canopyOf(feature, footprint, banded);
        if (!file && !canopy) roofOf(feature, footprint, { parts: true });
        const shapes = openingsOf.get(feature.source_key);
        return { pier, source_key: feature.source_key, footprint: drawn, base_elevation_m: banded.foot_m, height_m: banded.bands.at(-1).hi_m, polys: polysOf({ drawn }, banded), bands: banded.bands,
          ...(shapes ? { near: shapes } : {}), ...(canopy ? { canopy } : {}), ...painted };
      }
      // One polygon a box (a tile's building is one polygon with its holes: `polys`).
      const changed = drawn !== footprint;
      const shapes = openingsOf.get(feature.source_key);
      const roof = file ? file.gable : roofOf(feature, footprint, { changed, openings: !!shapes, box });
      return { pier, ...plainRecord(feature.source_key, drawn, box),
        ...(shapes ? { near: shapes } : {}), ...(roof ? { roof } : {}), ...painted };
    };
    const quarter = ownerAt(x, y);
    if (quarter) {
      if (!quarterRecords.has(quarter.name)) quarterRecords.set(quarter.name, []);
      quarterRecords.get(quarter.name).push(record());
    }
  }
  return quarterRecords;
}
