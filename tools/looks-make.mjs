// [Building looks] Makes the bundle a model writes one building's look from.
//
// The bundle maker of a looks batch: one self-contained folder per building,
// bundles/<id>/ (PROMPT.md, plan.svg/png, facts.txt, catalogue.md, answer and basis skeletons, fixed.json, photos/, aerial.jpg).
//   node tools/looks-make.mjs <batch folder> [ids...]
// Reads (all in the batch folder): plan/batch.json, plan/osm/{bld,hw}.geojsonseq, captures/<id>/<view>.jpg + .json and
// aerial.jpg, inputs/place/ (place.json, world/**/roof-heights.json), inputs/joined-place.json, inputs/osm/world.geojsonseq.
// The harness (readers, catalogue 1.6, docs/LOOKS.md) is this checkout. PROMPT.md is the `look-prompt` block of
// docs/LOOKS.md, word for word; no other file holds the look prompt.
// Nothing is fetched; nothing outside bundles/ is written. Refuses with a reason; never skips a building.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sameCourts } from "../pipeline/lib/courtyards.mjs";
import { FIT_LENGTH_M } from "../pipeline/lib/building-file.mjs";
import { joinedBuildings } from "./lib/looks-map.mjs";
import { usableViews } from "./lib/looks-batch.mjs";
import { markPhoto, MIN_SECTION_RATIO, poseOfSidecar, sectionShape, splitThinPhotos, targetBand } from "./lib/looks-mark.mjs";
import { catalogueText, readLookPrompt } from "./lib/looks-prompt.mjs";

const W = fileURLToPath(new URL("..", import.meta.url)); // this harness checkout: its readers, its catalogue, its docs/LOOKS.md
const ROOT = process.argv[2];
const ONLY = process.argv.slice(3);
if (!ROOT || !existsSync(join(ROOT, "plan/batch.json"))) throw new Error("usage: node tools/looks-make.mjs <batch folder> [ids...]  (the folder holds plan/batch.json)");
const PLANFILE = join(ROOT, "plan/batch.json");
const OUT = join(ROOT, "bundles");
const INPUTS = join(ROOT, "inputs");
const headNow = execFileSync("git", ["rev-parse", "HEAD"], { cwd: W, encoding: "utf8" }).trim();
const PLACE = `${INPUTS}/place`; // place.json and the world/**/roof-heights.json files of the place the batch is in
const { fitRecord } = await import(pathToFileURL(join(W, "pipeline/lib/look-facade.mjs")).href);
const { createProjection } = await import(pathToFileURL(join(W, "pipeline/lib/projection.mjs")).href);
const { CATALOGUE } = await import(pathToFileURL(join(W, "pipeline/lib/look-file.mjs")).href);
for (const id of ["roof_material", "roof_colour", "roof_shape", "ridge_axis"]) {
  if (!CATALOGUE.parameters.some((p) => p.id === id)) throw new Error(`catalogue ${CATALOGUE.version} lacks ${id}`);
}
const PROMPT = readLookPrompt(W); // refuses before any bundle is made when the block is not there, once, and whole
const { ROAD_CLASSES } = await import(pathToFileURL(join(W, "pipeline/lib/classify.mjs")).href);
const head = headNow;

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const fail = (m) => { throw new Error(m); };
const place = JSON.parse(readFileSync(`${PLACE}/place.json`, "utf8"));
const proj = createProjection(place.origin);
const SNAPSHOT_FILE = join(INPUTS, "snapshot.txt"); // the date of the map extract the plan was selected from (the look's key.snapshot)
if (!existsSync(SNAPSHOT_FILE)) throw new Error(`${SNAPSHOT_FILE}: missing (the date of the map extract, one line); nothing made`);
const SNAPSHOT = readFileSync(SNAPSHOT_FILE, "utf8").trim();
const plan = JSON.parse(readFileSync(PLANFILE, "utf8"));
const readSeq = (f) => readFileSync(f, "utf8").split("\n").map((l) => l.replace(/^\x1e/u, "").trim()).filter(Boolean).map((l) => JSON.parse(l));
const bld = readSeq(`${ROOT}/plan/osm/bld.geojsonseq`);
const hw = readSeq(`${ROOT}/plan/osm/hw.geojsonseq`);
const keyOf = (f) => `${f.properties["@type"][0]}${f.properties["@id"]}`;
const bldBy = new Map(bld.map((f) => [keyOf(f), f]));
const outerRing = (f) => {
  const g = f.geometry;
  const rings = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : fail(`${keyOf(f)}: geometry ${g.type}`);
  if (rings.length !== 1) fail(`${keyOf(f)}: ${rings.length} polygons`);
  const r = rings[0][0].map((p) => proj.toPlan(p));
  const [a, b] = [r[0], r.at(-1)];
  if (a[0] === b[0] && a[1] === b[1]) r.pop();
  return { ring: r, courtyards: rings[0].slice(1).map(c => c.slice(0, -1).map(p => proj.toPlan(p))) };
};
// Lidar (the place's roof-heights.json files, docs/HEIGHTS.md): per source key.
const lidar = new Map();
const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else if (e === "roof-heights.json") for (const b of JSON.parse(readFileSync(p, "utf8")).buildings) lidar.set(b.source_key, b); } };
walk(`${PLACE}/world`);
// The joined place (the frame the landed looks use): origin and the extract the build reads.
const joinedProj = createProjection(JSON.parse(readFileSync(`${INPUTS}/joined-place.json`, "utf8")).origin);
const buildingOf = joinedBuildings(INPUTS, joinedProj);
function joinedFit(key, selFit) {
  const { ring, courtyards, stands_on } = buildingOf(key);
  const joined = fitRecord(ring, courtyards);
  const fit = joined.outline;
  if (!sameCourts(selFit.courtyards ?? [], joined.courtyards ?? [], FIT_LENGTH_M)) fail(`${key}: joined courtyards differ from the selection`);
  const o = selFit.outline;
  if (fit.lengths_m.length !== o.lengths_m.length) fail(`${key}: joined fit has ${fit.lengths_m.length} edges, the selection fit ${o.lengths_m.length}`);
  const dl = Math.max(...fit.lengths_m.map((l, i) => Math.max(0, Math.abs(l - o.lengths_m[i]) - 0.003) / o.lengths_m[i]));
  const dt = Math.max(...fit.turns_deg.map((t, i) => Math.abs(t - o.turns_deg[i])));
  if (dl > 0.005 || dt > 0.5) fail(`${key}: joined fit differs from the selection fit (length ${(dl * 100).toFixed(3)} %, turn ${dt.toFixed(3)} deg): edge numbering not safe`);
  return { ...joined, ring, stands_on };
}

