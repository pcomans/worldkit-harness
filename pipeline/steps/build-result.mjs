import { buildVerdict } from "../lib/build-verdict.mjs";

/** Apply the full or partial build verdict without changing the checks. */
export function buildResult({
  site: { option },
  world: { tree, decisions },
  layers: { roadTypeFailures, widthFailures },
  terrain: { graded },
  decks: { deckConflicts },
  buildings: { wallsAcross },
  boxes: { onNothing },
  writer: { beyondBound },
  roadChecks: { gate },
  issues: { maxMove },
  review: { piecesHold, spots, pieceReports, elsewhere, unchecked, worldFailures },
  drive: { groundInRoom },
  stats: { checked },
}) {
  // The exit status (build-verdict.mjs): 1 when anything above fails the build.
  for (const p of pieceReports) for (const why of p.failing ?? []) console.log(`  fails the build: the piece ${p.id}: ${why}`);
  for (const why of [...roadTypeFailures, ...widthFailures]) console.log(`  fails the build: ${why}`);
  const verdict = buildVerdict({ items: spots, roads: [...roadTypeFailures, ...widthFailures, ...deckConflicts.map((x) => x.text), ...wallsAcross.map((x) => x.text), ...groundInRoom.map((x) => x.text)], boxes: onNothing.map((b) => b.text), tiles: beyondBound, decisions, maxMove, graded: graded != null, checked, gate, pieces: piecesHold, pieceReports, world: worldFailures, unchecked, elsewhere, folders: Object.fromEntries([...(tree?.spotFolders ?? [])].map(([id, f]) => [id, f.folder])) });
  const { failures } = verdict;
  // A cut-down build: every failure in two groups, both always printed; it
  // exits non-zero only for those in the cells built. A full build fails on all.
  if (option("cells") != null) {
    console.log(`in the cells built: ${failures.length} failure${failures.length === 1 ? "" : "s"}${failures.length ? ":" : ""}`);
    for (const why of failures) console.log(`  ${why}`);
    console.log(`elsewhere in the place (not built here; a full build fails on these): ${verdict.elsewhere.length} failure${verdict.elsewhere.length === 1 ? "" : "s"}${verdict.elsewhere.length ? ":" : ""}`);
    for (const why of verdict.elsewhere) console.log(`  ${why}`);
  }
  if (failures.length > 0) {
    console.log(`the build fails: ${failures.length} reason${failures.length === 1 ? "" : "s"}${option("cells") != null ? " in the cells built" : ""} (above)`);
  }
  return verdict;
}
