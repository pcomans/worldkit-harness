"""Allow a proposed survey surface to end on evidence well outside the search seed."""

import time

import numpy as np
from blocks import compress, unpack
from candidates import read_grade
from field import read, save
from grade_graph import folderresult, loadgraph
from patchgrow import fit, grow, raw_input
from reach import loadmore


def graph24(name):
    more = loadmore(name)
    meta = more["meta"]
    src = meta["core"]
    g = loadgraph(src)
    old = raw_input(g, full=17.0, outer=19.0)
    assert len(old) == meta["coreCount"] and meta["hash"] == g["meta"]["hash"]
    a = np.concatenate([old, more["points"]])
    pair = np.concatenate([g["pair"], more["pair"]])
    d = np.concatenate([g["distance"], more["distance"]])
    w = np.select([d <= 1.5, d <= 6.0], [0.0625, 0.25], 1.0).astype("f")
    return g, more, a, pair, d, w


def write_full(g, more, name, tag, config, z, start):
    n = len(g["xy"])
    m = more["meta"]
    if len(z) != n + len(more["points"]) or not np.isfinite(z).all():
        raise ValueError("wrong reach")
    v = folderresult / tag
    if (v / "meta.json").exists():
        raise FileExistsError(v)
    v.mkdir(exist_ok=True)

    def pack(data, suffix, meta, inv):
        c = 0
        full = data[inv]
        for k, l in meta["cells"]:
            compress(v / (k + suffix), full[c : c + l].astype("f"))
            c += l
        if c != len(full):
            raise ValueError("written vertices")

    pack(z[:n], ".zst", g["meta"], g["inverse"])
    pack(z[n:], ".outer.zst", m, more["inverse"])
    delta = abs(z - np.r_[g["prior"], more["points"][:, 2]])
    if delta.max() > 12.0:
        raise ValueError("unsupported height")
    if np.any((more["distance"] > 19.00001) & (delta[n:] > 0.0)):
        raise ValueError("exterior motion beyond guard")
    stats = {
        "changed": int((delta > 0.001).sum()),
        "over10": int((delta > 0.10).sum()),
        "outer": int((delta[n:] > 0.10).sum()),
        "peak": float(delta.max()),
    }
    info = {
        "name": tag,
        "params": config,
        "model": m["model"],
        "hash": m["hash"],
        "regions": m["regions"],
        "stats": stats,
        "reach": {"graph": name, "blocks": dict(m["cells"])},
    }
    save(v / "meta.json", info)
    print(tag, stats, "time", round(time.time() - start, 1), flush=True)


def read_full(g, more, tag):
    z1 = read_grade(g, tag)
    p = folderresult / tag
    if "reach" not in read(p / "meta.json"):
        return np.r_[z1, more["points"][:, 2]]
    vals = np.concatenate(
        [unpack(p / (k + ".outer.zst"), "f") for k, _ in more["meta"]["cells"]]
    )
    inv = more["inverse"]
    z2 = np.full(len(more["distance"]), np.nan, "f")
    z2[inv] = vals
    if not np.array_equal(z2[inv], vals):
        raise ValueError("different values along boundary")
    return np.r_[z1, z2]


def propose(name, tag):
    """Fit the broad proposal. The next join scores it against the local grade."""
    start = time.time()
    g, more, points, edges, _distance, weights = graph24(name)
    stats = grow(points, edges, weights)
    heights = fit(points, stats, edges)[:, 0]
    write_full(g, more, name, tag, {"method": "wide", "mode": "broad"}, heights, start)
