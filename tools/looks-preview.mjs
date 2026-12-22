// [Building looks] Compare isolated buildings using the near mesh and a shared camera.
//
//   node tools/looks-preview.mjs <scene.json> <output folder> <look.json> [more looks...]
//
// scene.json contains the lookFacade massing and optional camera, choice and
// measurement (for a matching survey outline). Camera pos is [east,north]
// in the outline's frame. Heading clockwise from north, tilt 90 horizontal,
// fov vertical, all degrees. Without a camera only whole and roof views appear.
// Uses tools/validate's sharp. Outputs are private previews, not world files.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, basename } from "node:path";
import { readLook } from "../pipeline/lib/look-file.mjs";
import { lookFacade, toBuildingFile } from "../pipeline/lib/look-facade.mjs";
import { readBuildingFile, fitCheck } from "../pipeline/lib/building-file.mjs";
import { buildingFileSolids } from "../pipeline/lib/building-draw.mjs";
import { chooseLookRoof, chooseRoof } from "../pipeline/lib/roof-shapes.mjs";
import { render, renderStreet } from "./lib/looks-render.mjs";

const [scene, dest, ...files] = process.argv.slice(2);
if (!files.length) throw Error("Expected a scene, output folder and at least one look");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { massing, camera, choice, measurement, tags = {}, changed, openings } = read(scene);
const { map_id: key, outline, members, levels, height, base, stands_on } = massing;
if (choice?.source_key && choice.source_key !== key) throw Error("Roof belongs to a different building");
if (measurement && (!choice || measurement.source_key !== key)) throw Error("Measurement needs its matching building and choice");
const dir = camera ? camera.pos.map((v, i) => v - outline.reduce((s, p) => s + p[i], 0) / outline.length) : [0, -1];
const angles = camera ? ["whole", "roof", "street"] : ["whole", "roof"];
const models = files.map((path) => {
  const look = readLook(read(path), path);
  if (look.key.map_id !== key) throw Error(path + ": different building from scene");
  const { roof, decision } = chooseLookRoof({
    key,
    choice: choice ?? chooseRoof({ key, tags }),
    look,
    footprint: [[outline, ...(massing.courtyards ?? [])]],
    height: height.m,
    levels,
    parts: members.length > 0,
    measurement,
    tags,
    changed,
    openings,
  });
  const model = lookFacade(look, massing, { gable: roof });
  const raw = toBuildingFile(model);
  const file = readBuildingFile(raw, key);
  const fit = fitCheck(file, { map_id: key, snapshot: massing.snapshot, outline, courtyards: massing.courtyards, members: members.map((m) => m.id), stands_on });
  if (!fit.fits) throw Error(path + ": " + fit.failures.join(", "));
  return {
    mesh: buildingFileSolids(raw, file, fit, { far: false }).near,
    report: {
      file: basename(path),
      model: look.written.model,
      roof: decision,
      openings: model.report.openings.length,
      not_drawn: model.report.not_drawn,
    },
  };
});
mkdirSync(dest, { recursive: true });
for (const [i, { mesh }] of models.entries()) {
  const filename = (angle) => join(dest, i + 1 + "-" + angle + ".png");
  await render({ mesh, dir, filename: filename("whole") });
  await render({ mesh, dir, filename: filename("roof"), pitchDeg: 55 });
  if (camera)
    await renderStreet({ mesh, filename: filename("street"), pos: camera.pos, cam: camera, elevation: base.elevation_m });
}
const esc = (x) => String(x).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const cards = models
  .map(
    (
      { report: r },
      i,
    ) => `<article><h2>${i + 1}. ${esc(r.file)}</h2><p>${esc(r.model)} · ${r.openings} openings</p><p>${esc(r.roof.text)}</p>
${angles.map((a) => `<a href="${i + 1}-${a}.png"><img alt="${a}" src="${i + 1}-${a}.png"></a>`).join("")}
<details><summary>Undrawn choices (${r.not_drawn.length})</summary>${r.not_drawn.map((n) => `<p>${esc(n.param)} · ${esc(n.value)} — ${esc(n.reason)}</p>`).join("")}</details></article>`,
  )
  .join("");
writeFileSync(
  join(dest, "report.json"),
  JSON.stringify(
    models.map((m) => m.report),
    null,
    2,
  ),
);
writeFileSync(
  join(dest, "index.html"),
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Building ${esc(key)}</title>
<style>body{font:16px system-ui;background:#f5f5f0;color:#203432;padding:2vw}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));gap:16px}article{padding:16px;background:white;border-radius:12px}img{width:100%;border-radius:8px}h2{margin:0;font-size:18px}summary{cursor:pointer}p{overflow-wrap:anywhere}</style>
<h1>Building ${esc(key)}</h1><p>Isolated mesh preview · ${height.m} m · <a href="report.json">Report</a></p><main>${cards}</main>`,
);
