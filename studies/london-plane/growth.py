"""Skeleton of one San Francisco London plane (Platanus x hispanica).

Pure NumPy, no Blender: metres, Z up, the trunk rises from the origin.
`specimen(seed)` returns branches (centre lines and radii), leaves, fruit,
pollard knuckles and pruning wounds. The seed decides everything: the trunk
size (drawn from the city's street tree diameters), the pruning regime
(a crown raised for traffic, or a pollard cut back to knuckles), the crown
envelope, the limb layout and every twig and leaf.
"""
from dataclasses import dataclass, field
from math import pi, sqrt

import numpy as np

UP = np.array([0., 0., 1.])

# San Francisco street inventory, Platanus x hispanica, trunk diameter at
# breast height in inches: p10/25/50/75/90, extended at the top so the old
# avenue and plaza trees (to 40 in) stay reachable.
DBH_QUANTILES = [(0.10, 3.), (0.25, 7.), (0.50, 11.), (0.75, 14.),
                 (0.90, 20.), (0.98, 30.), (1.0, 38.)]
TIP_RADIUS = .0032       # current-year shoot tip, m
PIPE_EXPONENT = 2.35     # radius^e is conserved through a fork
LEAF_SIZE = .2           # blade length in metres at leaf size 1


def unit(v):
    v = np.asarray(v, float)
    if v.ndim == 1:
        return v / max(sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), 1e-12)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def rotate(v, axis, angle):
    """Rotate v about a unit axis (Rodrigues)."""
    axis = unit(axis)
    c, s = np.cos(angle), np.sin(angle)
    return v*c + np.cross(axis, v)*s + axis*np.dot(axis, v)*(1-c)


def perpendicular(d):
    """A horizontal unit vector square to d (d x UP)."""
    h = sqrt(d[0] * d[0] + d[1] * d[1])
    if h < 1e-6:
        n = max(sqrt(d[1] * d[1] + d[2] * d[2]), 1e-12)
        return np.array([0., d[2] / n, -d[1] / n])
    return np.array([d[1] / h, -d[0] / h, 0.])


@dataclass
class Branch:
    points: np.ndarray
    parent: int
    at: int                 # index on the parent where this branch starts
    level: int
    kind: str               # trunk, leader, limb, twig, shoot, stub, arm
    end: str = 'tip'        # tip, cut, knuckle
    radii: np.ndarray = None
    fixed: float = None     # stub radius as a fraction of the parent's
    children: list = field(default_factory=list)


class Crown:
    """Envelope a natural crown grows into: an egg of revolution, squashed,
    turned and offset by the seed, optionally clipped on one side where a
    building face or a neighbour has kept it pruned."""

    def __init__(self, base, top, radius, aspect, yaw, offset, peak, fullness, clip, floor=.28):
        self.base, self.top, self.radius = base, top, radius
        self.aspect, self.yaw, self.offset = aspect, yaw, np.asarray(offset, float)
        self.peak, self.fullness, self.clip = peak, fullness, clip
        self.bottom = floor     # how broad the pruned, flat underside is
        # Low-frequency lumps around and up the crown, so its outline is
        # billowing rather than topiary: (amplitude, lobes, z-waves, phase).
        g = np.random.default_rng(int(abs(yaw) * 1e6) % 2**32)
        self.lumps = [(g.uniform(.06, .12), k, g.uniform(.5, 1.5), g.uniform(0, 2 * pi), g.uniform(0, 2 * pi))
                      for k in (2, 3, 4, 6)]
        # Bites out of the outer shell, where a limb was lost or shaded out:
        # the sky shows through the dome there.
        self.holes = np.zeros((0, 4))

    def local(self, p):
        p = np.atleast_2d(p)
        x, y = p[:, 0] - self.offset[0], p[:, 1] - self.offset[1]
        c, s = np.cos(self.yaw), np.sin(self.yaw)
        return x*c + y*s, (y*c - x*s) / self.aspect

    def profile(self, z):
        t = (np.asarray(z, float) - self.base) / (self.top - self.base)
        # The underside is cut nearly flat by clearance pruning: the profile
        # starts part way up an egg, then rounds over to the top.
        u = self.bottom + (1 - self.bottom) * np.clip(t, 0, 1)
        r = np.sin(pi * u ** self.peak) ** self.fullness
        r = np.where(t < 0, r * np.clip(1 + t / .06, 0, 1), r)
        return np.where(t > 1, 0., r) * self.radius

    def s(self, p):
        """Normalised distance: below 1 inside the crown."""
        p = np.atleast_2d(p)
        x, y = self.local(p)
        rho = np.hypot(x, y)
        r = self.profile(p[:, 2])
        a = np.arctan2(y, x)
        zt = (p[:, 2] - self.base) / (self.top - self.base) * 2 * pi
        r = r * (1 + sum(amp * np.sin(k * a + ph) * np.cos(zk * zt + pz) for amp, k, zk, ph, pz in self.lumps))
        s = np.where(r < 1e-4, 9., rho / np.maximum(r, 1e-6))
        if self.clip is not None:
            edge = self.clip * (1 + .08 * np.sin(3.1 * y / max(self.radius, 1) + 1.7 * p[:, 2]))
            s = np.where(x > edge, np.maximum(s, 1 + (x - edge)), s)
        for cx, cy, cz, cr in self.holes:
            d = np.sqrt((p[:, 0] - cx) ** 2 + (p[:, 1] - cy) ** 2 + (p[:, 2] - cz) ** 2)
            s = np.where(d < cr, np.maximum(s, 1.2 + (cr - d)), s)
        return s

    def exit(self, p, d, reach):
        """Distance along a ray from p before it leaves the crown."""
        t = np.arange(.06, reach, .06)
        if len(t) == 0:
            return 0.
        out = self.s(p + t[:, None] * d) > 1
        return float(t[np.argmax(out)]) if out.any() else float(reach)

    def outward(self, p):
        x = p[:2] - self.offset
        return unit(np.r_[x, 0.]) if np.hypot(*x) > 1e-6 else np.zeros(3)


class Clumps:
    """A plane carries its foliage as separate cumulus masses at the ends
    of big, crooked limbs, with sky and wood showing between them. Each
    mass is a lumpy dome over a flatter underside. Together they stand in
    for the habit's envelope wherever shoots are steered and gaps filled;
    the envelope only decides where the masses sit."""

    def __init__(self, crown, centres, across, up, down, rng):
        self.envelope = crown
        self.c = np.asarray(centres, float)
        self.a, self.up, self.down = (np.asarray(v, float) for v in (across, up, down))
        k = len(self.c)
        self.lump = [(rng.uniform(.06, .16, k), int(n), rng.uniform(0, 2 * pi, k)) for n in (2, 3, 5)]
        self.radius, self.aspect, self.offset = crown.radius, crown.aspect, crown.offset
        self.base = min(crown.base, float((self.c[:, 2] - self.down).min()))
        self.top = max(crown.top, float((self.c[:, 2] + self.up).max()))

    def each(self, p):
        d = np.atleast_2d(p)[:, None, :] - self.c[None]
        h = np.hypot(d[..., 0], d[..., 1])
        ang = np.arctan2(d[..., 1], d[..., 0])
        lump = 1 + sum(amp * np.sin(n * ang + ph) for amp, n, ph in self.lump)
        b = np.where(d[..., 2] > 0, self.up, self.down)
        return np.sqrt((h / (self.a * lump)) ** 2 + (d[..., 2] / b) ** 2)

    def s(self, p):
        p = np.atleast_2d(p)
        s = self.each(p).min(1)
        crown = self.envelope
        if crown.clip is not None:
            x, y = crown.local(p)
            edge = crown.clip * (1 + .08 * np.sin(3.1 * y / max(crown.radius, 1) + 1.7 * p[:, 2]))
            s = np.where(x > edge, np.maximum(s, 1 + (x - edge)), s)
        return s

    exit = Crown.exit

    def outward(self, p):
        j = int(np.argmin(self.each(p)[0]))
        return unit(p - self.c[j])


