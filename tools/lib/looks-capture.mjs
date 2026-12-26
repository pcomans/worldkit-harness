// Street View capture on Browserbase (PHP-369, PHP-280's first piece: the one copy of the capture path; ported from a
// batch's own capture script). Per view: one load, a 12 m retry either side, official Google panoramas only, a capture
// date required, one aimed reload when the first load is badly aimed. N sessions. Browserbase handles Google's challenge
// pages: one gets challengeMs to clear; a challenge still there after that, or a consent wall (never clicked), is no
// photo of the building, so it writes <batch>/STOP and stops every worker.
// Reads <batch>/plan/batch.json; writes <batch>/captures/<id>/<view>.jpg + .json, captures.jsonl, progress.log.
// Returns { stopped, wall_seconds, per_session }; stopped is a reason string or null. The caller refuses on it.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MIN_BYTES, needsCapture } from "./looks-capture-pair.mjs";
import { makeBb, STOP_TEXT, workerSession, writeStop } from "./looks-bb.mjs";

// The street view's frame (PHP-373: the one copy; tools/lib/looks-mark.mjs reads it to place the target's edges in a photo): the
// browser's viewport, and the clip of it the photo is (x, y, width, height; the left strip is Maps' own panel).
export const FRAME = Object.freeze({ viewport: Object.freeze([1600, 1000]), clip: Object.freeze([330, 70, 1200, 860]) });

