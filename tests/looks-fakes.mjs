// Fakes for the looks batch tests (PHP-369): a Browserbase wrapper and an fx binary as scripts. No network, no model.
// Modes come from the environment: FAKE_BB_MODE, FAKE_BB_LOG; FAKE_FX_MODE, FAKE_FX_LOG.

export const FAKE_BB = `#!/usr/bin/env node
// A fake browse wrapper. FAKE_BB_MODE: ok | late-date | captcha | consent | open-fails. FAKE_BB_LOG: appended one line per open.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const a = process.argv.slice(2), mode = process.env.FAKE_BB_MODE ?? "ok";
const out = (o) => console.log(JSON.stringify(o));
if (a[0] === "open") {
  if (mode === "log-sessions") appendFileSync(process.env.FAKE_BB_LOG + ".sessions", JSON.stringify([process.env.BROWSE_SESSION, a[a.indexOf("-s") + 1]]) + "\\n");
  appendFileSync(process.env.FAKE_BB_LOG, Date.now() + " " + a[1] + "\\n");
  if (mode === "open-fails") { console.log("Error: open failed"); process.exit(1); }
  out({ browserbaseSessionId: "fake-session" });
} else if (a[0] === "eval") {
  if (a[1] === "location.href") {
    // The panorama is where the last open asked, looking where it asked (the marks need a pose that sees the building).
    const last = readFileSync(process.env.FAKE_BB_LOG, "utf8").trim().split("\\n").at(-1).split(" ").slice(1).join(" ");
    const q = /viewpoint=([-\\d.]+),([-\\d.]+)&heading=([-\\d.]+)&pitch=([-\\d.]+)&fov=([-\\d.]+)/.exec(last);
    const at = q ? q[1] + "," + q[2] + ",3a," + q[5] + "y," + q[3] + "h," + (90 + Number(q[4])) + "t" : /@([-\\d.]+,[-\\d.]+,3a,[\\d.]+y,[\\d.]+h,[\\d.]+t)/.exec(last)?.[1] ?? "1.0010,2.0020,3a,75y,90h,90t";
    out({ result: mode === "captcha" ? "https://www.google.com/sorry/index?continue=x" : mode === "consent" ? "https://consent.google.com/m?x" : "https://www.google.com/maps/@" + at + "/data=!3m6!1e1!3m4!1sFAKEPANO!2e" + (mode === "contributed" ? "2" : "0") + "!7i16384" });
  }
  else out({ result: mode === "captcha" ? "Our systems have detected unusual traffic" : mode === "consent" ? "Before you continue" : mode === "no-date" || (mode === "late-date" && readFileSync(process.env.FAKE_BB_LOG, "utf8").trim().split("\\n").length === 1) ? "Imagery © 2024 Fake" : "Image capture: May 2024. Imagery © 2024 Fake" });
} else if (a[0] === "screenshot") {
  // A real JPEG of the clip's size (the marks read and draw on it), noisy so it is not taken for a blank one.
  const file = a[a.indexOf("-p") + 1], clip = a[a.indexOf("--clip") + 1]?.split(",") ?? ["0", "0", "1200", "860"];
  if (mode === "small") writeFileSync(file, Buffer.alloc(100, 1));
  else execFileSync("magick", ["-size", clip[2] + "x" + clip[3], "xc:gray", "+noise", "Random", "-quality", "90", "jpeg:" + file]);
  out({ ok: true });
}
else out({});
`;

export const FAKE_FX = `#!/usr/bin/env node
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const args = process.argv.slice(2), task = args.at(-1), mode = process.env.FAKE_FX_MODE;
const m = /looks-check\\.mjs (\\S+) (\\S+) (\\S+) --model/.exec(task);
const [, batch, id, run] = m;
appendFileSync(process.env.FAKE_FX_LOG, JSON.stringify({ id, run, task, args: args.slice(0, -1), gatewayKey: "AI_GATEWAY_API_KEY" in process.env }) + "\\n");
const dir = batch + "/bundles/" + id + "/" + run;
mkdirSync(dir, { recursive: true });
if (["skeleton", "skeleton-bad", "partial", "refuse", "refuse-but-describe", "refuse-basis", "refuse-partly"].includes(mode)) {
  // A made-up writer: every pick cannot_tell, every basis none, then the real check, as the task says.
  const fill = (o, v) => JSON.parse(JSON.stringify(o).replace(/"FILL"/g, JSON.stringify(v)));
  const ans = JSON.parse(readFileSync(batch + "/bundles/" + id + "/answer-skeleton.json", "utf8"));
  const basis = JSON.parse(readFileSync(batch + "/bundles/" + id + "/basis-skeleton.json", "utf8"));
  const a = fill({ ...ans, answers: ans.answers }, "cannot_tell");
  a.shows_building = { answer: mode === "partial" || mode === "refuse-partly" ? "partly" : "yes", why: "made up" }; a.summary = "Seen in: none. A made-up building."; a.confidence = "low";
  if (mode === "skeleton-bad") a.shows_building = { answer: "maybe", why: "not one of yes, partly, no" };
  a.photos = Object.fromEntries(Object.keys(ans.photos ?? {}).map((f) => [f, mode.startsWith("refuse") ? "too_little" : "usable"]));
  if (mode === "refuse") a.shows_building = { answer: "no", why: "the only photo shows too little of it" };
  if (mode === "refuse-but-describe") a.summary = "Seen in: " + Object.keys(a.photos)[0] + ". A made-up building.";
  if (mode === "refuse-basis") { a.shows_building = { answer: "no", why: "refused" }; a.answers.window_panes = { pick: ["double"] }; } // a pick that rests on the refused photo (the summary stays clean)
  const b = fill(basis, "none");
  if (mode === "refuse-basis") b.window_panes = Object.keys(a.photos)[0];
  writeFileSync(dir + "/answer.json", JSON.stringify(a)); writeFileSync(dir + "/basis.json", JSON.stringify(b));
  const m2 = /run from (\\S+):\\n\\s+node (\\S+) (\\S+) (\\S+) (\\S+) --model (\\S+)/.exec(task);
  const r = spawnSync("node", [m2[2], m2[3], m2[4], m2[5], "--model", m2[6]], { cwd: m2[1], encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
  console.log(JSON.stringify({ usage: { input_tokens: 100, output_tokens: 10 }, steps: 3, resolved_provider: "token-pass" }));
  process.exit(0);
}
writeFileSync(dir + "/record.json", readFileSync(dir + "/request.json"));
const second = run.endsWith("-2");
const valid = mode === "invalid-twice" ? false : mode === "invalid-first" ? second : true;
writeFileSync(dir + "/check.json", JSON.stringify({ valid, problems: valid ? [] : ["answer.json: shows_building is not { answer }"], shows_building: { answer: "yes" } }));
if (mode === "crash") { console.error("ENOSPC: no space left on device, write"); process.exit(3); }
if (mode === "fx-error") { console.log(JSON.stringify({ error: "Token Pass: credits exhausted" })); process.exit(1); }
console.log(JSON.stringify({ usage: { input_tokens: 100, output_tokens: 10 }, steps: 3, resolved_provider: mode === "other-provider" ? "some-other" : "token-pass" }));
`;
