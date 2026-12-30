// The land as the buildings get it, built just now or by an earlier build.
// HANDED is all they may read of it, so what it does not name cannot tie a
// building to how the land was made. The folder holds:
//   tiles/              the land's tiles (land-tiles.mjs)
//   land                HANDED as plain data
//   walls.json, fit.json, survey-corrected.json  what the land's steps wrote beside the world
// It is kept as the last of the land's checkpoints (checkpoints.mjs), whose
// folder says what it was made from. Without that folder it goes with the build.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deserialize, serialize } from "node:v8";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { pieceGround } from "./pieces.mjs";
import { loadPlace } from "./place.mjs";
import { createProjection } from "./projection.mjs";
import { createPlanLattice, indexOf as cellIndex, tileId } from "./quad-grid.mjs";
import { quarterOwner } from "./quarter-owner.mjs";
import { surveyHeightOf } from "./road-ground.mjs";
import { scratchFolder } from "./scratch.mjs";
import { openSurface } from "./shared-surface.mjs";
import { round3 } from "./util.mjs";
import { squareOfPoints } from "./world-tree.mjs";
import { issueQueries } from "../steps/find-issues.mjs";
import { featureIn } from "../steps/map-layers.mjs";
import { viewIn } from "../steps/plan-structures.mjs";
import { siteQueries } from "../steps/read-site.mjs";
import { readTree } from "../steps/read-world.mjs";

const HANDED = {
  site: ["place", "water", "surveyBases", "clip", "wholeLand", "structureFeatures", "mapFeatures", "piers", "openWater", "seaArea", "seaCodes", "placeCodes", "gridCells", "builtIds", "codes", "unmappedWalls", "linedSlopes", "basinWater", "goneBuildings"],
  world: [
    "heightsRead", "heights", "roofsRead", "roofShapes", "roofChoices", "decksMeasured", "decksSurveyDiffers", "pieces", "piecesElsewhere", "kindOf",
    "fullCodes", "quarters", "noDataOutside",
  ],
  layers: [
    "all", "openings", "seaBuilt", "passagePlan", "partsNotDrawn", "partShapes", "overlaps", "drawnOutlines", "ruledBuildings", "features", "passageGround",
    "structureFiles", "carried", "outlineOf", "aboveGround", "belowGround", "roadTypes", "roadTypeFailures", "widthFailures", "areas", "replaced",
    "mappedBuildings", "buildingsOverWater", "overWater", "allBuildings", "piersListed", "buildings", "passageLines", "openingsPlanned",
  ],
  plans: [
    "nearGridM", "deckPlan", "structuresPlanned", "structuresOutside", "tubesPlanned", "footUnderpasses", "entrances", "vehicleEntrances", "vehicleEntrancesLeft", "railRamps", "roadMouths", "bankWalls", "stairs", "tubeOpenings",
    "stairsLeft",
  ],
  walls: ["barrierLines", "omittedBarriers", "flaggedBarriers"],
  decks: [
    "deckConflicts", "drawnDecks", "inventoryListed", "drawnRoads", "cornerParts", "memberReports", "roadEdges", "betweenListed", "raisedListed",
    "deckFailures",
  ],
  pieces: ["piecesNotShipped"],
  nearTiles: ["startQuarters"],
  writer: ["ALL_LEVELS", "L2", "L3", "L4", "worldTiles", "waterCandidates", "statsRows", "keptOffSides", "worst", "meshSeconds", "levelSeconds", "beyondBound"],
  roadChecks: ["gate"],
  issues: [
    "maxMove", "structureItems", "wallItems", "deckSmears", "patchGround", "coveredItems", "movedItems", "groundItems", "holeItems", "climbItems", "stairItems", "groundOf", "sizeBeforeOf",
  ],
};
const WRITTEN = ["walls.json", "fit.json", "survey-corrected.json"];

// v8 writes a field no loop sees, or a class's object, as if it had none: refused here, by where it is.
function plain(value, path, seen = new Set()) {
  if (typeof value === "function") throw new Error(`the land handed to the buildings holds a function at ${path}`);
  if (value === null || typeof value !== "object" || ArrayBuffer.isView(value) || seen.has(value)) return;
  seen.add(value);
  if (value instanceof Map) for (const [k, v] of value) plain(k, `${path} key`, seen), plain(v, `${path}[${typeof k === "object" ? "…" : String(k)}]`, seen);
  else if (value instanceof Set) for (const v of value) plain(v, `${path} item`, seen);
  else {
    const keys = Reflect.ownKeys(value).length, list = Array.isArray(value);
    if (keys !== Object.keys(value).length + (list ? 1 : 0) || !(list || [Object.prototype, null].includes(Object.getPrototypeOf(value)))) {
      throw new Error(`the land handed to the buildings holds more at ${path} than its plain fields`);
    }
    if (list) for (let i = 0; i < value.length; i += 1) typeof value[i] === "number" || plain(value[i], `${path}[${i}]`, seen);
    else for (const k in value) plain(value[k], `${path}.${k}`, seen);
  }
}

