import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { round3, stableJson } from "../lib/util.mjs";
import { gradeGateByArea } from "../lib/grade-gate-areas.mjs";

/** Compare the shipped road mesh with the fitted field before releasing it. */
export async function checkRoads({
  workers,
  site: { out, clip },
  world: { quarters },
  terrain: { sea, graded },
  plans: { viewOf },
  decks: { carriedZones },
  writer: { levelSeconds },
  done,
}) {
  // The gate on the graded roads as shipped (grade-gate-areas.mjs, at
  // level 0): the ground is the place less its water, on the full quarters.
  let gate = null;
  if (graded) {
    const gateStarted = performance.now();
    const { fit, field, settings, tolerance, report, drivable, lines } = graded;
    const { left, ...found } = await done.value("road-gate", () => gradeGateByArea({
      workers, fitMesh: fit.mesh(), shipped: { triangles: graded.shipped }, field: field.shared, g: field.gridM,
      limits: settings.limits, noiseM: settings.noiseM, toleranceM: tolerance, drivable,
      ground: { quarters, clip, sea, carried: carriedZones, profiled: graded.profiledKeys },
      ribbons: { lines, widths: Object.fromEntries(fit.ways.map((w) => [w.source_key, w.width_m])), unbuilt: fit.unbuilt },
    }));
    gate = found;
    graded.shipped = null;
    if (carriedZones.length) {
      gate.under_carried_decks = { stretches: carriedZones.length, points_not_read: left.carried };
      console.log(`gate on the shipped roads: not read under ${carriedZones.length} stretch${carriedZones.length === 1 ? "" : "es"} of road a deck is carried on along (${left.carried} points; the road is not shipped there, the deck is)`);
    }
    if (graded.profiledKeys.size) {
      gate.under_profiled_decks = { ways: [...graded.profiledKeys].sort(), points_not_read: left.profiled };
      console.log(`gate on the shipped roads: the lines and sections of ${[...graded.profiledKeys].sort().join(" ")} not read where graded at its hand profile (${left.profiled} points; the road is not shipped there, its deck is; every other road there is read)`);
    }
    // A pinned view of each worst way's worst reading, and of each way over
    // the move limit where its centre line moves most (viewOf).
    for (const entry of gate.worst_ways) entry.view = viewOf(lines[entry.source_key], entry.at, field);
    for (const entry of graded.overLimit) entry.view = viewOf(lines[entry.source_key], entry.at, field);
    levelSeconds.gate = round3((performance.now() - gateStarted) / 1000);
    writeFileSync(join(out, "fit.json"), stableJson({ ...report, gate }));
    for (const w of graded.overLimit) console.log(`over the move limit (${report.move_limit.limit_m} m): ${w.source_key} moves its centre line ${round3(w.largest_move_m)} m at world ${w.view.at.join(", ")} (${w.stretches.map(([a, b]) => `${round3(a)}–${round3(b)} m along it`).join(", ")}): --at ${w.view.player}`);
    const { grade_change_along: g, crossfall: c } = gate.field_excess;
    console.log(`gate on the shipped roads (level 0) in ${levelSeconds.gate} s: ${gate.faults.length} faults of the mesh; the shipped ground fails ${JSON.stringify(gate.shipped_failures)}; the field's own excess over the limits: grade change ${g.count} lines (worst ${g.worst ? `${round3(g.worst.value)} on ${g.worst.source_key}` : "none"}), crossfall ${c.count} sections (worst ${c.worst ? `${round3(c.worst.value)} on ${c.worst.source_key}` : "none"}${c.count ? `; ways ${Object.keys(c.ways).join(" ")}` : ""})`);
    console.log(`drivable (grade change ${drivable.grade_change}, crossfall ${drivable.crossfall}) on the shipped roads: ${gate.undrivable.length} readings over${gate.undrivable.length ? ` on ${[...new Set(gate.undrivable.map((f) => f.source_key))].join(" ")}` : ""}; the worst ways:`);
    if (gate.outline_unread.length) console.log(`the outline not read where the fit leaves a stretch unbuilt: ${gate.outline_unread.length} stretches, ${round3(gate.outline_unread.reduce((sum, u) => sum + u.length_m, 0))} m (${gate.outline_unread.map((u) => `${u.source_key} ${round3(u.from_m)}–${round3(u.to_m)} m`).join(", ")})`);
    for (const w of gate.worst_ways) console.log(`  ${w.source_key} ${w.measure} ${round3(w.value)} (bound ${w.bound}) at world ${w.view.at.join(", ")}: --at ${w.view.player}`);
    for (const f of gate.faults.slice(0, 20)) console.log(`  mesh fault: ${f.source_key} ${f.measure}${f.value == null ? "" : ` ${round3(f.value)} over ${round3(f.bound)}`} at world ${round3(f.at[0])}, ${round3(-f.at[1])}`);
  }

  return { gate };
}
