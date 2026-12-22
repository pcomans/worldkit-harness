// The suspect finder (pipeline/suspects.mjs; docs/SUSPECTS.md) end to end on
// the synthetic world-tree place (tests/fixtures/world-place.mjs) with its
// street cut past the move limit far west: the real build, then the finder
// twice on its output (the same files, byte for byte); the failing spot
// found by the measuring signals alone; the bridge set apart by the
// declared stage, and the tunnel's face at the piece's mouth too (taller
// than the move the piece declares); the piece's cutting listed as
// explained by the piece, with its numbers, and ranked when no declaration
// explains it; the tree with suspect lists still the
// build's (a second build passes over them and keeps them); a rebuild
// over other terrain marks them stale; a hand edit refused.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { readGenerated } from "../pipeline/lib/world-tree.mjs";
import { EAST_CELL, squareDir, writeWorldPlace } from "./fixtures/world-place.mjs";
import { temporaryDir } from "./helpers.mjs";

const run = (script, args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL(`../pipeline/${script}`, import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
const files = (root) => {
  const out = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else out[relative(root, join(dir, entry.name))] = readFileSync(join(dir, entry.name), "utf8");
    }
  };
  walk(root);
  return out;
};
const STAGE = {
  format: "world-harness/stage", version: 1, judged: "the shapes of the ground, roads and structures", not_judged: ["surface colour"],
  known_missing: [
    { id: "bridges", text: "Bridges are not drawn.", covers: [{ kind: "structure_not_drawn", tag: "bridge", any_size: true }, { kind: "spot", tag: "bridge_end", up_to_m: 2 }, { kind: "spot", tag: "road_under_structure", up_to_m: 2 }] },
    { id: "tunnels", text: "Tunnels are not drawn.", covers: [{ kind: "structure_not_drawn", tag: "tunnel", any_size: true }, { kind: "spot", tag: "tunnel_mouth", up_to_m: 2 }] },
  ],
};

