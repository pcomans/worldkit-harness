import { createHash } from "node:crypto";
// A looks batch end to end on a made-up place (PHP-369): the real command's steps (capture, aerial, bundle maker, fan-out,
// check, write) with a fake Browserbase wrapper and a fake fx writer. No real place, no network, no model call.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { BatchRefusal, runBatch } from "../tools/lib/looks-batch.mjs";
import { readLookPrompt } from "../tools/lib/looks-prompt.mjs";
import { realSteps, HARNESS } from "../tools/lib/looks-steps.mjs";
import { FAKE_BB, FAKE_FX } from "./looks-fakes.mjs";

const ORIGIN = { lon: 0.5, lat: 0.5 }; // made up
const RING = [[0.5, 0.5], [0.5003, 0.5], [0.5003, 0.5002], [0.5, 0.5002], [0.5, 0.5]];
const NEIGHBOUR = [[0.5005, 0.5], [0.5008, 0.5], [0.5008, 0.5002], [0.5005, 0.5002], [0.5005, 0.5]];
const feature = (id, ring, extra = {}) => ({ type: "Feature", properties: { "@type": "way", "@id": id, building: "yes", height: "12", ...extra }, geometry: { type: "Polygon", coordinates: [ring] } });
const seq = (fs) => `${fs.map((f) => JSON.stringify(f)).join("\n")}\n`;

function madeUpBatch(n, { thin = [], piers = [] } = {}) { // thin: building numbers whose one view sees its face edge-on, from 130 m along the street
  const dir = mkdtempSync(join(tmpdir(), "worldkit-looks-dry-"));
  const batch = join(dir, "batch");
  for (const d of ["plan/osm", "inputs/place/world", "inputs/osm"]) mkdirSync(join(batch, d), { recursive: true });
  const proj = createProjection(ORIGIN);
  const [p0, p1] = [proj.toPlan(RING[0]), proj.toPlan(RING[1])];
  const e0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const buildings = [], plan = [];
  for (let i = 0; i < n; i += 1) {
    const dx = i * 0.002, mv = (r) => r.map(([x, y]) => [x + dx, y]);
    buildings.push(feature(1000 + i, mv(RING)));
    const id = `t${i + 1}`;
    plan.push({ id, key: `w${1000 + i}`, edges: 4, members: [], faces: [{ edges: ["e0"], length_m: +e0.toFixed(1), facing: "south", street: true, streets: [{ key: "w9", highway: "residential", name: "Made Up Street" }] }],
      views: [{ id: `${id}-s1`, face_edges: ["e0"], facing: ["south"], faces_length_m: +e0.toFixed(1), streets: ["w9 residential Made Up Street"], cam: thin.includes(i + 1) ? [0.49995, 0.5035 + dx] : [0.4999, 0.5001 + dx], target: [0.5, 0.50015 + dx], dist_m: 12, heading: 0, pitch: 10, fov: 75, frames: "width 80%", street_group: "Made Up Street" }] });
  }
  const world = [...buildings, feature(2000, NEIGHBOUR)];
  writeFileSync(join(batch, "plan/osm/bld.geojsonseq"), seq(world));
  writeFileSync(join(batch, "plan/osm/hw.geojsonseq"), seq([{ type: "Feature", properties: { "@type": "way", "@id": 9, highway: "residential", name: "Made Up Street" }, geometry: { type: "LineString", coordinates: [[0.4998, 0.4999], [0.5012, 0.4999]] } }]));
  writeFileSync(join(batch, "inputs/osm/world.geojsonseq"), seq([...world, ...piers]));
  writeFileSync(join(batch, "inputs/joined-place.json"), JSON.stringify({ origin: ORIGIN }));
  writeFileSync(join(batch, "inputs/place/place.json"), JSON.stringify({ origin: ORIGIN }));
  writeFileSync(join(batch, "inputs/snapshot.txt"), "2026-01-01\n");
  writeFileSync(join(batch, "plan/batch.json"), JSON.stringify(plan));
  const bb = join(dir, "fake-bb.mjs"), fx = join(dir, "fake-fx.mjs");
  writeFileSync(bb, FAKE_BB); writeFileSync(fx, FAKE_FX); chmodSync(bb, 0o755); chmodSync(fx, 0o755);
  process.env.FAKE_BB_MODE = "ok"; process.env.FAKE_BB_LOG = join(dir, "opens.log"); writeFileSync(process.env.FAKE_BB_LOG, "");
  process.env.FAKE_FX_MODE = "skeleton"; process.env.FAKE_FX_LOG = join(dir, "fx.log"); writeFileSync(process.env.FAKE_FX_LOG, "");
  return { batch, bb, fx };
}
const PRICES = { input: 2, output: 10, cache_read: 0.2, source: "made-up list price" };
const NONE = new Map();
const steps = (m) => realSteps({ batch: m.batch, bb: m.bb, fx: m.fx, model: "vendor/kimi-test", tag: "k", settleStreetMs: 0, settleAerialMs: 0, challengeMs: 0, sessions: 1 });

