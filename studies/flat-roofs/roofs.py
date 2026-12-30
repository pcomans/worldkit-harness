import collections
import hashlib
import json
import math
import random
import sys
from itertools import chain, pairwise
from pathlib import Path

import numpy as np
from shapely import polygons, prepare, union_all
from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Polygon, box


def plan(d):
    seed = int(hashlib.sha256(d["key"].encode()).hexdigest()[:8], 16)
    rng = random.Random(seed)
    height = d["top"] - d["ground"]
    p = Polygon(d["local"], d["holes"])
    edges = list(zip(d["local"], d["local"][1:] + d["local"][:1]))
    angle = (
        math.degrees(
            math.atan2(
                *[
                    sum(
                        math.dist(a, b) * f(4 * math.atan2(b[1] - a[1], b[0] - a[0]))
                        for a, b in edges
                    )
                    for f in [math.sin, math.cos]
                ]
            )
        )
        / 4
    )

    def rotated(obj):
        return rotate(obj, -angle, origin=(0, 0))

    a, b, c, e = rotated(p).bounds
    if e - b > c - a:
        angle += 90
    p = rotated(p)
    a, b, c, e = p.bounds
    L = c - a
    W = e - b
    safe = p.buffer(-0.87)
    things = []
    taken = []
    blocked = 0

    def add(k, x, y, w, h, margin=0.32):
        nonlocal blocked
        rect = box(x - w / 2, y - h / 2, x + w / 2, y + h / 2).buffer(
            margin, join_style=2
        )
        if not safe.contains(rect) or any(t.intersects(rect) for t in taken):
            blocked += 1
            return False
        taken.append(rect)
        things.append([k, x, y, w, h])
        return True

    def at(u, v):
        return a + L * u, b + W * v

    def search(kind, u, v, w, h):
        for dx, dy in [
            (0, 0),
            (0.1, 0),
            (-0.1, 0),
            (0, 0.12),
            (0, -0.12),
            (0.18, 0.15),
            (-0.18, -0.15),
            (0.2, -0.15),
            (-0.2, 0.15),
        ]:
            if add(kind, *at(u + dx, v + dy), w, h):
                return True
        return False

    use = d["use"]
    area = p.area
    industrial = use in ["warehouse", "industrial", "hangar", "manufacture"] or (
        area > 450 and height < 11 and W > 13
    )
    commercial = use in [
        "office",
        "retail",
        "commercial",
        "hospital",
        "hotel",
        "school",
        "supermarket",
    ]
    prob = rng.random()
    if area < 45 or W < 3.5 or (prob < 0.075 and area < 125):
        kind = "Bare"
    elif height > 22 or area > 1300 and not industrial:
        kind = "Service core"
    elif industrial:
        kind = "Warehouse lights" if prob < 0.75 else "Plant"
    elif commercial or area > 340:
        kind = "Plant" if prob < 0.64 else "Roof lights"
    elif prob < 0.37:
        kind = "Vents"
    elif prob < 0.77:
        kind = "Residential"
    else:
        kind = "Roof lights"
    cool = ["d9d8d1", "b7b7b3", "cacac7", "9d9d99", "e0ded7", "a8a9aa", "bcb8b1"]
    warm = ["b2a494", "a29182", "c3b6a4", "92857a", "aba396", "996e5c"]
    dark = ["4d5155", "646565", "797d7d", "65696a", "817f7a"]
    tones = rng.choices([cool, warm, dark], [66, 14, 20])[0]
    tone = rng.choice(tones)
    grit = rng.random() < 0.32
    if kind == "Service core":
        search(
            "core", rng.uniform(0.35, 0.65), 0.5, min(10, L * 0.29), min(6, W * 0.28)
        )
    if kind in ("Plant", "Service core"):
        side = rng.choice([0.25, 0.75])
        count = min(7, max(1, int(area / 185) + 1))
        for i in range(count):
            u = 0.19 + 0.62 * i / max(count - 1, 1)
            search(
                "unit",
                u,
                side if kind == "Plant" or i % 2 else 1 - side,
                rng.choice([1.55, 1.85, 2.9]),
                1.46,
            )
        units = [t for t in things if t[0] == "unit"]
        for v in sorted({t[2] for t in units}):
            xs = sorted(t[1] for t in units if t[2] == v)
            for x1, x2 in pairwise(xs):
                strip = LineString([(x1, v), (x2, v)]).buffer(0.38)
                if (
                    x2 - x1 < 11
                    and safe.contains(strip)
                    and all(
                        not strip.intersects(r) or (t[0] == "unit" and t[1] in (x1, x2))
                        for r, t in zip(taken, things)
                    )
                ):
                    things.append(["duct", x1, v, x2, v])
                    taken.append(strip)
    if kind in ("Roof lights", "Warehouse lights"):
        width = kind == "Warehouse lights"
        count = max(1, min(8 if width else 4, int(L / rng.uniform(5.2, 8))))
        rows = max(1, min(3, int(W / 7.8))) if width else 1
        k = rng.choice(["glass", "milk", "glass"])
        along = rng.choice([0.36, 0.5, 0.64])
        for j in range(rows):
            for i in range(count):
                search(
                    k,
                    (i + 0.5) / count,
                    (j + 0.5) / rows if rows > 1 else along,
                    2.3 if width else 1.45,
                    1.65 if width else 1.14,
                )
    if kind == "Residential":
        u = rng.uniform(0.23, 0.77)
        v = rng.choice([0.36, 0.5, 0.64])
        search(rng.choice(["glass", "hatch", "milk"]), u, v, 1.17, 1.44)
        if area > 180 and rng.random() < 0.4:
            search("hatch", 1 - u, 1 - v, 1.3, 1.16)
    if kind != "Bare":
        side = rng.choice([0.2, 0.8])
        n = rng.randint(1, min(6, 1 + int(area / 125)))
        for j in range(n):
            search(
                "vent",
                rng.uniform(0.14, 0.86),
                side if j % 2 == 0 else 1 - side,
                0.75,
                0.75,
            )
    if not things and area > 70 and W > 3.5:
        center = safe.representative_point()
        if not safe.is_empty:
            add("vent", center.x, center.y, 0.75, 0.75, 0.12)
    return {
        "seed": seed,
        "angle": angle,
        "kind": kind,
        "tone": tone,
        "grit": grit,
        "h": round(min(0.71, 0.18 + height * 0.009 + rng.uniform(0.03, 0.23)), 2),
        "things": things,
        "blocked": blocked,
    }


