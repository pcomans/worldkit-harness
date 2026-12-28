"""Monterey cypress (Hesperocyparis macrocarpa, syn. Cupressus macrocarpa)
as it grows along coastal streets. Pure NumPy, no Blender. Metres, Z up,
the trunk's foot at the origin, the street on the -Y side.

A specimen is a set of limbs (polylines with radii) that each start inside
their parent, foliage sprays (instanced, one card each in the game) and cone
clusters. The seed decides everything: size from the city's inventory,
where it stands (a curb cutout, a lawn strip behind the sidewalk, a median),
its habit, stems, crown shape, wind shear, which limbs became scaffolds.

The rules follow the species as it grows in the city:

- Young trees keep a leader in a dense, narrow-to-broad cone of ascending,
  irregular branches, clothed in foliage almost to the trunk.
- With age the leader gives way: a short massive bole (or two or three
  stems from a low fork) breaks up into a few heavy, sinuous, ascending
  scaffold limbs, and the crown becomes broad, dark and flat-topped or
  domed, made of dense layered masses ("shelves") of foliage at the ends of
  near-horizontal branch systems, with dark gaps between the tiers through
  which the limbs show.
- Foliage lives in a thick shell of light; inside it the branches are bare
  and carry dead twigs.
- Street pruning: 8 ft clear over the sidewalk, 14 ft over the road; over a
  lawn strip the skirt is lifted to mowing height. Wood that would hang into
  a clearance is cut back, leaving a flush wound.
- Coastal wind shears the crown: shorter and lower on the windward side.
"""
from dataclasses import dataclass, field
from math import pi

import numpy as np

from cone import STALK_REACH

UP = np.array([0., 0., 1.])
FT = .3048
# The city's rules, 8 ft over a sidewalk and 14 ft over a road, with a
# margin: the game scales a model to the trunk it stands for.
CLEAR_WALK = 8 * FT + .3       # 2.74 m over the sidewalk
CLEAR_ROAD = 14 * FT + .45     # 4.72 m over the road
SPRAY_HANG = .35               # how far a spray's leaves reach below its anchor

# Street inventory sample (see README):
# DBH in inches at these quantiles.
DBH_Q = np.array([0., .1, .25, .5, .75, .9, .99, 1.])
DBH_IN = np.array([2., 3., 12., 28., 42., 50., 75., 105.])
# Seeds 1-3 are the game's size anchors (it scales every tree from the
# nearest of them): small, median and large.
ANCHOR_Q = {1: .17, 2: .5, 3: .86}
# Height and crown spread against DBH for open-grown street and park trees
# (SelecTree: 40-70 ft tall, 30-50 ft wide; the city's old boulevard trees
# are broad and often pruned back).
ALLOM_DBH = np.log([2., 4., 8., 16., 28., 45., 70., 105.])
ALLOM_H = np.log([2.8, 4.2, 6.8, 10.5, 14., 17.5, 21., 24.])
ALLOM_W = np.log([1.3, 2.2, 4., 7.5, 11.5, 15., 18., 20.])

# The game takes one card per spray: keep a tree's sprays within this.
MAX_SPRAYS = 22000


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def horizontal(azimuth):
    return np.array([np.cos(azimuth), np.sin(azimuth), 0.])


def perpendicular(d):
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    return unit(np.cross(d, a))


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


@dataclass
class Limb:
    pts: np.ndarray          # (N, 3) centreline
    rad: np.ndarray          # (N,) radius
    order: int               # 0 stem or scaffold, 1 branch, 2-3 laterals, 4 twig, -1 root
    parent: int              # index of the parent limb, -1 for the trunk
    dead: bool = False
    broken: bool = False     # ends in a break or a cut, not a growing tip
    bark: float = 0.         # 1 on the old trunk, 0 on young twigs (bark thickness)


@dataclass
class Site:
    """Where the tree stands, across the street (y). The road is y < curb
    (and y > far_curb for a median); the sidewalk is walk[0] < y < walk[1];
    the rest is planted ground (a lawn strip, a front yard or a median)."""
    kind: str                # 'cutout', 'yard' or 'median'
    curb: float
    walk: tuple              # (y0, y1) or None
    far_curb: float = None
    well: float = 0.         # half size of a cutout's square well
    lawn_clear: float = 1.5  # lifted skirt over planted ground

    def zone(self, y):
        y = np.asarray(y, float)
        z = np.full(y.shape, 'lawn', dtype=object)
        if self.walk is not None:
            z[(y > self.walk[0]) & (y < self.walk[1])] = 'walk'
        z[y < self.curb] = 'road'
        if self.far_curb is not None:
            z[y > self.far_curb] = 'road'
        return z

    def clearance(self, p):
        """Lowest height live wood and foliage may reach over point(s) p."""
        p = np.atleast_2d(p)
        y = p[:, 1]
        c = np.full(len(p), self.lawn_clear)
        if self.walk is not None:
            c = np.where((y > self.walk[0] - .5) & (y < self.walk[1] + .5), CLEAR_WALK, c)
        c = np.where(y < self.curb + .5, CLEAR_WALK, c)
        c = np.where(y < self.curb + .3, CLEAR_ROAD, c)
        if self.far_curb is not None:
            c = np.where(y > self.far_curb - .5, CLEAR_WALK, c)
            c = np.where(y > self.far_curb - .3, CLEAR_ROAD, c)
        return c


@dataclass
class Cypress:
    seed: int
    traits: dict
    site: Site
    limbs: list = field(default_factory=list)
    sprays: list = field(default_factory=list)   # (pos, dir, scale, vigour, compound)
    cones: list = field(default_factory=list)    # (pos, axis, side, size, weathering)
    cuts: int = 0                                 # limbs cut back for clearance

    def add(self, limb):
        self.limbs.append(limb)
        return len(self.limbs) - 1


def dbh_inches(seed):
    """The specimen's trunk diameter from the city's distribution: seeds
    1-3 at fixed quantiles, others stepping through it by the golden ratio
    so any ten consecutive seeds span young and old trees."""
    jitter = np.random.default_rng(np.random.SeedSequence([seed, 1167, 7])).uniform(-.015, .015)
    q = ANCHOR_Q.get(seed, (seed * .6180339887 + .5) % 1)
    q = float(np.clip(q + jitter, .01, .995))
    return float(np.interp(q, DBH_Q, DBH_IN)), q


