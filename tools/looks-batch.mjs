#!/usr/bin/env node
// [Building looks] Runs a looks batch or pauses after evidence preparation for local authoring.
//
//   node tools/looks-batch.mjs <batch folder> --build-refusals <log> [--prepare | --from-run <run-name> --model <writer> | --model <id> [--tag <tag>]] [--to-places <places worktree>]
// The batch folder (in the data folder, never in the repository) holds plan/batch.json from the place's own selection,
// plan/osm/, inputs/ (docs: tools/looks-make.mjs); the command writes captures/, bundles/<id>/look.json and report.json.
// --prepare stops after capture and checked bundles. --from-run run-1 --model <writer> checks local answers offline.
// Capture needs WK_BB. Dispatch needs AI_GATEWAY_API_KEY or WK_FX. Every stage checks --build-refusals.
// Exit 0: done; 2: refused (reason on stderr); 3: Google or the capture stopped it.
// The steps skip what is on disk, so a rerun after a refusal resumes. Steps and refusals: tools/lib/looks-batch.mjs.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { BatchRefusal, readBuildRefusals, runBatch } from "./lib/looks-batch.mjs";
import { assertPlacesFolder, placeLooks } from "./lib/looks-places.mjs";
import { realSteps } from "./lib/looks-steps.mjs";
import { lookModel } from "./lib/looks-model.mjs";

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    prepare: { type: "boolean" }, "from-run": { type: "string" }, model: { type: "string" },
    tag: { type: "string" }, "to-places": { type: "string" }, "build-refusals": { type: "string" },
  } });
  const batch = positionals[0] && resolve(positionals[0]);
  const { prepare, "from-run": fromRun, "to-places": toPlaces, "build-refusals": refusalsFile } = values;
  if (positionals.length !== 1 || !existsSync(batch)) throw new BatchRefusal(2, "usage: node tools/looks-batch.mjs <batch folder> --build-refusals <log> [--prepare | --from-run <run> --model <writer>]");
  if (prepare && (fromRun !== undefined || toPlaces)) throw new BatchRefusal(2, "--prepare stops before writing or delivering looks");
  if (fromRun !== undefined && (!/^run-[\w.-]+$/u.test(fromRun) || !values.model)) throw new BatchRefusal(2, "--from-run run-<name> requires --model <writer id>");
  const { model, tag, prices } = lookModel(values.model, values.tag);
  const bb = process.env.WK_BB, fx = process.env.WK_FX;
  if (!fromRun && !bb) throw new BatchRefusal(2, "WK_BB is not set: the Browserbase wrapper script (Google is reached only through it)");
  if (!prepare && !fromRun) {
    if (!prices) throw new BatchRefusal(2, `${model}: no price list in tools/lib/looks-model.mjs (the report's cost is never guessed)`);
    if (model === lookModel().model) {
      if (!process.env.AI_GATEWAY_API_KEY) throw new BatchRefusal(2, "AI_GATEWAY_API_KEY is not set for DeepSeek");
    } else if (!fx) throw new BatchRefusal(2, "WK_FX is not set: the fx binary (signed in with `fx login vercel`)");
  }
  if (toPlaces) assertPlacesFolder(resolve(toPlaces));
  if (!refusalsFile) throw new BatchRefusal(2, "--build-refusals is required: the last build's error output (a plan listing a building that build refused is refused)");
  const refused = readBuildRefusals(resolve(refusalsFile));
  const steps = realSteps({ batch, bb, fx, model, tag, settleStreetMs: 9000, settleAerialMs: 11000 });
  // A previous run may still have a look on disk for a now rejected view.
  if (toPlaces) steps.deliver = (ids) => {
    for (const c of placeLooks({ batch, places: resolve(toPlaces), ids })) console.log(`${c.already ? "already there" : "copied"}: ${c.file}`);
  };
  const report = await runBatch({ batch, steps, prices, refused, prepare, fromRun });
  console.log(JSON.stringify(report, null, 1));
} catch (e) {
  if (/^ERR_PARSE_ARGS_/u.test(e.code)) e = new BatchRefusal(2, e.message);
  if (!(e instanceof BatchRefusal)) throw e;
  console.error(`REFUSED (exit ${e.code}): ${e.message}`);
  process.exit(e.code);
}
