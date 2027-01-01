// One building of a finished tile replaced by a landmark's model
// (update-world.mjs), or a landmark by what its file says of it now. What the
// tile holds of everything else keeps its bytes: only the primitives the old
// building is in are written again, without it.

import { isDeepStrictEqual } from "node:util";

import { MeshoptDecoder } from "meshoptimizer";

import { distanceToLine, pointInMultiPolygon } from "./geometry.mjs";
import { MASK_SIZE, parseGlb, readTile } from "./glb-read.mjs";
import { GltfWriter } from "./glb-writer.mjs";
import { T_LEVELS, tileId, tileSizeM } from "./quad-grid.mjs";
import { checkFacade } from "./runtime-buildings.mjs";
import { FACADE } from "./structure-models.mjs";
import { tileStage } from "./tile-meshes.mjs";
import { tileGlb, tileLinesMm } from "./tiles3d-write.mjs";

const EDGE_M = 0.1; // a corner on the outline, stored in the coarsest tile's steps
const INSIDE_M = 0.5; // further in than this, nothing but the building stands
const LAMP_M = 0.01; // a light's place, as a tile stores it

await MeshoptDecoder.ready;

/** A GLB opened to be written again: a GltfWriter holding its JSON and its
 * views, each view with the bytes it is stored as. raw(i): a view's bytes
 * before compression, as GltfWriter.view takes them. */
export function reopen(bytes) {
  const { json, bin } = parseGlb(bytes), writer = new GltfWriter({ meshopt: true });
  for (const v of json.bufferViews ?? []) {
    const packed = v.extensions?.EXT_meshopt_compression;
    const stored = packed ?? v, at = stored.byteOffset ?? 0, own = bin.slice(at, at + stored.byteLength);
    writer.view(packed ? new Uint8Array(v.byteLength) : own, {
      stride: v.byteStride, target: v.target,
      ...(packed && { mode: packed.mode, count: packed.count, filter: packed.filter, encoded: own }),
    });
  }
  writer.json = { materials: [], meshes: [], accessors: [], ...json, bufferViews: [], buffers: [] };
  const raw = (i) => {
    const v = writer.views[i];
    if (!v.encoded) return v.bytes;
    const size = v.mode === "ATTRIBUTES" ? v.stride : v.bytes.length / v.count, out = new Uint8Array(v.bytes.length);
    MeshoptDecoder.decodeGltfBuffer(out, v.count, size, v.encoded, v.mode, "NONE");
    return out;
  };
  return { writer, raw };
}

/** The JSON with only what its scene reaches, and the views only that needs. */
function prune(writer) {
  const J = writer.json;
  const colliderOf = (node) => node.extensions?.KHR_physics_rigid_bodies?.collider?.geometry;
  const keep = (list, used) => {
    const now = new Map([...used].sort((a, b) => a - b).map((was, i) => [was, i]));
    return [[...now.keys()].map((i) => list[i]), (i) => now.get(i)];
  };
  const reached = new Set(), visit = (i) => {
    if (reached.has(i)) return;
    reached.add(i);
    for (const c of J.nodes[i].children ?? []) visit(c);
    if (colliderOf(J.nodes[i])) visit(colliderOf(J.nodes[i]).node);
  };
  J.scenes[0].nodes.forEach(visit);
  const [nodes, node] = keep(J.nodes, reached);
  const [meshes, mesh] = keep(J.meshes, new Set(nodes.flatMap((n) => n.mesh ?? [])));
  const primitives = meshes.flatMap((m) => m.primitives);
  const [materials, material] = keep(J.materials, new Set(primitives.flatMap((p) => p.material ?? [])));
  const [accessors, accessor] = keep(J.accessors, new Set(primitives.flatMap((p) => [p.indices, ...Object.values(p.attributes)])));
  const columns = (J.extensions?.EXT_structural_metadata?.propertyTables ?? []).flatMap((t) => Object.values(t.properties));
  const [views, view] = keep(writer.views, new Set([...accessors.map((a) => a.bufferView), ...(J.images ?? []).map((i) => i.bufferView), ...columns.flatMap((c) => [c.values, c.stringOffsets])]));
  for (const n of nodes) {
    if (n.children) n.children = n.children.map(node);
    if (n.mesh !== undefined) n.mesh = mesh(n.mesh);
    if (colliderOf(n)) colliderOf(n).node = node(colliderOf(n).node);
    if (n.extras?.collision) n.extras.collision.mesh = mesh(n.extras.collision.mesh);
  }
  J.scenes[0].nodes = J.scenes[0].nodes.map(node);
  for (const p of primitives) {
    if (p.material !== undefined) p.material = material(p.material);
    p.indices = accessor(p.indices);
    for (const name of Object.keys(p.attributes)) p.attributes[name] = accessor(p.attributes[name]);
  }
  for (const a of accessors) a.bufferView = view(a.bufferView);
  for (const i of J.images ?? []) i.bufferView = view(i.bufferView);
  for (const c of columns) [c.values, c.stringOffsets] = [view(c.values), view(c.stringOffsets)];
  Object.assign(J, { nodes, meshes, materials, accessors });
  writer.views = views;
}

