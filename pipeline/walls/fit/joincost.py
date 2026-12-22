"""Score predicted side effects throughout the extended variable resolution lattice."""

import ctypes as ct
import time

import numpy as np
from blocks import P
from candidates import evidence
from field import I, home
from grade_graph import folderresult
from terrace import graph24, read_full, write_full

libcost = ct.CDLL(str(home / "outercost2.so"))
libcost.cost.argtypes = [P, I, P, P, P, P, I, P, P]
libcost.cost.restype = I


def terms(pts, dist, x, y, group, n, *, vertex=False):
    a, d, b, c = [np.ascontiguousarray(q, "f") for q in (pts, dist, x, y)]
    g = np.ascontiguousarray(group, "i")
    assert a.shape == (len(d), 9) and d.shape == b.shape == c.shape == g.shape
    out = np.zeros((n, 16), "d")
    drift = np.zeros((len(d), 4), "f") if vertex else None
    if libcost.cost(
        a.ctypes.data,
        len(a),
        d.ctypes.data,
        b.ctypes.data,
        c.ctypes.data,
        g.ctypes.data,
        n,
        out.ctypes.data,
        drift.ctypes.data if vertex else None,
    ):
        raise ValueError("cost bounds")
    return (out, drift) if vertex else out


def take(
    scores,
    *,
    weak=0.32,
    short=1.0,
    long=2.0,
    gross=0.25,
    far=1.0,
    outside=1.0,
    unknown=0.0,
    exit=0.0,
    minseed=0.12,
    minarea=0.5,
):
    (
        area,
        _benefit,
        uncertain,
        _total,
        s,
        l,
        ds,
        dl,
        ts,
        tl,
        seed,
        us,
        ul,
        inside,
        beyond,
        arrival,
    ) = scores.T
    gain = inside + outside * beyond
    price = (
        weak * uncertain
        + short * s
        + long * l
        + far * (ts + tl)
        + gross * (ds + dl)
        + unknown * (us + ul)
        + exit * arrival
    )
    return (gain > price) & (seed >= minseed) & (area > minarea)


def run(name, local, proposal, variants, threshold=0.025):
    start = time.time()
    g, more, a, e, d, _w = graph24(name)
    x = read_full(g, more, local)
    y = read_full(g, more, proposal)
    group, score = evidence(a, e, d, x, y, threshold)
    del e
    t = terms(a, d, x, y, group, len(score))
    print("all", len(t), "components", t.sum(0).round(1), flush=True)
    for tag, opt in variants.items():
        if (folderresult / tag / "meta.json").exists():
            continue
        use = take(t, **opt)
        print("keep", tag, int(use.sum()), t[use].sum(0).round(1), flush=True)
        z = np.where(np.r_[use, False][group], y, x)
        write_full(
            g,
            more,
            name,
            tag,
            {
                "method": "wholeRisk",
                "arms": [local, proposal],
                "options": opt,
                "threshold": threshold,
            },
            z,
            start,
        )
