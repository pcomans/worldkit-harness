"""Score entire survey patches with an observed slope surrogate, separately from reference evaluation."""

import ctypes as ct

import numpy as np
from blocks import P, unpack
from field import I, home, read
from grade_graph import folderresult

core = ct.CDLL(str(home / "groupscore.so"))
core.group_score.argtypes = [P, I, P, I, P, P, P, ct.c_float, P, P, I]
core.group_score.restype = I


def evidence(pts, links, distance, a, b, threshold=0.012):
    q = np.ascontiguousarray(pts, "f")
    w = np.ascontiguousarray(links, "i")
    x, y, d = [np.ascontiguousarray(t, "f") for t in (a, b, distance)]
    assert q.shape == (len(x), 9) and x.shape == y.shape == d.shape and w.shape[1] == 2
    assert np.isfinite(x).all() and np.isfinite(y).all() and np.isfinite(q).all()
    groups = np.empty(len(q), "i")
    scores = np.zeros((np.sum(abs(x - y) > threshold) + 1, 9), "d")
    v = core.group_score(
        q.ctypes.data,
        len(q),
        w.ctypes.data,
        len(w),
        d.ctypes.data,
        x.ctypes.data,
        y.ctypes.data,
        threshold,
        groups.ctypes.data,
        scores.ctypes.data,
        len(scores),
    )
    if v < 0:
        raise ValueError(("graph labeling", v))
    return groups, scores[:v].copy()


def read_grade(graph, grade):
    m = graph["meta"]
    path = folderresult / grade
    info = read(path / "meta.json")
    if m["hash"] != info["hash"] or m["regions"] != info["regions"]:
        raise ValueError(("undeclared compatibility", grade))
    v = np.concatenate([unpack(path / (key + ".zst"), "f") for key, l in m["cells"]])
    k = graph["inverse"]
    z = np.full(len(graph["xy"]), np.nan, "f")
    z[k] = v
    assert np.array_equal(z[k], v) and np.isfinite(z).all()
    return z
