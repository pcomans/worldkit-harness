# Runtime buildings

## Goal for mapped businesses

Automatically turn every business mapped in OpenStreetMap into a convincing,
visually distinctive establishment within its building, without per-establishment
authoring or asset downloads.

Infer the storefront, signage, furnishings, merchandise and visible interior
from the business type, subtype, cuisine, name and other available OSM tags.
Preserve the real establishment name, never reproduce real logos, and keep
the building’s architectural identity independent of its tenants.

The same shared procedural assets should generate thousands of individually
recognizable establishments, including multiple businesses in a single
building, at city and ultimately global scale.

A player may download shared assets on first encountering a business type.
For example, every bakery can reuse the same display cases and bread meshes.
The existing tile carries the establishment’s name and configuration.

## Multiple establishments

World format 13 pairs the builder and player with layout 8 of the shared
building kit. Regenerate the source tiles when the layout changes.

- [Business inference](../pipeline/lib/businesses.mjs) joins map points
  and areas to footprints before the wall fit. An address match, lot area
  and map identity break ties. The same named point inside a shop area
  represents one establishment. Match complete numbers in building
  address lists. A named shop right beside a wall can use a 0.6 m map
  tolerance only if the address agrees where known, the wall is alone
  within 1.4 m and the path crosses no street or building.
  A single tenant can take the building's street when its own address
  is missing and the house numbers agree where known. Name cues only
  refine general tags.
- [Frontage fitting](../pipeline/lib/runtime-buildings.mjs) preserves
  the shell and its courtyards, reserves space for display wells and
  orders tenants along public walls. The longest usable street edge
  anchors the building. An index retrieves the same 60 m neighborhood
  for each wall survey. Public pedestrian squares contribute their
  perimeter. Architecture tags, materials, dates and proportions guide
  the upper floors independently of tenants. Art Deco piers and classical
  arches follow the mapped setbacks.
- A shop with no usable street can face a public footway within 12 m.
  The wall survey still rejects intervening buildings and party walls.
  Crossings, sidewalks, private paths and ways on other levels do not
  qualify. A shop on a measured pier uses the continuous deck at its
  own height. The route and a 0.9 m landing must be on the deck, and a
  sight line across a gap in the deck cannot qualify a wall. The shop
  stops at the deck surface so the space beneath stays clear.
- Low buildings on surveyed piers can use timber cladding where mapped
  materials and architectural styles allow it. The player fits paired
  windows and returning eaves. First-floor walks that run alongside a
  wall can add a gallery. On a pier the mapped outline can include the
  covered walk. Accept a public path up to 1.5 m inside only for a
  nearly parallel segment. Exclude tunnels and indoor corridors. A
  bridge or layer number alone never creates a gallery.
- [Street blocks](../pipeline/lib/street-blocks.mjs) group storefronts
  by the faces enclosed by mapped streets. In an open network or at a
  map edge, paint follows the frontage street. A shop selects one of
  three values of its block's paint. The building's own finish is separate.
- [Player layout](../player/src/facade/layout.rs) fits the Blender parts
  to the outline and steps doors and display windows with the street.
  The two closest levels include furnishings and signs. A tenant seed
  selects one of three typefaces. A long name can wrap on a space.
  Letters follow short, adjoining sign boards on a curve. Other shops
  use arched window lettering, hanging signs, printed canvas, raised
  letters on the masonry or a framed sign. A second script may use the
  window, a vertical enamel sign, a separate line on the fascia or the
  main slope of a canvas with the first name on the hanging edge.
  A long retail display cycles through the merchandise. Office and service
  windows can break up a long run with shades and privacy film.
  The Blender exporter builds a common glyph set from map extracts.
  A glyph can span a complete grapheme. For example, Bengali vowels
  that print before a consonant and joined consonants have a single
  position and advance on a curved sign. The shape is shared by all
  occurrences across names. Both the checker and the player preserve
  the mapped text, normalize only for display and ignore directional
  marks when counting ink. The assets README explains how to extend
  this set for another region. Text requiring joining or reordering
  across graphemes still needs further shaping support.
