// Reuse the real graded context, tile writer and player. Work only from
// pre-serialization data, verifying a byte-identical control first.
import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { deserialize } from "node:v8";
import { zstdDecompressSync } from "node:zlib";
import { createProjection } from "../../lib/projection.mjs";
import {
  tileGlb,
} from "../../lib/tiles3d-write.mjs";
import { barrierOpenings } from "../../lib/lines-and-points.mjs";
import { barrierStretches } from "../../lib/severe-barriers.mjs";

const digest = (b) => createHash("sha256").update(b).digest("hex");
const read = (file) => JSON.parse(fs.readFileSync(file));
const write = (file, data) => {
  const bytes = JSON.stringify(data) + "\n";
  fs.writeFileSync(file, bytes, { flag: "wx" });
  return digest(bytes);
};
const round = (x, n) => Math.round(x * n) / n;

// Each stock box is one nontrivial segment. The feature key travels with
// the authoring record, even if the ordinary GLB material loses that key.
export function barrierOwners(barriers) {
  const rows = [];
  for (const b of barriers) {
    if (!b.researchKey) throw Error("Missing barrier source");
    for (const line of b.lines)
      for (let i = 1; i < line.length; i++) {
        const points = [line[i - 1], line[i]].map(([x, h, z]) => [
          round(x, 1000),
          -round(z, 1000),
          round(h, 10000),
        ]);
        const [a, c] = points;
        if (Math.hypot(c[0] - a[0], c[1] - a[1]) < 0.01) continue;
        rows.push({
          key: b.researchKey,
          kind: b.barrier_class,
          points,
          width: round(b.thickness_m, 100),
          height: round(b.height_m, 10),
        });
      }
  }
  return rows;
}
export function removeReplaced(stage, owners, selected) {
  if (owners.length !== stage.barrier_boxes)
    throw Error("Unexpected stock box count in " + stage.name);
  const seen = new Set();
  function keep(part, draw) {
    if (!part.node.startsWith("barriers_")) return true;
    const row = owners[part.group];
    if (!row || "barriers_" + row.kind !== part.node)
      throw Error("Barrier group mismatch on " + stage.name);
    if (draw) seen.add(part.group);
    return !selected.has(row.key);
  }
  stage.parts = stage.parts.filter((p) => keep(p, true));
  if (seen.size !== owners.length)
    throw Error("Missing barrier group on " + stage.name);
  stage.barrier_boxes = owners.filter((x) => !selected.has(x.key)).length;
  if (stage.collision)
    stage.collision.convex = stage.collision.convex.filter((c) =>
      keep(c, false),
    );
}

function normals(P, I) {
  const N = new Float64Array(P.length);
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3,
      b = I[i + 2] * 3,
      c = I[i + 1] * 3;
    const x = P[b] - P[a],
      y = P[b + 1] - P[a + 1],
      z = P[b + 2] - P[a + 2];
    const u = P[c] - P[a],
      v = P[c + 1] - P[a + 1],
      w = P[c + 2] - P[a + 2];
    for (const k of [a, b, c]) {
      N[k] += y * w - z * v;
      N[k + 1] += z * u - x * w;
      N[k + 2] += x * v - y * u;
    }
  }
  for (let i = 0; i < N.length; i += 3) {
    const n = Math.hypot(N[i], N[i + 1], N[i + 2]);
    if (!(n > 0 && Number.isFinite(n)))
      throw Error("A triangle normal is undefined");
    N[i] /= n;
    N[i + 1] /= n;
    N[i + 2] /= n;
  }
  return N;
}

export function addPieces(stage, rows, materials) {
  for (const {
    key,
    material,
    changed,
    support,
    vertices,
    bearingColour,
  } of rows) {
    if (
      !vertices.length ||
      vertices.length % 9 ||
      !vertices.every(Number.isFinite)
    )
      throw Error("Incomplete triangle on " + key);
    const positions = new Float64Array(vertices.length);
    const indices = new Int32Array(vertices.length / 3);
    const colors = new Float32Array(indices.length * 4);
    if (material === "deck" && (!support || !validColour(bearingColour)))
      throw Error("Invalid deck support " + key);
    const rgb =
      material === "deck"
        ? bearingColour
        : materials[material].colour;
    for (let i = 0; i < vertices.length; i += 3) {
      positions[i] = vertices[i];
      positions[i + 1] = vertices[i + 2];
      positions[i + 2] = -vertices[i + 1];
      colors.set(rgb, (4 * i) / 3);
      colors[(4 * i) / 3 + 3] = 1;
    }
    for (let j = 0; j < indices.length; j += 3) {
      indices[j] = j;
      indices[j + 1] = j + 2;
      indices[j + 2] = j + 1;
    }
    const label = (support ? "support/" : changed ? "fit/" : "same/") + key;
    const feature = stage.palette.push([label, "piece"]) - 1;
    stage.parts.push({
      node: "pieces",
      feature,
      group: -1,
      positions,
      normals: normals(positions, indices),
      indices,
      colors,
    });
  }
}

