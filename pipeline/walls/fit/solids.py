"""Common authored surfaces in east, north and up. Counterclockwise seen from outside."""

import sys

import numpy as np
import shapely as sh


def miter(m, plan=None):
    c = m["xy"]
    d = c[:, 1] - c[:, 0]
    L = np.linalg.norm(d, axis=1)
    if not (L > 0).all():
        raise ValueError("degenerate axis")
    t = d / L[:, None]
    n = np.c_[-t[:, 1], t[:, 0]]
    hw = m["width"] * 0.5
    q = (
        c[:, :, None, :]
        + n[:, None, None, :]
        * hw[:, None, None, None]
        * np.array([1.0, -1.0])[None, None, :, None]
    )
    if plan is None:
        return q
    a, b = plan["pairs"].T
    ia = a // 2
    ib = b // 2
    sa = a % 2
    sb = b % 2
    assert np.allclose(c[ia, sa], c[ib, sb])
    # Each wedge is shared by the two incident edges. Bound sharp corners before a return can invert.
    v = n[ia] * (1 - 2 * sa[:, None])
    w = n[ib] * (2 * sb[:, None] - 1)
    r = (hw[ia] + hw[ib]) * 0.5
    cosine = np.einsum("ij,ij->i", v, w)
    off = (v + w) * (r / np.maximum(1 + cosine, 0.075))[:, None]
    x = np.abs(np.einsum("ij,ij->i", off, t[ia])) / L[ia]
    y = np.abs(np.einsum("ij,ij->i", off, t[ib])) / L[ib]
    gain = np.minimum(1.0, 0.41 / np.maximum(1.0e-9, np.maximum(x, y)))
    pt = c[ia, sa] + off * gain[:, None]
    q[ia, sa, sa] = pt
    q[ib, sb, 1 - sb] = pt
    return q


def box(q, h, b):
    # Forward-facing ring goes from right to left at the far end. Natural-coordinate top faces point up.
    r = q[:, [0, 1, 1, 0], [1, 1, 0, 0]]
    p = np.concatenate(
        [np.concatenate([r, z[:, [0, 1, 1, 0], None]], axis=2) for z in [b, h]], axis=1
    )
    ids = (
        [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7]]
        + [[i, (i + 1) % 4, 4 + (i + 1) % 4] for i in range(4)]
        + [[i, 4 + (i + 1) % 4, 4 + i] for i in range(4)]
    )
    out = p[:, ids]
    # Vary the cap diagonal if the ring is concave. A self-intersection cannot be accepted.
    tri = out[:, 2:4]
    area = np.cross(tri[:, :, 1] - tri[:, :, 0], tri[:, :, 2] - tri[:, :, 0])[:, :, 2]
    bad = (area <= 1e-10).any(1)
    if bad.any():
        out[bad, :4] = p[bad][:, [[1, 3, 2], [1, 0, 3], [5, 6, 7], [5, 7, 4]]]
        tri = out[bad, 2:4]
        check = np.cross(tri[:, :, 1] - tri[:, :, 0], tri[:, :, 2] - tri[:, :, 0])[
            :, :, 2
        ]
        if np.min(check) < -1e-8:
            raise ValueError(
                (
                    "folded prism",
                    np.min(check),
                    np.flatnonzero(bad)[(check < 0).any(1)][:12],
                )
            )
    return out


def extrude(poly, z0, z1):
    if not np.isfinite([z0, z1]).all() or not z1 > z0:
        raise ValueError("invalid vertical interval")
    poly = sh.orient_polygons(poly)
    parts = sh.get_parts(sh.constrained_delaunay_triangles(poly))
    if not len(parts):
        raise ValueError(("empty roof", poly.bounds))
    roof = sh.get_coordinates(sh.orient_polygons(parts)).reshape(-1, 4, 2)[:, :3]
    cap = np.concatenate([roof, np.full((*roof.shape[:2], 1), z1)], axis=2)
    floor = cap[:, ::-1, :].copy()
    floor[:, :, 2] = z0
    result = [cap, floor]
    for ring in [poly.exterior, *poly.interiors]:
        xy = np.array(ring.coords)
        e = np.stack([xy[:-1], xy[1:], xy[1:], xy[:-1]], 1)
        t = np.concatenate(
            [
                e,
                np.broadcast_to(
                    np.array([z0, z0, z1, z1])[None, :, None], (*e.shape[:2], 1)
                ),
            ],
            2,
        )
        result.append(t[:, [[0, 1, 2], [0, 2, 3]]].reshape(-1, 3, 3))
    return np.concatenate(result)


def control():
    from field import home, ledger, read

    d = read(home / "graphs/class.out.json")
    w = ledger("walls")
    runs = np.concatenate([np.array(d[k]) for k in w])
    way = np.repeat(np.arange(len(w)), [len(d[k]) for k in w])
    width = np.array(
        [0.4 if r["kind"] == "retaining_wall" else 0.30 for r in w.values()]
    )[way]
    xy = runs[:, [0, 1, 3, 4]].reshape(-1, 2, 2)
    top = runs[:, [2, 5]]
    return {
        "xy": xy,
        "top": top,
        "bottom": top - runs[:, 6, None],
        "width": width,
        "way": way,
    }


def generate(label):
    from field import home

    m = dict(np.load(home / "model" / (label + ".npz")))
    plan = dict(np.load(home / "graphs/plan.npz"))
    if label == "control":
        m = control()
        plan = None
    q = miter(m, plan)
    out = box(q, m["top"], m["bottom"])
    active = m.get("active", np.ones(len(q), bool))
    if not np.isfinite(out[active]).all():
        raise ValueError("nonfinite emitted vertices")
    print(
        label,
        len(q),
        "built",
        active.sum(),
        "prisms",
        out[active].shape,
        "triangles",
        int(active.sum() * 12),
    )
    safe = m["way"] if plan is None else plan["way"]
    np.savez(
        home / "geometry" / (label + ".npz"),
        plan=q,
        top=m["top"],
        bottom=m["bottom"],
        way=safe,
        active=active,
    )


if __name__ == "__main__":
    for name in sys.argv[1:]:
        generate(name)
