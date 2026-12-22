"""Connected crest candidates from simulated strips. No survey reference surfaces or game metadata."""

import ctypes as ct
import hashlib

import numpy as np
from field import I, P, fitting_tiles, home, order, origin, read
from swaths import basis

lib = ct.CDLL(str(home / "crestfit.so"))
lib.ridges.argtypes = [P, P, P, I, I, P]
lib.ridges.restype = None
lib.messages.argtypes = [P, P, P, I, I, P, P, I, I, P]
lib.messages.restype = None
features_path = home / "graphs/ridges"
features_path.mkdir(exist_ok=True)


def peaks(cloud, index, pose, count=6):
    a = np.ascontiguousarray(cloud, "i")
    b = np.ascontiguousarray(index, "i8")
    p = np.ascontiguousarray(pose, "d")
    assert (
        p.shape[1] == 4
        and b.shape == (22501,)
        and b[-1] == len(a)
        and np.allclose(np.linalg.norm(p[:, 2:], axis=1), 1.0)
    )
    out = np.full((len(p), count, 22), np.nan, "f")
    lib.ridges(
        a.ctypes.data, b.ctypes.data, p.ctypes.data, len(p), count, out.ctypes.data
    )
    return out


def propagate(y, g, cost, edges, w, steps=11):
    a, b, c, d = [np.ascontiguousarray(q, "d") for q in (y, g, cost, w)]
    pair = np.ascontiguousarray(edges, "i")
    n, k = a.shape
    assert a.shape == b.shape == c.shape and k < 32 and pair.shape == (len(d), 2)
    assert (
        np.isfinite(a).all()
        and np.isfinite(b).all()
        and np.isfinite(c).all()
        and np.isfinite(d).all()
    )
    assert pair.min() >= 0 and pair.max() < 2 * n
    out = np.empty((max(n, len(d) * 2), k), "d")
    lib.messages(
        a.ctypes.data,
        b.ctypes.data,
        c.ctypes.data,
        n,
        k,
        pair.ctypes.data,
        d.ctypes.data,
        len(d),
        steps,
        out.ctypes.data,
    )
    return out[:n]


def region(plan, t):
    path = features_path / (t + ".npz")
    if path.exists():
        return
    r = home / "observations" / t
    if not (r / "verified.json").exists():
        return
    i = np.flatnonzero(plan["tile"] == order.index(t))
    if not len(i):
        return
    meta = read(r / "verified.json")
    with (r / "points.npz").open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == meta["sha256"]
    obs = np.load(r / "points.npz")
    x, u, _v = basis(plan["raw"][i])
    p = peaks(obs["points"], obs["index"], np.c_[x - origin(t), u])
    p[:, :, 0] += 30
    np.savez(path, i=i, modes=p)
    print(t, len(i), "modes", np.bincount(np.isfinite(p[:, :, 0]).sum(1)), flush=True)


if __name__ == "__main__":
    plan = dict(np.load(home / "graphs/plan.npz"))
    for t in fitting_tiles():
        region(plan, t)
