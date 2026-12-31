// One map-derived plan per inferred building, independent of all tenants.
// Coordinates use the directed street edge as the horizontal axis, with
// positive depth pointing into the building.
import { difference, intersect } from "./booleans.mjs";
import { business, seedOf, validFittings } from "./businesses.mjs";
import { orient, signedRingArea } from "./geometry.mjs";
import { FLAGS, headingUnits } from "./street-objects.mjs";
import { FACADE } from "./structure-models.mjs";
import { triangulate } from "./tile-meshes.mjs";
import { round3 } from "./util.mjs";
export { tenantsIn } from "./businesses.mjs";

// Structures without storeys or windows, by the map's building value.
const NO_FRONT = new Set(["roof", "carport", "canopy", "gazebo", "shelter", "picnic_shelter", "pagoda", "tent", "tower", "water_tower", "silo", "grain_silo", "tank", "storage_tank", "chimney", "cooling_tower", "lighthouse", "windmill", "city_gate", "wall", "gasometer", "digester", "cistern", "bunker",
  "container", "greenhouse", "glasshouse", "garage", "garages", "shed", "hut", "barn", "transformer_tower", "bridge", "stadium", "grandstand", "ship", "barge", "houseboat", "construction", "ruins"]);

/** Whether the map's tags leave room for a guessed front. */
export const mayHaveFront = (tags) => !NO_FRONT.has(tags.building) && !tags.man_made;

const styles = ["victorian", "edwardian", "modern", "commercial", "deco", "classical", "timber"];
const mappedStyles = new Map([
  ["art_deco", "deco"],
  ["streamline_moderne", "deco"],
  ["beaux_arts", "classical"],
  ["italianate", "classical"],
  ["classical_revival", "classical"],
  ["neo_classical", "classical"],
  ["neoclassical", "classical"],
  ["renaissance_revival", "classical"],
  ["queen_anne", "victorian"],
  ["board_and_batten", "timber"],
  ["second_empire", "victorian"],
  ["international_style", "modern"],
  ["modernist", "modern"],
  ["modernism", "modern"],
]);
const MIN_SHOP = 2.4; // a narrow door, one display and the piers
const MIN_STOREY = 2.4;
const MIN_ENTRY = 1.06;
const MIN_PANE = 0.52;
const FLUSH = 0.26; // a tight turn with no room for a full recessed entrance
const SHALLOW = 0.48;
const RECESS = 1.35; // furthest point of the Blender window well
// These are guesses even when the construction year is mapped. A tenant's
// own opening date never dates the structure that contains it.
function architecture(tags, floors, seed, width, height, material, deck) {
  for (const value of [tags["building:architecture"], tags["building:style"], tags.architecture]) {
    for (const name of (value ?? "").split(";")) {
      const key = name
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/gu, "_");
      if (styles.includes(key)) return key;
      if (mappedStyles.has(key)) return mappedStyles.get(key);
    }
  }
  // Small buildings on a common deck often share weatherboard cladding.
  // An explicit architectural style or a conflicting material takes priority.
  if (
    floors <= 3 &&
    (material === "board_and_batten" || (deck && (!material || ["wood", "timber", "weatherboard"].includes(material))))
  )
    return "timber";
  if (floors === 1) return "commercial";
  const date = tags["building:year"] ?? (!business(tags) ? tags.start_date : undefined);
  const year = Number(/^(\d{4})(?:-|$)/u.exec(date)?.[1]);
  if (year >= 1950 || ["glass", "metal", "steel"].includes(material)) return "modern";
  if (year >= 1921 && year < 1950) return "commercial";
  if (floors >= 6 && (year < 1921 || ["limestone", "stone", "sandstone", "granite"].includes(material)))
    return "classical";
  if (year >= 1902 && year <= 1920) return "edwardian";
  if (year >= 1840 && year <= 1901) return "victorian";
  if (floors > 5) {
    if (["brick", "bricks"].includes(material)) return "commercial";
    if (floors >= 16) return "modern";
    // Broad, high-ceilinged mid-rise blocks can be older masonry. Keep a
    // mixture in the absence of construction or exterior material data.
    if (height / floors > 4.15 && width > 12) return ["classical", "modern", "commercial", "classical"][seed % 4];
    return ["modern", "commercial", "classical", "modern", "commercial", "modern", "deco", "modern"][seed % 8];
  }
  // A long, uninterrupted street wall rarely belongs to a narrow house
  // with an unbroken run of projecting bays.
  if (width >= 18) return ["commercial", "edwardian", "commercial", "modern"][seed % 4];
  return ["modern", "edwardian", "victorian", "modern"][seed % 4];
}

