// A looks batch as one deterministic command (PHP-369): select's plan in, a look per clearly referenced building out, no agent watching.
// This is the orchestration and its refusals; the steps themselves are injected (tools/looks-batch.mjs wires the real
// ones: looks-capture, looks-aerial, looks-make, looks-fanout, looks-check). Each refusal is a BatchRefusal with an exit
// code (3: Google or the capture stopped it; 2: anything else) and a reason a person can act on. Nothing carries on by
// another route: no provider switch, no skipped building, no retry past a challenge page that stays. A rerun resumes: the steps skip what
// is on disk. Nothing here names a real place: the plan is data in the batch folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clearReference } from "./looks-prompt.mjs";

/** More than this share of the batch invalid after the retry refuses the batch (the lead, 2026-12-10). */
export const INVALID_BAR = 0.1;

export class BatchRefusal extends Error {
  constructor(code, message) { super(message); this.name = "BatchRefusal"; this.code = code; }
}
const refuse = (code, message) => { throw new BatchRefusal(code, message); };

/** The plan: [{ id, key, views: [...], ... }], from <batch>/plan/batch.json; refuses a bad one before anything runs. */
export function readPlan(batch) {
  const file = join(batch, "plan/batch.json");
  if (!existsSync(file)) refuse(2, `${file}: no plan (selection writes it; the command only reads it)`);
  const plan = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(plan) || !plan.length) refuse(2, `${file}: not a non-empty list of buildings`);
  const seen = new Set(), keys = new Map();
  for (const b of plan) {
    if (!b.id || !b.key) refuse(2, `${file}: a building without id or key`);
    if (seen.has(b.id)) refuse(2, `${file}: duplicate id ${b.id}`);
    seen.add(b.id);
    if (keys.has(b.key)) refuse(2, `${file}: duplicate map key ${b.key} (${keys.get(b.key)}, ${b.id}): one look a building`);
    keys.set(b.key, b.id);
    if (!Array.isArray(b.views) || !b.views.length) refuse(2, `${file}: ${b.id}: no views`);
  }
  return plan;
}

/** The kept street views of a building: captures/<id>/<view>.jpg with its .json sidecar, never aerial.jpg. */
export function usableViews(batch, id) {
  const dir = join(batch, "captures", id);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".jpg") && f !== "aerial.jpg" && existsSync(join(dir, `${f.slice(0, -4)}.json`))).map((f) => f.slice(0, -4)).sort();
}

/**
 * The map keys the last build refused, with the reason (PHP-369). The build writes no structured list of these: it throws
 * before the ground is solved (build-slice.mjs, the building-files and looks failure lists), so its error output is the one
 * source, read strictly:
 *  - an error output holds a header ending "no building is drawn from its map box in their place:" (the looks' also says
 *    "the build refuses N") and one two-space-indented line per failure; each line must give its map key, at its start or in
 *    its /buildings/<key>/ path, or the file is refused; N must equal the number of lines;
 *  - a clean build is told by its stdout: "ground check, level" is printed only after the look failures are past, so a
 *    stdout that has it refused nothing;
 *  - anything else (package.json, an empty file, a stderr with only a lock wait, a stdout of a build that stopped earlier)
 *    is refused as not a build's output.
 */
export function readBuildRefusals(file) {
  if (!file || !existsSync(file)) refuse(2, `build refusals: ${file ?? "(none)"} is not there (the last build's error output, --build-refusals)`);
  const lines = readFileSync(file, "utf8").split("\n");
  const refused = new Map();
  let headers = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (!/no building is drawn from its map box in their place:$/u.test(lines[i])) continue;
    headers += 1;
    const declared = /the build refuses (\d+);/u.exec(lines[i])?.[1];
    let n = 0;
    for (let j = i + 1; j < lines.length && /^ {2}\S/u.test(lines[j]); j += 1, n += 1) {
      const key = /^ {2}([a-z]\d+)\b/u.exec(lines[j])?.[1] ?? /\/buildings\/([a-z]\d+)\//u.exec(lines[j])?.[1];
      if (!key) refuse(2, `build refusals: ${file}: an entry without a map key (not skipped): ${lines[j].trim().slice(0, 160)}`);
      if (!refused.has(key)) refused.set(key, lines[j].replace(/^ {2}[a-z]\d+\b[ :]?/u, "").trim());
    }
    if (declared !== undefined && Number(declared) !== n) refuse(2, `build refusals: ${file}: the header says ${declared} refused, the file lists ${n} entries`);
  }
  if (!headers && !/^ground check, level \d/mu.test(readFileSync(file, "utf8"))) {
    refuse(2, `build refusals: ${file} is not a build's output: it has no refusal list (the "no building is drawn from its map box" header) and no "ground check, level" line (a build's stdout past the looks, i.e. a clean one)`);
  }
  return refused;
}

const list = (ids) => ids.join(", ");
/** The cost of the batch's tokens at `prices` (USD per million tokens: input, output, cache_read, source). An estimate at list price. */
export function costOf(tokens, prices) {
  const uncached = Math.max(tokens.input - tokens.cache_read, 0);
  return {
    estimate_usd: uncached * prices.input / 1e6 + tokens.cache_read * prices.cache_read / 1e6 + tokens.output * prices.output / 1e6,
    per_million_usd: prices,
    assumes: "input_tokens includes cache_read_tokens (the cached part is priced at the cache_read price, the rest of the input at the input price); a list price, not the Token Pass bill",
  };
}
const sum = (rs, k) => rs.reduce((s, r) => s + (r.usage?.[k] ?? 0), 0);

