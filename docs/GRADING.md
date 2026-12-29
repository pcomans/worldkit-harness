# Grading: the least move that passes the check

The roads cars drive on are made smooth by fitting a strip along each way
to the surveyed ground, not by smoothing the terrain grid. The stage's job
is exactly this: follow the survey, and move it only as far as the limits
on the change of grade and the cross-fall require, reporting where they
did. The fitted strip is the surface closest to the survey's heights along
its travel lines, in least squares, that passes the check: the check is a
set of limits the fit meets, not a goal a smoothing term aims at. Ground
that already passes comes back as it is, crowns, folds and noise
included; ground that does not moves by the least amount that makes it
pass. Where a road is held between two others whose heights leave it no
room, it is drawn with the least total excess over its limits, and that
excess is reported.

**Ground that cannot be drawn.** A way whose ground cannot be drawn
cleanly is left on the surveyed ground and listed in `unbuilt` with the
reason; the build goes on. One way never stops a place's build, and a
known fault is never shipped silently. Real map data will always hold a
corner no fixture foresaw, so the drawing does not try to foresee each
one: every part of a run is checked as it is drawn (a triangle as thin as
the shipped millimetre allows, a step of a line under its floor, a crack
against its own ground or a host, a corner of its ground on no host's
edge), and a part that fails is taken back, hosts and all, and drawn
again without the stretch at fault, which is listed (`unbuilt`, The
fit's result). Ground that is drawn but that the fit then finds it
cannot fit (a point where no survey is read, a line on nothing drawn)
takes its whole run back, which is drawn again without that stretch.
The check is the net under all of this: each run, once fitted, is read
by it on the mesh as it ships (rounded to the millimetre), with every
line its drawing can change, and a line it cannot read or a limit it
fails unreported takes the run back the same way. The stretch left out is the cells at fault, a few metres, not the
segments they lie on. What still stops a build is a fault of this code,
not of the place (The invariants).

**In the build.** With `--grade`, [gradeGround](../pipeline/steps/grade-ground.mjs)
uses the fitted road mesh and the graded field. [Repeated builds](REFINING.md#repeating-a-graded-build)
can reuse both. The build restores unrounded heights and the original
triangle order, including which way owns each triangle. It reconstructs
the height queries and checks each new set of shipped tiles against
the field. Individual raster samples are still read on demand.

| Module | Job |
|---|---|
| `pavement-ways.mjs` | Which ways are graded, their class order, the default limits |
| `way-ribbon.mjs` | Runs, stations, cross-sections, fans, spacing |
| `way-order.mjs` | The one order runs are drawn in; which ways share ground; what each run is drawn from |
| `way-spans.mjs` | Long runs cut into spans and joints (Spans and joints) |
| `way-scope.mjs` | Which sections an edit can change, before a solve |
| `way-clip.mjs` | A run's part drawn against its hosts: triangles, lines, cross-section pieces; a part whose ground comes out faulty refused, with the stations either side of the stretch at fault |
| `way-surface.mjs` | The drawn place: points, heights, triangles, conformity at hosts; the mesh the check reads |
| `way-lines.mjs` | The travel lines, the change of grade along them and where it is read, defined once |
| `way-sample.mjs` | The ground the fit sees: the survey's heights inside the mapped width |
| `own-side.mjs` | The survey as a road reads it past a drop inside its width |
| `way-solve.mjs` | One run's fit: the data, the limits, the rounds, the least slack; its spots; ground it cannot fit refused by its cells |
| `limited-least-squares.mjs` | The active-set least squares; the least-slack linear programme |
| `way-fit.mjs` | The whole place, in order; a refused part, or a run the fit or the check as shipped refuses, drawn again without its stretch; the thinness and coverage invariants, and the whole place read as shipped |
| `way-check.mjs` | The check, read from the drawn mesh alone (a line it cannot read a failure, `unread`); which failures are at fault given the fit's conflicts; the steps under the least chord; what of each centre line no triangle covers |
| `way-geometry.mjs` | Plan geometry they share; the shipped millimetre and the thinnest triangle |

Tests: `tests/way-grading.test.mjs` (single ways),
`tests/way-junctions.test.mjs` (junctions), `tests/way-check.test.mjs`
(the check's reading), `tests/limited-least-squares.test.mjs` (the
solvers against enumeration), `tests/way-helpers.mjs` (independent
measurements of the drawn result). Each sweep (angles, grids, limits,
widths) is one list of cases in two tiers: `npm run sweep` runs all of
them, and is the gate before merging; `npm test` runs the cases at a few
indices of that list (`sweep(all, fast)` in way-helpers.mjs), so the fast
suite is a subset of the sweep by construction.

## What is graded

A surveyed build can also [fit connected walls](MAPPED_WALLS.md).
It reshapes ground beside them after the road field is computed.
The road gate on the shipped surface reads those final triangles.

The roads cars drive on, where smoothness is felt: the ways classify.mjs
draws whose `highway` value the place lists in `graded_road_classes`
(docs/PLACE.md). The default list is every vehicle class: `motorway`,
`trunk`, `primary`, `secondary`, `tertiary` and their `_link` roads,
`busway`, `unclassified`, `residential`, `road` (a road of unknown type), `living_street`, `service` (with parking
aisles and driveways) and `track`. `pavementWays` keeps each way's OSM
polyline and width and its road class (its `highway` value;
`service=parking_aisle` and `service=driveway` apart, for the order
below). Ways on a structure (Structures are not ground) are skipped and
listed (`skipped`, with the reason `bridge`, `tunnel`, `deck`,
`approach` or `between`); a way on another `layer` otherwise is fitted like any other.
Every graded way has one limit, `grade_change` (the place may set it,
docs/PLACE.md `grading`).

## Structures are not ground

A bridge's deck, a tunnel and the untagged ways that run onto them are not
on the ground the survey measured (a bare-earth survey has the ground
under a deck, or the hill over a tunnel). `structures.mjs` finds them from
the data alone:

- a way tagged `bridge=*` or `tunnel=*`;
- a way on a `layer` above 0 lying at least half inside a
  `man_made=bridge` outline (a deck by the data);
- an approach: an untagged way lying at least half inside a
  `man_made=bridge` outline with an end on a node of a structure way (or
  of an approach so found);
- a wall or retaining wall tagged `bridge=*` or lying at least half inside
  a `man_made=bridge` outline (a parapet).

And, from a measurement: a mapped structure way the survey shows on the
ground is not one (docs/DECKS.md, Where the deck really starts), and a
ground road between two decks that the survey shows as one clean deck is
one (`between`: docs/DECKS.md, Between two decks).

None of them is drawn as a ground ribbon (vehicle or pedestrian), fitted,
anchored in the field, or (the walls) drawn; the ways are drawn as decks of
their own, which the ground never reads (docs/DECKS.md); nor does an
approach open a barrier it crosses. A ground way that ends on a node of a
structure way ends its ribbon square there (geometry.mjs `ribbonParts`,
`caps`), so the fit is not carried past its end: with the round cap the
field anchored the fit up to half the road's width beyond it, on ground
the road does not reach (a trial place, 2026-11-13: the hillside over a
tunnel portal lowered 15.2 m, the ground under a span's end raised 7.4 m,
7.4 m of fill beside a motorway bridge's end). So does a ground way at a
dead end (`structures.mjs` `capsOf`). Where only steps or paths continue,
the vehicle ribbon stops at the shared node. A round cap used to pave
half the road's width past a dead end, up the wall or bank there (a real
place, 2026-12-03: a dozen driveways and service roads ending at a wall or
a garage, the field's ground 2 to 5.5 m off the survey just past their
ends). Vehicle roads meeting other vehicle roads keep their round caps
to fill the junction. Paths keep theirs wherever they meet another way.
The map can also mark the end as a turning circle or loop (a
node tagged `highway=turning_circle` or `turning_loop`): the map says the
road ends round there (drawn at the road's width, not the circle's own
size). Where a structure runs the ground is left
as surveyed; the structure is drawn over it as a deck (docs/DECKS.md),
and a way the survey shows on the ground along its whole length in the
place is a ground road (`findStructures`' `onGround`), listed.

What the rules get wrong, or cannot tell:

- An untagged way between a tunnel's portal and a bridge that carries the
  bridge's name but lies outside every outline is a road on the ground
  (in a trench between the portal's wing walls, say), and is graded as
  ground, ending square at the portal. Round F took such a way for a
  structure (a 'link': an untagged way between structures that no other
  way meets) and left a gap; that rule deleted a real road, fitted one
  way's shape and depended on the order structures were found in, and is
  withdrawn. Where its mapped width is wider than the trench the survey
  shows, its edge is cut into the slope beside it: the large-move rule
  names that (Large moves).
- A way that passes under a bridge and ends on one of its nodes would be
  taken for an approach; a ground wall under a deck, inside its outline,
  for a parapet.
- A place mapped without `man_made=bridge` outlines finds no approaches
  and no parapets: an untagged stub between a tunnel and a bridge is
  graded as ground, its ribbon ending square on both, and the move limit
  fails the build where the fit moves its centre line metres. `bridge:name` alone is not
  read as a structure: OSM puts it on approaches on the ground too.
- `man_made=tunnel` outlines are not read: the ground over a tunnel lies
  inside them (a service road over a tunnel does).

What a place's build found is in its own notes, kept with its data.

### Under a structure and at a tunnel's mouth

A ground road's survey is not its ground in two places, found from the
data alone (covered.mjs):

- **Under a structure.** Where a graded ground way's centre line crosses a
  structure way's (a bridge, deck or approach; not a tunnel or a tube's way) between the
  nodes of both, the bare-earth survey under the deck is interpolated from
  the ground round it, or carries the deck itself, often as a hump whose
  flanks reach metres along the road past the deck's sides (one measured
  hump of 6 m began 12.8 m before the crossing and ended 6 m after it).
  The structure's own reach along the ground way is its half width either
  side of the crossing (over the sine of the angle they cross at, at most
  four times it). A way that ends on a structure's node, or runs beside
  it, is not under it.
- **At a tunnel's mouth.** Where a graded ground way ends on a tunnel's
  node: the survey over its first metres is the hillside over the
  headwall. The reach starts at the mouth.

**Trusted ends.** From that reach each end of the stretch is widened along
the way, half a metre at a time, until it lies on open ground: the
survey's centre line, from a change-of-grade base (the road's own,
`grade_change_base_m`, 4 m by default) inside the end to two bases beyond
it, reads as a road may, every change of grade over the base within the
road's `grade_change` limit, the end's own included. Between two such ends,
each end's own grade beyond it must also meet the straight grade across
the stretch within that limit, or that end moves on: a hump's flank that
is straight has no change of grade in it but is no road. Why: a fixed
margin (round G's 6 m past the deck's side) began inside a hump that
reached farther and left a crest of 1.6–2 m under the deck, and no fixed
margin fits every hump; the survey itself says where it reads as a road
again, judged by the very limit the fit holds the road to. Only the centre
line is judged: a road's edge beside a bank or a cut is not open ground
either, and would widen every stretch beside one for nothing. At a mouth
the end can be judged no nearer than a base from the mouth (the survey a
base inside it is the tunnel's), so a mouth's stretch is at least a base
long; round G's 6 m there was the deck's margin reused.

**Bounded, and named.** No end is widened more than 20 m past the
structure's reach (`MAX_WIDEN_M`: the field's most reach, twice the
farthest hump measured past a deck's side). An end that finds no open
ground by then stays there and is named, as is a way with no open ground
on it at all (a way from a mouth shorter than its run of open ground),
which keeps its survey: both fail the build until accepted (Unsolved
spots). An end that meets the way's own end first is the way's end, and
the stretch reads the grade from its other end (as at a mouth). Stretches
of a way that overlap are one, and are widened again.

Over a covered stretch the fit reads the survey at the stretch's two ends,
each at the sample's own offset from the centre line (so the road keeps its
crossfall), interpolated along the way; where the stretch reaches a way's
end (a mouth, or a crossing near an end) the survey's grade over the
run beyond it, carried on: two change-of-grade bases (`RUN_BASES`,
covered.mjs), 8 m at the default `grade_change_base_m` of 4 m. The move limit on the centre line reads the same
ground (The move limit). The field round the road is the survey, as
everywhere: where the road runs under a hump the field cuts the road's
ribbon through it and brushes the hump's foot down to it. `fit.json` lists
every covered stretch (`covered`: way, kind, the structures, the
structure's own reach, from and to along the way, each end and how it was
found, the fit's largest centre-line move off the survey over it, and the
problem if any); `todo.json` lists every one under a structure as its own
`road_under_structure` item, sized by the ground its own road surface and
blend along the stretch move off the survey (Large moves), and a mouth's
in its `tunnel_mouth` item.

**Long stretches fail, and so does a large move.** Carrying a
road on its own grade is for a short covered stretch. One longer than 60 m
(`COVER_LIMIT_M`), widened ends included, fails the build until the place
accepts it: about three decks' width, and still short enough that a
straight grade across it misses no real crest or dip a driver would feel.
A covered stretch whose own ground moves past `max_move_m` off the survey
fails too, until the place accepts it with its size and patches (Large
moves; orchestrator, round I, reversing round H, where such a stretch was
listed but did not fail). Cutting the road through what the survey shows
under a deck is the rule's purpose and the move there is often several
metres, but a real crest cut 8 m over 47 m under a deck looks the same to
the rule, and only a person can tell them apart: the rule makes a
sensible road, the accept records that someone looked. A mouth's stretch
is the tunnel mouth's, and fails with it.

What a later round needs to draw them: the deck's heights (OSM has none;
the survey has the ground under it), from the approaches' ends and a
profile across the gap; the deck as its own mesh beside the ground
(not a ground owner), with its parapets standing on it; the tunnel's
portals as openings in the ground, or a drawn mouth; and the car's start
and drive legs allowed onto them.

## What the build leaves for the artist

The ground method cannot make these; the build finds them by rule and
names each in `todo.json` (Unsolved spots), where a hand-made piece or a
place's decision is to go. It changes no geometry for them beyond what is
said here. A hand-made piece (docs/PIECES.md) owns the ground inside its
footprint (not graded, not blended, no large move counted there, its own
moves bounded by the `max_move_m` it declares and its steps checked) and
ships its solids; a `"decision": "piece"` names it for a spot it
resolves, and every spot its footprint touches is acknowledged, by such a
decision or in the piece's `touches`; the barriers and buildings it holds
it lists in `replaces`, and only those are left out.

- **Retaining walls.** Not built where the place has no point cloud (owner,
  2026-11-13); with one, [they are fitted, and added where the map lacks
  them](MAPPED_WALLS.md). Without, every wall is the
  map's thin line on the ground with an even top; the step it holds is the
  survey's 1 m smear. Every mapped retaining wall, and every barrier line
  the survey steps across, is listed once per wall (`retaining_wall:<way>`),
  fences included ("a suspected wall under a fence"), with the step and
  where (Walls).
- **Tunnel mouths.** Tunnels are not drawn: the ground road ends square at
  the mouth, against the survey's hillside over the headwall, its first
  metres graded on its own grade (to where its survey reads as open
  ground). Each mouth is listed (`tunnel_mouth`).
- **Bridges and viaducts.** Not drawn: a gap over the surveyed ground, the
  ground roads ending square at their ends, the ground roads under them
  graded on their own grade. One item per connected structure
  (`bridge_end`), with its ends and the roads under it.
- **Fences.** Drawn from the map as they are, with even tops; their
  placement is to be touched up later (owner, 2026-11-13).
- **Odd water.** A water area tagged a basin is drawn as basin ground on
  the survey, whatever it is (an open pit, say: Inland water). Listed
  (`odd_water`).
- **Large moves.** Where the field moves the ground more than the move
  limit, road, edge or blend, the spot is listed with its size, each patch
  with what moves it and its largest one-cell step, and fails the build
  until the place accepts it, patch by patch (Large moves).

## Known gaps (for the owner)

What a drive round a place shows that is not built yet, each a known gap,
not a fault of the ground (a place's own list is in its notes, with its
data):

- **Roads end in mid-air where a bridge is not drawn.** Bridges are not
  ground (above), and no deck is drawn yet: the ground road ends square at
  the bridge's first node and the bridge's span is a gap down to the
  surveyed ground under it.
- **Under a low deck the ground is a hump with the road cut through it.**
  The road under it is graded on its own grade (Under a structure), and
  the field cuts the hump down to it with 1 in 4 banks: a pit between the
  roads where the deck should be overhead. Without the deck drawn there is
  no right ground there; the deck goes on the artist's list with its
  structure.
- **Roads run into the hillside at tunnel portals and vanish.** The
  tunnel is not drawn: the road ends square at each portal, against the
  survey's hillside over the tunnel.
- **Gangways tagged `bridge=*` are not drawn**: they count as bridges.
- **Roads under construction are not drawn.** `highway=construction` is
  no road class (classify.mjs), drawn as nothing by a stated rule, as are
  the other documented values that are no surface to drive or walk
  (docs/CHUNK_FORMAT.md, Road types); a value outside the documented list
  fails the build, named.
- **Retaining walls are thin lines on a smeared step.** Where a mapped
  wall retains a bank, the ground beside it is the survey's 1 m smear of
  the step, a steep strip of ordinary ground, with the map's thin wall
  standing on it. Each is listed for an artist (Walls).
- **Mapped widths are narrower than some roads.** A way without a `width`
  tag gets its class's default (6 m for a residential road); a wider road
  is graded over its middle and the rest is brushed ground.

## Not graded

Footways, sidewalks, cycleways, pedestrian areas, platforms, steps and
crossings keep their surveyed ground: they are not fitted, not clipped,
not given a surface by this stage, and not checked (owner, 2026-11-11).
Smoothness matters where a car is driven; four review rounds showed the
fit sound on roads, while the junctions pedestrian ways make with roads
(kerb-ramp crossings, short links between a road and a sidewalk, paths
along walls) kept producing new faults. They may be graded later if they
feel rough in the game. A sidewalk beside a road is untouched: nothing is
drawn for it, and the road's fit reads no ground beyond the road's own
mapped width (tested by recording every height the fit asks for).

## The ribbon

