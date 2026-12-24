# Generative Monterey pine

Each seed grows an editable Blender scene of one Monterey pine (*Pinus
radiata*) as it grows in San Francisco: the street, park and Presidio trees
that the city's tree inventory counts among its largest. The seed decides
the specimen's age and size, one to three stems, how high the crown starts,
its spread and how flat it has grown on top, the lean and wind exposure,
which whorl branches became the big limbs and which died, and where cones
hang. Bark, needles and cones are the same procedural materials for every
specimen.

The rules follow the species. Branches come in whorls several times a year.
A young pine keeps its leader and slender whorl branches in a broad cone;
an old one loses the leader half way up into a few heavy, sinuous scaffold
limbs under a deep dome of dense, layered foliage masses; they end inside
the dome, whose edge is foliage. Most whorl
branches die and fall, leaving healed knots; a shoot that carries no needles
dies and is shed, so no live wood runs bare past the foliage. A broken top
stands as a short grey snag above the crown, which rounds over below it. Foliage lives in a shell of
light at the ends of the branch systems, as sprays of two to three seasons
of shoots with needles in threes; the lowest limbs arch over and carry it
in loose, drooping masses. Closed cones come from about the fifth to tenth
year, sit in whorls round the limbs on short stalks curving back to the
wood, stay for years and weather from chestnut to grey; on a thick trunk or limb the bark has swallowed them. The trunk's
bark is carved into the mesh: long, dark grey-brown ridges broken by level
cracks into rough, elongate plates, between near-black furrows, with red-brown showing only
where a scale has flaked off. Limbs have thinner, darker, scaly bark.

Each tree is a street tree at a curb, with the road on the -Y side
(`CURB_Y`): it is pruned to keep 8 ft over the sidewalk and 14 ft over the
road, and its dead wood below 4.5 m is cut back flush. About one seed in
ten is a young planted tree of 2 to 4 in DBH: a dense, bushy cone tied to
two nursery stakes.

## Running

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5; no add-ons are needed.
Blender runs as a separate tool, its output used as data. Set `WK_PYTHON`
(that Python), `WK_LABEL_FONT` (a TrueType font for sheet labels),
`WK_SCRATCH` (scratch folder) and `WK_MACHINE_LOCK` (the machine lock file)
in `paths.local.sh` and source it first. From this folder:

```sh
"$WK_PYTHON" -B -m unittest test_growth
node ../../tools/machine-lock.mjs run --name=pine --budget-min=<minutes> -- \
  "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/pine-7" --views front side trunk foliage cones ortho
# A review round: every seed under the lock, then the sheets.
node ../../tools/machine-lock.mjs run --name=pine --budget-min=<minutes> -- \
  dev/batch.sh "$WK_SCRATCH/pines" "1 2 3 4 5 6 7 8 9 10" --views front ortho --width 800 --samples 32
python sheet.py "$WK_SCRATCH/pines" "$WK_SCRATCH/pines/review" --seeds 1 2 3 4 5 6 7 8 9 10
dev/fetch_refs.sh "$WK_SCRATCH/pine-refs"     # reference photos, scratch only
dev/compare.sh "$WK_SCRATCH/pine-refs" "$WK_SCRATCH/pines" "$WK_SCRATCH/pines/compare" "1 2 3 4 5" 3
```

Change 7 to any nonnegative integer; the output directory must be new.
Omit `--views` to save the scene without rendering; `--no-blend` renders
without saving it (check runs). Defaults: 1600 pixels wide, 96 samples,
Metal GPU (`--cpu` for CPU).

- `Monterey pine.blend` is the editable scene, with the seed stored on the
  scene as `monterey_pine_seed`. Foliage and cones are instanced from eight
  spray and four cone prototypes; keep them instanced.
- `tree.json` records the seed's traits and counts (limbs, sprays, cones,
  crown width, height).
- `ortho` renders an orthographic view at a fixed scale (44 m across) on a
  transparent background, with a 1.75 m figure, for lineups.

## Files

- `growth.py` the structure (pure NumPy): traits, stems, whorls, limbs,
  sprays, cones, roots.
- `mesh.py` tubes for the wood, with the bark carved into the trunk.
- `needles.py` the foliage spray prototypes; `cone.py` the cone prototypes.
- `surface.py` the procedural materials; `model.py` and `blend.py` build the
  scene; `render.py` the command line; `sheet.py` review sheets.

