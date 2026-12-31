"""[Street study] Paints the plan of the streets into one small image per tile.

    python tools/street-study/paint.py <roads.json> <out folder> <west> <south> <east> <north> <latitude>

The latitude sets the scale, one for the whole place, so that two areas measure a street alike.

For each tile of levels 18, 17 and 16 of the world grid, <level>_<x>_<y>.webp:
  R  distance to white paint
  G  distance to yellow paint
  B  distance to the road's edge, positive on the road (+-8 m)
  A  wear: how much lighter or darker the surface is than its material (128: as it is)
<level>_<x>_<y>.detail.png, oriented details and their evidence (details.py),
and <level>_<x>_<y>.dir.png, the direction of the nearest street (half turns / 256).
Kerbs, corners and ramps are the build's to shape; this only paints what it shaped.
Distances keep their edges sharp when enlarged. objects.json places what stands on the
street. A folder can hold several areas: painting one leaves the others. Everything is listed with its evidence: "mapped", or "inferred" by rule.
A study tool: nothing in the build reads its output.
"""
import details
import json, math, random, sys, zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from shapely import STRtree, affinity, box, contains_xy, dwithin, points, prepare
from shapely.geometry import LineString, MultiLineString, Point, Polygon
from shapely.ops import substring, unary_union

SIZE, EDGE_M, LEVELS = 1024, 8.0, (18, 17, 16)
LANE = dict(motorway=3.6, motorway_link=3.6)
# Streets where cars are assumed to park when the map says nothing and the width leaves room.
SILENT = ("residential", "unclassified", "tertiary", "secondary", "living_street")
CARS = {"car-crossover": 26, "car-sedan": 22, "car-suv": 14, "car-hatchback": 13, "car-fastback": 9, "car-pickup": 6, "car-wagon": 5, "car-van": 4, "car-utility": 1}
PARK = dict(parallel=2.2, diagonal=4.5, perpendicular=5.0, marked=2.2)
CONTROLS = {"traffic_signals": "traffic-signal", "stop": "stop-sign"}
REACH = 40  # how far from its junction a signal or stop is mapped
A, E2 = 6378137.0, 0.0066943799901413165


def per_degree(lat):
    s = math.sin(math.radians(lat)); w = 1 - E2 * s * s
    return A / math.sqrt(w) * math.cos(math.radians(lat)) * math.pi / 180, A * (1 - E2) / w ** 1.5 * math.pi / 180


def oneway(t):
    return t.get("oneway") in ("yes", "1", "-1") or t.get("junction") == "roundabout" or t["highway"].startswith("motorway")


def parking(t, side):
    for k in (f"parking:{side}", "parking:both"):
        if k in t:
            if t[k] != "lane":
                return 0, None
            orientation = t.get(f"parking:{side}:orientation", t.get("parking:both:orientation", "parallel"))
            return PARK.get(orientation, 0), orientation
    for k in (f"parking:lane:{side}", "parking:lane:both", f"parking:lanes:{side}", "parking:lanes:both"):
        if k in t:
            v = t[k]
            where = next((t[p] for p in (f"parking:lane:{side}:{v}", f"parking:lane:both:{v}") if p in t), "on_street")
            return (PARK.get(v, 0), "parallel" if v == "marked" else v) if where in ("on_street", "painted_area_only") else (0, None)
    return 0, None


def bike(t, side):
    v = t.get(f"cycleway:{side}", t.get("cycleway:both", t.get("cycleway") if side == "right" or not oneway(t) else None))
    return 1.5 if v in ("lane", "opposite_lane") else 0


