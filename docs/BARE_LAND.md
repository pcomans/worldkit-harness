# Bare land and sea

Land and sea of any place on Earth, as coarsest tiles (T4), and on request the
wider ones [seen from space](#seen-from-space): no map, no buildings, no finer
levels. It is what stands between detailed places, and it
[joins them](#joining-a-built-world).

```
node pipeline/build-bare-land.mjs --box=<west>,<south>,<east>,<north> [--box=...] --heights=<folder> --out=<folder> [--world=<folder>] [--from-space]
```

It fetches the heights the boxes need, once, and writes the `tiles/` of one world
with every T4 tile that lies in a box. The boxes may lie anywhere: a world can
hold places on every continent. A box across the 180th meridian has its east past 180. Each tile is an even grid of 16 by 16
steps, each a T0 tile, a little less than the heights' own 90 m. A tile of open sea has no file. A side that
is all sea has its two ends alone, as open sea beside it has. Light follows the
slope of the heights, so no line shows between tiles. How such a tile is
told apart: [tile format, Subtrees](TILES3D_FORMAT.md#subtrees).

## The heights

Copernicus DEM GLO-90, one file a degree with its water mask, from its public
store. A degree without a file is open sea. Heights are above EGM2008; the sea
lies at 0. It is a surface model: forests and roofs are in it.

Whoever publishes a world made with it must show: "produced using Copernicus
WorldDEM™-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH
2014-2018 provided under COPERNICUS by the European Union and ESA; all rights
reserved", and: "The organisations in charge of the Copernicus programme by law
or by delegation do not incur any liability for any use of the Copernicus
WorldDEM™-90". The player's Credits page does.

## Seen from space

With `--from-space` the world gets a tile at every level above 14 too, up to
the two of level 0 that are the whole Earth. So a picture can go from the globe
down to a street, and land is seen to the horizon from anywhere.

- **The tiles.** An even grid of 15 by 15 steps, and of 51 by 51 up to level 9,
  where few tiles fill the picture and the round edge of the Earth shows. Each
  point is the mean of the heights round it. From level 8 on that is of the
  90 m heights, above of an overview with 30 cells a degree, which is fetched
  once (about 5 GB passes through, 175 MB stays). The sea is part of the tile,
  because it is round as well: these tiles always have a file.
- **How far.** Levels 0 to 3 cover the Earth. Each level below covers six of
  its tiles each way round the middle of every box. Four tiles stand for the one above
  them, or none does.
- **In the player.** A world with a tile of level 0 is drawn from there down,
  without an end and without the haze that marks one. Every other world is
  drawn block by block, as before.

## Its look

Its material is `bare_land`, which looks like open ground. The player breaks no
rock ledges out of it, however steep: they would be millions of faces, and no
finer tile shows a cliff to match.

## Joining a built world

With `--world`, the land goes round a built world: a folder with its `tiles/`
(and `assets/`), such as a packed release. That folder is only read. The joined
world is written to `--out`. Files that stay the same take no room where the
disk can share them.

- **What is added.** Every T4 tile in the boxes that the world does not have.
  In a block built in part, each square without cells is a tile of its own, a
  T3 or a T2, and the block's T4 and T3 tiles, which are drawn from farther
  off, get its ground too. No other tile of the world changes.
- **One surface.** Bare tiles of every size have their points on one grid, at
  the same heights. Nothing moves when a large one gives way to small ones.
- **The edge.** Beside built ground, a bare tile has that ground's own points
  at their own heights, at its own level, walls included. Half a step in is
  one more line of points at the height of the edge beside it. So a built sea
  with no points but its corners draws no land out into the water. The builder
  refuses a side that differs.
- **Cells beside built land.** A built place is drawn at its finest from near,
  and that may lie off its own T4 tile by more than a skirt is deep. So bare
  land that touches built land is made of T2 tiles there. Beside built sea,
  which is flat at every level, it is not.
- **Heights.** The worldwide sea is put at the world's `water_level_m`, which
  takes care of a place whose heights have another zero. What is left on land
  is measured along the line where built land ends, and led back to nothing
  over 600 m. Most of it is roofs and trees, which the worldwide heights
  include. Beside built sea no land is moved.

Join land to the world as it was built, with every box at once: a world that
has bare land already is refused. So it comes last, after every
[update](STRUCTURE_MODELS.md#a-landmark-in-a-finished-world) of the finished
world, and again after the next one.

A finished world has its `complete.json`, and then so does the one written. It
names the commit, the boxes and the heights under `bareLand`, and is
[published](PUBLISHING.md) like any other. Commit first.

## What it does not do yet

- **A place without a water level.** Nothing says how its zero lies to the
  worldwide heights', so it is refused.
- **Sea the built world has over land.** A cell built as sea stays sea, also
  where the worldwide heights have land: the shore is then cut along cells.
- **Two places in one world.** `--world` takes one.
- **From space, far north or south.** Tiles widen from level 7 on, past 60
  degrees, and the tiles above them do not lead to those yet. `--from-space`
  refuses a place past 51 degrees.
- **The whole Earth.** One run holds all its tiles in memory and writes one
  file each, and the publisher reads all of them.
