// The Browserbase capture steps of a looks batch (PHP-369, PHP-280's first piece), on a fake Browserbase wrapper: no
// network, no Google. The wrapper is a script that answers the browse CLI's calls from a mode set in the environment.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { captureAerial } from "../tools/lib/looks-aerial.mjs";
import { captureStreet } from "../tools/lib/looks-capture.mjs";
import { FAKE_BB } from "./looks-fakes.mjs";

function setup(mode, plan) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-looks-capture-"));
  const bb = join(dir, "fake-bb.mjs");
  writeFileSync(bb, FAKE_BB); chmodSync(bb, 0o755);
  mkdirSync(join(dir, "batch/plan/osm"), { recursive: true });
  const batch = join(dir, "batch");
  writeFileSync(join(batch, "plan/batch.json"), JSON.stringify(plan));
  process.env.FAKE_BB_MODE = mode; process.env.FAKE_BB_LOG = join(dir, "opens.log");
  writeFileSync(process.env.FAKE_BB_LOG, "");
  return { dir, bb, batch, opens: () => readFileSync(process.env.FAKE_BB_LOG, "utf8").split("\n").filter(Boolean) };
}
const view = (id) => ({ id, target: [1.001, 2.002], cam: [1.0, 2.0], heading: 0, pitch: 0, fov: 75, face_edges: ["e0"], facing: "south", street_group: "a" });
const plan = (n) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, key: `w${i + 1}`, views: [view(`t${i + 1}-s1`)] }));
const run = (s, over = {}) => captureStreet({ batch: s.batch, bb: s.bb, settleMs: 0, challengeMs: 0, sessions: 1, ...over });

test("a challenge page that does not clear stops the capture: STOP is written with the reason, no photo is kept, no second load is tried", async () => {
  const s = setup("captcha", plan(3));
  const r = await run(s);
  assert.match(r.stopped, /CAPTCHA/);
  assert.ok(existsSync(join(s.batch, "STOP")));
  assert.match(JSON.parse(readFileSync(join(s.batch, "STOP"), "utf8")).reason, /CAPTCHA/);
  assert.equal(s.opens().length, 1);
  assert.ok(!existsSync(join(s.batch, "captures/t1/t1-s1.jpg")));
});

test("a consent wall stops the capture and is not clicked", async () => {
  const s = setup("consent", plan(2));
  const r = await run(s);
  assert.match(r.stopped, /consent wall/);
  assert.equal(s.opens().length, 1);
});

test("the first page of a session, which shows no date, is loaded again from the same place", async () => {
  const s = setup("late-date", plan(1));
  const r = await run(s);
  assert.deepEqual(r.failed_views, []);
  assert.equal(s.opens().length, 2);
  assert.equal(new Set(s.opens().map((line) => line.split(" ")[1])).size, 1);
  assert.equal(JSON.parse(readFileSync(join(s.batch, "captures/t1/t1-s1.json"), "utf8")).try, 1);
});

test("a STOP file left from an earlier run refuses to start and loads nothing", async () => {
  const s = setup("ok", plan(2));
  writeFileSync(join(s.batch, "STOP"), "{}");
  const r = await run(s);
  assert.match(r.stopped, /STOP file present/);
  assert.equal(s.opens().length, 0);
});

test("four failed loads in a row stop the capture with that reason", async () => {
  const s = setup("open-fails", plan(6));
  const r = await run(s, { maxFails: 2, restartAfterMs: 1 }); // 2 for speed: the rule is the same count
  assert.match(r.stopped, /2 failed loads in a row/);
});

test("a good view is kept with its sidecar, and a rerun skips it (resume, not a second path)", async () => {
  const s = setup("ok", plan(2));
  const r = await run(s);
  assert.equal(r.stopped, null);
  for (const id of ["t1", "t2"]) {
    assert.ok(existsSync(join(s.batch, "captures", id, `${id}-s1.jpg`)));
    assert.equal(JSON.parse(readFileSync(join(s.batch, "captures", id, `${id}-s1.json`), "utf8")).pano.pano_id, "FAKEPANO");
  }
  const before = s.opens().length;
  await run(s);
  assert.equal(s.opens().length, before);
});

test("the capture refuses to run without a settle time and a wrapper that exists", async () => {
  const s = setup("ok", plan(1));
  await assert.rejects(captureStreet({ batch: s.batch, bb: s.bb, sessions: 1 }), /bb and settleMs are required/);
  await assert.rejects(captureStreet({ batch: s.batch, bb: join(s.dir, "nope.sh"), settleMs: 0 }), /Browserbase wrapper .* is not there/);
});

test("the aerial capture stops on a challenge page that does not clear the same way, and a kept aerial is skipped on rerun", async () => {
  const osm = (key) => JSON.stringify({ type: "Feature", properties: { "@type": "way", "@id": Number(key.slice(1)), building: "yes" }, geometry: { type: "Polygon", coordinates: [[[2.0, 1.0], [2.0003, 1.0], [2.0003, 1.0003], [2.0, 1.0003], [2.0, 1.0]]] } });
  const s = setup("captcha", plan(2));
  writeFileSync(join(s.batch, "plan/osm/bld.geojsonseq"), `${osm("w1")}\n${osm("w2")}\n`);
  const r = await captureAerial({ batch: s.batch, bb: s.bb, settleMs: 0, challengeMs: 0, sessions: 1 });
  assert.match(r.stopped, /CAPTCHA/);
  assert.equal(s.opens().length, 1);
  rmSyncSafe(join(s.batch, "STOP"));
  process.env.FAKE_BB_MODE = "ok";
  const r2 = await captureAerial({ batch: s.batch, bb: s.bb, settleMs: 0, challengeMs: 0, sessions: 1, only: ["t1"] });
  assert.equal(r2.stopped, null);
  assert.ok(existsSync(join(s.batch, "captures/t1/aerial.jpg")));
  assert.ok(!existsSync(join(s.batch, "captures/t2/aerial.jpg")), "only t1 was asked for");
});
import { rmSync } from "node:fs";
function rmSyncSafe(f) { rmSync(f, { force: true }); }

