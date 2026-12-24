// Off-grid water boundaries force cuts through successive packed pages.
// Include land in one corner and read every cell again through a group.
import { createHash } from "node:crypto";
import { buildQuarters, LEVELS } from "../../pipeline/lib/slice.mjs";
import { keepOffMm } from "../../pipeline/lib/tiles3d-write.mjs";

const n = 26;
const quarters = [], groups = [];
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const x0 = x * 31000 + 750, y0 = y * 31000 + 750;
  const rect = [x0, y0, x0 + 31000, y0 + 31000];
  quarters.push({ name: "q" + quarters.length, rect, keepOff: keepOffMm(rect, rect) });
  if (x % 2 && y % 2) {
    const r = [x0 - 31000, y0 - 31000, rect[2], rect[3]];
    const members = [0, 1, n, n + 1].map((i) => ({ unit: quarters.length - 1 - i, label: "full" }));
    groups.push({ name: "g" + groups.length, rect: r, keepOff: keepOffMm(r, r), members, levels: [LEVELS[1]] });
  }
}
const hash = createHash("sha256");
let count = 0;
function record(index, meshes) {
  count++;
  // Every mesh lies within its bound; the hash is of the meshes themselves.
  hash.update(JSON.stringify([index, meshes.map(({ beyond, ...mesh }) => {
    if (beyond !== null) throw Error(`${mesh.name}: ${beyond?.text}`);
    return mesh;
  })]));
}
buildQuarters({
  quarters, groups, gridM: 1, surface: { vertexElevation: () => -4 },
  clip: [[[[1, 1], [15, 1], [15, 15], [1, 15]]]], water: 0, roads: [], areas: [],
  levels: [LEVELS[0]], onQuarter: record, onGroup: record,
});
console.log(count, hash.digest("hex"));