const between = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
const seedOK = (n) => Number.isInteger(n) && between(n, 0, 65535);
const keys = (o, names) => o && Object.keys(o).sort().join(",") === names;
const length = ([a, b], [x, y]) => Math.hypot(x - a, y - b);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// Match the player's integer cross products, including half-square-mm slivers.
// At ±512 m and at most 256 corners even the sum is exact in a JS number.
const millimetres = ([x, y]) => [Math.round(x * 1000), Math.round(y * 1000)];

function validOutline({ outline, holes, roof }) {
  if (
    !Array.isArray(outline) ||
    outline.length < 3 ||
    outline.length > 256 ||
    !outline.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => between(v, -512, 512))) ||
    !Array.isArray(holes) ||
    !holes.every((i, j) => Number.isInteger(i) && between(i, (holes[j - 1] ?? 0) + 3, outline.length - 3)) ||
    !Array.isArray(roof) ||
    !roof.length ||
    roof.length % 3 ||
    roof.length > (outline.length + 2 * holes.length - 2) * 3 ||
    !roof.every((i) => Number.isInteger(i) && i >= 0 && i < outline.length)
  )
    return false;
  const mm = outline.map(millimetres);
  let area = 0;
  for (let i = 0; i < roof.length; i += 3) {
    const twice = orient(mm[roof[i]], mm[roof[i + 1]], mm[roof[i + 2]]);
    if (twice <= 0) return false;
    area += twice;
  }
  let expected = 0;
  for (const [j, start] of [0, ...holes].entries()) {
    const ring = outline.slice(start, holes[j]);
    if (ring.some((p, i) => length(p, ring[(i + 1) % ring.length]) <= 0.001)) return false;
    const signed = 2 * signedRingArea(mm.slice(start, holes[j]));
    if (j ? signed >= 0 : signed <= 0) return false;
    expected += signed;
  }
  return area === expected;
}

function validTenant(t) {
  return (
    (keys(t, "family,name,seed,stock") ||
      (keys(t, "family,name,secondary,seed,stock") &&
        typeof t.secondary === "string" &&
        t.secondary.trim() &&
        typeof t.name === "string" &&
        t.name.trim())) &&
    typeof t.name === "string" &&
    seedOK(t.seed) &&
    validFittings(t)
  );
}

function validFront(f, front) {
  const displayKey = Object.hasOwn(front, "display") ? "display," : "";
  const galleryKey = Object.hasOwn(front, "gallery") ? "gallery," : "";
  if (!keys(front, "depth," + displayKey + "edge,end," + galleryKey + "grade,shops,start,suites")) return false;
  const { edge, start, end, grade, shops, suites, display, depth } = front;
  const n = f.holes[0] ?? f.outline.length;
  if (!Number.isInteger(edge) || !between(edge, 0, n - 1)) return false;
  const width = length(f.outline[edge], f.outline[(edge + 1) % n]);
  if (
    !between(start, 0, width) ||
    ![RECESS, SHALLOW, FLUSH].includes(depth) ||
    !between(end, start + (depth === RECESS ? MIN_SHOP : MIN_PANE) - 0.001, width + 0.002) ||
    !Array.isArray(grade) ||
    grade.length < 2 ||
    grade.length > 256 ||
    !grade.every((z) => between(z, -1.5, f.top - 2.45 + 1e-6)) ||
    !Array.isArray(shops) ||
    !Array.isArray(suites)
  )
    return false;
  if (galleryKey) {
    const g = front.gallery;
    if (!Array.isArray(g) || g.length !== 2 || !between(g[0], start, end) || !between(g[1], g[0] + 2 - 1e-6, end))
      return false;
  }
  if (Object.hasOwn(front, "display")) {
    if (
      shops.length ||
      suites.length ||
      !Array.isArray(display) ||
      display.length !== 2 ||
      !display.every((n) => Number.isInteger(n) && n >= 0) ||
      !f.fronts[display[0]]?.shops?.[display[1]]
    )
      return false;
  }
  const compact = end - start < MIN_SHOP - 0.001;
  if (compact && shops.length + Number(suites.length > 0) > 1) return false;
  const minimum = compact ? MIN_ENTRY : MIN_SHOP;
  let at = start;
  for (const shop of shops) {
    if (!keys(shop, "end,tenant") || !validTenant(shop.tenant) || !between(shop.end, at + minimum - 0.001, end))
      return false;
    at = shop.end;
  }
  if (!suites.length) return !shops.length || at === end;
  return (
    end - at >= minimum - 0.001 &&
    suites.every(
      (s) => keys(s, "level,tenant") && (s.level === null || Number.isFinite(s.level)) && validTenant(s.tenant),
    )
  );
}

