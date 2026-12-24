// Attached flats. The ground floor follows the chord of the frontage.
// Three faces per bay, separated by a single recessed wall.
import earcut from "earcut";
import { flight, checked, edge, colour, between, frontage, windowBay, rail, glass } from "../kit/frontage.mjs";

export const name = "canted-bays";
export const version = 3;
const oneOf =
  (...values) =>
  (x) =>
    values.includes(x);
export function readConfig(input, fail) {
  const rules = {
    front: edge,
    end: edge,
    bays: oneOf(2, 3),
    upper: oneOf(1, 2, 3),
    lower: oneOf(1, 2),
    garage: oneOf("wide-left", "left", "right", "both", "middle", "none"),
    garage_style: oneOf("none", "panel", "glazed", "shutter"),
    entry: oneOf("left", "right", "centre", "paired", "extension"),
    portal: oneOf("gate", "porch", "arched-porch", "arch", "stair", "double", "pediment"),
    centre: oneOf("blind", "single", "pair", "stair"),
    lower_panes: oneOf(2, 3),
    finish: oneOf("diamonds", "plain", "brackets", "panels", "escape", "stepped"),
    wall: colour,
    plinth: colour,
    trim: colour,
    left_m: between(0, 6),
    right_m: between(0, 6),
  };
  if (input?.finish === "stepped") rules.upper_roof_m = x => Number.isFinite(x) && x > 0;
  checked(input, rules, fail);
  if ((input.garage_style === "none") !== (input.garage === "none"))
    fail("config.garage_style", "specify a door finish exactly when the frontage has a garage");
  if (["porch", "arched-porch"].includes(input.portal) && !["left", "right"].includes(input.entry))
    fail("config.portal", "a tall porch must replace the window below an outer bay");
  if (input.portal === "stair" && input.entry !== "centre")
    fail("config.portal", "an open stair requires a central entrance");
  if (input.portal === "arch" && input.lower !== 2)
    fail("config.portal", "a fanlight arch needs a two-storey base");
  return { ...input, listed: [] };
}

// Use mapped angles where present. On a flat outline divide the frontage evenly.
function project(W, count) {
  const pitch = W.L / count;
  const points = [];
  for (let i = 0; i < count; i++) {
    const a = i * pitch + (i ? 0.42 : 0);
    const b = (i + 1) * pitch - (i === count - 1 ? 0 : 0.42);
    for (const [x, d] of [
      [a, 0],
      [a + 0.67, 0.78],
      [b - 0.67, 0.78],
      [b, 0],
    ])
      points.push(W.at(x, d, 0).slice(0, 2));
  }
  return points;
}

// Draw a closed section in the plane of a wall. The jambs and arch are one
// continuous strip, so their seams cannot overlap in projection.
function section(kit, wall, poly, back, face) {
  const area = poly.reduce((sum, [x, y], i) => {
    const [u, v] = poly[(i + 1) % poly.length];
    return sum + x * v - y * u;
  }, 0);
  if (area < 0) poly = poly.slice().reverse();
  const indices = earcut(poly.flat());
  const caps = [];
  for (let i = 0; i < indices.length; i += 3) caps.push(indices.slice(i, i + 3));
  return kit.prismU(poly, back, face, caps).map(t => t.map(([d, s, z]) => wall.at(s, d, z)));
}

function head(x, r, spring, rise) {
  if (!rise) return [[x - r, spring], [x + r, spring]];
  return Array.from({ length: 17 }, (_, j) => {
    const a = Math.PI * j / 16;
    return [x - r * Math.cos(a), spring + rise * Math.sin(a)];
  });
}

