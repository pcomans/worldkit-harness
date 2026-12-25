import { pierUnder } from "../lib/pier-decks.mjs";
import { createHash } from "node:crypto";
import { intersect } from "../lib/booleans.mjs";
import { liftRecord } from "../lib/buildings.mjs";
import { migratedWords } from "../lib/look-file.mjs";
import { STEP_LISTED_M, edgeSteps } from "../lib/building-draw.mjs";
import { polysOf } from "../lib/building-parts.mjs";
import { area, centroid, bounds, boundsOverlap, pointInMultiPolygon } from "../lib/geometry.mjs";
import { OPENING_MARGIN_M, PIECE_M, overGuess, wallsAcrossWays, SLAB_M } from "../lib/passages.mjs";
import { compareSourceKeys, round3, stableJson } from "../lib/util.mjs";
import { cellsTouched, locationOfPlan, squareOfPoints } from "../lib/world-tree.mjs";

/** Place buildings and authored pieces and assign them to quarters. */
export function buildBuildings({
  site: { piers, option, projection, cellRect, cellIndex, gridIdAt, rectM, gridCells, codes },
  world: { tree, pieces, kindOf },
  layers: { allBuildings, buildings, areas },
  files: { fileBuildings },
  plans: { nearGridM, groundHeight },
  decks: { ownerAt, quarterSupports, drawnRoads, cornerParts },
  shapes: {
    quarterRecords, raisedOf, boxOf, bandsOf, canopyOf, roofOf, worldAt, openingsOf, pieceList, passageOf,
    lookListedOf, lookBandsOf, inferredRefused,
  },
}) {
  // The pieces listed per way and building (passagesListed.openings).
  const openingsByWay = [];
  for (const p of pieceList) {
    let o = openingsByWay.find((x) => x.way === p.way && x.building === p.building);
    if (!o) {
      const w = passageOf.get(p.way);
      openingsByWay.push((o = { building: p.building, way: p.way, highway: w.highway, width_m: w.width_m, width_source: w.width_source, opening_width_m: round3(w.width_m + 2 * OPENING_MARGIN_M), width_margin: `PROVISIONAL: ${OPENING_MARGIN_M} m a side (no kerb or sidewalk rule yet)`,
        clearance_m: p.clearance_m, height_source: p.height_source, piece_m: PIECE_M, pieces: 0, cut: 0, capped: 0, not_cut: {}, ceiling_m: [Infinity, -Infinity], floor_m: [Infinity, -Infinity], headroom_max_m: 0, guess: true, slab_m: SLAB_M, levels: fileBuildings.get(p.building)?.solids ? "authored opening at levels 0 to 4" : "0 and 1 only: levels 2 to 4 draw the building closed" }));
    }
    o.pieces += 1;
    if (!p.cut) {
      o.not_cut[p.why] = (o.not_cut[p.why] ?? 0) + 1;
      continue;
    }
    o.cut += 1;
    if (p.capped) o.capped += 1;
    o.ceiling_m = [Math.min(o.ceiling_m[0], p.ceiling_m), Math.max(o.ceiling_m[1], p.ceiling_m)];
    o.floor_m = [Math.min(o.floor_m[0], p.floor_m[0]), Math.max(o.floor_m[1], p.floor_m[1])];
    o.headroom_max_m = round3(Math.max(o.headroom_max_m, p.ceiling_m - p.floor_m[0]));
    // Over its guess at its piece's low end by more than OVER_GUESS_M (a
    // piece on a steep way: its ceiling over its highest ground): listed.
    const over = overGuess(p);
    if (over != null) (o.over_guess ??= []).push({ n: p.n, headroom_m: round3(p.ceiling_m - p.floor_m[0]), by_m: over, rise_m: round3(p.floor_m[1] - p.floor_m[0]) });
  }
  for (const o of openingsByWay) if (!o.cut) Object.assign(o, { ceiling_m: null, floor_m: null, headroom_max_m: null });
  // A piece left uncut because its slab will not clean: a wall across its
  // drawn way, a failure of the build (the drive check judges a vehicle
  // passage's wall too, as headroom; nothing judges a way on foot).
  const wallsAcross = wallsAcrossWays(pieceList, passageOf);
  for (const x of wallsAcross) console.log(`  fails the build: ${x.text}`);
  const authored = (key) => fileBuildings.has(key) && !fileBuildings.get(key).inferred;
  const liftedBoxes = allBuildings.filter(({ feature }) => boxOf.get(feature.source_key).lift && !authored(feature.source_key)).map(({ feature, footprint }) => ({ source_key: feature.source_key, footprint, lift: boxOf.get(feature.source_key).lift }));
  for (const { feature, footprint, drawn } of buildings) {
    // A hero, drawn from its building file, has no record (below); a look's
    // building has its record as the plain build's, drawn from T1 to T4 in
    // its look's colours (`look`, `surfaces`), its building file at T0.
    const file = fileBuildings.get(feature.source_key);
    if (file && !file.look) continue;
    // Nothing left to draw: wholly inside larger outlines (rule b), a
    // raised base its top does not stand over (rule c), or a building in
    // parts with no band (rule e); each listed.
    const banded = bandsOf.get(feature.source_key) ?? lookBandsOf.get(feature.source_key);
    if (drawn.length === 0 || (banded ? !banded.bands.length : raisedOf.get(feature.source_key)?.drawable === false)) continue;
    const [x, y] = centroid(footprint);
    const painted = file ? { look: true, surfaces: file.surfaces } : {};
    const pier = pierUnder(footprint, piers.decks);
    const record = () => {
      const box = boxOf.get(feature.source_key);
      // A building in parts (rule e): its bands, from its foot; `polys`, every band's polygons.
      if (banded) {
        const canopy = !file && drawn === footprint && canopyOf(feature, footprint, banded);
        if (!file && !canopy) roofOf(feature, footprint, { parts: true });
        const shapes = openingsOf.get(feature.source_key);
        return { pier, source_key: feature.source_key, footprint: drawn, base_elevation_m: banded.foot_m, height_m: banded.bands.at(-1).hi_m, polys: polysOf({ footprint, drawn }, banded), bands: banded.bands,
          ...(shapes ? { near: shapes } : {}), ...(canopy ? { canopy } : {}), ...painted };
      }
      // A footprint a rule changed is drawn one polygon a box (a tile's
      // building is one polygon with its holes: `polys`); an unchanged one as before.
      const changed = drawn !== footprint;
      const shapes = openingsOf.get(feature.source_key);
      const roof = file ? file.gable : roofOf(feature, footprint, { changed, openings: !!shapes, box });
      return { pier, source_key: feature.source_key, footprint: drawn, base_elevation_m: box.base_elevation_m, height_m: box.height_m, polys: polysOf({ footprint, drawn }), ...(box.raised ? { raised: true } : {}),
        ...(shapes ? { near: shapes } : {}), ...(roof ? { roof } : {}), ...painted };
    };
    const quarter = ownerAt(x, y);
    if (quarter) {
      if (!quarterRecords.has(quarter.name)) quarterRecords.set(quarter.name, []);
      quarterRecords.get(quarter.name).push(record());
    }
  }
  // Each piece's solids belong to the quarter holding its footprint's
  // centroid, shipped at levels 0 and 1 and in that cell at level 2, drawn
  // whole by whichever of them is drawn (as a building).
  const quarterPieces = new Map([...quarterSupports].map(([name, solids]) => [name, [...solids]])); // quarter name -> piece meshes
  const piecesNotShipped = []; // a cut-down build's pieces whose solids it does not ship
  for (const { ground, mesh } of pieces) {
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
    if (!quarterPieces.has(quarter.name)) quarterPieces.set(quarter.name, []);
    quarterPieces.get(quarter.name).push({ id: ground.id, ...mesh });
    console.log(`piece ${ground.id}: ${mesh.groups.reduce((n, g) => n + g.triangles.length, 0)} triangles of solids, in ${quarter.name}`);
  }
  // Each building file's solids (building-draw.mjs; docs/BUILDINGS.md, In the
  // build): one object, owned as its building's record would be, by the
  // quarter holding its outline's centroid (in a context cell: that cell):
  // its massing at level 0 in that quarter's tile, its far form at level 1 in
  // that quarter's tile and at levels 2, 3 and 4 in that quarter's cell, x2
  // and x4 tiles (kept or dropped
  // whole by its outline's area against the level's min_building_m2, as a
  // building in parts), in a context cell its far form in the x4 block's
  // context part. In the tiles' solid section after the pieces' (drawn and,
  // at level 0, collided as the same triangles), in one colour. The steps between its base and the ground drawn are listed per
  // edge, nothing moved. A look's building file is drawn at level 0 only
  // (quarterLookSolids): from T1 to T4 its building is its record's boxes in
  // the look's colours (the records above; docs/LOOKS.md, From afar).
  const quarterFileSolids = new Map(); // quarter name -> [{ key, near, far, area_m2 }] (heroes)
  const quarterLookSolids = new Map(); // quarter name -> [{ key, near }] (looks)
  const contextFileSolids = new Map(); // context cell code -> [...]
  // Detached parking shares the member owner. Its pads enter the normal
  // ground partition after grading, below roads and paths and clear of mapped water.
  const parkingAreas = [], reserved = [];
  const fileEntries = [];
  const lookEntries = [];
  const inferredEntries = [];
  const facesOf = (report) => report.faces.map((x) => ({ edge: x.edge, kind: x.kind, ...(x.streets ? { streets: x.streets } : {}), openings: report.openings.filter((o) => o.edge === x.edge).length }));
  for (const f of fileBuildings.values()) {
    const { solids } = f;
    const base = f.building.fit.base.elevation_m;
    const steps = edgeSteps(f.key, f.fit.outline, base, groundHeight, nearGridM);
    // Continue the step numbering after the outer edges. The look's
    // seen_faces and facade report retain their outer edge IDs.
    for (const court of f.fit.courtyards ?? []) {
      for (const step of edgeSteps(f.key, court, base, groundHeight, nearGridM)) {
        steps.push({ ...step, edge: `e${steps.length}` });
      }
    }
    const [x, y] = f.middle;
    const quarter = ownerAt(x, y);
    const contextCell = quarter ? null : codes.find((c) => kindOf.get(c) === "context" && (([x0, y0, x1, y1]) => x * 1000 >= x0 && x * 1000 < x1 && y * 1000 >= y0 && y * 1000 < y1)(cellRect(...cellIndex(c))));
    const item = f.look ? { key: f.key, near: solids.near } : { key: f.key, near: solids.near, far: solids.far, area_m2: area(f.drawn) };
    if (quarter) {
      const into = f.look ? quarterLookSolids : quarterFileSolids;
      if (!into.has(quarter.name)) into.set(quarter.name, []);
      into.get(quarter.name).push(item);
    } else if (contextCell) {
      if (!contextFileSolids.has(contextCell)) contextFileSolids.set(contextCell, []);
      contextFileSolids.get(contextCell).push(item);
    }
    if (quarter && f.parking?.length) {
      const roads = [...drawnRoads.flatMap(road => road.parts.flat()), ...cornerParts.flat()];
      for (const p of f.parking) {
        const shapes = [p.apron, p.footprint];
        const box = bounds([...p.apron, ...p.footprint]);
        const touches = shape => boundsOverlap(box, bounds(shape)) && shapes.some(s => area(intersect(s, shape)) > 0);
        const water = areas.find(a => a.material === "area_water" && touches(a.shape));
        if (water) throw Error(p.id + ": parking overlaps water " + water.feature.source_key);
        const other = allBuildings.find(b => b.feature.source_key !== f.key && touches(b.footprint));
        const conflict = reserved.find(q => touches(q.apron) || touches(q.footprint));
        if (other || conflict) throw Error(p.id + ": parking overlaps " + (other?.feature.source_key ?? conflict.id));
        if (p.posts.some(point => pointInMultiPolygon(point, roads))) throw Error(p.id + ": post on a mapped road or path");
        reserved.push(p);
        parkingAreas.push(...p.areas);
        if (!quarterPieces.has(quarter.name)) quarterPieces.set(quarter.name, []);
        quarterPieces.get(quarter.name).push({ ...p.mesh, source_key: f.key });
      }
    }
    const ownerCell = gridIdAt(f.middle);
    const shipped = f.look && quarter ? `level 0 in ${quarter.name}; from level 1 its record's boxes in the look's colours`
      : quarter ? `level 0 in ${quarter.name}, its far form at level 1 there and at levels 2 to 4 in its cell, x2 and x4 tiles`
      : contextCell ? `its far form in the context part of ${contextCell}'s x4 block (a context cell): build that cell in full to see it near`
        : `not shipped: its owner, grid cell ${ownerCell}, is not built here — add that cell to see it`;
    const listed = steps.filter((s) => s.listed);
    if (f.inferred) {
      inferredEntries.push({ key: f.key, from: f.inferred.from, at: worldAt(f.middle), owner: quarter?.name ?? contextCell ?? null, triangles: solids.triangles.near });
      continue;
    }
    if (f.look) {
      // A look's entry (todo.json looks): what it is dressed from, and its report (honoured, not drawn, listed, triangles).
      const report = f.generated.report;
      const lookListed = [...lookListedOf.get(f.key), ...report.listed];
      lookEntries.push({
        key: f.key, folder: f.folder, square: f.square, snapshot: f.look.key.snapshot, written: f.look.written,
        fit: { reports: f.fit.reports, members: f.members, stands_on: f.stands_on }, base_m: base, at: worldAt(f.middle), owner: quarter?.name ?? contextCell ?? null, shipped,
        // Near: its building file's; far: its record's boxes' colours, one a band (none in parts: one), as farSurfaces mixes them.
        triangles: solids.triangles, colours: { near: solids.colours.near, far: f.surfaces.map((x) => `#${x.colour.map((c) => c.toString(16).padStart(2, "0")).join("")}`) },
        // Faces: each edge's kind, the streets that make a street face, its openings (per piece in parts).
        ...(report.parts ? { pieces: report.parts.map((p) => ({ part: p.part, covers: p.covers, z: p.z, faces: facesOf(p.report) })) } : { faces: facesOf(report) }),
        honoured: report.honoured, not_drawn: report.not_drawn, listed: lookListed, requests: report.requests,
        steps: { listed_over_m: STEP_LISTED_M, edges_checked: steps.length, edges: listed.map(({ listed: _, ...s }) => s) },
        replaces: { box: f.key, parts: f.members },
      });
      console.log(`look ${f.key} (${f.folder}): dressed by its look (${f.look.written.model}, ${f.look.written.date}, catalogue ${f.look.written.catalogue}${migratedWords(f.look.written)})${report.parts ? ` in ${report.parts.length} pieces` : ""}, ${solids.triangles.near} triangles near, from afar its boxes in ${f.surfaces.length} colour${f.surfaces.length === 1 ? "" : "s"}; ${report.honoured.length} picks honoured, ${report.not_drawn.length} not drawn, ${lookListed.length} listed; ${shipped}; it replaces its box${f.members.length ? ` and its parts ${f.members.join(", ")}` : ""}`);
      for (const l of lookListed) console.log(`  ${l.part ? `${l.part}: ` : ""}${l.what}: ${l.reason}`);
      for (const r of f.fit.reports) console.log(`  ${r}`);
      console.log(`  steps between its base (${base} m) and the ground drawn along its ${steps.length} edges (todo.json looks steps; nothing moved): ${listed.length} over ${STEP_LISTED_M} m`);
      continue;
    }
    fileEntries.push({
      key: f.key, folder: f.folder, square: f.square, snapshot: f.building.key.snapshot, written: f.building.written,
      fit: { reports: f.fit.reports, members: f.members, stands_on: f.building.fit.stands_on }, base_m: base, at: worldAt(f.middle), owner: quarter?.name ?? contextCell ?? null, shipped,
      ...(f.parking?.length ? { parking: f.parking.map(p => ({
        id: p.id, posts: p.posts.length, triangles: p.mesh.groups.reduce((n,g) => n + g.triangles.length, 0),
        levels: quarter ? [0,1] : [], surfaces: p.areas.map(a => a.feature.source_key),
      })) } : {}),
      ...(f.building.lights ? { lights: f.building.lights } : {}),
      // A family hero's (docs/FAMILIES.md): its family, the photos it was judged from and its review, what it took from the family's
      // defaults, and its generated building file's hash, so a change to a family shows which members it moved.
      ...(f.member ? { family: f.member.family, ...(f.member.attachments.length ? {attachments: f.member.attachments} : {}), membership: { photos: f.member.membership.photos, reviewed: f.member.membership.reviewed }, listed: f.listed,
        generated_sha256: createHash("sha256").update(stableJson(f.parking?.length ? [f.raw, f.parking] : f.raw)).digest("hex") } : {}),
      triangles: solids.triangles, colours: solids.colours, massing: solids.massing, parts: solids.parts,
      steps: { listed_over_m: STEP_LISTED_M, edges_checked: steps.length, edges: listed.map(({ listed: _, ...s }) => s) },
      replaces: { box: f.key, parts: f.members },
    });
    console.log(f.member
      ? `member file ${f.key} (${f.folder}): drawn by the ${f.member.family.name} family, version ${f.member.family.version}${f.member.membership.reviewed ? "" : " (its membership not yet reviewed)"}, ${solids.triangles.near} triangles near, ${solids.triangles.far} far; ${f.listed.length} taken from the family's defaults; ${shipped}; it replaces its box${f.members.length ? ` and its parts ${f.members.join(", ")}` : ""}`
      : `building file ${f.key} (${f.folder}): drawn from its file, ${solids.triangles.near} triangles near, ${solids.triangles.far} far; ${shipped}; it replaces its box${f.members.length ? ` and its parts ${f.members.join(", ")}` : ""}`);
    for (const l of f.listed ?? []) console.log(`  ${l.what}: ${l.reason}`);
    for (const r of f.fit.reports) console.log(`  ${r}`);
    console.log(`  steps between its base (${base} m) and the ground drawn along its ${steps.length} edges (todo.json building_files steps; nothing moved): ${listed.length} over ${STEP_LISTED_M} m`);
    for (const s of listed) console.log(`    ${s.edge} (world ${s.from.join(", ")} to ${s.to.join(", ")}): the ground drawn ${s.ground_m.join(" to ")} m${s.gap_m > STEP_LISTED_M ? `; the base stands up to ${s.gap_m} m over it (at world ${s.gap_at.join(", ")}): open beneath the wall` : ""}${s.buried_m > STEP_LISTED_M ? `; up to ${s.buried_m} m of the wall's foot in the ground` : ""}`);
  }
  inferredEntries.sort((a, b) => compareSourceKeys(a.key, b.key));
  if (inferredEntries.length || inferredRefused.length) console.log(`buildings dressed by a guess (todo.json inferred_looks; docs/LOOKS.md, Inferred looks): ${inferredEntries.length}, ${inferredEntries.filter((e) => e.from).length} after a building near them, ${inferredEntries.filter((e) => !e.from).length} plainly by their size; ${inferredRefused.length} left as boxes, the generator refusing them`);
  // The lifted buildings listed: where each is (its outline's middle, world
  // x, z, and location), the smallest square holding its outline and the
  // cells it touches (filed as a piece is, docs/WORLD.md), its numbers and
  // the sentence; said on the console, the two kinds apart.
  const buildingsLifted = liftedBoxes.sort((a, b) => compareSourceKeys(a.source_key, b.source_key)).map(({ source_key: key, footprint, lift }) => {
    const middle = centroid(footprint);
    const outline = footprint.flatMap((polygon) => polygon[0]);
    return {
      ...liftRecord(key, lift, { at: [round3(middle[0]), round3(-middle[1])], location: locationOfPlan(projection, middle), square: squareOfPoints(projection, outline) }),
      cells: cellsTouched(projection, { rings: footprint.map((polygon) => polygon[0]) }),
    };
  });
  {
    const disagree = buildingsLifted.filter((l) => l.class === "height_and_ground_disagree");
    const lifted = buildingsLifted.length - disagree.length;
    const surveyed = disagree.filter((l) => l.height_rule === "survey").length;
    console.log(`buildings lifted so that none is buried (todo.json buildings_lifted${tree ? ", and the tree's cell lists" : ""}; the map is not changed): ${buildingsLifted.length} of the place's ${allBuildings.length} buildings (drawn by this build or not); ${disagree.length} where height and ground disagree (${disagree.filter((l) => l.tagged).length} with a height from the map: a conflict in its data; ${disagree.filter((l) => l.height_rule === "default").length} the default guess${surveyed ? `; ${surveyed} the survey's measured roof` : ""}), ${lifted} lifted with the given roof still above the ground`);
    for (const l of buildingsLifted) console.log(`  ${l.text}`);
  }

  if (parkingAreas.length) areas.unshift(...parkingAreas);
  return {
    openingsByWay, wallsAcross, quarterPieces, piecesNotShipped, quarterFileSolids, quarterLookSolids, fileEntries, lookEntries, inferredEntries, inferredRefused,
    buildingsLifted,
  };
}
