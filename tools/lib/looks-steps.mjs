// The real steps of a looks batch, wired for tools/lib/looks-batch.mjs's runBatch (PHP-369). The command passes the
// production settle times; a test passes zeros with a fake wrapper and a fake fx (no Browserbase, no model call).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { captureAerial } from "./looks-aerial.mjs";
import { captureStreet } from "./looks-capture.mjs";
import { catalogueMismatch, clearReference } from "./looks-prompt.mjs";
import { gatewayFanOut } from "./looks-gateway.mjs";
import { lookModel } from "./looks-model.mjs";
import { fanOut } from "./looks-fanout.mjs";
import { BatchRefusal, readPlan } from "./looks-batch.mjs";

export const HARNESS = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

// A capture can survive a partial bundle copy. Check the actual writer inputs,
// including the marked JPEG rather than the original camera image.
function checkBundle(batch, id, key) {
  const dir = join(batch, "bundles", id);
  const refuse = (why) => { throw new BatchRefusal(2, `${dir}: ${why}`); };
  const read = (name) => {
    try { return readFileSync(join(dir, name)); }
    catch (e) { refuse(`cannot read ${name}: ${e.message}`); }
  };
  const raw = read("manifest.json");
  let manifest;
  try { manifest = JSON.parse(raw); }
  catch (e) { refuse(`invalid manifest.json: ${e.message}`); }
  if (manifest?.id !== id || manifest.key !== key) refuse(`manifest.json does not match the plan for ${id} (${key})`);
  const mismatch = catalogueMismatch(manifest);
  if (mismatch) refuse(mismatch);
  if (!Array.isArray(manifest.photos) || !manifest.photos.length) refuse("manifest.json lists no street photos");
  const check = (name, hash) => {
    if (createHash("sha256").update(read(name)).digest("hex") !== hash) refuse(`${name} does not match manifest.json`);
  };
  for (const photo of manifest.photos) {
    if (typeof photo?.file !== "string" || !photo.file.endsWith(".jpg") || photo.file.includes("/") || photo.path !== `photos/${photo.file}`) refuse("invalid street photo path in manifest.json");
    check(photo.path, photo.mark?.marked_sha256);
  }
  for (const name of ["aerial.jpg", "plan.png"]) check(name, manifest.files?.[name]);
}

export function realSteps({ batch, bb, fx, model, tag, settleStreetMs, settleAerialMs, challengeMs, sessions = 5 }) {
  return {
    capture: () => captureStreet({ batch, bb, settleMs: settleStreetMs, challengeMs, sessions }),
    aerial: (ids) => captureAerial({ batch, bb, settleMs: settleAerialMs, challengeMs, sessions, only: ids }),
    bundles: async (ids) => {
      const todo = ids.filter((id) => !existsSync(join(batch, "bundles", id, "manifest.json")) && !existsSync(join(batch, "bundles", id, "no-look.json")));
      if (todo.length) execFileSync("node", [join(HARNESS, "tools/looks-make.mjs"), batch, ...todo], { stdio: "inherit" });
      const keys = new Map(readPlan(batch).map(({ id, key }) => [id, key]));
      for (const id of ids) {
        if (!existsSync(join(batch, "bundles", id, "no-look.json"))) checkBundle(batch, id, keys.get(id));
      }
    },
    fanOut: (ids) => (model === lookModel().model ? gatewayFanOut : fanOut)({ batch, harness: HARNESS, fx, model, tag, ids }),
    write: async (id, run) => {
      const checked = execFileSync("node", [join(HARNESS, "tools/looks-check.mjs"), batch, id, run, "--model", model, "--write"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
      const result = JSON.parse(checked);
      return { written: result.valid && clearReference(result.shows) && existsSync(join(batch, "bundles", id, "look.json")) };
    },
  };
}
