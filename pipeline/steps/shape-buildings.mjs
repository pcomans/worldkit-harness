import { buildingsInParts, roofTagged } from "../lib/building-parts.mjs";
import { fitCheck, openRing, readBuildingFile } from "../lib/building-file.mjs";
import { farSurfaces, prepareLook, streetFaces } from "../lib/look-facade.mjs";
import { generateMember } from "../lib/member-file.mjs";
import { checkBuildingClearance } from "../lib/building-clearance.mjs";
import { buildingFileSolids } from "../lib/building-draw.mjs";
import { classify } from "../lib/classify.mjs";
import { area, bounds, centroid, clipLine, distanceToLine, signedRingArea } from "../lib/geometry.mjs";
import { openingCeilings } from "../lib/passages.mjs";
import { mappedSupport } from "../lib/piers.mjs";
import { LEVELS } from "../lib/slice.mjs";
import { round3 } from "../lib/util.mjs";
import { squareOfPoints } from "../lib/world-tree.mjs";
import { INFERRED_LOOK, inferredLook, mayHaveFront, sharesOf } from "../lib/inferred-look.mjs";
import { outlineDigest } from "../lib/roof-heights.mjs";
import { chooseLookRoof, chooseRoof } from "../lib/roof-shapes.mjs";
import { BoxIndex, boxesMeet, grow } from "../lib/way-geometry.mjs";
import { streetBlocks } from "../lib/street-blocks.mjs";
import { tenantsIn, facadeFor } from "../lib/runtime-buildings.mjs";
import { plainRecord } from "./record-buildings.mjs";
import { shapeMasses } from "./mass-buildings.mjs";
import { unpaintedNearBoxes } from "./near-boxes.mjs";

export function heroTop(positions) {
  // A detailed mesh can exceed V8's argument limit on a single call.
  let top = -Infinity;
  for (const p of positions) top = Math.max(top, p[1]);
  return top;
}

function region({ min_x, min_y, max_x, max_y }) {
  return [min_x, min_y, max_x, max_y];
}
const vicinity = (footprint) => grow(region(bounds(footprint)), 60);

export function lookNeighbourhood(footprint) {
  const box = vicinity(footprint);
  return (other) => boxesMeet(box, region(other));
}

// Index the same 60 m survey once, retaining the order and complete lines
// the wall tests use. A coarser grid limits the storage of long ways.
export function facadeSurvey(buildings, features) {
  const plots = new BoxIndex(), roads = new BoxIndex(), paths = new BoxIndex(), upper = new BoxIndex();
  const coarse = box => box.map(x => x / 8);
  const streets = [], walks = [];
  for (const b of buildings) {
    const plan = b.drawn;
    if (plan?.length) plots.add(coarse(region(bounds(plan))), b);
  }
  for (const f of features) {
    const t = f.tags;
    if ((t.bridge && t.bridge !== "no") || (t.tunnel && t.tunnel !== "no")) continue;
    const walk = t.highway === "pedestrian" || t.highway === "footway";
    if (walk) {
      if ((t.indoor && t.indoor !== "no") || ["private", "no", "permit"].includes(t.access) ||
          ["private", "no", "permit"].includes(t.foot)) continue;
      // An explicit floor is evidence for an exterior gallery. The layer
      // number alone only orders crossings. Neither creates a ground entry.
      if (t.level === "1" && (t.layer == null || t.layer === "1") && f.line?.length >= 2)
        upper.add(coarse(region(bounds([[f.line]]))), f);
      if (t.level != null && Number(t.level) !== 0) continue;
    }
    if (t.layer != null && Number(t.layer) !== 0) continue;
    if (walk) {
      // Consider a public walkway only for an establishment with no
      // usable street. Keep footways out of the block and road surveys.
      if (t.highway === "footway") {
        if (f.line?.length >= 2 && !["sidewalk", "crossing", "traffic_island"].includes(t.footway)) {
          walks.push(f);
          paths.add(coarse(region(bounds([[f.line]]))), f);
        }
        continue;
      }
      // A public square has a perimeter in place of a road centreline.
      // The street survey still checks intervening buildings and party walls.
      if (f.area) {
        for (const [line] of f.area) streets.push({ source_key: f.source_key, tags: t, line });
        continue;
      }
    }
    if (f.line?.length >= 2 && (t.highway === "pedestrian" || classify(f)?.road_class === "vehicle")) streets.push(f);
  }
  for (const s of streets) roads.add(coarse(region(bounds([[s.line]]))), s);
  return {
    streets, walks,
    walksNear: b => paths.near(coarse(vicinity(b.footprint))),
    upperNear: b => upper.near(coarse(vicinity(b.footprint))),
    near(b) {
      const box = coarse(vicinity(b.footprint));
      return {
        neighbours: plots.near(box).filter(x => x.feature.source_key !== b.feature.source_key),
        streets: roads.near(box),
      };
    },
  };
}

