import { pierContact } from "../lib/pier-decks.mjs";
import { groundProfile } from "../lib/buildings.mjs";
import { boxesOnNothing } from "../lib/rests-on.mjs";
import { bandedShells, paintBoxes, polysOf } from "../lib/building-parts.mjs";
import { farBuilding } from "../lib/far-levels.mjs";
import { bounds, centroid } from "../lib/geometry.mjs";
import { LEVELS } from "../lib/slice.mjs";
import { round3 } from "../lib/util.mjs";
import { unpaintedNearBoxes } from "./near-boxes.mjs";

/** Prepare near and far building geometry and check its supports. */
export function tileBuildings({
  site: { surface },
  files: { fileBuildings },
  shapes: { quarterRecords, raisedOf, bandsOf, lookBandsOf, worldAt },
  layers: { allBuildings },
}) {
  // Every building's footprint by 50 m cells, so a far level's simplified
  // footprint is kept out of its neighbours' (farBuilding).
  const footprintCells = new Map();
  // (A hero, drawn from its building file, by its outline as drawn; a look's
  // building is among the records.)
  const filePolys = [...fileBuildings.values()].filter((f) => !f.look).flatMap((f) => f.drawn.map((polygon) => [f.key, [polygon]]));
  // Every building of the map near enough to touch, in the cells built or not: a shell is no matter of which cells are built.
  const records = [...quarterRecords.values()].flat(), recorded = new Set(records.map((record) => record.source_key));
  const beyond = allBuildings.flatMap(({ feature: { source_key: key }, footprint, drawn }) => {
    const banded = bandsOf.get(key) ?? lookBandsOf.get(key), file = fileBuildings.get(key);
    if (recorded.has(key) || (file && !file.look) || (!banded && raisedOf.get(key)?.drawable === false)) return [];
    return polysOf({ footprint, drawn }, banded).map((polygon) => [key, polygon]);
  });
  for (const [key, footprint] of [...records.flatMap((record) => record.polys.map((polygon) => [record.source_key, polygon])), ...beyond, ...filePolys]) {
    const box = bounds(footprint);
    for (let i = Math.floor(box.min_x / 50); i <= Math.floor(box.max_x / 50); i += 1) for (let j = Math.floor(box.min_y / 50); j <= Math.floor(box.max_y / 50); j += 1) {
      if (!footprintCells.has(`${i},${j}`)) footprintCells.set(`${i},${j}`, []);
      footprintCells.get(`${i},${j}`).push({ footprint, box, key });
    }
  }
  const footprintsNear = (footprint) => {
    const box = bounds(footprint);
    const near = new Set();
    for (let i = Math.floor((box.min_x - 10) / 50); i <= Math.floor((box.max_x + 10) / 50); i += 1) for (let j = Math.floor((box.min_y - 10) / 50); j <= Math.floor((box.max_y + 10) / 50); j += 1) for (const other of footprintCells.get(`${i},${j}`) ?? []) near.add(other);
    return [...near];
  };
  // (An opened building's far shell keeps its outline unsimplified, so it
  // covers exactly what its pieces at levels 0 and 1 cover.)
  // A building in parts (rule e): its bands' shells (building-parts.mjs bandedShells).
  // Each box in its record's colours where it has them (a look's: paintBoxes).
  const shellsAt = (records, settings) => records.flatMap((record) => {
    // A slab stays at the same height at every level. Only terrain needs
    // extra wall depth to accommodate mesh simplification.
    const level = record.pier ? { ...settings, vertical_tolerance_m: 0 } : settings;
    return paintBoxes(record, record.bands ? bandedShells(record, level, footprintsNear(record.footprint))
      : record.polys.map((footprint) => farBuilding({ ...record, footprint }, record.near ? { ...level, building_tolerance_m: 0 } : level, footprintsNear(footprint))).filter(Boolean));
  });
  // Each box in its record's colours where it has them (a look's: paintBoxes).
  const nearBoxes = (record, tolerance) => paintBoxes(record, unpaintedNearBoxes(record, record.pier ? 0 : tolerance));
  // Every box drawn at level 0 rests on something (rests-on.mjs, PHP-317):
  // the ground, another box's top, or a box wall to wall beside it over its
  // whole height (a bridge between buildings, a passage opening's slab), or a
  // building file's wall along its side. One
  // resting on nothing fails the build, each said.
  const onNothing = boxesOnNothing([...quarterRecords.values()].flat().flatMap((record) => nearBoxes(record, LEVELS[0].vertical_tolerance_m).map((b) => ({ key: record.source_key, pier: record.pier, ...b }))),
    { lowestGround: (footprint, { pier }) => pier && pierContact(footprint, pier) ? pier.top : groundProfile(footprint, surface).base_elevation_m, tolerance: LEVELS[0].vertical_tolerance_m,
      solids: [...fileBuildings.values()].filter((f) => !f.look).map((f) => f.solids.near) })
    .map(({ pier, ...b }) => ({ ...b, text: `the building ${b.key}: a box drawn from ${round3(b.base_elevation_m)} to ${round3(b.base_elevation_m + b.height_m)} m at world ${worldAt(centroid(b.footprint)).join(", ")} rests on nothing (the lowest ground under it ${round3(b.ground_m)} m, no box's top at its base, no box wall to wall beside it over its height, no building file's wall along its side): it would float` }));
  console.log(`drawn building boxes resting on nothing at level 0 (rests-on.mjs; each fails the build): ${onNothing.length}`);
  for (const b of onNothing) console.log(`  fails the build: ${b.text}`);

  // How many vertices a border would keep if each side were simplified by
  // height alone (Douglas–Peucker at the level's vertical tolerance, keeping
  // every point where the owner along it changes): the cost of exact borders.
  function simplifiedBorder(mesh, [x0, y0, x1, y1], tolerance) {
    let kept = 0;
    for (const [axis, value, low, high] of [[0, y0, x0, x1], [0, y1, x0, x1], [1, x0, y0, y1], [1, x1, y0, y1]]) {
      const other = 1 - axis;
      const along = new Map(); // position -> { height, keys }
      for (const t of mesh.triangles) {
        if (t.key === "skirt") continue;
        for (const v of t.corners) {
          const { point, height } = mesh.vertices[v];
          if (point[other] !== value || point[axis] < low || point[axis] > high) continue;
          const at = along.get(point[axis]) ?? { height: -Infinity, keys: new Set() };
          at.height = Math.max(at.height, height);
          at.keys.add(t.key);
          along.set(point[axis], at);
        }
      }
      const points = [...along].sort((p, q) => p[0] - q[0]);
      const keep = points.map(([, at], k) => k === 0 || k === points.length - 1 || at.keys.size > 1);
      const stack = [];
      let from = 0;
      for (let k = 1; k < points.length; k += 1) {
        if (!keep[k]) continue;
        stack.push([from, k]);
        from = k;
      }
      while (stack.length > 0) {
        const [a, b] = stack.pop();
        let [worstOff, at] = [tolerance, -1];
        for (let k = a + 1; k < b; k += 1) {
          const t = (points[k][0] - points[a][0]) / (points[b][0] - points[a][0]);
          const off = Math.abs(points[k][1].height - (points[a][1].height + t * (points[b][1].height - points[a][1].height)));
          if (off > worstOff) [worstOff, at] = [off, k];
        }
        if (at >= 0) {
          keep[at] = true;
          stack.push([a, at], [at, b]);
        }
      }
      kept += keep.filter(Boolean).length;
    }
    return kept - 4; // the corners, counted on two sides each
  }
  const onBorder = (mesh, [x0, y0, x1, y1]) => [...new Set(mesh.triangles.filter((t) => t.key !== "skirt").flatMap((t) => t.corners))]
    .filter((v) => {
      const [x, y] = mesh.vertices[v].point;
      return x === x0 || x === x1 || y === y0 || y === y1;
    }).length;

  // The building files' far forms at a far level (2 to 4): each kept or
  // dropped whole by its outline's area as drawn against the level's
  // min_building_m2, as a building in parts.
  const farFileSolids = (items, settings) => items.filter((f) => f.area_m2 >= settings.min_building_m2).map((f) => f.far);

  return { shellsAt, nearBoxes, onNothing, simplifiedBorder, onBorder, farFileSolids };
}
