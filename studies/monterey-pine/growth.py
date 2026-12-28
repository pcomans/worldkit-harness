"""Monterey pine (Pinus radiata) structure as it grows in San Francisco.

Pure NumPy, no Blender. Metres, Z up, the trunk base at the origin.

A specimen is a set of limbs (polylines with radii) that each start on their
parent, plus foliage sites (needle tufts) and cone whorls. The seed sets
everything: age and size, the number of stems, the crown's shape and height,
the lean and wind exposure, which limbs became scaffolds, which died.

The rules follow the species. Branches come in whorls several times a year
(multinodal growth), start out ascending, sag under their own weight as they
thicken and turn their tips up again. Foliage lives only in a shell of light
at the ends of the branch systems, so an old crown is a set of dense clumps
on bare upswept limbs. The lower trunk self-prunes to dead stubs, and cones
stay on the branches for decades, weathering from brown to grey.
"""
from dataclasses import dataclass, field
from math import pi

import numpy as np

from cone import STALK_REACH

UP = np.array([0., 0., 1.])


# The tree stands at the curb: the street is the half-plane y < CURB_Y.
# Street trees are pruned to keep 8 ft over the sidewalk and 14 ft over the
# road, and their lowest dead wood is cut back to the trunk.
CURB_Y = -.75
CLEAR_WALK = 2.5
CLEAR_STREET = 4.4
PRUNED_DEAD = 4.5   # no dead limbs or stubs below this height


def clearance(p):
    """Lowest height live wood and foliage may reach over point(s) p."""
    p = np.atleast_2d(p)
    return np.where(p[:, 1] < CURB_Y, CLEAR_STREET, CLEAR_WALK)


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def horizontal(azimuth):
    return np.array([np.cos(azimuth), np.sin(azimuth), 0.])


def perpendicular(d):
    """Some unit vector at right angles to d."""
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    return unit(np.cross(d, a))


@dataclass
class Limb:
    pts: np.ndarray          # (N, 3) centreline
    rad: np.ndarray          # (N,) radius
    order: int               # 0 stem, 1 primary, 2 secondary, 3 tertiary, 4 twig, -1 root
    parent: int              # index of the parent limb, -1 for the trunk
    dead: bool = False
    broken: bool = False     # ends in a break, not a tip
    bark: float = 0.         # 1 on the old trunk, 0 on young twigs (bark thickness)


@dataclass
class Pine:
    seed: int
    traits: dict
    limbs: list = field(default_factory=list)
    tufts: list = field(default_factory=list)   # (pos, dir, scale, vigour)
    cones: list = field(default_factory=list)   # (pos, axis, swollen side, length, weathering)

    def add(self, limb):
        self.limbs.append(limb)
        return len(self.limbs) - 1


