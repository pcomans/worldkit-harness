// A place's public inventory of structures (docs/DECKS.md, The inventory of
// structures; docs/PLACE.md, structure_inventory): a recorded source the
// place's fetch step gets from the publisher's URL and pins by size and
// SHA-256 in sources.json (docs/FETCH.md), read by the build with its named
// reader, its records joined to the place's decks by one stated rule and
// listed per drawn deck. It draws nothing: what the inventory says is
// listed beside what the build draws, never used for it.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { structureWidth } from "./classify.mjs";
import { CARRY_TURN_DEG } from "./decks.mjs";
import { NBI_READER, NBI_SOURCE, readNbiDelimited, structureTypeText } from "./nbi.mjs";
import { fileDigest } from "./file-inventory.mjs";
import { invariant, round3 } from "./util.mjs";

// The readers of inventories, by name: what a place's structure_inventory
// may name. Each reads one publisher's published format.
export const INVENTORY_READERS = Object.freeze({
  [NBI_READER]: { read: readNbiDelimited, source: NBI_SOURCE },
});

const PLACE_FIELDS = ["reader", "url", "file"];
const PIN_FIELDS = ["reader", "url", "file", "bytes", "sha256"];

// place.structure_inventory (docs/PLACE.md): { reader, url, file }, the
// reader one of INVENTORY_READERS, the URL an https URL on its publisher's
// host, the file a path relative to the place file. Throws naming what is
// wrong.
export function checkInventoryField(value) {
  invariant(value != null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join() === [...PLACE_FIELDS].sort().join(), `place.structure_inventory needs exactly the fields ${PLACE_FIELDS.join(", ")}`);
  const reader = INVENTORY_READERS[value.reader];
  invariant(reader, `place.structure_inventory.reader "${value.reader}" is no reader the harness has (${Object.keys(INVENTORY_READERS).join(", ")})`);
  let url;
  try {
    url = new URL(value.url);
  } catch {
    throw new Error(`place.structure_inventory.url is not a URL: ${value.url}`);
  }
  invariant(url.protocol === "https:" && reader.source.hosts.includes(url.host), `place.structure_inventory.url must be an https URL on ${reader.source.hosts.join(" or ")}, the publisher whose format and licence the reader ${value.reader} knows: ${value.url}`);
  invariant(typeof value.file === "string" && value.file !== "", "place.structure_inventory.file must be the inventory file's path, relative to the place file");
}

/**
 * The pin a place's sources.json records (docs/FETCH.md, A public
 * inventory of structures): { reader, url, file (from the place's
 * folder), bytes, sha256, ... }, or null when it records none. A record
 * missing a field of the pin is refused.
 */
export function recordedInventory(sources, where = "sources.json") {
  const pin = sources?.structure_inventory;
  if (pin == null) return null;
  const missing = PIN_FIELDS.filter((key) => pin[key] == null || pin[key] === "");
  invariant(missing.length === 0, `${where} records a structure_inventory without ${missing.join(", ")}: it pins nothing`);
  invariant(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && /^[0-9a-f]{64}$/u.test(pin.sha256), `${where}'s structure_inventory: bytes must be a positive whole number and sha256 64 lower-case hex digits`);
  return pin;
}

/**
 * The place's inventory, read at its pin: the place file's folder's
 * sources.json must pin the place's structure_inventory (its reader, URL
 * and file), and the file must have the pinned size and SHA-256, or the
 * build is refused, naming the file and both pins. Returns { pin, source,
 * records, unplaced }.
 */
