#!/usr/bin/env node
// [Build the world] Suggest purposes for unresolved wall spans from dated photos. Offline unless --send.
// node tools/wall-purpose.mjs <walls.json> <private batch> [--send | --accept=<codes> --to-world=<tree>]
//
// See docs/MAPPED_WALLS.md. One batch is one request. A receipt belongs to
// both the public evidence and the local mapping of item codes to spans.
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { member } from "../pipeline/lib/file-inventory.mjs";
import { readWallPurposes, validateDecisions, wallFile } from "../pipeline/walls/purposes.mjs";
import { chatCompletion } from "./lib/gateway.mjs";
import { checkAnswers, hash, model, photoRequest } from "./lib/wall-purpose/request.mjs";

const read = path => JSON.parse(readFileSync(path));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600, flush: true });

function fileDecisions(world, report, selected) {
  const root = resolve(world);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(report.purposes.place)) throw Error("Invalid selection id");
  const frame = read(member(root, "selections/"+report.purposes.place+"/frame.json"));
  if (frame.format !== "world-harness/world-frame" || frame.version !== 1 || frame.place !== report.purposes.place ||
      frame.origin?.lon !== report.source.origin.lon || frame.origin?.lat !== report.source.origin.lat)
    throw Error(`${root}: another place or origin`);
  const place = { id: frame.place }, file = join(root, wallFile);
  const stage = join(dirname(root), "." + basename(root) + "-" + wallFile);
  write(stage, { pending: true });
  try {
    if (existsSync(file) && !lstatSync(file).isFile()) throw Error(`${file}: expected a regular file`);
    const decisions = readWallPurposes(root, place);
    const before = decisions.length;
    for (const d of selected) {
      const saved = decisions.find(r => r.span === d.span);
      if (saved && !isDeepStrictEqual(saved, d)) throw Error(`${file}: different decision already filed for ${d.way}`);
      if (!saved) decisions.push(d);
    }
    if (decisions.length === before) return 0;
    const data = { format: "world-harness/wall-purposes", version: 3, decisions };
    validateDecisions(data, place);
    writeFileSync(stage, JSON.stringify(data, null, 2) + "\n", { flush: true });
    renameSync(stage, file);
    return decisions.length - before;
  } finally {
    rmSync(stage, { force: true });
  }
}

export async function wallBatch({ report, batch, send = false, accept = [], world, key = process.env.AI_GATEWAY_API_KEY, fetchImpl }) {
  if (report.purposes?.version !== 2 || !report.purposes?.place || !report.source?.origin) throw Error("Rebuild the surveyed place for wall purposes");
  if (!!world !== !!accept.length || (send && world) || new Set(accept).size !== accept.length)
    throw Error("Choose --send or --accept=<distinct codes> with --to-world=<tree>");
  const subjects = read(join(batch, "subjects.json"));
  const { cases, body, request_sha256 } = photoRequest(batch, subjects, report);
  const sent = join(batch, "request.json"), saved = join(batch, "gateway.json");
  const request = { model, request_sha256, subjects, place: report.purposes.place };
  const status = { request_sha256, spans: Object.keys(cases).length, charged_usd: 0 };
  if (existsSync(sent) && !isDeepStrictEqual(read(sent), request))
    throw Error(`${sent}: evidence, instructions or wall spans changed. Inspect before starting another batch.`);
  if (!existsSync(saved)) {
    if (existsSync(sent)) throw Error(`${batch}: incomplete request. Reconcile the charge before trying again.`);
    if (world) throw Error(`${batch}: no saved answer to accept`);
    if (!send) return { ...status, status: "ready" };
    if (!key) throw Error("AI_GATEWAY_API_KEY is not set");
    for (const { way, span } of Object.values(subjects)) {
      if (report.coverage[way].purposes.some(p => p.span === span && p.review))
        throw Error(`${way}: already reviewed`);
    }
    write(sent, request);
    const reply = await chatCompletion({ body, model, key, fetchImpl });
    write(saved, { request_sha256, reply, sha256: hash(JSON.stringify([request, reply])) });
    status.charged_usd = reply.cost;
  }
  const receipt = read(saved);
  if (!existsSync(sent) || receipt.request_sha256 !== request_sha256 ||
      receipt.sha256 !== hash(JSON.stringify([request, receipt.reply])))
    throw Error(`${saved}: changed or unbound Gateway receipt`);
  const answers = checkAnswers(receipt.reply, cases);
  const selected = accept.map(code => {
    if (!Object.hasOwn(answers, code)) throw Error(`No answer for ${code}`);
    const { purpose, other, confidence, best_view, observation, limitation } = answers[code].answer;
    if (purpose === "unknown") throw Error(`${code}: unknown purpose. Leave it unresolved.`);
    const { way, span } = subjects[code];
    const { evidence } = report.coverage[way].purposes.find(p => p.span === span);
    return { way, span, evidence, purpose, ...(other && { other }), confidence, model, request_sha256, best_view, observation, limitation };
  });
  const filed = world ? fileDecisions(world, report, selected) : 0;
  return { ...status, status: "answered", total_usd: receipt.reply.cost, answers, filed };
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    send: { type: "boolean" }, accept: { type: "string" }, "to-world": { type: "string" },
  } });
  if (positionals.length !== 2) throw Error("Expected <walls.json> <private batch>");
  const [file, batch] = positionals;
  const result = await wallBatch({
    report: read(file), batch, send: values.send, accept: values.accept?.split(","), world: values["to-world"],
  });
  console.log(JSON.stringify(result, null, 2));
}