function validVolume(v) {
  if (
    !keys(v, "bottom,fronts,holes,outline,roof,sides,top,windows") ||
    !between(v.bottom, -128, 512) ||
    !between(v.top, v.bottom + 0.01, 512) ||
    !validOutline(v) ||
    !Array.isArray(v.windows) ||
    !Array.isArray(v.sides) ||
    !Array.isArray(v.fronts)
  )
    return false;
  const n = v.holes[0] ?? v.outline.length;
  return (
    v.windows.every((k, i) => Number.isInteger(k) && between(k, (v.windows[i - 1] ?? -1) + 1, n - 1)) &&
    v.sides.every(
      (side, i) =>
        keys(side, "edge,foot") &&
        Number.isInteger(side.edge) &&
        between(side.edge, (v.sides[i - 1]?.edge ?? -1) + 1, n - 1) &&
        !v.windows.includes(side.edge) &&
        between(side.foot, 0, v.top),
    ) &&
    v.fronts.every(
      (front, i) =>
        v.bottom <= 0 &&
        validFront(v, front) &&
        v.windows.includes(front.edge) &&
        (!i || v.fronts[i - 1].edge < front.edge) &&
        Math.min(...front.grade) >= v.bottom,
    )
  );
}

export function checkFacade(f) {
  if (
    !keys(f, "block,cuteness,finish,floors,key,seed,style,volumes") ||
    typeof f.key !== "string" ||
    !/^[wr][1-9]\d*$/u.test(f.key) ||
    !styles.includes(f.style) ||
    !["auto", "brick", "chalk", "plaster", "slate"].includes(f.finish) ||
    !Number.isInteger(f.floors) ||
    !between(f.floors, 1, 128) ||
    !between(f.cuteness, 0, 1) ||
    !seedOK(f.block) ||
    !seedOK(f.seed) ||
    !Array.isArray(f.volumes) ||
    !between(f.volumes.length, 1, 128) ||
    !f.volumes.every(validVolume) ||
    !f.volumes.some((v) => v.fronts.length) ||
    f.volumes.reduce((n, v) => n + v.outline.length, 0) > 2048
  )
    throw Error("invalid runtime facade " + JSON.stringify(f));
}

function perimeter(outline, faces) {
  // Split at the actual ends of party runs before combining straight
  // walls. Even a long public face can have a neighbour at one end.
  const ring = outline.flatMap((p, i) => {
    const face = faces[i],
      q = outline[(i + 1) % outline.length],
      w = length(p, q);
    const cuts = [
      0,
      ...face.party.flatMap(({ from, to }) => [from, to]).filter((x) => x > 0.01 && x < w - 0.01),
      w,
    ].sort((a, b) => a - b);
    const starts = [0];
    for (const x of cuts.slice(1, -1)) if (x - starts.at(-1) > 0.01) starts.push(x);
    return starts.map((at, j) => {
      const mid = (at + (starts[j + 1] ?? w)) / 2;
      const party =
        face.party.some(({ from, to }) => from <= mid && to >= mid) || (face.kind === "party" && !face.party.length);
      const roads = face.streets ?? [];
      const beside = face.party.filter(({ from, to }) => from <= mid && to >= mid).map((p) => p.up_to_m);
      return {
        // How high its neighbours hide it. A wall within the building stays hidden.
        hidden: party && !beside.length ? Infinity : Math.max(0, ...beside),
        p: at === 0 ? p : p.map((v, k) => v + ((q[k] - v) * at) / w),
        party,
        side: face.kind === "side",
        street: !party && (face.kind === "street" || roads.length > 0),
        roads,
      };
    });
  });
  for (let i = ring.length - 1; i >= 0 && ring.length > 3; i--) {
    const a = ring[(i + ring.length - 1) % ring.length],
      b = ring[i],
      c = ring[(i + 1) % ring.length];
    if (
      a.street !== b.street ||
      a.side !== b.side ||
      a.party !== b.party ||
      length(a.p, c.p) <= Math.max(length(a.p, b.p), length(b.p, c.p)) ||
      Math.abs(orient(a.p, b.p, c.p)) > 0.02 * length(a.p, c.p)
    )
      continue;
    a.roads = [...new Set([...a.roads, ...b.roads])];
    a.hidden = Math.max(a.hidden, b.hidden);
    ring.splice(i, 1);
  }
  return axes(ring);
}

function axes(ring) {
  for (const [i, wall] of ring.entries()) {
    const [x, y] = wall.p,
      [u, v] = ring[(i + 1) % ring.length].p;
    const w = length([x, y], [u, v]),
      dx = (u - x) / w,
      dy = (v - y) / w;
    wall.width = w;
    wall.local = ([a, b]) => [(a - x) * dx + (b - y) * dy, (b - y) * dx - (a - x) * dy];
    wall.at = (s, depth = 0) => [x + s * dx - depth * dy, y + s * dy + depth * dx];
    wall.angle = Math.atan2(dy, dx);
  }
  return ring;
}

