"""Blackwood acacia (Acacia melanoxylon) skeleton, grown from a seed.

Pure NumPy; no Blender. Metres, Z up. The tree stands in a sidewalk cutout at
the origin; the street is toward -Y and the buildings toward +Y.

Growth runs in three stages:

1. Traits. Trunk diameter is drawn from the San Francisco street-tree
   inventory's distribution for the species; height, spread, crown base and
   form follow from it with noise. Young trees keep a central leader;
   older ones break into several ascending co-dominant stems.
2. Scaffold. The trunk, leaders and main limbs are laid out explicitly, with
   pruning stubs below a crown raised for sidewalk and street clearance.
3. Crown wood. Space colonisation fills a lumpy, clumped crown envelope
   from the scaffold. Pipe-model radii are then fitted to the trunk diameter.

Foliage sites sit on the thin outer wood and point along it and outward.
"""
from dataclasses import dataclass
from math import pi

import numpy as np

from shoots import PROTOTYPES

UP = np.array([0., 0., 1.])
STREET = np.array([0., -1., 0.])
# Diameter at breast height, inches, from the city inventory (2,789 trees):
# p10, p25, p50, p75, p90. The ends are extrapolated.
DBH_Q = [0., .10, .25, .50, .75, .90, 1.]
DBH_IN = [3.5, 5., 9., 13., 18., 24., 31.]
BREAST = 1.37
# San Francisco clearance under street trees: 8 ft over the sidewalk and
# the parking lane, 14 ft over the travel lane, which starts PARK_W out
# from the curb. The curb face is at y = CURB_Y; the sidewalk's top is
# CURB_H above the street. Heights here are above the street.
CLEAR_WALK, CLEAR_STREET, CURB_Y, CURB_H, PARK_W = 2.44, 4.27, -.75, .15, 2.4
CLEAR_LINE = CURB_H + CLEAR_WALK      # 8 ft over the paving, above the street
# A sapling, cone-shaped and kept with temporary shoots, is a tree under
# this diameter at breast height (inches).
SAPLING_IN = 6.5
# A shoot system reaches at most this far along its axis and out from it,
# at scale 1 (checked against the prototypes in the tests).
SPRAY_LEN, SPRAY_RAD = .49, .3

# TEMP: the short temporary shoots a young street tree keeps on its stem
# below the clearance height, cut back to a few buds.
TRUNK, SCAFFOLD, CROWN, STUB, SPROUT, ROOT, TEMP = range(7)


def well_half(dbh):
    """Half the side of the square soil cutout round a trunk of diameter
    `dbh` (m): about 3 ft, widened by the city for a big trunk."""
    return float(np.clip(.9 + 1.4 * max(0., dbh - .3), .9, 1.5)) / 2


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def radial(angle):
    return np.array([np.cos(angle), np.sin(angle), 0.])


@dataclass
class Skeleton:
    pos: np.ndarray        # (N, 3) node positions
    parent: np.ndarray     # (N,) parent index, -1 at the root
    radius: np.ndarray     # (N,) wood radius at the node
    kind: np.ndarray       # (N,) TRUNK, SCAFFOLD, CROWN, STUB, SPROUT, ROOT or TEMP
    chains: list           # index arrays; each starts at its junction node
    sites: np.ndarray      # (M, 3) foliage spray origins
    site_dir: np.ndarray   # (M, 3) spray axis
    site_size: np.ndarray  # (M,) spray scale
    site_node: np.ndarray  # (M,) wood node each spray starts on
    site_proto: np.ndarray # (M,) which shoot prototype each spray instances
    cuts: list             # (node index, axis) pruning cut faces
    traits: dict


class Graph:
    def __init__(self):
        self.pos, self.parent, self.kind = [], [], []

    def add(self, p, parent, kind):
        self.pos.append(np.asarray(p, float))
        self.parent.append(parent)
        self.kind.append(kind)
        return len(self.pos) - 1

    def path(self, points, start, kind):
        """Append points after node `start`; returns their indices."""
        out, prev = [], start
        for p in points:
            prev = self.add(p, prev, kind)
            out.append(prev)
        return out