export function readPlaceInventory(place, placePath) {
  const given = place.structure_inventory;
  const placeDir = dirname(resolve(placePath));
  const sourcesPath = join(placeDir, "sources.json");
  const fetchIt = "fetch it (tools/fetch_place.mjs; a new file is pinned only on request: --latest-inventory)";
  invariant(existsSync(sourcesPath), `the place states a structure_inventory, but ${sourcesPath} does not exist: ${fetchIt}`);
  let sources;
  try {
    sources = JSON.parse(readFileSync(sourcesPath, "utf8"));
  } catch (error) {
    throw new Error(`${sourcesPath} cannot be read: ${error.message}`, { cause: error });
  }
  const pin = recordedInventory(sources, sourcesPath);
  invariant(pin, `${sourcesPath} pins no structure_inventory: ${fetchIt}`);
  for (const key of ["reader", "url"]) invariant(pin[key] === given[key], `${sourcesPath}'s structure_inventory pins ${pin[key]}, the place states ${given[key]} (${key}): ${fetchIt}`);
  invariant(resolve(placeDir, pin.file) === resolve(given.file), `${sourcesPath}'s structure_inventory pins the file ${pin.file}, the place states ${relative(placeDir, given.file)}: ${fetchIt}`);
  invariant(existsSync(given.file), `the inventory file ${given.file} does not exist: ${fetchIt}`);
  const bytes = statSync(given.file).size;
  const sha256 = fileDigest(given.file);
  invariant(bytes === pin.bytes && sha256 === pin.sha256, `the inventory file ${given.file} has SHA-256 ${sha256} (${bytes} bytes), the place's sources.json pins ${pin.sha256} (${pin.bytes} bytes): not the file fetched; fetch it again (tools/fetch_place.mjs)`);
  const reader = INVENTORY_READERS[given.reader];
  const { records, unplaced } = reader.read(given.file);
  return { pin, source: reader.source, records, unplaced };
}

// The matching rule (docs/DECKS.md, The inventory of structures). A
// record is matched only when one run of decks lies within INVENTORY_NEAR_M
// of its point and no other run lies within the nearest's distance and the
// margin: AMBIGUITY_MARGIN_M or half the record's deck width (Item 52),
// whichever is larger (a deck that close may be the record's, or carried
// on its deck: a street and its sidewalks). Two or more runs so near: the
// record is listed as ambiguous, given to none, whichever's length fits.
// The near distance and the margin, how they were chosen and what they
// were tried on: docs/DECKS.md, The inventory of structures.
export const INVENTORY_NEAR_M = 15;
export const AMBIGUITY_MARGIN_M = 8;
// A record's structure length (Item 49) is compatible with a run of decks
// (the ways the map splits end to end) at least that long, less the larger
// of these: the map draws a bridge's ends where its mappers saw them.
export const LENGTH_TOLERANCE_SHARE = 0.2;
export const LENGTH_TOLERANCE_M = 10;
// A way overlapping the stretch a record covers by more than this is on it.
export const OVERLAP_M = 1;
// The drawn width against the inventory's deck width (Item 52): listed
// when it differs by more than this share of the inventory's.
export const WIDTH_TOLERANCE_SHARE = 0.2;

const nodeKey = (p) => `${p[0]},${p[1]}`;
const angleDeg = (a, b) => {
  const dot = a[0] * b[0] + a[1] * b[1];
  const n = Math.hypot(...a) * Math.hypot(...b);
  return n === 0 ? 180 : (Math.acos(Math.max(-1, Math.min(1, dot / n))) * 180) / Math.PI;
};
const minus = (a, b) => [a[0] - b[0], a[1] - b[1]];

// The nearest point of a polyline: { distance, along } (along from its first point).
function footOn(point, line) {
  let best = { distance: Infinity, along: 0 };
  let start = 0;
  for (let k = 1; k < line.length; k += 1) {
    const [a, b] = [line[k - 1], line[k]];
    const d = minus(b, a);
    const length = Math.hypot(...d);
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * d[0] + (point[1] - a[1]) * d[1]) / (length * length)));
    const distance = Math.hypot(point[0] - a[0] - t * d[0], point[1] - a[1] - t * d[1]);
    if (distance < best.distance) best = { distance, along: start + t * length };
    start += length;
  }
  return best;
}
const lengthOf = (line) => line.slice(1).reduce((sum, p, k) => sum + Math.hypot(...minus(p, line[k])), 0);

/**
 * The runs of decks: ways the map splits end to end (a node that is an end
 * of exactly two deck ways and lies on no other, the two running on within
 * CARRY_TURN_DEG), each a chain [{ key, from, to (metres along the run),
 * reversed }], its length and why it ends at each end (`ends`: no deck
 * way on, a fork or a merge, a turn sharper than CARRY_TURN_DEG).
 */