// On a hill the same public wall can be tall enough for a business
// at one end and below the sidewalk at the other. Split exactly where
// the clearance runs out. The rest stays solid, with no glazing below
// ground and no loss of the measured footprint.
function gradeSections(ring, grade, top, key) {
  const read = (wall, at) => {
    const h = round3(grade(...wall.at(at)));
    if (!Number.isFinite(h)) throw Error(key + ": invalid storefront grade");
    return h;
  };
  const fits = (z) => z >= -1.5 && z <= top - 2.45 + 1e-6;
  const sections = ring.flatMap((wall) => {
    if (!wall.street || wall.width < MIN_PANE) return [wall];
    const w = wall.width;
    const n = Math.max(2, Math.ceil(w / 1.5));
    let on = fits(read(wall, 0));
    const runs = [{ x: 0, on }];
    for (let j = 1; j <= n; j++) {
      let a = ((j - 1) * w) / n,
        b = (j * w) / n;
      const good = fits(read(wall, b));
      if (good !== on) {
        // Stay just inside the permitted range after rounding to mm.
        while (b - a > 0.001) {
          const m = (a + b) / 2;
          if (fits(read(wall, m)) === on) a = m;
          else b = m;
        }
        const x = clamp(on ? a - 0.002 : b + 0.002, 0, w);
        if (x - runs.at(-1).x < 0.01) runs.at(-1).on = good;
        else if (w - x >= 0.01) runs.push({ x, on: good });
        else if (!good) runs.at(-1).on = false;
        on = good;
      }
    }
    return runs.flatMap(({ x, on }, i) => {
      const length = (runs[i + 1]?.x ?? w) - x;
      const count = on ? Math.max(1, Math.ceil(length / 375)) : 1;
      return Array.from({ length: count }, (_, k) => {
        const start = x + (length * k) / count;
        const end = x + (length * (k + 1)) / count;
        const steps = Math.max(2, Math.ceil((end - start) / 1.5));
        const samples = on
          ? Array.from({ length: steps + 1 }, (_, j) => read(wall, start + ((end - start) * j) / steps))
          : [];
        return {
          p: wall.at(start),
          party: false,
          side: false,
          roads: wall.roads,
          street: on && samples.every(fits),
          samples,
        };
      });
    });
  });
  return axes(sections);
}

// Clip every other wall to the depth of an insert. Any part of it inside
// the strip shadows that interval of the shopfront. This handles real jogs
// and acute corners without a rectangular proxy sticking out of the lot.
function frontage(ring, i, courts, depth, gaps) {
  const edge = ring[i],
    w = edge.width;
  const minimum = depth === RECESS ? MIN_SHOP : MIN_PANE;
  if (!edge.street || w < minimum) return null;
  const intervals = gaps.slice();
  for (const loop of [ring, ...courts])
    for (const [j, other] of loop.entries()) {
      if (other === edge) continue;
      let [a, b] = edge.local(other.p),
        [c, d] = edge.local(loop[(j + 1) % loop.length].p);
      if (b > d) [a, b, c, d] = [c, d, a, b];
      if (d < 0.001 || b > depth) continue;
      const u = b < 0 ? a + ((c - a) * -b) / (d - b) : a;
      const v = d > depth ? c + ((a - c) * (d - depth)) / (d - b) : c;
      intervals.push([Math.min(u, v), Math.max(u, v)]);
      // Stop each recess at the angle bisector. Reserving a right-angle
      // corner at every small turn eats the entire width of a curved bay.
      if (!other.street || other.width < MIN_PANE) continue;
      const next = j === (i + 1) % ring.length;
      const previous = (j + 1) % ring.length === i;
      if (next || previous) {
        const along = next ? c - w : -c;
        const inset = (depth * d) / Math.max(0.001, other.width + along);
        intervals.push(next ? [w - inset, w] : [0, inset]);
      }
    }
  intervals.sort(([a], [b]) => a - b);
  let start = 0,
    end = 0,
    at = 0;
  for (const [a, b] of [...intervals, [w, w]]) {
    if (Math.min(a, w) - at > end - start) [start, end] = [at, Math.min(a, w)];
    at = Math.max(at, b);
  }
  return end - start >= minimum ? { start: round3(start), end: round3(end), depth } : null;
}

// Leave a continuous standing strip outside a doorway. Project any
// unsupported patches onto the same axis as the interior obstructions.
function deckGaps(deck, wall) {
  if (!deck || !wall.street) return [];
  const { width, at, local } = wall;
  const landing = [at(0, -0.9), at(width, -0.9), at(width), at(0)];
  return difference([[landing]], deck).map(([outline]) => {
    const xs = outline.map((p) => local(p)[0]);
    return [Math.min(...xs), Math.max(...xs)];
  });
}