// A porch, unlike a shallow door surround, removes the ground wall from
// the foot of the steps to the head of the upper opening.
function entranceLayout(c, W, front, station, extension, key) {
  const L = W.L;
  if (c.entry === "paired" && c.bays !== 3) throw Error(key + ": paired entrances need two gaps between three bays");
  if (c.entry === "centre" && c.bays !== 2) throw Error(key + ": a centre entrance needs two bays");
  if (c.entry === "extension" && (extension.L < 1.22 || extension.t[0] * W.t[0] + extension.t[1] * W.t[1] < 0.98))
    throw Error(key + ": the entrance needs a straight continuation beyond the last bay");
  const betweenBays = k => (station(front[k]) + station(front[k + 1])) / 2;
  const locations = {
    left: [L * 0.24],
    right: [L * (c.garage === "wide-left" ? 0.87 : 0.76)],
    centre: [betweenBays(3)],
    paired: c.bays === 3 ? [betweenBays(3), betweenBays(7)] : [],
    extension: [extension.L / 2],
  };
  const porch = ["porch", "arched-porch"].includes(c.portal);
  const tall = porch || c.portal === "stair";
  const depth = tall ? 2.55 : c.portal === "arch" ? 0.54 : 0;
  if (tall && c.lower !== 2) throw Error(key + ": a tall stair needs a two-storey base");
  const ext = c.entry === "extension";
  if (ext && depth) throw Error(key + ": a deep recess must lie within the bay frontage");
  return locations[c.entry].map(x => {
    const r = ext ? Math.min(extension.L * 0.36, 0.77)
      : porch ? Math.min(L * 0.176, 1.58)
      : c.garage === "wide-left" ? Math.min(L * 0.086, 0.75)
      : c.portal === "double" ? 1.02
      : c.portal === "stair" ? 0.93
      : c.entry === "paired" ? 0.85 : Math.min(L * 0.091, 0.77);
    return { wall: ext ? extension : W, x, r, depth, tall, ext };
  });
}

// The tall centre gate shares its lintel with a panel door and vent.
function sideDoor(kit, c, wall, left, right, z, apex) {
  if (right - left < 0.45) throw Error("insufficient width for side door beside the central gate");
  const mesh = kit.solid("side-door", "none", c.ev);
  const slab = (finish, ...args) => mesh.shell(finish, kit.box(wall, ...args));
  slab(c.wall, left, right, 0.055, 0.105, z + 0.027, apex + 0.014);
  slab(rail, left + 0.07, right - 0.07, 0.095, 0.118, z + 2.38, z + 2.83);
  for (let i = 1; i < 6; i++) {
    const x = left + 0.07 + (right - left - 0.14) * i / 6;
    slab(c.trim, x - 0.009, x + 0.009, 0.112, 0.13, z + 2.35, z + 2.85);
  }
  mesh.shell(c.trim, kit.ringTris(wall, left + 0.012, right - 0.012, z + 0.039, z + 2.26, 0.048, 0.086, 0.137));
  for (let j = 0; j < 5; j++) {
    const bottom = z + 0.132 + 0.41 * j;
    mesh.shell(c.wall, kit.ringTris(wall, left + 0.108, right - 0.108, bottom, bottom + 0.32, 0.039, 0.083, 0.131));
  }
  slab(rail, left + 0.059, left + 0.112, 0.096, 0.173, z + 0.98, z + 1.092);
  mesh.store();
}

function hasSideDoor(c) {
  return c.portal === "gate" && c.entry === "centre" && c.lower === 2;
}

