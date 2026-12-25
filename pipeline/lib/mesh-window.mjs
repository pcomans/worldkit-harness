// Both near and far partitions use this boundary. The partition, shared
// sides, assembly, wall placement and checks still run on every build.
import { planPartition, planTiles } from "./slice.mjs";
import { bandInputs } from "./cut-band.mjs";
import { meshInputs } from "./mesh-inputs.mjs";
import { lstatSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readArchive } from "./solution-archive.mjs";
import { solveFile, stageCache } from "./solve-cache.mjs";

// Quarters whose borders one task traces.
const BORDER_BATCH = 16;

/**
 * The ground of every tile of a partition (slice.mjs buildQuarters' options,
 * with onQuarter and onGroup as buildQuarters calls them and the seconds the
 * tile took), the partition cut and the tiles meshed on the build's workers.
 */
export async function buildTerrain(place, { windows, workers, onQuarter, onGroup, ...options }) {
  const ground = planPartition(options);
  await workers.inOrder(ground.bands, (b) => ({ name: `the ground partition, band ${b + 1} of ${ground.bands}`, task: "cutBand", data: { job: ground.job(b), place: { id: place.id, origin: place.origin } } }), ground.take);
  const { quarters } = options;
  using tiling = workers.share("partition", ground.tiling);
  using surface = workers.share("surface", options.surface.shared);
  const batches = Math.ceil(quarters.length / BORDER_BATCH);
  const traced = [];
  await workers.inOrder(batches, (b) => {
    const [first, end] = [b * BORDER_BATCH, Math.min(quarters.length, (b + 1) * BORDER_BATCH)];
    return { name: `the borders of tiles ${quarters[first].name} to ${quarters[end - 1].name}`, task: "traceBorders", data: { tiling, jobs: Array.from({ length: end - first }, (_, k) => ground.borderJob(first + k)) } };
  }, (b, borders) => traced.push(...borders));
  const plan = planTiles(options, ground, traced);
  const { id, origin } = place;
  await workers.inOrder(plan.tiles.length, (t) => {
    return {
      name: `tile ${plan.tiles[t].name}`, task: "meshTile",
      data: { job: plan.job(t), tiling, surface, place: { id, origin }, signed: !!windows?.lookup },
    };
  }, (t, { built, events, seconds }) => {
    for (const event of events) windows?.observe?.(event);
    const { index, group } = plan.tiles[t];
    (group ? onGroup : onQuarter)(index, built, seconds);
  });
}

/** meshInputs' solve (far-mesh.mjs meshTile) through the machine's cache, for meshPlanned. */
export function cachedMesher(place, windows) {
  return (args, meta) => {
    const input = meshInputs(args, meta);
    const task = stageCache(place, "window", input.key);
    const name = input.key.name;
    const key = task.key;
    if (windows?.lookup) {
      const file = solveFile(place, "window", key);
      const local = () => lstatSync(file, {throwIfNoEntry:false}) || lstatSync(file+".conflict", {throwIfNoEntry:false});
      const bytes = !local() && windows.lookup(name,key);
      if (bytes && !local()) {
        // Keep signed imports separate. A future offline build must still
        // verify the signature, generation and expiry before decoding.
        using temp = mkdtempDisposableSync(join(dirname(file), ".reading-"));
        const path = join(temp.path, "window");
        writeFileSync(path,bytes,{flag:"wx",mode:0o600});
        const result = readArchive(path,key,"window");
        if (stageCache(place,"window",input.key).key!==key) throw Error("Window inputs changed during import");
        if (!local()) {
          windows.observe?.({name,key,source:"signed",bytes:bytes.length});
          return input.restore(result);
        }
      }
    }
    let source = "local";
    const result = task.read(() => {
      source = "computed";
      return input.solve();
    });
    windows?.observe?.({name,key,source,bytes:0});
    return input.restore(result);
  };
}

/** cutBand through the machine's cache: an interrupted build's bands are not cut again. */
export function savedBand(place, job) {
  const band = bandInputs(job);
  let failure = null;
  try {
    return band.restore(stageCache(place, "partition", band.key).read(() => {
      const solved = band.solve();
      if (solved.failed) throw failure = solved.failed;
      return solved;
    }));
  } catch (error) {
    if (failure) return { failed: failure }; // not saved; said with its tiles by planPartition's take
    throw error;
  }
}
