"""Red flowering gum (Corymbia ficifolia) as a San Francisco street tree.

Pure NumPy, no Blender: the seed sets the whole structure. Metres, Z up,
trunk base at the origin. A short leaning bole forks into a vase of crooked
scaffold limbs; space colonisation fills a lobed dome crown from them, so
twigs end in an outer shell of foliage over a bare interior. Radii follow
the pipe model, solved so the trunk matches the specimen's DBH.
"""
from dataclasses import dataclass, field
from math import pi

import numpy as np

UP = np.array([0., 0., 1.])
TIP_RADIUS = .004           # m, a single leafy shoot
TWIGS_PER_TIP = 6.          # leafy shoots the sprays on one colonisation tip carry

# The street: the trunk at the origin in its tree well, the curb along X at
# y = CURB_Y, the road beyond it. San Francisco Public Works keeps 8 ft
# clear over the sidewalk and the parking lane and 14 ft over the travel
# lane. Only the bole and stems themselves, and wood over the tree well,
# stand lower.
CURB_Y = -1.0
WALK_W = 3.6                # m, curb to property line
PARKING_W = 2.4             # m, curb to the travel lane
CLEAR_WALK = 2.44           # m
CLEAR_ROAD = 4.27           # m
REACH = .45                 # m foliage first assumed to stand out beyond the crown envelope
REACH_UP = .6               # m and above it, where sprays turn upward
MARGIN = .03                # m kept between the lowest leaf and the clearance
TURN = np.radians((15, 50))  # most a shoot turns from its parent's way: running on, per
                             # step, and leaving at a fork

# SF street tree inventory, this species: DBH percentiles 10/25/50/75/90 are
# 6/12/18/23/30 in. The ends are the youngest planted stock and the oldest trees.
DBH_QUANTILES = (0., .1, .25, .5, .75, .9, 1.)
DBH_M = (.07, .152, .305, .457, .584, .762, .95)
STAKED_BELOW = .13          # m DBH: still tied to its nursery stakes
# Curb-side tree well cutouts in the SF inventory (plotsize, all species,
# n = 28,778): sides in feet, long side along the curb, and their share.
# A well does not grow with its tree: an old trunk outgrows it.
BASINS = ((3, 3, .739), (4, 4, .084), (6, 4, .032), (6, 3, .02), (5, 5, .019), (4, 3, .018),
          (3, 2, .011), (2, 2, .011), (5, 3, .011), (5, 4, .01), (6, 6, .007))
GOLDEN, PLASTIC, SILVER = .6180339887, .7548776662, .4142135624   # irrational steps for draws spread over seeds
YOUNG_BELOW = .2            # m DBH: a slim young tree
# Crown forms: a broad dome, an upright crown taller than wide, or a few
# big irregular clumps.
FORMS = {'dome': .4, 'upright': .35, 'clumped': .25}

# Flower colours seen on San Francisco trees, by rough frequency. Linear
# RGB: AgX pulls bright saturated reds toward orange, so the reds are kept
# moderate, carry almost no green and a trace of blue to stay red on screen.
COLOURS = {
    'scarlet': (.52, (.66, .004, .007)),
    'vermilion': (.17, (.8, .025, .006)),
    'crimson': (.12, (.5, .002, .022)),
    'orange': (.08, (.9, .14, .014)),
    'coral': (.07, (.86, .11, .07)),
    'pink': (.04, (.8, .08, .22)),
}


def unit(v):
    v = np.asarray(v, float)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.where(n == 0, 1, n)


def radial(angle):
    return np.array([np.cos(angle), np.sin(angle), 0.])


def rotate(v, axis, angle):
    """Rodrigues rotation of v about an axis."""
    axis = unit(axis)
    return (v * np.cos(angle) + np.cross(axis, v) * np.sin(angle)
            + axis * np.dot(axis, v) * (1 - np.cos(angle)))


def streams(seed, n):
    """Independent generators, so tuning one stage leaves the others alone."""
    return [np.random.default_rng(s) for s in np.random.SeedSequence(seed).spawn(n)]


@dataclass
class Plan:
    seed: int
    dbh: float              # m
    height: float           # m
    spread: float           # m, crown diameter
    bole: float             # m, height of the main fork
    stems: int              # 1, or 2-3 from a low fork
    stem_fork: float        # m, height of that low fork
    lean: float             # rad
    lean_dir: float         # rad, azimuth
    scaffolds: int
    leader: bool
    crown_base: float       # m, lowest foliage at the drip line, where the street sets no clearance
    lift: float             # m the crown is pruned above the street's clearance
    lobes: int
    pruned: float | None    # azimuth of a side cut back for clearance
    bloom: float            # 0-1, share of shoot tips in flower
    colour: str
    epicormic: int          # leafy sprouts on bole and limbs
    form: str               # 'dome', 'upright' or 'clumped'
    staked: bool            # a young tree still on its stakes
    well: tuple             # m, half sizes of the tree well

    def summary(self):
        return {k: (round(float(v), 3) if isinstance(v, float) else v) for k, v in self.__dict__.items()}


def clearance(y):
    """Height kept clear under the crown (m) at distance y across the street:
    8 ft over the sidewalk and the parking lane, 14 ft over the travel lane.
    Behind the sidewalk, over private ground, the street sets none."""
    y = np.asarray(y, float)
    return np.where(y > CURB_Y + WALK_W, 0., np.where(y < CURB_Y - PARKING_W, CLEAR_ROAD, CLEAR_WALK))


