"""Fixed survey-only comparison. Does not read reference, results or eligibility."""

import numpy as np
from field import nearest
from scipy.ndimage import gaussian_filter, map_coordinates


def ease(t):
    a = np.clip(t, 0.0, 1.0)
    return a * a * (3.0 - 2.0 * a)


def candidates(h, lines, lo, pitch=0.5):
    height, width = h.shape
    lines = np.array(lines, copy=True)
    lines[:, 4] = np.arange(len(lines))
    d, ix, side, _frac = nearest(lines, lo, pitch, width, height, 2.35)
    eligible = np.isfinite(h) & (ix >= 0)
    y, x = np.nonzero(eligible)
    s = side[eligible].astype(float)
    chosen = lines[ix[eligible]]
    u = chosen[:, 2:4] - chosen[:, :2]
    lens = np.linalg.norm(u, axis=1)
    u /= lens[:, None]
    n = np.c_[u[:, 1], -u[:, 0]]
    p = np.column_stack((x, y)) * pitch + lo
    original = h[eligible]
    blend = ease((2.2 - d[eligible]) / 1.4)

    def result(new, w=blend):
        a = h.copy()
        v = original + np.where(np.isfinite(new), new - original, 0) * w
        a[eligible] = v
        return a

    for name, sigma in [("gauss035", 0.35), ("gauss08", 0.8)]:
        v = gaussian_filter(np.where(np.isfinite(h), h, 0), sigma / pitch)[eligible]
        weight = gaussian_filter(np.isfinite(h).astype("f"), sigma / pitch)[eligible]
        yield name, result(v / weight)
    neigh = []
    average = np.zeros(len(y))
    den = np.zeros(len(y))
    for j in range(-2, 3):
        for i in range(-2, 3):
            v = h[(y + j).clip(0, height - 1), (x + i).clip(0, width - 1)]
            if abs(j) <= 1 and abs(i) <= 1:
                neigh.append(v)
            wt = np.exp(
                -0.5
                * ((pitch / 0.65) ** 2 * (i * i + j * j) + ((v - original) / 0.18) ** 2)
            )
            wt[~np.isfinite(wt)] = 0.0
            den += wt
            average += wt * np.nan_to_num(v)
    yield "median", result(np.nanmedian(neigh, 0))
    yield "bilateral", result(average / den)

    def at(q):
        a, b = (q - lo).T / pitch
        return map_coordinates(h, [b, a], order=1, cval=np.nan)

    base = p - n * s[:, None]
    a = at(base - n * 1.0)
    b = at(base + n * 1.0)
    yield (
        "across",
        result(
            a + (b - a) * np.clip(0.5 + 0.5 * s, 0, 1),
            np.clip((1.0 - abs(s)) / 0.25, 0, 1) * blend,
        ),
    )
    # Same side local line. Vary the discarded strip independently from the mask of corrected cells.
    si = np.where(s >= 0, 1.0, -1.0)
    slope = np.abs(s)
    end = np.exp(-0.5 * (np.sqrt(np.maximum(0, d[eligible] ** 2 - s * s)) / 0.6) ** 2)
    for tag, gap in [("one035", 0.35), ("one085", 0.85), ("one135", 1.35)]:
        vals = []
        for off in [gap, gap + 0.45, gap + 0.9]:
            mid = base + n * (si * off)[:, None]
            vals.append(np.median([at(mid + q * u) for q in [-0.40, 0, 0.40]], axis=0))
        start, middle, far = vals
        slope_hat = np.clip((far - start) / 0.9, -0.38, 0.38)
        target = middle + slope_hat * (slope - gap - 0.45)
        # Blunt only extreme single-sided extrapolations.
        wt = end * ease((gap + 0.60 - d[eligible]) / 0.65)
        yield tag, result(target, wt)
        if tag == "one085":
            yield "sameMean", result(np.mean(vals, axis=0), wt)
            l = np.nan_to_num(np.clip(abs(b - a) / 0.35, 0, 1), nan=0.0)
            yield "twoSlopes", result(target, wt * l)
