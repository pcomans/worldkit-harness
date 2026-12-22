"""Infer occluded wall bearings only between compatible measurements on the same mapped side."""

import numpy as np
from estimator import link_fit, med, side_neighbors
from field import fitting_tiles, home
from swaths import basis


def connect(u, v, h, w, good, allowed, cap, length, gap=1.9, strength=1.0):
    n = len(good)
    ix = np.arange(n)
    if len(np.unique(u)) != len(u) or len(np.unique(v)) != len(v):
        raise ValueError("branched side links")

    def linked(src, dst):
        result = np.full(n, -1, "i")
        result[src] = dst
        return result

    def march(step):
        idx = ix.copy()
        distance = np.zeros(n)
        alive = allowed & ~good
        found = np.full(n, -1, "i")
        for num in range(12):
            which = np.flatnonzero(alive & (step[idx] >= 0))
            if not len(which):
                break
            j = step[idx[which]]
            distance[which] += 0.5 * (length[idx[which]] + length[j])
            idx[which] = j
            done = good[j] & allowed[j]
            found[which[done]] = j[done]
            alive[:] = False
            alive[which[~done]] = allowed[j[~done]] & (
                distance[which[~done]] < gap + 0.4
            )
        return found, distance

    src, dst = linked(u, v), linked(v, u)
    left, a = march(src)
    right, b = march(dst)
    span = a + b
    missing = span - 0.5 * (length[left] + length[right])
    possible = (
        (left >= 0)
        & (right >= 0)
        & (left != right)
        & (missing <= gap)
        & (abs(h[left] - h[right]) < 0.12 + 0.055 * span)
    )
    y = np.divide(a, np.maximum(span, 1.0e-4))
    pred = h[left] * (1.0 - y) + h[right] * y
    infer = possible & (pred < cap - 0.045) & (pred >= cap - 8.5)
    out = h.copy()
    out[infer] = pred[infer]
    width = w.copy()
    width[infer] = np.minimum(w[left], w[right])[infer]
    ok = good | infer
    agree = ok[u] & ok[v] & (abs(out[u] - out[v]) < 0.21)
    a, b = u[agree], v[agree]
    prev = linked(a, b)
    nxt = linked(b, a)
    # A single rooftop obstruction can truncate apparent width on a cross-section.
    # Regularize lateral widths on connected stretches only. Exposed lower returns take precedence later.
    mat = [np.where(ok, width, np.nan)]
    for step in (prev, nxt):
        j = ix.copy()
        for _ in range(2):
            j = np.where(j >= 0, step[j], -1)
            mat.append(np.where(j >= 0, width[j], np.nan))
    w0 = med(np.array(mat), axis=0)
    w0 = np.where(ok, np.minimum(np.maximum(w0, width - 0.4), width + 2.8), 0.0)
    # A smaller width stays a hard upper bound wherever the survey sees lower ground.
    tmp = link_fit(w0, np.ones(n), a, b, np.full(len(a), 1.25), 0.4, passes=4)
    x = width + (tmp - width) * strength
    return {
        "h": out,
        "width": x,
        "inferred": infer,
        "valid": ok,
        "left": left,
        "right": right,
    }


def upper_limit(q, n, edge, h, slope):
    reach = np.arange(46) * 0.10 - edge[:, None]
    low = (
        (reach > 0.11)
        & (n >= 3)
        & (q < h[:, None] + slope[:, None] * reach - 0.34 - 0.055 * reach)
    )
    hit = low[:, 1:] & low[:, :-1]
    return np.maximum(
        0.0, np.minimum(4.32, np.min(np.where(hit, reach[:, :-1] - 0.045, 5.0), 1))
    )


def extend(plan, f, obs, gap=1.9, strength=1.0, turn=35.0):
    u, v = side_neighbors(plan["pairs"])
    passable = abs(plan["angle"] - np.pi) <= np.radians(turn)
    allowed = f["active"] & f["elevated"]
    keep = passable & allowed[u // 2] & allowed[v // 2]
    m = connect(
        u[keep],
        v[keep],
        obs["h"].ravel(),
        obs["width"].ravel(),
        obs["valid"].ravel(),
        np.repeat(allowed, 2),
        np.repeat(f["topmid"], 2),
        np.repeat(plan["length"], 2),
        gap,
        strength,
    )
    slope = obs["slope"].ravel().copy()
    k = m["inferred"]
    slope[k] = (slope[m["left"][k]] + slope[m["right"][k]]) * 0.5
    c, u, n = basis(plan["raw"])
    shift = np.sum(n * (f["xy"].mean(1) - c), 1)
    limit = np.full(len(k), np.nan)
    for t in fitting_tiles():
        path = home / "graphs" / ("raw-" + t + ".npz")
        if not path.exists():
            continue
        a = np.load(path)
        idx = a["i"]
        use = allowed[idx]
        i = idx[use]
        if not len(i):
            continue
        points = a["profiles"][use]
        for j, sgn in enumerate([-1, 1]):
            q = points[:, slice(45, None, sgn)]
            x = i * 2 + j
            edge = sgn * shift[i] + f["width"][i] * 0.5
            limit[x] = upper_limit(
                q[:, :, 4] * 0.01 + 30.0, q[:, :, 0], edge, m["h"][x], slope[x]
            )
    sel = m["valid"]
    if not np.isfinite(limit[sel]).all():
        raise ValueError("missing lateral upper bound")
    initial = obs["width"].ravel()
    # Do not raise past a lower measured return even when the other side is high.
    widths = np.minimum(limit, m["width"])
    active = sel & (widths >= 0.38)
    return dict(
        obs,
        h=m["h"].reshape(-1, 2),
        width=widths.reshape(-1, 2),
        valid=active.reshape(-1, 2),
        slope=slope.reshape(-1, 2),
        inferred=(active & k).reshape(-1, 2),
        widened=(active & (widths > initial + 0.15)).reshape(-1, 2),
    )
