# Model a landmark for our world

Model this building at the level of a modern AAA video game. It stands in our playable city as a grey box. Someone who knows the city should recognize it at once from the street and in the skyline, and still believe it when they walk up to the door.

`site.json` names it. You model in Blender (Python, no display) and export a **building file**, the JSON our world build reads.

Set signs in a matching font with [Blender lettering](../../../docs/STRUCTURE_MODELS.md#raised-lettering).
Avoid alphabets assembled from strokes. Record the font and any approximation.

**Deliver, in this folder**
- `description.md`, first: what makes this building itself. Its masses and how they meet, storeys, bays and rhythm of openings by side, crown or roof, entrance, materials and colors. Say which photo shows what, what you know from elsewhere, and what is a guess. It's also kept as the city's description of this building, so correct it as you learn.
- `model.py` with `build(level=0)`, and `make.py`, which writes `building.json` from level 0.
- Four detail levels from that one source, `build(0)` to `build(3)`, and `levels.json` with the triangles of each and `until_m`, how far away it still looks right:

  | Level | Seen from about | Triangles, about | What it keeps |
  |---|---|---|---|
  | 0 | up to 40 m | as many as it needs | everything |
  | 1 | 40 to 200 m | 50,000 | what you can make out across the street |
  | 2 | 200 to 700 m | 8,000 | masses, bays, rows of windows as flat faces |
  | 3 | beyond | 2,000 | the outline against the sky, the main colors |

  You know which parts matter, so choose what each level drops, merges or redraws; Blender's decimate helps with curved parts and spoils flat ones. The numbers are a start, not a limit. Each level is a real mesh, so slopes and curves stay. Put `story/levels.jpg` beside the others: neighbours in the list side by side, from the distance where one takes over from the other.
- `collision()` in `model.py`: what a player bumps into and stands on, as a mesh of its own. Walls, floors, stairs, arcades you can walk through, no ornament, about 3,000 triangles; say how many in `levels.json`. Make it of closed solids, under the same rules as the solids in `building.json`: the build is to read it in their place. Every collision triangle stays in the player's memory, and doors and passages that are open to the eye should be open to walk through.
- `building.json`, passing `node tools/check.mjs building.json`. These are the build's own checks.
- `REPORT.md`, short: what still differs from the photos, what is guessed, how many triangles you used and what they bought, and what kept you from doing better.

**What you have**
- `photos/s*.jpg`, dated street photos; `-marked` shows the target between yellow lines, everything else darkened. Neighbors, trees and vehicles are not yours to model. The images are for reference only: nothing from them goes into the model as a texture.
- `facts.txt` and `plan.png`: the map's outline with lettered sides, and heights from the laser survey. `site.json` has both as numbers, in the building's own frame, and every photo's camera in that frame. `article.txt`: the start of its encyclopedia article. Your own knowledge of a famous building is welcome; where it disagrees with a dated photo or the survey, those win.
- `tools/shot.py` renders your model from the camera of each photo and puts the two side by side, in flat colors. The cameras are good to about a degree and a metre or two, about 2.5 m above their street.
- `example/`: a finished house by the same route, with its report. `tools/export_building.py` is its general exporter; improve your copy if you need to.
- `harness/docs/BUILDINGS.md` is the format, `harness/pipeline/kit/palette.json` the colors, most of which have a texture in the game. `harness/` is shared with the other agents here, so leave it as it is.

**What must hold**
- Building frame: metres, origin at `outline_in_frame[0]`, u along the first edge, v into the lot, z up from `fit.base.elevation_m`. Heights in the file can't be negative. The survey's `ground_elevation_m` is the low reference along the outline. For a relative survey height, z = ground_elevation_m + height − fit.base.elevation_m. Choose a base low enough to embed every foundation.
- `ground.json` samples each zero-based outline edge in order at (u, v). `wall_m` and `outside_m` are absolute finished ground elevations at the wall and 1.5 m outward. Subtract the base to get z. Match thresholds, steps, windows and collision to the local pavement on every accessible side, including the lowest. Follow the photos where the slope reveals another storey, garage or plain plinth.
- Trace each approach from the street to the door using the map and dated views. At a bridge, `ground.json` measures the ground below. Check the finished deck height at the join and fit the landing and collision to it. Keep the route underneath clear.
- Stay within 1.5 m of the outline. A solid with `"front_steps": true` and `"far": "none"` may reach 6 m, for steps only. Include distinctive entrance stairs where they belong to the building. Check where mapped flights end so you don't duplicate them at the door.
- Closed solids. No two faces in one plane facing the same way: they flicker and are refused. Nothing thinner than about 5 mm.
- `written.model` is `<model>`. Every part carries an evidence mark, as in the example: `measured` for the survey, `seen`, `inferred`, `plain` or `guess`.
- Company names, logos, brand signs and murals become made-up ones that resemble no real brand or artwork, at the same size, place, material and color weight. Public names, addresses and historic inscriptions stay. Sculpture: model that it is there and roughly how it looks, not a close copy. List what you made up or simplified.

**Where triangles go.** Our street structures already load one Blender level at a time by distance, and landmarks are to follow; that's what the four levels are for. Today's build still reads `building.json`: the full model within about 200 m of the player, all of it drawn and collided with, and beyond that whatever each solid's `far` names. So for `building.json`:
- let several solids carry the real silhouette with `plan`, a flat-topped prism over their own outline, and give ornament `none`. The default, `bounds`, is a box, and is refused where it reaches past the outline. Keep the distant version to a few thousand triangles: `check.mjs` accepts more, but every landmark is loaded this way at once
- near, `"geometry_budget": "unlimited"` is set. Earlier landmarks at this level used 250,000 to 300,000 and files of about 8 MB; the largest gains were entrances, stairs, window depth and what you see through glass at street level. We haven't measured yet how many of those a phone can hold, so spend where people walk up and look, and leave out faces nobody can see.
