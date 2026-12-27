// What OSM maps on a structure rather than on the ground (docs/GRADING.md,
// Structures are not ground): bridges and tunnels, the ways that run onto
// them untagged, and the walls on a bridge's deck. None of it is ground:
// the build draws no ground ribbon for it, the fit and the graded field do
// not read it, and its walls are neither drawn nor a mask. Bridges and
// tunnels are not drawn as structures either (yet): a clear gap is left
// where they run, rather than a road draped on the ground below.
//
// The rules, from the data alone:
// - A way tagged bridge=* or tunnel=* (not "no").
// - A way on a layer above 0 lying at least half inside a man_made=bridge
//   outline: the outline says the layer is a deck.
// - An approach: an untagged way lying at least half inside a
//   man_made=bridge outline with an end on a structure way (on any of its
//   nodes), or on an approach so found. Ways that only pass under a bridge
//   lie inside its outline too, but do not end on the structure.
// - A wall or retaining wall tagged bridge=*, or lying at least half
//   inside a man_made=bridge outline: a parapet.
// And from a measurement (the build, docs/DECKS.md): a structure way the
// survey shows on the ground is not one (onGround); a ground way the survey
// shows as one clean deck between two decks is one (between).
// What they get wrong: a way that passes under a bridge and ends on one of
// its nodes (a ramp touching down under the deck) is taken for an
// approach; a ground wall under a deck, inside its outline, for a parapet;
// a place mapped without man_made=bridge outlines finds no approaches or
// parapets at all (the move limit, way-check.mjs, fails the build where the
// fit moves such a stub's centre line metres). man_made=tunnel outlines are not
// read: the ground over a tunnel lies inside them.

import { ROAD_CLASSES } from "./classify.mjs";
import { bounds, boundsOverlap, pointInMultiPolygon } from "./geometry.mjs";

const tagged = (value) => value != null && value !== "no";
const WALLS = new Set(["wall", "retaining_wall"]);
const TURNING = new Set(["turning_circle", "turning_loop"]);
const key = (p) => `${p[0]},${p[1]}`;
const isVehicle = (f) => ROAD_CLASSES.vehicle[f.tags.highway] != null;

// Every shared node pins the centreline. Where only paths or steps
// continue, a round vehicle cap would pave and grade over their start.
export function roadJunctions(roads, turning) {
  const uses = new Map();
  for (const { line, vehicle } of roads) for (const p of line) {
    const id = key(p);
    if (!uses.has(id)) uses.set(id, { all: 0, vehicles: 0 });
    const node = uses.get(id);
    node.all++;
    if (vehicle) node.vehicles++;
  }
  const pinned = (p) => uses.get(key(p))?.all > 1;
  const round = (p, vehicle) => turning.has(key(p)) || (vehicle ? uses.get(key(p))?.vehicles > 1 : pinned(p));
  return { pinned, round };
}

// The share of a line's length inside any of `outlines` ({ area, box }),
// sampled every metre.
function shareInside(line, outlines) {
  const box = bounds([[line]]);
  const near = outlines.filter((outline) => boundsOverlap(outline.box, box));
  if (near.length === 0) return 0;
  let [inside, all] = [0, 0];
  for (let e = 1; e < line.length; e += 1) {
    const [a, b] = [line[e - 1], line[e]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 0.5; s < length; s += 1) {
      const p = [a[0] + (s / length) * (b[0] - a[0]), a[1] + (s / length) * (b[1] - a[1])];
      all += 1;
      if (near.some((outline) => pointInMultiPolygon(p, outline.area))) inside += 1;
    }
  }
  return all === 0 ? 0 : inside / all;
}

/**
 * features: readOsmFeatures' (plan metres). Returns { ways: Map of a
 * highway way's source key to why it is a structure ("bridge", "tunnel",
 * "deck": a layer above 0 inside a bridge outline, "approach", "between":
 * measured as a deck between two decks, "raised": measured where the map
 * raises it, "profile": a ground way with a
 * hand deck profile), walls: Set
 * of the source keys of walls on a bridge, capsOf(feature): [start, end],
 * false at an end of a ground way that lies on a structure way's node, or
 * at a dead end (including a vehicle road continuing only as paths or
 * steps): its ribbon ends square there, geometry.mjs ribbonParts; turning:
 * Set of the "x,y" keys of the nodes tagged highway=turning_circle or
 * turning_loop, which the far levels round as capsOf does }.
 */
