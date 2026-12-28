// [Buildings] Measure the finished ground at a landmark and 1.5 m outside it.
//
//   node tools/landmark-ground.mjs <finished-world> <kit/site.json> > <kit/ground.json>
//
// The kit and world must use the same place origin. Elevations are absolute.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { signedRingArea } from "../pipeline/lib/geometry.mjs";
import { readTile } from "../pipeline/lib/glb-read.mjs";
import { groundSurface } from "../pipeline/lib/jagged-tops.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { MAX_LEVEL as L, contentUri, tileAt, tileBounds, tileSizeM } from "../pipeline/lib/quad-grid.mjs";

const json = path => JSON.parse(readFileSync(path, "utf8"));
const round = n => Number(n.toFixed(3));

function* ground(tile) {
  for (const mesh of tile.meshes()) {
    if (mesh.kind !== "ground") continue;
    for (const { p, indices } of mesh.primitives) {
      for (let i = 0; i < indices.length; i += 3) {
        const points = [0, 1, 2].map(k => {
          const j = 3 * indices[i + k];
          return [p[j], p[j + 1], p[j + 2]];
        });
        yield { kind: mesh.kind, points };
      }
    }
  }
}

export function finishedGround(world) {
  const { origin_lon: lon, origin_lat: lat } = json(join(world, "world.json")).coordinate_system;
  const projection = createProjection({ lon, lat });
  const tiles = new Map();
  return point => {
    const [lng, latitude] = projection.toLonLat(point);
    const { x, y } = tileAt(L, lng, latitude);
    const uri = contentUri(L, x, y);
    if (!tiles.has(uri)) {
      const tile = readTile(readFileSync(join(world, "tiles", uri)), { L, x, y });
      tiles.set(uri, groundSurface(ground(tile)));
    }
    const { west, east, south, north } = tileBounds(L, x, y);
    const { W, H } = tileSizeM(L, y);
    return tiles.get(uri)(W * (lng - west) / (east - west), H * (latitude - north) / (north - south));
  };
}

export function profile({ now: { outline } }, height) {
  if (!(signedRingArea(outline) > 0)) throw new Error("Expected a counterclockwise landmark outline");
  const [[x, y], [x1, y1]] = outline;
  const angle = Math.atan2(y1 - y, x1 - x);
  const c = Math.cos(angle), s = Math.sin(angle);
  // The landmark frame runs counterclockwise, with the lot on the left.
  return outline.flatMap(([a, b], edge) => {
    const [e, n] = outline[(edge + 1) % outline.length];
    const dx = e - a, dy = n - b, length = Math.hypot(dx, dy);
    if (!(length > 0)) throw new Error(`Invalid edge ${edge}`);
    const count = Math.ceil(length / 2);
    return Array.from({ length: count }, (_, i) => {
      const t = (i + 0.5) / count;
      const east = a + dx * t, north = b + dy * t;
      const sample = offset => {
        const h = height([east + offset * dy / length, north - offset * dx / length]);
        if (!Number.isFinite(h)) throw new Error(`Missing ground on edge ${edge} at ${east},${north}, offset ${offset} m`);
        return round(h);
      };
      return { edge, u: round((east - x) * c + (north - y) * s), v: round((north - y) * c - (east - x) * s),
        wall_m: sample(0), outside_m: sample(1.5) };
    });
  });
}

if (import.meta.main) {
  const [world, site] = process.argv.slice(2);
  if (!site) throw new Error("usage: node tools/landmark-ground.mjs <finished-world> <kit/site.json>");
  const kit = json(site);
  const samples = profile(kit, finishedGround(world));
  console.log(JSON.stringify({ map_id: kit.now.map_id, samples }, null, 1));
}
