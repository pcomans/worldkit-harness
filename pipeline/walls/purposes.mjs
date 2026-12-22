// Photo review can explain a wall. It cannot set its dimensions or support.
import { cellOf } from "../lib/quad-grid.mjs";
import { createProjection } from "../lib/projection.mjs";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const rules = {
  R00: "unknown", R01: "enclosure", R02: "retaining", R03: "access_edge",
  R04: "guard_divider", R05: "screen", R06: "seat",
};
export const purposes = [
  "enclosure", "retaining", "access_edge", "guard_divider", "screen", "seat",
  "planting_edge", "architectural", "containment", "other", "unknown",
];
const sha = s => typeof s === "string" && /^[0-9a-f]{64}$/u.test(s);
const text = s => typeof s === "string" && s.trim().length > 0;
export const wallFile = "wall-purposes.json";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const spanId = (way, evidence) => hash([way,evidence.signature,evidence.positions]);

function validEvidence(d) {
  const e = d.evidence;
  return e && sha(e.signature) && Array.isArray(e.positions) && e.positions.length &&
    e.positions.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
      Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) && spanId(d.way,e) === d.span;
}

// The fitter rounds each plan coordinate to 0.0001 m. Two round trips
// through different local frames can disagree by just over 0.00014 m.
function sameTrace(a,b,frame) {
  if (!a || a.signature !== b.signature || a.positions.length !== b.positions.length) return false;
  return a.positions.every((p,i) => {
    const [x,y] = frame.toPlan(p), [u,v] = frame.toPlan(b.positions[i]);
    return Math.hypot(x-u,y-v) <= 0.0002;
  });
}

export function validateDecisions(data, place, file = wallFile) {
  if (data?.format !== "world-harness/wall-purposes" || data.version !== 3 ||
      Object.hasOwn(data,"place") || !Array.isArray(data.decisions))
    throw Error(`${file}: expected global wall-purposes version 3 without place`);
  const seen = new Set();
  for (const d of data.decisions) {
    const fields = ["way", "span", "purpose", "confidence", "model", "request_sha256", "best_view", "observation", "limitation"];
    if (d?.purpose === "other") fields.push("other");
    if (!d || Object.keys(d).length !== fields.length + 1 || !validEvidence(d) || !fields.every(k => text(d[k])) ||
        !sha(d.span) || !sha(d.request_sha256) || !purposes.includes(d.purpose) || d.purpose === "unknown" ||
        !["high", "medium", "low"].includes(d.confidence) || !/^(?:[ABCDNESW]|map_only)$/u.test(d.best_view))
      throw Error(`${file}: invalid decision for ${d?.way}`);
    if (seen.has(d.span)) throw Error(`${file}: duplicate decision for ${d.way} ${d.span}`);
    seen.add(d.span);
  }
  return data.decisions;
}

export function readWallPurposes(root, place, cells) {
  const file = join(root, wallFile);
  if (!existsSync(file)) return [];
  let data;
  try {
    data = JSON.parse(readFileSync(file));
  } catch (cause) {
    throw Error(`${file}: unreadable decision file`, { cause });
  }
  const decisions = validateDecisions(data, place, file);
  if (!cells) return decisions;
  const selected = new Set(cells);
  return decisions.filter(d=>d.evidence.positions.some(([lon,lat])=>selected.has(cellOf(lat,lon))));
}

// The same way can have several purposes. Neither its part number nor the
// solver's global station number survives a gate, a cell cut or a map edit.
export function reportPurposes({ place, coverage, runs, decisions, partial }) {
  const frame = createProjection(place.origin);
  const geographic = p => frame.toLonLat(p);
  const pending = new Map(decisions.map(d => [d.span, d]));
  const result = { version: 2, place: place.id, total: 0, reviewed: 0, unknown: 0, unmatched: [], stale: [] };
  const seen = new Set();
  for (const [way, row] of Object.entries(coverage)) {
    const { kind, tags, height_m, parts } = runs[way];
    row.purposes = parts.map(({ role, contact, trace, support, height, constraint, length, basis, reason }) => {
      const line = trace.map(t => t.slice(0, 4));
      // Each sample is a pair of plan positions followed by vertical bounds.
      const positions = line.flatMap(p => [geographic(p.slice(0,2)), geographic(p.slice(2,4))]);
      const evidence = {signature:hash([kind,height_m,Object.entries(tags).sort(),contact]),positions};
      const span = spanId(way,evidence);
      if (seen.has(span)) throw Error(`${way}: ambiguous wall span ${span}`);
      seen.add(span);
      const purpose = rules[role];
      if (!purpose) throw Error(`${way}: unknown wall role ${role}`);
      const part = { span, evidence, purpose, basis, reason, support, constraint, height, contact, length_m: length, line };
      result.total++;
      const matches = decisions.filter(d => d.span === span || (d.way === way && sameTrace(d.evidence,evidence,frame)));
      const [review] = matches;
      if (matches.length > 1 || (review && !pending.has(review.span))) throw Error(`${way}: ambiguous review for span ${span}`);
      if (!review) {
        if (purpose === "unknown") result.unknown++;
        return part;
      }
      if (review.way !== way)
        throw Error(`${wallFile}: ${way} cannot take this decision for ${review.way}`);
      pending.delete(review.span);
      if (purpose !== "unknown") {
        result.stale.push({ way, span, reason: "classified by rule" });
        return part;
      }
      result.reviewed++;
      return { ...part, purpose: review.purpose, basis: "Photo review", reason: review.observation, rule: { basis, reason }, review };
    });
  }
  for (const { way, span } of pending.values()) {
    if (partial && (!coverage[way] || coverage[way].outside_m > 0)) result.unmatched.push(span);
    else result.stale.push({ way, span, reason: "span changed or removed" });
  }
  return result;
}
