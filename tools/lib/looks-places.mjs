// Copies a finished batch's looks onto a places branch (PHP-369): bundles/<id>/look.json to
// <places>/world/world/<square>/buildings/<map key>/look.json, the square the smallest holding the outline
// (docs/BUILDINGS.md, Where files live; the outline is the bundle's joined ring, in the frame of the joined place).
// Every target is checked before anything is written, and the write is all or nothing: files are staged beside their
// targets, then renamed in; a failure part way removes what was renamed in and restores what was replaced, and refuses.
// Refused by name (BatchRefusal, exit 2): a places folder of another place (origin differs), a differing look already
// there (unless the building's plan entry says "replaces_landed": true, a re-ask; that flag with no landed look is
// refused too), a building.json for the key in any square, a look in another square. An identical look is a no-op.
// The build and review of the branch are separate (docs/LOOKS.md).
import { writeFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { createProjection } from "../../pipeline/lib/projection.mjs";
import { buildingFolderOf, cellsTouched, commonSquare } from "../../pipeline/lib/world-tree.mjs";
import { BatchRefusal, readPlan } from "./looks-batch.mjs";

const refuse = (message) => { throw new BatchRefusal(2, message); };

/** Refuses a folder that is not a places folder (world/place.json and world/world/). */
export function assertPlacesFolder(places) {
  if (!existsSync(join(places, "world/place.json")) || !existsSync(join(places, "world/world"))) refuse(`${places}: not a places folder (world/place.json and world/world/ expected)`);
}

function* walk(dir) {
  for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) yield* walk(p); else yield p; }
}

export function placeLooks({ batch, places, ids, rename = renameSync }) {
  assertPlacesFolder(places);
  const tree = join(places, "world/world");
  const origin = JSON.parse(readFileSync(join(batch, "inputs/joined-place.json"), "utf8")).origin;
  const placeOrigin = JSON.parse(readFileSync(join(places, "world/place.json"), "utf8")).origin;
  if (!placeOrigin || placeOrigin.lon !== origin.lon || placeOrigin.lat !== origin.lat) {
    refuse(`${places}: a places folder of another place: its world/place.json origin ${JSON.stringify(placeOrigin)} is not the batch's inputs/joined-place.json origin ${JSON.stringify(origin)}`);
  }
  const projection = createProjection(origin);
  const entries = new Map(readPlan(batch).map((b) => [b.id, b]));
  const looks = new Map(), buildingFiles = new Map(); // map key -> files already in the tree (building files: building.json or member.json)
  for (const f of walk(tree)) {
    const name = f.split("/").at(-1), key = f.split("/").at(-2);
    if (name === "look.json") looks.set(key, [...(looks.get(key) ?? []), f]);
    if (name === "building.json" || name === "member.json") buildingFiles.set(key, [...(buildingFiles.get(key) ?? []), f]);
  }
  const plan = ids.map((id) => {
    const src = join(batch, "bundles", id, "look.json");
    if (!existsSync(src)) refuse(`${id}: no bundles/${id}/look.json to copy`);
    const key = JSON.parse(readFileSync(src, "utf8")).key.map_id;
    if (entries.get(id) && entries.get(id).key !== key) refuse(`${id}: look.json is for ${key} but the plan says ${entries.get(id).key}`);
    const ring = JSON.parse(readFileSync(join(batch, "bundles", id, "joined-ring.json"), "utf8"));
    const cells = cellsTouched(projection,{rings:[ring]});
    const folder = join(tree, buildingFolderOf(commonSquare(cells), key));
    const coverage = join(folder,"coverage.json");
    const present = existsSync(coverage);
    if (present && (cells.length === 1 || JSON.stringify(JSON.parse(readFileSync(coverage))) !== JSON.stringify(cells)))
      refuse(coverage + ": coverage differs from the joined outline");
    const dest = join(folder, "look.json");
    for (const f of buildingFiles.get(key) ?? []) {
      const file = f.split("/").at(-1);
      refuse(dirname(f) === folder ? `${key}: ${relative(places, folder)} holds a ${file} (a folder holds one of building.json, look.json and member.json)` : `${key}: has a ${file} in another square: ${relative(places, f)}`);
    }
    const elsewhere = (looks.get(key) ?? []).filter((f) => f !== dest);
    if (elsewhere.length) refuse(`${key}: has a look in another square: ${elsewhere.map((f) => relative(places, f)).join(", ")} (one look a building)`);
    const landed = existsSync(dest), same = landed && readFileSync(dest).equals(readFileSync(src));
    const replaces = entries.get(id)?.replaces_landed === true;
    if (replaces && !landed) refuse(`${id}: replaces_landed is set but ${key} has no landed look at ${relative(places, dest)}`);
    if (landed && !same && !replaces) refuse(`${key}: ${relative(places, dest)} already has a look.json that differs; a re-ask replaces it only when the building's plan entry says "replaces_landed": true`);
    const membership = cells.length > 1 && !present ? { dest: coverage, content: JSON.stringify(cells)+"\n", folder } : null;
    return { id, key, src, dest, folder, membership, file: relative(places, dest), already: same, replaced: landed && !same };
  });
  // Write: stage every file beside its target, then rename them in; on any failure undo all of it.
  const madeDirs = [], staged = [], done = []; // done: { dest, backup|null }
  const mkdirs = (dir) => { if (existsSync(dir)) return; mkdirs(dirname(dir)); mkdirSync(dir); madeDirs.push(dir); };
  try {
    const writes = plan.flatMap(p => [p.membership, p.already ? null : p].filter(Boolean));
    for (const p of writes) {
      mkdirs(p.folder);
      const path = p.dest + ".staging";
      if (p.content) writeFileSync(path,p.content,{flag:"wx"});
      else copyFileSync(p.src,path);
      staged.push(path);
    }
    for (const p of writes) {
      const backup = p.replaced ? `${p.dest}.backup` : null;
      if (backup) rename(p.dest, backup);
      try { rename(`${p.dest}.staging`, p.dest); } catch (e) { if (backup) rename(backup, p.dest); throw e; }
      done.push({ dest: p.dest, backup });
    }
    for (const d of done) if (d.backup) rmSync(d.backup, { force: true });
  } catch (e) {
    for (const d of done.reverse()) { if (d.backup) renameSync(d.backup, d.dest); else rmSync(d.dest, { force: true }); }
    for (const f of staged) rmSync(f, { force: true });
    for (const dir of madeDirs.reverse()) { try { rmdirSync(dir); } catch { /* not empty: not ours */ } }
    refuse(`write failed (${e.message}); nothing is left behind: the set was rolled back`);
  }
  return plan.map(({ id, key, file, already, replaced }) => ({ id, key, file, already, replaced }));
}
