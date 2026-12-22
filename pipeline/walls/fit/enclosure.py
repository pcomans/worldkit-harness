"""A finite terrace can be bounded by walls which are not connected at their ends."""

from itertools import combinations, pairwise

import numpy as np
import shapely as sh


def parallel(p, q, mindepth=1.25, maxdepth=25.0, overlap=2.0):
    # Common span of two well-aligned mapped lines. Use exact endpoint projections.
    c = p[0]
    d = p[1] - c
    v = q[1] - q[0]
    u = np.linalg.norm(d)
    w = np.linalg.norm(v)
    if min(u, w) < overlap:
        return None
    a = d / u
    b = v / w
    if abs(a @ b) < 0.990:
        return None
    if a @ b < 0:
        b = -b
    axis = a + b
    axis /= np.linalg.norm(axis)
    x = (p - c) @ axis
    y = (q - c) @ axis
    l = max(x.min(), y.min())
    r = min(x.max(), y.max())
    if r - l < max(overlap, 0.45 * min(u, w)):
        return None

    def at(pos, edge, param):
        return edge[0] + (edge[1] - edge[0]) * (
            (pos - param[0]) / (param[1] - param[0])
        )

    edge0 = np.array([at(k, p, x) for k in [l, r]])
    edge1 = np.array([at(k, q, y) for k in [l, r]])
    sep = np.linalg.norm(edge0 - edge1, axis=1)
    if sep.min() < mindepth or sep.max() > maxdepth:
        return None
    shape = sh.Polygon([*edge0, *edge1[::-1]])
    if not shape.is_valid or shape.area < 4.0:
        return None
    return shape


def level(returns, z, fraction=0.30, lower=0.12):
    # Higher observations may be parapets or machinery. A low return contradicts the solid proposal.
    if len(returns) < 4:
        return None
    low = returns < z - 0.52
    flat = abs(returns - z) < 0.32
    if np.mean(low) > lower or np.mean(flat) < fraction:
        return None
    return float(np.median(returns[flat])) * 0.22 + float(z) * 0.78


def candidates(
    pointset, indices, shape, lines, evidence, depth=25.0, fraction=0.30, lower=0.12
):
    tree, heights, length, owners, _width = pointset
    edges = [
        (np.array([a, b]), way)
        for way, line in zip(indices, lines)
        for a, b in pairwise(line)
        if np.linalg.norm(np.array(a) - b) > 1.99
    ]
    xy, h = evidence
    boxes = []
    for (p, i), (q, j) in combinations(edges, 2):
        rect = parallel(p, q, maxdepth=depth)
        if rect is None:
            continue
        base = sh.intersection(shape, rect)
        if base.area < 0.75 * rect.area:
            continue
        far = sh.intersection(base, rect.buffer(-0.3))
        if far.area < 2.0:
            continue
        sh.prepare(far)
        returns = h[sh.contains_xy(far, *xy.T)]
        if len(returns) < max(4, far.area * 0.50):
            continue
        inside = tree.query(base, predicate="intersects")
        if len(inside) < 4:
            continue
        slices = []
        for edge, k in ((p, i), (q, j)):
            partner = sh.distance(tree.geometries[inside], sh.LineString(edge)) < 0.95
            at = inside[(owners[inside] == k) & partner]
            if len(at) < 2:
                break
            z = heights[at]
            y = np.median(z)
            ok = abs(z - y) < 0.28
            if length[at[ok]].sum() < 1.1:
                break
            slices.append(float(np.median(z[ok])))
        if len(slices) < 2 or abs(slices[0] - slices[1]) > 0.38:
            continue
        guess = level(returns, np.mean(slices), fraction, lower)
        if guess is not None:
            boxes.append((base, guess))
    return sorted(boxes, key=lambda x: x[0].area, reverse=True)


def replace(panels, proposals, raiseonly=True):
    patched = list(panels)
    for shape, z0 in proposals:
        rows = []
        for p, z in patched:
            if (raiseonly and z0 <= z + 0.04) or not p.intersects(shape):
                rows.append((p, z))
                continue
            a = sh.intersection(p, shape)
            b = sh.difference(p, shape)
            if a.area > 1.0e-7:
                rows.append((a, z0))
            if b.area > 1.0e-7:
                rows.append((b, z))
        patched = rows
    return patched
