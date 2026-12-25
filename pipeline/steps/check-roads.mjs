import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { multiPolygonContains } from "../lib/geometry.mjs";
import { round3, stableJson } from "../lib/util.mjs";
import { gradeGateByArea } from "../lib/grade-gate-areas.mjs";

// The road check includes both sides of every T0 rectangle. A lattice
// lookup alone would lose the east and north edges of a sparse selection.
// Bucket the same metre values we compare, including each upper bucket.
export function roadCoverage(quarters) {
  const rows = new Map();
  const bucket = metres => Math.floor(metres / 128);
  for (const { rect } of quarters) {
    const box = rect.map(v => v / 1000);
    const [left, bottom, right, top] = box.map(bucket);
    for (let j = bottom; j <= top; j++) {
      if (!rows.has(j)) rows.set(j, new Map());
      const row = rows.get(j);
      for (let i = left; i <= right; i++) {
        if (!row.has(i)) row.set(i, []);
        row.get(i).push(box);
      }
    }
  }
  return ([x, y]) => {
    const candidates = rows.get(bucket(y))?.get(bucket(x));
    if (!candidates) return false;
    for (const box of candidates) {
      if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) return true;
    }
    return false;
  };
}

/** Compare the shipped road mesh with the fitted field before releasing it. */
export function checkRoads({
  site: { out, clip },
  world: { quarters },
  terrain: { sea, graded },
  plans: { viewOf },
  decks: { carriedZones, underCarried },
  writer: { levelSeconds },
  done,
}) {
  // The gate on the graded roads as shipped (grade-gate-areas.mjs, at
  // level 0): the ground is the place less its water, on the full quarters.
  let gate = null;
  if (graded) {
    const gateStarted = performance.now();
    const inSelection = roadCoverage(quarters);
    // (Under a deck carried on along its road the road is not shipped: not
    // read there, the readings left out counted.)
    let notShipped = 0;
    // (Nor the lines and sections of a ground road with a hand profile where
    // it is graded, by its key: its deck is drawn there, no ribbon
    // (profiledRuns); every other road there is read.)
    let notShippedProfiled = 0;
    // The clip and the sea as tests with each polygon's box worked out once
    // (geometry.mjs multiPolygonContains, pointInMultiPolygon's answers).
    const [inClip, inSea] = [multiPolygonContains(clip), multiPolygonContains(sea)];
    const ground = (p, way) => {
      if (!(inSelection(p) && inClip(p) && !inSea(p))) return false;
      if (underCarried(p)) {
        notShipped += 1;
        return false;
      }
      if (graded.profiledKeys.has(way)) {
        notShippedProfiled += 1;
        return false;
      }
      return true;
    };
    const { fit, field, settings, tolerance, report, drivable, lines } = graded;
    const read = done.value("road-gate", () => ({ gate: gradeGateByArea({ fitMesh: fit.mesh(), shipped: { triangles: graded.shipped }, fieldAt: field.vertexElevation, g: field.gridM, limits: settings.limits, noiseM: settings.noiseM, ground, toleranceM: tolerance, drivable, ribbons: { lines, widths: Object.fromEntries(fit.ways.map((w) => [w.source_key, w.width_m])), unbuilt: fit.unbuilt } }), notShipped, notShippedProfiled }));
    ({ gate, notShipped, notShippedProfiled } = read);
    graded.shipped = null;
    if (carriedZones.length) {
      gate.under_carried_decks = { stretches: carriedZones.length, points_not_read: notShipped };
      console.log(`gate on the shipped roads: not read under ${carriedZones.length} stretch${carriedZones.length === 1 ? "" : "es"} of road a deck is carried on along (${notShipped} points; the road is not shipped there, the deck is)`);
    }
    if (graded.profiledKeys.size) {
      gate.under_profiled_decks = { ways: [...graded.profiledKeys].sort(), points_not_read: notShippedProfiled };
      console.log(`gate on the shipped roads: the lines and sections of ${[...graded.profiledKeys].sort().join(" ")} not read where graded at its hand profile (${notShippedProfiled} points; the road is not shipped there, its deck is; every other road there is read)`);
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
