"""Prepare the connected-wall observations from an existing, surveyed WorldKit place.

Use only the map, raster, EPT first returns and ground classifications.
No repair list, inferred flag, emitted mesh or reference is a survey input.
"""

import argparse
import hashlib
import io
import itertools
import json
import os
import re
import subprocess as sp
import sys
import time
import xml.etree.ElementTree as et
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import laspy
import numpy as np
import shapely as sh
import tifffile
from scipy.ndimage import distance_transform_edt, map_coordinates

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fit.ownership import covering_cells


def read(path):
    return json.loads(path.read_text())


def write(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    with path.open("x") as f:
        json.dump(data, f, indent=1, allow_nan=False)
        f.write("\n")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def check_datum(sources):
    d = sources["point_cloud"]["datum"]
    if (
        not d["horizontal"]
        or not d["vertical"]
        or d["vertical"] != sources["terrain"]["vertical_datum"]
    ):
        raise ValueError("Point and terrain vertical datum must match")


def node_size(row):
    size = row.get("bytes")
    if type(size) is not int or size <= 0:
        raise ValueError(f"Invalid byte count for survey node {row['key']}")
    return size


def verify_manifest(meta, record):
    nodes = meta["nodes"]
    keys = [row["key"] for row in nodes]
    if (
        not keys
        or len(set(keys)) != len(keys)
        or not all(re.fullmatch(r"[0-9]+(?:-[0-9]+){3}", k) for k in keys)
    ):
        raise ValueError("Invalid EPT keys")
    if (
        meta["ept_url"] != record["ept_url"]
        or len(keys) != record["nodes"]
        or sum(row["points"] for row in nodes) != record["points"]
        or sum(node_size(row) for row in nodes) != record.get("bytes")
        or type(record["bytes"]) is not int
    ):
        raise ValueError("Unexpected survey manifest count or source")
    expected = record.get("nodes_sha256")
    if expected is not None:
        if expected != hashlib.sha256("\n".join(keys).encode()).hexdigest():
            raise ValueError("Unexpected survey node keys or order")
    elif not record.get("manifest_sha256"):
        raise ValueError("Missing node keys or manifest digest")


def verified_node(file, row):
    raw = file.read_bytes()
    if len(raw) != row.get("bytes"):
        raise ValueError(f"Incorrect survey file size {file}")
    for key in ("md5", "etag"):
        checksum = row.get(key)
        if checksum is None or (
            key == "etag" and not re.fullmatch(r"[0-9a-f]{32}", checksum)
        ):
            continue
        if hashlib.md5(raw, usedforsecurity=False).hexdigest() != checksum:
            raise ValueError(f"Incorrect survey checksum {file}")
    sha = hashlib.sha256(raw).hexdigest()
    if row.get("sha256", sha) != sha:
        raise ValueError(f"Changed survey bytes {file}")
    return sha, raw


def node_hash(file, row):
    return verified_node(file, row)[0]


def read_node(file, row):
    # A fetch can replace the path. Decode exactly the bytes in the ledger.
    digest, raw = verified_node(file, row)
    with laspy.open(io.BytesIO(raw), laz_backend=laspy.LazBackend.Lazrs) as fd:
        return digest, fd.read()


def source_info(action, path):
    return json.loads(
        sp.check_output(["node", Path(__file__).with_name("source.mjs"), action, path])
    )


# The fit meshes the ground in squares of this side (fit/blocks.py). A wall
# shapes the ground this far from it (fit/reach.py), and where two survey cells
# meet that ground is blended this far past their side (fit/surface.py).
SQUARE_M, REACH_M, BLEND_M = 200, 22, 15


def centers(lines):
    """The fixed cells of the plan, 1,200 m a side, that the ground the traces
    shape reads: which they are does not depend on what walls are elsewhere."""
    west, south, east, north = np.floor(
        (np.array(lines.bounds) + np.array([-1, -1, 1, 1]) * (REACH_M + BLEND_M)) / 1200
    ).astype(int)
    for i in range(west, east + 1):
        for j in range(south, north + 1):
            c = np.array([i, j]) * 1200 + 600
            if sh.dwithin(lines, sh.box(*(c - 600), *(c + 600)), REACH_M + BLEND_M):
                yield f"{i}_{j}", c


def automatic_groups(inventory):
    """Every structure reads the same fixed cells, so one group holds them all."""
    return {"c": sorted({r["owner"] for r in inventory.values() if r["owner"] != "adjacent"})}


def plan_grid(inventory, groups, *, building=False):
    """Give each connected structure one group of observation cells."""
    tiles = {}
    used = set()
    allocated = set()
    for group, areas in groups.items():
        if (
            not re.fullmatch("[a-zA-Z][a-zA-Z0-9-]*", group)
            or not isinstance(areas, list)
            or not areas
            or used.intersection(areas)
            or len(areas) != len(set(areas))
        ):
            raise ValueError(f"Empty or repeated areas in {group}")
        used.update(areas)
        names = {r["network"] for r in inventory.values() if r["owner"] in areas}
        if not names or allocated.intersection(names):
            raise ValueError(f"Missing or divided connected structure in {group}")
        allocated.update(names)
        a = sh.union_all(
            [
                sh.LineString(r["line"])
                for r in inventory.values()
                if r["network"] in names
            ]
        )
        for suffix, c in centers(a):
            key = group + suffix
            if key in tiles:
                raise ValueError("Duplicate tile " + key)
            tiles[key] = c.tolist()
    if allocated != {r["network"] for r in inventory.values()}:
        raise ValueError("Some mapped walls do not belong to the supplied groups")
    a = sh.union_all(
        [sh.box(*(np.array(c) - 600), *(np.array(c) + 600)) for c in tiles.values()]
    )
    if abs(a.area - 1440000 * len(tiles)) >= 0.01:
        raise ValueError(
            "Survey cells overlap. Combine adjoining areas into one group."
        )
    if not building and len(tiles) < 2:
        raise ValueError("The connected study needs at least two observation cells")
    return tiles


def components(items, tol):
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import connected_components

    keys = sorted(items)
    points = [np.asarray(items[k][0], float) for k in keys]

    def grade(t):
        return tuple(
            t.get(k, default)
            for k, default in [
                ("layer", "0"),
                ("level", "0"),
                ("bridge", "no"),
                ("tunnel", "no"),
            ]
        )

    grades = [grade(items[k][1]) for k in keys]
    lines = [sh.LineString(p) for p in points]
    tree = sh.STRtree(lines)
    links = set()
    seen = {}
    for i, k in enumerate(keys):
        for ref in items[k][2]:
            tag = (ref, grades[i])
            if tag in seen:
                links.add((seen[tag], i))
            else:
                seen[tag] = i
    ends = np.array([a[[0, -1]] for a in points]).reshape(-1, 2)
    q = sh.points(ends)
    hit = tree.query(q, predicate="dwithin", distance=tol)
    for h, j in hit.T:
        i = h // 2
        if (
            i == j
            or grades[i] != grades[j]
            or np.array_equal(points[i][0], points[i][-1])
        ):
            continue
        a = points[i]
        b = points[j]
        point = ends[h]
        dist = q[h].distance(lines[j])
        if dist > 1e-8:
            u = point - a[1 if h % 2 == 0 else -2]
            u = u / max(1.0e-8, np.linalg.norm(u))
            dp = np.diff(b, axis=0)
            lens = np.linalg.norm(dp, axis=1)
            ix = min(
                int(np.searchsorted(np.cumsum(lens), lines[j].project(q[h]))),
                len(lens) - 1,
            )
            v = dp[ix] / max(1.0e-8, lens[ix])
            if abs(u @ v) > 0.94:
                # Only join parallel near-misses along the wall, never sideways.
                e = min([0, -1], key=lambda z: np.linalg.norm(b[z] - point))
                diff = b[e] - point
                gap = np.linalg.norm(diff)
                if (
                    gap > tol + 1e-8
                    or abs(u @ diff) < gap * 0.80
                    or abs(v @ diff) < gap * 0.80
                    or (u @ v) * (1 if e == 0 else -1) < 0.94
                ):
                    continue
        links.add((i, j))
    if links:
        aa, bb = zip(*links)
        _, labels = connected_components(
            csr_matrix((np.ones(len(aa)), (aa, bb)), shape=(len(keys), len(keys))),
            directed=False,
        )
    else:
        labels = np.arange(len(keys))
    groups = defaultdict(list)
    for label, k in zip(labels, keys):
        groups[label].append(k)
    return {k: groups[label] for label, k in zip(labels, keys)}


def raw(file, origin, scale, surface_ways):
    d = et.fromstring(sp.check_output(["osmium", "cat", str(file), "-f", "osm"]))
    pts = {
        r.get("id"): (np.array([float(r.get("lon")), float(r.get("lat"))]) - origin)
        * scale
        for r in d.iter("node")
    }
    ways = {}
    for w in d.iter("way"):
        tags = {k.get("k"): k.get("v") for k in w.iter("tag")}
        key = "w" + w.get("id")
        if key not in surface_ways:
            continue
        refs = [n.get("ref") for n in w.iter("nd")]
        p = np.array([pts[k] for k in refs])
        if len(p) < 2 or not (np.linalg.norm(np.diff(p, axis=0), axis=1) > 0).all():
            raise ValueError(key)
        ways[key] = (p, tags, refs)
    if set(ways) != surface_ways:
        raise ValueError(f"Missing surface walls: {sorted(surface_ways - ways.keys())}")
    return ways


def squares(line):
    """The squares whose ground a wall shapes."""
    low = np.floor((np.array(line.bounds[:2]) - REACH_M) / SQUARE_M).astype(int)
    high = np.floor((np.array(line.bounds[2:]) + REACH_M) / SQUARE_M).astype(int)
    for x in range(low[0], high[0] + 1):
        for y in range(low[1], high[1] + 1):
            square = sh.box(x * SQUARE_M, y * SQUARE_M, (x + 1) * SQUARE_M, (y + 1) * SQUARE_M)
            if sh.dwithin(line, square, REACH_M):
                yield x, y


def held_walls(lines, groups, selected, cells):
    """Of the walls a place fits, those a block does: each that reaches the
    cells the block holds, with all it is joined to, all that shape a square of
    ground it does, and theirs. A square's points are meshed at once, and heights
    are carried through ground that meets, so with fewer a wall's ground would
    come out differently from the whole place's."""
    held = sh.union_all([sh.box(*cell) for cell in cells])
    shaped = {k: list(squares(lines[k])) for k in selected}
    sharing = {}
    for k, own in shaped.items():
        for square in own:
            sharing.setdefault(square, []).append(k)
    todo = [k for k in selected if lines[k].intersects(held)]
    found = set()
    while todo:
        k = todo.pop()
        if k not in found:
            found.add(k)
            todo += groups[k]
            for square in shaped[k]:
                todo += sharing[square]
    return found


def relate(items, polys):
    gg = [sh.Polygon(g[0], g[1:]) for k, parts in polys for g in parts]
    kk = [k for k, parts in polys for g in parts]
    for i, g in enumerate(gg):
        if not g.is_valid:
            gg[i] = sh.make_valid(g)
    tree = sh.STRtree(gg)
    for row in items.values():
        l = sh.LineString(row["line"])
        ix = tree.query(l, predicate="dwithin", distance=2.0)
        if not len(ix):
            row.update(buildings=[], overlap=0.0, inset=0.0, edge=0.0)
            continue
        g = sh.union_all([gg[i] for i in ix])
        row.update(
            buildings=[kk[i] for i in ix],
            overlap=l.intersection(g).length / l.length,
            inset=l.intersection(g.buffer(-0.5)).length / l.length,
            edge=l.intersection(g.buffer(0.5)).length / l.length,
        )


def census(source, zones, data, cells=None):
    lines = {k: sh.LineString(r[0]) for k, r in source.items()}
    groups = components(source, 0.25)
    inside = {
        k: z
        for k, l in lines.items()
        for z, g in zones.items()
        if l.intersection(g).length > 1.0e-4
    }
    selected = {k for key in inside for k in groups[key]}
    if cells is not None:
        selected = held_walls(lines, groups, selected, cells)
    print(
        "raw wall ways",
        len(lines),
        "positive-length intersections",
        len(inside),
        "including connected",
        len(selected),
        "buildings",
        len(data["buildings"]),
    )
    rows = {
        k: {
            "key": k,
            "kind": r[1]["barrier"],
            "tags": r[1],
            "refs": r[2],
            "line": r[0].tolist(),
            "length": lines[k].length,
            "network": groups[k][0],
            "owner": inside.get(k, "adjacent"),
            "members": groups[k],
            "closed": lines[k].is_closed,
            "simple": lines[k].is_simple,
        }
        for k, r in source.items()
        if k in selected
    }
    relate(rows, data["buildings"])
    return rows


def wall_roles(tags):
    """Keep explicit physical roles and attachment hints on a mapped barrier.

    One line can retain a bank and supply seating at the same time.
    Neither the nearby building nor a feature name defines its job.
    """
    fields = (
        "wall",
        "amenity",
        "leisure",
        "industrial",
        "landuse",
        "material",
        "layer",
        "level",
        "min_height",
        "width",
        "bridge",
        "tunnel",
        "man_made",
        "covered",
        "access",
        "embankment",
        "historic",
        "fence_type",
        "area",
        "backrest",
    )
    return {k: tags[k] for k in fields if k in tags}


def wall_heights(inventory, parsed):
    """OSM height describes a dimension. Never treat it as elevation."""
    tags = {
        k: r["tags"]["height"] for k, r in inventory.items() if "height" in r["tags"]
    }
    # The map's heights are by way. A run cut from one (surveyed_runs) names it.
    tops, starts = parsed["height"], parsed["min_height"]
    ways = {k: inventory[k].get("source", k) for k in tags}
    measured = {k: tops[way] for k, way in ways.items() if way in tops}
    for k in measured:
        if "min_height" not in inventory[k]["tags"]:
            continue
        start = starts.get(ways[k])
        if start is None or start >= measured[k]:
            raise ValueError(f"{k}: inconsistent or unparseable min_height and height")
        measured[k] -= start
    for key in sorted(tags.keys() - measured.keys()):
        print("Unparsed wall height", key, repr(tags[key]), flush=True)
    return measured


def survey_coverage(boxes, origin, scale):
    """Only the observed interior of each export can support a wall."""
    regions = []
    for box in boxes:
        bounds = (np.reshape(box, (2, 2)) - origin) * scale
        if not np.isfinite(bounds).all() or np.any(bounds[1] - bounds[0] <= 44):
            raise ValueError(f"Terrain bounds cannot support the 22 m margin: {box}")
        regions.append(sh.box(*(bounds[0] + 22), *(bounds[1] - 22)))
    return sh.union_all(regions)


def surveyed_runs(inventory, coverage, zones, ctx):
    """Split at survey gaps before constructing the station graph.

    A source way can visit multiple surveys. Only an original map vertex
    can carry a shared node ID across the cut. Recompute the components so
    two banks never share a fit through an unobserved continuation.
    """
    runs = {}
    sources = {}
    for key, row in inventory.items():
        line = sh.LineString(row["line"])
        if coverage.covers(line):
            runs[key] = (np.asarray(row["line"]), row["tags"], row["refs"])
            continue
        cropped = line.intersection(coverage)
        if any(
            abs(line.intersection(zone).length - cropped.intersection(zone).length)
            > 1.0e-3
            for zone in zones.values()
        ):
            raise ValueError(("lost coverage", key))
        if row["tags"].get("area") == "yes":
            raise ValueError(f"{key}: survey boundary cuts a solid footprint")
        parts = [
            g for g in sh.get_parts(cropped) if g.geom_type == "LineString" and g.length
        ]
        if not parts or any(g.length < 0.1 for g in parts):
            raise ValueError(f"{key}: no usable survey run or run shorter than 0.1 m")
        refs = dict(zip(line.coords, row["refs"], strict=True))
        for i, part in enumerate(parts):
            name = key if not i else f"{key}.{i}"
            nodes = [refs.get(p, f"{name}:{j}") for j, p in enumerate(part.coords)]
            runs[name] = (np.asarray(part.coords), row["tags"], nodes)
            sources[name] = key
        print(
            "trimmed distant continuation", key, "runs", len(parts),
            "remaining", round(cropped.length, 2),
        )
    if not sources:
        return inventory
    rows = census(runs, zones, ctx)
    for name, row in rows.items():
        key = sources.get(name, name)
        row["source"] = key
        row["sourceNetwork"] = inventory[key]["network"]
    return rows


def share_map(here, ctx, inventory, boxes, zones, origin, scale, groups, development):
    whole = here / "whole"
    dst = whole / "graphs/context.json"
    coverage = survey_coverage(boxes, origin, scale)
    inventory = surveyed_runs(inventory, coverage, zones, ctx)

    building = development is None
    if building:
        groups = automatic_groups(inventory)
    tiles = plan_grid(inventory, groups, building=building)
    if not building and not 0 < development < len(tiles):
        raise ValueError("Need development and reserved shards")
    dev = set(list(tiles)[:development])
    print("tiles", tiles)
    tiles0 = list(tiles)
    write(here / "scale.json", scale.tolist())
    (here / "order").write_text(" ".join(tiles) + "\n")
    cells = [sh.box(*(np.array(c) - 600), *(np.array(c) + 600)) for c in tiles.values()]
    assert abs(sh.union_all(cells).area - 1440000 * len(cells)) < 0.01
    src = list(inventory.items())
    dimensions = wall_heights(inventory, read(here / "field/heights.json"))
    w = {}
    net = {}
    for k, v in src:
        g = sh.LineString(v["line"])
        midpoint = g.interpolate(0.5, normalized=True)
        region = covering_cells(list(tiles.values()), np.array(midpoint.coords))[0]
        hits = [t for t, cell in zip(tiles, cells) if cell.intersects(g)]
        if g.difference(sh.union_all(cells)).length > 1.0e-4:
            raise ValueError(("uncovered", k))
        # The transfer uses all observations. The development/reserved labels identify data shards only.
        w[k] = {
            "key": k,
            "kind": v["kind"],
            **({"height_m": dimensions[k]} if k in dimensions else {}),
            "roles": wall_roles(v["tags"]),
            "network": v["network"],
            **{field: v[field] for field in ("source", "sourceNetwork") if field in v},
            "region": tiles0[region],
            "line": v["line"],
            "length": g.length,
            "closed": g.is_closed,
            "simple": g.is_simple,
            "seen": False,
            "footprint": hits,
            "split": None,
        }
    for k, v in src:
        if v["network"] != k:
            continue
        m = v["members"]
        occupied = sorted({t for j in m for t in w[j]["footprint"]})
        split = (
            {"build"}
            if building
            else {"train" if t in dev else "test" for t in occupied}
        )
        for j in m:
            w[j]["split"] = next(iter(split)) if len(split) == 1 else "border"
        net[k] = {
            "key": k,
            "keys": m,
            "length": sum(w[j]["length"] for j in m),
            "region": w[k]["region"],
            "regions": occupied,
            "seen": False,
            "split": next(iter(split)) if len(split) == 1 else "border",
        }
    assert len(w) == sum(len(e["keys"]) for e in net.values())
    write(whole / "ledger/walls.json", w)
    write(whole / "ledger/networks.json", net)
    write(whole / "ledger/tilexy.json", tiles)
    write(
        whole / "ledger/regions.json",
        {
            t: {"structures": sum(t in v["regions"] for v in net.values())}
            for t in tiles
        },
    )
    # Geometric context has no reference elevations. Explicit map dimensions
    # are carried separately with the wall ledger.
    ctx["buildings"] = [
        r
        for r in ctx["buildings"]
        if any(sh.Polygon(g[0], g[1:]).intersects(sh.union_all(cells)) for g in r[1])
    ]
    for typ in ["buildings", "piers"]:
        for row in ctx[typ]:
            for g in row[1]:
                p = sh.Polygon(g[0], g[1:])
                if not p.is_valid or p.area <= 0:
                    raise ValueError((typ, row[0], sh.is_valid_reason(p)))
    # Keep deck context within the survey rather than sampling the far end of a multi-kilometre span outside the data.
    roads = []
    for k, p, kind, wide, raised, below, layer in ctx["ways"]:
        if raised and not below:
            lines = sh.get_parts(sh.LineString(p).intersection(coverage))
            for j, bg in enumerate(lines):
                if bg.length > 0.02:
                    roads.append(
                        [
                            k if len(lines) == 1 else k + "_" + str(j),
                            [list(q) for q in bg.coords],
                            kind,
                            wide,
                            raised,
                            below,
                            layer,
                        ]
                    )
        else:
            roads.append([k, p, kind, wide, raised, below, layer])
    ctx["ways"] = roads
    write(dst, ctx)
    for t, c in tiles.items():
        c = np.array(c)

        def local(p, c=c):
            return (np.array(p) - c).tolist()

        box = sh.box(*(c - 780), *(c + 780))
        feats = []
        for typ in ["buildings", "piers"]:
            for k, polys, *_ in ctx[typ]:
                for f in polys:
                    if sh.Polygon(f[0], f[1:]).intersects(box):
                        feats.append(
                            [
                                {"building": "yes"}
                                if typ == "buildings"
                                else {"man_made": "pier"},
                                local(f[0]),
                                k,
                                [local(a) for a in f[1:]],
                            ]
                        )
        spans = [
            [k, local(p), a]
            for k, p, typ, a, deck, under, _ in roads
            if deck and not under and sh.LineString(p).intersects(box)
        ]
        write(here / t / "r6/features.json", {"ways": feats})
        write(here / t / "r6/spans.json", spans)
        print(
            t,
            "features",
            len(feats),
            "spans",
            len(spans),
            "barrier ways",
            sum(v["region"] == t for v in w.values()),
        )
    print("totals", len(w), len(net), sum(r["length"] for r in w.values()))
    return groups


def read_grid(path, info):
    grid = tifffile.imread(path, out="memmap")
    if grid.shape != (info["height"], info["width"]):
        raise ValueError(f"Unexpected raster shape {path}")
    return grid, info


def dem(here, rasters, origin, scale):
    tiles = read(here / "whole/ledger/tilexy.json")
    grids = [read_grid(path, info) for path, info in rasters]
    ex, ny = scale * 0.000004491576420597607
    w, h = round(1398 / ex), round(1398 / ny)
    table = {}
    for t, (x, y) in tiles.items():
        d = np.full((h, w), -9999.0, "f")
        for grid, info in grids:
            dx, dy, left, top, nodata = (
                info[k] for k in ("dx", "dy", "left", "top", "noData")
            )
            a = (
                origin[0] + (x + (np.arange(w) + 0.5 - w / 2) * ex) / scale[0] - left
            ) / dx - 0.5
            b = (
                top - origin[1] - (y - (np.arange(h) + 0.5 - h / 2) * ny) / scale[1]
            ) / dy - 0.5
            if (
                a[-1] < 0
                or a[0] >= grid.shape[1] - 1
                or b[-1] < 0
                or b[0] >= grid.shape[0] - 1
            ):
                continue
            for i in range(0, h, 220):
                Y, X = np.meshgrid(b[i : i + 220], a, indexing="ij")
                U, V = X.astype(int), Y.astype(int)
                ok = (
                    (X >= 0)
                    & (Y >= 0)
                    & (X < grid.shape[1] - 1)
                    & (Y < grid.shape[0] - 1)
                )
                xx = U.clip(0, grid.shape[1] - 2)
                yy = V.clip(0, grid.shape[0] - 2)
                for u, v in [(0, 0), (0, 1), (1, 0), (1, 1)]:
                    q = grid[yy + v, xx + u]
                    ok &= np.isfinite(q)
                    if nodata is not None:
                        ok &= q != nodata
                z = map_coordinates(
                    grid, [Y, X], order=1, mode="constant", cval=-9999.0
                )
                patch = d[i : i + len(Y)]
                if np.any(ok & (patch != -9999.0)):
                    raise ValueError(f"Overlapping terrain samples in {t}")
                patch[ok] = z[ok] - 30.0
        if not (d != -9999.0).any():
            raise ValueError(f"No terrain samples for wall survey cell {t}")
        dest = here / t / "place/terrain.tif"
        dest.parent.mkdir(parents=True, exist_ok=True)
        tifffile.imwrite(dest, d)
        table[t] = {
            "valid": int((d != -9999.0).sum()),
            "total": int(d.size),
            "minimum": float(d[d != -9999.0].min()),
            "maximum": float(d[d != -9999.0].max()),
        }
        print(t, "valid terrain", round(table[t]["valid"] / d.size * 100, 2))
    write(here / "field/dem.json", table)


def stamp(*a):
    print(time.strftime("%T"), *a, flush=True)


def support(c, lines):
    mask = np.zeros((1500, 1500), bool)
    for v in lines:
        p = np.asarray(v) - c + 750
        if (p.min(0) > 1515).any() or (p.max(0) < -15).any():
            continue
        x = np.vstack(
            [
                np.linspace(a, b, 2 + int(np.linalg.norm(b - a) * 2))
                for a, b in itertools.pairwise(p)
            ]
        )
        x = np.floor(x[((x >= -12) & (x < 1512)).all(axis=1)]).astype(int).clip(0, 1499)
        mask[x[:, 1], x[:, 0]] = True
    if not mask.any():
        raise ValueError(("no wall corridor", c))
    return distance_transform_edt(~mask) <= 10


def order_first_hits(pts, *, missing=0):
    """Keep the pulse multiplicity aligned with each classified first hit."""
    if (
        pts.ndim != 2
        or pts.shape[1] != 5
        or pts.dtype.kind not in "iu"
        or not ((pts[:, 4] >= 0) & (pts[:, 4] <= 15)).all()
        or (pts[:, 4] == 0).sum() != missing
    ):
        raise ValueError("Missing or invalid pulse multiplicity in first returns")
    key = (pts[:, 1] // 1000 + 75) * 150 + pts[:, 0] // 1000 + 75
    idx = np.r_[0, np.cumsum(np.bincount(key, minlength=22500))]
    assert idx.shape == (22501,) and idx[-1] == len(pts)
    order = np.argsort(key, kind="stable")
    return {
        "points": pts[order, :4],
        "pulseCount": pts[order, 4].astype("u1"),
        "index": idx,
    }


def first_returns(row):
    """One survey file's first returns, by the cells that observe them.

    Runs in a worker process. Each cell gets its lowest and highest return
    in each square metre that has one, and its corridor points.
    """
    frame = survey_frame
    key = row["key"]
    d, i, j, _h = map(int, key.split("-"))
    a, b = frame["corner"]
    res = frame["span"] / 2**d
    (mx, my), limit = frame["middle"], frame["limit"]
    tile = np.flatnonzero(
        (a + i * res < mx + limit)
        & (a + (i + 1) * res > mx - limit)
        & (b + j * res < my + limit)
        & (b + (j + 1) * res > my - limit)
    )
    if not len(tile):
        return None
    sha, data = read_node(frame["folder"] / "ept-data" / (key + ".laz"), row)
    if len(data) != row["points"]:
        raise ValueError(("changed point count", key))
    out = {"sha256": sha, "raw": len(data), "projected": 0, "cells": []}
    cls = np.asarray(data.classification)
    mask = (data.return_number == 1) & (data.withheld == 0) & (cls != 7) & (cls != 18)
    (x0, y0), (nx, ny), step, grid = (frame[k] for k in ("lo", "size", "step", "grid"))
    u = (np.asarray(data.x) - x0) / step
    v = (np.asarray(data.y) - y0) / step
    mask &= (u > 0) & (v > 0) & (u < nx) & (v < ny)
    if not mask.any():
        return out
    m = np.flatnonzero(mask)
    out["projected"] = len(m)
    pts = np.array(
        [map_coordinates(g, [v[m], u[m]], order=1) for g in grid.transpose(2, 0, 1)]
    ).T
    z = np.rint((np.asarray(data.z)[m] - 30.0) * 100).astype("i")
    flags = np.where(cls[m] == 2, 1, -1)
    multiplicity = np.asarray(data.number_of_returns)[m]
    for k in tile:
        label = list(frame["centers"])[k]
        p = np.rint((pts - frame["centers"][label]) * 100).astype("i")
        ids = np.flatnonzero(((p >= -75000) & (p < 75000)).all(1))
        if not len(ids):
            continue
        x, y = (p[ids] // 100 + 750).T
        squares, own = np.unique(y * 1500 + x, return_inverse=True)
        high = np.full(len(squares), -1000000, "i")
        low = -high
        np.maximum.at(high, own, z[ids])
        np.minimum.at(low, own, z[ids])
        sel = ids[frame["keep"][label][y, x]]
        rows = np.column_stack([p[sel], z[sel], flags[sel], multiplicity[sel]])
        out["cells"].append((label, squares, high, low, len(ids), rows.astype("i")))
    return out


def set_frame(frame):
    global survey_frame
    survey_frame = frame


def cloud(here, folder, sources, scale, origin):
    whole = here / "whole"
    meta = read(folder / "nodes.json")
    verify_manifest(meta, sources["point_cloud"])
    hashes = {}
    ept = read(folder / "ept.json")
    nodes = meta["nodes"]
    warped = read(here / "field/transform.json")
    nx, ny = warped["sz"]
    grid = np.array(warped["pts"])
    assert grid.shape == (ny + 1, nx + 1, 2) and warped["dev"] < 0.005
    a, b, _, end = ept["bounds"][:4]
    centers = read(whole / "ledger/tilexy.json")
    ways = read(whole / "ledger/walls.json")
    lines = [w["line"] for w in ways.values()]
    keep = {k: support(np.asarray(c), lines) for k, c in centers.items()}
    top = {k: np.full((1500, 1500), -1000000, "i") for k in centers}
    bottom = {k: -t for k, t in top.items()}
    batches = {k: [] for k in centers}
    unknown_counts = {k: {} for k in centers}
    chosen = {k: np.zeros(3, dtype="i8") for k in centers}
    lon, lat = (np.array(list(centers.values())) / scale + origin).T
    mx, my = (
        6378137 * np.radians(lon),
        6378137 * np.log(np.tan(np.radians(90 + lat) / 2)),
    )
    # Include a collar around the 1,500 m observation square in Web Mercator.
    if (abs(lat) >= 85).any():
        raise ValueError("Outside the supported EPT projection")
    limit = np.maximum(1000, 761 / np.cos(np.radians(np.abs(lat) + 0.05)))
    set_up = {
        "folder": folder,
        "corner": (a, b),
        "span": end - a,
        "middle": (mx, my),
        "limit": limit,
        "lo": warped["lo"],
        "size": (nx, ny),
        "step": warped["step"],
        "grid": grid,
        "centers": centers,
        "keep": keep,
    }
    count = total = projected = 0
    workers = int(os.environ["WK_BUILD_WORKERS"])
    stamp("reading", len(nodes), "survey nodes for", len(centers), "cells in", workers, "processes")
    # (Not a multiprocessing.Pool: that waits for ever for a worker that was killed.)
    with ProcessPoolExecutor(workers, initializer=set_frame, initargs=(set_up,)) as pool:
        # In the manifest's order, so the points do not depend on the workers.
        for num, (r, found) in enumerate(
            zip(nodes, pool.map(first_returns, nodes, chunksize=8), strict=True)
        ):
            if found is None:
                continue
            key = r["key"]
            hashes[key] = found["sha256"]
            count += 1
            total += found["raw"]
            projected += found["projected"]
            if count % 500 == 0:
                stamp(
                    count, "tiles", total, "raw", projected, "first", num, "of", len(nodes)
                )
            for label, squares, high, low, seen, rows in found["cells"]:
                at = np.unravel_index(squares, top[label].shape)
                top[label][at] = np.maximum(top[label][at], high)
                bottom[label][at] = np.minimum(bottom[label][at], low)
                if len(rows):
                    # Some files contain first hits with an impossible zero
                    # total. Keep their locations, never count these as single
                    # or multiple returns. Reconcile the gaps at each boundary.
                    unavailable = int(np.count_nonzero(rows[:, 4] == 0))
                    if unavailable:
                        unknown_counts[label][key] = unavailable
                    batches[label].append(rows)
                chosen[label] += [seen, len(rows), np.count_nonzero(rows[:, 3] > 0)]
    journal = {}
    for t, c in centers.items():
        target = whole / "observations" / t
        target.mkdir(exist_ok=True, parents=True)
        if not batches[t]:
            raise ValueError(("empty survey", t))
        pts = np.concatenate(batches.pop(t))
        unavailable = sum(unknown_counts[t].values())
        if unavailable:
            stamp(t, "unusable pulse counts", unavailable, "see verified.json")
        fields = order_first_hits(pts, missing=unavailable)
        f = target / "points.npz"
        np.savez(
            f,
            xy=np.array(c),
            **fields,
            mincm=bottom[t],
            maxcm=top[t],
            keep=keep[t],
        )
        rec = {
            "tile": t,
            "sha256": digest(f),
            "points": len(pts),
            "surveyCells": int(keep[t].sum()),
            "ground": int((pts[:, 3] > 0).sum()),
            "multipleReturnPulses": int((pts[:, 4] > 1).sum()),
            "invalidPulseCountsByNode": unknown_counts[t],
            "bytes": f.stat().st_size,
            "sourceFirstReturns": int(chosen[t][0]),
        }
        assert list(chosen[t][1:]) == [rec["points"], rec["ground"]]
        journal[t] = rec
        write(target / "verified.json", rec)
        stamp(
            t,
            rec["points"],
            "corridor first returns",
            rec["ground"],
            "ground",
            rec["sourceFirstReturns"],
            "full",
        )
    write(here / "field/node-hashes.json", hashes)
    write(
        here / "field/cloud.json",
        {"nodes": count, "raw": total, "projected": projected, "tiles": journal},
    )


def plan(place, here, *cells):
    """Write what the fit takes from the map: of the whole place, or of the
    walls that reach the cells a block holds. Return the digest of each file."""
    field = here / "field"
    field.mkdir(parents=True)
    sp.run(
        ["node", Path(__file__).with_name("survey-plan.mjs"), place, field, *cells],
        check=True,
    )
    return planned(here)


def planned(here):
    return {p.name: digest(p) for p in sorted((here / "field").iterdir())}


def prepare(base, here, groups, development):
    here = here.resolve()
    place_file = (base / "place.json" if base.is_dir() else base).resolve()
    base = place_file.parent
    repo = Path(__file__).resolve().parents[3]
    if base in here.parents or repo in here.parents:
        raise ValueError("Use a separate private scratch directory")
    place = read(place_file)
    sources = read(base / "sources.json")
    check_datum(sources)
    osm = base / place["osm"]
    folder = base / sources["point_cloud"]["folder"]
    identity = source_info("identity", place_file)
    field = here / "field"
    scale = np.array(read(field / "scale.json"))
    origin = np.array([place["origin"][k] for k in ("lon", "lat")])
    areas = place.get("areas")
    if not areas:
        areas = [{"name": "place", "outline": place["clip_polygon"]}]
    zones = {
        a["name"]: sh.Polygon((np.asarray(a["outline"]) - origin) * scale)
        for a in areas
    }
    if groups is not None and {t for g in groups.values() for t in g} != set(zones):
        raise ValueError("Every map area must belong to one survey group")
    ctx = read(field / "context.json")
    source = raw(osm, origin, scale, set(ctx.pop("wallKeys")))
    inventory = census(source, zones, ctx, read(field / "cells.json"))
    write(field / "inventory.json", inventory)
    if not inventory and development is None:
        return False
    terrains = read(field / "terrains.json")
    groups = share_map(
        here,
        ctx,
        inventory,
        [row["bbox"] for row in terrains],
        zones,
        origin,
        scale,
        groups,
        development,
    )
    dem(here, [(base / row["file"], row["grid"]) for row in terrains], origin, scale)
    cloud(here, folder, sources, scale, origin)
    if source_info("identity", place_file) != identity:
        raise ValueError("Source changed while converting the survey")
    files = {
        p.relative_to(here).as_posix(): digest(p)
        for p in sorted(here.rglob("*"))
        if p.is_file() and field not in p.parents
    }
    write(
        field / "conversion.json",
        {
            "identity": identity,
            "groups": groups,
            "development": development,
            "hashes": files,
            "observedNodes": digest(field / "node-hashes.json"),
        },
    )
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "place",
        type=Path,
        help="Surveyed directory containing place.json and sources.json",
    )
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "groups",
        type=Path,
        help="JSON object of named groups of neighboring area names",
    )
    parser.add_argument("--train-count", type=int, required=True)
    args = parser.parse_args()
    place = args.place / "place.json" if args.place.is_dir() else args.place
    plan(place.resolve(), args.output.resolve())
    prepare(args.place, args.output, read(args.groups), args.train_count)
