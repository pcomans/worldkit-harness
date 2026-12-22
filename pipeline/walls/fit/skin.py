"""Multi-resolution survey support, common to every ground proposal. No scoring or privileged data."""

import ctypes as ct
import functools
import hashlib
import sys
import time

import numpy as np
import shapely as sh
from blocks import P, blocks
from context_scene import parts
from field import I, fitting_tiles, home, origin, read, save
from surface import unpack_mesh, writez

lib = ct.CDLL(str(home / "localfit.so"))
lib.panels.argtypes = [P, I, P, I, P]
lib.panels.restype = I
folder0 = home / "geometry/skin"
folder0.mkdir(exist_ok=True)


def sample_surface(cloud, at):
    raw = np.ascontiguousarray(cloud, "i")
    pts = np.ascontiguousarray(at, "d")
    p = np.full((len(pts), 12), np.nan, "f")
    assert (
        pts.shape[1] == 3
        and raw.shape[1] == 4
        and (pts[:, 2] > 0).all()
        and np.isfinite(pts).all()
    )
    if lib.panels(raw.ctypes.data, len(raw), pts.ctypes.data, len(pts), p.ctypes.data):
        raise ValueError("out of survey")
    return p


@functools.lru_cache(1)
def blockers():
    regions = []
    for key, kind, g, w in parts():
        regions.append(g.buffer(w * 0.5) if kind == "deck" else g)
    return sh.STRtree(regions)


def region(tile):
    dst = folder0 / (tile + ".json")
    if dst.exists():
        return
    path = home / "observations" / tile
    if not (path / "verified.json").exists():
        raise ValueError(("unverified survey", tile))
    t0 = time.time()
    meta = read(path / "verified.json")
    with (path / "points.npz").open("rb") as f:
        assert hashlib.file_digest(f, "sha256").hexdigest() == meta["sha256"]
    area = origin(tile)
    xs = []
    counts = []
    names = []
    for k, lo, hi in blocks(tile):
        a = unpack_mesh(k)
        use = a["distance"] <= 5.6
        if not use.any():
            continue
        ix = a["near"][use]
        p = a["xy"][ix]
        a0 = np.clip(0.88 * (a["distance"][use] - 0.14), 0.29, 0.78)
        xs.append(np.c_[p, a0])
        counts.append(len(ix))
        names.append(k)
    if not names:
        save(dst, {"n": 0})
        return
    xyz = np.concatenate(xs)
    protected = np.zeros(len(xyz), "u1")
    tree = blockers()
    for offset in range(0, len(xyz), 100000):
        x = xyz[offset : offset + 100000, :2]
        ids = tree.query(sh.points(x), predicate="intersects")[0]
        protected[ids + offset] = 1
    inp = np.load(path / "points.npz")
    pts = xyz.copy()
    pts[:, :2] -= area
    mask = inp["keep"]
    x, y = np.floor(pts[:, :2] + 750).astype(int).T
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            assert mask[y + i, x + j].all(), ("aperture", tile, len(pts))
    raw = inp["points"]
    v = sample_surface(raw, pts)
    del raw
    v[:, [1, 7]] += 30.0
    # Use source vertex keys for aligning observations at square boundaries.
    lo = 0
    for name, n in zip(names, counts):
        writez(
            folder0 / (name + ".zst"),
            observations=v[lo : lo + n],
            protected=protected[lo : lo + n],
        )
        lo += n
    sel = np.isclose(abs(pts[:, :2]), 600.0, atol=1e-8, rtol=0).any(1)
    np.savez(folder0 / (tile + "-boundary.npz"), xy=xyz[sel, :2], obs=v[sel])
    row = {
        "n": len(v),
        "protected": int(protected.sum()),
        "raw": int(np.isfinite(v[:, 1]).sum()),
        "filtered": int(np.isfinite(v[:, 7]).sum()),
        "duplicates": len(v[sel]),
    }
    save(dst, row)
    print(tile, row, "%.2fs" % (time.time() - t0), flush=True)


if __name__ == "__main__":
    for tile in sys.argv[1:] or fitting_tiles():
        if (home / "observations" / tile / "verified.json").exists():
            region(tile)
