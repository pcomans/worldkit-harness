import { intersect } from "../lib/booleans.mjs";
import { area, centroid } from "../lib/geometry.mjs";

/** Assign the land's own solids to quarters: deck supports and hand-made pieces. */
export function placePieces({
  site: { option, gridIdAt, rectM, gridCells },
  world: { pieces },
  decks: { ownerAt, quarterSupports },
}) {
  // Each piece's solids belong to the quarter holding its footprint's
  // centroid, shipped at levels 0 and 1 and in that cell at level 2, drawn
  // whole by whichever of them is drawn (as a building).
  const quarterPieces = new Map([...quarterSupports].map(([name, solids]) => [name, [...solids]])); // quarter name -> piece meshes
  const piecesNotShipped = []; // a cut-down build's pieces whose solids it does not ship
  for (const { ground, mesh, piece } of pieces) {
    const [x, y] = centroid(ground.footprint);
    const quarter = ownerAt(x, y);
    // A cut-down build that does not build the piece's quarter does not ship
    // its solids (its ground is the field's, solved whole, all the same):
    // said, per piece, naming the grid cells (the build's units: those its
    // ground lies in, the one its solids ship with), so a bare trench is not
    // taken for the piece.
    if (!quarter && option("cells") != null) {
      const solidsCell = gridIdAt([x, y]);
      const groundCells = gridCells.filter((cell) => area(intersect(rectM(cell.rect), ground.footprint)) > 0).map((cell) => cell.id);
      const why = `its solids ship with cell ${solidsCell}, which this build does not build — add that cell to see the piece`;
      const text = `piece ${ground.id}: ${groundCells.length ? `its ground is in built cell${groundCells.length > 1 ? "s" : ""} ${groundCells.join(", ")}` : "none of its ground is in a cell built"}; ${why}`;
      piecesNotShipped.push({ piece: ground.id, ground_in_built_cells: groundCells, solids_cell: solidsCell, why: text });
      console.log(text);
      continue;
    }
    if (!quarter) throw new Error(`the piece ${ground.id}: its footprint's centroid lies in no full quarter of the build`);
    if (piece.model) continue; // Drawn with the other landmarks, including its collision.
    if (!quarterPieces.has(quarter.name)) quarterPieces.set(quarter.name, []);
    quarterPieces.get(quarter.name).push({ id: ground.id, ...mesh });
    console.log(`piece ${ground.id}: ${mesh.groups.reduce((n, g) => n + g.triangles.length, 0)} triangles of solids, in ${quarter.name}`);
  }
  return { quarterPieces, piecesNotShipped };
}
