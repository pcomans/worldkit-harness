// The Browserbase wrapper's calls and the STOP file, shared by the street and aerial capture (PHP-369).
// `bb` is the wrapper script (browse CLI; BROWSE_SESSION names the session). Google is reached only through it
// (Street View and Earth captures go only through Browserbase, which handles their bot checks).
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

export const STOP_TEXT = /unusual traffic|not a robot|captcha|automated queries|our systems have detected|sorry\/index/iu;

// Tags label reports and can repeat across concurrent batches. Allocate
// once per worker so another batch cannot navigate or close its browser.
export function workerSession(prefix, tag, worker) {
  return `${prefix}-${tag}-${worker}-${randomBytes(6).toString("hex")}`;
}

export function makeBb(bb) {
  if (!bb || !existsSync(bb)) throw new Error(`the Browserbase wrapper ${bb} is not there (WK_BB): no capture runs without it`);
  const sh = (name, argv, timeoutMs = 90000) => new Promise((res) => execFile(bb, argv, { env: { ...process.env, BROWSE_SESSION: name }, timeout: timeoutMs, maxBuffer: 20e6 }, (err, so) => res({ err, out: String(so || "") })));
  const jsonOf = (s) => { const i = s.indexOf("{"); try { return JSON.parse(s.slice(i)); } catch { return null; } };
  const evalIn = async (name, expr) => { const r = await sh(name, ["eval", expr, "-s", name], 30000); const j = jsonOf(r.out); return r.err || !j ? null : j.result; };
  return { sh, jsonOf, evalIn };
}

/** Writes the STOP file once (the first reason stays). Any worker's challenge page that stays, or consent wall, stops all. */
export function writeStop(stopFile, record) {
  if (!existsSync(stopFile)) writeFileSync(stopFile, `${JSON.stringify(record, null, 1)}\n`);
}
