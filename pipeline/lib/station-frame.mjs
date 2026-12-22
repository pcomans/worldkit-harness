// A station is a distance on a particular projection of an ordered way.
// Preserve its segment and fraction when the two axes change scale.
import { createProjection } from "./projection.mjs";

function lengths(line) {
  const result = [0];
  for (let i = 1; i < line.length; i++) {
    result.push(result.at(-1) + Math.hypot(line[i][0] - line[i-1][0], line[i][1] - line[i-1][1]));
  }
  return result;
}

export function stationFrame(source, target, line) {
  if (!source || (source.lon === target.lon && source.lat === target.lat)) {
    return { original: line, distance: s => s };
  }
  const from = createProjection(source);
  const to = createProjection(target);
  const original = line.map(p => from.toPlan(to.toLonLat(p)));
  const a = lengths(original), b = lengths(line);
  function distance(s) {
    // Preserve out-of-range distances for the range checks in the readers.
    if (s <= 0) return s;
    if (s >= a.at(-1)) return b.at(-1) + (s - a.at(-1));
    const end = a.findIndex(value => value >= s);
    const fraction = (s - a[end-1]) / (a[end] - a[end-1]);
    return b[end-1] + fraction * (b[end] - b[end-1]);
  }
  return { original, distance };
}