/** What a landmark adds to a tile, as tileGlb writes it. */
function landmarkTile(tile, { near, object }, projection, materials) {
  const level = T_LEVELS.indexOf(tile.L), rectMm = tileLinesMm(tile.L, tile.x, tile.y, projection).map(Math.round);
  const stage = tileStage({ palette: [], vertices: [], triangles: [], buildings: [], barriers: [], decks: [], pieces: level === 0 ? [{ ...near, unseen: true }] : [], objects: [object] },
    { level, rect: rectMm, skirt_m: 1, name: tileId(tile.L, tile.x, tile.y) });
  // The writer refuses a tile with nothing drawn in it: the mask is that, and is not taken over.
  return tileGlb({ ...stage, water_mask: new Uint8Array(MASK_SIZE * MASK_SIZE).fill(255) }, { ...tile, rectMm, projection, materials });
}

/**
 * A tile's GLB with the building `key` replaced by a landmark. building: {
 * key, footprint (its map outline, plan metres), others (footprints of the
 * mapped buildings inside it that are drawn on their own: they stay), lamps
 * (where its lights stood: [east, height, south]), near (its solids to collide
 * with), object (its model's entry, at a plan position), stood ({ near, object }
 * of the landmark it was before, or null), facade ("whole" at all levels,
 * "ground" below named upper storeys at the finest, or absent) }. A small building is not drawn in
 * the coarse tiles: the model is added there all the same.
 * Returns the bytes. Refused: a finest tile without the old building or one of
 * its lights, a tile that draws it as one with another, and one that does not
 * hold the landmark `stood` exactly.
 */
export function replaceBuilding(bytes, tile, { key, footprint, others, lamps, near, object, stood, facade }, { projection, materials }) {
  const where = `tile ${tileId(tile.L, tile.x, tile.y)}: ${key}`;
  const opened = reopen(bytes);
  if (stood) takeOutLandmark(opened.writer, bytes, landmarkTile(tile, stood, projection, materials), tile, where);
  else {
    const upper = facade === "ground" && tile.L === T_LEVELS[0];
    takeOutFacade(opened.writer, key, where, facade === "whole" || upper);
    if (facade !== "whole") takeOutBuilding(opened, bytes, tile, { key, footprint, others, lamps, upper }, projection, where);
  }
  graft(opened.writer, landmarkTile(tile, { near, object }, projection, materials));
  prune(opened.writer);
  return opened.writer.finish();
}

// Remove the kit and its runtime collider. A photo description may own the storeys above it.
// Its street midpoint can be far from the centroid and outside the owner tile.
function takeOutFacade(writer, key, where, expected) {
  const { objects = [] } = writer.json.asset.extras;
  const fronts = objects.filter(o => o.kind === FACADE.index && o.facade?.key === key);
  if (fronts.length !== Number(expected)) throw Error(`${where}: ${fronts.length} facades of it: that needs a build`);
  if (expected) objects.splice(objects.indexOf(fronts[0]), 1);
}

