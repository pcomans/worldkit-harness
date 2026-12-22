import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { look, massing } from "./fixtures/look-outlines.mjs";
import { fitRecord } from "../pipeline/lib/look-facade.mjs";

test("isolated comparisons use the chosen roof and reject a different building", () => {
  const root = mkdtempSync(join(tmpdir(), "looks-preview-"));
  const outline = [
    [0, 0],
    [24, 0],
    [24, 10],
    [0, 10],
  ];
  const save = (name, data) => writeFileSync(join(root, name), JSON.stringify(data));
  save("scene.json", { massing: massing({ outline }), camera: { pos: [12, -40], heading: 0, tilt: 105, fov: 70 } });
  for (const shape of ["flat", "hipped"])
    save(shape + ".json", look({ fit: fitRecord(outline), overrides: { roof_shape: { pick: [shape] } } }));
  const run = () =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "../tools/looks-preview.mjs"), "scene.json", "out", "flat.json", "hipped.json"],
      { cwd: root, encoding: "utf8" },
    );
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const images = (name) => readFileSync(join(root, "out", name));
  assert.deepEqual(
    JSON.parse(images("report.json")).map((x) => x.roof.drawn),
    ["flat", "hipped"],
  );
  for (const angle of ["whole", "roof", "street"]) {
    const png = images("1-" + angle + ".png");
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.notDeepEqual(png, images("2-" + angle + ".png"));
  }
  assert.match(images("index.html").toString(), /2-roof.png/);
  save("scene.json", { massing: massing({ outline, mapId: "w123" }) });
  assert.match(run().stderr, /different building/);
});
