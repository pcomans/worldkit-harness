"""Features computed only from recorded first hits, simulated DEM and mapped outlines."""

import ctypes as ct
import hashlib
import os
import sys
import time

import numpy as np
import shapely as sh
from field import D, I, P, footprints, home, order, origin, read, sample

lib = ct.CDLL(str(home / "cross_sections.so"))
lib.scan.argtypes = [P, P, P, I, D, P]
lib.scan.restype = None


def scan(cloud, index, stations, half=0.72):
    p = np.ascontiguousarray(cloud, "i")
    idx = np.ascontiguousarray(index, "i8")
    m = np.ascontiguousarray(stations, "d")
    assert (
        p.shape[1:] == (4,)
        and idx.shape == (22501,)
        and idx[0] == 0
        and idx[-1] == len(p)
        and (np.diff(idx) >= 0).all()
    )
    assert m.shape[1:] == (4,) and np.max(np.abs(m[:, :2])) < 715
    assert np.allclose(np.linalg.norm(m[:, 2:], axis=1), 1.0)
    out = np.full((len(stations), 91, 9), -1000000, "i")
    lib.scan(
        p.ctypes.data, idx.ctypes.data, m.ctypes.data, len(m), half, out.ctypes.data
    )
    return out


def basis(r):
    x = (r[:, 2:] + r[:, :2]) * 0.5
    t = r[:, 2:] - r[:, :2]
    t /= np.linalg.norm(t, axis=1)[:, None]
    return x, t, np.c_[t[:, 1], -t[:, 0]]


def run(plan, tile):
    obs = home / "observations" / tile
    p = home / "graphs" / ("raw-" + tile + ".npz")
    if p.exists():
        return True
    if not (obs / "verified.json").exists():
        return False
    i = np.flatnonzero(plan["tile"] == order.index(tile))
    if not len(i):
        return True
    meta = read(obs / "verified.json")
    with open(obs / "points.npz", "rb") as data:
        assert hashlib.file_digest(data, "sha256").hexdigest() == meta["sha256"]
    d = np.load(obs / "points.npz")
    assert np.array_equal(origin(tile), d["xy"])
    c, u, v = basis(plan["raw"][i])
    st = np.c_[c - origin(tile), u]
    z = scan(d["points"], d["index"], st)
    extra = {}
    if "pulseCount" in d or "multipleReturnPulses" in meta:
        # Count only first returns whose pulse produced additional echoes.
        # Run the same cross-section sampler with a different membership
        # bit so its bins and boundaries coincide with the ground summary.
        hits = d["points"].copy()
        count = d["pulseCount"]
        if (
            count.shape != (len(hits),)
            or count.dtype != np.uint8
            or not (count <= 15).all()
            or (count == 0).sum() != sum(meta["invalidPulseCountsByNode"].values())
            or not count.any()
            or (count > 1).sum() != meta.get("multipleReturnPulses")
        ):
            raise ValueError("Inconsistent pulse multiplicity for " + tile)
        hits[:, 3] = count > 1
        pulses = scan(hits, d["index"], st)
        if not np.array_equal(pulses[:, :, 0], z[:, :, 0]):
            raise ValueError("Inconsistent pulse windows for " + tile)
        missing = np.zeros_like(pulses[:, :, 1])
        if (count == 0).any():
            hits[:, 3] = count == 0
            missing = scan(hits, d["index"], st)[:, :, 1]
        extra["pulseProfile"] = np.stack(
            [pulses[:, :, 1], pulses[:, :, 8], missing], axis=2
        )
    # Absolute simulated heights in m. The DEM sample positions are deliberately denser in the center.
    distance = np.arange(-18, 19) * 0.25
    pts = c[:, None, :] + v[:, None, :] * distance[None, :, None]
    dem = sample(tile, pts)
    b, f = footprints(tile)
    masks = []
    for shapes in [[a for k, a in b], f]:
        # Plan obstacles as polygon interiors, with every affected sample marked. No semantic heights.
        index = sh.STRtree(shapes)
        active = np.zeros(pts.shape[:2], bool)
        if shapes:
            k, _j = index.query(sh.points(pts.reshape(-1, 2)), predicate="intersects")
            active.ravel()[k] = True
        masks.append(active)
    tmp = p.with_suffix(".part")
    with open(tmp, "wb") as out:
        np.savez(
            out,
            i=i,
            profiles=z,
            dem=dem,
            building=masks[0],
            span=masks[1],
            offset=distance,
            **extra,
        )
    os.replace(tmp, p)
    print(
        time.strftime("%H:%M:%S"),
        tile,
        len(i),
        "stations",
        "no central raw",
        np.sum(z[:, 42:49, 0].sum(1) == 0),
        "DEM gaps",
        np.sum(~np.isfinite(dem[:, 18])),
        "building",
        masks[0][:, 18].sum(),
        flush=True,
    )
    return True


def profiles(plan, tiles):
    """The profiles of every station, in the plan's order."""
    out = np.zeros((len(plan["way"]), 91, 9), "i")
    for tile in tiles:
        file = home / "graphs" / ("raw-" + tile + ".npz")
        if file.exists():
            with np.load(file) as part:
                out[part["i"]] = part["profiles"]
    return out


if __name__ == "__main__":
    plan = dict(np.load(home / "graphs/plan.npz"))
    for t in sys.argv[1:] or order:
        run(plan, t)
