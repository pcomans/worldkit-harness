import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { crc32 } from "node:zlib";
import { readWallPurposes, spanId } from "../pipeline/walls/purposes.mjs";
import { wallBatch } from "../tools/wall-purpose.mjs";
import { temporaryDir } from "./helpers.mjs";

const views = ["A", "N", "E", "S", "W"];
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const write = (file, data) => writeFileSync(file, JSON.stringify(data));
const answer = {
  purpose: "seat", other: "", form: "low ledge", identity: "clear", confidence: "high", best_view: "W",
  observation: "A sitting ledge follows the path.", limitation: "The last metre is hidden.",
};

function example() {
  const batch = temporaryDir(), world = temporaryDir(), origin = { lon: -1, lat: 2 };
  mkdirSync(join(world,"selections","town"),{recursive:true});
  write(join(world, "selections","town","frame.json"), { format: "world-harness/world-frame", version: 1, place: "town", origin });
  const report = { source: { origin }, purposes: { version:2, place: "town" }, coverage: {} };
  const subjects = {};
  for (const [i, code] of ["alpha", "beta"].entries()) {
    const way = "w" + (i + 1), evidence = {signature:String(i).repeat(64),positions:[[1,2],[2,3]]}, span = spanId(way,evidence);
    report.coverage[way] = { purposes: [{ span, evidence, purpose: "unknown", length_m: 4 }] };
    subjects[code] = { way, span };
    mkdirSync(join(batch, code));
    for (const id of ["plan", ...views]) writeFileSync(join(batch, code, id + ".png"), png);
    write(join(batch, code, "facts.json"), {
      subject: { lengthMetres: 4, tags: { barrier: "wall" } }, touchingFeatures: [], extentMetres: 25, symbolKey: "red",
      views: views.map(id => ({ id, date: "May 2021", source: "aerial" })),
    });
  }
  write(join(batch, "subjects.json"), subjects);
  write(join(batch, "private.json"), { note: "never send this" });
  const item = a => ({ answer: a, seen: ["plan", ...views], directions: { N: "Path", S: "Plants", E: "Tree", W: "Ledge" } });
  const result = { alpha: item(answer), beta: item({ ...answer, purpose: "unknown", confidence: "low" }) };
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.equal(options.redirect, "error");
    assert.equal(body.model, "google/gemini-helium");
    assert.deepEqual(body.reasoning, { effort: "low" });
    assert.equal(body.response_format.json_schema.strict, true);
    assert.equal(body.messages[0].content.filter(p => p.image_url).length, 12);
    assert.doesNotMatch(options.body, /never send this|request_sha256/);
    return Response.json({
      model: body.model, id: "fake", usage: { prompt_tokens: 10, completion_tokens: 2, cost: "0.1" },
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(result) } }],
    });
  };
  const run = options => wallBatch({ batch, report, fetchImpl, ...options });
  return { batch, world, calls, report, result, run };
}

test("only explicit dispatch pays, a reviewed span lands once, an abstention is kept", async () => {
  const { run, calls, world, batch } = example();
  assert.equal((await run()).status, "ready");
  assert.equal(calls.length, 0);
  const first = await run({ send: true, key: "unused" });
  assert.equal(first.charged_usd, 0.1);
  assert.equal(first.answers.beta.answer.purpose, "unknown");
  assert.equal((await run({ send: true })).charged_usd, 0);
  assert.equal(calls.length, 1);
  assert.ok(!existsSync(join(world, "wall-purposes.json")));
  await assert.rejects(run({ accept: ["alpha", "beta"], world }), /beta.*unknown/);
  assert.ok(!existsSync(join(world, "wall-purposes.json")));
  await run({ accept: ["alpha"], world });
  const decisions = readWallPurposes(world, { id: "town" });
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].purpose, "seat");
  assert.equal(decisions[0].way, "w1");
  assert.equal(decisions[0].request_sha256, first.request_sha256);
  await run({ accept: ["alpha"], world });
  assert.deepEqual(readWallPurposes(world, { id: "town" }), decisions);
  writeFileSync(join(batch, "alpha", "S.png"), Buffer.concat([png, png]));
  await assert.rejects(run({ send: true, key: "unused" }), /changed|PNG/);
  assert.equal(calls.length, 1);
});

