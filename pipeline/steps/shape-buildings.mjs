import { pierUnder, deckSurface } from "../lib/pier-decks.mjs";
import { ClipType, combine, intersect } from "../lib/booleans.mjs";
import { boxOnSlope, finishedGround, groundProfile } from "../lib/buildings.mjs";
import { raisedBase } from "../lib/building-rules.mjs";
import { buildingsInParts, canopySlope, roofTagged } from "../lib/building-parts.mjs";
import { fitCheck, openRing, readBuildingFile } from "../lib/building-file.mjs";
import { farSurfaces, prepareLook } from "../lib/look-facade.mjs";
import { generateMember } from "../lib/member-file.mjs";
import { checkBuildingClearance } from "../lib/building-clearance.mjs";
import { buildingFileSolids } from "../lib/building-draw.mjs";
import { buildingHeight, classify } from "../lib/classify.mjs";
import { area, bounds, boundsOverlap, centroid } from "../lib/geometry.mjs";
import { REFUSED_WHY, openingBoxes, openingCeilings } from "../lib/passages.mjs";
import { mappedSupport } from "../lib/piers.mjs";
import { LEVELS } from "../lib/slice.mjs";
import { round3 } from "../lib/util.mjs";
import { HEIGHT_SPOT, squareOfPoints } from "../lib/world-tree.mjs";
import { INFERRED_LOOK, inferredLook, mayHaveFront } from "../lib/inferred-look.mjs";
import { chooseHeight, outlineDigest } from "../lib/roof-heights.mjs";
import { MIN_EAVE_M, chooseLookRoof, chooseRoof, roofPlanes } from "../lib/roof-shapes.mjs";
import { unpaintedNearBoxes } from "./near-boxes.mjs";

export function heroTop(positions) {
  // A detailed mesh can exceed V8's argument limit on a single call.
  let top = -Infinity;
  for (const p of positions) top = Math.max(top, p[1]);
  return top;
}

export function lookNeighbourhood(footprint) {
  const bb = bounds(footprint);
  const NEAR_M = 60;
  return (o) => !(o.max_x < bb.min_x - NEAR_M || o.min_x > bb.max_x + NEAR_M || o.max_y < bb.min_y - NEAR_M || o.min_y > bb.max_y + NEAR_M);
}

