import assert from "node:assert/strict";
import { test } from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { meanOver } from "../pipeline/lib/mean-over.mjs";
import { tileAt } from "../pipeline/lib/quad-grid.mjs";
import { stepsAt, wideTile } from "../pipeline/lib/wide-land.mjs";

test("from high up: tiles of every level meet, the sea is among them, and heights are means over a step", () => {
  // Sea west of 20° E, land that rises to the east.
  const mean = (lon, lat, size) => (lon < 20 ? { height: 0, water: 1 } : { height: 10 * (lon - 20) + size, water: 0 });
  for (const L of [1, 4, 9, 13]) {
    const { x, y } = tileAt(L, 20.0001, 40), made = [x, x + 1].map((column) => ({ L, x: column, y }));
    // The highest at each point of the side between them: heights are rounded, by more the more a tile spans.
    const side = (tile, u) => {
      const points = readTile(Buffer.from(wideTile({ ...tile, mean, water: 0 }).glb), tile).meshes().flatMap((m) => m.points), top = new Map();
      for (const { q, tile: [, height] } of points) if (q[0] === u) top.set(q[2], Math.max(height, top.get(q[2]) ?? -Infinity));
      return top;
    };
    const [west, east] = [side(made[0], 65535), side(made[1], 0)];
    assert.equal(west.size, stepsAt(L) + 1);
    for (const [at, height] of west) assert.ok(Math.abs(height - east.get(at)) < 0.1, `level ${L} at ${at}: ${height} and ${east.get(at)}`);
  }
  assert.ok(wideTile({ L: 13, ...tileAt(13, -20, 40), mean, water: 0 }).glb, "open sea has a file above level 14, for it is round");
});

test("a mean counts the land alone, and is sea where most of it is", () => {
  // Ten cells a degree: land 50 m high in every third column.
  const thirds = meanOver((row, column) => (column % 3 ? [0, 1] : [50, 0]), 10, 0.5), all = meanOver(() => [50, 0], 10, 0.5);
  assert.deepEqual(thirds(5, 5, 2), { height: 0, water: 1 });
  assert.ok(Math.abs(all(5, 5, 2).height - 50) < 1e-9);
});
