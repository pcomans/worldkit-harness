"""Share observed ground on the TIN without crossing fitted wall edges or using a truth label."""

import ctypes as ct
import json
import sys
import time

import numpy as np
import shapely as sh
from blocks import P, blocks, compress
from field import I, home, read, save
from grade_detail import gridkey, observations, plane_stats
from smooth import ease
from surface import unpack_mesh
from treatment import correct, recipe

lib = ct.CDLL(str(home / "graphfit.so"))
lib.relax.argtypes = [P, I, P, I, P, P]
lib.relax.restype = I


def segment_cross(xy, links, wall, index=None):
    # Always check the full local arrangement, including branches and overlaps.
    tree = sh.STRtree(sh.linestrings(wall.reshape(-1, 2, 2)))
    blocked = np.zeros(len(links), bool)
    for k in range(0, len(links), 170000):
        i, _j = tree.query(
            sh.linestrings(xy[links[k : k + 170000]]), predicate="intersects"
        )
        blocked[k + i] = True
    return blocked


def solve(
    pts,
    pair,
    gain=0.8,
    open_weight=0.65,
    damping=0.18,
    base=0.17,
    use_profile=1.0,
    protect=1.0,
    tilt=1.0,
    passes=15,
):
    a = np.ascontiguousarray(pts, "f")
    b = np.ascontiguousarray(pair, "i")
    assert a.shape[1] == 9 and b.shape[1] == 2 and np.isfinite(a).all()
    x = np.array(
        [gain, open_weight, damping, base, use_profile, protect, tilt, passes], "f"
    )
    y = np.empty((len(a), 3), "f")
    code = lib.relax(
        a.ctypes.data, len(a), b.ctypes.data, len(b), x.ctypes.data, y.ctypes.data
    )
    if code:
        raise RuntimeError(("propagation", code))
    return y


foldergraph = home / "geometry/graphs"
foldergraph.mkdir(exist_ok=True)
folderresult = home / "geometry/corrections"
folderresult.mkdir(exist_ok=True)


