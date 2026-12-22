// Authoring only. Batch all signs through Godot once, then bake ordinary solids.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Constrainautor from "@kninnug/constrainautor";
import Delaunator from "delaunator";
import { signedRingArea } from "./geometry.mjs";
import { closedSolidFaults, coplanarOverlapFaults } from "./solid-checks.mjs";

export function fontOutlines(strings, { godot = process.env.WH_GODOT || "godot", font, tracking = 2 } = {}) {
  if (!Number.isSafeInteger(tracking) || tracking < 0) throw Error("Tracking must be a nonnegative integer in 48px font units");
  if (!Array.isArray(strings)) throw Error("Expected an array of signs");
  const unique = [...new Set(strings)];
  if (!unique.length || unique.some((s) => typeof s !== "string" || !s.trim() || /[\r\n]/.test(s)))
    throw Error("Expected nonempty single-line signs");
  const dir = mkdtempSync(join(tmpdir(), "worldkit-type-"));
  const input = join(dir, "request.json"),
    output = join(dir, "rings.json");
  try {
    writeFileSync(input, JSON.stringify({ font: font ? resolve(font) : "", strings: unique, tracking }));
    const script = fileURLToPath(new URL("./font-outlines.gd", import.meta.url));
    execFileSync(godot, ["--headless", "--script", script, "--", input, output], { cwd: dir, timeout: 120000 });
    const result = JSON.parse(readFileSync(output, "utf8"));
    if (result.length !== unique.length) throw Error("Incomplete font outline batch");
    return new Map(unique.map((s, i) => [s, result[i]]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Douglas-Peucker on a closed ring. The coincident endpoints of the
// first chord split it at the point farthest from the first corner.
function simplify(points, tolerance) {
  const out = [];
  function visit(i, j) {
    const [x, y] = points[i],
      [X, Y] = points[j % points.length],
      dx = X - x,
      dy = Y - y;
    let at = -1,
      max = tolerance;
    for (let k = i + 1; k < j; k++) {
      const u = points[k][0] - x,
        v = points[k][1] - y;
      const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)));
      const distance = Math.hypot(u - t * dx, v - t * dy);
      if (distance > max) {
        at = k;
        max = distance;
      }
    }
    if (at < 0) out.push(points[i]);
    else {
      visit(i, at);
      visit(at, j);
    }
  }
  visit(0, points.length);
  if (out.length < 3 || !signedRingArea(out)) throw Error("Collapsed font contour, reduce tolerance");
  return out;
}

// Walk the dual graph once instead of testing every triangle against
// every glyph. Crossing a contour flips ink/background. The outer edge
// of a rectangular sign bounds background, even when constrained.
function inkFaces(del, con, board) {
  const { halfedges } = del;
  const filled = new Int8Array(halfedges.length / 3).fill(-1);
  const start = halfedges.indexOf(-1);
  if (start < 0) throw Error("No exterior edge of sign");
  const first = Math.floor(start / 3);
  filled[first] = Number(!board && con.isConstrained(start));
  const queue = [first];
  for (const face of queue) {
    for (let i = 3 * face; i < 3 * face + 3; i++) {
      const neighbor = Math.floor(halfedges[i] / 3);
      if (neighbor < 0) continue;
      const fill = filled[face] ^ Number(con.isConstrained(i));
      if (filled[neighbor] === -1) {
        filled[neighbor] = fill;
        queue.push(neighbor);
      } else if (filled[neighbor] !== fill) throw Error("Inconsistent contour boundaries");
    }
  }
  return filled;
}

// XY is the readable face, +Z points out. The back is at z=0. With a
// board, split its front along the outlines and return the ink faces first.
export function lettering(outlines, { height, depth, tolerance = height / 200, board }) {
  if (![height, depth].every((n) => Number.isFinite(n) && n > 0) || !Number.isFinite(tolerance) || tolerance < 0)
    throw Error("Invalid lettering dimensions");
  if (!outlines.length || outlines.some((r) => r.length < 3 || r.some((p) => p.length !== 2 || !p.every(Number.isFinite))))
    throw Error("Invalid font contours");
  const raw = outlines.flat();
  const bounds = [0, 1].map((axis) =>
    raw.reduce(([lo, hi], p) => [Math.min(lo, p[axis]), Math.max(hi, p[axis])], [Infinity, -Infinity]),
  );
  const [[left, right], [bottom, top]] = bounds;
  if (top <= bottom || right <= left) throw Error("Empty text bounds");
  const scale = height / (top - bottom);
  const rings = outlines.map((r) =>
    simplify(
      r.map(([x, y]) => [(x - (left + right) / 2) * scale, (y - (top + bottom) / 2) * scale]),
      tolerance,
    ),
  );
  const points = [],
    constraints = [];
  function addRing(ring) {
    const start = points.length;
    for (let i = 0; i < ring.length; i++) {
      constraints.push([start + i, start + ((i + 1) % ring.length)]);
      points.push(ring[i]);
    }
  }
  if (board !== undefined) {
    if (!Array.isArray(board) || board.length !== 2) throw Error("Expected board width and height");
    const [w, h] = board;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= (right - left) * scale || h <= height)
      throw Error("Text must fit inside board");
    addRing([
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ]);
  }
  rings.forEach(addRing);
  if (new Set(points.map((p) => p.join(","))).size !== points.length) throw Error("Touching font contours");
  const del = Delaunator.from(points),
    con = new Constrainautor(del);
  for (const [a, b] of constraints) con.constrainOne(a, b);
  // Every triangle is wholly in or out of the ink. Odd nesting fills
  // letters, holes and islands independently of their winding.
  const filled = inkFaces(del, con, board);
  const front = points.map(([x, y]) => [x, y, depth]),
    triangles = [],
    back = [],
    edges = new Map();
  function boundary(a, b) {
    if (!edges.delete(b + "," + a)) edges.set(a + "," + b, [a, b]);
  }
  for (let i = 0; i < del.triangles.length; i += 3) {
    let [a, b, c] = del.triangles.slice(i, i + 3);
    if (signedRingArea([points[a], points[b], points[c]]) < 0) [a, b] = [b, a];
    if (filled[i / 3]) {
      triangles.push([a, b, c]);
      if (!board) {
        const n = points.length;
        back.push([a + n, c + n, b + n]);
        boundary(a, b);
        boundary(b, c);
        boundary(c, a);
      }
    } else if (board) back.push([a, b, c]);
  }
  if (!triangles.length) throw Error("No lettering faces");
  const inkCount = triangles.length;
  const n = points.length;
  if (board) {
    back.push([n, n + 2, n + 1], [n, n + 3, n + 2]);
    for (let i = 0; i < 4; i++) boundary(i, (i + 1) % 4);
  }
  const positions = front.concat(points.slice(0, board ? 4 : n).map(([x, y]) => [x, y, 0]));
  for (const [a, b] of edges.values()) back.push([a, b + n, b], [a, a + n, b + n]);
  const mesh = { positions, triangles: triangles.concat(back), inkCount: board ? inkCount : triangles.length + back.length };
  const faults = [...closedSolidFaults(mesh), ...coplanarOverlapFaults(mesh)];
  if (faults.length) throw Error("Invalid lettering: " + faults.join(", "));
  return mesh;
}