def specimen_traits(seed):
    """The specimen-level choices, all drawn from the seed."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 2949, 12]))
    # Age and size. SF's street pines run from 3 in saplings to 48 in
    # veterans, median DBH about 22 in (0.56 m): u = 0.46 lands there.
    u = rng.beta(1.3, 1.5)
    # About one street pine in ten is a young planted tree, 2-4 in DBH.
    nursery = np.random.default_rng(np.random.SeedSequence([seed, 2949, 13]))
    planted = nursery.uniform() < .1
    if planted:
        u = nursery.uniform(.015, .06)
    height = 2.5 + 21.5 * u ** .6 + rng.normal(0, .5 + .3 * min(u * 4, 1))
    dbh = max(.04 + 1.2 * u ** 1.2 + rng.normal(0, .03 * min(u * 4, 1)), .045)
    young = u < .3
    # SF's open-grown pines fork often, most often into two codominant
    # stems, now and then three.
    fork_draw = rng.uniform()
    stems = 1 if young or fork_draw < .42 else (2 if fork_draw < .87 else 3)
    open_grown = rng.uniform()                   # 0 crowded park grove, 1 open lawn
    exposure = rng.beta(1.3, 3.2)                 # coastal wind
    traits = dict(
        seed=seed,
        size=round(float(u), 3),
        height=round(float(height), 2),
        dbh=round(float(dbh), 3),
        stems=stems,
        fork=round(float(rng.uniform(.1, .55) * height), 2) if stems > 1 else None,
        # Street trees are pruned up to clear the sidewalk (8 ft) at least.
        crown_base=round(float(np.clip(
            (.48 - .34 * open_grown) * (.6 if young else 1.) + rng.normal(0, .04),
            2.6 / max(height, 2.6 / .6), .45)), 3),
        spread=round(float((.48 if young else .62) + .35 * open_grown * (u ** .5)
                           + rng.normal(0, .05)), 3),
        flat=round(float(1.4 + (3.4 * u ** 1.5 + 1.2 * exposure) * rng.uniform(.6, 1.2)), 3),
        peak=round(float(rng.uniform(.22, .42) if young else rng.uniform(.32, .6)), 3),
        lean=round(float(rng.uniform(0, .05) + .22 * exposure * rng.uniform(.4, 1.)), 3),
        lean_dir=round(float(rng.uniform(0, 2 * pi)), 3),
        exposure=round(float(exposure), 3),
        wind=round(float(rng.uniform(0, 2 * pi)), 3),
        sinuous=round(float(.15 + .85 * u * rng.uniform(.3, 1.)), 3),
        vigour_spread=round(float(rng.uniform(.25, .55)), 3),
        gaps=round(float(rng.uniform(.3, .6) * (.6 + u)), 3),
        stub_keep=round(float(rng.uniform(.05, .35)), 3),
        dead_limbs=round(float(rng.uniform(0, .35) * (1 - open_grown * .6)), 3),
        # Cones from about 5-10 years on (u ~ .05-.15), and an old tree
        # keeps decades of them.
        cones=round(float((.35 * np.clip((u - .04) / .16, 0, 1) ** .7 + .65 * u ** 1.2)
                          * rng.uniform(.5, 1.)), 3),
        broken_top=bool(u > .6 and rng.uniform() < .22),
    )
    # How full the crown is and how far the lower limbs droop: two trees of
    # one size differ in both.
    traits['density'] = round(float(rng.uniform(.85, 1.2)), 3)
    traits['droop'] = round(float(rng.uniform(0, 1)), 3)
    # A newly planted tree, staked and tied.
    traits['nursery'] = bool(planted)
    if planted:
        # Nursery stock is grown dense: a bushy cone from the clearance up.
        traits['crown_base'] = round(min(2.6 / height, .6), 3)
        traits['spread'] = round(traits['spread'] * 1.25, 3)
        traits['density'] = round(max(traits['density'], 1.1), 3)
        traits['peak'], traits['flat'] = .1, 1.
    # Old pines lose their leader: the trunk breaks up into a few heavy,
    # sinuous limbs under a broad, flat-topped dome.
    traits['decurrent'] = bool(u > .6)
    if traits['decurrent']:
        # Its crown stays deep, a dome rather than a stone pine's parasol.
        traits['crown_base'] = round(max(traits['crown_base'] * .7, 2.6 / height), 3)
        traits['flat'] = round(traits['flat'] * .75, 3)
    # Old crowns are dense masses; young ones more open.
    traits['gaps'] = round(float(traits['gaps'] * (1.15 - .75 * min(u, 1))), 3)
    return traits


class Envelope:
    """Where the crown's light shell lies, in cylindrical coordinates about
    the tree's axis (which leans with the trunk)."""

    def __init__(self, t, axis_top):
        self.h = t['height']
        self.base = t['crown_base'] * self.h
        self.radius = .5 * t['spread'] * self.h
        self.peak = t['peak']
        self.flat = t['flat']
        self.top = np.asarray(axis_top, float)   # leaned top of the axis
        self.wind = horizontal(t['wind'])
        self.exposure = t['exposure']
        # Lumps: old crowns are irregular, fuller on some sides.
        rng = np.random.default_rng(np.random.SeedSequence([t['seed'], 2949, 5]))
        self.lump_k = np.array([1, 2, 3])
        self.lump_a = rng.normal(0, 1, 3) * np.array([.12, .1, .07]) * (.6 + t['size'])
        self.lump_p = rng.uniform(0, 2 * pi, 3)
        self.lump_z = rng.uniform(0, 2 * pi, 3)

    def axis(self, z):
        return self.top[:2] * np.clip(z / self.h, 0, 1)

    def r(self, z, azimuth_dir=None):
        """Crown radius at height z (towards the given horizontal direction)."""
        t = (np.asarray(z) - self.base) / (self.h - self.base)
        t = np.clip(t, 0, 1)
        below = np.sin(.5 * pi * np.clip(t / self.peak, 0, 1)) ** .7
        above = np.clip(1 - np.clip((t - self.peak) / (1 - self.peak), 0, 1) ** self.flat, 0, 1) ** (1 / 1.6)
        shape = np.where(t < self.peak, .55 + .45 * below, above)
        r = self.radius * shape
        if azimuth_dir is not None:
            # Windward branches are shorter, leeward ones longer.
            r = r * (1 - .45 * self.exposure * np.dot(azimuth_dir[:2], self.wind[:2]))
            az = np.arctan2(azimuth_dir[1], azimuth_dir[0])
            r = r * (1 + np.sum(self.lump_a * np.sin(self.lump_k * az + self.lump_p + self.lump_z * t)))
        return r

    def depth(self, p):
        """How far inside the shell a point is (negative outside)."""
        p = np.atleast_2d(p)
        off = p[:, :2] - np.array([self.axis(z) for z in p[:, 2]])
        dist = np.linalg.norm(off, axis=1)
        dirs = np.zeros_like(p)
        dirs[:, :2] = off / np.maximum(dist, 1e-6)[:, None]
        rr = np.array([self.r(z, d) for z, d in zip(p[:, 2], dirs)])
        side = rr - dist
        top = self.h * 1.02 - p[:, 2]
        # The crown's underside gets light from the side and below, so the
        # lowest limbs keep foliage further in than those above them.
        bottom = 1.5 * (p[:, 2] - self.base) + .45 * side
        return np.minimum(np.minimum(side, top + .3 * side), np.maximum(bottom, 0))


