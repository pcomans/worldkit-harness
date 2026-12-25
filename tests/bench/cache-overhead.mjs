// Synthetic finish rehearsal only. Keep the ordered key stream and every
// before/after check of the inputs in solve-cache.mjs.
import { digest } from "../../pipeline/lib/file-inventory.mjs";

export function profileCache(source) {
  if (digest(source)!=="7f4d444dd3ed2f85788fe73ea7f95dd741088f90fcb8d0c58ae161174931f4de")
    throw Error("Review solve-cache.mjs before profiling its checks");
  const imports = 'import {measure} from '+JSON.stringify(new URL("./incremental-profile.mjs",import.meta.url).href)+';\n';
  // The rehearsal's own stages, bound like the steps they save.
  return imports+source
    .replace('partition: "partition" };','partition: "partition", terrain: "grading", stage: "grading", glb: "grading" };')
    .replace("() => fingerprint([version, place.id, place.origin.lon, place.origin.lat, inputs])",
      '() => measure("key."+stage,()=>fingerprint([version,place.id,place.origin.lon,place.origin.lat,inputs]))')
    .replace("const local = load(file);",'const local = measure("load."+stage,()=>load(file));')
    .replace("data ? decode(data) : solve()", 'data ? measure("decode."+stage,()=>decode(data)) : solve()');
}

export function windowOverhead(total) {
  return (total.meshWindow ?? 0) - (total.meshTile ?? 0) - (total.shadowMiss ?? 0);
}

// Pair each verified hit with the original mesher on that exact window.
// A miss includes a second mesh and installation, so it cannot price a hit.
export function shadowCost(rows, misses) {
  const excluded = new Set(misses);
  if (excluded.size !== misses.length || misses.some(id => !Object.hasOwn(rows,id)))
    throw Error("Invalid shadow miss list");
  const hits = Object.entries(rows).filter(([id]) => !excluded.has(id)).map(([,row]) => row);
  function summary(group) {
    if (!group.length) throw Error("No measured shadow hits");
    const ratios = [];
    let savedMs = 0;
    for (const {descriptor,lookup,fresh} of group) {
      if (![descriptor,lookup,fresh].every(Number.isFinite) || descriptor < 0 || lookup < 0 || fresh <= 0)
        throw Error("Invalid shadow timing");
      ratios.push((descriptor + lookup) / fresh);
      savedMs += fresh - descriptor - lookup;
    }
    ratios.sort((a,b) => a-b);
    const half = ratios.length/2;
    const medianRatio = (ratios[Math.floor(half)] + ratios[Math.ceil(half)-1])/2;
    return {hits:ratios.length, medianRatio, slower:ratios.filter(n => n > 1).length, savedMs};
  }
  const groups = Object.groupBy(hits, row => row.level);
  const levels = Object.fromEntries(Object.entries(groups).map(([level,group]) => [level,summary(group)]));
  return {...summary(hits), levels};
}