def choose_site(seed, dbh_in, rng):
    """The city's cypresses: about a third on the property side of the
    sidewalk in a lawn strip, a third
    in curb-side cutouts, the rest in medians and front yards. Small trees
    stand mostly in the lawn strips."""
    q = (seed * .7548776662 + .3) % 1
    fixed = {1: 'yard', 2: 'yard', 3: 'cutout'}
    if seed in fixed:
        kind = fixed[seed]
    elif dbh_in < 8:
        kind = 'yard' if q < .65 else ('cutout' if q < .85 else 'median')
    else:
        kind = 'yard' if q < .45 else ('cutout' if q < .82 else 'median')
    r_trunk = dbh_in * .0254 / 2
    if kind == 'cutout':
        # A 3-4 ft square cutout at the curb, widened round an old trunk.
        well = max(rng.choice([.46, .61]), r_trunk * 1.35 + .25)
        curb = -(well + rng.uniform(.25, .45))
        # The sidewalk runs from the curb to the property line; a front
        # yard's lawn beyond.
        prop = curb + rng.uniform(3., 4.6)
        return Site('cutout', float(curb), (float(curb), float(max(prop, well + .8))), well=float(well),
                    lawn_clear=float(rng.uniform(1.6, 2.2)))
    if kind == 'yard':
        # Behind the sidewalk in a lawn strip: the trunk 1.2-4 m back from
        # the walk, more for a big tree; a grass verge at the curb.
        back = rng.uniform(1.2, 2.2) + min(2., r_trunk * 3.)
        walk1 = -back
        walk0 = walk1 - rng.uniform(1.5, 2.3)
        curb = walk0 - rng.choice([0., 0., rng.uniform(.6, 1.4)])
        return Site('yard', float(curb), (float(walk0), float(walk1)),
                    lawn_clear=float(rng.uniform(.6, 1.4) if dbh_in < 8 else rng.uniform(1.6, 2.4)))
    w = rng.uniform(2.4, 4.5) + r_trunk
    return Site('median', -w, None, far_curb=w, lawn_clear=float(rng.uniform(1.6, 2.4)))


def specimen_traits(seed):
    """The specimen-level choices, all drawn from the seed."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1167, 1]))
    dbh_in, q = dbh_inches(seed)
    L = np.log(dbh_in)
    height = float(np.exp(np.interp(L, ALLOM_DBH, ALLOM_H) + rng.normal(0, .06)))
    width = float(np.exp(np.interp(L, ALLOM_DBH, ALLOM_W) + rng.normal(0, .08)))
    # 0 a young tree with its leader, 1 an old one broken up into scaffolds.
    mature = float(smoothstep(10., 34., dbh_in))
    exposure = float(rng.beta(1.3, 3.))
    stems_draw = rng.uniform()
    stems = 1 if dbh_in < 14 or stems_draw < .68 else (2 if stems_draw < .92 else 3)
    t = dict(
        seed=seed,
        quantile=round(q, 3),
        dbh_in=round(dbh_in, 2),
        dbh_m=round(dbh_in * .0254, 4),
        height=round(height, 2),
        width=round(width, 2),
        mature=round(mature, 3),
        stems=stems,
        # Stems part well below breast height (each then taped on its own)
        # or well above it (the bole taped), never at it.
        fork=round(float(low_or_high(rng.uniform())), 2) if stems > 1 else None,
        # Where the leader gives out into scaffold limbs (fraction of height).
        breakup=round(float(rng.uniform(.22, .42)), 3),
        scaffolds=int(rng.choice([3, 4, 4, 5, 5, 6])),
        # The crown: widest at `peak` of its depth, rounding over to a flat
        # top (`flat`, higher is flatter); a young tree is a cone.
        peak=round(float(.08 + .15 * rng.uniform() + .35 * mature), 3),
        flat=round(float(1.2 + mature * rng.uniform(3., 7.) + exposure * 2.), 3),
        exposure=round(exposure, 3),
        wind=round(float(rng.uniform(0, 2 * pi)), 3),
        lean=round(float(rng.uniform(0, .04) + .12 * exposure * rng.uniform(.3, 1.)), 3),
        lean_dir=round(float(rng.uniform(0, 2 * pi)), 3),
        sinuous=round(float(.2 + .8 * mature * rng.uniform(.4, 1.)), 3),
        # How strongly the foliage is gathered into tiers with gaps between.
        tiers=round(float(mature * rng.uniform(.05, .3)), 3),
        density=round(float(rng.uniform(.9, 1.15)), 3),
        droop=round(float(rng.uniform()), 3),
        vigour_spread=round(float(rng.uniform(.2, .45)), 3),
        dead_twigs=round(float(rng.uniform(.3, 1.)), 3),
        cones=round(float(smoothstep(4., 14., dbh_in) * rng.uniform(.4, 1.)), 3),
    )
    # Young trees fill their envelope to near the ground; an old one's skirt
    # is lifted. The crown's base, before the street's clearances.
    t['crown_base'] = round(float(np.clip((.04 + .14 * mature) * height + rng.normal(0, .3), .3, .4 * height)), 2)
    t['nursery'] = bool(dbh_in < 4.)
    # Form: a sheltered middle-aged cypress often keeps its leader, upright
    # and broadly pyramidal, before it spreads; young trees range from
    # narrow to broad and bushy.
    form = np.random.default_rng(np.random.SeedSequence([seed, 1167, 9])).uniform(size=3)
    t['leader'] = bool(12. <= dbh_in <= 42. and exposure < .3 and form[0] < .3)
    if t['leader']:
        t.update(stems=1, fork=None, height=round(height * 1.05, 2), width=round(width * .85, 2),
                 peak=round(float(.1 + .12 * form[2]), 3), flat=round(float(1.4 + .8 * form[2]), 3),
                 tiers=round(t['tiers'] * .3, 3), sinuous=round(t['sinuous'] * .6, 3))
    elif dbh_in < 12.:
        shape = 'narrow' if form[1] < .25 else ('broad' if .45 < form[1] <= .72 else 'cone')
        k = {'broad': 1.3, 'narrow': .78, 'cone': 1.}[shape]
        t['young_form'] = shape
        t['width'] = round(width * k, 2)
        if shape == 'broad':
            t.update(peak=round(t['peak'] + .15, 3), flat=round(t['flat'] + 1.5, 3))
    return t


class Envelope:
    """Where the crown's light shell lies: a radius at each height and
    direction about the tree's (leaning) axis, a top that is lower on the
    windward side, and an underside on the street's clearances."""

    def __init__(self, t, site, axis_top):
        self.t = t
        self.site = site
        self.h = t['height']
        self.base = t['crown_base']
        self.radius = t['width'] / 2
        self.peak = t['peak']
        self.flat = t['flat']
        self.top = np.asarray(axis_top, float)
        self.wind = horizontal(t['wind'])     # the way the wind blows (to leeward)
        self.e = t['exposure']
        rng = np.random.default_rng(np.random.SeedSequence([t['seed'], 1167, 5]))
        self.lump_k = np.array([1, 2, 3, 5])
        self.lump_a = rng.normal(0, 1, 4) * np.array([.07, .09, .07, .05]) * (.5 + t['mature'])
        self.lump_p = rng.uniform(0, 2 * pi, 4)
        self.lump_z = rng.uniform(-3, 3, 4)

    def axis(self, z):
        z = np.asarray(z, float)
        return self.top[None, :2] * np.clip(z / self.h, 0, 1)[..., None]

    def r(self, z, dirs):
        """Crown radius at heights z towards horizontal unit directions dirs (N, 3)."""
        z = np.atleast_1d(np.asarray(z, float))
        dirs = np.atleast_2d(dirs)
        tt = np.clip((z - self.base) / max(self.h - self.base, 1e-3), 0, 1)
        pk = self.peak
        below = .55 + .45 * np.sin(.5 * pi * np.clip(tt / pk, 0, 1)) ** .8
        above = np.clip(1 - np.clip((tt - pk) / (1 - pk), 0, 1) ** self.flat, 0, 1) ** (.5 + .4 * (1 - self.t['mature']))
        shape = np.where(tt < pk, below, above)
        lee = (dirs[:, :2] @ self.wind[:2])
        az = np.arctan2(dirs[:, 1], dirs[:, 0])
        lump = (self.lump_a[None, :] * np.sin(self.lump_k[None, :] * az[:, None] + self.lump_p[None, :]
                                               + self.lump_z[None, :] * tt[:, None])).sum(1)
        return self.radius * shape * (1 + .32 * self.e * lee) * (1 + lump)

    def top_at(self, p):
        """The crown's top over point(s) p: sheared lower to windward."""
        p = np.atleast_2d(p)
        off = p[:, :2] - self.top[None, :2]
        lee = (off @ self.wind[:2]) / max(self.radius, 1.)
        return self.h * (1 + .1 * self.e * np.clip(lee, -1.2, 1.2))

    def depth(self, p):
        """How far inside the shell a point is (negative outside)."""
        p = np.atleast_2d(p)
        off = p[:, :2] - self.axis(p[:, 2])
        dist = np.linalg.norm(off, axis=1)
        dirs = np.zeros_like(p)
        dirs[:, :2] = off / np.maximum(dist, 1e-6)[:, None]
        dirs[dist < 1e-6, 0] = 1.
        side = self.r(p[:, 2], dirs) - dist
        top = self.top_at(p) * 1.01 - p[:, 2]
        floor = np.maximum(self.base, self.site.clearance(p) + .25)
        bottom = 1.6 * (p[:, 2] - floor) + .4 * np.maximum(side, 0)
        return np.minimum(np.minimum(side, top + .35 * side), bottom)