def traits(rng, seed):
    # Size quantile. Consecutive seeds walk the inventory's distribution on
    # a golden-ratio sequence (with jitter), so any run of ten seeds holds
    # saplings, middle-aged and old trees in the city's proportions.
    q = float(np.clip((seed * .6180339887) % 1 + rng.uniform(-.04, .04), .01, .985))
    dbh = np.interp(q, DBH_Q, DBH_IN) * .0254
    # Urban open-grown height: ~5.5 m at 13 cm, ~10 m at 33 cm, ~14 m at 61 cm.
    height = 20. * dbh ** .626 * np.exp(rng.normal(0, .09))
    height = float(np.clip(height, 3.8, 16.5))
    # Habit. Young blackwood is strongly excurrent: a narrow pyramid on one
    # leader. With age the leader is lost in two to four ascending stems:
    # an upright oval, or a rounded crown as broad as it is deep with a flat
    # top ("rounded to broadly spreading"). A few old trees spread wider.
    # The form draw walks its own low-discrepancy sequence (the second axis
    # of the R2 sequence), so every run of ten seeds holds several forms.
    f = float((seed * .5698402910) % 1)
    if q < .3:
        habit = 'leader'
    elif q < .5 and f < .35:
        habit = 'leader'
    elif q > .8 and f > .6:
        habit = 'spreading'
    elif q > .35 and f > .5:
        habit = 'broad'
    else:
        habit = 'oval'
    dominance = {'leader': rng.uniform(.75, 1), 'oval': rng.uniform(.3, .62),
                 'broad': rng.uniform(.15, .4), 'spreading': rng.uniform(.05, .25)}[habit]
    if habit == 'spreading':
        height *= rng.uniform(.85, .95)
        spread = height * rng.uniform(.8, .95)
    elif habit == 'broad':
        height *= rng.uniform(.88, .97)
        spread = height * rng.uniform(.58, .76)
    elif habit == 'leader':
        # Upright and pyramidal while young, broadening with size, so form
        # changes smoothly into the forked crowns of older trees.
        grown = np.clip((dbh / .0254 - SAPLING_IN) / 4, 0, 1) if q < .3 else 1.
        spread = height * (rng.uniform(.42, .5) + .15 * grown)
    else:
        spread = height * rng.uniform(.42, .64)
    # Lowest live limbs: raised for the sidewalk, higher over the street.
    base = max(min(rng.uniform(2.2, 3.) + .05 * height, .5 * height), CLEAR_WALK + .2)
    sapling = bool(dbh / .0254 < SAPLING_IN)
    if sapling:
        base = max(min(rng.uniform(1.6, 2.3), .45 * height), min(CLEAR_WALK + .1, .62 * height))
        # A narrow pyramid over the clear stem, not a ball on a pole.
        spread = min(spread, (height - base + .6) * rng.uniform(.5, .62))
    street_raise = rng.uniform(.3, 1.6)
    lean = abs(rng.normal(0, .05)) + .015
    if rng.random() < .35:
        lean = rng.uniform(.08, .2)            # a street tree leaning for light
    lean_dir = rng.normal(0, .9) - pi / 2      # mostly toward the street
    if q < .3:
        lean = min(lean, .025)                 # nursery stock grows straight
        # A young tree is not yet raised over the parked cars: its crown
        # comes down to the clearance line on every side.
        street_raise = 0.
    # Line clearance: a face cut back over the curb under the wires.
    trim = 'side' if height > 8 and rng.random() < .25 else 'none'
    # Newly planted trees are staked and tied; the stakes come off after a
    # season or two, at about 3-4 in.
    staked = bool(dbh / .0254 < 4.2)
    return dict(q=round(q, 3), dbh_m=round(dbh, 4), dbh_in=round(dbh / .0254, 1),
                height_m=round(height, 2), spread_m=round(spread, 2),
                crown_base_m=round(base, 2), street_raise_m=round(street_raise, 2),
                habit=habit, young=sapling, staked=staked,
                dominance=round(float(dominance), 3), lean=round(lean, 3),
                lean_dir=round(float(lean_dir), 3), trim=str(trim))