export function deckRuns(decks) {
  const onNode = new Map();
  const endsAt = new Map();
  for (const d of decks) {
    for (const p of d.line) {
      const k = nodeKey(p);
      if (!onNode.has(k)) onNode.set(k, new Set());
      onNode.get(k).add(d.key);
    }
    for (const end of [0, 1]) {
      const k = nodeKey(end ? d.line.at(-1) : d.line[0]);
      if (!endsAt.has(k)) endsAt.set(k, []);
      endsAt.get(k).push({ d, end });
    }
  }
  // Inward direction at an end (into the way) and outward (out of it).
  const outward = ({ d, end }) => (end ? minus(d.line.at(-1), d.line.at(-2)) : minus(d.line[0], d.line[1]));
  const next = new Map(); // `${key}:${end}` -> { d, end } of the way it splits into there
  const stops = new Map(); // `${key}:${end}` -> why a run ends at that end
  for (const [k, list] of endsAt) {
    const ways = onNode.get(k).size;
    let why = null;
    if (ways === 1) why = list.length === 1 ? "no other deck way meets its end" : "its way closes on itself";
    else if (ways > 2) why = `${ways} deck ways meet at its end (a fork or a merge)`;
    else if (list.length !== 2) why = "another deck way passes through its end (a fork or a merge)";
    else {
      const [a, b] = list;
      // a arrives along outward(a); b leaves along -outward(b).
      const turn = angleDeg(outward(a), minus([0, 0], outward(b)));
      if (turn >= CARRY_TURN_DEG) why = `a turn of ${Math.round(turn)}° at its end, sharper than ${CARRY_TURN_DEG}°`;
      else {
        next.set(`${a.d.key}:${a.end}`, b);
        next.set(`${b.d.key}:${b.end}`, a);
      }
    }
    if (why) for (const e of list) stops.set(`${e.d.key}:${e.end}`, why);
  }
  const done = new Set();
  const runs = [];
  const walk = (start) => {
    // From `start` (a way and the end it is entered at), on through splits.
    const chain = [];
    let at = start;
    let last = null;
    let from = 0;
    while (at && !done.has(at.d.key)) {
      done.add(at.d.key);
      const length = lengthOf(at.d.line);
      chain.push({ key: at.d.key, d: at.d, from, to: from + length, reversed: at.end === 1 });
      from += length;
      last = at;
      at = next.get(`${at.d.key}:${1 - at.end}`);
    }
    // Why it ends at each end (a ring: no end).
    const ends = at ? [] : [stops.get(`${start.d.key}:${start.end}`), stops.get(`${last.d.key}:${1 - last.end}`)];
    runs.push({ ways: chain, length: from, ends });
  };
  // Start at an end that splits into nothing, so a chain is walked whole; rings last.
  for (const d of decks) {
    if (done.has(d.key)) continue;
    if (!next.has(`${d.key}:0`)) walk({ d, end: 0 });
    else if (!next.has(`${d.key}:1`)) walk({ d, end: 1 });
  }
  for (const d of decks) if (!done.has(d.key)) walk({ d, end: 0 });
  return runs;
}

// What a record covers of a run whose way `foot` holds the nearest point
// `s` metres along it: the whole run when its length is within the
// tolerance of the structure's; else the stretch every placing of the
// structure (L metres, holding the point, inside the run) shares, and the
// foot's way always (the point lies on the structure); `may_cover` the
// ways only some placing reaches. null when the run is shorter than the
// structure past the tolerance.
function coverOf(run, foot, s, L) {
  const tolerance = Math.max(LENGTH_TOLERANCE_M, LENGTH_TOLERANCE_SHARE * L);
  if (run.length < L - tolerance) return null;
  if (run.length <= L + tolerance) return { ways: run.ways.map((w) => w.key), may_cover: [], whole_run: true };
  const aMin = Math.max(0, s - L);
  const aMax = Math.min(s, run.length - L);
  const overlaps = (w, lo, hi) => Math.min(w.to, hi) - Math.max(w.from, lo) > OVERLAP_M;
  const ways = run.ways.filter((w) => w.key === foot || overlaps(w, aMax, aMin + L)).map((w) => w.key);
  return { ways, may_cover: run.ways.filter((w) => !ways.includes(w.key) && overlaps(w, aMin, aMax + L)).map((w) => w.key), whole_run: false };
}

