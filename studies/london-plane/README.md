# Generative London plane

A seeded generator for *Platanus × hispanica* as it grows on San Francisco
streets, one of the ten most common street trees in the city's inventory.
Each seed grows an editable Blender scene: a tree in a square sidewalk
cutout, next to a curb and the street, or (a pollard) in plaza paving.

The seed decides the structure:

- **Size.** Trunk diameter at breast height is drawn from the city's street
  inventory for this species (p10/25/50/75/90 of 3/7/11/14/20 in, sampled
  from about the 24th percentile up, so saplings on stakes are left out).
  Height follows from it, with scatter; crown spread is 0.6–1.1 times the
  height (at most about 15 m), so no crown is narrow or fastigiate.
  `--dbh` overrides it. The trunk holds its girth into the fork (a
  pollard's head is its widest part) and flares in a bell from about
  0.8 m to the root buttresses, a flare that grows with age: a young
  planted tree runs almost straight into the ground. The tree well grows
  with it.
- **Pruning regime.** Most street planes are crown-raised to the city's
  clearances: at least 8 ft over the sidewalk and the parking lane, and
  14 ft over the travel lane from 2.4 m out from the curb; old cut wounds
  stay on the bole. The rest are pollarded, in plazas and parks (Civic
  Center, the Music Concourse) and on residential blocks: a short trunk
  swelling into a head, and three to seven thick, crooked arms, near
  trunk-thick where they leave it, the framework spreading about eight to
  twelve trunk diameters across (a wide, flat table of near-horizontal
  arms in a plaza, up to sixteen; a steeper vase on a street). The arms
  fork into secondaries (and on old trees again) at old knuckles, carry
  more knuckles along them, and end in lumpy fists of wound wood, all one
  body in the same bark; the top of the trunk is headed back at about the
  knuckles' height. From each knuckle grow one summer's sprouts, rising
  steeply, arching out and nodding at the tip, the vigorous ones with a
  few side shoots. They grow up to one common top, a low dome over the
  whole framework, so those from the low inner knuckles rise furthest and
  the heads close into one canopy with big leaves. Plaza pollards keep the
  8 ft clearance too. About one tree in five is a pollard, rising to
  nearly one in two at 22 in. `--regime` overrides it.
- **Crown.** A habit (pyramidal for most young trees, which keep their
  nursery leader; broad dome; upright oval; low and spreading for old
  ones; or lopsided where a building or neighbour keeps one side cut back)
  sets an envelope with a flat, pruned underside,
  turned and offset with the trunk's lean (towards the roadway on most
  street trees, away from the wall on lopsided ones). The foliage is not a
  shell over it: it is carried in separate cumulus masses, lumpy domes over
  flatter undersides, packed into the envelope with sky and limbs showing
  between them; old trees carry fewer, larger masses with deeper gaps.
- **Branching.** The trunk leans and sweeps a little. Most young trees
  (and a few old ones, like the upright cultivars) keep a central leader
  with eight to sixteen scaffolds spaced up it (never a whorl at one
  height), each serving a group of neighbouring masses; the others fork just above the
  clearance into two to five big limbs (more on spreading trees, fewer on
  oval and lopsided ones); a limb that leaves below the fork leaves at an
  angle, never running up beside the trunk. From the fork the masses are split
  by bearing into groups, one big limb per group; each limb forks towards
  smaller groups until one limb ends in each mass. Limbs go in elbows
  (plane shoots are sympodial) and arch up; a limb out over the roadway
  climbs steeply first and elbows out above the lane. Inside each mass:
  alternate laterals, zigzag shoots, leafy spurs, then empty cells in the
  mass's outer shell get a shoot from the nearest wood; anything poking out
  of a mass, and bare tips, are cut back. Leaves on one shoot shingle in one
  tilted spray. Leaves are thinned to a leaf area index of 4.2–5.6 over the
  footprint, whole shoots first and always where they are most crowded.
  Radii follow the pipe model (radius^2.35 conserved at forks), scaled to
  the drawn trunk diameter, with a steady taper up a leader (hardly any
  on a bole that ends in a fork) and a root flare at grade. A collar swells where a small branch leaves; a limb
  nearly as thick as its parent runs on without one.

The bark, leaf and fruit prototypes are the same for every seed.

- **Bark** (`materials.bark`): creamy olive. Flaking jigsaw plates 5–8 cm
  across on the trunk: fresh cream to pale olive, older khaki, tan and
  greyish lavender, under grey-brown outer plates whose edges lift and
  curl, displaced in the mesh so they shade the fresh bark beside them;
  crustose lichen colonies; on old trunks, pollards too, grey-cream scaly
  bark between fissures a couple of centimetres deep, in tongues from the
  base up to 1.5-2.5 m on the oldest; olive-brown twigs with lenticels.
  The trunk is meshed finely enough to carry the displacement, with
  bulges, flutes and root buttresses in its shape. It is driven by
  per-vertex attributes: `barkco` (world position), `girth` (radius,
  which also sets the plate size) and `rough`.
- **Leaves** (`leaf.py`): eight palmately three- to five-lobed blades with
  coarse teeth, drooping lobes and a swollen petiole base, about 20 cm
  long at leaf size 1 and larger on pollard sprouts; a vein texture
  (main and second-order veins, a fine net and the margin distance) computed
  by the generator and packed into the .blend. Per-leaf tint and light
  attributes vary the green (leaves on one shoot share a shade, some
  shoots yellower, some bluer), blades are cupped, curled under, folded or
  twisted, sizes vary by shoot and by leaf, and a few leaves yellow or
  show anthracnose.