class Envelope:
    """A lumpy ovoid crown with clumps; returns membership and density."""

    def __init__(self, rng, t):
        self.t = t
        self.H, self.R = t['height_m'], t['spread_m'] / 2
        self.base = t['crown_base_m']
        d = t['dominance']
        # Widest at about a third of the crown for a leader, higher for a dome.
        self.peak = .28 + .3 * (1 - d) + rng.uniform(-.05, .05)
        self.gamma = np.log(.5) / np.log(self.peak)
        self.beta = .55 + .35 * d
        self.waves = [(int(m), rng.uniform(0, 2 * pi), rng.uniform(.05, .15), rng.uniform(0, 2 * pi),
                       rng.uniform(1.2, 4.2)) for m in rng.integers(2, 7, 7)]
        # Lopsided: one or two low-order bulges, so no crown is a clean egg.
        self.waves += [(int(m), rng.uniform(0, 2 * pi), rng.uniform(.1, .22), rng.uniform(0, 2 * pi),
                        rng.uniform(.6, 1.6)) for m in rng.integers(1, 3, 2)]
        # A broad crown is flat-topped: a superellipse in height.
        self.flat = rng.uniform(2.2, 3.4) if t['habit'] in ('broad', 'spreading') else 0.
        if t.get('form') == 'vase':
            self.peak = .72
            self.flat = 2.3
        elif t.get('form') == 'column':
            self.flat = 3.7
            self.peak = .46
        # A young tree is a cone: widest low down, tapering to its leader.
        self.cone = bool(t.get('young'))
        if self.cone:
            self.peak = rng.uniform(.12, .25)
            self.waves = [(m, p0, a * .5, p1, k) for m, p0, a, p1, k in self.waves]
        # Lean, plus a drift toward light or away from a neighbour.
        drift = radial(rng.uniform(0, 2 * pi)) * self.R * rng.uniform(.05, .32)
        self.offset = radial(t['lean_dir']) * t['lean'] * self.H * .45 + drift
        # A few bites out of the crown: gaps where limbs died or were cut.
        self.voids = []
        for i in range(int(rng.integers(3, 7)) if not t.get('young') else 1):
            az, tz = rng.uniform(0, 2 * pi), rng.uniform(.15, .85)
            z = self.base + tz * (self.H - self.base)
            # Shallow bites in the outline only: no holes through the crown.
            self.voids.append((np.array([0., 0., z]) + radial(az) * self.R * rng.uniform(1.0, 1.2),
                               self.R * rng.uniform(.15, .28) * (0 if t.get('young') else 1)))
        self.lobes = []

    def radius(self, z, phi):
        tz = np.clip((z - self.base + .6) / (self.H - self.base + .6), 0, 1)
        if self.cone:
            prof = np.where(tz < self.peak, (np.clip(tz, 1e-4, 1) / self.peak) ** .6,
                            ((1 - tz) / (1 - self.peak)) ** 1.05)
        elif self.flat:
            # Widest a little above the middle, with a flat crown top.
            u = np.abs((np.clip(tz, 1e-4, 1) - .56) / np.where(tz < .56, .56, .44))
            prof = np.clip(1 - u ** self.flat, 0, 1) ** (1 / self.flat)
        else:
            prof = np.sin(pi * np.clip(tz, 1e-4, 1) ** self.gamma) ** self.beta
        wobble = 1 + sum(a * np.cos(m * phi + p0) * np.cos(k * tz * pi + p1)
                         for m, p0, a, p1, k in self.waves)
        return self.R * prof * wobble

    def inside(self, p):
        q = p - self.offset * (np.clip(p[..., 2:3] / self.H, 0, 1))
        r = np.hypot(q[..., 0], q[..., 1])
        phi = np.arctan2(q[..., 1], q[..., 0])
        return r / np.maximum(self.radius(p[..., 2], phi), 1e-6)

    def clump(self, p):
        if not self.lobes:
            return np.ones(len(p))
        f = np.zeros(len(p))
        for c, s in self.lobes:
            f = np.maximum(f, np.exp(-np.sum((p - c) ** 2, axis=1) / (2 * s * s)))
        return f


