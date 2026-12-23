import { tileSizeM } from "../pipeline/lib/quad-grid.mjs";
import table from "../game/materials.json" with { type: "json" };

// Same local frame and front faces as the GLB primitives in worker.js.
export function waterPart({ L, y, openWater: { height, skirt } }) {
  const { W, H } = tileSizeM(L, y);
  const ring = [[0, height, H], [W, height, H], [W, height, 0], [0, height, 0]];
  const position = [], normal = [], index = [];
  function quad(a, b, c, d, n) {
    const k = position.length / 3;
    position.push(...a, ...b, ...c, ...d);
    normal.push(...n, ...n, ...n, ...n);
    index.push(k, k+1, k+2, k, k+2, k+3);
  }
  quad(...ring, [0, 1, 0]);
  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i+1)%4];
    const u = [a[0], height-skirt, a[2]], v = [b[0], height-skirt, b[2]];
    const n = [Math.sign(b[2]-a[2]), 0, Math.sign(a[0]-b[0])];
    quad(a, b, v, u, n);
    quad(a, u, v, b, n.map(c => -c));
  }
  const { roughness, metallic, colour } = table.materials.water;
  const base = colour.map(c => c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
  return { name: "water", roughness, metallic, base, position: new Float32Array(position),
    normal: new Float32Array(normal), index: new Uint32Array(index) };
}