export async function captureStreet({ batch: ROOT, bb: BB, settleMs: SETTLE_MS, challengeMs: CHALLENGE_MS = 30000, sessions: NS = 5, tag: TAG = "run", maxFails: MAX_FAILS = 4, restartAfterMs = 230000 }) {
  if (!ROOT || !BB || !Number.isFinite(SETTLE_MS) || !Number.isFinite(CHALLENGE_MS)) throw new Error("captureStreet: batch, bb and settleMs are required");
  const OUT = path.join(ROOT, "captures");
  const batch = JSON.parse(readFileSync(path.join(ROOT, "plan/batch.json"), "utf8"));
  mkdirSync(OUT, { recursive: true });
  const stopFile = path.join(ROOT, "STOP");
  if (existsSync(stopFile)) return { stopped: `STOP file present (${stopFile}): a person reads it and removes it before a rerun`, wall_seconds: 0, per_session: [], failed_views: [] };
  const { sh, evalIn, jsonOf } = makeBb(BB);
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const progress = (w, b, v, what) => appendFileSync(path.join(ROOT, "progress.log"), `${now()}\ts${w}\t${b}\t${v}\t${what}\n`);
const pagelog = (w, v, url) => appendFileSync(path.join(OUT, "pages.log"), `${now()}\ts${w}\t${v}\t${url}\n`);
const DEG = Math.PI / 180;
const PANO = /@(-?[\d.]+),(-?[\d.]+),([\d.]+)a,([\d.]+)y,(?:([\d.]+)h,)?([\d.]+)t\/data=([^?]*)/u;
function parse(u) { const m = u.match(PANO); if (!m) return null; const id = (m[7].match(/!1s([^!]+)/u) || [])[1] || null; const src = (m[7].match(/!2e(\d+)/u) || [])[1] ?? null; return { lat: +m[1], lon: +m[2], fov: +m[4], heading: +(m[5] ?? 0), tilt: +m[6], pano_id: id, official: src === "0" }; }
function rel(a, b) { const kx = 111320 * Math.cos(a.lat * DEG), ky = 110540; const dx = (b.lon - a.lon) * kx, dy = (b.lat - a.lat) * ky; return { dist: Math.hypot(dx, dy), bearing: (Math.atan2(dx, dy) / DEG + 360) % 360 }; }
function moved(lat, lon, bearingDeg, m) { const kx = 111320 * Math.cos(lat * DEG), ky = 110540; return [+(lat + (Math.cos(bearingDeg * DEG) * m) / ky).toFixed(7), +(lon + (Math.sin(bearingDeg * DEG) * m) / kx).toFixed(7)]; }
function stop(w, reason, extra = {}) { writeStop(stopFile, { at: now(), session: w, reason, ...extra }); progress(w, "-", "-", `STOP ${reason}`); console.log("STOP", w, reason); return reason; }


const stats = Array.from({ length: NS }, (_, i) => ({ session: `s${i + 1}`, loads: 0, captchas: 0, blocks: 0, consent_walls: 0, failed_loads: 0, kept: 0, session_restarts: 0, buildings: 0, started: null, ended: null, browserbase_session_ids: [] }));
const queue = batch.map((b) => ({ ...b, views: b.views.filter((v) =>
  needsCapture(path.join(OUT, b.id), v.id, b.key, (message) => progress("-", b.id, v.id, message))) }));
let stopped = null;
const failedViews = []; // views that failed every try: never dropped quietly (the caller refuses on them)

async function worker(wi) {
  const st = stats[wi], w = wi + 1, name = workerSession("p200", TAG, w);
  let fails = 0, opened = false, sessionStart = 0;
  st.started = now();
  const open = async (url) => {
    const r = await sh(name, ["open", url, "--remote", "--wait", "domcontentloaded", "--timeout", "60000", "-s", name], 90000);
    const j = jsonOf(r.out);
    if (j?.browserbaseSessionId && !st.browserbase_session_ids.includes(j.browserbaseSessionId)) { st.browserbase_session_ids.push(j.browserbaseSessionId); sessionStart = Date.now(); await sh(name, ["viewport", String(FRAME.viewport[0]), String(FRAME.viewport[1]), "-s", name], 30000); }
    opened = !r.err;
    return { err: r.err ? String(r.out || r.err.message).replace(/https?:\/\/\S*/g, "<url>").split("\n").find((l) => /rror|fail|timeout/i.test(l)) || "open failed" : null };
  };
  async function load(vid, url) {
    if (existsSync(stopFile)) return { stop_seen: true };
    const loadStart = Date.now(); st.loads += 1;
    pagelog(w, vid, url);
    const res = { started: now(), session: `s${w}` };
    // A Browserbase session ends after 300 s (the project default; `open --remote` takes no timeout): start a fresh one before 230 s.
    if (opened && Date.now() - sessionStart > restartAfterMs) { await sh(name, ["stop", "-s", name, "--force"], 30000); opened = false; st.session_restarts += 1; }
    let o = await open(url);
    if (o.err) { // a Browserbase session lasts 300 s by default: restart the session once, then load again (the same load, not a new one)
      st.session_restarts += 1; await sh(name, ["stop", "-s", name, "--force"], 30000); await sleep(1500);
      o = await open(url);
      if (o.err) { res.error = "load: " + o.err; return res; }
    }
    let u = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) { u = (await evalIn(name, "location.href")) || ""; if (/consent\.google\./u.test(u) || (/\/sorry\//u.test(u) && Date.now() - loadStart >= CHALLENGE_MS)) break; if (PANO.test(u) && /!1s/u.test(u)) break; await sleep(1000); }
      if (u) break;  // an empty address for 30 s = the session is dead (not the page): restart it and load the same view again, once
      st.session_restarts += 1; await sh(name, ["stop", "-s", name, "--force"], 30000); opened = false; await sleep(1500);
      const o2 = await open(url); if (o2.err) { res.error = "load: " + o2.err; return res; }
    }
    if (!u) { res.error = "session dead twice: no address"; return res; }
    let text = (await evalIn(name, "document.body ? document.body.innerText : ''")) || "";
    if (/\/sorry\//u.test(u) || STOP_TEXT.test(text)) { res.stop = "challenge page not cleared (block page / CAPTCHA / unusual traffic text)"; res.url = u; return res; }
    if (/consent\.google\./u.test(u) || /Before you continue/u.test(text)) { res.stop = "consent wall (not clicked: stop and report)"; st.consent_walls += 1; res.url = u; return res; }
    if (!(PANO.test(u) && /!1s/u.test(u))) { res.error = "no panorama (map shown)"; res.url = u; return res; }
    await sleep(SETTLE_MS);
    u = (await evalIn(name, "location.href")) || u;
    text = (await evalIn(name, "document.body ? document.body.innerText : ''")) || "";
    if (STOP_TEXT.test(text)) { res.stop = "block / unusual traffic text after load"; return res; }
    res.url = u; res.pano = parse(u);
    res.capture_date = (text.match(/Image capture:\s*([A-Z][a-z]+ \d{4})/u) || [])[1] || null;
    res.no_imagery = /No Street View imagery|Street View is not available/iu.test(text);
    return res;
  }
  const shot = async (file) => { const r = await sh(name, ["screenshot", "--type", "jpeg", "--quality", "90", "--clip", FRAME.clip.join(","), "-p", file, "-s", name], 60000); return !r.err; };
  outer: for (let b; (b = queue.shift()); ) {
    if (stopped || existsSync(stopFile)) break;
    st.buildings += 1;
    const dir = path.join(OUT, b.id); mkdirSync(dir, { recursive: true });
    for (const v of b.views) {
      if (stopped || existsSync(stopFile)) break outer;
      const tag = v.id;
      const target = { lat: v.target[0], lon: v.target[1] };
      const base = v.cam;
      const tries = [base, moved(base[0], base[1], (v.heading + 90) % 360, 12), moved(base[0], base[1], (v.heading + 270) % 360, 12)];
      const reasons = []; let got = false;
      for (let t = 0; t < tries.length; t++) {
        const cam = tries[t];
        const heading = (rel({ lat: cam[0], lon: cam[1] }, target).bearing + 360) % 360;
        const url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${cam[0]},${cam[1]}&heading=${heading.toFixed(1)}&pitch=${v.pitch}&fov=${v.fov}`;
        let r = await load(tag, url);
        // The first page of a new session never shows the date: load it again before looking from somewhere else.
        if (r.pano?.official && !r.capture_date && !r.stop && !r.error) r = await load(tag, url);
        if (r.stop_seen) break outer;
        const rec = { bid: b.id, key: b.key, view: v.id, file: null, try: t + 1, planned_cam: cam, target: v.target, faces: v.face_edges, facing: v.facing, street_group: v.street_group, requested: { heading: +heading.toFixed(1), pitch: v.pitch, fov: v.fov }, ...r };
        if (r.stop) { stopped = stop(w, r.stop, { view: tag, url: r.url }); if (/consent/.test(r.stop)) st.consent_walls += 0; else if (/CAPTCHA|unusual|sorry/i.test(r.stop)) st.captchas += 1; else st.blocks += 1; appendFileSync(path.join(OUT, "captures.jsonl"), JSON.stringify(rec) + "\n"); break outer; }
        let fail = r.error || (r.no_imagery && !r.pano?.official ? "no imagery text" : null);
        if (!fail && r.pano && !r.pano.official) fail = "contributed panorama (not Google's car)";
        if (!fail && !r.capture_date) fail = "no capture date shown (an indoor or business panorama)";
        if (!fail && r.pano) {
          const rp0 = rel({ lat: r.pano.lat, lon: r.pano.lon }, target);
          const err0 = ((r.pano.heading - rp0.bearing + 540) % 360) - 180;
          if (Math.abs(err0) > v.fov / 4) {
            const aimed = r.url.replace(/,[\d.]+y,(?:[\d.]+h,)?[\d.]+t\//u, `,${v.fov}y,${rp0.bearing.toFixed(2)}h,${(90 + v.pitch).toFixed(2)}t/`);
            const r2 = await load(tag + " aimed", aimed);
            if (r2.stop_seen) break outer;
            if (r2.stop) { stopped = stop(w, r2.stop, { view: tag, url: r2.url }); if (/CAPTCHA|unusual|sorry/i.test(r2.stop)) st.captchas += 1; else st.blocks += 1; break outer; }
            progress(w, b.id, `${tag} aimed (first load off by ${err0.toFixed(0)} deg)`, r2.error ? `fail: ${r2.error}` : `ok pano ${r2.pano?.pano_id}`);
            rec.first_load = { pano: r.pano, heading_error_deg: +err0.toFixed(1), url: r.url };
            if (!r2.error && r2.pano) Object.assign(rec, { url: r2.url, pano: r2.pano, capture_date: r2.capture_date || r.capture_date, aimed_load: true });
            r.pano = rec.pano;
          }
        }
        if (!fail) {
          const file = path.join(dir, `${tag}.jpg`);
          if (!(await shot(file)) || !existsSync(file)) { fail = "screenshot failed"; rmSync(file, { force: true }); }
          else {
            const rp = rel({ lat: r.pano.lat, lon: r.pano.lon }, target);
            Object.assign(rec, { file: path.relative(ROOT, file), bytes: statSync(file).size, source: "Google Street View via Browserbase (private test material)", pano_to_target_m: +rp.dist.toFixed(1), pano_from_planned_m: +rel({ lat: cam[0], lon: cam[1] }, r.pano).dist.toFixed(1), heading_error_deg: +(((r.pano.heading - rp.bearing + 540) % 360) - 180).toFixed(1), taken_at: now() });
            if (rec.bytes < MIN_BYTES) { fail = `small image (${rec.bytes} bytes): blank?`; rmSync(file, { force: true }); } // never kept: a rerun must not take it for a usable view
            else writeFileSync(file.replace(/\.jpg$/u, ".json"), JSON.stringify(rec, null, 1));
          }
        }
        appendFileSync(path.join(OUT, "captures.jsonl"), JSON.stringify({ ...rec, result: fail || "ok" }) + "\n");
        progress(w, b.id, `${tag} try ${t + 1}`, fail ? `fail: ${fail}` : `ok ${r.capture_date} pano ${r.pano.pano_id} ${rec.pano_from_planned_m} m from plan, heading err ${rec.heading_error_deg}`);
        console.log(`s${w}`, tag, t + 1, fail || `ok ${r.capture_date}`);
        if (fail) reasons.push(fail);
        if (fail) { st.failed_loads += 1; if (r.error || /blank|screenshot/u.test(fail)) fails += 1; if (fails >= MAX_FAILS) { stopped = stop(w, `${MAX_FAILS} failed loads in a row`, { last: fail }); st.blocks += 1; break outer; } continue; }
        fails = 0; st.kept += 1; got = true; break;
      }
      if (!got && !stopped) failedViews.push({ id: b.id, view: v.id, reasons });
    }
  }
  st.ended = now();
  await sh(name, ["stop", "-s", name], 30000);
}
  const t0 = Date.now();
  await Promise.all(stats.map((_, i) => sleep(i * 4000).then(() => worker(i))));
  const wall = Math.round((Date.now() - t0) / 1000);
  const summary = { tag: TAG, n_buildings: batch.length, sessions: NS, wall_seconds: wall, stopped, per_session: stats, failed_views: failedViews };
  writeFileSync(path.join(ROOT, `sessions-${TAG}.json`), `${JSON.stringify(summary, null, 1)}\n`);
  return summary;
}