export function replaceGround(stage, edits) {
  const changes = new Map(),
    touched = new Set();
  const key = (x, z) => x + "," + z;
  for (const { part, positions, indices } of edits) {
    const p = stage.parts[part];
    if (!p || p.node !== "ground" || p.skirt || touched.has(part))
      throw Error("Invalid ground edit on " + stage.name);
    touched.add(part);
    // The original XY graph survives. Vertices may be added in the interior.
    if (
      positions.length < p.positions.length ||
      positions.length % 3 ||
      indices.length % 3 ||
      !indices.every(
        (i) => Number.isInteger(i) && i >= 0 && i < positions.length / 3,
      ) ||
      !positions.every(Number.isFinite)
    )
      throw Error("Invalid resampled surface");
    for (let i = 0; i < p.positions.length; i += 3) {
      if (
        p.positions[i] !== positions[i] ||
        p.positions[i + 2] !== positions[i + 2]
      )
        throw Error("Plan movement in original footprint");
      const k = key(positions[i], positions[i + 2]);
      const delta = positions[i + 1] - p.positions[i + 1];
      if (changes.has(k) && Math.abs(delta - changes.get(k)) > 1e-5)
        throw Error("Disagreement at shared vertex on " + stage.name);
      changes.set(k, delta);
    }
    p.positions = Float64Array.from(positions);
    p.indices = Int32Array.from(indices);
    p.normals = normals(p.positions, p.indices);
  }
  for (const p of stage.parts)
    if (p.node === "ground" && p.skirt) {
      for (let i = 0; i < p.positions.length; i += 3) {
        const shift = changes.get(key(p.positions[i], p.positions[i + 2]));
        if (shift !== undefined) p.positions[i + 1] += shift;
      }
    }
}

export function checkedFile(dir, name, sha) {
  const bytes = fs.readFileSync(join(dir, name));
  if (digest(bytes) !== sha)
    throw Error("Changed capture or plan file " + name);
  return bytes;
}
export function checkedScene(dir) {
  return readScene(dir).context;
}

function readScene(dir) {
  const index = fs.readFileSync(join(dir, "index.json"));
  const context = JSON.parse(index);
  if (context.node !== process.version)
    throw Error("Use the same Node release as the capture");
  const map = JSON.parse(checkedFile(dir, "map.json", context.mapHash));
  if (
    !context.identity?.origin ||
    !isDeepStrictEqual(context.origin, context.identity.origin) ||
    !isDeepStrictEqual(map.origin, context.origin)
  )
    throw Error("Different capture origin");
  const materials = checkedFile(dir, "materials.zst", context.materialsHash);
  return { context, materials, sourceHash: digest(index) };
}
export function checkedPlan(dir, input) {
  return readPlan(input, digest(fs.readFileSync(join(dir, "index.json"))));
}

function readPlan(input, sourceHash) {
  const bytes = fs.readFileSync(join(input, "plan.json"));
  const plan = JSON.parse(bytes);
  if (plan.sourceHash !== sourceHash)
    throw Error("Placement plan belongs to a different scene");
  for (const key of ["sections", "coverage", "surface"])
    checkedFile(
      input,
      key + (key === "sections" ? ".npy" : ".json"),
      plan[key],
    );
  return { plan, planHash: digest(bytes) };
}

/** The plan where no wall is fitted: every tile of the scene stays as it is. */
export function planNoWalls(scene, dir) {
  const { sourceHash } = openScene(scene);
  fs.mkdirSync(dir);
  const save = (name, text) => {
    fs.writeFileSync(join(dir, name), text);
    return digest(Buffer.from(text));
  };
  const plan = { sourceHash, ways: [], tiles: {}, sections: save("sections.npy", ""), coverage: save("coverage.json", "{}"), surface: save("surface.json", '{"changed":0}') };
  save("purposes.json", "{}");
  save("plan.json", JSON.stringify(plan));
}

