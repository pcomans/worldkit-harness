"""Place a mapped wall footprint on one robust exterior grade.

A closed barrier way normally encloses an interior. Only an explicit physical
area and a mapped rise authorize a full body. This transfer step handles
simple, complete, ground-supported polygons. It never bridges a gate.
"""

import numpy as np
import shapely as sh


def grade(xy, z, w):
    """Length-weighted robust plane, with the coordinates centred in metres."""
    pivot = np.average(xy, axis=0, weights=w)
    matrix = np.column_stack([np.ones(len(xy)), xy - pivot])
    weight = w
    for _ in range(10):
        a = np.sqrt(weight)
        coef, _, rank, _ = np.linalg.lstsq(matrix * a[:, None], z * a, rcond=None)
        if rank != 3:
            raise ValueError("exterior samples are collinear")
        residual = z - matrix @ coef
        weight = w / np.maximum(0.05, abs(residual))
    return pivot, coef, residual


def solid(m):
    """An outlined wall with a mapped height is one body. Without a height a wall is drawn along its outline; the ground beside either stays as surveyed (ground_roles.py)."""
    return m["kind"] == "wall" and m.get("roles", {}).get("area") == "yes" and "height_m" in m


def wall_body(m, raw, length, s):
    """Return the single triangle shell and its reproducible installation data."""
    from solids import extrude

    key = m["key"]
    rise = m.get("height_m")
    tags = m.get("roles", {})
    if (
        m["kind"] != "wall"
        or tags.get("area") != "yes"
        or not m["closed"]
        or not np.array_equal(m["line"][0], m["line"][-1])
        or isinstance(rise, bool)
        or not isinstance(rise, (int, float))
        or not 0 < rise < np.inf
    ):
        raise ValueError(f"{key}: need a closed physical wall with a mapped height")
    poly = sh.Polygon(m["line"])
    if (
        not poly.is_valid
        or poly.is_empty
        or not np.isclose(poly.length, length.sum(), rtol=0, atol=1.0e-5)
        or not np.isclose(
            np.linalg.norm(raw[:, 1] - raw[:, 0], axis=1), length, rtol=0, atol=1.0e-5
        ).all()
        or not np.allclose(
            raw[:, 1], np.roll(raw[:, 0], -1, axis=0), rtol=0, atol=1.0e-5
        )
        or not sh.hausdorff_distance(
            poly.exterior, sh.LineString(raw[:, 0].tolist() + [raw[-1, 1].tolist()])
        )
        < 1.0e-5
    ):
        raise ValueError(f"{key}: incomplete or invalid physical footprint")
    offsets = s["offset"]
    middle = abs(offsets) <= 0.25
    if (
        any(
            tags.get(k, "0") not in {"0", "no"}
            for k in ("level", "min_height", "layer", "bridge", "tunnel")
        )
        or not middle.any()
        or (s["span"][:, middle] | s["building"][:, middle]).any()
    ):
        raise ValueError(
            f"{key}: need an unambiguous ground support for a physical footprint"
        )
    # The right-hand normal of a counter-clockwise ring points outside.
    d = offsets * (1 if poly.exterior.is_ccw else -1)
    take = (d >= 0.5) & (d <= 1.25)
    delta = raw[:, 1] - raw[:, 0]
    normal = np.column_stack([delta[:, 1], -delta[:, 0]]) / length[:, None]
    xy = raw.mean(axis=1)[:, None, :] + normal[:, None, :] * offsets[None, take, None]
    valid = ~(
        s["span"][:, take]
        | s["building"][:, take]
        | sh.contains_xy(poly, xy[:, :, 0], xy[:, :, 1])
    )
    w = np.broadcast_to(length[:, None], valid.shape)
    z = s["dem"][:, take]
    if (
        not valid.any()
        or w[valid].sum() < 0.75 * w.sum()
        or not np.isfinite(z[valid]).all()
    ):
        raise ValueError(f"{key}: insufficient exterior ground observations")
    try:
        pivot, coef, residual = grade(xy[valid], z[valid], w[valid])
    except ValueError as err:
        raise ValueError(f"{key}: {err}") from err
    weights = w[valid]
    order = np.argsort(residual)
    embed = float(
        0.12
        + max(
            0.0,
            -residual[
                order[np.searchsorted(np.cumsum(weights[order]), 0.05 * weights.sum())]
            ],
        )
    )
    scatter = float(np.average(abs(residual) <= 0.2, weights=weights))
    if embed > 0.65 or np.linalg.norm(coef[1:]) > 0.25 or scatter < 0.55:
        raise ValueError(f"{key}: no coherent exterior ground plane")
    tri = extrude(poly, -embed, float(rise))
    tri[:, :, 2] += coef[0] + (tri[:, :, :2] - pivot) @ coef[1:]
    count = len(poly.exterior.coords) - 1
    if len(tri) != 4 * count - 4:
        raise ValueError(f"{key}: incomplete shell")
    data = {
        "vertices": count,
        "area": float(poly.area),
        "perimeter": float(poly.length),
        "embed": embed,
        "rise": float(rise),
        "origin": pivot.tolist(),
        "grade": coef.tolist(),
        "coverage": scatter,
    }
    return tri, data
