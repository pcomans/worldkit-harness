import ctypes as ct
import time

import numpy as np
from blocks import P
from field import I, home
from grade_graph import folderresult
from terrace import graph24, read_full, write_full

solver = ct.CDLL(str(home / "l1grade.so"))
solver.trend_with_gap.argtypes = [P, I, P, I, P, P, P, P, P, P]
solver.trend_with_gap.restype = I


def solve_trend(
    pts,
    pair,
    d,
    x,
    y,
    *,
    short=0.85,
    long=1.9,
    prior=0.0,
    unknown=0.30,
    far=0.55,
    threshold=0.035,
    step=0.85,
    quadratic=0.075,
    confidence=0.22,
    steps=95,
    adjacent=0.0,
):
    a = np.ascontiguousarray(pts, "f")
    e = np.ascontiguousarray(pair, "i")
    b, c, dist = [np.ascontiguousarray(t, "f") for t in (x, y, d)]
    assert (
        a.shape == (len(x), 9) and e.shape[1] == 2 and b.shape == c.shape == dist.shape
    )
    o = np.array(
        [
            short,
            long,
            prior,
            unknown,
            far,
            threshold,
            step,
            quadratic,
            confidence,
            steps,
            adjacent,
        ],
        "f",
    )
    out = np.empty_like(b)
    if not np.isfinite(o[7]) or o[7] <= 0:
        raise ValueError("The quadratic mass must be finite and positive")
    info = np.zeros(9, "d")
    code = solver.trend_with_gap(
        a.ctypes.data,
        len(a),
        e.ctypes.data,
        len(e),
        dist.ctypes.data,
        b.ctypes.data,
        c.ctypes.data,
        o.ctypes.data,
        out.ctypes.data,
        info.ctypes.data,
    )
    if code:
        raise ValueError(("invalid trend", code))
    return out, info


def create(name, base, source, variants):
    g, more, a, e, d, _w = graph24(name)
    x = read_full(g, more, base)
    y = read_full(g, more, source)
    for tag, opts in variants.items():
        if (folderresult / tag / "meta.json").exists():
            continue
        t = time.time()
        z, evidence = solve_trend(a, e, d, x, y, **opts)
        print(tag, "PDHG stats", evidence.round(5), flush=True)
        write_full(
            g,
            more,
            name,
            tag,
            {
                "method": "bounded trend",
                "base": base,
                "proposal": source,
                "options": opts,
                "diagnostic": evidence[:5].tolist(),
                "optimality": {
                    "pointGap": float(evidence[5]),
                    "bendGap": float(evidence[6]),
                    "totalMass": float(evidence[7]),
                    "rmsBoundM": float(evidence[8]),
                },
            },
            z,
            t,
        )
