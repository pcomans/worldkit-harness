# catalog.json

Each place keeps a catalog of its buildings, one unit per building, for
tracking references and review. `tools/fetch_place.mjs` writes a skeleton
from the place's OSM data; people and agents fill it in afterwards.

```json
{
  "place_id": "synthetic",
  "units": [
    {
      "unit_id": "b-w101",
      "anchor_osm_key": "w101",
      "name": null,
      "address": "12 Synthetic Street",
      "references": {},
      "zoom_level": 1,
      "acceptance_records": []
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `unit_id` | Stable id of the unit, `b-` plus the anchor key at creation. It does not change if the anchor is later corrected. |
| `anchor_osm_key` | The OSM building (`w<id>` or `r<id>`) the unit is built from. |
| `name` | OSM `name`, or null. |
| `address` | OSM `addr:housenumber` and `addr:street`, or null. |
| `references` | Dated, publicly available photographic reference per side: an object keyed by a side label (for example `"north"` or `"steiner-street"`), each a list of `{ "source", "location", "date", "notes" }`. Empty in a skeleton: a side without a dated photo gets detail by rule only, marked guessed (AGENTS.md, Guardrails). |
| `zoom_level` | The level of detail reached, 1 (massing) to 5. A skeleton unit is at 1. |
| `acceptance_records` | Reviews that accepted the unit at a level, each `{ "review_id", "review_kind", "status" }`. |

**Which buildings:** every OSM `building=*` whose footprint centroid lies
inside the clip polygon, the same rule the pipeline uses. A building the
pipeline cannot build (listed in the build report's `skipped`) is still a unit.

A building whose footprint cannot be read is left out and reported, like the
pipeline's `skipped`; it does not stop the catalog.

**Regenerating** after a new OSM extract adds units for new buildings and
never changes or drops an existing unit; units whose anchor is gone are
reported so a person can decide what happened to them. If a new building's
`unit_id` is already taken (an existing unit was re-anchored while its old
anchor is still a building), regenerating stops with both units named: a
person gives one of them a new `unit_id`.
