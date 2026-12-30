import { readTile } from "../lib/glb-read.mjs";
import { tileLinesMm } from "../lib/tiles3d-write.mjs";
import { tileSizeM } from "../lib/quad-grid.mjs";
import fs from "node:fs";

export function scan(tiles, proj, file, mapped) {
  const fd = fs.openSync(file, "wx"),
    round = (v) => Math.round(v * 1000) / 1000;
  let candidates = 0;
  try {
    for (const { L, x, y, glb: b } of tiles) {
      if (L !== 18 || !b) continue;
      const t = readTile(b, { x, y, L: 18 }),
        [w, s, e, n] = tileLinesMm(18, x, y, proj),
        { W, H } = tileSizeM(18, y);
      const obj = JSON.parse(b.toString("utf8", 20, 20 + b.readUInt32LE(12))).asset.extras.objects || [],
        by = new Map();
      const get = (k) => {
        if (!by.has(k)) by.set(k, { key: k, x, y, ground: Infinity, tri: [], caps: [], upper: null, slope: 0 });
        return by.get(k);
      };
      for (const o of obj)
        if (o.facade) {
          const a = (o.heading * Math.PI) / 32768,
            c = Math.cos(a) * o.scale,
            g = Math.sin(a) * o.scale,
            r = get(o.facade.key);
          r.facade = true;
          r.ground = Math.min(r.ground, o.at[1]);
          for (const v of o.facade.volumes) {
            const p = v.outline.map(([i, j]) => [
              round((w + o.at[0] * (e - w)) / 1000 + i * c + j * g),
              round((n - o.at[2] * (n - s)) / 1000 - i * g + j * c),
            ]);
            for (let i = 0; i < v.roof.length; i += 3)
              r.tri.push([round(o.at[1] + v.top * o.scale), ...v.roof.slice(i, i + 3).flatMap((j) => p[j])]);
          }
        }
      for (const m of t.meshes())
        if (["pieces", "buildings"].includes(m.kind))
          for (const { material, p, indices: I, feature_ids: F } of m.primitives) {
            if (!F) continue;
            const roof = material.name.startsWith("swatch_roof");
            for (let i = 0; i < I.length; i += 3) {
              const key = t.features[F[I[i]]].key;
              // Anonymous pieces cannot identify a continuous building across tiles.
              if (!key) continue;
              const r = get(key),
                u = 3 * I[i],
                v = 3 * I[i + 1],
                l = 3 * I[i + 2],
                z = p[u + 1],
                lo = Math.min(z, p[v + 1], p[l + 1]),
                hi = Math.max(z, p[v + 1], p[l + 1]);
              r.ground = Math.min(r.ground, lo);
              const area = ((p[v + 2] - p[u + 2]) * (p[l] - p[u]) - (p[l + 2] - p[u + 2]) * (p[v] - p[u])) / 2;
              if (area < 0.00001) continue;
              if (!roof) {
                if (area > 0.04) r.upper = Math.max(r.upper ?? -Infinity, hi);
                if (mapped(key))
                  r.caps.push([
                    hi,
                    lo,
                    [u, v, l].map((k) => [
                      round((w + (p[k] / W) * (e - w)) / 1000),
                      round((n - (p[k + 2] / H) * (n - s)) / 1000),
                    ]),
                    area,
                  ]);
                continue;
              }
              if (hi - lo > 0.012) {
                r.slope += area;
                continue;
              }
              r.tri.push([
                round(hi),
                ...[u, v, l].flatMap((k) => [
                  round((w + (p[k] / W) * (e - w)) / 1000),
                  round((n - (p[k + 2] / H) * (n - s)) / 1000),
                ]),
              ]);
            }
          }
      // Include even fragments that only establish ground or an obstruction.
      for (const r of by.values()) {
        if (r.tri.length || r.slope || mapped(r.key)) candidates++;
        // When a feature has an explicit roof, its other faces only establish
        // ground and obstructions. Keep full cap geometry for untagged buildings.
        if (r.tri.length || r.slope || !mapped(r.key)) r.caps = [];
        fs.writeSync(fd, JSON.stringify(r) + "\n");
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return candidates;
}