def well(seed):
    """Half sizes (x along the curb, y across) of the tree well, drawn from
    the city's cutouts, short of the curb. Its own stream, so the draw
    leaves the rest of the plan as it was."""
    r = np.random.default_rng([seed, 101])
    w = np.array([b[2] for b in BASINS])
    a, b, _ = BASINS[int(r.choice(len(BASINS), p=w / w.sum()))]
    return (round(a * .3048 / 2, 3), round(min(b * .3048 / 2, -CURB_Y - .1), 3))


def wood_clearance(x, y, well_half):
    """Height wood's axis must clear at x, y: the street's clearance, except
    over the tree well, where the bole, stems and limb bases stand, their
    bark outgrowing it."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    inside = (np.abs(x) <= well_half[0]) & (np.abs(y) <= well_half[1])
    return np.where(inside, -np.inf, clearance(y))


def plan(seed):
    r = streams(seed, 1)[0]
    # Size follows the SF inventory, young trees included.
    # Golden-ratio steps through the inventory's quantiles, so any run of
    # consecutive seeds covers young and old trees alike.
    u = (.5 + seed * GOLDEN + r.uniform(-.03, .03)) % 1.
    dbh = float(np.interp(u, DBH_QUANTILES, DBH_M))
    young = dbh < YOUNG_BELOW
    forms = list(FORMS)
    share = np.cumsum([FORMS[k] for k in forms])
    v = (.2 + seed * SILVER + r.uniform(-.03, .03)) % 1.
    form = 'upright' if young else forms[int(np.searchsorted(share, v * share[-1]))]
    height = (3.0 + 7.6 * dbh ** .8) * r.uniform(.88, 1.12)
    # Published 6-10 m tall by 6-9 m wide. Young stock is upright; from
    # about 25 cm DBH the crown spreads on its low scaffolds to as wide as
    # tall or wider, an upright crown a little narrower.
    grown = float(np.clip((dbh - .12) / .13, 0, 1))
    aspect = np.array({'dome': (1., 1.3), 'upright': (.85, 1.), 'clumped': (.95, 1.25)}[form])
    aspect = (1 - grown) * np.array((.55, .85)) + grown * aspect
    spread = min(height * r.uniform(*aspect), 9.5)
    # Many SF trees fork low, or grew several stems from the lignotuber.
    stems = 1 if young or r.random() < .6 else (2 if r.random() < .7 else 3)
    names = list(COLOURS)
    weights = np.array([COLOURS[k][0] for k in names])
    # Nursery stock is limbed up to about 2 m; older trees fork anywhere
    # from head height to above the second storey's sills.
    bole = r.uniform(1.8, 2.3) if young else r.uniform(1.2, 2.8) if stems == 1 else r.uniform(1.5, 2.9)
    crown_base = bole + (r.uniform(.1, .6) if young else r.uniform(.1, 1.4))
    # How far above the street's clearance the city's crews last pruned.
    lift = r.uniform(.05, .4) if young else r.uniform(.05, 1.)
    height = max(height, crown_base + 1.9, CLEAR_WALK + lift + 1.6)
    # Cut back on the road side for trucks, or on the building side.
    pruned = None
    if not young and r.random() < .5:
        pruned = (-pi / 2 if r.random() < .6 else pi / 2) + r.uniform(-.5, .5)
    lobes = int(r.integers(4, 8)) if form == 'clumped' else int(r.integers(5, 9) if young else r.integers(7, 14))
    stem_fork = float(r.uniform(.3, 1.2))
    lean = float(np.radians(r.uniform(0, 1) ** 1.4 * (6 if young else 14)))
    lean_dir = float(r.uniform(0, 2 * pi))
    # The bole leans no further than keeps its axis over the tree well up
    # to the sidewalk's clearance, or up to its fork below that.
    z = min(bole if stems == 1 else stem_fork, CLEAR_WALK)
    reach = min(h / max(abs(c), 1e-9) for h, c in zip(well(seed), radial(lean_dir)[:2]))
    lean = min(lean, float(np.arctan(reach / z)))
    return Plan(
        seed=seed, dbh=dbh, height=float(height),
        spread=float(spread),
        bole=float(bole),
        stems=stems, stem_fork=stem_fork, lean=lean, lean_dir=lean_dir,
        scaffolds=int(r.integers(3, 5) if young else r.integers(3, 7)),
        leader=bool(r.random() < (.85 if young else .45)),
        crown_base=float(crown_base), lift=float(lift), lobes=lobes,
        pruned=float(pruned) if pruned is not None else None,
        # From out of flower to covered; young trees flower lightly.
        bloom=float(np.clip(((.3 + seed * PLASTIC + r.uniform(-.04, .04)) % 1.) * (.6 if young else 1), .03, 1)),
        colour=str(r.choice(names, p=weights / weights.sum())),
        epicormic=0 if young else int(r.integers(0, 3) * r.integers(4, 14)),
        form=form, staked=bool(dbh < STAKED_BELOW), well=well(seed),
    )


class Envelope:
    """Signed distance to a lobed dome crown, negative inside.

    The lobes are drawn first, then the whole shape is scaled about the
    crown's foot so that the built crown, foliage included, keeps the
    planned spread and height."""

    def __init__(self, p, top, rng, reach):
        self.center_xy = top[:2] + radial(p.lean_dir)[:2] * rng.uniform(.1, .5) * np.sin(p.lean) * p.height
        R = p.spread / 2
        zb = p.crown_base
        self.zb, self.zt, self.R = zb, p.height, R
        self.lift = p.lift
        self.well = p.well
        self.zc = zb + (p.height - zb) * rng.uniform(.38, .5)
        self.up = p.height - self.zc
        self.down = (self.zc - zb) * 1.25
        self.k = np.ones(3)
        centers, radii = [], []
        clumped = p.form == 'clumped'
        # A clumped crown is mostly a few big lobes around a smaller core.
        self.core = .76 if clumped else .9
        # Cumulus lobes over the upper and outer surface.
        for k in range(p.lobes):
            az = 2 * pi * (k + rng.uniform(-.35, .35)) / p.lobes
            el = rng.uniform(-.35, .9) if clumped else rng.uniform(-.15, .95)
            c = np.sqrt(1 - el * el)
            d = np.r_[np.cos(az) * c, np.sin(az) * c, el]
            rho = R * (rng.uniform(.38, .56) if clumped else rng.uniform(.26, .42))
            centers.append(self._surface_point(d) - d * rho * (rng.uniform(.15, .45) if clumped else rng.uniform(.35, .7)))
            radii.append(rho)
        for _ in range(int(rng.integers(2, 4))):
            d = unit(np.r_[rng.normal(0, .25, 2), 1])
            rho = R * rng.uniform(.34, .5)
            centers.append(self._surface_point(d) - d * rho * .6)
            radii.append(rho)
        self.lobe_c, self.lobe_r = np.array(centers), np.array(radii)
        self.cut = None
        if p.pruned is not None:
            self.cut = (radial(p.pruned), (R - reach[0]) * rng.uniform(.5, .72))
        self._fit(R - reach[0], p.height - reach[1])

    def _fit(self, radius, top):
        """Scale the lobed shape about the crown's foot so its widest
        horizontal extent is 2 * radius and its top at `top`."""
        foot = np.r_[self.center_xy, self.zb]
        lo = foot - [self.R * 1.6, self.R * 1.6, 0]
        hi = foot + [self.R * 1.6, self.R * 1.6, self.zt - self.zb + self.R * .6]
        g = [np.linspace(a, b, 64) for a, b in zip(lo, hi)]
        x = np.stack(np.meshgrid(*g, indexing='ij'), -1).reshape(-1, 3)
        x = x[self._shape(x) < 0]
        self.k = np.r_[[2 * radius / np.ptp(x[:, :2], axis=0).max()] * 2, (top - self.zb) / (x[:, 2].max() - self.zb)]
        self._lo = foot + (x.min(axis=0) - foot) * self.k - .2
        self._hi = foot + (x.max(axis=0) - foot) * self.k + .2

    @property
    def center(self):
        return np.r_[self.center_xy, self.zb + (self.zc - self.zb) * self.k[2]]

    def _surface_point(self, d):
        a = np.array([self.R, self.R, self.up if d[2] >= 0 else self.down])
        return np.r_[self.center_xy, self.zc] + d / np.linalg.norm(d / a)

    def _shape(self, x):
        """The lobed shape before scaling."""
        q = x - np.r_[self.center_xy, self.zc]
        a = np.where(q[:, 2:3] >= 0, [self.R, self.R, self.up], [self.R, self.R, self.down]) * self.core
        d = (np.linalg.norm(q / a, axis=1) - 1) * a.min(axis=1)
        for c, r in zip(self.lobe_c, self.lobe_r):
            d = np.minimum(d, np.linalg.norm(x - c, axis=1) - r)
        return d

    def sdf(self, x):
        x = np.atleast_2d(x)
        foot = np.r_[self.center_xy, self.zb]
        d = self._shape(foot + (x - foot) / self.k) * self.k.min()
        # Over the sidewalk and the road, raised above the clearance to
        # where the crews last pruned it.
        c = clearance(x[:, 1])
        floor = np.maximum(self.zb, np.where(c > 0, c + self.lift, 0.))
        d = np.maximum(d, floor - x[:, 2])
        if self.cut is not None:
            n, off = self.cut
            d = np.maximum(d, (x[:, :2] - self.center_xy) @ n[:2] - off)
        return d

    def bounds(self):
        return self._lo, self._hi


@dataclass
class Tree:
    plan: Plan
    pos: np.ndarray
    parent: np.ndarray
    radius: np.ndarray
    kind: np.ndarray            # 0 bole, 1 scaffold, 2 crown wood
    chains: list
    envelope: Envelope
    sprays: dict = field(default_factory=dict)
    fruit: dict = field(default_factory=dict)
    sprouts: dict = field(default_factory=dict)
    stats: dict = field(default_factory=dict)


class Graph:
    def __init__(self):
        self.pos, self.parent, self.kind, self.grow = [], [], [], []

    def add(self, p, parent, kind, grow=False):
        self.pos.append(np.asarray(p, float))
        self.parent.append(parent)
        self.kind.append(kind)
        self.grow.append(grow)
        return len(self.pos) - 1

    def chain(self, points, parent, kind, grow=None):
        ids = []
        for i, p in enumerate(points):
            ids.append(self.add(p, parent, kind, bool(grow[i]) if grow is not None else False))
            parent = ids[-1]
        return ids


def limb_path(start, heading, rng, env, steps, step=.14, bend=(.4, 1.1), stop_depth=1.1, rise=0., margin=.25):
    """A crooked limb: steady outward bend, sparse sympodial kinks, wander.
    Past the tree well it is trained up out of the street's clearance, its
    axis `margin` above it."""
    d = unit(heading)
    pts = [np.asarray(start, float)]
    kinks = set(rng.choice(np.arange(3, max(4, steps)), size=min(3, max(1, steps // 6)), replace=False).tolist())
    bend_rate = rng.uniform(*bend) / max(steps, 1)
    wander = rng.normal(0, 1, 3)
    # It ends once inside the crown, short of the surface, nearer it in a small crown.
    depth = min(stop_depth, .4 * env.R * env.k[0])
    entered = False
    for i in range(steps):
        side = unit(np.cross(d, UP)) if abs(d[2]) < .999 else np.array([1., 0, 0])
        flat = np.r_[d[:2], 0]
        flat = unit(flat) if np.linalg.norm(flat) > 1e-6 else side
        # Gravity and light lay the limb outward as it lengthens, once it
        # is in the crown.
        d = unit(d + entered * bend_rate * (flat - .5 * UP) + rise * UP / max(steps, 1))
        wander = .8 * wander + .2 * rng.normal(0, 1, 3)
        d = unit(d + .045 * wander)
        if i in kinks:
            axis = side if rng.random() < .5 else unit(np.cross(d, side))
            d = rotate(d, axis, rng.uniform(.14, .36) * rng.choice([-1, 1]))
        nxt = pts[-1] + d * step
        if nxt[2] < wood_clearance(nxt[0], nxt[1], np.subtract(env.well, margin)) + margin:
            # Trained upward, gradually, where it would hang into the
            # street's clearance.
            d = unit(d + .5 * UP)
            nxt = pts[-1] + d * step
        pts.append(nxt)
        inside = env.sdf(nxt)[0]
        entered = entered or inside < 0
        if not entered:
            # Below or beside the crown the limb heads into it, the more
            # firmly the further out it is.
            # Toward the crown's axis, not down to its centre once above it.
            aim = np.r_[env.center[:2], max(env.center[2], nxt[2])]
            d = unit(d + (.12 + .25 * np.clip(inside, 0, 1)) * unit(aim - nxt))
        elif i > 4 and inside > -depth:
            break
    return np.array(pts)


def skeleton(p, rng, env):
    g = Graph()
    lean = radial(p.lean_dir) * np.sin(p.lean) + UP * np.cos(p.lean)
    sweep = radial(p.lean_dir + rng.uniform(-1.2, 1.2))
    sweep_amt = rng.uniform(.02, .09)

    def line(origin, length, axis, amt, first):
        n = max(4, int(length / .1))
        u = np.linspace(0, 1, n + 1)[first:]
        return [origin + axis * length * t + sweep * amt * length * np.sin(pi * t) for t in u]

    def over_well(pts, axis):
        # The axis stays over the tree well up to the sidewalk's clearance,
        # running on along `axis` past the top: bark may outgrow the well,
        # wood may not lean out over the walk.
        top = pts[-1]
        up = top + axis * max(0., CLEAR_WALK - top[2]) / max(axis[2], 1e-6)
        q = np.array([x for x in pts if x[2] < CLEAR_WALK] + [up])
        return (np.abs(q[:, :2]) <= np.array(p.well) - .03).all()

    def bole(origin, parent, length, axis):
        # Straightened toward upright, its sweep first, until it stands
        # over the well.
        amt, tilt = sweep_amt, 0.
        first = 0 if parent < 0 else 1
        while True:
            a = unit(axis * np.cos(tilt) + UP * np.sin(tilt)) if tilt else axis
            pts = line(origin, length, a, amt, first)
            if over_well(pts, a) or tilt >= pi / 2:
                break
            if amt > 0:
                amt = max(0., amt - .01)
            else:
                tilt = min(pi / 2, tilt + np.radians(1))
        return g.chain(pts, parent, 0), a

    tops = []
    if p.stems == 1:
        ids, axis = bole(np.zeros(3), -1, p.bole, lean)
        tops.append((ids[-1], axis, p.scaffolds, None))
    else:
        ids, _ = bole(np.zeros(3), -1, p.stem_fork, lean)
        base = ids[-1]
        # Stems from a low fork lean along the street or toward the buildings,
        # not over the road.
        az0 = rng.uniform(-.4, .4) if p.stems == 2 else pi / 2 + rng.uniform(-.3, .3)
        for k in range(p.stems):
            az = az0 + 2 * pi * k / p.stems
            tilt = np.radians(rng.uniform(14, 28))
            axis = unit(lean * np.cos(tilt) + radial(az) * np.sin(tilt))
            length = (p.bole - p.stem_fork) * rng.uniform(.9, 1.4) + .4
            # It ends under the crown it carries, within its widest
            # girth, so its leader does not grow up outside it.
            while tilt > np.radians(6):
                top = g.pos[base] + axis * length
                if env.sdf(np.r_[top[:2], env.center[2]])[0] < -.3:
                    break
                tilt = max(np.radians(6), tilt - np.radians(2))
                axis = unit(lean * np.cos(tilt) + radial(az) * np.sin(tilt))
            sid, axis = bole(g.pos[base], base, length, axis)
            tops.append((sid[-1], axis, max(2, round(p.scaffolds / p.stems + rng.uniform(0, 1.2))), az))

    steps = int(p.spread / 2 / .14 * 1.4)
    for top, axis, count, outward in tops:
        az0 = rng.uniform(0, 2 * pi)
        for k in range(count):
            az = az0 + 2 * pi * (k + rng.uniform(-.28, .28)) / count
            if outward is not None:
                # Multi-stem: each stem carries limbs mostly on its outer side.
                az = outward + rng.uniform(-1.3, 1.3)
            if p.pruned is not None:
                # Crews took off the limbs that grew into the cut side.
                off = float(np.angle(np.exp(1j * (az - p.pruned))))
                if abs(off) < .7:
                    az = p.pruned + np.copysign(.7, off)
            # Angle from the stem's axis.
            elev = np.radians(rng.uniform(36, 62) if p.dbh < YOUNG_BELOW else rng.uniform(28, 56))
            # Limbs over the road were trained upward to clear it.
            elev -= max(0., -np.sin(az)) * np.radians(rng.uniform(14, 26))
            start = top
            if k and rng.random() < .55:
                # Limbs leave the fork zone at staggered heights.
                for _ in range(int(rng.integers(1, 4))):
                    if g.parent[start] >= 0 and g.kind[g.parent[start]] == 0:
                        start = g.parent[start]
            # Steep enough to be above the sidewalk's clearance by the time
            # it leaves the tree well: crews took off the limbs that were not.
            o = g.pos[start]
            # The limb's axis: its bark is about half the DBH out from it.
            out = min((h - .5 * p.dbh - np.sign(c) * q) / max(abs(c), 1e-9) for h, c, q in zip(p.well, radial(az)[:2], o[:2]))
            climb = np.arctan2(CLEAR_WALK + .45 - o[2], max(out, .1)) + .15
            elev = float(np.clip(min(elev, pi / 2 - climb), 0, None))
            heading = unit(axis * np.cos(elev) + radial(az) * np.sin(elev))
            # A limb leaving below the clearance rises over the well until
            # clear of it.
            if o[2] < CLEAR_WALK:
                for _ in range(40):
                    q = o + heading * (CLEAR_WALK - o[2]) / max(heading[2], 1e-6)
                    if heading[2] > .05 and (np.abs(q[:2]) <= np.array(p.well) - .03).all():
                        break
                    heading = unit(heading + .1 * UP)
            path = limb_path(g.pos[start], heading, rng, env, steps, rise=-.1, margin=.15 + .35 * p.dbh)
            grow = np.linspace(0, 1, len(path)) > rng.uniform(.18, .38)
            ids = g.chain(path[1:], start, 1, grow[1:])
            if len(ids) > 8 and rng.random() < .72:
                # A secondary scaffold fork.
                j = int(len(ids) * rng.uniform(.3, .6))
                d0 = g.pos[ids[j]] - g.pos[ids[j - 1]]
                h2 = unit(rotate(d0, UP, rng.uniform(.35, .75) * rng.choice([-1, 1])) + .25 * UP)
                path = limb_path(g.pos[ids[j]], h2, rng, env, steps, rise=.15, margin=.15 + .2 * p.dbh)
                grow = np.linspace(0, 1, len(path)) > rng.uniform(.1, .3)
                g.chain(path[1:], ids[j], 1, grow[1:])
        if p.leader or p.stems > 1:
            # A leader turns upright from its stem's lean.
            heading = unit(axis + .6 * UP + .15 * rng.normal(0, 1, 3))
            path = limb_path(g.pos[top], heading, rng, env, int(p.height / .14),
                             bend=(.05, .25), stop_depth=1.6, rise=.3)
            grow = np.linspace(0, 1, len(path)) > .25
            g.chain(path[1:], top, 1, grow[1:])
    return g


def attractors(env, rng, density, shell=(.5, 1.15), clumps=.88):
    """Points for the crown to grow toward: most in rounded clumps just
    under the envelope, the rest scattered through the shell, a few inside.
    The clumps give the cumulus surface with gaps between, where sky and
    the crooked scaffold limbs show through."""
    lo, hi = env.bounds()
    n = int(np.prod(hi - lo) * density)
    x = lo + rng.random((n, 3)) * (hi - lo)
    d = env.sdf(x)
    inside = d < 0
    shell_pts = inside & (d > -rng.uniform(*shell, n))
    # Clump centres on the surface, each with a soft radius.
    m = int(inside.sum() / 260) + 8
    cand = x[shell_pts]
    centres = cand[rng.choice(len(cand), size=min(m, len(cand)), replace=False)]
    radii = rng.uniform(.45, .95, len(centres))
    near = np.zeros(n, bool)
    for c, r in zip(centres, radii):
        near |= np.linalg.norm(x - c, axis=1) < r * rng.uniform(.8, 1.)
    keep = shell_pts & (near | (rng.random(n) > clumps))
    keep |= inside & (rng.random(n) < .03)
    return x[keep]


def colonize(g, pts, rng, well_half, step=.1, influence=1.3, kill=.2, iterations=240):
    pos = np.array(g.pos)
    parent = np.array(g.parent)
    kind = np.array(g.kind)
    growable = np.flatnonzero(g.grow)
    kids = np.bincount(parent[parent >= 0], minlength=len(pos))
    dist = np.linalg.norm(pts[:, None, :] - pos[None, growable, :], axis=2)
    j = dist.argmin(axis=1)
    nd, nn = dist[np.arange(len(pts)), j], growable[j]
    alive = nd > kill
    can_grow = np.zeros(len(pos), bool)
    can_grow[growable] = True
    it = 0
    for it in range(iterations):
        act = alive & (nd < influence)
        if not act.any():
            break
        acc = np.zeros((len(pos), 3))
        np.add.at(acc, nn[act], unit(pts[act] - pos[nn[act]]))
        nodes = np.flatnonzero(np.linalg.norm(acc, axis=1) > .2)
        # Each node carries a few children at most: keeps limbs readable.
        cap = np.where(kind[nodes] == 2, 3, 2)
        nodes = nodes[(kids[nodes] < cap) & can_grow[nodes]]
        if not len(nodes):
            break
        d = unit(unit(acc[nodes]) + .1 * UP + rng.normal(0, .06, (len(nodes), 3)))
        # A shoot runs on with a gradual turn from the way its parent grew;
        # a side shoot leaves at a fork at a wider angle.
        inc = np.where((parent[nodes] >= 0)[:, None], pos[nodes] - pos[np.maximum(parent[nodes], 0)], UP)
        inc = unit(inc)
        turn = np.where(kids[nodes] == 0, TURN[0], TURN[1])
        cos = np.sum(d * inc, axis=1)
        sharp = cos < np.cos(turn)
        if sharp.any():
            perp = unit(d[sharp] - inc[sharp] * cos[sharp, None] + 1e-9 * rng.normal(0, 1, (sharp.sum(), 3)))
            d[sharp] = inc[sharp] * np.cos(turn[sharp, None]) + perp * np.sin(turn[sharp, None])
        new = pos[nodes] + d * step
        # No twig grows into the street's clearance outside the tree well,
        # its bark included where the clearance steps up at the travel lane.
        ok = new[:, 2] >= np.maximum(wood_clearance(new[:, 0], new[:, 1] - .15, well_half),
                                     wood_clearance(new[:, 0], new[:, 1] + .15, well_half)) + .05
        nodes, new = nodes[ok], new[ok]
        if not len(nodes):
            break
        first = len(pos)
        pos = np.concatenate([pos, new])
        parent = np.concatenate([parent, nodes])
        kind = np.concatenate([kind, np.full(len(nodes), 2)])
        kids = np.concatenate([kids, np.zeros(len(nodes), int)])
        can_grow = np.concatenate([can_grow, np.ones(len(nodes), bool)])
        kids[nodes] += 1
        live = np.flatnonzero(alive)
        dd = np.linalg.norm(pts[live, None, :] - new[None, :, :], axis=2)
        jj = dd.argmin(axis=1)
        best = dd[np.arange(len(live)), jj]
        better = best < nd[live]
        nd[live[better]] = best[better]
        nn[live[better]] = first + jj[better]
        alive &= nd > kill
    return pos, parent, kind, it


def children_lists(parent):
    kids = [[] for _ in parent]
    for i, q in enumerate(parent):
        if q >= 0:
            kids[q].append(i)
    return kids


def pipe_radii(parent, kids, dbh):
    """Pipe model r^e = sum of children's r^e, e solved for the DBH."""
    assert (parent < np.arange(len(parent))).all()
    w = np.zeros(len(parent))
    for i in range(len(parent) - 1, -1, -1):
        w[i] = TWIGS_PER_TIP if not kids[i] else sum(w[k] for k in kids[i])
    e = float(np.clip(np.log(w[0]) / np.log(dbh / 2 / TIP_RADIUS), 1.75, 3.2))
    return TIP_RADIUS * w ** (1 / e), w, e


