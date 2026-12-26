"""Transfer survey elevations onto the graded context while preserving its outline."""

from collections import defaultdict
from functools import lru_cache

import numpy as np
import shapely as sh
import triangle
from scipy.spatial import cKDTree

# A corner of the ground this close to the pavement is at its edge. The edge is
# drawn some millimetres beside the fitted one, along which the road is read.
EDGE_M = 0.02


def weights(distance):
    t = np.clip((8.0 - distance) / 6.5, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def cross(a, b):
    return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]


def locate(tri, xy):
    """One candidate triangle per point. Ignore unsupported and degenerate faces."""
    if not len(xy) or not len(tri):
        return np.empty(0, int), np.empty(0, int), np.empty((0, 3))
    bounds = sh.box(*tri[:, :, :2].min(1).T, *tri[:, :, :2].max(1).T)
    ids, faces = sh.STRtree(bounds).query(sh.points(xy))
    p = tri[faces, :, :2]
    u, v = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]
    q = xy[ids] - p[:, 0]
    det = cross(u, v)
    supported = abs(det) > 1.0e-12
    ids, faces, det = ids[supported], faces[supported], det[supported]
    u, v, q = u[supported], v[supported], q[supported]
    a, b = cross(q, v) / det, cross(u, q) / det
    w = np.column_stack([1 - a - b, a, b])
    inside = (w >= -1.0e-8).all(1)
    # Consistent tie-breaking for points precisely on a triangle edge.
    use = np.flatnonzero(inside)
    order = np.lexsort((faces[use], ids[use]))
    take = use[order]
    take = take[np.flatnonzero(np.diff(ids[take], prepend=-1))] if len(take) else take
    return ids[take], faces[take], w[take]


def resample(tri, xy):
    i, j, w = locate(tri, xy)
    h = np.full(len(xy), np.nan)
    h[i] = (tri[j, :, 2] * w).sum(1)
    return h


def perimeter(faces):
    edges = faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    pairs, n = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    if (n > 2).any():
        raise ValueError("Non-manifold ground patch")
    return pairs[n == 1]