- **Seed balls**: one to three on a hanging stalk, each a ball of pointed
  achenes.
- **Pollard heads**: the top of the trunk, the arms and their knuckles as
  one union of spheres, meshed through a volume, smoothed, and given burls
  (strongest on the knuckles); the trunk tube runs a little way into it.

## Running

Python 3.13 with bpy 5.2.4 and NumPy 2.5.5 (no other packages; Modular Tree
is not used). Blender runs as a separate offline tool. From this folder,
with `WK_PYTHON` pointing at that environment's interpreter and
`paths.local.sh` sourced (for `WK_SCRATCH` and `WK_MACHINE_LOCK`):

```sh
"$WK_PYTHON" -B -m unittest test_growth
node ../../tools/machine-lock.mjs run --name=london-plane --budget-min=<minutes> -- \
  "$WK_PYTHON" -B -u render.py 7 "$WK_SCRATCH/london-plane-7" --width 960 --samples 48 \
    --device GPU --views front lineup trunk bark foliage head bare barehead
```

Environment variables read by the commands and the `dev/` scripts:
`WK_PYTHON` (the interpreter with bpy and NumPy), `WK_SCRATCH` (scratch
folder for output), `WK_MACHINE_LOCK` (the machine lock, for
`tools/machine-lock.mjs`) and `WK_LABEL_FONT` (a .ttf for sheet labels).

Change 7 to any non-negative integer and choose a new output directory.
Omit `--views` to save the scene without rendering. Views: `front` and
`side` (whole tree), `lineup` (orthographic, 24 m tall frame, with a 1.75 m
figure; the same scale for every seed), `trunk`, `bark` (the bole at
breast height), `foliage`, `head` (a pollard's framework from the
pavement, or the first limbs), and `bare` and `barehead` (the front and
head views without leaves or seed balls).
`--device GPU` renders with Metal (about five to ten minutes a seed for all nine
views at the settings above, which the review renders used); `--dbh` and
`--regime natural|pollard` override the seed's draw.

Each output directory holds:

- `London plane.blend`: the editable scene, seed stored on the scene as
  `plane_seed`. Collections: Wood (bark tubes and pruning cuts, a
  pollard's head), Leaves and Seed balls (point clouds instancing the prototypes
  through Geometry Nodes; keep them instanced), Prototypes (hidden), Street.
- `tree.json`: seed, regime, habit, trunk diameter, height, crown width,
  clearances, tree well, leaf area index, branch, leaf and fruit counts.
- the requested JPEGs.

## Review

Seeds 1–10 in order, then all ten at one scale with a 1.75 m figure.
**These sheets show round 4.** The last round changed the skeleton
after them, checked by the unit tests but not yet rendered:

- the root flare grows with age, so young trees (seeds 1, 3, 7) no longer
  flare like old ones;
- a bole that ends in a fork hardly tapers, so it no longer narrows into
  the fork (seeds 2, 6, 10);
- a limb aimed up along the trunk leaves from the fork itself, so it no
  longer runs beside the trunk like a second stem (seed 10's roped
  co-leaders);
- a pollard's sprouts grow up to one domed top and its headed top sits at
  the knuckles' height, so the canopy no longer sags into a bowl over the
  centre (seed 8; seeds 4 and 5);
- a young tree's leader carries 8–16 scaffolds spaced up it, each serving
  a group of masses, not ten from one point (seed 1).
- the 14 ft clearance is now reached at the edge of the travel lane, not
  0.25 m inside it, and holds for wood as well as leaves.
These are fictional specimens. Photographs used as reference are listed
below; none of them is copied into this folder or into any texture.

![Seeds 1-10](seeds.jpg)
![Lineup](lineup.jpg)

`dev/` holds scratch tools used for review (skeleton sketches without
Blender, contact sheets, render-beside-photo sheets, a reference download
script); their outputs stay outside the repository. The sheet scripts need
`WK_LABEL_FONT`: the path to a TrueType font (.ttf) used for the sheet labels.

## Known gaps

From the last review, not fixed:

- **Seams in the bark.** The bark pattern's scale follows each vertex's
  branch radius, so it jumps where radii meet. This causes the streaked
  band where a pollard's head meets the trunk (seeds 5, 4) and the ring at
  seed 10's fork. The fix is a scale that follows height (continuous), with
  the trunk tube running round into the head.
- **Bark.** Old plates on seeds 3, 4, 5 and 9 show swirled, melted ridges
  instead of thin, flat, sharp-edged scales. The colour reads cool (blue
  at or above red), and old bases (seeds 6, 10) are dark cracks on pale
  plates instead of dark brown scales.
- **Knuckles.** Smooth round balls in the arm mottle, where real ones are
  bigger, darker, rougher and studded with sprout stubs. Seed 4 has no
  swollen head: a straight pole splitting into a Y.
- **Thin crowns.** Seeds 10 and 2 are thin (about 27–30 leaves per m³
  against 34–54).
- **Render robustness.** A Metal GPU error can stop a render; `render.py`
  then exits non-zero. Re-run the seed.

## Reference photographs

See `REFERENCES.md`.
