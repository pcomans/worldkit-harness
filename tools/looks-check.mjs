// [Building looks] Checks one run's answer for a building and assembles its look.
//
// Checks one run of a looks batch's bundle and, if it reads, assembles the look:
//   node tools/looks-check.mjs <batch folder> <id> <run-N> --model <the writer's model id> [--write]
// 1. bundles/<id>/<run>/answer.json and basis.json: strict JSON, no FILL, the extra fields (shows_building, photos (each
//    usable or too_little; nothing rests on a too_little one, and all too_little means shows_building "no"), summary "Seen in:",
//    confidence, basis per answer: photo names, "none" exactly for cannot_tell, "same_as_body" exactly for it).
// 2. The look: fixed.json (made by the bundle maker, never by the writer) + written (model as the writer states it: claimed,
//    not returned by an API; date; this harness's catalogue; run_record = sha256 of the run record) + one part, read by readLook.
// 3. Run the build's fit and geometry on the joined map and selected survey. Batches have no graded terrain.
// Writes <run>/check.json; with --write, a valid look and shows_building "yes", also bundles/<id>/look.json.
// The catalogue and readers are this checkout's own.
import { previewLook } from "./lib/looks-geometry.mjs";
import { readLook, CATALOGUE } from "../pipeline/lib/look-file.mjs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { catalogueMismatch, clearReference, writerPrompt } from "./lib/looks-prompt.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = args.includes("--write") ? "--write" : null;
const mi = args.indexOf("--model");
const MODEL = mi < 0 ? null : args[mi + 1];
const [batchArg, id, run] = args.filter((a, k) => !a.startsWith("--") && (mi < 0 || k !== mi + 1));
const W = fileURLToPath(new URL("..", import.meta.url));
const ROOT = batchArg;
const RUNS = `${ROOT}/bundles`;
const dir = `${RUNS}/${id}/${run}`;
const pkg = `${RUNS}/${id}`;
if (!batchArg || !id || !run) throw new Error("usage: node tools/looks-check.mjs <batch folder> <id> <run-N> --model <writer model id> [--write]");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const problems = [];
const result = { id, run, problems };
const strict = (f) => { try { return JSON.parse(readFileSync(`${dir}/${f}`, "utf8")); } catch (e) { problems.push(`${f}: ${existsSync(`${dir}/${f}`) ? `not strict JSON: ${e.message}` : "missing"}`); return null; } };
const answer = strict("answer.json");
const basis = strict("basis.json");
const manifest = JSON.parse(readFileSync(`${pkg}/manifest.json`, "utf8"));
const mismatch = catalogueMismatch(manifest);
if (mismatch) {
  problems.push(mismatch);
  result.valid = false;
  writeFileSync(join(dir, "check.json"), JSON.stringify(result, null, 1) + "\n");
  console.log(JSON.stringify(result));
  process.exit(0);
}
const photoNames = new Set(manifest.photos.map((p) => p.file));
const refusedPhotos = new Set(); // the photos the writer refused (answer.photos "too_little")
// Catalogue 1.3: roof_material and roof_colour rest on the bundle's aerial.jpg alone (manifest.aerial, made by make.mjs);
// a bundle without one answers them cannot_tell.
const ROOF = ["roof_material", "roof_colour"];
const aerialFile = manifest.aerial?.file ?? null;
for (const [f, o] of [["answer.json", answer], ["basis.json", basis]]) if (o && JSON.stringify(o).includes('"FILL"')) problems.push(`${f}: "FILL" left`);

