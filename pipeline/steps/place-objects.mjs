import { join } from "node:path";
import { distanceToLine, pointInMultiPolygon, ribbonParts } from "../lib/geometry.mjs";
import { groundUnder, keysInDisc } from "../lib/slice.mjs";
import { OBJECT_KINDS } from "../lib/object-kinds.mjs";
import { headingUnits, judgeObjects } from "../lib/street-objects.mjs";
import { treePoints } from "../lib/derive-trees.mjs";
import { readTreeModels } from "../lib/tree-models.mjs";
import { round3 } from "../lib/util.mjs";

/** Judge each street object against the surfaces that will be drawn. */
export function placeObjects({
  site: { assets, place, water, projection, clip, piers },
  world: { pieces, treesRead },
  layers: { features, areas, buildings },
  decks: { ownerAt, drawnDecks, drawnRoads },
}) {
  // The street objects (docs/CHUNK_FORMAT.md, Street objects; street-objects.mjs): every mapped
  // point of a known kind in a full quarter, judged against what the build
  // draws (its buildings, pieces, water, decks and vehicle roads), in that
  // order, nothing moved; a kind without a model listed. Each drawn one goes
  // to the quarter holding its anchor, at the tile levels its kind shows,
  // standing on the ground that level draws (its height read from the tile's
  // own mesh below). The library of their models
  // is written once (library.json).
  const objectWorld = {
    quarterAt: ([x, y]) => ownerAt(x, y) ?? null,
    // Every drawn building once, from the map's list: a building drawn from
    // a look or a building file is in it too (its outline as drawn).
    buildings: buildings.filter((b) => b.drawn.length).map((b) => ({ key: b.feature.source_key, shape: b.drawn })),
    pieces: pieces.map(({ piece, ground }) => ({ key: ground.id, shape: ground.footprint, solids: (piece.solids ?? []).length })),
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
  // from its points: the list says which are drawn and of what species.
  const trees = treePoints(features.filter((f) => f.point && f.tags.natural === "tree"), treesRead, projection, (p) => objectWorld.quarterAt(p) != null && pointInMultiPolygon(p, clip));
  const judged = judgeObjects([...features.filter((f) => f.point && f.tags.natural !== "tree").map((f) => ({ id: f.source_key, at: f.point, tags: f.tags })), ...trees.points], objectWorld);
  for (const t of trees.listed) {
    if (!objectWorld.quarterAt(t.plan)) continue;
    judged.listed.push({ id: t.id, kind: "tree", reason: t.reason, why: t.why, at: t.plan.map(round3) });
    const count = (judged.counts.tree ??= { drawn: 0, listed: {} });
    count.listed[t.reason] = (count.listed[t.reason] ?? 0) + 1;
  }
  const objectsOf = new Map(); // quarter name -> drawn objects
  for (const o of judged.drawn) {
    if (!objectsOf.has(o.quarter)) objectsOf.set(o.quarter, []);
    objectsOf.get(o.quarter).push(o);
  }
  const KIND_LEVELS = new Map(OBJECT_KINDS.filter((k) => k.model).map((k) => [k.kind, k.levels]));
  const KIND_RADIUS = new Map(OBJECT_KINDS.filter((k) => k.model).map((k) => [k.kind, k.radius_m]));
  // A quarter's objects at a level: each on that level's ground (its mesh's
  // own triangle under the anchor). At level 0 one whose disc (the anchor and
  // its kind's radius, as every check) meets the drawn sea (the survey under
  // the water level) is listed on_water, not drawn: the mesh is the one truth
  // of where the water is. Read in the anchor's quarter's mesh only: a disc
  // reaching over a quarter's side into the next quarter's drawn sea is not
  // seen (the sea past the place's land is: objectWorld.seaAt). One with no
  // ground under it fails the build, named.
  function quarterObjects(name, mesh, level) {
    const out = [];
    for (const o of objectsOf.get(name) ?? []) {
      if (!KIND_LEVELS.get(o.kind).includes(level)) continue;
      const under = groundUnder(mesh, o.at);
      if (!under) throw new Error(`street object ${o.id} (${o.kind}) at plan ${o.at.join(", ")}: no ground under it in its quarter ${name}'s level ${level} tile`);
      const wet = level === 0 ? keysInDisc(mesh, o.at, KIND_RADIUS.get(o.kind)).find((key) => key.startsWith("sea")) : null;
      if (wet) {
        o.water = `the drawn water (${wet}) within ${KIND_RADIUS.get(o.kind)} m of its anchor`;
        continue;
      }
      if (o.water) continue;
      // The build's data: its world position, the height as the tile stores it (a tenth of a millimetre).
      if (level === 0) o.position = [round3(o.at[0]), Math.round(under.height * 10000) / 10000, round3(-o.at[1])];
      out.push({ kind_index: o.kind_index, variant_index: o.variant_index, model_index: o.model_index, flags: o.flags, heading: headingUnits(o.heading_deg), scale: o.scale, position: [o.at[0], under.height, -o.at[1]] });
    }
    return out;
  }

  return { judged, quarterObjects, treeModels: objectWorld.treeModels, treeListFailures: trees.failures, treeList: trees.list };
}
