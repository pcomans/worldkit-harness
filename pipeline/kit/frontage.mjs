// Wall-relative architectural details. GPT-6.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildingFrame, markNumbers } from "../lib/building-file.mjs";
import { PALETTE } from "../lib/look-file.mjs";
import { shells } from "./shells.mjs";

const palette = new Set(PALETTE.swatches.map((s) => s.id));
export const trim = "painted_smooth.0",
  glass = "glass.0",
  rail = "painted_smooth.6";
export const edge = (value) => typeof value === "string" && /^e(0|[1-9]\d*)$/.test(value);
export const colour = (value) => palette.has(value);
export const between = (lo, hi) => (x) => Number.isFinite(x) && x >= lo && x <= hi;
export function checked(input, rules, fail, path = "config") {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail(path, "expected an object");
  for (const k of Object.keys(input)) if (!Object.hasOwn(rules, k) && k !== "ev") fail(path + "." + k, "unknown field");
  for (const [k, test] of Object.entries(rules)) if (!test(input[k])) fail(path + "." + k, "invalid or missing value");
  if (typeof input.ev !== "string" || !input.ev.trim()) fail(path + ".ev", "missing evidence");
  markNumbers([{ object: input, path }], fail);
  return input;
}

export function frontage(site, front, source, volumes = []) {
  const origin = Number(front.slice(1));
  if (origin >= site.outline.length || site.courtyards?.length)
    throw Error(site.key + ": expected an exterior wall on a single ring");
  const frame = { origin: front + ".start", u_along: [front] };
  const { footprint } = buildingFrame(
    { key: { map_id: site.key }, frame: { origin, u_along: [origin] } },
    { fits: true, outline: site.outline },
  );
  const points = footprint.slice(origin).concat(footprint.slice(0, origin));
  const madeBy =
    "pipeline/families/" +
    source +
    " sha256:" +
    createHash("sha256")
      .update(readFileSync(new URL("../families/" + source, import.meta.url)))
      .digest("hex");
  const kit = shells(site.key, volumes, madeBy);
  const wall = (i) => kit.wallAxes(points[i], points[(i + 1) % points.length]);
  return { frame, volumes, points, wall, ...kit };
}

// Each opening sits in front of its wall, with a projecting frame, sill and sash.
export function windowBay(kit, mesh, W, x, width, bottom, top, panes = 2, casing = trim) {
  const a = x - width / 2,
    b = x + width / 2;
  mesh.shell(casing, kit.ringTris(W, a - 0.075, b + 0.075, bottom - 0.075, top + 0.075, 0.085, -0.026, 0.068));
  mesh.shell(glass, kit.box(W, a, b, -0.012, 0.014, bottom, top));
  for (let i = 1; i < panes; i++) {
    const p = a + (width * i) / panes;
    mesh.shell(casing, kit.box(W, p - 0.024, p + 0.024, 0.006, 0.042, bottom + 0.005, top - 0.005));
  }
  mesh.shell(casing, kit.box(W, a - 0.11, b + 0.11, -0.018, 0.105, bottom - 0.11, bottom - 0.055));
}

// Steps and the matching raking handrail in the same local frame.
export function flight(kit, mesh, W, x, width, depth, run, base, rise, finish) {
  const count = Math.ceil(rise / 0.18),
    tread = run / count;
  for (let i = 0; i < count; i++) {
    const z = base + (rise * (i + 1)) / count;
    mesh.shell(
      finish,
      kit.box(
        W,
        x,
        x + width,
        depth - (i + 1) * tread + 0.001,
        depth - i * tread,
        Math.max(base + 0.008, z - rise / count - 0.015),
        z,
      ),
    );
  }
  for (const s of [x + 0.055, x + width - 0.055]) {
    for (let i = 0; i <= count; i += 2) {
      const z = base + (rise * i) / count,
        d = depth - (run * i) / count;
      mesh.shell(rail, kit.box(W, s - 0.021, s + 0.021, d - 0.022, d + 0.022, z + 0.02, z + 0.98));
    }
    mesh.shell(
      rail,
      kit.boxTris((i, j, k) => W.at(s - 0.03 + i * 0.06, depth - j * run, base + j * rise + 0.96 + k * 0.06)),
    );
  }
}