class Grower:
    def __init__(self, seed):
        self.t = specimen_traits(seed)
        t = self.t
        self.rng = np.random.default_rng(np.random.SeedSequence([seed, 1167, 2]))
        site = choose_site(seed, t['dbh_in'], np.random.default_rng(np.random.SeedSequence([seed, 1167, 3])))
        self.tree = Cypress(seed, t, site)
        self.site = site
        self.lean = horizontal(t['lean_dir'])
        # The crown leans with the trunk and away from the wind.
        top = self.lean * t['lean'] * t['height'] * .5 + horizontal(t['wind']) * t['exposure'] * .08 * t['height']
        top[2] = t['height']
        self.env = Envelope(t, site, top)
        # A smooth 3D field that gathers the foliage into tiers with gaps.
        self.tier_k = self.rng.normal(0, 1, (4, 3)) * np.array([.25, .25, .6])
        self.tier_ph = self.rng.uniform(0, 2 * pi, 4)
        self.tier_period = self.rng.uniform(1.4, 2.4) * (.6 + .4 * t['mature'])
        self.tier_phase = self.rng.uniform(0, 1)
        self.big = []        # (pts, rad, limb index) of wood thick enough to collide with
        self.forced = set()  # ids of the sprays on the stems' tops
        self.p_big = float(smoothstep(12., 40., t['dbh_in']))

    # ---- helpers -------------------------------------------------------
    def clearance(self, p):
        return self.site.clearance(p)

    def tier(self, p):
        """1 in a foliage tier, falling to 0 in the dark gap above it."""
        p = np.atleast_2d(p)
        warp = np.sin(p @ self.tier_k.T + self.tier_ph).sum(1) * .35
        ph = (p[:, 2] / self.tier_period + self.tier_phase + warp) % 1.
        return smoothstep(.0, .25, ph) * (1 - smoothstep(.62, .95, ph))

    def wiggle(self, amp, freq):
        k = self.rng.uniform(.6, 1.4, 3) * freq
        ph = self.rng.uniform(0, 2 * pi, 3)
        ax = unit(self.rng.normal(0, 1, (3, 3)))

        def f(u):
            return amp * (np.sin(k * u * 2 * pi + ph)[:, None] * ax).sum(0)
        return f

    @staticmethod
    def arc(pts):
        return np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]

    @staticmethod
    def at(pts, arc, s):
        i = int(np.clip(np.searchsorted(arc, s) - 1, 0, len(arc) - 2))
        f = (s - arc[i]) / max(arc[i + 1] - arc[i], 1e-9)
        return pts[i] + (pts[i + 1] - pts[i]) * f

    @staticmethod
    def dir_at(pts, arc, s):
        i = int(np.clip(np.searchsorted(arc, s) - 1, 0, len(arc) - 2))
        return unit(pts[i + 1] - pts[i])

    def curve(self, p0, d0, p1, d1, step, wobble=0., bend=.4):
        """A cubic from p0 leaving along d0 to p1 arriving along d1, with a
        slow sideways wobble that vanishes at both ends."""
        L = np.linalg.norm(p1 - p0)
        n = max(3, int(np.ceil(L / step)) + 1)
        u = np.linspace(0, 1, n)[:, None]
        a, b = p0 + d0 * L * bend, p1 - d1 * L * bend
        pts = (1 - u) ** 3 * p0 + 3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u ** 2 * b + u ** 3 * p1
        if wobble:
            w = self.wiggle(wobble * L, self.rng.uniform(.8, 1.6))
            pts = pts + np.array([w(x) for x in u[:, 0]]) * (np.sin(pi * u) ** 1.2)
        return pts

    def profiled(self, p0, out, L, el, wobble=.15, step=.15):
        """A path from an elevation profile el(u) heading out along `out`."""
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
        """A limb from p0 to target whose elevation follows profile(u, shift)."""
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
            shift += want - np.arctan2(v[2], np.linalg.norm(v[:2]))
        self.rng.bit_generator.state = state
        L = np.linalg.norm(chord) / max(np.linalg.norm(pts[-1] - p0), 1e-6)
        pts = self.profiled(p0, out, L, lambda u: profile(u, shift), wobble, step=min(.2, max(L / 10, .04)))
        u = np.linspace(0, 1, len(pts))[:, None]
        return pts + (target - pts[-1]) * u ** 2

    def collides(self, pts, rad, skip=(), start_free=0.):
        """Whether a new limb would pass through wood already grown (other
        than `skip`, beyond `start_free` metres from its start)."""
        arc = self.arc(pts)
        keep = arc >= start_free
        if not keep.any():
            return False
        q, rq = pts[keep], rad[keep]
        lo, hi = q.min(0) - 1.5, q.max(0) + 1.5
        for opts, orad, oi in self.big:
            if oi in skip:
                continue
            inside = ((opts >= lo) & (opts <= hi)).all(1)
            if not inside.any():
                continue
            o, orr = opts[inside], orad[inside]
            d = np.linalg.norm(q[:, None, :] - o[None], axis=2) - rq[:, None] - orr[None, :]
            if d.min() < .05:
                return True
        return False

    def register(self, li):
        l = self.tree.limbs[li]
        if l.rad.max() > .03:
            self.big.append((l.pts, l.rad, li))

    # ---- stems ---------------------------------------------------------
    def stem_radius(self, z, r0, H):
        """The bole's radius, r0 at breast height (1.37 m), plus the bark
        the carving takes off."""
        def shape(z):
            taper = np.clip(1 - np.maximum(z, 0) / (H * 1.05), .04, 1) ** .6
            # The butt flares into the roots.
            return taper * (1 + .45 * np.exp(-np.maximum(z, -.3) / (.35 + r0)))
        return r0 * shape(z) / shape(np.array(1.37)) + .008

    def stem_path(self, p, d0, r_fork, rr, az, ztop, reach, spread, lean, base):
        """One stem from the top of the bole p, out towards azimuth az."""
        t, env = self.t, self.env
        out = horizontal(az)
        # Each stem keeps to its own side of the crown.
        tgt = np.r_[env.axis(ztop)[0] * .5, ztop] + out * env.r(ztop, out[None])[0] * reach
        tgt[2] = min(tgt[2], env.top_at(tgt)[0] - .6)
        # Starting low in the bole's top and a little out: the stems' bases
        # swell out of it, the union broader than the bole below.
        # (Not down to breast height, where the bole is taped.)
        sink = r_fork * .9 if p[-1, 2] < BREAST else min(r_fork * .9, p[-1, 2] - 1.75)
        start = p[-1] - d0 * sink + out * r_fork * .12
        # Leaving steeply, then sinuous and ascending.
        sd = unit(UP * 1.3 + out * spread + lean)
        path = self.curve(start, sd, tgt, unit(UP * 1.5 + out * .3), .15, .015 + .035 * t['sinuous'], bend=.35)

        def radius(path):
            u = self.arc(path) / self.arc(path)[-1]
            # Inside the bole the stem starts slim, so no edge of it shows;
            # it swells to its full girth where it leaves the bole.
            # It starts slim inside the bole and swells as it leaves it, so
            # no edge of it shows and the union is broad.
            grow_in = .5 + .54 * smoothstep(0., sink + .2 * r_fork, self.arc(path)) \
                - .04 * smoothstep(sink + .2 * r_fork, sink + 1.5 * r_fork, self.arc(path))
            return (rr * np.clip(1 - u, 0, 1) ** .8 + .01) * grow_in
        rad2 = radius(path)
        if self.collides(path, rad2, skip={base}, start_free=.8):
            # Two stems would run through each other: lean this one out.
            path = self.curve(start, unit(sd + out * .5), tgt + out * .8, unit(UP + out * .5), .15, .03, bend=.35)
            rad2 = radius(path)
        return path, rad2

    def stems(self):
        """The trunk and the stems it carries: a leader to the top on a young
        tree; a bole that breaks up into scaffold limbs on an old one, or two
        or three stems from a low fork."""
        t, rng, env = self.t, self.rng, self.env
        H = t['height']
        r0 = t['dbh_m'] / 2
        lean = self.lean * t['lean'] + horizontal(t['wind']) * .08 * t['exposure']
        d0 = unit(UP + lean * 1.5)
        mature = t['mature']
        if t['stems'] > 1:
            fork = t['fork']
        elif mature > .3 and not t['leader']:
            fork = H * t['breakup'] * (1.3 - .5 * mature)
        else:
            fork = None
        wig = self.wiggle(.03 + .1 * t['sinuous'], 1.2)
        if fork is None:
            # A leader to the top.
            top = env.top + np.array([0, 0, 0.])
            p = self.curve(np.array([0, 0, -.35]), d0, top, unit(UP + lean * .3), .15, .02 + .05 * t['sinuous'])
            z = p[:, 2]
            rad = self.stem_radius(z, r0, H)
            si = self.tree.add(Limb(p, rad, 0, -1, bark=1.))
            self.register(si)
            self.leaders = [si]
            return [si]
        end = np.array([0, 0, 0.]) + d0 * fork + np.r_[wig(.5)[:2] * .2, 0]
        end[2] = fork
        p = self.curve(np.array([0, 0, -.35]), d0, end, unit(d0 + UP), .12, .015)
        rad = self.stem_radius(p[:, 2], r0, H)
        # The bole rounds off inside the stems it carries.
        along = self.arc(p)
        to_end = along[-1] - along
        # Not below breast height where the bole is taped (a fork below it
        # is taped on its stems).
        round_off = .25 * (1 - np.clip(to_end / (2.5 * rad[-1]), 0, 1)) ** 1.5
        if fork >= BREAST:
            round_off = round_off * smoothstep(1.5, 1.85, p[:, 2])
        rad = rad * (1 - round_off)
        base = self.tree.add(Limb(p, rad, 0, -1, bark=1.))
        self.register(base)
        n = t['stems'] if t['stems'] > 1 else t['scaffolds']
        r_fork = rad[-1] / .7
        phase = rng.uniform(0, 2 * pi)
        stems = [base]
        self.leaders = []
        shares = rng.uniform(.6, 1.2, n)
        if t['stems'] > 1:
            shares[0] *= 1.4
        shares /= shares.sum()
        for i in range(n):
            az0 = phase + 2 * pi * (i + rng.uniform(-.18, .18)) / n
            # Where this stem's top ends up: high in the crown, on its side.
            if t['stems'] > 1:
                ztop = H * rng.uniform(.9, 1.)
                reach = rng.uniform(.2, .4)
            else:
                ztop = H * rng.uniform(.8, .98)
                reach = rng.uniform(.35, .6) * (.7 + .3 * mature)
            rr = r_fork * shares[i] ** (1 / 2.3) * rng.uniform(.95, 1.05)
            spread = rng.uniform(.4, .9)
            # A stem the street's traffic would hit has long been taken
            # off: the stems kept lean away from the clearances.
            for turn in (0., .35, -.35, .7, -.7, 1.05, -1.05, 1.4, -1.4, 1.75, -1.75, 2.1, -2.1):
                path, rad2 = self.stem_path(p, d0, r_fork, rr, az0 + turn, ztop, reach, spread, lean, base)
                # (Over the sidewalk a low stem is part of the trunk people
                # walk round; over the road it is not.)
                road = self.clearance(path) >= CLEAR_ROAD
                if (path[road, 2] - rad2[road] >= CLEAR_ROAD + .05).all():
                    break
            else:
                raise ValueError(f'seed {t["seed"]}: no way for stem {i} to keep clear of the street')
            si = self.tree.add(Limb(path, rad2, 0, base, bark=1.))
            self.register(si)
            stems.append(si)
            self.leaders.append(si)
        if p[-1, 2] < BREAST:
            # Stems parted below breast height: together they tape what the
            # tree's diameter says (arborists' sqrt of the sum of squares).
            got = measured_dbh(self.tree)
            k = (t['dbh_m'] / (got / 100)) ** 1 if got else 1.
            for si in stems[1:]:
                L = self.tree.limbs[si]
                L.rad = (L.rad - BARK) * k + BARK
        return stems

    # ---- branches ------------------------------------------------------
    def branches(self, stems):
        """Branches along each stem from the crown's base up, spiralling
        round it, each grown out to the crown's shell."""
        rng, t, env = self.rng, self.t, self.env
        for si in stems:
            stem = self.tree.limbs[si]
            pts = stem.pts
            arc = self.arc(pts)
            if stem.parent < 0 and si not in self.leaders:
                continue    # a bole below the break-up carries few branches
            z0 = max(.6, min(env.base, pts[-1, 2] - 1.))
            s = float(np.interp(z0, pts[:, 2], arc)) if pts[-1, 2] > z0 else arc[-1]
            s = max(s, .3)
            phase = rng.uniform(0, 2 * pi)
            young = t['mature'] < .3
            gap = (.16, .32) if young else (.22, .48)
            while s < arc[-1] - .2:
                p0 = self.at(pts, arc, s)
                phase += 2.39996 + rng.normal(0, .35)
                self.branch(si, stem, arc, s, phase)
                if rng.uniform() < (.5 if young else .35):
                    self.branch(si, stem, arc, s + .05, phase + pi + rng.normal(0, .5))
                s += rng.uniform(*gap) * (1.3 if p0[2] < env.base else 1.)
            self.sprays(si, 1., tip_only=not young)

    def branch(self, si, stem, arc, s, az):
        t, rng, env = self.t, self.rng, self.env
        if stem.order == 0 and stem.parent >= 0 and s < 2.6 * stem.rad.max():
            return      # not out of the union, where the stems press together
        H = t['height']
        p0 = self.at(stem.pts, arc, s)
        r_parent = float(np.interp(s, arc, stem.rad))
        out = horizontal(az)
        z = p0[2]
        mature = t['mature']
        # On a scaffold or stem off the axis, branches grow outward, not back
        # across the crown.
        off = p0[:2] - env.axis(z)[0]
        tc = np.clip((z - env.base) / max(H - env.base, 1e-3), 0, 1)
        vig = float(np.exp(rng.normal(0, t['vigour_spread'])))
        inward = np.linalg.norm(off) > .6 + .1 * env.radius and np.dot(unit(off), out[:2]) < -.15
        climb = inward
        if inward:
            # Back across the crown only high up, short and climbing: they
            # fill the top between diverging stems.
            if tc < .4:
                return
            z_tip = min(z + rng.uniform(1.2, 2.6), float(env.top_at(np.r_[env.axis(z)[0], z])[0]) - .4)
            target = np.r_[env.axis(z_tip)[0] + off * rng.uniform(-.2, .35), z_tip]
        else:
            # Where the tip ends up: out on the shell, a little above the start.
            rise = (.25 + .15 * (1 - mature)) * (1 - tc) + rng.normal(0, .05)
            z_tip = z + max(.1, (H - z) * np.clip(rise, .03, .7))
            reach = float(env.r(z_tip, out[None])[0]) * float(np.clip(vig, .5, 1.1)) ** .6 * rng.uniform(.9, 1.05)
            if mature > .3 and tc > .45 and rng.uniform() < .5:
                # High in an old crown, half the branches climb to its flat
                # top instead of reaching for its rim: the top is in leaf.
                reach *= rng.uniform(.25, .7)
                q = np.r_[env.axis(z)[0], z] + out * reach
                z_tip = max(z + .3, float(env.top_at(q)[0]) - rng.uniform(.4, 1.4))
                climb = True
            target = np.r_[env.axis(z_tip)[0], z_tip] + out * reach
        if np.linalg.norm(target - p0) < .35:
            return
        # The profile: a young tree's branches ascend; an old tree's leave
        # ascending, level out under their own weight into the tiers and
        # turn their tips up.
        if mature < .3:
            el0 = .75 + rng.normal(0, .12)
            dip, tip = 0., rng.uniform(.5, .9)
        else:
            el0 = .9 - .3 * mature * (1 - tc) + rng.normal(0, .12)
            dip = (.15 + .35 * t['droop']) * mature * (1 - tc) ** .8 * rng.uniform(.6, 1.3)
            tip = rng.uniform(.25, .7)

        def profile(u, shift):
            up = (u * u * (3 - 2 * u)) ** 1.4
            return np.clip(el0 + shift * (1 - .6 * up) - dip * np.sin(pi * np.clip(u * 1.2, 0, 1))
                           + (tip - el0) * up, -1.1, 1.45)
        pts = self.aimed(p0, target, profile, .08 + .22 * t['sinuous'])
        L = self.arc(pts)[-1]
        frac = .45 + .2 * vig if mature < .3 else .35 + .22 * vig
        r = r_parent * min(frac, .7) * (.75 + .25 * (1 - tc))
        r = max(min(r, .035 + L * .03), min(.012 + L * .008, .45 * r_parent))
        rad = r * np.clip(1 - np.linspace(0, 1, len(pts)), 0, 1) ** .85 + min(.006, .15 * r)
        pts, rad, cut = self.clear(pts, rad)
        if pts is None:
            self.knot(si, stem, arc, s, az, r)
            return
        if self.collides(pts, rad, skip={si, stem.parent}, start_free=r_parent * .9):
            return
        li = self.tree.add(Limb(pts, rad, 1, si, broken=cut, bark=float(np.clip(r / .15, 0, 1))))
        self.register(li)
        self.laterals(li, 2, vig)
        # A branch climbing through the top is in leaf along its length.
        self.sprays(li, 1., full=climb)

    def clear(self, pts, rad):
        """Cut a limb back where it would hang into the street's clearances,
        to a little before it does. None if nothing worth keeping is left."""
        low = np.flatnonzero(pts[:, 2] - rad < self.clearance(pts) + .05)
        if not len(low):
            return pts, rad, False
        k = low[0]
        arc = self.arc(pts)
        keep = arc[k] - .25
        if keep < .6:
            self.tree.cuts += 1
            return None, None, True
        j = int(np.searchsorted(arc, keep))
        self.tree.cuts += 1
        return pts[:j + 1], rad[:j + 1], True

    def knot(self, si, stem, arc, s, az, r):
        """A pruning wound or a shed branch: a short stub swallowed by the bark."""
        if r < .03:
            return
        p0 = self.at(stem.pts, arc, s)
        r_parent = float(np.interp(s, arc, stem.rad))
        d = unit(horizontal(az) + UP * .2)
        # Cut flush outside the collar: a flat face in a rim of woundwood.
        L = r_parent + self.rng.uniform(-.002, .005)
        pts = np.array([p0 + d * L * f for f in (0, .4, .8, 1.)])
        rr = min(.05, r * .45) + .006
        self.tree.add(Limb(pts, rr * np.array([1., 1., 1., 1.]), 1, si, dead=True, broken=True, bark=.8))

    def laterals(self, li, order, vig):
        """Side branches along a branch, spreading in a fan that is nearly
        level on an old tree (the tiers) and ascending on a young one."""
        rng, t = self.rng, self.t
        limb = self.tree.limbs[li]
        arc = self.arc(limb.pts)
        L = arc[-1]
        if L < .4:
            return
        mature = t['mature']
        dense = (.7 + .3 * (1 - mature)) / t['density']
        spacing = (.22 * dense, .45 * dense) if order == 2 else (.12 * dense, .25 * dense)
        # The inner part of an old branch is bare: its foliage sits out at
        # the end in the light.
        bare = (.08 + .32 * mature) if order == 2 else .06
        s = L * rng.uniform(bare, bare + .12) + .1 * rng.uniform()
        side = rng.choice([-1, 1])
        while s < L - .2:
            d = self.dir_at(limb.pts, arc, s)
            p0 = self.at(limb.pts, arc, s)
            flat = unit(np.r_[d[:2], 0]) if np.linalg.norm(d[:2]) > .05 else horizontal(rng.uniform(0, 2 * pi))
            right = np.cross(UP, flat)
            ang = rng.uniform(.35, 1.3)
            out = unit(flat * np.cos(ang) + right * side * np.sin(ang))
            if rng.uniform() < .8:
                side = -side
            remain = L - s
            if order == 2:
                Ls = min(.55 * remain + .3, 1.6 + 2.2 * mature) * rng.uniform(.55, 1.05) * vig ** .3
            else:
                Ls = min(.5 * remain + .15, 1.) * rng.uniform(.5, 1.05)
            if Ls > .25:
                self.lateral(li, limb, arc, s, p0, out, d, Ls, order, vig)
            s += rng.uniform(*spacing)

    def lateral(self, li, parent, arc, s, p0, out, pd, L, order, vig):
        rng, t = self.rng, self.t
        mature = t['mature']
        el_parent = np.arcsin(np.clip(pd[2], -1, 1))
        if mature < .3:
            el0 = float(np.clip(el_parent * .6 + rng.uniform(.1, .5), -.3, 1.2))
            tipel = rng.uniform(.5, 1.)
        else:
            # Nearly level fans: the tiers of foliage.
            el0 = float(np.clip(el_parent * .35 + rng.uniform(-.4, .4), -.6, .8))
            tipel = rng.uniform(-.15, .6) - .3 * t['droop'] * mature
        path = lambda step: self.profiled(p0, out, L, lambda u: el0 + (tipel - el0) * u ** 2, .25, step)
        tip = path(.25)[-1]
        depth = float(self.env.depth(tip)[0])
        shell = 1.2 + 1.6 * mature
        if depth > shell * (1.6 if order == 2 else 1.2):
            # Deep inside the crown the shoot died long ago: a dead twig or nothing.
            if rng.uniform() < .35 * t['dead_twigs'] and p0[2] > 2.6 and depth > shell * 2:
                self.dead_twig(li, p0, out, min(L * .5, .7))
            return
        if depth < -.4:
            return      # would grow out of the crown's shape
        pts = path(min(.15, L / 6))
        r = min(float(np.interp(s, arc, parent.rad)) * rng.uniform(.45, .7), .008 + L * .012)
        rad = r * np.clip(1 - np.linspace(0, 1, len(pts)), 0, 1) ** .8 + .003
        pts, rad, cut = self.clear(pts, rad)
        if pts is None:
            return
        ci = self.tree.add(Limb(pts, rad, order, li, broken=cut, bark=float(np.clip(r / .15, 0, 1))))
        if order < 3:
            self.laterals(ci, order + 1, vig)
        self.sprays(ci, 1. if order == 2 else .9)

    def dead_twig(self, li, p0, out, L):
        rng = self.rng
        d = unit(out + rng.normal(0, .4, 3) + UP * .1)
        wig = self.wiggle(.9, 1.5)
        n = max(3, int(L / .07))
        pts = [p0]
        for i in range(1, n):
            d = unit(d + wig(i / n) * .1)
            pts.append(pts[-1] + d * L / (n - 1))
        pts = np.array(pts)
        rad = .012 * (1 - .6 * np.linspace(0, 1, n)) + .002
        self.tree.add(Limb(pts, rad, 4, li, dead=True, broken=True))

    def sprays(self, li, scale, tip_only=False, full=False):
        """Foliage: sprays along a branch's outer stretch and a clump of them
        round its tip, turned up and out towards the light, gathered into
        tiers on an old tree."""
        rng, t, env = self.rng, self.t, self.env
        limb = self.tree.limbs[li]
        pts = limb.pts
        arc = self.arc(pts)
        L = arc[-1]
        mature = t['mature']
        shell = 1.3 + 2.4 * mature
        span = L * .97 if mature < .3 else min(L * .85, {0: 3., 1: 5., 2: 3., 3: 1.6}.get(limb.order, 1.))
        if tip_only:
            span = min(span, 1.5)
        if full:
            span = L * .9
        step = (.09, .14) if mature < .3 else (.11, .18)

        def put(p, d, sc, vig_scale=1., force=False):
            depth = float(env.depth(p)[0])
            if force:
                depth = min(depth, shell)
            elif not -.5 < depth < shell * 1.15:
                return
            vig = float(np.clip(1.1 - max(depth, 0) / shell, .4, 1.1))
            if not force and t['tiers'] > 0 and rng.uniform() > 1 - t['tiers'] * (1 - float(self.tier(p)[0])) * .4:
                return
            # Sprays are one size on every tree; a big crown's masses are
            # branchlets of several (one card each in the game), on short
            # twigs above and below the branch, so the masses are deep.
            big = bool(rng.uniform() < self.p_big)
            if not force:
                p = p + np.r_[rng.normal(0, .12, 2), rng.normal(.05, .28)] * mature
            self.tree.sprays.append((p, d, sc, vig * vig_scale, big))
            if force:
                self.forced.add(id(p))

        s = L - rng.uniform(.0, .06)
        side = 1
        while s > L - span and s > .05:
            p = self.at(pts, arc, s)
            dd = self.dir_at(pts, arc, s)
            flat = unit(np.r_[dd[:2], 0]) if np.linalg.norm(dd[:2]) > .05 else horizontal(rng.uniform(0, 7))
            right = np.cross(UP, flat)
            d = unit(dd * .7 + right * side * rng.uniform(.4, .9) + UP * rng.uniform(.1, .4 + .3 * (1 - mature)))
            side = -side
            f = (L - s) / max(span, 1e-3)
            put(p.copy(), d, scale * rng.uniform(.92, 1.06), 1 - .2 * f)
            s -= rng.uniform(*step) * (1 + .7 * self.p_big)
        if limb.order >= 2 or limb.order == 0 or mature < .3:
            # A clump round the tip: the dense end of a branch system.
            tip, td = pts[-1], unit(pts[-1] - pts[-2])
            right = perpendicular(td)
            stem = limb.order == 0
            for k in range(int(rng.integers(6, 10) if stem else rng.integers(2, 5))):
                a = rng.uniform(0, 2 * pi)
                off = (right * np.cos(a) + np.cross(td, right) * np.sin(a)) * rng.uniform(.08, .5 if stem else .25)
                d = unit(td + off * 3 + UP * rng.uniform(.2, .6))
                # A stem's top is always in leaf: it is the crown's top.
                put(tip + off - td * rng.uniform(0, .6 if stem else .2), d,
                    scale * rng.uniform(.92, 1.06), force=stem)

    # ---- cones ---------------------------------------------------------
    def cone_clusters(self):
        """Clusters of round, woody cones on short stalks, on the shoots
        just inside the foliage, held for years; the old ones weather
        grey."""
        t, rng = self.t, self.rng
        if t['cones'] < .02:
            return
        budget = int(60 + 420 * t['cones'] * t['mature'] + 40 * t['cones'])
        cands = [l for l in self.tree.limbs if not l.dead and l.order in (2, 3) and l.rad.max() < .12]
        rng.shuffle(cands)
        for limb in cands:
            if len(self.tree.cones) >= budget:
                break
            arc = self.arc(limb.pts)
            L = arc[-1]
            if L < .4 or rng.uniform() > .5 * t['cones'] + .1:
                continue
            s = L * rng.uniform(.75, .97)
            p = self.at(limb.pts, arc, s)
            if p[2] < self.clearance(p)[0] + .2:
                continue
            d = self.dir_at(limb.pts, arc, s)
            r = float(np.interp(s, arc, limb.rad))
            right = perpendicular(d)
            n = int(rng.choice([1, 2, 3, 3, 4, 5, 6, 8]))
            a0 = rng.uniform(0, 2 * pi)
            weather = float(np.clip(rng.beta(2, 2) + .2 * t['mature'], 0, 1))
            for j in range(n):
                a = a0 + 2 * pi * j / max(n, 1) * rng.uniform(.6, 1.) + rng.normal(0, .2)
                sidev = right * np.cos(a) + np.cross(d, right) * np.sin(a)
                size = rng.uniform(.025, .036)
                axis = unit(sidev + d * rng.uniform(-.3, .3) - UP * .15)
                base = p + d * (j % 3 - 1) * size * .9 + sidev * (r * .8)
                self.tree.cones.append((base, axis, sidev, size, float(np.clip(weather + rng.normal(0, .1), 0, 1))))

    # ---- roots ---------------------------------------------------------
    def roots(self):
        rng, t = self.rng, self.t
        r0 = t['dbh_m'] / 2
        n = int(rng.integers(5, 9))
        h0 = float(np.clip(.8 * r0, .04, .45))
        limit = self.site.well + .2 if self.site.kind == 'cutout' else 9.
        self.root_az = []
        for i in range(n):
            az = 2 * pi * (i + rng.uniform(-.25, .25)) / n
            self.root_az.append(az)
            L = min(rng.uniform(.6, 1.6) * min(1., .3 + 2.2 * r0), limit, 1.5 - r0 * .5)
            out = horizontal(az)
            # From 0.9 m out they dive, and they end 1.5 m out: on a slope no root ends in the air.
            pts = [out * r0 * .4 + UP * h0]
            for u in np.linspace(.15, 1, 6):
                pts.append(out * (r0 * .5 + L * u) + horizontal(az + pi / 2) * .1 * np.sin(3 * u + i) * min(1., 3 * r0)
                           + UP * (h0 * .9 * (1 - u) ** 2 - .12 * u - 2.2 * max(0., r0 * .5 + L * u - .9)))
            pts = np.array(pts)
            rad = r0 * rng.uniform(.28, .45) * np.linspace(1, .25, len(pts)) ** 1.2 + .01
            self.tree.add(Limb(pts, rad, -1, 0, bark=1.))

    # ---- finishing ----------------------------------------------------
    def shed_bare_ends(self):
        """A shoot that carries no foliage dies and falls: no live branch
        runs on bare past its sprays (a stem's bare top is shed back to its
        last branch)."""
        limbs = self.tree.limbs
        T = np.array([s[0] for s in self.tree.sprays]) if self.tree.sprays else np.zeros((0, 3))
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
            return (np.linalg.norm(pts[:, None] - near[None], axis=2) <= .8).any(1)

        for order in (3, 2, 1, 0):
            for i, l in enumerate(limbs):
                if l.order != order or l.dead or i in gone:
                    continue
                if order == 0 and any(limbs[j].order == 0 for j in kids.get(i, [])):
                    continue
                ok = leafy(l.pts)
                keep = int(np.flatnonzero(ok)[-1]) if ok.any() else -1
                base = {j: int(np.linalg.norm(l.pts - limbs[j].pts[0], axis=1).argmin())
                        for j in kids.get(i, []) if j not in gone}
                for j, b in base.items():
                    if not limbs[j].dead:
                        keep = max(keep, b)
                if keep >= len(l.pts) - 2:
                    continue
                if keep < 1 and order > 0:
                    drop(i)
                    continue
                k = max(keep + 1, 2)
                for j, b in base.items():
                    if b > k:
                        drop(j)
                l.pts, l.rad = l.pts[:k + 1], l.rad[:k + 1]
                # The end tapers to the last shoot it carries.
                n = len(l.rad)
                l.rad = l.rad * np.r_[np.ones(max(n - 3, 0)), np.linspace(1, .6, min(n, 3))]
        if gone:
            keep = [i for i in range(len(limbs)) if i not in gone]
            new = {old: n for n, old in enumerate(keep)}
            out = []
            for old in keep:
                l = limbs[old]
                if l.parent >= 0:
                    l.parent = new[l.parent]
                out.append(l)
            self.tree.limbs = out

    def thin_sprays(self):
        """Keep the sprays within the game's card budget, dropping the
        deepest first, so the shell stays whole."""
        S = self.tree.sprays
        if len(S) <= MAX_SPRAYS:
            return
        # Depth below the foliage as grown (not the planned envelope): from
        # a centre low in the crown, how far each spray lies inside the
        # outermost spray in its direction.
        P = np.array([s[0] for s in S])
        c = np.r_[P[:, :2].mean(0), P[:, 2].min() + .35 * np.ptp(P[:, 2])]
        v = P - c
        dist = np.linalg.norm(v, axis=1)
        u = v / np.maximum(dist, 1e-9)[:, None]
        az = np.floor((np.arctan2(u[:, 1], u[:, 0]) + pi) / (2 * pi) * 36).astype(int) % 36
        el = np.clip(np.floor((u[:, 2] + 1) / 2 * 18).astype(int), 0, 17)
        cell = az * 18 + el
        outer = np.zeros(36 * 18)
        np.maximum.at(outer, cell, dist)
        depth = outer[cell] - dist
        # A stem's leafy top is the crown's top, however deep it sits.
        depth[[id(s[0]) in self.forced for s in S]] = -1e9
        order = np.argsort(depth)[:MAX_SPRAYS]
        self.tree.sprays = [S[i] for i in sorted(order)]

    def fill_gaps(self, stems):
        """A gap in the crown's side fills from the stem behind it, as a
        cypress sprouts new shoots where light reaches old wood: where a
        stem point has no foliage further out in a 30 degree sector at its
        height, a branch grows out into the gap."""
        env = self.env
        for si in stems:
            stem = self.tree.limbs[si]
            if stem.order != 0 or (stem.parent < 0 and len(stems) > 1):
                continue
            arc = self.arc(stem.pts)
            for s in np.arange(.5, arc[-1] - .6, .7 - .2 * self.t["mature"]):
                p = self.at(stem.pts, arc, s)
                if p[2] < env.base + 1.:
                    continue
                T = np.array([x[0] for x in self.tree.sprays]) if self.tree.sprays else np.zeros((0, 3))
                band = T[np.abs(T[:, 2] - p[2]) < 1.2]
                off = band[:, :2] - p[:2]
                az = np.arctan2(off[:, 1], off[:, 0])
                far = np.linalg.norm(off, axis=1) > .8
                have = np.zeros(12, bool)
                have[(np.floor((az[far] + pi) / (pi / 6)).astype(int)) % 12] = True
                for k in np.flatnonzero(~have):
                    a = -pi + (k + .5) * pi / 6
                    if float(env.depth(np.r_[p[:2] + horizontal(a)[:2] * 1.5, p[2]])[0]) < .3:
                        continue    # the gap is outside the crown's shape
                    self.branch(si, stem, arc, s, a + self.rng.normal(0, .15))

    def clothe_stems(self, stems):
        """An old cypress's stems are clothed in their upper half with short
        branchlets in leaf all round them, so the crown is one mass round
        its stems, not pads at the ends of bare poles."""
        t, rng, env = self.t, self.rng, self.env
        if t['mature'] < .3:
            return
        for si in stems:
            stem = self.tree.limbs[si]
            if stem.order != 0 or (stem.parent < 0 and len(stems) > 1):
                continue
            arc = self.arc(stem.pts)
            z_lo = max(env.base + 1., t['height'] * .4)
            for s in np.arange(.3, arc[-1] - .3, .3):
                p = self.at(stem.pts, arc, s)
                if p[2] < z_lo:
                    continue
                r = float(np.interp(s, arc, stem.rad))
                for _ in range(2):
                    az = rng.uniform(0, 2 * pi)
                    q = p + horizontal(az) * (r + rng.uniform(.25, .8)) + UP * rng.normal(0, .15)
                    if float(env.depth(q)[0]) < -.3 or q[2] - SPRAY_HANG < self.clearance(q)[0]:
                        continue
                    d = unit(horizontal(az) + UP * rng.uniform(.2, .7))
                    self.tree.sprays.append((q, d, rng.uniform(.92, 1.06), .6, bool(rng.uniform() < self.p_big)))

    def grow(self):
        stems = self.stems()
        self.roots()
        self.branches(stems)
        self.fill_gaps(stems)
        self.clothe_stems(stems)
        # Nothing hangs into the clearances.
        self.tree.sprays = [s for s in self.tree.sprays if s[0][2] - SPRAY_HANG >= self.clearance(s[0])[0]]
        self.shed_bare_ends()
        self.thin_sprays()
        self.cone_clusters()
        return self.tree