test("a made-up batch goes from plan to one look per building, with every step real and Google and the model faked", async () => {
  const m = madeUpBatch(2);
  const report = await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.equal(report.buildings, 2);
  assert.equal(report.written, 2, JSON.stringify(report));
  for (const id of ["t1", "t2"]) {
    const look = JSON.parse(readFileSync(join(m.batch, "bundles", id, "look.json"), "utf8"));
    assert.equal(look.key.map_id, `w${1000 + Number(id.slice(1)) - 1}`);
    assert.equal(look.key.snapshot, "2026-01-01");
    const dir = join(m.batch, "bundles", id);
    assert.ok(!existsSync(join(dir, "PROMPT.md")));
    assert.ok(!("PROMPT.md" in JSON.parse(readFileSync(join(dir, "manifest.json"))).files));
    const record = JSON.parse(readFileSync(join(dir, "run-fx-k/record.json")));
    assert.equal(record.prompt_md_sha256, createHash("sha256").update(readLookPrompt(HARNESS) + "\n").digest("hex"));
    assert.ok(existsSync(join(m.batch, "captures", id, "aerial.jpg")));
  }
  assert.deepEqual(report.shows_building, { yes: 2 });
  assert.equal(JSON.parse(readFileSync(join(m.batch, "report.json"), "utf8")).tokens.input, 200);
});

test("a resumed bundle ignores an old prompt copy and refuses changed writer images before dispatch", async () => {
  const m = madeUpBatch(1);
  const real = steps(m);
  await real.capture();
  await real.aerial(["t1"]);
  await real.bundles(["t1"]);
  const dir = join(m.batch, "bundles/t1");
  for (const name of ["photos/t1-s1.jpg", "aerial.jpg", "plan.png"]) {
    const file = join(dir, name), original = readFileSync(file);
    unlinkSync(file);
    await assert.rejects(real.bundles(["t1"]), (e) => e instanceof BatchRefusal && e.message.includes(name));
    writeFileSync(file, "changed");
    await assert.rejects(real.bundles(["t1"]), (e) => e instanceof BatchRefusal && e.message.includes(name));
    writeFileSync(file, original);
  }
  await real.bundles(["t1"]);
  writeFileSync(join(dir, "PROMPT.md"), "An earlier visibility rule");
  await real.bundles(["t1"]);
  const manifest = join(dir, "manifest.json");
  const saved = JSON.parse(readFileSync(manifest));
  for (const [change, reason] of [[{ key: "w9999" }, /does not match the plan/], [{ photos: [] }, /no street photos/], [{ catalogue_version: "1.5" }, /catalogue_version/]]) {
    writeFileSync(manifest, JSON.stringify({ ...saved, ...change }));
    await assert.rejects(real.bundles(["t1"]), (e) => e instanceof BatchRefusal && reason.test(e.message));
  }
});

const pier = (id) => ({ type: "Feature", properties: { "@type": "relation", "@id": id, "disused:man_made": "jetty" }, geometry: { type: "MultiPolygon", coordinates: [[RING]] } });

test("the joined map supplies the pier for the look and its preview, leaving the other building on ground", async () => {
  const m = madeUpBatch(2, { piers: [pier(7)] });
  await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  for (const [id, support] of [["t1", "r7"], ["t2", "ground"]]) {
    const read = (file) => JSON.parse(readFileSync(join(m.batch, "bundles", id, file), "utf8"));
    assert.equal(read("fixed.json").fit.stands_on, support);
    assert.equal(read("look.json").fit.stands_on, support);
    const { preview } = read("run-fx-k/check.json");
    assert.ok(preview.with_neighbours && preview.triangles > 0, JSON.stringify(preview));
  }
});

test("the preview catches a ground fit that is stale against the joined map", async () => {
  const m = madeUpBatch(1);
  const real = steps(m);
  await runBatch({ batch: m.batch, steps: real, prices: PRICES, refused: NONE });
  appendFileSync(join(m.batch, "inputs/osm/world.geojsonseq"), seq([pier(7)]));
  await real.write("t1", "run-fx-k");
  const { preview } = JSON.parse(readFileSync(join(m.batch, "bundles/t1/run-fx-k/check.json"), "utf8"));
  assert.match(preview.error, /stands on r7.*standing on ground/);
});