def refine(xy, h, indices, points, crease=None):
    """Rebuild the sampled interior, preserving the exact outer edges and all holes.

    Keeping the old interior diagonals would force linear interpolation across
    the fitted break. Never change the boundary with another part or tile.
    """
    old = xy[indices]
    i, j, w = locate(old, points)
    if not len(i):
        return xy, h, indices
    area = cross(old[:, 1] - old[:, 0], old[:, 2] - old[:, 0])
    if not np.all(area < 0):
        raise ValueError("Unexpected ground winding")
    active = np.zeros(len(old), bool)
    active[j] = True
    # A point on a shared diagonal belongs to both triangles. Include the
    # neighbouring face on that edge, even when there are no other samples in it.
    candidates = indices[j]
    opposite = candidates[:, [[1, 2], [2, 0], [0, 1]]]
    edge_len = np.linalg.norm(xy[opposite[:, :, 0]] - xy[opposite[:, :, 1]], axis=-1)
    near_edge = w * (-area[j, None]) <= 0.003 * edge_len
    if near_edge.any():

        def code(pair):
            return pair.min(-1) * len(xy) + pair.max(-1)

        near = code(opposite[near_edge])
        all_edges = indices[:, [[1, 2], [2, 0], [0, 1]]]
        active |= np.isin(code(all_edges), near).any(1)
    if crease is not None and len(crease):
        # A face can hold no sample and still lie across a line of the fit.
        # Left as it is, it leans over the break from the crest to the foot.
        inside = np.zeros(len(points), bool)
        inside[i] = True
        lines = sh.linestrings(points[crease[inside[crease].all(1)]])
        edge = sh.STRtree(sh.linestrings(xy[perimeter(indices)]))
        past = edge.query(lines, predicate="dwithin", distance=0.003)[0]
        lines = np.delete(lines, np.unique(past))
        faces = sh.STRtree(sh.polygons(old))
        active[faces.query(lines, predicate="crosses")[1]] = True
    boundary = perimeter(indices[active])
    # Leave a few quantization units at seams and existing vertices. This
    # applies to the actual perimeter only, never to a discarded diagonal.
    sample = points[i]
    fixed = np.unique(indices[active])
    selected = cKDTree(xy[fixed]).query(sample)[0] > 0.003
    tree = sh.STRtree(sh.linestrings(xy[boundary]))
    at_edge = tree.query(sh.points(sample), predicate="dwithin", distance=0.003)[0]
    selected[at_edge] = False
    if not selected.any():
        return xy, h, indices
    sample = sample[selected]
    base = (h[indices[j[selected]]] * w[selected]).sum(1)
    result = np.vstack((xy, sample))
    lookup = np.r_[fixed, np.arange(len(xy), len(result))]
    # Use the solver's 10 micrometre lattice for the triangulator's predicates.
    # Decimal collinear seam vertices otherwise produce phantom slivers after
    # translation. Keep the original coordinates in the emitted player mesh.
    vertices = np.rint(result[lookup] * 1.0e5)
    if len(np.unique(vertices, axis=0)) != len(vertices):
        raise ValueError("Coincident terrain vertices on the fitted lattice")
    links = np.searchsorted(fixed, boundary)
    if crease is not None and len(crease):
        # Preserve adjacency in the fitted surface. A Delaunay diagonal
        # across a long, narrow wall can otherwise eliminate the crest.
        slot = np.full(len(points), -1, dtype=int)
        slot[i[selected]] = len(fixed) + np.arange(len(sample))
        links_in_patch = slot[crease]
        links_in_patch = links_in_patch[(links_in_patch >= 0).all(1)]
        if len(links_in_patch):
            # A hole or an intervening material boundary wins. We must
            # never insert a vertex on an unmodified neighbouring edge.
            segments = sh.linestrings(result[lookup[links_in_patch]])
            crossed = tree.query(segments, predicate="dwithin", distance=0.003)[0]
            links = np.vstack(
                (links, np.delete(links_in_patch, np.unique(crossed), axis=0))
            )
    mesh = triangle.triangulate({"vertices": vertices, "segments": links}, "pQc")
    if not np.array_equal(mesh["vertices"], vertices):
        raise ValueError("Unexpected TIN vertex change")
    # The constrained mesh covers the convex hull. Keep exactly the original
    # domain, which can have holes and multiple disconnected components.
    faces = lookup[mesh["triangles"]]
    keep, _, _ = locate(old[active], result[faces].mean(1))
    faces = faces[keep][:, [0, 2, 1]]
    if not np.array_equal(perimeter(faces), boundary):
        raise ValueError("Changed boundary of fitted patch")
    if not np.array_equal(np.unique(faces), lookup):
        raise ValueError("Dropped vertex in fitted patch")
    t = result[faces]
    a = cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    if not (a < 0).all() or not np.isclose(
        a.sum(), area[active].sum(), atol=1.0e-6, rtol=1.0e-9
    ):
        raise ValueError("Ground coverage changed")
    return result, np.r_[h, base], np.vstack((indices[~active], faces))


class DeckClearance:
    """Preserve the built road grade where it meets the terrain.

    In open space beneath a high viaduct the wall fit keeps full weight.
    Elsewhere no part of the way from the old height to the new may touch
    the deck. At the foot of a wall only the new height counts: graded
    without the wall that ground reached the deck, and it must leave it.
    """

    def __init__(self, caps):
        self.caps = caps
        self.tree = sh.STRtree(sh.polygons(caps[:, :, :2]))
        g = np.cross(caps[:, 1] - caps[:, 0], caps[:, 2] - caps[:, 0])
        if not np.isfinite(caps).all() or (g[:, 2] <= 0).any():
            raise ValueError("Invalid pavement face")
        self.grade = -g[:, :2] / g[:, 2:]

    def strength(self, xy, old, new, foot):
        """`foot`: which points lie at the low side of a wall."""
        points = sh.points(xy)
        i, j = self.tree.query(points, predicate="dwithin", distance=2.0)
        horizontal = sh.distance(points[i], self.tree.geometries[j])
        a = self.caps[j, 0]
        z = a[:, 2] + ((xy[i] - a[:, :2]) * self.grade[j]).sum(1)
        lo, hi = np.minimum(old, new)[i], np.maximum(old, new)[i]
        hi = np.where(foot[i] & (new[i] < z), new[i], hi)
        vertical = np.maximum(z - hi, lo - z)
        # A half-metre collar keeps coarse triangles from climbing back
        # across the edge. Fade to the ordinary fit over the next 1.5 m.
        gap = np.maximum(horizontal, vertical)
        t = np.clip((gap - 0.5) / 1.5, 0, 1)
        factor = np.ones(len(xy))
        np.minimum.at(factor, i, t * t * (3 - 2 * t))
        return factor