def smooth(pos, parent, kind, kids, rounds=3):
    crown = np.flatnonzero(kind == 2)
    crown = crown[[bool(kids[i]) for i in crown]]
    nxt = np.array([kids[i] for i in crown], dtype=object)
    for _ in range(rounds):
        new = pos.copy()
        ahead = np.array([pos[k].mean(axis=0) for k in nxt]) if len(crown) else np.zeros((0, 3))
        new[crown] = .5 * pos[crown] + .25 * (pos[parent[crown]] + ahead)
        pos = new
    return pos


def make_chains(parent, kids, w, pos):
    """Each chain follows its heaviest child, the straighter of two of near
    equal weight, so a limb's axis runs on without a kink at a fork; side
    chains start on their parent."""
    def ahead(i, c):
        back = pos[i] - pos[parent[i]] if parent[i] >= 0 else UP
        return w[c] * (.7 + .3 * float(np.dot(unit(back), unit(pos[c] - pos[i]))))
    main = np.array([max(k, key=lambda c: ahead(i, c)) if k else -1 for i, k in enumerate(kids)])
    starts = [0] + [c for i, k in enumerate(kids) for c in k if c != main[i]]
    chains = []
    for s in starts:
        c = [parent[s]] if parent[s] >= 0 else []
        i = s
        while i >= 0:
            c.append(i)
            i = main[i]
        chains.append(np.array(c))
    return chains


