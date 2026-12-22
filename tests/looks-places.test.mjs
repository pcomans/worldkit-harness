// Copying a finished batch's looks onto a places branch (PHP-369): <places>/world/world/<square>/buildings/<map key>/look.json,
// the square the smallest holding the outline (docs/BUILDINGS.md, Where files live). Made-up place and made-up places folder.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { buildingFolderOf, squareOfPoints } from "../pipeline/lib/world-tree.mjs";
import { BatchRefusal } from "../tools/lib/looks-batch.mjs";
import { placeLooks } from "../tools/lib/looks-places.mjs";

function* walkFiles(d) { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) yield* walkFiles(p); else yield p; } }
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof BatchRefusal && e.code === 2 && re.test(e.message), `expected a BatchRefusal ${re}`);

const ORIGIN = { lon: 0.5, lat: 0.5 };
const RING = [[0, 0], [30, 0], [30, 20], [0, 20]]; // plan metres in the joined frame (made up)

function made(ids = ["t1"], planOver = {}) {
  const dir = mkdtempSync(join(tmpdir(), "worldkit-looks-places-"));
  const batch = join(dir, "batch"), places = join(dir, "places");
  mkdirSync(join(places, "world/world"), { recursive: true });
  writeFileSync(join(places, "world/place.json"), JSON.stringify({ origin: ORIGIN }));
  mkdirSync(join(batch, "inputs"), { recursive: true });
  writeFileSync(join(batch, "inputs/joined-place.json"), JSON.stringify({ origin: ORIGIN }));
  ids.forEach((id, i) => {
    const d = join(batch, "bundles", id); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "look.json"), JSON.stringify({ key: { map_id: `w${100 + i}` }, parts: [] }));
    writeFileSync(join(d, "joined-ring.json"), JSON.stringify(RING.map(([x, y]) => [x + i * 50, y])));
  });
  mkdirSync(join(batch, "plan"), { recursive: true });
  writeFileSync(join(batch, "plan/batch.json"), JSON.stringify(ids.map((id, i) => ({ id, key: `w${100 + i}`, views: [{ id: `${id}-s1` }], ...(planOver[id] ?? {}) }))));
  return { batch, places, ids };
}
const expected = (i) => { const sq = squareOfPoints(createProjection(ORIGIN), RING.map(([x, y]) => [x + i * 50, y])); return `world/world/${buildingFolderOf(sq, `w${100 + i}`)}/look.json`; };

test("each finished look is copied to its square's buildings/<map key>/look.json under world/world", () => {
  const m = made(["t1", "t2"]);
  const copied = placeLooks({ batch: m.batch, places: m.places, ids: m.ids });
  assert.deepEqual(copied.map((c) => c.file), [expected(0), expected(1)]);
  for (const c of copied) assert.equal(JSON.parse(readFileSync(join(m.places, c.file), "utf8")).key.map_id, c.key);
  assert.match(copied[0].file, /^world\/world\/16\/\d+\/\d+\/buildings\/w100\/look\.json$/);
});

test("a places folder without world/world, or a building with no look.json, is refused naming it; nothing is copied", () => {
  const m = made(["t1", "t2"]);
  refuses(() => placeLooks({ batch: m.batch, places: join(m.batch, "nope"), ids: m.ids }), /not a places folder/);
  refuses(() => placeLooks({ batch: m.batch, places: m.places, ids: ["t1", "t9"] }), /t9: no bundles\/t9\/look\.json/);
  assert.ok(!existsSync(join(m.places, expected(0))), "t1 was not copied either: all or nothing");
});

test("a building that already has a different look there, or a building.json in its folder, or a look in another square, is refused", () => {
  const m = made(["t1"]);
  const dest = join(m.places, expected(0));
  mkdirSync(join(dest, ".."), { recursive: true }); writeFileSync(dest, "{\"older\":true}");
  refuses(() => placeLooks({ batch: m.batch, places: m.places, ids: m.ids }), /w100: .* already has a look.json that differs.*replaces_landed/);
  const m2 = made(["t1"]);
  const d2 = join(m2.places, expected(0), ".."); mkdirSync(d2, { recursive: true }); writeFileSync(join(d2, "building.json"), "{}");
  refuses(() => placeLooks({ batch: m2.batch, places: m2.places, ids: m2.ids }), /w100: .* holds a building\.json/);
  const m4 = made(["t1"]);
  const d4 = join(m4.places, expected(0), ".."); mkdirSync(d4, { recursive: true }); writeFileSync(join(d4, "member.json"), "{}");
  refuses(() => placeLooks({ batch: m4.batch, places: m4.places, ids: m4.ids }), /w100: .* holds a member\.json \(a folder holds one of building\.json, look\.json and member\.json\)/);
  const m3 = made(["t1"]);
  const other = join(m3.places, "world/world/ZZZZ/buildings/w100"); mkdirSync(other, { recursive: true }); writeFileSync(join(other, "look.json"), "{}");
  refuses(() => placeLooks({ batch: m3.batch, places: m3.places, ids: m3.ids }), /w100: has a look in another square/);
});

