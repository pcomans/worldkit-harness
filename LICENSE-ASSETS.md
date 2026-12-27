# Asset licence

The code in this repository is under the MIT licence ([LICENSE](LICENSE)).

The assets below are © 2026 Philipp Comans and licensed under the
Creative Commons Attribution 4.0 International licence (CC BY 4.0):
<https://creativecommons.org/licenses/by/4.0/>. You may share and adapt
them for any purpose, including commercially, if you give credit:
"Philipp Comans, CC BY 4.0", with a link to the licence and a note of any
changes.

- `studies/*/*.jpg`: renders of our street-tree models.
- `player/icon/`: the WorldKit icon. Its letter comes from the typeface
  Erica One, © 2011 LatinoType (SIL Open Font License 1.1).
- `docs/terrain/images/`: our renders of terrain experiments. The San
  Francisco renders show map data © OpenStreetMap contributors (ODbL,
  <https://www.openstreetmap.org/copyright>) and elevation from the USGS
  3D Elevation Program (public domain). The `helsinki-*` renders show the
  City of Helsinki's 2021 elevation model and 2017 reality mesh (City of
  Helsinki, CC BY 4.0). Keep those credits with the images.

## The street files

The world supplies the map data, shared finishes and close car models.
The app carries the other files under `streets/`. See
[worldkit-assets](https://github.com/pcomans/worldkit-assets) and
[how the files are made](tools/street-study/README.md).

| Files | Where they come from | Terms |
| --- | --- | --- |
| `streets/models/car-*.glb` and `models/cars/*.glb` | the street car kit of `pcomans/treasure-island`, written out by `tools/street-study/cars.mjs` | CC BY 4.0, see below |
| `boulder.webp` | `boulder_albedo.png` of `pcomans/treasure-island`, generated there from a text prompt with Codex image generation; compressed | CC BY 4.0, see below |
| `models/undergrowth.glb` | leaves from `shrub_foliage_atlas.png` of `pcomans/treasure-island`, generated there from text prompts with Codex image generation; cut out, compressed and laid as cards by `tools/street-study/undergrowth.py` | CC BY 4.0, see below |
| other `models/*.glb` | street furniture written by our own scripts, with the mesh helpers of that car kit | © 2026 Philipp Comans, CC BY 4.0 |
| `ground_4_*.webp` | painted by `tools/street-study/litter.mjs`, which follows the wood chips of `pcomans/treasure-island` (MIT) | CC BY 4.0 |
| other `ground_*.webp` | generated from text prompts with fal's PATINA by `tools/street-study/ground.py`. fal marks the model for commercial use and claims no rights in what it makes | CC BY 4.0, to the extent we hold rights in them |
| `<level>_<x>_<y>.webp`, `.dir.png`, `.detail.png`, `objects.json`, `rocks.json`, `index.json` | drawn from map data, with inferred wear, parking and stones | © OpenStreetMap contributors, ODbL, <https://www.openstreetmap.org/copyright> |
| `waves.webp` | computed by `tools/street-study/waves.mjs` | MIT, as this repository |

Credit for the files from `pcomans/treasure-island`: "Grand Treasure Island by Philipp Comans
(<https://grandtreasureisland.vercel.app/>), licensed under CC BY 4.0
(<https://creativecommons.org/licenses/by/4.0/>)". We changed the car kit's
output format and made the leaves into plants.

## Code by others in the Bevy player

`water.wesl` is ported from the bay water shader of
`pcomans/treasure-island` (MIT, © 2026 Philipp Comans). Its `hash` is Dave
Hoskins' "Hash without Sine":

> Copyright (c) 2014 David Hoskins. MIT License: the permission and
> warranty text of [LICENSE](LICENSE) applies to it under this copyright
> notice.

## Not covered

- The tree models and material textures the harness installs into
  `assets/trees/` and `assets/textures/swatches/` come from
  [worldkit-assets](https://github.com/pcomans/worldkit-assets), whose
  README states their licence.
- `player/assets/avatar.glb` adapts [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox/tree/0943055db6ec570bcef9f2c8b41c9e5467c808f9),
  copyright (c) 2020 Microsoft, under the [MIT licence](LICENSE).
  The model uses Male_Adult_16 with vertex colors, a black shirt and the
  WorldKit wordmark. The retargeted clips are m_idle_neutral_01,
  m_walk_neutral and m_run_neutral. The hover pose adapts the idle clip.
  The model includes the MIT notice.
- Place data built from OpenStreetMap is under the Open Database Licence
  (ODbL) and is kept outside this repository.
