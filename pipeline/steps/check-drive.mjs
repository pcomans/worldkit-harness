import { round3 } from "../lib/util.mjs";
import { OPENING_REACH_M, groundInRoadRoom, seeThroughClasses } from "../lib/tube.mjs";
import { borneWidths, driveCheckLines, driveCheckWith } from "../lib/drive-run.mjs";

/** Test bridge and passage clearance in the tiles just written. */
export function checkDrive({
  site: { option, out, place, projection, surface, clip, builtIds },
  layers: { passagePlan, features, structureFiles, structuresMapped, carried, outlineOf },
  plans: { deckPlan, structuresPlanned, structuresOutside, tubesPlanned },
  decks: { drawnDecks, memberReports },
}) {
  // The drive check (docs/DRIVE-CHECK.md): every drawn bridge judged from
  // the tiles just written, as the game will collide with them; listed, it
  // does not fail the build (the standalone pipeline/check-decks.mjs exits 1).
  // The drawn vehicle passages (rule d) are judged too: headroom under their
  // opening, their portals meeting the street, the ground through them.
  const passagesJudged = passagePlan.passages.filter((p) => p.status === "drawn" && p.vehicle).map((p) => ({ key: p.key, buildings: p.buildings.map((b) => b.key) }));
  // The structure files (docs/STRUCTURES.md): what each bears, and where
  // its slab hands over to another width; what lies outside this build
  // (todo.json structures). The drive check reads its widths (borneWidths).
  const structuresListing = structureFiles.length ? structureFiles.map((f) => (structuresOutside.includes(f) ? { id: f.id, folder: f.folder, square: f.code, outside_this_build: true } : {
      id: f.id, folder: f.folder, square: f.code, crosses: f.body.crosses,
      roadways: f.body.roadways.map((r) => ({ id: r.id, width_m: r.width_m, u_m: r.u_m, thickness_m: r.thickness_m, clearance_m: r.clearance_m,
        ways: carried.stretches.filter((st) => st.file.id === f.id && st.roadway.id === r.id).map((st) => ({ key: st.key, s: [round3(st.from), round3(st.to)], plan: deckPlan.decks.find((p) => p.key === st.key)?.status ?? null,
          ...(structuresPlanned.outside.has(st) ? { outside_this_build: structuresPlanned.outside.get(st).ranges, outside_why: structuresPlanned.outside.get(st).why } : {}) })) })),
      handovers: structuresPlanned.handovers.get(f.id) ?? [],
      parts: [...memberReports.get(f), ...tubesPlanned.tubes.filter((t) => t.file === f).map((t) => ({
        id: t.part.id, kind: "tube", evidence: t.evidence, along: t.frame.key, s: t.ends.map(round3), levels: t.levels.map((l) => ({ roadway: l.roadway.id, key: l.key, plan: l.plan.status })),
        openings: t.openings.map((o) => ({ id: o.id, end: o.end, s: o.s, reach_m: OPENING_REACH_M })),
        rooms: t.rooms.map((r) => ({
          id: r.id, end: r.end, levels: r.levels, along: r.line, out_m: r.opening.s, ends: r.ends,
          ...(r.wall_edits.length ? { wall_edits: r.wall_edits } : {}), ...(r.why ? { why: r.why } : {}),
        })),
        faces: t.faces.map((x) => ({ end: x.end, evidence: x.evidence, colour: x.portal.colour ?? "orange (invented)", replaces: x.portal.replaces ?? [] })),
      }))],
    })) : null;
  const driveChecked = deckPlan.decks.length || passagesJudged.length ? driveCheckWith({ out, features, structures: structuresMapped, clip, projection, surface, overrides: place.road_limits ?? {}, built: option("cells") != null ? builtIds : null,
    decks: deckPlan.decks.map((plan) => ({ key: plan.key, status: plan.status, why: plan.why ?? null, ...(plan.lists?.hidden_not_drawn && plan.parts?.length ? { lists: { hidden_not_drawn: plan.lists.hidden_not_drawn, ends: plan.lists.ends } } : {}) })), passages: passagesJudged, outlines: outlineOf, borne: borneWidths(structuresListing ?? []), seeThroughClass: seeThroughClasses(tubesPlanned.tubes, features.filter((f) => f.line?.length >= 2).map((f) => ({ key: f.source_key, line: f.line }))) }) : null;
  if (driveChecked) {
    const lines = driveCheckLines(driveChecked);
    console.log(lines.at(-1).replace(/^drive check: /u, "drive check (todo.json drive_check; does not fail the build): "));
    for (const b of driveChecked.bridges.filter((x) => x.verdict === "NOT DRAWN")) console.log(`  bridge ${b.id} (${b.cell}) not drawn: ${b.why}`);
    for (const b of driveChecked.bridges.filter((x) => x.verdict === "FAIL")) console.log(`  bridge ${b.id} (${b.cell}) FAILS ${b.criteria.join(", ")}: ${b.failures.filter((f) => !f.flag).map((f) => `${f.criterion} ${f.value} (limit ${f.limit}) at ${f.at.join(", ")}`).join("; ")}`);
    for (const p of (driveChecked.passages ?? []).filter((x) => x.verdict === "FAIL")) console.log(`  passage ${p.id} (${p.cell}) through ${p.buildings.join(", ")} FAILS ${p.criteria.join(", ")}: ${p.failures.filter((f) => !f.flag).map((f) => `${f.criterion} ${f.value} (limit ${f.limit}) at ${f.at.join(", ")}: ${f.text}`).join("; ")}`);
  }
  // The ground in a drawn road's room (the harness plan, item 2b): every
  // see-through spot outside a tube's shell fails the build, named by its
  // road (tube.mjs groundInRoadRoom; docs/DRIVE-CHECK.md, See-through).
  const groundInRoom = driveChecked ? groundInRoadRoom(driveChecked.see_through, drawnDecks.map((plan) => ({ key: plan.key, line: plan.line }))) : [];
  for (const x of groundInRoom) console.log(`  fails the build: ${x.text}`);

  return { structuresListing, driveChecked, groundInRoom };
}
