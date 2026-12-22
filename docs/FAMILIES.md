# Building families

The build reads `member.json` and runs the named family. The
[registry](../pipeline/families/index.mjs) contains the housing family.
Start with [Heroes](REFINING.md#heroes) for the choice of approach or
[What exists](#what-exists-2026-12-18) for the implemented features.

## The gap

Before member files, the design of 2026-12-17 described three kinds of
detailed buildings.

- A **decorated** building used `look.json` and the general renderer.
  Its catalogue family supplied default answers and had no geometry of
  its own.
- For a **hero family**, the forked shelter and row housing scripts
  wrote a fitted `building.json` for each building at authoring time.
  The build had no record of membership. The shelter script still works
  this way and its results count as unique heroes.
- A **bespoke hero** used a `building.json` modelled for one building.

The places repository shows the gap being filled outside the harness: 846
looks and 91 building files, of which 33 come from per-building scripts;
19 of those import a geometry helper kept in another building's folder,
and two `instances.json` files hold builder parameters. A fix to a family
reaches none of its members until someone reruns each script.

The earlier project (treasure-island) built 175 of its roughly 213
buildings through three families (113 housing, 61 midrise, 1 pier) from
about 185 commits, where one hero building took 168 (LEARNINGS.md,
Families and rules give breadth). That breadth is what this proposal is
for.

## Decided (the owner, 2026-12-17)

1. **One tier.** Configured families and the hero-family tier merge. The
   way the two hero-family builders were made is not taken as correct.
2. **Not in looks.** A family is never a field of `look.json` or the
   catalogue.
3. **Members are curated by hand**, from dated photos. No detector for
   now: it would be hard to tune.
4. **Housing comes first** (amended by 10): the earlier project's housing
   is the right place to start, its members in the place.
5. **Families drive the shared kit.** Their repeated parts become the
   kit's first entries; the port does not wait for the kit (this changes
   ROADMAP.md, Port of the earlier project's island buildings).
6. **Families run at build time**, from member files, and the
   authoring-time builders are retired in the same step. The owner
   weighed it: a family fix reaches every member, but can also move
   members nobody looked at again, so the build lists the members a
   change moved.
7. **Names and counts.** The detailed tiers are **decorated**, **family
   hero** (built by a family from a member file) and **unique hero**
   (modelled for one building; the old "bespoke hero"), because not every
   building fits a family. Build reports count them apart: `configured`,
   `family_hero`, `unique_hero`.
8. **No one-off geometry in a member file.** A building the family cannot
   fully express is a unique hero.
9. **Shared attachments, for family heroes first.** A member may name
   attachments (an external stair, a rooftop tank, a canopy) from the
   shared kit, the same set for every family. Other tiers may use them
   later; not yet.
10. **A family hero is a configurable unique hero** (the owner, by voice,
    2026-12-17). It is held to a unique hero's bar: a member looks as good
    as the same building modelled on its own would. A family is not a
    cheaper grammar of blocks cut from the outline. The earlier project is
    evidence, not a template: its families are not copied, and the aim is
    at least twice its visual fidelity.

## What the earlier project teaches

Evidence, not a template (decided, 10). From its family READMEs, instance
list and retros (summarised; LEARNINGS.md has the measured parts). What it
teaches about the work holds; how it drew buildings is not copied:

- **Configs in the building's frame stayed small; baked geometry did
  not.** The housing configs held world-space wall frames, opening
  stations and literal roof triangles, up to 389 KB for one building, and
  could not be re-parameterised. The midrise config stayed small, but by
  cutting the footprint into blocks and filling faces with repeated bays:
  a look of its own, below a unique hero's.
- **A grammar grows a field per building unless stopped.** The midrise
  family grew dozens of opt-in fields (pergolas, ladders, umbrellas,
  string lights); the housing family's unit details were set by one
  building only; one generator took 43 commits in ten working days of
  such fields (LEARNINGS.md, Structured building data fails where it
  cannot own form).
- **Tags, footprints and colours only shortlist.** Membership was decided
  from street photos, comparing silhouette and massing, roof form,
  opening organisation, canopies and stairs; "a matching palette or
  six-metre cadence alone does not establish a fit".
- **The prototype did not fit real buildings** without stepped wall runs,
  per-building opening schedules and roof variants.
- **Quiet drops hurt.** The midrise family dropped windows where a bay was
  too narrow, and nobody saw it until openings were counted per face.
- **The family was approved once; every member was checked on its own**,
  in the built world.

## The design

### A family is a unique hero made configurable

A family produces what a unique hero has: the same building file, with
the same kinds of solids (prisms, stacks, free meshes), openings with
depth, real roof forms, trims and materials. What a unique hero fixes by
hand for one building, a family takes from its member's config. How a
family composes its building is the family's own: no shape of grammar
(blocks by clip, bays at a module) is prescribed.

A family is made from unique-hero work, not instead of it. It starts
from one building of its kind modelled to a unique hero's bar; the
choices that differ between buildings of that kind become config, the
rest stays in the family. Each further member either reproduces at that
bar from its config or shows the family what it is missing.

A member that looks worse than the same building would as a unique hero
is a fault of its family, fixed in the family. The bar is checked as a
unique hero's is: matched views of the built member beside dated photos
of the building (the human-visual-review skill).

### A family is harness code, run by the build

A family is a module in the harness: `pipeline/families/<name>.mjs`,
exporting its `name`, its `version`, a strict reader for its config (an
unknown field is refused) and `generate(config, site)`, which returns a
building file (BUILDINGS.md, The format). The families are listed in one
static index in the harness; a place has no registry.

The build runs the family every time, as it already runs the look
renderer: `build-slice.mjs` turns each look into a generated building file
and passes it through `readBuildingFile` and `fitCheck` before drawing it.
A member takes the same road. It is drawn at every tile level like any
building file, with the same overlap and stale-file failures. A
change to a family therefore reaches every member at the next build, and
the build's data lists, per member, the family, its version and a hash of
the generated building file, so a family change shows which members it
moved.

`site` is at most what the look renderer gets: the map's outline in the
building's frame, the base, the measured height, and later the survey's
roof reading, a ground sampler on the built ground, the members and what
the building stands on (the housing family takes the outline and the
base). A family never samples terrain or the map on
its own (CHUNK_FORMAT.md: families never sample terrain themselves).

### A member file per building

A member is one file in the building's folder, `member.json`, beside
notes, never beside a `look.json` or `building.json` (a folder with two is
refused, naming both):

```json
{ "format": "worldkit/member", "version": 1,
  "key": { "map_id": "w900200", "snapshot": "2026-01-15" },
  "family": { "name": "housing", "version": 1 },
  "written": { "model": "<model id>", "date": "2026-01-20", "description": "description of w900200, revision 1" },
  "fit": { "...": "the fit record, as in a building file" },
  "membership": { "photos": ["p1", "p3"], "matches": "two storeys under one gable; paired windows each side of a central door; an entry canopy", "differs": "a lean-to at the back", "reviewed": { "model": "<model id>", "date": "2026-01-21" } },
  "config": { "...": "the family's own fields, every number with an evidence mark" },
  "attachments": [ { "kind": "external_stair", "edge": "e2", "s": [4.0, 7.5], "to_storey": 1, "ev": "seen: p3" } ]
}
```

- **`fit`** is the building file's fit record without its base: the config
  names edges and stations, so a changed outline must stop the build, not
  slide the facade. The build measures the base (the lowest survey ground
  along the outline) and the height, as it does for a look, and hands both
  to the family, marked.
- **`config`** is written in the building's frame (edges, stations,
  storeys), never in world coordinates. Every number carries an evidence
  mark (BUILDINGS.md, Evidence marks). A field left out takes the family's
  default, marked `guess: the family's default`, drawn as invented and
  listed, as the looks do.
- **`membership`** is the curation record: the dated photos it was judged
  from, what matches the family, what differs, and who checked it.
  `reviewed` stays out until the check is done; the build says so.
- **`attachments`** places parts from the shared set of attachments
  (below) on this building: each names its kind and where it sits (an
  edge, stations along it, heights or storeys), with evidence marks.

A member file holds no geometry of its own. A config field is added to a
family only when a second member needs it; until then a building the
family cannot fully express, even with attachments, is a unique hero.

### Attachments

Attachments are kit parts that stand on a building without being part of
its family: an external stair, a rooftop tank, an antenna
cluster, a canopy, a ladder. They are one set for every family, so a
building that fits its family but for a tank stays a family hero.

What keeps the set from becoming a junkyard:

- A kind is added only when at least two buildings need it, the same rule
  as a family's fields; one building's oddity is still a unique hero.
- Each kind has a strict reader (an unknown field is refused) and is made
  and reviewed once, like every kit part.
- The family places nothing by itself: an attachment is drawn only where a
  member names it, from a dated photo.
- The build lists every attachment it draws, by building and kind, so the
  set's use can be read off and an unused kind removed.

For now only family heroes take attachments. Decorated buildings and
unique heroes may take them later, by a decision of their own.

The description stays an input of its own (BUILDINGS.md, Two artefacts,
not copies): a member is written from the description, the photos and
the measured numbers.

### Versions

A family's version changes when its config changes. Pre-alpha, the family
and every member change together: the harness change and the places change
land as a pair, and a member of an older version is refused by name.

### The kit

Parts that repeat inside a family (a window unit, an entry, a parapet, a
canopy, an external stair) are written once in `pipeline/kit/` and called
by families and, later, by unique heroes and the look renderer. Each part
records the model that made it; only reviewed parts from a strong model
enter the kit (REFINING.md, The plan for buildings). Swatches come from
the existing palette until the shared materials exist.

### Curating members

What must stay true, not a procedure:

- A member is confirmed from dated photos of the building itself. The map,
  the catalogue's pick, the footprint and colours only shortlist.
- The photos and the reasons are in `membership`.
- Someone other than the writer checks each member, against the photos and
  the built result (about eight images: LEARNINGS.md, Give a reviewer
  about eight images).
- The owner approves a family as a whole once; each member is still looked
  at in the built world (AGENTS.md, Done is in the built world).

The earlier project's member lists are the first candidates; its map keys
may still match, but each member is confirmed again from photos. Candidate
notes are free notes in the place, not a format.

## What exists (2026-12-18)

- **The member file**, version 1, read by `pipeline/lib/member-file.mjs`:
  an unknown family or family version, an unknown field, an unmarked
  number and attachments (no kind exists yet) are refused by name. Its
  fit record is checked by the building file's own check
  (`checkFitRecord`).
- **The family index**, `pipeline/families/index.mjs`, with one family:
  `housing`, version 2 (2026-12-19). Version 1 (2026-12-18) was lifted
  from 1212 Mariner Drive, the unique hero of step 2: a row of blocks, each two mirrored units under
  its own shallow gable, the upper storey overhanging the fronts, openings
  with casings, sashes, sills and blinds, entries with sidelights,
  privacy screens and bin boxes, eaves, gutters, rakes, corner boards,
  downspouts and vent stacks. The config names the blocks by their rear
  and front edges and the end walls, and gives the storeys, the roof, each
  side's openings (mirrored about a block's centre), the end walls'
  windows and lamps, and the swatches and blinds (left out: the family's
  defaults, listed). It refuses a courtyard, an edge the outline lacks and
  a front that does not stand in front of its rear. Generated from its
  member file, 1212 Mariner Drive matches the unique hero within 1 mm (the
  gables now stand 1 mm inside the walls, which the hero had in their
  planes); built, its four matched views are the hero's. Version 2 adds
  what the next rows' photos needed, each by more than one row: a door
  swatch a unit (`doors.units`, left to right as seen from the front) and
  front variants (`front.variants`: the blocks whose upper windows
  differ, as the small windows beside the party line on alternate blocks
  of the four-block rows); a version 1 member is refused by name. The stand-in `midrise` family of step 1 and
  `tools/lib/row-housing.mjs` (no place used it) are gone.
