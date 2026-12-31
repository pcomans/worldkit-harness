#!/usr/bin/env node
// [Tests and the machine] Plays a browser build of the player for half a minute at three times of day, and fails if the picture turns black.
//   node tools/play-web.mjs <folder web/build.sh made> [pictures folder]
// Needs Chrome, and plays three at once: run it under the machine lock (tools/machine-lock.mjs). Light above what a 16-bit texture holds is stored as infinity here, as a phone's chip may do:
// a Mac stores the largest number instead, so on a Mac alone a world that a phone shows black looks right.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright-core";

const [folder, pictures] = process.argv.slice(2);
if (!folder) {
  console.error("usage: node tools/play-web.mjs <folder web/build.sh made> [pictures folder]");
  process.exit(2);
}
const TIMES = ["07:30", "12:40", "16:30"];
// The light of the sky is worked out anew whenever the sun has moved a little, about every 24 seconds.
const LOOKS = 7, BETWEEN_MS = 5000;
// A street in shade has some of this. With the light gone it is over half.
const BLACK = 0.25;

const root = resolve(folder);
const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
const server = createServer((asked, answer) => {
  const path = new URL(asked.url, "http://x").pathname, file = join(root, path === "/" ? "index.html" : path);
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return answer.writeHead(404).end();
  answer.writeHead(200, {
    "Content-Type": types[extname(file)] ?? "application/octet-stream",
    "Cross-Origin-Opener-Policy": "same-origin",
  });
  createReadStream(file).pipe(answer);
});
await new Promise(ready => server.listen(0, "127.0.0.1", ready));

/** Runs in the page: what compute shaders store in 16-bit textures becomes infinity above 65504. */
function storeInfinity() {
  globalThis.changed = 0;
  const make = GPUDevice.prototype.createShaderModule;
  GPUDevice.prototype.createShaderModule = function (asked) {
    let { code } = asked;
    const half = new Set([...code.matchAll(/var\s+(\w+)\s*:\s*texture_storage_\w+<\s*rgba16float/g)].map(m => m[1]));
    const before = code;
    for (let at = code.indexOf("textureStore("); half.size && at >= 0; at = code.indexOf("textureStore(", at + 13)) {
      if (!half.has(code.slice(at + 13).match(/^\s*(\w+)/)?.[1])) continue;
      // The value is what follows the last comma between the call's own brackets.
      let depth = 0, comma = 0, end = at + 13;
      for (; depth || code[end] !== ")"; end++) {
        if ("([{".includes(code[end])) depth++;
        else if (")]}".includes(code[end])) depth--;
        else if (code[end] === "," && !depth) comma = end;
      }
      code = `${code.slice(0, comma + 1)} as_a_phone(${code.slice(comma + 1, end)})${code.slice(end)}`;
    }
    if (code !== before) {
      changed++;
      code += `\nfn as_a_phone(v: vec4<f32>) -> vec4<f32> {
        let infinity = bitcast<f32>(0x7f800000u | (bitcast<u32>(v.x) & 0u));
        return select(v, vec4<f32>(infinity), v > vec4<f32>(65504.0));
      }\n`;
    }
    return make.call(this, { ...asked, code });
  };
}

/** Runs in the page: how much of the picture below the sky is black. */
async function black(png) {
  const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const { width, height } = picture, top = Math.floor(height / 2);
  const paper = new OffscreenCanvas(width, height).getContext("2d");
  paper.drawImage(picture, 0, 0);
  const { data } = paper.getImageData(0, top, width, height - top);
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) <= 6) dark++;
  return dark / (data.length / 4);
}

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu"] });
async function play(time) {
  const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
  await page.addInitScript(storeInfinity);
  await page.goto(`http://127.0.0.1:${server.address().port}/?time=${time}`);
  await page.waitForFunction(() => !document.querySelector("#opening"), null, { timeout: 120_000 });
  if (!await page.evaluate(() => changed)) throw new Error("no shader stores 16-bit light: this check no longer checks anything");
  let worst = 0;
  for (let look = 1; look <= LOOKS; look++) {
    await page.waitForTimeout(BETWEEN_MS);
    const png = await page.screenshot(pictures && { path: join(pictures, `${time.replace(":", "")}-${look}.png`) });
    worst = Math.max(worst, await page.evaluate(black, png.toString("base64")));
  }
  console.log(`${time}  at most ${(worst * 100).toFixed(1)} % black${worst > BLACK ? "  THE PICTURE TURNS BLACK" : ""}`);
  return worst <= BLACK;
}
try {
  const fine = await Promise.all(TIMES.map(play));
  process.exitCode = fine.every(Boolean) ? 0 : 1;
} finally {
  await browser.close();
  server.close();
}
