// The tunnel cases' builds and their readers (tests/tube-build.test.mjs,
// tests/portal-room.test.mjs): a made-up structure place built by the
// build, and the surfaces its tiles draw at a plan point.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { writeStructurePlace } from "./structure-place.mjs";
import { temporaryDir } from "../../helpers.mjs";
import { treeTiles } from "../../reader.mjs";

export const run = (args) => new Promise((done) => {
  execFile(process.execPath, [fileURLToPath(new URL("../../../pipeline/build-slice.mjs", import.meta.url)), ...args], { maxBuffer: 64 * 2 ** 20 }, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: `${stdout}${stderr}` }));
});
export const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
export const glbsOf = (out) => (existsSync(join(out, "tiles")) ? readdirSync(join(out, "tiles"), { recursive: true }).filter((f) => f.endsWith(".glb")).sort() : []);
// TF1 on lattice C (a T1 side at x 63, inside the west opening), TF2 on
// lattice D (one at x 100, where its east face stands); the raster's pixel
// centres on the 2 m grid (`centred`), so the ground's steps stand where
// the fixtures put them.
export async function build(fixture, { lattice, before = null, args = [] } = {}) {
  const dir = temporaryDir();
  const place = writeStructurePlace(dir, fixture, { lattice, centred: true });
  if (before) before(place);
  const out = join(dir, "out");
  const b = await run([place.place, out, ...args]);
  const written = glbsOf(out);
  return { ...b, out, place, written, todo: written.length ? readJson(join(out, "todo.json")) : null, stats: written.length ? readJson(join(out, "stats.json")) : null };
}
export async function builds(fixture, options) {
  const b = await build(fixture, options);
  assert.equal(b.code, 0, b.output.slice(-3000));
  return b;
}
export async function refused(fixture, names, options) {
  const b = await build(fixture, options);
  assert.notEqual(b.code, 0, `built: ${b.output.slice(-1500)}`);
  assert.deepEqual(b.written, [], "a refused build writes no tile");
  for (const name of names) assert.ok(b.output.includes(name), `the refusal does not name ${name}: ${b.output.slice(-2500)}`);
  return b;
}
export const once = (make) => {
  let p = null;
  return () => (p ??= make());
};

// --- Reading the tiles ---------------------------------------------------------

// Every triangle of a tile level: ground and water ({ kind, key, points
// [east, north, up] }) and each deck's ({ kind: "deck", colour, points }),
// with its tile.
const levelCache = new Map();
export function trianglesAt(b, T) {
  const k = `${b.out}:${T}`;
  if (!levelCache.has(k)) {
    const tiles = treeTiles(b.out, { T, projection: b.place.projection });
    const flip = (p) => [p[0], -p[2], p[1]];
    levelCache.set(k, tiles.map((t) => ({
      id: t.id, rect: t.rect, steps: t.steps.decks ?? null,
      ground: t.triangles.filter((g) => !g.skirt).map((g) => ({ kind: g.kind, key: g.key, points: g.points.map(flip) })),
      decks: t.decks.flatMap((d) => d.triangles.map((x) => ({ kind: "deck", colour: x.colour.join(), points: x.points.map(flip) }))),
    })));
  }
  return levelCache.get(k);
}
// A triangle's height over plan point p, or null; its facing from its
// winding (the build's triangles run counter-clockwise from outside).
export function heightAt([a, b, c], [x, y]) {
  const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(den) < 1e-12) return null;
  const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / den;
  const l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / den;
  const l3 = 1 - l1 - l2;
  if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) return null;
  return l1 * a[2] + l2 * b[2] + l3 * c[2];
}
export const facing = ([a, b, c]) => {
  const up = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return up > 1e-9 ? "up" : up < -1e-9 ? "down" : "vertical";
};
// The vertical sample at p (CASES.md section 2): each surface's height and
// facing, top down, surfaces at one height and facing counted once (to 1 mm).
export function sample(b, p, T = 0) {
  const seen = new Map();
  for (const t of trianglesAt(b, T)) for (const tri of [...t.ground, ...t.decks]) {
    const f = facing(tri.points);
    if (f === "vertical") continue;
    const z = heightAt(tri.points, p);
    if (z == null) continue;
    const key = `${f}:${Math.round(z * 1000)}`;
    if (!seen.has(key)) seen.set(key, { z, facing: tri.kind === "deck" ? f : "up", kind: tri.kind, colour: tri.colour ?? null, key: tri.key ?? null });
  }
  return [...seen.values()].sort((a, c) => c.z - a.z);
}
export const groundAt = (b, p, T = 0) => sample(b, p, T).filter((x) => x.kind !== "deck");
