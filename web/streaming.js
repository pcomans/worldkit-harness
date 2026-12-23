// Streaming subset of EarthFrame, WorldLoader._visit and TilesLoader._refines.
import { lineLat, lineLon, tileId, tileAt, T_LEVELS } from "../pipeline/lib/quad-grid.mjs";
import { metresPerDegree } from "../pipeline/lib/projection.mjs";

export const draw = 10000;
const coarse = T_LEVELS.at(-1),
  fine = T_LEVELS[0];
const bias = [0, 300, 200, 120, 0];
const wrap = (v) => ((((v + 180) % 360) + 360) % 360) - 180;

export function frameAt(latitude, longitude) {
  const step = 180 / 2 ** fine;
  const lat = Math.round(latitude / step) * step;
  const lon = Math.round(longitude / step) * step;
  const [east, north] = metresPerDegree(lat);
  return {
    lat,
    lon,
    east,
    north,
    position: (a, b) => ({ x: wrap(b - lon) * east, z: (lat - a) * north }),
    coords: ({ x, z }) => ({ lat: lat - z / north, lon: wrap(lon + x / east) }),
    needsRebase: (p) =>
      Math.hypot(p.x, p.z) > 2000 || Math.abs(metresPerDegree(lat - p.z / north)[0] / east - 1) * draw > 10,
  };
}

export function placement(frame, { L, x, y }) {
  const side = 180 / 2 ** L;
  return { ...frame.position(lineLat(L, y + 1), lineLon(L, x)), width: side * frame.east, depth: side * frame.north };
}

export function makeTree(addresses) {
  const nodes = new Map();
  for (const { L, x, y, openWater } of addresses) {
    const id = tileId(L, x, y);
    nodes.set(id, { L, x, y, openWater, id, level: fine - L, children: [] });
  }
  for (const t of nodes.values()) {
    if (t.L === coarse) continue;
    const parent = nodes.get(tileId(t.L - 1, t.x >> 1, t.y >> 1));
    if (!parent) throw Error(t.id + " missing parent");
    parent.children.push(t);
  }
  for (const t of nodes.values()) {
    if (t.level && t.children.length < (t.level <= 2 ? 4 : 1)) throw Error(t.id + " incomplete tile family");
  }
  if (!nodes.size) throw Error("No world tiles");
  return nodes;
}

function distance(r, p) {
  return Math.hypot(Math.max(0, r.x - p.x, p.x - r.x - r.width), Math.max(0, r.z - p.z, p.z - r.z - r.depth));
}

export function select(nodes, frame, focus, ahead, previous, hysteresis, unknown = []) {
  const plan = new Map();
  function visit(tile) {
    const r = placement(frame, tile);
    const predicted = distance(r, ahead);
    const d = Math.min(predicted, distance(r, focus));
    const old = previous.get(tile.id);
    if (tile.L === coarse && d >= draw + (old ? hysteresis : 0)) return;
    const error = 26214.4 / 2 ** tile.L;
    const refine = tile.level > 0 && d < 1125 * error * (old?.refine ? 1.125 : 1);
    plan.set(tile.id, { tile, refine, priority: predicted + bias[tile.level] });
    if (refine) tile.children.forEach(visit);
  }
  const { lat, lon } = frame.coords(focus);
  const center = tileAt(coarse, lon, lat);
  const cols = 2 ** (coarse + 1);
  const reach = draw + hysteresis + Math.hypot(ahead.x - focus.x, ahead.z - focus.z);
  const span = (scale) => Math.ceil(reach / ((scale * 180) / 2 ** coarse));
  const dx = Math.min(cols / 2, span(frame.east)),
    dy = span(frame.north);
  // Missing blocks and missing T2 cells inside sparse blocks are different
  // sizes. Merge adjacent gaps in each row, never across a built cell.
  const rows = new Map();
  function missing(L, x, y) {
    const key = L + "/" + y;
    const last = rows.get(key);
    if (last && last.end === x) {
      last.width += last.step;
      last.end++;
    } else {
      const r = placement(frame, { L, x, y });
      const run = { ...r, step: r.width, end: x + 1 };
      rows.set(key, run);
      unknown.push(run);
    }
  }
  for (let y = center.y - dy; y <= center.y + dy; y++) {
    for (let x = center.x - dx; x <= center.x + dx; x++) {
      const i = (x + cols) % cols;
      const tile = nodes.get(tileId(coarse, i, y));
      if (!tile) {
        if (distance(placement(frame, { L: coarse, x: i, y }), focus) < draw) missing(coarse, i, y);
        continue;
      }
      visit(tile);
      if (!plan.has(tile.id)) continue;
      for (let j = y * 4; j < y * 4 + 4; j++)
        for (let k = i * 4; k < i * 4 + 4; k++) {
          if (!nodes.has(tileId(16, k, j))) missing(16, k, j);
        }
    }
  }
  return plan;
}

export function visible(plan, built) {
  const shown = new Set();
  function visit(tile) {
    if (plan.get(tile.id).refine && tile.children.every((t) => built.has(t.id))) {
      tile.children.forEach(visit);
    } else if (built.has(tile.id)) shown.add(tile.id);
  }
  for (const { tile } of plan.values()) if (tile.L === coarse) visit(tile);
  return shown;
}

// Store the previous focus geographically so crossing a frame boundary
// doesn't discard two seconds of prediction or count the origin shift as travel.
export function predict(frame, p, prior, seconds) {
  const prev = frame.position(prior.lat, prior.lon);
  const x = (p.x - prev.x) / seconds,
    z = (p.z - prev.z) / seconds;
  if (Math.hypot(x, z) >= 120) return p;
  return { x: p.x + 2 * x, z: p.z + 2 * z };
}
