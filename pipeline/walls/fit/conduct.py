"""Local diffusion of a candidate vertical displacement, bounded by the survey field."""

import time

import below
import numpy as np
from grade_graph import folderresult, loadgraph
from reach import loadmore
from scipy.sparse import csr_matrix
from smooth import ease
from full_graph import read_full, write_full
from treatment import recipe


def propagate(
    xy, pair, free, z, a, *, breakat=1.3, steps=16, gain=3.0, weak=1.0, control=0.1
):
    x, y = pair.T
    d = np.linalg.norm(xy[x] - xy[y], axis=1)
    w = (
        ease((breakat - abs(z[x] - z[y])) / (0.75 * breakat))
        * (0.25 / np.maximum(d, 0.25)) ** 2
    )
    n = len(z)
    links = csr_matrix((w, (x, y)), shape=(n, n))
    links = links + links.T
    d0 = (a - z) * free
    conf = control + weak * ease(abs(d0) / 0.25)
    inv = np.where(
        free, 1.0 / (conf + gain * np.asarray(links.sum(axis=1)).ravel()), 0.0
    )
    out = d0.copy()
    g = conf * d0
    for j in range(steps):
        out = (g + gain * (links @ out)) * inv
    return z + out


def create(name, source, candidate, variants):
    g0 = loadmore(name)
    m = g0["meta"]
    g = loadgraph(m["core"])
    f = recipe(m["model"])
    z = read_full(g, g0, source)
    a = read_full(g, g0, candidate)
    pick, d, t = below.areas(g, f)
    sub = pick[(d < 4.95) & (t > 0.36)]
    lod = np.full(len(g["free"]), -1, "i")
    lod[sub] = np.arange(len(sub))
    edges = lod[g["pair"]]
    edges = edges[(edges >= 0).all(1)]
    free = np.ones(len(sub), bool)
    guide = np.load(folderresult / source / "guide.npy")
    protect = ease((4.95 - d) / 1.0) * ease((t - 0.36) / 1.25)
    mask = protect[(d < 4.95) & (t > 0.36)]
    for tag, opt in variants.items():
        out = folderresult / tag
        if (out / "meta.json").exists():
            continue
        start = time.time()
        dst = z.copy()
        nxt = propagate(g["xy"][sub], edges, free, z[sub], a[sub], **opt)
        dst[sub] += (nxt - z[sub]) * mask
        if not np.isfinite(dst).all():
            raise ValueError("bad proposal")
        out.mkdir(exist_ok=True)
        np.save(out / "guide.npy", guide)
        write_full(
            g,
            g0,
            name,
            tag,
            {
                "method": "conduct",
                "source": source,
                "proposal": candidate,
                "guide": True,
                "options": opt,
            },
            dst,
            start,
        )
