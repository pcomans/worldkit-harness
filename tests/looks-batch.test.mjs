// The looks batch command's refusals (PHP-369; docs/LOOKS.md, Writing looks for the whole place): each step's loud
// refusal, on a made-up batch folder with every step stubbed (no Browserbase, no model call). The real capture and
// fan-out steps have their own tests (looks-capture.test.mjs, looks-fanout.test.mjs).
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BatchRefusal, INVALID_BAR, costOf, readBuildRefusals, readPlan, runBatch, usableViews } from "../tools/lib/looks-batch.mjs";

const view = (id) => ({ id, target: [10, 20], cam: [10.0001, 20], heading: 0, pitch: 0, fov: 75, face_edges: ["e0"], facing: "south", street_group: "a" });
const building = (n) => ({ id: `t${String(n).padStart(3, "0")}`, key: `w${n}`, views: [view(`t${String(n).padStart(3, "0")}-s1`)] });

function batchFolder(n, { withPhotos = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-looks-batch-"));
  mkdirSync(join(dir, "plan"), { recursive: true });
  const plan = Array.from({ length: n }, (_, i) => building(i + 1));
  writeFileSync(join(dir, "plan/batch.json"), JSON.stringify(plan));
  if (withPhotos) for (const b of plan) putPhoto(dir, b.id, `${b.id}-s1`);
  return { dir, plan };
}
function putPhoto(dir, id, name) {
  mkdirSync(join(dir, "captures", id), { recursive: true });
  writeFileSync(join(dir, "captures", id, `${name}.jpg`), "x");
  writeFileSync(join(dir, "captures", id, `${name}.json`), "{}");
}
const putAerial = (dir, id) => writeFileSync(join(dir, "captures", id, "aerial.jpg"), "x");
/** Steps that all succeed; a test replaces the one it is about. `calls` records what ran, in order. */
function steps(dir, plan, over = {}) {
  const calls = [];
  const s = {
    capture: async () => { calls.push("capture"); return { stopped: null }; },
    aerial: async (ids) => { calls.push("aerial"); for (const id of ids) putAerial(dir, id); return { stopped: null }; },
    bundles: async () => { calls.push("bundles"); },
    fanOut: async (ids) => { calls.push("fanOut"); return { fault: null, results: ids.map((id) => ({ id, run: "run-fx-k", valid: true, shows_building: "yes", usage: { input_tokens: 10, output_tokens: 2 }, provider: "token-pass" })) }; },
    write: async (id) => { calls.push(`write ${id}`); writeFileSync(join(dir, `look-${id}.json`), "{}"); return { written: true }; },
    ...over,
  };
  return { s, calls };
}
const PRICES = { input: 2, output: 10, cache_read: 0.2, source: "made-up list price, USD per million tokens" };
const NONE = new Map();
const refusal = async (p, code, re) => assert.rejects(p, (e) => e instanceof BatchRefusal && e.code === code && re.test(e.message), `expected exit ${code} ${re}`);

test("the invalid bar is more than 10% of the batch", () => assert.equal(INVALID_BAR, 0.1));

test("a plan with a duplicate id, a missing view list or no file is refused with the reason", () => {
  const { dir, plan } = batchFolder(2, { withPhotos: false });
  writeFileSync(join(dir, "plan/batch.json"), JSON.stringify([plan[0], plan[0]]));
  assert.throws(() => readPlan(dir), /duplicate id t001/);
  writeFileSync(join(dir, "plan/batch.json"), JSON.stringify([{ id: "t001", key: "w1" }]));
  assert.throws(() => readPlan(dir), /t001: no views/);
  rmSync(join(dir, "plan/batch.json"));
  assert.throws(() => readPlan(dir), /plan\/batch\.json/);
});

test("a stop in the street capture refuses with exit 3 and the reason; nothing later runs", async () => {
  const { dir, plan } = batchFolder(3);
  const { s, calls } = steps(dir, plan, { capture: async () => ({ stopped: "block page / CAPTCHA / unusual traffic text" }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 3, /capture stopped: block page \/ CAPTCHA/);
  assert.deepEqual(calls, []);
});

test("a stop in the aerial capture refuses with exit 3 before any bundle is made", async () => {
  const { dir, plan } = batchFolder(3);
  const { s, calls } = steps(dir, plan, { aerial: async () => ({ stopped: "consent wall (not clicked)" }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 3, /aerial capture stopped: consent wall/);
  assert.ok(!calls.includes("bundles"));
});

test("a building left without aerial.jpg after the aerial step is named and refused with exit 3", async () => {
  const { dir, plan } = batchFolder(3);
  const { s } = steps(dir, plan, { aerial: async (ids) => { for (const id of ids.slice(1)) putAerial(dir, id); return { stopped: null }; } });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 3, /no aerial\.jpg: t001/);
});

test("buildings with no usable photo are all listed and refused with exit 2 before any aerial, bundle or model call", async () => {
  const { dir, plan } = batchFolder(4);
  rmSync(join(dir, "captures", plan[1].id), { recursive: true }); // no capture at all
  writeFileSync(join(dir, "captures", plan[2].id, "t003-s1.jpg"), "x"); // a photo without its sidecar is not a usable view
  rmSync(join(dir, "captures", plan[2].id, "t003-s1.json"));
  const { s, calls } = steps(dir, plan);
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 2, /no usable photo: t002, t003/);
  assert.deepEqual(calls, ["capture"]);
});

test("usableViews counts street views with a sidecar, never aerial.jpg", () => {
  const { dir, plan } = batchFolder(1);
  putAerial(dir, plan[0].id);
  assert.deepEqual(usableViews(dir, plan[0].id), ["t001-s1"]);
  assert.deepEqual(usableViews(dir, "nobody"), []);
});

test("a fan-out fault refuses with exit 2, names its cause, and tries no other provider", async () => {
  const { dir, plan } = batchFolder(3);
  const { s, calls } = steps(dir, plan, { fanOut: async () => ({ fault: "t001: resolved provider \"openai\", not token-pass", results: [] }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 2, /fan-out stopped: t001: resolved provider "openai", not token-pass/);
  assert.ok(!calls.some((c) => c.startsWith("write")));
});

test("more than 10% invalid after the retry refuses with exit 2, lists each with its problems, and writes no look", async () => {
  const { dir, plan } = batchFolder(100);
  const bad = new Set(plan.slice(0, 11).map((b) => b.id));
  const { s, calls } = steps(dir, plan, { fanOut: async (ids) => ({ fault: null, results: ids.map((id) => ({ id, run: "r", valid: !bad.has(id), shows_building: "yes", problems: bad.has(id) ? ["answer.json: not strict JSON"] : [], provider: "token-pass" })) }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 2, /11 of 100 invalid.*more than 10%.*t001: answer\.json: not strict JSON/s);
  assert.ok(!calls.some((c) => c.startsWith("write")));
});

test("exactly 10% invalid passes: the valid looks (not those that say no) are written and the invalid ones are listed in report.json", async () => {
  const { dir, plan } = batchFolder(100);
  const bad = new Set(plan.slice(0, 10).map((b) => b.id));
  const { s, calls } = steps(dir, plan, { fanOut: async (ids) => ({ fault: null, results: ids.map((id) => ({ id, run: "r", valid: !bad.has(id), shows_building: id === "t050" ? "no" : "partly", problems: bad.has(id) ? ["x"] : [], usage: { input_tokens: 5, output_tokens: 1 }, provider: "token-pass" })) }) });
  for (const id of ["t001", "t050"]) {
    mkdirSync(join(dir, "bundles", id), { recursive: true });
    writeFileSync(join(dir, "bundles", id, "look.json"), "previous run");
  }
  let delivered;
  s.deliver = ids => { delivered = ids; };
  const report = await runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE });
  assert.equal(calls.filter((c) => c.startsWith("write")).length, 89); // t050 says shows_building "no": no look for it
  assert.equal(report.invalid.length, 10);
  assert.equal(report.written, 89);
  assert.deepEqual(delivered, plan.map(b => b.id).filter(id => !bad.has(id) && id !== "t050"));
  assert.equal(report.no_look, 1);
  const saved = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  assert.deepEqual(saved.shows_building, { no: 1, partly: 89 });
  assert.equal(saved.tokens.input, 500); // 100 runs x 5, measured from the runs' usage
});

test("a clean batch runs every step in order and writes one look per building", async () => {
  const { dir, plan } = batchFolder(3);
  const { s, calls } = steps(dir, plan);
  const report = await runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE });
  assert.deepEqual(calls, ["capture", "aerial", "bundles", "fanOut", "write t001", "write t002", "write t003"]);
  assert.equal(report.written, 3);
  assert.ok(existsSync(join(dir, "report.json")));
});

test("a fan-out that returns fewer results than buildings refuses with exit 2 and writes nothing", async () => {
  const { dir, plan } = batchFolder(3);
  const { s, calls } = steps(dir, plan, { fanOut: async (ids) => ({ fault: null, results: ids.slice(1).map((id) => ({ id, run: "r", valid: true, shows_building: "yes", provider: "token-pass" })) }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 2, /returned 2 results for 3 buildings/);
  assert.ok(!calls.some((c) => c.startsWith("write")));
});

test("a look the check called valid but did not write refuses with exit 2 and names the building", async () => {
  const { dir, plan } = batchFolder(2);
  const { s } = steps(dir, plan, { write: async () => ({ written: false }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 2, /t001: valid by the check but no look written/);
});

test("a view that failed every try refuses with exit 3, naming each view and its reasons, before any aerial or bundle", async () => {
  const { dir, plan } = batchFolder(2);
  const failed_views = [{ id: "t001", view: "t001-s1", reasons: ["no capture date shown", "no capture date shown", "contributed panorama"] }];
  const { s, calls } = steps(dir, plan, { capture: async () => ({ stopped: null, failed_views }) });
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), 3, /capture failed.*t001-s1: no capture date shown \| no capture date shown \| contributed panorama.*remove/s);
  assert.deepEqual(calls, []);
});

test("a fault that is not Token Pass is not called Token Pass in the refusal", async () => {
  const { dir, plan } = batchFolder(1);
  const { s } = steps(dir, plan, { fanOut: async () => ({ fault: "t001: fx exit 3: ENOSPC: no space left on device", results: [] }) });
  await assert.rejects(runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE }), (e) => e.code === 2 && /ENOSPC/.test(e.message) && !/Token Pass/i.test(e.message));
});

test("costOf prices the tokens at the list price: uncached input, cached input and output, with the price's source", () => {
  const c = costOf({ input: 1_000_000, output: 100_000, cache_read: 400_000 }, PRICES);
  assert.ok(Math.abs(c.estimate_usd - (600_000 * 2e-6 + 400_000 * 0.2e-6 + 100_000 * 10e-6)) < 1e-9);
  assert.equal(c.per_million_usd.source, PRICES.source);
  assert.match(c.assumes, /input_tokens includes cache_read_tokens/);
});

test("report.json carries the cost of the batch from its tokens, and a run without prices is refused before anything runs", async () => {
  const { dir, plan } = batchFolder(2);
  const { s, calls } = steps(dir, plan);
  const report = await runBatch({ batch: dir, steps: s, prices: PRICES, refused: NONE });
  assert.ok(Math.abs(report.cost.estimate_usd - (20 * 2e-6 + 4 * 10e-6)) < 1e-12); // 2 runs x (10 in, 2 out)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "report.json"), "utf8")).cost, report.cost);
  const again = batchFolder(1);
  const second = steps(again.dir, again.plan);
  await refusal(runBatch({ batch: again.dir, steps: second.s, refused: NONE }), 2, /no prices/);
  assert.deepEqual(second.calls, []);
});

const HEAD = "file:///x/pipeline/build-slice.mjs:1483\n  if (failures.length) throw new Error(...)\n                             ^\n\n";
const STACK = "    at somewhere (file:///x.mjs:1:1)\n\nNode.js v26\n";
const BUILD_LOG = `${HEAD}Error: the building files and looks do not fit the map or are refused; no building is drawn from its map box in their place:
  w104599975 (snapshot 2026-01-01) is stale: it stands on w7, the file was fitted standing on ground (1/a/buildings/w104599975/look.json)
  w124903639 (1/b/buildings/w124903639): w124903639 is in the map, but not this place's: its outline's centroid lies outside the land
  w288647983: body-1's strip from e2 is not a simple ring (1/b/buildings/w288647983/look.json)
${STACK}`;
const LOOKS_LOG = `${HEAD}Error: the looks (docs/LOOKS.md): the build refuses 2; no building is drawn from its map box in their place:
  Edge intersects already constrained edge (1/b/buildings/w288716386/look.json)
  Edge intersects already constrained edge (1/c/buildings/w684194101/look.json)
${STACK}`;
const CLEAN_STDOUT = "slice built\nground check, level 1: 10 triangles, 0 open edges\nground check, level 2: 5 triangles\n";
const logFile = (text) => { const d = mkdtempSync(join(tmpdir(), "worldkit-looks-refusals-")); const f = join(d, "log"); writeFileSync(f, text); return f; };
const bad = (text, re) => assert.throws(() => readBuildRefusals(logFile(text)), (e) => e instanceof BatchRefusal && e.code === 2 && re.test(e.message));

test("readBuildRefusals reads each refused map key and its reason from the build's own error output", () => {
  const r = readBuildRefusals(logFile(BUILD_LOG));
  assert.deepEqual([...r.keys()], ["w104599975", "w124903639", "w288647983"]);
  assert.match(r.get("w124903639"), /centroid lies outside the land/);
  assert.throws(() => readBuildRefusals(join(tmpdir(), "missing.log")), /build refusals: .*missing\.log/);
});

test("a key that only appears in the file path (a generator error) is read from /buildings/<key>/, and the count matches the header's refuses N", () => {
  assert.deepEqual([...readBuildRefusals(logFile(LOOKS_LOG)).keys()], ["w288716386", "w684194101"]);
  bad(LOOKS_LOG.replace("refuses 2", "refuses 3"), /header says 3.*2 entries/);
});

test("an entry with no map key anywhere is refused, not skipped", () => {
  bad(LOOKS_LOG.replace("(1/c/buildings/w684194101/look.json)", "(somewhere)"), /entry without a map key.*Edge intersects/);
});

test("a clean build is told by its stdout: it reached the ground check, which comes after the look refusals", () => {
  assert.equal(readBuildRefusals(logFile(CLEAN_STDOUT)).size, 0);
});

test("words like ground, level and check are not the clean-build marker: only a stdout line starting `ground check, level <n>` is", () => {
  for (const text of ["the ground is level; check it\n", "ground check\n", "a ground check, level 1 in the middle of a line\nlevel ground check 2\n", "ground  check, level x\n", "Ground check, level 1\n"]) bad(text, /not a build's output/);
  assert.equal(readBuildRefusals(logFile("noise\nground check, level 3: 1 triangles\n")).size, 0);
});

test("a file that is neither a build's refusal list nor a build's stdout past the looks is refused (package.json, an empty file, a lock-wait stderr, a stdout of a build that did not get that far)", () => {
  for (const text of ["{\"name\": \"x\"}\n", "", "WAITING for the machine lock, 0.1 s so far\n", "reading the place\nbuilding the slice\n"]) bad(text, /not a build's output/);
});

test("a plan that lists a building the last build refused is refused with exit 2, naming each and its reason, before any capture", async () => {
  const { dir, plan } = batchFolder(3);
  const refused = new Map([[plan[1].key, "is in the map, but not this place's"]]);
  const { s, calls } = steps(dir, plan);
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES, refused }), 2, /refused by the last build.*t002 \(w2\): is in the map, but not this place's.*remove/s);
  assert.deepEqual(calls, []);
});

test("runBatch without the build's refusals is refused (the argument is never optional)", async () => {
  const { dir, plan } = batchFolder(1);
  const { s, calls } = steps(dir, plan);
  await refusal(runBatch({ batch: dir, steps: s, prices: PRICES }), 2, /no build refusals/);
  assert.deepEqual(calls, []);
});

test("a plan with the same map key under two ids is refused like a duplicate id", () => {
  const { dir, plan } = batchFolder(2, { withPhotos: false });
  writeFileSync(join(dir, "plan/batch.json"), JSON.stringify([plan[0], { ...plan[1], key: plan[0].key }]));
  assert.throws(() => readPlan(dir), /duplicate map key w1 \(t001, t002\)/);
});