- For a single tenant with the only street front below at least two
  upper floors, a deep, unobstructed frontage at least 14 m wide can
  leave a 1.65 m side entrance. Use the same lobby as for mapped units.
- Shared lobbies preserve businesses on other floors and on crowded lots.
  The closest level shows a directory. Explicit integer upper levels can
  occupy furnished windows behind the building's own joinery. Tenants
  without a safe opening stay in the directory. The names of upper
  tenants go at the entry, leaving the windows unobstructed.
- The build reports `establishments` in `todo.json`. Matched and placed
  refer to tenants of owned building records after deduplication.
  Shared counts tenants in the directory, including those with an
  upstairs display. Skips include the building key, count and reason.
  This is a placement check. It does not measure unmatched map points
  or whether a sign is legible at a given camera distance.
- [Tile contract](TILES3D_FORMAT.md) describes ownership, local axes and
  the updater. Compare a combined two-cell build against the same cells
  built separately, including a business across the boundary from its
  building centre. A full-building facade has one copy at each tile level.

## Mapped tenants below existing walls

A photo description with large glazing and mapped tenants can use the
same fitted storefronts as an undescribed building. First generate and
check the whole description. Keep its distant colours. A single intact
outline on the ground can then take a shop beneath the original second
storey. Retain a lintel below the roof for a single-storey building.
The existing walls above the seam keep their original storey grid.
A building with an inferred look can have a measured or mapped roof.
Fit the shop under the lowest eave and keep the roof planes, ridge,
upper windows and distant colours. A borrowed look tells us nothing
about access to this building. Only a description of this particular
building can require its observed ground frontage to be kept.

Both a source build and a refresh can fit an existing record with
`facadeFitting` in [shape-buildings.mjs](../pipeline/steps/shape-buildings.mjs).
Supply the building masses, neighbours and ground of the world being
drawn. For an intact description, `groundShop` takes the parsed look,
plain record, original `generated.groundTop` and `generated.wallTop`
below the cap. It returns a shortened
record, the base finish for fitting and the seam for the upper walls.
Keep the full height for the original grid when drawing those walls.

The fit must pass the usual grade, frontage, depth and access checks.
A failed fit retains the complete description. Keep service and vehicle
access, other kinds of ground frontage, raised buildings, passages,
courtyards, cut footprints, buildings in parts and authored
models intact. The context around a build retains its full description.

At T0 the same quarter carries the described upper pieces and the
fitted ground object. T1 through T4 retain the whole original building.
Use the finish of the described base, then the building material on the
map. If neither is known, continue a usable finish from the storeys
above. The shared finishes approximate the colour of the upper wall.
The entry in `todo.json` under `looks` or `inferred_looks.drawn`
records `inferred_ground` alongside the source of the upper walls.
These tenants count once in `establishments` and use the existing four shared
libraries. Compare the far tiles byte for byte with the initial build
and check that a landmark replacement leaves no upper wall behind.

## Rooms and street openings

Layout 8 uses a single camera for the street and the furnishings.
[Room placement](../player/src/facade/layout/room.rs) checks the
footprint, courtyard walls and space reserved for other fronts. The two
near levels can share a room behind a single window and a door. A room
spans 3.65 to 26 m of frontage and needs 3.7 to 5.8 m of clear depth.
The player tries the full run first, then shorter runs of whole panes
when a corner, a slope or a facing wall gets in the way. An inferred
door can move within its own frontage if the ends differ in height
by at most 0.45 m. The floor and sills stay level. The ground can rise
by 0.28 m, or up to 0.90 m with a high entrance or on a side without
a door. A high entrance is within 0.17 m of the highest ground along
the room. The building collision remains solid.

Each room has one visibility parent. Shallower window wells on the
same wall share a separate parent. Both use a portal that checks the
camera side and view frustum against the opening. The glazing, signs,
notices and exterior trim stay with the street when the contents are hidden.
The walls, piers and joinery mask the gaps between panes in the depth
pass. Turning the camera never constructs a mesh, a new camera or a
render target for a window. All tenants share the same furniture meshes
and materials. Small table items appear only in the closest library.