**Runs.** Ways of one class (the order below) that end at the same node
are joined end to end into one strip: at a node where ways of a class
end, their ends are paired, the two that continue each other most nearly
straight first. A closed way joined to itself is a loop. At a joint
between ways of different widths the strip takes the narrower width and
widens to the wider way's over its first station interval.

**Stations and cross-sections.** Along each run, a station at every vertex
and evenly between, each segment divided into equal intervals no longer
than Δ (Constants). Each station has a cross-section: a straight line
from the left edge through the centre line to the right edge,
perpendicular to the way, along the bisector at a vertex. At a corner the
inner edge is the mitre point, where the two segments' inner edges meet
(half · tan(θ / 2) back from the offset vertex), and the stations within
its reach turn their cross-sections to pass through it (a fan); the outer
edge stays at the half width. At a joint between ways of different widths
the mitre point is where each way's own inner edge meets the other's, when
that lies alongside both segments (behind the joint on the first, past it
on the second); otherwise (a gentler turn, where the crossing lies past
the joint on the first segment: for widths 10 and 6 m every turn under
53.13°, an interior angle over 126.87°) it falls back to the narrower
width, as where the widths are equal. That fallback still leaves the
wider way's inner edge stepping in to the mitre point: near 126.87° and
at 143.14° and 161.08° with widths 10 and 6 m it draws a triangle thinner
than the shipped millimetre allows, or, at a cut joint, cracks a fraction
of a millimetre wide. Such a corner is not drawn: the drawing refuses it
(Ground that cannot be drawn) and the stretch at it, 0.5–1.5 m at these
angles, is listed in `unbuilt`. (The crossing itself, used at 90°, keeps the wider
edge from stepping in there; it is no cure for every angle either: at 20°
with widths 10/6 or 8/6 a lane steps under its floor, and that corner too
ends as `unbuilt`.) Corners whose fans would meet before the
segment between them ends share one fan. Every point of the strip lies
within the mapped width of the polyline and between its end nodes.

**Spacing.** No step of the centre or an edge of a drawn ribbon between
points the fit decides is shorter than half the station spacing, Δ / 2;
no step of a lane (halfway between the centre and an edge, which moves
half as far as they do where a fan holds the inner edge at one point)
shorter than Δ / 4. The tests measure each step as it is, a lane's against
its own floor (not doubled). A station breaking that, or whose cross-section crosses
its neighbour's, is dropped: the later of the two, unless it is the run's
end or belongs to a fan where the earlier does not, and then the earlier
unless that is the run's start. Heights are float64, so the floor guards
nothing about storage; it keeps every change of grade the check reads
between steps the fit decides of at least Δ / 2, so that no step is a
sliver whose grade a centimetre of noise in its two heights would decide.
Near a host the floor is kept as Ways that share ground says. A step
between two points on hosts' edges, both heights its hosts' (a road
between two others whose edges lie closer), decides nothing and is left
out of it.

