"""Inventory eligible building hosts without ever loading a reference height."""

import sys
from collections import Counter

import numpy as np
import shapely as sh
from context_scene import assigned
from context_scene import folder as objects
from field import fitting_tiles, home, maplines, order, origin, read


def hosts(label):
    f = dict(np.load(home / "model" / (label + ".npz")))
    d, _ = assigned()
    walls = sh.linestrings(f["xy"])
    idx = sh.STRtree(walls)
    results = []
    u = f["active"] & f["elevated"]
    for t in order:
        entries = read(objects / (t + ".json"))
        if len(entries) != len(d[t]):
            raise ValueError(("inventory", t))
        for m, (k, kind, g, w, tiles0) in zip(entries, d[t]):
            assert m["key"] == k
            if kind != "building" or not m["n"]:
                continue
            selection = idx.query(g, predicate="dwithin", distance=0.60)
            hits = selection[u[selection]]
            if not len(hits):
                continue
            tags = sorted([order[i] for i in tiles0])
            results.append((k, g, t, tags, hits))
    return results


def footprint_stats(label):
    results = hosts(label)
    xy = sum(h.area for _, h, t, tags, i in results)
    p = np.load(home / "graphs/plan.npz")
    tags = maplines()[1]
    centers = sh.linestrings(tags[:, :4].reshape(-1, 2, 2))
    idx = sh.STRtree(centers)
    selected = [i for i in results if set(i[3]).issubset(fitting_tiles())]
    keys = Counter([k for k, *_ in selected])
    area = 0.0
    total = 0
    far = 0
    count = 0
    for k, h, t, j, i in selected:
        qw = idx.query(h, predicate="dwithin", distance=8.0)
        polys = sh.buffer(centers[qw], 8.0)
        delta = h.difference(sh.union_all(polys))
        area += delta.area
        count += delta.area > 0.01
        if not delta.is_empty:
            far = max(far, h.area)
        total += h.area
    print(
        len(results),
        "mapped buildings near observed elevated walls",
        "area",
        xy,
        "complete",
        len(selected),
        "names",
        len(keys),
        "walls",
        len(np.unique(p["way"][np.concatenate([i[-1] for i in selected])])),
        "complete area",
        total,
        "remain outside 8m",
        area,
        "m² in",
        count,
        "buildings. max",
        far,
        "m²",
    )


if __name__ == "__main__":
    footprint_stats(sys.argv[1])


def targets(label):
    rows = hosts(label)
    p = dict(np.load(home / "graphs/plan.npz"))
    areas = fitting_tiles()
    region = sh.union_all(
        [sh.box(*(origin(t) - 600), *(origin(t) + 600)) for t in areas]
    )
    sh.prepare(region)
    names = {}
    ignored = {}
    for k, g, t, tags, i in rows:
        if k in names:
            raise ValueError(("multipart", k))
        if not set(tags).issubset(areas) or not sh.covers(region, g):
            ignored[k] = "crosses study boundary"
            continue
        names[k] = (k, g, np.unique(p["way"][i]))
    print(
        "eligible hosts",
        len(names),
        "outside current geography",
        len(ignored),
        "area",
        round(sum(g.area for k, g, i in names.values())),
        flush=True,
    )
    return names, ignored