/** The described wall a shop below it is faced with. A fully glazed row may
 * have no wall finish to describe. Keep the upper storeys as evidence
 * without replacing the mapped material. */
export function shopBaseOf({ base_storeys, walls: { base, body } }) {
  return base_storeys === 0 ? body : { ...base, above: body };
}

/** Keep the upper walls and roof on their original storey grid. Pass
 * the plain mass under them and the top of the wall below any roof cap.
 * Only a description of this building can establish whether the ground
 * floor has a shop window. A borrowed description says nothing about it. */
export function groundShop(look, record, groundTop, { inferred = false, wallTop = round3(record.height_m) } = {}) {
  const { source_key, footprint } = record;
  // Use the same height as the grid passed to prepareLook.
  const height = round3(record.height_m);
  if (record.raised || record.pier || record.roof || record.canopy || record.near || record.bands ||
      footprint.length !== 1 || footprint[0].length !== 1) return null;
  const frontage = look.picks.ground_frontage;
  if (!inferred && (!look.seen_faces.length || frontage.length !== 1 ||
      frontage[0] !== "large_glazing" || look.picks.main_entrance.includes("none"))) return null;
  if (!(groundTop > 0 && groundTop <= wallTop && wallTop <= height))
    throw Error(source_key + ": invalid ground row " + groundTop + " in wall of height " + wallTop);
  // A single-storey shop still has a lintel below the lowest eave.
  const seam = groundTop < wallTop ? groundTop : wallTop - Math.min(0.55, wallTop / 5);
  return { seam, shopBase: shopBaseOf(look), record: { ...record, height_m: round3(seam) } };
}

const levelsOf = (tags) => (Number.isInteger(Number(tags["building:levels"])) && Number(tags["building:levels"]) > 0 ? Number(tags["building:levels"]) : null);

/** What fits a storefront to a building's record: { surroundings(building), facadeForRecord(record) }.
 * A build gives it the masses it has just made, an update those that stand in the
 * finished world. boxOf, topOf, fileOf: by map key. */