def layout(d):
    cfg = plan(d)
    a = math.radians(cfg["angle"])
    co = math.cos(a)
    si = math.sin(a)
    p = Polygon(d["local"], d["holes"])
    prepare(p)
    placements = []
    seed = cfg["seed"]
    texture = (
        2
        if cfg["grit"]
        else (
            1 if int(cfg["tone"][:2], 16) < 135 else (0 if (seed // 17) % 5 < 3 else 3)
        )
    )
    mat = "swatch_roof_flat" + str(texture) + "." + str((seed // 997) % 2)
    if d.get("facade"):
        mat = "swatch_roof_flat3.0"
    for j, (k, x, y, w, h) in enumerate(cfg["things"]):
        s = 1
        if k == "duct":
            dist = w - x
            x = (w + x) / 2
            span = min([3, 6, 9], key=lambda v: abs(v - dist))
            k += str(span)
            s = dist / span
        elif k == "core":
            if min(w / 8, h / 5) > 0.78:
                k = "corelarge"
                s = min(1.2, w / 8, h / 5)
            else:
                s = min(1.2, w / 4, h / 3)
        elif k == "unit":
            if w > 2.5:
                k = "unitlarge"
            else:
                s = min(1, w / 1.7)
        elif k in ["glass", "milk"]:
            if w > 2:
                k += "large"
            else:
                s = min(1, w / 1.45, h / 1.14)
        elif k == "vent" and (cfg["seed"] + j) % 4 == 0:
            k = "extract"
        elif k == "hatch":
            s = min(1, w / 1.17, h / 1.44)
        placements.append([k, x * co - y * si, x * si + y * co, -cfg["angle"], s])
    nr = len(placements)
    inset = p.buffer(-0.18, join_style=2)
    for part in getattr(inset, "geoms", [inset]):
        line = list(part.exterior.coords)
        for u, v in pairwise(line):
            length = math.dist(u, v)
            if length < 0.72:
                continue
            angle = math.atan2(v[1] - u[1], v[0] - u[0])
            n = math.ceil(length / 35)
            for j in range(n):
                size = length / n
                nominal = min(
                    [1, 2, 4, 8, 16, 32], key=lambda m: abs(math.log(size / m))
                )
                x, y = [u[i] + (v[i] - u[i]) * (j + 0.5) / n for i in [0, 1]]
                for shrink in [0, 0.24, 0.55]:
                    scale = (size - shrink) / nominal
                    if scale < 0.55:
                        break
                    c = math.cos(angle)
                    t = math.sin(angle)
                    if p.covers(
                        Polygon(
                            [
                                (x + c * dx - t * dy, y + t * dx + c * dy)
                                for dx, dy in [
                                    (a * (size - shrink) / 2, b * 0.105 * scale)
                                    for a, b in [(1, 1), (1, -1), (-1, -1), (-1, 1)]
                                ]
                            ]
                        )
                    ):
                        placements.append(
                            ["rim" + str(nominal), x, y, -math.degrees(angle), scale]
                        )
                        break
    return {
        "cap": d["cap"],
        "key": d["key"],
        "tiles": d["tiles"],
        "kind": cfg["kind"],
        "at": d["center"],
        "z": d["top"],
        "finish": mat,
        "fixtures": nr,
        "placements": placements,
    }


def qualify(parts, use):
    """Join every fragment before testing the highest continuous flat plane."""
    key = parts[0]["key"]
    ground = min(d["ground"] for d in parts)
    tri = list(chain.from_iterable(d["tri"] for d in parts))
    if sum(d["slope"] for d in parts) > 0.02:
        return "sloping geometry"
    cap = not tri
    if cap:
        if use is None:
            return "unidentified cap"
        faces = list(chain.from_iterable(d["caps"] for d in parts))
        groups = collections.Counter()
        for hi, lo, points, area in faces:
            if hi - lo <= 0.012:
                groups[round(hi, 2)] += area
        if not groups:
            return "no plane"
        z, area = groups.most_common(1)[0]
        above = sum(a for h, l, p, a in faces if h > z + 0.018)
        slope = sum(a for h, l, p, a in faces if h >= z - 0.012 and h - l > 0.012)
        if area < 6 or above > 0.07 * area or slope > 0.02 * area or z < ground + 2:
            return "uncertain cap"
        p = union_all(
            polygons(
                np.asarray(
                    [
                        pts
                        for h, l, pts, a in faces
                        if abs(h - z) < 0.015 and h - l <= 0.012
                    ]
                )
            )
        )
        obs = [pts for h, l, pts, a in faces if h > z + 0.018]
        if obs:
            p = p.difference(union_all(polygons(np.asarray(obs))).buffer(0.15))
    else:
        arr = np.asarray(tri)
        z = arr[:, 0].max()
        if any(d["upper"] is not None and d["upper"] > z + 0.12 for d in parts):
            return "higher structure"
        p = union_all(polygons(arr[arr[:, 0] >= z - 0.012, 1:].reshape(-1, 3, 2)))
    if p.is_empty or p.area < 4:
        return "small"
    if p.geom_type != "Polygon":
        return "disconnected"
    if not p.is_valid:
        return "invalid"
    if p.buffer(-0.4, join_style=2).is_empty:
        return "thin"
    x, y = p.centroid.coords[0]
    p = translate(p, -x, -y)
    return {
        "key": key,
        "cap": cap,
        "ground": ground,
        "top": z,
        "center": [x, y],
        "local": list(p.exterior.coords)[:-1],
        "holes": [list(r.coords) for r in p.interiors],
        "use": use or "yes",
        "facade": any(d.get("facade") for d in parts),
        "tiles": [[d["x"], d["y"]] for d in parts],
    }


def main(snapshot):
    parts = collections.defaultdict(list)
    # Detailed facade fragments can outweigh the placements by orders of magnitude.
    # Index their byte offsets and hold one complete building at a time.
    with open("planes.jsonl", "rb") as planes:
        offset = 0
        for line in planes:
            key = json.loads(line)["key"]
            if key:
                parts[key].append(offset)
            offset += len(line)
    uses = {}
    with open(snapshot) as features:
        for line in features:
            if '"building"' not in line and '"building:part"' not in line:
                continue
            feature = json.loads(line.lstrip(chr(30)))
            props = feature["properties"]
            if feature["id"] in parts and (
                "building" in props or "building:part" in props
            ):
                uses[feature["id"]] = props.get("building:use") or props.get(
                    "building", "yes"
                )
    decisions = {}
    layouts = []
    with open("planes.jsonl", "rb") as planes:
        for key, offsets in parts.items():
            rows = []
            for offset in offsets:
                planes.seek(offset)
                rows.append(json.loads(planes.readline()))
            site = qualify(rows, uses.get(key))
            if isinstance(site, str):
                decisions[key] = site
            else:
                decisions[key] = "correct cap" if site["cap"] else "flat"
                layouts.append(layout(site))
    Path("audit.json").write_text(json.dumps(decisions))
    Path("layout.json").write_text(json.dumps(layouts))
    print(collections.Counter(decisions.values()))


if __name__ == "__main__":
    main(sys.argv[1])
