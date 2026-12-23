// Faults injected into a built place's T0 tiles of its world tree, in
// place (on a copy of a build), for the suspect finder's tests
// (tests/suspects-inject.test.mjs): the drawn world made wrong where the
// answer is known. World x, z (z = −north).
// - { op: "raise", x, z, r, dh, tent?, skipKeys? }: every ground and water
//   vertex within r of (x, z) raised dh (a tent: dh at the middle down to 0
//   at r), but those at a point where a triangle whose key starts with one
//   of skipKeys meets;
// - { op: "float", x, z, dh }: a building whose first ring's corners
//   average within 3 m of (x, z) raised dh, ground left as it is;
// - { op: "height", x, z, dh }: a building found as for "float" drawn dh
//   taller (lower for a negative dh), its foot left as it is;
// - { op: "shift_barrier", x, z, r, dx }: every drawn barrier box point
//   within r of (x, z) moved dx east (its line no longer runs where the
//   map's does: a stretch the build would have dropped).
// Returns each op with how many vertices or buildings it moved. The tiles
// are read and written through the place's projection (its third
// argument): each point decoded by the tile's address to longitude and
// latitude, then planned (tests/reader.mjs), and back.
//
// A tile is changed by rewriting its moved mesh nodes' POSITION accessors
// (uncompressed views appended to the BIN chunk, re-quantized over the
// node's new height range; the collision geometry sharing them follows),
// so the tile is still one the build's own reader reads
// (pipeline/lib/glb-read.mjs). A point moved off its mesh node's rectangle
// is refused.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parseGlb, readTile } from "../../pipeline/lib/glb-read.mjs";
import { contentUri, tileBounds, tileLonLat, tileSizeM } from "../../pipeline/lib/quad-grid.mjs";
import { treeTiles } from "../reader.mjs";

const Q_MAX = 65535;
const pad4 = (count) => (4 - (count % 4)) % 4;