/** Takes the landmark that the tile `landmark` holds alone out of the tile `bytes` being written. */
function takeOutLandmark(writer, bytes, landmark, tile, where) {
  const J = writer.json, extras = J.asset.extras, [here, alone] = [bytes, landmark].map((b) => readTile(b, tile));
  const missing = () => new Error(`${where}: the landmark is not in it as its building file of then puts it there: that needs a build`);
  for (const name of ["objects", "lights"]) for (const one of alone.json.asset.extras[name] ?? []) {
    const i = (extras[name] ?? []).findIndex((o) => isDeepStrictEqual(o, one));
    if (i < 0) throw missing();
    extras[name].splice(i, 1);
    if (!extras[name].length) delete extras[name];
  }
  const shapesOf = (read) => read.collision().filter((c) => c.unseen);
  const shapes = shapesOf(here);
  for (const { faces } of shapesOf(alone)) {
    const i = shapes.findIndex((c) => isDeepStrictEqual(c.faces, faces));
    if (i < 0) throw missing();
    const [{ node }] = shapes.splice(i, 1);
    J.nodes[0].children = J.nodes[0].children.filter((c) => c !== node);
  }
}

/** Takes a building that the tile draws itself, and its lights, out of the tile `bytes` being written. */
function takeOutBuilding({ writer, raw }, bytes, tile, { key, footprint, others, lamps, upper }, projection, where) {
  const J = writer.json, extras = J.asset.extras;
  const [west, south, east, north] = tileLinesMm(tile.L, tile.x, tile.y, projection);
  const rings = footprint.flat();
  const depth = (p) => { // metres inside the outline, below 0 outside
    const d = Math.min(...rings.map((ring) => distanceToLine(p, [...ring, ring[0]])));
    return pointInMultiPolygon(p, footprint) ? d : -d;
  };
  const inOther = (p) => others.some((o) => pointInMultiPolygon(p, o));
  const read = readTile(bytes, tile), { W, H } = tileSizeM(tile.L, tile.y);
  const planOf = ([x, , z]) => [(west + (x / W) * (east - west)) / 1000, (north - (z / H) * (north - south)) / 1000];
  let removed = 0;
  for (const m of read.meshes()) {
    // A kit replaces the ground box. Only explicitly keyed walls may remain
    // above it. Never infer ownership of a neighbour's anonymous box here.
    if (m.kind !== "pieces" && (m.kind !== "buildings" || upper)) continue;
    const corner = (p, v) => p.q.subarray(3 * v, 3 * v + 3).join();
    // The boxes carry no building's name. Those standing apart from each
    // other are told by where they stand.
    const root = new Map(), find = (a) => {
      while (root.get(a) !== a) a = root.set(a, root.get(root.get(a))).get(a);
      return a;
    };
    const at = new Map(), middles = [];
    for (const p of m.primitives) for (let t = 0; t < p.indices.length; t += 3) {
      const corners = [0, 1, 2].map((c) => corner(p, p.indices[t + c]));
      corners.forEach((c, k) => {
        if (root.has(c)) return;
        root.set(c, c);
        at.set(c, planOf([...p.p.subarray(3 * p.indices[t + k], 3 * p.indices[t + k] + 3)]));
      });
      for (const c of corners.slice(1)) root.set(find(c), find(corners[0]));
      middles.push({ of: corners[0], at: [0, 1].map((k) => corners.reduce((sum, c) => sum + at.get(c)[k], 0) / 3) });
    }
    const own = new Set(), within = Map.groupBy(m.kind === "buildings" ? middles : [], ({ of }) => find(of));
    if (m.kind === "buildings") for (const [id, corners] of Map.groupBy(at.keys(), find)) {
      const points = corners.map((c) => at.get(c));
      if (points.every((p) => depth(p) > -EDGE_M) && !points.every(inOther)) own.add(id);
      // A box's corners lie on the outline, its roof within it.
      else if ([...points, ...within.get(id).map((face) => face.at)].some((p) => depth(p) > INSIDE_M && !inOther(p))) throw new Error(`${where} is drawn as one with what stands beside it: that needs a build`);
    }
    const isOwn = (p, v) => (m.kind === "pieces" ? read.features[p.feature_ids[v]].key === key : own.has(find(corner(p, v))));

    removed += removeFaces({ writer, raw }, read, m, corner, isOwn);
  }
  if (tile.L === T_LEVELS[0]) {
    // The storefront taken out before may have been all there was of it: a shared
    // front draws the upper storeys too (replacePlainWalls), and the tile still lists its name.
    if (!removed && !upper) throw new Error(`${where} is not drawn in it: that needs a build`);
    for (const [east, height, south] of lamps) {
      const i = (extras.lights ?? []).findIndex(({ at }) => {
        const [x, y] = planOf([at[0] * W, 0, at[2] * H]);
        return Math.hypot(x - east, y + south, at[1] - height) < LAMP_M;
      });
      if (i < 0) throw new Error(`${where}: its light at ${east}, ${height}, ${south} is not in it: that needs a build`);
      extras.lights.splice(i, 1);
    }
    if (!extras.lights?.length) delete extras.lights;
  }
}