- A café can have a queue and service counter facing the main entrance
  and a separate seating area on the other street. A second frontage
  shares the business name and stock without adding a second till.
  The staff side holds the drink equipment. For takeaway drinks, keep
  the collection shelf near the register. A wide window can take a
  standing ledge. A narrow, shallow shop can show the customer side
  of the counter while the equipment stays out of sight.
- A restaurant or pub leaves a route from its door to a counter.
  Tables, banquettes, chairs and place settings use individual pivots.
  A pub keeps the taps at the back. A shallow window can show a pair of
  chairs and a round table or just a low curtain and a plant.
- A restaurant with `orders` has one register. The menu faces the
  entrance. Counter service can still include tables. In a dining room
  the companion `restaurant0` fitting favours booths and everyday
  tableware. Drinks and table service are inferred independently.
  When `takeaway=only` or `indoor_seating=no` adds `pickup` to
  `orders`, leave the queue open and omit dining seats. The short
  side holds the service counter and the other bay can take a drink
  fridge, packet rack and collection shelf. A shallow shop has just
  one till, beside its main door. Upper suites and corners keep their
  own windows. Pin the kit with `stock-orders` and the loose dining
  furniture at both near levels before updating the goods.
- The broad channel and the goods sold are separate clues. A rental
  or resale outlet with an explicit product can show those goods.
  A general thrift shop mixes a clothes rail, books, lamps and seating.
  A pawnbroker can show instruments alongside valuables. A single
  window at least 2.48 m wide can hold a pair of stands. Keep the
  folded grille beside the case and the aisle clear behind it. If
  the building is too shallow, back the display with a partition.
  A collector shop uses low plinths of boxed editions. Preserve the mapped name
  independently of any normalized text used for matching. When the
  trade remains uncertain, use wrapped parcels, carriers and tins.
- Where a slope or a clipped corner rules out the whole room, a shop
  floor can stop at a pier. A shortened retail floor keeps at least
  three panes if available. The remaining bays take individual displays.
  For a deep floor, leave space on both sides of the till and an aisle
  from the entrance. Pin a kit with `stock-lamps` and `stock-editions` at both
  close levels before publishing tiles that request them.
- A bank puts seats, a writing stand and a staffed counter around
  the entrance. Only an explicit `atm=yes` requests a cash machine,
  once and inside a room with standing space. An exchange uses a
  counter with a pass-through. Keep the screen and small counter
  in shallow branches and upper suites. A financial office gets a
  workspace even when its operator is a bank.
- A self-service laundry leaves an open waiting area and lines machines
  up at the back. A staffed cleaner has a clothing rail and a collection
  counter. Explicit service tags take precedence over clues in a name.
- Fabric stores use racks of folded cloth, rolls at the glass and
  one cutting bench. Lay them out on each side of the entrance.
  The kit must include `stock-bolts` and `stock-cutting` before
  publishing tiles that request them. The two distant levels need
  neither piece.
- A salon displays hair and beauty products near the street. Put
  mirrors and service chairs deeper inside, with at most two waiting
  seats. A narrow display well shows only products or a plant.
- Offices get their own interpretation of the tags. For instance a
  newspaper office has work desks and a retailer may sell papers.
  Clinical reception keeps one check-in desk near the public entrance,
  with a lower strip of privacy film on the adjacent pane. The waiting
  area stays screened and no examination furniture faces the street.
- Clubs, theatres and recording studios put notices on closed panels
  near a two-leaf entry. A cinema can keep one ticket bay.

The volume field `sides` carries the height above which each additional
wall is clear of its neighbours. The player continues the street rows
above this height. The field is required even for a volume with no
exposed sides. Rebuild both the source tiles and the player together.

## Scaling the shared kit

