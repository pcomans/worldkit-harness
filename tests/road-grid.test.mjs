import assert from "node:assert/strict";
import test from "node:test";
import { settleRoadGrid } from "../pipeline/lib/road-grid.mjs";

// A carriageway and a lower parallel ramp come within one grid cell.
// Each fitted edge is level. A single shoulder vertex takes the lower
// surface and puts a dip into the upper edge between its stations.
test("the common grid carries both travel edges past the pinched shoulder", () => {
  const g = 0.5;
  const at = (i, j) => j * 32 + i;
  const height = new Float64Array(32 * 12).fill(10);
  const fitted = new Uint8Array(height.length).fill(1);
  for (let i = 0; i < 32; i++) {
    height[at(i, 6)] = i === 15 ? 9.4 : 10;
    height[at(i, 7)] = 9.4;
  }
  const travel = [2.75, 3.5].map(y => ({ points: [[1, y], [13, y]], cyclic: false }));
  const before = height.slice();
  settleRoadGrid({ g, at, inBox: (i, j) => i >= 0 && i < 32 && j >= 0 && j < 12 }, travel, height, fitted);
  const upper = i => (height[at(i, 5)] + height[at(i, 6)]) / 2;
  for (let i = 3; i < 26; i++) {
    assert.ok(Math.abs(upper(i + 1) - 2 * upper(i) + upper(i - 1)) / g < 0.2);
    assert.equal(height[at(i, 7)], 9.4);
    assert.equal(height[at(i, 4)], before[at(i, 4)]);
  }
});

test("reconciling a long rough edge is local even along a chain of adjacent dips", () => {
  const solve = (first) => {
    const height = Float64Array.from({ length: 180 }, (_, i) => i % 2 ? 10 : 10.4);
    height[1] = first;
    const fitted = new Uint8Array(height.length).fill(1);
    const points = [[0, 0], [89, 0]];
    settleRoadGrid({ g: 0.5, at: i => i, inBox: i => i >= 0 && i < 180 }, [{ points, cyclic: false }], height, fitted);
    return height;
  };
  const a = solve(10);
  const b = solve(10.2);
  assert.notEqual(a[1], b[1]);
  const moved = [...a].findLastIndex((z, i) => z !== b[i]);
  assert.ok(moved < 80, `changed a vertex ${moved / 2} m along the road`);
});

test("a straight road beside a lower ribbon also holds the outer half metre across it", () => {
  const g = 0.5;
  const at = (i, j) => j * 32 + i;
  const height = Float64Array.from({ length: 32 * 8 }, (_, c) => c < 4 * 32 ? 10 : 9.6);
  const fitted = new Uint8Array(height.length).fill(1);
  const travel = [{ points: [[0, 1.5], [15, 1.5]], cyclic: false }];
  const x = [], y = [], sections = [];
  for (let i = 0; i < 31; i++) {
    x.push(i * g, i * g);
    y.push(2, 1.5);
    sections.push({ ids: [2 * i, 2 * i + 1] });
  }
  settleRoadGrid({ g, at, inBox: (i, j) => i >= 0 && i < 32 && j >= 0 && j < 8 }, travel, height, fitted, { x, y, sections });
  for (let i = 0; i < 31; i++) {
    assert.ok(Math.abs(height[at(i, 4)] - height[at(i, 3)]) / g <= 0.401);
    assert.equal(height[at(i, 2)], 10);
    assert.equal(height[at(i, 5)], 9.6);
  }
});
