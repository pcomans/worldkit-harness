// A dry run's source of network answers for tests (dryRunIo's `meta`, the
// one seam a test answers through): the Geofabrik index, the 3DEP catalog
// query (the fixture's unless given), other JSON or text by URL, HEAD sizes by URL (or a function of
// the URL) and where a URL leads. A question it has no answer for gets
// null: a dry run that could not ask. `read`: the bytes its answers count as.

import { readFileSync } from "node:fs";

import { GEOFABRIK_INDEX, TERRAIN_CATALOG } from "../tools/lib/fetch-plan.mjs";

// The hand-made catalog response (fixtures/3dep-catalog-query.json): the
// 3DEP catalog's answer unless a test gives another (null: none read).
export const CATALOG = JSON.parse(readFileSync(new URL("./fixtures/3dep-catalog-query.json", import.meta.url), "utf8"));

export function fakeMeta({ index = null, catalog = CATALOG, answers = {}, heads = {}, resolves = {}, read = 0 } = {}) {
  return {
    getJson: async (url) => (url === GEOFABRIK_INDEX ? index : url.startsWith(`${TERRAIN_CATALOG}?`) ? catalog : answers[url] ?? null),
    getText: async (url) => answers[url] ?? null,
    resolve: async (url) => resolves[url] ?? null,
    head: async (url) => (typeof heads === "function" ? heads(url) : heads[url] ?? null),
    downloaded: () => read,
  };
}