BREAST = 1.37
BARK = .008     # what the bark carving takes off a radius, on average


def low_or_high(u):
    return .35 + u / .45 * .5 if u < .45 else 1.9 + (u - .45) / .55 * .7


def breast_radii(tree):
    """The radii (less the bark carving) a tape would go round at breast
    height: the bole's, or each stem's where the stems part below it."""
    trunk = tree.limbs[0]
    if trunk.pts[-1, 2] >= BREAST:
        return [float(np.interp(BREAST, trunk.pts[:, 2], trunk.rad)) - BARK]
    out = []
    for L in tree.limbs[1:]:
        if L.order != 0 or L.parent != 0:
            continue
        z = L.pts[:, 2]
        i = int(np.argmax(z >= BREAST))
        if z[i] < BREAST:
            raise ValueError('a stem from a fork below breast height stays below it')
        f = (BREAST - z[i - 1]) / (z[i] - z[i - 1]) if i else 0.
        out.append(float(L.rad[i - 1] + (L.rad[i] - L.rad[i - 1]) * f if i else L.rad[0]) - BARK)
    return out


def measured_dbh(tree):
    """Diameter at breast height (cm) of the built wood, stems that part
    below it combined as sqrt of the sum of squares."""
    r = np.array(breast_radii(tree))
    return round(float(2 * np.sqrt((r ** 2).sum()) * 100), 1)


