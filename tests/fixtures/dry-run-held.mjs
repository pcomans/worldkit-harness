// A dry run held still for a test (tests/fetch.test.mjs, a killed dry run's
// scratch): fetchCommand on <place.json> with <cache>, answered by fakes,
// whose question for the EPT description is never answered. It prints
// "held" once it asks, its scratch folder made; the test then kills it.
// Usage: node dry-run-held.mjs <repository root> <place.json> <cache folder> <index.json>
import { readFileSync } from "node:fs";

import { fetchCommand } from "../../tools/lib/fetch-command.mjs";
import { fakeMeta } from "../fetch-fakes.mjs";

const [root, placePath, cacheDir, indexPath] = process.argv.slice(2);
const meta = fakeMeta({ index: JSON.parse(readFileSync(indexPath, "utf8")) });
const held = {
  ...meta,
  getJson: (url) => {
    if (!url.endsWith("/ept.json")) return meta.getJson(url);
    console.log("held");
    return new Promise(() => {});
  },
};
await fetchCommand([placePath, "--geofabrik", "mid-atlantic-test", "--cache", cacheDir, "--ept", "https://example.invalid/survey/ept.json", "--dry-run"], { root, network: () => held, log: () => {} });
