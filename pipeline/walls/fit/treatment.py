"""One terrain adjustment rule over the entire uncut network, in the research TIN."""

import functools

import numpy as np
from blocks import unpack
from field import home, read
from side_grade import lay
from smooth import ease
from surface import height, readz, worldmesh


def identical_land(a, b):
    for key in (
        "xy",
        "width",
        "active",
        "elevated",
        "step",
        "slope",
        "ground",
        "support",
        "top",
    ):
        if not np.array_equal(a[key], b[key], equal_nan=True):
            return False
    use = a["active"] & ~a["elevated"]
    return np.array_equal(a["bottom"][use], b["bottom"][use], equal_nan=True)


@functools.lru_cache(30)
def ground_identity(label):
    import hashlib

    item = home / "model" / (label + ".json")
    info = read(item)
    source = info.get("landSource")
    if source:
        ref = home / "model" / (source + ".json")
        for p in (ref, item):
            if (
                hashlib.sha256(p.with_suffix(".npz").read_bytes()).hexdigest()
                != read(p)["hash"]
            ):
                raise ValueError("changed ground model")
        if not identical_land(
            np.load(ref.with_suffix(".npz")), np.load(item.with_suffix(".npz"))
        ):
            raise ValueError("nonidentical ground")
        return read(ref)["hash"]
    return info["hash"]


def correct(a, f, method):
    z = a["height"].copy()
    if method == "none":
        return z
    if method.startswith("patch"):
        folder = home / "geometry/corrections" / method
        if "_patch" not in f:
            f["_patch"] = {}
        if method not in f["_patch"]:
            meta = read(folder / "meta.json")
            f["_patch"][method] = meta
            if ground_identity(f["_model"]) != meta["hash"]:
                raise ValueError("correction model mismatch")
        k = a["key"]
        tag = k.rsplit("_", 2)[0]
        if tag not in f["_patch"][method]["regions"]:
            raise ValueError(("outside correction area", tag, method))
        ix = a["near"][a["distance"] <= 5.6]
        ix = ix[np.isfinite(z[ix])]
        if len(ix):
            z[ix] = unpack(folder / (k + ".zst"), "f")
        more = f["_patch"][method].get("reach")
        if more is not None and k in more["blocks"]:
            dims = readz(home / "geometry/graphs" / more["graph"] / (k + ".zst"))
            ids = dims["i"]
            if len(ids) != more["blocks"][k]:
                raise ValueError("wrong exterior sample count")
            dist = np.full(len(z), np.inf, "f")
            dist[a["near"]] = a["distance"]
            dist[ids] = dims["d"]
            z[ids] = unpack(folder / (k + ".outer.zst"), "f")
            a["extended"] = dist
            if not np.array_equal(np.isfinite(z), np.isfinite(a["height"])):
                raise ValueError("lost exterior support")
        return z
    if not len(a["near"]):
        return z
    if method.startswith("plane"):
        from grade_detail import refine

        return refine(a, f, correct(a, f, "fusion0.5"), method)
    if method.startswith("fusion"):
        mix = float(method[6:])
        if mix < 0.0 or mix > 1.0:
            raise ValueError(method)
        body = correct(a, f, "adaptive")
        flank = correct(a, f, "sameContrast")
        mixed = flank + (body - flank) * mix
        if "laid" in f:  # Walls from the map alone.
            near = a["near"]
            mixed[near] = lay(a["xy"][near], mixed[near], a["index"], a["distance"], f)
        return mixed.astype(z.dtype)
    # Fixed positions from original map. Normal evaluation uses the fitted axis, with the original owner invariant.
    active = (
        (a["distance"] < 4.5)
        & f["active"][a["index"]]
        & ~f["elevated"][a["index"]]
        & np.isfinite(z[a["near"]])
    )
    if not active.any():
        return z
    ix = a["near"][active]
    k = a["index"][active]
    pos = a["xy"][ix]
    straight = f["xy"][k]
    u = straight[:, 1] - straight[:, 0]
    seglength = np.linalg.norm(u, axis=1)
    u /= seglength[:, None]
    off = pos - straight[:, 0]
    s = (off * u).sum(1)
    along = np.clip(s / seglength, 0, 1)
    gap = np.maximum(-s, s - seglength).clip(0.0)
    lateral = off[:, 0] * u[:, 1] - off[:, 1] * u[:, 0]
    side = (lateral >= 0.0).astype(int)
    d = abs(lateral)
    edge = f["width"][k] * 0.5
    z0 = z[ix]
    ground = f["ground"][k, 0, side] * (1 - along) + f["ground"][k, 1, side] * along
    slope = f["slope"][k, side]
    v = ground + slope * (d - edge - 0.07)
    support = f["support"][k, side]
    strength = f["step"][k]
    reach = np.hypot(d, gap)
    end = np.exp(-0.5 * (gap / 0.63) ** 2)
    width = 1.50
    if method == "grades":
        weight = end * ease((width - reach) / 0.70)
    elif method == "contrast":
        weight = end * ease((width - reach) / 0.70) * np.clip(strength / 0.35, 0, 1)
    elif method == "reliable":
        weight = (
            end
            * ease((width - reach) / 0.70)
            * np.clip(strength / 0.35, 0, 1)
            * np.clip(support / 0.60, 0.0, 1.0)
        )
    elif method == "adaptive":
        diff = abs(z0 - v)
        width = np.clip(0.78 + 0.44 * np.sqrt(strength), 0.92, 2.5)
        weight = (
            end
            * ease((width - reach) / (0.65 * width))
            * np.clip(strength / 0.30, 0.0, 1.0)
            * np.clip(support / 0.60, 0.0, 1.0)
        )
        weight *= np.where(diff > np.maximum(strength + 0.5, 1.2), 0.25, 1.0)
    elif method.startswith("same"):
        # Re-create adjacent grade from uncontaminated TIN observations only.
        no = 1.0 - 2 * (lateral < 0.0)
        r = np.c_[u[:, 1], -u[:, 0]]
        base = pos - lateral[:, None] * r
        gap0 = 0.85 if method != "sameNarrow" else 0.55
        sampled = []
        for offset in [gap0, gap0 + 0.45, gap0 + 0.90]:
            p = base + no[:, None] * r * offset
            sampled.append(
                np.median(height(np.stack([p + 0.40 * u, p, p - 0.40 * u])), 0)
            )
        v = sampled[1] + np.clip((sampled[2] - sampled[0]) / 0.9, -0.38, 0.38) * (
            d - gap0 - 0.45
        )
        weight = end * ease((gap0 + 0.6 - reach) / 0.65)
        if method == "sameContrast":
            weight *= np.clip(strength / 0.35, 0.0, 1.0)
    elif method.startswith("edge"):
        # Same-side continuation with the private edit distance separated from evidence extent.
        width = float(method[4:])
        weight = (
            end
            * ease((width - reach) / max(0.12, 0.6 * width))
            * np.clip((strength + 0.035) / 0.3, 0, 1)
            * np.clip(support / 0.5, 0.0, 1.0)
        )
    else:
        raise ValueError(method)
    h = np.where(np.isfinite(v), v, z0)
    z[ix] = z0 + (h - z0) * weight
    if not np.array_equal(np.isfinite(z), np.isfinite(a["height"])):
        raise AssertionError("coverage")
    return z


