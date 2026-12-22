"""Keep survey support patches whole where possible. This is reconstruction only."""

import ctypes as ct

import numpy as np
from blocks import P
from field import I, home
from grade_graph import solve, values
from smooth import ease

reg = ct.CDLL(str(home / "growcore.so"))
reg.grow.argtypes = [P, I, P, I, P, P, P]
reg.grow.restype = I


def grow(pts, pair, areas, threshold=0.35, vertical=0.092, across=0.14):
    a = np.ascontiguousarray(pts, "f")
    e = np.ascontiguousarray(pair, "i")
    w = np.ascontiguousarray(areas, "f")
    opts = np.array([threshold, vertical, across], "f")
    assert (
        a.shape[1] == 9
        and e.shape[1] == 2
        and w.shape == (len(a),)
        and np.isfinite(a).all()
        and (w > 0).all()
    )
    result = np.zeros((len(a), 5), "f")
    code = reg.grow(
        a.ctypes.data,
        len(a),
        e.ctypes.data,
        len(e),
        w.ctypes.data,
        opts.ctypes.data,
        result.ctypes.data,
    )
    if code:
        raise ValueError("invalid links")
    return result


def fit(
    pts,
    stats,
    pair,
    area=4.0,
    spread=0.30,
    anchors=0.50,
    drop=0.1,
    open_strength=0.97,
    max_adjust=6.0,
    passes=28,
    **params,
):
    mass, seed, width, _deviation, _peak = stats.T
    linked = (seed >= anchors) & (mass >= 0.65)
    broad = (mass >= area) & (width >= spread)
    good = broad | linked
    a = pts.copy()
    # Enforce supported components as a whole. Local small departures can still use a ground observation.
    dz = a[:, 3] - a[:, 2]
    grade = (abs(dz) < 0.36) & (a[:, 6] > 0.20)
    weight = np.where(good, open_strength, np.where(grade, 1.0, drop))
    weight *= ease((max_adjust - np.maximum(dz, -dz * 3.5)) / (max_adjust * 0.20))
    a[:, 6] *= weight
    a[:, 7] = good | grade
    ops = {"gain": 2.8, "open_weight": 0.50, "damping": 0.16, "base": 0.095}
    ops.update(params)
    return solve(a, pair, passes=passes, **ops)


def raw_input(graph, inner=0.08, full=4.0, outer=4.95, limit=8.5):
    a = values(
        graph,
        limit=limit,
        negative=0.4,
        full=full,
        inner=inner,
        outer=outer,
        seed=0.19,
        trust=0.5,
        erosion=0.84,
    )
    # Participation varies with the observed support. A plane that continues beyond the final blend still matters for linkage.
    a[:, 8] = (
        graph["free"]
        * ease((graph["distance"] - inner) / 0.28)
        * ease((outer - graph["distance"]) / (outer - full))
    )
    return a