def grow(seed):
    return Grower(seed).grow()


def stats(tree):
    t = dict(tree.traits)
    t['site'] = tree.site.kind
    t['curb_y'] = round(tree.site.curb, 2)
    t['walk_y'] = None if tree.site.walk is None else [round(v, 2) for v in tree.site.walk]
    t['limbs'] = len(tree.limbs)
    t['dead'] = sum(l.dead for l in tree.limbs)
    t['sprays'] = len(tree.sprays)
    t['cone_count'] = len(tree.cones)
    t['clearance_cuts'] = tree.cuts
    S = np.array([s[0] for s in tree.sprays])
    t['crown_width_m'] = round(float(np.ptp(S[:, 0]) + np.ptp(S[:, 1])) / 2, 2)
    t['top_m'] = round(float(max(S[:, 2].max(), max(l.pts[:, 2].max() for l in tree.limbs))), 2)
    t['lowest_spray_m'] = round(float(S[:, 2].min()), 2)
    return t


if __name__ == '__main__':
    import json
    import sys
    for s in map(int, sys.argv[1:] or range(1, 11)):
        print(json.dumps({k: v for k, v in stats(grow(s)).items()
                          if k in ('seed', 'dbh_in', 'height', 'width', 'site', 'stems', 'mature', 'sprays',
                                   'cone_count', 'limbs', 'crown_width_m', 'top_m', 'lowest_spray_m',
                                   'clearance_cuts')}))
