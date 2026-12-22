"""Shared mesh definitions for the scene writer and independent measurement."""

import numpy as np
from context_scene import folder as objects
from field import home, order, read
from solids import box
from surface import readz


def block_ids(p, lo, hi):
    # Select all triangles touching a block. Never remove features because they overlap a new wall.
    a = p[:, :, :2]
    return ((a.min(1) <= hi) & (a.max(1) >= lo)).all(1)


def flat_caps(tri, base=None, thick=None):
    a = tri[:, 1, :2] - tri[:, 0, :2]
    b = tri[:, 2, :2] - tri[:, 0, :2]
    sel = (a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) > 1.0e-11
    t = tri[sel]
    return np.concatenate(
        [
            t,
            (np.full(t.shape[:2], base) if base is not None else t[:, :, 2] - thick)[
                :, :, None
            ],
        ],
        2,
    )


def wall_caps(q, top, bottom):
    # Same actual cap triangulation used by the world writer.
    t = box(q, top, bottom)
    a = t[:, 2:4].reshape(-1, 3, 3)
    b = t[:, :2][:, :, [0, 2, 1], :].reshape(-1, 3, 3)
    if not np.array_equal(a[:, :, :2], b[:, :, :2]):
        raise ValueError("cap XY mismatch")
    return np.concatenate([a, b[:, :, 2:3]], axis=2)


def fetch_walls(label):
    src = np.load(home / "geometry" / (label + ".npz"))
    return dict(src)


def fixed_runs(label):
    m = fetch_walls(label)
    if m["active"].all():
        return m
    # An early raw cohort ablation leaves the untouched class control in place elsewhere.
    changed = np.unique(m["way"][m["active"]])
    assert set(changed).isdisjoint(set(m["way"][~m["active"]]))
    a = fetch_walls("control")
    keep = ~np.isin(a["way"], changed)
    return {k: np.concatenate([m[k][m["active"]], a[k][keep]]) for k in a}


def bbox(t):
    a = t.reshape(len(t), -1, 2)
    return a.min(1), a.max(1)


def coverage():
    # Include mapped deck width in the catchment beyond its line.
    d = read(objects / "index.json")["items"]
    return {
        tile: {k for k, v in d.items() if any(i in hits for key, kind, hits in v)}
        for i, tile in enumerate(order)
    }


def source_scene(force=False, variant=None):
    context = []
    meta = []
    absent = []
    part = []
    for t in order:
        fp = objects / (t + ".json")
        if not fp.exists():
            absent.append(t)
            continue
        raw = readz(objects / (t + ".zst"))["tri"]
        start = 0
        for r in read(fp):
            n = r["n"]
            mesh = raw[start : start + n]
            start += n
            if not n:
                continue
            roof = (
                flat_caps(mesh, thick=0.4)
                if r["kind"] == "deck"
                else flat_caps(mesh, base=mesh[:, :, 2].min())
            )
            if not len(roof):
                raise ValueError(("no roof", t, r))
            context.append(roof)
            meta.append(r)
            part.append(mesh)
        assert start == len(raw)
    if force and absent:
        raise ValueError("missing regions " + str(absent))
    if variant is not None:
        from hostmesh import replace

        part = replace(part, meta, variant)
        context = [
            flat_caps(t, thick=0.4)
            if r["kind"] == "deck"
            else flat_caps(t, base=t[:, :, 2].min())
            for t, r in zip(part, meta)
        ]
    return (np.concatenate(context) if context else np.empty((0, 3, 4))), part, meta


def scene_for(m, lo, hi):
    mn, mx = bbox(m["plan"])
    idx = ((mn <= hi) & (mx >= lo)).all(1)
    return wall_caps(m["plan"][idx], m["top"][idx], m["bottom"][idx])


def local_context(area, lo, hi):
    return area[block_ids(area, lo, hi)]


def supports_for(label):
    path = home / "geometry/supports" / (label + ".npz")
    meta = home / "model" / (label + ".json")
    if not path.exists():
        if meta.exists() and "supports" in read(meta):
            raise FileNotFoundError(path)
        return None
    data = dict(np.load(path))
    manifest = read(meta)["supports"]
    if len(data["plan"]) != manifest["count"]:
        raise ValueError(("support mismatch", label))
    return data


def combined(label):
    m = fixed_runs(label)
    extra = supports_for(label)
    n = len(m["way"])
    if extra is not None:
        for k in m:
            m[k] = np.concatenate([m[k], extra[k]])
    m["shelf"] = np.arange(len(m["way"])) >= n
    return m
