import { createHash } from "node:crypto";
// A looks batch end to end on a made-up place (PHP-369): the real command's steps (capture, aerial, bundle maker, fan-out,
// check, write) with a fake Browserbase wrapper and a fake fx writer. No real place, no network, no model call.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { HEIGHTS_FORMAT, HEIGHTS_VERSION, METHOD_VERSION, outlineDigest } from "../pipeline/lib/roof-heights.mjs";
import { prepareLook } from "../pipeline/lib/look-facade.mjs";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { previewLook } from "../tools/lib/looks-geometry.mjs";
import { writeHeightsFiles } from "../pipeline/lib/world-tree.mjs";
import { BatchRefusal, runBatch } from "../tools/lib/looks-batch.mjs";
import { gatewayFanOut } from "../tools/lib/looks-gateway.mjs";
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

test("a photo refusal must belong to the planned map key on resume", async () => {
  const m = madeUpBatch(1);
  const dir = join(m.batch, "bundles/t1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "no-look.json"), JSON.stringify({ id: "t1", key: "w9999", no_look: "edge-on" }));
  await assert.rejects(runBatch({ batch: m.batch, steps: steps(m), refused: NONE, fromRun: "run-local" }), /no-look.json.*w1000/);
});

test("local authoring pauses at checked evidence and delivers only the validated map IDs without dispatch", async () => {
  const m = madeUpBatch(2);
  const { prepared } = await runBatch({ batch: m.batch, steps: steps(m), refused: NONE, prepare: true });
  assert.deepEqual(prepared, ["t1", "t2"]);
  assert.ok(!existsSync(join(m.batch, "report.json")));
  const log = join(m.batch, "build.log");
  const places = join(m.batch, "places");
  mkdirSync(join(places, "world/world"), { recursive: true });
  writeFileSync(join(places, "world/place.json"), JSON.stringify({ origin: ORIGIN }));
  const resume = () => spawnSync(process.execPath, [
    join(HARNESS, "tools/looks-batch.mjs"), m.batch, "--build-refusals", log,
    "--from-run", "run-local", "--model", "local/writer", "--to-places", places,
  ], { encoding: "utf8", env: { PATH: process.env.PATH, TMPDIR: tmpdir() } });
  for (const id of prepared) {
    const dir = join(m.batch, "bundles", id);
    const fill = (file, value) => JSON.parse(readFileSync(join(dir, file + "-skeleton.json"), "utf8").replaceAll("FILL", value));
    const answer = fill("answer", "cannot_tell"), basis = fill("basis", "none");
    answer.shows_building = { answer: id === "t1" ? "yes" : "no", why: "synthetic" };
    answer.confidence = "low";
    answer.summary = "Seen in: none. Too little visible.";
    if (id === "t1") {
      answer.summary = "Seen in: t1-s1.jpg. Brick block with a cornice.";
      answer.answers.family.pick = ["masonry_block"];
      basis.family = "t1-s1.jpg";
    }
    answer.photos = { [id + "-s1.jpg"]: id === "t1" ? "usable" : "too_little" };
    mkdirSync(join(dir, "run-local"));
    writeFileSync(join(dir, "run-local/answer.json"), JSON.stringify(answer));
    writeFileSync(join(dir, "run-local/basis.json"), JSON.stringify(basis));
  }
  writeFileSync(log, "no building is drawn from its map box in their place:\n  w1000: stale fit\n");
  assert.match(resume().stderr, /w1000.*stale fit/);
  writeFileSync(log, "ground check, level 0\n");
  const done = resume();
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stdout, /w1000\/look.json/);
  assert.ok(!existsSync(join(m.batch, "bundles/t2/look.json")));
  const look = JSON.parse(readFileSync(join(m.batch, "bundles/t1/look.json")));
  assert.equal(look.key.map_id, "w1000");
  assert.deepEqual(look.parts[0].answers.family.pick, ["masonry_block"]);
  assert.equal(look.written.model, "local/writer");
  const report = JSON.parse(readFileSync(join(m.batch, "report.json")));
  assert.deepEqual([report.written, report.no_look, report.cost, report.tokens], [1, 1, null, null]);
  // Rebuilding a bundle keeps its run folders. A reused plan ID can now name another building.
  for (const name of ["plan/batch.json", "plan/osm/bld.geojsonseq", "inputs/osm/world.geojsonseq"]) {
    const file = join(m.batch, name);
    writeFileSync(file, readFileSync(file, "utf8").replace("w1000", "w1700").replace('"@id":1000', '"@id":1700'));
  }
  const rebuilt = spawnSync(process.execPath, [join(HARNESS, "tools/looks-make.mjs"), m.batch, "t1"], { encoding: "utf8" });
  assert.equal(rebuilt.status, 0, rebuilt.stderr);
  const stale = resume();
  assert.equal(stale.status, 2, stale.stdout);
  assert.match(stale.stderr, /manifest\.json.*fresh run/);
  assert.deepEqual(globSync("**/buildings/w1700/look.json", { cwd: places }), []);
  writeFileSync(join(m.batch, "bundles/t1/plan.png"), "changed");
  assert.match(resume().stderr, /plan.png does not match/);
});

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
  // The first building stands beyond the clip on its mapped pier.
  writeFileSync(join(m.batch, "inputs/joined-place.json"), JSON.stringify({
    origin: ORIGIN, clip_polygon: [[0.5004, 0.499], [0.504, 0.499], [0.504, 0.501], [0.5004, 0.501]],
  }));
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
  const { preview, valid } = JSON.parse(readFileSync(join(m.batch, "bundles/t1/run-fx-k/check.json"), "utf8"));
  assert.match(preview.error, /stands on r7.*standing on ground/);
  assert.equal(valid, false);
});

