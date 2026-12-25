import { meshSession } from "../lib/contributor-mesh.mjs";
import { openWater } from "../lib/open-water.mjs";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PALETTE } from "../lib/look-file.mjs";
import { readSwatchLibrary, tileMaterials } from "../lib/swatch-library.mjs";
import { farLevelSettings } from "../lib/far-levels.mjs";
import { tileId } from "../lib/quad-grid.mjs";
import { tileStage } from "../lib/tile-meshes.mjs";
import { tileGlb } from "../lib/tiles3d-write.mjs";
import { offSides } from "../lib/tile-sides.mjs";
import { sliceStats } from "../lib/slice-stats.mjs";
import { LEVELS } from "../lib/slice.mjs";
import { round3 } from "../lib/util.mjs";
import { groundCheck } from "../lib/ground-check.mjs";

/** Prepare the levels, shared-side policy, materials and GLB writer. */
export function createTileWriter({
  site: { assets, out, place, water, projection, lattice, keepOffOf },
  plans: { materialOf },
  fit, observer,
}) {
  rmSync(join(out, "t"), { recursive: true, force: true });
  rmSync(join(out, "b"), { recursive: true, force: true });
  rmSync(join(out, "c"), { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  // The levels (docs/CHUNK_FORMAT.md, Tiles): 0 and 1 on quarters (slice.mjs
  // LEVELS), 2 on cells from the same partition and borders, 3 and 4 on x2
  // and x4 blocks from their own generalised partitions, each with its own
  // borders, skirts against the next finer level. ring_m: where the level
  // starts (about a pixel of its vertical tolerance), hysteresis_m: half its
  // tile's short side.
  const farLevel = (index) => farLevelSettings(place.far_levels, index);
  const L2 = { ...farLevel(1), level: 2, skirt_m: 0 };
  const L3 = { ...farLevel(2), level: 3, skirt_m: round3(farLevel(1).vertical_tolerance_m + farLevel(2).vertical_tolerance_m) };
  const L4 = { ...farLevel(3), level: 4, skirt_m: round3(farLevel(2).vertical_tolerance_m + farLevel(3).vertical_tolerance_m) };
  // Skirts hang under every tile edge at every level (owner, 2026-12-03;
  // docs/TILES3D_FORMAT.md): T0 as deep as T1 (0.55 m, what PHP-223 measured
  // at T0 with no cracks), T2 the T3 rule's depth (its tolerance and the next
  // coarser level's), T3 and T4 their rule's (their tolerance and the next
  // finer level's). One depth a level: no per-tile depth (PHP-218).
  const ALL_LEVELS = [
    { level: 0, tile: "sixteenth (grid level 18)", vertical_tolerance_m: LEVELS[0].vertical_tolerance_m, skirt_m: LEVELS[1].skirt_m, ring_m: 0, hysteresis_m: 60 },
    { level: 1, tile: "quarter (grid level 17)", vertical_tolerance_m: LEVELS[1].vertical_tolerance_m, skirt_m: LEVELS[1].skirt_m, ring_m: 160, hysteresis_m: 60 },
    { level: 2, tile: "cell (grid level 16)", vertical_tolerance_m: L2.vertical_tolerance_m, skirt_m: L3.skirt_m, ring_m: 450, hysteresis_m: 110 },
    { level: 3, tile: "grid level 15", vertical_tolerance_m: L3.vertical_tolerance_m, skirt_m: L3.skirt_m, ring_m: 900, hysteresis_m: 220 },
    { level: 4, tile: "grid level 14", vertical_tolerance_m: L4.vertical_tolerance_m, skirt_m: L4.skirt_m, ring_m: 1800, hysteresis_m: 440 },
  ];

  const statsRows = [];
  // The whole-ground check per level (0 to 4): the full cells', and at level
  // 4 the context cells' too.
  const checks = [groundCheck(), groundCheck(), groundCheck(), groundCheck(), groundCheck()];
  // The far tiles' ground, for their levels' checks (checkFarGround): kept
  // apart until every tile is made, so a checkpoint can hold it.
  const farGround = [];
  function checkFarGround() {
    for (const { level, ground } of farGround) checks[level].add(ground);
    farGround.length = 0;
  }
  const worst = [0, 0, 0, 0, 0];
  // The tiles whose land lies beyond the bound (docs/SHAPES.md, The bound):
  // drawn as meshed, and each fails the build, said.
  const beyondBound = [];
  const judgeBound = ({ name, level, beyond }) => {
    if (!beyond) return;
    beyondBound.push(`level ${level}, tile ${name}: ${beyond.text}`);
    console.log(`\n  fails the build: ${beyondBound.at(-1)}`);
  };
  const meshSeconds = [];
  const levelSeconds = {};
  // The tiles written, for the world tree (tiles3d-write.mjs writeWorld).
  const worldTiles = [];
  const waterCandidates = new Map();
  // Per tile level, the ground and water points kept off a tile's side (tile-sides.mjs offSides).
  const keptOffSides = [0, 0, 0, 0, 0];
  // The tiles' materials: the game's table and one per textured swatch (swatch-library.mjs).
  const materials = tileMaterials(JSON.parse(readFileSync(new URL("../../assets/materials.json", import.meta.url), "utf8")).materials, PALETTE, readSwatchLibrary(PALETTE, assets ? join(assets, "textures/swatches") : undefined));
  // A tile at one level written (docs/TILES3D_FORMAT.md): its
  // meshes as drawn (tile-meshes.mjs tileStage), then its GLB (tiles3d-write.mjs
  // tileGlb) on its grid address and its plan rectangle; its row of stats.
  const closures = new WeakMap();
  function writeTile(tile, mesh, settings, extra = {}) {
    const id = tileId(tile.L, tile.x, tile.y);
    const rect = lattice.rect(tile.L, tile.x, tile.y);
    mesh.palette = [...new Set(mesh.triangles.map((t) => t.key))].sort().map((key) => ({ key, material: materialOf(key) }));
    // A point nearer a side than the writer's keep-off, not on it, kept off
    // it, so both neighbours store the same points on the side they share
    // (docs/TILES3D_DECISIONS.md D25).
    const kept = offSides(mesh, { rect, keepOff: keepOffOf(tile.L, tile.x, tile.y), verticalM: settings.vertical_tolerance_m, name: id });
    keptOffSides[settings.level] += kept.moved;
    const stage = tileStage(kept.mesh, { level: settings.level, rect, skirt_m: settings.skirt_m, name: id });
    // A building can span materials, and a material can span buildings.
    // Keep the owner on every part before the writer welds their vertices.
    for (const part of stage.parts) {
      if (part.node !== "pieces") continue;
      const key = kept.mesh.pieces[part.group].source_key;
      if (key !== undefined) part.feature = stage.palette.push([key, part.feature]) - 1;
    }
    const glb = tileGlb(stage, { L: tile.L, x: tile.x, y: tile.y, rectMm: rect, projection, materials });
    const opts = { L: tile.L, x: tile.x, y: tile.y, rectMm: rect };
    if (fit) {
      const key = [tile.L, tile.x, tile.y].join("-");
      fit.recorder.tile(opts, stage, kept.mesh.barriers ?? [], glb);
      if (settings.level <= 2) {
        fit.partition.set(key, { name: id, bounds: rect, openings: closures.get(mesh) });
        fit.ids.set(mesh, key);
      }
    } else {
      observeTile(observer, opts, stage, kept.mesh.barriers ?? [], glb);
    }
    if (openWater(kept.mesh, stage, water, rect)) waterCandidates.set(id, glb);
    worldTiles.push({ L: tile.L, x: tile.x, y: tile.y, glb });
    const stats = sliceStats([mesh]);
    statsRows.push({
      name: id, level: settings.level, tag: `l${settings.level}`, triangles: stats.triangles, vertices: stats.vertices, triangles_by_key: stats.quarters[0].triangles_by_key,
      buildings: mesh.buildings.length, bytes: glb.length, brotli_bytes: null, // measure-tiles.mjs
      worst_tolerances: round3(mesh.worst ?? 0), objects: stage.objects?.length ?? 0,
      ...(mesh.openings?.length ? { openings: mesh.openings } : {}), ...extra,
    });
  }
  // A tube's openings (docs/STRUCTURES.md, A tube) in a T0, T1 or T2 tile's
  // ground: in the partition and the ground check as ground, then taken out
  // before anything reads the ground or the tile is written; listed per tile
  // with their plan area (ground + water + openings = the tile's area).
  function openGround(mesh) {
    const area = new Map(), openings = [];
    const at = (v) => mesh.vertices[v].point;
    mesh.triangles = mesh.triangles.filter((t) => {
      if (!t.key.startsWith("opening:")) return true;
      if (fit) openings.push({ key: t.key, vertices: t.corners.map(v => mesh.vertices[v]) });
      const [a, b, c] = t.corners.map(at);
      area.set(t.key, (area.get(t.key) ?? 0) + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2e6);
      return false;
    });
    if (openings.length) closures.set(mesh, openings);
    mesh.openings = [...area].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, m2]) => ({ id, area_m2: Math.round(m2 * 1e6) / 1e6 }));
  }

  return {
    windows: { lookup: meshSession(), observe: observer?.window },
    fitting: !!fit, materials, L2, L3, L4, ALL_LEVELS, statsRows, checks, farGround, checkFarGround, worst, beyondBound, judgeBound, meshSeconds, levelSeconds, worldTiles, waterCandidates, keptOffSides, writeTile, openGround,
  };
}

// An observer gets an independent snapshot of the final authoring data.
// It must never change the geometry or the bytes sent to the game.
export function observeTile(observer, opts, stage, barriers, glb) {
  observer.tile?.(structuredClone(opts), structuredClone(stage), structuredClone(barriers), Buffer.from(glb));
}