**Turning tighter than the width.** Where a run turns back within its
width (a fan reaching past the run's end, or turning both ways at once),
the vertices of that turn are left out and the run goes on either side of
them as pieces of its own. Where the spacing drops the station at a
vertex (a corner tighter than the width allows), the cells either side
cut that corner. In both, what nothing drawn covers of the centre line is
listed in `unbuilt` with the reason ("turns back within its width",
"turns tighter than its width").

**The strip.** Each station has five points on its straight
cross-section, one on each travel line: the centre, halfway to each edge
and both edges (halfway between the centre and an edge on the
cross-section; at a fan the inner edge is the fan's point). The drawn
triangles are the surface: nothing else is fitted or read. Between two
stations (a cell) that meet no host, the strip is drawn in four strips
between neighbouring travel lines, two triangles each, so every travel
line runs along triangles' edges. Cells that meet a host are drawn strip
by strip too (Ways that share ground). Every point of the run outside its
hosts is an unknown of its run's fit: the five points of every station,
so a cross-section may bend (a crown, a gutter) where the ground does,
within the cross-fall. The cross-section follows the survey: a crown, a
gutter or a fold across the road is kept where the ground has it (the
earlier simplification that a road is flat across with a tilt no longer
applies).

**One surface, conforming.** Every triangle's corner that lies on an edge
of another triangle of the same run, or of the run and one of its hosts,
is a corner of both triangles sharing that edge, and two corners at one
plan point are one point with one height (Thin triangles: points closer
than that are snapped to one, not welded). Where a
lower run's line ends on a host's edge, or a host's corner lies along the
lower run's outline, the triangle there is split in two at the point: its
height on the edge is the edge's, so neither surface changes, but the
drawn mesh has no T-junction and no seam. Ribbons that do not share ground
are separate surfaces and may touch or overlap (Sharing). Both hold by
construction and are measured with the tests' own geometry on every
junction fixture and on the trial place.

## Ways that share ground

**One order.** Which run hosts which is decided by one order, before any
of them is drawn: class (the table below); within a class, a run that
passes through a node (an inner vertex of its own, or a joint of its run)
where another ends comes first (Kahn's order); then key (a run's lowest
way). Where runs of a class form a cycle (each passing through a node
where the next ends), the order puts one run after another that it passes
through; that run is cut at a joint of two of its ways strictly between
the node it passes through and its end that put it later, and the runs are
ordered again. A run with no such joint keeps the order by key. The cut
changes only the order and who owns the ground: each piece draws its side
of the corner the joined run draws there, its end on the joint's
cross-section (from the mitre point through the node to the narrower half
width), its stations within the mitre point's reach turned to pass through
it. Both pieces compute that cross-section from the same points in the
same order, so they meet exactly, with no sliver between them.

Once the hosts are known, the runs are drawn and fitted by class, then by
how many hosts deep each lies, then by key (a joint before the spans that
run over it, its hosts' depth being less than theirs). A run's place against
another then changes only when its hosts, or theirs, do.

| Rank | Road classes |
|---|---|
| 1–10 | motorway, motorway_link, trunk, trunk_link, primary, primary_link, secondary, secondary_link, tertiary, tertiary_link |
| 11 | busway |
| 12 | unclassified, residential, road |
| 13 | living_street |
| 14 | service |
| 15 | track |
| 16 | service=parking_aisle |
| 17 | service=driveway |

(`CLASS_ORDER` in pavement-ways.mjs; every vehicle class has a rank,
tested. A busway, a carriageway of its own for buses, ranks under the
classified roads and over the local streets it crosses.)

**Sharing.** Two ways share ground where the centre line of either meets a
cell of the other's run, an end of it within ON_EDGE_M of the cell
counting. The way in the earlier run is the host, fitted and fixed
first, so a lower way never moves it. Two ways of different classes
starting at one node meet there only on the edge of each one's first
cell: the higher class owns the ground at the node and the lower is
clipped at its edge like at any other junction (up to 831c0e0 the exact
test of a point on an edge missed such a pair by rounding, and both drew
the ground at the node: a 12 m secondary and a 7 m tertiary 135° apart
in a star, 6 m² drawn twice; tested). Dual carriageways, or two
parallel roads whose ribbons touch only at their edges, do not share
ground: each keeps its own surface, and where they overlap at heights more
than twice the survey's noise apart the check reports it (`overlap`).

**The host's ground is the host's.** A run is drawn against its hosts'
drawn triangles, and draws exactly the rest of its own mapped strip:

- a cell whose stations' cross-sections lie wholly outside the hosts, and
  that meets none of their triangles, is drawn in its four strips (The
  strip);
- each run of the other cells (a region) is drawn strip by strip, each
  strip between two neighbouring travel lines one polygon: the strip less
  the hosts' outlines (Clipper). Its outline is the run's own travel lines
  where they lie outside the hosts and the hosts' edge polyline itself
  where they do not, so the way's surface meets each host along the host's
  own edge, with the host's heights there, and every travel line outside
  the hosts is an edge. Each polygon is triangulated by earcut (a corner
  earcut leaves out because it lies straight between its neighbours is put
  back by splitting the triangle it lies on), and each edge inside it is
  then flipped while that raises the smaller of its two triangles'
  smallest angles (Lawson's flips, which reach the triangulation of those
  points with the largest smallest angle);
- each station keeps the parts of its cross-section outside the hosts,
  each in straight pieces between its points on it;
- each line (each travel line) keeps its parts outside the hosts; a part
  that meets a host ends on the host's edge, at a point whose height is the
  host's there, or at the host's corner where it snaps there (Thin
  triangles).

Nothing inside a host is sampled, fitted, checked or drawn for the lower
way: a road crossing inside another has no surface of its own there.

Every point of the drawn place is one of: a station's point outside the
hosts (an unknown of its run's fit); a point on a host's edge (the host's
height there); or a station's point off the centre within Δ / 2, along
its line, of where the line ends on a host, which lies on the line's
straight step between the nearest points either side that are not (no
step the fit decides is shorter than Δ / 2, and the line has no change of
grade there). A station whose centre lies within Δ / 2 of where the
centre line ends on a host is dropped and its neighbours' cells joined.

**Thin triangles: snap, do not weld.** The place ships plan positions and
heights in whole millimetres (q = 1 mm, `QUANTUM_M`, docs/CHUNK_FORMAT.md).
Rounding moves a point by at most q √2 / 2 in plan, so it moves a
triangle's corner towards the line of the edge opposite by at most √2 q
(its own move and the edge's). No drawn triangle is that thin: its least
height (twice its area over its longest edge) is more than `THINNEST_M` =
√2 q, about 1.4 mm, and so is every edge. Rounded, no triangle flips or
flattens. It is kept by snapping near-coincident points into one, never
by welding two (below); where that still leaves such a triangle (a
corner the snaps cannot settle), the part is refused as it is drawn and
its stretch listed (Ground that cannot be drawn), so no build ships one:
checkThin (way-fit.mjs) holds it of the whole place, with no exception,
as a fault of this code. The snaps:

- a point where a line or a cross-section of a lower way meets a host's
  edge snaps to the nearer end of that edge (and is that host corner, its
  height the host's) where splitting the host's triangle there would leave
  a triangle no thicker than √2 q, or where the way's line passes within
  √2 q of that corner (a wedge that thin at the corner);
- each such place is decided once, however often a line, a cross-section
  or a region's outline meets it, and a region's outline is settled to
  those places before it is triangulated; every host's point stays in the
  outline, however near the line of its neighbours (a notch that thin is
  still the host's edge: dropping it would open a crack up to √2 q wide
  between the host and the lower way);
- a region's triangle that still comes out no thicker than √2 q with a
  point on a host's edge snaps that point, and the part is drawn again; one
  between a host's corner and a line of the way passing that close to it
  is no ground and is not drawn;
- of a station's point and a host's point closer than the minimum step over
  50 (1 cm on a grid of 1 m or more), the host's goes, as before;
- **any point within √2 q of an edge it does not lie on is put on it,
  for every strip that uses either** (way-clip.mjs, ontoEdges). Otherwise
  the strip between them keeps only a sliver that thin, which is no
  ground, while its neighbour's edge runs straight past: a crack. The
  rule has two sides. A host's corner within √2 q of a travel line two
  strips of a region share is a point of that line in both strips'
  outlines (the three-street ownership cycle drew a crack at an ordinary
  60° junction up to 529ab57). A station's point outside the hosts
  within √2 q of a host's edge is put on that edge, a point on it with
  the host's height there, for both strips either side, its line and its
  cross-section; where that place snaps to the edge's end, the point is
  that corner if it lies within the snap distance (the minimum step over
  50, as in a region's outline), and otherwise stays where it is (a 4 m tertiary ending on an 11 m service road within
  about 0.06° of a right angle left 2–5 m of the service road out up to
  63299d9: a station of its centre line 1.49 m from the node lay under
  1.41 mm from the tertiary's end edge).

The fit reads a travel line within √2 q of a drawn triangle on that
triangle (a true distance to its edges); the check, which reads the mesh
as it ships, within `READ_M` = 2√2 q, since rounding moves the line's
points and the triangle's corners by up to √2 q / 2 each (the
three-street cycle at 55–65°, 12.5 m, grid 0.5, ran an edge line 1.39 mm
outside a host's corner it snapped to, 1.57 mm once rounded, and the
check threw up to 63299d9). Within a micrometre the line's own triangles
come first, then its hosts'. A snap to a host's
corner can move where a line ends on the host's edge by more than that
across the line (by up to the edge's length times the snap's thinness
over the host triangle's height: at 29° about 1.45 mm, past √2 q); the
fit then finds the line on nothing drawn and refuses that stretch (The
invariants). The earlier exemptions, for edges along a host's edge and
for slivers at a host's corner, are gone.

## The ground the fit sees

**The survey as it is, on the road's own side of a drop.** The fit reads the
bare-earth heights inside each way's mapped width as they are, with one
exception. A mapped width is a guess, so a road's edge can reach over a wall
or a cliff beside it, and the ground past the drop would pull the whole road
between the two levels. So the survey is read outwards from the centre line,
and past a drop of 1 m or more within 1 m the last height before it is read
instead (`own-side.mjs`). A drop met along the road is read as it is.
`fit.json` lists each such road (`own_side`: the largest difference from the
survey under its edge, where, and along how much of its edges).
In a cell, the ground is read along each of its five travel lines between
its two stations, no further apart than the survey's resolution `surveyM`
and at least two to a line (one sees only the mean of a line's two ends,
and leaves heights alternating from one station to the next unseen), each
sample at the middle of its part and weighed by the area it stands for:
its part of the line times the line's share of the width (the part across
nearer that line than any other: a quarter for the centre and each lane,
an eighth for each edge). In a region (near a host) each triangle's ground
is read over its area, in rows of samples no further apart than the
survey's resolution.

**The survey beside a building.** A survey's bare-earth grid is drawn
between the points where its laser hit the ground (class 2 of its point
cloud). Beside a wall those hits are right. But some hits are a building's own: the deck, dock or podium it
stands on, taken for ground. Where that reaches past the mapped outline, which is
off by up to 2.5 m, the grid carries its height down to the street over a metre
or two, and the ground climbs the wall. So before the build grades anything it reads the hits within 8 m of
every wall (`ground-hits.mjs`) and leaves out the building's own
(`ground-at-buildings.mjs`): those up to 2.5 m outside a wall, on a surface
that goes on inside at the same height, ends in a step, and hardly goes on past those 2.5 m
(at most 15 % of the hits there are as high), with what is left of that surface's edge.
Not where that surface is a terrace a wall holds up: the hit lies no more than 12 m, along hits at the same height, from an
edge of it 3 to 5 m out that runs on for 4 m or more without coming within those 2.5 m. No outline is off by so much, and the edge of
most landings before a door is shorter.
So a terrace is ground where it narrows too.
That floor is looked for up to 8 m round the hit. Where the laser hit next to nothing of it, as under most
towers, a strip at the wall counts too if it is level (four in five of its hits within 0.2 m) and stands over open, even ground
(20 hits or more, within 1.5 m of each other), and hardly any ground within 8 m lies as high (5 % of the hits): a podium on a street,
and not a terrace between houses on a hill or round a tower. Nor may the strip lead out past the outline's error within 12 m, followed
from hit to hit: a narrow footpath in front of houses, over a street, does.
Left out as well are those inside that lie over a step from the ground outside.
The pixels up to 5 m outside the wall and 2 m inside it that such a hit reached are drawn again from the ground hits
round them. **Every other pixel stays as surveyed.** A terrace, a dug
passage or a cliff at a wall is real where the laser hit it, and holding the
ground at a wall to a plane through the ground farther out buried or flattened them.

What this does not know. A surface no more than 2.5 m wide between a wall and a drop, level with
the building's own floor, is taken for the building's even where it is a real terrace, where it is that narrow for over 12 m from its wider part, or nowhere 3 m wide.
A deck level with a real terrace it meets, with a landing whose edge past those 2.5 m spans about 4 m, or with a wide ramp
that falls gently, is taken for ground up to 12 m on. So is a deck 2.5 to 3 m wide with any landing that reaches farther out.
So is a level ledge that narrow over a flat street, where nothing was hit inside.
A ledge that narrow at another height than the floor stays, and is drawn as steep ground.
Under a deck, a dense hedge or a roof's edge the laser hit nothing, and the
grid's straight line between the nearest hits stays: no better guess is known. (Hidden hits were guessed worse by a plane or
by smoothing than by that line.) The build lists such a spot where the line climbs the wall.
A building open beneath (a roof on posts, a raised base) or underground hides
nothing and changes nothing.

A deck that reaches 3 m or more past the outline stays, and so does one beside a street that climbs past its height:
the build lists both (`ground_on_wall`), for a hit does not tell them from a terrace.

**A building gone since the survey.** The map can say a building is gone
(`demolished:building`, `razed:`, `removed:`, `destroyed:` or `was:`) that the survey still
saw. Then its ledges and roof edges are in the survey's ground, with nothing left to hide them. It stood
when the survey was flown if the laser hit the ground in under half of the square
metres within 8 m inside its outline, those under a building of today left out. No hit
inside such an outline counts as ground, nor one within 3 m of it that lies over 1.5 m below the
ground beyond: the floor of a light well, which went with the building. (A sunken path along the wall goes
too, and the lowest ground against an uphill wall on a slope of over about a third.) The site is then drawn again between the heights at its
walls, one a metre, each from the ground hits within 8 m, the nearest first. Hits behind a building of
today, as seen from that wall, are left out. The heights count by the inverse square of their distance,
less from 80 m on and not at all from 92 m, so the ground runs from side to side without a step. Up to 8 m before
its walls, where no ground was hit within 1 m, the grid still climbs to the old building:
there the ground runs from the nearest hit to what is drawn at the wall. Last, all that
is drawn settles into the ground round it over a few metres, so no seam shows at the old outline. It goes as far as 2 m
under a building that stands against it. How the site lies today is not known, so
this ground is a guess without the old building in it: the build lists each
(`todo.json`, `gone_buildings`, `invented`). What lies 92 m or more from every such height stays as
surveyed, and is counted there (`pixels_left`). A site already bare when it was
surveyed keeps its ground. A building gone since that the map does not mention
stays in the ground. So does one more than 150 m long, which two blocks could
judge differently: the build names it.

The levels of an EPT are read until its points lie 0.6 m apart, and on steep
ground and in basins one further, which only [the lined slopes](MAPPED_WALLS.md#a-lined-slope)
and the water in basins use. A
cloud that lies over 0.2 m off the terrain is another survey's, and stops the build. A place without a
fetched point cloud keeps its survey as it is, and the build says so. The build
prints how many pixels moved and the most, and keeps each in
`survey-corrected.json`, from which the tools that hold a build against the
survey correct it the same way. The survey's file
is not changed: the mapped walls' fit gets the corrected pixels beside it, the derive steps read it as it is,
and a measured roof is checked against it (docs/HEIGHTS.md).

**The survey behind a garage's door.** A ramp dug below the street ends at its
door, and the ground over the garage starts right behind it. The survey smears
that drop over a few metres, which left a hollow behind the door. Where a
service road ends at a mapped `parking_entrance` below the street, the ground
up to 5 m behind the door is raised to the level it settles at 5 to 8 m back
(`ground-behind-doors.mjs`). A smear climbs from the door and is over 4 m back:
ground that lies level 2 m back (a yard) or still climbs 4 m back (a bank) is
real and stays. A yard 2 m deep or less looks like a smear and is filled; one
that rises more than about 8 % away from the door has no level and is not. The build
names each door it did this for. A door mapped on the step itself, 0.5 m or more
over the lowest ground up to 2 m in front of it, moves there with its road's end
(`doorsAtFoot`), and the build names the road. The road's end at such a door, a hollow behind it or not, keeps its height and
moves no other ground (`ends` in `ground-field.mjs`): the door holds the step, not
a bank. Ways, rails, water and buildings there keep the survey, but for a way or
rail that runs over the garage, whose dip is the smear's: near the door it passes
behind it and not in front, and where it leaves the smear (5 m behind the door, or
4 m past the raised ground on either side) it lies less than 0.5 m under the level
there. It may be mapped in pieces. The build names it. The
walls' fit reads the raised ground too, and leaves it
[as it is](MAPPED_WALLS.md#reading-the-result).

**Nothing beyond the mapped width.** Nothing past an end node is read,
nothing inside a host, and nothing beyond the mapped width: a region's
sample farther than its half width from every segment of the run's line
the piece lies along is not read; where a cell cuts a corner tighter than
its width, so that a travel line between two stations runs beyond the
mapped width, that line is read at the width's edge nearest it (tested by
recording every height the fit asks for).

**Nothing where the survey reads nothing.** A sample off the survey (a way
running on past the survey's edge, beyond the place's outline) is not
read: never taken for a height of 0 m. A point of the ground no sample
reads is refused (a point where no survey is read, The fit's result), and
its stretch is left out and listed, cell by cell. Until 2026-12-03 the
build read such a sample as 0 m: a street running 180 m on past a place's
outline was fitted down toward sea level past the survey's edge, and the
move limit failed the build there, 3.8 m at the edge, 87 m outside the
place (tests/way-grading.test.mjs).

**Single-sample spikes.** A lone lidar outlier on a travel line is one
sample of many; on the trial place the unconstrained fit lies within 3 cm
of the survey at 99.9 % of its points and within 16.4 cm at all, and no
spot comes from a spike. No median along the travel lines is used: no
case has shown it is needed.

### What following the survey gives up

A wall, a kerb, a pile or a parked car the survey has inside a road's
mapped width is now part of the road's ground, and the surface follows it
as far as the limits let it. Where that would break the cross-fall or the
change of grade, the least move that meets them applies and is reported as
a spot, like any other. A 3 m wall standing 0.3 m inside a 7 m road's left
edge (so that the left edge's travel line reads the wall's top) draws each
cross-section as the least squares of its five travel lines' ground under
the cross-fall: the left edge 1.4 m below the wall's top and every line
raised towards it, each step across 0.7 m (the cross-fall, 0.4, less its
margin, over a quarter of the width); the road never goes below its own
ground nor above the wall, and nothing is dug beyond that (tested against
an exact enumeration of the cross-section's least squares). A kerb lying
on a road's mapped edge is read by the edge's travel line and followed.

Nothing beyond the mapped width is read: a wall or a kerb beside a road
moves nothing (tested). Where a road is mapped wider than it is, so that a
wall or a kerb falls inside its width, a place can correct the mapped
width (the way's `width` tag in the place's OSM data), or leave the road's
class out of the place's existing setting `graded_road_classes`
(docs/PLACE.md), which keeps every road of that class on its survey: there
is no setting for one way alone. A person judges each spot.

## The check

`measureRibbon(mesh, limits, { noiseM })` (way-check.mjs) reads the drawn
result alone (`fit.mesh()`). What it measures is defined once, in
way-lines.mjs, for the fit and the check alike; the check measures it on
the drawn triangles with its own arithmetic (where each travel line
crosses a triangle's edge, and the heights there from that triangle's
corners).

| Measure | Definition | Limit |
|---|---|---|
| `grade_change_along` | along each travel line, the change of grade over every chord from the least chord to the base length | `grade_change` (0.1 by default) over `grade_change_least_m` (0.5 m) to `grade_change_base_m` (4 m) |
| `crossfall` | the tilt across each straight piece of a cross-section | `crossfall` (0.4) |
| `overlap` | two ways' triangles covering the same ground at heights more than twice the survey's noise apart | none allowed |

It also reports, never failing on it, each travel line's largest step over
a chord shorter than the least (`steps`, The measure's floor).

**Travel lines.** A travel line is a path a wheel takes: through every
station of a run at one offset across it, the centre, halfway to each
edge and both edges, from the run's start to its end, by arc length round
its corners. Where the run runs onto a host (a junction, a crossing, a
way ending on another's centre line) the line goes on over the host's
drawn triangles; past either end it goes on at the grade of its end step
(between its last two stations: not of its end piece, which a triangle's
edge may cut a hair long, and whose rounding would then be drawn out). Its
profile is the height of the drawn triangles under it: the run's own,
drawn for the cells the line crosses there (where a ribbon crosses itself,
as a parking aisle ending on its own middle does, each pass reads its own
surface), and its hosts' elsewhere. On the run's own triangles it runs
along their edges.

**Change of grade.** At a place s along a travel line, over a chord b,
the change of grade is the grade of the chord from s to s + b less the
grade of the chord from s − b to s:

    c(s, b) = (h(s + b) − 2 h(s) + h(s − b)) / b.

It is the break-over a vehicle with axles 2b apart feels with its middle
at s: the angle between the line from its rear wheel to its middle and
the line from its middle to its front wheel. The measure is the largest
|c| over every chord b from the least chord b_min to the base length B
and every s on the way's own drawn triangles (a place on a host is the
host's): break-over for every wheelbase from 2 b_min to 2 B. Both are
place settings. B, `grade_change_base_m`, is by default the 4 m span the
limit has always been read over (a wheelbase of 8 m, a long vehicle's), so
a limit means what it did: a kink of Δ reads Δ, over every chord; a steady
vertical curve of radius R reads B / R. b_min, `grade_change_least_m`, is
by default 0.5 m. A step of height H reads H / b_min.

**The measure's floor.** b_min is chosen to exceed what the format's 1 mm
rounding can make of a reading (a millimetre between two breakpoints a
millimetre apart reads 1); anything between about 0.25 m and 1.2 m would
serve, and 0.5 m (half a bicycle's wheelbase) is one of them, not a
derived value. What it hides: a step shorter than b_min reads at most
λ b_min over it, so steps under about λ b_min = 5 cm (4.8 cm with the
margin) pass. They are not hidden from the report: the check lists, for
each travel line, its largest |h(s + b) − 2 h(s) + h(s − b)| over every
chord 0 < b ≤ b_min (`steps`: a step of height H reads H), read at the
same corners as the measure. On the trial place the largest is 4.8 cm, on
five lines.

Every chord from b_min, not B alone: over the one chord B a step of height
H reads H / B, so a staircase of steps of up to λ B (0.4 m at the
defaults) each would pass. The fit, which goes as near the ground as the
limits let it, finds such staircases: with the chord B alone, a 25 %
street meeting a level one was drawn as a saw of 1.3 m rises per metre
(130 %), each tooth reading under the limit over 4 m. Not below b_min:
with every chord down to the drawing's breakpoints, a millimetre between
two breakpoints a millimetre apart read 1 (the fifth review found heights
rounded to 1 mm reading up to 103 on the trial place).

**Read exactly.** The profile is a polyline in (s, h); c(s, b) · b is then
piecewise linear in (s, b), each breakpoint k adding Δ_k (b − |s − s_k|)₊
(Δ_k the change of grade there), and the limit λ b and its margin (The
fit) are linear in b. So |c| ≤ λ holds over the whole region b_min ≤ b ≤
B if it holds at the corners where the pieces meet: s halfway between two
breakpoints and b half their distance; s a breakpoint and b its distance
from another, b_min or B; s a breakpoint ± b_min and b = b_min, ± B and
b = B; s an end of the way's own stretch and b its distance from a
breakpoint, b_min or B. The check reads exactly those (`forEachRow`), not
samples; so does the fit. c is a ratio of functions linear on each piece,
so its largest size, too, is at a corner.

**No rounding.** A reading fails where it is over its limit by more than
`TOLERANCE` (1e-9), the arithmetic's rounding: heights of a thousand
metres carry 1e-13 m of rounding, a reading over the least chord 1e-12.
Nothing is rounded to hundredths. The fit holds every limit to within the
same tolerance, less a margin for the shipped heights (The fit), so the
check passes the fitted heights and the heights the place ships alike.
A travel line's piece lying within √2 q of a drawn triangle and on none
(an outline snapped, or the whole mesh rounded to millimetres) is read on
the triangle it lies least outside of (Thin triangles).

**What it reads** (tests/way-check.test.mjs, against independent readings
every 2 cm along the drawn triangles and along the true ground, every
chord from b_min to B; with the place's real settings: the default limits
and a survey noise of 2 cm):

- A ruled twisted surface (cross-fall changing along) reads the same as
  the drawn triangles at grids of 0.5, 1 and 2 m, and passes unmoved: every
  travel line on it is straight and runs along triangles' edges.
- A kink of grade Δ under the limit along every travel line, at 0–75°
  across the road: the check reads what independent readings of the drawn
  travel lines read (to the 2 cm readings' reach, 0.005), Δ to within
  Δ Δs / 2B (Δs the station interval, at most 1 m) at every heading, grid
  and place among the stations; the limits move nothing and nothing is
  reported. On the true ground every line reads Δ.
- Ground folded at 15–75° across a road, its change of grade along every
  travel line 0.08: every point of the strip comes back on its ground
  within 0.08 Δs / 8 + 0.1 mm (widths 3–8 m, grids 0.5–2 m), the limits move
  nothing, nothing is reported, and it passes. The fold itself, running
  obliquely between two travel lines, is drawn by the triangles there as a
  crease (Between the travel lines).
- A staircase whose steps each read under the limit over B fails; the fit
  grades it through.
- A spiral ramp round a curve reads nothing (within the 2 cm readings'
  reach of the exact corners, 0.005); a kink along a curve reads at least
  what true arcs at the travel lines' offsets read.
- A T junction warped as built passes where the ground's travel lines do.
- A lip shorter than b_min is reported in `steps` as what independent
  readings of the drawn line read, at least its height.
- Past a line's end, heights rounded half a millimetre apart at the last
  step of every line still pass where the limit binds there.

Every failure names the way and the place of its largest change of grade.

## Spans and joints

A long run is not fitted in one piece. It is cut near the lines of a 256 m
grid (way-spans.mjs), and each piece is fitted apart, so a change at one
end of a long road does not reach its other end.

At each cut lies a **joint** (here a strip of road, not the node between
two ways of a run), about 12 m of the road. It is fitted first,
together with 40 m of the same road on either side; that context is read
and thrown away, and only the joint is kept. The **spans** between the
joints are then fitted onto them as a side street is onto its main road:
their edges share the joint's points, and a travel line running over the
seam is checked across it, so grade and change of grade hold there as
anywhere else.

Where a run is cut depends on its own line near the cut and on the roads it
gives way to there, never on a road it hosts: a side street added to it
moves no cut. A section is named by where it starts on the map, and what it
lists is measured from there, so an edit further back along the road does
not show in it. Each piece (a **section**) is fitted from its own drawing, the survey under it,
and the fitted ground of its hosts near it (way-fit.mjs, `inputsOf` lists
all it reads). The same inputs give the same bits, so a section solved by
another build is reused. What the whole costs in heights, and what it
guarantees, is in [PARALLEL_TERRAIN.md](PARALLEL_TERRAIN.md).

## The fit

Run by run in the one order. The unknowns are the heights of the run's
own drawn points: every station's five points outside its hosts (every
other point a fixed blend of them and of the hosts' heights). The
triangles between them are the fitted surface, the drawn surface and what
the check reads: one surface.

    minimise   Σ data   weight · (surface(datum) − ground(datum))²
    subject to |c(s, b)| ≤ λ − margin(s, b)  for every travel line's corner,
               |tilt across| ≤ c_x − q (1 + √2 c_x) / w   for every cross-section piece

**The data.** In a cell, the survey's heights along its travel lines (The
ground the fit sees), each on a triangle's edge between two stations'
points of its line; so each travel line is fitted to the ground under it,
which is what the check reads. In a region (near a host), each triangle's
samples over its area. Fitting the cells' triangles over their area
instead does not work: a fold running obliquely between two travel lines
cannot be drawn by them, and the least squares then moves the travel
lines' points off their ground to spread the error over the area, by up
to 0.2 m on a 75° fold across an 8 m road, which the check reads as
changes of grade of up to 2.9 where the ground's own are 0.08.

**The margin.** The place ships heights in whole millimetres
(`QUANTUM_M`, q = 1 mm, docs/CHUNK_FORMAT.md): each within q / 2 of
the fitted one. A reading is a weighted sum of breakpoint heights, so on
the shipped heights it lies within q / 2 times the sizes of its weights of
the fitted reading (`targetAt`). Where s ± b lie on the line that is 2q / b
(`gradeTarget`: 0.096 over b_min at the defaults, 0.0995 over B); past an
end, where a height is the end step drawn out, more (the trial place read
0.10003 on heights rounded to millimetres at a line's end while the margin
was 2q / b there). A tilt is a difference of heights over the
section's width, and the plan positions ship in millimetres too: its ends
each within q / 2 on each axis, so the width as shipped up to √2 q shorter.
A tilt d / w reads at most (d + q) / (w − √2 q) as shipped, the limit
where d / w = c_x − q (1 + √2 c_x) / w (`tiltTarget`; with the heights'
q / w alone a section of a service road in a trial place read 0.40006
as shipped, 2026-11-13, and its stretch was left on the survey above a
cliff). The fit holds each change of grade to λ less its margin
and each tilt to its target (or 0 where that is negative, a piece under
about 3 mm), to within `TOLERANCE`; the check then passes the heights as
shipped. The margin is linear in b on each piece, so the corners where the
change of grade is read (The check) are the corners where it is held.

**Only the limits that bind.** First the unconstrained least squares, by
one sparse Cholesky factorisation: where it meets every limit, it is the
result, unchanged. Otherwise, along each travel line, the worst broken
corner, and every broken corner more than two base lengths from one
already taken (once the limits conflict, every broken corner), and every
broken tilt join the limits, and the least squares under them is solved
again, until nothing is broken. Each round adds a limit and there are
finitely many, so the rounds end; a result under some of the limits that
meets all of them is the result under all of them. No list of every
corner is kept: each round reads them on the current heights.

**The solve** (limited-least-squares.mjs, `LeastSquares`) is the dual
active-set method of Goldfarb and Idnani (Math. Programming 27, 1983):
from the unconstrained minimiser, each violated limit (the most violated
first) is made active by a step that keeps every active limit held and
every multiplier at least zero, dropping a limit whose multiplier reaches
zero on the way. The data's matrix P is factored once; the active limits'
matrix G_A P⁻¹ G_Aᵀ is kept as its dense Cholesky factor, a row appended
or one taken out (with a rank-one update of the rows below) at each
change. A limit whose normal has lost to cancellation (below √ε) all its
part outside the active limits' span is dependent on them; where it is
violated and no active multiplier can give way, the limits cannot all be
met.

**Termination.** Each full step raises the objective, at most as many
partial steps (drops) as there are active limits come between two full
steps, and no active set repeats: the method ends in finitely many steps
(Goldfarb and Idnani, theorem 3), with the exact minimiser to the
arithmetic's rounding, or the finding that the limits cannot all be met.
Against random small programmes enumerated exhaustively (every active
set; 3–5 unknowns, conditioning 1–1e9, dependent and repeated limits) it
meets every limit to 1e-9 and is no more than 1e-9 above the least
(tests/limited-least-squares.test.mjs).

**Where the limits cannot all be met** (a road held between two hosts
whose heights leave it no room), the least total slack Σ e over the
limits imposed, |c| ≤ target + e, is found by a linear programme with the
cross-fall held (its tilts are met by the run's own points wherever
they can be, so the slack goes along the road, where it is read): long-
step path following from a feasible start (Wright, Primal-Dual
Interior-Point Methods, 1997, ch. 5, algorithm LPF), every iterate in the
wide neighbourhood s_i z_i ≥ γ μ (γ = 1e-3), every step the Newton step
towards σ μ (σ in [0.01, 0.5], Mehrotra's choice) taken as far as it stays
there, halving from the longest that keeps s and z positive. Wright's
lemma 5.10 bounds that step below by ᾱ = 2^{3/2} (σ / m) γ (1 − γ) / (1 +
γ) (m the rows), so μ falls by at least the factor 1 − ᾱ (1 − σ_max) / 4
every step (each step at least ᾱ / 2, and μ held to fall by at least half
what exact arithmetic gives): the number of steps to the gap is known
before the first. A step shorter than ᾱ / 2 (the arithmetic has failed
the theory), or a solve that has not reached its gap within that bound,
never stops the build: the path following ends there and returns its last
iterate, which is feasible (every limit met with its own slack, the hard
ones without, as every iterate is), with its duality gap, the most its
total slack lies above the least. Every conflict of that run carries the
gap as `short_of_least` (tested with a gap the arithmetic cannot reach;
the slacks are numbered in one pass and the start's scale is a running
maximum, so a programme of 60,000 limits starts without overflowing the
stack, which `Math.max` over a spread of every row did past about
125,000). The start is the least squares
under half each tilt's limit (where even the tilts cannot all be met, a
part of a cross-section held between two hosts, every limit takes slack).
Each limit is then raised by its excess at the programme's point and by
the tolerance, and the least squares solved under the raised limits;
where the arithmetic cannot find that (a held piece's limits nearly
dependent, their multipliers up to 1e11), the programme's own point,
which meets them all, is drawn. The road of the sixth review, 4 m wide,
held between two level roads 4.5 m apart rising 2.35–2.5 m, took 1.5–2.3
million interior-point steps and ended unconverged; it now resolves in
0.4–0.6 s (the three roads; the programme takes 28–70 steps over up to
1,200 limits) as a reported conflict (tested).

**Determinism.** Ways are sorted by key before anything is built; every
loop, sum and ordering (minimum degree among equals: the one queued last)
runs in a fixed order; nothing is parallel or random. Each run is solved
from its own data and its hosts' fitted heights only. The result is the
same bit for bit whatever order the ways come in (tested).

**The invariants.** Each part of a run is checked as it is drawn
(way-clip.mjs, drawPart): no triangle of its own, or of a host it split,
as thin as √2 q (Thin triangles); no step of its lines under its floor
(Spacing); no crack against its own ground or a host (the tests' reading,
below, from the edges of its regions' outline and its hosts' pieces next
to them, to the same reach, `CRACK_M`); every corner of its ground its
own point or on a host's edge; every point its fit decides a corner of
one of its triangles; and neither end station left out for lying within
Δ / 2 of where its centre line meets a host's edge (the ground between
that end and the edge would be left undrawn). A step is measured between
the points as drawn: a line's point on a host's edge where it is drawn,
at the corner it snapped to, not where the line met the edge (up to
63299d9 a Y at 86°/103°, widths 3.5/13/8.5 m, grid 0.5, measured a lane's
last step 0.55 m and drew 0.089 m, under its 0.125 m floor). A part that fails is taken
back (its points, triangles and lines, and every split of a host's
triangle undone).

The run is then fitted (way-solve.mjs), which finds three more faults of
the ground as drawn: a point the fit decides with no survey read under any
of its triangles (a corner drawn beyond the mapped width, as at a joint of
a 12 m and a 3.5 m way at 9.23°, where nothing is read); a point the
survey read does not determine (the data's matrix not positive
definite); a travel line further than √2 q from anything drawn (Thin
triangles). Each refuses the cells of its part with that point or line:
the whole run is taken back, the same way (marks nest: the run's, then
each part's), and drawn again with that stretch refused too. Each round
refuses at least one more stretch of finitely many, so the rounds end.

**The check as the net.** The run, once fitted, is read by the check
(way-check.mjs, measureRibbon) on everything its drawing changed, both
as fitted and with every plan position and height rounded to the
millimetre, as the place ships them (way-fit.mjs, readRun). What it
changed is found from what it did, not predicted from which runs it is
related to: the triangles created or changed since its mark, each one
the run drew and each one of an earlier piece split since (by the run
directly, or through the split's cascade into any run sharing the split
edge; Surface.changedSince, from the split journal). The rule: every
travel line, of any run (the run's own included), is read over each
segment that passes within the reading's reach (READ_M, and the
millimetre rounding either way) of one of those triangles, and over the
segments within the base length B (4 m) either side along the line; its
profile is drawn over the segments within B of those (and the one after
each, where a segment's profile ends), from every triangle within reach
of them; and nothing else (changedStretches; a line flagged so is read
only with the middle of a chord on those segments: way-check.mjs,
profileOf). The run's own cross-sections are read whole.

Why this is complete: a reading of the change of grade at (s, b) is a
blend of the profile's heights at s and s ± b, b ≤ B, and each height is
read on the triangle the line lies on there, between the cuts the
triangles near that segment make. A reading none of whose three places
lies on a segment near a changed triangle is made of the same cuts,
triangles and heights as before, and reads as before; one that has
such a place has its middle within B of it, on a segment read. Past an
open line's end the line goes on at its end step's grade, and that step
lies within B too. The windowed reading visits a subset of the corners
the whole line's reading visits (each segment end is a breakpoint of
both), with the same values. A run that is taken back restores every
triangle, point and line to its mark (Surface.rollback), all read
before. What remains assumed: heights, once a run is kept, never change
(a later run sets only its own unknowns; a point on a host's edge takes
the host's heights); the conflicts a failure may be excused by only
grow; and a reading on its heights alone rounded (plan as fitted), which
the tests also judge, fails nowhere both readings pass (not read by the
net; no case of this round's sweep of 4,025 failed there alone). Up to 831c0e0 the reading was widened run by run by predicting
which runs a run can affect (itself, its hosts, runs sharing a host),
and an independent check found a path outside it each time: a lower way
ending on its host by the host's mouth on a third way splits the host's
triangles, the cascade cuts the third's along their shared edge, and the
third, neither host nor sharing one, was never read (adversarial chains
on steep wavy ground: 0.10003–0.110 against 0.1 in the place as shipped,
which stopped the build; tested). Splitting a triangle adds a point
whose height, rounded to the millimetre, is not quite on its plane; and
on a host whose own ribbon folds over itself (the inside of a sharp
turn at a joint), a split changes which layer a line is read on there,
on the fitted heights alone (star seed 8 #13: the host's line read 1.21
as fitted, clean as shipped, while the fit named only the lower way's
conflict; the lower way's stretch is now taken back; tested in the
sweep).

A line it cannot read (`unread`), a limit it fails on a way the fit
reports no conflict for, or a stretch of one of the run's centre lines
neither drawn nor listed (read on the triangles as drawn near those
lines: the coverage invariant, which would otherwise stop the build) is
a fault of the ground as drawn: the run is taken back and drawn again
without the stretch of the run's own piece under (or nearest) the
failure's place, listed ("a line of its ground as shipped lies on
nothing drawn", "its ground as shipped fails the … limit unreported",
"a stretch of its centre line is left neither drawn nor listed").
Whatever the drawing and the fit miss, the check catches before
anything ships, by the same run-level rollback; the way left out is the
run being drawn, never a host or a way fitted before it. Once the whole
place is drawn, it is read once more as it ships; by the argument above
it fails nothing unreported, and a failure there is a fault of this
code and stops the build (The invariants). A reading that falls on a
stretch the window left out is a fault of the window and throws, never
a pass. The last reading did fire in this round's sweep, once: the
run's own cross-sections whose points lay on none of the triangles read
were read as nothing (seed 5 #19, fixed and tested).

**What is left out.** A stretch refused is the cells at fault, from the
station before them to the station after: each of the two not at a
vertex is made a vertex of the run's line, and only the stretch between
is left out and listed with the reason; the run goes on either side as
pieces of their own (runPieces, without). A stretch that would end in a
corner's fan takes the whole fan and Δ / 2 beyond its reach: a piece
ending inside the fan could not turn the corner within its width, or its
end would reach across the other piece's ground, and two pieces ending
where the reach does would meet at the fan's point (at a 20° hairpin of
widths 10/6 m the fan, and so the stretch, is 40 m). The new ends are drawn as any end, and may be refused in turn (a
step under the floor where the new end meets the host), so a fault in
one cell typically leaves out 0.5–3 m. Ways drawn later are drawn against
what is there, so nothing is left clipped against ground that was taken
back.

The way left out is always the one being drawn, the lower: its hosts were
fitted before it and stay whole. Where a lower way ends on its host, so
it is its end stretch that goes. Where a way of a higher class ends on a
lower one that runs on through its end, the higher is the host and the
stretch left out is the lower's, across its whole width at the mouth (an
8 m tertiary ending at 89.92–89.96° on an 8 m service road, grid 0.5:
2.5–4 m of the service road; Known limits).

Where a point of a lower way lies inside an edge its host shares with a
way that is no host of the lower one, both triangles on that edge are
split at it (Surface.split), so the mesh conforms there too (up to this
round a seeded random Y left a T-junction there).

Three checks stop the build, faults of this code, never of the place: no
drawn triangle anywhere as thin as √2 q (checkThin), which the checks as
drawn already guarantee; every point of every graded way's centre
line drawn or listed in `unbuilt` (way-check.mjs, uncovered, on
way-geometry's partsIn; the tests keep their own copy), since each part
lists every stretch it leaves undrawn; and the whole place, read by the
check as it ships, failing nothing unreported (a plain Error listing
each failure's way, measure, value and place), since each run's reading
covers every line its drawing changes (The check as the net). The drawing's other properties
hold by construction and are measured, not re-checked at every build, by
the tests on every junction fixture, on a seeded sweep of random
junctions and on the trial place, each with the tests' own geometry: no
step of a drawn line under its floor (Spacing); the triangles of each run
and its hosts conform (no T-junction, no two points at one plan point);
no crack between a host and a lower way (just outside every boundary edge
of the drawn mesh, no uncovered ground inside a way's mapped strip with
drawn ground again within `CRACK_M`, 5 mm: way-helpers, cracks; the
narrow ground between two ways' edges where they meet at a point is no
way's, and no crack); every travel line lies on the drawn triangles of
its run or its hosts.

**Plain errors left.** Besides those three checks, a build stops only on
these, each unreachable from input: a polygon more than 131 km from its
frame (booleans.mjs; a way's strip and its hosts span metres);
Clipper's result holding a hole that crosses an outer ring (booleans.mjs;
Clipper's output rings do not cross). The check throws only on a
reading its caller's window left out (a profile height or a
cross-section's point it was not given: a fault of the window, never of
the place); a line it cannot read is a failure of its way, `unread`, at
its place. It did
fire, on the mesh rounded to millimetres, where the build did not read it
(the three-street cycle above); the build now reads every run with it as
it ships (The check as the net).

## Conflicts

A travel line whose worst corner the check will fail (its change of grade
over the limit by more than the tolerance) is reported once: `{
source_key, measure: "grade_change", value, limit, slack, at, hosts }`
(`slack` the amount over the limit, `hosts` the ways whose triangles the
line runs over; `short_of_least` where the least-slack programme stopped
short, The fit); a cross-section piece over the cross-fall likewise, with
`measure: "crossfall"`. The fit and the check agree: the ways the fit
reports are the ways the check fails, on the fitted heights and on the
heights rounded to millimetres (tested on every junction fixture and on
the trial place). For a road held between two level roads 4.5–12 m apart
with 0.3–3 m between their heights (including the 9 m and 1.45 m that
stopped the build in an earlier round), the fit reports no conflict where
an independent linear programme on the drawn centre line's points, its
limits less the fit's margin, says the road can gain that height, and
reports one, with its slack and both hosts, where the same programme
under the check's limits says it cannot (tests/way-junctions.test.mjs).

## What a steep city should expect

A change of grade Δg where a street meets an intersection held level as
fitted first must be taken in steps of at most λ' a chord B apart (λ' =
λ − 2q / B, the limit less its margin over B, 0.0995 at λ = 0.1): no two
changes of the same sign closer than B fit under the limit together. The
street can climb no faster than grades λ', 2λ', 3λ' … over successive
lengths B from the intersection's edge, so at the place where it first
reaches the street's grade it lies below its ground by at least

    held minimum = B · Σ_{k ≥ 1} max(0, Δg − k λ'),

and that is the least it can move anywhere. That is what the fit draws:
facets B long, each exactly λ' steeper than the last (every kink a
change of grade of exactly the limit less its margin, the corners B
apart), until the street has caught its grade. Where the street rises
from the intersection it is lowered (a sag is filled up to the curve, the
ground left above it); where it falls away from it, it is raised (a crest
is lowered into, the ground cut). The street then steepens past its grade
to catch up with its ground, so the regrade runs on beyond the held
minimum's place. With B = 4 m (measured: a 6 m street rising from the
edge of a level 8 m one, grid 1 m, survey noise 1 cm; the length is where
the street leaves its ground by more than 5 cm; the grade of each metre
of the centre line from the edge 0.096–0.102, then 0.19–0.20, 0.29–0.30,
0.39–0.41 at λ = 0.1):

| Δg | λ | held minimum | measured: move, length regraded |
|---|---|---|---|
| 0.25 | 0.10 | 0.81 m | 0.81 m over 16 m |
| 0.31 | 0.10 | 1.33 m | 1.34 m over 26 m |
| 0.25 | 0.20 | 0.20 m | 0.20 m over 4 m |
| 0.31 | 0.25 | 0.24 m | 0.25 m over 4 m |

The fitted move is the held minimum to within λ times a station interval
(1 m), at every place of the intersection's edge among the stations, for
grades of 10–31 % and limits of 0.05–0.25 (tests/way-grading.test.mjs):
least squares may keep one grade a limit less over one interval more.
**A steep city should set `grade_change` to 0.2–0.25**: at 0.1 a 25 %
street is lowered by 0.8 m where it meets a level crossing street and a
31 % one by 1.3 m; at 0.2–0.25 by 0.2 m or less. Where the survey shows the
real street graded that way, nothing moves.

Each such regrade is reported as a spot (`limit: "grade_change"`) on the
steep street; the level street does not move.

## Constants

Each is a definition, a setting of the place, or derived; none is tuned to
make a test pass.

| Constant | Value | What it is |
|---|---|---|
| `grade_change_base_m` | setting, 4 m by default (`SPAN_M`) | The longest chord the change of grade is read over: break-over for wheelbases up to 8 m (The check). |
| `grade_change_least_m` | setting, 0.5 m by default | The shortest chord: chosen to exceed what the format's 1 mm rounding makes of a reading; between about 0.25 and 1.2 m would serve. It lets steps under about 5 cm pass, which `steps` reports (The measure's floor). |
| `QUANTUM_M`, q | 1 mm | The shipped heights' and plan positions' step (docs/CHUNK_FORMAT.md): each within q / 2 of the fitted one. |
| Margin | q / 2 times a reading's weights' sizes: 2q / b over a chord b on the line, more past an end; q (1 + √2 c_x) / w across a piece w | The most the shipped heights' rounding adds to a reading; the fit holds each limit less it (`targetAt`): 0.004 over b_min, 0.0005 over B. |
| `THINNEST_M` | √2 q | The most rounding to q moves a triangle's corner towards its opposite edge's line: no drawn triangle is that thin (Thin triangles); a snap moves an outline no further across a line. |
| `TOLERANCE` | 1e-9 | A reading over its limit by no more than this is the arithmetic's rounding: the check passes it, the fit holds limits to it. |
| Station spacing Δ | min(grid, SPAN / 4) | No finer than the terrain grid. A steady vertical curve of radius R drawn with stations Δ apart reads within Δ² / (4 SPAN R) of SPAN / R (a sixty-fourth of it); a kink drawn over one interval reads at least Δ (1 − Δ / 2 SPAN). |
| Minimum step | Δ / 2 (`minimumSpacing`) | No step the fit decides is shorter (Spacing). |
| `surveyM` | setting: the survey's step (0.25 m for the fine lidar) | Samples no further apart than the survey resolves. |
| `noiseM` | setting: how far survey heights may lie from the true surface | The survey's noise. |
| Report threshold | 2 × `noiseM` | A move by the limits larger than this is a spot; two ribbons further apart than this overlap. Two surveys of one surface within ±n differ by up to 2n. |
| γ, σ | 1e-3, within [0.01, 0.5] | The least-slack programme's neighbourhood and centring; any values in their ranges keep the step bound (Wright, lemma 5.10), which is derived from them. |
| `ROUNDING` | √ε | A curvature, pivot or coefficient below √ε of what formed it has lost at least half its digits to cancellation: it is rounding. |
| `ON_EDGE_M` | 1e-6 m | Two places closer than this are one (a point on a host's edge, a corner of a region); ground narrower than this is rounding. |
| `MERGE_M` | 1e-6 m | Two breakpoints of a travel line's profile closer than this are one (the same rounding). |
| Rounding fraction | 1e-9 of an interval | A segment a whole number of spacings long takes that many intervals. |
| `SNAP_FRACTION` | 50 | Of a station's point and a host's point closer than the minimum step over it, the host's goes (Thin triangles). |
| `INDEX_M`, `CELL_M` | 8 m | Plan cells for finding pieces and triangles near a point; speed only. |

## Requirements

Each is a test, on synthetic ground with exact elevation functions,
measured independently of the model's unknowns: on the fitted surface
(`fit.heightAt`, `fit.surfaceAt`, `fit.mesh()`) or by the check on the
drawn result. Every junction fixture also holds the junction checks:
every point of every centre line drawn or listed, the fit and the check
agree, the check fails nothing the fit does not report, on the fitted
heights, on them rounded to millimetres, and on the whole mesh rounded to
millimetres (plan positions, travel lines and heights: nothing thrown, no
triangle flattened or flipped); no triangle as thin as √2 q, with no
exception; no step under its floor (Δ / 2, a lane's Δ / 4); the mesh
conforms (no T-junction, no two points at one plan point, read with the
test's own geometry); and no crack (no ground inside a way's mapped strip
left uncovered just outside an edge of the drawn mesh with drawn ground
again within 5 mm). `npm test` runs a few cases of each sweep's one
list; `npm run sweep` all of them, the gate before merging.

| Requirement | Bound |
|---|---|
| Ground that passes (undulations, crests and sags, a kink below the limit, a 25 % grade) comes back as it is, at limits 0.05–0.2, angles 5°–80° | k Δ² / 8 + 0.1 mm |
| Ground over the limit (kinks of 8–40 %, crests and sags of 20–50 m, undulations) moves by the least amount: the centre profile matches an independent least-squares solver (ADMM) under the change of grade, less the fit's margin, read at every centre and chord from b_min a whole number of half station intervals, its squares no more above the solver's than heights 1e-5 m from them allow, and the measured change of grade passes | 1 mm + 0.1 % of the move |
| A steep street of 20–30 % meeting a level one: the level street as without it (its points bit for bit, its surface to 1e-9 m where its triangles are split at the steep one's edge), the steep one passes, regraded over more than (⌈Δg / λ⌉ − 1) spans' worth of changes and reported as a spot | bit for bit |
| A steep street of 10–31 % meeting a level one held as fitted, limits 0.05–0.25, the level street's edge at three places among the stations: the move is the held minimum B Σ_k max(0, Δg − k λ') | − 1 mm, + λ · 1 m |
| A 3 m wall 0.3 m inside a 7 m road's width (its left edge's travel line on the wall): each cross-section is the least squares of its travel lines' ground under the cross-fall less its margin (an exact enumeration), never below the road's own ground nor above the wall, the largest move reported as a `crossfall` spot | 1 mm |
| A wall (3 m) or a kerb (15 cm) a centimetre beyond either edge, a wall past the end, banks beyond the edges and the end: nothing moves, nothing is reported | 1 mm |
| A crowned road, 2 % each way from its centre, 6–12 m wide: back as it is, nothing reported | 0.1 mm |
| Survey noise of 5–40 mm along a plane: the centre profile is the noisy ground's own least squares (an independent solver's; measured within 0.043 × the noise, a survey smoothed over 1.2 m reads 0.36 × or more), the strip within 1.05 × the noise of the plane, nothing reported | 0.1 × noise; 1.05 × noise |
| A way shorter than the minimum step is listed in `unbuilt`, never a crashed build | — |
| A sidewalk, a crossing, a cycleway and a pedestrian way beside a road: none is graded or drawn, and no height beyond the road's mapped width is read | — |
| A road leaving another at 3–10° (residential, tertiary and service; 40–100 m; two frames; grids 0.5–2 m) | junction checks |
| Roundabouts: arms on a ring of 24 or 48 segments, the ring one way or four, of a higher class or the same, an arm ending short of it | junction checks |
| Same-class nodes of three, four and five ways, even and skewed; a dual carriageway joining one road at each end, with a road across it | junction checks; walking across each node, no step or gap |
| A turning loop tighter than its width (the trial place's) | junction checks; the cut corners listed |
| A road held between two level roads 4.5–12 m apart, 0.3–3 m between them (with 9 m and 1.45 m): no conflict where an independent linear programme with the fit's limits says the road can gain that height, a conflict with slack above zero and both hosts where one with the check's says it cannot; the hosts as without it | 1 mm on each threshold |
| A 4 m service road held between two level roads 4.5 m apart rising 2.35–2.5 m: resolved as a reported conflict | under 1 s |
| A service road joining a street at 30–90°: the street bit for bit as without it, no seam, nothing drawn twice | 1 mm |
| A residential street hooking into a tertiary at 5–30°: clipped along the whole wedge, no seam, no gap | 1 mm |
| A parking aisle curling inside its host, as a hook and as a loop: the part outside built; the turn left out listed whole | — |
| Two streets of one class crossing, either key first: drawn once, no seam | 1 mm |
| A way meeting its host at 10–80° on ground that passes: the host bit for bit as without it, the way on its ground, the fit and the check agree | 1 mm |
| Ground that cannot be drawn: a corner of widths 10/6 at 126.87–126.91°, 143.14° and 161.08° (a triangle too thin); a corner of 20° with widths 10/6 or 8/6 and a 10 m way ending on a 6 m host at 50° (a step under the floor); a cut joint of widths 6/10 at 126.89–161.08° and a 10 m way ending on a 6 m host at 40° (a crack): each builds, the way at fault listed with the reason, the hosts drawn and not listed | junction checks on what is drawn |
| Ground the fit cannot fit: a 3.5 m way cut from a 12 m one at 9.23° (a point where no survey is read; grids 0.5–2 m); a secondary 8 m wide ending at 29.05° on a 3.5 m residential (a line on nothing drawn): each builds (up to 529ab57 each stopped the build), the way at fault listed with the reason | junction checks on what is drawn |
| A fault in one cell leaves out a few cells: a 10 m way ending on a 6 m host at 40° and 50°, a cut joint at 40° | at most 2 m; up to 529ab57 the whole way, 20.6–61.8 m |
| A 4 m tertiary ending on an 11 m service road at 89.93–90.07°: drawn whole, nothing listed | nothing listed; up to 63299d9 2–5 m of the service road (100.6 m up to 529ab57) |
| A Y at 86°/103°, widths 3.5/13/8.5 m, grid 0.5: no drawn step under its floor | none; up to 63299d9 a lane's step of 0.089 m, unseen |
| A three-street cycle at 55–65°, 12.5 m, grid 0.5: every line of the mesh as shipped read | none unread; up to 63299d9 the check threw on the rounded mesh |
| An 8 m tertiary ending on an 8 m service road at 89.92–89.96° and 90.04–90.08°, grid 0.5: the build goes on, the service road's stretch at the mouth listed | at most 5 m |
| A travel line run off its triangles: read on the nearest within `READ_M`, beyond it a failure (`unread`), never a throw | — |
| A 13.5 m way leaving an 11 m one at 7.94°, its end within Δ / 2 of the host's edge | the end listed with that reason, not found uncovered |
| Random junctions (T, ending on a centre line, corner, crossing, Y, three-street cycle, street B cut or joined; angles 5–175°, widths 3–14 m, five classes, grids 0.5–2 m; seeded): 300 in the sweep | none stops the build; junction checks on what is drawn |
| A point added on a host's edge and taken back is forgotten (a later point given its id is not taken for it) | — |
| A cut joint of widths 6/14 at 120° and 130° | drawn whole, nothing listed; junction checks |
| Ownership cycles: three streets 6, 8 or 10 m wide each ending on the next, drawn whole with nothing listed (up to 529ab57 one street's ground cracked 0.2–1.0 mm by a node, where another's end corner lies within √2 q of its middle line, and its first segment was listed); two streets of two ways each ending on the other's middle; the same cut at a joint 0.005° to 1° off straight, and at 80–95° with widths 10/6, 8/6 and 6/10 | no seam; junction checks (no crack) |
| No step of a line under its floor where a way meets another at 8–90° | Δ / 2; a lane's Δ / 4 |
| A ruled twisted surface reads the same at grids 0.5, 1 and 2 m (at most k · width / 2), what the drawn triangles hold, passes and is not moved | 1 mm; 2 mm |
| A kink of Δ under the limit along every travel line, 0–75° across the road, real settings: reads what independent readings of the drawn travel lines read, and Δ at every heading, grid and place among the stations; nothing moved or reported | 0.005; Δ Δs / 2B |
| Ground folded at 15–75° across a 3–8 m road, its change of grade 0.08 along every travel line, grids 0.5–2 m, real settings: back on its ground, the limits moving nothing, nothing reported, passing | 0.08 Δs / 8 + 0.1 mm |
| A lip shorter than b_min: reported in `steps` as independent readings of the drawn line read, at least its height | 1 mm |
| Past a line's end where the limit binds, its last step rounded half a millimetre apart: passes | the tolerance |
| The least-slack programme stopped short of its gap: its last point, the hard limits met, its total slack within the gap it returns of the least; 60,000 limits start | — |
| The benchmark's row-house place (700 m): fitted without stopping, every junction check held | junction checks |
| A staircase of 0.3 m steps 4 m apart fails; after the fit the drawn centre line passes | the tolerance |
| A T junction warped as built over 4–12 m: where every travel line of the ground passes, the check passes and the side street is not moved beyond what cells a metre long cannot draw | curvature · 1 m² / 8 + 1 mm |
| On curves of radius at least twice the width, a spiral ramp reads nothing; a kink along the curve reads at least what true arcs at the travel lines' offsets read; after the fit the check passes | 0.005, the 2 cm readings' reach |
| The surface is its triangles; every station's points lie straight across in plan; every travel line runs along triangles' edges; every point lies within the mapped width and between the end nodes (corners in these fixtures are not cut) | 1e-9 |
| The solvers: the least squares under limits is the exact minimiser of random small programmes (every active set enumerated, conditioning 1–1e9, dependent and repeated limits); the least total slack is that of every vertex enumerated | 1e-9 |
| Time grows in proportion to length (8 × the segments) | under 16 × |
| A road and a narrow road beside it, or dual carriageways, 0.1–0.5 m apart with a 0.1–0.2 m kerb between them: not sharing ground, each on its own level | 1 mm |
| Ribbons overlapping at different heights without sharing ground are reported, by at most what they are apart, each on its own level at its centre | — |
| No sample beyond the width or past an end node, at a turning loop's cut corners too; a wall or a bank there does not move the way | 1 mm |
| Identical results whatever order the ways come in | bit for bit |
| A way steeper across than the cross-fall is tilted no more, and the move reported as a `crossfall` spot | — |

## Heights only: the graded ground

`build-slice.mjs --grade[=tolerance]` writes the fit into the ground. The
fit supplies heights only; the ground partition (ground-partition.mjs)
supplies all geometry, as it does without grading, and the ground mesher
(far-mesh.mjs) draws every point of the ground once. None of the fit's own
triangles ship.

**One height for every point** (`ground-field.mjs`). The ground is one
field: the survey plus a move D, both piecewise linear on a grid at half
the survey's spacing (0.5 m on a 1 m survey), each cell split from
south-west to north-east as the survey's are. The halved grid nests in the
survey's, so where D is 0 the field is the survey exactly. The mesher reads
the field in the survey's place, for every owner of ground, at every level
and on every quarter border. A vertex shared by a road, a sidewalk and the
terrain therefore has one height, and the field's bends are its grid's
edges, which the mesher already holds land to: there is no second outline
and no second height to reconcile. D is held only in blocks of 64 × 64
field vertices within twice the brush's pad (the most reach and four
cells) of a road, a water or a piece, and of roads and water only by the
place's outline (nothing outside it moves, and the map extract reaches tens
of kilometres past it); everywhere else it is 0. A place of several areas apart
(docs/PLACE.md, `areas`) or a long diagonal road no longer fills a box
round all of it: a trial build of two islands held 116 M vertices in that
box, 108 M of them masked.

D at each field vertex:

- **The road: the fit up to its edge.** The road's outline is the
  partition's `road:vehicle` shape: the vehicle roads' ribbons (the very
  polygons its layer is made of, round caps at junctions and turning circles included) inside the place and
  out of the sea. Every corner of every field cell that shape touches is an
  anchor, and so is every corner of every cell a fit triangle touches
  where the fit reaches past that shape (in a trial place a junction's
  edge ran just outside it, and its edge line read through a cell with a
  corner on the bank 1.2 m up: a change of grade of 0.42, 2026-11-13); each
  takes the fit's height: its first-drawn triangle over the
  point, or, off the fit's triangles (the strip between their side and the
  ribbon's, a round cap past a way's end), from their nearest point within
  that way's half width and a cell's diagonal, the fit's own slope toward
  the point (read on its surface over half a metre back into it along the
  same line) carried on within a cell's diagonal and fading to the
  nearest point's height by twice that. Where several ways' fits are within
  reach (a way ending beside another it does not join, two ramps side by
  side) each one's height so carried is weighed by 1 / d − 1 / reach, so
  the ground between two ways at different heights ramps from one to the
  other. The first version carried the nearest triangle's own plane, and
  took the nearest way alone: a junction's sliver's plane carried on 0.3 m
  fell 2.4 m (clamped since to 1 in 2), and a way's end 2 m from another
  way's side and 0.7 m above it made a step of 0.7 m in half a metre (a
  trial place, 2026-11-13). Every point of the road's ground therefore lies in
  a field cell whose four corners carry the fit, and the brush starts
  outside the road. Between its vertices the field is linear, so the road
  takes the fit exactly only at the field's vertices: where the fit bends
  inside a 0.5 m cell (the creases of its strips between the travel lines,
  a plane carried past its side) the road lies off it (Measured below: up
  to 3.2 cm, a ripple of about ±1 cm over several metres on some roads). (The first version anchored only grid points inside the
  ribbons and on the fit, so the outer half metre of every road blended fit
  and brush: up to 13 cm off the fit at way ends.) A corner within that
  reach of a stretch the fit lists unbuilt takes no extension: there the
  road keeps the survey and is brushed in from the fit on either side.
- **Masks: the survey.** A vertex in the sea or outside the place, or of a
  field cell that the shore or the place's outline crosses, keeps the survey
  (D = 0): the waterline stays at the water level. So does a vertex under a
  building, and in the cells its outline crosses, except within 2 m of a
  road's anchor and up to 10 m along that building's walls from there: no bank
  fits between a road and a wall that near. There the ground
  is brushed like open ground, so it meets the wall at the brush's slope;
  the building stands on it there, and what is left of the move is taken
  inside the outline, out of sight. A roof on posts or a mass on a raised
  base hides nothing: the ground under it is open ground. Walls are not masks
  (Walls). An anchor wins over a mask (a road through a footprint or along
  the water keeps its fit).
- **The brush, everywhere else.** Each anchor's move is faded by smoothstep
  over its reach (1.5 / s times the move, at least 1 m, s = 0.25 / √2)
  along the shortest path between free field vertices (eight neighbours;
  masks are not free, so the brush goes round buildings, never through
  them). A vertex takes the largest raise or, where lowerings reach
  farther, the largest lowering, held within s times its distance to the
  nearest mask (a building's inside holds nothing back) and to half a step short of the ground the opposite sign
  leads; one both reach alike (or both held to the same mask) is a raise
  (left neither, it stayed at 0 among moved neighbours: in a trial place
  122 triangles up to 1 in 0.6, 2026-11-13). Each of these changes by at most s per unit of step between
  neighbours (they are found largest first, as shortest paths are), so the
  brush is continuous and no field triangle of it is steeper than
  s · √2 = 1 in 4. Other vehicle roads are anchors of their own and keep
  their own heights; the brush only fills between them.

An unbuilt stretch (a turning loop tighter than its width) therefore keeps
surveyed ground in its middle and passes continuously into the fitted
surface either side. At a crossing, a built travel line still needs the
corners beneath it even if an unbuilt stretch touches the same cell.

**The fit on the field grid.** Two fitted road edges can each have a steady
grade while the ground between them pulls a dip into one line. Before
the bank blend, each travel line is split at every side and diagonal of
the field triangles. Each change of grade is then a linear combination
of the supporting anchor heights. Project excessive changes back towards
0.15, making the smallest squared change to those anchors for each
constraint. Each affected 12 m square solves from the original heights with
an 8 m margin. Up to 20 passes share corrections where paths meet.
Only the interior is kept. The scope calculation includes this window
and the longest grade chord. The
field report records affected paths, vertices and maximum displacement
under `travel_grid`. Final measurements use the emitted mesh as usual.
A missing anchor supplies no height to this correction.

**No room for the slope.** Where an anchor is a grid neighbour of a mask
(a road against the water's edge), or a raise and a
lowering meet within a cell, the whole difference is taken in that one
0.5 m cell: a steep slope, built as ordinary ground triangles. The field is
continuous everywhere, so the ground has no hole and no step; no vertical
face is needed. A road whose own ribbon overlaps a footprint keeps its
fit there.

**Other kinds of ground later.** A rule for parking lots, sidewalks or
building pads is one more source of D: its own anchors (vertices it pins)
with a precedence against the roads', the brush filling the rest. Every
kind of ground reads the one field, so any border between two kinds has
one height by construction. None is built yet.

**Tolerances.** The vehicle roads' level-0 ground is held to the field
within 1 cm by default (`--grade=<m>`), the rest of level 0 within its
3 cm, each boundary simplified within the tighter of its two owners'
(`meshTile verticalOf`, `buildQuarters tolerances`). The mesher throws
where a triangle cannot be held to its bound, as for any land. The shipped
road is therefore off the fit by the field's own distance from it (its
linear cells) plus at most that tolerance (twice it within 2 mm of a
quarter's border).

**Every level reads it.** Levels 0, 1 and 2 share every border point, so
they read the same field (on 0.5 m), each held to its own tolerance. The
road is held as much tighter than the land at levels 1 and 2 as at level
0: its tolerance times the level's over level 0's (1 cm × 0.15 / 0.03 =
5 cm at level 1, 13.3 cm at level 2; a level's settings carry their own
`tolerances`, `build-slice.mjs` sets them), so a road moves little when
the level switches. Held to the land's 15 cm and 40 cm, it moved by up to
15 cm at level 1's ring (160 m) and 39 cm at level 2's (450 m), the same
graded or not. The shared border points stay level 0's. Levels 3 and 4
share no border with them (they hang skirts) and read the field at the
survey's own vertices.

**Measured on the first test place** (2026-11-13, 1 cm on the roads): level 0
1,027,011 triangles against 779,574 ungraded (+32 %); the build 261 s
against 161 s (fit 16 s, field 8 s, levels 0-2 190 s against 114 s), peak
memory 2.8 GB against 2.3 GB. The field: 562k anchors on the fit's
triangles, 135k carried past them, 130k brushed vertices, largest move
0.81 m (a round cap at a way's end against a mound).

- The whole-ground check passes on levels 0, 1 and 2: no open edge, no
  T-junction, area exact, every step built (the sea's skirts: 4,164 at
  level 0).
- Shipped road against the fit (`fit.surfaceAt`, 45 points of every
  level-0 road triangle, its barycentric eighths, 4.55 million): median
  1.0 mm, 99th percentile 8.3 mm, 99.9th 14 mm; 779 points over 2 cm, 67
  over 3 cm, worst 3.2 cm outside an unbuilt turning loop and 5.2 cm
  inside it. The field alone against the fit at the same points: 99th percentile
  6.7 mm, worst 5.1 cm. These are the field's linear cells, not the
  mesh's tolerance: built with the road at 2 mm they stay. On some roads
  the field is 1–3 cm off the fit with a ripple of about ±1 cm over
  several metres.
- Levels 1 and 2 against level 0 on the road (seven points of every
  level-0 road triangle, 747k): level 1 99th percentile 4.3 cm, worst
  5.2 cm (held to the land's 15 cm: 11.2 cm and 14.9 cm); level 2 10.2 cm
  and 13.3 cm (22.2 cm and 39 cm). The road at 5.2 cm, 160 m away, is
  0.4 of a pixel on a 1,800-pixel-high view at 70°; 13.3 cm at 450 m is
  0.4 of one too. The cost: level 1 146,733 triangles against 142,585
  (+2.9 %; 0.99 MB brotli against 0.97 MB), level 2 55,201 against 54,511
  (+1.3 %). Holding the road to 3 cm and 8 cm instead (2.6 cm and 6.6 cm at
  the 99th percentile) costs +10 % and +4.4 %.
- The fit's check read on the shipped level-0 ground (`measureShipped`
  with `ground`: inside the place, its tiles and out of its water): 13
  `grade_change_along` failures, 0.101 to 0.138 against 0.1, on 9 ways.
  The field read the same way (its own 0.5 m triangles) fails at nearly
  the same places by nearly the same values (12 failures, 0.100 to
  0.138): the field's linear cells across the fit's creases, as above;
  the mesh's tolerance adds or takes a few thousandths. Nothing is unread on the
  ground; 1,198 lines and cross-sections of 4 ways run off it (a way is
  fitted whole when any point of it lies in the place; past the tiles,
  over the sea outside the place) and are listed, not failed. Before
  `ground`, those were 890 unread lines, and two ways crossing the place's
  outline read 4 to 10 over the step down to the sea outside.
- What it would take: the field on a 0.25 m grid (subdivision 4) halves
  the field's distance (worst 2.7 cm, none over 3 cm, 99.9th percentile
  9.3 mm) and brings the worst reading to 0.110 (10 failures left, 0.100
  to 0.110), for 12.7 % more level-0 triangles (1,157,613), 15 % more
  level-0 brotli bytes (7.29 MB against 6.34 MB) and a build of 412 s
  against 294 s. Not taken: a centimetre's ripple is not seen, the excess
  over the limit is a few hundredths of grade over half a metre, and the
  cost does not remove it. `FIELD_DEFAULTS.subdivision` is the switch.

**The check on the shipped ground.** `measureShipped(fitMesh, shipped,
limits, { noiseM, ground })`: with `ground(p)`, the ground the check is
about, a line is read only where every reading's chord stays on it; the
stretches off it (and the base length either side, and a piece ending
where the ground ends, whose end height is the step's other side) are
not read and are listed in `off_ground`, as is a cross-section with an
end off it. A line on the ground with nothing drawn under it is still
unread, and a step in the road still fails (tests/ground-field.test.mjs).

The [road check](../pipeline/steps/check-roads.mjs) reads a stretch of
roads at a time on the build's workers. [Where it reads](../pipeline/lib/gate-ground.mjs)
indexes the selected T0 rectangles once in each. Each 128 m bucket lists every rectangle
that touches it. For each sample the check compares the point with the
exact rectangle bounds in plan metres. All four edges count, including
an east or north edge whose neighbor is absent. The clip, water, carried
deck and hand-profile checks still apply. No verdict is cached.

## The move limit

Where the fit moves a graded road's centre line farther than the place's
`max_move_m` (docs/PLACE.md, `grading`; default 2 m, way-check.mjs
`MAX_MOVE_M`) off the ground it reads (the survey, or over a covered
stretch the road's own grade: Under a structure and at a tunnel's mouth),
the build fails and names each such way: its id, the largest move, where
it is (plan position and a view, as the worst ways have) and the
stretches along it over the limit (`fit.json` `move_limit`, way-check.mjs
`movesOverLimit`; printed by the build). Nothing is changed on the road:
the fit's surface ships as it is, and a person decides case by case
(owner, 2026-11-13: "Yes, fail and name"). The move is read along each
fitted way's centre line every quarter metre (half the field's grid, so
the survey's bends at its vertices are read).

**The centre line is not all.** A big move at one edge with the centre line
near the survey is a road cut into a bank or filled out over a drop, its
cross-section level where the ground slopes across it, and a mapped width
wider than the real road cuts its edge into the slope beside it. The
centre line misses those, and the move off the raw survey over a covered
stretch is not on it either. So the same limit is also read on the
ground as drawn, every vertex of the graded field, road surface, edge and
blend alike, off the raw survey (Large moves).

**Why it fails rather than changes the road.** Two earlier rules changed
the road where the limit bit, and neither could give a drivable road. The
first put a held stretch back on the survey and brushed the fit in on
either side: steps of up to 3.2 m over half a metre. The second
(2026-11-13) moved whole cross-sections back toward the survey by the
excess over the limit, so the stretch followed the survey's profile at
the limit's offset: it inherited the very roughness that made the fit move
it, and a limit of 2 m gave one road a change of grade of 0.89 where the
fit's own is under 0.1 (0.45 at 3 m), with a step at the junction where
the other way's anchors were not moved. A move of metres on a centre line
is the survey disagreeing with the way (a cutting the raster smooths, a
road rebuilt since the survey, a turn tighter than the fit holds, a deck
the survey carries) or a road really cut that deep; which one is a
question for a person, not a rule.

**Beside a road cut into a bank.** The blend reaches at most 20 m at
1 in 4, less where a building or another road is nearer (No room for the
slope): beside a road cut 3–4 m into a bank it lowers the bank's foot and
the rest stands as a cut face, steeper than 1 in 4, at the edge of the
road's cells. That is what such a road looks like: a cut face or a
retaining wall beside the carriageway, not the bank across it. Past the
move limit it is named (Large moves).

## Large moves

Owner's contract (2026-11-13, "fail and name"), applied to everything the
field draws (round H): every connected patch of the graded field moved
farther than `max_move_m` off the raw survey (field vertices joined through
their eight neighbours; ground-field.mjs `movedPatches`) is a named, sized
item on the unsolved list, and fails the build until the place accepts it
with its size. Round G read the move on the centre line only, so the
field's largest move, 7.8 m where a road's mapped edge was cut into the
slope beside a tunnel portal's wing wall, failed nothing and was listed
nowhere.

Each patch is put to what already explains it there (ground-moves.mjs),
so a spot is listed once. The field knows what moves each vertex
(ground-field.mjs `causeAt`): every anchor is the move of one way (the way
whose fit triangle gives its height, or the nearest way's for a corner
just off the fit) or of an inland water it lies flat for, and every
brushed vertex carries the anchor its brush comes from (the raise's or the
lowering's, whichever it takes). Each patch lists them (`by`: each way or
water with its largest move in the patch).

1. **A covered stretch** takes only its own road's ground: the vertices
   whose move comes from an anchor of its own way lying along the stretch
   (its road surface there, and that surface's blend wherever the blend
   reaches). Nothing else beside it is its own: a pond flattened 13 m from
   it, a wall, another road's blend, a bridge's end go by the rules below.
   (Round H took every vertex within the road's half width and 20 m that
   was nearer the stretch's way than any other graded way: a pond filled
   6 m beside a covered stretch was taken, and never failed.) Its patches
   are its own vertices past the limit, and **a covered stretch fails like
   every other kind** (orchestrator, round I, reversing round H's
   exception): cutting a road through what the survey shows under a deck
   is the underpass rule's job, but a real 8 m crest cut over 47 m under a
   deck must be seen. The accept records that someone looked. A mouth's
   stretch is its tunnel mouth's.
2. **A road moved too far** (The move limit) takes a patch that reaches its
   ribbon over a stretch it moves too far.
3. **A tunnel mouth, then a structure's end, then a retaining wall** takes
   a patch that reaches within 15 m of it (`ATTACH_M`, the distance the
   move limit already names a structure within as the likely cause), the
   nearest. Taking a patch is not a claim that the wall or the structure
   moves the ground: the item lists the roads or waters that do (`by`).
4. **Otherwise** the patch goes to `ground_moved_too_far:<key>`, one item
   per way or water whose move makes the patch's largest (where nothing
   does, the nearest way named), with every such patch. Round H gave each
   patch its own id in order along the nearest way (`:2`, `:3`): a new
   patch ahead renumbered the rest and took over an accept.

Every such item's size is the largest ground move within its reach: its
patches, or the largest smaller move near it. A tunnel mouth's and a
structure's length are kept apart (`length_m`). Each patch is listed in
`todo.json` with where its largest move is (`at`), that move (`move_m`),
its area, its excess (`excess_m3`) and box, what moves it (`by`), and the largest vertical step of
the ground across one field cell from any of its vertices (`step_m`,
`step_at`): a road edge cut 4.9 m into a bench shows as a cliff of
several metres in one 0.5 m cell, which the move alone does not say. The
failing line names the roads and that step.

**Accepts name each patch.** An accept is the item's size and every patch
it covers (docs/PLACE.md, Decisions; one `decision.json` in the spot's
folder of the world tree, docs/WORLD.md; unsolved.mjs): `{ "decision":
"accept", "size_m": 4.0, "patches": [{ "lon_lat": [lon, lat], "size_m": 4.0,
"lon_lat_box": [west, south, east, north], "excess_m3": 1650.4, "by": ["w7"] }] }`
(degrees; the build reads each patch into world x, z), read
from `todo.json`, whose failing items carry that accept ready to read and
copy (`to_accept`). The patch's area stays in `todo.json` to read; the
accept does not carry it and nothing binds it. Each accepted patch binds:

- **Which patch:** the one the accepted point lies on, within 1 m
  (`MATCH_M`) of one of its field vertices. A patch moved 2 m off it is a
  new patch.
- **Its extent:** every field vertex of the patch lies inside the
  accepted box (`lon_lat_box`, read as the world x, z box holding its corners) grown
  by 1 m (`MATCH_M`, two cells of the 0.5 m field). The road lengthened by
  2 m or more, or new ground joined to the patch beyond its box, fails.
- **Its excess:** `excess_m3`, each vertex's move past the limit times
  the field cell's area, summed, no more than 5 % (`EXCESS_MARGIN`) past
  the accepted. A box binds a patch along a road that runs with the grid
  tightly, but around a diagonal road it holds a square of ground the
  patch does not cover (tests/ground-moves.test.mjs: a 45° road's box is
  more than twice its patch's area); the excess binds that ground: the road
  widened from 6 to 8 m inside its box grows its excess by a tenth and
  fails. The 5 % and the box's 1 m are not for noise (below); they leave
  room for a vertex near the limit to flip with a change in Node's
  floating-point functions.
- **Its peak move:** no more than 0.1 m (`ACCEPT_MARGIN_M`) past its
  `size_m`; the item's size likewise past the accept's `size_m`.
- **Its causes:** every way or water that makes it (its `by` keys) is one
  the accept names.

The build fails and names the patch when one is found that no accepted
point lies on (a new patch, or one moved away), or one reaching outside
its accepted boxes, past its excess or its peak move, or made by a way or
water the accept does not name. Several accepted points on one patch (two
accepted patches joined) give it their largest size, their boxes (each
vertex must lie inside one of them grown by 1 m: nothing is summed into
room for new ground), their summed excess and their causes together; two
accepted patches joined by new fill between them fail. An accepted patch
that lies on no patch the build finds fails the build too, named: that
problem is gone, and the entry is to be removed; left in, it would later
cover a new patch at that spot. It fails also where the item itself no
longer fails, and a decision whose spot the build no longer finds
(`stale`) fails likewise. A build without `--grade` finds no moves: it
prints stale decisions without failing, and says nothing about accepted
patches.

Builds are deterministic: an unchanged place rebuilds the same patches to
the millimetre, and its accepts hold. A patch changes only when the
place's inputs do, through a map edit or a new survey, and a change that
takes it outside what its accept binds is to be looked at again: the
build fails, and the new `to_accept` is the accept to review. A new
survey that widens a cut by a metre or two fails in the same way
(tests/ground-moves.test.mjs).

Round H bound an accept to the item's largest move only: a wall accepted
at 4.0 m took any later patch up to 4.0 m within 15 m of it, silently (a
second road 100 m along it adding a 3.5 m patch failed nothing). Round I
bound place and peak only: a new road raising the ground 3 m beside an
accepted 4 m patch joined it, the patch spread four times longer at the
same peak, or another road in its place all passed, and an accepted patch
that matched nothing passed silently. Round J bound the area with a margin
of half again and 2 m², justified by synthetic survey noise the build
never sees: the same road lengthened from 20 m to 32 m (319 m² more ground
moved 4 m), or two accepted patches joined by 26 m of new 4 m fill, passed.

The point is the patch's own ground, not a key computed from it: the
patch's largest move may lie at another vertex of a flat-topped fill after
a small edit, and the accepted point still lies on the patch unless the
patch itself shrinks off it or moves away. A point on two patches is the
one's whose largest move is nearer; the other then needs its own entry.
Accepting needs the place's own decision; the build never accepts one by
itself.

## Ground stretched into cliffs

The owner, 2026-12-10, on ground pulled into sheer faceted faces: "identify
things like this and have them fixed by an environment artist". **Right**
is the drawn ground within the survey's own shape: where it is steep the
survey is steep there too, and a sheer face of ground stands only where the
survey has one.

`node pipeline/ground-cliffs.mjs <place.json> <build dir>`, on a build
already made, reads its T0 tiles' ground against the survey
(build-cliffs.mjs, ground-cliffs.mjs): the ground triangles
sampled at the field's grid points (half the survey's spacing), the survey
on the same points (`surveyOnGrid`, the field's own reading), compared
across every east, north and north-east grid edge (the field's triangles'
edges). An edge whose drawn step is more than 0.25 m taller than the
survey's step across it is a cliff edge: the brush's steepest, 1 in 4,
makes at most 0.18 m across one; cliff edges join through their eight
neighbours into patches. A patch whose worst edge is **1 m** or more
taller than the survey's is listed in `ground-cliffs.json` beside
`todo.json`, with its place (world and longitude, latitude, a T2 address),
the worst edge's heights drawn and surveyed, the face's height, its area,
the features drawn within 15 m and the build's own unsolved items there,
and printed. Each listed patch is for an artist (a hand input in the
place's files), not for another rule. A build does not run it: it holds
every T0 tile's ground at once (4.2 GB at its peak on the whole place,
measured standalone by the review of 2026-12-10), and the list is needed
when an artist works, not on every build. A piece's own ground is its own
check's (docs/PIECES.md): the tiles do not say which ground is a piece's,
so a spot near a piece's reported places names the piece.

Measured on the review build of 2026-12-09 (2f73ca95, the whole place):
33 spots in 37 s, among them the owner's shot 1 (a service way cut 4 m
into the survey's smeared 6 m wall). The 1 m bar is the shot's 3.6 m with room for faces half as tall;
the 0.25 m edge bar is about one and a half times the brush's steepest.

What it cannot see: ground the survey itself is wrong about. A real wall
the 1 m survey smears into a slope is drawn *less* steep than it stands,
and a roof the lidar classed as ground is drawn as the survey has it; both
are the drawn ground matching the survey, so neither is listed here (the
wall/cliff finder's study, 2026-12-04, and PHP-24, PHP-298).

## Walls

This is a place without a point cloud. With one, a graded build fits the map's
walls and adds [the walls the map lacks](MAPPED_WALLS.md#a-wall-the-map-lacks).

Owner decision (2026-11-13, after round F): the pipeline does not build
retaining walls. "Flag the suspected wall and let a future artist handle
it." Round F's retaining-wall rule (the ground stepped at the wall, a strip
at road height, 1.41 m boxes in half-metre pieces) is gone: it stepped the
field per quarter-metre station with no hysteresis, read the hillside
behind a wall into its height and drew stepped, overlapping boxes where a
wall turned.

**Walls do not affect the ground.** Every mapped `barrier=wall` and
`barrier=retaining_wall` (not a parapet on a bridge) is drawn as the map's
thin line on the ground, with an even top (docs/SHAPES.md, Barrier tops);
the graded field is not given the walls at all (ground-field.mjs takes
none) and the pipeline has no ground handling of its own for a wall
(orchestrator's decision, round H, for the owner). The road's blend runs
past a wall as over open ground, up to its reach at 1 in 4. Round E
masked every 0.5 m cell a wall crossed: along an oblique wall the masked
cells form a staircase and the blend came down to it in saw-teeth. Round
G first held the blend to the wall's line instead: along an open wall the
saw-teeth went, but where a road's graded edge met the wall the road's
own anchor cells, a 0.5 m staircase along the oblique edge, stood a cell
from the survey behind it and the step between them still showed as
teeth. On a 0.5 m grid a vertical step along an oblique line is a
staircase whatever masks it; without the wall the cut meets the hill by
the brush's smooth bank and the wall stands plain on the ground.

**What catches the bad cases.** The blend lowers or raises the ground
behind a wall within its reach, as it does in a yard without one (a
garden behind a road's retaining wall is cut down as the road is). Where
that is harm, it is a large move: any ground the field moves past
`max_move_m`, behind a wall or not, is named with its size and fails the
build until accepted (Large moves); a patch within 15 m of a listed wall
is put to that wall's item. Below the limit, the ground behind a wall may
move by up to `max_move_m`, unlisted.

**Listed walls** (wall-steps.mjs) change no geometry. Every mapped
`barrier=retaining_wall` is listed, whatever the survey shows across it,
and so is every other barrier line the survey steps across (a suspected
wall). Along every barrier line in the place (walls, retaining walls,
fences, hedges, guard rails), every half metre, the step is the survey's
discontinuity across it: on each side a straight line fitted to the
survey from 1.5 m to 4 m out, both extrapolated to the line, their
difference. The 1 m survey smears a vertical wall over a metre or two, so
the ground within 1.5 m is not read; the fitted slope on each side means a
wall on a uniform hillside reads no step, however steep. The steps are
smoothed along the line by a running median over 4 m, and a stretch is
decided with hysteresis: it begins where the smoothed step reaches 1 m and
ends where it falls under half that. For a `barrier=retaining_wall` whose
high side is on its left (OSM's convention: the low side on the right of
the way's direction) it begins at 0.5 m. Stretches of 2 m or more, adding
up to 3 m, make a suspected wall. One `retaining_wall` item per wall in
`todo.json` (Unsolved spots): ways that share an end node are one wall,
its id the lowest way's; with its largest step, where, its high side,
whether that agrees with OSM's convention, and the stretches' length; a
mapped retaining wall with no step says so. On a fence or hedge it reads
"a suspected wall under a fence". Fences are drawn and placed as before
(owner: they get touched up later).

**Even tops** (docs/SHAPES.md, Barriers): every barrier's top is drawn in
straight runs, its foot under the ground; drawing only.

## Mapped rock

The terrain the ground is built on is a bare-earth grid a metre apart. Most of
a knob of rock was left out of it as "not ground", so rock drawn on it is a
smooth hump. In a graded build of a place with a fetched point cloud, rock the
map names (`natural=bare_rock`) takes its shape from the survey's own points
instead. A breakwater keeps its boulders, which the player lays. Scree
(`natural=scree`) keeps the terrain's shape: its measured one stood there as
jagged shards. Why is not known yet.

**The shape** ([rock-grid.mjs](../pipeline/lib/rock-grid.mjs)) is the middle
height of the points in each square of a 25 cm grid. Every point counts but:

- noise and withheld points
- **a plant:** a bush lets part of a laser pulse through and rock does not.
  Where one in five or more of the points that stand over the ground came of
  a pulse with several echoes, only the ground points are read.
- **what does not hang together with the ground:** from the ground points the
  rock is followed outwards, square by square, up to 4 m higher at each step
  and 40 m far. So a crag is climbed, and a bridge or a wire over it is left
  out.

A square more than half a metre off the middle height of the 5 × 5 about it
takes that height: on a steep face the few points of one square lie high or
low, which would stand there as a slit or a spike.

A square no point fell in takes its neighbours' height, up to a metre in.
Farther from any point the ground keeps the terrain's height, and the measured
one runs out to it over 75 cm. The build says how many squares that is. The
grading's own move is added on top.

**Where bushes take up much of the rock** the ground keeps the terrain's height
too: the measured shape counts in full with up to a tenth of the squares within
8 m under plants, and not at all from three tenths on. A steep face parts a
pulse as a bush does, so most sea cliffs count as bushes. The few ground points
left on them, and the places where those meet the surface, would stand there as
upright grooves and walls.

**In the ground** ([rock-mesh.mjs](../pipeline/lib/rock-mesh.mjs)): the three
nearest levels are split where they leave the measured shape, and moved onto
it. Farther levels keep the terrain's.

| Level | Off the shape at most, where the edge allows | Shortest edge |
|---|---|---|
| T0 | 8 cm | 25 cm |
| T1 | 12 cm | 50 cm |
| T2 | 30 cm | 1 m |

The outline keeps the height of the ground round it, and the shape is whole 60
cm in. The shore keeps its edges and heights: at T1 and T2, where it can lie
inside the rock, a short steep ramp may lead from it to the measured shape. The same holds round paths, buildings, bridges and anything else on the
rock. An edge on a tile's side is always split as at T0, so tiles of any two
of these levels meet there without a gap. The game collides with the shape it
draws.

**Rock or trodden earth.** Rock is steeper than 35° or more than 4 cm rough
over 75 cm. The flats between, inside the outline, are drawn as `area_bare`.
The survey shows that they are flat and even, not what they are made of: the
earth is inferred. A flat with hardly anything rough within 8 m is a smooth
ledge and stays rock. Where the measured shape counts less than half, as among
bushes, all of it stays rock.

**The cost** is about 8 to 13 triangles a square metre at T0, 5 to 7 at T1 and
3 to 4 at T2, as rough as the rock is. Nothing caps it: a tile that is all
rough rock would hold 150,000 or more at T0.

**What this does not know.**

- **Fences and walls** that cross the rock take their height from the graded
  ground, so a knob can bury one.
- **T3 keeps the terrain's shape.** Where rock crosses the side of a T2 tile
  the two can differ by more than the skirt hides, 900 m off at the usual
  settings.
- **Rock beyond the mapped outline** keeps the terrain's shape.
- **A tree on a large outcrop,** more than 4 m from any ground point, leaves
  the terrain's height under its crown: a hollow in the rock.
- **A top with an upright face of more than 4 m all round,** on which no point
  fell, is not reached and keeps the terrain's height.
- **Whatever joins the ground in steps of 4 m or less** reads as rock: a dense
  evergreen bush that lets no pulse through, a person standing there, the
  eaves of a low roof, a bridge's edge past its mapped width.
- **A fin or a cleft up to half a metre wide,** or a boulder under about 75 cm,
  that stands or falls by more than half a metre is smoothed away with the
  slits and spikes.
- **Where a few bushes end** the shape goes from the ground under them to the
  rock's surface at once, which can leave an upright step.
- **Most sea cliffs and overgrown rock** keep the terrain's smooth shape.
- **Overhangs:** a height grid holds none.

## Inland water

Owner-approved rule (2026-11-13). The sea lies flat at the place's water
level; until now an inland water area was only painted blue and draped
on the survey (a basin in a trial place ran blue up a hillside with more
than 10 m between its lowest and highest edge). Now:

- **Ponds, lakes and reservoirs** (`natural=water` but a basin, any other
  `water=*`, `landuse=reservoir`; not `covered=yes`, which is the ground on
  top of it; classify.mjs `area_water`) lie flat at
  the lowest height on their mapped outline (ground-field.mjs: the ground
  there every half metre, the survey or a road's fit). Every field vertex
  inside, and every corner of a cell the outline crosses, is held at that
  height, so the water is flat to its mapped edge and the bank is brushed
  in outside it; the water's edge is the mapped shape. The ground mesh has
  one height at a point, so the water's surface is the ground there.
- **Stormwater basins** (`water=basin`, `landuse=basin`) are ground, mostly
  dry: their own class, `area_basin`, drawn like any area on the ground.
- **Water standing in a basin** is found in the survey
  (`pipeline/lib/basin-water.mjs`), since the map gives a full reservoir the
  same tag. Still water swallows the laser: a pool is a hole of 40 m² or more
  from which nothing came back, no ground, no roof and no shrub, at least
  half of it in the basin's outline, with ground round it whose lower half
  lies within 0.3 m. Each pool gets its
  hole's outline, since the mapped one can lie metres off, and is then
  flattened as above. It shows the day the survey flew: `todo.json`
  (`basin_water`) lists each. Where the laser missed more than one in ten of
  the square metres off the holes, the survey is too thin to tell, and no
  water is added. A hole in a dense survey with level ground all round it, on
  a dry floor, would be taken for water. Basins longer than 90 m are left, since two
  blocks might not see one alike.
- **A check, not a guess.** An outline whose ground varies by more than
  `WATER_EDGE_M` = 1 m along it is flattened only when the survey shows
  still water there: more than half of the survey inside lies within 0.3 m
  of the outline's lowest ground. Its outline is then mapped up on the bank,
  and the bank is cut back to it. That is asked only of a water at most 150 m
  across, which every block that draws it sees whole (reach.mjs). Any other
  (a covered tank, a fountain on a plinth, a mapped shape off the water)
  keeps the ground and is named (`fit.json` `waters`: way, level, how much
  its edge varies, where, whether flattened), informational.

A basin without water by that rule that is something else (an open pit with
concrete walls, say) is drawn as basin ground on the surveyed ground, not
as water, and listed as `odd_water` (Unsolved spots): whether to retag it,
model it or flatten its floor is a decision for the place. Where a place
has no pond, the flat-water rule is exercised only by the tests.

## Unsolved spots

Owner-agreed principle (2026-11-13): a spot goes on this list only where a
general rule cannot solve it. It is a standing list any later work can add
to, not a phase. Every build writes it, one file beside its other outputs
(`todo.json`, unsolved.mjs), and prints a summary; it repeats no fact the
build computes elsewhere. Eleven kinds, for now:

- `tunnel_mouth`: a tunnel's end in the place (tunnels are not drawn: a
  gap, the ground road ending square at the mouth), id
  `tunnel_mouth:<way>:<start|end>`; size, the largest ground move within
  its reach (Large moves; its ground road's stretch from the mouth among
  it), `length_m` the tunnel's length.
- `bridge_end`: one item per connected structure, id
  `bridge_end:<its lowest way id>`: the bridge, deck and approach ways
  joined at their nodes (a viaduct with its ramps is one item; gangways
  tagged `bridge=*` among them), with its name (the ways' `name` or
  `bridge:name`, else its class), its ways, its ends in the place
  (`ends`), and what the build did: not drawn, a gap; how many ends meet a
  ground road (which ends square there) and how many stop with nothing on
  the ground; and the ground roads that pass under it. Size, the largest
  ground move within 15 m of its ends; `length_m` the length of its ways.
- `road_moved_too_far`: a way over the move limit (The move limit), id
  `road_moved_too_far:<way>`; size, the largest ground move on its ribbon
  where it is moved too far, at least its centre line's (also given as
  `centre_line_move_m`). Where a structure way lies within 15 m of that
  move, its text names it as the likely cause.
- `ground_moved_too_far`: the patches of the field moved past the move
  limit that nothing else listed explains (Large moves), one item per way
  or water whose move makes a patch's largest, id
  `ground_moved_too_far:<that way or water>` (where nothing moves it, the
  nearest way); size, its patches' largest move.
- `road_under_structure`: every covered stretch under a structure (Under a
  structure and at a tunnel's mouth), id
  `road_under_structure:<way>:<first structure way>[:n]`; size, the
  largest move off the survey of the ground its own road surface and
  blend along the stretch make; `length_m` its
  length; `problem` when it is too long or an end found no open ground.
- `retaining_wall`: every mapped retaining wall, and every suspected one
  (Walls), one per wall, id `retaining_wall:<lowest way>`; size, the
  largest ground move within 15 m of it; `step_m` the survey's largest
  step across it; `missing_wall_m` the largest step across a way of it that
  the build neither fitted as a wall nor replaced with a piece (a graded
  build only: a fence the survey steps across, say).
- `odd_water`: an inland water whose outline's ground varies too much to lie
  flat, and every stormwater basin (Inland water), id `odd_water:<way>`;
  size, the ground's range along its outline.
- `sidewalk_in_hole`: a mapped sidewalk (`footway=sidewalk`, on the ground)
  that the survey drops away under and rises again on every side, by 1.5 m
  or more (sidewalk-holes.mjs), id `sidewalk_in_hole:<way>`. A street's
  sidewalk seldom lies so far below its street: a building site open on the
  day the survey was flown does. The survey cannot tell, so the build fills
  nothing. Look at a photo newer than the survey: fill a hole that is gone
  with a piece whose ground patch has `null` corners round its rim
  ([PIECES.md](PIECES.md)), and accept a real one. Size, the depth along the
  sidewalk in the ground as drawn, so a piece that fills it leaves 0;
  `survey_depth_m`, the survey's. Not found: a hole no mapped sidewalk
  crosses, one that reaches more than 9 m from the sidewalk (a whole lot
  dug out beside it), and one the sidewalk's end lies in.
- `ground_on_wall`: a building whose ground as drawn climbs its wall, or
  falls away from it, by 1 m or more over 4 m of the wall or longer
  (climbing-ground.mjs), id `ground_on_wall:<building>`. Where the survey hit
  the ground at the wall (three hits or more within 1 m), the drawn ground is held against
  those hits. Off them, a passage filled level with the street say, `survey` is `off`, the size is how far the ground lies
  off the nearest hit in height, and the cause is the build's own: a road's blend, a wall's fit, or the correction above.
  At their height, low ground is real and no item. High ground may be a terrace or the building's own dock,
  and hits do not tell which: it is held against the open ground as below, with `survey` `hit`.
  Where the survey hit nothing there, the ground is read at the wall and
  twice farther out, 3.5 and 6.5 m: the two give the slope the ground has
  there, so a hillside is none; past a slope of 1 in 2, which may be a
  step (a quay's edge) as well as a hill, the ground at the wall need only
  fit one of the two, or, under a hill that rises from the wall, lie between
  them, as a yard cut into it does. Not found, so: a pit at a wall that faces
  a step 3.5 to 6.5 m out, no deeper than about the step is high. `survey` is `none`, the size is how far
  the ground at the wall lies off that line, and nobody knows from the data whether it is wrong:
  only a dated photo tells. That reading is not made where
  another building or water lies within 6.5 m.
- `ground_on_stairs`: a flight built (docs/STRUCTURES.md, Stairs) with the
  finished ground more than 0.3 m over its treads on 0.5 m² or more, id
  `ground_on_stairs:<flight>`. Read after the mapped walls have reshaped the
  ground, on a graded build; earth against the flight's sides and ends does
  not count. It always fails.
- `solid_on_stairs`: a flight built with a wall, a deck, a building or anything
  else the game collides with standing on its treads, or less than 2 m over
  them, on 0.5 m² or more, id `solid_on_stairs:<flight>`. Read off the finished
  tiles, a cut-down build's own alone. Size: how much of those 2 m is taken. It always fails.
- `stairs_too_low`: a flight whose ground climbs less than 6 cm for each step
  the map counts (`step_count`), id `stairs_too_low:<flight>`, built or left
  out as too flat (read as the 0.3 m it may climb at most), or too steep for
  the level it leads to: an end of it
  belongs on something the survey does not show, a terrace or a floor. Joined
  flights with the same count share it, and are read together. Size, how much
  more its steps would climb. It always fails.

Ids are built from map ids alone, never from positions or lengths, so they
stay the same from build to build while the map's ways do; a way split,
merged or renumbered in a later map gives new ids, and the old decisions
turn stale, which fails the build until they are removed (docs/PLACE.md). An id listed twice is a bug and stops
the build. Each item says where it is (plan x and world z, and a
view as the worst ways have), what the build did there, a size and a
status: `open`, or `decided` where the place's world tree carries a decision
for that id (docs/PLACE.md, Decisions; docs/WORLD.md). Decided items stay listed, with
the decision. A decision whose spot no longer exists is listed (`stale`)
and fails the build, to be removed.

Every item the ground moves past the limit for lists those patches
(`patches`, Large moves): each with `at`, `move_m`, `area_m2`, `excess_m3`, `box`, `by`
(the ways or waters whose moves make it) and `step_m`/`step_at` (the
largest vertical step across one field cell in it).

**What fails the build.** Until the place accepts it: every
`road_moved_too_far` and `ground_moved_too_far`; a `tunnel_mouth`,
`bridge_end`, `retaining_wall` or `road_under_structure` whose size is
past `max_move_m`; a `sidewalk_in_hole` deeper than that, or a `ground_on_wall` past it; every `ground_on_stairs`, `solid_on_stairs` and `stairs_too_low`; a `retaining_wall` whose `missing_wall_m` is
`max_move_m` or more (a drop with nothing built to hold it; its accept
states that step as `step_m`, and fails again when the step grows past it
by more than 0.1 m); and any item with a `problem` (a covered stretch longer
than 60 m, one with an end on no open ground, a way from a mouth with no
open ground on it). An accept is `{"decision": "accept", "size_m": <the
item's size>, "patches": [{"lon_lat": [lon, lat], "size_m": <the patch's>,
"lon_lat_box": [west, south, east, north], "excess_m3": <its excess>, "by": [<the keys of
the ways or waters that make it>]}, ...]}`, each patch as `todo.json`
lists it (a failing item carries that accept as `to_accept`, to read and
copy); the build fails again when the item's size grows past the accepted
size by more than 0.1 m (`ACCEPT_MARGIN_M`), when a patch is found that
no accepted point lies on (within 1 m of its ground, `MATCH_M`: a new
patch, or one moved away), when any of a patch's ground lies outside its
accepted boxes grown by 1 m (`MATCH_M`), when its excess grows past the
accepted by more than 5 % (`EXCESS_MARGIN`), when its peak grows past its
accepted size by more than 0.1 m, when a way or water the accept does not
name makes a patch, or when an accepted patch lies on no
patch found (to be removed); an accept that states no size does not
pass. A decision whose spot is no longer found fails the build too. A decision spelled otherwise ("Accept", say) does not pass
either, and the failing item says why. A piece decision (`"decision":
"piece"`, docs/PIECES.md) passes while its piece's footprint holds the spot
and nothing past the limit lies outside the footprint. No other decision
changes whether the build passes.

## The gate on the shipped road

`build-slice --grade` reads the graded roads as they ship, at level 0
(way-check.mjs `gradeGate`), on the ground the build has: inside the
place, out of its water, on the full quarters. Every travel line and
cross-section of the fit is read twice by `measureShipped`: on the level-0
tiles, and on the graded field's own 0.5 m triangles (every field cell a
fit triangle touches). The build reads it a stretch of roads at a time
(grade-gate-areas.mjs), with only the triangles round each stretch held:
the same report, from a fraction of the memory. The build fails on the
mesher's faults:

- a road triangle farther off the field than twice the road's tolerance
  (2 cm at `--grade`'s 1 cm) at a corner, the middle of an edge or its
  centre (`off_field`): a step, a bump, a tolerance blown;
- a line or a section end on the ground with nothing under it (`unread`):
  a hole;
- a reading over the limit that the shipped road exceeds by more than the
  tolerance explains past the field's own reading on that line or
  section (`grade_change_along`: 4 · 2 · tolerance over the reading's
  chord; `crossfall`: 2 · 2 · tolerance over the section's width).

The field's own readings over the limits are not the mesher's: its 0.5 m
grid cannot follow the fit's bends inside a cell (on the first test place up to
0.138 against 0.1). They are counted and listed by way in `fit.json`
(`gate.field_excess`), with the gate's faults and the shipped road's
failures by measure (`gate.shipped_failures`), and are no fault of the
mesh. Steps under about 8 cm can hide in the tolerance's reach of a
reading; `off_field` sees them at 2 cm.

**Drivable, whatever the cause.** The faults above ask whether the mesher
shipped the field; they explain anything the field itself does, so they
passed a motorway with a 1.9 m wall in half a metre and a road tilted
about 75° (a trial place, 2026-11-13). So the build also fails on any
shipped reading over the drivability bounds, whatever made it
(`gate.undrivable`): a change of grade over 0.3 on any travel line, or a
tilt over 0.6 on any cross-section, of any graded way (way-check.mjs
`DRIVABLE`; a place may set `drivable_grade_change` and
`drivable_crossfall` in `grading`, docs/PLACE.md). The bounds are three
and one and a half times the fit's limits: the field's 0.5 m grid reads
up to 0.138 on the first test place where the fit holds 0.1, so a bound at the
limit would fail every build on the grid's own error, while a road over
0.3 or tilted over 0.6 (31°) is one a car cannot drive. A way over them
is not explained away or listed as an exception: it is fixed where it is
this code's fault, or the build fails and names it. The cross-sections
are also read out to the ribbon's outline (way-check.mjs `outerSections`):
at each outer end of a fit's cross-section, the outermost half metre up
to half the way's mapped width off its centre line, where the fit stops
short of the outline at bends, ends and junctions and the field carries
it on (`gate.outer_sections`, the count read); the fit's own sections end
at its side and never saw that strip (a trial place, 2026-11-13:
172 field triangles there steeper than 1 in 2).

The ground's triangles are held packed while the tiles are made, and made
objects only for the stretch of road being read (`triangle-store.mjs`): as
objects a city's fill the build's heap.

**What the gate reads, and what it does not.** It reads, on level 0's
shipped triangles and on the field's own 0.5 m triangles: the change of
grade along every travel line of the fit (over the base length), the tilt
of every cross-section of the fit from side to side, and the tilt of the
outermost half metre at each outer end of each of those cross-sections,
from the mapped outline in (carried out to it where the fit stops short).
It does not read: the change of grade along the outline (the outer
strips are read across only); the round cap past a way's end and the
square end at a structure, beyond the fit's last cross-section; a
junction's ground beyond the travel lines and cross-sections of the ways
that meet there; the outline within reach of a stretch the fit leaves
unbuilt (on the survey there, not the fit's to hold to the bounds), which
it lists instead (`gate.outline_unread`, way and stretch; Measured);
pedestrian ways; the brushed ground beside the road.

**The worst ways.** `gate.worst_ways` ranks the 20 ways whose worst
reading is the largest part of its bound (grade change or crossfall,
whichever), each with that reading, where it is (`view.at`, world x,
height, z), the way's direction there (`view.look`) and a place 12 m back
along it to stand at (`view.player`: world x, height, z and heading). The
build prints them.

## The whole-ground check

`ground-check.mjs`, run by every build on levels 0 to 4 (each one surface:
levels 0 to 3 over the full cells, level 4 over the full and context
cells, a coarse tile read over its own cells, not the pad cells of its
block; a tile's own skirt down its sides, where a level hangs one
(`skirt_m`), is drawn by the game and is not in it; `ground-check.json`, and the build exits 1 on a
failure):

1. every triangle edge is shared by exactly two triangles, but on the
   outline of the tiles' rectangles;
2. no corner of a triangle lies inside a neighbour's edge;
3. in plan the triangles' areas add up to the tiles' area, none turned
   over;
4. every step (a plan point at more than one height) is listed with its
   height; one the mesh joins by an edge from each height to the next (a
   face down to it) is built, any other fails;
5. every edge two triangles share runs one way in one and the other way in
   the other: the surface faces one way throughout, so a face down a step
   (the sea's skirt) faces away from the ground it hangs from;
6. no two upright triangles sharing an edge fold onto each other (in one
   upright plane, on the same side of their edge): a face down a step
   whose top crosses its foot is a bowtie that 3 and 5 do not see. A fold
   is named with its tile, where and the edge's heights.

One check holds a level of up to 2^24 distinct vertices and 2^24 distinct
edges (V8's limit on a Map's entries; an edge is keyed by its two vertex
numbers, exactly for every number below 2^24). The vertex or edge past
either limit throws, naming the count, the limit and the tile, before it
is counted: a level is never half-checked. Level 0 of a 100-cell build
has 1.94 M vertices and 5.82 M edges, so the edges stop a level at about
290 such cells.

## The fit's result

`fitWays(ways, elevation, { gridM, limits, surveyM, noiseM })` returns:

- `ways`: per way in key order, its key, road class and width.
- `spots`: where the limits moved the surface, the fitted heights less
  the unconstrained least squares', by more than twice the survey's noise;
  points of one way's part within a base length of each other along it are
  one spot: `{ source_key, limit: "grade_change" | "crossfall" (that of
  the limit binding nearest it), from_m, to_m (along the part), at,
  move_m (fitted − unconstrained, largest) }`. One kind.
- `junctions`: each pair of ways sharing ground, `{ ways: [host, lower],
  kind: "class" | "through" | "key", at }`.
- `conflicts`: Conflicts.
- `unbuilt`: the stretches of ways' centre lines the ribbon leaves out,
  `{ source_key, reason, from_m, to_m (along the way's own polyline), at }`,
  each on the surveyed ground. The reasons: "has no length"; "shorter than
  the minimum step"; "turns back within its width" (also "… at its
  start", "… at its end"), "turns both ways within its width" and "turns
  tighter than its width" (The ribbon); and ground drawn faulty (The
  invariants): "a triangle of its ground is too thin to draw", "splits a
  host's triangle too thin to draw", "a step of its ground is under the
  minimum", "leaves a crack in its ground", "a corner of its ground is
  neither its own point nor on a host's edge", "meets a host where no
  host's edge is", "a point of its ground is on no triangle of it", "a
  point of its ground outside its hosts lies on no line", "ends within
  the minimum step of a host's edge"; and ground the fit cannot fit (The
  invariants): "a point of its ground lies where no survey is read", "the
  survey read does not determine its ground's heights", "a line of its
  ground lies on nothing drawn"; and ground the check finds at fault as it
  ships (The check as the net): "a line of its ground as shipped lies on
  nothing drawn", "its ground as shipped fails the grade_change_along (or
  crossfall) limit unreported", "a stretch of its centre line is left
  neither drawn nor listed". The segments of a turn left out or a
  corner cut are listed whole; a stretch at fault is listed from the
  station before its cells to the station after (What is left out). A
  host or a neighbouring cell may still cover part of either. It is the
  one list: every stretch nothing drawn covers is in it, or the build
  stops.
- `stats`: ways, runs, pieces (cells and regions' triangles), triangles,
  points, samples, the corners where the change of grade is read
  over every round (`rows`) and those imposed, unknowns, and the largest
  run's unknowns.
- `heightAt(key, p)`, `surfaceAt(p)` (the first-drawn triangle covering
  p), `mesh()` (points, heights, triangles with their ways and runs,
  stations, lines, travel lines, cross-section pieces).

## Measured

**Private trial** (the first test place, outside the repository): 181 graded
ways, 24.0 km (69 residential, 10 tertiary, 64 service, 35 parking aisles,
2 tracks, 1 driveway), sampled from the 0.25 m lidar's bare earth as it
is, `noiseM` 0.02 m, grid 1 m; 130 runs, 26,560 pieces, 191,249
triangles, 117,876 unknowns (the largest run 10,122); 13.6 million
corners read over all rounds, 1,344 of them imposed. After the fit the
check fails nothing and no conflict is reported, on the fitted heights,
on them rounded to millimetres, and on the whole mesh rounded to
millimetres (plan, travel lines and heights: no triangle flattened or
flipped, nothing thrown). The thinnest triangle is 1.64 mm thick (more
than √2 q); no step of a line is under its floor (the shortest 0.50 m, a
lane's 0.38 m); the triangles of each run and its hosts conform (no
T-junction, no two points at one plan point); no crack is left (two
tertiary ways cut apart at a joint about 0.014° off straight left 0.12 mm
and 0.6 mm wide ones before their ends shared the joint's one
cross-section); every point of every
centre line is drawn or listed (a loop of two residential ways round a 5 m turning
circle, 6 m wide, cuts its corners, 8.97 m and 9.93 m listed, and a
service road one corner, 1.9 m).

Spots: 60, all `grade_change`. The ten largest (move: fitted less the
unconstrained least squares, at its largest):

| Way | Move | Length |
|---|---|---|
| service, 4 m | −0.56 m | 15.4 m |
| tertiary, 8 m | +0.44 m | 2.7 m |
| service, 4 m | −0.29 m | 13.5 m |
| residential, 6 m | −0.22 m | 7.3 m |
| residential, 6 m | −0.21 m | 3.0 m |
| service, 4 m | −0.17 m | 6.9 m |
| service, 4 m | +0.15 m | 2.0 m |
| tertiary, 8 m | +0.14 m | 2.9 m |
| service, 4 m | −0.14 m | 4.9 m |
| service, 4 m | −0.14 m | 3.6 m |

Moves of the 118,860 drawn points:

| Against | > 1 cm | > 3 cm | > 10 cm | > 30 cm | largest |
|---|---|---|---|---|---|
| the survey (the fitted strip) | 2.49 % | 0.24 % | 0.035 % | 0.005 % | 0.53 m |
| the survey (the unconstrained least squares) | 2.45 % | 0.10 % | 0.005 % | 0 | 0.16 m |
| the unconstrained least squares (what the limits moved) | 0.85 % | 0.27 % | 0.049 % | 0.006 % | 0.56 m |

**Between the travel lines.** Read independently at eighths of the width
and 1 % in from each edge on every segment of at least 6 m (5,796 lines,
every chord from b_min to B every 5 cm on the drawn triangles), 129 read
over the limit, by up to 0.169 (the median of those 0.112); 127 of them
are between the travel lines (creases along the triangles' diagonals,
Known limits). Reading and holding lines at eighths too was measured: the
naive change (nine lines, unknowns 1.8 ×) took the trial's fit from 9.3 s
to 159 s and its memory from 0.51 GB to 0.96 GB, so five lines are kept and
the residual is stated here.

**Steps under the least chord.** The largest on any travel line is
4.8 cm, on five lines (λ b_min less its margin: the most the measure
lets pass).

**Time and memory.** The fit took 9.5 s and the check 2.4 s without the
net. With each run read by the check after it is fitted (The check as
the net): 20.6 s at 953005a (its own lines only); 29–35 s at 831c0e0,
which re-read its hosts' and neighbours' whole lines after each run
(35.2 s measured again this round); 18.0 s reading only the stretches
the run changed and the base length either side, as shipped; 18.9–19.1 s
reading them both as fitted and as shipped, as now (each the fit alone,
measured on one machine beside one unrelated busy process). In a
profile of the single reading, the readings took 3.5 s of the fit's
18 s; the rest of the difference from 9.5 s, measured on another day,
is not attributed. The fit holds about 0.6 GB (0.59 GB of resident memory
over the process before it), growing with the length of ways; peak
footprint 1.7 GB with the check, an unconstrained fit and the readings
above in one process.

**Benchmark places** (`tests/bench/row-house-place.mjs`: streets on a 25 %
hill, grid 1 m, fitted twice, the second time with the ways reversed:
identical both times; peak footprint of the whole run; the 700 m place is
also a test).

| Place | Ways | Unknowns | Triangles | Fit | Peak footprint |
|---|---|---|---|---|---|
| 700 m | 16 | 57,770 | 94,304 | 3.6 s | 0.74 GB |
| 1260 m | 28 | 174,455 | 285,908 | 8.9 s | 1.87 GB |

## Measured on a place

A place's own measurements (its build's times and counts, the gate's worst
ways, its unsolved spots, the largest moves and where) are kept with the
place's data, not in this template: the two-island trial's are in its
`NOTES.md`.

## Bounded build memory (open item for the owner)

The fit holds the whole place's drawn ribbons at once and solves it run by
run: memory grows with the length of ways, and each solve with its run. To
bound memory further, cut the place into tiles and pin each tile's
boundary stations to the heights of a coarser first pass, which brings
back seams to be checked at the tile edges.

## What is not done yet

- **The fit's drawing** (way-clip.mjs, the journal and the net) still
  runs: the graded ground reads only its heights (Heights only).
- **Format** (step 3): ribbon points carrying their own heights.
- **The check in the build** (step 4): the gate on the shipped road
  fails the build on the mesher's faults (The gate on the shipped road);
  the place's limits are its `grading` (docs/PLACE.md); the `survey`
  settings and a report of steps are not done.
- **A setting for one way**: a road mapped wider than it is can only be
  corrected in its data or left out with its whole class (What following
  the survey gives up).
- **Areas** such as parking lots and plazas are not fitted.
- **Bridges and tunnels** are skipped, listed and not drawn (Structures
  are not ground).
- **Pedestrian ways** (Not graded).

**A step at the kerb** (before Heights only; the brush now slopes the
ground beside a moved road to meet it). Only vehicle roads are graded. Where a road moves,
a sidewalk or verge beside it keeps its surveyed height, so the road's
edge stands above or below it by the road's move there: on the trial
place up to 0.56 m, 0.14–0.44 m at the next nine largest spots; where a 25 % street meets a
level one at a limit of 0.1, 0.8 m, at 0.31 1.3 m. This is a consequence
of grading vehicle roads only, not a fault of the fit. Step 2 must blend
each road's edge into the neighbouring ground rather than leave that step.

## Known limits

- **The field between its vertices.** The graded ground takes the fit at
  its 0.5 m field's vertices and is linear between them, so it does not
  follow the fit's bends inside a cell: up to 3.2 cm off the fit on
  the first test place, and the fit's check read on it fails by up to 0.038
  of grade over half a metre at 13 places (Heights only, Measured). A
  0.25 m field halves both and does not remove them.
- **Corners tighter than the width.** A ribbon cannot follow a corner
  tighter than its half width, nor one whose lanes would step under Δ / 2;
  its cells cut it and the cut segments are listed. Those cells' triangles
  reach past the mapped width; no ground there is read (The ground the
  fit sees).
- **Ownership cycles a joint cannot cut.** Where a run in a cycle has no
  joint between the node it passes through and the end that put it later
  (a single way), the order stays by key and that run is clipped where the
  run before it ends on it.
- **Wedges and snaps.** A region's triangles can be thin where a line meets
  a host's edge at a shallow angle; none is as thin as √2 q, where a point
  snaps to a host's corner instead (Thin triangles). A snap can move where a
  line ends on a host's edge along that edge (by up to half the edge where
  a triangle drawn with the point would otherwise be that thin); where that
  moves the outline more than √2 q across the line, the stretch is
  refused. A sliver that thin between a host's corner and a way's outer
  line is left undrawn.
- **A host's edge running along a line within a few millimetres.** The
  one rule (Thin triangles) closes every sliver whose points lie within
  √2 q of an edge. Where a host's edge runs along a line of the lower way
  within a few millimetres over metres, with the stations either side
  beyond √2 q and the host's corner beyond √2 q too, the sliver between
  is still too thin to draw: a crack, refused. Seen where a higher-class
  way 8–10 m wide ends across a lower one at 89.92–89.96° or
  90.04–90.08°, grid 0.5 (its end edge 4–7 mm off the lower way's centre
  line at its corners): the lower way, which runs on through, loses
  2–4.5 m across its width at the mouth; the higher way's end, fitted
  before it, stays. Ways 3–6 m wide so ending are drawn whole at every
  grid; so is every case at grids 1 and 2. Leaving out the higher way's end
  instead would need its run, and every run fitted since, taken back.
- **The edge of a stretch left unbuilt.** Where a stretch is left out,
  the graded surface either side of it ends on its own fitted heights,
  and the surveyed ground the stretch is left on meets it with a step
  equal to the fit's local move there (measured up to 5 cm on rough
  ground). Blending that edge into the surveyed ground is the job of the
  later step that merges graded roads into the ground mesh (What is not
  done yet), as it is for a road's edge (A step at the kerb).
- **Between the travel lines.** The check reads five lines across each
  way, and the fit fits them to their ground. A path between them crosses
  the strips' diagonals, which crease a twisted cell by up to k · width /
  8, and reads whatever the triangles between two lines hold; on curves a
  true arc beside a chord crosses them too (R 5–12 m, kinks of 30–50 %); a
  straight path through the inside of a corner, which no wheel takes,
  reads more still. On the trial place 127 of 5,796 lines read between the
  travel lines read over the limit, by up to 0.169; holding lines at
  eighths of the width costs 17 × the fit's time (Measured).
- **What is inside the mapped width is the road.** A wall, a kerb or a
  pile the survey has inside a road's width is followed as far as the
  limits let it (What following the survey gives up); a road mapped wider
  than it is takes what lies inside that width.
- **The measure's floor.** Steps under about 5 cm over less than b_min
  pass the check; they are reported in `steps`, not failed.
- **Held pieces.** Where a road held between hosts cannot meet its limits,
  the slack is least in total over the corners imposed; a different set of
  corners would spread it differently. Where the least squares under the
  limits so raised cannot be found to the arithmetic's rounding, the
  least-slack programme's own point is drawn: it meets every raised limit
  but is not the one nearest the ground. Where the programme stops short of
  its gap, its total slack is within that gap of the least, reported.
- **Conflicts off one host.** A run held to a single host can still be
  reported in conflict where the host's own drawing breaks the limit under
  the run's travel line (the host's twisted cells read across, a host's
  slope the run meets at its edge); the fit draws it with the least slack.
- **Steep wavy ground at a fine grid is slow to fit.** A synthetic
  comb (a 120 m street 6–14 m wide with 3–7 lower ways ending on it,
  ground rising up to 15 % with waves of up to 3 m every 31 m, grid
  0.5) can take 2–20 minutes to fit, where such places at grids 1 and 2
  take 5–20 s (each measured beside one other heavy process). The time is
  the street's own run, not its junctions: the street alone took 11.6
  minutes (1,220 heights, 4,999 grade-change
  limits made active, 4.4 million limit readings over the rounds). On
  such ground nearly every limit binds, more limits than heights, and
  the active-set fit adds them one at a time, each to a dense
  factor of all those already active (The fit), so the time grows with
  the cube of the limits made active. Nothing on the trial place comes
  near it.
- **A lower way over a third way at its host's mouth.** Where a lower way
  ends on its host close to where the host meets a third way (a tertiary
  ending on a secondary, a residential way ending on the tertiary by the
  secondary's edge), the lower way's ribbon can reach over the third
  way's while its centre line meets none of the third way's cells: the
  two share no ground, and both draw it (this round's sweep: 89 of the
  725 adversarial chains and combs, 0.1–135 m², median 6 m², where lower
  ways 3–14 m wide end within a metre or two of the secondary's edge). Where their heights there differ by more than twice
  the survey's noise the check reports it (`overlap`); within that, the
  ground is drawn twice unreported. The junction checks count ground
  drawn twice only between ways that share ground or a node. Closing it
  needs the sharing rule to take ribbons that overlap at a junction (the
  lower way clipped at the third's edge too), a change of who owns the
  ground, not made here.
- **A lower way over its host's fold.** Where a host's run turns at a
  node sharply enough for its own ribbon to fold on the inside of the
  turn (some of its triangles flipped), the host's outlines there wind
  both ways, and the lower way's clip (the strip less the hosts'
  outlines, NonZero) takes the fold for ground outside the host: the
  lower way draws over the host's fold (stars and same-class Ys: 70 of
  the 4,025 cases of this round's sweep, 0.003–1.2 m² each; one seeded
  random Y of the test sweep, 0.14 m²). The junction checks pass ground
  drawn twice where one of the two triangles is turned against the rest
  of its run's (way-helpers, drawnTwice, `fold`), and fail it anywhere
  else between ways that share ground or a node; one Y of the sweep
  (three 6–10.5 m secondaries at 168°/38°, grid 2, 0.11 m²) overlaps
  with no triangle turned and is not explained. Closing it needs the
  fold refused in the host (a turn tighter than its width) or the hosts'
  outlines taken as one positive region before the clip.
- **Crossings of one class.** The lower key owns the crossing and is fitted
  first, so swapping two crossing streets' keys moves their surfaces.
