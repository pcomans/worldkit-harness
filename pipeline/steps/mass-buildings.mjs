import { recordBuildings } from "./record-buildings.mjs";
import { unpaintedNearBoxes } from "./near-boxes.mjs";
import { deckSurface, pierUnder } from "../lib/pier-decks.mjs";
import { ClipType, combine, intersect } from "../lib/booleans.mjs";
import { boxOnSlope, finishedGround, groundProfile } from "../lib/buildings.mjs";
import { raisedBase } from "../lib/building-rules.mjs";
import { buildingsInParts, canopySlope, roofTagged } from "../lib/building-parts.mjs";
import { buildingHeight } from "../lib/classify.mjs";
import { area, bounds, boundsOverlap } from "../lib/geometry.mjs";
import { REFUSED_WHY, openingBoxes, openingCeilings } from "../lib/passages.mjs";
import { mappedSupport } from "../lib/piers.mjs";
import { MIN_EAVE_M, chooseRoof, roofPlanes } from "../lib/roof-shapes.mjs";
import { chooseHeight, outlineDigest } from "../lib/roof-heights.mjs";
import { LEVELS } from "../lib/slice.mjs";
import { round3 } from "../lib/util.mjs";
import { HEIGHT_SPOT } from "../lib/world-tree.mjs";

/** The basic massing, all the land may know of a building: every building as
 * the map and the survey give it, whoever has drawn it since. Returns
 * massing(quarter name): its boxes at level 0. */
export function massBuildings({ site, world, layers, terrain, plans, decks }) {
  // The roofs chosen here are listed when the buildings are (list-buildings.mjs).
  const masses = shapeMasses({ site, world: { ...world, roofChoices: new Map() }, layers, terrain, plans });
  const shapes = { ...masses, ...masses.divide(new Map()), lookBandsOf: new Map() };
  shapes.openingsOf = masses.open(shapes.bandsOf).openingsOf;
  const quarterRecords = recordBuildings({ site, layers, files: null, decks, shapes });
  return (name) => (quarterRecords.get(name) ?? []).flatMap((record) => unpaintedNearBoxes(record, record.pier ? 0 : LEVELS[0].vertical_tolerance_m));
}

/** The masses of the buildings against the graded field: their boxes, and
 * divide() them into parts and roofs, then open() them for the ways through. */
