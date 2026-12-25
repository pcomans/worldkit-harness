"""Two grade edges under each wall. The wall hides a narrow continuous ramp.
No game layers, voxel references, wall flags or presentation metadata enter this module.
"""

import sys
import time

import numpy as np
import shapely as sh
import triangle
from blocks import blocks
from field import fitting_tiles, home
from solids import miter
from surface import readz, settle, unpack_mesh, worldmesh, writez


def guides(f, r=0.82):
    if "miter" not in f:
        plan = np.load(home / "graphs/plan.npz")
        f["miter"] = miter(f, plan)
    c = f["xy"]
    active = np.flatnonzero(f["active"] & ~f["elevated"])
    q = c[active, :, None, :] + r * (f["miter"][active] - c[active, :, None, :])
    p = q.transpose(0, 2, 1, 3).reshape(-1, 2, 2)
    good = np.linalg.norm(p[:, 1] - p[:, 0], axis=1) > 1.0e-6
    edges = sh.linestrings(p[good])
    return (
        sh.STRtree(edges),
        p[good],
        np.repeat(active, 2)[good],
        np.tile([0, 1], len(active))[good],
    )


def estimate(f, g, pt, policy, custom=None):
    tree, e, i, s = g
    # Deterministic representative at shared endpoints and crossings.
    (u, v), dist = tree.query_nearest(sh.points(pt), return_distance=True)
    u, j = np.unique(u, return_index=True)
    v = np.minimum.reduceat(v, j)
    dist = dist[j]
    if len(u) != len(pt):
        raise RuntimeError("missing guide")
    k = i[v]
    side = s[v]
    b = e[v]
    w = b[:, 1] - b[:, 0]
    t = np.clip(np.sum(w * (pt - b[:, 0]), 1) / np.sum(w * w, 1), 0.0, 1.0)

    def lerp(x):
        return x[:, 0] * (1.0 - t) + x[:, 1] * t

    bottom = lerp(f["bottom"][k])
    top = lerp(f["top"][k])
    grade = (
        lerp(f["ground"][k, :, side]) - 0.07 * f["slope"][k, side]
        if custom is None
        else lerp(custom[k, :, side])
    )
    if policy == "seam":
        v = np.clip(grade, bottom + 0.06, top - 0.035)
    else:
        raise ValueError(("grade seam", policy))
    return v, dist


def perimeter(tri, n):
    # Edges incident to one kept triangle separate the local repair from the unchanged mesh.
    pair = tri[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2).astype("i8")
    pair.sort(1)
    key, cnt = np.unique(pair[:, 0] * n + pair[:, 1], return_counts=True)
    if cnt.max() > 2:
        raise ValueError("non-manifold ground input")
    a = key[cnt == 1]
    return np.c_[a // n, a % n]


def area2(t):
    u = t[:, 1, :2] - t[:, 0, :2]
    v = t[:, 2, :2] - t[:, 0, :2]
    return u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]


def arrange(a, f, rule):
    z = a["height"]
    if not len(a["near"]) or a["distance"].min() > 1.1:
        return {}
    x = a["xy"]
    lo = x.min(0)
    hi = x.max(0)
    if "_guides" not in f:
        f["_guides"] = guides(f)
    table = f["_guides"]
    tree = table[0]
    if not len(tree):
        return {}
    relevant = tree.query(sh.box(*lo, *hi))
    if not len(relevant):
        return {}
    tri = a["tri"]
    finite = np.isfinite(z)
    valid = finite[tri].all(1)
    close = np.zeros(len(x), bool)
    close[a["near"]] = a["distance"] < 1.09
    mark = close[tri].any(1) & valid
    if not mark.any():
        return {}
    old = tri[mark]
    border = perimeter(old, len(x))
    ring = sh.multilinestrings(x[border])
    region = sh.coverage_union_all(sh.polygons(x[old]))
    support = area2(x[old]).sum()
    if abs(region.area * 2 - support) > 1.0e-5:
        raise ValueError(("unequal area", region.area * 2, support))
    sh.prepare(region)
    # Regularize coordinate precision far below the millimetres used in the built asset.
    rails = sh.intersection(sh.multilinestrings(table[1][np.sort(relevant)]), region)
    if rails.is_empty or rails.length < 1.0e-5:
        return {}
    skeleton = sh.union_all([ring, rails], grid_size=0.00001)
    lines = sh.get_parts(skeleton)
    lines = lines[sh.get_type_id(lines) == 1]
    p, which = sh.get_coordinates(lines, return_index=True)
    # integer conversion also enforces identical representations across the block boundary.
    p = np.rint(p * 1.0e5).astype("i8")
    p, idx = np.unique(p, axis=0, return_inverse=True)
    idx = idx.ravel()
    sel = (which[1:] == which[:-1]) & (idx[1:] != idx[:-1])
    seg = np.c_[idx[:-1][sel], idx[1:][sel]].astype("i")
    p = p.astype(float) * 1.0e-5
    p = np.round(p, 5)
    # All existing vertices on the outer perimeter must keep their values. A crossing guide
    # adds a new shared vertex only where it crosses that perimeter.
    gp, dist = estimate(f, table, p, rule)
    ii = np.unique(old)
    outer = np.unique(border)
    inner = np.setdiff1d(ii, outer)
    # Lookup native lattice points by the original index. No raster heights outside support.
    index = np.rint((p - lo) * 4)
    lattice = np.max(abs((p - lo) * 4 - index), 1) < 1.0e-7
    nx = 1 + round((hi[0] - lo[0]) * 4)

    def keys(y):
        j = np.rint((y - lo) * 4).astype("i8")
        return j[:, 0] + nx * j[:, 1]

    bk = keys(x[outer])
    assert np.all(bk[1:] > bk[:-1])
    at = np.minimum(len(bk) - 1, np.searchsorted(bk, keys(p)))
    coincident = lattice & (bk[at] == keys(p))
    gp[coincident] = z[outer[at[coincident]]]
    if (dist[~coincident] > 0.00003).any():
        raise ValueError(("unknown vertex", dist[~coincident].max()))
    if len(inner):
        _, dz = estimate(f, table, x[inner], rule)
        inner = inner[dz > 0.23]
    pp = np.concatenate((p, x[inner]))
    zz = np.concatenate((gp, z[inner]))
    result = triangle.triangulate({"vertices": pp, "segments": seg}, "pQc")
    v = result["vertices"]
    new = settle(result["triangles"], np.rint((pp - lo) * 1.0e5), seg)
    if len(v) != len(pp) or not np.array_equal(pp, v):
        raise ValueError(("unexpected additional vertices", len(pp), len(v)))
    center = v[new].mean(1)
    new = new[sh.contains_xy(region, center[:, 0], center[:, 1])]
    t = np.column_stack((v, zz))[new]
    size = area2(t)
    if (size <= 0).any() or abs(size.sum() - support) > 2.0e-5:
        raise ValueError(("incorrect support", size.min(), size.sum(), support))

    # Fixed guide elevations and the sampled lattice point indices are stored separately.
    take = np.full(len(pp), -1, "i")
    take[np.flatnonzero(coincident)] = outer[at[coincident]]
    take[len(p) :] = inner
    return {
        "mark": mark,
        "vertex": pp,
        "indices": new.astype("i"),
        "use": take,
        "guide": zz,
        "finite": finite,
    }


