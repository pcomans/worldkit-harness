// [Build a place] Names the cells an edit's ground can change, before any solve.
//
//   node pipeline/terrain-scope.mjs <base place.json> <edited place.json> [<another edited place.json>…]
//
// Each edited place is a copy of the base with the edit made in its inputs
// (map, survey, pieces, outline). Prints one JSON object: for each edit the
// level-16 grid cells whose ground can change and the road sections fitted
// again; for each two edits the cells and sections both can change. Edits
// that share none can be solved and accepted in either order as they are;
// where they share some, the place with both edits is solved again there,
// and reuses every other section either solved (docs/PARALLEL_TERRAIN.md).
// Nothing is solved or written.

import { buildInputs } from "./lib/shared-cache.mjs";
import { groundScope } from "./lib/ground-scope.mjs";
import { scopeInputs } from "./steps/grade-ground.mjs";
import { mapLayers } from "./steps/map-layers.mjs";
import { readArgs, readSite } from "./steps/read-site.mjs";
import { readWorld } from "./steps/read-world.mjs";

async function read(file) {
  using inputs = buildInputs();
  const args = [file, "--grade"];
  const run = readArgs({ args, observer: {}, command: ["node", "pipeline/terrain-scope.mjs", ...process.argv.slice(2)] });
  const site = await readSite({ run, inputs });
  const world = readWorld({ site });
  return scopeInputs({ site, world, layers: mapLayers({ site, world }) });
}

const shared = (a, b) => a.filter((item) => b.includes(item));

/** The scopes of edited places against the base, and what each two share. */
export async function terrainScopes(base, edited) {
  const before = await read(base), edits = [];
  for (const place of edited) {
    const { cells, sections } = groundScope(before, await read(place));
    edits.push({ place, cells, sections: [...sections.keys()].sort() });
  }
  const both = edits.flatMap((a, i) => edits.slice(i + 1).map((b) => ({ places: [a.place, b.place], cells: shared(a.cells, b.cells), sections: shared(a.sections, b.sections) })));
  return { base, edits, shared: both.filter(({ cells }) => cells.length) };
}

if (import.meta.main) {
  const [base, ...edited] = process.argv.slice(2);
  if (!edited.length) {
    console.error("Usage: node pipeline/terrain-scope.mjs <base place.json> <edited place.json> [<another>…]");
    process.exit(2);
  }
  // The steps say what they read on standard output; the answer is alone there.
  const log = console.log;
  console.log = console.error;
  const result = await terrainScopes(base, edited);
  console.log = log;
  console.log(JSON.stringify(result, null, 1));
}
