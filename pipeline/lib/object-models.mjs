// The street objects' models (docs/CHUNK_FORMAT.md, Street objects): the
// hydrants modelled in Blender (readSolids); for the older kinds a generator,
// each writing its variants as data in the building file's solid form
// (docs/BUILDINGS.md, Solids: vertices, and triangles in groups by colour,
// roughness and metallic), and the library the build writes once per place
// (library.json) for the game to read. Sizes and colours are those of the
// place's reference notes (wk-reference-research: lamps L1 and L2 seen in
// dated photos, the bench GUESSED: no photo of one); the
// bent mast is a tube along a quarter bend into a near-level arm, as in
// treasure-island's street furniture kit.
// Each model's frame: metres, +X to its right, +Y up, its front toward -Z,
// its anchor (the mapped node) at the origin on the ground. What stands on
// the ground (a pole's base, a bench's legs, a hydrant's flange) reaches
// BURY_M below it, so that on sloped ground no part of a footprint floats
// up to a slope of about 1 in 2.8 (docs/CHUNK_FORMAT.md, Street objects).
//
// Every solid is checked here, at every build: within its kind's budget,
// closed and facing outward (solid-checks.mjs); a generator that breaks
// one stops the build, naming the variant.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { FACADE, LANDMARK, STRUCTURE, isFacade, isLandmark, isStructure } from "./structure-models.mjs";
import { closedSolidFaults, signedVolume } from "./solid-checks.mjs";
import { OBJECT_KINDS } from "./object-kinds.mjs";
import { round3 } from "./util.mjs";

// Triangle budgets per kind: [floor, ceiling].
// The ceiling holds for every variant; the floor for the default one (a
// backless bench or a concrete block needs fewer and is not padded).
export const BUDGETS = Object.freeze({ street_lamp: [150, 250], bench: [120, 200], fire_hydrant: [80, 1500] });
// How far below the model's ground plane its footings reach (metres).
export const BURY_M = 0.3;

// Surfaces as the reference notes name them. Galvanised steel: metallic,
// matte; painted or powder-coated metal: paint, a dielectric. The
// values are a guess within those words; timber and concrete
// are left to the game's own (absent).
const GALVANISED = { roughness: 0.55, metallic: 0.7 };
const PAINTED = { roughness: 0.5, metallic: 0 };
const GLASS = { roughness: 0.15, metallic: 0 };