def apply_arrangement(a, z, layout, patch=False):
    def regular():
        if patch:
            from treatment import subset

            return subset(a, z)
        return worldmesh(a, z)

    if not layout:
        return regular()
    x = a["xy"]
    tri = a["tri"]
    mark = layout["mark"]
    finite = layout["finite"]
    if not np.array_equal(np.isfinite(z), finite):
        raise ValueError("seam cache coverage changed")
    valid = finite[tri].all(1)
    take = layout["use"]
    zz = layout["guide"].copy()
    variable = take >= 0
    zz[variable] = z[take[variable]]
    t = np.column_stack((layout["vertex"], zz))[layout["indices"]]
    retain = valid & ~mark
    if patch:
        retain &= (z != a["height"])[tri].any(1)
        # The old regular envelope defines every allowable off-wall edit, including side effects.
        d = np.full(len(z), np.inf, "f")
        d[a["near"]] = a["distance"]
        if "extended" in a:
            from treatment import certify_wide

            certify_wide(a, z, tri[retain | mark])
        elif np.any(d[tri[retain | mark]] > 5.8):
            raise ValueError("repair escaped measurement envelope")
    return np.concatenate([np.column_stack([x, z])[tri[retain]], t])


cachedir = home / "geometry" / "seams"


def shape_folder(label, rule):
    from treatment import ground_identity

    digest = ground_identity(label)
    return cachedir / (rule + "-" + digest)


def carve(a, z, f, rule, patch=False, edit=None):
    layout = None
    if "_model" in f and "key" in a:
        if "_layout" not in f:
            f["_layout"] = {}
        if rule not in f["_layout"]:
            f["_layout"][rule] = shape_folder(f["_model"], rule)
        dst = f["_layout"][rule] / (a["key"] + ".zst")
        if dst.exists():
            layout = readz(dst)
    if layout is None:
        layout = arrange(a, f, rule)
    if (
        layout
        and edit in f.get("_patch", {})
        and f["_patch"][edit]["params"].get("guide")
    ):
        if "_guides" not in f:
            f["_guides"] = guides(f)
        if "_custom" not in f:
            f["_custom"] = {}
        if edit not in f["_custom"]:
            f["_custom"][edit] = np.load(
                home / "geometry/corrections" / edit / "guide.npy"
            )
        keep = layout["use"] < 0
        if keep.any():
            v, d = estimate(
                f, f["_guides"], layout["vertex"][keep], rule, f["_custom"][edit]
            )
            if d.max() > 0.00003:
                raise ValueError("misaligned shoulder")
            layout["guide"][keep] = v
    return apply_arrangement(a, z, layout, patch)


def stage(label, regions, rule="seam"):
    import os

    from treatment import recipe

    folder = shape_folder(label, rule)
    folder.mkdir(exist_ok=True, parents=True)
    f = recipe(label)
    n = 0
    start = time.time()
    for t0 in regions:
        for key, lo, hi in blocks(t0):
            dst = folder / (key + ".zst")
            if dst.exists():
                continue
            a = unpack_mesh(key)
            if not len(a["near"]):
                continue
            layout = arrange(a, f, rule)
            tmp = dst.with_suffix("." + str(os.getpid()))
            writez(tmp, **layout)
            if not len(layout):
                assert not readz(tmp)
            os.replace(tmp, dst)
            n += 1
        print("seam geometry", t0, n, round(time.time() - start, 1), "s", flush=True)


if __name__ == "__main__":
    stage(sys.argv[1], sys.argv[2:] or fitting_tiles())
