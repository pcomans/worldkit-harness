// New tree kinds in a finished world (pipeline/update-trees.mjs). Where a tree
// stands and how it is turned come from the place's list and its id, not from
// its kind: so a tree in a tile is found again in the list by its spot and
// heading, and its kind, model and size are chosen again as the build chooses
// them (street-objects.mjs drawnAs). Nothing else in a tile is touched.

import { readStructures } from "./structure-models.mjs";
import { execFileSync } from "node:child_process";
import { constants, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { shipped, stageAssets } from "../../tools/world-assets.mjs";
import { completed } from "../../tools/world-release.mjs";
import { treePoint } from "./derive-trees.mjs";
import { digest, inventory, verify } from "./file-inventory.mjs";
import { parseGlb } from "./glb-read.mjs";
import { joinedKey } from "./join-blocks.mjs";
import { KIND_INDEX, objectKind } from "./object-kinds.mjs";
import { OBJECT_LIBRARY_FILE, objectLibrary } from "./object-models.mjs";
import { loadPlace } from "./place.mjs";
import { createProjection } from "./projection.mjs";
import { gridX, tileId } from "./quad-grid.mjs";
import { drawnAs, headingUnits, objectLooks } from "./street-objects.mjs";
import { FORMAT_VERSION, tileLinesMm } from "./tiles3d-write.mjs";
import { round3 } from "./util.mjs";
import { readTrees, scanTree } from "./world-tree.mjs";

const TREE = KIND_INDEX.get("tree");
const stacked = (t) => t.flags.includes("stacked");

/** What finds a tree's entry: (tile, the object in it) -> the same object as
 * its listed tree is drawn now. entries: the place's tree list; looks:
 * street-objects.mjs objectLooks. Refused: a tree no entry, or more than one,
 * stands for. */
export function treeFinder(entries, projection, looks) {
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
    const found = (bySpot.get(spot) ?? []).map((p) => drawnAs(objectKind(p.tags), p, looks)).filter((o) => headingUnits(o.heading_deg) === object.heading);
    if (found.length !== 1) throw new Error(`tile ${tileId(L, x, y)}: ${found.length || "no"} trees of the place's list stand at ${spot} (plan mm) turned as the tree there: the world was built from another list`);
    const [{ variant_index: variant, model_index: model, flags, scale }] = found;
    return { ...object, variant, model, flags, scale };
  };
}

/** A tile's GLB with its trees as `find` (treeFinder) gives them: the same bytes but for those entries. */
export function updateTile(bytes, tile, find) {
  const { json } = parseGlb(bytes);
  if (!json.asset.extras.objects?.some((o) => o.kind === TREE)) return bytes;
  const end = 20 + bytes.readUInt32LE(12);
  if (JSON.stringify(json) !== bytes.toString("utf8", 20, end).trimEnd()) throw new Error(`tile ${tileId(tile.L, tile.x, tile.y)}: its JSON is not as the build writes it`);
  json.asset.extras.objects = json.asset.extras.objects.map((o) => (o.kind === TREE ? find(tile, o) : o));
  let text = JSON.stringify(json);
  text += " ".repeat(-Buffer.byteLength(text) & 3);
  const out = Buffer.concat([bytes.subarray(0, 20), Buffer.from(text), bytes.subarray(end)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(Buffer.byteLength(text), 12);
  return out;
}

/** Refuses a library (object-models.mjs) that differs from the world's in more
 * than the trees' variants: the build reads the rest to place what it draws. */
export function refuseOtherKinds(before, after) {
  const but = (library) => ({ ...library, kinds: library.kinds.map((k) => (k.index === TREE ? { ...k, variants: null } : k)) });
  if (!isDeepStrictEqual(but(before), but(after))) throw new Error("this checkout's street objects differ from the world's in more than its tree kinds: that needs a build");
}

/** Refuses a tree list that has other trees than the one the world was built
 * from, or has them elsewhere: which of those are drawn, and how high they
 * stand, only a build finds. repo: the places repository; folders: the
 * place's in it; lists: its lists'; before, after: commits. Returns the place's
 * other files that differ. */
export function refuseOtherSpots(repo, folders, lists, before, after) {
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 << 20 });
  const at = (commit, path) => {
    if (!git("ls-tree", "--name-only", commit, "--", path)) return new Map();
    return new Map(JSON.parse(git("show", `${commit}:${path}`)).trees.map((t) => [t.source_key, JSON.stringify([t.at, stacked(t)])]));
  };
  const isList = (path) => path.startsWith(`${lists}/`) && path.endsWith("/trees.json");
  const changed = git("diff", "--name-only", "--no-renames", "-z", before, after, "--", ...folders).split("\0").filter(Boolean);
  for (const path of changed.filter(isList)) {
    const [was, is] = [at(before, path), at(after, path)];
    const other = [...new Set([...was.keys(), ...is.keys()])].filter((key) => was.get(key) !== is.get(key));
    if (other.length) throw new Error(`${path}: ${other.slice(0, 5).join(", ")}${other.length > 5 ? ` and ${other.length - 5} more` : ""} came, went or moved since the world was built: that needs a build`);
  }
  return changed.filter((path) => !isList(path));
}