Layout 7 added 25 furnishings and displays for offices, hospitality,
shops and services to the 25 new groups in layout 6. A mapped walk
beside the first upper floor of a timber building can place a balcony.
Normal, shaded and furnished bays share the same module. Tall sheds
use a louvred panel over the paired windows. Low two-storey workshops
keep their upper windows when the storeys are at least 2.3 m high.
Give the entrance headroom before sizing the sign above it. On a slope
use the highest point of each tenant’s frontage, including interior
grade samples. The narrowest signs can move onto the glass. Glazed
tile occasionally fills a low dining window base. Taller foundations
keep the block’s trim colour.
A repair shop can use glazed doors and raised or closed shutters. A
cinema can project a stepped marquee. Adjacent displays can have
different rear walls. Each name
uses the spelling supplied by the map. The [inventory check](../pipeline/lib/facade-inventory.mjs)
checks both close levels for the requested goods and the glyphs of both
names in the chosen typeface or the common character set. A missing
part stops a build or asset refresh with the building key and file.
At all four distances the material slots must match the primitive order.
A refresh must keep each level’s component keys and ink colors, including
pieces the player chooses without naming them in a tile. The set of glyphs
may change as long as every displayed name can still be typeset.

The Blender [packer](../tools/lib/pack-structure.mjs) groups compatible
vertex and index arrays into shared meshopt views. Material slots remain
independent. The four libraries weigh 10,441,236, 4,660,112, 75,840 and
6,176 bytes respectively. Adding a tenant changes the tile configuration
and reuses the loaded geometry.

The builder fits eligible simple boxes after choosing the roof. A fit
replaces the inferred facade before generating its static mesh. In a
city-scale comparison on the same map this saved 6,723 redundant meshes.
The same 7,189 building records had identical placements and omissions.
That comparison used massing alone. Check terrain, storefront heights
and entrances separately with graded slices and gameplay.

The next map comparison gained 95 establishments in 38 buildings by
looking for pedestrian access. A total of 10,892 of 11,021 matched
establishments found a place. No previously placed tenant disappeared.
Expanded business matching then placed 11,078 of 11,208 in 7,192
buildings in the massing comparison. Across 54 graded cells, 2,104 of
2,113 matched tenants of owned records had a placement at all five
tile levels, including 160 in shared entries. Comparing against the
previous 2,084 placements showed 20 additions and no losses. These local
slices have outstanding terrain and road failures, also present before
the change. They do not establish release readiness.
In Chromium with touch emulation each of the four libraries loaded once
over two trips away and back. The separate
avatar metadata request returned 404.

## Materials and distance

The shared Blender kit uses existing fal swatches and ceramic tile. Its
exporter stores each image once per GLB. The closest level has colour,
tangent normals and packed roughness. The next uses 96 px previews.
The two far levels use paint. Default ranges end at 35, 95, 220 and
2,000 m. The two close levels share the lettering system and include
Open Sans SemiBold, Arvo Bold and Anton.

[Wall repeats](../player/src/facade.rs) adjust each face of a box to
the size of its wall in quarter-octave steps. Placement stays exact.
The cache keeps the last 128 new wall meshes per level alive. Weak
handles let other buildings reuse live repeats without keeping all the
walls of a city in memory. The player checks for dead handles every
256 insertions. The other fittings retain their authored UVs.

Only the copy of a facade in the visible tile expands into parts. At
the two far levels, [shell assembly](../player/src/facade/shell.rs)
combines the Blender meshes in building coordinates. It multiplies
vertex paint by material colour and packs the result like a tile.
The visible level owns this mesh. From 35 to 95 m, the player groups
the parts of each building by material and shadow casting. Each room
remains separate so it can disappear when its windows leave the view.
Within 35 m, furnishings, signs and textured walls are instanced. On
each Blender piece, opaque parts with matching texture maps and
metalness share a finish through vertex colours. Glazing, lettering,
lamps and runtime tints stay separate. Unused
fittings and letters stay in CPU memory. On first use the player packs
each mesh and uploads it once. All placements at that level share its
handle.

The opening screen waits for the visible tile copies of nearby facades
in the two close levels. In the browser, nearby buildings and their
ground get the connection first. Requests for more distant tiles and
other world models such as trees start once the street is on screen.
At most three ordinary world models are fetched and prepared at once,
so a whole district of trees cannot queue in memory on the page.

On touch browsers the player spreads the initial skyline assembly across
frames and waits for wall repeats and shells to reach the GPU before
switching the visible level. Check a dense street at
walking and driving speeds, including a return trip. Count requests by
content hash to distinguish new tiles from repeated kit downloads.