test("two mapped piers under one centroid refuse the bundle before the writer", async () => {
  const m = madeUpBatch(1, { piers: [pier(7), pier(8)] });
  const real = steps(m);
  await real.capture();
  await real.aerial(["t1"]);
  const result = spawnSync(process.execPath, [join(HARNESS, "tools/looks-make.mjs"), m.batch], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /w1000.*centroid lies in 2.*piers .*r7, r8/);
  assert.ok(!existsSync(join(m.batch, "bundles/t1/manifest.json")));
});

test("a rerun of a finished made-up batch loads nothing and asks no model again", async () => {
  const m = madeUpBatch(1);
  await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  const opens = readFileSync(process.env.FAKE_BB_LOG, "utf8").split("\n").filter(Boolean).length, asks = readFileSync(process.env.FAKE_FX_LOG, "utf8").split("\n").filter(Boolean).length;
  await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.equal(readFileSync(process.env.FAKE_BB_LOG, "utf8").split("\n").filter(Boolean).length, opens);
  assert.equal(readFileSync(process.env.FAKE_FX_LOG, "utf8").split("\n").filter(Boolean).length, asks);
});

test("a challenge page that does not clear in the made-up batch refuses with exit 3 and loads no second page", async () => {
  const m = madeUpBatch(2);
  process.env.FAKE_BB_MODE = "captcha";
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE }), (e) => e instanceof BatchRefusal && e.code === 3 && /capture stopped: .*CAPTCHA/.test(e.message));
  assert.equal(readFileSync(process.env.FAKE_BB_LOG, "utf8").split("\n").filter(Boolean).length, 1);
  assert.ok(!existsSync(join(m.batch, "bundles")));
});

test("A fan-out error in the made-up batch refuses with exit 2 and writes no look", async () => {
  const m = madeUpBatch(2);
  process.env.FAKE_FX_MODE = "fx-error";
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE }), (e) => e instanceof BatchRefusal && e.code === 2 && /fan-out stopped: .*Token Pass: credits exhausted/.test(e.message));
  assert.ok(!existsSync(join(m.batch, "bundles/t1/look.json")));
});

test("resume after a refusal: both runs invalid, then a rerun with a good writer succeeds (the real check, run folders cleared)", async () => {
  const m = madeUpBatch(1);
  process.env.FAKE_FX_MODE = "skeleton-bad";
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE }), (e) => e instanceof BatchRefusal && e.code === 2 && /1 of 1 invalid.*more than 10%/s.test(e.message));
  assert.ok(existsSync(join(m.batch, "bundles/t1/run-fx-k/record.json")) || existsSync(join(m.batch, "bundles/t1/run-fx-k/check.json")), "the failed runs left their folders");
  process.env.FAKE_FX_MODE = "skeleton";
  const report = await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.equal(report.written, 1, JSON.stringify(report));
});

// PHP-373, owner 2026-12-11: "we need to give kimi the option to say: this photo is too bad. The aspect ratio of the
// highlighted section is also an indicator". Two ways a photo is not used: dropped before the writer by its marked section's
// shape, or refused by the writer. Neither falls back to the photo.
test("a building whose only photo's marked section is a thin strip gets no bundle and no look, and the report names it", async () => {
  const m = madeUpBatch(2, { thin: [2] });
  const report = await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.equal(report.written, 1, JSON.stringify(report));
  assert.equal(report.no_look_from_photos.length, 1);
  assert.equal(report.no_look_from_photos[0].id, "t2");
  assert.match(report.no_look_from_photos[0].why, /no look from photos.*t2-s1\.jpg/);
  assert.ok(!existsSync(join(m.batch, "bundles/t2/manifest.json")) && !existsSync(join(m.batch, "bundles/t2/look.json")));
  const nl = JSON.parse(readFileSync(join(m.batch, "bundles/t2/no-look.json"), "utf8"));
  assert.deepEqual(nl.dropped_photos.map((d) => d.file), ["t2-s1.jpg"]);
  assert.ok(nl.dropped_photos[0].ratio < 0.05, JSON.stringify(nl));
  assert.ok(!readFileSync(process.env.FAKE_FX_LOG, "utf8").includes('"t2"'), "the writer is never asked about t2");
  const kept = JSON.parse(readFileSync(join(m.batch, "bundles/t1/manifest.json"), "utf8"));
  assert.deepEqual(kept.dropped_photos, []);
  assert.ok(kept.photos[0].mark.section_ratio >= 0.2, JSON.stringify(kept.photos[0].mark));
});