let look = null;
if (answer) {
  const extra = Object.keys(answer).filter((k) => !["shows_building", "photos", "summary", "confidence", "answers", "second_part_details"].includes(k));
  if (extra.length) problems.push(`answer.json: unknown field ${extra.join(", ")}`);
  const sb = answer.shows_building;
  if (!sb || !["yes", "partly", "no"].includes(sb.answer) || typeof sb.why !== "string" || !sb.why.trim()) problems.push(`answer.json: shows_building is not { answer: yes|partly|no, why: text }`);
  result.shows_building = sb ?? null;
  // photos (PHP-373): the writer's word on each photo, "usable" or "too_little" (it does not show enough of the marked
  // building to describe it). A refused photo is recorded as refused; nothing in the answer may rest on it, and with every
  // photo refused the building has no look (shows_building "no", so no look is written).
  const ph = answer.photos;
  if (!ph || typeof ph !== "object" || Array.isArray(ph)) problems.push("answer.json: photos is not { <photo file>: usable|too_little } for every photo");
  else {
    const named = Object.keys(ph);
    const missingP = [...photoNames].filter((f) => !named.includes(f)), unknownP = named.filter((f) => !photoNames.has(f)), badV = named.filter((f) => !["usable", "too_little"].includes(ph[f]));
    if (missingP.length) problems.push(`answer.json: photos has no word on ${missingP.join(", ")}`);
    if (unknownP.length) problems.push(`answer.json: photos names ${unknownP.join(", ")}, not photos of this package`);
    if (badV.length) problems.push(`answer.json: photos ${badV.map((f) => `${f}: ${JSON.stringify(ph[f])}`).join(", ")}: not "usable" or "too_little"`);
    for (const f of named) if (ph[f] === "too_little") refusedPhotos.add(f);
    result.refused_photos = [...refusedPhotos].sort();
    if (photoNames.size && refusedPhotos.size === photoNames.size && sb?.answer !== "no") problems.push(`answer.json: every photo is too_little, so shows_building must be "no" (it is ${JSON.stringify(sb?.answer)}): no look rests on a refused photo`);
  }
  const m = /^Seen in:\s*(.*?)\.\s/su.exec(answer.summary ?? "");
  if (!m) problems.push('answer.json: summary does not start "Seen in: <files>. <sentence>"');
  else {
    const named = m[1].trim() === "none" ? [] : m[1].split(/,\s*|\s+and\s+/u).map((s) => s.trim()).filter(Boolean);
    const bad = named.filter((x) => !photoNames.has(x));
    if (bad.length) problems.push(`answer.json: summary names ${bad.join(", ")}, not photos of this package`);
    const refusedNamed = named.filter((x) => refusedPhotos.has(x));
    if (refusedNamed.length) problems.push(`answer.json: summary's Seen in names ${refusedNamed.join(", ")}, which photos refused (too_little)`);
    result.views_used = named;
  }
  const written = { model: "PENDING", date: "2026-11-30", catalogue: CATALOGUE.version, run_record: "PENDING" };
  if (!MODEL) problems.push("--model <writer model id> not given: written.model cannot be filled");
  if (!existsSync(`${dir}/record.json`) && MODEL && answer && basis) {
    const request = existsSync(`${dir}/request.json`) ? JSON.parse(readFileSync(`${dir}/request.json`)) : null;
    const gateway = existsSync(join(dir,"gateway.json")) ? readFileSync(join(dir,"gateway.json")) : null;
    const record = { kind: "look", catalogue: CATALOGUE.version, harness_head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: W, encoding: "utf8" }).trim(), written_by: MODEL, model_source: gateway ? "Vercel AI Gateway response sha256:" + sha(gateway) : "stated by the writer (subscription session, no API): claimed", finished: new Date().toISOString(),
      prompt_md_sha256: request?.prompt_md_sha256 ?? writerPrompt(W).sha256, catalogue_md_sha256: sha(readFileSync(`${pkg}/catalogue.md`)), package_manifest_sha256: sha(readFileSync(`${pkg}/manifest.json`)),
      outputs: { answer: { sha256: sha(readFileSync(`${dir}/answer.json`)) }, basis: { sha256: sha(readFileSync(`${dir}/basis.json`)) } } };
    writeFileSync(`${dir}/record.json`, `${JSON.stringify(record, null, 1)}\n`);
  }
  const rec = existsSync(`${dir}/record.json`) ? readFileSync(`${dir}/record.json`) : null;
  if (rec) {
    const r = JSON.parse(rec);
    if (MODEL && r.written_by !== MODEL) problems.push(`record.json: written_by ${r.written_by}, --model ${MODEL}`);
    written.model = r.written_by;
    written.date = r.finished.slice(0, 10);
    written.run_record = `sha256:${sha(rec)}`;
    if (r.outputs.answer.sha256 !== sha(readFileSync(`${dir}/answer.json`))) problems.push("answer.json changed since record.json was written");
    if (r.outputs.basis.sha256 !== sha(readFileSync(`${dir}/basis.json`))) problems.push("basis.json changed since record.json was written");
    if (r.catalogue !== CATALOGUE.version) problems.push(`record.json: catalogue ${r.catalogue}, the harness's is ${CATALOGUE.version}`);
  } else problems.push("record.json: missing, so written cannot be filled");
  const fixed = JSON.parse(readFileSync(`${pkg}/fixed.json`, "utf8"));
  const part = { id: "whole", covers: "outline", answers: answer.answers, ...(answer.second_part_details !== undefined ? { second_part_details: answer.second_part_details } : {}), ...(answer.confidence !== undefined ? { confidence: answer.confidence } : {}), ...(answer.summary !== undefined ? { summary: answer.summary } : {}) };
  look = { format: fixed.format, version: fixed.version, key: fixed.key, written, fit: fixed.fit, seen_faces: fixed.seen_faces, parts: [part] };
  // readLook on the look as it would be stored (with a stand-in written while the record is missing, so the
  // answers are still read; a missing record stays a problem above).
  const probe = rec ? look : { ...look, written: { ...written, model: "stand-in", run_record: `sha256:${"ab".repeat(32)}` } };
  try {
    const read = readLook(probe, `${id}/${run}`);
    result.reads = true;
    result.requests = read.requests;
    result.not_drawn_walls = read.not_drawn;
    // answers seen vs cannot_tell
    let seen = 0, unseen = 0, same = 0;
    for (const [k, v] of Object.entries(read.part.answers)) {
      const list = CATALOGUE.parameters.find((p) => p.id === k)?.zones?.length === 3 ? Object.values(v) : [v];
      for (const a of list) { if (a.pick[0] === "cannot_tell") unseen += 1; else if (a.pick[0] === "same_as_body") same += 1; else seen += 1; }
    }
    result.answers = { on_photos: seen, cannot_tell: unseen, same_as_body: same };
  } catch (e) { result.reads = false; problems.push(`readLook: ${e.message}`); }
}
if (answer?.answers && basis) {
  for (const p of CATALOGUE.parameters) {
    const zoned = p.zones && p.zones.length === 3;
    for (const z of zoned ? p.zones : [null]) {
      const a = zoned ? answer.answers[p.id]?.[z] : answer.answers[p.id];
      const b = zoned ? basis[p.id]?.[z] : basis[p.id];
      const at = `basis.json: ${p.id}${z ? `.${z}` : ""}`;
      if (typeof b !== "string") { problems.push(`${at}: not given`); continue; }
      const pick = a?.pick?.[0];
      if (ROOF.includes(p.id)) {
        if (pick === "cannot_tell" ? b !== "none" : b !== aerialFile) problems.push(`${at}: "${b}" with the pick ${JSON.stringify(a?.pick)} (the roof rests on ${aerialFile ?? "no aerial: cannot_tell, \"none\""} alone; "none" exactly for cannot_tell)`);
        continue;
      }
      if (pick === "cannot_tell" ? b !== "none" : b === "none") problems.push(`${at}: "${b}" with the pick ${JSON.stringify(a?.pick)} ("none" exactly for cannot_tell)`);
      else if (pick === "same_as_body" ? b !== "same_as_body" : b === "same_as_body") problems.push(`${at}: "${b}" with the pick ${JSON.stringify(a?.pick)}`);
      else if (!["none", "same_as_body"].includes(b)) {
        const shape = p.id === "roof_shape" || p.id === "ridge_axis";
        const bad = b.split(/,\s*/u).map((s) => s.trim()).filter((x) => !photoNames.has(x) && !(shape && x === aerialFile));
        if (bad.length) problems.push(`${at}: names ${bad.join(", ")}, not photos of this package`);
        const refusedNamed = b.split(/,\s*/u).map((x) => x.trim()).filter((x) => refusedPhotos.has(x));
        if (refusedNamed.length) problems.push(`${at}: rests on ${refusedNamed.join(", ")}, which photos refused (too_little)`);
      }
    }
  }
  const extra = Object.keys(basis).filter((k) => !CATALOGUE.parameters.some((p) => p.id === k));
  if (extra.length) problems.push(`basis.json: unknown entries ${extra.join(", ")}`);
}