/** Resolve the masses, openings, looks and roofs against the graded field. */
export function shapeBuildings({
  site: { place, projection, surface, mapFeatures, piers, clip, surfaceOf: previewSurface },
  world: { tree, heights, roofShapes, roofChoices, pieces },
  layers: { all, passagePlan, partsNotDrawn, partShapes, allBuildings, passageLines, openingsPlanned },
  files: { fileBuildings },
  terrain: { nearSurface },
  plans: { nearGridM, groundHeight },
}) {
  // One record per building, from which every level's version is made
  // (docs/SHAPES.md, The slice: buildings); its owner is the quarter holding
  // its footprint's centroid (in a context cell: that cell), and every tile
  // above it in turn, so a building is drawn whole by one tile at one level.
  // Each box stands on its outline's lowest ground with the height the map
  // gives, its roof lifted where the uphill wall would be under half that
  // height (buildings.mjs boxOnSlope: a building is never buried); every
  // lift is listed (todo.json buildings_lifted, the tree's cell lists).
  // The box of every building of the place, drawn by this build or not, so
  // a cut-down build lists the same lifts as a full one (as it does spots).
  const quarterRecords = new Map(); // quarter name -> records
  // With measured roof heights (docs/HEIGHTS.md): each building's height is
  // the survey's where its measurement passes the trust checks and the
  // precedence takes it (roof-heights.mjs chooseHeight), else the map's; the
  // net then applies to whichever was chosen. Every building with a
  // measurement is listed, the height drawn and the other number.
  const heightChoices = new Map();
  // Rule c (building-rules.mjs raisedBase): an outline with its own
  // min_height or building:min_level stands on that base over its lowest
  // ground, open beneath; its top as its height gives it (the never-buried
  // net still holds its roof). Each listed (todo.json buildings raised).
  const raisedOf = new Map();
  const [footOf, highOf, takenOf] = [new Map(), new Map(), new Map()]; // per building: its lowest and highest outline ground, its height as taken
  const baseEvidence = new Map();
  // A building stands on the ground as drawn: a road beside it may have
  // moved it, or a piece that keeps it (`under`, docs/PIECES.md).
  const onPiece = new Set(pieces.flatMap(({ piece }) => piece.under ?? []));
  const drawnGround = finishedGround(surface, groundHeight);
  const surfaceOf = previewSurface ?? (() => drawnGround);
  const boxOf = new Map(allBuildings.map(({ feature, footprint }) => {
    const key = feature.source_key;
    const support = pierUnder(footprint, piers.decks);
    const ground = support ? deckSurface(support) : surfaceOf(key);
    const profile = groundProfile(footprint, ground);
    // A measured roof is trusted against the survey's ground, not the graded.
    const surveyed = support || onPiece.has(key) || previewSurface ? profile.base_elevation_m : groundProfile(footprint, surface).base_elevation_m;
    const moved = Math.abs(surveyed - profile.base_elevation_m) >= 0.001;
    baseEvidence.set(key, support ? (support.floating ? "guess: " : "measured: ") + support.key + " " + support.evidence : onPiece.has(key) ? "inferred: lowest ground along the outline, as a piece draws it"
      : moved ? "inferred: lowest ground along the outline, as graded beside it" : ground.evidence ?? "measured: lowest survey ground along the outline");
    footOf.set(key, profile.base_elevation_m);
    highOf.set(key, profile.max_elevation_m);
    const given = buildingHeight(feature.tags);
    const declaration = tree?.heightDeclarations[`${HEIGHT_SPOT}:${key}`];
    const choice = heights ? chooseHeight({
      defaultsOnly: place.survey_heights === "defaults_only",
      key, given, m: heights.entries.get(key) ?? null, base: surveyed, digest: outlineDigest(footprint, projection), tags: feature.tags, flown: heights.survey.flown,
      declared: declaration ?? null,
    }) : null;
    if (choice) heightChoices.set(key, choice);
    const taken = choice ? { height_m: choice.height_m, height_rule: choice.height_rule } : given;
    takenOf.set(key, taken);
    // A roof (rule e) is a slab under its top on its posts: no raised base, never lifted by the net.
    if (roofTagged(feature.tags)) return [key, { base_elevation_m: profile.base_elevation_m, height_m: taken.height_m, lift: null }];
    const raised = raisedBase(feature.tags, taken);
    if (!raised) return [key, boxOnSlope(profile, taken)];
    raisedOf.set(key, raised);
    const box = boxOnSlope(profile, { height_m: raised.height_m, height_rule: taken.height_rule });
    const base = profile.base_elevation_m + raised.base_m;
    return [key, { ...box, base_elevation_m: base, height_m: box.base_elevation_m + box.height_m - base, raised: true, ground_over_base_m: profile.max_elevation_m - base }];
  }));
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
  const inferredRefused = [];
  {
    const sizeOf = (b) => ({ key: b.feature.source_key, at: centroid(b.footprint), height_m: boxOf.get(b.feature.source_key).height_m, area_m2: area(b.footprint) });
    const byKey = new Map(allBuildings.map((b) => [b.feature.source_key, b]));
    const dressed = [...fileBuildings.values()].filter((f) => f.look)
      .map((f) => ({ ...sizeOf(byKey.get(f.key)), answers: f.answers, written: f.look.written, snapshot: f.look.key.snapshot }));
    const hosts = new Set([...partsNotDrawn.values()].map((p) => p.host));
    const supportOf = mappedSupport(mapFeatures);
    for (const b of allBuildings) {
      const { source_key: key, tags, area: mapped } = b.feature;
      if (fileBuildings.has(key) || !mayHaveFront(tags) || raisedOf.has(key) || hosts.has(key) || openingsPlanned.has(key) || mapped.length !== 1 || b.drawn !== b.footprint) continue;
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
        const { look, from } = inferredLook(size, { ring, courtyards, stands_on: support.stands_on }, dressed);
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
          height: { m: round3(box.height_m), ev: heightEv(takenOf.get(f.key).height_rule, Boolean(box.lift)) },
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
        f.solids = buildingFileSolids(f.raw, f.building, f.fit);
      } catch (error) {
        failures.push(`${error.message} (${f.folder}/${f.member ? "member.json" : "building.json"})`);
      }
    }
    if (failures.length) throw new Error(`the building files' forms (docs/BUILDINGS.md, In the build): the tiles refuse ${failures.length}; no building is drawn from its map box in their place:\n  ${failures.join("\n  ")}`);
  }
  // Rule e (building-parts.mjs; docs/SHAPES.md, Buildings: parts, overlaps and raised bases, rule e):
  // a building with parts (rule a), and a roof, solved whole and drawn in
  // height bands: its parts where they stand, its outline's box where none
  // does, a roof as a slab on its posts. Listed (todo.json buildings).
  // A building drawn from its building file is not among them: its parts are
  // listed as parts of a building its file draws, not drawn.
  // The drawn ways' openings planned in each outline: no roof's post stands in one (building-parts.mjs roofPosts).
  // Where no roof's post stands (building-parts.mjs roofPosts): the drawn ribbon of every way on the ground under it.
  const ribbonsOf = all.roads.map((road) => ({ plan: road.parts.flat(), box: bounds(road.parts.flat()), vehicle: road.road_class === "vehicle" }));
  const ribbonsUnder = (plan) => {
    const box = bounds(plan);
    return combine(ClipType.Union, [], ribbonsOf.filter((r) => boundsOverlap(r.box, box)).flatMap((r) => r.plan));
  };
  const inParts = buildingsInParts({ decks: piers.decks, buildings: allBuildings.filter((b) => !fileBuildings.has(b.feature.source_key)), partsOf: partsNotDrawn, partShapes, boxOf, footOf, highOf, takenOf, raisedOf, surfaceOf, clip, ribbonsUnder,
    outlines: allBuildings,
    drawnBy: new Map([...fileBuildings.values()].map((f) => [f.key, f.inferred ? "its inferred look" : f.look ? `its look (${f.folder})` : f.member ? `its member file (${f.folder})` : `its building file (${f.folder})`])) });
  const bandsOf = inParts.bandsOf;
  const canopySupport = mappedSupport(mapFeatures);
  // Only a simple standalone open roof. A passage, roadway or pier below
  // retains the original flat clearance. Never move a post to fit a slope.
  function canopyOf({ source_key: key, tags }, footprint, banded) {
    if (!roofShapes || tags.building !== "roof" || (tags["roof:shape"] ?? "skillion") !== "skillion" ||
        openingsPlanned.has(key) || inParts.listed.parts.some((p) => p.key === key) || canopySupport(footprint).stands_on !== "ground") return null;
    const measurement = roofShapes.entries.get(key);
    const slope = canopySlope({ measurement, digest: outlineDigest(footprint, projection), bands: banded.bands, foot: banded.foot_m,
      high: highOf.get(key), surface: { gridM: nearGridM, vertexElevation: nearSurface.vertexElevation } });
    if (!slope) return null;
    const box = bounds(footprint);
    if (ribbonsOf.some((r) => r.vehicle && boundsOverlap(r.box, box) && intersect(footprint, r.plan).length)) return null;
    const entry = inParts.listed.roofs.find((r) => r.key === key);
    const rise = round3(slope.rise_m);
    entry.text += `; measured slope, underside from ${round3(entry.underside_m - slope.rise_m)} to ${entry.underside_m} m`;
    roofChoices.set(key, { ...chooseRoof({ key, tags, m: measurement, digest: measurement.outline_digest }),
      shape: "skillion", drawn: "skillion", reason: tags["roof:shape"] ? "map" : "survey",
      pitch_deg: measurement.pitch_deg, pitch_by: "survey", downhill_bearing_deg: measurement.downhill_bearing_deg,
      rise_m: rise, eave_over_base_m: round3(banded.bands[1].hi_m - slope.rise_m),
      text: `${key}: open canopy drawn skillion, measured pitch ${measurement.pitch_deg} degrees, fall ${rise} m` });
    return slope;
  }
  // A building's roof (docs/HEIGHTS.md, Roof shapes): its planes where the
  // choice is sloped and the build can draw it so, else null; each building
  // listed with what was chosen and drawn. Drawn sloped only on a single box
  // whose outline is the map's: a building in parts, with openings or with an
  // outline a rule changed is drawn flat, said. A look uses the same planes
  // on its generated solid near and on its coloured boxes from afar.
  // The ridge at the box's top; eaves under MIN_EAVE_M over its base: flat, said.
  const NOT_SLOPED = {
    in_parts: "a building in parts (rule e): its bands are drawn flat",
    outline_changed_by_rule: "a rule changed its outline: drawn flat",
    openings: "it has openings (rule d): drawn flat",
    eave_low: `its eaves would fall under ${MIN_EAVE_M} m over its base: drawn flat`,
  };
  function roofOf(feature, footprint, { changed = false, openings = false, parts = false, box = null }) {
    if (!roofShapes) return null;
    const key = feature.source_key;
    const choice = chooseRoof({ key, tags: feature.tags, m: roofShapes.entries.get(key) ?? null, digest: outlineDigest(footprint, projection) });
    const listed = (drawnAs, why = null) => {
      roofChoices.set(key, { ...choice, drawn: drawnAs, ...(why ? { not_sloped: why, text: `${choice.text}; ${NOT_SLOPED[why]}` } : {}) });
      return null;
    };
    if (choice.shape === "flat") return listed("flat");
    const why = parts ? "in_parts" : changed ? "outline_changed_by_rule" : openings ? "openings" : null;
    if (why) return listed("flat", why);
    const planes = roofPlanes(choice, footprint);
    if (box.height_m - planes.rise_m < MIN_EAVE_M) return listed("flat", "eave_low");
    roofChoices.set(key, { ...choice, drawn: choice.shape, rise_m: round3(planes.rise_m), eave_over_base_m: round3(box.height_m - planes.rise_m) });
    return { planes: planes.planes, rise_m: planes.rise_m };
  }
  // Rule d's openings' heights, the ground now drawn (passages.mjs
  // openingCeilings): each over the highest drawn ground along its ways plus
  // their clearance, under the building's top by a slab; listed, cut or not.
  const worldAt = (p) => [round3(p[0]), round3(-p[1])];
  const openingsOf = new Map(); // building key → its boxes at levels 0 and 1 (openingBoxes)
  const roofKeys = new Set(allBuildings.filter((b) => roofTagged(b.feature.tags)).map((b) => b.feature.source_key));
  const ROOF_OPEN_WHY = "a roof (building=roof) is open beneath: the way runs under its slab, between its posts, nothing cut";
  const pieceList = []; // every opening piece, cut or not
  const openedList = []; // per building opened: its area opened, its thin walls
  const passageOf = new Map(passagePlan.passages.map((p) => [p.key, p]));
  for (const [key, planned] of openingsPlanned) {
    const ways = new Map(planned.map((piece) => [piece.way, { width_m: passageOf.get(piece.way).width_m, tags: passageLines.get(piece.way).tags }]));
    const file = fileBuildings.get(key);
    if (file && !file.look) {
      // An authored opening must already clear the entire corridor. Never
      // cut a second opening into it or cap headroom at the map box height.
      const checks = openingCeilings(planned, ways, groundHeight, { top_m: Infinity, underside_m: null });
      checkBuildingClearance(key, file.solids, checks);
      for (const p of checks) pieceList.push({ ...p, building: key, cut: false, why: "authored opening checked at all levels" });
      continue;
    }
    const box = boxOf.get(key);
    if (!box) continue;
    // A building in parts (rule e) is opened in its lowest band, under that band's top.
    const banded = bandsOf.get(key);
    if (banded && !banded.bands.length) continue;
    const lowest = banded?.bands[0];
    const pieces = openingCeilings(planned, ways, groundHeight, banded
      ? { top_m: banded.foot_m + lowest.hi_m, underside_m: lowest.lo_m > 0 ? banded.foot_m + lowest.lo_m : null }
      : { top_m: box.base_elevation_m + box.height_m, underside_m: box.raised ? box.base_elevation_m : null });
    // A roof (rule e) is open beneath: the way runs under its slab, between its posts (which stand clear of it): nothing cut.
    if (roofKeys.has(key)) {
      for (const p of pieces) Object.assign(p, { cut: false, why: ROOF_OPEN_WHY });
      pieceList.push(...pieces.map((p) => ({ building: key, ...p })));
      continue;
    }
    // The building less its openings and the slabs over them, cleaned for
    // drawing (building-rules.mjs cleanPolygons): where the building less
    // its openings will not clean into simple polygons no opening is cut;
    // where one piece's slab will not, that piece is not cut; each said.
    const drawn = banded ? lowest.plan : allBuildings.find((b) => b.feature.source_key === key)?.drawn;
    const boxes = pieces.some((p) => p.cut) && drawn?.length ? openingBoxes(drawn, pieces) : null;
    if (pieces.some((p) => p.cut) && !boxes) for (const p of pieces.filter((x) => x.cut)) Object.assign(p, { cut: false, why: "the building less its openings is not a simple polygon once rounded to the millimetre: not cut, the building drawn closed" });
    for (const p of boxes?.refused ?? []) Object.assign(p, { cut: false, refused: true, why: REFUSED_WHY });
    pieceList.push(...pieces.map((p) => ({ building: key, ...p })));
    if (!boxes) continue;
    openingsOf.set(key, boxes);
    const footprintM2 = area(drawn);
    openedList.push({ building: key, footprint_m2: round3(footprintM2), opened_m2: boxes.opened_m2, share: Math.round((boxes.opened_m2 / footprintM2) * 1000) / 1000, pieces: pieces.filter((p) => p.cut).length,
      thin_walls: boxes.thin_walls.map((t) => ({ area_m2: t.area_m2, at: worldAt(t.at) })) });
  }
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
  const lookListedOf = new Map(); // map key -> what the build lists of a look's dressing
  const lookBandsOf = new Map(); // map key -> a look's building's bands (rule e), as bandsOf
  {
    const lookBuildings = [...fileBuildings.values()].filter((f) => f.look);
    const failures = [];
    const byKey = new Map(allBuildings.map((b) => [b.feature.source_key, b]));
    const inLookParts = lookBuildings.length ? buildingsInParts({ decks: piers.decks, buildings: lookBuildings.map((f) => byKey.get(f.key)), partsOf: partsNotDrawn, partShapes, boxOf, footOf, highOf, takenOf, raisedOf, surfaceOf, clip, ribbonsUnder }) : null;
    for (const [key, banded] of inLookParts?.bandsOf ?? []) lookBandsOf.set(key, banded);
    const levelsOf = (tags) => (Number.isInteger(Number(tags["building:levels"])) && Number(tags["building:levels"]) > 0 ? Number(tags["building:levels"]) : null);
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
    const streetLines = lookBuildings.length ? mapFeatures.filter((f) => f.line?.length >= 2 && (f.tags.highway === "pedestrian" || classify(f)?.road_class === "vehicle")
      && !(f.tags.bridge && f.tags.bridge !== "no") && !(f.tags.tunnel && f.tags.tunnel !== "no") && !(f.tags.layer != null && Number(f.tags.layer) !== 0)) : [];
    const drawnBoxes = new Map(allBuildings.filter((x) => x.drawn?.length).map((x) => [x, bounds(x.drawn)]));
    for (const f of lookBuildings) {
      try {
        const b = byKey.get(f.key);
        if (roofTagged(f.tags)) throw new Error(`${f.key}: a roof (building=roof): a look dresses walls (NOT YET BUILT for a roof)`);
        if (raisedOf.has(f.key)) throw new Error(`${f.key}: on a raised base (rule c): a look on a raised base is NOT YET BUILT`);
        const box = boxOf.get(f.key);
        const near = lookNeighbourhood(b.footprint);
        const neighbours = [...drawnBoxes].filter(([x, box]) => x.feature.source_key !== f.key && near(box)).map(([x]) => x).flatMap((x) => {
          const nb = boxOf.get(x.feature.source_key);
          const top = drawnTopOf(x.feature.source_key);
          return x.drawn.map((polygon, k) => ({ id: x.drawn.length > 1 ? `${x.feature.source_key}#${k}` : x.feature.source_key, outline: openRing(polygon[0]), courtyards: polygon.slice(1).map(openRing), top_m: round3(top), ...(nb.raised ? { bottom_m: round3(nb.base_elevation_m) } : {}) }));
        });
        const streets = streetLines.filter((s) => near(bounds([[s.line]]))).map((s) => ({ id: s.source_key, line: s.line.map(([x, y]) => [round3(x), round3(y)]) }));
        const listed = [];
        const inParts = inLookParts.listed.parts.find((x) => x.key === f.key);
        const refused = inLookParts.listed.refused.find((x) => x.key === f.key);
        let members = [];
        let base = { elevation_m: round3(box.base_elevation_m), ev: baseEvidence.get(f.key) };
        let height = { m: round3(box.height_m), ev: heightEv(takenOf.get(f.key).height_rule, Boolean(box.lift)) };
        if (inParts) {
          const roofs = inParts.parts.filter((p) => p.roof).map((p) => p.key);
          if (roofs.length) throw new Error(`${f.key}: its roof part${roofs.length > 1 ? "s" : ""} ${roofs.join(", ")} (building:part=roof): a look dresses walls (NOT YET BUILT for a roof part)`);
          for (const p of inParts.parts.filter((x) => !x.drawn)) listed.push({ what: "parts", reason: `the member ${p.key} is not drawn by the build (${p.note ?? "no span"}): no piece of the look stands for it` });
          members = inParts.parts.filter((p) => p.drawn).map((p) => {
            const footprint = partShapes.get(p.key).footprint;
            if (footprint.length !== 1) throw new Error(`${f.key}: its member ${p.key} is ${footprint.length} polygons with ${footprint.reduce((n, q) => n + q.length - 1, 0)} holes: a look's part is fitted to one polygon`);
            return { id: p.key, outline: openRing(footprint[0][0]), courtyards: footprint[0].slice(1).map(openRing), lo_m: p.lo_m, hi_m: p.hi_m, levels: levelsOf(partShapes.get(p.key).feature.tags), ev: heightEv(p.by, Boolean(p.lift)) };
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
        // Keep the shell on its low datum. Only street openings use local grade.
        const groundAt = f.stands_on === "ground" && !box.raised && !f.passageBase
          ? (east, north) => groundHeight(east, north) - base.elevation_m : null;
        const prepared = prepareLook(f.look, massing, { gable, groundAt, mapMembers: f.members });
        const surfaces = farSurfaces(prepared.generated, lookBandsOf.get(f.key)?.bands ?? null);
        Object.assign(f, prepared, { surfaces, gable });
        lookListedOf.set(f.key, listed);
      } catch (error) {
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
    quarterRecords, heightChoices, raisedOf, boxOf, inParts, bandsOf, canopyOf, roofOf, worldAt, openingsOf,
    pieceList, openedList, passageOf, lookListedOf, lookBandsOf, inferredRefused, drawnGround,
  };
}