def quantile_dbh(u):
    q, v = zip(*DBH_QUANTILES)
    return float(np.interp(u, q, v))


class Grower:
    def __init__(self, seed, dbh_in=None, regime=None):
        self.seed = seed
        self.rng = np.random.default_rng(np.random.SeedSequence([seed, 1951]))
        r = self.rng
        drawn = quantile_dbh(r.uniform(.24, .985))
        self.dbh_in = float(dbh_in) if dbh_in is not None else drawn
        self.dbh = self.dbh_in * .0254
        chance = .2 + .25 * np.clip((self.dbh_in - 8) / 14, 0, 1)
        drawn_regime = 'pollard' if r.random() < chance else 'natural'
        # Pollarding is kept up on plaza, avenue and park trees and on
        # residential blocks; more often the older the tree.
        self.regime = regime or drawn_regime
        self.branches = []
        self.leaves = []      # (position, shoot direction, node index, size, vigour)
        self.fruit = []       # (position, hanging direction, count)
        self.knuckles = []    # branch indices that end in a pollard head
        self.crown = None
        self.plaza = False    # a pollard in plaza paving, not a sidewalk well
        self.notes = {}
        # Tree well and curb: the well grows with the trunk so the root flare
        # stays inside it; pollards stand in plaza paving.
        need = self.dbh * 1.75 + .25
        wells = [w for w in (.9, 1., 1.2, 1.5, 1.8) if w >= need] or [1.8]
        self.well = float(wells[0] if len(wells) == 1 or r.random() < .6 else wells[1])
        self.curb = max(.75, self.well / 2 + .2)
        self.lane = self.curb + 2.4      # parking lane, then the travel lane
        self.clear_walk, self.clear_street = 2.6, 4.4

    # -- geometry helpers ------------------------------------------------
    def add(self, points, parent, at, level, kind, **kw):
        b = Branch(np.asarray(points, float), parent, at, level, kind, **kw)
        self.branches.append(b)
        index = len(self.branches) - 1
        if parent >= 0:
            self.branches[parent].children.append(index)
        return index

    def clear_at(self, p):
        """Height the crown is kept above (San Francisco Public Works): 8 ft
        over the sidewalk and the parking lane, 14 ft over the travel lane
        from 2.4 m out from the curb, with a little to spare."""
        p = np.atleast_2d(p)
        t = np.clip((p[:, 1] - (self.lane - .5)) / .5, 0, 1)
        t = t * t * (3 - 2 * t)
        return self.clear_walk + (self.clear_street - self.clear_walk) * t

    def floor(self, q):
        return float(self.clear_at(q)[0]) + .1

    def path(self, start, direction, length, step, up=0., sag=0., wiggle=.0,
             zigzag=0., crown=None, steer=0., floor=False):
        """A branch centre line. `up` turns shoots towards the light; `sag`
        bends by the weight of what lies beyond, strongest near the base."""
        r = self.rng
        n = max(2, int(np.ceil(length / step)))
        ds = length / n
        d = unit(direction)
        pts = [np.asarray(start, float)]
        for i in range(n):
            frac = i / n
            d = d + UP * ds * (up - sag * (1 - frac) ** 1.5)
            d = d + r.normal(0, wiggle, 3) * sqrt(ds)
            if zigzag:
                # Plane shoots are sympodial: each node kinks the other way.
                d = d + perpendicular(d) * zigzag * (1 if i % 2 else -1)
            d = unit(d)
            q = pts[-1] + d * ds
            if crown is not None and steer and crown.s(q)[0] > .93:
                o = crown.outward(q)
                d = unit(d - steer * max(0., np.dot(d, o)) * o
                         - steer * .5 * max(0., d[2]) * UP * (q[2] > crown.top - .8))
                q = pts[-1] + d * ds
            if floor:
                fl = self.floor(q)
                if q[2] < fl and d[2] < .1:
                    # Kept off the sidewalk and the street by pruning: the
                    # shoot turns up where its lower side shoots were taken off.
                    d = unit(d + UP * (.1 - d[2] + (fl - q[2]) / ds * .5))
                    q = pts[-1] + d * ds
            pts.append(q)
        return np.array(pts)

    def arch(self, start, aim, length, lift=.4, sag=0., step=.12, wiggle=.035, crook=0.):
        """A limb from `start` to a point `length` along `aim`: it leaves
        steeper than its chord (`lift`), bows down under its own weight
        (`sag`) and its tip turns up to the light."""
        r = self.rng
        start = np.asarray(start, float)
        end = start + aim * length
        side = perpendicular(aim)
        d0 = unit(aim + UP * lift)
        d1 = unit(aim + UP * (.25 + .2 * r.random()))
        n = max(3, int(np.ceil(length / step)))
        t = np.linspace(0, 1, n + 1)[:, None]
        p1 = start + d0 * length * .38 - UP * sag * length
        p2 = end - d1 * length * .3 - UP * sag * length * .6
        pts = ((1 - t) ** 3 * start + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * end)
        w = np.sin(pi * t) * length
        phase = r.uniform(0, 2 * pi, 2)
        pts += w * wiggle * (np.sin(2.3 * pi * t + phase[0]) * side + np.sin(3.1 * pi * t + phase[1]) * np.cross(side, aim))
        if crook:
            # Plane limbs are sympodial: every few years the lead bud dies
            # and a side bud takes over, so old limbs go in elbows.
            m = max(1, int(length / r.uniform(.7, 1.4)))
            knots = np.r_[0, np.sort(r.uniform(.12, .88, m)), 1]
            offs = r.normal(0, 1, (m + 2, 2)) * crook * length / sqrt(m + 1)
            offs[0] = offs[-1] = 0
            pts += (np.interp(t[:, 0], knots, offs[:, 0])[:, None] * side
                    + np.interp(t[:, 0], knots, offs[:, 1])[:, None] * np.cross(side, aim))
        # Lifted, never kinked, where it would hang into the clearance.
        lift_by = np.maximum.accumulate(np.maximum(0, self.clear_at(pts) + .2 - pts[:, 2]) * (t[:, 0] > .05))
        pts[:, 2] += lift_by
        return pts

    @staticmethod
    def direction(axis, reference, azimuth, angle):
        """Unit vector leaving `axis` at `angle`, turned `azimuth` about it."""
        reference = unit(reference - np.dot(reference, axis) * axis)
        side = rotate(reference, axis, azimuth)
        return unit(axis * np.cos(angle) + side * np.sin(angle))

    # -- natural, crown-raised street tree ---------------------------------
    def natural(self):
        r, dbh = self.rng, self.dbh * 100
        young = dbh < 24
        height = (1.8 + 19. * (1 - np.exp(-dbh / 45))) * r.uniform(.88, 1.1)
        # Habit: broad dome, upright oval (mostly young trees), low and
        # spreading (old trees), or lopsided where a building or a neighbour
        # has kept one side cut back. The habit sets the envelope and the
        # skeleton: where the trunk forks, how many limbs leave it and how
        # steeply.
        # Nursery stock comes with a central leader, and young street trees
        # mostly keep it (pyramidal when young); with age most lose it to a
        # low fork, though upright cultivars ('Columbia', 'Yarwood') and
        # some old trees keep one.
        excurrent = r.random() < float(np.interp(dbh, [15, 25, 40, 60], [.85, .65, .25, .12]))
        habits = ['dome', 'oval', 'spreading', 'lopsided']
        weights = [.36, .34 if young else .12, 0. if young else .26, .3]
        habit = str(r.choice(habits, p=np.array(weights) / sum(weights)))
        if excurrent and dbh < 30 and r.random() < .7:
            habit = 'pyramidal'
        ratio, peak, fullness = {
            'pyramidal': (r.uniform(.55, .7), r.uniform(1.5, 1.85), r.uniform(.7, .9)),
            # (spread / height, how high the widest point sits, how round the top is)
            'dome': (r.uniform(.82, 1.), r.uniform(1.05, 1.3), r.uniform(.42, .58)),
            'oval': (r.uniform(.6, .74), r.uniform(1.2, 1.45), r.uniform(.55, .75)),
            'spreading': (r.uniform(.98, 1.12), r.uniform(.85, 1.05), r.uniform(.36, .48)),
            'lopsided': (r.uniform(.72, .95), r.uniform(.95, 1.25), r.uniform(.42, .62))}[habit]
        if habit == 'spreading':
            height *= r.uniform(.78, .9)     # open grown: broader than tall
        width = min(height * ratio, r.uniform(13.5, 15.5))
        clear = float(np.clip(r.uniform(2.55, 3.1) + .015 * (dbh - 25), 2.6, 3.6))
        self.clear_walk = clear
        self.clear_street = r.uniform(4.4, 4.85)
        yaw = r.uniform(0, 2 * pi)
        # Street trees lean out over the roadway towards the light; old
        # ones lean further, and a lopsided crown leans away from its wall.
        tilt = np.radians(r.uniform(0, 3.5) if young else r.uniform(1.5, 9.))
        az = pi / 2 + r.normal(0, .5) if r.random() < .55 else r.uniform(0, 2 * pi)
        clip = None
        if habit == 'lopsided':
            clip = width / 2 * r.uniform(.45, .7)
            az = yaw + pi + r.normal(0, .4)
            tilt += np.radians(r.uniform(2, 6))
        elif r.random() < .2:
            clip = width / 2 * r.uniform(.62, .82)
        lean = np.r_[np.cos(az), np.sin(az), 0.] * np.tan(tilt)
        crown = Crown(base=clear + r.uniform(0., .35), top=height, radius=width / 2,
                      aspect=r.uniform(.86, 1.08), yaw=yaw,
                      offset=lean[:2] * height * .45, peak=peak,
                      fullness=fullness, clip=clip, floor=r.uniform(.12, .26))
        lumpy = r.uniform(.6, 1.5)
        crown.lumps = [(a * lumpy, k, zk, ph, pz) for a, k, zk, ph, pz in crown.lumps]

        # Trunk: nursery stock is straight; old trees lean and sweep. Most
        # fork low into two to five big limbs not far above the clearance;
        # young trees may still keep their nursery leader.
        if excurrent:
            top = height * r.uniform(.72, .85)
        else:
            # The fork stands just above the clearance, so the limbs leave
            # it already clear of the sidewalk.
            low = {'spreading': (.05, .4), 'dome': (.05, .8), 'lopsided': (.05, .9), 'oval': (.2, 1.2)}[habit]
            top = float(min(clear + r.uniform(*low), max(clear + .05, height * .5)))
        trunk_dir = unit(UP + lean)
        n = max(3, int(np.ceil((top + .35) / .2)))
        t = np.linspace(0, 1, n + 1)
        trunk = np.array([0., 0., -.35]) + t[:, None] * (top + .35) * trunk_dir
        side = rotate(perpendicular(trunk_dir), trunk_dir, r.uniform(0, 2 * pi))
        other = np.cross(trunk_dir, side)
        sweep = (top + .35) * (r.uniform(0, .01) if young else r.uniform(.012, .035))
        f, ph = r.uniform(.6, 1.4, 2) * [1, 1.8], r.uniform(0, 2 * pi, 2)
        rise = np.clip(trunk[:, 2], 0, None) / top
        trunk += sweep * rise[:, None] * (np.sin(pi * f[0] * t + ph[0])[:, None] * side
                                         + .5 * np.sin(pi * f[1] * t + ph[1])[:, None] * other)
        trunk += r.normal(0, .004, trunk.shape) * rise[:, None]
        t0 = self.add(trunk, -1, 0, 0, 'trunk')

        # Foliage masses: lumpy domes packed into the shell of the envelope,
        # a few deeper inside, with gaps between them, all above the
        # clearance.
        # Old trees carry fewer, larger masses with deeper gaps between.
        R = crown.radius
        old = float(np.clip((dbh - 35) / 30, 0, 1))
        across = float(np.clip(R * r.uniform(.24, .36) * (1 + .18 * old), .75, 2.9))
        packing = r.uniform(.58, .75) + .06 * old
        centre = np.r_[crown.offset, crown.base + .4 * (crown.top - crown.base)]
        P = np.c_[crown.offset + r.uniform(-1.1 * R, 1.1 * R, (4000, 2)), r.uniform(crown.base, crown.top, 4000)]
        P = P[crown.s(P) < .92]
        C, A, U, D = [], [], [], []
        for p in P:
            a = across * r.uniform(.75, 1.25)
            down = a * r.uniform(.5, .7)
            if p[2] - down < self.clear_at(p)[0] + .25:
                continue
            if crown.s(p + unit(p - centre) * a * .95)[0] < .9 and r.random() > .1:
                continue
            if C and (np.linalg.norm(np.array(C) - p, axis=1) < packing * (np.array(A) + a)).any():
                continue
            C.append(p)
            A.append(a)
            U.append(a * r.uniform(.8, 1.05))
            D.append(down)
        if len(C) < 2:
            raise RuntimeError(f'seed {self.seed}: only {len(C)} foliage masses fit the crown')
        clumps = Clumps(crown, C, A, U, D, r)
        C, A, U = clumps.c, clumps.a, clumps.up
        self.notes.update(habit=habit, height_m=round(height, 2), crown_width_m=round(width, 2),
                          clear_trunk_m=round(clear, 2), street_clearance_m=round(self.clear_street, 2),
                          crown_base_m=round(crown.base, 2), central_leader=bool(excurrent),
                          fork_m=round(float(top), 2), lean_deg=round(float(np.degrees(tilt)), 1),
                          foliage_masses=len(C), pruned_side=clip is not None)

        # Limbs: from the fork, two to five big limbs, each heading for a
        # group of masses next to each other around the trunk; each forks
        # again towards smaller groups until one limb ends in each mass.
        # A leader instead carries one scaffold to each mass.
        def reach(parent, at, idx, depth):
            start = self.branches[parent].points[at]
            goal = C[idx].mean(0)
            if goal[1] > self.lane > start[1]:
                u = (self.lane - start[1]) / (goal[1] - start[1])
                if start[2] + u * (goal[2] - start[2]) < self.clear_street + .3:
                    # A limb out over the roadway climbs steeply first and
                    # elbows out above the traffic lane.
                    h = goal[:2] - start[:2]
                    f = float(np.clip((self.lane - .4 - start[1]) / max(h[1], 1e-6), 0, .8))
                    way = np.r_[start[:2] + h * f, self.clear_street + r.uniform(.35, .7)]
                    v = way - start
                    length = float(np.linalg.norm(v))
                    path = self.arch(start, v / length, length, lift=r.uniform(.05, .2), step=.15,
                                     wiggle=r.uniform(.03, .06), crook=r.uniform(.03, .07))
                    reach(self.add(path, parent, at, 1, 'limb'), len(path) - 1, idx, depth)
                    return
            if len(idx) == 1:
                k = idx[0]
                out = unit(np.r_[C[k][:2] - start[:2], 0.] + 1e-6)
                target = C[k] + out * A[k] * r.uniform(.15, .45) + UP * U[k] * r.uniform(0, .3)
            else:
                w = A[idx] ** 2
                target = start + ((C[idx] * w[:, None]).sum(0) / w.sum() - start) * r.uniform(.35, .6)
            v = target - start
            length = float(np.linalg.norm(v))
            if length < .25:
                return
            aim = v / length
            if parent == t0 and at < len(trunk) - 1 and not excurrent:
                # A limb leaving below the fork leaves at an angle; one aimed
                # up along the trunk would run beside it like a second stem,
                # so it leaves from the fork itself.
                axis = unit(trunk[-1] - trunk[at])
                if np.degrees(np.arccos(np.clip(aim @ axis, -1, 1))) < 50:
                    reach(parent, len(trunk) - 1, idx, depth)
                    return
            path = self.arch(start, aim, length, lift=r.uniform(.08, .35), sag=r.uniform(0, .1),
                             step=.15, wiggle=r.uniform(.03, .07), crook=r.uniform(.04, .1))
            bi = self.add(path, parent, at, 1, 'limb')
            if len(idx) > 1:
                parts = 3 if len(idx) >= 6 and r.random() < .5 else 2
                for g in self.split(C, idx, path[-1], aim, parts):
                    j = len(path) - 1 - int(r.integers(0, min(4, len(path) // 3) + 1))
                    reach(bi, j, g, depth + 1)

        if excurrent:
            # Nursery-trained: scaffolds spaced up the leader, each leaving
            # below its own mass, never a whorl of them at one height.
            side = [k for k in range(len(C)) if np.hypot(*C[k][:2]) >= A[k] * .6]   # others: the leader runs into them
            # Eight to sixteen scaffolds, each serving a group of
            # neighbouring masses.
            groups = self.cluster(C[side] * [1, 1, 1.5], int(np.clip(len(side) // 3, min(8, len(side)), 16)))
            want = []
            for g in groups:
                idx = np.array(side)[g]
                h = float(np.hypot(*C[idx][:, :2].mean(0)))
                want.append((C[idx][:, 2].min() - h * np.tan(np.radians(r.uniform(30, 55))), C[idx][:, 2].min(), idx))
            lo_z, hi_z = crown.base - .3, top - .2
            slots = np.arange(lo_z, hi_z + 1e-6, .25) if hi_z > lo_z else np.array([hi_z])
            cap = max(1, int(np.ceil(len(want) / len(slots))))
            used = np.zeros(len(slots), int)
            for z, below, idx in sorted(want, key=lambda w: w[0]):
                ok = (used < cap) & (slots <= max(below - .2, lo_z))
                j = int(np.argmin(np.where(ok, abs(slots - z), np.inf))) if ok.any() else \
                    int(np.argmin(abs(slots - min(z, below - .2))))
                used[j] += 1
                i = int(np.argmin(abs(trunk[:, 2] - slots[j])))
                reach(t0, i, idx, 1)
        else:
            majors = {'spreading': [3, 4, 4, 5], 'dome': [2, 3, 3, 4, 4], 'lopsided': [2, 2, 3],
                      'oval': [2, 2, 3]}[habit]
            parts = min(len(C), int(r.choice(majors)) + int(dbh > 55))
            for g in self.split(C, np.arange(len(C)), trunk[-1], trunk_dir, parts):
                # Limbs leave around the fork, never below the clearance.
                i = len(trunk) - 1 - int(r.integers(0, 3))
                while i < len(trunk) - 1 and trunk[i, 2] < self.clear_at(trunk[i])[0] + .1:
                    i += 1
                reach(t0, i, g, 1)

        # Twigs and leaves fill each mass from the limbs that run into it.
        self.crown = clumps
        for bi in [i for i, b in enumerate(self.branches) if b.kind == 'limb']:
            self.laterals(bi, 2)
        if excurrent:
            self.laterals(t0, 3, start=.6)
        self.raise_crown()
        self.fill(chance=r.uniform(.6, .95))
        # Nothing pokes out of a mass: stray shoots end inside it, as the
        # tree's own shading and the pruner keep them.
        self.cut_where(lambda P: (clumps.s(P) > 1.15) & (P[:, 2] > crown.base + .5),
                       minlevel=2, kinds=('stub',), end='tip')
        # The fill grows after the first pass, so the clearances are
        # enforced again on everything it added.
        self.raise_crown()
        trunk = self.branches[0].points
        for k in range(int(r.integers(2, 6) + dbh // 20)):
            z = r.uniform(.9, min(clear + .2, top - .3))
            i = int(np.argmin(abs(trunk[:, 2] - z)))
            d = self.direction(UP, np.array([1., 0, 0]), r.uniform(0, 2 * pi),
                               np.radians(r.uniform(55, 85)))
            stub = self.path(trunk[i], d, r.uniform(.0, .05) + .03, .02)
            self.add(stub, 0, i, 1, 'stub', end='cut', fixed=r.uniform(.25, .5))

    def cluster(self, X, n):
        """Deterministic k-means: n groups of the rows of X (lists of row
        indices, none empty)."""
        n = max(1, min(n, len(X)))
        order = np.argsort(X[:, 2])
        centres = X[order[np.linspace(0, len(X) - 1, n).round().astype(int)]].astype(float)
        for _ in range(20):
            lab = np.argmin(((X[:, None] - centres[None]) ** 2).sum(2), 1)
            for c in range(n):
                if (lab == c).any():
                    centres[c] = X[lab == c].mean(0)
        return [np.flatnonzero(lab == c) for c in range(n) if (lab == c).any()]

    @staticmethod
    def split(C, idx, origin, axis, parts):
        """Group masses by their bearing around `axis` from `origin`: cut
        the circle at its widest empty arcs."""
        if len(idx) <= parts:
            return [np.array([k]) for k in idx]
        v = C[idx] - origin
        v = v - np.outer(v @ axis, axis)
        ref = perpendicular(axis)
        ang = np.arctan2(v @ np.cross(axis, ref), v @ ref)
        order = np.argsort(ang)
        a = ang[order]
        gaps = np.diff(np.r_[a, a[0] + 2 * pi])
        cuts = np.sort(np.argsort(gaps)[-parts:])
        rolled = np.roll(order, -(cuts[-1] + 1))
        bounds = np.r_[0, (cuts[:-1] - cuts[-1] - 1) % len(idx) + 1]
        bounds = np.sort(bounds)
        return [idx[g] for g in np.split(rolled, bounds[1:])]

    def laterals(self, bi, level, start=None):
        r, crown = self.rng, self.crown
        pts = self.branches[bi].points
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        length = arc[-1]
        if level >= 5 or length < .12:
            self.leafy(bi)
            return
        spacing = {2: (.22, .38), 3: (.14, .25), 4: (.08, .15)}[level]
        first = start if start is not None else {2: .18, 3: .1, 4: .05}[level]
        s = length * first + r.uniform(0, spacing[0])
        flip = 1
        while s < length - .04:
            i = int(np.clip(np.searchsorted(arc, s), 1, len(pts) - 1))
            p = pts[i]
            axis = unit(pts[i] - pts[i - 1])
            flip = -flip
            # Alternate left and right, rolled towards the upper side.
            upper = unit(UP - np.dot(UP, axis) * axis + 1e-6 * perpendicular(axis))
            roll = flip * (pi / 2 - .35) + r.normal(0, .5)
            angle = np.radians(r.uniform(32, 58))
            d = self.direction(axis, upper, roll, angle)
            d = unit(d + UP * .25 * (level <= 3))
            remaining = length - s
            depth = crown.s(p)[0]
            if level == 4:
                want = r.uniform(.1, .38) * (1.1 - .5 * s / length)
            else:
                cap = {2: 6., 3: 1.6}[level]
                want = min(crown.exit(p, unit(d + UP * .1), cap) * r.uniform(.72, .96),
                           max(remaining * 1.2, .5))
            # The deep shade at the heart of the crown sheds small shoots.
            shade = level >= 4 and depth < r.uniform(.05, .25)
            lost = r.random() < {2: .06, 3: .1, 4: .1}[level]
            if want > {2: .45, 3: .18, 4: .07}[level] and not shade and not lost:
                path = self.path(p, d, want, {2: .14, 3: .09, 4: .045}[level],
                                 up={2: .12, 3: .3, 4: .6}[level],
                                 sag={2: .2, 3: .1, 4: 0}[level] * min(1, want),
                                 wiggle={2: .1, 3: .14, 4: .1}[level],
                                 zigzag=.22 if level == 4 else 0.,
                                 crown=crown, steer=.6 if level < 4 else 0.,
                                 floor=level < 4)
                ci = self.add(path, bi, i, level, 'shoot' if level == 4 else 'twig')
                self.laterals(ci, level + 1)
            s += r.uniform(*spacing)
        # Short leafy spurs along the outer, lit part of older wood, so the
        # foliage reaches back along the limbs instead of tufting at the tips.
        if level >= 2:
            s = length * (.35 if level == 2 else .2)
            while s < length - .03:
                i = int(np.clip(np.searchsorted(arc, s), 1, len(pts) - 1))
                p = pts[i]
                if r.uniform(.25, .5) < crown.s(p)[0] < 1. and p[2] > self.floor(p):
                    axis = unit(pts[i] - pts[i - 1])
                    d = self.direction(axis, perpendicular(axis), r.uniform(0, 2 * pi), np.radians(r.uniform(35, 70)))
                    d = unit(d + UP * .6)
                    spur = self.path(p, d, r.uniform(.05, .2), .03, up=.5, wiggle=.15, zigzag=.15)
                    si = self.add(spur, bi, i, 5, 'shoot')
                    self.leafy(si, tail=1., size=r.uniform(.8, 1.))
                s += r.uniform(.1, .2) if level > 2 else r.uniform(.14, .26)
        self.leafy(bi, tail=.7 if level >= 3 else .0)

    def leafy(self, bi, tail=1.0, size=1.0, vigour=0.):
        """Leaves at the nodes of the last `tail` fraction of a branch. Each
        leaf remembers its branch and segment, so cuts take their leaves."""
        if tail <= 0:
            return
        r = self.rng
        pts = self.branches[bi].points
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        node = r.uniform(.04, .07) * (1 + vigour)
        begin = arc[-1] * (1 - tail)
        s = begin + node * r.uniform(.2, 1)
        k = int(r.integers(0, 5))
        shoot = r.lognormal(0, .1)      # a shoot's leaves share its vigour
        while s <= arc[-1] + 1e-6:
            i = int(np.clip(np.searchsorted(arc, s), 1, len(pts) - 1))
            u = (s - arc[i - 1]) / max(arc[i] - arc[i - 1], 1e-9)
            p = pts[i - 1] + (pts[i] - pts[i - 1]) * min(u, 1)
            axis = unit(pts[i] - pts[i - 1])
            # Leaves shrink towards the tip of each shoot; the first are small too.
            along = (s - begin) / max(arc[-1] - begin, 1e-6)
            grade = .62 + .5 * np.sin(pi * np.clip(.15 + .8 * along, 0, 1)) - .18 * along
            self.leaves.append((p, axis, k, size * shoot * grade * r.lognormal(0, .13), vigour, bi, i))
            if r.random() < .016 * (1 - vigour) and along > .2:
                self.fruit.append((p, int(r.choice([1, 2, 2, 2, 3])), bi, i))
            k += 1
            s += node * r.uniform(.75, 1.3)

    # -- pruning ----------------------------------------------------------------
    def cut_where(self, inside, minlevel=1, kinds=('trunk', 'stub', 'arm'), end=None):
        """Cut every branch back to just before the first point where
        `inside(points)` holds; what grew beyond goes with it."""
        keep = np.ones(len(self.branches), bool)
        for bi, b in enumerate(self.branches):
            if b.kind in kinds or b.level < minlevel:
                continue
            if b.parent >= 0 and not keep[b.parent]:
                keep[bi] = False
                continue
            hit = np.flatnonzero(inside(b.points[1:])) + 1
            if len(hit):
                i = int(hit[0])
                if i < 2:
                    keep[bi] = False
                    continue
                b.points = b.points[:i]
                b.end = end or ('cut' if b.level <= 3 else 'tip')
        self.prune(keep)

    def raise_crown(self):
        """Cut back anything that hangs into the clearance over the sidewalk
        and the street, and drop leaves that would."""
        self.cut_where(lambda P: P[:, 2] < self.clear_at(P) - .05)
        self.leaves = [l for l in self.leaves if l[0][2] > self.clear_at(l[0])[0] + .15]
        self.fruit = [f for f in self.fruit if f[0][2] > self.clear_at(f[0])[0] + .2]

    def prune(self, keep):
        """Drop branches not kept (and their descendants, and any that now
        start beyond their parent's cut end), with their leaves and fruit."""
        for bi, b in enumerate(self.branches):
            if b.parent >= 0 and (not keep[b.parent] or b.at >= len(self.branches[b.parent].points)):
                keep[bi] = False
        index = np.cumsum(keep) - 1
        alive = lambda bi, i: keep[bi] and i < len(self.branches[bi].points)
        self.leaves = [l[:5] + (int(index[l[5]]), l[6]) for l in self.leaves if alive(l[5], l[6])]
        self.fruit = [f[:2] + (int(index[f[2]]), f[3]) for f in self.fruit if alive(f[2], f[3])]
        kept = []
        for bi, b in enumerate(self.branches):
            if not keep[bi]:
                continue
            b.parent = int(index[b.parent]) if b.parent >= 0 else -1
            b.children = [int(index[c]) for c in b.children if keep[c]]
            kept.append(b)
        self.branches = kept
        self.knuckles = [int(index[k]) for k in self.knuckles if keep[k]]

    # -- filling the crown -------------------------------------------------------
    def fill(self, cell=.5, chance=.9, reach=3.2):
        """A plane crown is one continuous dome of leaves. Look for empty
        cells in its outer shell and grow a shoot into each from the nearest
        wood, nearest first in random order, until the shell is closed."""
        r, crown = self.rng, self.crown
        R = crown.radius * 1.15
        lo = np.r_[crown.offset - R, crown.base]
        hi = np.r_[crown.offset + R, crown.top]
        axes = [np.arange(lo[k] + cell / 2, hi[k], cell) for k in range(3)]
        C = np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)
        C = C + r.uniform(-.3, .3, C.shape) * cell
        s = crown.s(C)
        C = C[(s > .5) & (s < .97) & (C[:, 2] > self.clear_at(C) + .35)]
        key = lambda P: [tuple(k) for k in np.floor((np.atleast_2d(P) - lo) / cell).astype(int)]
        occupied = set(key(np.array([l[0] for l in self.leaves]))) if self.leaves else set()
        W, owner, at = [], [], []
        for bi, b in enumerate(self.branches):
            if b.kind in ('stub', 'shoot') or b.level > 3:
                continue
            ok = b.points[:, 2] > self.clear_at(b.points) + .15
            if b.kind == 'trunk':
                ok &= b.points[:, 2] > crown.base
            W.append(b.points[ok])
            owner.append(np.full(ok.sum(), bi))
            at.append(np.flatnonzero(ok))
        W, owner, at = np.vstack(W), np.concatenate(owner), np.concatenate(at)
        if not len(W):
            raise RuntimeError(f'seed {self.seed}: no wood above the clearance to fill the crown from')
        grown = 0
        for v in C[r.permutation(len(C))]:
            if key(v)[0] in occupied or r.random() > chance:
                continue
            d2 = ((W - v) ** 2).sum(1)
            j = int(np.argmin(d2))
            dist = sqrt(d2[j])
            if dist > reach or dist < .15:
                continue
            length = dist + r.uniform(.05, .3)
            level = 2 if length > 1.3 else 3
            path = self.path(W[j], v - W[j], length, {2: .14, 3: .09}[level], up=.12,
                             wiggle=.1, crown=crown, steer=.6, floor=True)
            ci = self.add(path, int(owner[j]), int(at[j]), level, 'twig')
            n0 = len(self.leaves)
            self.laterals(ci, level + 1)
            if len(self.leaves) > n0:
                occupied.update(key(np.array([l[0] for l in self.leaves[n0:]])))
            grown += 1
        self.notes['fill_shoots'] = grown

    def trim_bare(self, cell=.22):
        """Cut back bare tips: a twig or leader end with no leaf near it is
        dead wood or a pruning cut, not a spike above the crown."""
        if not self.leaves:
            return
        L = np.array([l[0] for l in self.leaves])
        lo = L.min(0) - 1
        occ = set(tuple(k) for k in np.floor((L - lo) / cell).astype(int))
        near = lambda q: any((a + i, b + j, c + k) in occ for a, b, c in [tuple(np.floor((q - lo) / cell).astype(int))]
                             for i in (-1, 0, 1) for j in (-1, 0, 1) for k in (-1, 0, 1))
        keep = np.ones(len(self.branches), bool)
        for bi in range(len(self.branches) - 1, -1, -1):
            b = self.branches[bi]
            if b.kind in ('stub', 'arm') or b.end != 'tip' or b.level < 1 and self.regime == 'pollard':
                continue
            last = max([self.branches[c].at for c in b.children if keep[c]], default=0)
            n = len(b.points)
            while n - 1 > last and not near(b.points[n - 1]):
                n -= 1
            if n < len(b.points):
                if n < 2 and last == 0:
                    if b.kind != 'trunk':
                        keep[bi] = False
                    continue
                b.points = b.points[:max(n, 2, last + 1)]
        self.prune(keep)

    # -- pollard ------------------------------------------------------------
    def pollard(self):
        """Pollards: plaza and avenue trees (Civic Center, the Music
        Concourse) and, on residential blocks, street trees headed back the
        same way. A short trunk swelling into a head; thick, crooked arms
        reaching out eight to ten trunk diameters (a wide, flat table in a
        plaza, a steeper vase on a street), each cut back over the decades
        into secondaries with old knuckles at the forks and along them, and
        ending in fists of wound wood; from each, one summer's sprouts
        that rise steeply, arch out and nod at the tip, a few with side
        shoots, closing into one flat-topped canopy."""
        r, dbh = self.rng, self.dbh * 100
        self.plaza = bool(self.dbh_in > 14 and r.random() < .65)
        if self.plaza:
            self.clear_street = self.clear_walk
        scale = float(np.clip(dbh / 55, .5, 1.35))
        head = r.uniform(2.6, 3.4) + .004 * (dbh - 40)
        if not self.plaza:
            head = max(head, r.uniform(2.9, 3.6))
        reach = self.dbh * (r.uniform(6.5, 8.) if self.plaza else r.uniform(5.1, 6.))
        lean = unit(np.r_[r.normal(0, 1, 2), 0.]) * r.uniform(0, .05)
        trunk_dir = unit(UP + lean)
        trunk = self.path([0, 0, -.35], trunk_dir, head + .35, .14, wiggle=.03)
        t0 = self.add(trunk, -1, 0, 0, 'trunk')
        if self.plaza:
            primaries = int(r.integers(5, 8))
        else:
            primaries = int(r.integers(4, 7)) if dbh > 35 else int(r.integers(3, 6))
        self.notes.update(head_m=round(head, 2), arms=primaries, plaza=self.plaza,
                          framework_reach_m=round(reach, 2))
        az0 = r.uniform(0, 2 * pi)
        ends = []

        def arm(start, parent, at, level, bearing, elevation, length):
            aim = np.r_[np.cos(elevation) * np.cos(bearing), np.cos(elevation) * np.sin(bearing), np.sin(elevation)]
            p = self.arch(start, aim, length, lift=r.uniform(.15, .4), sag=r.uniform(0, .06), step=.07,
                          wiggle=r.uniform(.015, .035), crook=r.uniform(.05, .1))
            return self.add(p, parent, at, level, 'arm', end='cut')

        def spurs(bi):
            """Old knuckles along an arm: side shoots kept at a cut."""
            b = self.branches[bi]
            if len(b.points) < 8:
                return
            for _ in range(int(r.choice([0, 0, 1, 1, 2]))):
                i = int(r.integers(len(b.points) // 4, max(len(b.points) * 3 // 4, len(b.points) // 4 + 1)))
                axis = unit(b.points[i] - b.points[i - 1])
                d = self.direction(axis, UP, r.uniform(-1.2, 1.2), np.radians(r.uniform(40, 70)))
                p = self.path(b.points[i], d, r.uniform(.12, .3) * scale, .05, up=.4, wiggle=.15)
                ends.append(self.add(p, bi, i, b.level + 1, 'arm', end='knuckle'))

        def fork(bi, depth):
            b = self.branches[bi]
            end = b.points[-1]
            bearing = float(np.arctan2(end[1], end[0]))
            out = float(np.hypot(*end[:2]))
            spurs(bi)
            if depth <= 0 or r.random() > (.95 if b.level == 1 else .45 * scale):
                b.end = 'knuckle'
                ends.append(bi)
                return
            n = int(r.integers(2, 4))
            fan = np.radians(r.uniform(25, 55))
            for f in range(n):
                az = bearing + fan * (f / (n - 1) - .5) * 2 + r.uniform(-.25, .25)
                if b.level == 1:
                    elev = np.radians(r.uniform(18, 42) if self.plaza else r.uniform(28, 52))
                    radial = max(.35, reach * r.uniform(.88, 1.1) - out)
                    length = radial / np.cos(elev)
                else:
                    elev = np.radians(r.uniform(50, 75))
                    length = r.uniform(.3, .6) * scale
                fork(arm(end, bi, len(b.points) - 1, b.level + 1, az, elev, length), depth - 1)

        for k in range(primaries):
            az = az0 + 2 * pi * k / primaries + r.uniform(-.35, .35)
            i = len(trunk) - 1 - int(r.integers(0, 3))
            elev = np.radians(r.uniform(10, 30) if self.plaza else r.uniform(22, 40))
            length = reach * r.uniform(.5, .68) / np.cos(elev)
            fork(arm(trunk[i], t0, i, 1, az, elev, length), 2 if (self.plaza or dbh > 45) else 1)
        top_id = None
        if r.random() < .9:
            # The top of the trunk, headed back too, at about the height of
            # the framework's knuckles.
            zk = np.median([self.branches[k].points[-1, 2] for k in ends])
            length = float(np.clip(zk - trunk[-1, 2] - r.uniform(0, .4), .3 * scale, 1.8))
            p = self.path(trunk[-1], unit(trunk_dir + unit(np.r_[r.normal(0, 1, 2), 0.]) * .3),
                          length, .06, up=.2, wiggle=.15)
            top_id = self.add(p, t0, len(trunk) - 1, 1, 'arm', end='knuckle')
            ends.append(top_id)
        self.knuckles = ends
        # One summer of regrowth from each knuckle: sprouts that leave
        # steeply, arch out and nod at the tip, fanning every way (mostly
        # outward, but over the centre too); the most vigorous carry a few
        # side shoots. Leaves are big. The sprouts grow up to one common
        # top, a low dome over the whole framework, so those from the low
        # inner knuckles rise furthest and the heads close into one canopy.
        centre = trunk[-1][:2]
        E = np.array([self.branches[k].points[-1] for k in ends])
        rim = float(np.hypot(*(E[:, :2] - centre).T).max()) + 1.
        crown_top = float(np.percentile(E[:, 2], 90)) + r.uniform(1.5, 2.1)
        dome = r.uniform(.4, .9)
        self.notes.update(canopy_top_m=round(crown_top, 2))
        for ki in ends:
            b = self.branches[ki]
            tip = b.points[-1]
            radial = unit(np.r_[tip[:2] - centre, 0.] + 1e-6 * r.normal(0, 1, 3))
            spur = b.at < len(self.branches[b.parent].points) - 1
            count = r.integers(5, 11) if spur else r.integers(28, 44) if ki == top_id else r.integers(16, 30)
            for j in range(int(count)):
                a = r.uniform(0, 2 * pi)
                out = unit(radial * r.uniform(0, 1.2) + np.r_[np.cos(a), np.sin(a), 0.])
                run = r.uniform(.5, 1.5)
                d = float(np.hypot(*(tip[:2] + out[:2] * run - centre)))
                rise = crown_top - dome * min(d / rim, 1.2) ** 2 - tip[2] + r.normal(0, .25)
                rise = max(rise, .5)
                if r.random() < .25:
                    run, rise = run * .5, rise * .5      # weaker sprouts, under the canopy
                if spur:
                    run, rise = run * .8, rise * .8
                start = tip + unit(r.normal(0, 1, 3)) * .05
                pts = self.sprout(start, out, run, rise)
                length = float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())
                si = self.add(pts, ki, len(b.points) - 1, 3, 'shoot')
                self.leafy(si, tail=.92, size=r.uniform(1.05, 1.3), vigour=.3)
                if length > 1.2:
                    pts = self.branches[si].points
                    for _ in range(int(r.integers(1, 5))):
                        i = int(r.integers(len(pts) * 2 // 5, len(pts) - 2))
                        axis = unit(pts[i + 1] - pts[i])
                        d = self.direction(axis, UP, r.uniform(-2, 2), np.radians(r.uniform(35, 60)))
                        side = self.path(pts[i], d, length * r.uniform(.15, .4), .05, up=.3, wiggle=.1, zigzag=.1)
                        li = self.add(side, si, i, 4, 'shoot')
                        self.leafy(li, tail=1., size=r.uniform(.95, 1.15), vigour=.15)
        self.raise_crown()

    def sprout(self, start, out, run, rise):
        """One summer's pollard sprout, `run` out and `rise` up: leaves the
        knuckle steeply, arches outward and nods at the tip, kinked a little
        at each node."""
        r = self.rng
        noise = unit(r.normal(0, 1, 3))
        d0 = unit(UP + out * r.uniform(.1, .45) + noise * r.uniform(.15, .4))
        v = out * run + UP * rise
        length = float(np.linalg.norm(v)) / .88
        chord = unit(v + noise * .2 * length)
        end = start + chord * length * .88
        d1 = unit(out + UP * r.uniform(-.35, .2) + noise * .2)
        n = max(4, int(np.ceil(length / .06)))
        t = np.linspace(0, 1, n + 1)[:, None]
        p1 = start + d0 * length * .45
        p2 = end - d1 * length * .3
        pts = (1 - t) ** 3 * start + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * end
        # Each node turns the shoot a few degrees: a small offset that
        # alternates side at every node, not a zigzag.
        kink = np.where(np.arange(n + 1) % 2, 1., -1.)[:, None] * perpendicular(chord) * .0025 * length
        kink[0] = 0
        pts += kink * np.sin(pi * t) + r.normal(0, .002, pts.shape) * t
        return pts

    # -- radii ----------------------------------------------------------------
    def radii(self):
        """Pipe model: radius^e accumulates from the tips to the base, then the
        trunk is scaled to the drawn diameter with a log-space blend that leaves
        twigs untouched."""
        e = PIPE_EXPONENT
        r = self.rng
        load = [None] * len(self.branches)
        for bi in range(len(self.branches) - 1, -1, -1):
            b = self.branches[bi]
            n = len(b.points)
            if b.fixed is not None:
                load[bi] = np.ones(n)
                continue
            seg = np.linalg.norm(np.diff(b.points, axis=0), axis=1)
            tip_dist = np.r_[np.cumsum(seg[::-1])[::-1], 0]
            a = np.full(n, TIP_RADIUS ** e)
            for ci in b.children:
                c = self.branches[ci]
                if c.fixed is None:
                    a[:c.at + 1] += load[ci][0]
            # Wood laid down along a branch even without forks.
            # Vigorous pollard sprouts thicken more for their length.
            k = .0065 if self.regime == 'pollard' and b.kind == 'shoot' else .0035
            load[bi] = (a ** (1 / e) + k * tip_dist ** .9) ** e
        trunk = self.branches[0]
        r0 = load[0] ** (1 / e)
        i = int(np.argmin(abs(trunk.points[:, 2] - 1.37)))
        f = (self.dbh / 2) / r0[i]
        lo, hi = np.log(TIP_RADIUS * 1.5), np.log(r0[i])
        for bi, b in enumerate(self.branches):
            raw = load[bi] ** (1 / e)
            w = np.clip((np.log(raw) - lo) / (hi - lo), 0, 1) ** 1.15
            b.radii = raw * f ** w
        # The bole tapers from grade to the crown: steadily along a leader,
        # hardly at all on a bole that ends in a fork or a pollard head.
        z = trunk.points[:, 2]
        taper = r.uniform(.045, .07) if self.notes.get('central_leader') else r.uniform(.008, .02)
        # Below breast height a young tree's bole runs straight down; an old
        # one's taper runs on into the flare.
        grown = float(np.clip((self.dbh / .0254 - 8) / 8, 0, 1))
        trunk.radii = trunk.radii * np.clip(1 - taper * (z - 1.37) * np.where(z < 1.37, grown, 1.), .55, 1.2)
        for b in self.branches:
            if b.fixed is not None:
                b.radii = np.full(len(b.points), self.branches[b.parent].radii[b.at] * b.fixed)
            else:
                b.radii = np.minimum.accumulate(b.radii)
                if b.parent >= 0:
                    b.radii = np.minimum(b.radii, self.branches[b.parent].radii[b.at] * .92)
        # The bole holds its girth into the fork and swells a little under
        # the union; a pollard's head swells most, the widest part of the
        # trunk above the flare.
        top = z[-1]
        if self.regime == 'pollard' or not self.notes.get('central_leader'):
            span = .8 if self.regime == 'natural' else .6
            ref = float(np.interp(top - span, z, trunk.radii))
            swell = r.uniform(0., .08) if self.regime == "natural" else r.uniform(.22, .38)
            u = np.clip((z - (top - span)) / span, 0, 1)
            trunk.radii = np.where(u > 0, ref * (1 + swell * u * u * (3 - 2 * u)), trunk.radii)
        # The root flare: a bell rising to about 0.8 m, steeper at grade,
        # that grows with age (a young planted tree runs almost straight
        # into the ground); kept inside the tree well. Breast height is
        # unchanged.
        age = .2 + .8 * grown
        f1, h, f2 = r.uniform(.3, .42) * age, r.uniform(.7, .9), r.uniform(.05, .1) * age
        bell = lambda q: 1 + f1 * np.exp(-(np.maximum(q, 0) / h) ** 2) + f2 * np.exp(-np.maximum(q, 0) / .15)
        trunk.radii = trunk.radii * bell(z) / bell(1.37)
        if self.regime == 'pollard':
            # Arms are old wood thickened by decades of regrowth: near
            # trunk-thick where they leave the head, thinning outward.
            for b in self.branches:
                if b.kind != 'arm':
                    continue
                parent = self.branches[b.parent]
                chord = b.points[-1] - b.points[0]
                if b.parent == 0:
                    upright = np.hypot(*chord[:2]) < .5 * np.linalg.norm(chord)     # the headed-back top
                    base = parent.radii[b.at] * (r.uniform(.4, .55) if upright else r.uniform(.6, .74))
                elif b.at < len(parent.points) - 1:
                    base = parent.radii[b.at] * r.uniform(.42, .58)       # a knuckle along the arm
                else:
                    base = parent.radii[-1] * r.uniform(.8, .92)
                t = np.linspace(0, 1, len(b.points))
                b.radii = base * (1 - r.uniform(.1, .22) * t ** .8)
            for b in self.branches:
                if b.kind == 'shoot' and self.branches[b.parent].kind == 'arm':
                    b.radii = np.minimum(b.radii, self.branches[b.parent].radii[b.at] * .5)
                elif b.kind == 'shoot' and b.parent > 0:
                    b.radii = np.minimum(b.radii, self.branches[b.parent].radii[b.at])

    def thin(self, lai=4.5, cell=.35):
        """Hold the leaf area to a plausible leaf area index over the crown's
        footprint. Whole shoots go first, then single leaves, always where
        they are most crowded, so tufts thin and the gaps between them do
        not; wood left without leaves goes with them."""
        r = self.rng
        L = np.array([l[0] for l in self.leaves])
        if self.crown is not None:
            area = pi * self.crown.radius ** 2 * self.crown.aspect
        else:
            area = pi * max(np.ptp(L[:, 0]), np.ptp(L[:, 1])) ** 2 / 4 * .8
        mean = np.mean([(l[3] * LEAF_SIZE) ** 2 * .62 for l in self.leaves])
        target = int(lai * area / mean)
        excess = len(self.leaves) - target * 1.15
        if excess > 0 and len(self.leaves):
            keys = np.floor((L - L.min(0)) / cell).astype(np.int64)
            _, inv, counts = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
            crowd = counts[inv.ravel()].astype(float)
            owner = np.array([l[5] for l in self.leaves])
            shoots = np.unique(owner)
            shoots = shoots[[(self.branches[b].level >= 4 or self.branches[b].kind == 'shoot')
                             and not self.branches[b].children for b in shoots]]
            if len(shoots):
                n = np.bincount(owner, minlength=len(self.branches))
                dens = np.bincount(owner, weights=crowd, minlength=len(self.branches))[shoots] / n[shoots]
                order = r.choice(shoots, len(shoots), replace=False, p=dens ** 1.5 / (dens ** 1.5).sum())
                gone = np.cumsum(n[order]) <= excess
                keep = np.ones(len(self.branches), bool)
                keep[order[gone]] = False
                self.prune(keep)
                L = np.array([l[0] for l in self.leaves])
        if self.crown is not None:
            area = pi * self.crown.radius ** 2 * self.crown.aspect
        else:
            span = max(np.ptp(L[:, 0]), np.ptp(L[:, 1]))
            area = pi * span ** 2 / 4 * .8
        mean = np.mean([(l[3] * LEAF_SIZE) ** 2 * .62 for l in self.leaves])
        target = int(lai * area / mean)
        if len(self.leaves) > target:
            keys = np.floor((L - L.min(0)) / cell).astype(np.int64)
            _, inv, counts = np.unique(keys, axis=0, return_inverse=True, return_counts=True)
            w = counts[inv.ravel()].astype(float) ** -.8
            keep = np.sort(self.rng.choice(len(self.leaves), target, replace=False, p=w / w.sum()))
            frac = target / len(self.leaves)
            self.leaves = [self.leaves[i] for i in keep]
            self.fruit = [f for f in self.fruit if self.rng.random() < frac]
        self.notes['leaf_area_index'] = round(len(self.leaves) * mean / area, 2)
        # Leafless twigs and shoots left behind are dropped, tips first.
        while True:
            has = np.zeros(len(self.branches), bool)
            has[[l[5] for l in self.leaves]] = True
            keep = np.array([has[i] or bool(b.children) or b.level < 3 or b.kind == 'stub'
                             for i, b in enumerate(self.branches)])
            if keep.all():
                break
            self.prune(keep)

    def grow(self):
        if self.regime == 'pollard':
            self.pollard()
        else:
            self.natural()
        self.thin(self.rng.uniform(4.2, 5.6))
        self.trim_bare()
        self.radii()
        return self


def leaf_frames(leaves, seed):
    """Orient each leaf: the petiole leaves the shoot on a 2/5 spiral and the
    blade turns to the light, outward and up, with some scatter. Returns
    positions, rotation matrices (columns: blade across, petiole, normal),
    sizes and vigour."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 77]))
    n = len(leaves)
    pos = np.array([l[0] for l in leaves])
    axis = np.array([l[1] for l in leaves])
    k = np.array([l[2] for l in leaves], float)
    size = np.array([l[3] for l in leaves])
    vigour = np.array([l[4] for l in leaves])
    side = unit(np.cross(axis, UP) + 1e-3 * rng.normal(size=(n, 3)))
    upper = unit(np.cross(side, axis))
    phase = k * 2 * pi * .4
    rolled = side * np.cos(phase)[:, None] + upper * np.sin(phase)[:, None]
    petiole = unit(rolled + axis * .5 + UP * .3)
    outward = unit(np.c_[pos[:, :2], np.zeros(n)] + 1e-6)
    # Leaves on one shoot share its spray: they shingle in one tilted
    # layer rather than scattering every way.
    _, shoot = np.unique([l[5] for l in leaves], return_inverse=True)
    spray = rng.normal(0, .38, (shoot.max() + 1, 3))[shoot.ravel()]
    normal = unit(UP[None] * 1.1 + outward * .4 + petiole * .2 + spray + rng.normal(0, .2, (n, 3)))
    # Blades turn their upper side to the sky, however the shoot lies.
    normal[:, 2] = np.maximum(abs(normal[:, 2]), .08)
    normal = unit(normal)
    y = unit(petiole - np.sum(petiole * normal, 1)[:, None] * normal)
    x = np.cross(y, normal)
    rot = np.stack([x, y, normal], axis=2)
    return pos, rot, size, vigour


def euler_xyz(m):
    """Blender XYZ Euler angles of rotation matrices (R = Rz Ry Rx)."""
    y = np.arcsin(np.clip(-m[:, 2, 0], -1, 1))
    x = np.arctan2(m[:, 2, 1], m[:, 2, 2])
    z = np.arctan2(m[:, 1, 0], m[:, 0, 0])
    return np.stack([x, y, z], 1)


def specimen(seed, dbh_in=None, regime=None):
    g = Grower(seed, dbh_in, regime).grow()
    top = max(b.points[:, 2].max() for b in g.branches)
    g.notes.update(seed=seed, regime=g.regime, dbh_in=round(g.dbh_in, 1),
                   branches=len(g.branches), leaves=len(g.leaves), fruit=len(g.fruit),
                   knuckles=len(g.knuckles), top_m=round(float(top), 2))
    return g
