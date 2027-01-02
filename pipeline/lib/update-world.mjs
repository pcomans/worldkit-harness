// New tree kinds, landmark models, shop goods and street paint in a finished world (pipeline/update-world.mjs).
//
// Where a tree stands and how it is turned come from the place's list and its
// id, not from its kind: so a tree in a tile is found again in the list by its
// spot and heading, and its kind, model and size are chosen again as the build
// chooses them (street-objects.mjs drawnAs). A tree planted by rule
// (planted-trees.mjs) keeps its kind and model, which its wood and its
// neighbours gave it: with models of other crowns a build would choose again,
// so that is refused.
//
// A building's design never changes the land. So a building that has a
// landmark's model now takes the place of what was drawn of it, in the one
// tile of each level it is in (replace-building.mjs), read and fitted to the
// map as the build does it. So does a landmark whose building file changed: it
// can stand higher or have another model. Nothing else in a tile is touched.
// One that only a build can place waits for it: it stays as it stands, and the
// record says of which commits that is (updated.waiting), for the next update.
//
// The streets' paint and the objects along them are a layer the player lays on
// the ground, in no tile: they are those of the pin now.

import { execFileSync } from "node:child_process";
import { constants, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { finishRoofs, detachRoofs } from "../roofs/assemble.mjs";
import { shipped, stageAssets } from "../../tools/world-assets.mjs";
import { completed } from "../../tools/world-release.mjs";
import { resolveBuildingFiles } from "../steps/resolve-building-files.mjs";
import { buildingFileSolids } from "./building-draw.mjs";
import { treePoint } from "./derive-trees.mjs";
import { digest, fileDigest, inventory, verify } from "./file-inventory.mjs";
import { bounds, boundsOverlap, centroid, orient, pointInMultiPolygon } from "./geometry.mjs";
import { parseGlb, readTile } from "./glb-read.mjs";
import { joinedKey } from "./join-blocks.mjs";
import { LAND_AT } from "../../tools/lib/place-files.mjs";
import { PALETTE } from "./look-file.mjs";
import { KIND_INDEX, objectKind } from "./object-kinds.mjs";
import { OBJECT_LIBRARY_FILE, objectLibrary, readSolids } from "./object-models.mjs";
import { readOsmFeatures } from "./osm.mjs";
import { checkAuthoredOpening, PassageObstruction } from "./building-clearance.mjs";
import { openingPlan, readAsDrawn } from "./passages.mjs";
import { classify } from "./classify.mjs";
import { groundUnder, keysInDisc } from "./slice.mjs";
import { loadPlace, placeClip, placeWater } from "./place.mjs";
import { squareTree } from "./planted-trees.mjs";
import { parsePiece, pieceGround, pieceMesh } from "./pieces.mjs";
import { createProjection } from "./projection.mjs";
import { shopsOfNow } from "./shops-of-now.mjs";
import { readStructureFile } from "./structure-file.mjs";
import { removedBars, removeBridgeBars, replaceBuilding, replacePlainWalls } from "./replace-building.mjs";
import { T_LEVELS, contentUri, createPlanLattice, tileOfUri, tileSizeM, tileId } from "./quad-grid.mjs";
import { FLAGS, drawnAs, headingUnits, objectLooks } from "./street-objects.mjs";
import { facadeInventory } from "./facade-inventory.mjs";
import { FACADE, LANDMARK, STRUCTURE, isLandmark, landmarkObject, placeStructures, readStructures, retainForLand } from "./structure-models.mjs";
import { readSwatchLibrary, tileMaterials } from "./swatch-library.mjs";
import { MATERIALS } from "./tile-meshes.mjs";
import { FORMAT_VERSION, sideFractions, tileLinesMm } from "./tiles3d-write.mjs";
import { round3 } from "./util.mjs";
import { readTrees, scanTree } from "./world-tree.mjs";

const TREE = KIND_INDEX.get("tree");
const TAKEN = ["trees", "models/structures", "streets", ...PALETTE.finishes.filter(s => s.id.startsWith("roof_flat")).map(s => "textures/swatches/" + s.id)]; // the folders of the pin that are taken over whole
const NEAR_M = 50; // what of the map is read around a building
const stacked = (t) => t.flags.includes("stacked");
const modelOf = (buildingFile) => JSON.parse(buildingFile).model;

/** What finds a tree's entry: (tile, the object in it) -> the same object as
 * its listed tree is drawn now. entries: the place's tree list; looks:
 * street-objects.mjs objectLooks; worn: the world's own library's variant of an
 * object. Refused: a tree no entry, or more than one, stands for, and a planted
 * one whose kind a build would choose its model from by other crowns. */
export function treeFinder(entries, projection, looks, worn) {
  const crowns = (models) => models.map((m) => m.crown_radius_m).join();
  const bySpot = new Map();
  for (const t of entries) {
    if (stacked(t)) continue; // never drawn
    const p = treePoint(t, projection.toPlan(t.at));
    const spot = p.at.map((v) => Math.round(round3(v) * 1000)).join();
    if (!bySpot.has(spot)) bySpot.set(spot, []);
    bySpot.get(spot).push(p);
  }
  return ({ L, x, y }, object) => {
    const [west, south, east, north] = tileLinesMm(L, x, y, projection), [u, , v] = object.at;
    const spot = [west + u * (east - west), north - v * (north - south)].map(Math.round).join();
    // A planted tree with an explicit heading is anchored to a building.
    // Keep the chosen seed and scale. Re-seating a bed needs a build.
    if (object.flags === (FLAGS.position_guess | FLAGS.form_guess | FLAGS.size_guess)) {
      const { name, models } = worn(object);
      const variant = objectKind({ natural: "tree" }).variants.findIndex((v) => v.name === name);
      const old = models[object.model], next = looks.treeModels.get(name)?.[object.model];
      if (!old || !next || old.seed !== next.seed || old.crown_radius_m !== next.crown_radius_m ||
          old.height_m !== next.height_m || variant < 0)
        throw Error(`tile ${tileId(L, x, y)}: garden tree model ${name}/${object.model} changed: that needs a build`);
      return { ...object, variant };
    }
    const planted = () => {
      const p = squareTree([west + u * (east - west), north - v * (north - south)].map((mm) => mm / 1000)), { name: variant, models } = worn(object);
      if (p.at.map((n) => Math.round(n * 1000)).join() !== spot) throw new Error(`tile ${tileId(L, x, y)}: the rule plants no tree at ${spot} (plan mm), where the world has one: that needs a build`);
      if (crowns(looks.treeModels.get(variant) ?? []) !== crowns(models)) throw new Error(`tile ${tileId(L, x, y)}: ${p.id} is a ${variant}, whose models are others in number or in the reach of their crowns than when the world was built: that needs a build`);
      return [{ ...p, tags: { natural: "tree" }, planted: { variant, model: object.model } }];
    };
    const found = (object.flags & FLAGS.position_guess ? planted() : bySpot.get(spot) ?? []).map((p) => drawnAs(objectKind(p.tags), p, looks)).filter((o) => headingUnits(o.heading_deg) === object.heading);
    if (found.length !== 1) throw new Error(`tile ${tileId(L, x, y)}: ${found.length || "no"} trees of the place's list stand at ${spot} (plan mm) turned as the tree there: the world was built from another list`);
    const [{ variant_index: variant, model_index: model, flags, scale }] = found;
    return { ...object, variant, model, flags, scale };
  };
}

/** A tile's GLB with its trees as `find` (treeFinder) gives them and its
 * storefronts as `refit` does, plus any newly seated structures. */
export function updateTile(bytes, tile, find, refit, additions = [], roofVariants = new Set()) {
  const { json } = parseGlb(bytes);
  const previous = json.asset.extras.objects;
  const fixture = o => o.kind === LANDMARK.index && roofVariants.has(o.variant);
  if (!additions.length && !previous?.some(o => o.kind === TREE || o.kind === FACADE.index || fixture(o))) return bytes;
  const end = 20 + bytes.readUInt32LE(12);
  if (JSON.stringify(json) !== bytes.toString("utf8", 20, end).trimEnd()) throw new Error(`tile ${tileId(tile.L, tile.x, tile.y)}: its JSON is not as the build writes it`);
  json.asset.extras.objects = (previous ?? []).filter(o => !fixture(o)).map((o) => (o.kind === TREE ? find(tile, o) : o.kind === FACADE.index ? { ...o, facade: refit(o.facade) } : o));
  for (const object of additions) {
    const existing = json.asset.extras.objects.find(o => o.kind === object.kind && o.at[0] === object.at[0] && o.at[2] === object.at[2]);
    if (!existing) json.asset.extras.objects.push(object);
    else if (!isDeepStrictEqual(existing, object)) throw Error("another structure at " + object.at + ": that needs a build");
  }
  if (!json.asset.extras.objects.length) delete json.asset.extras.objects;
  let text = JSON.stringify(json);
  text += " ".repeat(-Buffer.byteLength(text) & 3);
  const out = Buffer.concat([bytes.subarray(0, 20), Buffer.from(text), bytes.subarray(end)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(Buffer.byteLength(text), 12);
  return out;
}

/** The library (object-models.mjs) of an updated world: its trees and landmarks
 * as they are now (`after`), and every kind whose shapes the library itself
 * holds, such as benches and hydrants, as the world has it (`before`), for the
 * tiles place those as it was then. kept: the names of the kinds that differ now.
 * New structures may follow those of the world. Refused: a kind numbered
 * otherwise, for a tile names a kind by its number, and structures of the world
 * that changed or moved, for their files are taken over whole. */
export function updatedLibrary(before, after) {
  const own = (k) => k.variants.some((v) => v.solid);
  const named = ({ kinds }, name) => kinds.find((k) => k.kind === name);
  const moved = before.kinds.filter((k) => (named(after, k.kind) ?? k).index !== k.index);
  if (moved.length) throw new Error(`${moved.map((k) => k.kind).join(", ")}: numbered otherwise than when the world was built: that needs a build`);
  // A repaint or a mesh revision changes the file contents. Keep the
  // layout contract, variant numbers, filenames and ranges of every kit.
  const facade = (library) => {
    const kit = named(library, FACADE.kind);
    return kit && { ...kit, variants: kit.variants.map(v => ({ ...v,
      lods: v.lods.map(({ sha256, bytes, triangles, ...level }) => level),
    })) };
  };
  if (!isDeepStrictEqual(facade(before), facade(after))) throw Error("the facade layout or its distance levels changed: that needs a build");
  const structures = named(before, STRUCTURE.kind)?.variants.length;
  // The kind's reach is the maximum of its models. An appended model
  // can extend it without changing the range of any previous model.
  const prefix = (k) => {
    const variants = k.variants.slice(0, structures);
    if (k.draw_m === undefined) return { ...k, variants };
    if (k.draw_m !== Math.max(...k.variants.map(v => v.lods.at(-1).until_m))) throw Error("invalid structure draw distance");
    return { ...k, variants, draw_m: Math.max(...variants.map(v => v.lods.at(-1).until_m)) };
  };
  const but = (library) => ({ ...library, kinds: library.kinds.filter((k) => !own(k) && k.kind !== LANDMARK.kind && k.kind !== FACADE.kind)
    .map((k) => (k.index === TREE ? { ...k, variants: null } : k.kind === STRUCTURE.kind ? prefix(k) : k)) });
  if (!isDeepStrictEqual(but(before), but(after))) throw new Error("this checkout's library differs from the world's in more than its trees, landmarks, street objects and new structures: that needs a build");
  const kinds = [...before.kinds.filter(own), ...after.kinds.filter((k) => !own(k))].sort((a, b) => a.index - b.index);
  const differ = [...new Set([...before.kinds, ...after.kinds].filter(own).map((k) => k.kind))].filter((name) => !isDeepStrictEqual(named(before, name), named(after, name)));
  return { library: { ...after, kinds }, kept: differ };
}

/** Refuses a library whose landmarks are numbered otherwise: a tile names a landmark by its number. */
export function refuseMovedLandmarks(before, after) {
  const names = ({ kinds }) => (kinds.find((k) => k.index === LANDMARK.index)?.variants ?? []).map((v) => v.name ?? v);
  const now = names(after), moved = names(before).filter((name, i) => now[i] !== name);
  if (moved.length) throw new Error(`the landmark${moved.length > 1 ? "s" : ""} ${moved.join(", ")} of the world went or moved in the asset library: that needs a build`);
}

// Sample the actual triangles in the finished tile, after simplification.
function tileGround(bytes, tile, projection) {
  const { L, x, y } = tile, read = readTile(bytes, tile);
  const { W, H } = tileSizeM(L, y);
  const lines = tileLinesMm(L, x, y, projection);
  const { uOf, vOf } = sideFractions(lines.map(Math.round), lines);
  const vertices = [], triangles = [];
  for (const { kind, primitives } of read.meshes()) {
    if (kind !== "ground" && kind !== "water") continue;
    for (const { p, indices, feature_ids } of primitives) {
      const base = vertices.length;
      for (let i = 0; i < p.length; i += 3)
        vertices.push({ point: [1000 * p[i], -1000 * p[i + 2]], height: p[i + 1] });
      for (let i = 0; i < indices.length; i += 3) {
        const key = kind === "water" ? "sea" : read.features[feature_ids[indices[i]]].key;
        const corners = [0, 1, 2].map(k => base + indices[i + k]);
        const [a, b, c] = corners.map(k => vertices[k].point);
        if (orient(a, b, c) > 0) triangles.push({ key, corners });
      }
    }
  }
  const mesh = { vertices, triangles };
  return ([east, north]) => {
    const u = uOf(east), v = vOf(-north), point = [u * W, -v * H];
    return { mesh, point, u, v, sample: groundUnder(mesh, point) };
  };
}

// A passage can cross tile boundaries. Read only the finest tiles it touches.
function passageGround(from, lattice, projection, tiles) {
  const readers = new Map();
  return (east, north) => {
    const L = T_LEVELS[0], { x, y } = lattice.at(L, [east, north]);
    const name = contentUri(L, x, y);
    if (!tiles[name]) return null;
    if (!readers.has(name)) readers.set(name, tileGround(readFileSync(join(from, "tiles", name)), { L, x, y }, projection));
    const { sample } = readers.get(name)([east, north]);
    return Number.isFinite(sample?.height) && !sample.key.startsWith("sea") ? sample.height : null;
  };
}

function standSculptures(bytes, tile, members, projection) {
  const ground = tileGround(bytes, tile, projection);
  return members.map(o => {
    const { mesh, point, u, v, sample } = ground(o.at);
    const height = sample?.height;
    if (keysInDisc(mesh, point, STRUCTURE.radius_m).some(key => key.startsWith("sea")))
      throw Error(o.id + ": sculpture on water");
    if (!Number.isFinite(height) || u < 0 || u > 1 || v < 0 || v > 1) throw Error(o.id + ": no ground for sculpture");
    return { kind: o.kind_index, variant: o.variant_index, model: o.model_index, flags: o.flags,
      heading: headingUnits(o.heading_deg), scale: o.scale, at: [u, Math.round(height * 10000) / 10000, v] };
  });
}

// Only additions that leave every other place input intact can be applied
// here. Other edits stay in the updater's list of inputs awaiting a build.
function newSculptures(root, path, built, previous, world, place, projection, structures, left) {
  const pending = new Map();
  if (!left.has(path) && !previous) return pending;
  const art = new Set(structures.filter(v => v.config.family === "sculpture").map(v => v.name));
  if (!art.size) return pending;
  const current = JSON.parse(textAt(root, world, path));
  // Tiles store anchors, not map IDs. Refuse to orphan a previously placed
  // sculpture even when the new recipe reverted to the original block input.
  if (previous) {
    const prior = JSON.parse(textAt(root, previous, path));
    for (const m of prior.structures ?? []) if (art.has(m.variant) &&
        !current.structures?.some(n => isDeepStrictEqual(n, m)))
      throw Error(m.id + ": removing or changing a sculpture needs a build");
  }
  if (!left.has(path)) return pending;
  const first = JSON.parse(textAt(root, built[0], path));
  const known = new Set(first.structures?.map(m => m.id));
  const fresh = (current.structures ?? []).filter(m => !known.has(m.id) && art.has(m.variant));
  if (!fresh.length) return pending;
  const ids = new Set(fresh.map(m => m.id));
  const { structures: members, ...rest } = current;
  const retained = members.filter(m => !ids.has(m.id));
  for (const commit of built) {
    const { structures: old = [], ...original } = JSON.parse(textAt(root, commit, path));
    if (!isDeepStrictEqual(rest, original) || !isDeepStrictEqual(retained, old)) return pending;
  }
  if (ids.size !== fresh.length) throw Error("duplicate sculpture in " + path);
  const mapHash = fileDigest(place.osm);
  for (const commit of built) {
    const expected = current.osm.startsWith("data/")
      ? JSON.parse(textAt(root, commit, join(dirname(path), "downloads.lock.json"))).files[current.osm.slice(5)]
      : digest(execFileSync("git", ["-C", root, "show", commit + ":" + join(dirname(path), current.osm)], { maxBuffer: 256 << 20 }));
    if (expected !== mapHash) throw Error(path + ": sculpture map changed since the build");
  }
  const features = readOsmFeatures(place.osm, projection, place.road_surveys).filter(f => ids.has(f.source_key));
  for (const f of features) if (classify(f)) throw Error(f.source_key + ": replacing existing map geometry needs a build");
  const { placements } = placeStructures(features, fresh, structures);
  const lattice = createPlanLattice(projection), clip = placeClip(place, projection);
  for (const o of placements) {
    if (!pointInMultiPolygon(o.at, clip)) throw Error(o.id + ": outside the place");
    for (const level of STRUCTURE.levels) {
      const L = T_LEVELS[level], { x, y } = lattice.at(L, o.at), name = contentUri(L, x, y);
      if (!pending.has(name)) pending.set(name, []);
      pending.get(name).push(o);
    }
  }
  left.delete(path);
  return pending;
}

/** The place's map as a build reads it. */
function mapOf(place, projection) {
  const reserved = new Set((place.structures ?? []).flatMap(({ id, bench }) => [id, bench]));
  return readOsmFeatures(place.osm, projection, place.road_surveys).filter((f) => !reserved.has(f.source_key) || retainForLand(f.tags));
}
/** What is drawn of these features of it, all of them on land. */
function drawnOf(mapFeatures) {
  const all = bounds([[mapFeatures.flatMap((f) => f.area?.flat(2) ?? f.line ?? [f.point])]]);
  return readAsDrawn(mapFeatures, [[[[all.min_x, all.min_y], [all.max_x, all.min_y], [all.max_x, all.max_y], [all.min_x, all.max_y]]]]);
}

/** The buildings that a landmark's model draws now, of `folders` (a building's
 * folder in the places repository, whose file changed -> the building files its
 * tiles hold it by, no more than one where a landmark stands): [{ key,
 * footprint, others, lamps, near, object, stood, middle, folder }] as
 * replace-building.mjs takes them, or { key, folder, was, waits } for an
 * uncleared passage or changed surfaces. Check passages on the finished
 * ground. Only a build can draw new surfaces across the affected tiles.
 * variants: the library's landmarks. Refused as a build refuses it. */
export function newLandmarks(root, place, projection, folders, variants, groundHeight) {
  const files = [...folders].map(([folder, was]) => ({ folder, was, key: basename(folder), path: join(root, folder, "building.json") }))
    .filter(({ path }) => existsSync(path) && modelOf(readFileSync(path, "utf8")));
  if (!files.length) return [];
  const map = mapOf(place, projection);
  const boxOf = (f) => bounds(f.area ?? [[f.line ?? [f.point]]]);
  const wide = ({ min_x, min_y, max_x, max_y }) => ({ min_x: min_x - NEAR_M, min_y: min_y - NEAR_M, max_x: max_x + NEAR_M, max_y: max_y + NEAR_M });
  const around = files.map(({ key, folder }) => {
    const f = map.find((m) => m.source_key === key && m.area);
    if (!f) throw new Error(`${folder}: the map has no building ${key}`);
    return wide(boxOf(f));
  });
  const mapFeatures = map.filter((f) => around.some((box) => boundsOverlap(box, boxOf(f))));
  const { partsNotDrawn, overlaps, outlines, plan, ruled } = drawnOf(mapFeatures);
  const drawn = plan.passages.filter((p) => p.status === "drawn");
  const openingsPlanned = openingPlan(drawn, outlines);
  const ways = new Map(drawn.map(({ key, width_m }) => [key, { width_m }]));
  for (const { source_key, tags } of mapFeatures) if (ways.has(source_key)) ways.get(source_key).tags = tags;
  const fitted = (paths) => resolveBuildingFiles({
    site: { projection, mapFeatures, piers: { decks: [] }, elsewhere: () => false },
    world: { tree: { buildingFiles: paths, buildingFolders: new Map(files.map((f) => [f.key, f])) } },
    layers: { partsNotDrawn, overlaps, ruledBuildings: ruled, replaced: { buildings: new Map() }, allBuildings: ruled, openingsPlanned },
  }).fileBuildings;
  // A light or a landmark's shape in a tile does not say whose it is: the building's file of then does.
  using work = mkdtempDisposableSync(join(tmpdir(), "worldkit-was-"));
  const solidsOf = (key, text) => {
    const path = join(work.path, `${key}.json`);
    writeFileSync(path, text);
    const { raw, building, fit } = fitted({ [key]: path }).get(key);
    return buildingFileSolids(raw, building, fit, { far: false });
  };
  const thenOf = (key, was) => {
    if (!was.some(modelOf)) return { stood: null, lamps: was.filter((text) => JSON.parse(text).lights).flatMap((text) => solidsOf(key, text).near.lights.map(({ at }) => at)) };
    const { near, model, landscape } = solidsOf(key, was[0]);
    return { landscape, stood: { near, object: landmarkObject(key, model, variants) } };
  };
  const fileBuildings = fitted(Object.fromEntries(files.map(({ key, path }) => [key, path])));
  return files.map(({ key, folder, was }) => {
    const { raw, building, fit, footprint, middle } = fileBuildings.get(key);
    const solids = buildingFileSolids(raw, building, fit, { far: false });
    const { near, model, landscape } = solids;
    if (openingsPlanned.has(key)) {
      try {
        checkAuthoredOpening(key, solids, openingsPlanned.get(key), ways, groundHeight);
      } catch (error) {
        if (!(error instanceof PassageObstruction)) throw error;
        return { key, folder, was, waits: "a road or path runs through it" };
      }
    }
    // The shell lives in one tile per level. Its garden may span many.
    // Compare after fitting so a change of base or frame counts as a move.
    const { landscape: old, ...previous } = thenOf(key, was);
    if (JSON.stringify(old) !== JSON.stringify(landscape)) return { key, folder, was, waits: "its surfaces or what stands on them changed" };
    const others = outlines.filter((o) => o.key !== key && pointInMultiPolygon(centroid(o.footprint), footprint)).map((o) => o.footprint);
    return { key, footprint, others, ...previous, near, middle, folder, object: landmarkObject(key, model, variants) };
  });
}

const gitIn = (repo) => (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 << 20 });
/** A file of a commit, or null where it has none. */
const textAt = (repo, commit, path) => (gitIn(repo)("ls-tree", "--name-only", commit, "--", path) ? gitIn(repo)("show", `${commit}:${path}`) : null);

/** Refuses a tree list that has other trees than the one the world was built
 * from, or has them elsewhere: which of those are drawn, and how high they
 * stand, only a build finds. repo: the places repository; folders: the
 * place's in it; lists: its lists'; before, after: commits. Returns the place's
 * other files that differ. */
export function refuseOtherSpots(repo, folders, lists, before, after) {
  const at = (commit, path) => new Map(JSON.parse(textAt(repo, commit, path) ?? '{"trees":[]}').trees.map((t) => [t.source_key, JSON.stringify([t.at, stacked(t)])]));
  const isList = (path) => path.startsWith(`${lists}/`) && path.endsWith("/trees.json");
  const changed = gitIn(repo)("diff", "--name-only", "--no-renames", "-z", before, after, "--", ...folders).split("\0").filter(Boolean);
  for (const path of changed.filter(isList)) {
    const [was, is] = [at(before, path), at(after, path)];
    const other = [...new Set([...was.keys(), ...is.keys()])].filter((key) => was.get(key) !== is.get(key));
    if (other.length) throw new Error(`${path}: ${other.slice(0, 5).join(", ")}${other.length > 5 ? ` and ${other.length - 5} more` : ""} came, went or moved since the world was built: that needs a build`);
  }
  return changed.filter((path) => !isList(path));
}

/** Reuse only unshaped ground and the existing vertical envelope. As for
 * buildings, the author checks the new collision against its neighbours. */
export function pieceLandmark(path, beforePiece, piece, variants) {
  const landInputs = ({ model, note, solids, ...land }) => land;
  if (!isDeepStrictEqual(landInputs(beforePiece), landInputs(piece)) || piece.ground?.length || piece.max_move_m !== 0)
    throw new Error(`${path}: changed or shaped ground under a piece: that needs a build`);
  const key = piece.id, middle = centroid(pieceGround(piece).footprint);
  const old = pieceMesh(beforePiece);
  const next = pieceMesh(piece);
  const heights = mesh => mesh.positions.map(p => p[1]);
  const was = heights(old), now = heights(next);
  if (Math.min(...was) !== Math.min(...now) || Math.max(...was) !== Math.max(...now))
    throw new Error(`${path}: the vertical extent of the piece changed: that needs a build`);
  const prior = beforePiece.model
    ? { stood: { near: old, object: landmarkObject(key, beforePiece.model, variants) } }
    : { oldPiece: old };
  return { key, middle, folder: dirname(path), near: next, object: landmarkObject(key, piece.model, variants), ...prior };
}

/**
 * The finished world `from` with the trees and landmarks of now, in the new folder `out`:
 * what pipeline/update-world.mjs says. root: the places checkout, at commit
 * `world`; assets: the asset repository; harness: this checkout's commit.
 * Returns { trees, landmarks: the map keys of the buildings replaced, waiting: [[map key, why]] of those left for a build, tiles: how many changed, of: how many there are, kinds:
 * [[old kind, new kind, trees]], most first, left: the files of the place and
 * the assets that differ from the world's and are not in it }.
 */
export function updateWorld({ from, out, root, world, assets: repo, harness, plainWalls = new Map() }) {
  if (existsSync(out)) throw new Error(`${out} exists: name a new folder`);
  const { key: _, release, ...record } = completed(from);
  if (!record.joined) throw new Error(`${from} is not blocks joined as one world (pipeline/join-blocks.mjs)`);
  if (record.trees) throw new Error(`${from}: its record names the commits of its trees in "trees", the form before "updated": update the world it was made from`);
  for (const group of ["tiles", "assets"]) verify(join(from, group), release.files[group]);
  const json = (path) => JSON.parse(readFileSync(path, "utf8"));
  const format = json(join(from, "tiles/tileset.json")).metadata.properties.format_version;
  if (format !== FORMAT_VERSION) throw new Error(`${from}: its tiles are format ${format}, not ${FORMAT_VERSION}: update it with the code of its format`);

  const place = loadPlace(join(root, record.place, "place.json")), projection = createProjection(place.origin);
  const selection = join(place.world, "selections", place.id);
  const inRepo = (path) => relative(resolve(root), path);
  const built = [...new Set(record.joined.map(({ places }) => places))], drawn = record.updated ? [record.updated.world] : built; // the commits its landmarks are from
  const since = (commit) => refuseOtherSpots(root, [record.place, inRepo(place.world)], inRepo(selection), commit, world);
  const drawnAt = (folder) => waited[folder] ?? drawn;
  const filesAt = (commits, folder) => [...new Set(commits.flatMap((commit) => textAt(root, commit, `${folder}/building.json`) ?? []))];
  const isBuildings = (path) => /\/buildings\/[^/]+\/[^/]+$/u.test(path);
  const left = new Set(built.flatMap(since));
  // Blocks older than a tunnel may be joined with those that hold it, built anew (join-blocks.mjs): it stands in the world as `land` has it.
  const landOf = record.land ? [record.land] : built, sinceLand = new Set(landOf.flatMap(since));
  for (const path of left) if (LAND_AT.test(relative(inRepo(place.world), path)) && !sinceLand.has(path)) left.delete(path);
  const waited = record.updated?.waiting ?? {};
  const changedFiles = new Set([...left, ...(record.updated ? since(record.updated.world) : [])]);
  const folders = new Map([...[...changedFiles].filter(isBuildings).map(dirname), ...Object.keys(waited)].map((folder) => [folder, null]));
  // The landmarks that stand in the world: one with the same file now is not left out, and stays as it is.
  // Any other building is as it was built: an update leaves its new file out.
  for (const folder of folders.keys()) {
    const files = filesAt(drawnAt(folder), folder), now = textAt(root, world, `${folder}/building.json`);
    folders.set(folder, files.some(modelOf) ? files : filesAt(built, folder));
    if (!files.some(modelOf)) continue;
    if (files.length > 1) throw new Error(`${folder}: the world's blocks were built with ${files.length} different files of this landmark: that needs a build`);
    if (!now || !modelOf(now)) throw new Error(`${folder}: no landmark's model draws it any more: that needs a build`);
    if (files[0] !== now) continue;
    for (const path of left) if (dirname(path) === folder) left.delete(path);
    folders.delete(folder);
  }
  const lists = readTrees({ trees: scanTree(selection).trees }, place.id);
  if (lists?.failures.length !== 0) throw new Error(lists?.failures.join("\n") ?? `${selection}: no tree list`);

  mkdirSync(out, { recursive: true });
  const pin = json(join(root, "assets.lock.json"));
  const isTaken = (name) => TAKEN.some((folder) => name.startsWith(`${folder}/`));
  for (const [name, sha] of Object.entries(shipped(pin))) if (!isTaken(name) && release.files.assets[name] !== sha) left.add(`assets/${name}`);
  for (const name of ["tiles", "assets", "world.json"]) cpSync(join(from, name), join(out, name), { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (path) => !TAKEN.some((folder) => path === join(from, "assets", folder)) });
  let solids; // the street objects' shapes of now: only to say which differ
  {
    using work = mkdtempDisposableSync(join(out, ".assets-"));
    stageAssets(repo, join(work.path, "pinned"), pin, (name) => isTaken(name) || name.startsWith("models/street-objects/"));
    solids = readSolids(join(work.path, "pinned"));
    for (const folder of TAKEN.filter((name) => existsSync(join(work.path, "pinned", name)))) {
      mkdirSync(dirname(join(out, "assets", folder)), { recursive: true });
      renameSync(join(work.path, "pinned", folder), join(out, "assets", folder));
    }
  }
  const looks = objectLooks(place, projection, join(out, "assets/trees"));
  const kit = facadeInventory((file) => readFileSync(join(from, "assets/models/structures", file)));
  const structures = readStructures(join(out, "assets"), kit);
  const before = json(join(from, "tiles", OBJECT_LIBRARY_FILE));
  const roofVariants = detachRoofs(before);
  const { library: after, kept } = updatedLibrary(before, JSON.parse(JSON.stringify(objectLibrary(looks.treeModels, structures, solids))));
  for (const kind of kept) left.add(`tiles/${OBJECT_LIBRARY_FILE}: ${kind}`);
  refuseMovedLandmarks(before, after);

  const additions = newSculptures(root, join(record.place, "place.json"), built, record.updated?.world, world, place, projection, structures, left);
  for (const name of additions.keys()) if (!release.files.tiles[name]) throw Error("missing sculpture tile " + name);
  const tiles = { ...release.files.tiles }, counts = new Map();
  const write = (name, bytes) => {
    writeFileSync(join(out, "tiles", name), bytes);
    tiles[name] = digest(bytes);
  };
  const roofTiles = [];
  const variantIn = ({ kinds }, { kind, variant }) => kinds.find((k) => k.index === kind).variants[variant];
  const nameIn = (library, tree) => variantIn(library, tree).name;
  const find = treeFinder(lists.entries.values(), projection, looks, (tree) => variantIn(before, tree));
  const changed = new Set(), facades = new Map(); // facade key -> { at: its tile at level 18, now: its storefront of now }
  let shops; // reads the map: only a world with storefronts needs it
  const refit = (facade, at) => {
    const map = shops ? null : mapOf(place, projection);
    shops ??= shopsOfNow(map, drawnOf(map));
    const { facade: now, gone } = shops(facade);
    for (const name of gone) left.add(`${facade.key}: the business ${name || "without a name"} is not one there by the map and rules of now`);
    kit.check(now);
    facades.set(facade.key, { at, now });
  };
  // Every placement occurs at level 18, where its walls are too: that comes first.
  const named = Object.keys(tiles).filter((name) => name.endsWith(".glb")).map((name) => [name, tileOfUri(name)]).filter(([, at]) => at);
  for (const [name, at] of named.sort(([, a], [, b]) => b.L - a.L)) {
    const bytes = readFileSync(join(from, "tiles", name));
    const updated = updateTile(bytes, at, (tile, tree) => {
      const now = find(tile, tree);
      if (at.L === 18) {
        const step = JSON.stringify([nameIn(before, tree), nameIn(after, now)]);
        counts.set(step, (counts.get(step) ?? 0) + 1);
      }
      return now;
    }, (facade) => {
      if (at.L === 18) refit(facade, at);
      return facades.get(facade.key).now;
    }, additions.has(name) ? standSculptures(bytes, at, additions.get(name), projection) : [], roofVariants);
    roofTiles.push({...at, name, glb: updated});

    if (updated.equals(bytes)) continue;
    write(name, updated);
    changed.add(name);
  }
  const lattice = createPlanLattice(projection);
  const groundHeight = passageGround(from, lattice, projection, tiles);
  const { landmarks = [], waiting = [] } = Object.groupBy(newLandmarks(root, place, projection, folders, structures.filter(isLandmark), groundHeight), ({ waits }) => (waits ? "waiting" : "landmarks"));
  const materials = tileMaterials(MATERIALS, PALETTE, readSwatchLibrary(PALETTE, join(out, "assets/textures/swatches")));
  // An ordinary piece belongs to the land commit. A landmark already
  // installed by an update belongs to the last drawn commit instead.
  const variants = structures.filter(isLandmark);
  for (const path of changedFiles) {
    if (!/\/pieces\/[^/]+\/piece\.json$/u.test(path)) continue;
    const now = textAt(root, world, path);
    const previous = commits => [...new Set(commits.map(commit => textAt(root, commit, path)))];
    const shown = previous(drawn);
    const was = shown.some(file => file && modelOf(file)) ? shown : previous(landOf);
    if (!(now && modelOf(now)) && !was.some(file => file && modelOf(file))) continue;
    if (!now || !modelOf(now) || was.length !== 1 || !was[0])
      throw new Error(`${path}: missing or inconsistent landmark piece: that needs a build`);
    const folder = dirname(path);
    if (now === was[0]) {
      for (const file of left) if (dirname(file) === folder) left.delete(file);
      continue;
    }
    if (basename(folder) !== JSON.parse(now).id) throw new Error(`${path}: piece id must match its folder`);
    const beforePiece = parsePiece(JSON.parse(was[0]), projection, path);
    const piece = parsePiece(JSON.parse(now), projection, path);
    landmarks.push(pieceLandmark(path, beforePiece, piece, variants));
  }
  // Models are taken over whole: one that changed under its old name would be drawn where the building of then stands.
  const modelIn = ({ kinds }, name) => kinds.find((k) => k.index === LANDMARK.index)?.variants.find((v) => v.name === name);
  for (const { folder, was, waits } of waiting) for (const name of was.map(modelOf).filter(Boolean))
    if (!isDeepStrictEqual(modelIn(before, name), modelIn(after, name))) throw new Error(`${folder}: a build has to place it (${waits}), and the model ${name} it stands with changed: give the new model a new name`);
  for (const { folder } of [...landmarks, ...waiting]) for (const path of left) if (dirname(path) === folder) left.delete(path);
  for (const { middle, folder, ...building } of landmarks) {
    const [stands, facade] = [{ L: 18, ...lattice.at(18, middle) }, facades.get(building.key)?.at];
    // The map may have been corrected since. What stands in the tile it names now is another building.
    if (facade && !isDeepStrictEqual(facade, stands)) throw new Error(`${building.key} is drawn in tile ${tileId(18, facade.x, facade.y)}, and the map of now puts it in ${tileId(18, stands.x, stands.y)}: that needs a build`);
    // A kit with named walls above it shares only the finest tile with
    // those walls. The other four tiles draw the original building boxes.
    const upper = facade && readTile(readFileSync(join(from, "tiles", contentUri(18, stands.x, stands.y))), stands)
      .features.some((f) => f.key === building.key);
    const extent = !facade ? null : upper ? "ground" : "whole";
    for (const L of T_LEVELS) {
      const tile = { L, ...lattice.at(L, middle) }, name = contentUri(L, tile.x, tile.y);
      if (!tiles[name]) throw new Error(`${building.key} stands in tile ${name}, which the world does not have`);
      write(name, replaceBuilding(readFileSync(join(out, "tiles", name)), tile, { ...building, facade: extent }, { projection, materials }));
      changed.add(name);
    }
  }
  // The last update's commit may contain unbuilt edits. Only a removal
  // applied by this updater changes which structure stands in the tiles.
  const memberSources = { ...record.updated?.member_sources };
  for (const path of new Set([...changedFiles, ...Object.keys(memberSources)])) {
    if (!/\/structures\/[^/]+\/structure\.json$/u.test(path)) continue;
    const commits = memberSources[path] ? [memberSources[path]] : built;
    const old = [...new Set(commits.map(commit => textAt(root, commit, path)))];
    const current = textAt(root, world, path);
    if (memberSources[path] && old[0] !== current) left.add(path);
    if (old.length !== 1 || !old[0] || !current) continue;
    const folder = dirname(path);
    if (old[0] !== current) {
      const parse = (file, commit) => {
        const body = readStructureFile(JSON.parse(file), path, basename(folder));
        if (body.made_by) {
          const script = join(folder, body.made_by.script);
          const source = textAt(root, commit, script);
          if (!source || digest(source) !== body.made_by.sha256) throw Error(`${script}: wrong generator digest`);
          delete body.made_by.sha256;
        }
        return body;
      };
      const before = parse(old[0], commits[0]), now = parse(current, world);
      const removed = removedBars(before, now);
      if (!removed?.length) continue;
      const bars = removed.map(item => ({
        ...item, road: before.roadways.find(r => r.id === item.part.along),
      }));
      const keys = new Set(bars.map(b => b.part.way));
      const lines = new Map(mapOf(place, projection).filter(f => keys.has(f.source_key)).map(f => [f.source_key, f.line]));
      const uri = t => contentUri(t.L,t.x,t.y);
      removeBridgeBars(bars, {
        projection, water: placeWater(place), lines,
        read: t => readFileSync(join(out, "tiles", uri(t))),
        write: (t, bytes) => { write(uri(t), bytes); changed.add(uri(t)); },
      });
      memberSources[path] = world;
    }
    left.delete(path);
    const script = JSON.parse(current).made_by?.script;
    if (script && memberSources[path] && textAt(root,world,join(folder,script)) === textAt(root,memberSources[path],join(folder,script))) left.delete(join(folder,script));
  }
  // Replace the old walls after tenant refresh but before seating fixtures.
  // Each saved plan belongs to one finest tile. Refuse stale assignments.
  const pending = new Set(plainWalls.keys());
  for (const tile of roofTiles) {
    const plans = plainWalls.get(tile.name);
    if (!plans) continue;
    for (const { object } of plans.values()) kit.check(object.facade);
    write(tile.name, replacePlainWalls(readFileSync(join(out, "tiles", tile.name)), tile, plans));
    pending.delete(tile.name);
    changed.add(tile.name);
  }
  if (pending.size) throw Error("missing facade tiles: " + [...pending].join(", "));
  // Replacement landmarks can remove the surface under a fixture. Resolve
  // placement against the finished geometry and the new landmark numbering.
  for (const tile of roofTiles) if (changed.has(tile.name)) tile.glb = readFileSync(join(out,"tiles",tile.name));
  finishRoofs({tiles:roofTiles,projection,library:after,assets:join(out,"assets"),features:()=>mapOf(place,projection),out});
  write(OBJECT_LIBRARY_FILE, `${JSON.stringify(after)}\n`);
  for (const {name, glb} of roofTiles) {
    const hash = digest(glb);
    if (hash !== tiles[name]) write(name, glb);
    if (hash === release.files.tiles[name]) changed.delete(name);
    else changed.add(name);
  }
  const assets = { ...Object.fromEntries(Object.entries(release.files.assets).filter(([name]) => !isTaken(name))), ...Object.fromEntries(TAKEN.filter((folder) => existsSync(join(out, "assets", folder))).flatMap((folder) => Object.entries(inventory(join(out, "assets", folder))).map(([name, sha]) => [`${folder}/${name}`, sha]))) };
  const updated = { ...record, updated: { harness, world, assets: pin.commit, ...(Object.keys(memberSources).length && { member_sources: memberSources }), ...(waiting.length && { waiting: Object.fromEntries(waiting.map(({ folder }) => [folder, drawnAt(folder)])) }) }, release: { ...release, files: { assets, tiles } } };
  writeFileSync(join(out, "complete.json"), JSON.stringify({ key: joinedKey(updated), ...updated }, null, 1));
  const kinds = [...counts].map(([step, n]) => [...JSON.parse(step), n]).sort((a, b) => b[2] - a[2]);
  return { trees: kinds.reduce((sum, [, , n]) => sum + n, 0), landmarks: landmarks.map(({ key }) => key), waiting: waiting.map(({ key, waits }) => [key, waits]), tiles: changed.size, of: Object.keys(tiles).filter((name) => name.endsWith(".glb")).length, kinds, left: [...left] };
}
