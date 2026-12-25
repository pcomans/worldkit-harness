"""Follow a corroborated same-side survey plane right to the rebuilt wall."""

import time

import ledge
import numpy as np
from estimator import link_fit, side_neighbors
from field import home
from grade_graph import folderresult, loadgraph
from reach import loadmore
from shoulder import prepare_ownership
from smooth import ease
from full_graph import read_full, write_full
from treatment import recipe


def targets(
    p,
    f,
    obs,
    guide,
    *,
    start=0.48,
    reach=2.4,
    confidence=0.095,
    require=1,
    join=0.26,
    level=1.0,
    anchor=0.0,
    **options,
):
    h = obs["h"]
    a = f["active"] & ~f["elevated"]
    valid = obs["valid"] & a[:, None] & np.isfinite(h)
    x, y = side_neighbors(p["pairs"])
    dz = abs(h.ravel()[x] - h.ravel()[y])
    contact = valid.ravel()[x] & valid.ravel()[y] & (dz < join)
    count = np.bincount(np.r_[x[contact], y[contact]], minlength=valid.size).reshape(
        h.shape
    )
    corr = valid & (count >= require)
    # A narrow or noisy strip can be a curb, a vehicle, or vegetation.
    q = ease((obs["width"] - start) / 0.58) * ease(
        (confidence - obs["error"]) / (confidence * 0.75)
    )
    q *= ease((obs["count"] - 2) / 3) * ease((0.40 - abs(obs["slope"])) / 0.23)
    q = np.where(corr, q, 0.0)
    b = link_fit(
        np.nan_to_num(h.ravel()), np.ones(h.size), x, y, 0.65 * contact, 0.085, passes=5
    ).reshape(h.shape)
    original = guide.mean(1)
    q *= ease((reach - abs(b - original)) / (0.44 * reach))
    if anchor > 0:
        q *= ease((abs(b - original) - anchor) / anchor)
    # Meet at the same wedge through turns, never between opposite faces.
    r = np.repeat(b[:, None, :], 2, axis=1)
    left = p["pairs"][:, 0]
    right = p["pairs"][:, 1]
    end = 0.5 * (b.ravel()[x] + b.ravel()[y])
    r.reshape(-1, 2)[left[contact], left[contact] % 2] = end[contact]
    r.reshape(-1, 2)[right[contact], 1 - right[contact] % 2] = end[contact]
    proposed = guide + (r - guide) * (q * level)[:, None, :]

    # Retain common values even if the survey ends in one of the two adjacent sections.
    def wedge(t, i, first):
        return t.reshape(-1, 2)[i, i % 2 if first else 1 - i % 2]

    def put(t, i, first, z):
        t.reshape(-1, 2)[i, i % 2 if first else 1 - i % 2] = z

    u, v = wedge(proposed, left, True), wedge(proposed, right, False)
    m, n = wedge(guide, left, True), wedge(guide, right, False)
    mask = (
        ((q.ravel()[x] > 0) | (q.ravel()[y] > 0))
        & a[x // 2]
        & a[y // 2]
        & (contact | (abs(m - n) < 0.12))
    )
    w = 0.5 * (u[mask] + v[mask])
    put(proposed, left[mask], True, w)
    put(proposed, right[mask], False, w)
    fixed = np.clip(
        proposed, f["bottom"][:, :, None] + 0.06, f["top"][:, :, None] - 0.035
    )
    return fixed, q, np.nan_to_num(obs["slope"])


def modify(
    g,
    f,
    station,
    z,
    guide,
    q,
    rate,
    obs,
    *,
    width=1.65,
    taper=0.53,
    tip=0.51,
    hard=1.0,
    reach=2.4,
    **options,
):
    answer = z.copy()
    if width <= 0:
        return answer
    if width > 4.5:
        raise ValueError("too close to core edge")
    eligible = np.flatnonzero(
        g["free"] & (g["distance"] < width + 0.85) & (q.max(1)[station] > 0)
    )
    for pos in range(0, len(eligible), 400000):
        idx = eligible[pos : pos + 400000]
        k = station[idx]
        l = f["xy"][k]
        u = l[:, 1] - l[:, 0]
        length = np.linalg.norm(u, axis=1)
        u /= length[:, None]
        off = g["xy"][idx] - l[:, 0]
        dist = (u * off).sum(1)
        frac = np.clip(dist / length, 0.0, 1.0)
        s = off[:, 0] * u[:, 1] - off[:, 1] * u[:, 0]
        side = (s > 0).astype("i")
        end = np.maximum(-dist, dist - length).clip(0.0)
        edge = np.maximum(0.0, abs(s) - 0.41 * f["width"][k])
        predicted = (
            guide[k, 0, side] * (1.0 - frac)
            + guide[k, 1, side] * frac
            + rate[k, side] * edge
        )
        span = np.minimum(width, obs["width"][k, side] + 0.08)
        weight = (
            ease((span - edge) / (taper * span))
            * ease((tip - end) / (0.8 * tip))
            * q[k, side]
            * hard
        )
        dz = predicted - z[idx]
        answer[idx] += weight * dz * ease((reach - abs(dz)) / (0.35 * reach))
    return answer


def create(name, source, variants):
    more = loadmore(name)
    m = more["meta"]
    g = loadgraph(m["core"])
    p = dict(np.load(home / "graphs/plan.npz"))
    f = recipe(m["model"])
    z = read_full(g, more, source)
    station = prepare_ownership(g, m["core"])
    guide = np.load(folderresult / source / "guide.npy")
    rows = ledge.observations(p, dict(f, elevated=~f["elevated"]))
    for tag, opts in variants.items():
        out = folderresult / tag
        if (out / "meta.json").exists():
            continue
        start = time.time()
        adj, q, rate = targets(p, f, rows, guide, **opts)
        dst = modify(g, f, station, z, adj, q, rate, rows, **opts)
        if not (np.isfinite(adj).all() and np.isfinite(dst).all()):
            raise ValueError("incomplete grades")
        print(
            tag,
            "corroborated sides",
            int((q > 0.5).sum()),
            "guide shifts >5 cm",
            int((abs(adj - guide) > 0.05).sum()),
            "vertices >5 cm",
            int((abs(dst - z) > 0.05).sum()),
            flush=True,
        )
        out.mkdir(exist_ok=True)
        np.save(out / "guide.npy", adj)
        write_full(
            g,
            more,
            name,
            tag,
            {"method": "apron", "source": source, "guide": True, "options": opts},
            dst,
            start,
        )