def grow(seed):
    """Grows the planned tree. The crown is grown again, at most four times,
    with its envelope refitted, until the built foliage keeps the planned
    spread and height."""
    p = plan(seed)
    reach = np.array([REACH, REACH_UP])
    for _ in range(5):
        t, attractor_count, iters, exponent = _grow(p, seed, reach)
        P = instance_points(t, 'sprays')
        miss = np.r_[(np.ptp(P[:, :2], axis=0).max() - p.spread) / 2, P[:, 2].max() - p.height]
        if abs(miss[0]) < .12 and -.4 < miss[1] < .12:
            break
        reach = reach + miss + np.sign(miss) * .03
    kids = children_lists(t.parent)
    t.stats = dict(p.summary(), nodes=len(t.pos), tips=int(sum(1 for k in kids if not k)),
                   attractors=attractor_count, iterations=iters, pipe_exponent=round(exponent, 3),
                   chains=len(t.chains), sprays=len(t.sprays['pos']),
                   flowering_sprays=int((t.sprays['kind'] == FLOWERING).sum()),
                   budding_sprays=int((t.sprays['kind'] == BUDDING).sum()), fruit_clusters=len(t.fruit['pos']),
                   sprouts=len(t.sprouts['pos']), **clearances(t))
    return t


def _grow(p, seed, reach):
    r_env, r_skel, r_pts, r_col, r_site = streams(seed, 6)[1:]
    top = np.r_[radial(p.lean_dir)[:2] * np.tan(p.lean) * p.bole, p.bole]
    env = Envelope(p, top, r_env, reach)
    g = skeleton(p, r_skel, env)
    # A small crown is filled more densely and its twigs set closer, so a
    # young tree is as leafy as an old one.
    small = float(np.clip((p.spread / 2 - REACH) / 2.5, .7, 1))
    pts = attractors(env, r_pts, density=200. / small ** 3)
    pos, parent, kind, iters = colonize(g, pts, r_col, p.well, step=.1 * small, kill=.2 * small)
    kids = children_lists(parent)
    pos = smooth(pos, parent, kind, kids)
    radius, w, exponent = pipe_radii(parent, kids, p.dbh)
    chains = make_chains(parent, kids, w, pos)
    t = Tree(p, pos, parent, radius, kind, chains, env)
    sites(t, kids, r_site)
    return t, len(pts), iters, exponent