def scaffold(rng, t, g, env):
    """Trunk, leaders and main limbs; returns crown seed nodes and stubs."""
    H, base, d = t['height_m'], t['crown_base_m'], t['dominance']
    lean = radial(t['lean_dir']) * t['lean']
    sway = radial(rng.uniform(0, 2 * pi)) * rng.uniform(.015, .07)
    if t['young']:
        sway *= .3                             # a nursery leader runs straight
    if t['habit'] == 'leader':
        fork = H * rng.uniform(.8, .9)
        leaders = 1
    else:
        # Some fork low, just above head height; others carry a trunk
        # into the crown before it divides.
        low = rng.random() < .4
        if low:
            fork = rng.uniform(1.8, max(2., base - .2))
        else:
            fork = base + (H - base) * rng.uniform(-.05, .25)
        leaders = int(rng.integers(2, 5))
        if t['habit'] == 'spreading':
            fork = base * rng.uniform(.6, .95)
            leaders = int(rng.integers(3, 6))
        fork = max(fork, 1.9)
        # Wood over the paving keeps 8 ft. A fork below that line is a
        # codominant pair whose stems rise steeply over the cutout until
        # they clear it; where the trunk leans too far for that, or more
        # stems divide, the tree forks at the line instead.
        if fork < CLEAR_LINE:
            if low and t['habit'] != 'spreading':
                leaders = 2
            else:
                fork = CLEAR_LINE
    t['fork_m'], t['leaders'] = round(float(fork), 2), leaders

    def stem_point(z):
        u = z / H
        return z * UP + lean * z * (1 + .4 * u) + sway * H * np.sin(2.3 * pi * u) * u

    w_free = well_half(t['dbh_m']) - .5 * t['dbh_m'] * .9 - .06
    if fork < CLEAR_LINE and np.hypot(*stem_point(fork)[:2]) > w_free - .08:
        fork = CLEAR_LINE
    t['fork_m'] = round(float(fork), 2)
    zs = np.r_[-.35, np.arange(0, fork, .22)[:], fork]
    zs = np.unique(np.round(zs, 4))
    root = g.add(stem_point(zs[0]), -1, TRUNK)
    trunk = [root] + g.path([stem_point(z) for z in zs[1:]], root, TRUNK)
    seeds, stubs, lobes = [], [], []

    def lobe(p, size):
        lobes.append((np.asarray(p, float), size))

    def limb(start, direction, length, rise_bias, kind=SCAFFOLD, step=.24, bend=.0, wiggle=.07):
        """A limb that leaves at `direction` and arches toward the horizontal."""
        p0 = g.pos[start]
        n = max(3, int(length / step))
        side = unit(np.cross(direction, UP) + 1e-6)
        wig = rng.uniform(0, 2 * pi)
        pts, p, dvec = [], p0.copy(), unit(direction)
        for i in range(n):
            u = (i + 1) / n
            # Ascending limbs flatten out with distance; a little zig-zag.
            dvec = unit(dvec + (UP * (rise_bias - .08 * u) - dvec * .0) * .09
                        + side * wiggle * np.sin(5.1 * u + wig) + rng.normal(0, .045, 3) + bend * UP)
            p = p + dvec * length / n
            pts.append(p.copy())
        return g.path(pts, start, kind)

    # Pruning stubs below the crown: short cut limbs, flush or a hand's length.
    for i in range(int(rng.integers(2, 6))):
        z = rng.uniform(1.4, min(base, fork) - .4) if min(base, fork) > 2. else None
        if z is None:
            break
        k = trunk[int(np.searchsorted(zs, z))]
        az = rng.uniform(0, 2 * pi)
        d0 = unit(radial(az) + UP * rng.uniform(.2, .9))
        path = limb(k, d0, rng.uniform(.04, .11), .1, STUB, step=.025)
        stubs.append((path[-1], d0))

    stems = []
    if leaders == 1:
        zs2 = np.arange(fork + .22, H * rng.uniform(.95, .99), .24)
        # A young tree's leader runs on as its stem to the very top, where
        # it carries its own shoots, so it is kept whatever grows on it.
        top = g.path([stem_point(z) for z in zs2], trunk[-1], TRUNK if t['young'] else SCAFFOLD)
        stems.append(trunk + top)
    else:
        az0 = rng.uniform(0, 2 * pi)
        for i in range(leaders):
            az = az0 + 2 * pi * (i + rng.uniform(-.2, .2)) / leaders
            # Sinuous ascending limbs, wider apart on a broad crown.
            incl = rng.uniform(.3, .75)  # radians from vertical
            if t['habit'] == 'broad':
                incl = rng.uniform(.5, .9)
            if t['habit'] == 'spreading':
                incl = rng.uniform(.55, 1.05)
            d0 = unit(UP * np.cos(incl) + radial(az) * np.sin(incl))
            reach = (H * rng.uniform(.82, .98) - fork) / max(np.cos(incl * .7), .4)
            start, rise = trunk[-1], []
            if fork < CLEAR_LINE:
                # Steeply up inside the cutout, then out.
                p0 = g.pos[start]
                dz = CLEAR_LINE + .1 + .45 * t['dbh_m'] - fork
                out = radial(az) * max(0., w_free - np.max(np.abs(p0[:2])))
                n = max(2, int(dz / .2))
                rise = g.path([p0 + (out * u ** 1.5 + UP * dz * u) for u in np.arange(1, n + 1) / n],
                              start, SCAFFOLD)
                start = rise[-1]
                reach -= dz
            wig = rng.uniform(.1, .17)
            path = [trunk[-1]] + rise + limb(start, d0, reach, .55, SCAFFOLD, bend=.004, wiggle=wig)
            stems.append(trunk + path[1:])
            lobe(g.pos[path[-1]], env.R * rng.uniform(.35, .5))

    # Lateral limbs along the leader(s), on a ~137 degree spiral.
    phase = rng.uniform(0, 2 * pi)
    j = 0
    for s, stem in enumerate(stems):
        pts = np.array([g.pos[k] for k in stem])
        z = pts[:, 2]
        lo = max(base, 1.8) if s == 0 else max(fork + .3, base)
        hi = (H * .9 if leaders == 1 else z[-1] - .8)
        spacing = rng.uniform(.5, .9) * (1 + .3 * (H > 11))
        if t['young']:
            # A nursery tree: many short laterals all the way up the leader.
            spacing = rng.uniform(.24, .36)
        for zz in np.arange(lo, hi, spacing):
            zz += rng.uniform(-.15, .15)
            k = stem[int(np.argmin(abs(z - zz)))]
            if g.kind[k] == TRUNK and zz < base:
                continue
            j += 1
            az = phase + j * 2.4 + rng.uniform(-.35, .35)
            # Over the street the crown is raised: skip low street-side limbs.
            if np.dot(radial(az), STREET) > .3 and g.pos[k][2] < base + t['street_raise_m']:
                continue
            tz = (g.pos[k][2] - base) / max(H - base, 1)
            reach = env.radius(g.pos[k][2] + 1., az) * rng.uniform(.55, .95)
            if t['young']:
                reach = env.radius(g.pos[k][2] + .3, az) * rng.uniform(.6, 1.)
            if t['young']:
                # Short laterals almost to the leader's tip, which is a
                # leafy shoot itself.
                if reach < .2 and g.pos[k][2] > .85 * H:
                    continue
                reach = max(reach, .2)
            if reach < .5 and not t['young']:
                continue
            elev = rng.uniform(.35, .85) - .25 * tz * (leaders == 1) + .2 * (leaders > 1)
            d0 = unit(radial(az) + UP * elev)
            droop = -.045 if t.get('form') == 'weeping' else 0.
            path = limb(k, d0, reach, .25 + .25 * (1 - tz), SCAFFOLD, bend=droop)
            lobe(g.pos[path[-1]] + UP * .3, env.R * rng.uniform(.25, .42))
            seeds.extend(path)
        seeds.extend(k for k in stem if g.pos[k][2] > base - .3)
    if leaders == 1:
        lobe(g.pos[stems[0][-1]] - UP * .4, env.R * .45)
    # A few low epicormic sprouts on the trunk, as blackwoods often carry.
    # Maintained street trees have their low sprouts removed below 8 ft.
    sprouts = []
    lo_s, hi_s = CURB_H + CLEAR_WALK + .15, fork - .25
    for i in range(int(rng.integers(0, 4))):
        z, az, up, L = rng.uniform(lo_s, max(hi_s, lo_s)), rng.uniform(0, 2 * pi), rng.uniform(.9, 2.2), rng.uniform(.25, .8)
        if hi_s <= lo_s:
            continue
        k = trunk[min(int(np.searchsorted(zs, z)), len(trunk) - 1)]
        d0 = unit(radial(az) + UP * up)
        sprouts.append(limb(k, d0, L, .5, SPROUT, step=.08))
    # A young tree keeps a few short temporary shoots on its stem below the
    # clearance height, cut back to a few buds; they feed the trunk and
    # come off as it grows.
    temps = []
    if t['young']:
        for i in range(int(rng.integers(3, 6))):
            z = rng.uniform(.9, max(base - .25, 1.))
            k = trunk[min(int(np.searchsorted(zs, z)), len(trunk) - 1)]
            d0 = unit(radial(rng.uniform(0, 2 * pi)) + UP * rng.uniform(.4, 1.))
            temps.append(limb(k, d0, rng.uniform(.12, .25), .5, TEMP, step=.05))
    # Surface roots lifting the soil of the cutout; bigger on older trees. From 0.9 m out they
    # dive, and they end 1.5 m out: on a slope no root ends in the air.
    roots = []
    for i in range(int(rng.integers(3, 7))):
        az = 2 * pi * (i + rng.uniform(-.3, .3)) / 5 + rng.uniform(0, 2 * pi)
        L = min(rng.uniform(.5, 1.1) * (.6 + t['q']), 1.5)
        u = np.linspace(.15, 1, 6)
        pts = [radial(az + .25 * np.sin(3 * v)) * L * v + UP * (.1 - .28 * v ** 1.6 * (1 + rng.uniform(0, .6)) - 2.2 * max(0., L * v - .9))
               for v in u]
        roots.append(g.path(pts, trunk[2], ROOT))
    return trunk, seeds, stubs, lobes, sprouts, temps, roots