class Road:
    def __init__(self, r, flat):
        t = self.tags = r["tags"]
        self.id, self.width = r["id"], r["width_m"]
        pts = [flat(p) for p in r["line"]]
        reverse = t.get("oneway") == "-1"
        self.line = LineString(pts[::-1] if reverse else pts)
        self.main = t["highway"] not in ("service", "track")
        self.one = oneway(t)
        self.rng = random.Random(zlib.crc32(self.id.encode()))
        lane = LANE.get(t["highway"], 3.0)
        # Parking sides follow the mapped line, even when traffic runs the other way.
        left, right = ("right", "left") if reverse else ("left", "right")
        (self.pl, self.ol), (self.pr, self.or_) = parking(t, left), parking(t, right)
        self.bl, self.br = bike(t, "left"), bike(t, "right")
        if t["highway"] in SILENT and not any(k.startswith("parking") for k in t):
            lanes = int(t["lanes"]) if t.get("lanes", "").isdigit() else 1 if self.one else 2
            spare = self.width - 2 - self.bl - self.br - lanes * 2.6
            if spare >= 2.2 and not self.br: self.pr, self.or_ = 2.2, "parallel"
            if spare >= 4.4 and not self.bl: self.pl, self.ol = 2.2, "parallel"
        room = self.width - 2 - self.pl - self.pr - self.bl - self.br
        self.n = max(1, round(room / lane))
        self.lane = max(2.4, room / self.n)
        back = 0 if self.one else int(t.get("lanes:backward", self.n // 2) or 0) if str(t.get("lanes:backward", "0")).isdigit() else self.n // 2
        if not self.one and "lanes:backward" not in t:
            fwd = t.get("lanes:forward", "")
            back = self.n - int(fwd) if fwd.isdigit() else self.n // 2
        self.back = min(max(back, 0), self.n)
        self.left = 1 + self.pl + self.bl  # from the left edge to the first lane

    def at(self, x):
        """The line x metres from the left edge."""
        off = self.width / 2 - x
        return self.line if abs(off) < 1e-6 else self.line.offset_curve(off, join_style=2)

    def heading(self, p):
        s = self.line.project(p)
        a, b = self.line.interpolate(max(0, s - 1)), self.line.interpolate(min(self.line.length, s + 1))
        return math.atan2(b.y - a.y, b.x - a.x)


def along(p, q, a):
    """The angle between the way from p to q and the heading a."""
    return turned(math.atan2(q.y - p.y, q.x - p.x), a)


def turned(a, b):
    """The angle between two headings."""
    return abs(math.remainder(a - b, math.tau))


def lines_of(g):
    if g.is_empty: return []
    if g.geom_type == "LineString": return [g]
    return [x for x in getattr(g, "geoms", []) if x.geom_type == "LineString"]


def polys_of(g):
    if g.is_empty: return []
    if g.geom_type == "Polygon": return [g]
    return [p for x in getattr(g, "geoms", []) for p in polys_of(x)]


def dashed(line, on, off):
    s = off / 2
    while s + on <= line.length:
        yield substring(line, s, s + on)
        s += on + off


def rect(p, a, along, across):
    return affinity.translate(affinity.rotate(box(-along / 2, -across / 2, along / 2, across / 2), a, (0, 0), use_radians=True), p.x, p.y)


ARROW = [(-1.5, -.07), (.5, -.07), (.5, -.28), (1.5, 0), (.5, .28), (.5, .07), (-1.5, .07)]
TURN = [(-1.5, -.07), (.62, -.07), (.62, .35), (.95, .35), (.5, 1.0), (.05, .35), (.38, .35), (.38, .07), (-1.5, .07)]


def arrows(kinds):
    for k in kinds.split(";"):
        if k == "through": yield Polygon(ARROW)
        if k in ("left", "slight_left"): yield Polygon(TURN)
        if k in ("right", "slight_right"): yield Polygon([(x, -y) for x, y in TURN])


class Plan:
    def __init__(self, data, bounds, lat):
        w, s, e, n = bounds
        self.w, self.n0 = w, n
        self.mx, self.my = per_degree(lat)
        flat = self.flat = lambda p: ((p[0] - w) * self.mx, (p[1] - n) * self.my)
        area = box(*flat((w, s)), *flat((e, n))).buffer(60)
        # Every tile that touches the area is painted whole, so its roads must be whole too.
        wide = self.wide = area.buffer(340)
        self.roads = [r for r in (Road(r, flat) for r in data["roads"]) if r.line.length > .5 and r.line.intersects(wide)]
        near = STRtree([r.line for r in self.roads])
        built = [p for p in (Polygon([flat(q) for q in b]) for b in data["buildings"] if len(b) > 3) if p.intersects(wide)]
        self.built = unary_union([p.buffer(0) for p in built])
        # Where streets meet at an angle.
        arms = {}
        for i, r in enumerate(self.roads):
            c = list(r.line.coords)
            for j, p in enumerate(c):
                q = c[j + 1] if j + 1 < len(c) else c[j - 1]
                arms.setdefault((round(p[0], 2), round(p[1], 2)), []).append((i, math.atan2(q[1] - p[1], q[0] - p[0]) % math.pi))
        self.cross = {}
        meets, every = [], []
        for p, a in arms.items():
            for i, x in a:
                for j, y in a:
                    d = abs(x - y) % math.pi
                    if i == j or min(d, math.pi - d) <= .5: continue
                    every.append(Point(p))
                    if self.roads[i].main and self.roads[j].main:
                        self.cross.setdefault(i, set()).add(j)
                        meets.append(Point(p))
        self.junctions, self.every = STRtree(meets), STRtree(every)  # of streets, and of driveways too
        self.meets = unary_union([p.buffer(.1) for p in meets]) if meets else Point(1e9, 1e9)
        road = unary_union([r.line.buffer(r.width / 2, cap_style=2, join_style=1) for r in self.roads])
        corners = unary_union([p.buffer(26) for p in meets])
        rounded = road.buffer(4.5).buffer(-4.5).intersection(corners)
        self.road = unary_union([road, rounded.buffer(.01)]).difference(self.built).buffer(0)
        self.main = unary_union([r.line.buffer(r.width / 2, cap_style=2) for r in self.roads if r.main])
        steps = [LineString([self.flat(p) for p in s["line"]]).buffer(s["width_m"] / 2) for s in data["steps"]]
        self.steps = unary_union([s for s in steps if s.intersects(wide)])
        self.white, self.yellow, self.wear, self.tracks = [], [], [], []
        self.objects = []
        self.crossings(data["crossings"], area)
        for i, r in enumerate(self.roads):
            self.lanes(i, r)
            r.covers = self.age(r, self.wear)
        self.points(data["points"], area, near)
        for i, r in enumerate(self.roads): self.park(i, r)

    def crossings(self, all_, area):
        strips = []
        for c in all_:
            line = LineString([self.flat(p) for p in c["line"]])
            if not line.intersects(self.wide): continue
            for seg in lines_of(line.intersection(self.road)):
                if seg.length < 3 or seg.intersection(self.main).length < 2: continue
                a, b = seg.coords[0], seg.coords[-1]
                h = math.atan2(b[1] - a[1], b[0] - a[0])
                strips.append(seg.buffer(2.0, cap_style=2))
                marks = c["tags"].get("crossing:markings", "yes" if c["tags"].get("crossing") in ("marked", "traffic_signals", "uncontrolled") else "no")
                if marks == "no" or c["tags"].get("crossing") == "unmarked": continue
                if marks.startswith(("zebra", "ladder")):
                    s = .5
                    while s < seg.length - .3:
                        self.white.append(rect(seg.interpolate(s), h, .6, 3.0)); s += 1.2
                if not marks.startswith("zebra"):
                    for side in (1.65, -1.65): self.white.append(seg.offset_curve(side).buffer(.15, cap_style=2))
        self.strips = unary_union(strips) if strips else Point(1e9, 1e9)

    def lanes(self, i, r):
        if not r.main: return
        clear = unary_union([self.roads[j].line.buffer(self.roads[j].width / 2 + .8, cap_style=2) for j in self.cross.get(i, ())] + [self.strips.buffer(1.4)])
        r.clear = clear
        def put(x, to, on=None, off=None, w=.12):
            for part in lines_of(r.at(x).difference(clear)):
                if part.length < 9: continue
                for d in dashed(part, on, off) if on else [part]:
                    to.append(d.buffer(w / 2, cap_style=2))
        x0 = r.left
        # Lane tracks: rubber and oil in the middle, polish under the wheels.
        for k in range(r.n):
            mid = x0 + (k + .5) * r.lane
            self.tracks.append((r.at(mid), "oil"))
            for w in (-.82, .82): self.tracks.append((r.at(mid + w), "wheel"))
        if r.lane < 2.5 and r.n > 1: return
        for k in range(1, r.n):
            x = x0 + k * r.lane
            if k == r.back:
                if r.n > 2 or r.tags["highway"] in ("primary", "secondary"):
                    put(x - .12, self.yellow, w=.11); put(x + .12, self.yellow, w=.11)
                elif r.tags["highway"] != "residential": put(x, self.yellow, 3.05, 6.1)
            else: put(x, self.white, 2.0, 5.3)
        for size, x in ((r.bl, x0), (r.br, x0 + r.n * r.lane)):
            if size: put(x, self.white, w=.15); 
        if r.pl and not r.bl: put(1 + r.pl, self.white, w=.1)
        if r.pr and not r.br: put(r.width - 1 - r.pr, self.white, w=.1)
        # Stop lines and arrows where the way runs into a junction.
        for forward in (True, False):
            if not forward and not r.back: continue
            end = Point(r.line.coords[-1 if forward else 0])
            if end.distance(self.meets) > 14: continue
            first, last = (x0 + r.back * r.lane, x0 + r.n * r.lane) if forward else (x0, x0 + r.back * r.lane)
            turns = (r.tags.get("turn:lanes:forward" if forward else "turn:lanes:backward") or (r.tags.get("turn:lanes") if r.one else None) or "").split("|")
            free = lines_of(r.at((first + last) / 2).difference(clear))
            free = [f for f in free if f.length > 6]
            if not free: continue
            f = min(free, key=lambda g: g.distance(end))
            tip = f.interpolate(f.length if forward else 0)
            if tip.distance(end) > 30: continue
            h = r.heading(tip) + (0 if forward else math.pi)
            if tip.distance(self.strips) < 1.6: self.white.append(rect(tip, h, .3, last - first - .3))
            count = round((last - first) / r.lane)
            if len(turns) == count and f.length > 14:
                for k, kinds in enumerate(turns):
                    across = (count - 1) / 2 - k
                    for back in (7, 24):
                        if back + 3 > f.length: continue
                        x, y = tip.x - math.cos(h) * back - math.sin(h) * across * r.lane, tip.y - math.sin(h) * back + math.cos(h) * across * r.lane
                        for a in arrows(kinds): self.white.append(affinity.translate(affinity.rotate(a, h, (0, 0), use_radians=True), x, y))

    @staticmethod
    def age(r, wear):
        """Repairs, sealed cracks and covers: invented, the same every time for one street."""
        covers = []
        g, L = r.rng, r.line.length
        for _ in range(int(L * r.width / 260 + g.random())):
            s, x = g.uniform(0, L), g.uniform(1, max(1.1, r.width - 1))
            p, h = r.line.interpolate(s), None
            h = r.heading(p); off = r.width / 2 - x
            q = Point(p.x - math.sin(h) * off, p.y + math.cos(h) * off)
            long = g.random() < .6
            shape = rect(q, h if long else h + math.pi / 2, g.uniform(3, 16) if long else g.uniform(2, 5), g.uniform(.6, 1.6) if long else g.uniform(.6, 2.4))
            wear.append((shape, g.choice((.78, .84, .9, 1.1)), "patch"))
        for _ in range(int(L / 16 + g.random())):
            s, x, along = g.uniform(0, L), g.uniform(.5, r.width - .5), g.random() < .55
            p = r.line.interpolate(s); h = r.heading(p); off = r.width / 2 - x
            p = [p.x - math.sin(h) * off, p.y + math.cos(h) * off]; a = h if along else h + math.pi / 2
            pts = [tuple(p)]
            for _ in range(g.randint(8, 34 if along else 14)):
                b = a + g.gauss(0, .38); step = g.uniform(.2, .55)
                p = [p[0] + math.cos(b) * step, p[1] + math.sin(b) * step]; pts.append(tuple(p))
            wear.append((LineString(pts).buffer(g.uniform(.02, .045)), .42, "crack"))
        if r.main:
            s = g.uniform(8, 40)
            while s < L:
                p = r.line.interpolate(s); h = r.heading(p); off = g.uniform(-.3, .3) * r.width
                q = Point(p.x - math.sin(h) * off, p.y + math.cos(h) * off)
                covers.append((q, h))
                wear += [(q.buffer(.62), .82, "patch"), (q.buffer(.39), .45, "cover"), (q.buffer(.33), .62, "cover")]
                s += g.uniform(28, 70)
        return covers

    def edge(self, p, reach):
        """The nearest point of the kerb, and the way out of the road there."""
        ring = self.road.boundary
        q = ring.interpolate(ring.project(p)) if ring.geom_type == "LineString" else min((g.interpolate(g.project(p)) for g in self.rings_near(p, reach)), key=p.distance, default=None)
        if q is None or q.distance(p) > reach: return None
        for k in range(16):
            a = k * math.pi / 8
            if not self.road.contains(Point(q.x + .3 * math.cos(a), q.y + .3 * math.sin(a))): break
        best = max(range(48), key=lambda k: self.road.distance(Point(q.x + math.cos(k * math.pi / 24), q.y + math.sin(k * math.pi / 24))))
        return q, best * math.pi / 24

    def rings_near(self, p, reach):
        if not hasattr(self, "_rings"):
            self._rings = list(self.road.boundary.geoms); self._ringtree = STRtree(self._rings)
        return [self._rings[i] for i in self._ringtree.query(p.buffer(reach))]

    def put(self, kind, p, facing, evidence, **more):
        self.objects.append(dict(kind=kind, x=p.x, y=p.y, heading=facing, evidence=evidence, **more))

    def points(self, pts, area, near):
        self.keep = []  # where nobody parks
        kinds = {("amenity", "waste_basket"): "trash-can", ("barrier", "bollard"): "bollard",
                 ("amenity", "bicycle_parking"): "bike-rack", ("man_made", "street_cabinet"): "utility-cabinet"}
        self.controls(pts, area, near)
        for f in pts:
            p, t = Point(self.flat(f["at"])), f["tags"]
            if not self.wide.contains(p): continue
            if t.get("emergency") == "fire_hydrant" or t.get("highway") == "bus_stop":
                self.keep.append(p.buffer(16 if t.get("highway") == "bus_stop" else 5))
            if not area.contains(p): continue
            kind = next((v for k, v in kinds.items() if t.get(k[0]) == k[1]), None)
            if not kind or self.built.contains(p) or t.get("indoor") == "yes" or t.get("level", "0") != "0": continue
            e = self.edge(p, 12)
            if self.road.contains(p):
                if not e: continue
                p = Point(e[0].x + math.cos(e[1]) * .7, e[0].y + math.sin(e[1]) * .7)
            facing = e[1] + math.pi if e else 0
            self.put(kind, p, facing, "mapped", id=f["id"])

    def controls(self, pts, area, near):
        """Traffic lights and stop signs, at the kerb on the right of the traffic they stop and facing it."""
        prepare(self.road); prepare(self.built)
        self.unplaced = dict.fromkeys(CONTROLS.values(), 0)  # ways into a junction, or points of the map, left without one
        for tag, kind in CONTROLS.items():
            before, on, stood = [], [], []
            for f in pts:
                if f["tags"].get("highway") != tag: continue
                p = Point(self.flat(f["at"]))
                roads = [self.roads[i] for i in near.query(p, "dwithin", .3)]
                (on if roads and len(self.every.query(p, "dwithin", .2)) else before).append((f["id"], p, f["tags"], roads))
            wanted = [(id, p, a, r, 0, math.pi, "mapped") for id, p, t, roads in before for a, r in self.stopped(p, t, roads, kind, near) or [(None, None)]]
            # A signal is read across the junction, a stop sign before it.
            side = 1 if kind == "traffic-signal" else -1
            for id, p, _, roads in on:
                arms = list(self.arms(p, roads))
                for back, r, comes in arms:
                    a = back + math.pi
                    if not comes or self.served(p, a, roads, on, wanted): continue
                    # The corner reaches from this street to the next one on the right: past the junction clockwise, before it the other way.
                    corner = min((x for b, *_ in arms if (x := (a - b if side > 0 else b - back) % math.tau) > .5 and x < math.tau - .5), default=math.pi)
                    wanted.append((id, p, a, r, side, corner, "inferred"))
            for id, p, a, r, side, corner, evidence in wanted:
                if not area.contains(p): continue
                q = None if a is None else self.kerb(p, a, r, side, corner)
                if q is None: self.unplaced[kind] += 1; continue
                # Two halves of a street that merge at the junction share one.
                if any(q.distance(o) < 8 and turned(a, b) < .5 for o, b in stood): continue
                stood.append((q, a))
                # The signal's arm reaches over the road, to the left of its traffic.
                self.put(kind, q, a + (math.pi / 2 if kind == "traffic-signal" else math.pi), evidence, id=id)

    def arms(self, p, roads):
        """The ways these streets lead away from p, each with its street and whether traffic comes along it to p."""
        for r in roads:
            s, end = r.line.project(p), r.line.length
            for q, there, comes in ((r.line.interpolate(max(0, s - 8)), s > .5, True), (r.line.interpolate(min(end, s + 8)), s < end - .5, not r.one)):
                if there: yield math.atan2(q.y - p.y, q.x - p.x), r, comes

    def served(self, p, a, roads, on, wanted):
        """Is the traffic that comes to the junction p along a stopped by one it meets earlier?"""
        behind = lambda q: 1 < q.distance(p) < REACH and along(q, p, a) < .35
        across = lambda streets: [r.heading(p) for r in streets if r.one and abs(math.sin(r.heading(p) - a)) > .5]
        earlier = [(q, streets) for _, q, _, streets in on if behind(q)]
        # Points this close are one junction. Further apart they are if the street across is divided: one way here, the other way there.
        if any(q.distance(p) < 15 or any(turned(h, b) > 2.6 for h in across(roads) for b in across(streets)) for q, streets in earlier): return True
        # One mapped on the street before p, unless it is for a junction in between.
        return any(side == 0 and b is not None and behind(q) and turned(a, b) < .5 and not any(m.distance(p) < q.distance(p) for m, _ in earlier) for _, q, b, _, side, *_ in wanted)

    def stopped(self, p, t, roads, kind, near):
        """The ways of the traffic stopped at p, a point before its junction, each with its street."""
        if not roads:
            # A stop sign mapped beside its street. One with a direction, and any signal, is of a path that is not painted.
            i = min(near.query(p, "dwithin", 12), key=lambda i: self.roads[i].line.distance(p), default=None)
            if kind == "traffic-signal" or i is None or "direction" in t: return []
            r = self.roads[i]; h = r.heading(p); q = r.line.interpolate(r.line.project(p))
            return [(h if r.one or (p.x - q.x) * math.sin(h) > (p.y - q.y) * math.cos(h) else h + math.pi, r)]
        r = max(roads, key=lambda r: r.width); h = r.heading(p)  # not the slip lane that leaves it there
        if r.one: return [(h, r)]
        told = t.get("traffic_signals:direction", t.get("direction"))
        if told in ("forward", "backward"): return [(h if told == "forward" else h + math.pi, r)]
        # Untold, it is for those with the nearest junction ahead. With none near, or for "both", it stops both.
        for tree in (self.junctions, self.every) if r.main and told != "both" else (self.every,) if told != "both" else ():
            around = tree.geometries[tree.query(p, "dwithin", REACH)]
            ahead = [(p.distance(m), a) for m in around for a in (h, h + math.pi) if along(p, m, a) < .5]
            if ahead: return [(min(ahead)[1], r)]
        return [(h, r), (h + math.pi, r)]

    def kerb(self, p, a, r, side, corner):
        """The free spot by the right edge of the street r, driven along a, nearest to p: beyond the junction
        there (side 1), before it (-1), or level with p (0). It lies less than the angle `corner` off the street. None if there is none."""
        if side == 0 and r.line.distance(p) > r.width / 2 and not self.road.contains(p): return None if self.built.contains(p) else p
        # Closer where a wall leaves no more room, further out where the street widens.
        off, on = np.meshgrid(np.concatenate(([-.35], np.arange(0, 12, .5))), np.arange(0, 40 if side else 5, .5))
        off, on = off.ravel(), on.ravel() * (side or -1)
        out = r.width / 2 + .7 + off
        o = p if r.line.distance(p) < .3 else r.line.interpolate(r.line.project(p))
        x, y = o.x + math.cos(a) * on + math.sin(a) * out, o.y + math.sin(a) * on - math.cos(a) * out
        near = np.argsort(np.abs(on) + 3 * np.abs(off), kind="stable")
        near = near[np.arctan2(out, np.abs(on))[near] < corner]
        for k in np.array_split(near, 40):
            free = k[~dwithin(self.road, points(x[k], y[k]), .3) & ~contains_xy(self.built, x[k], y[k])]
            if len(free): return Point(x[free[0]], y[free[0]])
        return None

    def park(self, i, r):
        """Cars stand where the map says parking is allowed. Which bays are taken is invented, for each bay by
        its own place: two areas see a different length of a street, and stand the same cars where they meet."""
        if not r.main: return
        clear = r.clear.buffer(3.5).union(unary_union(self.keep)) if self.keep else r.clear.buffer(3.5)
        drive = unary_union([o.line.buffer(3.2) for o in self.roads if not o.main and o.line.distance(r.line) < 1])
        for depth, how, x, right in ((r.pl, r.ol, 1 + r.pl / 2, False), (r.pr, r.or_, r.width - 1 - r.pr / 2, True)):
            if not depth: continue
            pitch, turn = {"parallel": (6.1, 0), "diagonal": (3.6, .8), "perpendicular": (2.8, math.pi / 2)}[how]
            for part in lines_of(r.at(x).difference(clear.union(drive))):
                for bay in range(max(0, math.ceil(part.length / pitch - 1))):
                    p = part.interpolate((bay + .5) * pitch); h = r.heading(p)
                    g = random.Random(zlib.crc32(f"{r.id} {right} {self.w + p.x / self.mx:.6f} {self.n0 + p.y / self.my:.6f}".encode()))
                    a = h if right or r.one else h + math.pi
                    side = -1 if right else 1
                    if how == "parallel" and bay % 2 == 0:
                        k = depth / 2 + 1.0 + .35
                        q = Point(p.x - math.sin(h) * side * k, p.y + math.cos(h) * side * k)
                        if not self.steps.dwithin(q, .3): self.put("parking-meter", q, h - side * math.pi / 2, "inferred")
                    if g.random() < .78:
                        kind = g.choices(*zip(*CARS.items()))[0]
                        j = (g.uniform(-.35, .35), g.uniform(-.12, .08) - .25 * side * 0)
                        q = Point(p.x + math.cos(h) * j[0] - math.sin(h) * j[1], p.y + math.sin(h) * j[0] + math.cos(h) * j[1])
                        self.put(kind, q, a + g.gauss(0, .015) - turn * (1 if right else -1), "inferred", paint=g.random())


def fill(d, geom, to, value):
    for p in polys_of(geom):
        d.polygon([to(c) for c in p.exterior.coords], fill=value)
        for hole in p.interiors: d.polygon([to(c) for c in hole.coords], fill=0)


def paint(args):
    (level, x, y), out = args
    P = PLAN
    side = 180 / 2 ** level
    west, north = P.flat((x * side - 180, (y + 1) * side - 90))
    wide, high = side * P.mx, side * P.my
    reach = .5 * 2 ** (18 - level)
    here = lambda m: box(west - m, north - high - m, west + wide + m, north + m)
    if not here(EDGE_M).intersects(P.road): return None
    def canvas(k, margin):
        px, py = SIZE * k / wide, SIZE * k / high
        mx, my = math.ceil(margin * px / k) * k, math.ceil(margin * py / k) * k
        img = Image.new("L", (SIZE * k + 2 * mx, SIZE * k + 2 * my))
        return img, ImageDraw.Draw(img), (lambda c: ((c[0] - west) * px + mx - .5, (north - c[1]) * py + my - .5)), (mx, my), px
    def signed(img, px):
        a = np.asarray(img) > 0
        if not a.any(): return np.full(a.shape, -99.0)
        if a.all(): return np.full(a.shape, 99.0)
        return (ndimage.distance_transform_edt(a) - ndimage.distance_transform_edt(~a)) / px
    def crop(f, m, k):
        f = f[m[1]:f.shape[0] - m[1], m[0]:f.shape[1] - m[0]]
        return f.reshape(SIZE, k, SIZE, k).mean((1, 3)) if k > 1 else f
    byte = lambda f, r: np.clip(np.round(127.5 + f / r * 127.5), 0, 255).astype(np.uint8)
    near = here(EDGE_M + 1)
    chan = []
    img, d, to, m, px = canvas(1, EDGE_M + 1)
    fill(d, P.road.intersection(near), to, 255)
    edge = ndimage.gaussian_filter(crop(signed(img, px), m, 1), 1.0)
    for shapes in (P.white, P.yellow):
        img, d, to, m, px = canvas(2, reach)
        for i in TREES[id(shapes)].query(here(reach)): fill(d, shapes[i], to, 255)
        chan.append(crop(signed(img, px), m, 2))
    wear = np.ones((SIZE, SIZE), np.float32)
    for kind, gain, wide_m, blur in (("oil", -.13, .7, .3), ("wheel", .07, .5, .2)):
        img, d, to, m, px = canvas(1, 1)
        for i in TREES["tracks"].query(here(1)):
            line, k = P.tracks[i]
            if k == kind:
                for l in lines_of(line): d.line([to(c) for c in l.coords], fill=255, width=max(1, round(wide_m * px)))
        wear += gain * ndimage.gaussian_filter(crop(np.asarray(img, np.float32) / 255, m, 1), blur * px)
    for i in sorted(TREES["wear"].query(here(0))):
        shape, gain, kind = P.wear[i]
        if kind == "crack" and level < 17: continue
        img, d, to, m, _ = canvas(2, 0)
        b = shape.bounds
        fill(d, shape, to, 255)
        k = crop(np.asarray(img, np.float32) / 255, m, 2)
        wear = wear * (1 - k) + (wear * gain if kind != "cover" else gain) * k
        if kind == "patch" and level == 18:  # the sealed joint round a repair
            img, d, to, m, _ = canvas(2, 0); fill(d, shape.boundary.buffer(.025), to, 255)
            wear *= 1 - .4 * crop(np.asarray(img, np.float32) / 255, m, 2)
    rgba = np.dstack([byte(chan[0], reach), byte(chan[1], reach), byte(edge, EDGE_M), np.clip(np.round(wear * 128), 0, 255).astype(np.uint8)])
    Image.fromarray(rgba, "RGBA").save(out / f"{level}_{x}_{y}.webp", lossless=True, exact=True)
    # The nearest street's direction, on a coarse grid.
    D, pad = 128, 24
    idx = np.zeros((D + 2 * pad, D + 2 * pad), np.int32); img = Image.fromarray(idx, "I"); d = ImageDraw.Draw(img)
    to = lambda c: ((c[0] - west) / wide * D + pad - .5, (north - c[1]) / high * D + pad - .5)
    for i in TREES["roads"].query(here(EDGE_M * 3)):
        r = P.roads[i]
        c = list(r.line.coords)
        whole = math.atan2(c[-1][1] - c[0][1], c[-1][0] - c[0][0])
        for a, b in zip(c, c[1:]):
            h = math.atan2(b[1] - a[1], b[0] - a[0])
            if abs(math.sin(h - whole)) < .06: h = whole
            d.line([to(a), to(b)], fill=1 + round((h % math.pi) / math.pi * 256) % 256)
    v = np.asarray(img)
    near_i = ndimage.distance_transform_edt(v == 0, return_distances=False, return_indices=True) if v.any() else None
    v = v[tuple(near_i)] - 1 if near_i is not None else v
    Image.fromarray(v[pad:-pad, pad:-pad].astype(np.uint8), "L").save(out / f"{level}_{x}_{y}.dir.png")
    return f"{level}_{x}_{y}"


PLAN, TREES = None, {}


def ready(plan):
    global PLAN
    PLAN = plan
    for s in (plan.white, plan.yellow): TREES[id(s)] = STRtree(s)
    TREES["tracks"] = STRtree([l for l, _ in plan.tracks])
    TREES["wear"] = STRtree([s for s, *_ in plan.wear])
    TREES["roads"] = STRtree([r.line for r in plan.roads])


def main():
    data, out, *bounds, lat = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]), *map(float, sys.argv[3:8])
    out.mkdir(parents=True, exist_ok=True)
    plan = Plan(data, bounds, lat); ready(plan)
    print(f"{len(plan.roads)} roads, {len(plan.white)} white, {len(plan.yellow)} yellow marks, {len(plan.objects)} objects; no place for: {plan.unplaced}")
    w, s, e, n = bounds
    jobs = []
    for level in LEVELS:
        k = 2 ** level / 180
        jobs += [((level, x, y), out) for x in range(int((w + 180) * k), int((e + 180) * k) + 1) for y in range(int((s + 90) * k), int((n + 90) * k) + 1)]
    import multiprocessing as mp
    with ProcessPoolExecutor(4, mp_context=mp.get_context("fork")) as pool:
        done = [t for t in pool.map(paint, jobs, chunksize=2) if t]
    stamps = details.layout(data, plan.roads, plan.flat, plan.wide)
    details.raster(out, done, stamps, plan.flat, plan.mx, plan.my)
    objects = [dict(o, lon=plan.w + o.pop("x") / plan.mx, lat=plan.n0 + o.pop("y") / plan.my,
                    # Clockwise from north, in degrees.
                    heading=round((90 - math.degrees(o.pop("heading"))) % 360, 1)) for o in plan.objects]
    objects = [o for o in objects if w <= o["lon"] <= e and s <= o["lat"] <= n]
    # The folder may hold other areas: what lies outside this one stays.
    before = lambda name: json.loads((out / name).read_text()) if (out / name).exists() else []
    kept = [o for o in before("objects.json") if not (w <= o["lon"] <= e and s <= o["lat"] <= n)]
    (out / "objects.json").write_text(json.dumps(kept + objects))
    (out / "index.json").write_text(json.dumps(sorted({*before("index.json"), *done})))
    print(f"{len(done)} of {len(jobs)} tiles, {len(objects)} objects")


if __name__ == "__main__":
    main()
