// The model fan-out of a looks batch (PHP-369; ported from a batch's fx-bench.mjs, the look task only). Each building is
// written by one fx agent (`fx ask`) through Vercel AI Gateway on Token Pass only (--provider-order token-pass
// --provider-strict), at --effort high, with 5 buildings in flight, and one retry in a second run when the check says
// the first is not valid. AI_GATEWAY_API_KEY is removed from the agent's environment so the sign-in is used.
// A provider fault is not a bad answer: the first run that fails at the provider (an fx error, a non-zero exit, or a
// provider other than token-pass) stops the queue (no new building starts) and is returned in `fault`; no other provider or model is tried.
// A run that finished at Token Pass but is not valid is a bad answer: it is retried once, then counted by the caller.
import { writerPrompt } from "./looks-prompt.mjs";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export const PROVIDER = "token-pass";
const taskText = (batch, harness, model, id, run, prompt) => `${prompt.text}
Evidence folder: ${batch}/bundles/${id}/. Write answer.json and basis.json into ${batch}/bundles/${id}/${run}/.
Use only this bundle: do not read any other bundle, earlier runs of this bundle, or earlier looks.
When done, run from ${harness}:
  node tools/looks-check.mjs ${batch} ${id} ${run} --model ${model}
Leave the checked files unchanged.`;

/** One fx agent run; resolves a result record, never throws on the agent's failure. */
function runFx({ fx, batch, harness, model, id, run, env, prompt }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    // Each run starts from an empty folder: the check keeps a record.json it compares every later answer with, so a run
    // folder left by an earlier attempt would make a good rerun invalid ("answer.json changed since record.json").
    const runDir = `${batch}/bundles/${id}/${run}`;
    rmSync(runDir, { recursive: true, force: true }); mkdirSync(runDir, { recursive: true });
    writeFileSync(`${runDir}/request.json`, JSON.stringify({ prompt_md_sha256: prompt.sha256 }));
    const args = ["ask", "--provider", "gateway", "--model", model, "--provider-order", PROVIDER, "--provider-strict", "--effort", "high", "--full-access", "--no-save", "--json", "--", taskText(batch, harness, model, id, run, prompt)];
    const p = spawn(fx, args, { cwd: batch, env });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => resolve({ id, run, model, exit: null, seconds: 0, usage: null, provider: null, valid: false, problems: "fx did not start", error: e.message }));
    p.on("close", (code) => {
      const dir = `${batch}/bundles/${id}/${run}`;
      let j = null; try { j = JSON.parse(out.slice(out.indexOf("{"))); } catch { /* an unreadable reply is reported below */ }
      if (existsSync(dir)) { writeFileSync(`${dir}/fx.json`, out); writeFileSync(`${dir}/fx.err.log`, err); }
      const check = existsSync(`${dir}/check.json`) ? JSON.parse(readFileSync(`${dir}/check.json`, "utf8")) : null;
      resolve({ id, run, model, exit: code, seconds: (Date.now() - t0) / 1000, usage: j?.usage ?? null, steps: j?.steps ?? null, provider: j?.resolved_provider ?? null,
        valid: check?.valid ?? false, previewError: check?.preview?.error, shows_building: check?.shows_building?.answer ?? null, problems: check ? check.problems : "no check.json (the agent did not run the check, or wrote nothing)",
        error: j?.error ?? (code ? (err.split("\n").map((l) => l.trim()).filter(Boolean).slice(-2).join(" | ") || "no error text") : null) });
    });
  });
}

/** The recorded result of a building's valid run (first run, else the retry), or null. */
function recorded(batch, id, tag, prompt) {
  for (const run of [`run-fx-${tag}`, `run-fx-${tag}-2`]) {
    const dir = `${batch}/bundles/${id}/${run}`;
    if (!existsSync(`${dir}/check.json`) || !existsSync(`${dir}/fx.json`)) continue;
    const check = JSON.parse(readFileSync(`${dir}/check.json`, "utf8"));
    if (!check.valid) continue;
    const record = JSON.parse(readFileSync(`${dir}/record.json`, "utf8"));
    if (record.prompt_md_sha256 !== prompt.sha256) throw Error(`${id}: fx prompt has changed, use a new tag`);
    let j = null; try { const raw = readFileSync(`${dir}/fx.json`, "utf8"); j = JSON.parse(raw.slice(raw.indexOf("{"))); } catch { continue; }
    if (j.resolved_provider !== PROVIDER) continue;
    return { id, run, exit: 0, usage: j.usage ?? null, steps: j.steps ?? null, provider: j.resolved_provider ?? null, valid: true, shows_building: check.shows_building?.answer ?? null, problems: [], error: null, resumed: true };
  }
  return null;
}

/** The provider-level fault in a result, or null. */
export const providerFault = (r) => (r.exit !== 0 && r.exit !== null ? `fx exit ${r.exit}${r.error ? `: ${r.error}` : ""}` : r.error ? `fx error: ${r.error}` : r.provider !== PROVIDER ? `resolved provider ${JSON.stringify(r.provider)}, not ${PROVIDER}` : null);

/**
 * @param {{batch:string, harness:string, fx:string, model:string, tag:string, ids:string[], concurrency?:number}} o
 * @returns {Promise<{results:object[], fault:string|null}>} results: the last run of each building started
 */
export async function fanOut({ batch, harness, fx, model, tag, ids, concurrency = 5 }) {
  if (!batch || !harness || !fx || !model || !tag) throw new Error("fanOut: batch, harness, fx, model and tag are required");
  const missing = ids.filter((id) => !existsSync(`${batch}/bundles/${id}/manifest.json`));
  if (missing.length) throw new Error(`no manifest.json in bundles/ ${missing.join(", ")}: nothing run`);
  const prompt = writerPrompt(harness);
  const env = { ...process.env }; delete env.AI_GATEWAY_API_KEY;
  // A building whose run is already valid on disk is not asked again (a rerun after a refusal resumes): its record is read back.
  const done = ids.map((id) => recorded(batch, id, tag, prompt)).filter(Boolean);
  const queue = ids.filter((id) => !done.some((r) => r.id === id)), results = [...done], LOG = `${batch}/fx-bench.jsonl`;
  let fault = null;
  const log = (r, extra = {}) => appendFileSync(LOG, `${JSON.stringify({ ...r, ...extra, at: new Date().toISOString() })}\n`);
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length && !fault) {
      const id = queue.shift();
      let r = await runFx({ fx, batch, harness, model, prompt, id, run: `run-fx-${tag}`, env });
      log(r);
      if (!r.valid && !r.previewError && !providerFault(r)) {
        const retry_of = r.run;
        r = await runFx({ fx, batch, harness, model, prompt, id, run: `run-fx-${tag}-2`, env });
        log(r, { retry_of });
      }
      const f = r.previewError ? "preview: " + r.previewError : providerFault(r);
      results.push(r);
      if (f && !fault) { fault = `${id}: ${f}`; }
    }
  }));
  return { results, fault };
}