export function facadeFitting({ mapFeatures, layers, allBuildings, boxOf, topOf, fileOf, groundHeight, cuteness, runtime = true }) {
  const survey = facadeSurvey(allBuildings, mapFeatures);
  const tenants = runtime && tenantsIn(mapFeatures, layers);
  const byKey = new Map(allBuildings.map((b) => [b.feature.source_key, b]));
  const blockAt = runtime && streetBlocks(survey.streets);
  const streetNames = new Map([...survey.streets, ...survey.walks].map(s => [s.source_key, s.tags.name]));
  const centreline = s => ({ id: s.source_key, line: s.line.map(([x, y]) => [round3(x), round3(y)]) });
  const surroundings = (b) => {
    const near = survey.near(b);
    const neighbours = near.neighbours.flatMap((x) => {
      const nb = boxOf(x.feature.source_key);
      const top = topOf(x.feature.source_key);
      return x.drawn.map((polygon, k) => ({ id: x.drawn.length > 1 ? `${x.feature.source_key}#${k}` : x.feature.source_key, outline: openRing(polygon[0]), courtyards: polygon.slice(1).map(openRing), top_m: round3(top), ...(nb.raised ? { bottom_m: round3(nb.base_elevation_m) } : {}) }));
    });
    const streets = near.streets.map(centreline);
    return { neighbours, streets };
  };
  const facadeForRecord = (record, context = null) => {
    const b = byKey.get(record.source_key);
    const { source_key: key, tags, area: map } = b.feature;
    const file = fileOf(key);
    if (file?.runtime) return file.runtime;
    if (file?.groundFit) return file.groundFit;
    const original = map[0].map(openRing);
    const stores = tenants(original[0], key, tags, original.slice(1));
    if (!stores.length && tags.building !== "apartments") return null;
    const omit = (reason) => ({ count: stores.length, reason });
    if (file && !file.inferred && !context?.shopBase) return omit("authored");
    if (context?.shopBase && !stores.length) return null;
    if (!mayHaveFront(tags)) return omit("no facade");
    const pier = record.pier;
    if (record.raised || (pier && record.base_elevation_m !== pier.top)) return omit("raised");
    if (record.roof || record.canopy) return omit("roof");
    const base = { elevation_m: record.base_elevation_m };
    const { neighbours, streets } = context ?? surroundings(b);
    const block = blockAt(centroid(b.footprint));
    const grade = pier ? () => 0 : (x, y) => groundHeight(x, y) - base.elevation_m;
    const upperWalks = pier && survey.upperNear(b).flatMap(f => clipLine(f.line, pier.area));
    const fit = (routes, walk) => {
      // Decks can be a storey above land. A street seen across water
      // or a hole in the deck gives no ground-floor access.
      if (pier) routes = routes.flatMap(({ id, line }) => clipLine(line, pier.area).map(line => ({ id, line })));
      if (!routes.length) return null;
      const massing = { map_id: key, levels: context?.shopBase ? 1 : levelsOf(tags), block, base, neighbours, streets: routes, deck: pier?.area, upperWalks };
      if (context?.shopBase) massing.baseWall = context.shopBase;
      const solids = streetVolumes(record, massing, walk ? 12 : undefined);
      return facadeFor(massing, solids, tags, stores, grade, streetNames, cuteness);
    };
    let object = fit(streets, false);
    if (!object && stores.length) object = fit(survey.walksNear(b).map(centreline), true);
    return object ? { count: stores.length, object } : omit("no safe street entrance");
  };
  return { surroundings, facadeForRecord };
}

/** Dress the masses (mass-buildings.mjs) in the building files: the heroes,
 * the family members, the looks and the looks inferred for the rest.
 * `onDressed(key, generated)` is given what the generator made of each look,
 * which is not kept. */
