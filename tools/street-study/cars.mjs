// Writes the parked cars from a street car kit (a module with CAR_BODIES and
// buildCarParts) as glTF: car-<body>.glb for close by and car-<body>-far.glb
// beyond, with car-<body>-body.glb and car-<body>-wheel.glb to drive.
// Only the two -hero files per body go to models/cars/ in the world asset tree.
// At distance the kit uses at most five materials, "paint" is white for the player to colour.
//   node tools/street-study/cars.mjs <street-car-kit.mjs> <out folder>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [kitFile, out] = process.argv.slice(2);
if (!out) throw new Error("usage: cars.mjs <street-car-kit.mjs> <out folder>");
const kit = await import(pathToFileURL(path.resolve(kitFile)));
fs.mkdirSync(out, { recursive: true });

// Linear colour, roughness, metalness.
const MATERIALS = {
  windshield: [[0.08, 0.115, 0.13], 0.08, 0, 0.33],
  upholstery: [[0.06, 0.056, 0.05], 0.85, 0],
  alloy: [[0.24, 0.235, 0.21], 0.49, 0.76],
  amber: [[0.62, 0.14, 0.008], 0.23, 0],
  paint: [[1, 1, 1], 0.32, 0],
  glass: [[0.006, 0.008, 0.009], 0.07, 0],
  black: [[0.008, 0.008, 0.009], 0.85, 0],
  bright: [[0.5, 0.53, 0.56], 0.3, 0.6],
  tail_lamp: [[0.35, 0.01, 0.012], 0.2, 0],
};
const OF = {
  paint: "paint", roof: "paint", glass: "glass", mirror: "glass", screen: "glass", rim: "bright", chrome: "bright",
  head_lamp: "bright", lamp_housing: "bright", lamp_drl: "bright", lamp_white: "bright", white: "bright", plate: "bright",
  tail_lamp: "tail_lamp", lamp_red: "tail_lamp",
};

const HERO = {
  glass: "windshield", seat: "upholstery", headliner: "upholstery", metal: "alloy", brake_disc: "alloy",
  exhaust: "alloy", hub: "bright", orange: "amber", lamp_amber: "amber", caliper: "tail_lamp",
};

function write(file, name, mesh) {
  const groups = Object.fromEntries(Object.keys(MATERIALS).map((k) => [k, { at: new Map(), p: [], n: [], i: [] }]));
  const hero = file.endsWith("-hero.glb") || file.endsWith("-hero-wheel.glb");
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const part = kit.CAR_PARTS[Math.floor(mesh.uvs[mesh.indices[t] * 2] * kit.CAR_PART_COUNT)];
    if (!part) throw new Error(`${name}: a triangle belongs to no part`);
    const group = (hero ? HERO[part] : undefined) ?? OF[part] ?? "black";
    const g = groups[group];
    for (let k = 0; k < 3; k += 1) {
      const v = mesh.indices[t + k];
      if (!g.at.has(v)) {
        g.at.set(v, g.p.length / 3);
        const n = mesh.normals.slice(v * 3, v * 3 + 3), l = Math.hypot(...n) || 1;
        g.p.push(...mesh.positions.slice(v * 3, v * 3 + 3));
        g.n.push(...Array.from(n, (x) => x / l));
      }
      g.i.push(g.at.get(v));
    }
  }
  const chunks = [], bufferViews = [], accessors = [];
  let size = 0;
  const add = (array, componentType, type, more = {}) => {
    const bytes = Buffer.from(array.buffer);
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
    chunks.push(bytes);
    size += bytes.length;
    accessors.push({ bufferView: bufferViews.length - 1, componentType, count: array.length / (type === "VEC3" ? 3 : 1), type, ...more });
    return accessors.length - 1;
  };
  const used = Object.entries(groups).filter(([, g]) => g.i.length);
  const primitives = used.map(([, g], material) => {
    const axis = (f) => [0, 1, 2].map((a) => g.p.reduce((m, v, i) => (i % 3 === a ? f(m, v) : m), f === Math.min ? Infinity : -Infinity));
    return {
      attributes: {
        POSITION: add(new Float32Array(g.p), 5126, "VEC3", { min: axis(Math.min).map(Math.fround), max: axis(Math.max).map(Math.fround) }),
        NORMAL: add(new Float32Array(g.n), 5126, "VEC3"),
      },
      indices: add(new Uint32Array(g.i), 5125, "SCALAR"),
      material,
    };
  });
  let json = JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }], meshes: [{ name, primitives }],
    materials: used.map(([k]) => ({
      name: k,
      ...(k === "windshield" ? { alphaMode: "BLEND", doubleSided: true } : {}),
      pbrMetallicRoughness: { baseColorFactor: [...MATERIALS[k][0], MATERIALS[k][3] ?? 1], roughnessFactor: MATERIALS[k][1], metallicFactor: MATERIALS[k][2] },
    })),
    buffers: [{ byteLength: size }], bufferViews, accessors,
  });
  json += " ".repeat((4 - (Buffer.byteLength(json) % 4)) % 4);
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.write("glTF"); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + size, 8);
  head.writeUInt32LE(json.length, 12); head.write("JSON", 16);
  mid.writeUInt32LE(size, 0); mid.write("BIN\0", 4);
  fs.writeFileSync(file, Buffer.concat([head, Buffer.from(json), mid, ...chunks]));
  console.log(`${path.basename(file)}: ${mesh.indices.length / 3} triangles, ${primitives.length} materials`);
}

for (const body of Object.keys(kit.CAR_BODIES)) {
  // The brakes stay with the chassis when the wheels turn.
  const hero = kit.buildCarParts(body, "hero");
  hero.body.append(hero.glass);
  for (const [x, y, z] of kit.wheelCentres(body)) {
    for (const side of [-1, 1]) {
      hero.body.append(hero.brake, {
        point: ([a, b, c]) => [side * (x + a), y + b, z + side * c],
        normal: ([a, b, c]) => [side * a, b, side * c],
      });
    }
  }
  write(path.join(out, `car-${body}-hero.glb`), body, hero.body.result());
  write(path.join(out, `car-${body}-hero-wheel.glb`), body, hero.wheel.result());
  write(path.join(out, `car-${body}.glb`), body, kit.buildCarParts(body, "near").car.result());
  // The driven car: the same body, and one right-hand wheel round its own centre.
  const { chassis, wheel } = kit.buildCarParts(body, "near");
  write(path.join(out, `car-${body}-body.glb`), body, chassis.result());
  write(path.join(out, `car-${body}-wheel.glb`), body, wheel.result());
  write(path.join(out, `car-${body}-far.glb`), body, kit.buildCarParts(body, "far").car.result());
}
