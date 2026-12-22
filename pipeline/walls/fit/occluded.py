"""Recognize a short gap between observed compatible crests in the connected map graph."""

import numpy as np


def confidence(b):
    a = b["peak"]
    w = a[:, 2]
    off = abs(a[:, 3])
    # A broad unbroken surface over a wall is consistent with occlusion. Width is
    # evidence, never an absolute threshold for replacing a mapped step.
    return np.where(
        b["hit"],
        np.clip(
            0.35 * b["quality"]
            + 0.30 * np.clip(a[:, 9] / 1.15, 0, 1)
            + 0.20 * a[:, 12]
            + 0.15 * np.max(a[:, 14:16], 1)
            - 0.55 * np.clip((w - 0.52) / 0.6, 0, 1)
            - 0.21 * np.clip((off - 0.1) / 0.2, 0, 1),
            0.0,
            1.0,
        ),
        0.0,
    )


def propose(
    p,
    level,
    quality,
    active,
    *,
    span=4.0,
    end=0.56,
    maxcred=0.52,
    angle=26.0,
    jump=0.68,
    tilt=0.09,
    min_straight=0.85,
    down=False,
):
    # Graph arcs are endpoint indices. An incoming arc leaves the next segment by the opposite end.
    n = len(level)
    other = np.full(n * 2, -1, "i")
    a, b = p["pairs"].T
    degree = p["degree"][p["edge"].ravel()]
    keep = (degree[a] == 2) & (abs(p["angle"] - np.pi) <= np.deg2rad(angle))
    other[a[keep]] = b[keep]
    L = p["length"]
    xy = p["xy"][p["edge"]]
    use = active & (quality >= end)
    jj = np.flatnonzero((other >= 0) & np.repeat(use, 2))
    dd = level[other[jj] // 2] - level[jj // 2]
    if down:
        dd = abs(dd)
    ids = jj[dd > jump]
    candidates = []
    for e in ids:
        i = e // 2
        y0 = level[i]
        nxt = other[e]
        dist = 0.0
        path = []
        scores = []
        # A single isolated return is not an anchor.
        before = other[e ^ 1]
        if (
            before < 0
            or not active[before // 2]
            or abs(y0 - level[before // 2]) > 0.16 + tilt * L[i]
        ):
            continue
        while nxt >= 0 and dist <= span and len(path) < 50:
            j = nxt // 2
            if j == i or not active[j]:
                break
            y1 = level[j]
            delta = y1 - y0
            k = other[nxt ^ 1]
            if abs(delta) < 0.13 + tilt * (dist + 0.5 * (L[i] + L[j])) and len(path):
                if (
                    e > nxt
                    or not use[j]
                    or k < 0
                    or not active[k // 2]
                    or abs(y1 - level[k // 2]) > 0.16 + tilt * L[j]
                ):
                    break
                if np.mean(scores) > maxcred:
                    break
                r = np.linalg.norm(xy[j, nxt % 2] - xy[i, e % 2])
                if r < dist * min_straight:
                    break
                rate = delta / (dist + (L[i] + L[j]) * 0.5)
                targets = []
                for t, pos in path:
                    h = y0 + rate * (0.5 * L[i] + pos + L[t // 2] * np.arange(2))
                    targets.append((t // 2, h if t % 2 == 0 else h[::-1]))
                candidates.append((dist, e, targets))
                break
            if abs(delta) < jump * 0.48 or (not down and delta < 0.0):
                break
            scores.append(quality[j])
            path.append((nxt, dist))
            dist += L[j]
            nxt = k
    out = np.repeat(level[:, None], 2, 1)
    change = np.zeros(n, bool)
    for _, _, targets in sorted(candidates, key=lambda v: v[:2]):
        if any(change[j] for j, q in targets):
            continue
        for j, q in targets:
            change[j] = True
            out[j] = q
    return change, out


def repair(p, b, active, params):
    flag, new = propose(p, b["centroid"], confidence(b), active, **params)
    # The inferred crest has no measured thickness or candidate mode there.
    y = b["h"].copy()
    y[flag] = new[flag]
    return dict(
        b,
        h=y,
        centroid=y.mean(1),
        tag=np.where(flag, 7, b["tag"]),
        quality=np.where(flag, 0.25, b["quality"]),
        hit=b["hit"] & ~flag,
        occluded=flag,
    )
