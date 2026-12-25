// One band of the ground partition cut from its job alone. A saved band
// (mesh-window.mjs) is bound to its job, to this file and to its imports.
import { intersect } from "./booleans.mjs";
import { bounds, boundsOverlap } from "./geometry.mjs";
import { GroundCellFailure, partitionBand } from "./ground-partition.mjs";

// Runs `mesh`, an error in it said with where.
export function at(where, mesh) {
  try {
    return mesh();
  } catch (error) {
    throw new Error(`${where}: ${error.message}`, { cause: error });
  }
}

/** One band of the partition from its job (planPartition): { words,
 * cutCells }, its cells written to the job's; or { failed: { cell, error } },
 * the cell of the partition's grid it stops at. */
export function cutBand({ rows, columns, gridM, clip, shift: [sx, sy], quarters, owned, terrain, owners, layers, cells }) {
  const shift = (polygons) => polygons.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [x - sx, y - sy])));
  const quarterAt = new Map(quarters.map((quarter) => [quarter.k, quarter]));
  const boxesOf = new Map([...layers].map(([index, { polygons }]) => [index, polygons.map((polygon) => bounds([polygon]))]));
  const cut = [];
  for (const o of owners) {
    const { name, rect, box } = quarterAt.get(owned.quarter[o]);
    const layer = layers.get(owned.layer[o]);
    if (!layer) {
      cut.push({ id: `${name}|terrain`, owner: o, parts: [rect] });
      continue;
    }
    const near = layer.polygons.filter((_, i) => boundsOverlap(boxesOf.get(owned.layer[o])[i], box));
    if (near.length === 0) continue;
    const parts = at(`tile ${name}, cutting ${layer.id} to it`, () => intersect(shift(near), rect));
    if (parts.length > 0) cut.push({ id: `${name}|${layer.id}`, owner: o, parts: [parts] });
  }
  for (const { owner } of cut) owned.present[owner] = 1;
  try {
    return partitionBand({ clip, layers: cut, terrain, gridM, columns, rows, owner: cells });
  } catch (error) {
    if (!(error instanceof GroundCellFailure)) throw error;
    return { failed: { cell: error.cell, error } };
  }
}

/** cutBand as a saved band needs it: { key, all it reads; solve(), plain data
 * to save, or { failed }; restore(saved), cutBand's result, and the job's
 * cells and owners written as cutBand writes them }. */
export function bandInputs(job) {
  const { cells, owned, owners, ...rest } = job;
  return {
    key: { ...rest, owners: owners.map((o) => [o, owned.layer[o], owned.quarter[o]]) },
    solve() {
      const { failed, words, cutCells } = cutBand(job);
      if (failed) return { failed };
      return { words: Uint32Array.from(words), cutCells, cells: Int32Array.from(cells), present: owners.filter((o) => owned.present[o]) };
    },
    restore(saved) {
      cells.set(saved.cells);
      for (const o of saved.present) owned.present[o] = 1;
      // Shared, as cutBand gives them: every worker reads them.
      const words = new Uint32Array(new SharedArrayBuffer(saved.words.byteLength));
      words.set(saved.words);
      return { words, cutCells: saved.cutCells };
    },
  };
}