export function shapeMasses({
  site: { place, projection, surface, surveyBases, mapFeatures, piers, clip, surfaceOf: previewSurface },
  world: { tree, heights, roofShapes, roofChoices, pieces },
  layers: { all, passagePlan, partsNotDrawn, partShapes, allBuildings, passageLines, openingsPlanned },
  terrain: { nearSurface },
  plans: { nearGridM, groundHeight },
}) {
  // One record per building (record-buildings.mjs), from which every level's version is made
  // (docs/SHAPES.md, The slice: buildings); its owner is the quarter holding
  // its footprint's centroid (in a context cell: that cell), and every tile
  // above it in turn, so a building is drawn whole by one tile at one level.
  // Each box stands on its outline's lowest ground with the height the map
  // gives, its roof lifted where the uphill wall would be under half that
  // height (buildings.mjs boxOnSlope: a building is never buried); every
  // lift is listed (todo.json buildings_lifted, the tree's cell lists).
  // The box of every building of the place, drawn by this build or not, so
  // a cut-down build lists the same lifts as a full one (as it does spots).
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
    const ownGround = support || onPiece.has(key) || previewSurface || !surveyBases.has(key);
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
      key, given, m: heights.entries.get(key) ?? null, base: surveyed, surveyed: ownGround ? surveyed : surveyBases.get(key), digest: outlineDigest(footprint, projection), tags: feature.tags, flown: heights.survey.flown,
      declared: declaration ?? null,
    }) : null;
    if (choice) heightChoices.set(key, choice);
    const taken = choice ? { height_m: choice.height_m, height_rule: choice.height_rule, seen_top_m: choice.seen_top_m } : given;
    takenOf.set(key, taken);
    // A roof (rule e) is a slab under its top on its posts: no raised base, never lifted by the net.
    if (roofTagged(feature.tags)) return [key, { base_elevation_m: profile.base_elevation_m, height_m: taken.height_m, lift: null }];
    const raised = raisedBase(feature.tags, taken);
    if (!raised) return [key, boxOnSlope(profile, taken, feature.tags)];
    raisedOf.set(key, raised);
    const box = boxOnSlope(profile, { ...taken, height_m: raised.height_m });
    const base = profile.base_elevation_m + raised.base_m;
    return [key, { ...box, base_elevation_m: base, height_m: box.base_elevation_m + box.height_m - base, raised: true, ground_over_base_m: profile.max_elevation_m - base }];
  }));
  function divide(drawnBy) {
    // Rule e (building-parts.mjs; docs/SHAPES.md, Buildings: parts, overlaps and raised bases, rule e):
    // a building with parts (rule a), and a roof, solved whole and drawn in
    // height bands: its parts where they stand, its outline's box where none
    // does, a roof as a slab on its posts. Listed (todo.json buildings).
    // drawnBy: the buildings that are not among them, each a map key -> what
    // draws it: its parts are listed as parts of a building that draws, not drawn.
    // The drawn ways' openings planned in each outline: no roof's post stands in one (building-parts.mjs roofPosts).
    // Where no roof's post stands (building-parts.mjs roofPosts): the drawn ribbon of every way on the ground under it.
    const ribbonsOf = all.roads.map((road) => ({ plan: road.parts.flat(), box: bounds(road.parts.flat()), vehicle: road.road_class === "vehicle" }));
    const ribbonsUnder = (plan) => {
      const box = bounds(plan);
      return combine(ClipType.Union, [], ribbonsOf.filter((r) => boundsOverlap(r.box, box)).flatMap((r) => r.plan));
    };
    const inParts = buildingsInParts({ decks: piers.decks, buildings: allBuildings.filter((b) => !drawnBy.has(b.feature.source_key)), partsOf: partsNotDrawn, partShapes, boxOf, footOf, highOf, takenOf, raisedOf, surfaceOf, clip, ribbonsUnder,
      outlines: allBuildings, drawnBy });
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
    return { inParts, bandsOf, canopyOf, roofOf, ribbonsUnder };
  }

  const worldAt = (p) => [round3(p[0]), round3(-p[1])];
  /** authoredOpening(key, planned, ways): the opening pieces of a building
   * whose own file must already clear them, or null where the box is opened. */
  function open(bandsOf, authoredOpening = () => null) {
    // Rule d's openings' heights, the ground now drawn (passages.mjs
    // openingCeilings): each over the highest drawn ground along its ways plus
    // their clearance, under the building's top by a slab; listed, cut or not.
    const openingsOf = new Map(); // building key → its boxes at levels 0 and 1 (openingBoxes)
    const roofKeys = new Set(allBuildings.filter((b) => roofTagged(b.feature.tags)).map((b) => b.feature.source_key));
    const ROOF_OPEN_WHY = "a roof (building=roof) is open beneath: the way runs under its slab, between its posts, nothing cut";
    const pieceList = []; // every opening piece, cut or not
    const openedList = []; // per building opened: its area opened, its thin walls
    const passageOf = new Map(passagePlan.passages.map((p) => [p.key, p]));
    for (const [key, planned] of openingsPlanned) {
      const ways = new Map(planned.map((piece) => [piece.way, { width_m: passageOf.get(piece.way).width_m, tags: passageLines.get(piece.way).tags }]));
      const authored = authoredOpening(key, planned, ways);
      if (authored) {
        for (const p of authored) pieceList.push({ ...p, building: key, cut: false, why: "authored opening checked" });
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
    return { openingsOf, pieceList, openedList, passageOf };
  }

  return { heightChoices, raisedOf, footOf, highOf, takenOf, baseEvidence, boxOf, drawnGround, surfaceOf, worldAt, divide, open };
}
