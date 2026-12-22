import { barrierOpenings } from "../lib/lines-and-points.mjs";
import { barrierStretches, trimBarrier } from "../lib/severe-barriers.mjs";
import { barrierTops } from "../lib/barrier-tops.mjs";

/** Cut mapped openings and assign the wall geometry shared by the tile levels. */
export function planBarriers({
  site: { clip },
  layers: { openings, crossers, barriers, replaced },
  plans: { groundHeight, facesReplaced },
}) {
  const omittedBarriers = [], flaggedBarriers = [];
  const barrierLines = barriers.map(({ feature, classified }) => {
    // Openings (gates, where a road or path crosses) are cut out of the line.
    const gaps = barrierOpenings(feature.line, openings, crossers);
    // A barrier a piece replaces (docs/PIECES.md, What it replaces): its
    // stretch in the piece's footprint is cut out, the piece drawing its own.
    // A tube's portal face cuts the map's walls its footprint holds the same way (facesReplaced, below).
    const cut = [...(replaced.barriers.get(feature.source_key) ?? []), ...(facesReplaced.barriers.get(feature.source_key) ?? [])];
    const lines = barrierStretches(feature.line, gaps, cut);
    // Even tops (barrier-tops.mjs) on the ground every level reads; a
    // barrier with no ground under part of it is refused, by name.
    const runs = lines.flatMap((line) => {
      const tops = barrierTops(line, groundHeight, classified.height_m, feature.source_key, clip);
      const { runs, omitted, flagged } = trimBarrier(tops, classified.barrier_class, groundHeight);
      const review = { source_key: feature.source_key, barrier_class: classified.barrier_class, review: "environment_artist" };
      for (const span of omitted) omittedBarriers.push({ ...review, ...span });
      for (const span of flagged) flaggedBarriers.push({ ...review, ...span });
      return runs;
    });
    return { ...classified, source_key: feature.source_key, lines, runs };
  });

  return { omittedBarriers, flaggedBarriers, barrierLines };
}
