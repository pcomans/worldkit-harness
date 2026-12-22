import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { runCorpus } from "./corpus-check.mjs";

// The curated boolean corpus (docs/CORPUS.md): every recorded input that a
// polygon library in the bake-off got wrong, threw or hung on, the earlier
// failing cells, and a fixed sample of the rest, run through the production
// code and judged without a polygon library. npm run corpus runs the full
// corpus the same way.
test("the curated corpus of boolean calls and ground cells comes out right", async () => {
  const dir = join(import.meta.dirname, "corpus");
  const files = readdirSync(dir).filter((name) => name.endsWith(".json.gz")).map((name) => join(dir, name));
  const { skipped, failures } = await runCorpus(files);
  assert.deepEqual(failures, []);
  assert.equal(skipped, 0);
});
