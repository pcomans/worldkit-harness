"""How dense and how green a grown crown reads, without Blender. Pure NumPy.

The leaves are placed as the scene places them (prototype blade vertices,
rotated, scaled, moved), then measured the way the round-2 arborist review
measured the rendered scenes:

- leaf area index: one-sided leaf area over the convex hull of the crown's
  footprint seen from above;
- gap fraction from the side and the front: the share of the crown's
  convex hull not covered by leaf, on a 2 cm grid. Much of it lies outside
  the crown's own billowing outline, so also:
- holes from the side and the front: sky seen through the crown, the share
  of cells inside the outline (leaf on both sides, across and up) not
  covered;
- underside share: of the leaves in the near 40 % of the crown, the share
  whose rust underside faces a camera on the street side (-y).
"""
import numpy as np

import leaves

NV, NU = 22, 11            # blade grid of a prototype (leaves.leaf)


def prototypes(count=12):
    rng = np.random.default_rng(np.random.SeedSequence([7041, 3]))   # as model.leaf_prototypes
    out = []
    for _ in range(count):
        v, q, _, part = leaves.leaf(rng)
        g = v[:NV*NU].reshape(NV, NU, 3)
        a, b, c, d = g[:-1, :-1], g[:-1, 1:], g[1:, 1:], g[1:, :-1]
        area = (.5*np.linalg.norm(np.cross(b - a, d - a), axis=-1)
                + .5*np.linalg.norm(np.cross(b - c, d - c), axis=-1)).sum()
        out.append((v[:NV*NU], area))
    return out


def rotation(e):
    """Blender XYZ Euler angles (n, 3) to matrices (n, 3, 3)."""
    cx, cy, cz = np.cos(e).T
    sx, sy, sz = np.sin(e).T
    one, zero = np.ones_like(cx), np.zeros_like(cx)
    Rx = np.stack([one, zero, zero, zero, cx, -sx, zero, sx, cx], -1).reshape(-1, 3, 3)
    Ry = np.stack([cy, zero, sy, zero, one, zero, -sy, zero, cy], -1).reshape(-1, 3, 3)
    Rz = np.stack([cz, -sz, zero, sz, cz, zero, zero, zero, one], -1).reshape(-1, 3, 3)
    return Rz @ Ry @ Rx


hull_area = leaves.hull_area


def grid(xy, cell=.02):
    idx = np.floor((xy - xy.min(0))/cell).astype(int)
    g = np.zeros(idx.max(0) + 1, bool)
    g[idx[:, 0], idx[:, 1]] = True
    return g


def holes(g):
    """Share of the cells inside the outline of a coverage grid not covered."""
    def between(a):
        c = np.cumsum(a, 0)
        return (c > 0) & (c < c[-1:]) | a
    inside = between(g) & between(g.T).T
    return 1 - g.sum()/inside.sum()


def crown(placed, count=12):
    """Leaf area index, side and front gap fractions, underside share."""
    protos = prototypes(count)
    R = rotation(placed['rot'])
    S, P, K = placed['scale'], placed['pos'], placed['proto']
    pts, area = [], 0.
    for k, (blade, a) in enumerate(protos):
        m = K == k
        w = np.einsum('nij,vj->nvi', R[m] * S[m, None, None], blade) + P[m, None, :]
        pts.append(w.reshape(-1, 3))
        area += a * (S[m]**2).sum()
    W = np.concatenate(pts)
    out = dict(leaves=len(P), area=area, lai=area/hull_area(W[:, :2][::5]))
    for name, ax in (('side', [0, 2]), ('front', [1, 2])):
        xy = W[:, ax]
        g = grid(xy)
        out[name + '_gap'] = 1 - g.sum()*.02**2/hull_area(xy[::5])
        out[name + '_holes'] = holes(g)
    N = R[:, :, 2]                                    # upper face normal
    near = P[:, 1] < np.percentile(P[:, 1], 40)
    out['underside'] = float((N[near, 1] > 0).mean())
    return out
