"""Measures of a grown specimen on its real geometry, without Blender.

Sky through the crown seen from the street, and how low wood and leaves
come over the sidewalk, the parking lane and the travel lane. NumPy only.
"""
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

import growth
import shoot

PX = .01      # metres per raster cell


def wood_samples(g, zmin=-1e9):
    """Points along every branch segment with the radius the tube has there."""
    P, par = g['P'], g['parent']
    node, start = growth.swept_radii(g)
    i = np.flatnonzero(par >= 0)
    a, b = P[par[i]], P[i]
    n = np.maximum(1, np.ceil(np.linalg.norm(b - a, axis=1) / (PX / 2)).astype(int))
    seg = np.repeat(np.arange(len(i)), n)
    t = (np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)) / np.repeat(n, n)
    pts = a[seg] + (b - a)[seg] * t[:, None]
    rad = start[i][seg] * (1 - t) + node[i][seg] * t
    keep = pts[:, 2] > zmin
    return pts[keep], rad[keep]


def _max_filter(M, k):
    p = k // 2
    M = sliding_window_view(np.pad(M, ((p, p), (0, 0))), k, axis=0).max(-1)
    return sliding_window_view(np.pad(M, ((0, 0), (p, p))), k, axis=1).max(-1)


def _hull(M):
    """Fill each row and column between its first and last set cell."""
    H = np.zeros_like(M)
    for i in np.flatnonzero(M.any(1)):
        c = np.flatnonzero(M[i])
        H[i, c[0]:c[-1] + 1] = True
    V = np.zeros_like(M)
    for j in np.flatnonzero(M.any(0)):
        c = np.flatnonzero(M[:, j])
        V[c[0]:c[-1] + 1, j] = True
    return H & V


def _side(g):
    """The crown from the street (looking along -Y, orthographic), on a
    PX raster: where leaves and twigs stand, and where anything stands,
    wood included; rows from the lowest 2 % of the leaves up."""
    S = g['sites']
    leaf_z = np.concatenate([Q[:, 2] for Q, _ in growth.shoot_points(S, 'leaf', 5)])
    zb = float(np.percentile(leaf_z, 2))
    lo = np.r_[S['pos'][:, 0].min() - 1, zb - .1]
    hi = np.r_[S['pos'][:, 0].max() + 1, S['pos'][:, 2].max() + 1]
    shape = tuple(np.ceil((hi - lo) / PX).astype(int) + 1)
    crown = np.zeros(shape, bool)
    occ = np.zeros(shape, bool)

    def mark(G, Q):
        ij = np.floor((Q - lo) / PX).astype(int)
        ok = (ij >= 0).all(1) & (ij[:, 0] < shape[0]) & (ij[:, 1] < shape[1])
        G[ij[ok, 0], ij[ok, 1]] = True

    M = shoot.meshes()
    R = growth.euler(S['rot']) * S['scale'][:, None, None]
    for k in np.unique(S['proto']):
        # Leaf quads are about 1 cm: their corners and centres fill the cells.
        m = M[k]
        V = np.concatenate([m['V'], m['V'][m['quads']].mean(1)])
        idx = np.flatnonzero(S['proto'] == k)
        for c in range(0, len(idx), 128):
            j = idx[c:c + 128]
            Q = (np.einsum('nij,vj->nvi', R[j], V) + S['pos'][j, None, :]).reshape(-1, 3)[:, [0, 2]]
            mark(crown, Q)
            mark(occ, Q)
    W, rad = wood_samples(g, zb)
    for k in np.unique(np.ceil(rad / PX).astype(int)):
        sel = np.ceil(rad / PX).astype(int) == k
        Q = W[sel][:, [0, 2]]
        for dx in range(-k + 1, k):
            for dz in range(-k + 1, k):
                mark(occ, Q + np.r_[dx, dz] * PX)
    return crown, occ


def _closed(M, metres):
    """M closed over about `metres`, on a raster four times coarser."""
    f = 4
    sh = (M.shape[0] // f, M.shape[1] // f)
    C = M[:sh[0] * f, :sh[1] * f].reshape(sh[0], f, sh[1], f).any((1, 3))
    k = int(metres / (PX * f)) | 1
    C = ~_max_filter(~_max_filter(C, k), k)
    C = np.repeat(np.repeat(C, f, 0), f, 1)
    return np.pad(C, ((0, M.shape[0] - C.shape[0]), (0, M.shape[1] - C.shape[1])))


def side_gap(g, side=None):
    """Share of sky seen through the crown from the street: within the
    crown's outline, closed over 0.45 m and filled row and column wise,
    below which nothing of leaves, twigs or wood stands."""
    crown, occ = side or _side(g)
    C = _hull(_closed(crown, .45))
    return round(1 - float((occ & C).sum() / C.sum()), 3)


def outline(g, side=None):
    """The crown's outline from the street, closed over 0.3 m and filled
    across each row: how much of its bounding box it fills (an ellipse
    0.785, a box 1), and its width a tenth of the way down from the top
    and up from the bottom, over its widest (an ellipse 0.6)."""
    crown, occ = side or _side(g)
    C = _closed(crown, .3)
    wid = C.sum(0)                       # columns are heights
    rows = np.flatnonzero(wid >= .4 * wid.max())
    S = np.zeros_like(C)
    for j in rows:
        c = np.flatnonzero(C[:, j])
        S[c[0]:c[-1] + 1, j] = True
    w = S.sum(0)[rows[0]:rows[-1] + 1]
    xs = np.flatnonzero(S.any(1))
    n = len(w)
    return dict(fill=round(float(w.sum() / (n * (xs[-1] - xs[0] + 1))), 3),
                top=round(float(w[int(.9 * n)] / w.max()), 2),
                bottom=round(float(w[int(.1 * n)] / w.max()), 2))


def clearance(g):
    """Lowest wood or leaf over the sidewalk, over the parking lane and over
    the travel lane (m above the surface below it), outside the cutout and
    the stem; and how many points come lower than the rule allows."""
    site = g['spec']['site']
    pts = [Q for Q, _ in growth.shoot_points(g['sites'], 'all')]
    W, rad = wood_samples(g, .2)
    pts.append(W - np.c_[0 * rad, 0 * rad, rad])
    Q = np.concatenate(pts)
    rule = growth.clearance(site, Q[:, 0], Q[:, 1])
    # The cutout and the stem are free of the rule (the trunk goes into the soil).
    out = dict(below_rule=int(((rule > 0) & (Q[:, 2] < rule - 1e-6)).sum()))
    free = rule == 0
    cf = site['curb_face']
    for name, sel, ground in (('walk', Q[:, 1] <= cf, 0.),
                              ('parking', (Q[:, 1] > cf) & (Q[:, 1] <= cf + growth.PARKING_W), -growth.CURB_H),
                              ('travel', Q[:, 1] > cf + growth.PARKING_W, -growth.CURB_H)):
        s = sel & ~free
        out[name] = round(float(Q[s, 2].min() - ground), 2) if s.any() else None
    return out