def attractors(rng, t, env, count):
    H, R, base = env.H, env.R, env.base
    pts = []
    while sum(len(p) for p in pts) < count:
        c = rng.uniform(-1, 1, (count, 3)) * [R * 1.25, R * 1.25, 0]
        c[:, 2] = rng.uniform(base - .3, H, count)
        c[:, :2] += env.offset[:2] * (c[:, 2:3] / H)
        m = env.inside(c)
        lump = env.clump(c)
        # Clumps bulge past the mean envelope: a cumulus silhouette.
        keep = m < .82 + .38 * lump
        # Foliage lives in the outer shell and in clumps.
        dens = (.12 + .88 * lump) * (.07 + .93 * np.clip(m, 0, 1) ** 2.5)
        if t['young']:
            # A young tree's crown is one continuous narrow pyramid.
            keep = (m < 1.) & (c[:, 2] < H * .93)
            dens = .3 + .7 * np.clip(m, 0, 1) ** 1.5
        keep &= rng.random(count) < dens
        for v, rv in env.voids:
            keep &= np.sum((c - v - [*env.offset[:2], 0]) ** 2, axis=1) > rv * rv
        # Clearance: higher over the street than over the sidewalk.
        street = np.clip(-c[:, 1] / max(R * .4, .5), 0, 1)
        keep &= c[:, 2] > base + t['street_raise_m'] * street - .2
        if t['trim'] == 'side':
            # Line clearance: a vertical face over the curb above 5.5 m.
            keep &= ~((c[:, 1] < -R * .42) & (c[:, 2] > min(5.5, H * .55)))
        keep &= c[:, 2] > clearance(c[:, 1]) + .35
        pts.append(c[keep])
    return np.concatenate(pts)[:count]