test("a stubbed Kimi refusal of the only photo gives no look: the photo is recorded as refused, nothing described from it", async () => {
  const m = madeUpBatch(1);
  process.env.FAKE_FX_MODE = "refuse";
  const report = await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.equal(report.written, 0, JSON.stringify(report));
  assert.equal(report.no_look, 1);
  assert.ok(!existsSync(join(m.batch, "bundles/t1/look.json")));
  const check = JSON.parse(readFileSync(join(m.batch, "bundles/t1/run-fx-k/check.json"), "utf8"));
  assert.equal(check.valid, true, JSON.stringify(check.problems));
  assert.deepEqual(check.refused_photos, ["t1-s1.jpg"]);
});

test("a refused photo that the answer still rests on is not a valid answer", async () => {
  const m = madeUpBatch(1);
  process.env.FAKE_FX_MODE = "refuse-but-describe";
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE }), (e) => e instanceof BatchRefusal && /t1-s1\.jpg.*refused/s.test(e.message));
  assert.ok(!existsSync(join(m.batch, "bundles/t1/look.json")));
});

test("a basis entry that rests on a refused photo is not a valid answer", async () => {
  const m = madeUpBatch(1);
  process.env.FAKE_FX_MODE = "refuse-basis";
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE }), (e) => e instanceof BatchRefusal && /basis\.json: window_panes: rests on t1-s1\.jpg, which photos refused/s.test(e.message));
  assert.ok(!existsSync(join(m.batch, "bundles/t1/look.json")));
});

test("every photo refused but shows_building \"partly\" is not a valid answer: no look is written", async () => {
  const m = madeUpBatch(1);
  process.env.FAKE_FX_MODE = "refuse-partly";
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE }), (e) => e instanceof BatchRefusal && /every photo is too_little, so shows_building must be "no"/s.test(e.message));
  assert.ok(!existsSync(join(m.batch, "bundles/t1/look.json")));
});

test("the skeleton asks about every photo, and the prompt says how to refuse one", async () => {
  const m = madeUpBatch(1);
  await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.deepEqual(JSON.parse(readFileSync(join(m.batch, "bundles/t1/answer-skeleton.json"), "utf8")).photos, { "t1-s1.jpg": "FILL" });
  const prompt = readLookPrompt(HARNESS);
  assert.ok(prompt.includes('"too_little"') && prompt.includes('"usable"'), "the prompt names both answers");
});

test("roof observations can cite street and aerial views together, finish stays aerial only", async () => {
  const m = madeUpBatch(1);
  await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  const dir = join(m.batch, "bundles/t1");
  const read = (file) => JSON.parse(readFileSync(join(dir, file), "utf8"));
  const answer = read("run-fx-k/answer.json"), basis = read("run-fx-k/basis.json");
  answer.answers.roof_shape = { pick: ["gabled"] };
  answer.answers.ridge_axis = { pick: ["long_axis"] };
  basis.roof_shape = "t1-s1.jpg, aerial.jpg";
  basis.ridge_axis = "aerial.jpg";
  const check = (run) => {
    mkdirSync(join(dir, run));
    for (const [key, data] of Object.entries({ answer, basis })) writeFileSync(join(dir, run, key + ".json"), JSON.stringify(data));
    spawnSync(process.execPath, [join(HARNESS, "tools/looks-check.mjs"), m.batch, "t1", run, "--model", "test"]);
    return read(run + "/check.json").problems;
  };
  const manifest = join(dir, "manifest.json");
  const saved = readFileSync(manifest);
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(saved), catalogue_version: "1.5" }));
  assert.ok(check("run-stale").some(p => p.includes("catalogue_version")));
  writeFileSync(manifest, saved);
  assert.deepEqual(check("run-valid"), []);
  assert.match(readLookPrompt(HARNESS), /catalogue\.md/);
  assert.match(readFileSync(join(dir, "catalogue.md"), "utf8"), /ridge_axis/);
  answer.answers.roof_material = { pick: ["metal"] };
  basis.roof_material = "t1-s1.jpg";
  assert.ok(check("run-finish").some((p) => p.includes("basis.json: roof_material")));
  basis.roof_material = "aerial.jpg";
  answer.summary = "Seen in: aerial.jpg. A building.";
  assert.ok(check("run-summary").some((p) => p.includes("summary names aerial.jpg")));
});

