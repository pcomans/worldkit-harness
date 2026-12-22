"""Use sub-meter observations to restore detail in the near-wall zone, independent of evaluation."""

import functools

import numpy as np
from field import fitting_tiles, origin
from skin import folder0
from smooth import ease
from surface import readz


def gridkey(p):
    a = np.rint(p * 4).astype("i8")
    return (a[:, 0] + 100000) * 200001 + a[:, 1] + 100000


@functools.lru_cache(1)
def borders():
    p = []
    v = []
    for t in fitting_tiles():
        path = folder0 / (t + "-boundary.npz")
        if path.exists():
            a = np.load(path)
            p.append(a["xy"])
            v.append(a["obs"])
    if not p:
        return np.empty(0, "i8"), None
    k = gridkey(np.concatenate(p))
    k, ids = np.unique(k, return_index=True)
    return k, np.concatenate(v)[ids]


def observations(a):
    use = a["distance"] <= 5.6
    ix = a["near"][use]
    k = a["key"]
    w = readz(folder0 / (k + ".zst"))
    v = w["observations"]
    assert len(v) == len(ix)
    tile = k.rsplit("_", 2)[0]
    xy = a["xy"][ix]
    at = (np.abs(xy - origin(tile)) == 600.0).any(axis=1)
    if at.any():
        index, values = borders()
        keys = gridkey(xy[at])
        q = np.searchsorted(index, keys)
        assert np.array_equal(index[q], keys)
        v[at] = values[q]
    return ix, a["distance"][use], a["index"][use], v, w["protected"] > 0


def plane_stats(row):
    n, z, x, y, s, r = row.T
    slope = np.hypot(x, y)
    support = ease((n - 6.0) / 14.0) * ease((r - 0.125) / 0.185)
    quality = ease((0.138 - s) / 0.099) * ease((1.0 - slope) / 0.40)
    return z, np.nan_to_num(support * quality)


def propose(z, v, obstacle, d, allow, policy):
    raw, qa = plane_stats(v[:, :6])
    ground, qg = plane_stats(v[:, 6:])
    options = {
        "planeG": (1.45, 0.0, 0, 1.0),
        "planeR": (0.0, 1.45, 1, 1.0),
        "planeBoth": (1.65, 1.45, 0, 1.0),
        "planeClose": (0.5, 0.55, 0, 1.0),
        "planeFar": (2.8, 2.8, 0, 1.0),
        "planeTall": (4.8, 4.8, 0, 1.0),
        "planeHalf": (1.65, 1.45, 0, 0.5),
        "planeOpen": (1.65, 1.45, 1, 1.0),
    }
    if policy not in options:
        raise ValueError(policy)
    g, a, prior, gain = options[policy]

    def w(y, ok, r):
        if r == 0:
            return np.zeros(len(z))
        return np.nan_to_num(ok * ease((r - abs(y - z)) / (r * 0.25)))

    wa = w(raw, qa, a)
    wg = w(ground, qg, g)
    if prior:
        wg *= 1.0 - wa
    else:
        wa *= 1.0 - wg
    reach = ease((d - 0.20) / 0.42) * ease((4.80 - d) / 0.92)
    weight = reach * ~obstacle * allow * gain
    delta = wg * np.nan_to_num(ground - z) + wa * np.nan_to_num(raw - z)
    return z + weight * delta


def refine(a, f, z, policy):
    if not (a["distance"] <= 4.80).any():
        return z
    ix, d, idx, v, obstacle = observations(a)
    use = f["active"][idx] & np.isfinite(z[ix])
    out = z.copy()
    out[ix] = propose(z[ix], v, obstacle, d, use, policy)
    if not np.array_equal(np.isfinite(z), np.isfinite(out)):
        raise ValueError("lost terrain support")
    return out
