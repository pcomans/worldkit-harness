"""Propose level breaks by votes of adjacent first-return cells. Only within mapped hosts of fitted walls."""

import itertools

import numpy as np
import shapely as sh
from scipy.ndimage import maximum_filter1d


def principal(geom):
    xy = np.asarray(geom.exterior.coords)
    d = xy[1:] - xy[:-1]
    length = np.linalg.norm(d, axis=1)
    unit = (d[:, 0] + 1.0j * d[:, 1]) / np.maximum(0.001, length)
    v = np.dot(unit**4, length)
    if abs(v) < 0.10 * length.sum():
        v = unit[np.argmax(length)] ** 4
    theta = np.angle(v) * 0.25
    s = np.sin(theta)
    c = np.cos(theta)
    return np.array([[c, s], [-s, c]])


def neighbors(xy):
    # Source pixels are centers on a fixed one metre grid, including sloping roofs.
    i = np.rint(xy - xy.min(0)).astype("i")
    height = i[:, 1].max() + 2
    a = i[:, 0] * height + i[:, 1]
    order = np.argsort(a)
    q = a[order]
    if np.any(np.diff(q) < 1):
        raise ValueError("duplicate cell")
    right = np.c_[a + height, a + 1].ravel()
    k = np.minimum(len(a) - 1, np.searchsorted(q, right))
    good = q[k] == right
    return np.flatnonzero(good) // 2, order[k[good]], np.flatnonzero(good) % 2


def propose(
    geom,
    data,
    wallaxes,
    *,
    outlined=True,
    limit=24,
    support=2.65,
    step=1.15,
    returned=True,
):
    xy, z = data
    tangents = principal(geom)
    c = np.asarray(geom.centroid.coords[0])
    p = np.asarray(geom.exterior.coords)
    axes = list(wallaxes)

    def add(n, s, w):
        # Prefer an original map edge when two nearly coincide.
        a = c + n * s
        t = np.array([-n[1], n[0]])
        for x, old, u, d in axes:
            if abs(old @ n) > 0.999 and abs((x - a) @ old) < 0.5:
                return
        axes.append((a - 0.5 * w * t, n, t, w))

    if outlined:
        for u, v in itertools.pairwise(p):
            span = np.linalg.norm(v - u)
            if span < 2.4:
                continue
            n = np.array([u[1] - v[1], v[0] - u[0]]) / span
            s = (u - c) @ n
            cuts = (p - u) @ n
            if cuts.min() < -0.8 and cuts.max() > 0.8:
                add(n, s, span)
    if not returned:
        return axes
    i, j, k = neighbors(xy)
    delta = abs(z[i] - z[j])
    use = delta > step
    if not use.any():
        return axes
    v = (xy[i[use]] + xy[j[use]]) * 0.5 - c
    power = np.clip(delta[use] / 2.0, 0.50, 1.50)
    k = k[use]
    for n in tangents:
        proj = v @ n
        w = power * (abs(n[k]) ** 1.65)
        if w.sum() < support:
            continue
        b = np.rint(proj * 2).astype("i")
        start = b.min()
        counts = np.bincount(b - start, w)
        rates = np.convolve(np.pad(counts, 1), [0.52, 1.0, 0.52], "valid")
        peak = np.flatnonzero(
            (rates == maximum_filter1d(rates, 5)) & (rates >= support)
        )
        rank = peak[np.argsort(-rates[peak], kind="stable")[:limit]]
        for ix in rank:
            selected = abs(b - start - ix) <= 1
            s = np.average(proj[selected], weights=w[selected])
            add(n, s, rates[ix])
    return axes


def backed(
    geom, z, xy, h, *, lower=0.18, minarea=24.0, density=0.58, coverage=0.24, band=0.50
):
    # Look for support of the *part* when a local high terrace has no mapped wall on each side.
    if geom.area < minarea:
        return False
    sh.prepare(geom)
    subset = h[sh.contains_xy(geom, *xy.T)]
    return (
        len(subset) >= geom.area * density
        and np.mean(subset < z - band) <= lower
        and np.mean(abs(subset - z) <= band) >= coverage
    )
