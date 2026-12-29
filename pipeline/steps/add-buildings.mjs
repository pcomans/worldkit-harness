import { join } from "node:path";
import { surfacePieces } from "../lib/landscape.mjs";
import { paintBoxes } from "../lib/building-parts.mjs";
import { bounds, boundsOverlap } from "../lib/geometry.mjs";
import { PALETTE } from "../lib/look-file.mjs";
import { tileId, tilesUnder } from "../lib/quad-grid.mjs";
import { LEVELS } from "../lib/slice.mjs";
import { isLandmark, landmarkObject } from "../lib/structure-models.mjs";
import { readSwatchLibrary, tileMaterials } from "../lib/swatch-library.mjs";
import { MATERIALS } from "../lib/tile-meshes.mjs";

/** Put the buildings and street objects on the finished land, and write each tile as the game
 * reads it. Returns the materials they are drawn in. */
export async function addBuildings({
  workers,
  site: { assets, place, lattice },
  files: { fileBuildings },
  land, writer, observer, quarterRecords, landscape = [],
  buildings: { runtimeOf, quarterPads, quarterShelters, quarterFileSolids, quarterLookSolids },
  boxes: { shellsAt, nearBoxes, farFileSolids },
  objects: { objectsIn, structurePads, structures },
}) {
  // The game's table and one per textured swatch (swatch-library.mjs).
  const materials = tileMaterials(MATERIALS, PALETTE, readSwatchLibrary(PALETTE, assets ? join(assets, "textures/swatches") : undefined));
  const far = [null, null, writer.L2, writer.L3, writer.L4];
  const pads = [...quarterPads.values()].flat().concat(structurePads);
  const at = (names, of) => names.flatMap((name) => of.get(name) ?? []);
  const landmarks = structures.filter(isLandmark);
  // Of its own building's tile at every level, however far it reaches: drawn once, and in one block of a joined world.
  const placed = ({ key, model }) => landmarkObject(key, model, landmarks);
  const own = ({ L, x, y }) => {
    const level = 18 - L;
    const names = L === 18 ? [tileId(L, x, y)] : tilesUnder(L, x, y, 18).map((u) => tileId(18, u.x, u.y));
    const looks = at(names, quarterLookSolids);
    const owned = at(names, quarterRecords);
    // A described building is split only where its detailed walls are drawn.
    // Its more distant boxes keep the full height and the measured colours.
    const runtime = owned.flatMap(r => level && r.look ? [] : runtimeOf.get(r.source_key) ?? []);
    const records = owned.filter(r => r.look || !runtimeOf.has(r.source_key)), shelters = at(names, quarterShelters), heroes = at(names, quarterFileSolids);
    // Walls start a tolerance below the ground, so they reach the mesh, and
    // the roof stays. A look's building is its solids (and the storeys kept
    // under a passage) at level 0, its record's boxes in its colours from afar.
    const buildings = level === 0 ? records.flatMap((record) => (record.look
      ? paintBoxes(record, fileBuildings.get(record.source_key).passageBase ?? []) : nearBoxes(record, LEVELS[0].vertical_tolerance_m)))
      : level === 1 ? records.flatMap((record) => nearBoxes(record, LEVELS[1].vertical_tolerance_m)) : shellsAt(records, far[level]);
    const pieces = level === 0 ? [...shelters, ...heroes.map((f) => (f.model ? { ...f.near, unseen: true } : f.near)), ...looks.map(f => f.near)]
      : level === 1 ? [...shelters, ...heroes.flatMap((f) => f.far ?? [])] : [...shelters.filter((p) => (p.through ?? 4) >= level), ...farFileSolids(heroes, far[level])];
    const [w, s, e, n] = lattice.rect(L, x, y).map((v) => v / 1000);
    const rect = { min_x: w, min_y: s, max_x: e, max_y: n };
    if (level <= 1 && landscape.length) pieces.push(...surfacePieces(landscape, rect));
    return { buildings, pieces, objects: [...objectsIn.get(tileId(L, x, y)) ?? [], ...heroes.filter((f) => f.model).map(placed), ...runtime], pads: level <= 2 ? pads.filter((pad) => boundsOverlap(bounds(pad.shape), rect)) : [] };
  };
  using shared = workers.share("land", { dir: land.tiles, origin: place.origin, materials });
  await workers.inOrder(writer.worldTiles.length, (k) => {
    const tile = writer.worldTiles[k], id = tileId(tile.L, tile.x, tile.y), stats = writer.statsRows[k];
    if (stats.name !== id) throw new Error(`${id}: the tiles and their rows of stats are not in one order`);
    const mine = own(tile);
    stats.buildings = mine.buildings.length;
    stats.objects = mine.objects.length;
    if (mine.buildings.length || mine.pieces.length || mine.objects.length || mine.pads.length) writer.waterCandidates.delete(id);
    return { name: `tile ${id}`, task: "finishTile", data: { land: shared, tile, own: mine, observed: !!observer.tile } };
  }, (k, { glb, opts, stage, barriers }) => {
    writer.worldTiles[k].glb = Buffer.from(glb.buffer, glb.byteOffset, glb.length);
    writer.statsRows[k].bytes = glb.length;
    observer.tile?.(opts, stage, barriers, Buffer.from(glb));
  });
  return materials;
}
