import { join } from "node:path";
import { distanceToLine, pointInMultiPolygon, ribbonParts } from "../lib/geometry.mjs";
import { OBJECT_KINDS } from "../lib/object-kinds.mjs";
import { parentTile, parseTileId, tileId } from "../lib/quad-grid.mjs";
import { compareIds, headingUnits, judgeObjects } from "../lib/street-objects.mjs";
import { treePoints } from "../lib/derive-trees.mjs";
import { readTreeModels } from "../lib/tree-models.mjs";
import { round3 } from "../lib/util.mjs";
import { readTrees } from "../lib/world-tree.mjs";

/** Judges each street object against what the build draws, and stands it on
 * the finished land. Returns `objectsIn`: tile id -> its objects as the tile
 * holds them (tile-meshes.mjs), and the build's data. */
export async function placeObjects({
  workers, land,
  site: { assets, place, water, projection, clip, piers },
  world: { tree, pieces },
  layers: { features, areas, buildings },
  plans: { tubeOpenings },
  decks: { ownerAt, drawnDecks, drawnRoads },
}) {
  // Every mapped point of a known kind in a full quarter (docs/CHUNK_FORMAT.md,
  // Street objects), judged in that order, nothing moved; a kind without a
  // model listed.
  const objectWorld = {
    quarterAt: ([x, y]) => ownerAt(x, y) ?? null,
    // Every drawn building once, from the map's list: a building drawn from
    // a look or a building file is in it too (its outline as drawn).
    buildings: buildings.filter((b) => b.drawn.length).map((b) => ({ key: b.feature.source_key, shape: b.drawn })),
    pieces: pieces.map(({ piece, ground }) => ({ key: ground.id, shape: ground.footprint, solids: (piece.solids ?? []).length })),
    openings: tubeOpenings.map((o) => ({ key: o.id, shape: [o.polygon] })),
    water: areas.filter((a) => a.material === "area_water").map((a) => ({ key: a.feature.source_key, shape: a.shape })),
    seaAt: (p, r) => {
      if (water == null) return null;
      if (!pointInMultiPolygon(p, clip)) return "the sea: outside the place's land";
      const shore = clip.flatMap((polygon) => polygon).find((ring) => distanceToLine(p, [...ring, ring[0]]) < r);
      return shore ? `within ${r} m of the sea at the land's edge` : null;
    },
    decks: [...piers.decks.map(({ key, area: shape }) => ({ key, shape })), ...drawnDecks.flatMap((plan) => ribbonParts(plan.line, plan.width_m, plan.key).map((shape) => ({ key: plan.key, shape }))),
      ...features.filter((f) => f.tags.man_made === "bridge" && f.area).map((f) => ({ key: f.source_key, shape: f.area }))],
    carriageways: drawnRoads.filter((r) => r.road_class === "vehicle").flatMap((r) => r.parts.map((shape) => ({ key: r.feature.source_key, shape }))),
    ways: drawnRoads.map((r) => ({ key: r.feature.source_key, line: r.feature.line, vehicle: r.road_class === "vehicle" })),
    shores: water == null ? [] : clip.flatMap((polygon) => polygon.map((ring) => ({ key: "the sea", line: [...ring, ring[0]] }))),
    // The game's tree models (docs/TREE_MODELS.md), each tree drawn as one of its variant's.
    treeModels: readTreeModels(OBJECT_KINDS.find((k) => k.kind === "tree").variants.map((v) => v.name),
      assets ? { dir: join(assets, "trees"), checkHashes: true } : undefined).byVariant,
    palette: (place.object_palette ?? []).map((a) => ({ name: a.name, shape: [[a.outline.map((p) => projection.toPlan(p))]], choices: Object.fromEntries(Object.entries(a).filter(([k]) => k !== "name" && k !== "outline")) })),
  };
  // The map's trees are placed from the place's tree list (treePoints), not
  // from its points: the list says which are drawn and of what species. Files
  // the build refuses (failures) fail it.
  const treesRead = tree ? readTrees(tree, place.id) : null;
  const trees = treePoints(features.filter((f) => f.point && f.tags.natural === "tree"), treesRead, projection, (p) => objectWorld.quarterAt(p) != null && pointInMultiPolygon(p, clip));
  const judged = judgeObjects([...features.filter((f) => f.point && f.tags.natural !== "tree").map((f) => ({ id: f.source_key, at: f.point, tags: f.tags })), ...trees.points], objectWorld);
  for (const t of trees.listed) {
    if (!objectWorld.quarterAt(t.plan)) continue;
    judged.listed.push({ id: t.id, kind: "tree", reason: t.reason, why: t.why, at: t.plan.map(round3) });
    const count = (judged.counts.tree ??= { drawn: 0, listed: {} });
    count.listed[t.reason] = (count.listed[t.reason] ?? 0) + 1;
  }
  // Each stands on the ground its tile draws: at level 0 its quarter's, at
  // level 1 that of the tile over it. A worker answers for both at once.
  const nameOf = ({ L, x, y }) => tileId(L, x, y);
  const over = new Map(); // level 1 tile id -> { tile, objects }
  for (const o of judged.drawn) {
    const { L, x, y } = parseTileId(o.quarter), tile = parentTile(L, x, y), id = nameOf(tile);
    if (!over.has(id)) over.set(id, { tile, objects: [] });
    over.get(id).objects.push(o);
  }
  const kinds = new Map(OBJECT_KINDS.filter((k) => k.model).map((k) => [k.kind, k]));
  const jobs = [...over.values()], objectsIn = new Map(), drawn = [];
  await workers.inOrder(jobs.length, (k) => ({
    name: `street objects of ${nameOf(jobs[k].tile)}`, task: "standObjects",
    data: { dir: land.tiles, tile: jobs[k].tile, objects: jobs[k].objects.map(({ id, kind, at, quarter }) => ({ id, kind, at, quarter, levels: kinds.get(kind).levels, radius_m: kinds.get(kind).radius_m })) },
  }), (k, stood) => stood.forEach(({ water, heights }, i) => {
    const o = jobs[k].objects[i];
    if (water) {
      judged.listed.push({ id: o.id, kind: o.kind, reason: "on_water", why: water, at: o.at });
      judged.counts[o.kind].drawn -= 1;
      judged.counts[o.kind].listed.on_water = (judged.counts[o.kind].listed.on_water ?? 0) + 1;
      return;
    }
    for (const [name, height] of heights) {
      if (!objectsIn.has(name)) objectsIn.set(name, []);
      objectsIn.get(name).push({
        kind_index: o.kind_index, variant_index: o.variant_index, model_index: o.model_index, flags: o.flags, heading: headingUnits(o.heading_deg), scale: o.scale,
        position: [o.at[0], height, -o.at[1]],
      });
    }
    // The build's data: its world position.
    const { kind_index: _k, variant_index: _v, model_index: _m, flags: _f, at: _a, ...record } = o;
    drawn.push({ ...record, position: [round3(o.at[0]), heights[0][1], round3(-o.at[1])] });
  }));
  drawn.sort((a, b) => compareIds(a.id, b.id));
  judged.listed.sort((a, b) => compareIds(a.id, b.id));
  const guessed = (what) => drawn.filter((o) => o.evidence[what] === "guess").length;
  // A tag on a drawn object that no rule reads (a direction outside 0 to 360,
  // a colour no variant has): listed, never quietly overruled.
  const tagsNotRead = drawn.filter((o) => o.tags_not_read).map((o) => ({ id: o.id, kind: o.kind, tags: o.tags_not_read }));
  console.log(`street objects (todo.json objects, objects_listed, objects_by_kind): ${drawn.length} drawn (${guessed("heading")} with a guessed heading, ${guessed("form")} a guessed form), ${judged.listed.length} listed, not drawn; ${tagsNotRead.length} with a tag not read (todo.json objects_tags_not_read): ${Object.entries(judged.counts).map(([kind, c]) => `${kind} ${c.drawn} drawn${Object.keys(c.listed).length ? ` (${Object.entries(c.listed).map(([why, n]) => `${n} ${why}`).join(", ")})` : ""}`).join("; ") || "none"}`);
  return { objectsIn, drawn, listed: judged.listed, tagsNotRead, counts: judged.counts, treeModels: objectWorld.treeModels, treeListFailures: trees.failures, treeList: trees.list };
}
