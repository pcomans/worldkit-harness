"""Survey-only test of lower surface returns for a wall classified as high above the DEM."""

import time

import ledge
import numpy as np
from field import home
from grade_graph import folderresult, loadgraph
from reach import loadmore
from smooth import ease
from full_graph import read_full, write_full
from treatment import recipe


def candidate(obs, top, *, width=1.8, level=0.25, slack=0.45, balanced=False):
    h = obs["h"]
    valid = (
        obs["valid"].all(1) & np.isfinite(h).all(1) & (np.max(h, axis=1) < top - 0.04)
    )
    support = (
        ease((obs["width"] - width) / 0.6)
        * ease((0.14 - obs["error"]) / 0.095)
        * ease((0.4 - abs(obs["slope"])) / 0.22)
    )
    q = np.where(valid, support.min(1), 0.0)
    lo = np.nan_to_num(h.min(1))
    gap = np.nan_to_num(abs(h[:, 0] - h[:, 1]))
    close = ease((slack + level - gap) / slack)
    z = lo + 0.5 * gap * close
    return q * (close if balanced else 1.0), z


def make_packet(g, f, p, obs, *, width=1.8, balanced=False):
    from scipy.spatial import cKDTree

    q, z = candidate(obs, f["topmid"], width=width, balanced=balanced)
    raised = f["active"] & f["elevated"]
    q *= raised
    x, y = p["pairs"].T // 2
    same = (q[x] > 0.0) & (q[y] > 0.0) & (abs(z[x] - z[y]) < 0.34)
    cnt = np.bincount(x[same], minlength=len(q)) + np.bincount(
        y[same], minlength=len(q)
    )
    q *= ease(cnt * 0.5)
    valid = np.flatnonzero(raised)
    c = f["xy"][valid].mean(1)
    d, i = cKDTree(c).query(g["xy"], distance_upper_bound=3.6)
    ids = np.flatnonzero((d < 3.6) & g["free"])
    ix = valid[i[ids]]
    adj = q[ix] * ease((np.minimum(obs["width"][ix].min(1), 3.6) - d[ids]) / 1.55)
    # A nearby independent grade-level step always has priority in the terrain.
    sameZ = cKDTree(f["xy"][f["active"] & ~f["elevated"]].mean(1)).query(
        g["xy"][ids], distance_upper_bound=2.5
    )[0]
    adj *= ease((sameZ - 0.35) / 1.15)
    print(
        "smooth support",
        int((q > 0.5).sum()),
        "elevated vertices",
        int((adj > 0.5).sum()),
        flush=True,
    )
    return ids, adj, z[ix], d[ids]


def adjust(
    z, packet, *, gain=0.8, limit=2.3, surround=0.85, allowdown=0.45, broad=False
):
    ids, q, h, d = packet
    dst = z.copy()
    delta = h - z[ids]
    amount = np.maximum(delta, -delta / allowdown)
    strength = ease((limit - amount) / (0.45 * limit))
    if not broad:
        strength *= ease((surround + 0.8 - d) / 0.9)
    dst[ids] += q * gain * strength * delta
    return dst


def create(name, source, variants):
    more = loadmore(name)
    m = more["meta"]
    g = loadgraph(m["core"])
    f = recipe(m["model"])
    p = dict(np.load(home / "graphs/plan.npz"))
    z = read_full(g, more, source)
    guide = np.load(folderresult / source / "guide.npy")
    obs = ledge.observations(p, f)
    prev = None
    for tag, opt in variants.items():
        out = folderresult / tag
        if (out / "meta.json").exists():
            continue
        start = time.time()
        cfg = dict(opt)
        spec = cfg.pop("support", {})
        if prev != spec:
            packet = make_packet(g, f, p, obs, **spec)
            prev = spec
        dst = adjust(z, packet, **cfg)
        print(tag, "new >.05m", int((abs(dst - z) > 0.05).sum()), flush=True)
        if not np.isfinite(dst).all():
            raise RuntimeError("unstable")
        out.mkdir(exist_ok=True)
        np.save(out / "guide.npy", guide)
        write_full(
            g,
            more,
            name,
            tag,
            {"method": "bearing", "source": source, "guide": True, "options": opt},
            dst,
            start,
        )