class Grower:
    def __init__(self, seed):
        self.t = specimen_traits(seed)
        self.rng = np.random.default_rng(np.random.SeedSequence([seed, 2949, 2]))
        self.pine = Pine(seed, self.t)
        t = self.t
        self.lean = horizontal(t['lean_dir'])
        top = self.lean * t['lean'] * t['height'] * .55
        top[2] = t['height']
        self.env = Envelope(t, top)
        # A smooth 3D field that opens gaps between foliage clumps.
        self.gap_k = self.rng.normal(0, 1, (6, 3)) * np.array([.3, .3, .9])
        self.gap_ph = self.rng.uniform(0, 2 * pi, 6)

    # ---- helpers -------------------------------------------------------
    def gap(self, p):
        p = np.atleast_2d(p)
        return np.sin(p @ self.gap_k.T + self.gap_ph).sum(axis=1) / np.sqrt(3.)

    def walk(self, start, d0, length, step, bend):
        """Integrate a path. bend(u, d) is the change of direction per metre
        at fraction u of the length."""
        n = max(2, int(np.ceil(length / step)) + 1)
        ds = length / (n - 1)
        pts = [np.asarray(start, float)]
        d = unit(d0)
        for i in range(1, n):
            u = (i - .5) / (n - 1)
            d = unit(d + bend(u, d) * ds)
            pts.append(pts[-1] + d * ds)
        return np.array(pts)

    def wiggle(self, amp, freq):
        """A smooth random direction-change field along a limb."""
        k = self.rng.uniform(.6, 1.4, 3) * freq
        ph = self.rng.uniform(0, 2 * pi, 3)
        ax = unit(self.rng.normal(0, 1, (3, 3)))

        def f(u):
            return amp * (np.sin(k * u * 2 * pi + ph)[:, None] * ax).sum(0)
        return f

    @staticmethod
    def arc(limb):
        return np.r_[0, np.cumsum(np.linalg.norm(np.diff(limb.pts, axis=0), axis=1))]

    @staticmethod
    def at(limb, arc, s):
        i = int(np.clip(np.searchsorted(arc, s) - 1, 0, len(arc) - 2))
        f = (s - arc[i]) / max(arc[i + 1] - arc[i], 1e-9)
        return limb.pts[i] + (limb.pts[i + 1] - limb.pts[i]) * f

    @staticmethod
    def rad_at(limb, arc, s):
        return float(np.interp(s, arc, limb.rad))

    @staticmethod
    def dir_at(limb, arc, s):
        i = int(np.clip(np.searchsorted(arc, s) - 1, 0, len(arc) - 2))
        return unit(limb.pts[i + 1] - limb.pts[i])

    @staticmethod
    def taper(u, k):
        return np.clip(1 - u, 0, 1) ** k

    @staticmethod
    def fit_height(path, top_z):
        """Cut a path where it reaches height top_z."""
        above = np.flatnonzero(path[:, 2] >= top_z)
        if len(above) and above[0] > 1:
            j = above[0]
            a, b = path[j - 1], path[j]
            f = (top_z - a[2]) / max(b[2] - a[2], 1e-6)
            path = np.vstack([path[:j], a + (b - a) * f])
        return path

    # ---- stems ---------------------------------------------------------
    def stem_radius(self, path, r0, H):
        z = path[:, 2]
        # Pines taper slowly along the clear bole and quickly in the crown.
        r = r0 * np.clip(1 - np.maximum(z, 0) / (H * 1.02), 0, 1) ** .5 + .01
        r *= 1 + .32 * np.exp(-np.maximum(z, -.2) / .55)    # butt swell
        return r

    def stems(self):
        t = self.t
        H = t['height']
        r0 = t['dbh'] / 2 / 1.03
        rng = self.rng
        leans = self.lean * t['lean']
        wig = self.wiggle(.09 + .25 * t['sinuous'], 1.6)

        def trunk_bend(u, d):
            # Lean at the base, recovering towards vertical higher up,
            # plus slow sinuosity.
            return (UP - d) * (.05 + .15 * u) / H * 6 + wig(u) / H * 3

        d0 = unit(UP + leans * 2.2 + horizontal(t['wind'] + pi) * .12 * t['exposure'])
        k = t['stems']
        fork_z = t['fork']
        spread = (.25, .55) if t['size'] < .6 else (.4, .75)
        recover = (.15, .3)
        if k == 1 and t['decurrent']:
            # The leader gives out half way up into three to five scaffold
            # limbs that rise and spread to make the dome.
            k = int(rng.choice([3, 4, 4, 5]))
            fork_z = H * rng.uniform(.3, .45)
            spread, recover = (.55, .95), (.05, .14)
        if k == 1:
            top_z = H * (.86 if t['broken_top'] else 1.)
            path = self.fit_height(self.walk([0, 0, -.35], d0, top_z + 1.5, .2, trunk_bend), top_z)
            rad = self.stem_radius(path, r0, H)
            if not t['broken_top']:
                return [self.pine.add(Limb(path, rad, 0, -1, bark=1.))]
            (path, rad), top = self.snag_top(path, rad)
            si = self.pine.add(Limb(path, rad, 0, -1, bark=1.))
            self.pine.add(Limb(*top, 1, si, dead=True, broken=True, bark=.3))
            self.snagged = {si}
            return [si]
        path = self.fit_height(self.walk([0, 0, -.35], d0, fork_z + 1, .2, trunk_bend), fork_z)
        rad = self.stem_radius(path, r0, H)
        # The trunk rounds off inside the leaders instead of ending flat.
        along = np.r_[0., np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        to_end = along[-1] - along
        rad = rad * (1 - .45 * (1 - np.clip(to_end / (1.6 * rad[-1]), 0, 1)) ** 2)
        base = self.pine.add(Limb(path, rad, 0, -1, bark=1.))
        stems = [base]
        phase = rng.uniform(0, 2 * pi)
        r_fork = rad[-1] / .55
        for i in range(k):
            az = phase + 2 * pi * (i + rng.uniform(-.15, .15)) / k
            top_z = H * (rng.uniform(.75, .97) if i else 1.) if not t['decurrent'] or t['stems'] > 1 \
                else H * rng.uniform(.84, 1.)
            if t['broken_top'] and i == 0:
                top_z *= .86
            wig2 = self.wiggle(.08 + .2 * t['sinuous'], 1.3)

            def bend(u, dd, wig2=wig2):
                return (UP - dd) * (recover[0] + recover[1] * u) / H * 6 + wig2(u) / H * 3
            # Leaders grow out of the trunk's shoulder, not off its end.
            start = path[-1] - d0 * r_fork * 1.4 + horizontal(az) * r_fork * .3
            # A leader ends inside its crown: the dome's edge is foliage,
            # not a bare pole. Lean it in until its upper part is well
            # inside the shell.
            lean = 1.
            for _ in range(8):
                d = unit(UP + horizontal(az) * rng.uniform(*spread) * lean + leans)
                p = self.fit_height(self.walk(start, d, (top_z - fork_z) * 1.6 + 1, .2, bend), top_z)
                upper = p[p[:, 2] > fork_z + .4 * (top_z - fork_z)]
                if not len(upper) or self.env.depth(upper).min() > .5:
                    break
                lean *= .85
                top_z = max(fork_z + 2., top_z * .98)
            # Each leader carries its share of the cross-section.
            rr = r_fork * (1 / k) ** (1 / 2.4) * rng.uniform(.88, 1.05)
            rad2 = rr * self.taper(np.linspace(0, 1, len(p)) * .97, .75) + .012
            if t['broken_top'] and i == 0:
                (p, rad2), top = self.snag_top(p, rad2)
                stems.append(self.pine.add(Limb(p, rad2, 0, base, bark=1.)))
                self.pine.add(Limb(*top, 1, stems[-1], dead=True, broken=True, bark=.3))
                self.snagged = {stems[-1]}
            else:
                stems.append(self.pine.add(Limb(p, rad2, 0, base, bark=1.)))
        return stems

    def snag_top(self, pts, rad, length=None):
        """Split a stem into its live part and a dead top: a metre or two
        of grey wood, snapped off blunt, standing above the crown that
        rounds over below it. Returns (live pts, rad), (snag pts, rad)."""
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        length = .8 + .8 * self.t['size'] if length is None else length
        k = int(np.clip(np.searchsorted(arc, arc[-1] - length), 1, len(pts) - 2))
        sp = pts[k:]
        u = np.linspace(0, 1, len(sp))
        r = min(float(rad[k]), .045)
        return (pts[:k + 1], rad[:k + 1]), (sp, r * (1 - .3 * u) + .004)

    # ---- branches ------------------------------------------------------
    def stem_whorls(self, stems):
        rng = self.rng
        env = self.env
        self.leaders = [i for i in stems if self.pine.limbs[i].parent >= 0]
        for si in stems:
            stem = self.pine.limbs[si]
            arc = self.arc(stem)
            z0 = .9 if stem.parent < 0 else stem.pts[0, 2] + .5
            s = float(np.interp(z0, stem.pts[:, 2], arc))
            phase = rng.uniform(0, 2 * pi)
            while s < arc[-1] - .25:
                z = self.at(stem, arc, s)[2]
                n = int(rng.choice([3, 4, 4, 5, 5, 6] if self.t['size'] < .1 else [2, 3, 3, 4, 4, 5]))
                phase += 2.4 + rng.normal(0, .4)
                tc = (z - env.base) / max(self.t['height'] - env.base, 1e-3)
                # Old crowns keep few of their whorl branches: a handful of
                # big limbs do the work.
                p_live = .9 if self.t['size'] < .3 else .3 + .38 * tc + .25 * (1 - self.t['size'])
                p_live = min(.95, p_live * (.6 + .4 * self.t['density']))
                for j in range(n):
                    az = phase + 2 * pi * (j + rng.uniform(-.2, .2)) / n
                    self.primary(si, stem, arc, s, az, z, rng.uniform() < p_live)
                s += rng.uniform(.32, .7) * (1.25 if z < env.base else 1.) * (.7 if self.t['size'] < .1 else 1.)
            if si in getattr(self, 'snagged', ()):
                # Below a broken top the side shoots take over and clothe
                # the stem's end round the snag.
                self.sprays(si, 1.3, force=True)
            elif not stem.broken:
                self.sprays(si, 1.3)

    def dead_limb(self, si, parent, arc, s, az, L, whole):
        rng = self.rng
        p0 = self.at(parent, arc, s)
        el = rng.uniform(-.55, .35)
        d = unit(horizontal(az + rng.normal(0, .25)) * np.cos(el) + UP * np.sin(el))
        # Dead limbs are crooked: each kink a shoot that died back.
        wig = self.wiggle(1.1 if whole else .4, 1.8 if whole else 1.)
        pts = self.walk(p0, d, L, .12, lambda u, dd: wig(u) - UP * .15)
        r = min(self.rad_at(parent, arc, s) * rng.uniform(.14, .28), .08) * (1 + .25 * self.t['size'])
        u = np.linspace(0, 1, len(pts))
        if whole:
            # Whole dead limbs taper to their twigs.
            rad = r * self.taper(u, .7) + .004
        else:
            # A stub is snapped off: nearly full thickness to a ragged,
            # blunt end, with bark rolling over its base.
            rad = r * (1 - .3 * u ** 2) * rng.uniform(.85, 1.) \
                * (1 + .35 * np.exp(-u * L / max(r, .02) / 1.5)) + .004
        li = self.pine.add(Limb(pts, rad, 1, si, dead=True, broken=True, bark=.5))
        if whole:
            self.dead_twigs(li, .7)

    def profiled(self, p0, out, L, el, wobble=.15, step=.15):
        """A limb path from an elevation profile el(u) (radians above the
        horizontal) heading out along the horizontal direction `out`, with
        a slow sideways wobble."""
        n = max(3, int(np.ceil(L / step)) + 1)
        u = (np.arange(n - 1) + .5) / (n - 1)
        k, ph = self.rng.uniform(.7, 1.6), self.rng.uniform(0, 2 * pi)
        az = wobble * np.sin(2 * pi * k * u + ph) + wobble * .5 * np.sin(5.3 * k * u + 2 * ph)
        side = np.cross(UP, out)
        e = el(u)
        h = out[None, :] * np.cos(az)[:, None] + side[None, :] * np.sin(az)[:, None]
        d = h * np.cos(e)[:, None] + UP[None, :] * np.sin(e)[:, None]
        return np.vstack([p0, p0 + np.cumsum(d * (L / (n - 1)), axis=0)])

    def aimed(self, p0, target, profile, wobble):
        """A limb from p0 to target whose shape follows profile(u, shift)."""
        chord = target - p0
        horiz = np.r_[chord[:2], 0]
        dist = np.linalg.norm(horiz)
        out = horiz / max(dist, 1e-6) if dist > 1e-3 else horizontal(self.rng.uniform(0, 2 * pi))
        want = np.arctan2(chord[2], max(dist, 1e-3))
        shift = 0.
        state = self.rng.bit_generator.state
        for _ in range(3):
            self.rng.bit_generator.state = state
            pts = self.profiled(p0, out, 1., lambda u: profile(u, shift), wobble, step=.05)
            v = pts[-1] - p0
            got = np.arctan2(v[2], np.linalg.norm(v[:2]))
            shift += want - got
        self.rng.bit_generator.state = state
        L0 = np.linalg.norm(pts[-1] - p0)
        L = np.linalg.norm(chord) / max(L0, 1e-6)
        pts = self.profiled(p0, out, L, lambda u: profile(u, shift), wobble, step=min(.2, L / 10))
        # Close the last small gap so the tip sits on its target.
        u = np.linspace(0, 1, len(pts))[:, None]
        return pts + (target - pts[-1]) * u ** 2, L

    def primary(self, si, stem, arc, s, az, z, live):
        t = self.t
        rng = self.rng
        env = self.env
        H = t['height']
        p0 = self.at(stem, arc, s)
        r_parent = self.rad_at(stem, arc, s)
        out = horizontal(az)
        if z < env.base:
            # Self-pruned zone: mostly gone, some knots, stubs, dead limbs.
            # Low down a street tree's dead wood is cut back flush.
            below = (env.base - z) / max(env.base, 1)
            if z < PRUNED_DEAD or rng.uniform() > t['stub_keep'] * (1 - .7 * below):
                # Shed or cut flush: a healed scar with a callus ring.
                if rng.uniform() < .3:
                    self.knot(si, stem, arc, s + rng.uniform(-.12, .12), az + rng.normal(0, .3))
                return
            whole = rng.uniform() < .12 * (1 - below)
            L = rng.uniform(.6, 2.2) * (.5 + t['size']) if whole else rng.uniform(.1, .3)
            self.dead_limb(si, stem, arc, s, az, L, whole)
            return
        tc = (z - env.base) / max(H - env.base, 1e-3)
        if not live:
            # A suppressed whorl branch in the crown: long gone, a stub, or a
            # dead limb with its twigs. Most are long gone: a row of stubs
            # up a stem is not how a pine sheds, and near a stem's young end
            # nothing has had time to die and stand as a stub.
            q = rng.uniform()
            if q < .72 or z < PRUNED_DEAD or arc[-1] - s < 3.:
                if q < .25:
                    self.knot(si, stem, arc, s, az)
            elif q < .92 + .08 * (1 - t['dead_limbs']):
                self.dead_limb(si, stem, arc, s, az, rng.uniform(.06, .22), False)
            else:
                self.dead_limb(si, stem, arc, s, az, rng.uniform(.6, 2.2) * (.4 + t['size']), True)
            return
        vig = float(np.exp(rng.normal(0, t['vigour_spread'])))
        young = t['size'] < .3
        # Where the tip ends up: out on the crown's shell, higher the higher
        # the limb starts. Weaker limbs stop inside the shell.
        # A young tree keeps a leader: its branches reach out more than up,
        # longest low down, for a broad cone.
        f = float(np.clip((.08 + .35 * tc if young else .1 + .62 * tc ** .75) + rng.normal(0, .07), .04, .93))
        z_tip = z + (H - z) * f
        reach = float(env.r(z_tip, out)) * float(np.clip(vig, .45, 1.08)) ** .7 * rng.uniform(.88, 1.04)
        if t['broken_top'] and tc > .85:
            reach *= .6
        target = np.r_[env.axis(z_tip), z_tip] + out * reach
        if np.linalg.norm(target - p0) < (.25 if t['size'] < .3 else .6):
            return
        if self.crowded(si, p0, out, target):
            # Between codominant stems the inner branches die young.
            if rng.uniform() < .3:
                self.knot(si, stem, arc, s, az)
            return
        # The limb's profile: it leaves the stem ascending, heavy old limbs
        # sag through the middle, and every tip turns up.
        # Old limbs are heavy and sinuous and rise at 30-50 degrees from
        # the vertical; only the lowest spread wider. No flat tiers.
        el0 = (.75 - .35 * tc if young else .85 + .15 * tc - .2 * (1 - tc) * t['size']) + rng.normal(0, .12)
        dip = (0 if young else .2 * t['size'] * (1 - tc) ** 1.2) * rng.uniform(.5, 1.3)
        tip = rng.uniform(.75, 1.25)
        if not young:
            # Low limbs of older trees arch over and droop at their ends.
            tip -= (.3 + .9 * t['droop']) * (1 - tc) ** 2 * min(t['size'] * 1.6, 1.)

        def profile(u, shift):
            up = (u * u * (3 - 2 * u)) ** 1.6
            return np.clip(el0 + shift * (1 - .6 * up) - dip * np.sin(pi * np.clip(u * 1.3, 0, 1))
                           + (tip - el0) * up, -1.2, 1.45)
        pts, L = self.aimed(p0, target, profile, .1 + .28 * t['sinuous'])
        if (pts[:, 2] < clearance(pts)).any():
            # Pruned back to the trunk for clearance.
            if rng.uniform() < .5:
                self.knot(si, stem, arc, s, az)
            return
        # A pine's whorl branches stay well under half the stem's
        # thickness while it keeps its leader; old scaffold limbs are heavy.
        frac = min(.42, .24 + .14 * vig) if young else min(.7, .34 + .26 * vig)
        r = r_parent * frac * (.8 + .2 * (1 - tc))
        r = max(min(r, .05 + L * .026), min(.025 + L * .008, .45 * r_parent))
        rad = r * self.taper(np.linspace(0, 1, len(pts)), .9) + min(.008, .15 * r)
        li = self.pine.add(Limb(pts, rad, 1, si, bark=float(np.clip(r / .2, 0, 1))))
        self.laterals(li, 2, vig)
        self.sprays(li, 1.2)

    def crowded(self, si, p0, out, target):
        """Whether a limb from leader si would grow into the middle of a
        forked crown: back across the crown's axis, or past a sibling
        codominant stem."""
        leaders = getattr(self, 'leaders', [])
        if si not in leaders:
            return False
        off = p0[:2] - self.env.axis(p0[2])
        if np.linalg.norm(off) > 1. and np.dot(unit(off), out[:2]) < -.2:
            return True
        chord = np.linspace(p0, target, 12)
        for oi in leaders:
            if oi == si:
                continue
            other = self.pine.limbs[oi]
            d = np.linalg.norm(chord[:, None, :] - other.pts[None], axis=2) - other.rad[None]
            if d.min() < 1.2:
                return True
        return False

    def knot(self, si, stem, arc, s, az):
        """A healed-over branch scar: a short stub swallowed by the bark."""
        p0 = self.at(stem, arc, s)
        r_parent = self.rad_at(stem, arc, s)
        d = unit(horizontal(az) + UP * .15)
        L = r_parent + self.rng.uniform(.005, .035)
        pts = np.array([p0 + d * L * f for f in (0, .4, .8, 1.)])
        r = min(.07, r_parent * .18) + .01
        self.pine.add(Limb(pts, r * np.array([1., 1.05, 1., .75]), 1, si, dead=True, broken=True, bark=.8))

    def laterals(self, li, order, vig):
        """Side branches along a limb, in a flattened, upturned spray."""
        rng = self.rng
        t = self.t
        limb = self.pine.limbs[li]
        arc = self.arc(limb)
        L = arc[-1]
        if L < .4:
            return
        dense = (.6 + .4 * (1 - min(t['size'], 1.))) / t['density']
        spacing = (.28 * dense, .55 * dense) if order == 2 else (.16 * dense, .32 * dense)
        # Mature limbs are bare wood for their inner half or so: the
        # foliage sits in clumps out at the ends.
        bare = (.1 + .3 * min(t['size'], 1.)) if order == 2 else .1
        if order == 2:
            # The lowest limbs are lit from below and keep shoots further in.
            tcb = (limb.pts[0, 2] - self.env.base) / max(t['height'] - self.env.base, 1e-3)
            bare *= float(np.clip(.3 + 1.4 * tcb, .3, 1.))
        s = L * rng.uniform(bare, bare + .15) + (.4 * bare / .4 if order == 2 else .05) * rng.uniform()
        side = rng.choice([-1, 1])
        while s < L - .25:
            d = self.dir_at(limb, arc, s)
            p0 = self.at(limb, arc, s)
            flat = unit(np.r_[d[:2], 0]) if np.linalg.norm(d[:2]) > .05 else horizontal(rng.uniform(0, 2 * pi))
            right = np.cross(UP, flat)
            ang = rng.uniform(.3, 1.35)
            out = unit(flat * np.cos(ang) + right * side * np.sin(ang))
            if rng.uniform() < .75:
                side = -side
            remain = L - s
            if order == 2:
                Ls = min(.6 * remain + .3, 2.6 + 2.2 * t['size']) * rng.uniform(.55, 1.05) * vig ** .3
            else:
                Ls = min(.55 * remain + .2, 1.3) * rng.uniform(.5, 1.05)
            if Ls > .3:
                self.lateral(li, limb, arc, s, p0, out, d, Ls, order, vig)
            s += rng.uniform(*spacing) * rng.choice([1., 1., 1., 1.8])

    def lateral(self, li, parent, arc, s, p0, out, pd, L, order, vig):
        rng = self.rng
        el_parent = np.arcsin(np.clip(pd[2], -1, 1))
        el0 = float(np.clip(el_parent * .5 + rng.uniform(-.25, .3), -.6, 1.))
        tipel = rng.uniform(.55, 1.15)
        tc = (p0[2] - self.env.base) / max(self.t['height'] - self.env.base, 1e-3)
        if self.t['size'] >= .3:
            # Side shoots on low limbs hang in loose masses.
            sag = (.4 + 1.1 * self.t['droop']) * float(np.clip(1 - tc, 0, 1)) ** 2
            tipel -= sag
            el0 -= .4 * sag
        tip = p0 + self.profiled(p0, out, L, lambda u: el0 + (tipel - el0) * u ** 2, .25, .1)[-1] - p0
        depth = float(self.env.depth(tip)[0])
        shell = (1.4 + 2.2 * self.t['size']) * (1 + self.gap(tip)[0] * self.t['gaps'])
        alive = depth < shell or (order == 2 and depth < shell * 1.5)
        if alive and self.gap(tip)[0] < -1.5 + 1.5 * self.t['gaps'] and rng.uniform() < .35:
            # A gap in the crown: the shoot was shed long ago, leaving sky
            # rather than a bare live stick.
            return
        if alive:
            probe = self.profiled(p0, out, L, lambda u: el0 + (tipel - el0) * u ** 2, .25, .2)
            if (probe[:, 2] < clearance(probe)).any():
                return   # pruned for clearance
        if not alive:
            if rng.uniform() < .8 or p0[2] < PRUNED_DEAD:
                return   # shed long ago, or cut off with the low dead wood
            # What is left is short and crooked, broken at the end.
            L *= rng.uniform(.25, .55)
            el0 += rng.normal(0, .35)
            tipel = el0 + rng.normal(-.2, .4)
        pts = self.profiled(p0, out, L, lambda u: el0 + (tipel - el0) * u ** 2,
                            .25 if alive else .7, min(.15, L / 6) if alive else min(.08, L / 5))
        r = min(self.rad_at(parent, arc, s) * rng.uniform(.45, .7), .01 + L * .011)
        rad = r * self.taper(np.linspace(0, 1, len(pts)), .8) + .004
        ci = self.pine.add(Limb(pts, rad, order, li, dead=not alive, broken=not alive,
                                bark=float(np.clip(r / .2, 0, 1))))
        if not alive:
            if L > .3:
                self.dead_twigs(ci, .5)
            return
        if order < 3:
            self.laterals(ci, order + 1, vig)
        self.sprays(ci, 1. if order == 2 else .85)

    def dead_twigs(self, li, density):
        rng = self.rng
        limb = self.pine.limbs[li]
        arc = self.arc(limb)
        s = rng.uniform(.2, .5)
        while s < arc[-1] - .1:
            if rng.uniform() < density and self.at(limb, arc, s)[2] >= PRUNED_DEAD:
                d = self.dir_at(limb, arc, s)
                right = perpendicular(d)
                a = rng.uniform(0, 2 * pi)
                side = right * np.cos(a) + np.cross(d, right) * np.sin(a)
                dd = unit(d * .6 + side + UP * .3)
                L = rng.uniform(.1, .5)
                wig = self.wiggle(.8, 1.5)
                pts = self.walk(self.at(limb, arc, s), dd, L, .08, lambda u, x: wig(u))
                r = min(self.rad_at(limb, arc, s) * .5, .018)
                # Dead twigs break off short and blunt rather than in needles.
                rad = r * (1 - .45 * np.linspace(0, 1, len(pts)) ** 1.5) + .003
                self.pine.add(Limb(pts, rad, 4, li, dead=True, broken=True))
            s += rng.uniform(.08, .5)

    def sprays(self, li, scale, force=False):
        """Foliage: a spray at the limb's tip and sprays along its outer
        stretch, all turned towards the light."""
        rng = self.rng
        limb = self.pine.limbs[li]
        pts = limb.pts
        arc = self.arc(limb)
        L = arc[-1]
        depth = float(self.env.depth(pts[-1])[0])
        shell = (1.4 + 2.2 * self.t['size']) * 1.5
        if depth > shell and not force:
            return
        # Gaps between the foliage clumps of old crowns are made where the
        # shoots are laid out (lateral), so no bare live stick is left.
        vig = float(np.clip(1.1 - depth / shell, .45, 1.1))
        d = unit(pts[-1] - pts[-2])
        self.pine.tufts.append((pts[-1].copy(), d, scale * rng.uniform(.9, 1.1), vig))
        span = min(L * .85, {0: 1.6, 1: 1.8, 2: 1.3, 3: .9}[limb.order])
        young = self.t['size'] < .1
        if young:
            # A nursery tree is shoots and needles all the way in.
            span = L * .95
        s = L - rng.uniform(.1, .2)
        side = 1
        while s > L - span:
            p = self.at(limb, arc, s)
            dd = self.dir_at(limb, arc, s)
            flat = unit(np.r_[dd[:2], 0]) if np.linalg.norm(dd[:2]) > .05 else horizontal(rng.uniform(0, 7))
            right = np.cross(UP, flat)
            shoot = unit(dd * .8 + right * side * rng.uniform(.5, .9) + UP * rng.uniform(.2, .7))
            side = -side
            f = (L - s) / max(span, 1e-3)
            self.pine.tufts.append((p.copy(), shoot, scale * rng.uniform(.65, .95) * (1 - .3 * f),
                                    vig * (1 - .25 * f)))
            s -= rng.uniform(.12, .22) * (.6 if young else 1.)

    # ---- cones ---------------------------------------------------------
    def cone_whorls(self):
        t = self.t
        rng = self.rng
        if t['cones'] < .02:
            return
        for limb in list(self.pine.limbs):
            if limb.dead or limb.order not in (0, 1, 2):
                continue
            arc = self.arc(limb)
            L = arc[-1]
            if L < 1.2:
                continue
            # Whorls of cones ride the limb behind the foliage; the oldest
            # weather grey and some are swallowed by the bark.
            s = L - rng.uniform(.5, 1.1)
            lim = L - (9. if limb.order == 0 else 6.)
            while s > max(.6, lim):
                age = (L - s) / 6
                r = self.rad_at(limb, arc, s)
                # On a thick trunk or limb the cones were swallowed by the
                # bark or fell long ago.
                if r < (.07 if limb.order == 0 else .12) and \
                        rng.uniform() < t['cones'] * (.4 if limb.order else .2):
                    n = int(rng.choice([2, 3, 3, 4, 4, 5, 5, 6, 7]))
                    p = self.at(limb, arc, s)
                    d = self.dir_at(limb, arc, s)
                    right = perpendicular(d)
                    a0 = rng.uniform(0, 2 * pi)
                    # A whorl's cones crowd one side of the limb, not a
                    # full ring: they spread over a third to two thirds
                    # of the way round.
                    sizes = rng.uniform(.085, .14, n)
                    # A tight whorl round the limb; neighbours sit at least
                    # a cone's width apart, so a thin limb carries fewer.
                    reach = r + STALK_REACH * sizes.max()
                    min_sep = 2 * np.arcsin(min(1., .42 * sizes.max() / reach))
                    n = int(min(n, max(1, np.floor(2 * pi / min_sep))))
                    sizes = sizes[:n]
                    step = 2 * pi / n
                    for j in range(n):
                        a = a0 + step * (j - (n - 1) / 2) + rng.normal(0, .05)
                        side = right * np.cos(a) + np.cross(d, right) * np.sin(a)
                        size = sizes[j]
                        # Sessile and pressed back flat along the limb.
                        axis = unit(-d + side * rng.uniform(.04, .14) - UP * .05)
                        weather = float(np.clip(.25 + age + rng.normal(0, .2), 0, 1))
                        base = p + side * (r + STALK_REACH * size) + d * .25 * size
                        self.pine.cones.append((base, axis, side, size, weather))
                s -= rng.uniform(.45, 1.1)

    # ---- roots ---------------------------------------------------------
    def roots(self):
        rng = self.rng
        t = self.t
        n = int(rng.integers(5, 9))
        r0 = t['dbh'] / 2
        # The flare scales with the trunk: a sapling's roots are under ground.
        h0 = float(np.clip(.7 * r0, .04, .35))
        for i in range(n):
            az = 2 * pi * (i + rng.uniform(-.25, .25)) / n
            L = rng.uniform(.6, 1.8) * (.6 + t['size']) * min(1., .4 + 2 * r0)
            L = min(L, 1.5 - r0 * .5)
            out = horizontal(az)
            # From 0.9 m out they dive, and they end 1.5 m out: on a slope no root ends in the air.
            pts = [out * r0 * .45 + UP * h0]
            for u in np.linspace(.15, 1, 6):
                pts.append(out * (r0 * .5 + L * u) + horizontal(az + pi / 2) * .12 * np.sin(3 * u + i) * min(1., 3 * r0)
                           + UP * (h0 * .85 * (1 - u) ** 2 - .14 * u - 2.2 * max(0., r0 * .5 + L * u - .9)))
            pts = np.array(pts)
            rad = r0 * rng.uniform(.25, .42) * np.linspace(1, .25, len(pts)) ** 1.2 + .01
            self.pine.add(Limb(pts, rad, -1, 0, bark=1.))

    def grow(self):
        stems = self.stems()
        self.roots()
        self.stem_whorls(stems)
        # Street-tree clearance over the sidewalk and the road.
        self.pine.tufts = [tf for tf in self.pine.tufts if tf[0][2] >= clearance(tf[0])[0]]
        self.shed_bare_ends()
        self.cone_whorls()
        return self.pine

    def shed_bare_ends(self):
        """A shoot that carries no needles dies and falls: no live stem or
        limb runs on bare past its foliage. Side limbs are shed back to
        their last foliage (or to a live branch that still carries some);
        a stem's bare top dies and stands as a short, grey snag with a
        snapped end above the crown, the rest long gone."""
        limbs = self.pine.limbs
        T = np.array([tf[0] for tf in self.pine.tufts]) if self.pine.tufts else np.zeros((0, 3))
        kids = {}
        for i, l in enumerate(limbs):
            kids.setdefault(l.parent, []).append(i)
        gone = set()

        def drop(i):
            gone.add(i)
            for j in kids.get(i, []):
                drop(j)

        def leafy(pts):
            near = T[(np.abs(T - pts.mean(0)) < np.ptp(pts, 0) / 2 + 1.).all(1)]
            if not len(near):
                return np.zeros(len(pts), bool)
            return (np.linalg.norm(pts[:, None] - near[None], axis=2) <= 1.).any(1)

        for order in (2, 1, 0):
            for i, l in enumerate(list(limbs)):
                if l.order != order or l.dead or i in gone:
                    continue
                if order == 0 and any(limbs[j].order == 0 for j in kids.get(i, [])):
                    continue   # a trunk below its fork: the leaders carry on
                ok = leafy(l.pts)
                keep = int(np.flatnonzero(ok)[-1]) if ok.any() else -1
                base = {j: int(np.linalg.norm(l.pts - limbs[j].pts[0], axis=1).argmin())
                        for j in kids.get(i, []) if j not in gone}
                for j, b in base.items():
                    if not limbs[j].dead:
                        keep = max(keep, b)
                if keep >= len(l.pts) - 2:
                    continue
                if keep < 0 and order > 0:
                    drop(i)
                    continue
                k = max(keep + 1, 1)
                for j, b in base.items():
                    if b > k:
                        drop(j)
                pts, rad = l.pts, l.rad
                l.pts, l.rad = pts[:k + 1], rad[:k + 1]
                if order == 0:
                    # The bare top died: a short snag, the rest gone.
                    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts[k:], axis=0), axis=1))]
                    m = max(2, int(np.searchsorted(arc, .8 + .8 * self.t['size'])) + 1)
                    sp = pts[k:k + m + 1]
                    u = np.linspace(0, 1, len(sp))
                    limbs.append(Limb(sp, min(float(rad[k]), .045) * (1 - .3 * u) + .004, 1, i,
                                      dead=True, broken=True, bark=.3))
        if gone:
            keep = [i for i in range(len(limbs)) if i not in gone]
            new = {old: n for n, old in enumerate(keep)}
            out = []
            for old in keep:
                l = limbs[old]
                if l.parent >= 0:
                    l.parent = new[l.parent]
                out.append(l)
            self.pine.limbs = out


def grow(seed):
    return Grower(seed).grow()


def stats(pine):
    t = dict(pine.traits)
    t['limbs'] = len(pine.limbs)
    t['dead'] = sum(l.dead for l in pine.limbs)
    t['tufts'] = len(pine.tufts)
    t['cone_count'] = len(pine.cones)
    pts = np.vstack([l.pts for l in pine.limbs])
    t['crown_width_m'] = round(float(np.ptp(pts[:, 0]) + np.ptp(pts[:, 1])) / 2, 2)
    t['top_m'] = round(float(pts[:, 2].max()), 2)
    return t


if __name__ == '__main__':
    import json
    import sys
    for s in map(int, sys.argv[1:] or range(1, 11)):
        print(json.dumps(stats(grow(s))))
