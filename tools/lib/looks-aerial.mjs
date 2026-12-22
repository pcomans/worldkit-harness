// Aerial capture on Browserbase (PHP-369, PHP-280's first piece; ported from a batch's own script): ONE top-down Google Maps
// satellite view per building, centred on the footprint's area centroid, at the highest whole zoom (cap 21) at which the whole
// footprint fits the screenshot clip. Same mechanics as looks-capture.mjs: N sessions, a challenge page gets
// challengeMs to clear (Browserbase handles it), and a shared STOP file on one that stays or on a consent wall (never clicked).
// Reads <batch>/plan/batch.json ([{id,key}]) and <batch>/plan/osm/bld.geojsonseq (the ring by key); writes
// <batch>/captures/<id>/aerial.jpg + aerial.json. Returns { stopped, wall_seconds, per_session }.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MIN_BYTES, needsCapture } from "./looks-capture-pair.mjs";
import { makeBb, STOP_TEXT, workerSession, writeStop } from "./looks-bb.mjs";

export async function captureAerial({ batch: ROOT, bb: BB, settleMs: SETTLE_MS, challengeMs: CHALLENGE_MS = 30000, sessions: NS = 5, tag: TAG = "aerial", maxFails: MAX_FAILS = 4, restartAfterMs = 200000, only = null }) {
  if (!ROOT || !BB || !Number.isFinite(SETTLE_MS) || !Number.isFinite(CHALLENGE_MS)) throw new Error("captureAerial: batch, bb and settleMs are required");
  const OSM = path.join(ROOT, "plan/osm/bld.geojsonseq");
  const progress = (w, b, what) => appendFileSync(path.join(ROOT, "aerial-progress.log"), `${new Date().toISOString()}\ts${w}\t${b}\t${what}\n`);
  const stopFile = path.join(ROOT, "STOP");
  if (existsSync(stopFile)) return { stopped: `STOP file present (${stopFile}): a person reads it and removes it before a rerun`, wall_seconds: 0, per_session: [] };
  const plan = JSON.parse(readFileSync(path.join(ROOT, "plan/batch.json"), "utf8")).filter((b) => !only || only.includes(b.id));
  const { sh, evalIn, jsonOf } = makeBb(BB);
const MIN_ALT = 60; // metres of camera altitude; the URL has t=0 (straight down)
const VW = 1600, VH = 1000, FOV_Y = 35; // the map is centred on the viewport centre (800,500); the clip is centred there too and sits below the white search card (top-left, to x 480 / y 175)
const CLIP = { x: 300, y: 180, w: 1000, h: 640 }, FILL = 0.85; // footprint must fit within 85% of the clip
const now = () => new Date().toISOString(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = new Set(plan.map((b) => b.key));
const rings = new Map();
for (const line of readFileSync(OSM, "utf8").split("\n")) {
  const l = line.trim().replace(/^\x1e/, ""); if (!l) continue;
  const f = JSON.parse(l), p = f.properties, key = p["@type"][0] + p["@id"];
  if (!want.has(key) || !f.geometry) continue;
  const polys = f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates];
  rings.set(key, polys.map((q) => q[0]));
}
function footprint(key) { // area centroid + metric half-extents about it; metres are taken from the first vertex (large absolute coordinates lose the centroid to rounding)
  const rs = rings.get(key); if (!rs) throw new Error(`no outline for ${key} in ${OSM}`);
  const [lo0, la0] = rs[0][0], kx = 111320 * Math.cos(la0 * Math.PI / 180), ky = 110540;
  const m = (p) => [(p[0] - lo0) * kx, (p[1] - la0) * ky];
  let A = 0, cx = 0, cy = 0;
  for (const r of rs) for (let i = 0; i < r.length - 1; i++) { const [x1, y1] = m(r[i]), [x2, y2] = m(r[i + 1]); const c = x1 * y2 - x2 * y1; A += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c; }
  A /= 2; if (Math.abs(A) < 1e-6) throw new Error(`degenerate outline ${key}`); cx /= 6 * A; cy /= 6 * A;
  let hx = 0, hy = 0; for (const r of rs) for (const p of r) { const [x, y] = m(p); hx = Math.max(hx, Math.abs(x - cx)); hy = Math.max(hy, Math.abs(y - cy)); }
  return { lat: la0 + cy / ky, lon: lo0 + cx / kx, hx, hy, area_m2: Math.abs(A) };
}
function altFor(f) { // ground m per px at the viewport centre = 2 tan(FOV_Y/2) * alt / VH
  const k = (2 * Math.tan(FOV_Y / 2 * Math.PI / 180)) / VH;
  const need = Math.max((2 * f.hx) / (CLIP.w * FILL), (2 * f.hy) / (CLIP.h * FILL)); // m/px
  return Math.max(MIN_ALT, Math.ceil(need / k));
}
const queue = plan.filter(({ id, key }) =>
  needsCapture(path.join(ROOT, "captures", id), "aerial", key, (message) => progress("-", id, message)));
let stopped = null;
const stats = Array.from({ length: NS }, (_, i) => ({ session: `s${i + 1}`, loads: 0, kept: 0, failed: 0, restarts: 0 }));
function stop(w, reason, extra) { writeStop(stopFile, { at: now(), session: w, reason, ...extra }); progress(w, "-", `STOP ${reason}`); console.log("STOP", reason); return reason; }
async function worker(wi) {
  const st = stats[wi], w = wi + 1, name = workerSession("aerial", TAG, w);
  let opened = false, sessionStart = 0, fails = 0;
  const open = async (url) => {
    const r = await sh(name, ["open", url, "--remote", "--wait", "domcontentloaded", "--timeout", "60000", "-s", name], 90000);
    const j = jsonOf(r.out);
    if (j?.browserbaseSessionId) { sessionStart = Date.now(); await sh(name, ["viewport", String(VW), String(VH), "-s", name], 30000); }
    opened = !r.err; return !r.err;
  };
  while (!stopped && !existsSync(stopFile)) {
    const b = queue.shift(); if (!b) break;
    const dir = path.join(ROOT, "captures", b.id); mkdirSync(dir, { recursive: true });
    const f = footprint(b.key), alt = altFor(f), mpp = (2 * Math.tan(FOV_Y / 2 * Math.PI / 180) * alt) / VH, z = +Math.log2(156543.03392 * Math.cos(f.lat * Math.PI / 180) / mpp).toFixed(2);
    const url = `https://www.google.com/maps/@${f.lat.toFixed(7)},${f.lon.toFixed(7)},${alt}a,${FOV_Y}y,0h,0t/data=!3m1!1e3`;
    if (existsSync(stopFile)) break;
    const loadStart = Date.now(); st.loads++;
    if (opened && Date.now() - sessionStart > restartAfterMs) { await sh(name, ["stop", "-s", name, "--force"], 30000); opened = false; st.restarts++; }
    let ok = await open(url);
    if (!ok) { st.restarts++; await sh(name, ["stop", "-s", name, "--force"], 30000); await sleep(1500); ok = await open(url); }
    let fail = ok ? null : "load failed";
    let u = "", text = "";
    if (!fail) {
      for (let i = 0; i < 30 && !u; i++) { u = (await evalIn(name, "location.href")) || ""; if (!u) await sleep(1000); }
      text = (await evalIn(name, "document.body ? document.body.innerText : ''")) || "";
      while (u && (/\/sorry\//u.test(u) || STOP_TEXT.test(text)) && Date.now() - loadStart < CHALLENGE_MS) { // Browserbase is clearing it
        await sleep(1000);
        u = (await evalIn(name, "location.href")) || u; text = (await evalIn(name, "document.body ? document.body.innerText : ''")) || "";
      }
      if (!u) fail = "no address";
      else if (/\/sorry\//u.test(u) || STOP_TEXT.test(text)) { stopped = stop(w, "challenge page not cleared (block page / CAPTCHA)", { id: b.id, url: u.replace(/\?.*/, "") }); break; }
      else if (/consent\.google\./u.test(u) || /Before you continue/u.test(text)) { stopped = stop(w, "consent wall (not clicked)", { id: b.id }); break; }
    }
    if (!fail) {
      await sleep(SETTLE_MS);
      text = (await evalIn(name, "document.body ? document.body.innerText : ''")) || "";
      if (STOP_TEXT.test(text)) { stopped = stop(w, "block text after load", { id: b.id }); break; }
      const file = path.join(dir, "aerial.jpg");
      const r = await sh(name, ["screenshot", "--type", "jpeg", "--quality", "90", "--clip", `${CLIP.x},${CLIP.y},${CLIP.w},${CLIP.h}`, "-p", file, "-s", name], 60000);
      if (r.err || !existsSync(file)) fail = "screenshot failed";
      else if (statSync(file).size < MIN_BYTES) fail = `small image (${statSync(file).size} bytes): blank?`;
      else {
        const attr = (text.match(/Imagery\s*©[^\n]*/u) || [""])[0].slice(0, 200);
        writeFileSync(path.join(dir, "aerial.json"), JSON.stringify({ id: b.id, key: b.key, source: "Google Maps satellite via Browserbase (private reference)", centre: [+f.lat.toFixed(7), +f.lon.toFixed(7)], centre_rule: "footprint area centroid", altitude_m: alt, zoom_equivalent: z, m_per_px: +mpp.toFixed(3), tilt: 0, heading: 0, fov_y: FOV_Y, url_form: "@lat,lon,<alt>a,35y,0h,0t/data=!3m1!1e3", footprint_area_m2: +f.area_m2.toFixed(0), footprint_half_extent_m: [+f.hx.toFixed(1), +f.hy.toFixed(1)], clip_px: CLIP, top_down: true, captured_at: now(), imagery_attribution: attr, final_url: u.replace(/\?.*/, ""), bytes: statSync(file).size }, null, 1));
      }
      if (fail) rmSync(file, { force: true });
    }
    if (fail) { st.failed++; fails++; await sh(name, ["stop", "-s", name, "--force"], 30000); opened = false; st.restarts++; if (!b.retried) { b.retried = true; queue.unshift(b); }  progress(w, b.id, `fail: ${fail}`); if (fails >= MAX_FAILS) { stopped = stop(w, `${MAX_FAILS} failures in a row`, { last: fail }); break; } }
    else { fails = 0; st.kept++; progress(w, b.id, `ok alt${alt} z${z} ${f.lat.toFixed(6)},${f.lon.toFixed(6)}`); }
  }
  await sh(name, ["stop", "-s", name], 30000);
}
  const t0 = Date.now();
  await Promise.all(stats.map((_, i) => sleep(i * 4000).then(() => worker(i))));
  const summary = { tag: TAG, n: plan.length, sessions: NS, wall_seconds: Math.round((Date.now() - t0) / 1000), stopped, per_session: stats };
  writeFileSync(path.join(ROOT, `aerial-sessions-${TAG}.json`), `${JSON.stringify(summary, null, 1)}\n`);
  return summary;
}
