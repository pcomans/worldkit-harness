"""Small, oriented street details. Raster addresses a stamp, never its pixels.
An eight-metre period lets a single byte locate its centre to 31 mm. Keep
the longest diagonal under eight metres including a coarse lookup cell.
"""
import json
import math
import random
import zlib

import numpy as np
from PIL import Image, PngImagePlugin
from shapely import STRtree, box
from shapely.geometry import Point

import grid

# Order and sizes across and along traffic match finish.street and street.wesl.
SIZE = {1: (.84, .84), 2: (.56, .84), 3: (1.62, .66), 4: (2.5, 2.6),
        5: (1.36, 2.4), 6: (2.7, 3.6), 7: (1.4, 2.), 8: (3., 3.),
        9: (2., 3.), 10: (3., 3.), 11: (3., 3.), 12: (3., 3.)}


def shift(p, heading, along, left=0):
    c, s = math.cos(heading), math.sin(heading)
    return Point(p.x + along*c - left*s, p.y + along*s + left*c)


def layout(data, roads, flat, area):
    """Keep inference separate from measured locations. North is positive here."""
    lines = STRtree([r.line for r in roads])
    details = []
    def put(k, p, h, source, evidence="inferred"):
        details.append((k, p, h, source, evidence))

    for r in roads:
        if not r.main:
            continue
        for p, h in r.covers:
            put(1, p, h, r.id)
        g = random.Random(zlib.crc32(("street:" + r.id).encode()))
        # Gutter inlets and road wear are illustrative, never mapped furniture.
        for s in np.arange(g.uniform(9, 27), r.line.length - 5, 34):
            p = r.line.interpolate(s)
            h = r.heading(p)
            side = g.choice([-1, 1])
            if r.tags["highway"] not in ("motorway", "motorway_link", "trunk"):
                put(2, shift(p, h, 0, side*(r.width/2 - .39)), h, r.id)
            put(g.choice([7, 8, 9, 10, 11, 12]), shift(p, h, -3, g.uniform(-.2, .2)*r.width), h, r.id)
        # Only infer coloured panels for explicitly designated lanes.
        lanes = r.tags.get("bus:lanes", "").split("|")
        for s in np.arange(12, r.line.length - 7, 55):
            p = r.line.interpolate(s)
            h = r.heading(p)
            if r.br:
                put(5, shift(p, h, 0, r.width/2-r.left-r.n*r.lane-r.br/2), h, r.id)
            if r.bl:
                put(5, shift(p, h, 0, r.width/2-r.left+r.bl/2), h if r.one else h+math.pi, r.id)
            if r.one:
                for i, lane in enumerate(lanes):
                    if lane == "designated":
                        x = r.left + (i+.5)*r.n*r.lane/len(lanes)
                        put(6, shift(p, h, 0, r.width/2-x), h, r.id)

    points = {tuple(o["at"]): o["tags"] for o in data["points"]}
    for crossing in data["crossings"]:
        tags = crossing["tags"]
        if tags.get("tactile_paving") == "no" or tags.get("crossing") == "unmarked":
            continue
        coords = crossing["line"]
        for a, b in [(coords[0], coords[1]), (coords[-1], coords[-2])]:
            p, q = Point(flat(a)), Point(flat(b))
            t = points.get(tuple(a), {})
            if t.get("tactile_paving") == "no" or not area.contains(p) or p.equals(q):
                continue
            # Some crossings are split on the carriageway. Never put pads there.
            if any(roads[i].line.distance(p) < roads[i].width/2 - .35 for i in lines.query(p.buffer(30))):
                continue
            h = math.atan2(p.y-q.y, p.x-q.x)
            put(3, shift(p, h, .38), h, crossing["id"])
    for o in data["points"]:
        t, p = o["tags"], Point(flat(o["at"]))
        if not area.contains(p) or t.get("layer", "0") != "0" or t.get("indoor") == "yes":
            continue
        if t.get("man_made") == "manhole":
            put(2 if t.get("manhole") == "drain" else 1, p, 0, o["id"], "mapped")
        elif t.get("highway") == "stop" and len(roads):
            r = roads[lines.nearest(p)]
            if not r.main or r.line.distance(p) > 1:
                continue
            s = r.line.project(p)
            forward = r.one or s > r.line.length/2
            if t.get("direction") in ("forward", "backward"):
                forward = (t["direction"] == "forward") != (r.tags.get("oneway") == "-1")
            s += -4 if forward else 4
            if 1.5 < s < r.line.length - 1.5:
                q = r.line.interpolate(s)
                h = r.heading(q)
                lanes = range(r.back, r.n) if forward else range(r.back)
                for i in (lanes if r.n > 1 else [0]):
                    left = r.width/2 - r.left - (i+.5)*r.lane
                    put(4, shift(q, h, 0, left), h if forward else h+math.pi, o["id"])
    return details


def raster(out, names, details, flat, mx, my):
    tree = STRtree([d[1] for d in details])
    resolution = 256
    for name in names:
        level, x, y = map(int, name.split("_"))
        w, s, e, n = grid.bounds(level, x, y)
        west, north = flat((w, n))
        metres = np.array([(e-w)*mx, (n-s)*my])
        scale = resolution/metres
        tile = np.zeros((resolution, resolution, 4), dtype=np.uint8)
        evidence = []
        here = box(west-3, north-metres[1]-3, west+metres[0]+3, north+3)
        # Road hardware and markings take precedence over broad stains.
        def priority(i):
            k, _, _, _, source = details[i]
            return (source == "mapped", k <= 6, k <= 3, int(i))
        for i in sorted(tree.query(here), key=priority):
            k, p, h, source, origin = details[i]
            pos = np.array([p.x-west, north-p.y])
            turn = round((math.pi/2-h)*128/math.pi) % 256
            c, s = math.cos(turn*math.pi/128), math.sin(turn*math.pi/128)
            half = np.array(SIZE[k])/2
            radius = np.abs([[c,-s],[s,c]]) @ half + .03
            l, t = np.maximum(0, np.floor((pos-radius)*scale)).astype(int)
            r, b = np.minimum(resolution, np.ceil((pos+radius)*scale)).astype(int)
            if r <= l or b <= t:
                continue
            u, v = np.rint(pos*32).astype(int) % 256
            tile[t:b,l:r] = k, turn, u, v
            evidence.append([k, *pos.round(3), turn, source, origin])
        meta = PngImagePlugin.PngInfo()
        meta.add_text("details", json.dumps(evidence, separators=(',', ':')), zip=True)
        Image.fromarray(tile).save(out / (name+".detail.png"), pnginfo=meta)