// A solid being built: primitives, each a closed shell of its own (shells
// may cross, docs/BUILDINGS.md, Solids), turned to face outward.
function builder() {
  const positions = [];
  const groups = new Map();
  const add = (surface, points, triangles) => {
    const base = positions.length;
    const shell = { positions: points, triangles };
    const flip = signedVolume(shell) < 0;
    positions.push(...points.map((p) => p.map(round3)));
    const key = `${surface.colour}|${surface.roughness ?? ""}|${surface.metallic ?? ""}`;
    if (!groups.has(key)) groups.set(key, { colour: surface.colour, roughness: surface.roughness ?? null, metallic: surface.metallic ?? null, triangles: [] });
    for (const [a, b, c] of triangles) groups.get(key).triangles.push(flip ? [base + a, base + c, base + b] : [base + a, base + b, base + c]);
  };
  // A tube along `path` ([x, y, z] points) with `radii` (one per point, the
  // first or last may be 0: a cone's apex), `sides` sides, both ends
  // closed. Each ring lies square to the path there (two points at one
  // place: square to the path's run on, a flat step of the radius).
  const tube = (surface, path, radii, sides) => {
    const n = path.length;
    const dir = (a, b) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(...d);
      return l < 1e-9 ? null : d.map((v) => v / l);
    };
    const tangents = path.map((p, k) => {
      const back = k > 0 ? dir(path[k - 1], p) : null;
      const on = k < n - 1 ? dir(p, path[k + 1]) : null;
      const t = back && on ? back.map((v, a) => v + on[a]) : (back ?? on ?? (k > 0 ? dir(path[k - 2] ?? path[0], path[k + 1] ?? p) : null));
      const l = Math.hypot(...t);
      return t.map((v) => v / l);
    });
    // A frame carried along the path (no twist): the first normal square
    // to the first tangent, each next one the last made square to its tangent.
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = (v) => v.map((x) => x / Math.hypot(...v));
    let normal = unit(cross(tangents[0], Math.abs(tangents[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const points = [];
    const rings = path.map((p, k) => {
      const t = tangents[k];
      const dot = normal[0] * t[0] + normal[1] * t[1] + normal[2] * t[2];
      normal = unit(normal.map((v, a) => v - dot * t[a]));
      const binormal = cross(t, normal);
      if (radii[k] === 0) {
        points.push([...p]);
        return [points.length - 1];
      }
      return Array.from({ length: sides }, (_, j) => {
        const a = (2 * Math.PI * (j + 0.5)) / sides;
        points.push(p.map((v, axis) => v + radii[k] * (Math.cos(a) * normal[axis] + Math.sin(a) * binormal[axis])));
        return points.length - 1;
      });
    });
    const triangles = [];
    for (let k = 1; k < n; k += 1) {
      const [r0, r1] = [rings[k - 1], rings[k]];
      for (let j = 0; j < sides; j += 1) {
        const [a, b] = r0.length === 1 ? [r0[0], r0[0]] : [r0[j], r0[(j + 1) % sides]];
        const [d, c] = r1.length === 1 ? [r1[0], r1[0]] : [r1[j], r1[(j + 1) % sides]];
        if (a !== b) triangles.push([a, b, c]);
        if (c !== d) triangles.push([a, c, d]);
      }
    }
    if (rings[0].length > 1) for (let j = 1; j < sides - 1; j += 1) triangles.push([rings[0][0], rings[0][j + 1], rings[0][j]]);
    if (rings[n - 1].length > 1) for (let j = 1; j < sides - 1; j += 1) triangles.push([rings[n - 1][0], rings[n - 1][j], rings[n - 1][j + 1]]);
    add(surface, points, triangles);
  };
  // A box: centre [x, y, z], size [x, y, z], turned `tilt` radians about X
  // (its top toward +Z for a positive tilt).
  const box = (surface, [cx, cy, cz], [sx, sy, sz], tilt = 0) => {
    const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
    const points = [];
    for (const dx of [-0.5, 0.5]) for (const dy of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) {
      const [y, z] = [dy * sy, dz * sz];
      points.push([cx + dx * sx, cy + y * c - z * s, cz + y * s + z * c]);
    }
    // Corner index: 4·x + 2·y + z (each 0 or 1).
    const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    add(surface, points, quads.flatMap(([a, b, c2, d]) => [[a, b, c2], [a, c2, d]]));
  };
  return { tube, box, solid: () => ({ positions, groups: [...groups.values()] }) };
}

// L1: galvanised bent mast with a flat LED head (reference notes, L1; seen
// on TI's new district streets, Jun 2026): 8.5 m to the top of the arm, the
// head 2.4 m out toward -Z.
function lampL1() {
  const b = builder();
  const pole = { colour: "#9a9fa3", ...GALVANISED };
  b.tube(pole, [[0, -BURY_M, 0], [0, 0, 0], [0, 0.25, 0]], [0.15, 0.15, 0.12], 8);
  // The mast: straight to 6.95 m, a quarter bend of radius 1.3 m to 80°
  // from the vertical, then straight on to 2.25 m out.
  const [y0, R, end] = [6.95, 1.3, (80 * Math.PI) / 180];
  const path = [[0, -BURY_M, 0], [0, 3.5, 0], [0, y0, 0]];
  const radii = [0.085, 0.07, 0.055];
  for (let k = 1; k <= 5; k += 1) {
    const a = (end * k) / 5;
    path.push([0, y0 + R * Math.sin(a), -(R - R * Math.cos(a))]);
    radii.push(0.055 - 0.005 * (k / 5));
  }
  const last = path.at(-1);
  const run = (2.25 + last[2]) / Math.sin(end);
  path.push([0, last[1] + run * Math.cos(end), last[2] - run * Math.sin(end)]);
  radii.push(0.045);
  b.tube(pole, path, radii, 8);
  const tip = path.at(-1);
  b.box({ colour: "#5a6471", ...PAINTED }, [0, tip[1] - 0.065, -2.4], [0.28, 0.09, 0.65]);
  b.box({ colour: "#c8ccd0", ...GLASS }, [0, tip[1] - 0.115, -2.42], [0.22, 0.012, 0.55]);
  return b.solid();
}

// L2: the slate-blue pole with two pendant teardrop lanterns (reference
// notes, L2; seen on the waterfront roadway, 2016 to 2026): its arms along
// Z, one toward the road (-Z), sizes guessed from the photos' ratios.
function lampL2() {
  const b = builder();
  const blue = { colour: "#3e5a6e", ...PAINTED };
  b.tube(blue, [[0, -BURY_M, 0], [0, 1, 0]], [0.28, 0.12], 8);
  b.tube(blue, [[0, 0.9, 0], [0, 8, 0]], [0.1, 0.07], 8);
  b.tube(blue, [[0, 7.2, 0], [0, 7.35, 0]], [0.11, 0.11], 6);
  b.tube(blue, [[0, 8, 0], [0, 8.3, 0]], [0.04, 0], 4);
  for (const side of [-1, 1]) {
    b.tube(blue, [[0, 7.8, 0], [0, 8.1, side * 0.55], [0, 8.15, side * 1], [0, 7.88, side * 1]], [0.03, 0.03, 0.03, 0.03], 5);
    b.tube(blue, [[0, 7.9, side], [0, 7.72, side]], [0, 0.2], 6);
    b.tube({ colour: "#e8e6dc", ...GLASS }, [[0, 7.72, side], [0, 7.5, side], [0, 7.27, side]], [0.15, 0.2, 0.1], 6);
  }
  return b.solid();
}

// B1: slats on two charcoal end frames (reference notes, B1: its form
// GUESSED, no photo of a bench at the places), 1.8 m long, the seat 0.45 m
// high toward -Z, the back raked 15° to 0.82 m; or a plain concrete block.
function bench(variant) {
  const b = builder();
  if (variant === "concrete") {
    b.box({ colour: "#bdb9b0" }, [0, (0.45 - BURY_M) / 2, 0], [1.8, 0.45 + BURY_M, 0.45]);
    return b.solid();
  }
  const [back, material] = variant.split("_");
  const slat = material === "wood" ? { colour: "#9c7a55" } : { colour: "#3a3d40", ...PAINTED };
  const frame = { colour: "#2a2c2f", ...PAINTED };
  for (const z of [-0.195, -0.085, 0.025, 0.135]) b.box(slat, [0, 0.4325, z], [1.8, 0.035, 0.09]);
  const rake = (15 * Math.PI) / 180;
  for (const x of [-0.8, 0.8]) b.box(frame, [x, (0.415 - BURY_M) / 2, -0.03], [0.06, 0.415 + BURY_M, 0.44]);
  if (back === "back") {
    for (const y of [0.56, 0.665, 0.77]) b.box(slat, [0, y, 0.2 + (y - 0.5) * Math.tan(rake)], [1.8, 0.09, 0.03], rake);
    for (const x of [-0.8, 0.8]) b.box(frame, [x, 0.55, 0.21], [0.06, 0.5, 0.05], rake);
  }
  return b.solid();
}

// A hydrant's variants: one model per form (studies/fire-hydrants), painted here.
const WHITE = "#e6e4dc";
const highTop = (top) => ({ form: "high", body: WHITE, top, fittings: WHITE });
const HYDRANTS = Object.freeze({
  white: { form: "low", body: "#e6e8ea", top: "#e6e8ea", fittings: "#e6e8ea" },
  ochre: { form: "low", body: "#dba630", top: "#e5e3d9", fittings: "#66382a" },
  high_blue: highTop("#1f57a4"), high_red: highTop("#b3262b"), high_black: highTop("#24262a"),
});

/** The solids modelled in Blender, from an asset folder (left out: this
 * checkout's), each variant's painted parts in its colours: kind -> variant -> solid. */
export function readSolids(assets = fileURLToPath(new URL("../../assets/", import.meta.url))) {
  const path = join(assets, "models/street-objects/fire_hydrant.json");
  if (!existsSync(path)) throw new Error(`${path} is missing: in a checkout, run node tools/world-assets.mjs install; a world built before it needs a build`);
  const { version, forms } = JSON.parse(readFileSync(path, "utf8"));
  if (version !== 1) throw new Error(`${path}: version ${version}, not 1: model it again (studies/fire-hydrants)`);
  return {
    fire_hydrant: Object.fromEntries(Object.entries(HYDRANTS).map(([name, { form, ...colours }]) => [name, {
      positions: forms[form].positions,
      groups: forms[form].groups.map(({ paint, ...group }) => (paint ? { colour: colours[paint], ...group } : group)),
    }])),
  };
}

const GENERATORS = Object.freeze({
  street_lamp: (v) => (v === "L1" ? lampL1() : lampL2()),
  bench,
});
// Per variant: how its form is known (docs/TERMINOLOGY.md: seen or
// guess), the source, and its one simple collision shape (metres, the
// reference notes' briefs), its centre stated in the model's frame
// (`centre_m`), so the game places it as given and assumes nothing.
const LOW = { shape: "cylinder", radius_m: 0.15, height_m: 0.79, centre_m: [0, 0.395, 0] };
const ABOUT = Object.freeze({
  street_lamp: {
    L1: { form_evidence: "seen", source: "reference notes L1: TI new district, photosphere Jun 2026; sizes scaled from a stop sign", collision: { shape: "capsule", radius_m: 0.1, height_m: 8.5, centre_m: [0, 4.25, 0] } },
    L2: { form_evidence: "seen", source: "reference notes L2: waterfront roadway, Commons photos 2016 to 2026; sizes guessed from ratios", collision: { shape: "capsule", radius_m: 0.13, height_m: 8.5, centre_m: [0, 4.25, 0] } },
  },
  bench: Object.fromEntries(["back_metal", "back_wood", "backless_metal", "backless_wood", "concrete"].map((v) => [v, {
    form_evidence: "guess", source: "reference notes B1: no photo of a bench at the places; common sizes",
    collision: v === "concrete" ? { shape: "box", size_m: [1.8, 0.45, 0.45], centre_m: [0, 0.225, 0] }
      : v.startsWith("backless") ? { shape: "box", size_m: [1.8, 0.45, 0.5], centre_m: [0, 0.225, -0.03] }
        : { shape: "box", size_m: [1.8, 0.85, 0.6], centre_m: [0, 0.425, 0.025] },
  }])),
  fire_hydrant: {
    white: { form_evidence: "seen", source: "dated street photos, 2020 to 2026; its height from common sizes", collision: LOW },
    ochre: { form_evidence: "seen", source: "the older streets' palette, from dated photos (2025), on the white one's form", collision: LOW },
    ...Object.fromEntries(["blue", "red", "black"].map((top) => [`high_${top}`, { form_evidence: "seen", source: "dated street photos, 2019 to 2026, and the water utility's fact sheet; its height from the people beside it", collision: { shape: "cylinder", radius_m: 0.21, height_m: 0.91, centre_m: [0, 0.455, 0] } }])),
  },
});

/** A variant's solid ({ positions, groups: [{ colour, roughness, metallic, triangles }] }), checked: refused, naming it, if over its kind's budget or not closed and facing outward. */
export function variantSolid(kind, variant, solids) {
  const solid = solids[kind] ? solids[kind][variant] : GENERATORS[kind]?.(variant);
  if (!solid || !ABOUT[kind]?.[variant]) throw new Error(`street objects: no model for ${kind} ${variant}`);
  const n = solid.groups.reduce((sum, g) => sum + g.triangles.length, 0);
  if (n > BUDGETS[kind][1]) throw new Error(`street objects: ${kind} ${variant} has ${n} triangles, over its budget of ${BUDGETS[kind][1]}`);
  const faults = closedSolidFaults({ positions: solid.positions, triangles: solid.groups.flatMap((g) => g.triangles) });
  if (faults.length) throw new Error(`street objects: ${kind} ${variant} is not a closed solid facing outward: ${faults.join("; ")}`);
  return solid;
}

/**
 * The library the build writes once per place (library.json, in the world
 * tree's folder beside tileset.json; docs/CHUNK_FORMAT.md, Street objects):
 * per kind with a model its index in the tiles, radius, tile levels, draw
 * range and shadow, and per variant (at its index) either its solid,
 * triangle count, form evidence, source and collision shape (the harness's
 * own models), or (the tree, drawn by the player's tree models:
 * docs/TREE_MODELS.md) its models, each the file the player reads
 * with its bytes and SHA-256, its sizes and its collision (its
 * trunk: a cylinder of the model's trunk radius up to the crown's base or 3 m).
 * `treeModels`: Map variant -> models (tree-models.mjs readTreeModels);
 * `solids`: readSolids.
 */
export const OBJECT_LIBRARY_VERSION = 3;
export const OBJECT_LIBRARY_FILE = "library.json";

/** The library of a world without objects. */
export const NO_OBJECTS = {
  format: "world-harness/object-library", version: OBJECT_LIBRARY_VERSION,
  frame: "metres; +X right, +Y up, the front toward -Z; the anchor (the mapped node) at the origin on the ground. An object at heading h (degrees clockwise from north) is turned -h about +Y.",
  kinds: [],
};

export function objectLibrary(treeModels, structures = [], solids = readSolids()) {
  return {
    ...NO_OBJECTS,
    kinds: OBJECT_KINDS.map((k, index) => [k, index]).filter(([k]) => k.model).map(([k, index]) => ({
      kind: k.kind, index, radius_m: k.radius_m, levels: k.levels, draw_m: k.draw_m, shadow: k.shadow,
      variants: k.variants.map((v, vi) => {
        if (k.model === "study") {
          const models = treeModels?.get(v.name);
          if (!models) throw new Error(`library: no tree models of ${v.name} (tree-models.mjs readTreeModels)`);
          return {
            name: v.name, index: vi, selected_by: v.selected_by,
            models: models.map((m) => {
              const trunk = Math.min(3, Math.round(m.height_m * 0.4 * 100) / 100);
              return {
                file: m.file, bytes: m.bytes, sha256: m.sha256, seed: m.seed, dbh_cm: m.dbh_cm, height_m: m.height_m, crown_radius_m: m.crown_radius_m,
                collision: { shape: "cylinder", radius_m: m.trunk_radius_m, height_m: trunk, centre_m: [0, trunk / 2, 0] },
              };
            }),
          };
        }
        const solid = variantSolid(k.kind, v.name, solids);
        return { name: v.name, index: vi, selected_by: v.selected_by, ...ABOUT[k.kind][v.name], triangles: solid.groups.reduce((n, g) => n + g.triangles.length, 0), solid };
      }),
    })).concat([[STRUCTURE, structures.filter(isStructure)], [LANDMARK, structures.filter(isLandmark)], [FACADE, structures.filter(isFacade)]].flatMap(([kind, variants]) => (variants.length
      ? [{ ...kind, draw_m: Math.max(...variants.map((v) => v.lods.at(-1).until_m)), variants: variants.map((v, index) => ({ ...v, index })) }] : []))),
  };
}
