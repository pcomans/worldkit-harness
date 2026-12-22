"""Host geometry and variant registry. No game data of any kind."""

import hashlib
import os

import numpy as np
import shapely as sh
from field import home, read, save
from solids import extrude
from surface import readz, writez

location = home / "geometry/hosts"


def polygons(g):
    if g.geom_type == "Polygon":
        if not g.is_empty and g.area > 1.0e-7:
            yield g
    elif hasattr(g, "geoms"):
        for x in g.geoms:
            yield from polygons(x)


def assemble(foot, base, slabs):
    pieces = []
    outline = []
    total = 0.0
    for group, z in slabs:
        if z <= base + 0.02:
            raise ValueError(("invalid slab height", z, base))
        for poly in polygons(group):
            outline.append(poly)
            total += poly.area
            pieces.append(extrude(poly, base, z))
    if not pieces or abs(total - foot.area) > 0.0005:
        raise ValueError(("different area", total, foot.area))
    # Use a common precision only for overlay diagnostics. The emitted polygons are
    # unrounded and their summed area must independently match the original footprint.
    u = sh.union_all(outline, grid_size=1.0e-8)
    if abs(u.area - total) > 0.0005:
        raise ValueError(("overlapping surfaces", total, u.area))
    if sh.symmetric_difference(u, foot, grid_size=1.0e-8).area > 0.001:
        raise ValueError(("footprint changed", foot.bounds))
    return np.concatenate(pieces)


def variant(label):
    p = home / "model" / (label + ".json")
    if not p.is_file():
        return None
    return read(p).get("hostVariant")


def register(tag, reference, changes, settings, stats):
    location.mkdir(exist_ok=True)
    file = location / (tag + ".zst")
    meta = location / (tag + ".json")
    if meta.exists() or file.exists():
        raise FileExistsError(file)
    # Zero split roofs is a valid outcome on flat or unbuilt test areas.
    # Persist that decision and an empty mesh so a missing file still fails.
    mesh = np.concatenate(list(changes.values())) if changes else np.empty((0, 3, 3))
    if not np.isfinite(mesh).all():
        raise ValueError("nonfinite host")
    writez(file, mesh=mesh)
    info = {
        "key": tag,
        "reference": reference,
        "changes": {k: len(x) for k, x in changes.items()},
        "options": settings,
        "stats": stats,
        "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
    }
    save(meta, info)
    return tag


def attach(parent, tag, key):
    # Explicitly create a counterfactual. Same wall and survey TIN, different supporting building volumes.
    if not (location / (key + ".json")).is_file():
        raise FileNotFoundError(key)
    record = read(home / "model" / (parent + ".json"))
    record.update(hostVariant=key, name=tag, wallParent=parent)
    for d in ("geometry", "model", "geometry/supports"):
        src = home / d / (parent + ".npz")
        if not src.is_file() and d.endswith("supports") and "supports" not in record:
            continue
        os.link(src, home / d / (tag + ".npz"))
    save(home / "model" / (tag + ".json"), record)


def load(key):
    info = read(location / (key + ".json"))
    path = location / (key + ".zst")
    if hashlib.sha256(path.read_bytes()).hexdigest() != info["sha256"]:
        raise ValueError("host hash drift")
    m = readz(path)["mesh"]
    offset = 0
    rows = {}
    for name, n in info["changes"].items():
        rows[name] = m[offset : offset + n]
        offset += n
    if offset != len(m):
        raise ValueError("host count drift")
    return rows


def replace(pieces, meta, key):
    updates = load(key)
    parts = list(pieces)
    for j, r in enumerate(meta):
        k = r["key"]
        if k not in updates:
            continue
        if r["kind"] != "building":
            raise ValueError("only mapped buildings")
        tri = updates.pop(k)
        if abs(tri[:, :, 2].min() - parts[j][:, :, 2].min()) > 1.0e-5:
            raise ValueError("base moved")
        parts[j] = tri
    if updates:
        raise ValueError(("unmatched buildings", len(updates)))
    return parts