def colonise(rng, g, seeds, attract, step, influence, kill, iterations=140):
    """Space colonisation (Runions et al. 2007) from the scaffold seeds."""
    pos = np.array(g.pos)
    grow_from = np.zeros(len(pos), bool)
    grow_from[seeds] = True
    a = attract
    alive = np.ones(len(a), bool)
    cand = np.flatnonzero(grow_from)
    d2 = ((a[:, None, :] - pos[None, cand, :]) ** 2).sum(-1)
    nearest = cand[d2.argmin(1)]
    dist = np.sqrt(d2.min(1))
    nodes = list(pos)
    heading = {}
    for it in range(iterations):
        alive &= dist > kill
        act = alive & (dist < influence)
        if not act.any():
            break
        idx = np.flatnonzero(act)
        P = np.array(nodes)
        vec = unit(a[idx] - P[nearest[idx]])
        acc = np.zeros((len(P), 3))
        cnt = np.zeros(len(P))
        np.add.at(acc, nearest[idx], vec)
        np.add.at(cnt, nearest[idx], 1)
        grow = np.flatnonzero(cnt > 0)
        new = []
        for k in grow:
            d = unit(acc[k] / cnt[k] + UP * .1 + heading.get(k, 0) * .35 + rng.normal(0, .12, 3))
            p = P[k] + d * step
            if p[2] < .5:
                continue
            j = g.add(p, int(k), CROWN)
            heading[j] = d
            nodes.append(p)
            new.append(j)
        if not new:
            break
        newp = np.array([nodes[j] for j in new])
        dn = np.sqrt(((a[:, None, :] - newp[None]) ** 2).sum(-1))
        better = dn.min(1) < dist
        dist = np.where(better, dn.min(1), dist)
        nearest = np.where(better, np.array(new)[dn.argmin(1)], nearest)
    return it


def floor_under(sites, sizes):
    """The clearance floor a shoot system must keep: the highest over the
    ground it can reach across, whatever its roll."""
    reach = sizes * np.hypot(SPRAY_LEN, SPRAY_RAD)
    y = sites[:, 1]
    return np.maximum.reduce([clearance(y - reach), clearance(y), clearance(y + reach)])


def clearance(y):
    """Lowest allowed foliage height above the street at offset y: 8 ft
    over the sidewalk and the parking lane, 14 ft over the travel lane."""
    y = np.asarray(y)
    return np.where(y < CURB_Y - PARK_W, CLEAR_STREET, np.where(y < CURB_Y, CLEAR_WALK, CURB_H + CLEAR_WALK))


def spray_frames(dirs):
    """Each shoot system's frame: columns are its local x, y and z in the
    world; z runs along the shoot, y as near straight up as it can."""
    z = unit(dirs)
    up = np.where(np.abs(z[:, 2:3]) > .9999, [[0., 1., 0.]], [[0., 0., 1.]])
    y = unit(up - (up * z).sum(1, keepdims=True) * z)
    return np.stack([np.cross(y, z), y, z], -1)


def spray_low(sites, dirs, sizes):
    """A floor under each shoot system, whatever its roll: the axis reaches
    SPRAY_LEN and the blades SPRAY_RAD out from it."""
    dz = dirs[:, 2]
    return sites[:, 2] + sizes * (np.minimum(0, SPRAY_LEN * dz) - SPRAY_RAD * np.sqrt(np.clip(1 - dz * dz, 0, 1)))


def prune(pos, parent, kind, stubs, trunk, live=None, held=None):
    """Drop wood that leads to nothing alive: by default scaffold carrying
    no crown wood; with `live`, everything that leads to no live node.
    Node indices in `trunk`, `stubs` and `held` are renumbered in place."""
    n = len(pos)
    if live is None:
        live = np.isin(kind, (TRUNK, CROWN, STUB, SPROUT, ROOT, TEMP))
    live = live.copy()
    for i in range(n - 1, 0, -1):
        if live[i] and parent[i] >= 0:
            live[parent[i]] = True
    if live.all():
        return pos, parent, kind
    remap = np.cumsum(live) - 1
    # Indices held elsewhere must survive.
    assert live[trunk].all() and all(live[k] for k, _ in stubs)
    newparent = np.where(parent[live] >= 0, remap[np.maximum(parent[live], 0)], -1)
    for j, (k, d) in enumerate(stubs):
        stubs[j] = (int(remap[k]), d)
    trunk[:] = [int(remap[k]) for k in trunk]
    if held is not None:
        assert live[held].all()
        held[:] = remap[held]
    return pos[live], newparent, kind[live]


def pipe_radii(parent, tip, carry, exponent=2.4):
    n = len(parent)
    acc = np.zeros(n)
    r = np.zeros(n)
    for i in range(n - 1, -1, -1):
        r[i] = acc[i] ** (1 / exponent) if acc[i] > 0 else tip
        if parent[i] >= 0 and carry[i]:
            acc[parent[i]] += r[i] ** exponent
    return r


def chains_of(parent, radius):
    kids = [[] for _ in parent]
    for i, p in enumerate(parent):
        if p >= 0:
            kids[p].append(i)
    out, todo = [], [(0, None)]
    while todo:
        start, junction = todo.pop()
        chain = [] if junction is None else [junction]
        k = start
        while True:
            chain.append(k)
            if not kids[k]:
                break
            order = sorted(kids[k], key=lambda c: -radius[c])
            # At an even fork the chain ends and every stem starts its own:
            # one tube bent hard into a single stem creases at the union.
            if len(order) > 1 and radius[order[1]] > .7 * radius[order[0]] and radius[k] > .03:
                for c in order:
                    todo.append((c, k))
                break
            for c in order[1:]:
                todo.append((c, k))
            k = order[0]
        out.append(np.array(chain))
    return out, kids


