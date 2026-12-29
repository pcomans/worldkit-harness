# Building files

**Hand-authored WorldKit geometry is deprecated. Do not use it for new
content.** [Author models in Blender](../AGENTS.md#model-in-blender).
This document describes the supported building file for existing content.
The build reads its geometry in place of the map-derived box and the map
parts inside the outline.

What exists (2026-11-26): the reader and validator, the fit check, and the
massing generator with its two solid checks (pure, `building-file.mjs`,
`building-massing.mjs`, `solid-checks.mjs`), and the build drawing a
building from its file at all five levels, in its file's colours (In the
build and Colours, below; `building-draw.mjs`, `build-slice.mjs`).

## Building fidelity

[Refining a block](REFINING.md#refining-a-block) explains how to choose
the source for a building and check it in the finished world.

| Approach | How it is made | Place input | Build count |
|---|---|---|---|
| Decorated | General-purpose procedural renderer | `look.json` | `configured` |
| Family hero | A family in the harness, run by the build ([FAMILIES.md](FAMILIES.md)) | `member.json` | `family_hero` |
| Unique hero | Individually modelled | `building.json` | `unique_hero` |

A catalogue family describes a look. A building family constructs the
distinctive geometry that repeats across sites. A useful test is what
changes between two examples. Two shelters can share forked braces, round
columns and a thin cover while differing in bay count, outline, ground and
roof slope. A landmark can reuse those same parts inside a unique
composition.

The family belongs in the harness; each member's config, fit and evidence
stay with the place, in its member file. The build runs the family and
draws the building file it returns as a unique hero's
([FAMILIES.md](FAMILIES.md)).

A deprecated builder from before families still writes a `building.json` per
building when it is authored; its buildings count as unique heroes until
it becomes a family (FAMILIES.md, The port, step 5). The
[forked shelter builder](../tools/lib/forked-shelter.mjs) is that one. Its [tests](../tests/forked-shelter.test.mjs) show a scalloped
two-bay roof and a rotated three-bay roof with separate footing elevations.
The builder takes a plan ring in metres, absolute elevations, a flat or
single-slope roof and the instance record. Its return value is the building
file, ready for the standard reader and fit check.

Two-storey town-house rows are the [housing family](../pipeline/families/housing.mjs)
(FAMILIES.md, What exists).

Check the differences most likely to break reuse. For the shelters, compare
short and long spans, follow the measured roof plane, check each foot against
local ground and keep paths clear. Inspect the built result against dated
photos up close and at a distance. A good fit on one site says little about
an obstructed neighbour.

## Two artefacts, not copies

Decided by the owner on the lead's proposal, 2026-11-26 ("Yes, adopt it"),
after the earlier project's account (LEARNINGS.md, Structured building data
fails where it cannot own form):

- The **description**: dated prose written from the photos (the detailed-content skill, Describe before
  building), with the footprint and the survey's heights given to it as numbers. It is an
  input, like a photo: kept with the place, replaced whole by a new dated
  description when the building is described again, and never edited to
  match the build.