ZONES = dict(walk=lambda y: (y >= CURB_Y) & (y <= CURB_Y + WALK_W),
             parking=lambda y: (y < CURB_Y) & (y >= CURB_Y - PARKING_W),
             travel=lambda y: y < CURB_Y - PARKING_W)


def lowest(P, what):
    """The lowest of points P over the sidewalk, the parking lane and the
    travel lane (m), None where none reach."""
    return {f'{what}_over_{k}': (round(float(P[f(P[:, 1]), 2].min()), 3) if f(P[:, 1]).any() else None)
            for k, f in ZONES.items()}


def clearances(t):
    """Where the built tree reaches, from the instanced geometry itself:
    the lowest leaf, flower, fruit or sprout over the sidewalk, the parking
    lane and the travel lane, and the foliage's spread and top (m). The
    wood's are measured on its mesh: wood_clearances."""
    P = np.vstack([instance_points(t, n) for n in ('sprays', 'fruit', 'sprouts') if len(getattr(t, n)['pos'])])
    S = instance_points(t, 'sprays')
    return dict(lowest(P, 'leaves'), crown_spread=round(float(np.ptp(S[:, :2], axis=0).max()), 2),
                crown_top=round(float(S[:, 2].max()), 2))


def wood_clearances(v, held, well_half):
    """The lowest wood above ground over each part of the street, from the
    wood mesh's vertices v: all but wood whose axis stands over the tree
    well (held, per vertex) and wood over the well itself."""
    out = ((np.abs(v[:, 0]) > well_half[0]) | (np.abs(v[:, 1]) > well_half[1])) & (v[:, 2] > 0) & ~held
    return lowest(v[out], 'wood')


