// The ground's heights in another thread (tile-worker.mjs): a surface's
// `shared` is plain data over shared memory, so the survey and the graded
// field are held once however many threads read them. Both threads read
// through the same functions.
import { openField } from "./ground-field.mjs";
import { createProjection } from "./projection.mjs";
import { openTerrain } from "./terrain-raster.mjs";
import { createTerrainSurface } from "./terrain-surface.mjs";

export function openSurface(shared) {
  if (shared?.kind === "survey") return createTerrainSurface({ raster: openTerrain(shared.terrain), projection: createProjection(shared.origin), gridM: shared.gridM });
  if (shared?.kind === "field" || shared?.kind === "coarse") return openField(shared, openSurface(shared.survey));
  throw new Error(`no ground to share between threads: ${shared?.kind ?? "a surface made without `shared`"}`);
}
