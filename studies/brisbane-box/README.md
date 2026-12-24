# Generative Brisbane box

*Lophostemon confertus* as it grows on San Francisco sidewalks. Each seed
grows an editable Blender scene: one street tree in a 3 × 3 ft curbside
cutout. The seed fixes the structure; the bark, the shoot systems and the
leaves stay the same across the species.

![Seeds 1-10](seeds.jpg)

![Seeds 1-10 at one scale, with a 1.75 m figure](lineup.jpg)

These sheets show review round 5 (seeds 1–10). The code has moved on
since (round 6, tested but not rendered for lack of machine time), so a
render of the same seeds now differs:

- the established trees among consecutive seeds step through habit and
  street by sequences, so seed 4 is now a commercial-street leader and the
  habits of other seeds may differ;
- young trees (seeds 2, 5, 7, 10) have a narrow upright head deeper than
  wide from the 8 ft line, not the flat parasol shown;
- forks hand their girth on (no capped trunk or stubbed stems);
- the leaves are a glossier, brighter mid-green with a paler new flush,
  and shoots on the crown's sides turn their leaves outward;
- the trunk's underbark is duller and breaks into islands at the old
  bark's edge; capsules are woody grey-brown;
- the DBH in the labels of young seeds was misread from a temporary
  branch at breast height (seed 5 reads 6.41 in); the tape now measures
  the stem alone.

## What a seed decides

- **Size.** Trunk diameter at breast height follows every Brisbane box in
  the San Francisco Street Tree List (DataSF `tkzw-k3nq`): a third are
  young trees of 4 in or less, the median is about 6.5 in, a few pass
  18 in. Consecutive seeds step through that distribution by a
  low-discrepancy sequence, and the established trees among them step
  through the habits and the street (residential or commercial) by
  sequences of their own, so any ten seeds show the city's mix. Height and crown spread follow from the diameter with
  street-tree allometry and some spread of their own. `--dbh` sets the
  diameter directly.
- **Habit.** A young tree keeps its nursery leader running up through a
  narrow, upright head, rounded to pyramidal and deeper than wide, that
  starts at the 8 ft line, over a tapering dark olive-grey stem that carries four to ten temporary
  branches below the crown (short woody laterals, level to ascending,
  each ending in a whorl of leaves), between two lodgepole stakes with
  rubber ties. An established tree keeps a leader with tiers of laterals
  in a narrower, taller head,
  opens from a low fork into a pseudo-whorl of three to five ascending
  scaffold limbs, or carries two or three co-dominant stems that part in
  plain view below the crown.
- **Crown.** A cluster of billows, one dome of foliage for each limb,
  laid over the crown's oval with gaps between them into the interior
  (a small crown's few domes overlap more);
  the low ones sit further in, so the underside rounds up to the edge,
  and each dome's skirt hangs to its own height over the clearance line.
  Its leaf area: one-sided leaf area over the plan area it covers of
  7.2–7.9 (4.2–4.9 on a young tree), held in a closed outer shell of
  small shoot systems over a sparser interior, spread so that no small
  volume crowds, the shoots on its sides turning their leaves out to the
  light.
- **Pruning.** Public Works clearances, measured on the built wood and
  leaves: 8 ft over the sidewalk and the parking lane, 14 ft over the
  travel lane (from 2.4 m out from the curb face); only stems and short
  shoots within 0.5 m of the trunk, or over the cutout, come lower. The
  lift is drawn per seed: on a residential street the clear trunk is
  1.9–2.5 m and the crown comes down to just over the 8 ft line, with the
  limbs arching out over it; on a commercial street (three in ten
  established trees) the clear trunk is 3.2–3.8 m, but never more than
  about half the tree's height. On some seeds the crown is cut
  back from a building facade on the property side. Old clearance cuts
  remain as flush rings of woundwood on the trunk.
- **Bark.** How much of the rough, fibrous grey-brown outer bark persists
  over the smooth salmon underbark (little on young stems, and never none
  on an old trunk below the crown), and the lean and sweep of the trunk.
  The outer bark breaks into small flaky scales across its fibrous
  strips in patches, and across its upper edge into strips and islands;
  the underbark is dullest just above it, duller on the trunk than on the
  limbs. The smooth limb bark is mottled salmon to orange-brown. A nursery stem is smooth dark olive-grey with pale
  lenticels instead.
- **Root flare.** Buttresses and surface roots in proportion to the
  trunk; a nursery stem goes almost straight into the soil.
- **Cutout.** 3 × 3 ft, widened in whole feet round an old tree's root
  flare; behind a big tree the roots lift the slab.

## How it grows

`growth.py` (NumPy only) lays out the trunk and scaffold limbs and fills
the crown's domes, each held up by its own limb (from the leader, from
the nearest co-dominant stem, or fanning out from a scaffold), with
branches by space colonisation, with attraction
points concentrated in the outer shell and kept clear of the street's
clearances. It places a shoot prototype on every shoot site the branches
offer, drops those that would hang into a clearance, and keeps the outer
shell first until the crown holds its leaf area. Wood inside a clearance
is cut off with all it bears, and limbs and twigs that end in no foliage
are removed. The pipe model then gives every branch its radius, calibrated so the finished trunk, bark relief included,
matches the drawn DBH at 1.37 m; `render.py` measures it again on the
built trunk alone as a tape would and records it as `dbh_measured_in`.
A chain of wood carries on through the child that goes most nearly
straight on for its girth, and where it passes a fork the tube hands the
parent's girth on over a few radii rather than stepping down
(`tube_radii`): a trunk never ends in a cap with its limbs out of the
shoulders, nor a stem in a stub with a limb out of its side.