test("copying the same look again is a no-op, not an error (a rerun)", () => {
  const m = made(["t1"]);
  placeLooks({ batch: m.batch, places: m.places, ids: m.ids });
  const again = placeLooks({ batch: m.batch, places: m.places, ids: m.ids });
  assert.equal(again[0].already, true);
});

test("a places folder of another place (a different origin in world/place.json) is refused", () => {
  const m = made();
  writeFileSync(join(m.places, "world/place.json"), JSON.stringify({ origin: { lon: 9.5, lat: 0.5 } }));
  refuses(() => placeLooks({ batch: m.batch, places: m.places, ids: m.ids }), /another place.*origin/);
  assert.ok(!existsSync(join(m.places, expected(0))));
});

test("a building.json for the same map key in ANY square refuses", () => {
  const m = made();
  const other = join(m.places, "world/world/ZZZZ/buildings/w100"); mkdirSync(other, { recursive: true }); writeFileSync(join(other, "building.json"), "{}");
  refuses(() => placeLooks({ batch: m.batch, places: m.places, ids: m.ids }), /w100: has a building\.json in another square/);
});

test("a write failure part way leaves no partial set: nothing new stays, a replaced look is restored", () => {
  const m2 = made(["t1", "t2"], { t2: { replaces_landed: true } });
  const dest2 = join(m2.places, expected(1)); mkdirSync(join(dest2, ".."), { recursive: true }); writeFileSync(dest2, "{\"older\":true}");
  let n = 0;
  refuses(() => placeLooks({ batch: m2.batch, places: m2.places, ids: m2.ids, rename: (a, b) => { n += 1; if (n === 2) throw new Error("disk full"); renameSync(a, b); } }), /write failed.*disk full.*nothing is left/);
  assert.ok(!existsSync(join(m2.places, expected(0))), "the first new look was rolled back");
  assert.equal(readFileSync(dest2, "utf8"), "{\"older\":true}", "the replaced look is back");
  const left = [...walkFiles(m2.places)].filter((f) => /staging|backup/.test(f));
  assert.deepEqual(left, [], "no staging or backup file stays");
});

test("replaces_landed: a differing landed look is replaced only when the plan entry says so; the flag with no landed look refuses", () => {
  const withFlag = made(["t1"], { t1: { replaces_landed: true } });
  const d = join(withFlag.places, expected(0)); mkdirSync(join(d, ".."), { recursive: true }); writeFileSync(d, "{\"older\":true}");
  const copied = placeLooks({ batch: withFlag.batch, places: withFlag.places, ids: withFlag.ids });
  assert.equal(copied[0].replaced, true);
  assert.equal(JSON.parse(readFileSync(d, "utf8")).key.map_id, "w100");
  const noLanded = made(["t1"], { t1: { replaces_landed: true } });
  refuses(() => placeLooks({ batch: noLanded.batch, places: noLanded.places, ids: noLanded.ids }), /t1: replaces_landed is set but .* has no landed look/);
  const noFlag = made(["t1"]);
  const d2 = join(noFlag.places, expected(0)); mkdirSync(join(d2, ".."), { recursive: true }); writeFileSync(d2, "{\"older\":true}");
  refuses(() => placeLooks({ batch: noFlag.batch, places: noFlag.places, ids: noFlag.ids }), /already has a look.json that differs/);
});

test("a bundle whose look.json key differs from its plan key is refused by name, not left to a missing-file error", () => {
  const m = made(["t1"]);
  writeFileSync(join(m.batch, "bundles/t1/look.json"), JSON.stringify({ key: { map_id: "w999" }, parts: [] }));
  refuses(() => placeLooks({ batch: m.batch, places: m.places, ids: m.ids }), /t1: look.json is for w999 but the plan says w100/);
});

test("a look spanning cells lands with its coverage and rolls back with it", () => {
  const m = made();
  const ring = [[0,0],[800,0],[800,20],[0,20]];
  writeFileSync(join(m.batch,"bundles/t1/joined-ring.json"),JSON.stringify(ring));
  const square = squareOfPoints(createProjection(ORIGIN),ring);
  const folder = join(m.places,"world/world",buildingFolderOf(square,"w100"));
  const coverage = join(folder,"coverage.json");
  const run = rename => placeLooks({...m,rename});
  refuses(()=>run((a,b)=>{
    if (b.endsWith("look.json")) throw Error("disk full");
    renameSync(a,b);
  }), /disk full/);
  assert.equal(existsSync(coverage),false);
  run();
  const cells = JSON.parse(readFileSync(coverage));
  assert.ok(cells.length>=3);
  assert.equal(new Set(cells).size,cells.length);
  assert.ok(cells.every(id=>id.startsWith("16/")));
  assert.equal(run()[0].already,true);
});