test("a missing preview map stops both writers locally without a paid retry", async t => {
  const m = madeUpBatch(1);
  const real = steps(m);
  await real.capture();
  await real.aerial(["t1"]);
  await real.bundles(["t1"]);
  unlinkSync(join(m.batch, "inputs/osm/world.geojsonseq"));
  const fx = await real.fanOut(["t1"]);
  const read = name => JSON.parse(readFileSync(join(m.batch, "bundles/t1/run-fx-k", name + ".json")));
  const content = JSON.stringify({ answer: read("answer"), basis: read("basis") });
  const old = process.env.AI_GATEWAY_API_KEY;
  t.after(() => {
    if (old === undefined) delete process.env.AI_GATEWAY_API_KEY;
    else process.env.AI_GATEWAY_API_KEY = old;
  });
  process.env.AI_GATEWAY_API_KEY = "unused";
  const requests = [];
  const gateway = await gatewayFanOut({
    batch: m.batch, harness: HARNESS, ids: ["t1"], tag: "test",
    fetchImpl: async (_, { body }) => {
      requests.push(body);
      return Response.json({ model: JSON.parse(body).model, id: "mock",
        choices: [{ finish_reason: "stop", message: { content } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, cost: "0.10" } });
    },
  });
  assert.equal(requests.length, 1);
  assert.equal(readFileSync(process.env.FAKE_FX_LOG, "utf8").trim().split("\n").length, 1);
  assert.deepEqual(read("check").problems, []);
  for (const run of [fx, gateway]) assert.match(run.fault, /world\.geojsonseq/);
});

test("the checker uses joined parts and the selected survey, even with a mapped height", async () => {
  const m = madeUpBatch(1);
  const inputs = join(m.batch, "inputs");
  const project = createProjection(ORIGIN);
  const part = RING.map(([x, y]) => [(x + ORIGIN.lon) / 2, y]);
  appendFileSync(join(inputs, "osm/world.geojsonseq"), seq([feature(1234, part, { "building:part": "yes", height: "21" })]));
  writeFileSync(join(inputs, "place/place.json"), JSON.stringify({ id: "preview", origin: ORIGIN }));
  const measure = {
    source_key: "w1000", outline_digest: outlineDigest([[RING.slice(0, -1).map(p => project.toPlan(p))]], project),
    outline_m2: 740, shrink_m: 1, cells: 500, ground_m: 10, points: 1000, roof_points: 900, ground_share: 0.1,
    roof_cells: 470, roof_m: 15, roof_high_m: 15.3, middle_spread_m: 0.2, top_m: 15.4, spread_m: 0.5,
    low_level_m: 14.8, unchecked_sources: [], flags: [],
  };
  const selection = join(inputs, "place/world/selections/preview");
  mkdirSync(selection, { recursive: true });
  const body = {
    place: "preview", square: "", format: HEIGHTS_FORMAT, version: HEIGHTS_VERSION, method: { version: METHOD_VERSION },
    survey: { id: "test", flown: "2025-01-02", vertical_datum: "NAVD88", credit: "made up" }, buildings: [measure],
  };
  body.buildings.push({
    ...measure, source_key: "w2000", ground_m: 18,
    outline_digest: outlineDigest([[NEIGHBOUR.slice(0, -1).map(p => project.toPlan(p))]], project),
  });
  assert.deepEqual(writeHeightsFiles(selection, [body], { placeSquares: new Set([""]) }).failures, []);
  await runBatch({ batch: m.batch, steps: steps(m), prices: PRICES, refused: NONE });
  const { preview_height, preview } = JSON.parse(readFileSync(join(m.batch, "bundles/t1/run-fx-k/check.json"), "utf8"));
  assert.equal(preview_height?.m, 15, JSON.stringify(preview));
  assert.match(preview.ground, /guess.*10 m/);
  assert.match(readFileSync(join(m.batch, "bundles/t1/facts.txt"), "utf8"), /Laser survey \(2025-01-02\)/);
  const raw = JSON.parse(readFileSync(join(m.batch, "bundles/t1/look.json"), "utf8"));
  const { generated } = previewLook(inputs, "w1000", raw);
  assert.equal(generated.massing.neighbours[0].top_m, 33);
  const member = {
    id: "w1234", outline: part.slice(0, -1).map(p => project.toPlan(p).map(n => +n.toFixed(3))), courtyards: [], lo_m: 0, hi_m: 21,
    levels: null, ev: "measured: the map's height tag",
  };
  const expected = prepareLook(readLook(raw, "w1000"), {
    ...generated.massing, members: [member], height: { m: 15, ev: "measured: survey" },
  }, { mapMembers: ["w1234"] });
  assert.deepEqual(generated.massing.members, [member]);
  assert.deepEqual(generated.solids, expected.generated.solids);
  assert.equal(preview.triangles, expected.generated.report.triangles);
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
