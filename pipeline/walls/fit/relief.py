"""Correct small shared errors left in both terrain hypotheses. No reference geometry."""

import ctypes as ct
import time

import numpy as np
from blocks import P
from field import I, home
from grade_graph import folderresult
from surface import unpack_mesh
from terrace import graph24, read_full, write_full

librelief = ct.CDLL(str(home / "reliefgrade.so"))
librelief.adjust_v2.argtypes = [P, I, P, I, P, P, P, P, P, P]
librelief.adjust_v2.restype = I


def adjust(
    pts,
    pair,
    d,
    x,
    *,
    radius=0.14,
    inner=0.08,
    outer=5.1,
    taper=1.6,
    short=1.0,
    long=0.43,
    measured=1.15,
    curve=1.0,
    contrast=0.70,
    sensitivity=0.065,
    weak=1.0,
    iterations=22,
    fraction=0.92,
    threshold=0.20,
    trust=0.0,
    micro=0.0,
    retain=0.0,
    relative=0.0,
    release=0.0,
    floor=0.0,
    original=None,
):
    a = np.ascontiguousarray(pts, "f")
    e = np.ascontiguousarray(pair, "i")
    b, dist = [np.ascontiguousarray(t, "f") for t in (x, d)]
    assert a.shape == (len(b), 9) and e.shape[1] == 2 and b.shape == dist.shape
    o = np.array(
        [
            radius,
            inner,
            outer,
            taper,
            short,
            long,
            measured,
            curve,
            contrast,
            sensitivity,
            weak,
            iterations,
            fraction,
            threshold,
            trust,
            micro,
            retain,
            relative,
            release,
            floor,
        ],
        "f",
    )
    if retain and original is None:
        raise ValueError("missing original grade")
    initial = np.ascontiguousarray(b if original is None else original, "f")
    if not (initial.shape == b.shape and np.isfinite(initial).all()):
        raise ValueError("invalid initial grades")
    out = np.empty_like(b)
    info = np.zeros(5, "d")
    code = librelief.adjust_v2(
        a.ctypes.data,
        len(a),
        e.ctypes.data,
        len(e),
        dist.ctypes.data,
        b.ctypes.data,
        o.ctypes.data,
        initial.ctypes.data,
        out.ctypes.data,
        info.ctypes.data,
    )
    if code:
        raise ValueError(("relief bounds", code))
    return out, info


def original_heights(g, more):
    values = []
    for k, n in g["meta"]["cells"]:
        m = unpack_mesh(k)
        z = m["height"][m["near"][m["distance"] <= 5.6]]
        take = z[np.isfinite(z)]
        assert len(take) == n
        values.append(take)
    packed = np.concatenate(values)
    u = np.empty(len(g["xy"]), "f")
    u[g["inverse"]] = packed
    if not np.array_equal(u[g["inverse"]], packed):
        raise ValueError("original terrain differs across cell boundary")
    return np.concatenate([u, more["points"][:, 2]])


def create(name, source, variants):
    g, more, a, e, d, _w = graph24(name)
    x = read_full(g, more, source)
    initial = (
        original_heights(g, more)
        if any(v.get("retain", 0.0) for v in variants.values())
        else None
    )
    for tag, cfg in variants.items():
        if (folderresult / tag / "meta.json").exists():
            continue
        start = time.time()
        z, stats = adjust(a, e, d, x, original=initial, **cfg)
        print(
            "GRADES",
            tag,
            stats.round(6),
            "s",
            round(time.time() - start, 1),
            flush=True,
        )
        write_full(
            g,
            more,
            name,
            tag,
            {
                "method": "relief",
                "source": source,
                "options": cfg,
                "diagnostic": stats.tolist(),
            },
            z,
            start,
        )
