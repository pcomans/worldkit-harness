#!/usr/bin/env node
// [Check a build] Shoots a build's views and fails on any surface seen from its inside.
//
// The picture check: a build's
// views shot in the flag mode, each failing on any flag pixel, with no
// model: a back face seen from where a player stands means looking at the
// inside of something (game/scripts/view_shot.gd, `--pink`).
//
//   node tools/machine-lock.mjs run --name=<who> -- \
//     node tools/picture-check.mjs --build=<a build's out folder> --out=<new folder> [--owner-views=<file>] [--max=40] [--size=640x400]
//
// --build: a build's output (tiles/tileset.json, todo.json, world.json): a
// main build's is <store>/<key>/out. --owner-views: the owner's views, one
// `<name> --view=...` or `<name> --top=...` a line (data, never in this
// repository: real places live in the places repository and the data).
// The views (tools/lib/picture-views.mjs): the owner's, then in and out at
// each tube level's ends and each bridge end, to --max in all (the owner's
// 40). Each is one shot (tools/shot.mjs, `--pink`) into --out as
// <name>.png and its sidecar; then one contact sheet, <out>/sheet.png
// (each view's picture, its name and its verdict), and one line:
//
//   picture check: PASS, <n> views, 0 flag pixels
//   picture check: FAIL, <k> of <n> views: <name> <count> flag pixels, ...; <name> not shot (<why>)
//
// A view passes only when its picture and sidecar exist, the sidecar holds
// the flag mode's count, and the count is 0. A shot that did not run, timed
// out or has no count fails the check by name (never a pass). First comes
// the control (picture-views.mjs controlView: from 1.5 m under the build's
// car start, looking up), which must be flagged: with 0 flag pixels there the
// flag mode drew no back face, nothing was checked, and the check fails
// saying so. Exit 0 on
// PASS, 1 on FAIL, 2 a wrong command. What it cannot see: a camera inside a
// building sees through its walls and passes (only ground and water get the
// back-face pass); a hole with nothing behind it shows the shot's own sky, not
// green (docs/SHOOTOUTS.md, the flag mode). A heavy step: run it under the
// machine lock (docs/PRACTICES.md, Running the tests); it refuses otherwise.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { refuseUnlessLocked } from "./machine-lock.mjs";
import { MAX_VIEWS, controlView, pictureViews, readOwnerViews } from "./lib/picture-views.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const usage = "usage: node tools/picture-check.mjs --build=<a build's out folder> --out=<new folder> [--owner-views=<file>] [--max=40] [--size=640x400]";
const args = process.argv.slice(2);
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = (why) => {
  console.error(why);
  console.error(usage);
  process.exit(2);
};
const unknown = args.filter((a) => !["--build=", "--out=", "--owner-views=", "--max=", "--size="].some((p) => a.startsWith(p)));
if (unknown.length) fail(`not an option: ${unknown.join(" ")}`);
const build = option("build") && resolve(option("build"));
const out = option("out") && resolve(option("out"));
if (!build || !out) fail("--build= and --out= are needed");
for (const f of ["tiles/tileset.json", "todo.json", "world.json"]) if (!existsSync(join(build, f))) fail(`${build}: no ${f}: not a build's out folder`);
if (existsSync(out) && readdirSync(out).length) fail(`${out} is not empty: the check writes into a new folder`);
const max = option("max") ? Number(option("max")) : MAX_VIEWS;
if (!(Number.isInteger(max) && max > 0)) fail("--max=<views> a whole number above 0");
const size = option("size") ?? "640x400";
if (!/^\d+x\d+$/u.test(size)) fail("--size=<w>x<h>");
refuseUnlessLocked();

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
// The text format of --owner-views goes when owner-views.json lands (the harness plan, item 1).
const owner = option("owner-views") ? readOwnerViews(readFileSync(option("owner-views"), "utf8"), option("owner-views")) : [];
const world = readJson(join(build, "world.json"));
const { views, left_out: leftOut } = pictureViews({ todo: readJson(join(build, "todo.json")), world, owner, max });
if (!views.length) {
  console.error(`picture check: FAIL, no views: ${build} has no tube, no bridge end and no owner view given`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "views.txt"), `${views.map((v) => `${v.name} ${v.arg}`).join("\n")}\n`);
console.log(`picture check: ${views.length} views (${["owner", "tube", "bridge"].map((k) => `${k} ${views.filter((v) => v.kind === k).length}`).join(", ")})${leftOut.length ? `; ${leftOut.length} bridge ends past the cap of ${max} not shot: ${leftOut.join(" ")}` : ""}`);

