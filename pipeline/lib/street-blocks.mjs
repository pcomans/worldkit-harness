// A colour belongs to a street block, including its corner lots. Walk
// bounded faces of the surface street graph, once for the map. Use OSM
// junctions only. An alley or a driveway does not split a shopping row.
import { pointInRing, signedRingArea } from "./geometry.mjs";
import { BoxIndex } from "./way-geometry.mjs";
import { seedOf } from "./businesses.mjs";

// The spatial index normally operates on metre-scale building features.
const coarse = (v) => v / 32;
export function streetBlocks(streets) {
  const nodes = new Map();
  const vertex = ([x, y]) => {
    const p = [Math.round(x * 1000), Math.round(y * 1000)];
    const key = p.join();
    if (!nodes.has(key)) nodes.set(key, { p, links: new Map() });
    return nodes.get(key);
  };
  for (const { line, tags } of streets) {
    if (["service", "track"].includes(tags.highway)) continue;
    let a = vertex(line[0]);
    for (let k = 1; k < line.length; k++) {
      const b = vertex(line[k]);
      if (a !== b && !a.links.has(b)) {
        a.links.set(b, { from: a });
        b.links.set(a, { from: b });
      }
      a = b;
    }
  }

  // At each junction follow the next edge clockwise from the incoming
  // direction, keeping the same block on our left. A cul-de-sac is
  // traced out and back, contributing zero area.
  for (const v of nodes.values()) {
    const [x, y] = v.p;
    const angle = ({ p: [u, w] }) => Math.atan2(w - y, u - x);
    const around = [...v.links.keys()].sort((a, b) => angle(a) - angle(b) || a.p[0] - b.p[0] || a.p[1] - b.p[1]);
    for (const [i, other] of around.entries()) {
      other.links.get(v).next = v.links.get(around.at(i - 1));
    }
  }
  const index = new BoxIndex();
  for (const v of nodes.values())
    for (const start of v.links.values()) {
      if (start.seen) continue;
      const ring = [];
      let edge = start;
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      do {
        edge.seen = true;
        const [x, y] = edge.from.p;
        ring.push([x / 1000, y / 1000]);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        edge = edge.next;
      } while (edge !== start);
      const area = signedRingArea(ring);
      if (area <= 0) continue; // outer face or a disconnected spur
      const box = [minX, minY, maxX, maxY].map((v) => v / 1000);
      // Bounds are independent of way order, segmentation and direction.
      const seed = seedOf("block/" + box.map(Math.round).join("/"));
      index.add(box.map(coarse), { ring, area, seed });
    }
  return (point) => {
    const p = point.map(coarse);
    return index
      .near([...p, ...p])
      .filter((b) => pointInRing(point, b.ring))
      .sort((a, b) => a.area - b.area || a.seed - b.seed)[0]?.seed;
  };
}