## Review

`seeds.jpg` shows seeds 1 to 10 in order, `lineup.jpg` the same seeds at
one scale beside a 1.75 m figure, and `closeups.jpg` the trunk, needles and
cones of seeds 2 and 3. They were rendered from this code.

The generator went through five review rounds. Each round was judged by an
independent reviewer working as a botanist and urban arborist, who measured
the .blend files against published ranges and the city's tree inventory
(DBH 3/11/22/36/43 in at p10/25/50/75/90). The reviewer accepted round 5 as
*P. radiata* both as whole trees and in the close-ups. Known gaps, left for
later: the bark's level cross-cracks are a little too evenly spaced and the
plate tops too smooth, cone knobs on some trees are elongated, and a few
mid-size crowns (seeds 4, 7, 10) are airier than San Francisco's dense,
dark trees.

## Photographic references

Reference only; nothing from them is in the repository or the assets.

Calscape, *Pinus radiata* gallery (California Native Plant Society),
[calscape.org/plant/2949](https://calscape.org/plant/2949/Pinus-radiata-(Monterey-Pine)/gallery);
files under `calscape.org/wp-content/uploads/plants/2949-pinus-radiata/`:

- [Pinus_radiata_image62.jpg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/Pinus_radiata_image62.jpg) · coastal multi-stem tree, ascending limbs, foliage at the tips
- [Pinus_radiata_image68.jpg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/Pinus_radiata_image68.jpg) · mature domed crown
- [0087.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0087.jpeg) · tall single bole, tiered tufts
- [0088.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0088.jpeg) · grove of domed crowns
- [0089.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0089.jpeg) · grove, sinuous limbs
- [1351_3163_4290_0007.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/1351_3163_4290_0007.jpeg) · wind-shaped coastal trees
- [1342_3162_2235_0003.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/1342_3162_2235_0003.jpeg) · young conical tree
- [1342_3162_2235_0011.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/1342_3162_2235_0011.jpeg) · young and middle-aged trees
- [0000_0000_1101_0246.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0000_0000_1101_0246.jpeg) · cone whorls on the stem, bark, lichen
- [0000_0000_1101_0269.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0000_0000_1101_0269.jpeg) · open-grown broad tree
- [Pinus_radiata_image3.jpg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/Pinus_radiata_image3.jpg), [Pinus_radiata_image4.jpg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/Pinus_radiata_image4.jpg) · foliage
- [0000_0000_0515_1252.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0000_0000_0515_1252.jpeg) · upturned shoot tufts
- [0084.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0084.jpeg), [0000_0000_1208_2833.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0000_0000_1208_2833.jpeg), [1059.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/1059.jpeg) · cones
- [0092.jpeg](https://calscape.org/wp-content/uploads/plants/2949-pinus-radiata/0092.jpeg) · wind-flagged limb

iNaturalist research-grade observations in San Francisco:

- [24472398](https://www.inaturalist.org/observations/24472398) Stonestown · bark and mature crown
- [68553279](https://www.inaturalist.org/observations/68553279) Excelsior · bark
- [240885770](https://www.inaturalist.org/observations/240885770) Presidio · bark of a felled trunk
- [258325820](https://www.inaturalist.org/observations/258325820) Clement St · bark plates
- [5779067](https://www.inaturalist.org/observations/5779067) Harding Park · bark plates
- [102738895](https://www.inaturalist.org/observations/102738895) SF State · codominant stems
- [146360695](https://www.inaturalist.org/observations/146360695) Stonestown · leaning single stem
- [37178365](https://www.inaturalist.org/observations/37178365) Lobos Creek · multi-stem tree, cone clusters, lichen
- [11745175](https://www.inaturalist.org/observations/11745175) Presidio · twin trunk
- [579781](https://www.inaturalist.org/observations/579781) Presidio · flat dome on a tall bole
- [312020939](https://www.inaturalist.org/observations/312020939) Candlestick Point · windswept flat top
- [105072133](https://www.inaturalist.org/observations/105072133) Presidio · dead lower limbs
- [385450](https://www.inaturalist.org/observations/385450) Fort Funston, [411868423](https://www.inaturalist.org/observations/411868423) Battery Chamberlin · cones on limbs