def make(name, label, regions):
    start = time.time()
    f = recipe(label)
    out = foldergraph / name
    out.mkdir(exist_ok=True, parents=True)
    if (out / "meta.json").exists():
        raise FileExistsError(out)
    inputs = []
    prior = []
    cells = []
    dist = []
    query = []
    active = []
    fixed = []
    links = []
    counts = []
    base = 0
    for tile in regions:
        if not (home / "geometry/skin" / (tile + ".json")).exists():
            raise ValueError(("missing features", tile))
        for k, lo, hi in blocks(tile):
            a = unpack_mesh(k)
            if not len(a["near"]) or not np.any(a["distance"] <= 5.6):
                continue
            old = a["height"]
            ix, d, idx, v, obstacle = observations(a)
            ok = np.isfinite(old[ix])
            if not ok.any():
                continue
            ii = ix[ok]
            idx = idx[ok]
            j = np.full(len(old), -1, "i")
            j[ii] = np.arange(len(ii)) + base
            t = a["tri"]
            t0 = t[np.sum(j[t] >= 0, 1) >= 2]
            # Each oriented edge of an interior mesh occurs once with lower global id first.
            u = j[t0].ravel()
            w = j[t0[:, [1, 2, 0]]].ravel()
            sel = (u >= 0) & (u < w)
            if sel.any():
                links.append(np.c_[u[sel], w[sel]])
            p = a["xy"][ii]
            q = gridkey(p)
            x = correct(a, f, "fusion0.5")[ii]
            inputs.append(v[ok])
            prior.append(x)
            dist.append(d[ok])
            query.append(q)
            active.append(f["active"][idx])
            fixed.append(obstacle[ok])
            cells.append([k, len(ii)])
            counts.append(len(ii))
            base += len(ii)
    print("read", base, "TIN nodes in", round(time.time() - start, 1), "s", flush=True)
    y, i, inv = np.unique(np.concatenate(query), return_inverse=True, return_index=True)
    inv = inv.ravel().astype("i")
    key = np.c_[y // 200001 - 100000, y % 200001 - 100000].astype("f") * 0.25
    del query
    pair = inv[np.concatenate(links)]
    del links
    d = np.concatenate(dist)[i]
    del dist
    use = np.flatnonzero(np.minimum(d[pair[:, 0]], d[pair[:, 1]]) < 1.05)
    wall = f["xy"][f["active"] & ~f["elevated"]]
    blocked = np.zeros(len(pair), bool)
    for k in range(0, len(use), 1600000):
        ids = use[k : k + 1600000]
        blocked[ids] = segment_cross(key, pair[ids], wall)
    pair = pair[~blocked]
    # Sums over a point's links must not depend on the order they were found in.
    pair = np.sort(pair, 1)
    pair = pair[np.lexsort((pair[:, 1], pair[:, 0]))]
    print(
        "nodes",
        len(i),
        "adjacency",
        len(pair),
        "cuts",
        blocked.sum(),
        "in",
        round(time.time() - start, 1),
        "s",
        flush=True,
    )
    zz = np.concatenate(prior)
    duplicate = abs(zz - zz[i][inv])
    if duplicate.max() > 1e-4:
        raise ValueError(
            ("seam differs", duplicate.max(), int((duplicate > 1e-4).sum()))
        )
    np.save(out / "prior.npy", zz[i])
    np.save(out / "distance.npy", d)
    np.save(out / "free.npy", np.concatenate(active)[i] & ~np.concatenate(fixed)[i])
    np.save(out / "xy.npy", key)
    np.save(out / "pair.npy", pair)
    np.save(out / "inverse.npy", inv)
    np.save(out / "planes.npy", np.concatenate(inputs)[i])
    del inputs
    save(
        out / "meta.json",
        {
            "name": name,
            "model": label,
            "hash": read(home / "model" / (label + ".json"))["hash"],
            "regions": regions,
            "cells": cells,
        },
    )
    print(
        "cached", name, len(i), "nodes", round(time.time() - start, 1), "s", flush=True
    )


def loadgraph(name):
    src = foldergraph / name
    return dict(
        meta=read(src / "meta.json"),
        **{
            k: np.load(src / (k + ".npy"), mmap_mode="r")
            for k in ("prior", "distance", "xy", "free", "pair", "planes", "inverse")
        },
    )


def values(
    graph,
    *,
    limit=4.8,
    inner=0.20,
    outer=4.8,
    full=3.85,
    trust=0.3,
    groundscale=1.0,
    rawscale=1.0,
    erosion=1.0,
    negative=1.0,
    seed=0.24,
):
    v = graph["planes"]
    d = graph["distance"]
    base = graph["prior"]
    z1, w1 = plane_stats(v[:, 0:6])
    z2, w2 = plane_stats(v[:, 6:])
    n = len(v)

    def quality(y, r):
        dif = y - base
        dif = np.maximum(dif, -dif / negative)
        return np.nan_to_num(ease((r - dif) / (0.25 * r)))

    # Exclude unsupported roof returns and bodies intersecting mapped solids.
    w2 = w2 * quality(z2, min(limit, 2.8)) * groundscale
    w1 = w1 * quality(z1, limit) * (1.0 - w2) * rawscale
    # Prefer the ground observation; unfiltered receives the remaining mass.
    w = w1 + w2
    y = np.nan_to_num(z1) * w1 + np.nan_to_num(z2) * w2
    pick = w > 0.0001
    target = np.divide(y, w, out=base.copy(), where=pick)

    def slope(j):
        s = np.nan_to_num(v[:, j]) * w1 + np.nan_to_num(v[:, j + 6]) * w2
        return np.divide(s, w, out=np.zeros(n, "f"), where=pick)

    anchor = ((w2 > trust) | (abs(target - base) < seed)) & pick
    mutable = (
        graph["free"] * ease((d - inner) / 0.39) * ease((outer - d) / (outer - full))
    )
    return np.column_stack(
        (graph["xy"], base, target, slope(2), slope(3), w**erosion, anchor, mutable)
    ).astype("f")


def propose_graph(graph, name, params):
    out = folderresult / name
    out.mkdir(exist_ok=True)
    if (out / "meta.json").exists():
        raise FileExistsError(out)
    ops = dict(params)
    data_opts = ops.pop("data", {})
    start = time.time()
    a = values(graph, **data_opts)
    y = solve(a, graph["pair"], **ops)
    write_solution(graph, name, params, a, y, start, data_opts.get("limit", 4.8))


def write_solution(graph, name, params, a, y, start, limit=4.8):
    m = graph["meta"]
    out = folderresult / name
    out.mkdir(exist_ok=True)
    if (out / "meta.json").exists():
        raise FileExistsError(out)
    z = y[:, 0]
    z[a[:, 8] <= 0] = graph["prior"][a[:, 8] <= 0]
    if np.max(abs(z - graph["prior"])) > 2 * limit + 3:
        raise ValueError("unstable solution")
    h = z[graph["inverse"]]
    pos = 0
    for key, n in m["cells"]:
        compress(out / (key + ".zst"), h[pos : pos + n])
        pos += n
    assert pos == len(h)
    d = abs(z - graph["prior"])
    stats = {
        "changed": int((d > 0.001).sum()),
        "over10": int((d > 0.10).sum()),
        "unsupported": int(((y[:, 1] < 0.5) & (d > 0.10)).sum()),
        "peak": float(d.max()),
    }
    save(
        out / "meta.json",
        {
            "name": name,
            "model": m["model"],
            "hash": m["hash"],
            "params": params,
            "regions": m["regions"],
            "stats": stats,
        },
    )
    print(name, stats, "s", round(time.time() - start, 1), flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "cache":
        make(sys.argv[2], sys.argv[3], sys.argv[4:])
    else:
        graph = loadgraph(sys.argv[1])
        for name, options in json.loads(sys.argv[2]).items():
            propose_graph(graph, name, options)