/**
 * Joins inventory records to deck ways by the rule above. decks: [{ key,
 * line (plan metres), drawn, ... }] (every structure way the build treats
 * as a deck, drawn or not); records: a reader's (lon, lat); inPlace(p):
 * the place's outline; placeBox: its bounds (geometry.mjs bounds). A
 * record is listed when its point lies in the place or near a deck; it is
 * matched (one run of decks near it, of a compatible length), ambiguous
 * (two runs or more within the margin: listed with each and whether its
 * length fits, given to none) or unmatched (none near, one too short, or no
 * structure length: with why, and the nearest deck). Returns { matched, ambiguous,
 * unmatched, outside (records not listed), decks: Map key -> { records:
 * [{ id, distance_m, along_m (from the point's foot along the run to the
 * way), and the inventory's widths, length, spans, types and years }],
 * ambiguous: [id], may_cover: [id] } }.
 */
export function matchInventory({ records, decks, projection, inPlace, placeBox }) {
  const runs = deckRuns(decks);
  const runOf = new Map(runs.flatMap((run) => run.ways.map((w) => [w.key, run])));
  const box = decks.length ? decks.flatMap((d) => d.line).reduce((b, p) => ({ min_x: Math.min(b.min_x, p[0]), min_y: Math.min(b.min_y, p[1]), max_x: Math.max(b.max_x, p[0]), max_y: Math.max(b.max_y, p[1]) }), { min_x: Infinity, min_y: Infinity, max_x: -Infinity, max_y: -Infinity }) : null;
  invariant(["min_x", "min_y", "max_x", "max_y"].every((k) => Number.isFinite(placeBox?.[k])), "matchInventory: placeBox is the place's bounds (geometry.mjs bounds: min_x, min_y, max_x, max_y)");
  const near = (p, b, m) => b != null && p[0] >= b.min_x - m && p[0] <= b.max_x + m && p[1] >= b.min_y - m && p[1] <= b.max_y + m;
  const perDeck = new Map(decks.map((d) => [d.key, { records: [], ambiguous: [], may_cover: [] }]));
  const out = { matched: [], ambiguous: [], unmatched: [], outside: 0, decks: perDeck };
  for (const r of records) {
    const p = projection.toPlan([r.lon, r.lat]);
    const here = near(p, placeBox, 0) && inPlace(p);
    if (!here && !near(p, box, INVENTORY_NEAR_M)) {
      out.outside += 1;
      continue;
    }
    // Every deck's nearest point; each run by its nearest way.
    const feet = decks.map((d) => ({ d, ...footOn(p, d.line) })).sort((a, b) => a.distance - b.distance || (a.d.key < b.d.key ? -1 : 1));
    const nearest = feet.length ? { way: feet[0].d.key, distance_m: round3(feet[0].distance) } : null;
    // The runs within the margin of the nearest, when that lies within the near distance.
    const reach = nearest && feet[0].distance <= INVENTORY_NEAR_M ? feet[0].distance + Math.max(AMBIGUITY_MARGIN_M, (r.deck_width_m ?? 0) / 2) : -1;
    const nearRuns = new Map();
    for (const f of feet) {
      if (f.distance > reach) break;
      const run = runOf.get(f.d.key);
      if (nearRuns.has(run)) continue;
      const w = run.ways.find((x) => x.key === f.d.key);
      nearRuns.set(run, { foot: f.d.key, distance: f.distance, s: w.reversed ? w.to - f.along : w.from + f.along });
    }
    if (!here && nearRuns.size === 0) {
      out.outside += 1;
      continue;
    }
    const L = r.structure_length_m;
    if (nearRuns.size === 0) {
      out.unmatched.push({ id: r.id, why: nearest ? `no deck within ${INVENTORY_NEAR_M} m (the nearest, ${nearest.way}, ${nearest.distance_m} m away)` : "the place has no deck", nearest });
      continue;
    }
    if (!(L > 0)) {
      out.unmatched.push({ id: r.id, why: "it gives no structure length (Item 49): its extent along a deck is not known", nearest });
      continue;
    }
    const judged = [...nearRuns].map(([run, n]) => ({ run, ...n, cover: coverOf(run, n.foot, n.s, L) }));
    const short = (f) => `${f.foot}: its run of decks is ${round3(f.run.length)} m, the structure ${L} m (the run ends where ${[...new Set(f.run.ends)].join("; and where ") || "it closes on itself"})`;
    // Two runs within the margin: ambiguous, whichever fits; never given to the one that does.
    if (judged.length > 1) {
      out.ambiguous.push({ id: r.id, candidates: judged.map((f) => ({ ways: f.run.ways.map((w) => w.key), near_way: f.foot, distance_m: round3(f.distance), run_m: round3(f.run.length), fits: f.cover != null, ...(f.cover ? {} : { why: short(f) }) })) });
      for (const f of judged) for (const w of f.run.ways) perDeck.get(w.key).ambiguous.push(r.id);
      continue;
    }
    const fits = judged.filter((f) => f.cover);
    if (fits.length === 0) {
      out.unmatched.push({ id: r.id, why: `the deck near it is too short: ${short(judged[0])}`, nearest });
      continue;
    }
    const [f] = fits;
    const footWay = f.run.ways.find((w) => w.key === f.foot);
    for (const key of f.cover.ways) {
      const w = f.run.ways.find((x) => x.key === key);
      const along = key === f.foot ? 0 : Math.max(0, w.from - f.s, f.s - w.to);
      perDeck.get(key).records.push({ id: r.id, distance_m: round3(f.distance), along_m: round3(along), ...deckFacts(r) });
    }
    for (const key of f.cover.may_cover) perDeck.get(key).may_cover.push(r.id);
    out.matched.push({ id: r.id, ways: f.cover.ways, may_cover: f.cover.may_cover, near_way: footWay.key, distance_m: round3(f.distance), along_run_m: round3(f.s), run_m: round3(f.run.length), whole_run: f.cover.whole_run });
  }
  return out;
}

