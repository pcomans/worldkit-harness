// Every tile as meshed, before the walls are placed: what a restarted build
// goes on from (lib/checkpoints.mjs). Only of a build with a wall fit, whose
// steps after this read the tiles back from the fit's scene.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";

// The writer's lists and counts the tiles fill, each kept as it is.
const LISTS = ["statsRows", "beyondBound", "meshSeconds", "farGround"];
const COUNTS = ["worst", "keptOffSides", "levelSeconds"];

const append = (list, items) => {
  for (const item of items) list.push(item);
};

/** Saves the tiles (meshNear's and meshFar's) in `folder`. */
export function saveTiles(folder, { writer, fit, nearTiles, objects }) {
  const starts = new Map(); // a start tile's ground -> what is kept of it
  for (const mesh of [...nearTiles.startQuarters.values()].flat())
    starts.set(mesh, { id: fit.ids.get(mesh), ground: { name: mesh.name, bounds: mesh.bounds, vertices: mesh.vertices, triangles: mesh.triangles } });
  writeFileSync(join(folder, "tiles"), serialize({
    tiles: writer.worldTiles, water: writer.waterCandidates,
    ...Object.fromEntries([...LISTS, ...COUNTS].map((name) => [name, writer[name]])),
    partition: fit.partition,
    scene: fit.recorder.save(join(folder, "scene")),
    starts: new Map([...nearTiles.startQuarters].map(([code, meshes]) => [code, meshes.map((mesh) => starts.get(mesh))])),
    objects: { drawn: nearTiles.objectsDrawn, listed: nearTiles.objectsListed, tags: nearTiles.objectsTagsNotRead, counts: objects.judged.counts },
  }));
}

/** Puts saved tiles in the writer and the fit's scene as meshNear and meshFar do; returns nearTiles. */
export function restoreTiles(folder, { writer, fit, objects }) {
  const saved = deserialize(readFileSync(join(folder, "tiles")));
  append(writer.worldTiles, saved.tiles);
  for (const id of saved.water) writer.waterCandidates.add(id);
  for (const name of LISTS) append(writer[name], saved[name]);
  for (const name of COUNTS) Object.assign(writer[name], saved[name]);
  for (const [key, value] of saved.partition) fit.partition.set(key, value);
  fit.recorder.restore(join(folder, "scene"), saved.scene);
  objects.judged.counts = saved.objects.counts;
  const startQuarters = new Map([...saved.starts].map(([code, list]) => [code, list.map(({ id, ground }) => {
    fit.ids.set(ground, id);
    return ground;
  })]));
  console.log(`checkpoint: ${saved.tiles.length} tiles read back, not made again`);
  return { startQuarters, objectsDrawn: saved.objects.drawn, objectsListed: saved.objects.listed, objectsTagsNotRead: saved.objects.tags };
}