// An upper gallery occupies only the part of a wall followed by a
// parallel, first-floor walk. Do not project transverse ramps or bridges.
// Depth in the wall frame is positive inward. The outline can include a
// covered gallery. In that case require a close, almost parallel walk for
// the entire segment. A path crossing deeper inside cannot add a railing.
function gallerySpan(wall, front, walks) {
  const spans = [];
  for (const line of walks) {
    let [a, b] = wall.local(line[0]);
    for (let j = 1; j < line.length; j++) {
      const [c, d] = wall.local(line[j]);
      const along = Math.abs(a - c),
        across = Math.abs(b - d);
      const limit = Math.max(b, d) <= 1.5 && across <= along * 0.2 ? 1.5 : -0.1;
      if (across <= along * 0.6 && Math.max(b, d) >= -3 && Math.min(b, d) <= limit) {
        const at = (y) => (b === d ? 0 : clamp((y - b) / (d - b), 0, 1));
        const u = b === d ? a : a + (c - a) * at(-3);
        const v = b === d ? c : a + (c - a) * at(limit);
        const lo = Math.max(front.start, Math.min(u, v)),
          hi = Math.min(front.end, Math.max(u, v));
        if (hi > lo) spans.push([lo, hi]);
      }
      a = c;
      b = d;
    }
  }
  const runs = [];
  for (const [lo, hi] of spans.sort(([a], [b]) => a - b)) {
    const current = runs.at(-1);
    if (current && lo <= current[1] + 0.05) current[1] = Math.max(current[1], hi);
    else runs.push([lo, hi]);
  }
  const best = runs.sort(([a, b], [c, d]) => d - c - (b - a))[0];
  return best && best[1] - best[0] >= 2 ? best.map((x) => round3(x)) : null;
}

function assign(stores, streets) {
  // Resolve mapped address evidence before geometric distance. A point
  // projected onto a party wall cannot put a door through its neighbour.
  const entrances = streets.filter(({ front }) => front.end - front.start >= MIN_ENTRY - 1e-6);
  if (!entrances.length) return false;
  const ranked = stores
    .map((store) => {
      const choices = entrances
        .map((street) => {
          const { wall, front, names } = street;
          const [x, y] = store.point ? wall.local(store.point) : [wall.width / 2, 0];
          const across = clamp(x, front.start, front.end);
          const distance = store.point ? Math.hypot(x - across, y) : -wall.width;
          const match = store.street && names.includes(store.street.toLowerCase());
          // Prefer a door with its own window. A short wall can still
          // take a door when the merchandise turns along adjacent panes.
          const cost = distance + (front.end - front.start < MIN_SHOP ? 8 : 0);
          return { street, across, match, cost };
        })
        .sort((a, b) => a.cost - b.cost);
      // A mapped address outranks surplus space on the wrong street.
      const matching = choices.filter((c) => c.match);
      const eligible = matching.length ? matching : choices;
      const priority = (eligible[1]?.cost ?? 1e5) - eligible[0].cost;
      const rank = store.ground ? 2 : store.tenant.family === "office" ? 0 : 1;
      return { store, choices: eligible, priority, rank };
    })
    .sort((a, b) => b.rank - a.rank || b.priority - a.priority);
  const capacity = ({ front }) => Math.max(1, Math.floor((front.end - front.start + 1e-6) / MIN_SHOP));
  for (const { store, choices } of ranked) {
    if (store.level !== 0) choices[0].street.front.suites.push({ level: store.level, tenant: store.tenant });
  }
  for (const { store, choices } of ranked) {
    if (store.level !== 0) continue;
    const choice = choices.find(
      ({ street }) => street.slots.length + Number(street.front.suites.length > 0) < capacity(street),
    );
    if (choice) {
      choice.street.slots.push({ across: choice.across, tenant: store.tenant });
      continue;
    }
    // Turn the least certain last shop into a shared entry. All its
    // occupants keep their own names and independent display choices.
    const { slots, front } = choices[0].street;
    if (!front.suites.length) front.suites.push({ level: 0, tenant: slots.pop().tenant });
    front.suites.push({ level: 0, tenant: store.tenant });
  }
  for (const { front, slots } of streets) {
    slots.sort((a, b) => a.across - b.across);
    const span = front.end - front.start;
    const lobby = front.suites.length ? Math.min(span - MIN_SHOP * slots.length, 3.6 + 0.16 * front.suites.length) : 0;
    const stop = round3(front.end - lobby);
    const min = stop - front.start >= slots.length * 3 ? 3 : Math.min(span, MIN_SHOP);
    let at = front.start;
    for (const [i, { across, tenant }] of slots.entries()) {
      const left = slots.length - i - 1;
      const boundary = left ? (across + slots[i + 1].across) / 2 : stop;
      const end = round3(clamp(boundary, at + min, stop - left * min));
      front.shops.push({ end, tenant });
      at = end;
    }
  }
  return true;
}