/**
 * The finished world `from` with the trees of now, in the new folder `out`:
 * what pipeline/update-trees.mjs says. root: the places checkout, at commit
 * `world`; assets: the asset repository; harness: this checkout's commit.
 * Returns { trees, tiles: how many changed, of: how many there are, kinds:
 * [[old kind, new kind, trees]], most first, left: the files of the place and
 * the assets that differ from the world's and are not in it }.
 */
export function updateWorld({ from, out, root, world, assets: repo, harness }) {
  if (existsSync(out)) throw new Error(`${out} exists: name a new folder`);
  const { key: _, release, ...record } = completed(from);
  if (!record.joined) throw new Error(`${from} is not blocks joined as one world (pipeline/join-blocks.mjs)`);
  for (const group of ["tiles", "assets"]) verify(join(from, group), release.files[group]);
  const json = (path) => JSON.parse(readFileSync(path, "utf8"));
  const format = json(join(from, "tiles/tileset.json")).metadata.properties.format_version;
  if (format !== FORMAT_VERSION) throw new Error(`${from}: its tiles are format ${format}, not ${FORMAT_VERSION}: update it with the code of its format`);

  const place = loadPlace(join(root, record.place, "place.json")), projection = createProjection(place.origin);
  const selection = join(place.world, "selections", place.id);
  const inRepo = (path) => relative(resolve(root), path);
  const left = new Set([...new Set(record.joined.map(({ places }) => places))].flatMap((before) => refuseOtherSpots(root, [record.place, inRepo(place.world)], inRepo(selection), before, world)));
  const lists = readTrees({ trees: scanTree(selection).trees }, place.id);
  if (lists?.failures.length !== 0) throw new Error(lists?.failures.join("\n") ?? `${selection}: no tree list`);

  mkdirSync(out, { recursive: true });
  const pin = json(join(root, "assets.lock.json"));
  const isTree = (name) => name.startsWith("trees/");
  for (const [name, sha] of Object.entries(shipped(pin))) if (!isTree(name) && release.files.assets[name] !== sha) left.add(`assets/${name}`);
  for (const name of ["tiles", "assets", "world.json"]) cpSync(join(from, name), join(out, name), { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (path) => path !== join(from, "assets/trees") });
  {
    using work = mkdtempDisposableSync(join(out, ".assets-"));
    stageAssets(repo, join(work.path, "pinned"), pin, isTree);
    renameSync(join(work.path, "pinned/trees"), join(out, "assets/trees"));
  }
  const looks = objectLooks(place, projection, join(out, "assets/trees"));
  const library = `${JSON.stringify(objectLibrary(looks.treeModels, readStructures(join(out,"assets"))))}\n`;
  const before = json(join(from, "tiles", OBJECT_LIBRARY_FILE)), after = JSON.parse(library);
  refuseOtherKinds(before, after);

  const tiles = { ...release.files.tiles }, counts = new Map();
  const write = (name, bytes) => {
    writeFileSync(join(out, "tiles", name), bytes);
    tiles[name] = digest(bytes);
  };
  write(OBJECT_LIBRARY_FILE, library);
  const find = treeFinder(lists.entries.values(), projection, looks);
  const nameIn = ({ kinds }, { kind, variant }) => kinds.find((k) => k.index === kind).variants[variant].name;
  let changed = 0;
  for (const name of Object.keys(tiles)) {
    const [, side, L, x, y] = /^([we])\/t\/(17|18)\/(\d+)\/(\d+)\.glb$/u.exec(name) ?? [];
    if (!side) continue;
    const bytes = readFileSync(join(from, "tiles", name));
    const updated = updateTile(bytes, { L: +L, x: gridX(side, +L, +x), y: +y }, (tile, tree) => {
      const now = find(tile, tree);
      if (L === "18") {
        const step = JSON.stringify([nameIn(before, tree), nameIn(after, now)]);
        counts.set(step, (counts.get(step) ?? 0) + 1);
      }
      return now;
    });
    if (updated.equals(bytes)) continue;
    write(name, updated);
    changed += 1;
  }
  const assets = { ...Object.fromEntries(Object.entries(release.files.assets).filter(([name]) => !isTree(name))), ...Object.fromEntries(Object.entries(inventory(join(out, "assets/trees"))).map(([name, sha]) => [`trees/${name}`, sha])) };
  const updated = { ...record, trees: { harness, world, assets: pin.commit }, release: { ...release, files: { assets, tiles } } };
  writeFileSync(join(out, "complete.json"), JSON.stringify({ key: joinedKey(updated), ...updated }, null, 1));
  const kinds = [...counts].map(([step, n]) => [...JSON.parse(step), n]).sort((a, b) => b[2] - a[2]);
  return { trees: kinds.reduce((sum, [, , n]) => sum + n, 0), tiles: changed, of: Object.keys(tiles).filter((name) => name.endsWith(".glb")).length, kinds, left: [...left] };
}
