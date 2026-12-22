import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PALETTE } from "../pipeline/lib/look-file.mjs";
import { FLAT_SWATCH_MATERIALS, SWATCH_DIR, SWATCH_MAPS } from "../pipeline/lib/swatch-library.mjs";

test("the explorer includes every game swatch and links all its available maps", () => {
  const tool = fileURLToPath(new URL("../tools/roof-explorer.mjs", import.meta.url));
  const html = execFileSync(process.execPath, [tool], { encoding: "utf8" });
  for (const { id, material } of PALETTE.swatches) {
    assert.ok(html.includes(JSON.stringify(id)), id);
    for (const map of SWATCH_MAPS) {
      const url = new URL(id + "/" + map + ".png", SWATCH_DIR);
      assert.equal(html.includes(url.href), !FLAT_SWATCH_MATERIALS.includes(material), id + "/" + map);
    }
  }
});