function glbBytes(json, bin) {
  let text = JSON.stringify(json);
  text += " ".repeat(pad4(Buffer.byteLength(text)));
  const head = Buffer.from(text, "utf8");
  const out = Buffer.alloc(20 + head.length + 8 + bin.length);
  out.write("glTF", 0, "ascii");
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(head.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  head.copy(out, 20);
  out.writeUInt32LE(bin.length, 20 + head.length);
  out.writeUInt32LE(0x004e4942, 24 + head.length);
  out.set(bin, 28 + head.length);
  return out;
}

export function injectFaults(dir, spec, projection) {
  for (const f of spec) if (!["raise", "float", "height", "shift_barrier"].includes(f.op)) throw new Error(`injectFaults: op ${JSON.stringify(f.op)} is not raise, float, height or shift_barrier`);
  const moved = spec.map(() => 0);
  const tiles = treeTiles(dir, { projection });
  // The plan points (to the millimetre) a skipped key's triangle meets, in any T0 tile: a point on a
  // tile's edge is in both tiles, and both copies are skipped or raised alike.
  const mmAt = (p) => `${Math.round(p[0] * 1000)},${Math.round(p[2] * 1000)}`;
  const skipAt = spec.map((f) => (f.op === "raise" && f.skipKeys ? new Set() : null));
  for (const t of tiles) for (const tri of t.triangles) spec.forEach((f, i) => {
    if (skipAt[i] && f.skipKeys.some((pre) => tri.key.startsWith(pre))) for (const p of tri.points) skipAt[i].add(mmAt(p));
  });
  for (const t of tiles) {
    if (t.waterBytes) continue; // This fixture injects faults in GLBs only.
    const path = join(dir, "tiles", contentUri(t.L, t.x, t.y));
    const bytes = readFileSync(path);
    const { json, bin } = parseGlb(bytes);
    const tile = readTile(bytes, t);
    const { west, south, east, north } = tileBounds(t.L, t.x, t.y);
    const { W, H } = tileSizeM(t.L, t.y);
    const lonLat = tileLonLat(t.L, t.x, t.y);
    // Each mesh node: its kind, quantization and POSITION accessors, decoded to world metres (as tests/reader.mjs).
    const nodes = tile.meshes().map((m) => {
      const index = json.nodes.findIndex((node) => node.name === `${m.kind}_0`);
      const accessors = [...new Set(json.meshes[json.nodes[index].mesh].primitives.map((p) => p.attributes.POSITION))];
      const k = 2 * m.n + 1;
      const toWorld = (q) => {
        const p = [((k * q[0]) / Q_MAX - m.n) * W, m.translation[1] + m.scale[1] * q[1], ((k * q[2]) / Q_MAX - m.n) * H];
        const [e, n] = projection.toPlan(lonLat(p[0], p[2]));
        return [e, p[1], -n];
      };
      // A world point's q east and south: its fraction of the tile's sides, by its longitude and latitude.
      const qxz = ([x, , z]) => {
        const [lon, lat] = projection.toLonLat([x, -z]);
        return [Math.round(((((lon - west) / (east - west)) + m.n) * Q_MAX) / k), Math.round(((((north - lat) / (north - south)) + m.n) * Q_MAX) / k)];
      };
      const points = new Map(accessors.map((a) => {
        const q = tile.accessor(a);
        return [a, Array.from({ length: q.length / 3 }, (_, v) => toWorld([q[3 * v], q[3 * v + 1], q[3 * v + 2]]))];
      }));
      return { kind: m.kind, index, accessors, points, qxz, changed: false };
    });
    spec.forEach((f, i) => {
      if (f.op === "raise" || f.op === "shift_barrier") {
        for (const nd of nodes) {
          if (f.op === "raise" ? nd.kind !== "ground" && nd.kind !== "water" : !nd.kind.startsWith("barriers_")) continue;
          for (const pts of nd.points.values()) for (const p of pts) {
            const d = Math.hypot(p[0] - f.x, p[2] - f.z);
            if (d > f.r) continue;
            if (f.op === "raise") {
              if (skipAt[i]?.has(mmAt(p))) continue;
              p[1] += f.tent ? f.dh * (1 - d / f.r) : f.dh;
            } else {
              p[0] += f.dx;
            }
            moved[i] += 1;
            nd.changed = true;
          }
        }
        return;
      }
      const nd = nodes.find((x) => x.kind === "buildings");
      for (const b of t.buildings) {
        const ring = b.rings[0];
        if (Math.hypot(ring.reduce((a, p) => a + p[0], 0) / ring.length - f.x, ring.reduce((a, p) => a + p[1], 0) / ring.length - f.z) >= 3) continue;
        const mine = new Set(b.triangles.flatMap((tri) => tri.points.map((p) => p.join(","))));
        for (const pts of nd.points.values()) {
          for (const p of pts) if (mine.has(p.join(",")) && (f.op === "float" || p[1] === b.top_m)) p[1] += f.dh;
        }
        moved[i] += 1;
        nd.changed = true;
      }
    });
    if (!nodes.some((nd) => nd.changed)) continue;
    // Each changed mesh node re-quantized over its new height range, its positions appended uncompressed
    // (a stride of 8: three components and two bytes of padding, glTF's 4-byte vertex alignment).
    const parts = [bin];
    let at = bin.length;
    for (const nd of nodes) {
      if (!nd.changed) continue;
      const ys = [...nd.points.values()].flat().map((p) => p[1]);
      const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
      const node = json.nodes[nd.index];
      const old = { t: [...node.translation], s: [...node.scale] };
      const sy = hi > lo ? (hi - lo) / Q_MAX : old.s[1];
      for (const a of nd.accessors) {
        const pts = nd.points.get(a);
        const data = Buffer.alloc(8 * pts.length);
        const lows = [Q_MAX, Q_MAX, Q_MAX];
        const highs = [0, 0, 0];
        pts.forEach((p, v) => {
          const [qx, qz] = nd.qxz(p);
          const q = [qx, Math.round((p[1] - lo) / sy), qz];
          if (!q.every((c) => Number.isInteger(c) && c >= 0 && c <= Q_MAX)) throw new Error(`injectFaults: tile ${t.id}: a ${nd.kind} point moved to ${p.join(", ")}, off its mesh node's rectangle`);
          q.forEach((c, j) => {
            data.writeUInt16LE(c, 8 * v + 2 * j);
            lows[j] = Math.min(lows[j], c);
            highs[j] = Math.max(highs[j], c);
          });
        });
        const gap = pad4(at);
        if (gap) parts.push(Buffer.alloc(gap));
        at += gap;
        json.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: data.length, byteStride: 8, target: 34962 });
        parts.push(data);
        at += data.length;
        Object.assign(json.accessors[a], { bufferView: json.bufferViews.length - 1, byteOffset: 0, min: lows, max: highs });
      }
      // The mesh node and every node quantized as it (its colliders' geometry) take the new height range.
      for (const other of json.nodes) {
        if (other.translation?.every((v, c) => v === old.t[c]) && other.scale?.every((v, c) => v === old.s[c])) {
          other.translation = [old.t[0], lo, old.t[2]];
          other.scale = [old.s[0], sy, old.s[2]];
        }
      }
    }
    const gap = pad4(at);
    if (gap) parts.push(Buffer.alloc(gap));
    const newBin = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)));
    json.buffers[0].byteLength = newBin.length;
    const out = glbBytes(json, newBin);
    // Still a tile the build's own reader reads, its drawn meshes and its collision.
    const check = readTile(out, t);
    check.meshes();
    check.collision();
    writeFileSync(path, out);
  }
  return spec.map((f, i) => ({ ...f, moved: moved[i] }));
}
