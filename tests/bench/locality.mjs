// Diagnostic forecasts on the synthetic plan grid. No forecast authorizes reuse.
import { parseTileId, tileId } from "../../pipeline/lib/quad-grid.mjs";

function bounds(r) {
  if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite) || r[0]>r[2] || r[1]>r[3])
    throw Error("Invalid bounds");
  return r;
}

export function affected(tiles, before, after, margin) {
  if (!Number.isFinite(margin) || margin < 0) throw Error("Invalid margin");
  const edits = [...before,...after].map(bounds);
  function intersect(extra) {
    return Object.keys(tiles).filter(id => {
      const [w,s,e,n] = bounds(tiles[id]);
      return edits.some(([x,y,X,Y])=>x<=e+extra && X>=w-extra && y<=n+extra && Y>=s-extra);
    }).sort();
  }
  return {direct:intersect(0),read:intersect(margin)};
}

// Outgoing edges are consumers. A deleted host can still affect a surviving run.
export function dependents(seeds, before, after) {
  const work = new Set(seeds);
  for (const id of work) for (const graph of [before,after])
    for (const consumer of graph.get(id) ?? []) work.add(consumer);
  return work;
}

export function surveyDelta(a,b,projection) {
  for (const k of ["width","height","left","top","dx","dy","noData"])
    if (!Object.is(a[k],b[k])) throw Error("Changed survey grid: "+k);
  if (![a.width,a.height].every(n=>Number.isInteger(n) && n>0) ||
      ![a.left,a.top,a.dx,a.dy].every(Number.isFinite) || a.dx<=0 || a.dy<=0)
    throw Error("Invalid survey grid");
  const points = [];
  for (let j=0;j<a.height;j++) for (let i=0;i<a.width;i++) {
    const v=a.value(i,j), w=b.value(i,j);
    if (![v,w].every(Number.isFinite)) throw Error("Unbounded no-data dependency");
    if (Object.is(v,w)) continue;
    const p = projection.toPlan([a.left+(i+0.5)*a.dx,a.top-(j+0.5)*a.dy]).map(x=>x*1000);
    points.push([...p,...p]);
  }
  return points;
}

// Keep every distinct surface meeting a side. Positions are whole plan mm,
// heights use the same tenth-mm rounding as tileStage before GLB quantization.
export function edgeSamples({vertices,triangles},rect) {
  bounds(rect);
  const sides = rect.map(()=>new Set());
  for (const {corners} of triangles) for (const i of corners) {
    const {point,height} = vertices[i];
    if (!point.every(Number.isInteger) || !Number.isFinite(height)) throw Error("Invalid edge sample");
    for (let side=0;side<4;side++) if (point[side%2] === rect[side])
      sides[side].add(JSON.stringify([...point,Math.round(height*10000)]));
  }
  return sides.map(s=>[...s].sort());
}

export function checkEdges(edges,expected) {
  let pairs = 0;
  for (const id of expected) {
    const {L,x,y} = parseTileId(id);
    const sides = edges[id];
    if (!Array.isArray(sides) || sides.length!==4 || !sides.every(Array.isArray)) throw Error("Missing edges for "+id);
    for (const [dx,dy,side] of [[1,0,0],[0,1,1]]) {
      const next = tileId(L,(x+dx)%(2**(L+1)),y+dy);
      if (!Object.hasOwn(edges,next)) continue;
      if (JSON.stringify(sides[side+2]) !== JSON.stringify(edges[next][side]))
        throw Error("Edge mismatch "+id+" / "+next);
      pairs++;
    }
  }
  return pairs;
}

// Restrict the production sampler's pixel reads to a padded plan rectangle.
// This tests the interpolation dependency, without changing how TIFFs load.
export function boundedSurvey(raster,projection,rect,margin,read) {
  const [w,s,e,n] = bounds(rect);
  const grid = raster.gridAt();
  const original = grid.value;
  if (!Number.isFinite(margin) || margin < 0) throw Error("Invalid margin");
  grid.value = (i,j) => {
    const [x,y] = projection.toPlan([grid.left+(i+0.5)*grid.dx,grid.top-(j+0.5)*grid.dy]);
    if (x*1000<w-margin || x*1000>e+margin || y*1000<s-margin || y*1000>n+margin)
      throw Error("Survey sample outside read bounds");
    return original(i,j);
  };
  try { return read(); }
  finally { grid.value = original; }
}