- **The build** reads a member with the building files and looks, fits
  it, runs its family once the boxes are measured, and draws the
  generated building file as a unique hero's, near and far. A member on
  a roof or a raised base is refused (NOT YET BUILT). `todo.json` lists it
  in `building_files` with its family, its membership and what it took
  from the defaults, with the hash of its generated building file, and
  counts `configured`, `family_hero` and `unique_hero` apart.
- **The world tree** takes `member.json` as a building's one input; the
  tool that places looks refuses a folder that holds one.
- **Tests**: `tests/member-file.test.mjs`, `tests/member-wiring.test.mjs`
  (a made-up row, `tests/fixtures/housing-member.mjs`).

## The port, in order

1. **Wiring** (built). The member reader, the family index and the
   build path, proven on a stand-in family and made-up fixtures.
2. **Housing, one building at the bar** (built: 1212 Mariner Drive). Pick a housing building with
   good dated photos from all sides and model it as a unique hero to the
   bar: walls, openings with depth, roof, trims, materials. Its repeated
   parts (window, door, eave, external stair) are the kit's first parts.
   It is checked beside its photos before anything is made configurable.
3. **Housing, made configurable** (built, above). Turn that unique hero into the housing
   family: what differs between housing buildings becomes config, in the
   building's frame. The building becomes its first member, and its
   generated file must match the unique hero it came from. `row-housing.mjs`
   and its place instances are retired into it; the stand-in family goes.
4. **Housing, more members.** A few more members, each checked beside its
   photos; each shortfall is fixed in the family, never in the member.
   Then breadth: every member through the shape stage before any goes on
   to openings (the detailed-content skill, work stages). A field the
   earlier project had (garage courts, outbuildings) returns only when two
   members need it.
5. **Further families** the same way, one unique hero at the bar first:
   the midrise buildings (the 19 helper-built buildings among them; the
   helper is retired), then the forked shelter, after which the
   authoring-only builders are gone.

How it is measured: members per family, commits per member, and the
built members beside dated photos, near and from afar. The aim of twice
the earlier project's visual fidelity (decided, 10) needs a measure of
its own: a blind side-by-side of matched views, this harness's member
and the earlier project's build of the same building, judged against
the photos (the human-visual-review skill; NOT YET BUILT for this).

## Changes elsewhere once accepted

TERMINOLOGY.md and BUILDINGS.md (Building fidelity): the names family hero
and unique hero, and the counts `family_hero` and `unique_hero` in place
of `hero`. ROADMAP.md: the port starts now and the kit grows from it. LOOKS.md:
a building has a look, a member file or a building file, never two. The
detailed-content skill: family reuse points at member files.
