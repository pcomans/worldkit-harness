import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareSourceKeys, round3, stableJson } from "../lib/util.mjs";
import { groundCheckFailures } from "../lib/ground-check.mjs";

/** Check the ground at every level and write statistics for the emitted bytes. */
export function writeStats({
  site: { out, started, gridCells, codes },
  world: { fullCodes },
  terrain: { sourcesRead },
  writer: { statsRows, checks, worst, meshSeconds, levelSeconds, keptOffSides },
  treeOutput: { meshed, driveLegs, worldWritten },
}) {
  // The whole-ground check: every level of the full cells one surface.
  const checked = checks.map((check, level) => {
    const { all_steps: steps, ...result } = check.result();
    return { level, ...result, failures: groundCheckFailures(result), steps: steps.length, steps_listed: steps };
  });
  writeFileSync(join(out, "ground-check.json"), stableJson(checked));
  rmSync(join(out, "ruled-breaks.json"), { force: true });
  const finished = performance.now();
  const total = (level, field, tag = `l${level}`) => statsRows.filter((r) => r.level === level && r.tag === tag).reduce((sum, r) => sum + (r[field] ?? 0), 0);
  writeFileSync(join(out, "stats.json"), stableJson({
    cells: { full: fullCodes.length, context: codes.length - fullCodes.length },
    tiles: statsRows.sort((a, b) => compareSourceKeys(a.name, b.name) || a.level - b.level),
    per_level: [0, 1, 2, 3, 4].flatMap((level) => [`l${level}`].map((tag) => ({
      level, tag, tiles: statsRows.filter((r) => r.level === level && r.tag === tag).length,
      triangles: total(level, "triangles", tag), vertices: total(level, "vertices", tag), bytes: total(level, "bytes", tag), brotli_bytes: total(level, "brotli_bytes", tag), buildings: total(level, "buildings", tag),
      border_vertices: total(level, "border_vertices", tag), border_vertices_simplified: total(level, "border_vertices_simplified", tag), worst_vertical_error_tolerances: round3(worst[level]),
      ...(tag === `l${level}` ? { ground_check_failures: checked[level].failures } : {}),
    }))),
    drive_legs: driveLegs.length,
    world_tree: { tiles: worldWritten.tiles, subtrees: worldWritten.subtrees, points_kept_off_sides: keptOffSides },
    seconds: { sources: round3((sourcesRead - started) / 1000), ...levelSeconds, slowest_tile: meshSeconds.reduce((max, t) => Math.max(max, t), -Infinity), index: round3((finished - meshed) / 1000) },
    peak_resident_mb: Math.round(process.resourceUsage().maxRSS / 1024),
  }));
  console.log(`Wrote ${statsRows.length} tiles for ${gridCells.length} grid cells (${codes.length} land cells) to ${out} in ${round3((finished - started) / 1000)} s; ${driveLegs.length} drive legs`);
  for (const { level, triangles, open_edges: open, t_junctions: t, same_way_edges: sameWay, folded_edges: folded, flipped_triangles: flipped, area_difference_m2: area, steps, built_steps: built, failures } of checked) {
    console.log(`ground check, level ${level}: ${triangles} triangles, ${open} open edges, ${t} T-junctions, ${sameWay} edges run the same way by both their triangles, ${folded} folded, ${flipped} turned over, area off by ${area} m², ${steps} steps (${built} built)${failures.length ? `; FAILS: ${failures.join(", ")}` : ""}`);
  }

  return { checked };
}