// A tenant owns exactly one doorway. Follow the wall each way to find
// its closest shop. Stop at a party wall, a rear yard or a shared lobby.
// A pair of indices reuses the tenant without a second map record.
function extendDisplays(fronts, ring, main) {
  const byWall = new Map(fronts.map((front, i) => [front.edge, i]));
  const n = ring.length;
  for (const front of fronts) {
    if (front.shops.length || front.suites.length) continue;
    let nearest = Infinity;
    for (const direction of [-1, 1]) {
      let gap = 0,
        distance = 0;
      for (let j = 1; j < n; j++) {
        const edge = (front.edge + direction * j + n) % n;
        const wall = ring[(edge + main) % n];
        const index = byWall.get(edge);
        const other = fronts[index];
        if (!other) {
          if (wall.party || (gap += wall.width) > 1.5) break;
        } else {
          if (other.shops.length) {
            if (distance < nearest) {
              nearest = distance;
              front.display = [index, direction === 1 ? 0 : other.shops.length - 1];
            }
            break;
          }
          if (other.suites.length) break;
        }
        distance += wall.width;
      }
    }
  }
}

// Map the described masonry or paint to the nearest finish in the shared kit:
// its brick is red, its chalk is white siding, its plaster smooth and light.
// Tenant paint and sign choices stay independent of the building.
export function describedFinish(wall) {
  if (!wall) return null;
  if (["black", "charcoal", "dark_grey", "blue_grey", "navy"].includes(wall.colour)) return "slate";
  const light = ["white", "light_grey", "cream"].includes(wall.colour);
  if (light && wall.material === "wood_siding") return "chalk";
  if (light) return "plaster";
  if (wall.material === "brick") return "brick";
  if (["beige", "tan", "taupe"].includes(wall.colour) || wall.material === "stone_terracotta") return "plaster";
  // Prefer a smooth finish to guessing brick or boards under coloured
  // render. The shared plaster is a lighter approximation of the paint.
  if (wall.material === "painted_smooth") return "plaster";
  return null;
}

const mappedMaterial = (tags) => (tags["building:facade:material"] ?? tags["building:material"])?.toLowerCase();

/** The finish of a storefront: of its described ground row, else as mapped,
 * else of the described walls above it. baseWall: shape-buildings.mjs shopBaseOf. */
export function facadeFinish(tags, baseWall) {
  const material = mappedMaterial(tags);
  const mapped = ["brick", "bricks"].includes(material)
    ? "brick"
    : ["wood", "timber", "weatherboard"].includes(material)
      ? "chalk"
      : ["plaster", "stucco", "stone", "limestone", "granite", "sandstone", "concrete"].includes(material)
        ? "plaster"
        : ["metal", "steel", "glass"].includes(material)
          ? "slate"
          : null;
  return describedFinish(baseWall) ?? mapped ?? describedFinish(baseWall?.above) ?? "auto";
}

