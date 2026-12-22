"""On elevated runs, the unbroken terrain below a wall can change smoothly through its projected centerline."""

import time

import numpy as np
import relief
from grade_graph import folderresult, loadgraph
from patchgrow import raw_input
from reach import loadmore
from scipy.spatial import cKDTree
from smooth import ease
from terrace import read_full, write_full
from treatment import recipe


def areas(g, f):
    pts = f["xy"].mean(1)

    def nearest(mask, xy, r):
        t = cKDTree(pts[mask & f["active"]])
        return t.query(xy, distance_upper_bound=r)[0]

    d = nearest(f["elevated"], g["xy"], 5.0)
    active = np.flatnonzero(g["free"] & (d < 5.0))
    rest = nearest(~f["elevated"], g["xy"][active], 5.0)
    return active, d[active], rest


def area(g, f, limit=3.0, feather=1.75, separation=1.5, guard=0.26, packet=None):
    ids, above, ground = areas(g, f) if packet is None else packet
    q = ease((limit - above) / feather) * ease((ground - guard) / separation)
    out = np.zeros(len(g["free"]), "f")
    out[ids] = q
    return out


def modify(
    g, f, z, initial, a, packet, *, mode="bend", mask=None, params=None, amount=1.0
):
    w = area(g, f, **(mask or {}), packet=packet)
    n = len(w)
    target = z.copy()
    if mode == "bend":
        a[:, 8] = w
        new, info = relief.adjust(
            a, g["pair"], g["distance"], z[:n], original=initial[:n], **params
        )
        print("below diagnostics", info.round(4), flush=True)
        target[:n] += amount * (new - z[:n])
    elif mode == "prior":
        target[:n] += amount * w * (initial[:n] - z[:n])
    else:
        raise ValueError(mode)
    return target


def create(name, source, variants):
    more = loadmore(name)
    m = more["meta"]
    g = loadgraph(m["core"])
    f = recipe(m["model"])
    initial = relief.original_heights(g, more)
    z = read_full(g, more, source)
    guide = np.load(folderresult / source / "guide.npy")
    packet = areas(g, f)
    a = raw_input(g, full=17.0, outer=19.0)
    for tag, opt in variants.items():
        out = folderresult / tag
        if (out / "meta.json").exists():
            continue
        start = time.time()
        dst = modify(g, f, z, initial, a, packet, **opt)
        print(
            "below", tag, "adjust >5 cm", int((abs(dst - z) > 0.05).sum()), flush=True
        )
        out.mkdir(exist_ok=True)
        np.save(out / "guide.npy", guide)
        write_full(
            g,
            more,
            name,
            tag,
            {"method": "below", "source": source, "guide": True, "options": opt},
            dst,
            start,
        )
