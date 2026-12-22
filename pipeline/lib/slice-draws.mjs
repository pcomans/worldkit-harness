// What the slice build (pipeline/build-slice.mjs) draws for one map
// feature, as one function: the build sorts its features with it, and the
// suspect finder (suspects.mjs, docs/SUSPECTS.md) asks it what a feature
// would be drawn as with and without one of its tags, so "the tags the
// build acts on" are read from this code, not from a list kept by hand.

/**
 * feature: readOsmFeatures' (osm.mjs); classified: classify(feature)'s
 * (classify.mjs); structures: findStructures' (structures.mjs). Returns
 * "road" (a ribbon on the ground), "area" (a draped area), "barrier" (a
 * line with a top), "building" (a box; the build keeps it only when its
 * footprint's centroid lies in the place) or null: nothing is drawn for it,
 * the ground under it drawn as ground. A way on a structure (a bridge, a
 * tunnel, a deck, an approach, a parapet) is null: the build leaves a gap
 * where it runs (docs/GRADING.md, Structures are not ground). Points draw
 * nothing in the slice, nor does a road or barrier whose line is one point
 * long (its nodes all coincide): the build and the finder each print those
 * by name.
 */
export function sliceDraws(feature, classified, structures) {
  if (!classified) return null;
  if (structures.ways.has(feature.source_key) || structures.walls.has(feature.source_key)) return null;
  if (classified.kind === "road" && feature.line?.length >= 2) return "road";
  if (classified.kind === "area") return "area";
  if (classified.kind === "barrier" && feature.line?.length >= 2) return "barrier";
  if (classified.kind === "building") return "building";
  return null;
}