// Match the shared kit's Wall::front, Wall::upstairs and Volume::joints.
// Fit the whole building at once, retaining each entry, shop and suite.
export function fitFacadeClearance(facade, position, heading, neighbours) {
  const { style, floors, volumes } = facade;
  const historic = style === "victorian" || style === "edwardian";
  const stone = style === "classical" || style === "deco";
  if (!neighbours?.length) return facade;
  const fronts = volumes.flatMap(v => v.fronts);
  const canOmit = fronts.length > 1 && fronts.every(f =>
    !f.shops.length && !f.suites.length && !f.display && !f.gallery);
  const hidden = new Set();
  if (!canOmit && !(historic || stone || style === "timber")) return facade;
  const [x, base, south] = position;
  const angle = heading * Math.PI / 32768;
  const c = Math.cos(angle), s = Math.sin(angle);
  const margin = 0.04; // rounded survey corners and quantized placement
  let fitted = style;
  for (const v of volumes) {
    const n = v.holes[0] ?? v.outline.length;
    const ring = axes(v.outline.slice(0, n).map(([i, j]) => ({ p: [x + i * c + j * s, -south - i * s + j * c] })));
    const publicEdges = new Set(v.fronts.map(f => f.edge));
    const joint = (i, j) => {
      if (!publicEdges.has(i) || !publicEdges.has(j)) return 0;
      const turn = ring[j].angle - ring[i].angle;
      return Math.max(0, Math.min(1, Math.sin(turn) / Math.max(0.001, 1 + Math.cos(turn))));
    };
    for (const front of v.fronts) {
      const { edge } = front;
      const { at, width } = ring[edge];
      const left = joint((edge + n - 1) % n, edge), right = joint(edge, (edge + 1) % n);
      function blocked(depth, bottom, corner = depth, inset = 0) {
        // A square end butts against the party wall. Allow the centimetre
        // seam from independently rounded footprints there, never on a bay.
        const pad = inset ? margin : -0.01;
        const start = inset - left * corner - pad, end = width - inset + right * corner + pad;
        const strip = [at(start), at(start, -depth - margin), at(end, -depth - margin), at(end)];
        return neighbours.some(other =>
          other.top_m > base + bottom && !(other.bottom_m >= base + v.top + margin) &&
          intersect([[strip]], [[other.outline, ...(other.courtyards ?? [])]]).length > 0);
      }
      const step = width / Math.max(1, Math.round(width / 3.4));
      // Even the shallow sash reaches 0.21 + 0.161 m. Where another
      // entrance is available, treat a blocked return as a party wall.
      if (canOmit && floors > 1 && blocked(0.371, 2.4, 0, step * 0.13)) hidden.add(front);
      if (fitted === "modern" || style === "commercial") continue;
      if (style === "timber") {
        if (blocked(0.632, v.top - 0.6, 0.6)) fitted = "modern";
        continue;
      }
      // Allow for the replacement belt on every wall, including corners.
      if (floors > 1 && blocked(0.373, 2.4, 0.32)) fitted = "modern";
      if (!historic || fitted !== style) continue;
      const inset = step * (0.5 - 1.75 * 0.88 / 3.36);
      const bay = 1.113 * (style === "victorian" ? 0.92 : 0.64);
      if (blocked(0.732, v.top - 0.46) ||
          (floors >= 2 && floors <= 7 && step >= 2.34 && blocked(bay, 2.4, 0, inset)))
        fitted = floors > 1 ? "deco" : "modern";
    }
  }
  if (hidden.size && hidden.size < fronts.length) {
    const walls = volumes.map(v => {
      const omitted = new Set(v.fronts.filter(f => hidden.has(f)).map(f => f.edge));
      return { ...v, fronts: v.fronts.filter(f => !hidden.has(f)), windows: v.windows.filter(i => !omitted.has(i)) };
    });
    return { ...facade, style: fitted, volumes: walls };
  }
  return fitted === style ? facade : { ...facade, style: fitted };
}

// Reserve an open stretch for an invented entrance. A close neighbour
// can block only part of a frontage. Reuse the party-wall cuts so grade,
// roof and window columns all follow the same split.
function entryFaces(outline, faces, neighbours, base, top) {
  if (!neighbours?.length || faces.filter(f => f.kind === "street" || f.streets?.length).length !== 1) return faces;
  const ring = axes(outline.map(p => ({ p })));
  return faces.map((face, i) => {
    if (face.kind !== "street" && !face.streets?.length) return face;
    const { at, local, width } = ring[i];
    const strip = [at(0), at(0, -0.42), at(width, -0.42), at(width)];
    const party = [...face.party];
    for (const other of neighbours) {
      if (other.top_m <= base || other.bottom_m >= base + top) continue;
      for (const [loop] of intersect([[strip]], [[other.outline, ...(other.courtyards ?? [])]])) {
        const along = loop.map(p => local(p)[0]);
        const start = Math.min(...along), end = Math.max(...along);
        if (end - start < 0.01) continue;
        party.push({ from: Math.max(0, start - 0.04), to: Math.min(width, end + 0.04), up_to_m: top });
      }
    }
    return { ...face, party };
  });
}

