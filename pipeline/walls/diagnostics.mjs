// The initial trim describes boxes that no longer exist. Keep its evidence
// in walls.json. Only spans still missing after placement belong in todo.
import { multiPolygonContains } from "../lib/geometry.mjs";
import { round3 } from "../lib/util.mjs";

export function finalBarriers(walls, coverage) {
  const replaced = row => Object.hasOwn(coverage, row.source_key);
  const initial = {
    omitted_barriers: walls.omittedBarriers.filter(replaced),
    flagged_barriers: walls.flaggedBarriers.filter(replaced),
  };
  const omittedBarriers = walls.omittedBarriers.filter(row => !replaced(row));
  for (const [source_key, row] of Object.entries(coverage)) {
    for (const span of row.unplaced) {
      omittedBarriers.push({
        source_key, barrier_class: row.kind, review: "environment_artist", ...span,
      });
    }
  }
  const flaggedBarriers = walls.flaggedBarriers.filter(row => !replaced(row));
  return { omittedBarriers, flaggedBarriers, initial, coverage };
}

export function fittedDescription(coverage, keys, pieces, omitted) {
  if (!coverage) return null;
  const ways = keys.filter(k => Object.hasOwn(coverage, k));
  if (!ways.length) return null;
  const sum = f => round3(ways.reduce((n, k) => n + (f(coverage[k]) ?? 0), 0));
  const placed = sum(r => r.inPlace);
  const result = [`${placed} m of fitted wall on ${ways.join(", ")} (walls.json)`];
  for (const [length, reason] of [
    [sum(r => r.roadContact.withheld), "withheld without deck support"],
    [sum(r => r.roadContact.existing), "already supplied by existing geometry"],
    [sum(r => r.roadContact.omitted), "left clear at a crossing"],
    [sum(r => r.openings_m), "of openings and authored cuts"],
    [sum(r => r.owned_outside_m), "of the fitted perimeter extends beyond the selected cells"],
    [sum(r => r.outside_m - (r.owned_outside_m ?? 0)), "outside this build"],
  ]) if (length) result.push(`${length} m ${reason}`);
  const others = keys.filter(k => !Object.hasOwn(coverage, k));
  if (others.length) result.push("ordinary barriers on " + others.join(", "));
  if (pieces.length) result.push("replacements by " + pieces.join(", "));
  if (omitted.length) result.push(`remaining omissions on ${omitted.join(", ")} (omitted_barriers)`);
  return result.join(", ");
}

// A piece's height and join checks refer to the graded field. Measure
// the later wall edits separately, without influencing the fit or reading
// a reference surface. Keep new samples distinct from moved vertices.
export function groundOverlap(pieces) {
  const footprints = pieces.map(({ ground: { id, footprint } }) => ({
    id, inside: multiPolygonContains(footprint), levels: new Map(),
  }));
  const rows = [];
  return {
    rows,
    measure(level, tile, originals, edits) {
      for (const { id, inside, levels } of footprints) {
        for (const [i, { positions }] of edits.entries()) {
          const old = originals[i];
          for (let j = 0; j < positions.length; j += 3) {
            const inserted = j >= old.length;
            const delta = inserted ? 0 : Math.abs(positions[j + 1] - old[j + 1]);
            if (!inserted && delta <= 0.00005) continue;
            const plan = [positions[j], -positions[j + 2]];
            if (!inside(plan)) continue;
            if (!levels.has(level)) {
              const row = { id, level, changed: 0, inserted: 0, peak_m: 0, at: null };
              levels.set(level, row);
              rows.push(row);
            }
            const row = levels.get(level);
            if (inserted) row.inserted++;
            else row.changed++;
            if (delta > row.peak_m) {
              row.peak_m = delta;
              row.at = { tile, plan, from_m: old[j + 1], to_m: positions[j + 1] };
            }
          }
        }
      }
    },
  };
}