def patches(rng, n=7, wave=(1.6, 3.2)):
    """A smooth random field in [0, 1] over space: where a crown's foliage
    runs thick and where it opens to sky."""
    k = unit(rng.normal(0, 1, (n, 3))) * (2 * pi / rng.uniform(*wave, (n, 1)))
    ph = rng.uniform(0, 2 * pi, n)
    return lambda p: .5 + .5 * np.cos(p @ k.T + ph).sum(-1) / np.sqrt(n / 2) / 1.6


def foliage(rng, pos, r, kind, parent, env, scale, young=False):
    """Foliage. Blackwood carries its phyllodes in layered sprays along the
    ends of its branch systems; seen from outside they build one continuous,
    irregular surface, thick in places and open to sky and limbs in others.

    Mature trees: shoot systems start on the twigs of the outer crown and
    the crown top, spread outward along their twigs and are held near the
    horizontal, so the surface builds in layers; a smooth random field
    thins them into gaps. Young trees: every twig carries shoots, a
    continuous narrow pyramid.
    Returns spray origins, axes (final, with their jitter), scales and the
    wood node each starts on."""
    thin = np.isin(kind, (CROWN, SCAFFOLD)) & (r < .03)
    if young:
        # The leader's top is a leafy shoot, however thick it is.
        rel = (pos[:, 2] - env.base) / max(env.H - env.base, 1.)
        lead = np.isin(kind, (TRUNK, SCAFFOLD)) & (rel > .6) & (np.hypot(pos[:, 0], pos[:, 1]) < .45)
        thin |= lead
    thin = np.flatnonzero(thin)
    if len(thin) == 0:
        return np.zeros((0, 3)), np.zeros((0, 3)), np.zeros(0), np.zeros(0, int)
    m = env.inside(pos[thin])
    sites, dirs, sizes = [], [], []
    if young:
        for j, k in enumerate(thin[(m > .08) | lead[thin]]):
            twig = unit(pos[k] - pos[parent[k]])
            out = unit(np.r_[pos[k, :2], 0] + 1e-6)
            # The leader's top carries its own shoots all round, so the
            # crown runs up to one pointed tip.
            top = lead[k] and rel[k] > .75
            for i in range(int(rng.integers(5, 9)) if top else int(rng.integers(3, 7))):
                d = unit(twig + out * .6 + UP * .35 + rng.normal(0, .4, 3))
                sites.append(k), dirs.append(d), sizes.append(rng.uniform(.7, 1.1))
    else:
        field, tiers = patches(rng), patches(rng, 5, (3.5, 6.5))
        rel = (pos[thin, 2] - env.base) / max(env.H - env.base, 1.)
        # Outer wood carries the surface; a few shoots further in give it
        # depth behind the gaps.
        shell = np.clip((m - .35) / .3, 0, 1)
        shell = np.maximum(shell, np.clip((rel - .7) / .15, 0, 1))
        # Two scales: tiers of foliage masses metres across, with dark
        # recesses between them where the limbs show, and smaller openings
        # within each mass.
        open_ = np.clip((field(pos[thin]) - .22) / .4, 0, 1) * np.clip((tiers(pos[thin]) - .28) / .3, 0, 1)
        open_ = .08 + .92 * open_
        lam = 9. * (.12 + .88 * shell) * open_
        centre = np.array([*env.offset[:2], (env.base + env.H) / 2])
        for k, n, rk in zip(thin, rng.poisson(lam), rel):
            if n == 0:
                continue
            twig = unit(pos[k] - pos[parent[k]])
            out = unit(pos[k] - centre)
            # Held near the horizontal on the sides, rising at the top.
            flat = .45 + .55 * np.clip((rk - .75) / .2, 0, 1)
            for i in range(n):
                d = unit(twig * .5 + out * .6 + rng.normal(0, .35, 3))
                d = unit(d * [1, 1, flat] + UP * .06)
                sites.append(k), dirs.append(d)
                sizes.append(float(np.clip(rng.lognormal(0, .2), .7, 1.4)))
    # Temporary shoots carry a few small phyllodes each.
    for k in np.flatnonzero(kind == TEMP):
        if not np.any(parent == k):
            for i in range(int(rng.integers(2, 4))):
                d = unit(pos[k] - pos[parent[k]] + rng.normal(0, .5, 3))
                sites.append(k), dirs.append(d), sizes.append(rng.uniform(.4, .6))
    node = np.array(sites, int)
    sites, dirs, sizes = pos[node], np.array(dirs), np.array(sizes)
    # Nothing hangs into the clearance over sidewalk and street but a young
    # tree's temporary shoots, which stay close against its stem.
    ok = (spray_low(sites, dirs, sizes) > floor_under(sites, sizes) + .03) | (kind[node] == TEMP)
    return sites[ok], dirs[ok], sizes[ok], node[ok]


