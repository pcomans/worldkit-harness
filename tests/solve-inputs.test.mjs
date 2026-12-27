import { buildInputs } from "../pipeline/lib/shared-cache.mjs";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readArgs, readSite } from "../pipeline/steps/read-site.mjs";
import { readWorld } from "../pipeline/steps/read-world.mjs";
import { mapLayers } from "../pipeline/steps/map-layers.mjs";
import { gradeGround } from "../pipeline/steps/grade-ground.mjs";
import { hill, writeTerrain } from "./fixtures/synthetic/terrain.mjs";
import { START_CELL, SLICE_EXTENT, writeSliceSynthetic } from "./fixtures/slice-synthetic.mjs";
import { temporaryDir } from "./helpers.mjs";

test("the build keys each solve by what it reads, including unreceipted terrain", async t => {
  const dir = temporaryDir();
  t.mock.property(process, "env", { ...process.env, WK_CACHE_REMOTE: "", WK_CACHE_ROOT: join(dir, "scratch") });
  const file = writeSliceSynthetic(join(dir, "place"), { osm: text => text });
  const { osm, terrain } = JSON.parse(readFileSync(file));
  const original = readFileSync(osm, "utf8");
  const events = [];
  t.mock.method(console, "log", line => {
    const match = /^(Saved|Reused) (roads|field) solution /.exec(line);
    if (match) events.push(match[1] + " " + match[2]);
  });
  async function build(expected, change = () => {}, grade = "--grade") {
    const args = [file, join(dir, "out"), grade, "--start=" + START_CELL];
    using inputs = buildInputs();
    const site = await readSite({ run: readArgs({ args, observer: {}, command: args }), inputs });
    const world = readWorld({ site });
    const layers = mapLayers({ site, world });
    change(layers);
    const { graded } = gradeGround({ site, world, layers });
    assert.deepEqual(events.splice(0), expected);
    return graded;
  }
  const fresh = ["Saved roads", "Saved field"], reused = ["Reused roads", "Reused field"];
  const first = await build(fresh);
  // A barrier height or a different tolerance for checking the shipped
  // road changes the build, but neither enters the road or field solver.
  writeFileSync(osm, original.replace('k="height" v="2.5"', 'k="height" v="1.5"'));
  const second = await build(reused, undefined, "--grade=0.025");
  assert.equal(second.tolerance, 0.025);
  assert.deepEqual(second.fit.mesh(), first.fit.mesh());
  // The ground under a changed building can move independently of the road.
  await build(["Reused roads", "Saved field"], layers => { layers.allBuildings = []; });
  const wider = original.replace('<nd ref="9002"/>', '<nd ref="9002"/><tag k="width" v="7"/>');
  writeFileSync(osm, wider);
  const changed = await build(fresh);
  assert.equal(changed.fit.ways.find(w => w.source_key === "w209").width_m, 7);
  writeTerrain(terrain, (x, y) => hill(x, y) + 1, { extent: SLICE_EXTENT });
  const elevated = await build(fresh);
  assert.ok(Math.abs(elevated.fit.mesh().z[0] - changed.fit.mesh().z[0] - 1) < 0.001);
  await build(reused);
});
