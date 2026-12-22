#!/usr/bin/env node
// [Building looks] Runs a whole looks batch: the plan in, a look per building out.
//
// One command for a looks batch: the plan in, a look per building out, no agent watching.
//   node tools/looks-batch.mjs <batch folder> [--model deepseek/deepseek-v4.1-flash] [--tag deepseek-v4.1-flash] [--to-places <places worktree>] --build-refusals <the last build's error output>
// The batch folder (in the data folder, never in the repository) holds plan/batch.json from the place's own selection,
// plan/osm/, inputs/ (docs: tools/looks-make.mjs); the command writes captures/, bundles/<id>/look.json and report.json.
// Needs --build-refusals (the last build's error output) and WK_BB (the Browserbase wrapper script) and AI_GATEWAY_API_KEY (or WK_FX for a Kimi run). A missing credential
// refuses before anything runs. Exit 0: done; 2: refused (reason on stderr); 3: Google or the capture stopped it.
// The steps skip what is on disk, so a rerun after a refusal resumes. Steps and refusals: tools/lib/looks-batch.mjs.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { BatchRefusal, readBuildRefusals, runBatch } from "./lib/looks-batch.mjs";
import { assertPlacesFolder, placeLooks } from "./lib/looks-places.mjs";
import { realSteps } from "./lib/looks-steps.mjs";
import { lookModel } from "./lib/looks-model.mjs";

const args = process.argv.slice(2);
const flag = (k, d) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const batch = positional[0] && resolve(positional[0]);
const { model, tag, prices } = lookModel(flag("model"), flag("tag"));
const toPlaces = flag("to-places", null), refusalsFile = flag("build-refusals", null);

try {
  if (!batch || !existsSync(batch)) throw new BatchRefusal(2, "usage: node tools/looks-batch.mjs <batch folder> [--model <id>] [--tag <tag>]");
  const bb = process.env.WK_BB, fx = process.env.WK_FX;
  if (!bb) throw new BatchRefusal(2, "WK_BB is not set: the Browserbase wrapper script (Google is reached only through it)");
  if (!prices) throw new BatchRefusal(2, `${model}: no price list in tools/lib/looks-model.mjs (the report's cost is never guessed)`);
  if (model === lookModel().model) {
    if (!process.env.AI_GATEWAY_API_KEY) throw new BatchRefusal(2, "AI_GATEWAY_API_KEY is not set for DeepSeek");
  } else if (!fx) throw new BatchRefusal(2, "WK_FX is not set: the fx binary (signed in with `fx login vercel`)");
  if (toPlaces) assertPlacesFolder(resolve(toPlaces));
  if (!refusalsFile) throw new BatchRefusal(2, "--build-refusals is required: the last build's error output (a plan listing a building that build refused is refused)");
  const refused = readBuildRefusals(resolve(refusalsFile));
  const steps = realSteps({ batch, bb, fx, model, tag, settleStreetMs: 9000, settleAerialMs: 11000 });
  // A previous run may still have a look on disk for a now rejected view.
  if (toPlaces) steps.deliver = (ids) => {
    for (const c of placeLooks({ batch, places: resolve(toPlaces), ids })) console.log(`${c.already ? "already there" : "copied"}: ${c.file}`);
  };
  const report = await runBatch({ batch, steps, prices, refused });
  console.log(JSON.stringify(report, null, 1));
} catch (e) {
  if (!(e instanceof BatchRefusal)) throw e;
  console.error(`REFUSED (exit ${e.code}): ${e.message}`);
  process.exit(e.code);
}