// The solids come from the same massing used for the land and clearance
// checks. Each mapped level change, passage ceiling and courtyard keeps
// its own local loop. Fit the tenants once across all grounded solids.
export function facadeFor(m, solids, tags, stores, grade, streetNames = new Map(), cuteness) {
  if (!grade || !between(solids.length, 1, 128)) return null;
  if (!stores.length && (!tags.building || !mayHaveFront(tags))) return null;
  const streets = [],
    pieces = [];
  for (const { outline, courtyards = [], faces, bottom, top } of solids) {
    if (!between(bottom, -128, 512) || !between(top, bottom + 0.01, 512) || !between(outline.length, 3, 256))
      return null;
    if (faces.length !== outline.length) throw Error(m.map_id + ": mismatched wall survey");
    const available = stores.length ? faces : entryFaces(outline, faces, m.neighbours, m.base.elevation_m, top);
    const walls = perimeter(outline, available);
    const ring = bottom <= 0 && top >= 2.45 ? gradeSections(walls, grade, top, m.map_id) : walls;
    const courts = courtyards.map((r) => (signedRingArea(r) < 0 ? r : [...r].reverse()).map((p) => ({ p })));
    const piece = { bottom, top, ring, courts, streets: [] };
    pieces.push(piece);
    if (bottom > 0 || top < 2.45) continue;
    for (const [i, wall] of ring.entries()) {
      const gaps = deckGaps(m.deck, wall);
      const full = frontage(ring, i, courts, RECESS, gaps);
      const shallow =
        !full || full.end - full.start < wall.width * 0.64 ? frontage(ring, i, courts, SHALLOW, gaps) : null;
      let span = shallow && (!full || shallow.end - shallow.start >= MIN_SHOP) ? shallow : full;
      if (!span || span.end - span.start < MIN_ENTRY) {
        const flush = frontage(ring, i, courts, FLUSH, gaps);
        if (flush && flush.end - flush.start >= MIN_ENTRY) span = flush;
      }
      if (!span) continue;
      const samples = wall.samples;
      const names = wall.roads.map((id) => streetNames.get(id)?.toLowerCase()).filter(Boolean);
      const street = { wall, names, slots: [], front: { edge: i, ...span, grade: samples, shops: [], suites: [] } };
      if (m.upperWalks?.length && (m.levels ?? 2) > 1 && top - Math.max(...samples) >= 5.25) {
        const gallery = gallerySpan(wall, street.front, m.upperWalks);
        if (gallery) street.front.gallery = gallery;
      }
      streets.push(street);
      piece.streets.push(street);
      if (!m.deck) piece.bottom = Math.min(piece.bottom, round3(Math.min(...samples) - 0.25));
    }
  }
  if (!assign(stores, streets)) return null;
  const [axis] = streets.map((s) => s.wall).sort((a, b) => b.width - a.width || a.p[0] - b.p[0] || a.p[1] - b.p[1]);
  const [x, y] = axis.at(axis.width / 2);
  const local = ({ p }) => {
    const [u, v] = axis.local(p);
    return [round3(u - axis.width / 2) || 0, round3(v) || 0];
  };
  const volumes = [];
  let vertices = 0;
  for (const { ring, courts, streets: localStreets, bottom, top } of pieces) {
    const main = Math.max(0, ring.indexOf(axis));
    const outside = [...ring.slice(main), ...ring.slice(0, main)];
    const loops = [outside, ...courts].map((loop) => loop.map(local));
    const outline = [],
      holes = [];
    for (const loop of loops) {
      if (outline.length) holes.push(outline.length);
      outline.push(...loop);
    }
    vertices += outline.length;
    if (vertices > 2048 || outline.length > 256 || outline.some((p) => p.some((x) => Math.abs(x) > 512))) return null;
    // Three corners on one line make a triangle without area, which covers nothing.
    const { roof: triangles } = triangulate(loops, m.map_id),
      corners = outline.map(millimetres),
      roof = [];
    for (let t = 0; t < triangles.length; t += 3) {
      const three = triangles.slice(t, t + 3);
      if (orient(...three.map((k) => corners[k])) !== 0) roof.push(...three);
    }
    const fronts = localStreets
      .map(({ front }) => ({ ...front, edge: (front.edge + ring.length - main) % ring.length }))
      .sort((a, b) => a.edge - b.edge);
    extendDisplays(fronts, ring, main);
    const windows = outside.flatMap((wall, i) =>
      wall.street || (bottom > 0 && wall.side && !wall.party && wall.width >= 1.2) ? [i] : [],
    );
    // The other walls have windows where they rise a storey above what stands beside them.
    const sides = outside.flatMap(({ hidden, width }, edge) =>
      windows.includes(edge) || width < 1.2 || !(hidden < top - MIN_STOREY) ? [] : [{ edge, foot: round3(hidden) }],
    );
    volumes.push({ outline, holes, roof, bottom, top, windows, sides, fronts });
  }
  const height = Math.max(...volumes.map((v) => v.top));
  const floors = clamp(m.levels ?? Math.round((height - 0.5) / 3.2), 1, 128);
  const seed = seedOf(m.map_id);
  const material = mappedMaterial(tags);
  const style = architecture(tags, floors, seed, axis.width, m.height?.m ?? height, material, m.deck);
  const facade = {
    key: m.map_id,
    // On an open street or cut map edge, use the name of the road
    // observed by the longest street wall, then the mapped way itself.
    block:
      m.block ?? seedOf("street/" + (streetNames.get(axis.roads[0])?.trim().toLowerCase() || axis.roads[0] || "open")),
    volumes,
    floors,
    seed,
    style,
    finish: facadeFinish(tags, m.baseWall),
    cuteness: cuteness ?? Math.round(100 * (seed / 65535) ** 5) / 100,
  };
  checkFacade(facade);
  const heading = headingUnits((-axis.angle * 180) / Math.PI);
  const position = [x, m.base.elevation_m, -y || 0];
  return {
    kind_index: FACADE.index,
    variant_index: 0,
    model_index: 0,
    scale: 1,
    flags: FLAGS.heading_guess | FLAGS.form_guess,
    heading,
    position,
    facade: fitFacadeClearance(facade, position, heading, m.neighbours),
  };
}
