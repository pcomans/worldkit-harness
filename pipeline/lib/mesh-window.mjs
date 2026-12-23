// Both near and far partitions use this boundary. The partition, shared
// sides, assembly, wall placement and checks still run on every build.
import { buildQuarters } from "./slice.mjs";
import { meshTile } from "./far-mesh.mjs";
import { partitionInputs } from "./mesh-inputs.mjs";
import { lstatSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readArchive } from "./solution-archive.mjs";
import { solveFile, stageCache } from "./solve-cache.mjs";
import { meshing } from "./solver-sources.mjs";

export function buildTerrain(place, { windows, ...options }) {
  // The mesher and its npm packages are eagerly imported. Check the
  // installation around the partition, and source bytes on each lookup.
  meshing.check();
  const meshInputs = partitionInputs();
  const result = buildQuarters(options, (args, meta) => {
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
      return meshTile(input.options);
    });
    windows?.observe?.({name,key,source,bytes:0});
    return input.restore(result);
  });
  meshing.check();
  return result;
}