const started = Date.now();
const results = [];
const control = controlView(world);
for (const v of [control, ...views]) {
  const png = join(out, `${v.name}.png`);
  const t0 = Date.now();
  const shot = spawnSync(process.execPath, [join(here, "shot.mjs"), "--", "--world=real", `--world-file=${join(build, "tiles", "tileset.json")}`, v.arg, `--size=${size}`, "--pink", `--shot=${png}`], { encoding: "utf8", maxBuffer: 64 * 2 ** 20 });
  const sidecar = png.replace(/\.png$/u, ".json");
  let result;
  if (!existsSync(png) || !existsSync(sidecar)) {
    result = { verdict: "NOT SHOT", why: `${(shot.stderr || shot.stdout || "").trim().split("\n").filter((l) => /FAILED|refused|REFUSED/u.test(l)).join("; ") || `shot.mjs exit ${shot.status}`}` };
  } else {
    const side = readJson(sidecar);
    if (!Number.isInteger(side.flag?.pixels) || side.flag.pixels < 0) result = { verdict: "NOT SHOT", why: `its sidecar holds no flag count${side.failure ? ` (${side.failure})` : ""}` };
    else if (side.failure && !side.failure.includes("flag pixels")) result = { verdict: "NOT SHOT", why: side.failure, pixels: side.flag.pixels };
    else result = { verdict: side.flag.pixels > 0 ? "FLAG" : "PASS", pixels: side.flag.pixels };
  }
  results.push({ ...v, png, ...result, seconds: (Date.now() - t0) / 1000 });
  console.log(`  ${result.verdict.padEnd(8)} ${v.name}${result.pixels ? ` ${result.pixels} flag pixels` : ""}${result.why ? `: ${result.why}` : ""} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
writeFileSync(join(out, "results.json"), `${JSON.stringify({ build, views: results.map(({ png: _, ...r }) => r), left_out: leftOut, seconds: (Date.now() - started) / 1000 }, null, 1)}\n`);
await contactSheet(results, join(out, "sheet.png"), size);

const [controlled, ...checked] = results;
const failing = checked.filter((r) => r.verdict !== "PASS");
console.log(`contact sheet: ${join(out, "sheet.png")}; ${((Date.now() - started) / 1000).toFixed(0)} s`);
if (controlled.verdict !== "FLAG") {
  console.log(`picture check: FAIL, the control (${control.name}, looking up from under the ground) ${controlled.verdict === "PASS" ? "has 0 flag pixels: the flag mode drew no back face" : `was not shot (${controlled.why})`}, so no view was checked`);
  process.exit(1);
}
console.log(failing.length
  ? `picture check: FAIL, ${failing.length} of ${checked.length} views: ${failing.map((r) => (r.verdict === "FLAG" ? `${r.name} ${r.pixels} flag pixels` : `${r.name} not shot (${r.why})`)).join("; ")}`
  : `picture check: PASS, ${checked.length} views, 0 flag pixels (the control ${controlled.pixels})`);
process.exit(failing.length ? 1 : 0);

// The contact sheet: each view's picture at half its size, four a row, under
// a label with its name and verdict (red FLAG, orange NOT SHOT, grey PASS).
async function contactSheet(rows, path, shotSize) {
  const sharp = createRequire(join(here, "validate", "package.json"))("sharp");
  const [w, h] = shotSize.split("x").map(Number);
  const [tw, th, label, cols, gap] = [Math.round(w / 2), Math.round(h / 2), 22, 4, 6];
  const cellW = tw + gap;
  const cellH = th + label + gap;
  const rowsN = Math.ceil(rows.length / cols);
  const colour = { PASS: "#3a3a3a", FLAG: "#d01010", "NOT SHOT": "#e07000", CONTROL: "#2050c0" };
  const escape = (s) => String(s).replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const layers = [];
  let svg = "";
  for (const [k, r] of rows.entries()) {
    const [x, y] = [(k % cols) * cellW + gap / 2, Math.floor(k / cols) * cellH + gap / 2];
    const tag = r.kind === "control" ? `CONTROL ${r.verdict === "FLAG" ? `ok, ${r.pixels}` : `FAILED, ${r.verdict}`}` : r.verdict === "FLAG" ? `FLAG ${r.pixels}` : r.verdict;
    svg += `<rect x="${x}" y="${y}" width="${tw}" height="${label}" fill="${colour[r.kind === "control" && r.verdict === "FLAG" ? "CONTROL" : r.verdict]}"/>`;
    svg += `<text x="${x + 4}" y="${y + 15}" font-family="Helvetica, Arial, sans-serif" font-size="12" fill="#ffffff">${escape(`${tag}  ${r.name}`)}</text>`;
    if (existsSync(r.png)) layers.push({ input: await sharp(r.png).resize(tw, th).png().toBuffer(), left: x, top: y + label });
  }
  const width = cols * cellW;
  const height = rowsN * cellH;
  layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${svg}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width, height, channels: 3, background: "#ffffff" } }).composite(layers).png().toFile(path);
}