// A surface's `shared` (shared-surface.mjs) on memory of its own: v8 writes no shared memory.
function unshared(value, seen = new Map()) {
  if (value === null || typeof value !== "object") return value;
  if (!seen.has(value)) {
    seen.set(value, ArrayBuffer.isView(value) ? new (Buffer.isBuffer(value) ? Uint8Array : value.constructor)(value)
      : Array.isArray(value) ? value.map((v) => unshared(v, seen)) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unshared(v, seen)])));
  }
  return seen.get(value);
}

/** The folder of this build's land: `made` when an earlier build kept one in
 * `checkpoints`, the folder of the land's checkpoints, if there is one. */
export function landFolder(checkpoints = process.env.WK_CHECKPOINTS) {
  const kept = checkpoints ? join(checkpoints, "land") : null;
  const made = kept != null && existsSync(kept);
  if (kept) mkdirSync(checkpoints, { recursive: true });
  let dir = made ? kept : kept ? mkdtempSync(join(checkpoints, ".land-")) : scratchFolder("land").path;
  if (!made) mkdirSync(join(dir, "tiles"));
  return {
    made,
    get tiles() { return join(dir, "tiles"); },
    /** Saves what the land's steps made: whole, or not at all. */
    save(products) {
      const { site, layers, terrain: { nearSurface, graded, sourcesRead }, writer } = products;
      const land = Object.fromEntries(Object.entries(HANDED).map(([step, names]) => [step, Object.fromEntries(names.map((name) => {
        if (!(name in products[step])) throw new Error(`the land has no ${step}.${name} to hand to the buildings`);
        return [name, products[step][name]];
      }))]));
      // Functions only the land's own steps call, or that open() makes again.
      const without = (list, name) => list.map(({ [name]: _, ...rest }) => rest);
      for (const name of ["pieces", "piecesElsewhere"]) land.world[name] = without(land.world[name], "ground");
      land.plans.tubesPlanned = { tubes: without(land.plans.tubesPlanned.tubes, "sectionOf") };
      land.issues.deckSmears = without(land.issues.deckSmears, "excess");
      land.layers.passageGround = { portals: layers.passageGround.portals };
      land.site.cells = site.option("cells");
      land.starts = products.starts;
      const { ways, walls } = layers.structuresMapped;
      land.layers.structuresMapped = { ways, walls };
      land.writer.checks = writer.checks.map((check) => check.result());
      land.writer.sourcesSeconds = round3((sourcesRead - site.started) / 1000);
      land.terrain = { graded: graded && { field: { waters: graded.field.waters }, report: { pieces: graded.report.pieces } } };
      const memory = new Map();
      land.ground = { survey: unshared(site.surface.shared, memory), near: unshared(nearSurface.shared, memory) };
      plain(land, "land");
      writeFileSync(join(dir, "land"), zstdCompressSync(serialize(land), { params: { [constants.ZSTD_c_compressionLevel]: 1 } }));
      for (const name of WRITTEN) if (existsSync(join(site.out, name))) copyFileSync(join(site.out, name), join(dir, name));
      if (!kept) return;
      execFileSync("sync"); // on the disk before it has its name: the machine may stop too
      renameSync(dir, kept);
      dir = kept;
    },
    /** What the buildings' steps read, for the build asked for (read-site.mjs readArgs). */
    open({ args, given, recipe, out, started, assets }) {
      const land = deserialize(zstdDecompressSync(readFileSync(join(dir, "land"))));
      mkdirSync(out, { recursive: true });
      if (made) for (const name of WRITTEN) if (existsSync(join(dir, name))) copyFileSync(join(dir, name), join(out, name));
      const { site, world, layers, plans, decks, issues, ground } = land;
      // What the land does not depend on, as the recipe has it now.
      const { world: root, object_palette, paint_shares, building_cuteness, structures } = loadPlace(recipe);
      Object.assign(site.place, { world: root, object_palette, paint_shares, building_cuteness, structures });
      const projection = createProjection(site.place.origin), lattice = createPlanLattice(projection);
      const option = (name) => (name === "cells" ? site.cells : given(name));
      const gridIdAt = (p) => {
        const { x, y } = lattice.at(16, p);
        return tileId(16, x, y);
      };
      const surface = openSurface(ground.survey), nearSurface = openSurface(ground.near);
      Object.assign(site, siteQueries(site), { args, option, out, started, assets, projection, lattice, gridIdAt, cellIndex, cellRect: (i, j) => lattice.rect(16, i, j), surface });
      for (const list of [world.pieces, world.piecesElsewhere]) for (const p of list) p.ground = pieceGround(p.piece);
      const tree = readTree(site);
      Object.assign(world, { tree, decisions: tree?.decisions ?? {} });
      Object.assign(layers, { surveyHeight: surveyHeightOf(surface, site.place.terrain_grid_m), featureInPlace: featureIn(site.clip) });
      Object.assign(plans, { viewOf: viewIn(projection), groundHeight: surveyHeightOf(nearSurface, plans.nearGridM) });
      Object.assign(decks, { ownerAt: quarterOwner(world.quarters), deckSquare: (plan) => squareOfPoints(projection, plan.line) });
      land.terrain.nearSurface = nearSurface;
      Object.assign(issues, issueQueries({ features: layers.features, nearSurface, nearGridM: plans.nearGridM, groundHeight: plans.groundHeight }));
      return land;
    },
    [Symbol.dispose]() {
      if (dir !== kept) rmSync(dir, { recursive: true, force: true });
    },
  };
}
