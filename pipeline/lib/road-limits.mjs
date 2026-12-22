// Road-design limits by road class (docs/DRIVE-CHECK.md, Limits): what the
// drive check holds a drawn road to, and what the deck profile aims at.
// Every number is a named constant with its source, checked 2026-11-17:
//  - [GRADES] TxDOT Roadway Design Manual 4.8.1, Table 4-11 Maximum Grades
//    (urban; rolling terrain; each row's first, largest value, taken as its
//    lowest design speed's: the page as read does not show which column a
//    row starts in, so these three are unverified; docs/DRIVE-CHECK.md),
//    and its note that up to 15 % may be used in very constrained
//    conditions. US car-design limits: other countries' differ; a place
//    overrides per class.
//    https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-8-vertical-alignment/4-8-1-grades.html
//  - [RAMPS] TxDOT Roadway Design Manual 15.7.3, Table 15-2: ramp maximum
//    grade 7 % at 25-30 mph, 6 % at 35-40 mph, 5 % at 45 mph and over.
//    https://www.txdot.gov/manuals/des/rdw/chapter-15-grade-separations-and-interchanges-/15-7-ramps---direct-connectors-/15-7-3-ramp-geometrics.html
//  - [K] TxDOT Roadway Design Manual 4.8, Table 4-12: minimum crest K
//    (feet of curve per percent of grade change) by design speed, which
//    follows the AASHTO Green Book's stopping-sight-distance control.
//    https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-8-vertical-alignment.html
//  - [RADIUS] TxDOT Roadway Design Manual 4.7, Table 4-6: minimum radius at
//    a maximum superelevation of 6 % by design speed.
//    https://www.txdot.gov/manuals/des/rdw/chapter-4--basic-design-criteria/4-7-horizontal-alignment.html
//  - [COMFORT] AASHTO, A Policy on Geometric Design (1994 edition, quoted at
//    https://www.webpages.uidaho.edu/niatt_labmanual/Chapters/geometricdesign/professionalpractice/SagVerticalCurves.htm):
//    riding is comfortable on a sag curve when the vertical acceleration
//    stays within 0.3 m/s².
//  - [CLEARANCE] AASHTO minimum vertical clearance, 16 ft (4.9 m) for
//    freeways and arterials, 14 ft (4.3 m) for other highways (reproduced
//    in Florida DOT Roadway Design Bulletin RDB10-10,
//    https://www.fdot.gov/docs/default-source/content-docs/roadway/bulletin/RDB10-10.pdf).
//  - [TRANSIT] TxDOT Roadway Design Manual 22.3.2, Profiles, on transit
//    vehicles: "For diesel powered vehicles short upgrades of up to 6% are
//    acceptable and short ramps may be up to 10%." It gives no length for
//    "short", names no busway, and gives no K (it asks only that sharp
//    changes of profile and low K be avoided). Checked 2026-11-19.
//    https://www.txdot.gov/manuals/des/rdw/chapter-22-transit/22-3-roadway-design/22-3-2-profiles.html
//  - [CROSSFALL] the maximum superelevation the radius table used here
//    (Table 4-6) is designed for, 6 %: its design basis, not an upper bound
//    of practice (tables for 8 % exist, and rural roads may be designed
//    steeper): a place overrides it. A path's: the 2010 ADA
//    Standards 403.3, a walking surface's cross slope at most 1:48.
// PROVISIONAL (not verified against a published standard): the design
// speed given each map class (the standards are by design speed, the map
// gives a class); the path and steps limits (a path's grade 1:12, the 2010
// ADA Standards 405.2 ramp run's maximum, applied to paths without a
// standard saying so; its change of grade, radius and comfort speed;
// clearance 2.4 m over a path); the width tolerance; the step and ground tolerances; the
// measuring windows. Each is named below and may be overridden by a place.

const FT = 0.3048;
// [K] minimum crest K in feet per percent, by design speed in mph.
export const CREST_K_FT = { 15: 3, 20: 7, 25: 12, 30: 19, 35: 29, 40: 44, 45: 61, 50: 84, 55: 114, 60: 151 };
// [RADIUS] minimum radius in feet at 6 % superelevation, by design speed in mph.
export const MIN_RADIUS_FT = { 15: 39, 20: 81, 25: 144, 30: 231, 35: 340, 40: 485, 45: 643, 50: 833, 55: 1060, 60: 1330 };
// [COMFORT] the comfortable vertical acceleration, m/s².
export const COMFORT_ACCEL = 0.3;
// [CLEARANCE] over a road of these classes 4.9 m; over other roads 4.3 m;
// over a path 2.4 m (PROVISIONAL).
export const CLEARANCE_HIGH_M = 16 * FT;
export const CLEARANCE_M = 14 * FT;
export const CLEARANCE_PATH_M = 2.4;
// [CROSSFALL] how far a road is taken to be tilted across at most: the
// radius table's design basis (6 %), not an upper bound of practice; a
// path's 1:48.
export const MAX_CROSSFALL = 0.06;
export const PATH_CROSSFALL = 1 / 48;
const HIGH_CLASSES = new Set(["motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link"]);
const PATHS = new Set(["footway", "cycleway", "path", "pedestrian", "bridleway", "track"]);

