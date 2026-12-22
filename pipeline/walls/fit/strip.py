"""Resolve a thin vertical screen from repeated upper returns on a mapped barrier."""

import functools

import numpy as np
from estimator import link_fit
from field import fitting_tiles, home
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


@functools.lru_cache(1)
def observed(areas, n):
    a = np.zeros((n, 21, 9), "i")
    for tile in areas:
        path = home / "graphs" / ("raw-" + tile + ".npz")
        if path.is_file():
            s = np.load(path)
            a[s["i"]] = s["profiles"][:, 35:56, :]
    return a


def details(
    raw,
    h,
    *,
    peak=0.25,
    span=0.45,
    raise_min=0.29,
    raise_max=3.8,
    n=12,
    reach=0.23,
    maxwidth=0.36,
    dense=0.34,
    up=0.035,
    spread=0.82,
    wallband=-1.0e4,
    drop=-1.0e4,
):
    center = raw.shape[1] // 2
    q = raw[:, center - 9 : center + 10]
    x = np.arange(-9, 10) * 0.1
    count = q[:, :, 0]
    hi = np.where(count >= 2, q[:, :, 6] * 0.01 + 30, -np.inf)
    lo = q[:, :, 3] * 0.01 + 30
    mid = q[:, :, 4] * 0.01 + 30
    upper = q[:, :, 5] * 0.01 + 30
    z = np.max(np.where(abs(x) < reach, hi, -1.0e4), axis=1)
    # Require a vertical curtain of returns, including near the top, rather than a single tall point.
    fan = (
        (count >= n)
        & (upper - lo > span)
        & (hi >= z[:, None] - 0.13)
        & (upper > h[:, None] + dense)
        & (z[:, None] - upper < spread)
        & (abs(x) < reach)
    )
    mass = np.where(fan, count, 0.0)
    supported = (hi >= z[:, None] - 0.18) & (count > 1)
    amax = np.max(np.where(supported, x, -1.0), 1)
    amin = np.min(np.where(supported, x, 1.0), 1)
    thin = amax - amin < maxwidth
    above = (mid > z[:, None] - peak) & (count > 1)
    low = (np.sum(~above[:, :6] & (count[:, :6] > 1), 1) >= 3) & (
        np.sum(~above[:, 13:] & (count[:, 13:] > 1), 1) >= 3
    )
    # A vertically distributed stripe should not be dominated by a compact cap.
    vertical = z - np.max(np.where((count > 2) & (abs(x) < reach), upper, -1.0e5), 1)
    wall = (vertical >= wallband) & (np.max(np.where(fan, mid, -1.0e5), 1) >= h + drop)
    ok = wall & low & fan.any(1) & thin & (z > h + raise_min) & (z < h + raise_max)
    width = np.clip(0.045 + (amax - amin) * 0.50, 0.09, 0.24)
    center = np.sum(mass * x, 1) / np.maximum(1.0, mass.sum(1))
    return ok, z - up, width, center


def select(
    plan,
    previous,
    raw,
    active,
    *,
    distance=2.6,
    jump=0.20,
    fit=0.14,
    more=False,
    **kwargs,
):
    ok, top, width, center = details(raw, previous, **kwargs)
    valid = ok & active
    # Working edges are only adjacent segments at degree-two shared nodes.
    i, j = plan["pairs"].T
    plain = plan["degree"][plan["edge"].ravel()[i]] == 2
    s, t = i // 2, j // 2
    keep = plain & (s < t) & valid[s] & valid[t] & (abs(top[s] - top[t]) < jump)
    a, b = s[keep], t[keep]
    n = len(valid)
    graph = coo_matrix((np.ones(len(a)), (a, b)), shape=(n, n))
    _, label = connected_components(graph, directed=False)
    length = np.bincount(label, plan["length"] * valid)
    take = valid & (length[label] >= distance)
    level = link_fit(top, np.ones(n), a, b, fit, 0.075, passes=5)
    if more:
        return take, level, width, center, a, b
    return take, level


def apply(plan, b, active, settings):
    opts = dict(settings)
    plan_change = opts.pop("plan", True)
    raw = observed(tuple(fitting_tiles()), len(active))
    pick, ht, w, c, _s, _t = select(plan, b["centroid"], raw, active, more=True, **opts)
    ends = np.repeat(ht[:, None], 2, axis=1)
    i, j = plan["pairs"].T
    legal = (
        pick[i // 2]
        & pick[j // 2]
        & (plan["degree"][plan["edge"].ravel()[i]] == 2)
        & (abs(ht[i // 2] - ht[j // 2]) <= opts.get("jump", 0.20))
    )
    ii = i[legal]
    jj = j[legal]
    ends.ravel()[ii] = (ht[ii // 2] + ht[jj // 2]) * 0.5
    new = b["h"].copy()
    new[pick] = ends[pick]
    peak = b["peak"].copy()
    hit = b["hit"].copy()
    if plan_change:
        peak[pick, 2] = w[pick]
        peak[pick, 3] = c[pick]
        hit[pick] = True
    return dict(
        b,
        h=new,
        centroid=new.mean(1),
        tag=np.where(pick, 8, b["tag"]),
        hit=hit,
        quality=np.where(pick, 0.78, b["quality"]),
        peak=peak,
        screen=pick,
    )
