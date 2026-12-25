# Terminology

For prose: docs, briefs, reports, tickets and commit messages. As the agent
you are the guardian of the terminology: keep these words exact and
unambiguous. The bare word "level" is never used alone; only tile levels
carry numbers, everything else is a word.

- **Tile tree**: the [3D Tiles output](TILES3D_FORMAT.md). Each global
  address is `L/x/y`. **Tile levels** T0 through T4 correspond to grid
  levels 18 through 14. T2 is a grid cell. T1 covers a quarter of its
  area, T0 a sixteenth, T3 a 2 × 2 block and T4 a 4 × 4 block.
- **Authored tree**: the [place inputs and generated lists](WORLD.md).
  File a shared record at its smallest containing grid square, at most T2.
- **Fidelity**: how detailed a building is, by name, never by number
  (docs/ROADMAP.md, The fidelity ladder):
  - **massing**: grey, from the map and lidar;
  - **inferred**: a guessed front on a building nobody has looked at,
    borrowed from a near one of its size (docs/LOOKS.md, Inferred looks);
  - **dressed**: roof shape and windows on every side by rule; reads right
    only from afar;
  - **decorated** (written `configured` in build reports) uses a catalogue
    look and the general-purpose procedural renderer.
  - A **hero** is drawn from geometry of its own, not by the general
    renderer. A **family hero** is drawn by a building family in the
    harness from its member file (docs/FAMILIES.md); a **unique hero** is
    individually modelled, in its building file, because no family fits
    it. Counted `family_hero` and `unique_hero`. The record keeps the
    model and date.
- **Evidence**: how a value is known: **measured** (survey, lidar or a map
  tag), **seen** (in a dated photo, by a person or a model) or **guessed**
  (by rule or default). In data it is written `measured`, `seen` (with
  `inferred` for sizes not measured) or `guess`, beside `plain`
  (docs/BUILDINGS.md, Evidence marks; docs/WORLD.md, Photo evidence);
  measured, invented and unknown in Invented is marked loud are how build
  output is coloured. "A
  place's evidence" means its photos and sources.
- **Work stage**: one of the detailed-content skill's five rounds of detail,
  by name: shape, openings and roofs, secondary detail, materials, finish
  (the skill still numbers them).
- **Storeys**: a building's floors, a count; "levels" only when quoting the
  map's `building:levels` tag.
- **Step**: a named chunk of planned work ("the one-wall look"), never
  "slice 1".

Identifiers in code and file formats keep their names; older docs mix the
terms until they are next touched.
