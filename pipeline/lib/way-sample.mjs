// The ground the fit along each way sees (docs/GRADING.md, The ground the
// fit sees): the survey's heights inside the way's mapped width, as they
// are. A cell is read along each of its travel lines, a region's triangle
// over its area; nothing beyond the mapped width is read.

import { ON_EDGE_M, nearestOn } from "./way-geometry.mjs";

// A sampler over `elevation` ((east, north, the piece's way) → metres) for a survey of
// resolution `surveyM`: sample(piece, visit) visits each sample of a piece
// (way-surface.mjs: its plan corners P = [L0, R0, L1, R1], a triangle [p,
// q, r, r]; `reach`, the segments [a, b, half width] of its run's line it
// lies along; a cell's `travel`) as { p, z, weight } and, in a cell, the
// travel line `lane` it lies on and t, its place between the cell's two
// stations. Samples lie no further apart than the survey's resolution,
// at least two to a line (one sees only the mean of a line's two ends, and
// leaves heights alternating from one station to the next unseen), each at
// the middle of its part and weighed by the area it stands for: in a cell,
// its part of its line times the line's share of the width (the part
// across nearer that line than any other). Where a travel line between two
// stations cuts the inside of a curve beyond the mapped width, it is read
// at the width's edge nearest; a region's sample beyond the mapped width
// (a corner cut tighter than the width) is not read.
// A sample where `elevation` reads nothing (null: off the survey) is not
// read either: never taken for a height of 0 m. A point of the ground no
// sample reads is then refused by the fit (way-solve.mjs), its stretch left
// out and listed.
export function makeSampler(elevation, surveyM) {
  const within = (p, reach) => reach.some(([a, b, half]) => nearestOn(p, a, b).d <= half + ON_EDGE_M);
  const edgeOf = (p, reach) => {
    const [a, b, half] = reach.reduce((best, segment) => (nearestOn(p, segment[0], segment[1]).d - segment[2] < nearestOn(p, best[0], best[1]).d - best[2] ? segment : best));
    const { t, d } = nearestOn(p, a, b);
    const foot = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return [foot[0] + ((p[0] - foot[0]) * half) / d, foot[1] + ((p[1] - foot[1]) * half) / d];
  };
  return ({ P: [L0, R0, L1, R1], reach, travel, way }, visit) => {
    const along = Math.max(Math.hypot(L1[0] - L0[0], L1[1] - L0[1]), Math.hypot(R1[0] - R0[0], R1[1] - R0[1]));
    const across = Math.max(Math.hypot(L0[0] - R0[0], L0[1] - R0[1]), Math.hypot(L1[0] - R1[0], L1[1] - R1[1]));
    const nt = Math.max(2, Math.ceil(along / surveyM));
    // The area about (t, w) per unit of t and of w.
    const jacobian = (t, w) => {
      const dt = [0, 1].map((i) => (1 - w) * (R1[i] - R0[i]) + w * (L1[i] - L0[i]));
      const dw = [0, 1].map((i) => (1 - t) * (L0[i] - R0[i]) + t * (L1[i] - R1[i]));
      return Math.abs(dt[0] * dw[1] - dt[1] * dw[0]);
    };
    if (travel) {
      const [a, b] = travel.across;
      travel.points[0].forEach((start, lane) => {
        for (let k = 0; k < nt; k += 1) {
          const t = (k + 0.5) / nt;
          const w = (i) => (1 - t) * a[i] + t * b[i];
          const share = (lane + 1 < a.length ? (w(lane) + w(lane + 1)) / 2 : 1) - (lane > 0 ? (w(lane - 1) + w(lane)) / 2 : 0);
          const on = [0, 1].map((i) => (1 - t) * start[i] + t * travel.points[1][lane][i]);
          const p = within(on, reach) ? on : edgeOf(on, reach);
          const z = elevation(p[0], p[1], way);
          if (z == null) continue;
          visit({ p, z, weight: (jacobian(t, w(lane)) * share) / nt, lane, t });
        }
      });
      return;
    }
    const nv = Math.max(2, Math.ceil(across / surveyM));
    for (let k = 0; k < nt; k += 1) {
      for (let j = 0; j < nv; j += 1) {
        const [t, w] = [(k + 0.5) / nt, (j + 0.5) / nv];
        const p = [0, 1].map((i) => (1 - t) * ((1 - w) * R0[i] + w * L0[i]) + t * ((1 - w) * R1[i] + w * L1[i]));
        const z = within(p, reach) ? elevation(p[0], p[1], way) : null;
        if (z != null) visit({ p, z, weight: jacobian(t, w) / (nt * nv) });
      }
    }
  };
}
