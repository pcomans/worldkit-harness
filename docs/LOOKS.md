# Looks

The files live in `worldkit-assets` under `textures/swatches/`. `assets/textures/swatches/`
is an installed copy that Git ignores. `tools/swatch-textures.py` writes to a checkout of
`worldkit-assets`: commit there and write the pins again, as described in
[world storage](WORLD_STORAGE.md#assets).

For the choice between decoration and a hero, see
[Refining a block](REFINING.md#refining-a-block). The ordinary build
reads a filed look and generates the decorated building.

A **look** is a model's picks from the catalogue of building looks
(`pipeline/kit/catalogue.json`) for one building. A pure generator turns a
look plus the building's measured box into a version-1 building file
(docs/BUILDINGS.md), which the build already draws at every level. This page
states the look file's shape and the generator's input and output; the
design is in the data folder's `catalogue-build-design/NOTES.md`. How the
build reads a look is in "In the build" below (wiring step W1). Marks: **read**, **measured**,
**claimed**, **hypothesis**.

**Every exposed face is dressed**, not only the faces a dated photo shows
(the user, 2026-11-28: "nah, all sides please"). A face the look's
photos did not show is dressed by the same rules as a seen one and marked
`guess: dressed by rule from the seen faces` when another face was seen.
With no visible walls, leave `seen_faces` empty. The report then marks
exposed faces `guess: dressed by rule with no faces seen`. Party walls stay plain.

When an aerial clearly identifies a roof but no street view shows its walls,
an author can estimate the exterior from comparable photographed buildings
nearby. Record the aerial, comparison buildings and uncertainty in the run
record. Name the comparison in the summary and mark the part low confidence.
An uncertain match or a site that appears cleared stays under review.

## The look file, version 2

```json
{ "format": "worldkit/look", "version": 2,
  "key": { "map_id": "w900200", "snapshot": "2026-01-15" },
  "written": { "model": "made-up-model", "date": "2026-01-20", "catalogue": "1.6", "run_record": "sha256:3b1c4a09…" },
  "fit": { "outline": { "lengths_m": [40, 20, 40, 20], "turns_deg": [90, 90, 90, 90], "e0_bearing_deg": 90 }, "stands_on": "ground" },
  "seen_faces": ["e0"],
  "parts": [ { "id": "whole", "covers": "outline", "answers": { "family": { "pick": ["masonry_block"] }, "...": "every parameter of the catalogue" } } ] }
```

| Field | Holds |
|---|---|
| `format`, `version` | `"worldkit/look"`, `2`; version 1 is refused by name (retired, pre-alpha), another by number |
| `key` | the building's `map_id` and the map `snapshot` date the fit was taken from |
| `written` | the `model` that picked (a model id, `^[a-z0-9][a-z0-9._/-]*$`: a description or placeholder is refused), the `date`, the `catalogue` version it picked from, `run_record`: the sha256 of the stored run record (one digit 64 times is refused as a placeholder); and `migrations`, only on a look a migration converted: `[{ from, to, by, date }]`, a chain from `catalogue` whose last `to` must equal the kit's version (Catalogue migrations, below); without it `catalogue` must equal the kit's |
| `fit` | the building file's fit record (`outline`: `lengths_m`, `turns_deg`, `e0_bearing_deg`, docs/BUILDINGS.md) and `stands_on`, plus `courtyards` for a polygon with holes, so edge ids `e<k>` are the building file's and a stale look fails `fitCheck` |
| `seen_faces` | edge ids with a dated photo; may be empty |
| `parts` | exactly one part with `covers: "outline"` (the look's own `fit` and `seen_faces`), and at most one part per map member: `covers` its map id, with its own `fit` (the member ring's fit record) and `seen_faces` (that ring's edges) |
| `parts[].answers` | the picks in the catalogue's pick format (every parameter once; `wall_material`, `wall_colour` and `window_arrangement` as `{ base, body, top }`; each answer `{ pick: [...], better_option?, note?, migrated? }`, `migrated` only on an answer a migration touched) |
| `parts[].second_part_details` | present exactly when `second_part` is `lower_part` or `other_faces`; read, never drawn |
| `parts[].confidence`, `parts[].summary` | optional, kept as data |

**Versions.** Version 2 is the answer format for the next catalogue (the
owner, 2026-11-28): every parameter gets a forced pick from the list, and
an answer may add `better_option`, one sentence saying what better value
is missing; `cannot_tell` stays for what the photos do not show; there is
no `missing`. The reader carries every `better_option` into `requests` ({
part, param, zone, pick, request }), and the generator into
`report.requests`, so requests can be counted across buildings. Version 1
(with `missing` and its `missing_description`, the 140 stored shootout
answers' form) is retired (pre-alpha: AGENTS.md, Guardrails): refused by name; those
answers stay shootout records, not inputs, and are not rewritten (a
version-1 `missing` has no forced pick to give).

Refused, naming the file and the path: an unknown field, a value id not in
the catalogue, a parameter missing or given twice, `same_as_body` outside
the base and top zones, `missing` (version 2 has none), several picks for a one-pick parameter, `none` or
`bare` or `cannot_tell` combined with another pick, a catalogue version
other than the kit's, more than one part, a `multi_storey` base with no
whole `storeys` in its range, `storeys` on any other answer, a `one_storey`
or `multi_storey` base without `tall_ground_storey` true or false, and
`tall_ground_storey` on any other answer, a `migrated` mark that disagrees
with its answer or names no listed migration (Catalogue migrations). These extra fields are found one
way: a catalogue value answered with more than its pick lists them in
`answered_with` (`{ field: { kind: "whole_number", min, max } }` or
`{ kind: "true_or_false" }`: true, false or `cannot_tell`); the reader
names no value, requires each listed field with that value and refuses it
with any other, and refuses a catalogue whose `answered_with` has another
kind or sits on a value of a several-pick parameter. A count is never
`cannot_tell` (an unseen count is an unseen base).

`readLook` resolves `same_as_body` (base and top take the body's answer)
and maps each zone's material and colour word to one palette swatch by
`pipeline/kit/palette.json`'s table. All named pairs in the
shipped palette have swatches. If a supplied test palette explicitly maps
a pair to `null`, the reader uses `massing.default` (the default stone)
and lists one unfulfilled wall pair with its affected zones, including
walls dressed by rule. A missing table entry still fails validation.

**The roof** (catalogue 1.3) is mapped the same way: `readLook` gives each
part `roof: { material, colour, swatch }`, the swatch the palette's `roof`
table gives `roof_material` and `roof_colour`. A roof not seen (either
answer `cannot_tell`, which is also what the migration's `not_asked` is)
is drawn in **today's roof**, the palette's `roof_default` (`roof.0`, the
light grey membrane every roof was drawn in before 1.3): a defined value,
not a fallback, said in the report per answer ("the roof is drawn in
today's roof (roof.0)"). A pair the table gives no swatch is drawn in
`roof_default` too and listed once (`{ param: "roof", value, reason }`); a
pair the table lacks refuses.

The catalogue's `forbidden_roof_pairs` lists incompatible observations.
The picker sees each pair and its reason. The reader refuses it per part,
so a retry can reconsider both fields. An unknown shape stays unknown.
The renderer checks the same pairs against the actual roof. For example,
if the survey gives a flat roof where the description says complex and
tiled, the survey wins. The report lists the unapplied material and colour
and the flat surface uses `roof_default`. Horizontal ledges and flat
facets of pitched roofs also use the flat-compatible finish.

## Inferred looks

A building the map has and nobody has looked at still gets a front, so no
street is lined with blank boxes. `pipeline/lib/inferred-look.mjs` gives it
the answers of a dressed building within 150 m (its middle, from every corner of the building) whose height is within a
factor of 1.5 and whose outline is within a factor of 4, one of the twelve
nearest chosen by the building's map key. With none, it gets plain answers by
its size: a hall, a house or block, or a tower. The donor's roof form and
second part are not borrowed. Nor is its paint as such. Brick and stone keep
the donor's colour, but a painted building draws from what all painted
buildings near it wear, together with how often each paint is worn in the
whole place: `paint_shares` in its `place.json`, counted by
`node tools/paint-shares.mjs <place.json> --write`. A place with painted
looks and no shares stops the build. So one orange house does not colour its street.

The build draws it as any look. It is a guess, and listed as one:
`todo.json` `inferred_looks` (`drawn`, with the donor in `from`; `refused`,
with why) and `fidelity.inferred`. Nothing is written into the world tree, and
a `look.json`, `building.json` or `member.json` for the building replaces it.

Left as boxes: buildings under 3.5 m or 25 m², in parts, on a raised base,
with a passage, clipped by another building, and structures without storeys
(`building=roof`, `silo`, `greenhouse` and the like, or any `man_made`).

## The palette

The shipped tables cover all 135 wall pairs (nine materials × fifteen
colours) and 48 roof pairs (six materials × eight colours). The December
2026 expansion filled 56 wall cells and 21 roof cells. The wall assignments and both defaults remain unchanged.

**A wall is drawn in the colour such walls have in photos, not in its word's
hex.** The catalogue's hexes are what the describing model picks a word by. Drawn
as they are, they made brick glaring red, green strong and tan orange. Clean
patches of wall in 173 dated street photos were weaker in colour (2026-12-27).
So red, green, tan and brown lose 30 to 45% of their colour strength, beige,
cream and taupe about a quarter. Blue-grey and mid grey only get a little
lighter. Hue and strength follow the median of the photos;
brightness is a judgement between the catalogue's and the photos', since
exposure and shade darken a photo. Brown brick is warmer than measured, and
red off brick darker: as measured they looked mauve and pink.

| Word | Catalogue | Drawn | On brick |
|---|---|---|---|
| beige | #cdbba8 | #d3c8b8 | #cdc2b0 |
| tan | #c19a6b | #c2a888 | #c8ae94 |
| cream | #e6dcc3 | #e4dcca | as the others |
| taupe | #9e8a80 | #998c82 | as the others |
| brown | #6b4a35 | #6f5747 | #775f50 |
| red_brick | #9a4a36 | #8a5048 | #96664f |
| green | #5e7a5a | #8f9882 | as the others |
| blue_grey | #8196a5 | #8599ab | as the others |
| mid_grey | #85888a | #8c8f91 | as the others |

White, light grey, charcoal and black measured close to the catalogue and keep
its hexes. Navy keeps its hex too: as measured it was brighter and the most vivid
tone of all. Orange was not measured and keeps its hex. So do roofs and the
opaque parts of glass walls. A landmark model has its colours inside its own
file, from the palette of the day it was exported: a changed tone reaches it when it
is exported again.

As of 2026-12-13 each roof material uses its own seamless FAL PATINA
surface in eight tones. Each tone uses its catalogue colour. The
clay tiles were generated separately in each colour, with matching normal
and roughness maps. Brown roofs have dedicated maps too. The remaining tones of each other material share relief and roughness.
The membrane repeats every 4 m, standing seam metal every 3 m, and the
gravel, clay tile, asphalt shingle and sedum surfaces every 2 m.
The combined gravel or pavers choice uses a granular paving surface.

### Material explorer

Run `node tools/roof-explorer.mjs --serve` and open
[the local explorer](http://127.0.0.1:41738/). It reads the checkout
that started the server. Every five seconds while visible, the page
checks the palette, catalogue and game map files for changes. It keeps
the selected colours and reports failed updates. Stop the server with
Ctrl+C. Restart it after changing the server code.

The explorer shows every swatch, including defaults and flat glass and
frames. Switch between base colour, normal and roughness to inspect
individual maps. Click a texture for the full image. For a local snapshot,
run `node tools/roof-explorer.mjs > /tmp/materials.html`. Its links point
into this checkout and its list of swatches stays fixed.

The 51 new textured tones reuse an existing surface from the same material.
Each uses its word’s colour and that material’s roughness and tile
size. Five new colours for the opaque parts of glass walls use flat
`frame` swatches. The pane appearance still comes from `glass_look`.
Retired brick IDs stay unused.

| Surface | Original maps used for the new tones |
|---|---|
| Brick | `brick.6`, also the source for navy `brick.10` |
| Stone and terracotta | `stone_terracotta.4` |
| Smooth panel | `smooth_panel.3` |
| Smooth paint | `painted_smooth.5` |
| Concrete block | `concrete_block.2` |
| Exposed concrete | `exposed_concrete.2` |
| Wood siding | `wood_siding.4` |
| Sheet metal | `metal_sheet.2` |

`pipeline/kit/palette.json`: swatches `{ id, material, tone, colour, roughness,
metallic }` (every roughness and metallic a guess: metallic 0.8 for the
light mirror glass, 0 for the rest, frames included, as treasure island
accepted), short tone ramps per material, `seed` naming the colour word a tone
is drawn for, the table `material -> colour word -> swatch id | null`, and the
glass, frame, roof and default swatches. The generator emits swatch ids;
`toBuildingFile` writes each part's swatch (`swatch`, docs/BUILDINGS.md,
Colours), and the building file's reader takes its colour, roughness and
metallic from this file. A palette other than this one handed to
`toBuildingFile` is refused where a swatch differs from the kit's.

Some tones have no seed (`seed: null`) and no colour word: they
are there for building files that name them, from a photo the catalogue's
colours do not match. `painted_smooth.15`, maroon (#5a2e3a), is one: dark
red-violet doors, common on housing, that the palette's brown drew too light
and too warm (2026-12-18, fal PATINA and the dial, $0.08).
`painted_smooth.16`, mustard yellow (#b08040), and `painted_smooth.17`, dark
teal green (#2f5650), are doors of the housing family's rows that no tone
matched (2026-12-19, fal PATINA and the dial, $0.16); `roof_shingle.8`,
maroon brown (#8c7066), is their re-roofed shingle, its maps
`roof_shingle.7`'s re-dialled to the tone (no call: that shingle's fal maps
are not on disk). Its first tone, #8c6a70, had more blue than green and drew
the roofs pink; the photos' shingle is a warm red-brown, red over green over
blue (2026-12-19). `wood_siding.15`, pale ochre (#d6c394),
`painted_smooth.19`, ochre (#b7a274), and `painted_smooth.20`, oxblood
(#7b1d1f), are the siding, relief and red trim of the painted Victorians:
the colours of 716 Steiner Street's photo, where beige and maroon drew the
house pink. Their maps are `wood_siding.2`'s, `painted_smooth.3`'s and
`painted_smooth.7`'s re-dialled to the tone (no call; 2026-12-26).

## Textures

[Hosted players](PUBLISHING.md) fetch maps on first use. The world asset
index supplies their digests and scale. Glass and frames retain vertex
colours, modulated by shared surface detail. The palette lists these and
the street, vehicle and character finishes separately under `finishes`.
Each other building swatch has a dedicated texture set. The texture
sets are installed at `assets/textures/swatches/<id>/`: `basecolor.png`,
`normal.png` (OpenGL, green up) and `roughness.png` (white rough), each
1024² and tileable, from fal PATINA, dialled to the swatch (its colour's
mean the swatch's hex, its roughness's mean the palette's: `dial.json`, the
dial's record); `texture.json` `{ format: "worldkit/swatch-texture",
version: 1, swatch, tile_m, roughness_mean }`, `tile_m` the real-world
width and height one tile of the maps covers (the size the recipe asked
for, per material including brick and metal sheet at 2 m, stone and
terracotta at 3 m, roof at 4 m and gasket rubber at 0.45 m).
Individual building files can also use aged lime plaster, bronze, zinc,
olive and putty paint, navy enamel, buff running bond and gasket rubber
directly by swatch id. The catalogue colour choices are unchanged.
`pipeline/lib/swatch-library.mjs` reads it, failing closed: a swatch due a
set without one, a missing map, a set for a flat or unknown swatch, a
texture.json naming another swatch or no tile size, a roughness mean more
than 0.01 off the palette's (and, read pixel by pixel in the tests, a
roughness map whose mean is not texture.json's: an inverted map). Publishing
compresses each used set with its smaller sizes, using sRGB BC1 for opaque colour, BC3 for translucent colour,
normal map as BC5, roughness as BC1 ([PUBLISHING.md](PUBLISHING.md)). A map's
sides must be multiples of 4, or publishing stops. The player reads a build's
own PNGs as they are.

**A new texture is the last resort.** First look for the same surface in
another tone, or a swatch that is close enough for someone standing next to
the wall. `python tools/swatch-textures.py` makes both kinds: another tone of a
set the library has (free), or a new surface from words (fal PATINA, about
$0.07). [The record in `worldkit-assets`](https://github.com/pcomans/worldkit-assets/blob/main/studies/textures/README.md) lists what
was asked for, reused and made, and `studies/textures/recipes.json` holds the words, the
seed and how each swatch was dialled. PATINA draws the grain of a material well
and masonry badly, so ask it for the plain material: the tool cuts the material
into blocks, slabs or slates of a size in metres, each from another spot, so
one stone serves as ashlar and as slabs. A swatch made this way has its tile
size in the palette (`tile_m`). Look at it on a lit wall from near and from
across the street before anyone uses it.

- **In the tiles:** a building file's surface in a textured swatch is the
  material `swatch_<id>` (docs/TILES3D_FORMAT.md, Materials): its factors
  the palette's roughness and metallic, no `COLOR_0`. Frames stay opaque in
  `piece`. Glass and frames carry their colours per vertex.
  For a building file, choose `"swatch": "glass.6"` for clear panes
  (`glass_clear`) where the scene behind the pane should be visible.
  Swatches `glass.0` through `glass.5` use tinted panes with dark backing
  (`glass`), including the catalogue's generated windows. No new
  `glass_look` value is needed. Rebuild tiles after changing the swatch.
  Shared finishes keep glass transparent where the look calls for it.
- **The plain boxes** (`building` in `assets/materials.json`, no look) are
  drawn in `massing.default`'s set (`"swatch": "massing.default"`; its
  colour and roughness checked equal to the palette's). Plain gables
  use `roof_default` on their slopes (docs/HEIGHTS.md, Roof shapes).
- **From afar** a looked building stays its record's boxes in mixed flat
  colours (From afar, below). SECOND-PATH(PHP-337): textured near, flat
  far; the texture's mean colour is the swatch's, so the two agree. The far
  mix is the walls' front faces only, so a picked roof colour shows near
  (T0) and not afar, where a box's top takes the walls' mix (catalogue 1.3:
  a known limit, not changed here).
- **In the player** (`player/src/tile.rs`, `player/src/look.rs`): the maps are
  mapped face-aligned in the tile's own metres, with no UVs in the tile: on a
  wall u runs along the face (to the right seen from outside), v up the
  height; on a roof u east, v south; one tile of the maps over `tile_m`
  metres. The roughness drawn is the map's as it is (never times the factor,
  as glTF would: brick 0.9 × 0.9 would draw 0.81). Metallic 0. A swatch the
  release has no set for is drawn magenta.
- **Known limits:** the maps are anchored at the tile's north-west corner
  in the frame's metres, so a building's texture can shift at a tile level
  change (T1 to T2, 450 m out) and by a few centimetres when the scene
  frame is re-based (estimated up to about 0.1 m at 300 m from the corner: its metres a base step change slightly).
  A roof's maps always run north to south, so courses of slates or shingles
  face the right way only on a slope that falls south.
  No map colour (`building:colour`) is read: every plain box is drawn in
  massing.default's set, textured (paintBoxes, building-parts.mjs, is the
  one place a box takes a colour, and its only source is a look's far
  colours). A hand-made building file names a swatch for every surface,
  or takes massing.default (docs/BUILDINGS.md, Colours).

## The generator

```js
import { readLook } from "../pipeline/lib/look-file.mjs";
import { fitRecord, lookFacade, toBuildingFile } from "../pipeline/lib/look-facade.mjs";

const fit = fitRecord(ring);          // for writing a look: { outline: { lengths_m, turns_deg, e0_bearing_deg }, ring }
const look = readLook(json, "<file>"); // throws naming the file and path
const out = lookFacade(look, massing); // throws on what it cannot draw at all; runs the file's own checks first
const file = toBuildingFile(out);      // a worldkit/building version-1 object (palette: the kit's by default)
```

`massing`, all plan metres in the build's plan frame (x east, y north) and
absolute elevations in metres:

| Field | Holds |
|---|---|
| `map_id` | must equal the look's `key.map_id` |
| `snapshot` | the map's snapshot date, or `"unknown"` (as the build passes) |
| `outline` | the outer ring `[[x, y], ...]`, no closing point, as the build draws it |
| `courtyards` | optional array of open inner rings, each in the same absolute plan coordinates as `outline` |
| `base` | `{ elevation_m, ev }`: the box's base (lowest outline ground) and its mark |
| `height` | `{ m, ev }`: the box's height above the base and its mark (survey, tag, levels or default) |
| `levels` | the map's `building:levels` as a number, or `null` |
| `members` | `[]`, or the map's members of the building with their heights: see Buildings held as several map members |
| `bottom_m`, `levels_over_m` | (set by the generator for a piece: its bottom over the base, and the height its member's levels count over) |
| `stands_on` | `"ground"` or the map id of a pier |
| `neighbours` | `[{ id, outline, courtyards?, top_m, bottom_m? }]` (`top_m` and `bottom_m` both absolute elevations; `bottom_m` left out for a neighbour on the ground): nearby buildings' rings and their drawn tops (absolute). One reaching more than 0.3 m into the outline, or lying inside it, refuses the building (a data conflict, the build's rule b) |
| `streets` | `[{ id, line }]`: road centre lines nearby, plan polylines. **The caller passes vehicle roads and pedestrian streets (`highway=pedestrian`) only, never footways or separately mapped sidewalks**: the generator takes the lines as given, and sidewalks a metre or two off every wall make every face a street face (measured by the first-look runner, 2026-11-28) |

`lookFacade(look, massing)` returns `{ key, look, massing, frame, footprint, solids, report }` (`frame`: `{ origin, u, v, toFrame }`, the building file's frame; `footprint`: the outline in it). Before returning it runs `checkGenerated(out)`: its own building file through `readBuildingFile`, `fitCheck` and `buildingFileSolids` (near only, `{ far: false }`: the cross-volume check; see From afar), refusing with the reason, the generated solid (its tier) and the nearest outline edge:

- `solids`: per tier (a storey range drawn alike: one wall swatch, so zones
  of one wall such as a top `same_as_body` are one tier, and one treatment
  on every face) a `core` solid (the outline inset by the glass depth on runs with
  windows, by 0.05 m on runs without: glass where a run has windows, the
  roof's swatch on top (the part's `roof.swatch`, catalogue 1.3; also on a
  cornice's or eave's top); its `far_swatch_mix` its front faces' area per
  swatch, which the far colours mix: see From afar) and, where any face has
  windows, a `frame` solid (spandrel rings round the outline, piers and
  corners, mullions; no far mix; a ring between two window bands is a
  solid slab, its part behind the glass unseen inside the core, and the
  tier's first and last rings go round the core, whose bottom and top lie
  in their planes). Each solid is `{ id, zone, tier,
  vertices: [[u, v, z]], local: [[along, up] | null], triangles,
  ranges: [{ swatch, ranges: [[first, count]] }], far_swatch_mix:
  [{ swatch, area_m2 }], ev }`, in the building file's frame (origin
  `e0.start`, u along `e0`), heights above the base.
- `report`: `{ honoured: [{ param, zone?, value, ev }] (only what the
  geometry shows), not_drawn: [{ param, zone?, value, reason }] (a
  cannot_tell pick not dressed by rule names what is drawn instead), listed:
  [{ what, reason }] (the massing's own: levels out of range, a box drawn
  whole as its base), faces: [{ edge, kind: party | street | side,
  seen, dressed_by: "seen" | "rule" | "party", ev, party: [{ from, to,
  neighbour, up_to_m }] }], counts: { faces, seen, dressed_by_rule, party,
  street }, runs: [{ id, edges, street, length_m }], storeys: [{ zone, z }],
  tiers, openings: [{ edge (its middle's), run, storey, from, to (metres
  along the run), run_length_m }], marks: { <number>: { value, ev } },
  triangles, checked: { near } }`.
  Throws, naming the building, on a stale look, a building in map parts, a
  massing field missing or unmarked, a neighbour reaching into the outline,
  an outline too narrow for the depth, more than 31,000 triangles (the
  building file's limit), and a file its own checks refuse. A building that
  only its window frames would take over that limit is drawn without them,
  in all its pieces, and the report lists it.

**Vertical strips** (window_arrangement `vertical_strips`, catalogue 1.2,
PHP-331): the family's bays, each a strip of glass between piers 1 m wide
(guess, mark `strip_pier_m`) standing at the wall's face the full height
of the tier; the window band is the window shape's, as for punched windows;
the rings between floors (the spandrels) stand back in the glass's plane,
0.03 m in front of it (mark `strip_spandrel_back_m`), in the frame colour
(the wall's where frame_colour has no swatch, as mullions do), so the piers
read as unbroken.

**Sloping roofs.** On a single unchanged outline the build chooses the roof
once for all distances (docs/HEIGHTS.md, Roof shapes). When the map and
survey leave the shape unknown, the look's `roof_shape` can supply a gable,
hip or single slope. For a complex tile roof on one simple outline,
the generator estimates connected ridges from the inside diagonals of
the outline's triangulation. Heights follow clearance from the eaves.
The roof report marks the pitch and ridge layout as guesses. The older `pitched_roof` flag alone gives no shape.
The box height remains the highest point. The generator ends the façade grid 5 cm
below the lowest eave. The last 5 cm of wall are part of the roof solid so
that its underside and slopes enclose a solid even at the lowest edge.
This allowance is marked as a guess in `gable_seat_m`. The solid uses the
same slope triangles and ridge cuts as the box. Its sides use the last
tier's wall swatch and its slopes use the look's roof swatch. The far
wall mix includes the gable walls and covers the slopes as well.

**The overhanging eave** (roofline `overhanging_eave`, catalogue 1.2,
PHP-331) is drawn by the cornice's path (`LEDGES`, one ledge code): a slab
0.3 m thick reaching 1.2 m out (both guesses, marks `eave_m`, `eave_out_m`,
within the building file's 1.5 m overhang) round every exposed face of the
top storey, street or not; none along a party face. The top tier stops
under it and its windows run up to 0.06 m under the slab; the solid is
`eave`; where a sibling stands on the top it stops under it, listed, as the
cornice does.

**A ledge gives way to a sibling** (rule C, owner 2026-12-08; both ledges,
one rule): along each face, the stretch within the ledge's reach and 1 cm
of a sibling standing beside it through the ledge's height has no ledge,
cut across the face; a stub shorter than twice the ledge's depth (2 × out:
2.4 m for the eave, 1.2 m for the cornice) that a cut leaves is dropped (a short face no cut touches keeps its ledge). Listed: "the eave
gives way to a sibling beside it: X m of N faces without it, S stubs under
2.4 m dropped". The strips are then kept clear of the sibling by its
clearance (its ring grown by the reach) as before. Every kept strip starts
at its own wall, so a sibling's clearance cannot leave open air between a
strip and the wall (n08's thin wing beside its tower). Where projecting
strips meet across a narrow mouth, the generator keeps the well behind
them open through both ledge caps and lists it under roofline. The well
must have a valid ring entirely inside the ledge.

The cornice (roofline projecting_cornice, where the top storey has a street face) is
the top 0.85 m of the building as one more plain tier and one solid,
`cornice`, with the roof: its outline is the outline united with a 0.6 m
strip outside each street edge, bevelled at convex corners. Being one prism
it shares no edge with another top face (the second review pass measured
rounding overlaps where a separate cornice met the top tier's caps). A run
whose glass depth from both sides would close the core (a fin narrower than
twice the depth), or put it through the frame (a sharp tip), has no windows
in that tier; `report.listed` says so.

`toBuildingFile(out)` returns the building file: `fit` from the look's
record with the massing's base, `members: []`, `frame { origin: "e0.start",
u_along: ["e0"] }`, one `solid` volume per generated solid with `parts` per
swatch (every triangle in one; a solid with a triangle outside them is
refused: a volume has no colour of its own), `far: "none"` (the file is
drawn near only: From afar), `ev` a guess mark naming the look and which
faces were seen. No `made_by` (it names a script's hash,
which a file made in memory has none of).

## What it draws (slice 1)

The coverage table (`COVERAGE` in `look-facade.mjs`) gives every catalogue
value its fate; a test fails when a catalogue value has no entry. The
rules, the numbers and what is not drawn are in that table and in the
module's head; the report lists, per building, each pick honoured or not
drawn with its reason.

**The base is a count of storeys** (PHP-330, catalogue 1.2, 2026-12-07):
`one_storey` is one, `multi_storey` carries its own whole count, `storeys`,
2 to 20 (the catalogue value's range; a count missing, out of range, not
whole, or given with another pick is refused by name). The base is laid out
by the same grid code as every storey: its **ground row**, 1.3 storeys high
(a guess, mark `base_storey_m`; one row, so its `large_glazing` is one band
from 0.3 m to 0.8 of the row: PHP-299), which alone carries the ground
frontage, then N - 1 ordinary storeys in the base's wall with the base's
own `window_arrangement` (below; an unseen one by rule: the body's, marked
guessed) on every face (mark `base_storeys`, the look's count). So a
7-storey stone podium of punched windows under a curtain wall is a glazed
ground row and six storeys of punched stone, then glass. A box too low for the ground row and
0.75 of a storey is drawn whole as one base row (as before); one too low for
the whole base and 0.75 of a storey has every storey drawn as the base; both
are listed. Catalogue 1.1's `multi_storey` (one row 2.3 storeys high, no
count) is gone: a 2-storey base stands as high but is two rows. A
double-height lobby with nothing different over it is `one_storey`.

**Two mapped floors.** When the usual extra ground-floor height would
swallow the second floor, give an ordinary one-storey base the same height
as the mapped storey. This requires a known building height and a floor
height within the accepted range. Guessed heights and explicitly tall
entrances keep the usual rules. Under a pitched roof, if the full
height supports two mapped storeys at 2.4–6 m each, the window rows may
fit down to 2 m each at the eave. The measured slope and peak stay fixed.
The report lists these compact rows as estimates.

**A tall ground storey** (PHP-334, catalogue 1.2 bundle, 2026-12-08): a base
with a ground row (`one_storey`, `multi_storey`) answers `tall_ground_storey`
true or false, one yes/no answer with no count. True draws the ground row
2.3 storeys high (a guess, `TALL_GROUND_ROW_STOREYS`; mark `base_storey_m`)
instead of 1.3, for a double-height colonnade, arcade or lobby; the base's
other storeys and the body stand over it as before, and the measured top
never moves. Mark `tall_ground_storey` (1 yes, 0 no) is the look's answer;
a part dressed by rule takes its donor's answer, a family default
`one_storey` is not tall, and so is a `tall_ground_storey` answered
`cannot_tell` (not seen, or not asked by a migration), marked `guess: the
family …'s default tall_ground_storey (not tall)` and listed. The low-box rules above use the tall row's
height and name it when they list. The base's windows over the ground row follow the base's own
`window_arrangement` (below), so a stone podium of punched windows stands
under a curtain-wall body.

**Window frames.** Glass in a punched or grid opening has a frame on all
four sides when the frame colour is light or dark (a guess by rule counts):
`window_frame_m`, 0.08 m wide, standing 0.03 m off the glass. Storefronts and
glazed zones have none. An outline whose frames would take more than 10,000
triangles is drawn without, and so is a building they alone would take over
its 31,000, in all its pieces. The report lists both.

**Horizontal sash divisions.** An explicit `window_panes.sash` puts one
flush horizontal division across each surviving punched body opening.
It uses the resolved light or dark frame swatch (which can be guessed by
rule). It needs a glass swatch and a frame colour with a known hue. The
report credits the division and its colour only where drawn, independently
of mullions and strip spandrels.
An absent body, another arrangement, unavailable swatch or no fitting
opening leaves the sash listed with the reason.

The midpoint is the middle of the actual window band after clipping a
member to a piece. Base, ground glazing and top get no sash, even when
a tier crosses zones. The height is guessed (`sash_height_m`, 0.06 m).
Two shared cuts around the core add four triangles per merged side per
eligible row. Closed sides stay wall. The same piers mask both glass and
division, including gaps on party and partly windowed sides. The drawn
collision surface has new triangle edges on the existing plane. In the
core's far mix each open run transfers its final glazed width times the
sum of the emitted division heights from glass to frame before rounding.

**The window arrangement per zone** (catalogue 1.2): a parameter whose
catalogue zones are more than one is answered per zone, `{ base, body, top
}`, with `same_as_body` only in the base and top, resolved to the body's:
`wall_material`, `wall_colour` and `window_arrangement`. Each storey takes
its zone's arrangement (bays, window band, glass depth, rings and
mullions); storeys of two arrangements are never one tier. The body's
arrangement is the one `window_shape`, `window_panes` and `frame_colour` are
judged on. The report gives the arrangement per zone: honoured where that
zone's storeys have windows (the ground row's street glazing is the ground
frontage's, not the base's arrangement), not drawn for a zone the box has
not got. An unseen zone takes the donor part's zone, else (base, top) the
body's ("guess: the body's window arrangement, by rule"), else its family's
default. Marks: the body's under the plain names (`bay_m`,
`glass_depth_m`, ...), a drawn zone arranged otherwise under its zone's
(`base_bay_m`, ...).
The near model estimates one closed shutter for `vehicle_entry` and one
pedestrian door for `service_doors` per described part at ground level.
Splitting a part into pieces does not multiply its doors. A door can
share a façade with shop windows. It reserves its bay before the ground
windows are drawn, even on a building with no distinct base. Upper rows
keep their windows. The catalogue describes kinds of doors and gives
neither their count nor their positions.

The wider door gets first choice. The generator prefers photographed
edges, then street frontage, then available width. It centres each door in
a clear stretch, shifting a shutter when needed to fit a service door beside
it. Doors stay clear of corners and neighbouring walls.
The report marks the edge, centre along that edge, width and height as
guesses and lists doors that cannot fit. These panels have no passage
through them. `open_colonnade`, `main_entrance` and canopies remain undrawn.

The build samples ground under each proposed doorway and street glazing
bay at intervals of at most half a metre. A rise above 5 cm raises the
threshold or sill to clear the highest sample. The head of a shop window
stays fixed. A door can shorten within its minimum clearance, then tries
the next available bay. The report lists rejected spans. Upper floors,
passage cuts, raised structures, supported buildings and roof elevations
retain their existing datums. A standalone preview without terrain keeps
the original level thresholds.

## In the build (wiring step W1)

- **Where a look lives:** `<square>/buildings/<map key>/look.json` in the
  place's world tree, the folder a building file would have (docs/BUILDINGS.md,
  Where files live). It is an input (evidence "seen"), its `written` naming
  the model, date, catalogue and run record. A folder holds a `building.json`
  (a hero) or a `look.json`, never both: both are refused by name, as is
  neither.
- **Read and refused as a building file is:** `readLook` (a version 1 look,
  a placeholder model or run record refused by name), then the building
  file's rules (in the map and the place, not cut by rule b, drawn, one
  polygon, exceptions below), its fit record against the map, and
  every part covering a member the build hosts in that building (a part for
  another building's member is refused by name).
  These fit refusals stop the build before the ground is solved.
- **Courtyards.** A way or relation with one outer ring and any number
  of separate inner rings can take a flat-roofed look without members
  or passages. `fitRecord(outline, courtyards)` adds `fit.courtyards`
  for the look. Each open ring is recorded as east and north offsets in
  metres from the fitted outer e0 start. The check accepts reordered
  courts and changes of start and winding. A missing or added court, a
  changed vertex count or a point displaced over 0.05 m fails the fit.
  Joined map points form the inner walls. The plan shows the openings,
  and the photo labels and `seen_faces` still refer to the outer ring.
  The core, frame slabs, roof and collision leave the openings clear.
  Overlap with a neighbour excludes the open courts. The depth check
  measures from the nearest wall, including the walls of each courtyard.
  Courtyard walls use the tier's wall finish. Where a glass inset would
  reach a court the generator closes conflicting runs and lists them.
  The far boxes retain the original map holes. Ground-step edge numbers
  continue after the outside edges, following the map's inner rings.
- **Passages through a single ring without members.** Once the ground is
  solved, the build requires every planned passage cut and slab to survive.
  At level 0 it keeps the original lower walls and slab undersides up to
  0.1 m above the highest stored ceiling. The look starts at that seam,
  keeping the original floor grid. The lower boxes use the distant wall
  colour. No door or window is generated across a portal. No room for the
  upper wall, or an incomplete cut, stops the build. Level 1 keeps the
  original cut boxes and levels 2–4 keep the closed outline as before.
- **Dressed with the build's own shapes**, never a stored massing, once the
  boxes are measured:
  - the map's ring as the fit check reads it;
  - its base and height as its box stands (the lowest outline ground, the
    height taken, the never-buried net's lift), each with its evidence mark;
  - in parts, the members the build hosts in it with their spans and
    storeys as rule e takes them;
  - the streets within 60 m: the vehicle classes and pedestrian streets on
    the ground, never footways;
  - its neighbours by their drawn outlines and their tallest drawn height
    (a hero's highest solid, a building in parts' highest band, else its
    box): a party wall is plain up to it.
  A look the generator refuses stops the build, every refusal listed. Where
  the build refuses the building's parts (its outline less its parts, or a
  band, will not clean), the look dresses its outline as one piece with the
  outline's look, and that is listed. A roof, or a building on a raised base,
  with a look: refused (NOT YET BUILT).
- **Drawn as a building file at T0:** the generated file goes through
  `readBuildingFile`, `fitCheck` and the building-file drawing (near only);
  nothing generated is stored in the tree. No look: the building is
  massing, as before.
- **From afar (T1 to T4; PHP-222 branch 1, the owner, 2026-12-06):** the
  building is its record's boxes, the very boxes the plain build draws for
  it (its outline's box, or in parts its bands: `building-parts.mjs`
  `stackBands`, `bandedNearBoxes` at T1, `bandedShells` at T2 to T4), in
  the look's colours: one surface per band (`farSurfaces`), the mix in
  linear light of the far mixes of the generated solids standing in that
  band, each weighted by the share of its height inside the band, with the
  roughness and metallic of the band's largest swatch; one surface for a
  building not in bands. The boxes are drawn in the vertex-coloured `piece`
  material (docs/TILES3D_FORMAT.md). A box takes its
  colour in one place (`paintBoxes`), by the band it was cut from, which
  every box carries there; a box that lost its band is refused, so no step
  can drop a colour unseen. A band no generated solid with a far mix
  stands in is refused (no colour is guessed). Nothing of the generated
  file stands in afar: no far union, no far `plan`. Within a band, two
  pieces with different looks are one mix (a colour per piece in a band is
  branch 2's, world/look-wall-grid).
- **Listed:** `todo.json looks` (per look: its `written`, fit, triangles
  near, colours near and far (far: one per band, `#rrggbb`),
  its faces (kind, the street ids that make a street face, openings; per
  piece in parts), pieces, picks honoured and not drawn, what it lists, requests, steps) and
  `todo.json fidelity` (`configured`, `family_hero`, `unique_hero`, and counts with `massing`).
  Both are always written, a place with no look too (`looks: []`).

## The catalogue in the kit

`pipeline/kit/catalogue.json` is catalogue 1.6. The six choices added in 1.5 fit the existing 22 questions.

- `family.row_housing` uses 3 m default storeys and bays for low attached homes. Measured dimensions and mapped floor counts retain precedence.
- `window_panes.paired` draws a vertical divider on eligible punched or grid-infill windows.
- `wall_colour.blue_grey` and `roof_colour.brown` have dedicated swatches. The opaque frame of a glass wall stays flat.
- `roof_shape.stepped_gable` uses parallel offset gables where the footprint supports them. An unmatched step is reported with the actual shape drawn.
- `rooftop_features.vents` draws short capped pipes at near distance. The photograph establishes presence. Pipe count, size and positions are estimates. Larger equipment is a separate answer and can coexist.

Catalogue 1.4 added `roof_shape` and `ridge_axis` to record visible roof geometry. These observations can flag disagreement with a built roof. Map and survey precedence stays unchanged.

Catalogue 1.3 (2026-12-10, the owner:
"it's silly we don't have it"; "Roof color and material should just be part
of the looks catalog"): catalogue 1.2 with two parameters for the whole
building, `roof_material` (membrane, gravel_or_pavers, tile, shingle,
metal, planted) and `roof_colour` (white, light_grey, mid_grey, charcoal,
tan, terracotta_orange, green: wall_colour's words a roof shows, so one set
of colour words seeds the palette), each one pick, **answered from the
top-down aerial (`aerial.jpg`), not the street photos**, `cannot_tell` when
there is no usable aerial (`changes_since_1_2`). Catalogue 1.2 (2026-12-07,
PHP-330) was 1.1 as picked in the shootout, with `multi_storey` answered
with its whole number of storeys (`storeys`, the range in its value's
`answered_with`) and `one_storey` covering a tall street storey with
nothing different over it (`changes_since_1_1`). A look written against
an older version is refused until it is converted to 1.6 (Catalogue
migrations, below). An earlier change
kept the version (2026-11-29): `projections.bay_windows_solid`'s definition
no longer names a city ("as on many older town houses" for "as on San
Francisco houses"), since the picking model reads it.

## For the picker: answering in look version 2

[The catalogue](../pipeline/kit/catalogue.json) defines how to choose
answers, including the evidence for each roof field and the conditions
for second-part details. The bundle maker formats these instructions
as `catalogue.md` without rewriting them. The prompt below covers
photo identification, visibility, citations and delivery.

## The look prompt

Both automatic writers load the block below once at dispatch. The evidence bundle
is reusable across prompt changes. Its manifest marks it ready. Writers
ignore any old `PROMPT.md` in that folder. The run records the prompt hash.
Use a fresh `--tag` to ask again with changed instructions while retaining
the original answers and captures.

````text look-prompt
# Task: describe one building with the catalogue

Would someone who knows this street recognize this particular building in a model based on these photos? We want the features that give it its identity at street level. Exact reproduction is unnecessary. Leave it grey if its character would come mostly from guesswork.

The target is outlined in red on `plan.png` (north up, lettered sides, green camera positions and directions). `facts.txt` gives the map, survey and camera details. Yellow lines in `photos/*.jpg` mark where the intended wall projects, even when something else blocks it. `aerial.jpg` is north up.

## Is the reference clear?

Give one `shows_building` judgment across the street photos. Several views can complement one another. A crop might show the stepped parapet and deep window bays that define the building. A whole frame of its back wall might tell you very little.

- `"yes"` — You can identify the target and see enough to make it recognizable. A simple, unmistakably plain facade counts.
- `"partly"` — You can attribute some detail to the target, but its defining features are still unclear.
- `"no"` — You cannot reliably distinguish the target from its neighbours or see any usable detail of it.

Only `"yes"` gets a look. In `why`, name the decisive views and what they reveal or leave uncertain.

In `photos`, mark each street photo `"usable"` for detail attributable to the target or `"too_little"` otherwise. Only usable street photos belong in `Seen in:`. For each pick, cite usable views and `aerial.jpg` as specified in `catalogue.md`. If all are `"too_little"`, answer `"no"`. For `"no"`, use `["cannot_tell"]` for every pick, `"none"` for every basis entry and `"low"` confidence.

## Then describe it

Copy answer-skeleton.json and replace every `"FILL"`:
- `summary`: starts with `Seen in:`, then names by file name every usable street photo (or `none`), then one short sentence on what the building looks like.
- `confidence`: `"low"`, `"medium"` or `"high"`: how sure you are of the answers as a whole.
- `answers` follows `catalogue.md`. Include any additional fields it requires.

Copy basis-skeleton.json and replace every `"FILL"`, one entry per answer (wall_material, wall_colour and window_arrangement per zone: base, body, top), with what that answer rests on:
- the file names of the photos in which you saw it, separated by commas (for example `"n00-s1.jpg, n00-o.jpg"`), or
- `"none"` exactly when the answer is `["cannot_tell"]`, or
- `"same_as_body"` exactly when the answer is `["same_as_body"]`.

A tiny made-up example (an excerpt: a real answer has every parameter). It is NOT this building: it is an imaginary three-storey brick warehouse.

```json
"summary": "Seen in: n00-s2.jpg, n00-o.jpg. A three-storey brick warehouse with arched windows.",
"answers": {
  "wall_material": { "base": { "pick": ["same_as_body"] }, "body": { "pick": ["brick"] }, "top": { "pick": ["same_as_body"] } },
  "roofline": { "pick": ["plain_parapet"], "better_option": "A stepped brick parapet with a stone coping." },
  "projections": { "pick": ["fire_escape", "fascia_sign"] },
  "base_height": { "pick": ["one_storey"], "tall_ground_storey": false },
  "rooftop_features": { "pick": ["cannot_tell"] },
  ...
}
```
and in the basis: `"roofline": "n00-s2.jpg"`, `"rooftop_features": "none"`, `"wall_material": { "base": "same_as_body", "body": "n00-s2.jpg, n00-o.jpg", "top": "same_as_body" }`. `storeys` and `tall_ground_storey` have no basis entry of their own: the basis of `base_height` covers them.

Do not use any outside knowledge of where this building is, its address or its name, even if you think you recognise it. Signs and lettering in the photos are not clues to look up.

## What you write

Write two files with the Write tool, strict JSON (no comments, no trailing commas, no code fence), into the run folder the instructions you were given name (`run-N/` inside this folder):
- `answer.json`: the filled answer-skeleton.json.
- `basis.json`: the filled basis-skeleton.json.
Never create, edit or delete any other file. Finish by returning one line: `done`, then the value of `shows_building.answer`.
````

## Landing a look: the bar

A look needs a clear street reference for the specific building. The writer
makes that judgment once in [the look prompt](#the-look-prompt). Only a
`yes` proceeds to preview and writing. It must also read (`readLook`), draw
without a generator refusal and be the only look for its building.

`tools/looks-check.mjs` runs the build's fit and shape steps on the joined
map. It takes the building parts from that map and the height and roof
measurements from the batch's selection. A preview failure stops the batch
and stays in `check.json`. Only a writer's answer can trigger a writer retry.
The preview keeps neighbouring buildings
in place. It estimates level ground at each surveyed foot, using the
target's foot for unmeasured neighbours and zero if neither has one.
Only a full build can check grading, pier support and surrounding edits.

## Which buildings get what (owner, 2026-12-10)

The owner's words: "Buildings will get a decorated look if possible. They
will get the hero treatment if they end up on the handpicked list, and
otherwise they will stay grey for now".

- **A look** for eligible buildings with clear references (In the build, above).
- **A unique hero** (a `building.json`, docs/BUILDINGS.md) only for a building on
  the place's hand-picked hero list. The lead drafts the list, each entry
  with a one-line reason; the owner approves every entry. The list names
  real buildings, so it lives with the place's building files in the
  places repository (docs/BUILDINGS.md, Where files live).
- **Grey** for everything else, for now.

A look is **decorated** (`configured` in the build). A **family hero** (a
member file, docs/FAMILIES.md) and a **unique hero** (a building file) are
drawn as [building files](BUILDINGS.md#building-fidelity) and counted
`family_hero` and `unique_hero`. Grey is massing.

No formula or computed queue picks heroes. In a study of one (its author's
numbers, not reviewed), ranking downtown by fame and prominence put 23 of
its top 30 on public lists of tall buildings and landmarks, and doubling
the score for pipeline failures lowered that to 16. The lead's reading: a
hand list drawn from the same public lists does at least as well with no
machinery, and the owner chose it (`DECISIONS.md`, 2026-12-10; PHP-364,
PHP-368).

## Writing looks for the whole place (owner, 2026-12-10)

New catalogue looks default to DeepSeek V4.1 Flash
(`deepseek/deepseek-v4.1-flash`). The batch sends the shared look prompt, facts, catalogue, answer and
basis templates, plan, marked street photos and aerial directly through
Vercel AI Gateway using `AI_GATEWAY_API_KEY`. The response and request
hash stay in the private run directory. Kimi runs still use fx with strict
Token Pass routing. The default run tag is
`deepseek-v4.1-flash`. Existing looks stay in place. For an older Kimi
batch, explicitly pass `--model moonshotai/kimi-k3.1-pro` to resume its runs.
The 64-building comparison used structured Gateway calls and cost about
$0.008 per building. Full looks with photo evidence, suggestions and retries can cost more.
The [Gemini Decision 2 trial](model-notes/2026-12-15-decision-2.md)
illustrates why we count failed attempts in the cost per accepted look.
Only 3 of 14 passed, and one of those failed preview.

Photo marking and plan rendering use ImageMagick 7. Check `magick --version`
in the shell running the batch. The offline batch tests use it too.

Run a batch with one command (PHP-369), or [pause for local authoring](#local-authoring).
`node tools/looks-batch.mjs <batch folder> --build-refusals <the last build's
error output> [--to-places <places worktree>]`. The folder is in the data folder
(photos never enter the repository) and holds the plan the place's own
selection wrote (`plan/batch.json`, `plan/osm/`, `inputs/`: the header of
`tools/looks-make.mjs` lists them). The steps are street and aerial capture
(`tools/lib/looks-capture.mjs`, `looks-aerial.mjs`: Browserbase only, which
handles Google's challenge pages), the bundle maker, the model fan-out (four at a time for DeepSeek, five for fx, one
retry), the check, and the look written into `bundles/<id>/look.json`, with
`report.json`. It refuses loudly, with an exit code and a reason: a plan
listing a building the last build refused (read from that build's own error
output, the one source: `--build-refusals` is required, there is no second
list; exit 2, before anything runs); a duplicate id or map key in the plan; a
challenge page still there after 30 s, a consent wall, four failed loads, or
a view that fails every try (exit 3); a building with no usable photo or no aerial (listed,
before any model call); the fan-out failing (a Gateway or fx error, or a non-Token Pass result for fx); more
than 10% of the batch invalid after the retry (no look written). A building
with a valid `partly` or `no` counts as `no_look`, without a retry. Neither
delivers a look, even if an older file exists in the bundle. A batch does
not remove existing place inputs. On resume, each capture needs an image and matching metadata. The capture
step preserves incomplete pairs in a separate folder before retrying. A
different building key or street view ID stops the run. Before dispatch,
the batch checks each writer
bundle against its planned map key and the manifest hashes of its marked street
views, aerial, plan and `fixed.json`. Missing or changed files stop the batch with exit 2,
including on resume. This checks the files available to the writer. It cannot
verify which files the writer opened. `report.json` carries the tokens and
`cost.estimate_usd`, an estimate at the AI Gateway's list price (the price and
its source are beside it). For DeepSeek, `cost.gateway_usd` sums the Gateway receipts including retries and resumed responses. A resumed response adds no new charge.

`--to-places` copies the finished looks onto a places branch
(`world/world/<square>/buildings/<map key>/look.json`), all or nothing: every
target is checked first, files are staged then renamed in, and a failure part
way rolls back. It refuses, naming the building: a places folder of another
place (its `world/place.json` origin differs from the batch's
`inputs/joined-place.json`); a `building.json` for the map key in any square;
a look for it in another square; a differing look already there, unless the
building's plan entry says `"replaces_landed": true` (a re-ask; that flag with
no landed look is refused too). An identical look is a no-op. Landing is
separate: a build, one short independent review, the gate once, the lead
lands it.

Review accumulated `better_option` suggestions together. The 1.5 review used saved descriptions where they clearly supported an approved choice. Ambiguous cases retain their existing picks and suggestions.

### Local authoring

To write the looks yourself, prepare the same evidence with `WK_BB` set for
capture. Neither step needs an external writer credential.

```sh
node tools/looks-batch.mjs "$BATCH" --build-refusals "$LOG" --prepare
```

For each ID in `prepared`, work in `bundles/<id>/`. Follow [the look
prompt](#the-look-prompt) using `facts.txt`, `catalogue.md`, `plan.png`, the
marked street photos and `aerial.jpg`. Copy `answer-skeleton.json` and
`basis-skeleton.json` to `run-local/answer.json` and `run-local/basis.json`
and fill in both copies. Leave the map ID and fit in `fixed.json` untouched.
The batch lists buildings with no usable marked section separately in
`no_look_from_photos`. They need no answers.

Set `WRITER` to the model ID that authored the answers and resume offline
with the last build's error output. Add `--to-places "$PLACES"` for delivery.

```sh
node tools/looks-batch.mjs "$BATCH" --build-refusals "$LOG" --from-run run-local --model "$WRITER"
```

Resume checks the plan against build refusals and the prepared evidence,
then runs `looks-check.mjs` on each answer. Only a valid `yes` gets a look.
Inspect `run-local/check.json` for problems. The run records the hashes of
both answers and the evidence manifest. Use a fresh run name if you revise
the answers or rebuild the bundle with changed evidence. There is no automatic
retry. Local usage is unmeasured, so `tokens` and `cost` are `null` in `report.json`.

## Catalogue migrations

The owner's decision of 2026-12-09: a catalogue change is a **migration**.
Each version bump ships a script, `pipeline/migrations/catalogue-<from>-to-<to>.mjs`,
committed and tested with the catalogue change (tests/look-migration.test.mjs),
that **rewrites** the look files to the new version; the build and the game
read only the kit's version (one way: no reader takes two versions). Run it
over a places tree with `node tools/migrate-looks.mjs --date=YYYY-MM-DD
[--readings=<file>] [--write] <dir>`, which runs the one migration to the kit's version: every
look is converted or none (a refusal stops the run before anything is
written); it prints, per field, how many answers it carried, inferred and
did not ask. The previous step's script is deleted with the next bump
(every landed look is converted; its marks stay in them, its rules below as
history): one migration in the harness at a time. A look not landed and
still at an older catalogue comes forward one step at a time from the
commit that last had each step: for a 1.1 look, `catalogue-1.1-to-1.2` from
harness 0311b21e (a worktree at that commit; `node tools/migrate-looks.mjs
--date=YYYY-MM-DD --readings=<file> --write <dir>`, the readings file `[]`
where none apply), then 1.2 to 1.3 from 882dbafa, 1.3 to 1.4 from 9623e220, 1.4 to 1.5 from 82a16294 and 1.5 to 1.6 from this checkout. Measured by the review
of 2026-12-10 on the 103 unlanded looks of 2026-12-07.

**1.5 to 1.6** adds the roof compatibility rule. The migration checks each
part and appends a migration record without changing answers or evidence.
If a roof conflicts, review the photos before converting the batch. Old
picker bundles must be regenerated so their instructions include the rule.

**One place for an answer's provenance.** Every answer the migration touches
carries `migrated` (and nothing else does; no sidecar):

```json
"base_height": { "pick": ["multi_storey"], "storeys": 3, "tall_ground_storey": "cannot_tell",
  "migrated": { "by": "catalogue-1.1-to-1.2",
                "marks": { "pick": "inferred", "storeys": "inferred", "tall_ground_storey": "not_asked" },
                "from": "summary", "quote": "a three-storey red brick podium",
                "was": { "pick": ["multi_storey"] } } }
```

- `marks`: one per field of the answer (`pick` and each `answered_with`
  field it has), each one of
  - `carried`: the old answer has the same meaning in the new version;
  - `inferred`: settled by the look's own text, quoted in `quote` from
    `from` (`summary`, the part's summary, or `<param>[.<zone>].note` /
    `.better_option` of the old answers); the migration checks the quote is
    there verbatim;
  - `not_asked`: the new question was never asked, or the old answer no
    longer settles it. The field is `cannot_tell` and is drawn by the
    unseen rule (the family default, or the body's for a base or top zone),
    marked as a guess in the report. A model's own `cannot_tell` (it looked
    and could not tell) has no mark, so the two stay apart.
  - `asked`: a `not_asked` field re-asked later from the look's recorded
    photos (the owner, 2026-12-09: "re-ask before landing"). The answer is
    the asking model's, the model that looked at the photos picking it (one
    context, PHP-345); `from` names the photo file (`<capture>.jpg`), `quote`
    says briefly what was seen in it, and `asked: { model, date }` names the
    model and the day. A field looked at again and still not told is
    `cannot_tell` marked `asked`. No other place holds it: the mark replaces
    `not_asked` in the same `migrated`, whose `by` and `was` stay. An answer
    is never asked and inferred at once (one quote, one source).
    The re-ask itself (this is its prompt; no other file holds one): for
    each field, look at the look's recorded captures and quote the one that
    settles it. Before answering `cannot_tell`, look at every recorded
    capture of the look (review round 2, 2026-12-09: n38's tall street
    storey was answered `cannot_tell` from n38-o while n38-s1 showed it).
- `was`: the old answer as it was (with its own `migrated`, if an earlier
  migration touched it), so a later re-ask has its text.
- `by`: the migration, which `written.migrations` lists.

The reader refuses a mark that disagrees with its answer (`not_asked` on
anything but `cannot_tell`, `inferred` on `cannot_tell` or without a quote,
`asked` without a photo, a quote or `asked`, `asked` with `inferred`, a
field unmarked, a migration not listed) and gives every mark and every
`cannot_tell` out as `provenance`. The look's `written` stays as written
(the model, date, catalogue and run record of the original) and lists the
conversion: `"migrations": [{ "from": "1.1", "to": "1.2", "by":
"catalogue-1.1-to-1.2", "date": "2026-12-09" }]`.

The building's report names each seen answer's source from that provenance,
per field (the honoured lines and the base's `base_storeys` and
`tall_ground_storey` marks): an `asked` field is `seen: asked <model> <date>
(<photo>)`; an `inferred` one is `inferred: <from> of look <model> <date>, by
<migration>` (the look's `written` model and date); a carried or unmigrated
one is `seen: look <model> <date>` when a face was seen. With no visible
faces, only aerial observations of roof material, colour, shape, ridge axis
and rooftop features retain that label. Façade fields, including the roofline
and base dimensions, get the rule's `guess:` line. Explicit migration
provenance and measured heights retain their own evidence.

**The least certain first:** `node tools/look-marks.mjs <dir>` lists the
looks sorted by how many fields are inferred or not asked, each with its
fields, and the models' own `cannot_tell` counted apart, so the least certain
can be re-asked later. No forced re-examination of every look per bump.

**1.4 to 1.5** carries all existing answers unchanged unless a reviewed
reading matches the building, part, field and exact suggestion. The optional
readings file is an array of objects with `map_id`, `part`, `field` (including
zone where applicable), `quote` and `pick` (the new value ID). Run without
`--write` first to see inference counts. Stale, duplicate or unused entries
stop the conversion. The original answer including any previous provenance
is kept in `migrated.was`. A vent reading replaces the equipment choice
only where the review established that the suggestion meant small pipes.

**1.3 to 1.4** (`catalogue-1.3-to-1.4`) adds `roof_shape` and `ridge_axis` to each part as `cannot_tell` marked `not_asked`. Existing finishes and wall edges supply no evidence of slope or ridge direction.

**1.2 to 1.3** (`catalogue-1.2-to-1.3`, retired with 1.4): `roof_material` and `roof_colour` are added to every
part of every look as `cannot_tell`, marked `not_asked`, with `was: {}`
(there was no old answer); nothing else is touched. No reading: a look's
text was written from street photos, not the aerial the roof is asked from.
A not-asked roof is drawn in today's roof (`roof_default`) until re-asked.
A look not at 1.2 (one already converted included) or with a roof answer
is refused. Measured on places main 505fc4d's 249 looks (a copy;
2026-12-10): 249 converted, `roof_material` and `roof_colour` 0 / 0 / 249,
and in every one nothing changed but those two answers and the migration
listed (the 68 landed before next-200 among them).

**The roof re-ask** (the owner, 2026-12-10: "Get an initial set of roof
attributes now"): the `asked` mark above, from the look's aerial. One fresh
agent per building looks at the building's `aerial.jpg` (and `plan.png`
for the outline: the aerial has none) and answers both fields; `from` is
`aerial.jpg`, `quote` says briefly what was seen on the roof, and `asked`
names the model and the day. A roof still not told is `cannot_tell` marked
`asked`. Only a field marked `not_asked` is re-asked. It runs as a look is
written, with the looks' one runner (the shootout folder's
`tools/fx-bench.mjs --task=REASK.md`, Kimi on Token Pass): the bundle maker
writes the prompt below as the bundle's `REASK.md` when the bundle has an
aerial, `tools/check-reask.mjs` checks each answer, `tools/reask-answers.mjs`
gathers the valid ones (all or none) in the 1.2 re-ask's answers format, and
its apply step (`tools/reask-apply.py`, all or none, single-part looks only)
writes them into the places tree. Its prompt (no other file
holds one; the bundle maker reads it from here):

```text roof-reask-prompt
You answer two questions about one building's roof, from a top-down aerial photo. Open plan.png (the building to describe is the one outlined in red; north is up), aerial.jpg (a satellite view looking straight down, centred on the building, north up) and catalogue.md (read only roof_material and roof_colour: their value ids and what each means). Use only these ids.
The aerial has no outline, and it may carry map labels: ignore the labels. Match plan.png's red outline to the aerial: its shape, the streets and the neighbours. Look only at the roof inside that outline.
roof_material: what covers most of the roof. roof_colour: the colour that covers most of it. Leave out equipment boxes, solar panels, shadows and anything standing on the roof.
If the aerial does not show this roof (no aerial, the roof in shadow, hidden by the lean of a tall building, or only a blur), answer ["cannot_tell"] for that field. Being unsure is not a reason for cannot_tell: pick the closest value.
If no value fits exactly, pick the nearest and add better_option: one sentence saying what is really there. Never add better_option to cannot_tell.
Do not use any outside knowledge of where this building is, its address or its name.
Write reask.json, strict JSON with the Write tool, into the run folder you were given, exactly in this form:
{"roof_material": {"pick": ["<id>"], "quote": "<what you see on the roof, a short phrase>"}, "roof_colour": {"pick": ["<id>"], "quote": "<what you see>"}}
(with "better_option" beside pick only where it applies).
```

**1.1 to 1.2** (`catalogue-1.1-to-1.2`; retired with catalogue 1.3, its
script deleted, its marks kept in the looks it converted):

- `base_height`: 1.1's `one_storey` ("about one ordinary floor high") is
  carried, `tall_ground_storey: false` carried; `no_distinct_base` carried.
  1.1's `multi_storey` ("clearly taller than one ordinary floor") covered
  both a base of several storeys and one double-height storey, so it is
  `not_asked` unless the look's own text settles it (a reading); then
  `one_storey` with a tall ground storey, or `multi_storey` with its count,
  and a field the text does not settle (the street storey's height) not_asked.
- `window_arrangement`: 1.1 asked the body's arrangement: the body is
  carried (with its better_option). The base is `same_as_body` where the
  base is `one_storey` or `no_distinct_base` (the catalogue's own rule),
  marked as the base's pick is; else `not_asked`. The top was never asked:
  `not_asked` (drawn as the body's by rule, as 1.1 drew it).
- A better_option that clearly names a 1.2 value (`overhanging_eave`,
  `vertical_strips`, `taupe`) gives that value, inferred; one only in doubt
  makes the answer `not_asked`, the quote saying why.
- The readings (which text settles what) are map data, so they live in the
  places tree beside the looks, never in the harness:
  `world/migrations/catalogue-1.1-to-1.2.readings.json`, a list of
  `{ map_id, part, param, zone, was, answer, from, quote }` (`answer` null
  when in doubt). The tool then took the file (`--readings=<file>`), its
  shape checked, and each reading against its look when it was used.
- A look already converted, or of another catalogue, is refused: the
  migration takes 1.1 looks only.

## Buildings held as several map members (looks per part)

`massing.members` lists the map's members of the building (the parts the
build hosts in it): `[{ id, outline (plan ring), lo_m, hi_m (metres over
the base, as the build's partSpan gives them), levels (the member's
building:levels or null), ev (the mark of its heights) }]`. The generator:

1. checks the look against the outline (with the members named) and each
   member's part against its member's ring (stale: refused; a part for no
   member: refused);
2. cuts the building into the build's own height bands
   (`building-parts.mjs` `stackBands`, the outline less its members as one
   more member, `outlineRest`);
3. in each band takes each member's ring clipped to the band, in member
   order, the outline's rest last, as a **piece** with that member's look
   (a member with no part takes the outline's look, listed); a member's
   pieces of one plan in consecutive bands are one piece. A piece with a
   hole (the outline's rest round a tower with no podium member, or a
   member round one hosted before it) is cut into simple pieces by straight
   lines through the hole along the building's axes (its outline's
   longest edge's or square to it, the one cutting less), until none has
   a hole, and listed
   (`what: "parts"`, "has a hole round w…: cut into N simple pieces"); the
   cut walls stand against each other as any two siblings' do; a part of
   a cut under 1 m² is not drawn, listed. A piece's
   ring is cleaned as the build cleans its plans; a corner of its cut lying
   more than 3 mm (`PIECE_OUT_M`, its set-back) inside the cleaned ring
   (a near-straight reflex corner the cleaning dropped) is put back, so a
   piece never reaches into its sibling;
4. dresses each piece as a building of its own from its bottom to its top,
   the other pieces passed as neighbours: a party wall where one stands
   beside it, none from one wholly above or below; a lower one hides no
   street above its top (whether a run faces a street is answered once per
   storey, a sibling hiding it only beside that storey's heights, as the
   party wall closes windows per storey up to that piece's top; another
   building beside it hides a street at every height, so a lot-line wall
   above a lower neighbour keeps the side_walls pick; everything else reads
   that one answer: a run is a street run, in the faces' kinds, their
   streets, `runs` and `counts`, when any storey of it faces a street; the
   cornice goes where the top storey does, the ground frontage where a base
   storey does; a face's party kind is still over its whole height, PHP-302,
   so a face against a lower piece is party and takes no cornice, the
   roofline's reason saying so); one
   standing on its top stops its cornice there; overlaps between
   pieces are by design and not refused;
5. takes each piece's storeys from its own member's levels where in range,
   else the family default; a piece standing on another has no base zone;
6. dresses every piece in the building's frame, its plan points as worked
   out (not rounded: the tiles' `tilePoint` is the one rounding of the
   plan; heights to 0.1 mm), and gathers the pieces' solids (solid ids
   `<part id>-<tier solid>`), and checks the whole file (`checkGenerated`,
   near only, with the members named in the fit record), refused as the
   check said it. (Until PHP-222 branch 1 a piece's cores stood in afar as
   their own plan, far `plan`, and a far form whose union cut a sliver
   where two pieces made a shared corner twice, a hair apart, refused the
   building naming PHP-222; a look has no far form of its own now: From
   afar, above.)

`report.parts` gives each piece `{ part, covers, z, report }` (the piece's
own report); `honoured`, `not_drawn`, `listed` and `openings` are the
pieces' together, each entry tagged with its `part`.

**What the runner passes for a multi-member building** (round 4): the
build's own shapes, never raw map rings, so the generator cuts what the
build would draw (a raw ring the build cleans or clips differently can
refuse, or split, where the build would not):
- `outline`: the map's own ring, as the build's fit check reads it
  (build-slice.mjs, the building-file loop);
- `members`: the parts the build hosts in the building, in its order,
  each `outline` its `partShapes.get(key).footprint` outer ring, with
  `courtyards` holding its inner rings, `more` its further polygons where the
  map draws it as several apart (each a piece; a look's part may not cover
  such a member: it is fitted to one ring), and `lo_m` / `hi_m` its span over the
  building's foot as `building-parts.mjs` `buildingsInParts` takes it
  (`partSpan`, with the never-buried lift of `boxOnSlope`), only the
  drawable ones;
- `levels`: the member's building:levels; `ev`: the mark of its span.

**Far forms:** none of the pieces' own (From afar, above: the build's bands
in the look's colours).

There is no `massing.drawn` (retired in round 7; given, it is refused by
name): the generator reads the map's ring and the members' rings as the
build reads them (`canonicalMultiPolygon`, rounded to the millimetre),
since the build refuses a building file whose outline rule b cuts, that has
holes, or that a passage crosses. Two pieces side by side are
listed per pair (`what: "slit"`): their walls stand 3 mm in each, a 6 mm
slit, until the pieces are cut from one outline (PHP-222).

**Listed:** a piece with a hole cut into simple pieces (see step 3), a member clipped to the outline (its area), two members
overlapping (area, heights, whose look is drawn), open air under a raised
member with nothing below (its area), a notch the cornice bridges, cornice
scraps a sibling cuts off, the cornice stopping under a sibling. Siblings
side by side keep their walls and roofs 3 mm apart (`SET_BACK_M`), so two
pieces' faces in one plane never meet edge to edge.

**Round 6.** (1) The frame's rings and the core follow the outline
simplified along runs of short facets: a soft vertex (turn under 20°) is
dropped where the chord past it stays on or inside the outline and within
5 cm of it (`RING_SIMPLIFY_M`, marked guess); the piers follow every facet,
and their backs reach 5 cm deeper into the core. A sawtooth of sharp facets
is not simplified (each tooth is its own run). (2) One member's pieces share
the member's storey grid (`grid_from_m`, `grid_top_m`, set by the generator):
a storey cut by a band line keeps its window band, clipped; only the piece
holding the member's top has a roofline; a member cut into pieces is
listed. (3) Unseen picks are dressed by rule (the owner, 2026-11-28: every
exposed side gets detail, unseen ones by rule and recorded as guessed): a
part whose family is cannot_tell takes the family and the body's treatment
from the outline's part if answered, else from the sibling part with the
largest shared wall; any pick still unseen takes its family's default
(`TREATMENT`, guesses; the generic one where no family is known). Each such
pick is honoured with `ev: "guess: dressed by rule from …"` or `"guess: the
family …'s default …"`, and the part is listed (`what: "dressed by rule"`).
An unseen pane pattern stays unseen, even with a donor.
Ornament, entrances, roof features, projections and second parts
are not drawn whatever is picked, so an unseen one stays listed as not drawn.