// Only a readable look with clear references needs a geometry preview.
const clear = clearReference(result.shows_building?.answer);
if (result.reads && clear && !problems.length) {
  try {
    const { generated: out, roof, ground } = previewLook(join(ROOT, "inputs"), manifest.key, look);
    const r = out.report;
    const pieces = r.parts?.map(p => p.report) ?? [r];
    const counts = {};
    for (const piece of pieces) for (const [name, n] of Object.entries(piece.counts)) counts[name] = (counts[name] ?? 0) + n;
    result.preview_height = out.massing.height;
    result.preview = {
      with_neighbours: true, roof, ground, counts, tiers: pieces.flatMap(p => p.tiers),
      openings: r.openings.length, triangles: r.triangles, storeys: Math.max(...pieces.map(p => p.storeys.length)),
      honoured: r.honoured.length, honoured_by_rule: r.honoured.filter(x => String(x.ev).startsWith("guess")).length,
      not_drawn: r.not_drawn.map(x => `${x.param}${x.zone ? "." + x.zone : ""}=${x.value}`),
      listed: r.listed.map(x => `${x.what}: ${x.reason}`.slice(0, 200)), volumes: out.solids.length,
    };
  } catch (e) {
    // A writer can revise an answer, but cannot repair the map or the build.
    result.preview = { error: e.message };
  }
}
result.valid = problems.length === 0 && !result.preview?.error;
writeFileSync(`${dir}/check.json`, `${JSON.stringify(result, null, 1)}\n`);
if (flag === "--write" && result.valid && clear) {
  readLook(look, `${id}/look.json`);
  writeFileSync(`${RUNS}/${id}/look.json`, `${JSON.stringify(look, null, 1)}\n`);
  result.written = `${RUNS}/${id}/look.json`;
}
console.log(JSON.stringify({ id, run, valid: result.valid, reads: result.reads ?? false, shows: result.shows_building?.answer, refused_photos: result.refused_photos, answers: result.answers, preview: result.preview && { counts: result.preview.counts, openings: result.preview.openings, triangles: result.preview.triangles, ground: result.preview.ground, error: result.preview.error, nb: result.preview.with_neighbours }, problems }));
