import { shadowGeometry } from "./shadow-geometry.js";
import { surfaceUV } from "./surfaces.js";
import { readTile, readSubtree } from "../pipeline/lib/glb-read.mjs";
import { waterRecipe } from "../pipeline/lib/open-water.mjs";
import { waterPart } from "./water.js";
import { subtreeUri, contentUri } from "../pipeline/lib/quad-grid.mjs";

async function bytes(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120000 * 2 ** attempt) });
      if (!response.ok) throw Error(url + " HTTP " + response.status);
      return new Uint8Array(await response.arrayBuffer());
    } catch (e) {
      if (attempt === 2) throw Error(url + ": " + e.message);
    }
  }
}

// Index both roots once, like TreeSource. Only the selected GLBs stream.
async function indexWorld(properties) {
  const queue = [
    { L: 0, x: 0, y: 0 },
    { L: 0, x: 1, y: 0 },
  ];
  const addresses = [];
  async function readRoot(root) {
    const url = subtreeUri(root.L, root.x, root.y);
    const tree = readSubtree(await bytes(url));
    for (let d = 0; d <= 7; d++) {
      const L = root.L + d,
        side = 2 ** d;
      if (d === 7 && tree.childSubtrees() === 0) continue;
      for (let j = 0; j < side; j++)
        for (let i = 0; i < side; i++) {
          const x = root.x * side + i,
            y = root.y * side + j;
          if (d === 7) {
            if (tree.childSubtree(i, j)) {
              if (L > 18) throw Error(url + " subtree below level 18");
              queue.push({ L, x, y });
            }
            continue;
          }
          const available = tree.available(d, i, j);
          if (tree.content(d, i, j)) {
            if (!available || L < 14 || L > 18) throw Error(url + " invalid tile " + [L, x, y]);
            addresses.push({ L, x, y });
          } else if (available && L >= 14) {
            if (L > 18) throw Error(url + " below level 18");
            addresses.push({ L, x, y, openWater: waterRecipe(tree, d, i, j, properties) });
          }
        }
    }
  }
  // Bound concurrent requests while discovering descendants of both roots.
  for (let i = 0; i < queue.length;) {
    const batch = queue.slice(i, i + 8);
    i += batch.length;
    await Promise.all(batch.map(readRoot));
  }
  return addresses;
}

function decode(data, tile) {
  const decoded = readTile(data, tile);
  return { json: decoded.json, meshes: decoded.meshes() };
}

self.onmessage = async ({ data: tile }) => {
  try {
    if (tile.collision) {
      const shapes = [],
        points = [];
      for (const c of readTile(tile.collision, tile).collision()) {
        if (c.layer !== "world") continue;
        const start = points.length;
        if (c.shape === "convex") {
          for (const p of c.points) points.push(...p);
        } else {
          // glTF front faces are counter-clockwise, Godot expects clockwise.
          for (const [a, b, d] of c.faces) points.push(...a, ...d, ...b);
        }
        shapes.push([c.shape, (points.length - start) / 3]);
      }
      const buffer = new Float32Array(points).buffer;
      return postMessage({ id: tile.id, buffer, shapes: JSON.stringify(shapes) }, [buffer]);
    }
    if (tile.index) return postMessage({ addresses: await indexWorld(tile.properties) });
    const { L, x, y } = tile;
    if (tile.openWater) {
      const part = waterPart(tile);
      return postMessage({ tile, parts: [part], lights: [], shadow: null, collisionSource: null },
        [part.position.buffer, part.normal.buffer, part.index.buffer]);
    }
    const url = contentUri(L, x, y);
    let data = await bytes(url);
    let decoded;
    try {
      decoded = decode(data, tile);
    } catch (e) {
      console.warn(url, "refetching refused tile", e.message);
      data = await bytes(url + "?retry=1");
      decoded = decode(data, tile);
    }
    const parts = [],
      buffers = [];
    const palette = new Map(decoded.json.materials.map((m) => [m.name, m.pbrMetallicRoughness.baseColorFactor]));
    for (const mesh of decoded.meshes) {
      // The reader appends points in primitive order. Undo the encoded
      // inverse-transpose scale before Three applies the local frame scale.
      const [sx, sy, sz] = mesh.scale;
      let vertex = 0;
      for (const { p, indices, material, colors } of mesh.primitives) {
        const position = new Float32Array(p);
        const normal = new Float32Array(p.length);
        for (let i = 0; i < p.length; i += 3) {
          const n = mesh.points[vertex++].stored_normal;
          const x = n[0] / sx,
            y = n[1] / sy,
            z = n[2] / sz;
          const length = Math.hypot(x, y, z) || 1;
          normal[i] = x / length;
          normal[i + 1] = y / length;
          normal[i + 2] = z / length;
        }
        const index = new Uint32Array(indices);
        const color = colors && new Uint16Array(colors);
        buffers.push(position.buffer, normal.buffer, index.buffer);
        if (color) buffers.push(color.buffer);
        const swatch = L === 18 && (material.name.startsWith("swatch_") || material.name === "building");
        const uv = swatch ? surfaceUV(position, normal) : null;
        if (uv) buffers.push(uv.buffer);
        parts.push({ position, normal, index, color, uv, ...material, base: palette.get(material.name) });
      }
    }
    const shadow = parts.length > 1 ? shadowGeometry(parts) : null;
    if (shadow) buffers.push(shadow.position.buffer, shadow.index.buffer);
    const collisionSource = L === 18 ? data : null;
    if (collisionSource) buffers.push(data.buffer);
    postMessage(
      { tile, parts, shadow, lights: decoded.json.asset.extras.lights ?? [], collisionSource },
      buffers,
    );
  } catch (e) {
    postMessage({ tile, error: e.message });
  }
};