function addEntrance(kit, c, doors, street, sill, floor) {
  const { solid, box } = kit;
  const entry = solid("entrance", "none", c.ev);
  const trim = c.trim;
  for (const { wall, x, r, depth, tall, ext } of doors) {
    const z = ext ? c.right_m : street(x);
    const round = ["arch", "stair", "arched-porch"].includes(c.portal);
    const highGate = hasSideDoor(c);
    const apex = tall ? sill - 0.33 : depth ? sill - floor * 0.5
      : z + (c.portal === "double" ? 3.1 : highGate ? 3.32 : 2.55);
    const rise = round ? r * (c.portal === "arched-porch" ? 0.55 : 1) : 0;
    const spring = apex - rise;
    const arc = head(x, r, spring, rise);
    const surround = [[x - r, z], ...arc, [x + r, z]];
    const outer = [
      [x - r - 0.12, z - 0.01],
      ...head(x, r + 0.12, spring + (round ? 0 : 0.12), round ? rise + 0.12 : 0),
      [x + r + 0.12, z - 0.01],
    ];
    const panel = (finish, poly, d, f) => entry.shell(finish, section(kit, wall, poly, d, f));
    const rect = (finish, ...args) => entry.shell(finish, box(wall, ...args));
    panel(trim, [...outer, ...surround.slice().reverse()], depth ? 0 : -0.004, 0.143);
    if (c.portal === "stair") {
      const border = offset => [
        [x - r - offset, z + 0.021],
        ...head(x, r + offset, spring, rise + offset),
        [x + r + offset, z + 0.021],
      ];
      panel("frame.1", [...border(0.073), ...border(0.024).reverse()], 0.126, 0.164);
    }
    if (depth) {
      panel(c.plinth, [...arc, [x + r, sill], [x - r, sill]], -depth + 0.008, -0.006);
      const doorZ = tall ? z + Math.min(1.66, apex - z - 2.32) : z;
      rect(rail, x - r * 0.86, x + r * 0.86, -depth - 0.01, -depth + 0.041, doorZ, doorZ + 2.22);
      rect(glass, x - r * 0.72, x + r * 0.72, -depth + 0.027, -depth + 0.054, doorZ + 0.54, doorZ + 2.03);
      if (tall) {
        const steps = solid("steps", "none", c.ev);
        flight(kit, steps, wall, x - r + 0.04, 2 * r - 0.08, -0.025, depth - 0.045, z, doorZ - z, "exposed_concrete.1");
        steps.store();
      } else {
        rect(trim, x - r + 0.003, x + r - 0.003, -depth + 0.02, 0.18, Math.max(0.003, z - 0.18), z + 0.04);
      }
    } else {
      rect(rail, x - r - 0.018, x + r + 0.018, -0.029, 0.037, z - 0.028, apex + 0.02);
      rect(glass, x - r + 0.064, x + r - 0.064, 0.028, 0.065, z + 0.44, apex - 0.08);
      rect(trim, x - r - 0.04, x + r + 0.04, -0.03, 0.21, Math.max(0.004, z - 0.17), z + 0.036);
    }
    if (["double", "pediment"].includes(c.portal)) {
      rect(trim, x - 0.037, x + 0.037, 0.054, 0.086, z + 0.05, apex - 0.06);
      for (const h of [z + 2.12, apex - 0.13])
        rect(trim, x - r + 0.012, x + r - 0.012, 0.05, 0.097, h, h + 0.06);
      if (c.portal === "pediment") {
        entry.shell("frame.1", kit.ringTris(wall, x - r + 0.011, x + r - 0.011, z + 0.046, apex - 0.015, 0.06, 0.055, 0.116));
        rect("frame.1", x - r + 0.037, x + r - 0.037, 0.077, 0.123, z + 2.104, z + 2.187);
        rect("glass.5", x - r + 0.047, x + r - 0.047, 0.061, 0.073, z + 2.17, apex - 0.046);
        for (const offset of [-0.5, 0.5]) {
          const centre = x + offset * r;
          entry.shell(trim, kit.ringTris(wall, centre - 0.35 * r, centre + 0.35 * r, z + 0.38, z + 1.97, 0.05, 0.047, 0.092));
          rect(trim, centre - 0.017, centre + 0.017, 0.063, 0.104, z + 0.41, z + 1.941);
        }
        panel(trim, [[x - r - 0.146, apex + 0.09], [x + r + 0.146, apex + 0.09], [x, apex + 0.52]], -0.02, 0.154);
        rect("frame.4", x - r - 0.14, x + r + 0.14, 0.116, 0.177, apex + 0.103, apex + 0.163);
      }
    } else if (c.portal !== "stair") {
      const top = Math.min(spring - 0.032, z + (highGate ? 2.93 : 2.35));
      if (highGate)
        rect(trim, x - r - 0.23, x + r + 0.23, -0.02, 0.179, apex + 0.081, apex + 0.223);
      if (c.portal === "arch") {
        // A fan of radial bars crosses the transom above each grille.
        panel(rail, head(x, 0.096, spring, 0.096), 0.018, 0.069);
        for (let i = 1; i <= 7; i++) {
          const a = i * Math.PI / 8;
          entry.shell(rail, kit.boxTris((u, v, t) => {
            const along = t ? r + 0.01 : 0.077;
            const side = (u - 0.5) * 0.022;
            return wall.at(x + along * Math.cos(a) - side * Math.sin(a),
              0.026 + v * 0.019, spring + along * Math.sin(a) + side * Math.cos(a));
          }));
        }
        rect(rail, x - r - 0.02, x + r + 0.02, 0.013, 0.065, spring - 0.022, spring + 0.029);
      }
      const end = highGate ? x + 0.086 * r : x + r;
      if (highGate) sideDoor(kit, c, wall, end, x + r, z, apex);
      const n = Math.ceil((end - x + r) * 6);
      for (let i = 1; i < n; i++) {
        const s = x - r + (end - x + r) * i / n;
        rect(rail, s - 0.014, s + 0.014, 0.067, 0.096, z + 0.03, top);
      }
      for (const h of [z + 0.05, top - 0.16, top - 0.048])
        rect(rail, x - r - 0.009, end + 0.009, 0.074, 0.11, h, h + 0.045);
    }
  }
  entry.store();
}

