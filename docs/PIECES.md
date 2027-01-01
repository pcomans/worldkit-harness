# Hand-made pieces

The automatic ground cannot make some spots right: a tunnel's portal, a
retaining wall, a trench narrower than its mapped road, a bridge's end. The
build names each on its unsolved list (docs/GRADING.md, Unsolved spots) and
fails until the place decides it. A **piece** is one such spot made by hand:
a small declarative file kept in the world tree (docs/WORLD.md), which the
build turns into ground, solids and collision. The template carries the
mechanism and synthetic tests only; every piece is a place's own.

## Historical coordinates

Version 2 stores longitude and latitude. A version 1 piece stored local
east and south metres. Recover it with its original frame and projection
revision before computing grid ownership. The spherical projection at
`a7fb531e` predates the ellipsoid change at `2419a05e`. Using the wrong
formula changes placement even with an identical origin. Compare every
converted field against the current record before retiring any copy.

## In the world tree

A piece is a folder named by its id (lowercase letters, digits and
hyphens), in the smallest containing grid square holding its footprint
(docs/WORLD.md): `piece.json`, `evidence.json` (the public sources searched
for it), optional `notes.md` and the script that writes it. The spot it
resolves has its own folder with a piece decision, in its own square:

```
<square>/pieces/east-portal/piece.json, evidence.json, notes.md, make.mjs
<square>/spots/tunnel_mouth.w123.end/decision.json:
  { "spot": "tunnel_mouth:w123:end", "decision": "piece", "piece": "east-portal", "max_move_m": 4, "reason": "a grey-box portal", "date": "2026-11-14" }
```

The build loads every piece in the place's squares. Every piece must be
named by a piece decision, and every piece decision must name a piece in
the tree. A piece decision carries no `size_m` or `patches`; it repeats its piece's
`max_move_m` (below), and the build fails, naming the item, when the two
differ, so whoever signs the decision sees how far the piece moves the
ground. A place with pieces is built with `--grade` (the piece's ground is
laid in the graded field).

**What a footprint touches** (pieces.mjs `touchedItems`). An unsolved spot
touches a footprint when any part of its geometry lies in it, on its edge
included: its point; a bridge's ends; any point of any of its lines, for
every way of the item (each way of a wall or a bridge, a tunnel mouth's
tunnel, a road item's road, a water's outline); any of its ground past the
move limit **without the pieces**. For that the build solves the graded
field a second time, whole, with no pieces (and every mapped building),
and attributes its moves to the spots as it does with them
(build-slice.mjs, piece-spots.mjs): so a footprint over a cut and nothing
else of its spot still touches the spot, though with the piece the cut is
gone. So too a tunnel's mouth 150 m away touches a footprint its tunnel
runs through, and a footprint 0.1 m past a mouth touches it by the tunnel.

`todo.json` lists every touched spot with both its sizes:
`size_before_piece_m` (without the pieces) and `size_m` (with them). Its
`did` says what the build does, not what the piece replaced: for a spot a
piece resolves, "made by hand by the piece", the build's own text moved to
`did_without_piece`; for one a piece only overlaps, the build's text, said
to hold outside the footprint. A retaining wall a piece replaces says
"replaced by the piece", and nothing of what the piece builds.

**Every item a footprint touches is acknowledged by that piece, in exactly
one of two ways** (unsolved.mjs), or the build fails naming the item and
the piece:

1. A piece decision naming the piece: *this piece resolves the item*. It
   passes while nothing past the move limit attributed to the item lies
   outside the footprint (the item's patches and size are measured on the
   ground outside every footprint; the field reports no moves inside one,
   below), and fails, saying so, otherwise.
2. The piece file lists the item's id in `touches`: *this piece overlaps
   the item but does not change it*. The item is then judged exactly as
   any other, on the ground outside footprints: open, failing by its size,
   or accepted by the ordinary accept rules (docs/PLACE.md). An item that
   fails without the piece and not with it is the piece's doing: `touches`
   fails for it (naming both reasons), and it needs the piece's decision.

