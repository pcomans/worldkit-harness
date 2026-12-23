import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { readTile } from "../lib/glb-read.mjs";
import { tileId } from "../lib/quad-grid.mjs";
import { sliceStats } from "../lib/slice-stats.mjs";
import { tileLinesMm } from "../lib/tiles3d-write.mjs";
import { reportPurposes } from "../walls/purposes.mjs";
import { finalBarriers, groundOverlap } from "../walls/diagnostics.mjs";
import { acceptGround, checkedSurface } from "../walls/ground.mjs";
import { checkGeometry, checkPiecesCollision, labels, wallTriangles } from "../walls/transfer/readback.mjs";
import { fitTiles } from "../walls/transfer/tiles.mjs";
import { observeTile } from "./create-tile-writer.mjs";

// Retain a tube's virtual closing triangles for the partition check alone.
// Openings carry neither road surfaces nor car starts.
function checkSurface(mesh, openings, check, graded) {
  const n = mesh.vertices.length, m = mesh.triangles.length;
  for (const { key, vertices } of openings ?? []) {
    mesh.triangles.push({ key, corners: vertices.map(v => mesh.vertices.push(v) - 1) });
  }
  acceptGround(check, mesh, graded);
  mesh.vertices.length = n;
  mesh.triangles.length = m;
}

function readBack({ row, edit, glb }, projection, groups) {
  const tile = readTile(glb, row), meshes = tile.meshes();
  checkGeometry(tile, meshes, edit, tileLinesMm(row.L, row.x, row.y, projection));
  const counts = labels(tile, meshes, edit.pieces);
  if (row.L === 18) {
    if (edit.pieces.length) checkPiecesCollision(meshes, tile.collision());
    for (const [key, count] of counts) groups.set(key, (groups.get(key) ?? 0) + count);
  }
}

/** Replace exactly the owned barrier runs and reshape the ground. Read
 * the new triangles back before the road gate, car starts and world tree. */
export function meshWallTerrain({ fit, placement, walls, site, world, terrain, writer, nearTiles, observer }) {
  if (!fit) {
    if (world.wallPurposes.length) console.log("Saved wall purposes need a surveyed wall fit. No decisions applied.");
    return walls;
  }
  const { dir, coverage, surface } = placement;
  const starts = new Map();
  for (const meshes of nearTiles.startQuarters.values())
    for (const mesh of meshes) starts.set(fit.ids.get(mesh), mesh);
  const groups = new Map(), overlap = groundOverlap(world.pieces);
  let checked = 0, index = 0;
  const { tiles, pieces } = fitTiles(fit.scene, dir, {
    stock: writer.worldTiles,
    inspect(data) {
      const { row, stage, edit, glb, barriers, selected } = data;
      const { L, x, y, rectMm, id } = row;
      const stats = writer.statsRows[index++];
      if (stats.name !== tileId(L, x, y)) throw Error("Different tile order on " + id);
      stats.bytes = glb.length;
      stats.brotli_bytes = brotliCompressSync(glb).length;
      if (L >= 16) {
        const partition = fit.partition.get(id);
        const mesh = checkedSurface(stage, partition);
        checkSurface(mesh, partition.openings, writer.checks[stats.level], L === 18 ? terrain.graded : null);
        if (starts.has(id)) Object.assign(starts.get(id), mesh);
        if (edit?.ground.length) {
          overlap.measure(stats.level, id, data.originals, edit.ground);
          const { triangles, vertices, triangles_by_key } = sliceStats([mesh]).quarters[0];
          Object.assign(stats, { triangles, vertices, triangles_by_key });
        }
      }
      if (edit) {
        try {
          readBack(data, site.projection, groups);
          checked++;
        } catch (cause) {
          throw Error("Wall or terrain readback failed on " + id, { cause });
        }
      }
      if (observer.tile) {
        const kept = barriers.filter(b => !selected.has(b.researchKey))
          .map(({ researchKey, ...b }) => ({ source_key: researchKey, ...b }));
        observeTile(observer, { L, x, y, rectMm }, stage, kept, glb);
      }
    },
  });
  const ways = {};
  let placed = 0;
  for (const [key, row] of Object.entries(coverage)) {
    const { yellow: changed_m, ...record } = row;
    ways[key] = { ...record, changed_m };
    if (!row.sections) continue;
    const count = (groups.get("fit/" + key) ?? 0) + (groups.get("same/" + key) ?? 0);
    if (count !== wallTriangles(row)) throw Error("Incorrect triangle count for " + key);
    placed++;
  }
  writer.worldTiles = tiles;
  const barriers = finalBarriers(walls, coverage);
  for (const r of overlap.rows)
    console.warn(`Wall fit changed ground inside ${r.id} at level ${r.level} after the field checks. ${r.changed} changed, ${r.inserted} inserted. See walls.json.`);
  const purposes = reportPurposes({
    place: site.place, coverage: ways, runs: placement.runs, decisions: world.wallPurposes,
    partial: site.builtLand !== site.clip,
  });
  if (purposes.stale.length)
    console.warn(`Ignored ${purposes.stale.length} stale wall labels. Review purposes.stale in walls.json.`);
  const report = { ...fit.survey, purposes, initial: barriers.initial, authored_ground: overlap.rows, placed, pieces, checked_tiles: checked, surface, coverage: ways };
  writeFileSync(join(site.out, "walls.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`Mapped wall placement: ${placed}/${fit.survey.ways} ways, ${surface.changed} terrain vertices changed. See walls.json.`);
  return barriers;
}
