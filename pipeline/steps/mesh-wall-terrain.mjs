import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tileId } from "../lib/quad-grid.mjs";
import { reportPurposes } from "../walls/purposes.mjs";
import { finalBarriers, groundOverlap } from "../walls/diagnostics.mjs";
import { acceptGround } from "../walls/ground.mjs";
import { wallTriangles } from "../walls/transfer/readback.mjs";
import { fitTiles } from "../walls/transfer/tiles.mjs";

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

/** Replace exactly the owned barrier runs and reshape the ground. Read
 * the new triangles back before the road gate, car starts and world tree. */
export async function meshWallTerrain({ workers, fit, placement, walls, site, world, terrain, writer, nearTiles, land }) {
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
  const pieces = await fitTiles(fit.scene, dir, {
    workers, land: land.tiles,
    ask: ({ L, id }) => {
      const { name, bounds } = L >= 16 ? fit.partition.get(id) : {};
      return { partition: name && { name, bounds } };
    },
    inspect({ L, x, y, id }, { mesh, triangles, ground, counts }) {
      const stats = writer.statsRows[index++];
      if (stats.name !== tileId(L, x, y)) throw Error("Different tile order on " + id);
      if (mesh) {
        checkSurface(mesh, fit.partition.get(id).openings, writer.checks[stats.level], L === 18 ? terrain.graded : null);
        if (starts.has(id)) Object.assign(starts.get(id), mesh);
      }
      if (ground) {
        overlap.measure(stats.level, id, ground.map((g) => g.before), ground);
        Object.assign(stats, triangles);
      }
      if (counts) {
        checked++;
        writer.waterCandidates.delete(stats.name);
        if (L === 18) for (const [key, count] of counts) groups.set(key, (groups.get(key) ?? 0) + count);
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
  const barriers = finalBarriers(walls, coverage);
  for (const r of overlap.rows)
    console.warn(`Wall fit changed ground inside ${r.id} at level ${r.level} after the field checks. ${r.changed} changed, ${r.inserted} inserted. See walls.json.`);
  const purposes = reportPurposes({
    place: site.place, coverage: ways, runs: placement.runs, decisions: world.wallPurposes,
    partial: site.builtLand !== site.wholeLand,
  });
  if (purposes.stale.length)
    console.warn(`Ignored ${purposes.stale.length} stale wall labels. Review purposes.stale in walls.json.`);
  const report = { ...fit.survey, purposes, initial: barriers.initial, authored_ground: overlap.rows, placed, pieces, checked_tiles: checked, surface, coverage: ways };
  writeFileSync(join(site.out, "walls.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(`Mapped wall placement: ${placed}/${fit.survey.ways} ways, ${surface.changed} terrain vertices changed. See walls.json.`);
  return barriers;
}