function indices(writer, list, vertices, mode) {
  const wide = vertices > 65535, values = wide ? Uint32Array.from(list) : Uint16Array.from(list);
  return writer.accessor({ bufferView: writer.view(new Uint8Array(values.buffer), { target: 34963, mode, count: values.length }), componentType: wide ? 5125 : 5123, count: values.length, type: "SCALAR" });
}

/** The objects, lights and undrawn shapes of the tile `bytes`, added to the one being written. */
function graft(writer, bytes) {
  const { writer: from } = reopen(bytes), J = writer.json, add = from.json;
  for (const name of ["lights", "objects"]) if (add.asset.extras[name]) J.asset.extras[name] = [...(J.asset.extras[name] ?? []), ...add.asset.extras[name]];
  const shapes = (add.nodes[0].children ?? []).filter((c) => add.nodes[c].extras?.collision?.unseen);
  if (!shapes.length) return;
  const by = { nodes: J.nodes.length, meshes: J.meshes.length, accessors: J.accessors.length, views: writer.views.length };
  writer.views.push(...from.views);
  J.accessors.push(...add.accessors.map((a) => ({ ...a, bufferView: a.bufferView + by.views })));
  J.meshes.push(...add.meshes.map(({ primitives }) => ({ primitives: primitives.map((p) => ({ attributes: { POSITION: p.attributes.POSITION + by.accessors }, indices: p.indices + by.accessors })) })));
  for (const n of add.nodes) {
    if (n.mesh !== undefined) n.mesh += by.meshes;
    if (n.extras?.collision) n.extras.collision.mesh += by.meshes;
    const geometry = n.extensions?.KHR_physics_rigid_bodies?.collider.geometry;
    if (geometry) geometry.node += by.nodes;
    J.nodes.push(n);
  }
  J.nodes[0].children = [...(J.nodes[0].children ?? []), ...shapes.map((c) => c + by.nodes)];
}

// Remove all superseded walls of a near tile together. A pitched roof
// keeps its cap, including the gable ends down to their seat. The original
// shop front and its grade samples must survive unchanged in the new plan.
export function replacePlainWalls(bytes, tile, plans) {
  if (tile.L !== T_LEVELS[0] || !plans.size) throw Error("expected near tile with replacements");
  const opened = reopen(bytes), { writer } = opened;
  const read = readTile(bytes, tile);
  const extras = writer.json.asset.extras;
  const objects = extras.objects ??= [];
  const present = new Map(objects.flatMap((o, i) => o.facade ? [[o.facade.key, i]] : []));
  const seen = new Set();
  for (const [key, { object, seat }] of plans) {
    if (object.facade?.key !== key || object.kind !== FACADE.index || (seat !== undefined && !Number.isFinite(seat)))
      throw Error(key + ": inconsistent replacement");
    checkFacade(object.facade);
    if (present.has(key)) {
      const i = present.get(key), old = objects[i];
      const fronts = o => o.facade.volumes.map(v => [v.outline, v.fronts]);
      if (!isDeepStrictEqual(fronts(old), fronts(object)) || !isDeepStrictEqual(old.at, object.at) ||
          old.heading !== object.heading || old.scale !== object.scale) throw Error(key + ": displaced storefront");
      objects[i] = object;
    } else objects.push(object);
  }
  for (const m of read.meshes()) {
    if (m.kind !== "pieces") continue;
    const corner = (p, v) => p.q.subarray(3 * v, 3 * v + 3).join();
    removeFaces(opened, read, m, corner, (p, v, t) => {
      const key = read.features[p.feature_ids[v]].key;
      const plan = plans.get(key);
      if (!plan) return false;
      if (t !== undefined && plan.seat !== undefined &&
          [0,1,2].every(j => p.p[p.indices[t+j]*3+1] >= plan.seat - .006)) return false;
      seen.add(key);
      return true;
    });
  }
  for (const key of plans.keys()) if (!seen.has(key)) throw Error(key + ": no original walls in tile");
  prune(writer);
  return writer.finish();
}