const signedArea = (r) => r.reduce((s, a, k) => { const b = r[(k + 1) % r.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
const letterOf = (i) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(65 + Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
const r1 = (x) => Math.round(x * 10) / 10;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

// ------------------------------------------------------------------------------------------------
function answersSkeleton(cat) {
  const a = {};
  for (const p of cat.parameters) a[p.id] = p.zones && p.zones.length === 3 ? Object.fromEntries(p.zones.map((z) => [z, { pick: ["FILL"] }])) : { pick: ["FILL"] };
  return a;
}
function basisSkeleton(cat) {
  const a = {};
  for (const p of cat.parameters) a[p.id] = p.zones && p.zones.length === 3 ? Object.fromEntries(p.zones.map((z) => [z, "FILL"])) : "FILL";
  return a;
}
const compact = (o, indent = "  ") => `{\n${Object.entries(o).map(([k, v]) => `${indent}${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}`;

const roads = hw.filter((f) => f.geometry.type === "LineString" && (Object.hasOwn(ROAD_CLASSES.vehicle, f.properties.highway) || f.properties.highway === "pedestrian"))
  .map((f) => ({ key: keyOf(f), hwy: f.properties.highway, onGround: !f.properties.bridge && !f.properties.tunnel && (f.properties.layer ?? "0") === "0", line: f.geometry.coordinates.map((p) => proj.toPlan(p)) }));

const index = [];
for (const b of plan) {
  if (ONLY.length && !ONLY.includes(b.id)) continue;
  const f = bldBy.get(b.key) ?? fail(`${b.id}: ${b.key} not in bld.geojsonseq`);
  const { ring: raw, courtyards } = outerRing(f);
  if (courtyards.length && b.members?.length) fail(`${b.id}: courtyards with building parts are not supported`);
  if (raw.length !== b.edges) fail(`${b.id}: ${raw.length} edges, the plan says ${b.edges}`);
  const fit = fitRecord(raw, courtyards);
  const ring = fit.ring;
  const n = ring.length;
  // The selection's edge k (extract order) -> the fit record's edge j.
  const map = raw.map((p, k) => {
    const q = raw[(k + 1) % n];
    const j = ring.findIndex((a, i) => { const c = ring[(i + 1) % n]; return (same(a, p) && same(c, q)) || (same(a, q) && same(c, p)); });
    if (j < 0) fail(`${b.id}: extract edge e${k} not found in the fit ring`);
    return j;
  });
  const edgeLen = (j) => fit.outline.lengths_m[j];
  for (const face of b.faces) {
    const len = face.edges.reduce((s, e) => s + edgeLen(map[Number(e.slice(1))]), 0);
    if (Math.abs(len - face.length_m) > 0.2 + 0.01 * face.length_m) fail(`${b.id}: face ${face.edges} is ${len} m by the fit, ${face.length_m} m by the plan`);
  }
  // Faces lettered: every face of the plan's list at least 4 m long, in ring order of the fit record.
  const faces = b.faces.map((face) => ({ ...face, fitEdges: face.edges.map((e) => map[Number(e.slice(1))]) }))
    .sort((x, y) => Math.min(...x.fitEdges) - Math.min(...y.fitEdges));
  let li = 0;
  for (const face of faces) face.letter = face.length_m >= 4 ? letterOf(li++) : null;
  const letterOfExtractEdge = new Map();
  for (const face of faces) for (const e of face.edges) letterOfExtractEdge.set(e, face.letter);

  // Kept photos with their sidecars.
  const files = usableViews(ROOT, b.id); if (!files.length) fail(`${b.id}: no usable photo in captures/${b.id}/ (the batch command refuses before this)`);
  const captured = files.map((name) => {
    const side = JSON.parse(readFileSync(`${ROOT}/captures/${b.id}/${name}.json`, "utf8"));
    const jpg = `${ROOT}/captures/${b.id}/${name}.jpg`;
    if (!existsSync(jpg)) fail(`${jpg} missing`);
    const letters = [...new Set(side.faces.map((e) => letterOfExtractEdge.get(e)).filter(Boolean))];
    const hidden = side.faces.filter((e) => !letterOfExtractEdge.get(e));
    return { name, file: `${name}.jpg`, path: jpg, sha256: sha256(readFileSync(jpg)), oblique: /-o$/.test(side.view), side, letters, faces: side.faces, short: hidden,
      pose: poseOfSidecar(side, name), pos: proj.toPlan([side.pano.lon, side.pano.lat]), target: proj.toPlan([side.target[1], side.target[0]]), heading: side.pano.heading, fov: side.pano.fov, pitch: side.requested.pitch };
  });
  // Each photo's marked section (PHP-373): the two side edges of the face(s) the photo was aimed at. A photo whose pose is
  // missing, or that does not take its aimed face in, or that has none, refuses the make: nothing is copied unmarked.
  // A photo whose section is too thin (splitThinPhotos: width against height under MIN_SECTION_RATIO) is dropped before the
  // writer sees it, named in the manifest; a building with every photo dropped gets no bundle, only no-look.json saying why.
  for (const p of captured) {
    try { p.band = targetBand({ pos: p.pos, ring, faces: p.faces.map((e) => map[Number(e.slice(1))]), pose: p.pose }); } catch (e) { fail(`${b.id}/${p.name}: ${e.message}`); }
    p.shape = sectionShape(p.band);
  }
  const split = splitThinPhotos(captured);
  const dropped = split.dropped.map((p) => ({ file: p.file, width_px: Math.round(p.shape.width_px), height_px: p.shape.height_px, ratio: Number(p.shape.ratio.toFixed(3)), why: p.why }));
  const dir = `${OUT}/${b.id}`;
  if (split.no_photo) {
    if (existsSync(`${dir}/PROMPT.md`)) fail(`${b.id}: ${split.no_photo}, but ${dir}/PROMPT.md is there from an earlier make: remove the bundle and rerun`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/no-look.json`, `${JSON.stringify({ id: b.id, key: b.key, no_look: split.no_photo, dropped_photos: dropped, min_section_ratio: MIN_SECTION_RATIO }, null, 1)}\n`);
    index.push(`${b.id} ${b.key} NO LOOK: ${split.no_photo}`);
    continue;
  }
  if (existsSync(`${dir}/no-look.json`)) fail(`${b.id}: ${dir}/no-look.json is there from an earlier make, but now ${split.kept.length} photo(s) are kept: remove it and rerun`);
  const jf = joinedFit(b.key, fit);
  const photos = split.kept;
  const seen = [...new Set(photos.flatMap((p) => p.faces.map((e) => map[Number(e.slice(1))])))].sort((x, y) => x - y).map((j) => `e${j}`);

  // Map facts: height, storeys, members, lidar.
  const t = f.properties;
  const member = (k) => { const m = bldBy.get(k); return m ? { key: k, height: m.properties.height ?? null, levels: m.properties["building:levels"] ?? null, min_height: m.properties.min_height ?? null, part: m.properties["building:part"] ?? null, ring: outerRing(m).ring, area: Math.abs(signedArea(outerRing(m).ring)), lidar: lidar.get(k) ?? null } : { key: k, missing: true }; };
  const members = b.members.map((k) => member(typeof k === "string" ? k : k.key));
  const area = Math.abs(signedArea(ring)) - courtyards.reduce((sum, court) => sum + Math.abs(signedArea(court)), 0);
  const ld = lidar.get(b.key) ?? null;

  // ---------------------------------------------------------------- plan.svg / plan.png
  const pts = [...ring, ...photos.map((p) => p.pos)];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const M = 22;
  const box = [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M];
  const S = Math.min(1000 / (box[2] - box[0]), 1000 / (box[3] - box[1]));
  const Wd = Math.round((box[2] - box[0]) * S), Ht = Math.round((box[3] - box[1]) * S) + 40;
  const X = (p) => ((p[0] - box[0]) * S).toFixed(1), Y = (p) => ((box[3] - p[1]) * S).toFixed(1);
  const poly = (r) => r.map((p) => `${X(p)},${Y(p)}`).join(" ");
  const inBox = (p) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
  const svg = [];
  svg.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${Wd}" height="${Ht}" viewBox="0 0 ${Wd} ${Ht}" font-family="/System/Library/Fonts/Supplemental/Arial.ttf">`);
  svg.push(`<rect width="${Wd}" height="${Ht}" fill="#ffffff"/>`);
  for (const r of roads) if (r.line.some(inBox)) svg.push(`<polyline points="${poly(r.line)}" fill="none" stroke="${r.onGround ? "#c9c9c9" : "#e4e4e4"}" stroke-width="${Math.max(2, 7 * S)}" stroke-linecap="round" stroke-linejoin="round"/>`);
  const memberKeys = new Set(members.map((m) => m.key));
  for (const g of bld) {
    const k = keyOf(g);
    if (k === b.key || memberKeys.has(k) || g.properties["building:part"]) continue;
    let rr; try { rr = outerRing(g).ring; } catch { continue; }
    if (rr.some(inBox)) svg.push(`<polygon points="${poly(rr)}" fill="#e9e6df" stroke="#a9a49a" stroke-width="1"/>`);
  }
  svg.push(`<polygon points="${poly(ring)}" fill="#fbe3e3" stroke="#d01010" stroke-width="4" stroke-linejoin="round"/>`);
  for (const court of courtyards) svg.push(`<polygon points="${poly(court)}" fill="#ffffff" stroke="#d01010" stroke-width="3"/>`);
  for (const m of members) if (!m.missing) svg.push(`<polygon points="${poly(m.ring)}" fill="none" stroke="#1060d0" stroke-width="1.5" stroke-dasharray="6 4"/>`);
  // letters outside each lettered face (middle of its run, 7 m out along the outward normal of a ccw ring)
  for (const face of faces) {
    if (!face.letter) continue;
    const total = face.fitEdges.reduce((s, j) => s + edgeLen(j), 0);
    let acc = 0, mid = null, nrm = null;
    for (const j of [...face.fitEdges].sort((x, y) => x - y)) {
      const a = ring[j], c = ring[(j + 1) % n], L = edgeLen(j);
      if (acc + L >= total / 2 && !mid) { const s = (total / 2 - acc) / L; mid = [a[0] + (c[0] - a[0]) * s, a[1] + (c[1] - a[1]) * s]; nrm = [(c[1] - a[1]) / L, -(c[0] - a[0]) / L]; }
      acc += L;
    }
    const at = [mid[0] + nrm[0] * 7, mid[1] + nrm[1] * 7];
    svg.push(`<circle cx="${X(at)}" cy="${Y(at)}" r="11" fill="#ffffff" stroke="#d01010" stroke-width="2"/><text x="${X(at)}" y="${(Number(Y(at)) + 5).toFixed(1)}" font-size="14" font-weight="bold" text-anchor="middle" fill="#d01010">${face.letter}</text>`);
  }
  const labels = [];
  for (const p of photos) {
    const reach = Math.min(Math.max(p.side.pano_to_target_m ?? 25, 15), 45);
    const ray = (dh) => { const h = ((p.heading + dh) * Math.PI) / 180; return [p.pos[0] + Math.sin(h) * reach, p.pos[1] + Math.cos(h) * reach]; };
    const [l, c, rgt] = [ray(-p.fov / 2), ray(0), ray(p.fov / 2)];
    svg.push(`<polygon points="${poly([p.pos, l, rgt])}" fill="#2a9d4a" fill-opacity="0.12" stroke="#2a9d4a" stroke-width="1"/>`);
    svg.push(`<line x1="${X(p.pos)}" y1="${Y(p.pos)}" x2="${X(c)}" y2="${Y(c)}" stroke="#1d7a38" stroke-width="2"/>`);
    svg.push(`<circle cx="${X(p.pos)}" cy="${Y(p.pos)}" r="5" fill="#1d7a38"/>`);
    const [lx, ly] = [Math.min(Number(X(p.pos)) + 7, Wd - 8 * p.name.length - 4), Math.max(Number(Y(p.pos)) - 8, 16)];
    labels.push(`<rect x="${(lx - 2).toFixed(1)}" y="${(ly - 13).toFixed(1)}" width="${(7.6 * p.name.length + 4).toFixed(1)}" height="17" fill="#ffffff" fill-opacity="0.9" stroke="#1d7a38" stroke-width="1"/><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="13" fill="#0b4d20">${esc(p.name)}</text>`);
  }
  svg.push(...labels);
  // north arrow and a scale bar
  const bar = [20, 50, 100].reverse().find((m) => m * S < Wd / 3) ?? 10;
  svg.push(`<line x1="20" y1="${Ht - 15}" x2="${(20 + bar * S).toFixed(1)}" y2="${Ht - 15}" stroke="#000" stroke-width="3"/><text x="20" y="${Ht - 22}" font-size="12">${bar} m</text>`);
  svg.push(`<line x1="${Wd - 25}" y1="${Ht - 8}" x2="${Wd - 25}" y2="${Ht - 34}" stroke="#000" stroke-width="2"/><polygon points="${Wd - 30},${Ht - 28} ${Wd - 25},${Ht - 38} ${Wd - 20},${Ht - 28}" fill="#000"/><text x="${Wd - 45}" y="${Ht - 12}" font-size="14">N</text>`);
  svg.push(`<text x="${(40 + bar * S).toFixed(1)}" y="${Ht - 24}" font-size="12">red: this building; blue dashed: its parts in the map; grey: other buildings; light grey bands: streets</text>`);
  svg.push(`<text x="${(40 + bar * S).toFixed(1)}" y="${Ht - 9}" font-size="12">green: where each photo was taken (point), where it looks (line) and what it takes in (wedge)</text>`);
  svg.push("</svg>");
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/plan.svg`, `${svg.join("\n")}\n`);
  execFileSync("magick", ["-font", "/System/Library/Fonts/Supplemental/Arial.ttf", "-density", "96", `${dir}/plan.svg`, "-strip", `${dir}/plan.png`]);

  // The aerial (catalogue 1.3): copied beside the photos as aerial.jpg when captured; its sidecar's centre, zoom and date in the manifest.
  const aerialSrc = `${ROOT}/captures/${b.id}/aerial.jpg`;
  if (!existsSync(aerialSrc)) fail(`${b.id}: no aerial.jpg in captures/${b.id}/ (the batch command refuses before this)`);
  const aerial = { file: "aerial.jpg", source_path: aerialSrc, sha256: sha256(readFileSync(aerialSrc)), ...(existsSync(`${ROOT}/captures/${b.id}/aerial.json`) ? { sidecar: JSON.parse(readFileSync(`${ROOT}/captures/${b.id}/aerial.json`, "utf8")) } : {}) };
  copyFileSync(aerialSrc, `${dir}/aerial.jpg`); if (sha256(readFileSync(`${dir}/aerial.jpg`)) !== aerial.sha256) fail(`${b.id}: aerial.jpg copy differs`);
  // ---------------------------------------------------------------- facts.txt
  const F = [];
  F.push(`What the map and the laser survey say about the building outlined in red on plan.png.`, "");
  F.push(`Footprint: ${Math.round(area).toLocaleString("en")} m², an outline of ${n} edges.`);
  if (courtyards.length) F.push(`Open courtyards: ${courtyards.length} (white openings inside the red outline). Side labels describe the outside only.`);
  const ht = t.height ? `${t.height} m (the map's height tag)` : null;
  F.push(`Height: ${ht ?? "the map gives no height for the outline"}.`);
  F.push(`Storeys: ${t["building:levels"] ? `${t["building:levels"]} (the map's building:levels tag)` : "the map gives no storey count for the outline"}.`);
  if (ld) F.push(`Laser survey (2023): the roof is about ${r1(ld.roof_m)} m over the ground (median of the roof returns), the highest point about ${r1(ld.top_m)} m${ld.flags.length ? `; the survey notes: ${ld.flags.join(", ").replace("two_levels", "two roof heights").replace("overhang", "something overhangs part of the outline")}` : ""}.`);
  else F.push("Laser survey: no roof height recorded for the outline itself.");
  F.push(`Map use tag: building=${t.building}.`, "");
  if (members.length) {
    F.push(`The map also holds ${members.length} part${members.length > 1 ? "s" : ""} inside or along this outline (blue dashed on plan.png). Their heights help you find the tower, podium or wing in the photos; you still describe the whole building once:`);
    for (const m of members) {
      if (m.missing) { F.push(`- a part the map names but whose outline is not in this extract`); continue; }
      const bits = [`${Math.round(m.area).toLocaleString("en")} m²`, m.height ? `height ${m.height} m` : "no height", m.levels ? `${m.levels} storeys` : null, m.min_height ? `starts ${m.min_height} m up` : null, m.lidar ? `laser roof about ${r1(m.lidar.roof_m)} m` : null].filter(Boolean);
      F.push(`- ${bits.join(", ")}`);
    }
    F.push("");
  }
  F.push("Sides of the building (letters on plan.png; sides under 4 m have no letter):");
  for (const face of faces) {
    if (!face.letter) continue;
    F.push(`- ${face.letter}: faces ${face.facing}, ${r1(face.length_m)} m long, ${face.street ? "on a street" : "not on a street (a yard, an alley or a neighbour)"}.`);
  }
  F.push("", "Photos (all street-level, from Street View, the date as the photo source gives it):");
  for (const p of photos) F.push(`- ${p.file}: taken ${p.side.capture_date}, from the green point ${p.name} on plan.png, about ${Math.round(p.side.pano_to_target_m)} m from the side it aims at; aimed at side${p.letters.length > 1 ? "s" : ""} ${p.letters.join(", ") || "(a short side)"}${p.oblique ? ", from along the street (an oblique view)" : ""}; camera tilted up ${p.pitch}°.`);
  F.push("", `Aerial: aerial.jpg (in this folder, beside photos/), a satellite view looking straight down on the building, north up${aerial.sidecar?.capture_date ? `, imagery dated ${aerial.sidecar.capture_date}` : ""}. Answer roof_material and roof_colour from it, not from the street photos. Compare both views for roof_shape and ridge_axis.`);
  F.push("");
  writeFileSync(`${dir}/facts.txt`, `${F.join("\n")}\n`);
  writeFileSync(`${dir}/catalogue.md`, catalogueText(CATALOGUE));

  // ---------------------------------------------------------------- skeletons and the fixed part of the look
  // photos: one entry per kept photo, "usable" or "too_little" (PHP-373: the writer may refuse a photo; docs/LOOKS.md, the look prompt).
  const answerSk = { shows_building: { answer: "FILL", why: "FILL" }, photos: Object.fromEntries(photos.map((p) => [p.file, "FILL"])), summary: "FILL", confidence: "FILL", answers: answersSkeleton(CATALOGUE) };
  const answerText = `{\n  "shows_building": ${JSON.stringify(answerSk.shows_building)},\n  "photos": ${JSON.stringify(answerSk.photos)},\n  "summary": "FILL",\n  "confidence": "FILL",\n  "answers": ${compact(answerSk.answers, "    ").replace(/\n}$/, "\n  }")}\n}\n`;
  JSON.parse(answerText);
  writeFileSync(`${dir}/answer-skeleton.json`, answerText);
  writeFileSync(`${dir}/basis-skeleton.json`, `${compact(basisSkeleton(CATALOGUE))}\n`);
  writeFileSync(`${dir}/joined-ring.json`, `${JSON.stringify(jf.ring)}\n`);
  const fixed = { format: "worldkit/look", version: 2, key: { map_id: b.key, snapshot: SNAPSHOT }, fit: { outline: jf.outline, ...(jf.courtyards ? { courtyards: jf.courtyards } : {}), stands_on: jf.stands_on }, seen_faces: seen };
  writeFileSync(`${dir}/fixed.json`, `${JSON.stringify(fixed, null, 1)}\n`);

  // ---------------------------------------------------------------- PROMPT.md and the photos (one self-contained folder per building)
  mkdirSync(`${dir}/photos`, { recursive: true });
  // Each kept photo's bundle copy is marked (PHP-373): its band's two lines drawn, everything outside them dimmed.
  for (const p of photos) {
    const band = p.band;
    markPhoto({ src: p.path, dst: `${dir}/photos/${p.file}`, band });
    p.mark = { left_deg: r1(band.left_deg), right_deg: r1(band.right_deg), left_on_photo: band.left.visible, right_on_photo: band.right.visible, section_ratio: Number(p.shape.ratio.toFixed(3)), marked_sha256: sha256(readFileSync(`${dir}/photos/${p.file}`)) };
  }
  // PROMPT.md is the look-prompt block of docs/LOOKS.md, whole and unchanged (the aerial sentence is in it: every bundle has its aerial).
  writeFileSync(`${dir}/PROMPT.md`, `${PROMPT}\n`);

  const manifest = { made_by: "tools/looks-make.mjs", make_sha256: sha256(readFileSync(new URL(import.meta.url))), worktree_head: head, fit_harness_head: headNow, catalogue_version: CATALOGUE.version, snapshot: SNAPSHOT, id: b.id, key: b.key,
    files: Object.fromEntries(["PROMPT.md", "plan.svg", "plan.png", "facts.txt", "catalogue.md", "answer-skeleton.json", "basis-skeleton.json", "fixed.json", "aerial.jpg"].map((x) => [x, sha256(readFileSync(`${dir}/${x}`))])),
    photos: photos.map((p) => ({ file: p.file, path: `photos/${p.file}`, source_path: p.path, sha256: p.sha256, capture_date: p.side.capture_date, aims_at: p.letters, faces_extract: p.faces, mark: p.mark })), dropped_photos: dropped, min_section_ratio: MIN_SECTION_RATIO, aerial,
    seen_faces: seen, face_letters: faces.filter((x) => x.letter).map((x) => ({ letter: x.letter, fit_edges: x.fitEdges.map((j) => `e${j}`), facing: x.facing, length_m: x.length_m, street: x.street })),
    members: members.map((m) => ({ key: m.key, height: m.height ?? null, levels: m.levels ?? null, lidar_roof_m: m.lidar?.roof_m ?? null })), lidar_roof_m: ld?.roof_m ?? null, map_height: t.height ?? null, map_levels: t["building:levels"] ?? null };
  writeFileSync(`${dir}/manifest.json`, `${JSON.stringify(manifest, null, 1)}\n`);
  index.push(`${b.id} ${b.key} edges ${n} photos ${photos.length}${dropped.length ? ` (dropped as too thin: ${dropped.map((d) => `${d.file} ${d.ratio}`).join(", ")})` : ""} seen ${seen.join(",")} letters ${faces.filter((x) => x.letter).length}`);
}
console.log(index.join("\n"));