// By map class: design speed (mph, PROVISIONAL) and maximum grade
// ([GRADES], [RAMPS]; paths PROVISIONAL).
export const ROAD_CLASSES = {
  motorway: { speed_mph: 50, grade: 0.05, source: "GRADES: freeway, rolling, 5 %" },
  trunk: { speed_mph: 45, grade: 0.05, source: "GRADES: freeway, rolling, 5 %" },
  motorway_link: { speed_mph: 30, grade: 0.07, source: "RAMPS: 25-30 mph, 7 %" },
  trunk_link: { speed_mph: 30, grade: 0.07, source: "RAMPS: 25-30 mph, 7 %" },
  primary: { speed_mph: 40, grade: 0.09, source: "GRADES: arterial, rolling, 9 %" },
  primary_link: { speed_mph: 25, grade: 0.09, source: "GRADES: arterial, rolling, 9 %" },
  secondary: { speed_mph: 35, grade: 0.12, source: "GRADES: collector, rolling, 12 %" },
  secondary_link: { speed_mph: 25, grade: 0.12, source: "GRADES: collector, rolling, 12 %" },
  tertiary: { speed_mph: 30, grade: 0.12, source: "GRADES: collector, rolling, 12 %" },
  tertiary_link: { speed_mph: 25, grade: 0.12, source: "GRADES: collector, rolling, 12 %" },
  // A bus carriageway (busway), PROVISIONAL (no source gives a busway's
  // limits): drawn as a link road (classify.mjs, 6 m), so judged as one,
  // [RAMPS] 7 % at 25-30 mph; on its bridges and ramps (a deck: the
  // stretches the drive check reads on a slab, the deck planner's
  // profile) [TRANSIT]'s allowance for transit vehicles on short ramps,
  // 10 %, applied to the whole deck because the source gives no length
  // for "short".
  busway: { speed_mph: 25, grade: 0.07, deck_grade: 0.1, source: "RAMPS: a busway judged as a link road, 7 % (PROVISIONAL)", deck_source: "TRANSIT: diesel transit vehicles, short ramps up to 10 % (PROVISIONAL: no length given for short)" },
  residential: { speed_mph: 25, grade: 0.15, source: "GRADES: local, very constrained, up to 15 %" },
  unclassified: { speed_mph: 25, grade: 0.15, source: "GRADES: local, very constrained, up to 15 %" },
  // A road of unknown type (highway=road): drawn as the least important
  // road (classify.mjs), so judged as one.
  road: { speed_mph: 25, grade: 0.15, source: "GRADES: local, very constrained, up to 15 % (a road of unknown type, as an unclassified road)" },
  living_street: { speed_mph: 15, grade: 0.15, source: "GRADES: local, very constrained, up to 15 %" },
  service: { speed_mph: 15, grade: 0.15, source: "GRADES: local, very constrained, up to 15 %" },
  // Paths are not cars: no sight-distance curve. PROVISIONAL, not from a
  // standard: a path's grade 1:12 (an accessible ramp's), its change of
  // grade 2 % a metre, its radius 3 m, its comfort at 15 km/h; steps are
  // judged for steps, holes and their ends only.
  path: { speed_mph: 9.3, grade: 1 / 12, curve: 0.02, radius_m: 3, crossfall: PATH_CROSSFALL, source: "PROVISIONAL (not a standard): a path, 1:12" },
  steps: { speed_mph: 3, grade: Infinity, curve: Infinity, radius_m: 1, crossfall: Infinity, source: "PROVISIONAL: steps, no grade or curve limit" },
};

/**
 * The limits for a map class (a highway=* value): { speed_ms, grade,
 * crossfall (the most it may be tilted across, [CROSSFALL]),
 * curve (change of grade per metre: 1 / (100 K)), window_m (the length a
 * grade change is measured over: the crest K curve for a 3 % change, at
 * least 10 m), turn (rad per metre: 1 / minimum radius), clearance_m (to
 * leave over a road of this class), source, deck_grade and deck_source
 * (on a deck: the class's own deck allowance where it has one, else its
 * grade) }. overrides: { [class]: { grade?, deck_grade?, speed_mph?,
 * crossfall?, reason } } from the place.
 */
export function limitsFor(highway, overrides = {}) {
  const key = ROAD_CLASSES[highway] ? highway : PATHS.has(highway) ? "path" : "residential";
  const base = { ...ROAD_CLASSES[key], ...(overrides[highway] ?? overrides[key] ?? {}) };
  // A road's: by its design speed ([K], [RADIUS]); a path's and steps': their own.
  const speed = base.curve != null ? base.speed_mph : nearestSpeed(base.speed_mph);
  const kM = base.curve != null ? null : CREST_K_FT[speed] * FT;
  return {
    class: key,
    speed_mph: speed,
    speed_ms: (speed * 1609.344) / 3600,
    grade: base.grade,
    deck_grade: base.deck_grade ?? base.grade,
    curve: base.curve ?? 1 / (100 * kM),
    window_m: kM == null ? 10 : Math.max(10, 3 * kM),
    turn: 1 / (base.radius_m ?? MIN_RADIUS_FT[speed] * FT),
    clearance_m: PATHS.has(highway) || highway === "steps" ? CLEARANCE_PATH_M : HIGH_CLASSES.has(highway) ? CLEARANCE_HIGH_M : CLEARANCE_M,
    crossfall: base.crossfall ?? MAX_CROSSFALL,
    source: base.reason ? `${base.source}; the place overrides it: ${base.reason}` : base.source,
    deck_source: base.reason ? `${base.deck_source ?? base.source}; the place overrides it: ${base.reason}` : base.deck_source ?? base.source,
  };
}
const nearestSpeed = (mph) => Object.keys(CREST_K_FT).map(Number).reduce((best, s) => (Math.abs(s - mph) < Math.abs(best - mph) ? s : best), 30);
// PROVISIONAL tolerances: a step at a joint (beyond the grade over the
// sample step), the drawn ground over a deck's top, a deck end over the
// ground with nothing continuing, the drawn width against the class's.
export const STEP_M = 0.05;
export const THROUGH_GROUND_M = 0.05;
export const DANGLING_M = 0.5;
export const WIDTH_TOLERANCE = 0.25;