export function planTile(input, plan, id) {
  return JSON.parse(checkedFile(input, id + ".json", plan.tiles[id]));
}

/** The scene observe captured, read back: load(row) is one tile before it was written. */
export function openScene(dir) {
  const { context, materials: bytes, sourceHash } = readScene(dir);
  const projection = createProjection(context.origin);
  const materials = deserialize(zstdDecompressSync(bytes));
  const load = (row) => {
    const raw = fs.readFileSync(join(dir, row.id + ".zst"));
    if (digest(raw) !== row.stageSha256)
      throw Error("Stage checksum " + row.id);
    const { stage, opts, barriers } = deserialize(zstdDecompressSync(raw));
    const args = { ...opts, projection, materials };
    if (
      [opts.L, opts.x, opts.y].join("-") !== row.id ||
      stage.level !== 18 - opts.L
    )
      throw Error("Unexpected tile " + row.id);
    return { stage, args, barriers };
  };
  return { context, materials, load, sourceHash };
}
// Use the road that goes into this world as the final bearing surface.
// A separate survey estimate of width or grade can leave an air gap.
function validColour(c) {
  return (
    Array.isArray(c) &&
    c.length === 3 &&
    c.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)
  );
}

export function deckCaps(stage, colours = []) {
  return facesOf(stage, "decks", colours);
}

export function roofCaps(stage) {
  return facesOf(stage, "buildings");
}

export function uprightFaces(stage) {
  return facesOf(stage, "pieces");
}

function facesOf(stage, node, colours) {
  const faces = [];
  if (stage.level !== 0) return faces;
  for (const p of stage.parts) {
    if (p.node !== node || p.skirt) continue;
    if (p.positions.length % 3 || p.indices.length % 3)
      throw Error("Incomplete surface in " + node);
    const at = (i) => {
      const j = i * 3;
      const point = [
        p.positions[j],
        0 - p.positions[j + 2],
        p.positions[j + 1],
      ];
      if (!point.every(Number.isFinite))
        throw Error("Invalid vertex in " + node);
      return point;
    };
    for (let i = 0; i < p.indices.length; i += 3) {
      // The writer reverses the winding when serializing.
      const index = [0, 2, 1].map((k) => p.indices[i + k]);
      const [a, b, c] = index.map(at);
      const normal = (i, j) =>
        (b[i] - a[i]) * (c[j] - a[j]) - (b[j] - a[j]) * (c[i] - a[i]);
      if (node === "pieces") {
        // Keep upright faces of existing structures. A railing may
        // already occupy the mapped edge. Do not use colours or names.
        const z = [a[2], b[2], c[2]];
        if (Math.max(...z) - Math.min(...z) < 0.35) continue;
        if (
          Math.abs(normal(0, 1)) >
          0.08 * Math.hypot(normal(1, 2), normal(2, 0))
        )
          continue;
      } else if (normal(0, 1) <= 1e-8) continue;
      if (colours) {
        const tint = [0, 1, 2].map(
          (k) => index.reduce((v, j) => v + p.colors?.[4 * j + k], 0) / 3,
        );
        if (!validColour(tint)) throw Error("Missing deck surface colour");
        colours.push(tint);
      }
      faces.push([a, b, c]);
    }
  }
  return faces;
}

/** One tile as the wall fitter reads it: its ground in a file in dst, and its record. */
export function stockTile({ load }, dst, row) {
  const { stage, args, barriers } = load(row);
  const baseline = tileGlb(stage, args);
  if (digest(baseline) !== row.sha256)
    throw Error("Control replay differs on " + row.id);
  const owners = barrierOwners(barriers);
  removeReplaced(stage, owners, new Set());
  const land = [];
  for (const [i, p] of stage.parts.entries())
    if (!p.skirt && ["ground", "water"].includes(p.node)) {
      land.push({
        node: p.node,
        part: i,
        key: stage.palette[p.feature][0],
        positions: Array.from(p.positions),
        indices: Array.from(p.indices),
      });
    }
  const landHash =
    land.length && stage.level <= 2
      ? write(join(dst, row.id + ".json"), land)
      : null;
  const deckColours = [];
  return {
    id: row.id,
    L: row.L,
    rect: args.rectMm,
    land: !!land.length,
    landHash,
    decks: deckCaps(stage, deckColours),
    roofs: roofCaps(stage),
    upright: uprightFaces(stage),
    deckColours,
    boxes: stage.level === 0 ? owners : [],
  };
}