`shoot.py` builds fifteen small three-year shoot systems of about 20
leaves (five each for three tilts from vertical, with gravity applied in
world space): pseudo-whorls of four to six leaves (blades about 9–16 cm
on 2 cm petioles) spread nearly flat at the end of each growth unit, the
next flush leaving the whorl as one or two shoots, and woody three-valved capsules below older
whorls. `model.py` sweeps the wood into tubes with seamless cylindrical
bark coordinates and instances the shoot systems where `growth.py` placed
them.

`measure.py` (NumPy only) measures the built geometry: the share of sky
seen through the crown from the street, the crown's outline (how much
of its box it fills, how wide it is near its top and its underside), and
the lowest wood and leaves over the sidewalk, the parking lane and the
travel lane. The tests hold the established crowns of ten consecutive
seeds to at most 11 % sky from the street (young ones 28 %), their outlines to less of their box than one smooth solid
fills, their undersides to within 0.7 m of the 8 ft line, a young head
to deeper than wide from the 8 ft line, a young stem to four to ten
short temporary branches, every fork to handing its girth on, and every
seed to the
clearances; `render.py` records the measures in `tree.json`.

`surface.py` holds the procedural materials; nothing is sampled from
photographs. One bark height field drives both the bark colour and a
geometry-nodes displacement of the wood, so the fibrous strips of outer
bark, their furrows and lifted edges stand proud of the smooth underbark
in silhouette as well as in shading. `scene.py` lays the sidewalk, curb,
street, leaf litter and a 1.75 m scale figure; `model.py` adds a young
tree's stakes and ties.

## Run

Use Python 3.13 with bpy 5.2.4 and NumPy 2.5.5, as for the Monterey cypress
study (Blender runs as a separate offline tool). The scripts read these
environment variables, set from the repository's `paths.local.sh`:
`WK_PYTHON` (the Python with bpy), `WK_SCRATCH` (where renders and
reference downloads go), `WK_MACHINE_LOCK` (the machine lock for heavy
steps) and `WK_LABEL_FONT` (the font for sheet labels). From this folder,
reproduce a seed (here 7) into a new output directory:

```sh
python -B -m unittest test_growth
node ../../tools/machine-lock.mjs run --name=brisbane-box --budget-min=<minutes> -- \
  "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/brisbane-box-7" --views front lineup trunk foliage crown
```

Omit `--views` to save the scene without rendering. `--device GPU` renders
with Metal. The output directory holds `BrisbaneBox.blend` (the seed is
stored on the scene as `brisbane_box_seed`; keep the foliage instanced),
`tree.json` (dimensions, habit, pruning and counts) and the requested
views. The `lineup` view is orthographic with a fixed 19 m frame height, so
lineup tiles of different seeds share one scale.

## Review rounds

`dev/` holds the scripts that make a review round. They read
`WK_SCRATCH`, `WK_MACHINE_LOCK`, `WK_PYTHON` (the Python with bpy) and
`WK_LABEL_FONT` (the font for sheet labels) from `paths.local.sh`. Everything
they write goes to `$WK_SCRATCH/trees/brisbane-box/`.

- `dev/round.sh r1 "1 2 3 4" "5 6 7" "8 9 10" -- --width 720 --samples 32 --views front lineup trunk foliage crown`
  renders the seeds, one machine-lock take per group, checking free disk
  before each take.
- `dev/sheets.sh r1` makes the whole-tree sheet, the common-scale lineup
  and one sheet per close-up view.
- `python -B dev/silhouette.py OUT.pgm 1 2 3` draws side silhouettes of
  grown specimens without Blender, for a quick look at crown form.
- `dev/fetch_refs.sh` downloads the photographs in REFERENCES.md, and
  `dev/compare.sh r1` sets renders beside them. Both stay in scratch.

## References

Real photography was the artistic reference: the 21 photograph links,
with what each was studied for, are in [REFERENCES.md](REFERENCES.md).
No photograph, or anything derived from one, is part of this study.

## Known gaps

- The sheets above are round 5; round 6 is tested but not rendered or
  reviewed in images.
- The crown interior holds a dense tangle of thin bare twigs, so the leaf
  whorls do not read as clearly as in photographs.
- Limb bark is a fairly even peach; real limbs show stronger mottling and
  peeling strips.
- The young stem is an even olive pole.
- Young crowns sit close to their sky limit (0.19–0.26 of 0.28 on the
  geometric measure).