const ring = (key) => JSON.stringify({ type: "Feature", properties: { "@type": "way", "@id": Number(key.slice(1)), building: "yes" }, geometry: { type: "Polygon", coordinates: [[[2.0, 1.0], [2.0003, 1.0], [2.0003, 1.0003], [2.0, 1.0003], [2.0, 1.0]]] } });
const aerialSetup = (mode) => { const s = setup(mode, plan(2)); writeFileSync(join(s.batch, "plan/osm/bld.geojsonseq"), `${ring("w1")}\n${ring("w2")}\n`); return s; };

for (const capture of [captureStreet, captureAerial]) {
  test(`${capture.name} isolates concurrent batches sharing the same tag and worker number`, async () => {
    const batches = [aerialSetup("log-sessions"), aerialSetup("log-sessions")];
    const log = process.env.FAKE_BB_LOG + ".sessions";
    const reports = await Promise.all(batches.map(({ batch, bb }) =>
      capture({ batch, bb, settleMs: 0, sessions: 1, tag: "same" })));
    assert.ok(reports.every(r => !r.stopped));
    const names = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.equal(names.length, 4);
    for (const [env, flag] of names) assert.equal(env, flag);
    const unique = new Set(names.map(([env]) => env));
    assert.equal(unique.size, 2);
    for (const name of unique) assert.equal(names.filter(([env]) => env === name).length, 2);
  });
}

test("a STOP file left from an earlier run refuses the aerial capture too, and loads nothing", async () => {
  const s = aerialSetup("ok");
  writeFileSync(join(s.batch, "STOP"), "{}");
  const r = await captureAerial({ batch: s.batch, bb: s.bb, settleMs: 0, challengeMs: 0, sessions: 1 });
  assert.match(r.stopped, /STOP file present/);
  assert.equal(s.opens().length, 0);
});

test("a settle time that is not a number is refused by both captures (NaN would shoot without waiting)", async () => {
  const s = aerialSetup("ok");
  for (const bad of [{ settleMs: NaN }, { settleMs: "9000" }]) {
    await assert.rejects(captureStreet({ batch: s.batch, bb: s.bb, sessions: 1, ...bad }), /bb and settleMs are required/);
    await assert.rejects(captureAerial({ batch: s.batch, bb: s.bb, sessions: 1, ...bad }), /bb and settleMs are required/);
  }
  assert.equal(s.opens().length, 0);
});

for (const [mode, reason] of [["contributed", /contributed panorama/], ["no-date", /no capture date shown/], ["small", /small image/]]) {
  test(`a view that fails every try (${mode}) is not dropped quietly: it is returned in failed_views with its reasons, and no photo is kept`, async () => {
    const n = mode === "small" ? 1 : 2; // blank images count toward the 4-in-a-row stop (3 tries each), so one building
    const s = setup(mode, plan(n));
    const r = await run(s);
    assert.equal(r.stopped, null);
    assert.deepEqual(r.failed_views.map((f) => f.view), ["t1-s1", "t2-s1"].slice(0, n));
    assert.ok(!existsSync(join(s.batch, "captures/t1/t1-s1.jpg")) && !existsSync(join(s.batch, "captures/t1/t1-s1.json")), "no half-kept view for a rerun to take as usable");
    assert.ok(r.failed_views.every((f) => f.reasons.length === 3 && f.reasons.every((x) => reason.test(x))), JSON.stringify(r.failed_views));
  });
}

test("a clean capture returns an empty failed_views", async () => {
  const s = setup("ok", plan(1));
  assert.deepEqual((await run(s)).failed_views, []);
});

test("street resume recovers an orphan JPEG and an incomplete pair, leaving complete views alone", async () => {
  const s = setup("ok", plan(1)), base = join(s.batch, "captures/t1/t1-s1");
  mkdirSync(join(s.batch, "captures/t1"), { recursive: true });
  writeFileSync(base + ".jpg", Buffer.alloc(44000));
  await run(s);
  assert.ok(existsSync(base + ".json"));
  writeFileSync(base + ".jpg", Buffer.alloc(5));
  await run(s);
  const side = JSON.parse(readFileSync(base + ".json", "utf8"));
  assert.equal(readFileSync(base + ".jpg").length, side.bytes);
  const n = s.opens().length;
  await run(s);
  assert.equal(s.opens().length, n);
});

test("street resume refuses a cached view belonging to another building before opening sessions", async () => {
  const s = setup("ok", plan(1));
  await run(s);
  const side = join(s.batch, "captures/t1/t1-s1.json");
  const meta = JSON.parse(readFileSync(side, "utf8"));
  const n = s.opens().length;
  writeFileSync(side, JSON.stringify({ ...meta, key: "w999" }));
  await assert.rejects(run(s), /w999.*w1/);
  assert.equal(s.opens().length, n);
});