def fit_radii(pos, parent, kind, stubs, stub_r, trunk, t):
    """Pipe-model radii fitted to the inventory diameter, with root flare,
    a taper above breast height and cut stubs at their cut size."""
    tip = .0045
    r = pipe_radii(parent, tip, kind != ROOT)
    # Stubs were cut: they keep the size they had, not a twig's.
    for (k, _), rs in zip(stubs, stub_r):
        chain = [k]
        while kind[parent[chain[-1]]] == STUB:
            chain.append(parent[chain[-1]])
        r[chain] = np.maximum(r[chain], rs)
    # Fit the trunk to the inventory diameter, keeping twigs at twig size.
    breast = trunk[int(np.argmin(abs(pos[trunk, 2] - BREAST)))]
    w = np.clip(np.log(r / tip) / np.log(r[breast] / tip), 0, 1)
    r = r * (t['dbh_m'] / 2 / r[breast]) ** w
    z = pos[:, 2]
    # Root flare: the trunk swells over its last half metre into the
    # buttresses. Above breast height all wood tapers alike, so a fork's
    # stems are no thicker than the trunk below them.
    flare = lambda zz: 1 + .95 * np.exp(-np.maximum(zz, -.2) / .42)
    taper = np.where(z > BREAST, np.clip(1 - .05 * (z - BREAST), .8, 1), 1)
    r = np.where(kind == TRUNK, r * flare(z) / flare(BREAST), r)
    r = np.where(np.isin(kind, (TRUNK, SCAFFOLD, CROWN)), r * taper, r)
    # A fork's union: each stem leaving the top of the trunk starts at
    # most of the trunk's girth and slims to its own over half a metre, so
    # the trunk does not end in a shoulder or sleeve below the split.
    fork = trunk[-1]
    for c in np.flatnonzero(parent == fork):
        if kind[c] not in (SCAFFOLD, TRUNK):
            continue
        k, arc, prev = c, 0., fork
        while k >= 0 and arc < .6:
            arc += np.linalg.norm(pos[k] - pos[prev])
            u = min(arc / .6, 1.)
            r[k] = max(r[k], r[fork] * (.86 * (1 - u) + (r[k] / r[fork]) * u))
            kids = np.flatnonzero(parent == k)
            prev, k = k, (kids[np.argmax(r[kids])] if len(kids) else -1)
    # Roots taper from a third of the trunk to a finger at the far end.
    rootish = np.flatnonzero(kind == ROOT)
    if len(rootish):
        base_r = r[trunk[2]]
        for k in rootish:
            d = np.hypot(*pos[k, :2])
            r[k] = base_r * .42 * np.exp(-d / (.55 + .4 * t['q'])) + .012
    return r


def grow(seed, plan=traits, dress=None):
    ss = np.random.SeedSequence(seed)
    r_traits, r_scaf, r_att, r_col, r_site = [np.random.default_rng(s) for s in ss.spawn(5)]
    t = plan(r_traits, seed)
    t['seed'] = seed
    env = Envelope(r_traits, t)
    g = Graph()
    trunk, seeds, stubs, lobes, sprouts, temps, roots = scaffold(r_scaf, t, g, env)
    env.lobes = lobes
    scale = env.H / 10
    count = int(5200 * scale ** 2) + 2400
    att = attractors(r_att, t, env, count)
    step = .21 * scale ** .45
    colonise(r_col, g, seeds, att, step, influence=1.5 * scale ** .5, kill=.42 * scale ** .5)

    pos, parent, kind = prune(np.array(g.pos), np.array(g.parent), np.array(g.kind), stubs, trunk)
    stub_r = np.minimum(r_scaf.uniform(.012, .025, len(stubs)) * t['dbh_m'] / .33, .04)
    r = fit_radii(pos, parent, kind, stubs, stub_r, trunk, t)
    sites, dirs, sizes, node = foliage(r_site, pos, r, kind, parent, env, scale, t['young'])
    if dress is not None:
        sites, dirs, sizes, node = dress(r_site, sites, dirs, sizes, node, kind)
    # Live wood ends in foliage: crown wood and limbs that lead to no
    # shoot are cut away, so no bare pole or twig runs past the leaves.
    live = np.isin(kind, (TRUNK, STUB, SPROUT, ROOT))
    live[node] = True
    pos, parent, kind = prune(pos, parent, kind, stubs, trunk, live, held=node)
    r = fit_radii(pos, parent, kind, stubs, stub_r, trunk, t)
    chains, kids = chains_of(parent, r)
    cuts = [(k, d) for k, d in stubs]
    t.update(nodes=int(len(pos)), chains=len(chains), sprays=len(sites), stubs=len(stubs),
             sprouts=len(sprouts), temps=len(temps), attractors=int(len(att)))
    proto = r_site.integers(0, PROTOTYPES, len(sites))
    return Skeleton(pos, parent, r, kind, chains, sites, dirs, sizes, node, proto, cuts, t)


if __name__ == '__main__':
    import sys, time
    for s in map(int, sys.argv[1:]):
        t0 = time.time()
        sk = grow(s)
        print(s, round(time.time() - t0, 2), 's', sk.traits)