/**
 * The drawn decks whose drawn width differs from a matched record's deck
 * width (Item 52) by more than WIDTH_TOLERANCE_SHARE of it: [{ deck,
 * record, drawn_width_m, drawn_width_from, inventory_deck_width_m,
 * inventory_roadway_width_m, difference_m (drawn less the inventory's),
 * drawn_share (drawn over the inventory's) }], by deck and record.
 */
export function widthDisagreements(result, decks) {
  const list = [];
  for (const d of decks.filter((x) => x.drawn)) {
    for (const r of result.decks.get(d.key)?.records ?? []) {
      const inventory = r.deck_width_m;
      if (inventory == null || Math.abs(d.width_m - inventory) <= WIDTH_TOLERANCE_SHARE * inventory) continue;
      list.push({ deck: d.key, record: r.id, drawn_width_m: d.width_m, drawn_width_from: d.width_from, inventory_deck_width_m: inventory, inventory_roadway_width_m: r.roadway_width_m, difference_m: round3(d.width_m - inventory), drawn_share: round3(d.width_m / inventory) });
    }
  }
  return list;
}

// What the inventory says of a record's structure, as a deck lists it.
const deckFacts = (r) => ({
  deck_width_m: r.deck_width_m, roadway_width_m: r.roadway_width_m, structure_length_m: r.structure_length_m,
  main_spans: r.main_spans, approach_spans: r.approach_spans, max_span_m: r.max_span_m,
  main_type: `${r.main.kind}${r.main.type} ${structureTypeText(r.main)}`, approach_type: `${r.approach.kind}${r.approach.type} ${structureTypeText(r.approach)}`,
  year_built: r.year_built, year_reconstructed: r.year_reconstructed,
});
// A record as todo.json lists it.
export const recordFacts = (r) => ({
  id: r.id, facility_carried: r.facility_carried, features_intersected: r.features_intersected, at: [Number(r.lon.toFixed(7)), Number(r.lat.toFixed(7))],
  ...deckFacts(r), lanes_on: r.lanes_on, service_on: r.service_on, parallel: r.parallel,
});

/**
 * The inventory against the build's decks, for todo.json and the console
 * (docs/DECKS.md, The inventory of structures). inventory: readPlaceInventory's;
 * deckList: decks.mjs deckWays (every structure way that is a deck); plans:
 * planDecks' decks (their status and drawn width). Lists, per drawn deck
 * (status measured or guess), the records matched to it (with the
 * inventory's widths, length, spans, types and years), those it is a
 * candidate of (ambiguous) or may be covered by, and the width it draws
 * and where that comes from; every record listed (matched, ambiguous,
 * unmatched); the widths drawn against the inventory's past the tolerance.
 * Returns { listed, lines }.
 */
