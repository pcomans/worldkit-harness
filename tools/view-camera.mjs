#!/usr/bin/env node
// [Look at it] Turns a photo's recorded camera into the game's camera, to match views.
//
// Matched views (docs/SHOOTOUTS.md, Matched views): the game's camera from a
// photo's recorded camera, and a check of a shot's camera maths.
//
//   node tools/view-camera.mjs globe '<view address with @lat,lon,alt a,range d,fov y,heading h,tilt t,roll r>' [--size=1280x800] [--ignore-roll]
//       prints the game's --view= and --size= for the camera of a 3D-globe
//       view (its fov is vertical, over the whole drawing area: shoot at
//       the drawing area's size and crop as the photo was cropped). The
//       game's camera has no roll: a view with roll other than 0 is refused
//       (exit 1) unless --ignore-roll, which still says so on stderr. The
//       address's altitude is used unchanged as the game's height (stated
//       in the output): the globe's sea level and the survey's datum may
//       differ by about a metre.
//   node tools/view-camera.mjs check <shot.png> [--tolerance=2]
//       finds the shot's marks (--marks=) in the image and compares each
//       with this file's own projection of its latitude, longitude and
//       height, and with the pixel Godot projected it to. Marks out of view,
//       not placed by the game or too close to another to tell apart are
//       listed and not checked. Exit 1 if any checked mark is further off
//       than the tolerance (pixels) or missing, or if none could be checked
//   node tools/view-camera.mjs project <shot.json> <lat>,<lon>,<alt> ...
//       where points land in a shot's image (alt: the world's heights)

import { readFileSync } from "node:fs";

import { readPng } from "./lib/png-read.mjs";
import { cameraFromSidecar, checkMarks, frameOf, globeCamera, parseGlobeUrl, project, toWorld, viewArg } from "./lib/view-camera.mjs";

const [command, ...rest] = process.argv.slice(2);
const option = (name, fallback) => {
  const arg = rest.find((a) => a.startsWith(`--${name}=`));
  return arg ? arg.slice(name.length + 3) : fallback;
};
const fixed = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "-" : v.toFixed(d));

if (command === "globe") {
  const camera = globeCamera(parseGlobeUrl(rest[0]));
  if (camera.roll !== 0) {
    console.error(`ROLL: the view is rolled ${camera.roll} degrees; the game's camera has no roll, so the game picture will not match it.`);
    if (!rest.includes("--ignore-roll")) {
      console.error("Not converted. Level the view (roll 0) and take the photo again, or pass --ignore-roll to convert it anyway.");
      process.exit(1);
    }
  }
  console.log(`${viewArg(camera)} --size=${option("size", "1280x800")}`);
  console.log(`camera: lat ${camera.lat.toFixed(8)} lon ${camera.lon.toFixed(8)}, ${camera.alt.toFixed(2)} m above sea level, heading ${camera.heading}, pitch ${camera.pitch}, vertical fov ${camera.vfov}${camera.roll !== 0 ? `, roll ${camera.roll} IGNORED` : ""}`);
  console.log("heights: the address's altitude (metres above sea level, as the globe reports it) is passed unchanged as alt=, a height in the world's frame (the survey's datum); the two datums are assumed to agree, which may be off by about a metre.");
} else if (command === "check") {
  const png = rest[0];
  const sidecar = JSON.parse(readFileSync(png.replace(/\.png$/u, ".json"), "utf8"));
  const rows = checkMarks(sidecar, readPng(readFileSync(png)), Number(option("tolerance", "2")));
  console.log("mark                 status        expected (u, v)     found (u, v)        off px   godot off px");
  for (const r of rows) {
    const e = r.expected ? `${fixed(r.expected.u)}, ${fixed(r.expected.v)}` : "-";
    const f = r.found ? `${fixed(r.found.u)}, ${fixed(r.found.v)}` : "-";
    const checked = r.status === "ok" || r.status === "off" || r.status === "missing";
    console.log(`${r.name.padEnd(20)} ${r.status.padEnd(13)} ${(checked ? e : "-").padEnd(19)} ${f.padEnd(19)} ${fixed(r.off, 2).padStart(6)}   ${fixed(r.godot_off, 2).padStart(10)}${r.why ? `  (${r.why})` : ""}`);
  }
  const count = (status) => rows.filter((r) => r.status === status).length;
  const failed = count("off") + count("missing");
  console.log(`${rows.length} marks: ${count("ok")} ok, ${count("off")} off, ${count("missing")} missing; not checked: ${count("not in view")} not in view, ${count("too close")} too close to search (Godot's pixel agreed with the maths), ${count("not placed")} not placed by the game`);
  if (count("ok") + failed === 0) console.log("no mark could be checked");
  process.exit(failed === 0 && count("ok") > 0 ? 0 : 1);
} else if (command === "project") {
  const sidecar = JSON.parse(readFileSync(rest[0], "utf8"));
  const cam = cameraFromSidecar(sidecar);
  for (const text of rest.slice(1)) {
    const [lat, lon, alt] = text.split(",").map(Number);
    const { x, z } = toWorld(frameOf(sidecar), lat, lon);
    const p = project(cam, [x, alt, z]);
    console.log(`${text}  ->  ${p ? `${fixed(p.u, 2)}, ${fixed(p.v, 2)}` : "behind the camera"}`);
  }
} else {
  console.error("usage: view-camera.mjs globe <address> [--size=WxH] | check <shot.png> [--tolerance=px] | project <shot.json> <lat>,<lon>,<alt> ...");
  process.exit(2);
}
