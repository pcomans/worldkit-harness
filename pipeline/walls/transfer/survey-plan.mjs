// Convert the place's plan and survey transform to the observation frame.
// All that the fit takes from the map and the place's settings is in the files
// written here, and a saved fit's key holds them (fit_cache.py), so an edit to
// the code that writes them costs a new fit only if it changes one of them.
import fs from "node:fs";
import { dirname, join } from "node:path";
import {
  createProjection,
  metresPerDegree,
} from "../../lib/projection.mjs";
import { parseTileId, tileBounds } from "../../lib/quad-grid.mjs";
import {
  readEpt,
  planTransform,
} from "../../lib/point-cloud.mjs";
import { terrainInputs } from "./source.mjs";
import { readTerrainGrid } from "../../lib/terrain-raster.mjs";
import { readOsmFeatures } from "../../lib/osm.mjs";
import {
  belowGround,
  classify,
  parseMetres,
  structureWidth,
} from "../../lib/classify.mjs";
import { findStructures } from "../../lib/structures.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  eptBoxOf,
  EPT_SOURCE_SHIFT_LIMIT_M,
} from "../../../tools/lib/point-cloud-fetch.mjs";
// Eligibility and connected-network membership must agree. An explicitly
// underground segment cannot join otherwise independent surface walls.
export function isSurfaceWall({ source_key, tags }) {
  return source_key.startsWith("w") && ["wall", "retaining_wall"].includes(tags.barrier) && !belowGround(tags);
}

export function isDeck(kind) {
  return kind === "bridge" || kind === "deck" || kind === "approach";
}
/** cells: the grid cells a block holds, by comma; left out, the whole place. */
function convert(placePath, dest, cells) {
  const base = dirname(placePath);
  const read = (p) => JSON.parse(fs.readFileSync(join(base, p)));
  const save = (p, d) =>
    fs.writeFileSync(join(dest, p), JSON.stringify(d) + "\n", { flag: "wx" });
  const source = read("sources.json");
  const place = JSON.parse(fs.readFileSync(placePath));
  const proj = createProjection(place.origin);
  const features = readOsmFeatures(resolve(base, place.osm), proj, place.road_surveys);
  const s = findStructures(features);
  const raisedTypes = {}, wallKeys = [], height = {}, min_height = {};
  const buildings = [],
    piers = [],
    ways = [],
    areas = [],
    water = [],
    open = [];
  for (const f of features) {
    const tags = f.tags,
      key = f.source_key;
    if (tags.barrier === "wall" || tags.barrier === "retaining_wall") {
      if (!isSurfaceWall(f)) continue;
      wallKeys.push(key);
      const [top, bottom] = [parseMetres(tags.height), parseMetres(tags.min_height)];
      if (top) height[key] = top;
      if (bottom !== null) min_height[key] = bottom;
      continue;
    }
    const v = classify(f);
    if (f.area && tags.building && tags.building !== "no") {
      buildings.push([key, f.area]);
      continue;
    }
    if (tags.man_made === "pier") {
      if (f.area) piers.push([key, f.area, true]);
      else open.push(key);
      continue;
    }
    if (f.line?.length > 1 && (v?.kind === "road" || v?.kind === "steps")) {
      const kind = s.ways.get(key);
      const deck = isDeck(kind);
      if (deck) raisedTypes[key] = kind;
      const w =
        deck && v.kind !== "steps" ? structureWidth(tags)?.width_m : v.width_m;
      if (!w) throw Error("No mapped road width " + key);
      ways.push([
        key,
        f.line,
        v.road_class ?? "steps",
        w,
        deck,
        !!tags.tunnel && tags.tunnel !== "no",
        Number(tags.layer ?? 0),
      ]);
    }
    if (f.area && v?.kind === "area") {
      if (v.material === "area_water") water.push([key, f.area]);
      else areas.push([key, f.area, v.material]);
    }
  }
  save("raised.json", raisedTypes);
  save("context.json", { buildings, piers, ways, areas, water, wallKeys });
  console.log(
    "Plan",
    buildings.length,
    "buildings",
    ways.length,
    "lines",
    piers.length,
    "area piers",
    open.length,
    "open-line piers retained in the production base only.",
  );
  save("scale.json", metresPerDegree(place.origin.lat));
  // In plan: [west, south, east, north] of each cell whose walls are fitted, or null: every wall.
  save("cells.json", cells?.split(",").map((id) => {
    const { L, x, y } = parseTileId(id);
    const { west, south, east, north } = tileBounds(L, x, y);
    return [...proj.toPlan([west, south]), ...proj.toPlan([east, north])];
  }) ?? null);
  save("heights.json", { height, min_height });
  save("terrains.json", terrainInputs(place, source).map((row) => {
    // The same geographic frame, raster tie point and no-data interpretation as the place.
    const { value, ...grid } = readTerrainGrid(resolve(base, row.file));
    return { ...row, grid };
  }));
  const path = resolve(base, source.point_cloud.folder, "ept.json");
  const e = readEpt(path);
  if (e.dataType !== "laszip")
    throw Error(`${path}: EPT dataType ${e.dataType}, wall fitting requires laszip`);
  if (e.srs.horizontal !== "3857")
    throw Error("Expected a Web Mercator point cloud");
  const box = eptBoxOf(e, source.point_cloud.area_bbox),
    datum = source.point_cloud.datum;
  if (!(
    Number.isFinite(datum.max_shift_m) &&
    datum.max_shift_m >= 0 &&
    datum.max_shift_m <= EPT_SOURCE_SHIFT_LIMIT_M
  ))
    throw Error("Check the horizontal shift of the EPT source bounds");
  const step = 25,
    lo = [
      Math.floor(box[0] / step) * step - 4 * step,
      Math.floor(box[1] / step) * step - 4 * step,
    ];
  const sz = [
    Math.ceil((box[2] - lo[0]) / step) + 4,
    Math.ceil((box[3] - lo[1]) / step) + 4,
  ];
  const tr = planTransform(e.srs.wkt, datum.horizontal, proj, {
    min: lo,
    max: lo.map((v, i) => v + step * sz[i]),
  });
  const pts = [];
  for (let j = 0; j <= sz[1]; j++)
    pts.push(
      Array.from({ length: sz[0] + 1 }, (_, i) =>
        tr.toPlan(lo[0] + i * step, lo[1] + j * step, [0, 0]),
      ),
    );
  let dev = 0;
  for (let i = 0; i < sz[0]; i += 2)
    for (let j = 0; j < sz[1]; j += 2) {
      const exact = tr.toPlan(
        lo[0] + (i + 0.5) * step,
        lo[1] + (j + 0.5) * step,
        [0, 0],
      );
      const est = [0, 1].map(
        (k) =>
          (pts[j][i][k] +
            pts[j][i + 1][k] +
            pts[j + 1][i + 1][k] +
            pts[j + 1][i][k]) *
          0.25,
      );
      dev = Math.max(dev, Math.hypot(...exact.map((v, k) => v - est[k])));
    }
  console.log(
    "Survey projection grid",
    lo,
    sz,
    tr.error_m,
    "m library bound, max midpoint deviation",
    dev,
  );
  if (!(dev < 0.005)) throw Error("Verify grid projection interpolation");
  save("transform.json", { lo, sz, step, pts, dev, base: tr.error_m });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  convert(...process.argv.slice(2));