export function shapeBuildings({ runtime = false, decks, site, world, layers, files: { fileBuildings }, terrain, plans, onDressed = null }) {
  const { projection, mapFeatures, piers, clip } = site;
  const { roofShapes, roofChoices } = world;
  const { partsNotDrawn, partShapes, allBuildings, openingsPlanned } = layers;
  const { groundHeight } = plans;
  const masses = shapeMasses({ site, world, layers, terrain, plans });
  const { heightChoices, raisedOf, footOf, highOf, takenOf, baseEvidence, boxOf, drawnGround, surfaceOf, worldAt } = masses;
  // A height's evidence mark, by the rule that took it (docs/HEIGHTS.md):
  // a look's and a family's generated building file hang on it.
  const HEIGHT_EV = {
    osm_height: "measured: the map's height tag",
    osm_levels: "inferred: the map's building:levels at 3 m a level",
    survey: "measured: the survey's roof over the lowest outline ground (docs/HEIGHTS.md)",
    default: "guess: the build's default height (no height in the map)",
    outline: "measured: no height of its own, its building's top (rule e)",
    outline_guess: "guess: no height of its own, its building's default top (rule e)",
  };
  const heightEv = (by, lifted) => {
    const ev = HEIGHT_EV[by];
    if (!ev) throw new Error(`a height taken by "${by}", which the look's wiring does not mark (NOT YET BUILT)`);
    return lifted ? `${ev.replace(/^[a-z]+/u, "inferred")}, lifted by the build's never-buried net` : ev;
  };
  // The inferred looks (docs/LOOKS.md, Inferred looks): a building with no
  // file of its own, standing whole and closed on the ground or a pier, takes
  // a guessed look here and is dressed below as any look is. One the
  // generator refuses keeps its box, listed (todo.json inferred_looks).
  // A selected structure already has a model. Its footprint still belongs
  // to the land pass, but there is no facade to infer or box to draw.
  const modeled = new Set(site.place.structures?.map(({ id }) => id));
  const inferredRefused = [];
  {
    const sizeOf = (b) => ({ key: b.feature.source_key, at: centroid(b.footprint), height_m: boxOf.get(b.feature.source_key).height_m, area_m2: area(b.footprint) });
    const byKey = new Map(allBuildings.map((b) => [b.feature.source_key, b]));
    const dressed = [...fileBuildings.values()].filter((f) => f.look)
      .map((f) => ({ ...sizeOf(byKey.get(f.key)), answers: f.answers, written: f.look.written, snapshot: f.look.key.snapshot }));
    const shares = sharesOf(site.place, dressed);
    const hosts = new Set([...partsNotDrawn.values()].map((p) => p.host));
    const supportOf = mappedSupport(mapFeatures);
    for (const b of allBuildings) {
      const { source_key: key, tags, area: mapped } = b.feature;
      if (modeled.has(key) || fileBuildings.has(key) || !mayHaveFront(tags) || raisedOf.has(key) || hosts.has(key) || openingsPlanned.has(key) || mapped.length !== 1 || b.drawn !== b.footprint) continue;
      const size = sizeOf(b);
      if (size.height_m < INFERRED_LOOK.min_height_m || size.area_m2 < INFERRED_LOOK.min_area_m2) continue;
      const support = supportOf(b.footprint);
      if (support.error) {
        inferredRefused.push({ key, why: support.error });
        continue;
      }
      const ring = openRing(mapped[0][0]);
      const courtyards = mapped[0].slice(1).map(openRing);
      try {
        const { look, from } = inferredLook(size, { ring, courtyards, stands_on: support.stands_on }, dressed, shares);
        const fit = fitCheck({ key: look.key, fit: { ...look.fit, members: [] } }, { map_id: key, snapshot: "unknown", outline: ring, courtyards, members: [], stands_on: support.stands_on });
        if (!fit.fits) throw new Error(fit.failures.join("; "));
        fileBuildings.set(key, { key, folder: null, raw: null, building: null, fit, members: [], middle: size.at, footprint: b.footprint, drawn: b.drawn, square: squareOfPoints(projection, mapped[0][0]), look, inferred: { from }, ring, stands_on: support.stands_on, tags });
      } catch (error) {
        inferredRefused.push({ key, why: error.message });
      }
    }
  }
  // The family heroes (docs/FAMILIES.md): each member's family run on its
  // box as the build measured it (the lowest outline ground, the height
  // taken, the never-buried net's lift), as a look's is, and its building
  // file read and fitted as any building file is; from here on it is drawn
  // as a unique hero's, near and far. Nothing generated is stored in the
  // tree. A member the build cannot stand (a roof, a raised base) or its
  // family refuses stops the build, every refusal listed.
  {
    const failures = [];
    for (const f of [...fileBuildings.values()].filter((x) => x.member)) {
      try {
        const tags = f.tags;
        if (roofTagged(tags)) throw new Error(`${f.key}: a roof (building=roof): a family draws a building on the ground (NOT YET BUILT for a roof)`);
        if (raisedOf.has(f.key)) throw new Error(`${f.key}: on a raised base (rule c): a family hero on a raised base is NOT YET BUILT`);
        const box = boxOf.get(f.key);
        const site = {
          outline: f.fit.outline,
          courtyards: f.fit.courtyards ?? [],
          base: { elevation_m: round3(box.base_elevation_m), ev: baseEvidence.get(f.key) },
          height: { m: round3(box.height_m), ev: heightEv(takenOf.get(f.key).height_rule, Boolean(box.lift?.lift_m)) },
        };
        const { raw, listed, parking } = generateMember(f.member, { ...site, groundHeight });
        const building = readBuildingFile(raw, `${f.folder}/member.json, generated`);
        const fit = fitCheck(building, { map_id: f.key, snapshot: "unknown", outline: f.ring, courtyards: f.fit.courtyards, members: f.members, stands_on: f.stands_on });
        if (!fit.fits) throw new Error(`${f.key}: its generated building file does not fit: ${fit.failures.join("; ")}`);
        Object.assign(f, { raw, building, fit, listed, parking });
      } catch (error) {
        failures.push(`${error.message} (${f.folder}/member.json)`);
      }
    }
    if (failures.length) throw new Error(`the member files (docs/FAMILIES.md): the build refuses ${failures.length}; no building is drawn from its map box in their place:\n  ${failures.join("\n  ")}`);
  }
  // The tiles' forms of every building drawn from its own file (a unique
  // hero's building.json, a family member's generated file), worked out once,
  // here, and used by every later step (its openings, a neighbouring look's
  // top, the draw): a file whose forms the tiles refuse (building-draw.mjs:
  // slivers, faces in one plane) stops the build, named once, under its own
  // file, every refusal listed.
  {
    const failures = [];
    for (const f of [...fileBuildings.values()].filter((x) => !x.look)) {
      try {
        f.solids = buildingFileSolids(f.raw, f.building, f.fit, { far: !f.building.model });
      } catch (error) {
        failures.push(`${error.message} (${f.folder}/${f.member ? "member.json" : "building.json"})`);
      }
    }
    if (failures.length) throw new Error(`the building files' forms (docs/BUILDINGS.md, In the build): the tiles refuse ${failures.length}; no building is drawn from its map box in their place:\n  ${failures.join("\n  ")}`);
  }
  const { inParts, bandsOf, canopyOf, roofOf, ribbonsUnder } = masses.divide(new Map([...fileBuildings.values()].map((f) => [f.key, f.inferred ? "its inferred look" : f.look ? `its look (${f.folder})` : f.member ? `its member file (${f.folder})` : `its building file (${f.folder})`])));
  const { openingsOf, pieceList, openedList, passageOf } = masses.open(bandsOf, (key, planned, ways) => {
    const file = fileBuildings.get(key);
    if (!file || file.look) return null;
    // An authored opening must already clear the entire corridor. Never
    // cut a second opening into it or cap headroom at the map box height.
    const checks = openingCeilings(planned, ways, groundHeight, { top_m: Infinity, underside_m: null });
    // A building with its own model has no far form. Its near form is what a
    // player meets; the model drawn over it is not checked.
    checkBuildingClearance(key, file.solids, checks, file.building.model ? ["near"] : ["near", "far"]);
    return checks;
  });
  // The looks dressed (docs/LOOKS.md; wiring step W1): each look's building
  // file generated from the build's own shapes, never a stored massing: the
  // map's ring as the fit check reads it; its base and height as its box
  // stands (the lowest outline ground, the height taken, the never-buried
  // net's lift); in parts, the members the build hosts in it with their
  // spans and storeys as rule e takes them; the streets near it (the vehicle
  // classes and pedestrian streets on the ground: never footways, which
  // run along every wall); its neighbours by their drawn outlines and box
  // tops. Nothing generated is stored in the tree. Where the build refuses a
  // building's parts (rule e: its outline less its parts, or a band, will
  // not clean), the look dresses its outline as one piece with the
  // outline's look, listed. A look the generator refuses stops the build,
  // every refusal listed, as a building file that does not fit does.
  // From afar (docs/LOOKS.md, From afar; T1 to T4) a look's building is its
  // record's boxes, as the plain build draws them (its bands, in parts), in
  // the look's colours: a surface per band (look-facade.mjs farSurfaces).
  let facadeForRecord;
  const lookListedOf = new Map(); // map key -> what the build lists of a look's dressing
  const lookBandsOf = new Map(); // map key -> a look's building's bands (rule e), as bandsOf
  {
    const lookBuildings = [...fileBuildings.values()].filter((f) => f.look);
    const failures = [];
    const byKey = new Map(allBuildings.map((b) => [b.feature.source_key, b]));
    const inLookParts = lookBuildings.length ? buildingsInParts({ decks: piers.decks, buildings: lookBuildings.map((f) => byKey.get(f.key)), partsOf: partsNotDrawn, partShapes, boxOf, footOf, highOf, takenOf, raisedOf, surfaceOf, clip, ribbonsUnder }) : null;
    for (const [key, banded] of inLookParts?.bandsOf ?? []) lookBandsOf.set(key, banded);
    // A neighbour's top: its tallest drawn height (W1 review R1), not its
    // outline's box: a hero's highest solid, the highest band of a building
    // in parts (its own, or a look's, as rule e takes them), else its box.
    // One top for the whole outline: a party wall is plain up to it along
    // all its length, beside a tall part or not (a guess on the safe side:
    // no window looks into a wall).
    const heroTops = new Map();
    const drawnTopOf = (key) => {
      const file = fileBuildings.get(key);
      if (file && !file.look) {
        if (!heroTops.has(key)) heroTops.set(key, heroTop(file.solids.near.positions));
        return heroTops.get(key);
      }
      const banded = bandsOf.get(key) ?? lookBandsOf.get(key);
      if (banded?.bands.length) return banded.foot_m + Math.max(...banded.bands.map((b) => b.hi_m));
      const box = boxOf.get(key);
      return box.base_elevation_m + box.height_m;
    };
    const fitting = facadeFitting({ mapFeatures: runtime || lookBuildings.length ? mapFeatures : [], layers, allBuildings, boxOf: (key) => boxOf.get(key), topOf: drawnTopOf, fileOf: (key) => fileBuildings.get(key), groundHeight, cuteness: site.place.building_cuteness, runtime });
    const { surroundings } = fitting;
    if (runtime) ({ facadeForRecord } = fitting);
    // Only an owned record knows the final band plan, including openings,
    // clipped footprints and slabs. Simple boxes are final once the roof
    // choice has been made. Keep their fit for the later placement pass.
    const owned = runtime && new Set(layers.buildings.map(b => b.feature.source_key));
    for (const f of lookBuildings) {
      let fittingRuntime = false;
      try {
        const b = byKey.get(f.key);
        if (roofTagged(f.tags)) throw new Error(`${f.key}: a roof (building=roof): a look dresses walls (NOT YET BUILT for a roof)`);
        if (raisedOf.has(f.key)) throw new Error(`${f.key}: on a raised base (rule c): a look on a raised base is NOT YET BUILT`);
        const box = boxOf.get(f.key);
        const { neighbours, streets } = surroundings(b);
        const listed = [];
        const inParts = inLookParts.listed.parts.find((x) => x.key === f.key);
        const refused = inLookParts.listed.refused.find((x) => x.key === f.key);
        let members = [];
        let base = { elevation_m: round3(box.base_elevation_m), ev: baseEvidence.get(f.key) };
        let height = { m: round3(box.height_m), ev: heightEv(takenOf.get(f.key).height_rule, Boolean(box.lift?.lift_m)) };
        if (inParts) {
          const roofs = inParts.parts.filter((p) => p.roof).map((p) => p.key);
          if (roofs.length) throw new Error(`${f.key}: its roof part${roofs.length > 1 ? "s" : ""} ${roofs.join(", ")} (building:part=roof): a look dresses walls (NOT YET BUILT for a roof part)`);
          for (const p of inParts.parts.filter((x) => !x.drawn)) listed.push({ what: "parts", reason: `the member ${p.key} is not drawn by the build (${p.note ?? "no span"}): no piece of the look stands for it` });
          members = inParts.parts.filter((p) => p.drawn).map((p) => {
            const [[outline, ...courtyards], ...more] = partShapes.get(p.key).footprint.map((polygon) => polygon.map(openRing));
            return { id: p.key, outline, courtyards, ...(more.length ? { more } : {}), lo_m: p.lo_m, hi_m: p.hi_m, levels: levelsOf(partShapes.get(p.key).feature.tags), ev: heightEv(p.by, Boolean(p.lift?.lift_m)) };
          });
          base = { elevation_m: inParts.foot_m, ev: base.ev };
          height = { m: inParts.outline.hi_m, ev: heightEv(inParts.outline.by, false) };
        } else if (refused) {
          const unused = f.look.parts.filter((p) => p.covers !== "outline").map((p) => `${p.id} (${p.covers})`);
          listed.push({ what: "parts", reason: `the build refuses its parts (${refused.why}) and draws it as one box: dressed as one piece with the outline's look${unused.length ? `; the look's part${unused.length > 1 ? "s" : ""} ${unused.join(", ")} not drawn` : ""}` });
        }
        const massing = { map_id: f.key, snapshot: "unknown", outline: f.ring, courtyards: f.fit.courtyards, base, height, levels: levelsOf(f.tags), members, stands_on: f.stands_on, neighbours, streets };
        // Keep the exact ground walls and ceilings at T0. Split every box
        // on the same decimetre grid as its original stored top so no
        // ceiling moves when the facade replaces the upper storeys.
        if (openingsPlanned.has(f.key)) {
          const near = openingsOf.get(f.key);
          if (!near?.slabs.length || pieceList.some((p) => p.building === f.key && !p.cut)) throw new Error(f.key + ": no complete passage cut");
          const boxes = unpaintedNearBoxes({ ...box, near }, LEVELS[0].vertical_tolerance_m);
          if (boxes.length !== near.rest.length + near.slabs.length) throw new Error(f.key + ": missing passage slab");
          const seam = Math.max(...boxes.map((b) => Math.round(b.base_elevation_m * 1000))) + 100;
          const bottom = round3(seam / 1000 - base.elevation_m);
          if (bottom <= 0 || bottom >= height.m) throw new Error(f.key + ": no wall above the passage");
          f.passageBase = boxes.map((b) => ({ ...b, height_m: round3(seam / 1000 - b.base_elevation_m) }));
          Object.assign(massing, { bottom_m: bottom, grid_from_m: 0 });
          listed.push({ what: "passage", reason: "map openings kept below " + bottom + " m above base; only the upper walls are dressed" });
        }
        // Choose once, before the openings pass, and keep the same planes afar.
        const measurement = roofShapes?.entries.get(f.key) ?? null;
        const digest = outlineDigest(b.footprint, projection);
        const choice = chooseRoof({ key: f.key, tags: f.tags, m: measurement, digest });
        const { roof: gable, decision } = chooseLookRoof({
          key: f.key, choice, look: f.look, footprint: b.footprint, height: height.m, levels: massing.levels,
          parts: !!inParts, changed: b.drawn !== b.footprint, openings: openingsPlanned.has(f.key),
          measurement: measurement?.outline_digest === digest ? measurement : null, tags: f.tags,
        });
        if (roofShapes) roofChoices.set(f.key, decision);
        else if (gable || decision.not_sloped) listed.push({ what: "roof", reason: decision.text });
        // Only free-standing, intact boxes qualify as inferred looks. Skip
        // the expensive static mesh only after the shared kit has fitted.
        // A building in the surrounding context still needs its far look.
        if (runtime && f.inferred && !gable && f.stands_on === "ground" &&
            owned.has(f.key) && decks.ownerAt(...f.middle)) {
          fittingRuntime = true;
          const fit = facadeForRecord(plainRecord(f.key, b.drawn, box), { neighbours, streets });
          fittingRuntime = false;
          if (fit?.object) {
            f.runtime = fit;
            continue;
          }
        }
        // Keep the shell on its low datum. Only street openings use local grade.
        const groundAt = f.stands_on === "ground" && !box.raised && !f.passageBase
          ? (east, north) => groundHeight(east, north) - base.elevation_m : null;
        // Validate the whole description and retain its full colour mix at a
        // distance, even when a street-level shop replaces the first row.
        const options = { gable, groundAt, mapMembers: f.members };
        let prepared = prepareLook(f.look, massing, options);
        const surfaces = farSurfaces(prepared.generated, lookBandsOf.get(f.key)?.bands ?? null);
        const eligible = runtime && groundAt && !inParts && !refused &&
          b.drawn === b.footprint && owned.has(f.key) && decks.ownerAt(...f.middle);
        const opening = eligible && groundShop(f.look, plainRecord(f.key, b.drawn, box), prepared.generated.groundTop,
          { inferred: !!f.inferred, wallTop: prepared.generated.wallTop });
        if (opening) {
          const { seam, shopBase, record } = opening;
          fittingRuntime = true;
          f.groundFit = facadeForRecord(record, { neighbours, streets, shopBase });
          if (f.groundFit?.object) {
            prepared = prepareLook(f.look, { ...massing, bottom_m: seam, grid_from_m: 0 }, options);
            listed.push({ what: "ground_frontage", reason: "mapped shops below " + round3(seam) + " m above base; the upper walls continue on their original grid" });
          }
          // A failure in the split must stop the build. Treating it as
          // a refused guess would discard a valid roof and upper walls.
          fittingRuntime = false;
        }
        onDressed?.(f.key, prepared.generated);
        // Only what later steps read: the generated file and its other forms
        // take most of the memory, and a block holds thousands of looks.
        const { solids, fit, building, generated } = prepared;
        Object.assign(f, { solids, fit, building: { fit: building.fit }, generated: { report: generated.report }, surfaces, gable });
        lookListedOf.set(f.key, listed);
      } catch (error) {
        if (fittingRuntime) throw error;
        if (f.inferred) {
          fileBuildings.delete(f.key);
          roofChoices.delete(f.key);
          inferredRefused.push({ key: f.key, why: error.message });
          continue;
        }
        failures.push(`${error.message} (${f.folder}/look.json)`);
      }
    }
    if (failures.length) throw new Error(`the looks (docs/LOOKS.md): the build refuses ${failures.length}; no building is drawn from its map box in their place:\n  ${failures.join("\n  ")}`);
  }

  return {
    heightChoices, raisedOf, boxOf, inParts, bandsOf, canopyOf, roofOf, worldAt, openingsOf,
    pieceList, openedList, passageOf, lookListedOf, lookBandsOf, inferredRefused, drawnGround, modeled, facadeForRecord,
  };
}

// Ground walls use the actual street-facing segments of the cut mass.
// No part of a portal may acquire a display or a stair. Its sides and
// soffit remain solid at exactly the heights used by the passage check.
function streetVolumes(record, massing, reach) {
  const boxes = unpaintedNearBoxes(record, record.pier ? 0 : LEVELS[0].vertical_tolerance_m);
  const outside = record.near && (record.bands?.[0].plan ?? record.footprint).map(([loop]) => [...loop, loop[0]]);
  return boxes.flatMap(box => box.footprint.map(polygon => {
    const [plan,...courtyards] = polygon.map(openRing);
    const outline = signedRingArea(plan) > 0 ? plan : plan.reverse();
    const bottom = round3(box.base_elevation_m - record.base_elevation_m);
    const top = round3(bottom + box.height_m);
    const faces = streetFaces({ ...massing, outline, courtyards }, bottom, top, reach);
    if (outside && (box.band ?? 0) === 0) {
      for (const [i,a] of outline.entries()) {
        const b = outline[(i+1)%outline.length];
        const middle = [(a[0]+b[0])/2, (a[1]+b[1])/2];
        if (!outside.some(wall => distanceToLine(middle, wall)<0.01)) faces[i]={ kind:"party", party:[] };
      }
    }
    return { outline, courtyards, bottom: !record.pier && bottom<=0 ? Math.min(-0.25,bottom) : bottom, top, faces };
  }));
}