// Below a pair of brick arches the companion light follows the curve of
// its head. The glazing, casing and sill stand at successively greater depths.
function archedWindow(kit, c, wall, x, width, bottom, top) {
  const mesh = kit.solid("arched-window", "none", c.ev);
  const r = width / 2;
  const rise = Math.min(0.5, r * 0.39);
  const spring = top - rise;
  const arch = (d) => [
    [x - r - d, bottom - d],
    ...head(x, r + d, spring, rise + d),
    [x + r + d, bottom - d],
  ];
  mesh.shell(c.trim, section(kit, wall, arch(0.087), -0.018, 0.064));
  mesh.shell(glass, section(kit, wall, arch(0), 0.053, 0.079));
  for (let i = 1; i < c.lower_panes; i++) {
    const u = 2 * i / c.lower_panes - 1;
    const cap = spring + rise * Math.sqrt(1 - u * u);
    mesh.shell(c.trim, kit.box(wall, x + r * u - 0.036, x + r * u + 0.036, 0.065, 0.099, bottom + 0.003, cap + 0.02));
  }
  mesh.shell(c.trim, kit.box(wall, x - r + 0.003, x + r - 0.003, 0.071, 0.107, spring - 0.19, spring - 0.14));
  mesh.shell(c.trim, kit.box(wall, x - r - 0.13, x + r + 0.13, -0.03, 0.128, bottom - 0.12, bottom + 0.02));
  mesh.store();
}

// Painted casings and the moving inner sash are separate profiles. The
// meeting rail stands proud of the glass but behind the stiles.
function sashWindow(kit, mesh, wall, x, width, bottom, top, panes, trim) {
  windowBay(kit, mesh, wall, x, width, bottom, top, panes, trim);
  const left = x - width / 2, right = x + width / 2;
  const mid = (bottom + top) / 2;
  mesh.shell("frame.1", kit.ringTris(wall, left + 0.006, right - 0.006, bottom + 0.006, top - 0.006, 0.05, 0.009, 0.078));
  mesh.shell("frame.1", kit.box(wall, left + 0.027, right - 0.027, 0.008, 0.071, mid - 0.032, mid + 0.032));
  for (let j = 1; j < panes; j++) {
    const u = left + width * j / panes;
    mesh.shell("frame.1", kit.box(wall, u - 0.041, u + 0.041, 0.024, 0.086, bottom + 0.021, top - 0.021));
  }
}

