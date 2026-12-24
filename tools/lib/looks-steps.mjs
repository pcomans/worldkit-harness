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
function checkBundle(batch, id, key, fromRun) {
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
  for (const name of ["aerial.jpg", "plan.png", "fixed.json"]) check(name, manifest.files?.[name]);
  if (fromRun && existsSync(join(dir, fromRun, "record.json"))) {
    const record = JSON.parse(read(join(fromRun, "record.json")));
    if (record.package_manifest_sha256 !== createHash("sha256").update(raw).digest("hex"))
      refuse(`manifest.json changed since ${fromRun} was checked. Review the evidence and use a fresh run.`);
  }
}

export function realSteps({ batch, bb, fx, model, tag, settleStreetMs, settleAerialMs, challengeMs, sessions = 5 }) {
  function check(id, run, ...flags) {
    const checked = execFileSync(process.execPath, [join(HARNESS, "tools/looks-check.mjs"), batch, id, run, "--model", model, ...flags], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    return JSON.parse(checked);
  }
  return {
    capture: () => captureStreet({ batch, bb, settleMs: settleStreetMs, challengeMs, sessions }),
    aerial: (ids) => captureAerial({ batch, bb, settleMs: settleAerialMs, challengeMs, sessions, only: ids }),
    bundles: async (ids, fromRun) => {
      const todo = ids.filter((id) => !existsSync(join(batch, "bundles", id, "manifest.json")) && !existsSync(join(batch, "bundles", id, "no-look.json")));
      if (fromRun && todo.length) throw new BatchRefusal(2, `missing bundles for ${todo.join(", ")}: run --prepare first`);
      if (todo.length) execFileSync("node", [join(HARNESS, "tools/looks-make.mjs"), batch, ...todo], { stdio: "inherit" });
      const keys = new Map(readPlan(batch).map(({ id, key }) => [id, key]));
      for (const id of ids) {
        if (!existsSync(join(batch, "bundles", id, "no-look.json"))) checkBundle(batch, id, keys.get(id), fromRun);
      }
    },
    fanOut: (ids, run) => {
      if (!run) return (model === lookModel().model ? gatewayFanOut : fanOut)({ batch, harness: HARNESS, fx, model, tag, ids });
      const results = ids.map(id => {
        const dir = join(batch, "bundles", id, run);
        if (!existsSync(dir)) throw new BatchRefusal(2, `${dir}: no local answers`);
        const { valid, problems, shows, preview } = check(id, run);
        if (preview?.error) throw new BatchRefusal(2, `${id}: preview: ${preview.error}`);
        return { id, run, valid, problems, shows_building: shows };
      });
      return { results };
    },
    write: async (id, run) => {
      const result = check(id, run, "--write");
      return { written: result.valid && clearReference(result.shows) && existsSync(join(batch, "bundles", id, "look.json")) };
    },
  };
}