export function listInventory({ inventory, deckList, plans, projection, inPlace, placeBox }) {
  const planOf = new Map(plans.map((p) => [p.key, p]));
  const decks = deckList.map((d) => {
    const plan = planOf.get(d.key);
    const drawn = plan?.status === "measured" || plan?.status === "guess";
    let from = null;
    if (drawn) {
      const width = structureWidth(d.feature.tags);
      invariant(width?.width_m === plan.width_m, `deck ${d.key}: drawn ${plan.width_m} m wide, but its road's width reads ${width?.width_m} m: the width's rule is not the one classify.mjs draws by`);
      from = width.from;
    }
    return { key: d.key, line: d.feature.line, drawn, highway: d.feature.tags.highway ?? null, name: d.feature.tags.name ?? null, width_m: plan?.width_m ?? d.width_m, width_from: from };
  });
  const result = matchInventory({ records: inventory.records, decks, projection, inPlace, placeBox });
  const byId = new Map(inventory.records.map((r) => [r.id, r]));
  const drawnDecks = decks.filter((d) => d.drawn);
  const per = drawnDecks.map((d) => ({ key: d.key, highway: d.highway, name: d.name, drawn_width_m: d.width_m, drawn_width_from: d.width_from, ...result.decks.get(d.key) }));
  const widths = widthDisagreements(result, decks);
  const counts = {
    records_in_file: inventory.records.length + inventory.unplaced.length, unplaced: inventory.unplaced.length,
    listed: result.matched.length + result.ambiguous.length + result.unmatched.length, matched: result.matched.length, ambiguous: result.ambiguous.length, unmatched: result.unmatched.length,
    drawn_decks: per.length, drawn_with_record: per.filter((d) => d.records.length).length,
    drawn_only_ambiguous: per.filter((d) => !d.records.length && d.ambiguous.length).length,
    drawn_without: per.filter((d) => !d.records.length && !d.ambiguous.length).length,
    width_disagrees: widths.length, width_disagrees_decks: new Set(widths.map((w) => w.deck)).size,
  };
  const { pin, source } = inventory;
  const listed = {
    source: { reader: pin.reader, publisher: source.publisher, url: pin.url, file: pin.file, bytes: pin.bytes, sha256: pin.sha256, fetched_at: pin.fetched_at ?? null, licence: source.licence, credit: source.credit },
    rule: { near_m: INVENTORY_NEAR_M, ambiguity_margin_m: AMBIGUITY_MARGIN_M, length_tolerance_share: LENGTH_TOLERANCE_SHARE, length_tolerance_m: LENGTH_TOLERANCE_M, overlap_m: OVERLAP_M, width_tolerance_share: WIDTH_TOLERANCE_SHARE },
    counts,
    decks: per,
    records: {
      matched: result.matched.map((m) => ({ ...m, ...recordFacts(byId.get(m.id)) })),
      ambiguous: result.ambiguous.map((a) => ({ ...a, ...recordFacts(byId.get(a.id)) })),
      unmatched: result.unmatched.map((u) => ({ ...u, ...recordFacts(byId.get(u.id)) })),
    },
    unplaced: inventory.unplaced,
    width_disagrees: widths,
  };
  const lines = [
    `structure inventory (todo.json structure_inventory; ${pin.reader}, ${pin.file}, pinned SHA-256 ${pin.sha256.slice(0, 12)}…; draws nothing): ${counts.records_in_file} records in the file (${counts.unplaced} with no position); ${counts.listed} in the place or near a deck: ${counts.matched} matched, ${counts.ambiguous} AMBIGUOUS (listed, given to no deck), ${counts.unmatched} unmatched; of ${counts.drawn_decks} drawn decks ${counts.drawn_with_record} with a record, ${counts.drawn_only_ambiguous} only ambiguous, ${counts.drawn_without} with none; ${counts.width_disagrees} drawn widths off the inventory's by more than ${WIDTH_TOLERANCE_SHARE * 100} % on ${counts.width_disagrees_decks} decks`,
    ...widths.map((w) => `  deck ${w.deck} drawn ${w.drawn_width_m} m wide (${w.drawn_width_from}), the inventory's ${w.record} deck ${w.inventory_deck_width_m} m (roadway ${w.inventory_roadway_width_m} m)`),
    ...result.ambiguous.map((a) => `  inventory record ${a.id} (${byId.get(a.id).facility_carried}) AMBIGUOUS: ${a.candidates.map((c) => `${c.ways.join(" ")} ${c.distance_m} m off${c.fits ? "" : ", too short"}`).join("; ")}`),
  ];
  return { listed, lines };
}