class Surface:
    clearance = None
    blend = 2.0

    def __init__(self, run, label, rule, bodies, track, scope, raised, caps):
        from blocks import blocks
        from field import tiles
        from treatment import recipe

        self.model = recipe(label)
        if caps is not None and len(caps):
            self.clearance = DeckClearance(caps)
        # Use the same ground exclusion as a mapped opening where a wall
        # stands on a bridge. Keep the sealed terrain model intact. Its
        # triangulation and shoulder guides were computed together.
        track = track[~raised[track[:, 0].astype(int)]]
        if bodies:
            with np.load(run / "graphs/plan.npz") as p:
                area = np.isin(p["members"], list(bodies))[p["way"]]
            if self.model["active"][area].any():
                raise ValueError(
                    "Rebuild the ground with physical wall footprints before transfer"
                )
        self.rule = rule
        active = self.model["active"] & ~self.model["elevated"]
        self.guides(self.model["xy"], active, track, scope)
        self.half = self.model["width"][self.stations] / 2
        self.beside = self.model["beside"][self.stations]
        left, right = self.model["ground"][self.stations].mean(1).T
        self.drop = left - right
        self.blocks = [
            (k, sh.box(*lo, *hi)) for tile in tiles for k, lo, hi in blocks(tile)
        ]
        self.regions = sh.STRtree([bounds for k, bounds in self.blocks])
        self.block = lru_cache(6)(self.load_block)
        self.stats = {
            "tiles": 0,
            "vertices": 0,
            "changed": 0,
            "added": 0,
            "noSupport": 0,
            "waterPinned": 0,
            "gradePinned": 0,
            "peak": 0.0,
            "missingByTile": {},
        }

    def guides(self, xy, active, parts, scope):
        """Use the placed wall intervals. Only in-scope cuts are openings.

        Subtract on the original station parameter to avoid slivers when
        clipped subsegments are projected onto a shifted plan.
        """
        retained = defaultdict(list)
        for station, lo, hi in parts[:, :3]:
            i = int(station)
            if active[i]:
                retained[i].append((lo, hi))
        visible, missing, stations = [], [], []
        for i, (a, b) in zip(*scope, strict=True):
            if not active[i]:
                continue
            origin, end = xy[i]
            axis = end - origin
            cursor = a
            for lo, hi in sorted(retained[i]):
                start, stop = max(cursor, lo), min(hi, b)
                if stop <= start:
                    continue
                if start - cursor > 1e-8:
                    missing.append([origin + cursor * axis, origin + start * axis])
                visible.append([origin + start * axis, origin + stop * axis])
                stations.append(i)
                cursor = stop
            if b - cursor > 1e-8:
                missing.append([origin + cursor * axis, origin + b * axis])
        self.lines = sh.STRtree(sh.linestrings(visible) if visible else [])
        self.stations = np.array(stations, int)  # Of each line.
        self.openings = sh.STRtree(sh.linestrings(missing) if missing else [])

    def protect_edges(self, neighbours, portals):
        """Share the pavement, cuts in the ground and shores across tile boundaries.

        The bank sharing an edge may be on another tile. Include every level
        the patch edits so coincident samples always get the same weight.
        A shore is every point of the water, and of the upright faces
        ("skirt") where the land meets the sea outside: these have two
        heights at one plan point, and the sea may have no tile here.
        """
        cuts = [sh.Polygon(ring, holes) for ring, *holes in portals]
        roads = []
        self.shore = set()
        for land in neighbours:
            for part in land:
                if "key" not in part:
                    raise ValueError("Missing ground key. Extract the scene again.")
                if part["node"] == "water" or part["key"] == "skirt":
                    plan = np.reshape(part["positions"], (-1, 3))[:, [0, 2]]
                    self.shore.update(map(tuple, plan))
                if part["key"] != "road:vehicle":
                    continue
                xy = np.reshape(part["positions"], (-1, 3))[:, [0, 2]] * [1, -1]
                faces = np.reshape(part["indices"], (-1, 3))
                roads.extend(sh.polygons(xy[faces]))
        self.roads = sh.STRtree(roads)
        self.grade = sh.STRtree(self.outside_walls(roads)), sh.STRtree(cuts)

    def outside_walls(self, roads):
        """The pavement without what lies inside a wall's body: a road that
        ends on top of a wall reaches past the wall's middle line. Where the
        wall stands back from its line, up the bank, its body reaches there."""
        body = sh.buffer(self.lines.geometries, self.half)  # Round ends close a bend.
        back = np.where(self.beside * self.drop < 0, self.beside, 0)
        strip = sh.buffer(self.lines.geometries, -back, single_sided=True)
        body = sh.union(body, strip)
        roads = np.array(roads, object)
        i, j = sh.STRtree(body).query(roads, predicate="intersects")
        for k in np.unique(i):
            roads[k] = sh.difference(roads[k], sh.union_all(body[j[i == k]]))
        return roads[~sh.is_empty(roads)] if len(roads) else roads

    def at_foot(self, xy):
        """Which points lie at the low side of the wall nearest to them.

        A wall has no sides past its end. At a bend it goes on, and the
        point there is as near to both of its lines.
        """
        foot = np.zeros(len(xy), bool)
        i, j = self.lines.query_nearest(sh.points(xy), max_distance=8.0)
        ends = sh.get_coordinates(self.lines.geometries[j]).reshape(-1, 2, 2)
        way, out = ends[:, 1] - ends[:, 0], xy[i] - ends[:, 0]
        side = np.sign(cross(way, out))
        along = (way * out).sum(1) / (way * way).sum(1)
        beside = ((along >= 0) & (along <= 1)) | (np.bincount(i, minlength=len(xy))[i] > 1)
        np.logical_or.at(foot, i, beside & (-side * self.drop[j] > 1.0))
        return foot

    def grade_weight(self, xy):
        """The fit's weight beside the pavement and the cuts in the ground.

        A road holds the ground on its own side of a wall alone. Past the
        wall the ground is at another level, however near it is in plan.
        The pavement's own points stay with it at every wall, and so do those
        that all but touch it (EDGE_M).
        """
        # Same half-metre collar and fade as a bank meeting a bridge.
        gap = np.full(len(xy), self.blend)
        points = sh.points(xy)
        for faces, walled in zip(self.grade, (True, False), strict=True):
            i, j = faces.query(points, predicate="dwithin", distance=self.blend)
            way = sh.shortest_line(points[i], faces.geometries[j])
            if walled:
                apart = np.unique(self.lines.query(way, predicate="intersects")[0])
                i, way = np.delete(i, apart), np.delete(way, apart)
            np.minimum.at(gap, i, sh.length(way))
        gap[self.roads.query(points, predicate="dwithin", distance=EDGE_M)[0]] = 0
        t = np.clip((gap - 0.5) / (self.blend - 0.5), 0, 1)
        return t * t * (3 - 2 * t)

    def strength(self, xy):
        """Ease back to the underlying grade inside gates and crossings.

        Keep the fitted step at both ends and on any closer active wall.
        """
        distance = self.distance(xy)
        weight = weights(distance)
        if len(self.openings):
            (idx, _), gap = self.openings.query_nearest(
                sh.points(xy), max_distance=8.0, return_distance=True, all_matches=False
            )
            t = np.clip((distance[idx] - gap) / 1.5, 0.0, 1.0)
            weight[idx] *= 1 - t * t * (3 - 2 * t)
        return weight

    def load_block(self, index):
        from surface import unpack_mesh
        from treatment import terrain_mesh

        k = self.blocks[index][0]
        raw = unpack_mesh(k)
        q = terrain_mesh(raw, self.model, self.rule, False)
        if not np.isfinite(q).all():
            raise ValueError("Non-finite fitted terrain on " + k)
        return q, q[:, :, :2].min(1), q[:, :, :2].max(1)

    def near(self, bounds, margin=0.0):
        return bool(
            len(
                self.lines.query(
                    sh.box(*(np.asarray(bounds) * 0.001)),
                    predicate="dwithin",
                    distance=8.0 + margin,
                )
            )
        )

    def distance(self, xy, limit=8.0):
        d = np.full(len(xy), np.inf)
        (idx, _), dist = self.lines.query_nearest(
            sh.points(xy), max_distance=limit, return_distance=True, all_matches=False
        )
        d[idx] = dist
        return d

    def zone(self, rect):
        lo = rect[:2] - 0.002
        hi = rect[2:] + 0.002
        tris = []
        for v in sorted(self.regions.query(sh.box(*lo, *hi))):
            t, a, b = self.block(v)
            keep = ((b >= lo) & (a <= hi)).all(1)
            if keep.any():
                tris.append(t[keep])
        if not tris:
            return np.empty((0, 3, 3))
        return np.concatenate(tris)

    def tile(self, record, land):
        self.stats["tiles"] += 1
        rect = np.asarray(record["rect"], float) * 0.001
        tris = self.zone(rect)
        boost = np.empty((0, 2))
        crease = np.empty((0, 2), dtype=int)
        if record["L"] == 18 and len(tris):
            # Retain the solver's actual samples and both sides of its break.
            u = tris.reshape(-1, 3)
            interior = (
                (u[:, :2] > rect[:2] + 0.035) & (u[:, :2] < rect[2:] - 0.035)
            ).all(1)
            unique, ids = np.unique(u[interior, :2], axis=0, return_inverse=True)
            keep = self.distance(unique, limit=6.0) < 6.0
            nearby = np.flatnonzero(keep)
            keep[nearby] = self.grade_weight(unique[nearby]) > 0
            if keep.any():
                near = cKDTree(unique[keep]).query_pairs(0.003, output_type="ndarray")
                if len(near):
                    keep[np.flatnonzero(keep)[near[:, 1]]] = False
                boost = unique[keep]
                lookup = np.full(len(unique), -1, dtype=int)
                lookup[keep] = np.arange(len(boost))
                vertices = np.full(len(u), -1, dtype=int)
                vertices[interior] = lookup[ids.ravel()]
                e = vertices.reshape(-1, 3)[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
                crease = np.unique(np.sort(e[(e >= 0).all(1)], axis=1), axis=0)
        edits = []
        for p in land:
            if p["node"] != "ground" or p["key"] == "road:vehicle":
                continue
            vertices = np.array(p["positions"], dtype=float).reshape(-1, 3)
            indices = np.array(p["indices"]).reshape(-1, 3)
            xy = vertices[:, [0, 2]] * np.array([1, -1])
            h = vertices[:, 1]
            if (
                len(boost)
                and ((boost >= xy.min(0)) & (boost <= xy.max(0))).all(1).any()
            ):
                xy, h, indices = refine(xy, h, indices, boost, crease)
            weight = self.strength(xy)
            nearby = np.flatnonzero(weight > 0)
            factor = self.grade_weight(xy[nearby])
            weight[nearby] *= factor
            self.stats["gradePinned"] += int((factor == 0).sum())
            if self.shore:
                shore = np.array([(x, -y) in self.shore for x, y in xy])
                self.stats["waterPinned"] += int((shore & (weight > 0)).sum())
                weight[shore] = 0.0
            active = np.flatnonzero(weight > 0)
            if not len(active):
                continue
            z = resample(tris, xy[active])
            valid = np.isfinite(z)
            if not valid.all():
                unknown = self.stats["missingByTile"]
                unknown[record["id"]] = unknown.get(record["id"], 0) + int(
                    (~valid).sum()
                )
                self.stats["noSupport"] += int((~valid).sum())
            take = active[valid]
            new = h.copy()
            delta = weight[take] * (z[valid] - h[take])
            if self.clearance is not None:
                factor = self.clearance.strength(
                    xy[take], h[take], h[take] + delta, self.at_foot(xy[take])
                )
                delta *= factor
            new[take] = np.round(h[take] + delta, 4)
            delta = np.abs(new - h)
            self.stats["vertices"] += len(active)
            self.stats["added"] += len(xy) - len(vertices)
            self.stats["changed"] += int((delta > 0.00005).sum())
            self.stats["peak"] = max(float(delta.max(initial=0)), self.stats["peak"])
            if len(xy) == len(vertices) and not (delta > 0.00005).any():
                continue
            updated = np.column_stack([xy[:, 0], new, -xy[:, 1]])
            edits.append(
                {
                    "part": p["part"],
                    "positions": updated.ravel().tolist(),
                    "indices": indices.ravel().tolist(),
                }
            )
        return edits