export async function extract(dir, dst, workers) {
  const { context, sourceHash } = openScene(dir);
  fs.mkdirSync(dst);
  const records = [];
  using scene = workers.share("wall scene", dir);
  await workers.inOrder(context.index.length, (k) => ({
    name: `tile ${context.index[k].id}`, task: "stockTile", data: { scene, dst, row: context.index[k] },
  }), (_, record) => records.push(record));
  const inputHash = write(join(dst, "input.json"), {
    sourceHash,
    records,
  });
  fs.writeFileSync(join(dst, "input.sha256"), inputHash + "\n", { flag: "wx" });
  console.log("All control tiles reproduced exactly", records.length);
}

/** The fitter's plan for a scene, checked against it, with the scene opened. */
export function openPlacement({ dir, input }) {
  const { context, load, materials, sourceHash } = openScene(dir);
  const { plan } = readPlan(input, sourceHash);
  return { origin: context.origin, load, materials, input, plan, selected: new Set(plan.ways) };
}

/** One tile with its fitted walls and ground: { stage, edit (its part of the
 * plan, or null), originals (the replaced ground's own positions), barriers,
 * glb (null where nothing changed: the tile the build has stands) }. */
export function fitTile({ load, materials, input, plan, selected }, row) {
  const { stage, args, barriers } = load(row);
  const edit = Object.hasOwn(plan.tiles, row.id) ? planTile(input, plan, row.id) : null;
  const boxes = stage.barrier_boxes;
  removeReplaced(stage, barrierOwners(barriers), selected);
  // replaceGround assigns new buffers: these are the old ones.
  const originals = edit?.ground.map(e => stage.parts[e.part]?.positions);
  if (edit) {
    replaceGround(stage, edit.ground);
    addPieces(stage, edit.pieces, materials);
  }
  // A removed barrier can change a tile even without a plan entry.
  const unchanged = !edit && stage.barrier_boxes === boxes;
  return { stage, edit, originals, barriers, glb: unchanged ? null : tileGlb(stage, args) };
}

/** Every tile of the scene with its walls placed, fitted and read back on the
 * workers (placed-tile.mjs). stock: the build's own tiles in index order
 * (the recorder verified them and extract replayed them). ask(row): what
 * else the tile's task needs; inspect(row, placed, glb): each, in order. */
export async function fitTiles(dir, input, { workers, stock, ask, inspect }) {
  const { context, sourceHash } = openScene(dir);
  const { plan } = readPlan(input, sourceHash);
  const tiles = [], seen = new Set();
  let pieces = 0;
  using placement = workers.share("wall placement", { dir, input });
  await workers.inOrder(context.index.length, (k) => {
    const row = context.index[k];
    return { name: `walls placed on tile ${row.id}`, task: "placeWalls", data: { placement, row, ...ask?.(row) } };
  }, (k, placed) => {
    const row = context.index[k], { L, x, y } = row;
    if (placed.pieces !== null) {
      seen.add(row.id);
      pieces += placed.pieces;
    }
    const glb = placed.glb ? Buffer.from(placed.glb.buffer, placed.glb.byteOffset, placed.glb.length) : stock[k].glb;
    inspect?.(row, placed, glb);
    tiles.push({ L, x, y, glb });
  });
  if (seen.size !== Object.keys(plan.tiles).length)
    throw Error("Unplaced tiles");
  if (!pieces) {
    const coverage = Object.values(read(join(input, "coverage.json")));
    if (coverage.length !== plan.ways.length || coverage.some(row => row.sections !== 0))
      throw Error("Empty plan for a nonempty placement");
  }
  return { tiles, pieces };
}

if (import.meta.main) {
  if (process.argv[2] !== "openings") throw Error("Expected openings");
  const { lines, gates } = read(0);
  const parts = Object.entries(lines).map(([key, line]) => [
    key, barrierStretches(line, barrierOpenings(line, gates, []), []),
  ]);
  process.stdout.write(JSON.stringify(Object.fromEntries(parts)));
}
