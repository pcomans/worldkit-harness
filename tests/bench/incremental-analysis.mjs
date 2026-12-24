import { isDeepStrictEqual } from "node:util";
import { contentUri, parseTileId, tileId } from "../../pipeline/lib/quad-grid.mjs";

// The builder is synchronous. Subtract the inclusive time of children
// even when the parent catches a rejected road fit and retries.
export function timeline(clock = () => performance.now()) {
  const self = {}, total = {}, calls = {};
  let parent = null;
  function run(name, fn) {
    const frame = { children: 0 }, outer = parent;
    parent = frame;
    const start = clock();
    function done() {
      const elapsed = clock() - start;
      parent = outer;
      if (outer) outer.children += elapsed;
      self[name] = (self[name] ?? 0) + elapsed - frame.children;
      total[name] = (total[name] ?? 0) + elapsed;
      calls[name] = (calls[name] ?? 0) + 1;
    }
    let result;
    try {
      result = fn();
    } catch (error) {
      done();
      throw error;
    }
    // A step that waits (one at a time, never two side by side) ends when it settles.
    if (result instanceof Promise) return result.finally(done);
    done();
    return result;
  }
  return { self, total, calls, run };
}

// Hypothesis for the isolated finish edit only. Geometry edits and
// unknown cases have no proven boundary. Never used to skip actual work.
export function predict(kind, owner, costs, inventory = {}) {
  const ids = Object.keys(costs);
  if (!Object.hasOwn(costs, owner)) throw Error("Missing owner " + owner);
  const point = parseTileId(owner);
  const tiles = ids.filter(id => {
    if (kind === "unchanged") return false;
    if (kind !== "finish") return true;
    const { L } = parseTileId(id);
    const scale = 2 ** (point.L - L);
    return id === tileId(L, Math.floor(point.x / scale), Math.floor(point.y / scale));
  }).sort();
  const files = tiles.map(id => {
    const {L,x,y} = parseTileId(id);
    return contentUri(L,x,y);
  });
  // Reconsider all metadata until its dependency boundary is proven.
  if (kind !== "unchanged") files.push(...Object.keys(inventory).filter(name => !name.endsWith(".glb")));
  return { tiles, files:files.sort(), tileMs: tiles.reduce((sum, id) => sum + costs[id], 0) };
}

export function compare(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k]).sort();
}

// Scope is intentionally narrow. Only the isolated fixture's single
// body-colour substitution is a candidate for local work.
export function classify(changed, path, before, after) {
  if (!changed.length) return "unchanged";
  if (changed.length === 1 && changed[0] === path && after) {
    const expected = structuredClone(before);
    expected.parts[0].answers.wall_colour.body.pick = after.parts[0].answers.wall_colour.body.pick;
    if (isDeepStrictEqual(expected, after)) return "finish";
  }
  return "regional";
}