function removeFaces({ writer, raw }, read, m, corner, isOwn) {
  const J = writer.json;
  let removed = 0;
  const node = J.nodes.find((n) => n.name === `${m.kind}_0`), left = [];
  const moved = new Map(); // a primitive's POSITION accessor -> { accessor, vertex: corner -> its vertex now }
  for (const [i, p] of m.primitives.entries()) {
    const primitive = J.meshes[node.mesh].primitives[i], kept = [];
    for (let t = 0; t < p.indices.length; t += 3) if (!isOwn(p, p.indices[t], t)) kept.push(...p.indices.subarray(t, t + 3));
    if (kept.length === p.indices.length) {
      left.push(primitive);
      continue;
    }
    removed += (p.indices.length - kept.length) / 3;
    const was = primitive.attributes.POSITION;
    moved.set(was, null);
    if (!kept.length) continue;
    const vertices = [...new Set(kept)], now = new Map(vertices.map((v, n) => [v, n]));
    for (const [name, a] of Object.entries(primitive.attributes)) {
      const accessor = { ...J.accessors[a], count: vertices.length }, { bytes: _, encoded: __, ...view } = writer.views[accessor.bufferView];
      const from = raw(accessor.bufferView), rows = new Uint8Array(vertices.length * view.stride);
      vertices.forEach((v, n) => rows.set(from.subarray(v * view.stride, (v + 1) * view.stride), n * view.stride));
      accessor.bufferView = writer.view(rows, { ...view, count: vertices.length });
      if (accessor.min) for (const [end, most] of [["min", Math.min], ["max", Math.max]]) accessor[end] = [0, 1, 2].map((c) => vertices.reduce((best, v) => most(best, p.q[3 * v + c]), p.q[3 * vertices[0] + c]));
      primitive.attributes[name] = writer.accessor(accessor);
    }
    primitive.indices = indices(writer, kept.map((v) => now.get(v)), vertices.length, "TRIANGLES");
    primitive.extensions.EXT_mesh_features.featureIds[0].featureCount = new Set(vertices.map((v) => p.feature_ids[v])).size;
    moved.set(was, { accessor: primitive.attributes.POSITION, count: vertices.length, vertex: new Map(vertices.map((v, n) => [corner(p, v), n])) });
    left.push(primitive);
  }
  if (!moved.size) return 0;
  J.meshes[node.mesh].primitives = left;
  // Each box is also a shape to collide with, made of its drawn corners.
  const shapes = (node.children ?? []).filter((c) => {
    const primitive = J.meshes[J.nodes[c].extras.collision.mesh].primitives[0], was = primitive.attributes.POSITION;
    if (!moved.has(was)) return true;
    const p = m.primitives[read.json.meshes[node.mesh].primitives.findIndex((q) => q.attributes.POSITION === was)];
    const corners = [...read.accessor(primitive.indices)].map((v) => [v, corner(p, v)]);
    if (isOwn(p, corners[0][0])) return false;
    const now = moved.get(was);
    primitive.attributes = { POSITION: now.accessor };
    primitive.indices = indices(writer, corners.map(([, c]) => now.vertex.get(c)).sort((a, b) => a - b), now.count, "INDICES");
    return true;
  });
  if (node.children) node.children = shapes;
  if (!node.children?.length) delete node.children;
  if (!left.length) J.nodes[0].children = J.nodes[0].children.filter((c) => J.nodes[c].name !== m.kind);
  return removed;
}