test("suspects.mjs end to end: lists in the tree, the same twice; a failing spot found by measurement alone; the stage sets apart what it declares; a declared move explains, --no-explain does not; the build keeps the lists; a hand edit refused", { timeout: 300_000 }, async () => {
  const dir = temporaryDir();
  const { place, selection: root } = writeWorldPlace(join(dir, "a"), { westCut: true });
  writeFileSync(join(root, "stage.json"), JSON.stringify(STAGE, null, 1));
  const out = join(dir, "a", "out");
  const built = await run("build-slice.mjs", [place, out, "--grade", `--start=${EAST_CELL}`]);
  assert.equal(built.code, 1, "the street cut past the limit fails the build");
  assert.match(built.output, /fails the build: road_moved_too_far:w10/u);

  const first = await run("suspects.mjs", [place, out]);
  assert.equal(first.code, 0, first.output);
  const once = files(root);
  const second = await run("suspects.mjs", [place, out]);
  assert.equal(second.code, 0);
  assert.deepEqual(files(root), once, "the same lists, byte for byte");

  const top = readGenerated(join(root, "suspects-summary.json"));
  assert.ok(top.families.known.measured.some((x) => x.id === "road_moved_too_far:w10"), "the build's failing spot, in its own family");
  assert.ok(top.families.ground.measured.some((x) => x.id === "ground_off_survey:w10"), "and measured off the survey there");
  assert.deepEqual(top.stage, STAGE);
  const flat = JSON.parse(readFileSync(join(out, "suspects.json"), "utf8"));
  const byId = Object.fromEntries(flat.suspects.map((x) => [x.id, x]));
  // The bridge w5 is drawn as a deck (docs/DECKS.md): not a structure left
  // undrawn; the decks' family flags it (a guess, needs design).
  assert.equal(byId["structure_not_drawn:w5"], undefined);
  assert.deepEqual([byId["deck_needs_design:w5"].flag, byId["deck_needs_design:w5"].family], [true, "decks"]);
  // The tunnel's face at the mouth the piece builds (13.9 m) is taller than
  // the move the piece declares (12 m): not explained by it; the stage's
  // tunnels set it apart, with its size.
  assert.deepEqual([byId["structure_not_drawn:w2"].class, byId["structure_not_drawn:w2"].known_missing], ["set_apart", "tunnels"]);
  assert.ok(byId["structure_not_drawn:w2"].size_m > 12);
  // Every suspect in its cell's list, with a look-at point and a coordinate pair.
  for (const x of flat.suspects) {
    const list = readGenerated(join(squareDir(root, x.cell), "suspects.json"));
    assert.ok([...list.ranked, ...list.explained, ...list.set_apart].some((y) => y.id === x.id), x.id);
    assert.match(x.look_at.location, /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/u);
  }

  // Signals 1 to 3 alone: the failing street found by measurement.
  const measured = await run("suspects.mjs", [place, out, "--signals=1,2,3"]);
  assert.equal(measured.code, 0);
  const alone = JSON.parse(readFileSync(join(out, "suspects.json"), "utf8"));
  assert.ok(alone.suspects.some((x) => x.id === "ground_off_survey:w10" && x.class === "ranked"));
  assert.ok(alone.suspects.every((x) => x.members.every((g) => g.signal !== 5)));
  // The piece's cutting: listed as explained by its declared move, with its
  // size; without the declaration, ranked.
  const cutting = (list, cls) => list.suspects.some((x) => x.class === cls && x.kind === "ground_step" && x.members.some((m) => m.look_at[0] > 160 && m.look_at[0] < 205 && m.size_m > 5));
  assert.ok(cutting(alone, "explained"), "explained, never dropped");
  const bare = await run("suspects.mjs", [place, out, "--signals=1,2,3", "--no-explain"]);
  assert.equal(bare.code, 0);
  assert.ok(cutting(JSON.parse(readFileSync(join(out, "suspects.json"), "utf8")), "ranked"), "the cutting's step");

  // Back to the full run; a second build over a tree with suspect lists:
  // no complaint about them, and they are kept as they were.
  await run("suspects.mjs", [place, out]);
  const withLists = files(root);
  cpSync(join(dir, "a"), join(dir, "b"), { recursive: true });
  const rebuilt = await run("build-slice.mjs", [join(dir, "b", "place.json"), join(dir, "b", "out"), "--grade", `--start=${EAST_CELL}`]);
  assert.equal(rebuilt.code, 1);
  assert.ok(!/not a file of the tree/u.test(rebuilt.output), rebuilt.output.slice(-2000));
  const after = files(join(dir, "b", "world/selections/world-test"));
  for (const [path, text] of Object.entries(withLists)) if (/suspects/u.test(path)) assert.equal(after[path], text, path);
  assert.equal((await run("world-lists.mjs", [join(dir, "b", "world/selections/world-test")])).code, 0);

  // A rebuild over other terrain (the mound far west gone): another build.
  // The build marks the lists the finder wrote for the first one stale, at
  // the top of every summary and on their lines.
  const other = writeWorldPlace(join(dir, "other"));
  cpSync(join(dir, "other", "terrain.tif"), join(dir, "a", "terrain.tif"));
  const rebuiltOther = await run("build-slice.mjs", [place, join(dir, "a", "out3"), "--grade", `--start=${EAST_CELL}`]);
  assert.ok(other.root && rebuiltOther.output.length > 0);
  // The build says so on its console, and each cell's own list says so at
  // its top.
  assert.match(rebuiltOther.output, /cell suspect lists? (is|are) from an older build, now marked STALE: .*run the finder/u);
  const staleCell = readGenerated(join(squareDir(root, EAST_CELL), "suspects.json"));
  assert.ok(staleCell.stale?.current_build);
  assert.match(readFileSync(join(squareDir(root, EAST_CELL), "suspects.md"), "utf8"), /^<!--[^\n]*-->\n# Suspects in cell [^\n]*\n\n\*\*STALE: this suspect list is from an older build/u);
  const staleTop = readGenerated(join(root, "suspects-summary.json"));
  assert.ok(staleTop.stale_cells?.length > 0, JSON.stringify(staleTop.stale_cells));
  assert.notEqual(staleTop.build, readGenerated(join(squareDir(root, EAST_CELL), "suspects.json")).build);
  assert.match(readFileSync(join(root, "suspects-summary.md"), "utf8"), /\*\*STALE: these suspect lists are from an older build; run the finder/u);
  assert.match(readFileSync(join(root, "suspects-summary.md"), "utf8"), /STALE \(an older build\)/u);
  // The finder run on the new build: current again.
  assert.equal((await run("suspects.mjs", [place, join(dir, "a", "out3")])).code, 0);
  assert.equal(readGenerated(join(root, "suspects-summary.json")).stale_cells, undefined);
  assert.equal(readGenerated(join(squareDir(root, EAST_CELL), "suspects.json")).stale, undefined, "the cell's list current again");

  // A cell's suspects.md edited by hand: the finder names it, leaves it, exits 1.
  const md = join(squareDir(root, EAST_CELL), "suspects.md");
  writeFileSync(md, `${readFileSync(md, "utf8")}\nmy note\n`);
  const edited = await run("suspects.mjs", [place, join(dir, "a", "out3")]);
  assert.equal(edited.code, 1);
  assert.match(edited.output, /suspects\.md was edited by hand/u);
  assert.match(readFileSync(md, "utf8"), /my note/u);
});