- The **building file**: written by a modeller from the description, the
  photos, the plan view and the measured numbers (the footprint, the
  survey's heights), with a short evidence note per object.

Nothing renders one from the other. Review is against the photos and the
description, never against text rendered from the file; where the photos
show the description wrong, the file follows the photos and the description
stays as dated. A better model later rewrites the file whole.

## Rules

1. **The file owns form**: volumes and plan (later roofs). It is not
   decoration on a fixed block. Any geometry can be given (a solid); the
   named shapes are conveniences on top of it, never the limit, and one file
   mixes them freely (the owner, 2026-11-26).
2. **Heights hang on a measured base**: every height is metres above the
   stored base elevation (a number with its source, such as a surveyed deck),
   never above a floor recomputed at build time (measured: a recomputed floor
   moved 4 m between two builds of one building). Where the built ground under
   the footprint differs from the base, the difference is listed as a step
   per edge (In the build, Steps); the base is never moved.
3. **Every number has an evidence mark** from a closed set (below); a file
   with an unmarked number is refused. Unknown values do not block: a `guess`
   is allowed and carried to the output. The generator invents no value.
   One exception: a `swatch` carries no mark (it is a name, not a number).
   It is the look, part of the artist's rendition (Colours), not a
   measurement of shape: marks tell measured shape from invented shape and
   decide a triangle's state, which a look does not change.
4. **The fit record** keys the file by map id and the map snapshot's date and
   stores what it was fitted to; the fit check compares it with the map's
   current geometry. It lists no cells and holds no world coordinates.
5. **One frame** per file, bound to the footprint.
6. **One version is read**; an unknown field is refused (fail closed); new
   capabilities arrive as opt-in fields in later versions; whatever in a file
   the generator does not draw, it reports: nothing is silently dropped.
7. **Nothing place-specific** in harness code, tests or fixtures.

## The format, version 1

A made-up example. tests/building-file.test.mjs reads it from this page
and checks that it is valid, fits the made-up block of
tests/fixtures/building-files.mjs and draws as one closed massing in the
swatches it gives each part (the finial's `tip` its triangles 2 to 5); that
fixture file holds the same block with other volumes (no gallery or
finial), and files of other kinds:

```json
{ "format": "worldkit/building", "version": 1,
  "key": { "map_id": "w900100", "snapshot": "2026-01-15" },
  "written": { "model": "<model id>", "date": "2026-01-20", "description": "description of w900100, revision 1" },
  "fit": { "outline": { "lengths_m": [45, 8, 30, 8, 45, 20, 120, 20], "turns_deg": [90, -90, 90, 90, -90, 90, 90, 90], "e0_bearing_deg": 60, "ev": "measured: the map's outline" },
           "members": ["w900101", "w900102"], "stands_on": "ground",
           "base": { "elevation_m": 12.5, "ev": "measured: survey ground along the front" } },
  "frame": { "origin": "e0.start", "u_along": ["e0", "e4"] },
  "volumes": [
    { "id": "range", "kind": "prism", "plan": { "footprint": { "u": [null, null], "v": [0, null] } }, "z": [0, 9], "swatch": "stone_terracotta.2", "ev": "measured: survey roof" },
    { "id": "gallery", "kind": "prism", "plan": { "polygon": [[10, 20], [40, 20], [40, 21.2], [10, 21.2]] }, "z": [3, 6], "ev": "guess: only its roof is seen" },
    { "id": "tower", "kind": "stack", "centre": [60, 10], "swatch": "stone_terracotta.1", "ev": "measured: the map part's centre",
      "stages": [ { "id": "shaft", "plan": { "rect": [10, 10] }, "z": [0, 30], "ev": "measured: map part and survey" },
                  { "id": "cornice", "plan": { "rect": [12, 12] }, "z": [30, 31], "ev": "seen: p1", "ev_by": { "plan": "inferred: from the shaft's width in p1" } },
                  { "id": "lantern", "plan": { "round": 5 }, "z": [31, 35], "swatch": "painted_smooth.9", "ev": "seen: p2" } ] },
    { "id": "finial", "kind": "solid", "swatch": "metal_sheet.3", "parts": [ { "id": "tip", "swatch": "glass.3", "ranges": [[2, 4]] } ],
      "ev": "seen: p3", "ev_by": { "vertices.4.2": "guess: its tip is out of frame" },
      "vertices": [[100, 9, 9], [102, 9, 9], [102, 11, 9], [100, 11, 9], [101, 10, 10.5]],
      "triangles": [[0, 2, 1], [0, 3, 2], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]] } ] }
```

| Field | Holds |
|---|---|
| `format`, `version` | `"worldkit/building"`, `1`; any other version is refused by number |
| `key` | `map_id` of the outline, `snapshot`: the date of the map snapshot it was fitted to |
| `written` | the `model` that wrote it, the `date`, and `description`: a reference to the description it was written from |
| `fit` | the fit record (below) |
| `frame` | `origin`: an edge's start (`"e<k>.start"`); `u_along`: the edges u runs along |
| `volumes` | prisms and stacks (named shapes, drawn together as one solid) and solids (any closed mesh, drawn as given), freely mixed; each may name a palette `swatch`, a stage too, a solid also named triangle ranges (`parts`; Colours, below) |
| `landscape` | optional [planted or paved surfaces and asset anchors](STRUCTURE_MODELS.md#terraces-and-roof-gardens) on a landmark |
| `lights` | optional nonempty array of architectural lights in the same frame as the volumes |
| `model` | optional: the landmark model in the asset library that draws the building; the volumes are then only what a player collides with ([Landmarks](STRUCTURE_MODELS.md#landmarks)) |

Edges are named `e0` … `e<n-1>` in the file's own order of the outline: edge k
runs from vertex k to vertex k + 1.

### Architectural lights

An example fixture in the building's `lights` array

```json
{ "at": [6, 4, 3.8], "rgb": [255, 232, 210], "energy": 6, "range_m": 7,
  "cone_deg": 55, "ev": "inferred: downlight centred under the canopy" }
```

`at` is [u, v, height above the building base] in metres, in the same frame
as a solid vertex. Supply three sRGB bytes, a positive unitless energy and a
range. A cone half-angle strictly between 0 and 90 degrees makes a downward
spot. Omit `cone_deg` for an omnidirectional light. Mark all numbers with
`ev` or `ev_by` as for a volume. Place the source outside the fixture's
solid. Model its visible housing separately in the existing volumes.

The near tile owns these unshadowed lights. Use short ranges to limit spill
through walls. Lights fade from 50 to 80 m from the camera and disappear
when the near mesh is replaced. The building report lists the authored
fixtures and their evidence. A building without lights adds no light nodes.

### Evidence marks

Each number resolves to one of `measured`, `seen`, `inferred`, `plain` (a
stated zero-detail default that draws nothing extra), `guess`. They are
written `"<mark>: <note>"`; the note says what the value rests on and is
required. An object's `ev` covers every number in it; `ev_by` gives a mark by
path within the object (`"z.1"`, `"plan.rect"`, `"plan"`), the longest path
covering a number winning. Numbers in the fit record, the base, each volume
and each stage are marked; a stage is marked on its own, not by its stack. A
number no entry covers is refused, naming its path, and so is an `ev_by` path
covering no number.

The marks are short evidence notes: they let a later model redo the
building and a reviewer see what was seen and what was estimated. They
decide no colour. A building file is an artist's rendition (an agent or a
person modelling from photos), understood as one and drawn in normal
colours with no fill-in marking; the fill-in colour is for the measured-world
layer, what the build reshapes, moves or adds by rule (AGENTS.md, Guardrails). The owner (2026-11-26): "once an artist starts modeling a
building, like we know this is an artist artistic rendition of the building.
The orange is much more about ground that we model, fences that we move."
The same holds for a rule dressing a building by type (REFINING.md, The plan
for buildings).

On a building modelled from dated photos, an unseen dimension of something
the photos do show (a recess's depth, a pier's width behind a column) is a
reasoned estimate, marked `inferred` with its basis; the owner: "a
reasonable guess is enough", and a value read off a photo to within about
30 cm counts as known "with the range stated" (2026-11-26). `guess` is for a
value with no evidence at all; no feature the photos do not show is added
to a side they show; a side they do not show gets detail by rule, marked
`guess` (AGENTS.md, Guardrails).

The generator still computes a state per triangle, `measured` or
`invented`: the weakest mark of the values it rests on (the base elevation
and every number of each part, a prism or a stage with its stack's own
numbers, that decides the face: the parts filling the space on the inner
side of a wall, or below a top, or above an underside); `guess` and a
`plain` value other than 0 (a default that adds shape, also reported) are
invented, `measured`, `seen` and `inferred` measured. Nothing draws that
state for building files (Known limits, below). A map building's massing is
the measured-world layer: its default height guess is invented (SHAPES.md,
Buildings: parts, `height_state`).

### The fit record and the fit check

`fit.outline` stores each edge's length (`lengths_m`), the turn at its
start, from the edge before, counter-clockwise positive (`turns_deg`; they
must add up to ±360°), and `e0_bearing_deg`, the direction e0 runs,
clockwise from north in the build's plan frame (0 up to 360). A bearing is a
direction, not a world coordinate (decided by the lead, 2026-11-26). It was
added before anything reached main, so the format stays version 1; a file
without it is refused. `fit.members` names every map member the file takes
over; `fit.stands_on` is `"ground"` or the map id of what it stands on (a
pier); `fit.base` is the base elevation and its mark.

A courtyard building file, authored or generated from a look, carries `fit.courtyards`
(see [Courtyards in the look build](LOOKS.md#in-the-build-wiring-step-w1)).
Its offsets share the measured outline mark. The fit check takes the map's
open inner rings in `now.courtyards` and the solid check refuses a volume
covering a court. Each file fits one polygon, including all its inner rings.

The lengths are in the build's plan frame, true only at the place's origin
(`pipeline/lib/projection.mjs`, on the WGS84 ellipsoid since 2026-12-05:
east-west lengths off by about tan|lat0|·Δnorth/M away from the origin's
parallel, at 37.8° up to 852 ppm 10 km north or south): take them from the map's outline through
the place's projection (`createProjection(origin).toPlan`), never from a map tool
or a formula of one's own (docs/LEARNINGS.md, Lengths in the plan frame are
not true metres). Measured 2026-11-26, on the old sphere frame: a real file recorded in true metres failed the fit
by 7.3 and 7.6 cm on its two 48 m edges. A place's files are fitted in its
own origin's frame: a building file shared by two places of different
origins must fit in both.

The fit check (`fitCheck`, a pure function of the file and what the map holds
now: the outline's ring in plan metres, the members, what it stands on)
compares geometry, never the map object's version (measured: 7 of 10 real
geometry changes kept their version). Tolerances: 0.05 m on an edge's length,
0.5° on a turn. Outlines are rounded to the millimetre in the place's frame,
which alone can turn a wall of a few centimetres by more than that between two
origins. So where no start matches, each turn beside a short wall (one under
about 0.3 m, or two in a row under about 0.65 m) may differ by what that
rounding can turn it, 2.9° beside a wall of 5.7 cm. Among the starts and directions whose edges and turns
match, the one whose e0 runs within 20° of the recorded bearing is taken: so
a rectangle or square whose map ring starts at another corner is drawn the
right way round, never turned by a symmetry. The bearing's tolerance must
stay well under 45°: on a shape symmetric under a quarter turn, a map that
turns it by more than 90° less the tolerance puts a neighbouring start
within the tolerance, taken as a re-index, not stale (at 20°, a square
turned by more than 70°); at 45° any turn past 45° would be taken so.

| The map now | Result |
|---|---|
| the same outline | fits |
| another start vertex, or the other direction, of the same shape | fits; reported; the outline is handed on in the file's order |
| a vertex within 0.05 m of an edge's line (inserted on a straight edge) | fits; reported, and taken as part of that edge |
| a symmetric shape, re-indexed | fits at the start whose e0 runs at the recorded bearing; reported when that is not the map's own start |
| the shape matches, but no start's e0 runs within 20° of the bearing | stale |
| two or more starts' e0 run within 20° of the bearing (a shape symmetric under a turn under 40°) | fits only if exactly one of those starts agrees in every edge length, turn and e0 bearing within the rounding of both plans and the recorded measurements, with inserted points on their edges to map precision. Otherwise stale |
| the ring given with its closing point repeated | refused as malformed input, not checked |
| an edge or turn outside the tolerance; another edge count | stale, naming each edge and both values |
| a member the file names is gone | stale, naming it |
| a new member inside the outline | fits; reported: the file replaces everything inside its outline |
| it stands on something else; another map id | stale |
| a newer snapshot, the same geometry | fits; reported |

A stale file fails the check, naming the building and what changed (the
owner's choice: failing first). There is no fallback to the map's box.

### The frame

The origin is the named vertex; u is the direction of the sum of the named
edges (a length-weighted mean), each within 5° of the first named; v is u
turned a quarter counter-clockwise (inward along a counter-clockwise
outline). Plans are in (u, v) metres; heights `z` in metres above the base.

### Volumes

- **prism**: `plan` is either `polygon`, a simple ring in the frame (corners at
  least 5 cm apart, as pieces' rings), or `footprint` with `u` and `v` bounds
  `[low, high]` (`null`: no bound), the footprint clipped to them. `z` is
  `[bottom, top]`; a bottom above 0 is raised, with open air beneath. Both
  exist because they behave differently when the map changes within the fit
  tolerance: a clip follows the map's outline wherever it is drawn (its walls
  are the map's), a polygon stays where the file put it (for what the map
  does not draw: a gallery, an attic set back).
- **stack**: a `centre` in the frame and ordered `stages`, each a centred
  `rect` `[size along u, size along v]`, `round` (a diameter `d`) or
  `regular` (`sides`, 3 to 64, and `d` across corners), with its own `z`.
  `round` is `regular` with 16 sides by intent (one way to draw a circle at
  this level; finer far forms are later): its corners lie on the circle of
  diameter `d`, at (2k + 1) × 180° / 16 from +u, so a stage is never
  wider than stated. A regular stage's corners lie likewise, at
  (2k + 1) × 180° / `sides` (a square's sides along u and v). Each stage starts where the one below
  ends; a stage may be wider than the one below, as a cornice is.

- **solid**: any shape, as data: `vertices`, `[u, v, z]` in the frame (z above
  the base), and `triangles`, index triples, counter-clockwise seen from
  outside. Optional `far`: what stands in for it at tile levels T1 to T4
  (In the build, The levels): `"bounds"` (the default: plain massing of its
  own bounding prism; the default because a solid written by hand is most
  often a compact object, a wheel or a sculpture, that the footprint's
  massing would misrepresent), `"footprint"` (the building's footprint),
  `"plan"` (a prism over the solid's own outline seen from above) or
  `"none"` (a detail drawn at tile level T0 only). Which to use, by
  what the solid is (one choice each, so no two say the same thing):

  | The solid is | `far` |
  |---|---|
  | the whole building | `footprint`: it follows the map's outline as a footprint clip does |
  | one part of a building made of several (a tower on a podium, a tier of a tower, a round part) | `plan` |
  | a compact object that is not a part of the plan (a wheel, a sculpture, a spire on a roof) | `bounds` |
  | small detail under a pixel beyond the near ring (window frames, glazing bars, letters, flagpoles, flags, clock hands, finials), and front steps | `none` |

  A solid of scattered pieces left at `bounds` stands in as one box round
  all of them: where that box reaches past the 1.5 m overhang the file is
  refused, naming the solid, so the modeller must choose; a box that stays
  within it is drawn, slab or not (no check sees that). A part's box is
  refused so too wherever its outline is not its box: the box is the
  solid's extent along the building's frame (u along the outline's named
  edges), measured against the whole building's footprint grown by the
  overhang, so a round part, a part turned against the frame, or a part in
  an L's arm or a wedge's corner has box corners standing past the
  footprint though the part itself stands within it. That is what `plan`
  is for.

  **`plan`** takes nothing more in the file: its outline is the solid's own
  plan, its triangles seen from above (the plan every solid's overhang is
  already checked with, below), so the file states the plan once. Drawn at
  T1 to T4 as a prism over that outline, from the solid's lowest vertex to
  its highest (a part raised over open air stays raised), in the solid's
  swatch, in the one union with the prisms and stacks (In the build, The
  levels). A box-shaped solid set along the frame draws exactly as it
  would at `bounds`; the table above still picks by what the solid is. A
  solid at `plan` whose plan is several polygons or has a hole (a court) has
  no one outline and is refused, naming the file, the path and the solid:
  split it into one solid per part, or give it `footprint` (the whole
  building) or `none` (a detail). Its plan must lie within the 1.5 m
  overhang of the footprint. One prism a solid: a solid
  stepping in on the way up stands afar as its widest outline, so a tower
  that steps is given as one solid a tier. Added 2026-11-29 within version
  1, as `none` and the colours were: a file without it reads and draws byte
  for byte as before; a harness from before it refuses a file using it
  with `volumes[<k>].far: "plan" is not one of bounds, footprint, none`
  (measured on main's reader, ded2e0e). The owner agreed the change on
  2026-11-29 ("Yes, add it"). Optional `made_by`:
  `"<script> sha256:<hex>"` when a script made the data (below). A file may
  consist of solids only.

### Colours

Decided by the owner (2026-11-26): a building's colours are in its file,
not in a file beside it; and (2026-12-09, PHP-318's review) one way: every
surface a building file draws is a palette swatch (docs/LOOKS.md, The
palette), drawn textured where the swatch has a texture set (every swatch
but glass and frame, docs/LOOKS.md, Textures) and flat where not.

- **`swatch`** on a prism, a stack, a stage or a solid: a swatch id of
  `pipeline/kit/palette.json`. A stage's own wins over its stack's. The
  part is read in the swatch's colour, roughness and metallic (the
  palette's; the file states none of them).
- **`parts`** on a solid only: `[{ "id", "swatch", "ranges": [[first,
  count], ...] }]`, named ranges of the solid's `triangles` (indices from 0),
  each part with its swatch; a part may hold many ranges (a modeller's
  script writes a repeated detail, a reveal or a window back, as one part).
  The solid's own `swatch` is for its triangles in no part.
- **Refused**, naming the file, the path, the volume (or part) and the
  reason: a `colour`, `roughness` or `metallic` anywhere in the file (a
  surface is a swatch, one way); a swatch id the palette lacks, or not a
  string; a range running past the solid's last triangle, a count under 1,
  two ranges sharing a triangle (in one part or two: a triangle has one
  surface), an empty list, two parts of one id, a part with no swatch, any
  other field.

**The rule for a surface naming no swatch** (its own, or its stack's for a
stage): it is drawn in `massing.default` (`DEFAULT_SWATCH`,
building-file.mjs), the swatch the plain boxes are drawn in
(`assets/materials.json` `building`; docs/LOOKS.md, Textures), textured. Its
colour `#ccc4b5` is the old flat default's, so a file naming no swatch
anywhere draws in the plain boxes' colour, now textured. This is the stated
default, not a fallback: a hero file meant to name every surface checks
that itself (its make script refuses a surface left to the default). A
swatch carries no evidence mark: it is part of the artist's rendition
(Evidence marks), and no mark changes it.

Where faces of the prisms and stacks are drawn as one union (Massing), a
face takes the swatch of the part it is drawn for; where two parts both
fill the space behind it (two prisms sharing a wall), it is drawn for the
first of them in the file's order, whatever their marks (its swatch, and
the part it is counted under in `todo.json`; it is invented when either
part is). At the far levels (In the build,
The levels) a solid's stand-in is drawn in the solid's own swatch (the
default if it names none); its named ranges are near detail and not drawn
there.

Every height is at least 0 and each part at least 0.05 m tall. Every plan
must lie within 1.5 m of the footprint (eaves, cornices, a gallery), or the
file is refused, naming the part and how far it reaches (a solid's plan is
its triangles seen from above).

**Front steps.** A house set back from the sidewalk has its steps in the
front garden. A solid with `"front_steps": true` may reach 6 m past the
footprint. It is near detail, so its `far` is `"none"`. Use it for the steps
and what stands on them. A bay or a cornice keeps the 1.5 m. The ground is
made from the outline alone and does not change under the steps. The build
measures the ground along the outline only, so check the bottom step
yourself: set the building's base low enough for it to end in the sidewalk.
Beyond the T0 tiles the steps are not drawn.

### Raised letters and printed signs

For maintenance of existing signs, [hero-lettering.mjs](../pipeline/lib/hero-lettering.mjs) was used
to bake single-line text into ordinary solids. Call `fontOutlines` once per
font and spacing choice with all the strings for the job, and name the font
file: `{ font: file }` is required, and a font without one of the letters
stops. `tracking` adds space between letters in 48ths of the font size (2 if
left out). Record the font and version with the model for repeatable results.
Neither the world build nor the game needs that font file.

```js
const outlines = fontOutlines(["HALL", "08"], { font: "path/to/font.ttf" });
const letters = lettering(outlines.get("HALL"), { height: 0.6, depth: 0.06 });
const plate = lettering(outlines.get("08"), {
  height: 0.3, depth: 0.08, board: [0.8, 0.45], tolerance: 0.003,
});
```

All dimensions are metres. The visible text is centred on the XY origin
and scaled by its full ink height. The back is at Z zero and the front at
positive depth. Transform `positions` into the building frame with the
reader's right, up and outward axes. Use them as the solid's `vertices` and
keep `triangles` in order. For a board, assign the solid the background
swatch and give the ink a part with `ranges: [[0, plate.inkCount]]`. The
letters share the front surface, so there is no second face to flicker.
Offset the range and vertex indices when combining many plates. Without
a board the letters themselves are closed solids.

Use `far: "none"` for close details. Check readability from the intended
distance and confirm the solid survives tile rounding. The default contour
tolerance is 1/200 of the ink height. Larger values save triangles but can
close small counters. If adjacent letters touch, increase `tracking`
(default 2 pixels at a 48-pixel font size) in `fontOutlines`. Missing glyphs
and invalid meshes stop generation. This is static lettering and counts
toward the building's existing triangle limits. It adds no runtime text
nodes, font atlas or tile fields.

### Solids

For an authored hero building, set `"geometry_budget": "unlimited"` at
the top of `building.json` to lift both triangle limits for that asset.
Omit the field to use the defaults. Other values are rejected. Mesh
validation, triangle counts and distant representations still apply.
The automatic look generator keeps its limits.

A solid is validated failing closed, naming the file and the path: finite
numbers; every index a vertex and every vertex in a triangle; no degenerate
triangle; closed and facing outward (the closed check below); no coplanar
overlap with itself; heights from 0 to 1000 m above the base. By default the limits are 25,000
triangles a solid, and 31,000 for a building's whole massing. The triangle
limits are **PROVISIONAL**, taken from the experiments' 25,000-triangle
building in one tile, which cost a 33 ms load step natively and a ~100 ms
frame on the web; the building's was raised to 26,000 by the owner
(2026-12-02), for a downtown look 72 triangles over 25,000, and to 31,000
by the owner (2026-12-09), for two re-asked bases at 30,244 and 28,900. Its numbers
are marked as any others (`ev_by` by path, as
`"vertices.12"`); its indices are structure, not values, and carry no mark.
Each of its triangles takes the weakest mark of its three corners and the
base. Each shell (triangles joined by shared edges) must have a positive
volume: one shell inside out is refused, naming its first triangle, though
the whole mesh's volume may be positive. Its shells may cross one another; a
face buried inside the solid is the modeller's to avoid: no check sees it.

**Existing solids.** The build reads data and never runs a place's
script. Preserve the source and the `made_by` provenance of generated
solids. Prisms and stacks encode measured shapes with built-in distant
forms. Free solids carry explicit vertices and triangles.
[Repository guardrails](../AGENTS.md#guardrails) apply to every model.

## Massing

`buildingMassing(file, fit)` draws the prisms and stacks as one closed solid
where they touch or overlap, and each solid as given after them, in the frame (u, v, and height = base elevation + z), each
triangle with its state and the part it comes from (`"range"`,
`"tower/lantern"`); it refuses a file whose fit failed. The method:

1. Every plan edge is cut where it meets another (points within 1 µm are one;
   two edges whose ends lie within 1 µm of the other's line are on one line,
   met at the points on them, never at a crossing worked out between them):
   the plans' arrangement.
2. One constrained Delaunay triangulation of it (as the far levels use).
3. Every part's bottom and top cut the height into slabs; a plan triangle is
   filled in a slab when a part holding it spans the slab.
4. A top or underside where a plan triangle turns from empty to filled; a wall
   on a plan edge in a slab filled on one side only.

So no face between two filled cells is drawn (no doubled or hidden faces; drawn
separately, a five-box stack had 10 pairs, 773 m², of doubled faces), and
every corner is a point of the one triangulation, so no corner lies on
another face's edge. What it cannot do, and refuses or reports:

- volumes meeting **along an edge only** (side by side, one above, the other
  below; or corner to corner): refused, naming where. Meeting at a point is
  drawn;
- sloped faces: not for prisms and stacks in this version (a solid can have them);
- a part **wholly hidden** inside others draws nothing: reported as
  `not_drawn`.

Walls are cut at every height any part starts or ends at, so a wall carries
more triangles than it needs. The generator runs both solid checks on its own
output and refuses a solid that fails one.

**Solids are never unioned** with anything. Where a solid's plan and heights
meet another volume's (another solid's too), the meeting is listed in
`solid_overlaps` with its plan area and heights (equal heights: they
touch), not refused: resting on or sinking into a roof is the ordinary case.
Faces of two volumes lying in one plane are checked over the whole massing:
facing each other (a statue's underside on a roof) they touch and are listed
in `faces_touching`; facing the same way (a solid flush with a prism's wall
or roof) they would flicker, and the file is refused, naming both volumes.
The union of prisms and stacks is checked on its own; each solid was
checked when read.

## The two solid checks

`pipeline/lib/solid-checks.mjs`, for this generator and later ones. Neither
alone catches every fault; both run.

- **Closed**: no degenerate triangle (under 1e-9 m²: refused, never dropped);
  every edge shared by exactly two triangles that run it both ways (the edge
  counting of the whole-ground check, `edgeUse` in ground-check.mjs); each
  shell's volume positive (faces outward). It misses faces drawn twice facing each
  other where two closed solids touch.
- **No coplanar overlap**: no two triangles in one plane overlap with area,
  facing the same way or each other. It misses a missing wall and a hidden face
  left in where nothing else lies in its plane.

The tests plant on both made-up buildings a face drawn twice, a volume closed
on its own on the rest, every volume closed on its own, a missing end wall
and a hidden face left in, and show which check catches each.

## In the build

`build-slice.mjs` with `building-draw.mjs` (2026-11-26).

**Where files live.** With the place, in its world tree (docs/WORLD.md):
`<square>/buildings/<map key>/building.json`, the square the smallest
holding the building's outline as the map has it (as a piece's footprint),
the folder named by the building's map key and the file's `key.map_id` the
same; notes and the modeller's script may sit beside it, no image. The
snapshot date is in the file, not in the folder: one file a building. Files
hold photo-measured values, so a real place's tree, its building files
with it, lives in the **places repository**, a private one (the owner's
decision); the harness's fixtures are made up. A
file in another square fails the build, naming the right folder; one
building with two folders anywhere in the tree too.

**The fit, failing first.** Before the ground is solved, every file in the
place's squares is read and fitted (`fitCheck`) against what the map holds
now: the outline's own ring (its map order, rounded to the millimetre), its
members (the parts rule a hosts in it, docs/SHAPES.md, Buildings), and what
it stands on (the map's pier, by piers.mjs `pierTag`, whose area holds the
outline's centroid, else `"ground"`). The build does not know its map's
snapshot date (an extract carries none), so it passes `"unknown"` and the
fit check reports the difference. A stale file, a file for a building the
map no longer has or the build does not draw from the map (a piece
replaces it, its ground is water), a building in the map but not the
place's (its centroid off the place's land), a building that rule b would
draw less a larger one it overlaps (docs/SHAPES.md, Buildings: a file draws
its building whole, so the larger building needs the file, or the map's
overlap a decision), an outline of more than one polygon, or a pier question it
cannot answer (the centroid in two piers) stops the
build, naming every such file, its folder and what changed (the owner's
choice: failing first). There is no fallback to the map's box.

**Passages through an authored building.** A file must leave its own openings.
After grading, the build checks both the near and far solids against each
street-level passage ribbon, including the margin and end extensions used by
the map opening rule. For each stretch it checks from the lowest sampled
ground to the highest plus the required clearance. A missing ground reading
for the whole stretch or a solid in that space stops the build. A building
with its own [model](STRUCTURE_MODELS.md#landmarks) has no far solid: only
the solids a player meets are checked, so look at its drawn model where a way
runs through. No opening
is cut into the authored model. The passage report lists these as checked,
uncut openings. The normal drive check still runs. Catalogue looks keep
their separate rule for the map's cut lower storeys.

**What it replaces.** The building gets no box and no height bands, and its
parts (rule a) are not drawn, each listed (`todo.json buildings lone_parts`,
"which its building file draws whole"). A part the map has inside the
outline that the file does not name is reported, not a failure. The outline
stays in the ground (the graded field masks it as the map has it) and in the
far levels' footprint registry, so no neighbour's simplification reaches
into it. Everything else of the place is as without the file: a place with
no building file builds byte for byte as without one (measured on two
fixtures), and a file changes exactly its five owner tiles
(tests/building-wiring.test.mjs).

**One object, its owner.** Solved whole in its frame and never cut: owned
as its building's record would be, by the quarter holding the outline's
centroid (in a context cell, by that cell), at levels 0 and 1 by that
quarter's tiles, at 2, 3 and 4 by its cell, x2 and x4 tiles; in a context
cell, its far form in the x4 block's context part. A cut-down build that
does not build the owner says so (`shipped`).

**The levels.** At tile level T0, the near form: the massing with its
detail (Massing, above). (A look's generated file is drawn at T0 only:
from T1 its building is its record's boxes in the look's colours,
docs/LOOKS.md, From afar. What follows is a hero's.) At T1, T2, T3 and T4,
the far form: the prisms
and stacks with each free solid replaced by its `far` stand-in (`bounds`: its bounding box in the frame;
`footprint`: the footprint clipped prism; `plan`: a prism over the solid's
outline seen from above, drawn as a prism's `polygon` is; `none`: left
out), over the solid's own heights, marked `inferred` (the stand-in is a
reading of the solid, not a measurement: invented only where the base is),
all drawn as one union (so no stand-in face doubles a prism's: where a
tower's `plan` stands on a podium's, the podium's top under the tower is
not drawn, and the union's own two solid checks run on it). A far form the
union refuses (meeting along an edge only, a stand-in past the overhang)
fails the build, naming the file and saying it is the far form (tile
levels T1 to T4), and so does a file with nothing left at T1 to T4.
Both forms are refused, naming the building, the form, the part and where,
when the tiles' rounding (plan to the millimetre, heights to 0.1 mm,
tile-meshes.mjs `tilePoint`) would leave a triangle with no area: points
two parts state a hair apart (a corner typed 0.05 mm off a neighbour's
side, two tops 0.03 mm apart). No point is moved to save it (the owner,
2026-12-02: nothing moves points afterwards); the file states them as one
point, or apart (Known limits).
Kept or dropped whole by the outline's area as drawn against the
tile level's `min_building_m2`, as a building in parts. Every tile level
hangs on the base: no wall is lowered to a coarser ground (a gap of up to the tile
level's vertical tolerance, about a pixel at its ring start, may show under
a wall). Measured, the fixture's file (tests/fixtures/world-place.mjs
`BUILDING_FILE`): 282 triangles at T0, 316 at T1 to T4 (the
spire's 6 become a 12-triangle box, and its walls cut the roof's
triangulation).

**In the tiles and the game.** The tiles' solid section (docs/CHUNK_FORMAT.md,
Tiles), after the pieces', one solid a building, one group per swatch
(Colours, above), in the order of each swatch's first triangle: a textured
swatch's group uses `swatch_<id>`. Frames use `piece`. For tinted glass
with dark backing use `glass.0` through `glass.5` (tile material `glass`).
For a pane with visible space behind it use `"swatch": "glass.6"`
(`glass_clear`). Both use vertex colours (docs/LOOKS.md, Textures). Drawn flat-shaded, and at level 0 collided as the
very same triangles (both faces), as a piece is: what collides is what is
drawn, and a volume raised over open air is walked under. No format version
and no game change for the solids; roughness and metallic came with
version 9, the swatch materials with PHP-318. The target is the native game; the web build reads the same section
with the same reader (a 25,000-triangle solid loaded there in the forms
experiment, one 95-108 ms step), not smoke-tested with a building file.

**Steps.** Along each edge of the fitted outline (in the file's order, `e<k>`),
the near ground the build draws (the graded field with `--grade`, else the
survey) is read at every grid line and diagonal the edge crosses, where it is
exact, and compared with the base. An edge is listed where the ground lies
more than `STEP_LISTED_M` = 0.03 m (level 0's vertical tolerance) under the
base (`gap_m`, and where: open beneath the wall) or over it (`buried_m`: the
wall's foot in the ground), in `todo.json building_files[].steps` and on the
console. Nothing is moved: neither the building nor the ground (the yield
order (AGENTS.md, Guardrails): the measured side keeps its shape, a listed step is the
honest remainder). Ground the build does not know there fails it.

**Listed** (`todo.json building_files`): per file its key, folder, square,
the fit's reports, members and what it stands on, its base, owner and where
it ships, its triangles near and far, the massing's
report, the groups' colours near and far (`colours`), each part's heights,
triangles, swatch and colour (a solid's named ranges with theirs, `ranges`), plan and
the middles of its roof and of its underside open to the ground, and the
steps.

**Finding a building's triangles.** In `todo.json`, match the map ID to
`key` in `building_files` or `looks`. For a near build, `owner` is the T0
tile address. In the GLB's `pieces` mesh, all the building's materials
carry that key, including its detached parking solids. A hero's far pieces
keep it too. A look uses boxes from T1 on.

With `readTile` from `pipeline/lib/glb-read.mjs`, the key at triangle
offset `i` in a primitive's index array is
`tile.features[prim.feature_ids[prim.indices[i]]].key`. For a material edit,
compare the decoded position triples per key across all primitives,
allowing for triangle order. Compare materials and vertex colours separately.
See `tests/swatch-parts.test.mjs` for two buildings sharing the same geometry.

**Tests.** `tests/building-wiring.test.mjs`: the solids in world
coordinates (winding and volume kept, the two groups, the far form's
stand-in), a group's colour read back and its spare byte 0, the steps
along edges (a ditch, a buried foot, ground off the survey), the tree's
folders, and end to end on the synthetic place (tests/fixtures/world-place.mjs
`buildingFile`): the solid in exactly one tile a level, no record of the box
or the parts at any level, heights on the base, one colour per swatch as the
build lists them (seven near, six far: the solid's named range near only),
the ditch's step on its one edge, two builds the same
bytes, the place without the file the same bytes but for the five owner
tiles, and a stale file failing the build. `tests/building-colour.test.mjs`: the swatches read
and refused (a `colour`, `roughness` or `metallic` anywhere, by reason), a
file naming none drawn in massing.default, each triangle near in its part's
swatch, the far stand-ins in their solid's, a shared wall in the first
part's, `colours` one entry per colour; `tests/swatch-parts.test.mjs`: a
swatch in the tiles (textured `swatch_<id>`, glass with vertex colours). `tests/building-far-plan.test.mjs`: far `plan` on made-up
buildings of several parts (a podium and a tower a third its size, three
stepped tiers, a round part, an L, a wedge whose upper part's box leaves the
footprint and is refused at `bounds`, a canopy raised over open air, a tier
wider than the one below): each part's roof afar its own outline's area at
its own heights, the hidden tops left out, the far form closed with no
coplanar overlap; refused by name, a plan past the footprint (at a corner,
between corners) and a solid of two polygons or round a court.

## Not yet built

The work: faces and window grids PHP-97, a swept profile PHP-99, members
beside the outline PHP-119; the other roof shapes and families belong to
the dressed rung ([ROADMAP.md](ROADMAP.md), The fidelity ladder).

- **Gabled and other sloped roofs, a swept profile, elements (families),
  open stages, domes**: later versions, each an opt-in field; a version-1 file
  using one is refused, naming it. Any of them can be given now as a solid.
  The build uses the same survey or map gable for a plain box and a
  decorated building (docs/HEIGHTS.md, Roof shapes). The look generator
  writes the gable as a solid using the existing version-1 fields.
- **Faces and window grids**. A grid will attach to a **face**: a planar
  region in the building's frame (an origin, a direction along the wall, a
  width and a height, and the way it faces), not to a kind of volume, so a
  row of windows lies on a wall of a free solid exactly as on a prism. The
  skill's `e<k>`, `court` and `return` are ways to name a face (one lying on
  a footprint edge, above the roofs, elsewhere), not the only way to have
  one. Nothing in version 1 ties a face to a volume kind.
- **Members beside the outline** (a roof or canopy outside it) carrying their
  own volumes beyond the 1.5 m overhang.

## Known limits

The work: the per-triangle state PHP-127; the fit check's gaps (the
other three) PHP-126.

- Each triangle still carries a `measured` / `invented` state (Evidence
  marks) that nothing draws for buildings.
- A plan meeting another within about 1 µm is refused with a cause that is
  not the real one (a degenerate triangle, a triangulation error).
- Whether points a hair apart lose a triangle to the tiles' rounding
  depends on where the building lands on the millimetre grid: a file that
  passes can be refused unchanged after a map edit moves its frame. The
  stable rule for whoever writes a file: two parts' points are identical,
  or more than √2 mm apart in plan and 0.1 mm in height.
- No minimum size is checked: a 1 cm pencil prism or a 0.1 mm needle solid
  passes.
- Drift adding up within the per-edge tolerances (many edges each 4 cm off)
  passes the fit check.