LEAFY, FLOWERING, BUDDING = 0, 1, 2


def sites(t, kids, rng):
    """Where sprays, gumnuts and epicormic sprouts attach.

    Each crown tip carries a terminal spray, and the two nodes behind it
    side sprays. A spray is leafy, flowering (corymbs on its shoot tips) or
    budding; flowers favour tips on the upper and outer crown and come in
    patches, so the bloom reads as masses on the crown surface."""
    pos, parent, radius, kind = t.pos, t.parent, t.radius, t.kind
    tips = np.array([i for i, k in enumerate(kids) if not k and kind[i] == 2])
    out = unit(pos[tips] - t.envelope.center)
    along = unit(pos[tips] - pos[parent[tips]])
    stores = {k: dict(pos=[], dir=[], size=[], kind=[]) for k in ('sprays', 'fruit', 'sprouts')}
    # Bloom patches: soft blobs about a metre across on the crown surface.
    centres = pos[tips[rng.choice(len(tips), size=max(4, len(tips) // 60), replace=False)]]
    reach = rng.uniform(.6, 1.2, len(centres))
    dist = np.linalg.norm(pos[tips][:, None] - centres[None], axis=2)
    patch = np.exp(-(dist / reach) ** 2).max(axis=1)

    def add(name, p, d, s, k=0):
        st = stores[name]
        st['pos'].append(p); st['dir'].append(unit(d)); st['size'].append(s); st['kind'].append(k)

    def jit(d, s):
        return unit(d + rng.normal(0, s, 3))

    def state(o, share, g):
        if rng.random() < t.plan.bloom * share * np.clip(.6 + .5 * o[2], .1, 1) * (.35 + 1.15 * g):
            return FLOWERING
        return BUDDING if rng.random() < .16 else LEAFY

    for k, i in enumerate(tips):
        o, a = out[k], along[k]
        g = patch[k]
        add('sprays', pos[i], jit(.55 * a + .45 * o + .3 * UP, .2), rng.uniform(.85, 1.15), state(o, 1., g))
        q = parent[i]
        for back in range(2):
            if q < 0 or kind[q] != 2:
                break
            if rng.random() < .7 - .3 * back:
                side = unit(np.cross(a, rng.normal(0, 1, 3)))
                add('sprays', pos[q], jit(.45 * a + .55 * side + .35 * o + .2 * UP, .25),
                    rng.uniform(.75, 1.05), state(o, .45, g))
            q = parent[q]
        # Gumnuts persist on older twigs just inside the foliage, hanging
        # from the twig's underside on their peduncle.
        if rng.random() < .32:
            q = parent[i]
            for _ in range(int(rng.integers(2, 5))):
                if parent[q] >= 0 and kind[parent[q]] == 2 and radius[parent[q]] < .02:
                    q = parent[q]
            axis = unit(pos[q] - pos[parent[q]])
            down = jit(-UP, .3)
            under = unit(down - axis * np.dot(down, axis))
            add('fruit', pos[q] + under * radius[q] * .8, jit(-.85 * UP + .4 * o, .2), rng.uniform(.85, 1.15))
    wood = np.flatnonzero((kind < 2) & (pos[:, 2] > .6))
    if t.plan.epicormic and len(wood):
        for i in rng.choice(wood, size=min(t.plan.epicormic, len(wood)), replace=False):
            par = parent[i]
            axis = unit(pos[i] - pos[par]) if par >= 0 else UP
            side = unit(np.cross(axis, rng.normal(0, 1, 3)))
            add('sprouts', pos[i] + side * radius[i] * .9, side + .6 * UP, rng.uniform(.6, 1.0))
    for name, st in stores.items():
        n = len(st['pos'])
        out = dict(pos=np.array(st['pos']).reshape(n, 3), dir=np.array(st['dir']).reshape(n, 3),
                   size=np.array(st['size'], float), kind=np.array(st['kind'], int))
        out['pick'] = pick(name, out['kind'], rng)
        roll = rng.uniform(-1, 1, n) * ROLL[name]
        out['rot'] = orient(out['dir'], roll)
        # Crews prune what hangs into the clearance: a spray is turned up
        # first, as training does; low gumnuts and trunk sprouts go.
        keep = clear_street(name, out, roll, turns=3 if name == 'sprays' else 0)
        out = {k: v[keep] for k, v in out.items()}
        setattr(t, name, out)


def clear_street(name, S, roll, turns):
    """Keeps the placed leaves, flowers and fruit out of the street's
    clearance, measured on their own geometry: an instance reaching into it
    is turned up, as pruning trains a crown, up to `turns` times, then
    left out. The outline is sampled inside as well: the clearance steps
    up at the travel lane, so extreme points alone can miss a reach. Updates S in place; returns which instances to keep."""
    import parts
    members = parts.group(GROUP[name])
    keep = np.ones(len(S['pos']), bool)
    todo = np.arange(len(S['pos']))
    for k in range(turns + 1):
        gap = np.full(len(todo), np.inf)
        for j in np.unique(S['pick'][todo]):
            m = S['pick'][todo] == j
            i = todo[m]
            w = S['pos'][i, None, :] + S['size'][i, None, None] * np.einsum('nij,kj->nki', S['rot'][i], parts.outline(*members[j], 300))
            gap[m] = (w[..., 2] - clearance(w[..., 1])).min(axis=1)
        todo = todo[gap < MARGIN]
        if not len(todo):
            break
        if k == turns:
            keep[todo] = False
        else:
            S['dir'][todo] = unit(S['dir'][todo] + .8 * UP)
            S['rot'][todo] = orient(S['dir'][todo], roll[todo])
    return keep


# Which prototype group each kind of site instances, and how far an
# instance may turn about its own axis.
GROUP = dict(sprays='Sprays', sprouts='Sprouts', fruit='Gumnut clusters')
ROLL = dict(sprays=.8, sprouts=1.2, fruit=3.1)
SPRAY_KINDS = ('leafy', 'flowering', 'budding')     # by LEAFY, FLOWERING, BUDDING


def pick(name, kind, rng):
    """A prototype for each site, by index in its group: sprays one of
    their own kind, sprouts and fruit any."""
    import parts
    members = [k for k, _ in parts.group(GROUP[name])]
    if name != 'sprays':
        return rng.integers(0, len(members), len(kind))
    first = np.array([members.index(k) for k in SPRAY_KINDS])
    span = np.array([members.count(k) for k in SPRAY_KINDS])
    return first[kind] + (rng.random(len(kind)) * span[kind]).astype(int)


def orient(dirs, rolls):
    """Rotations (n, 3, 3) taking local +Z to each direction and local +Y
    toward up, then turned by `rolls` about +Z. Columns are the local axes."""
    z = unit(dirs)
    y = UP - z * (z @ UP)[:, None]
    flat = np.linalg.norm(y, axis=1) < 1e-4
    y[flat] = (0., 1., 0.)
    y = unit(y - z * np.sum(y * z, axis=1)[:, None])
    x = np.cross(y, z)
    c, s = np.cos(rolls)[:, None], np.sin(rolls)[:, None]
    return np.stack((x * c + y * s, -x * s + y * c, z), axis=2)


def instance_points(t, name, sample=0):
    """Where the placed instances of one kind of site reach: the outline
    points of each instance's prototype, in world space, (m, 3)."""
    import parts
    S = getattr(t, name)
    members = parts.group(GROUP[name])
    out = []
    for j in np.unique(S['pick']):
        m = S['pick'] == j
        P = parts.outline(*members[j], sample)
        out.append((S['pos'][m, None, :] + S['size'][m, None, None]
                    * np.einsum('nij,kj->nki', S['rot'][m], P)).reshape(-1, 3))
    return np.vstack(out) if out else np.zeros((0, 3))