async function captureEvidence(batch, steps, ids) {
  const cap = await steps.capture();
  if (cap.stopped) refuse(3, `capture stopped: ${cap.stopped}`);
  if (cap.failed_views?.length) refuse(3, `capture failed (every try of these views failed; nothing is dropped silently):\n  ${cap.failed_views.map((v) => `${v.view}: ${v.reasons.join(" | ")}`).join("\n  ")}\nremove the views or buildings from plan/batch.json, or fix them, and rerun`);
  const noPhoto = ids.filter((id) => !usableViews(batch, id).length);
  if (noPhoto.length) refuse(2, `no usable photo: ${list(noPhoto)} (${noPhoto.length} of ${ids.length}); remove them from plan/batch.json and rerun, nothing is dropped silently`);
  const aer = await steps.aerial(ids);
  if (aer.stopped) refuse(3, `aerial capture stopped: ${aer.stopped}`);
  const noAerial = ids.filter((id) => !existsSync(join(batch, "captures", id, "aerial.jpg")));
  if (noAerial.length) refuse(3, `no aerial.jpg: ${list(noAerial)}; rerun to capture them`);
}

/**
 * @param {{batch:string, refused:Map<string,string>, prepare?:boolean, fromRun?:string, prices?:{input:number, output:number, cache_read:number, source:string}, steps:{capture:Function, aerial:Function, bundles:Function, fanOut:Function, write:Function}}} o
 * steps.capture() and steps.aerial(ids) resolve { stopped }; steps.bundles(ids, fromRun) checks the evidence.
 * steps.fanOut(ids, fromRun) validates local answers when given a run name, otherwise dispatches the writer. It
 * resolves { fault, results:[{id, run, valid, shows_building, problems, usage}] }; steps.write(id, run) resolves { written }.
 */
export async function runBatch({ batch, steps, prices, refused, prepare, fromRun }) {
  if (!(refused instanceof Map)) refuse(2, "no build refusals: pass the last build's refusals (readBuildRefusals); a plan is never checked against nothing");
  if (!prepare && !fromRun && (!prices || ![prices.input, prices.output, prices.cache_read].every(Number.isFinite) || !prices.source)) refuse(2, "no prices (input, output, cache_read in USD per million tokens, and their source): the report's cost is never guessed");
  const t0 = Date.now();
  const plan = readPlan(batch);
  const again = plan.filter((b) => refused.has(b.key));
  if (again.length) refuse(2, `the plan lists ${again.length} building${again.length > 1 ? "s" : ""} refused by the last build:\n  ${again.map((b) => `${b.id} (${b.key}): ${refused.get(b.key)}`).join("\n  ")}\nremove them from plan/batch.json and rerun`);
  const ids = plan.map((b) => b.id);
  if (!fromRun) await captureEvidence(batch, steps, ids);
  await steps.bundles(ids, fromRun);
  // A building whose every photo was dropped as too thin a marked section (PHP-373) has no bundle, only no-look.json from the
  // bundle maker: the writer is not asked, and the report names it.
  const noLookFromPhotos = [], fan = [];
  for (const { id, key } of plan) {
    const file = join(batch, "bundles", id, "no-look.json");
    if (!existsSync(file)) { fan.push(id); continue; }
    const dropped = JSON.parse(readFileSync(file, "utf8"));
    if (dropped.id !== id || dropped.key !== key) refuse(2, `${file} does not match the plan for ${id} (${key})`);
    noLookFromPhotos.push({ id, why: dropped.no_look });
  }
  if (prepare) return { prepared: fan, no_look_from_photos: noLookFromPhotos };
  const { fault, results } = fan.length ? await steps.fanOut(fan, fromRun) : { fault: null, results: [] };
  if (fault) refuse(2, `fan-out stopped: ${fault}; no other provider or model is tried`);
  if (results.length !== fan.length) refuse(2, `the fan-out returned ${results.length} results for ${fan.length} buildings`);
  const invalid = results.filter((r) => !r.valid);
  if (invalid.length * 10 > fan.length) {
    refuse(2, `${invalid.length} of ${fan.length} invalid${fromRun ? "" : " after the retry"}: more than 10%, no look written\n  ${invalid.map((r) => `${r.id}: ${[].concat(r.problems ?? "no problems recorded").join(" | ")}`).join("\n  ")}`);
  }
  const written = [];
  let noLook = 0;
  const shows = {};
  for (const r of results) {
    if (!r.valid) continue;
    shows[r.shows_building] = (shows[r.shows_building] ?? 0) + 1;
    if (!clearReference(r.shows_building)) { noLook += 1; continue; }
    const w = await steps.write(r.id, r.run);
    if (!w.written) refuse(2, `${r.id}: valid by the check but no look written`);
    written.push(r.id);
  }
  const report = {
    buildings: ids.length, written: written.length, no_look: noLook, no_look_from_photos: noLookFromPhotos,
    invalid: invalid.map((r) => ({ id: r.id, problems: r.problems })),
    shows_building: shows,
    tokens: fromRun ? null : { input: sum(results, "input_tokens"), output: sum(results, "output_tokens"), cache_read: sum(results, "cache_read_tokens"), measured_from: "the last run of each building (a retried building's first run is in fx-bench.jsonl)" },
    cost: null,
    wall_seconds: Math.round((Date.now() - t0) / 1000),
  };
  if (!fromRun) report.cost = costOf(report.tokens, prices);
  if (results.length && results.every(r => Number.isFinite(r.gateway_usd))) {
    report.cost.gateway_usd = results.reduce((sum,r) => sum+r.gateway_usd, 0);
    report.tokens.measured_from = "last response per building; gateway_usd includes retries and previously paid resumed responses";
  }
  mkdirSync(batch, { recursive: true });
  writeFileSync(join(batch, "report.json"), `${JSON.stringify(report, null, 1)}\n`);
  if (written.length) await steps.deliver?.(written);
  return report;
}
