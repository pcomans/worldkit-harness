# Boolean corpus

Recorded inputs of the build's polygon operations, kept as a test suite.
They were collected on 2026-11-11 for the bake-off that chose Clipper2
(docs/VERSIONS.md, docs/LEARNINGS.md): every boolean call `npm test`, the
fuzz, the review attack scripts and a 300 m real build made, the calls of
earlier failing cells, and the arguments of every cut ground cell.

Two kinds of case, plain JSON (`{ cases: [...] }`), coordinates in metres:

- **Calls:** `{ id, op, args }`, op `intersect`, args as
  `pipeline/lib/booleans.mjs` takes them (a multipolygon's first ring is
  its outer ring, the rest holes, whichever way they turn). The full corpus
  also holds `union` and `difference` calls; the build no longer makes
  them, so `npm run corpus` skips and counts them, and the repository's
  copy has none.
- **Cells:** `{ id, i, j, g, clipPiece, layers }`, the arguments of
  `cellRegions` (ground-partition.mjs): grid cell (i, j), grid size g,
  the clip polygon's piece or null, and the layers in precedence order,
  each `{ id, polygons }` or `{ id, whole: true }`.

Each case is judged without a polygon library (`tests/corpus-check.mjs`,
built on `unionArea`), and must come out the same when run twice. A case
with no result within two minutes is a hang (the slowest takes 16 to
23 s on a busy machine, so a guard of 20 s failed once on main). Each file runs in a worker thread,
several at a time. The two kinds run different parts of the production
code:

- A call runs `intersect` (booleans.mjs) alone. Its result must have the
  area its operands give it and lie inside both.
- A cell runs `tileCellAlone` (ground-partition.mjs): `cellRegions` (the
  Clipper steps and joinCrossings), then the snap, triangulation and the
  per-cell tiling check on the cell's own hot pixels only. It does not run
  the row cuts (`cutRows`), the whole-cell path, the neighbours' hot
  pixels or the join check across cells. The cell must pass the tiling
  check, and before snapping its regions must add up to each terrain
  triangle's part of the clip polygon, not overlap, and give each layer
  the area precedence gives it.

The whole path, `partitionGround` with neighbours and the join check, is
tested by multi-cell scenarios instead (`tests/partition-scenarios.test.mjs`,
judged by `tests/partition-check.mjs`: no overlap, crack or T-junction
anywhere, and point-sampled ownership by precedence), by the fuzz
(`tests/bench/fuzz.mjs`) and by the other ground tests.

## In the repository: `tests/corpus/`

About 8 600 cases in 13 gzipped files (0.6 MB), run by `npm test`
(`tests/corpus.test.mjs`): the replayed history of failing cells, every
intersect call on which any candidate library in the bake-off was wrong,
threw or hung, the cells Clipper failed to tile at 2³⁰ units per metre
while the snap had a fixed band, and a fixed-stride sample of the rest of
each file (the bake-off's Clipper at a millimetre scale, wrong on 220 000
calls for its scale, is sampled, not kept whole). The real build's calls
are moved by whole metres so its frame does not remain, and cell layers
carry no feature ids. On 2026-11-11 the `union` and `difference` calls
(1 943, among them all four special cases: the polygon-clipping hang,
which tests/ground-partition.test.mjs keeps as a ground cell, and the
polyclip-ts throw and out-of-memory union) and 45 duplicate calls were
taken out; `make-curated.mjs` still writes them, so filter its output
the same way when rebuilding. `cells-nesting.json.gz` is not from it:
two cells, found later, where Clipper nested one piece of a region in
another as if a hole (booleans.mjs, clipPaths); keep it when rebuilding.
`cells-lost-hole.json.gz` is not from it either: one cell of the joined
place's build on the ellipsoid frame (2026-12-05; moved by whole metres,
layer ids dropped) where Clipper returned a hole of a region at the top of
its tree, not under its outer, and clipPaths kept the clockwise ring as a
polygon of its own, so two layers held one sliver (clipPaths now puts it
back as its outer's hole, polygonsOf); keep it when rebuilding.

## Outside the repository: the full corpus

The folder `overlay-corpus/`, in the lead's data folder, holds all 646 705
cases (150 MB), its own README, the bake-off results (`results/`) and
`make-curated.mjs`, which builds `tests/corpus/` from them. Run it all on
demand, for example before changing the polygon library, its settings or
the ground partition:

    npm run corpus -- <overlay-corpus folder> [--workers N] [--hang-ms N]

It took about 4 minutes on an M-series Mac with 9 workers.
