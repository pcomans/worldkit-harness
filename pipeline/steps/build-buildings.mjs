import { createHash } from "node:crypto";
import { intersect } from "../lib/booleans.mjs";
import { liftRecord } from "../lib/buildings.mjs";
import { migratedWords } from "../lib/look-file.mjs";
import { STEP_LISTED_M, edgeSteps } from "../lib/building-draw.mjs";
import { area, centroid, bounds, boundsOverlap, pointInMultiPolygon } from "../lib/geometry.mjs";
import { OPENING_MARGIN_M, PIECE_M, overGuess, wallsAcrossWays, SLAB_M } from "../lib/passages.mjs";
import { compareSourceKeys, round3, stableJson } from "../lib/util.mjs";
import { cellsTouched, locationOfPlan, squareOfPoints } from "../lib/world-tree.mjs";

/** Assign the buildings drawn from their files to quarters, and list what was drawn. */
export function buildBuildings({
  site: { projection, cellRect, cellIndex, gridIdAt, codes },
  world: { tree, kindOf, pieces = [] },
  layers: { allBuildings, areas },
  files: { fileBuildings },
  plans: { nearGridM, groundHeight },
  decks: { ownerAt, drawnRoads, cornerParts },
  shapes: {
    boxOf, worldAt, pieceList, passageOf, lookListedOf, inferredRefused: refusals, facadeForRecord,
  },
  quarterRecords,
}) {
  // The pieces listed per way and building (passagesListed.openings).
  const openingsByWay = [];
  for (const p of pieceList) {
    let o = openingsByWay.find((x) => x.way === p.way && x.building === p.building);
    if (!o) {
      const w = passageOf.get(p.way);
      openingsByWay.push((o = { building: p.building, way: p.way, highway: w.highway, width_m: w.width_m, width_source: w.width_source, opening_width_m: round3(w.width_m + 2 * OPENING_MARGIN_M), width_margin: `PROVISIONAL: ${OPENING_MARGIN_M} m a side (no kerb or sidewalk rule yet)`,
        clearance_m: p.clearance_m, height_source: p.height_source, piece_m: PIECE_M, pieces: 0, cut: 0, capped: 0, not_cut: {}, ceiling_m: [Infinity, -Infinity], floor_m: [Infinity, -Infinity], headroom_max_m: 0, guess: true, slab_m: SLAB_M, levels: fileBuildings.get(p.building)?.building?.model ? "authored opening: the solids a player meets are checked, the drawn model is not" : fileBuildings.get(p.building)?.solids ? "authored opening at levels 0 to 4" : "0 and 1 only: levels 2 to 4 draw the building closed" }));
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
  for (const { piece, ground, mesh } of pieces) {
    if (!piece.model) continue;
    const quarter = ownerAt(...centroid(ground.footprint));
    if (!quarter) continue; // A cut-down build, reported by placePieces.
    if (!quarterFileSolids.has(quarter.name)) quarterFileSolids.set(quarter.name, []);
    quarterFileSolids.get(quarter.name).push({ key: piece.id, model: piece.model, near: mesh });
  }
  const quarterLookSolids = new Map(); // quarter name -> [{ key, near }] (looks)
  const contextFileSolids = new Map(); // context cell code -> [...]
  // Detached parking shares the member owner. Its pads are painted on the
  // land's own ground (land-tiles.mjs), below roads and paths and clear of mapped water.
  const quarterPads = new Map(), quarterShelters = new Map(), reserved = [];
  const fileEntries = [];
  const lookEntries = [];
  const inferredEntries = [];
  const runtimeOf = new Map();
  const establishments = facadeForRecord && { matched: 0, placed: 0, shared: 0, skipped: [] };
  if (facadeForRecord) {
    const earlier = new Map(refusals.map(r => [r.key, r.why]));
    const byKey = new Map(allBuildings.map(b => [b.feature.source_key,b]));
    for (const [owner, records] of quarterRecords) for (const record of records) {
      const result = facadeForRecord(record);
      if (!result) continue;
      const { object, count, reason } = result, key = record.source_key;
      establishments.matched += count;
      if (!object) {
        if (count) establishments.skipped.push({ key, count, reason });
        continue;
      }
      const { facade } = object;
      const fronts = facade.volumes.flatMap(v => v.fronts);
      const shared = fronts.reduce((n,f)=> n + f.suites.length,0);
      const placed = shared + fronts.reduce((n,f)=> n + f.shops.length,0);
      if (placed !== count || runtimeOf.has(key)) throw Error(key + ": runtime tenant count or owner mismatch");
      establishments.placed += placed;
      establishments.shared += shared;
      runtimeOf.set(key, object);
      // A described building keeps its own entry with the inferred ground row.
      if (record.look) continue;
      const middle = centroid(byKey.get(key).footprint);
      inferredEntries.push({
        key, from: null, at: worldAt(middle), owner, facade, triangles: 0,
        ...(earlier.has(key) ? { earlier_refusal: earlier.get(key) } : {}),
      });
    }
    console.log(`runtime establishments on owned map records: ${establishments.placed} of ${establishments.matched}, ${establishments.shared} with shared entries`);
  }
  const inferredRefused = refusals.filter(r => !runtimeOf.has(r.key));
  const facesOf = (report) => report.faces.map((x) => ({ edge: x.edge, kind: x.kind, ...(x.streets ? { streets: x.streets } : {}), openings: report.openings.filter((o) => o.edge === x.edge).length }));
  for (const f of fileBuildings.values()) {
    if (runtimeOf.has(f.key) && !f.groundFit?.object) continue;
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
    const item = f.look ? { key: f.key, near: solids.near } : { key: f.key, near: solids.near, far: solids.far, model: solids.model, area_m2: area(f.drawn) };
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
        quarterPads.set(quarter.name, [...(quarterPads.get(quarter.name) ?? []), ...p.areas]);
        quarterShelters.set(quarter.name, [...(quarterShelters.get(quarter.name) ?? []), { ...p.mesh, source_key: f.key }]);
      }
    }
    const ownerCell = gridIdAt(f.middle);
    const shipped = f.look && quarter ? `level 0 in ${quarter.name}; from level 1 its record's boxes in the look's colours`
      : quarter ? `level 0 in ${quarter.name}, its far form at level 1 there and at levels 2 to 4 in its cell, x2 and x4 tiles`
      : contextCell ? `its far form in the context part of ${contextCell}'s x4 block (a context cell): build that cell in full to see it near`
        : `not shipped: its owner, grid cell ${ownerCell}, is not built here — add that cell to see it`;
    const listed = steps.filter((s) => s.listed);
    if (f.inferred) {
      inferredEntries.push({
        key: f.key, from: f.inferred.from, at: worldAt(f.middle), owner: quarter?.name ?? contextCell ?? null, triangles: solids.triangles.near,
        ...(f.groundFit?.object ? { inferred_ground: f.groundFit.object.facade } : {}),
      });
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
        ...(f.groundFit?.object ? { inferred_ground: f.groundFit.object.facade } : {}),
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
      : `building file ${f.key} (${f.folder}): ${solids.model ? `drawn by the landmark model ${solids.model.name}, ${solids.triangles.near} triangles to collide with` : `drawn from its file, ${solids.triangles.near} triangles near, ${solids.triangles.far} far`}; ${shipped}; it replaces its box${f.members.length ? ` and its parts ${f.members.join(", ")}` : ""}`);
    for (const l of f.listed ?? []) console.log(`  ${l.what}: ${l.reason}`);
    for (const r of f.fit.reports) console.log(`  ${r}`);
    console.log(`  steps between its base (${base} m) and the ground drawn along its ${steps.length} edges (todo.json building_files steps; nothing moved): ${listed.length} over ${STEP_LISTED_M} m`);
    for (const s of listed) console.log(`    ${s.edge} (world ${s.from.join(", ")} to ${s.to.join(", ")}): the ground drawn ${s.ground_m.join(" to ")} m${s.gap_m > STEP_LISTED_M ? `; the base stands up to ${s.gap_m} m over it (at world ${s.gap_at.join(", ")}): open beneath the wall` : ""}${s.buried_m > STEP_LISTED_M ? `; up to ${s.buried_m} m of the wall's foot in the ground` : ""}`);
  }
  inferredEntries.sort((a, b) => compareSourceKeys(a.key, b.key));
  if (inferredEntries.length || inferredRefused.length) console.log(`buildings dressed by a guess (todo.json inferred_looks; docs/LOOKS.md, Inferred looks): ${inferredEntries.length}, ${inferredEntries.filter((e) => e.from).length} after a building near them, ${inferredEntries.filter((e) => !e.from && !e.facade).length} plainly by their size, ${inferredEntries.filter(e => e.facade).length} by a runtime family; ${inferredRefused.length} left as boxes, the generator refusing them`);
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

  return {
    runtimeOf, establishments, openingsByWay, wallsAcross, quarterPads, quarterShelters, quarterFileSolids, quarterLookSolids, fileEntries, lookEntries, inferredEntries, inferredRefused,
    buildingsLifted,
  };
}