def certify_wide(a, z, t):
    # Cover the complete footprint, not just raster centers. Changes stop at 19 m.
    d = a["extended"]
    changed = np.isfinite(z) & (z != a["height"])
    if np.any(d[changed] > 19.00001):
        raise ValueError("outside terrace search")
    if not len(t):
        return
    xy = a["xy"][t]
    maxlen = np.linalg.norm(np.roll(xy, 1, 1) - xy, axis=2).max(1)
    if np.any(d[t].min(1) + maxlen + 1.5 > 24.0):
        raise ValueError("uncertified outer triangle or stencil")


def subset(a, z):
    changed = np.isfinite(z) & (z != a["height"])
    if not changed.any():
        return np.empty((0, 3, 3), "d")
    t = a["tri"]
    i = t[changed[t].any(1) & np.isfinite(z)[t].all(1)]
    if "extended" in a:
        certify_wide(a, z, i)
        return np.concatenate([a["xy"][i], z[i, None]], 2)
    # Certify that every changed triangle is wholly inside the measured 8 m mask.
    d = np.full(len(z), np.inf, "f")
    d[a["near"]] = a["distance"]
    if (d[i].max(1) > 6.6).any():
        raise ValueError("moved surface beyond influence")
    xy = a["xy"][i]
    size = np.linalg.norm(np.roll(xy, 1, 1) - xy, axis=2).max(1)
    if (d[i].min(1) + size > 8.0).any():
        raise ValueError("uncertified changed triangle")
    return np.concatenate([xy, z[i, None]], 2)


@functools.lru_cache(1)
def physical_areas():
    from field import ledger

    rows = ledger("walls")
    return (
        rows
        if any(r.get("roles", {}).get("area") == "yes" for r in rows.values())
        else None
    )


def recipe(label):
    m = dict(np.load(home / "model" / (label + ".npz")))
    m["_model"] = label
    if label != "control" and (walls := physical_areas()) is not None:
        # Keep the complete wall model on disk, but withhold broad wall
        # footprints from every side, seam and ground-correction pass.
        from ground_roles import grade_stations

        with np.load(home / "graphs/plan.npz") as plan:
            m["active"] = grade_stations(m, walls, plan)
    if "elevated" not in m:
        m["elevated"] = np.zeros(len(m["active"]), bool)
    return m


# A seam policy rebuilds the narrow collar and constrains both grade breaks inside the prism.
def terrain_mesh(a, f, method, patch=False):
    if "-" in method:
        rule, edit = method.split("-", 1)
    else:
        rule, edit = "grid", method
    z = correct(a, f, edit)
    if rule == "grid":
        return subset(a, z) if patch else worldmesh(a, z)
    from seam import carve

    return carve(a, z, f, rule, patch, edit)