// onGround: map keys of structure ways a measurement shows on the ground
// along their whole length in the place (decks.mjs planDecks: no deck in
// the survey, the ground at road level): ground ways, listed by the build.
// between: its mirror, map keys of ground ways a measurement shows as one
// clean deck along their whole length between two decks (decks.mjs
// decksBetween): structure ways ("between"), listed by the build. They
// find no approach of their own (an approach runs onto a mapped bridge).
// raised: map keys of ways on a layer above 0, no outline round them, that a
// measurement shows up there (decks.mjs raisedMeasured): structure ways
// ("raised"), listed by the build.
// profiled: map keys of the ways with a hand deck profile in the world tree
// (deck-profile.mjs; docs/DECKS.md, A hand deck profile): a ground way among
// them is a structure way ("profile"), planned as a deck from its profile;
// applyDeckProfiles refuses it unless a deck on a higher layer lies over
// it. The one way to give a covered ground road its heights: permanent,
// marked hand input (the owner, 2026-12-09), as in tunnels.
// tubed: map keys of the tunnel ways a structure file's tube bears
// (structure-file.mjs tubeWays; docs/STRUCTURES.md, A tube): structure
// ways ("tube"), planned and drawn as decks, the tube their roadways'
// shell; any other tunnel way is not drawn ("tunnel").
export function findStructures(features, { onGround = new Set(), between = new Set(), raised = new Set(), profiled = new Set(), tubed = new Set() } = {}) {
  const outlines = features.filter((f) => f.tags.man_made === "bridge" && f.area).map((f) => ({ area: f.area, box: bounds(f.area) }));
  const highways = features.filter((f) => f.line && f.line.length >= 2 && f.tags.highway != null && f.tags.area !== "yes");
  const ways = new Map();
  const inBridge = new Map();
  const share = (f) => {
    if (!inBridge.has(f.source_key)) inBridge.set(f.source_key, shareInside(f.line, outlines));
    return inBridge.get(f.source_key);
  };
  for (const f of highways) {
    if (onGround.has(f.source_key)) continue;
    if (tagged(f.tags.bridge)) ways.set(f.source_key, "bridge");
    else if (tagged(f.tags.tunnel)) ways.set(f.source_key, tubed.has(f.source_key) ? "tube" : "tunnel");
    else if (Number(f.tags.layer) > 0 && share(f) >= 0.5) ways.set(f.source_key, "deck");
  }
  // The nodes of the structure ways, by position; approaches found until none is new.
  const nodes = new Set();
  const addNodes = (f) => f.line.forEach((p) => nodes.add(key(p)));
  for (const f of highways) if (ways.has(f.source_key)) addNodes(f);
  for (let found = true; found;) {
    found = false;
    for (const f of highways) {
      if (ways.has(f.source_key) || onGround.has(f.source_key) || !(nodes.has(key(f.line[0])) || nodes.has(key(f.line.at(-1))))) continue;
      if (share(f) < 0.5) continue;
      ways.set(f.source_key, "approach");
      addNodes(f);
      found = true;
    }
  }
  for (const f of highways) {
    if (!between.has(f.source_key) || ways.has(f.source_key)) continue;
    ways.set(f.source_key, "between");
    addNodes(f);
  }
  for (const f of highways) {
    if (!raised.has(f.source_key) || ways.has(f.source_key)) continue;
    ways.set(f.source_key, "raised");
    addNodes(f);
  }
  for (const f of highways) {
    if (!profiled.has(f.source_key) || ways.has(f.source_key)) continue;
    ways.set(f.source_key, "profile");
    addNodes(f);
  }
  const walls = new Set(features
    .filter((f) => f.line && f.line.length >= 2 && WALLS.has(f.tags.barrier) && (tagged(f.tags.bridge) || shareInside(f.line, outlines) >= 0.5))
    .map((f) => f.source_key));
  // A ground way's end is round at a junction (for a vehicle road, a
  // vehicle junction) unless the node belongs to a structure. A dead
  // end ends square at its node, where the map ends the
  // road (with a round cap the field held the road's height half its width
  // past the end, up a wall or bank the road meets there: a real place,
  // 2026-12-03, ground 2 to 5.5 m off the survey past a dozen ends). An
  // end the map marks as a turning circle or loop (a point tagged so on its
  // node) ends round too: the map says the road ends round there.
  const turning = new Set(features.filter((f) => f.point && TURNING.has(f.tags.highway)).map((f) => key(f.point)));
  const { round } = roadJunctions(highways.map(f => ({ line: f.line, vehicle: isVehicle(f) })), turning);
  const capsOf = (f) => (!f.line || ways.has(f.source_key) ? [true, true] :
    [f.line[0], f.line.at(-1)].map(p => !nodes.has(key(p)) && round(p, isVehicle(f))));
  return { ways, walls, capsOf, turning };
}