// A shallow relief under a sash, with a central boss and smaller lobes.
function medallion(kit, mesh, wall, span, z, trim) {
  for (const side of [-1, 0, 1]) {
    const width = Math.min(0.29, (span - 0.36) * 0.26);
    const outline = Array.from({ length: 12 }, (_, k) => {
      const a = k * Math.PI / 6;
      return [span / 2 + width * (side * 1.07 + Math.cos(a) * (side ? 0.6 : 1)),
        z + 0.36 + (side ? 0.077 : 0.116) * Math.sin(a)];
    });
    mesh.shell(trim, section(kit, wall, outline, side ? -0.012 : -0.016, side ? 0.065 : 0.092));
  }
}

export function generate(c, site) {
  const kit = frontage(site, c.front, "canted-bays.mjs");
  const { points, frame, solid, volumes, box, ringTris, wallAxes } = kit;
  const last = Number(c.end.slice(1));
  const end = (last - Number(c.front.slice(1)) + points.length) % points.length;
  if (last >= points.length || (end !== 1 && end !== 4 * c.bays - 1))
    throw Error(site.key + ": expected one straight edge or three per bay and a wall between");
  const W = wallAxes(points[0], points[end]),
    L = W.L;
  const front = end === 1 ? project(W, c.bays) : points.slice(0, end + 1);
  // A nearly flush reveal may otherwise cut a sub-millimetre sliver
  // from the base in the prism union. Seat flush roots on the chord.
  for (let k = 1; k < front.length - 1; k++) {
    if (k % 4 !== 3 && k % 4 !== 0) continue;
    const x = front[k][0] - points[0][0],
      y = front[k][1] - points[0][1];
    // Staggered windows straddle two levels. Seat slight survey offsets
    // on the same plane as the lower opening to keep both halves visible.
    const tolerance = c.centre === "stair" ? 0.08 : 0.01;
    if (Math.abs(x * W.n[0] + y * W.n[1]) < tolerance) front[k] = W.at(x * W.t[0] + y * W.t[1], 0, 0).slice(0, 2);
  }
  const back = points.slice(end + 1);
  const street = (x) => c.left_m + ((c.right_m - c.left_m) * x) / L;
  // A stepped roof can keep the map box in the base build even
  // when the survey resolves the taller of its two levels.
  const h = c.finish === "stepped" ? c.upper_roof_m : site.height.m;
  const floor = (h - Math.max(c.left_m, c.right_m) - 0.38) / (c.upper + c.lower);
  if (floor < 2.33 || L / c.bays < 3.12) throw Error(site.key + ": insufficient room for the specified bays or floors");
  const sill = h - 0.38 - floor * c.upper;
  const prism = (id, polygon, swatch, z) => volumes.push({ kind: "prism", id, plan: { polygon }, swatch, z, ev: c.ev });
  const station = ([x, y]) => (x - points[0][0]) * W.t[0] + (y - points[0][1]) * W.t[1];
  const trim = c.trim;
  const doors = entranceLayout(c, W, front, station, wallAxes(points[end], points[(end + 1) % points.length]), site.key);
  const recesses = doors.filter(d => d.depth).flatMap(({ x, r, depth }) =>
    [[x - r, 0], [x - r, -depth], [x + r, -depth], [x + r, 0]].map(([s, d]) => W.at(s, d, 0).slice(0, 2)));
  prism("plinth", [points[0], ...recesses, points[end], ...back], c.plinth, [0, sill]);
  addEntrance(kit, c, doors, street, sill, floor);
  const stepped = c.finish === "stepped";
  if (stepped) {
    if (c.upper !== 2 || c.bays !== 2) throw Error(site.key + ": stepped fronts require a pair of two-storey bays");
    prism("short-bay", [...front.slice(0, 4), front.at(-1), ...back], c.wall, [sill, sill + floor]);
  }
  prism("flats", [...front, ...back], c.wall, [stepped ? sill + floor : sill, h]);
  const flats = solid("lights", "none", c.ev);
  if (c.garage !== "none") {
    const garage = solid("garage", "none", c.ev);
    const positions = { "wide-left": [0.35], left: [0.25], right: [0.75], both: [0.21, 0.79], middle: [0.5] };
    for (const pos of positions[c.garage]) {
      const x = pos * L,
        z = street(x),
        nominal = c.garage === "wide-left" ? L * 0.305 : Math.min(2.05, L * (c.garage === "right" ? 0.15 : 0.192)),
        r = Math.min(nominal, ...doors.filter(d => !d.ext).map(d => Math.abs(d.x - x) - d.r - 0.28));
      if (r < 0.98)
        throw Error(site.key + ": garage overlaps an entrance");
      garage.shell(
        c.garage_style === "shutter" ? "frame.1" : trim,
        ringTris(W, x - r - 0.12, x + r + 0.12, Math.max(0.013, z - 0.27), z + 2.24, 0.135, -0.045, 0.145),
      );
      const low = Math.min(z - 0.37, street(x - r) - 0.08, street(x + r) - 0.08);
      garage.shell(rail, box(W, x - r, x + r, -0.012, 0.024, Math.max(0.006, low), z + 2.18));
      if (c.garage_style === "shutter") {
        for (let j = 0; j < 20; j++) {
          const b = z + 0.008 + 0.105 * j;
          garage.shell("painted_smooth.6", box(W, x - r + 0.014, x + r - 0.014, 0.013, 0.059, b, b + 0.094));
        }
        continue;
      }
      const panel = hasSideDoor(c) ? c.wall : trim;
      for (let j = 0; j < 5; j++)
        for (let i = 0; i < 4; i++) {
          const a = x - r + (i * r) / 2,
            b = z + 0.012 + 0.424 * j;
          garage.shell(c.garage_style === "glazed" && j === 4 ? glass : panel, box(W, a + 0.017, a + r / 2 - 0.017, 0.012, 0.063, b, b + 0.395));
        }
    }
    garage.store();
  }
  const cornice = solid("cornice", "none", c.ev);
  const face = (a, b) => wallAxes(front[a], front[b]);
  for (let i = 0; i < c.bays; i++) {
    const from = station(front[4 * i]),
      to = station(front[4 * i + 3]);
    const porch = c.portal === "porch" || c.portal === "arched-porch";
    const entryBay = (c.entry === "left" && i === 0) || (c.entry === "right" && i === c.bays - 1);
    if ((c.lower === 2 || c.garage === "none") && !(porch && entryBay)) {
      const top = sill - 0.29;
      const x = (from + to) / 2, width = (to - from) * 0.64;
      const bottom = top - Math.min(1.7, floor * 0.65);
      if (c.portal === "arched-porch") {
        archedWindow(kit, c, W, x, width, bottom, top);
        continue;
      }
      if (c.lower_panes === 2) {
        const w = Math.min(0.87, (width - 0.28) / 2);
        if (w < 0.29) throw Error(site.key + ": insufficient room for paired lower sashes");
        for (const sign of [-1, 1])
          sashWindow(kit, flats, W, x + sign * (w + 0.28) / 2, w, bottom, top, 1, trim);
      } else {
        sashWindow(kit, flats, W, x, width, bottom, top, c.lower_panes, trim);
      }
    }
    if (stepped && i === 1) {
      const F = face(3, 7);
      sashWindow(kit, flats, F, F.L * 0.56, F.L * 0.67, sill + 0.63, sill + floor - 0.36, 3, trim);
    }
  }
  if (c.entry === "extension") {
    const { wall, x } = doors[0];
    const w = Math.min(1.05, wall.L - 0.53);
    for (let j = 0; j < c.upper; j++) {
      const z = sill + j * floor;
      sashWindow(kit, flats, wall, x, w, z + 0.7, z + floor - 0.32, 1, trim);
      flats.shell(trim, ringTris(wall, x - w / 2, x + w / 2, z + 0.19, z + 0.519, 0.047, -0.025, 0.052));
    }
  }
  const stairLights = c.centre === "blind" ? null : solid("stair-lights", "none", c.ev);
  const relief = c.finish === "panels" ? solid("panel-relief", "none", c.ev) : null;
  const diamonds = c.finish === "diamonds" ? solid("diamonds", "none", c.ev) : null;
  for (let k = 0; k < front.length - 1; k++) {
    const F = face(k, k + 1),
      span = F.L;
    const recess = k % 4 === 3;
    const first = stepped && k >= 3 ? 1 : 0;
    const start = sill + first * floor;
    // Return each moulding on the angle bisector. Leave a narrow expansion
    // joint so the two closed ends never sit in the same plane.
    const mitre = ([x, y], [u, v]) => (x * v - y * u) / (1 + x * u + y * v);
    const left = k ? mitre(face(k - 1, k).t, F.t) : 0;
    const right = k + 2 < front.length ? mitre(F.t, face(k + 1, k + 2).t) : 0;
    function band(depth, bottom, top) {
      cornice.shell(
        trim,
        kit.boxTris((a, b, t) => {
          const d = b ? depth : -0.02;
          return F.at(a ? span + right * d - 0.002 : -left * d + 0.002, d, t ? top : bottom);
        }),
      );
    }
    if (!recess || c.centre !== "stair") band(0.134, start - 0.016, start + 0.126);
    band(0.198, h - 0.361, h - 0.183);
    band(0.28, h - 0.157, h + 0.026);
    if (!stepped && c.finish !== "plain") {
      const n = Math.ceil((span - 0.38) / 0.26);
      for (let j = 0; j < n; j++) {
        const x = 0.19 + ((span - 0.38) * (j + 0.5)) / n;
        cornice.shell(trim, box(F, x - 0.045, x + 0.045, -0.016, 0.148, h - 0.49, h - 0.351));
      }
    }
    if ((c.finish === "brackets" || c.finish === "diamonds") && !recess) {
      const blocks = Math.max(1, Math.floor(span / 0.48));
      for (let j = 0; j < blocks; j++) {
        const x = span * (j + 0.5) / blocks;
        cornice.shell(trim, box(F, x - 0.068, x + 0.068, 0.11, 0.262, h - 0.342, h - 0.13));
      }
    }
    if (c.finish === "brackets" && k % 4 === 1) {
      for (const x of [0.16, span - 0.16]) {
        cornice.shell(trim, box(F, x - 0.085, x + 0.085, -0.77, 0.035, start - 0.17, start + 0.025));
        cornice.shell(trim, box(F, x - 0.072, x + 0.072, -0.82, -0.43, start - 0.34, start - 0.14));
      }
    }
    if (recess) {
      if (stairLights) {
        const stagger = c.centre === "stair";
        const pair = c.centre === "pair";
        const w = Math.min(pair ? span * 0.25 : span - 0.38, 1.07);
        if (w < 0.29) throw Error(site.key + ": narrow centre opening at segment " + k);
        for (let j = first; j < c.upper; j++) {
          const mid = sill + floor * (j + (stagger ? 0 : 0.53));
          const half = Math.min(1.15, floor * 0.31);
          for (const s of pair ? [span * 0.31, span * 0.69] : [span / 2]) {
            sashWindow(kit, stairLights, F, s, w, mid - half, mid + half, 1, trim);
          }
        }
      }
      continue;
    }
    if (stepped && k % 4 === 1) {
      flats.shell(trim, box(F, span / 2 - 0.049, span / 2 + 0.049, -0.01, 0.097, h - 0.698, h + 0.093));
    }
    for (let j = first; j < c.upper; j++) {
      const z = sill + j * floor,
        width = stepped ? Math.min(span - 0.39, 0.81 * span)
          : Math.min(span - 0.39, 0.71 * span, 0.78 * (floor - 1.02), 1.41);
      if (width < 0.29) throw Error(site.key + ": narrow return at segment " + k);
      const panes = stepped ? Math.ceil(width / 1.06) : 1;
      const top = z + floor - (stepped && j === c.upper - 1 ? 0.79 : 0.32);
      sashWindow(kit, flats, F, span / 2, width, z + 0.7, top, panes, trim);
      if (relief) medallion(kit, relief, F, span, z, trim);
      if (diamonds && j > 0) {
        const w = Math.min(span * 0.34, 0.61), mid = z + 0.09;
        const diamond = (scale, d, f, swatch) => diamonds.shell(swatch,
          section(kit, F, [[span / 2 - w * scale, mid], [span / 2, mid - 0.31 * scale], [span / 2 + w * scale, mid], [span / 2, mid + 0.31 * scale]], d, f));
        flats.shell(trim, ringTris(F, 0.088, span - 0.088, z - 0.264, z + 0.46, 0.043, -0.016, 0.049));
        diamond(1, -0.01, 0.062, trim);
        diamond(0.77, 0.051, 0.072, c.wall);
        diamond(0.16, 0.067, 0.083, trim);
      }
      if (!stepped && c.finish !== "plain" && !(diamonds && j > 0)) {
        flats.shell(trim, ringTris(F, 0.126, span - 0.126, z + 0.191, z + 0.532, 0.048, -0.02, 0.054));
      }
    }
  }
  stairLights?.store();
  diamonds?.store();
  relief?.store();
  cornice.store();
  flats.store();
  if (c.finish === "escape") {
    const escape = solid("escape", "none", c.ev);
    const iron = c.trim;
    const F = face(3, 4),
      r = Math.min(1.13, F.L / 2 + 0.32),
      x = F.L / 2;
    for (let i = 0; i < c.upper; i++) {
      const z = sill + floor * i + 0.16;
      escape.shell(iron, box(F, x - r, x + r, 0, 1.21, z - 0.112, z));
      escape.shell(iron, box(F, x - r - 0.016, x + r + 0.016, 1.138, 1.225, z + 0.891, z + 0.952));
      for (let a = x - r + 0.023; a < x + r; a += 0.119)
        escape.shell(iron, box(F, a - 0.014, a + 0.014, 1.16, 1.193, z - 0.016, z + 0.91));
      for (const p of [x - r, x + r]) {
        escape.shell(iron, box(F, p - 0.026, p + 0.026, -0.012, 1.183, z + 0.893, z + 0.945));
      }
      if (i === 0) continue;
      for (const d of [0.71, 1.09]) {
        escape.shell(
          iron,
          kit.boxTris((a, b, t) =>
            F.at(x + (2 * t - 1) * r * 0.82 + a * 0.045, d + b * 0.045, z - floor - 0.03 + t * (floor + 0.018)),
          ),
        );
      }
      const count = Math.ceil(floor / 0.27);
      for (let j = 1; j < count; j++) {
        const s = x + ((2 * j) / count - 1) * r * 0.82,
          y = z - floor + (floor * j) / count;
        escape.shell(iron, box(F, s - 0.084, s + 0.084, 0.714, 1.128, y, y + 0.042));
      }
    }
    // The roof ladder rises from the final landing, clear of the cornice.
    const top = sill + floor * (c.upper - 1) + 0.16;
    for (const s of [x - 0.27, x + 0.27])
      escape.shell(iron, box(F, s - 0.018, s + 0.018, 0.439, 0.479, top - 0.009, h + 0.44));
    for (let j = 1; top + j * 0.285 < h + 0.39; j++) {
      const z = top + j * 0.285;
      escape.shell(iron, box(F, x - 0.262, x + 0.262, 0.445, 0.492, z - 0.019, z + 0.019));
    }
    escape.store();
  }
  return { frame, volumes };
}
