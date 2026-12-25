"""Bring the *accepted* side terrain to the wall, without joining opposite sides."""

import time

import numpy as np
from estimator import link_fit, side_neighbors
from field import home
from grade_detail import gridkey
from grade_graph import foldergraph, folderresult, loadgraph
from reach import loadmore
from smooth import ease
from surface import unpack_mesh
from swaths import basis
from full_graph import read_full, write_full
from treatment import recipe


def project(y, d, limit=0.58):
    left = y[:, 0]
    v = (y[:, 1] - left) / (d[1] - d[0])
    b = (y[:, -1] - left) / (d[-1] - d[0])
    c = (y[:, -1] - y[:, 1]) / (d[-1] - d[1])
    rate = np.where(np.isfinite(b), 0.5 * (v + b), v)
    fit = np.clip(rate, -limit, limit)
    strength = ease((limit + 0.30 - abs(rate)) / 0.3)
    strength *= np.where(
        np.isfinite(c), 0.55 + 0.45 * ease((0.6 - abs(v - c)) / 0.49), 0.69
    )
    level = left - d[0] * fit
    return np.nan_to_num(level), np.nan_to_num(fit), np.nan_to_num(strength)


def sample(keys, g, points, z):
    # Use the TIN samples on this side of the estimated wall. A corner can have a nearby other wall.
    m = np.floor(points * 4) / 4
    k = np.zeros(len(points))
    a = k.copy()
    for da, db in [(0.0, 0.0), (0.25, 0.0), (0.0, 0.25), (0.25, 0.25)]:
        pos = m + [da, db]
        q = gridkey(pos)
        i = np.minimum(len(keys) - 1, np.searchsorted(keys, q))
        valid = (keys[i] == q) & g["free"][i]
        coeff = np.prod(1.0 - 4.0 * abs(points - pos), 1) * valid
        k += coeff * z[i]
        a += coeff
    return np.divide(k, a, out=np.full_like(a, np.nan), where=a >= 0.70)


def measured(g, model, z, offsets):
    keys = gridkey(g["xy"])
    if not (keys[1:] > keys[:-1]).all():
        raise ValueError("nonunique survey keys")
    ids = np.flatnonzero(model["active"] & ~model["elevated"])
    p, t, n = basis(model["xy"].reshape(-1, 4))
    base = n[ids, None, :] * np.array([-1.0, 1.0])[None, :, None]
    w = model["width"][ids] / 2.0
    y = np.array(
        [
            sample(
                keys,
                g,
                (p[ids, None] + base * (w + u)[:, None, None]).reshape(-1, 2),
                z,
            )
            for u in offsets
        ]
    ).T
    z, b, q = project(y, offsets)
    ans = {}
    for k, data in zip(("level", "rate", "weight"), (z, b, q)):
        vals = np.zeros((len(t), 2))
        vals[ids] = data.reshape(-1, 2)
        ans[k] = vals
    return ans


def prepare_ownership(g, name):
    path = foldergraph / name / "nearest.npy"
    if path.exists():
        return np.load(path, mmap_mode="r")
    values = []
    for k, n in g["meta"]["cells"]:
        a = unpack_mesh(k)
        use = a["distance"] <= 5.6
        ix = a["near"][use]
        idx = a["index"][use]
        keep = idx[np.isfinite(a["height"][ix])]
        if len(keep) != n:
            raise ValueError("lost shoulder vertices")
        values.append(keep)
    inv = g["inverse"]
    u = np.full(len(g["xy"]), -1, "i")
    u[inv] = np.concatenate(values)
    if (u < 0).any():
        raise ValueError("missing surface owner")
    np.save(path, u)
    return u


def modify(
    g,
    p,
    f,
    obs,
    station,
    z,
    *,
    blend=1.0,
    connect=0.65,
    step=0.48,
    soft=0.55,
    profile=0.8,
    width=0.75,
    reach=2.0,
    pin="supported",
):
    x, y = side_neighbors(p["pairs"])
    initial = f["ground"].mean(1) - 0.07 * f["slope"]
    v = obs["level"] - initial
    q = obs["weight"] * ease((reach - abs(v)) / (0.25 * reach))
    u0 = initial.ravel()
    link = connect * ease((step - abs(u0[x] - u0[y])) / (0.46 * step))
    if pin == "all":
        q = obs["weight"]
    elif pin == "flat":
        q = q * ease((0.6 - abs(obs["rate"])) / 0.32)
    elif pin != "supported":
        raise ValueError(pin)
    limit = f["bottom"].mean(1)[:, None]
    high = f["topmid"][:, None]
    # Estimate one offset at each observed side. Preserve strong differences through corners.
    drop = np.clip(v, -reach, reach) * q
    target = (
        link_fit(drop.ravel(), 0.20 + q.ravel(), x, y, link, 0.13, passes=6).reshape(
            -1, 2
        )
        * blend
    )
    target = np.clip(target, limit + 0.07 - initial, high - 0.04 - initial)
    target = np.where(q > 0.01, target, 0.0)
    ends = np.repeat(target[:, None, :], 2, axis=1)
    a = ends.reshape(-1, 2)
    shift = (target.ravel()[x] + target.ravel()[y]) * 0.5
    a[p["pairs"][:, 0], p["pairs"][:, 0] % 2] = shift
    a[p["pairs"][:, 1], 1 - p["pairs"][:, 1] % 2] = shift
    current = f["ground"] - 0.07 * f["slope"][:, None, :]
    guide = np.clip(
        current + ends, f["bottom"][:, :, None] + 0.06, f["top"][:, :, None] - 0.035
    )
    normal = f["slope"] + q * profile * (obs["rate"] - f["slope"])
    # Reconstruct the thin collar of mixed TIN vertices as a continuation of that grade.
    mask = (g["distance"] <= width + 0.8) & g["free"] & ~f["elevated"][station]
    idx = np.flatnonzero(mask)
    k = station[mask]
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
        + normal[k, side] * edge
    )
    weight = (
        ease((width - edge) / (0.72 * width))
        * ease((0.55 - end) / 0.43)
        * q[k, side]
        * soft
    )
    dz = predicted - z[idx]
    result = z.copy()
    result[idx] += weight * dz * ease((reach - abs(dz)) / (0.25 * reach))
    return result, guide


def create(name, source, variants):
    more = loadmore(name)
    meta = more["meta"]
    g = loadgraph(meta["core"])
    p = dict(np.load(home / "graphs/plan.npz"))
    f = recipe(meta["model"])
    original = read_full(g, more, source)
    core = meta["coreCount"]
    station = prepare_ownership(g, meta["core"])
    last = None
    for tag, opt in variants.items():
        if (folderresult / tag / "meta.json").exists():
            continue
        cfg = dict(opt)
        dist = cfg.pop("offsets", [0.45, 0.85, 1.25])
        if dist != last:
            obs = measured(g, f, original[:core], np.array(dist))
            last = dist
        start = time.time()
        z, guide = modify(g, p, f, obs, station, original[:core], **cfg)
        result = original.copy()
        result[:core] = z
        print(
            tag,
            "supported",
            int(np.sum(obs["weight"] > 0.40)),
            "collar",
            int((abs(z - original[:core]) > 0.01).sum()),
            flush=True,
        )
        out = folderresult / tag
        out.mkdir(exist_ok=True)
        np.save(out / "guide.npy", guide)
        write_full(
            g,
            more,
            name,
            tag,
            {"method": "shoulder", "source": source, "guide": True, "options": opt},
            result,
            start,
        )
