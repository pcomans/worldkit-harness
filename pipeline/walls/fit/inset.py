"""Reconcile each side of an elevated wall with supporting survey evidence inside the host footprint."""

import numpy as np
import shapely as sh
from continuity import extend
from estimator import side_neighbors
from field import home
from hostmesh import assemble, load, location, register
from ledge import observations
from mapsupport import targets
from scene import flat_caps
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from swaths import basis


def reconcile(panels, crops, base, *, mode="lower", window=0.19, depth=1.0e5):
    if mode not in ("lower", "both"):
        raise ValueError(mode)
    if not crops:
        return panels
    # Adjacent supported sides may meet. The largest drop on an observed continuous face
    # takes precedence when lowering. Do not propagate a correction across the entire host.
    entries = sorted(
        [(sh.set_precision(g, 1.0e-8), z) for g, z in crops],
        key=lambda c: c[1],
        reverse=True,
    )
    tree = sh.STRtree([g for g, h in entries])
    out = []
    for g, z in panels:
        rest = sh.set_precision(g, 1.0e-8)
        for k in sorted(tree.query(g, predicate="intersects")):
            shape, a = entries[k]
            level = max(base + 0.25, a)
            if z - level < window and (mode == "lower" or level - z < window):
                continue
            if abs(level - z) > depth:
                continue
            common = sh.intersection(rest, shape)
            if common.area < 0.000001:
                continue
            out.append((common, level))
            before = rest
            rest = sh.difference(rest, shape)
            if abs(before.area - rest.area - common.area) > 0.00001:
                raise ValueError(
                    (
                        "cut area drift",
                        before.geom_type,
                        before.area,
                        shape.area,
                        rest.area,
                        common.area,
                    )
                )
            if rest.area < 1.0e-7:
                break
        if rest.area > 1.0e-7:
            out.append((rest, z))
    return out


def unpack(t):
    z = t[:, :, 2].min()
    top = flat_caps(t, base=z)[:, :, :3]
    assert (top[:, 0, 2] == top[:, 1, 2]).all() and (top[:, 1, 2] == top[:, 2, 2]).all()
    values, idx = np.unique(top[:, 0, 2], return_inverse=True)
    polygons = sh.polygons(top[:, :, :2])
    return z, [
        (sh.union_all(polygons[idx == i]), float(h)) for i, h in enumerate(values)
    ]


def supports(
    p,
    f,
    obs,
    *,
    extent=1.4,
    minlength=1.2,
    rise=0.22,
    gap=2.6,
    include="all",
    proportion=1.0,
    core=0.0,
):
    full = extend(p, f, obs, gap=gap) if gap else obs
    level = full["h"].ravel()
    valid = full["valid"].ravel()
    s, t = side_neighbors(p["pairs"])
    n = len(valid)
    jump = abs(level[s] - level[t])
    eligible = valid[s] & valid[t] & (jump < rise)
    x, y = s[eligible], t[eligible]
    a = csr_matrix((np.ones(len(x)), (x, y)), (n, n))
    count, labels = connected_components(a, directed=False)
    length = np.repeat(p["length"], 2)
    long = np.bincount(labels, weights=length * valid, minlength=count)
    use = valid & (long[labels] >= minlength)
    if include == "strong":
        use &= obs["valid"].ravel()
    elif include != "all":
        raise ValueError(include)
    i = np.flatnonzero(use)
    if not len(i):
        print("No survey-supported roof cuts", flush=True)
        return {}
    station = i // 2
    side = i % 2
    _c, _u, n = basis(f["xy"].reshape(-1, 4))
    normal = n[station] * (side * 2.0 - 1.0)[:, None]
    pos = f["xy"][station]
    radius = f["width"][station] * 0.5
    inner = pos + normal[:, None, :] * (core * radius)[:, None, None]
    width = np.minimum(extent, full["width"].ravel()[i] * proportion)
    outer = pos + normal[:, None, :] * (radius + width)[:, None, None]
    footprint = sh.polygons(np.concatenate([inner, outer[:, ::-1]], axis=1))
    # Group by connected support and 20 cm height band only to avoid cutting each wall station individually.
    centers = level[i] + np.minimum(0.5 * width, 0.65) * full["slope"].ravel()[i]
    table = np.c_[p["way"][station], labels[i], np.rint(centers * 5.0).astype(int)]
    keys, order = np.unique(table, axis=0, return_inverse=True)
    out = {}
    which = np.argsort(order, kind="stable")
    for g, part in enumerate(np.split(which, np.cumsum(np.bincount(order))[:-1])):
        parts = footprint[part]
        poly = sh.union_all(parts)
        h = float(np.median(centers[part]))
        out.setdefault(int(keys[g, 0]), []).append((poly, h))
    print(
        "valid cuts", len(i), "over", len(out), "ways", len(keys), "levels", flush=True
    )
    return out


def build(reference, parent, variants):
    active, _ = targets(reference)
    roofs = load(parent)
    p = dict(np.load(home / "graphs/plan.npz"))
    f = dict(np.load(home / "model" / (reference + ".npz")))
    obs = observations(p, f)
    scenes = {k: unpack(t) for k, t in roofs.items()}
    previous = None
    for key, settings in variants.items():
        if (location / (key + ".json")).is_file():
            continue
        o = dict(settings)
        spec = o.pop("lateral", {})
        if spec != previous:
            pool = supports(p, f, obs, **spec)
            previous = spec
        updates = dict(roofs)
        changed = 0
        up = down = 0.0
        for host, (base, slabs) in scenes.items():
            _, foot, ids = active[host]
            matches = [g for j in ids for g in pool.get(j, [])]
            total = sum(g.area for g, z in slabs)
            if abs(total - foot.area) > 0.0001:
                raise ValueError(("initial overlap", host, total, foot.area))
            patches = reconcile(slabs, matches, base, **o)
            delta = sum(g.area * z for g, z in patches) - sum(
                g.area * z for g, z in slabs
            )
            if abs(delta) < 0.005:
                continue
            changed += 1
            up += max(0.0, delta)
            down += max(0.0, -delta)
            try:
                updates[host] = assemble(foot, base, patches)
            except Exception as exc:
                raise ValueError(("inset failed", host, str(exc))) from exc
        result = {
            "updated": changed,
            "up": up,
            "down": down,
            "triangles": sum(map(len, updates.values())),
        }
        print(key, result, flush=True)
        register(key, reference, updates, dict(parent=parent, **settings), result)
