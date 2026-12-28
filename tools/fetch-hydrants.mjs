#!/usr/bin/env node
// [Get a place's data] Downloads a public hydrant inventory from its map service into one file, for derive-hydrants.mjs.
//   node tools/fetch-hydrants.mjs <reader> <file>
//
// reader: one of pipeline/lib/hydrant-inventory.mjs, which names the service,
// its layers and the columns read. The file holds what the service answered,
// every row of every layer in order, and nothing about when: the same
// service gives the same bytes. Keep it in ~/.worldkit-cache/inventories; a
// build never asks the service.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { HYDRANT_READERS } from "../pipeline/lib/hydrant-inventory.mjs";

const [name, file, ...rest] = process.argv.slice(2);
const reader = HYDRANT_READERS[name];
if (!reader || !file || rest.length) {
  console.error(`usage: node tools/fetch-hydrants.mjs <${Object.keys(HYDRANT_READERS).join("|")}> <file>`);
  process.exit(2);
}
const ask = async (url) => {
  const answer = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  const body = answer.ok ? await answer.json() : null;
  // The service says its errors in an answer that is otherwise fine.
  if (!body || body.error) throw new Error(`${url}: ${body ? JSON.stringify(body.error) : `HTTP ${answer.status}`}`);
  return body;
};
const layers = {};
for (const [layer, { key, fields }] of Object.entries(reader.layers)) {
  const at = `${reader.service}/${layer}/query`;
  const all = { where: "1=1", f: "json" };
  const { count } = await ask(`${at}?${new URLSearchParams({ ...all, returnCountOnly: true })}`);
  const rows = [];
  while (rows.length < count) {
    const { features } = await ask(`${at}?${new URLSearchParams({ ...all, outFields: [key, ...fields].join(), outSR: 4326, geometryPrecision: 8, orderByFields: key, resultOffset: rows.length, resultRecordCount: 1000 })}`);
    if (!features.length) throw new Error(`${at}: ${rows.length} of ${count} rows, then none`);
    rows.push(...features.map(({ attributes, geometry }) => ({ ...attributes, at: geometry ? [geometry.x, geometry.y] : null })));
  }
  if (rows.length !== count || new Set(rows.map((r) => r[key])).size !== count) throw new Error(`${at}: ${rows.length} rows for ${count}, or one twice`);
  layers[layer] = rows;
  console.log(`layer ${layer}: ${count} rows`);
}
mkdirSync(dirname(resolve(file)), { recursive: true });
writeFileSync(file, `${JSON.stringify({ service: reader.service, layers })}\n`);
