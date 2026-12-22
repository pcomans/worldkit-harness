// The place's building catalog (docs/CATALOG.md): one unit per OSM building
// whose footprint centroid lies inside the clip polygon, the same rule the
// pipeline uses to include a building.

import { classify } from "../../pipeline/lib/classify.mjs";
import { canonicalMultiPolygon, centroid, pointInMultiPolygon } from "../../pipeline/lib/geometry.mjs";
import { placeClip } from "../../pipeline/lib/place.mjs";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { compareSourceKeys, invariant } from "../../pipeline/lib/util.mjs";

function address(tags) {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  return street || null;
}

export function catalogUnit(feature) {
  return {
    unit_id: `b-${feature.source_key}`,
    anchor_osm_key: feature.source_key,
    name: feature.tags.name ?? null,
    address: address(feature.tags),
    references: {},
    zoom_level: 1,
    acceptance_records: [],
  };
}

// A skeleton catalog from OSM features: { catalog, skipped }. A building
// whose footprint cannot be read is skipped with the reason, as the
// pipeline skips it, instead of failing the whole catalog.
export function catalogFromFeatures(place, features) {
  const projection = createProjection(place.origin);
  const clip = placeClip(place, projection);
  const units = [];
  const skipped = [];
  for (const feature of features) {
    if (classify(feature)?.kind !== "building") continue;
    try {
      if (pointInMultiPolygon(centroid(canonicalMultiPolygon(feature.area, { label: feature.source_key })), clip)) {
        units.push(catalogUnit(feature));
      }
    } catch (error) {
      skipped.push({ source_key: feature.source_key, reason: error.message });
    }
  }
  return { catalog: { place_id: place.id, units }, skipped };
}

// Adds generated units whose anchor is new; never changes or drops an
// existing unit. Reports existing anchors the OSM data no longer has. A new
// unit whose unit_id is already taken (an existing unit was re-anchored and
// its old anchor is still a building) is a collision a person must resolve.
export function mergeCatalog(existing, generated) {
  const known = new Set(existing.units.map((unit) => unit.anchor_osm_key));
  const present = new Set(generated.units.map((unit) => unit.anchor_osm_key));
  const added = generated.units.filter((unit) => !known.has(unit.anchor_osm_key));
  const taken = new Map(existing.units.map((unit) => [unit.unit_id, unit.anchor_osm_key]));
  const collisions = added.filter((unit) => taken.has(unit.unit_id));
  invariant(
    collisions.length === 0,
    `Catalog unit_id collision: ${collisions.map((unit) => `${unit.unit_id} (new building ${unit.anchor_osm_key}; existing unit anchored to ${taken.get(unit.unit_id)})`).join("; ")}. Give one of them a new unit_id.`,
  );
  const units = [...existing.units, ...added]
    .sort((a, b) => compareSourceKeys(a.anchor_osm_key, b.anchor_osm_key));
  return {
    catalog: { ...existing, units },
    added: added.map((unit) => unit.unit_id),
    missing: existing.units.filter((unit) => !present.has(unit.anchor_osm_key)).map((unit) => unit.unit_id),
  };
}