test("interrupted, truncated or invalid replies cannot be mistaken for an unknown or billed twice", async () => {
  for (const finish of ["interrupted", "length", "invalid"]) {
    const { run, result, calls } = example();
    result.alpha.answer = { ...answer, best_view: "C" };
    const invoke = () => run({
      send: true, key: "unused", ...(finish === "invalid" ? {} : {
        fetchImpl: async () => {
          calls.push(finish);
          if (finish === "interrupted") throw Error(finish);
          return Response.json({
            model: "google/gemini-helium", id: "fake", usage: { prompt_tokens: 2, completion_tokens: 7, cost: "0.02" },
            choices: [{ finish_reason: finish, message: { content: "" } }],
          });
        },
      }),
    });
    await assert.rejects(invoke(), /interrupted|length|alpha/);
    await assert.rejects(invoke(), /incomplete|length|alpha/);
    assert.equal(calls.length, 1);
  }
});

test("missing headings, duplicate spans and known purposes fail before dispatch", async () => {
  const { run, report, batch, calls } = example();
  const file = join(batch, "subjects.json"), subjects = JSON.parse(readFileSync(file));
  write(file, { ...subjects, beta: subjects.alpha });
  const send = () => run({ send: true, key: "unused" });
  await assert.rejects(send(), /duplicate/i);
  write(file, subjects);
  report.coverage.w1.purposes[0].purpose = "retaining";
  await assert.rejects(send(), /alpha.*retaining/);
  report.coverage.w1.purposes[0].purpose = "unknown";
  const facts = join(batch, "alpha", "facts.json");
  const data = JSON.parse(readFileSync(facts));
  data.views.pop();
  write(facts, data);
  await assert.rejects(send(), /alpha.*N.*E.*S.*W/);
  assert.equal(calls.length, 0);
});

test("changing the local target, saved reply or destination cannot redirect a reviewed answer", async () => {
  const { run, batch, world, report, calls } = example();
  await run({ send: true, key: "unused" });
  const file = join(batch, "subjects.json");
  const { alpha, beta } = JSON.parse(readFileSync(file));
  write(file, { alpha: beta, beta: alpha });
  const accept = () => run({ accept: ["alpha"], world });
  await assert.rejects(accept(), /changed/);
  write(file, { alpha, beta });
  report.source.origin.lon += 1;
  await assert.rejects(accept(), /another place/);
  report.source.origin.lon -= 1;
  const path = join(batch, "gateway.json");
  const receipt = JSON.parse(readFileSync(path));
  receipt.reply.content = receipt.reply.content.replace("seat", "screen");
  write(path, receipt);
  await assert.rejects(accept(), /changed/);
  assert.equal(calls.length, 1);
  assert.ok(!existsSync(join(world, "wall-purposes.json")));
});

test("only public map and camera fields can enter a request", async () => {
  for (const change of [
    d => d.subject.span = "local",
    d => d.subject.tags.operatorNotes = "private",
    d => d.views[0].operatorNotes = "private",
    d => d.touchingFeatures.push({ sharedM: 1, sharedNodes: 2, tags: { height: { private: "local" } } }),
    d => d.symbolKey = { notes: "local" },
  ]) {
    const { run, batch, calls } = example();
    const file = join(batch, "alpha", "facts.json");
    const data = JSON.parse(readFileSync(file));
    change(data);
    write(file, data);
    await assert.rejects(run({ send: true, key: "unused" }), /alpha.*facts/);
    assert.equal(calls.length, 0);
  }
});

test("trailing data and PNG metadata cannot leave the batch", async () => {
  const { run, batch, calls } = example();
  const text = Buffer.from("tEXtComment\0private");
  const chunk = Buffer.alloc(text.length + 8);
  chunk.writeUInt32BE(text.length - 4);
  text.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(text), chunk.length - 4);
  for (const bytes of [Buffer.concat([png, Buffer.from("private")]),
    Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])]) {
    writeFileSync(join(batch, "alpha", "N.png"), bytes);
    await assert.rejects(run({ send: true, key: "unused" }), /alpha\/N.*PNG/);
    assert.equal(calls.length, 0);
  }
});

test("old wall reports cannot send requests or mint geographic approvals", async () => {
  const {run,report,calls} = example();
  delete report.purposes.version;
  await assert.rejects(run({send:true,key:"unused"}),/Rebuild/);
  assert.equal(calls.length,0);
});