test("DeepSeek runs through the checker, counts a retry and resumes without paying again", async (t) => {
  const m = madeUpBatch(1);
  const { model, tag, prices } = (await import("../tools/lib/looks-model.mjs")).lookModel();
  let calls = 0;
  const oldKey = process.env.AI_GATEWAY_API_KEY;
  process.env.AI_GATEWAY_API_KEY = "fake";
  t.after(() => { if (oldKey === undefined) delete process.env.AI_GATEWAY_API_KEY; else process.env.AI_GATEWAY_API_KEY = oldKey; });
  const dir = join(m.batch, "bundles", "t1");
  const fill = (file, value) => JSON.parse(readFileSync(join(dir, file + "-skeleton.json"), "utf8").replaceAll("FILL", value));
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url, "https://ai-gateway.vercel.sh/v1/chat/completions");
    const body = JSON.parse(opts.body);
    assert.equal(body.model, model);
    assert.equal(body.response_format.type, "json_schema");
    const answer = fill("answer", "cannot_tell");
    answer.shows_building = { answer:"yes", why:"The street facade is clear." };
    answer.confidence = "low";
    answer.summary = "Seen in: t1-s1.jpg. A small wall.";
    answer.photos = { "t1-s1.jpg": "usable" };
    answer.second_part_details = null;
    const content = ++calls === 1 ? "{}" : JSON.stringify({answer,basis:fill("basis","none")});
    return { ok:true, json:async()=>({id:"made-up",model,usage:{prompt_tokens:10,completion_tokens:5,cost:0.01},choices:[{finish_reason:"stop",message:{content}}]}) };
  });
  const run = () => runBatch({batch:m.batch,refused:NONE,prices,steps:realSteps({ ...m,model,tag,settleStreetMs:0,settleAerialMs:0,sessions:1 })});
  const result = await run();
  assert.equal(result.written,1);
  assert.equal(result.cost.gateway_usd,0.02);
  assert.equal(JSON.parse(readFileSync(join(dir,"look.json"))).written.model, model);
  assert.equal((await run()).written,1);
  assert.equal(calls,2);
});

test("a relation keeps the joined courtyard in the look and shows its opening on the plan", async () => {
  const m = madeUpBatch(1);
  const block = feature(1000, RING, { "@type": "relation" });
  block.geometry.coordinates.push([[0.5001, 0.50005], [0.5001, 0.50015], [0.5002, 0.50015], [0.5002, 0.50005], [0.5001, 0.50005]]);
  for (const path of ["plan/osm/bld.geojsonseq", "inputs/osm/world.geojsonseq"]) writeFileSync(join(m.batch, path), seq([block]));
  const plan = join(m.batch, "plan/batch.json");
  writeFileSync(plan, readFileSync(plan, "utf8").replace("w1000", "r1000"));
  const result = await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  assert.equal(result.written, 1, JSON.stringify(result));
  const folder = join(m.batch, "bundles/t1");
  const look = JSON.parse(readFileSync(join(folder, "look.json")));
  assert.equal(look.key.map_id, "r1000");
  assert.equal(look.fit.courtyards[0].length, 4);
  assert.match(readFileSync(join(folder, "facts.txt"), "utf8"), /courtyard/iu);
});

test("a partial reference is a valid survey but never previews, writes or delivers a look, even on resume", async () => {
  const m = madeUpBatch(1);
  process.env.FAKE_FX_MODE = "partial";
  const real = steps(m);
  const dir = join(m.batch, "bundles", "t1");
  const run = () => runBatch({ batch: m.batch, steps: { ...real, deliver: () => assert.fail("delivered a partial look") }, prices: PRICES, refused: NONE });
  const report = await run();
  assert.equal(report.no_look, 1);
  assert.deepEqual(report.invalid, []);
  assert.equal(report.written, 0);
  const check = JSON.parse(readFileSync(join(dir, "run-fx-k", "check.json")));
  assert.equal(check.shows_building.answer, "partly");
  assert.equal(check.preview, undefined);
  assert.equal((await real.write("t1", "run-fx-k")).written, false);
  assert.ok(!existsSync(join(dir, "look.json")));
  writeFileSync(join(dir, "look.json"), "previous run");
  assert.equal((await run()).written, 0);
  assert.equal((await real.write("t1", "run-fx-k")).written, false);
  assert.equal(readFileSync(join(dir, "look.json"), "utf8"), "previous run");
});