Both at once fails ("one or the other"). A piece decision naming a piece
whose footprint does not touch the item fails ("does not touch it: move
the piece or decide again"), and so does a `touches` entry for an item the
footprint does not touch, or one the build does not find ("remove it"). An
item two footprints touch is acknowledged by each: resolved by one at
most, listed in the other's `touches`. A spot the build no longer finds
makes its decision stale, which fails as any stale decision.

Some kinds a piece cannot resolve, or resolves only in part:

- `road_moved_too_far` is the fit's move of the road's own centre line,
  made before and without the piece: a piece decision on it still fails,
  saying so. List it in `touches` and accept it, or change the map.
- `ground_moved_too_far` is ground past the limit, which the field finds
  only outside footprints. One whose ground a footprint covers entirely is
  still listed, found without the pieces, with `size_m` 0 and its size
  without them: a piece decision on it passes (it does not go stale), and
  `touches` fails for it (the piece changes it). Where some of its ground
  lies outside the footprint, a piece decision fails, as for any item.
- `odd_water`: the piece owns the ground under the water's part in its
  footprint; the water is still drawn as the map's area on that ground.
  Resolve one only where the piece's ground is the water's bed or bank.
- `ground_on_stairs`, `solid_on_stairs` and `stairs_too_low`: a piece over the flight has it
  left out, so the spot is gone and a decision naming it is stale. One at
  its end alone leaves the flight as low as it was, and the decision fails.

## The piece file

Every point is `[lon, lat]` (degrees, 9 decimals: 0.11 mm), a place on the
Earth whatever frame the build plans in (version 2). The build reads each
into the place's world `x` (east) and `z` (south) with the place's
projection (pieces.mjs `readPiece`), and everything below about a piece's
shape (its widths, its faces' sides, its edge) is in those metres; a script
that makes a piece works in them and writes the file with `pieceToFile`.
Heights are absolute, in the survey's datum (metres); a face's `outline` and
`holes` are `[along, height]` in metres. A version-1 file (its points in
plan `x`, `z`) is refused by name: no reader of the old form is kept.

```json
{
  "format": "world-harness/piece", "version": 2, "id": "east-portal",
  "note": "free text",
  "footprint": [[-29.998827333, 39.998383032], [-29.998240999, 39.998383032], [-29.998240999, 39.998023706], [-29.998827333, 39.998023706]],
  "max_move_m": 4,
  "replaces": ["w456"],
  "touches": ["tunnel_mouth:w123:start"],
  "ground": [
    { "name": "trench floor", "polygon": [[-29.998710066, 39.998383032, null], [-29.998475532, 39.998383032, null], [-29.998475532, 39.998104555, 20.0], [-29.998710066, 39.998104555, 20.0]],
      "evidence": { "guess": "level with the road's end, read from the survey", "settle": "a photo along the road into the opening" } }
  ],
  "solids": [
    { "name": "wing wall", "colour": "#8c887e", "prism": { "ring": [[-29.998780426, 39.998293201], [-29.998756973, 39.998293201], [-29.998756973, 39.998113538], [-29.998780426, 39.998113538]], "bottom": 18, "top": 32 },
      "evidence": { "seen": { "source": "a street-level photo", "date": "2026-05", "shows": "a plain wall forward of the face's west end", "inferred": "its height" } } },
    { "name": "portal face", "colour": "#9a968c", "inner_colour": "#1c1c1e",
      "face": { "from": [-29.998756973, 39.998113538], "to": [-29.998428626, 39.998113538],
                "outline": [[0, 18], [6, 18], [6, 26], [22, 26], [22, 18], [28, 18], [28, 34], [0, 34]],
                "holes": [[[6, 27], [22, 27], [22, 29], [14, 32], [6, 29]]],
                "depth": 4 },
      "evidence": { "guess": "the openings' sizes from the road's width and the tunnel's two decks in the map", "settle": "a photo of the face from the trench road" } }
  ]
}
```

The example is made up (in open ocean, the tests' synthetic place's origin
at 30° W, 40° N); in its place's world `x`, `z` the footprint runs from
x = 100 to 150 m and z = 180 to 220 m. The face runs east (along z = 210)
and is 4 m deep to its south (behind it); the trench floor runs north from
1 m behind the face, under the opening, to the footprint's edge, where it
takes the build's ground. The map has a barrier, `w456`, along the face,
inside the footprint: the piece lists it in `replaces` and draws the face
instead. The tunnel's other mouth, `tunnel_mouth:w123:start`, lies far
away, but its tunnel runs through the footprint behind the face: the piece
lists it in `touches`. Its floor lies at most 4 m under the survey
(`max_move_m`).

- `footprint`: one ring, at least 1 m wide (below). Inside it the piece
  owns the ground. Two pieces' footprints may touch but not overlap (the
  build fails, naming both).
- `max_move_m`: required, at least 0. The largest move off the survey the
  author intends the piece's ground to make anywhere in the footprint.
  The build fails when the largest actual move there exceeds it by more
  than `MOVE_TOLERANCE_M` = 0.01 m (the field keeps heights in single
  precision), naming where; `todo.json` (`pieces[].inside`) shows the
  declared, the actual and the gap between (`max_move_spare_m`). Each of
  its piece decisions repeats it.
- `touches`: the ids of the unsolved spots the footprint touches but the
  piece does not resolve (above). Optional when there are none.
- `replaces`: the map keys (`w…`) of the barriers and buildings the
  footprint holds, which the piece draws instead (below, What it
  replaces). Optional when it holds none.
- `under`: the map keys of the buildings the footprint holds that stay,
  standing on the piece's ground. For ground that is wrong up to a wall and
  beneath it, as a filled dig beside a tower. A box stands on the piece's
  ground; a building file keeps the base its author gave it.
- `ground`: patches, each a polygon of `[lon, lat, height]` corners inside the
  footprint (on its edge within 5 mm counts). A height of `null` is the
  build's own ground at that corner: the survey, or a graded road's or a
  water's ground, with the brush, as the build makes it without the piece.
  Between its corners a patch's height is the corners' mean value
  interpolation (pieces.mjs `patchHeight`): straight along each edge, a
  plane wherever the corners lie on one, smooth between, whatever the
  polygon's shape. Where patches overlap the first wins. Inside the
  footprint and off every patch the ground is the survey.
- `evidence` on every ground patch and every solid: what a photo showed of
  it, `{ "seen": { "source", "date", "shows" } }` (with `"inferred"` and
  `"settle"` together where some of its shape is inferred), or that it
  is a guess, `{ "guess": "why, and from what", "settle": "what a photo
  would have to show" }` (docs/WORLD.md, Photo evidence). The piece file
  takes it on any piece; the build fails on a piece in the tree with a
  part that has neither.
- `solids`: each `prism` (a plan ring, `bottom`, and `top` as one height or
  one per corner: a sloped top) or `face` (a vertical slab: a plan line
  `from` → `to`, an `outline` of `[along, height]` points, `along` in
  metres from `from`, optional `holes`, and a `depth` in metres to the
  right of `from` → `to` seen from above, that is into (−dz, dx) for the
  direction (dx, dz)). An opening that reaches the ground is a notch in the
  outline, not a hole. `colour` is `"#rrggbb"`; `inner_colour` colours a
  hole's sides. Unknown fields are rejected. A prism with a top per
  corner is a sloped wall; its corners need not lie on one plane (its top
  is triangulated between them).
- Every ring (the footprint, each patch's polygon, each prism's ring,
  each face's outline and holes) must be a simple polygon: no two corners
  in a row closer than `MIN_CORNER_M` = 5 cm (a corner repeated: a patch's
  height between them would divide by nothing), no edge turning straight
  back, no two edges crossing or touching but at the corner they share,
  and no narrower than `MIN_WIDTH_M` (the least distance from a corner to
  an edge it is not on): a footprint 1 m (narrower, it owns a field vertex
  or two across), a patch or a hole 0.1 m, a prism's ring or a face's
  outline 0.2 m, and a face's `depth` 0.2 m too (thinner is a sheet, not a
  wall). A face's holes lie inside its outline without touching it, and
  apart from each other. Every solid stands inside the footprint in plan
  (outside it by no more than 2 cm² per metre of its outline). The build
  fails naming the piece and the shape. Every height the piece's ground
  takes must be a number, or the build fails naming where.

A person reads the file and diffs it; an agent writes it. A small script
beside it that writes it from a few measured numbers (a frame along the
portal's face, the floor's level) is the place's own and optional.

## The ground (ground-field.mjs)

These ownership and join checks apply to the graded field. A later
[mapped wall fit](MAPPED_WALLS.md) can reshape the emitted ground inside
a footprint. The build reports those overlaps in `walls.json`.

Every field vertex inside a footprint is the piece's: before the brush, a
road's or a water's anchor there gives way, and the brush neither starts
from such a vertex nor passes through it (it goes round, as round a
building, but without a building's hold to the survey). After the brush
each takes its patch's height, or the survey off the patches; a null corner
reads the field's move just outside the footprint (its non-piece vertices
within two cells, weighed by 1 / d²) added to the survey at the corner. So
the cut a road's end made into the hill over a portal disappears, rather
than being hidden: nothing inside the footprint is graded or blended, and
nothing outside is blended from inside it.

Every level that reads the field draws the piece's ground: levels 0, 1 and
2 on the field, levels 3 and 4 on its coarse version at the survey's
vertices. **Large moves** (docs/GRADING.md) ignore the vertices inside a
footprint: an authored floor several metres under a smeared survey is the
piece's, not a cut. Ground outside the footprint is measured and fails as
before.

**The join.** The field is one surface, so the piece's ground and the
build's meet without a hole; what can go wrong is a step. Across every
field cell of the footprint's edge, its sides and its diagonals, the build
compares the piece's move off the survey with the move beside it. The
limit is a slope, `JOIN_SLOPE` = 0.3 (pieces.mjs): the moves may differ by
0.3 m per metre of the cell edge (0.15 m across a side of a 0.5 m field's
cell, 0.21 m across its diagonal; half that on a 0.25 m field), so it
means the same at any field resolution. It bounds the piece's deviation
from the survey's own step, not the step: the survey is the same on both
sides of the cell, so a footprint edge on a real survey cliff keeps the
cliff and passes. Past it the build fails, naming the piece, the step, its
slope, where and what the ground beside it is.

The brush outside a footprint is the build's, as without the piece: it is
not held towards the footprint. Where a footprint's edge crosses a road's
brush (or its anchors) and the piece keeps the survey there, the piece's
ground does not meet the build's, and the join fails, naming where: a
piece meets the ground round it with patches whose corners on that edge
are null (every metre or so), taking the build's ground there. (One round
held the brush down towards such an edge instead; that moved the step out
to the road's edge, where no check saw it, and was undone.)

**Inside the footprint.** For each piece the build log and `todo.json`
(`pieces[].inside`) give its declared `max_move_m` and its ground's
largest actual move off the survey inside the footprint and where (past
the declared, the build fails), and the steepest step between neighbouring
field vertices inside it (sides and diagonals) as a slope and where.

A step the piece makes itself fails the build: steeper than `STEP_SLOPE` =
1 (1 in 1, 45°: about the steepest loose ground stands, four times the
brush's 1 in 4) and steeper than the survey's own step between the same
two vertices, unless one of the piece's solids hides it (pieces.mjs
`hides`). A solid hides a step only where its plan holds the whole step:
both of its field vertices and seven points evenly between them (6 cm
apart on a 0.5 m field's side, under the narrowest hole a face may have),
so it is at least as thick as the step is long (a field cell, 0.5 m on
the usual field; a solid thinner than that cannot hide it) and a hole,
notch, slot or inside corner between the vertices hides nothing; and where,
over each of those points, it fills from at or below the step's low side
to at or above its high side (a prism from its `bottom` to its
`top` there, a sloped top read where the step is; a face where its
outline, less its holes and notches, spans that height at that `along`).
So a pit, a spike or a plateau ramped steeply inside the footprint fails,
naming the slope and where; a buried, floating or paper-thin solid hides
nothing; the survey's own cliffs kept inside the footprint pass.

**A solid's heights** are checked against the piece's ground under it
(the field's vertices in its plan, or the one at its first corner when its
plan holds none): its bottom no more than `SOLID_BELOW_M` = 30 m under the
lowest (a foundation deeper is no grey box's), its top no more than
`SOLID_ABOVE_M` = 50 m over the highest (a portal stands 15 m over its
floor, a deck 10 m over a road), and its top above the lowest (not wholly
under the ground, drawn where no one sees it). These two bounds are
chosen values, not measured ones; past them the build fails, naming the
solid, rather than flagging it.

**What is not bounded.** Within `max_move_m` and 1 in 1, the piece's ground
may take any shape: a 30 m deep pit with 0.99 sides passes if the piece
declares 30 m. Solids are not checked against each other (they may
overlap), nor for being reachable, drivable or sensible beyond their
shapes and heights above; a solid may stand where no step needs hiding. The
ground outside the footprint is the build's and is measured as everywhere
else. What a piece draws is checked against the map only through
`replaces` and `touches`: nothing checks that its walls stand where the
map's do.

## What it replaces

A footprint does not remove what the map puts in it by itself. The build
lists the barriers whose line has a stretch (a centimetre or more) inside
a footprint and the buildings whose footprint overlaps one; each must be
in the piece's `replaces` (a building that stays, in `under` instead), and
every key there must be one of them. Either
way round the build fails, naming the piece and the key (pieces.mjs
`pieceReplacements`). A replaced building is left out whole, a replaced
barrier's stretch inside the footprint is cut out (the rest of its line is
drawn as before): the piece draws what stands there (a mapped retaining
wall along a portal's face would otherwise stand across its opening). A
retaining wall a piece replaces says so in its item's `did` in `todo.json`
(not drawn as the map's line there, made by hand in the piece's
footprint).

## A Blender landmark on a piece

Use the [landmark library](STRUCTURE_MODELS.md#landmarks) for the drawing.
A piece can name one model for all its solids.

```json
"model": { "name": "stone-gate", "position": [-29.9985, 39.9982, 18], "heading_deg": 25 }
```

The anchor is longitude, latitude and absolute elevation in metres, inside
the footprint. Heading is clockwise from north for the model's forward
axis (Blender +Y), in [0, 360). At zero its X points east. The model uses
the same four levels, distance rules and library index as a building.
The tile of the footprint centroid owns it at each level. With a model,
`solids` are required and serve only as the finest collision and the
existing ground and support checks. Match them to the Blender collision
mesh. Colours do not paint the model.

A finished-world update can substitute a model where the old solids
match exactly once in all three drawn tiles, or replace a landmark that
stands as recorded. Keep the footprint, ground inputs and vertical extent
unchanged. The update requires no patches and zero allowed ground movement.
Check the actual seats, ground and clearances in the finished world. An
update does not run the build's field and deck support checks.

If a supporting structure also drew a duplicate envelope, remove its
redundant bar paths in the structure source. The updater handles only
pure deletions of straight vertical or transverse bars at one station
on a straight segment. The roadways must be unchanged. Every old painted
face has to match uniquely after clipping across all tiles and levels.
A failed match stops the update. Other structure edits remain pending.
The finished record tracks applied removals by structure file and places
commit in `updated.member_sources` so a later update cannot remove them twice.

## The solids (pieces.mjs `pieceMesh`)

Without a model, the solids supply both drawing and collision.

Prisms and faces become triangles, counter-clockwise seen from outside (a
closed solid's signed volume is its volume), grouped by colour. They ship
in the tile of the quarter holding the footprint's centroid at levels 0
and 1, and in that cell's tile at level 2, drawn whole by whichever of them
is drawn, as a building is. Levels 3 and 4 draw only the piece's ground:
a few hundred triangles of grey box at 900 m are a pixel or two, and a
coarse tile cannot hold a solid that crosses its skirts honestly. The game
draws them flat-shaded with their colours and, at level 0,
collides with the very same triangles (a concave shape, both faces), so
what collides is what is drawn.

Tile format: the world tree's `pieces` mesh node (docs/TILES3D_FORMAT.md). It carries the building files' solids too (docs/BUILDINGS.md,
In the build): the game draws and collides them alike and cannot tell them
apart.

## Tests

`tests/pieces.test.mjs` (synthetic): solids closed and facing out (a
sloped top per corner too); a road ending square against a hill cuts it
past the limit without a piece, and with one the footprint holds the
piece's heights and the survey, no patch, no large move; a footprint that
misses the cut leaves it found outside; a patch whose corners lie on a
plane makes that plane; the join named when a floor's edge stands over the
ground beside it; a piece decision holding, failing outside, failing when
the footprint no longer touches the item, stale; the place's and the piece
file's checks; the tile's section read back. Since the first review: what
a footprint touches (points, ends, every way's line, ground past the
limit; a footprint 0.1 m past a mouth); every touched item acknowledged
(neither way, both, another piece's decision, two footprints, a `touches`
entry for an item not touched or not found, a road the fit moves too far
listed and accepted); a piece decision's `max_move_m` against its piece's;
what a piece replaces; the ground inside (a 20 m pit, a 5 m plateau ramped
8 in 1, a spike beside a pit, all failing; a 30 m pit with 0.99 sides and
a floor typed 20 m low, caught by `max_move_m`; the survey's own cliff
kept; the floor cut into a hill failing without walls, passing with them);
what hides a step (buried, floating, too low, too thin, a sloped top, a
face's notch); slivers and stray solids; solids' heights against the
ground; `STEP_SLOPE` at 0.9 and 1.5 and a ramp running diagonally;
`JOIN_SLOPE` in numbers on two field resolutions and across a diagonal;
a repeated corner and its NaN; self-intersecting shapes; overlapping
footprints; a null corner's read; which side a face's depth lies on. Since
the third review: the floor fixture's seam beside the road's brush named
by the join at 0.3, and the floor meeting the ground with null aprons
there; a footprint 1, 2 and 4 m beside an embanked road flagged by its
join and no cliff left at the road's edge; a footprint over a spot's cut
alone touching it by its ground without the piece; a spot the piece
changes refused in `touches`; a covered ground_moved_too_far decided by
the piece; a solid's heights read against the piece's ground, not the
survey; a hole, notch, slot or inside corner between a step's ends hiding
nothing; and the wiring as build-slice.mjs runs it (piece-spots.mjs:
geometry with every way and the ground without the piece,
acknowledgements, decisions against the piece file, both sizes and the
texts, the verdict).

A piece's folder in the world tree, its evidence labels and photos
needed: `tests/world-tree.test.mjs`; a piece in a tree built end to end by
build-slice.mjs: `tests/world-build.test.mjs` (docs/WORLD.md, Tests).

Drive at a new piece yourself, at 5 and at 15 m/s, head on and at a slant:
no test here does. The car must not fall through it, be thrown up, turn over
or pass the face it meets.

## What a piece cannot do yet

- **Overhangs and decks.** The ground is one height per point: a piece
  cannot put ground over ground. A bridge's deck over a road, an
  overpass, a tunnel's own floor under its hill: the piece's solids can
  stand there (a deck is a prism, its top drivable), but the field under
  them stays one surface, so the road under a deck is the field, and a
  tunnel stub's floor is the field with the hill over it drawn by a solid
  (a lid following the survey), not by the ground.
- **No materials, no textures**: flat colours per solid (a building file's
  part may name a textured swatch: docs/BUILDINGS.md, Colours; a piece
  file's solids may not).
- **Far levels** draw the ground only (above).
- **Stairs or ramps on solids** collide as drawn, but the car's start and
  the drive legs know nothing of them.
- **A piece across a quarter's border** ships whole in one quarter's tile;
  it collides only while that quarter's level 0 is built (within 160 m of
  the player, as a building).
