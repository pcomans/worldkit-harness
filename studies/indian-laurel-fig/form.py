"""Indian laurel fig (Ficus microcarpa nitida) as pruned on San Francisco streets.

Pure NumPy. A seed grows one specimen: a crown envelope shaped by the
pruning crew, a shell of shoot sites inside that envelope, and a skeleton of
limbs that divides those sites between its forks. Coordinates are metres,
Z up, trunk base at the origin; the street lies toward -Y and the building
line toward +Y.
"""
from dataclasses import dataclass, field
from math import pi

import numpy as np

UP = np.array([0., 0., 1.])
# The street scene every tree stands in: the curb line (the roadway lies
# beyond it, toward -Y, this far below the sidewalk) and the tree basin
# (half width in X, near and far edges in Y).
CURB_Y = -.8
ROAD_DROP = .16
BASIN = (.55, -.5, .55)
# DBH quantiles of the species in the San Francisco Street Tree List
# (p10, p25, p50, p75, p90 = 5, 9, 13, 16, 19 inches), with assumed tails.
DBH_PROB = [0., .10, .25, .50, .75, .90, 1.]
DBH_INCH = [2.5, 5., 9., 13., 16., 19., 25.]
PIPE = 2.8             # pipe-model exponent: r_parent^e = sum r_child^e
SHOOT_DENSITY = 44.    # leafy sprays per square metre of crown surface
GROUP = 4              # sprays carried by one terminal limb
R_TWIG = .0042         # radius of the twig under one spray, whatever the tree
R_LEAFY = .009         # wood thinner than this carries leaves along its length
INNER_SPACING = .2     # metres between leafy shoots along that wood


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def perpendicular(d):
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    return unit(np.cross(d, a))


@dataclass
class Branch:
    pts: np.ndarray            # (n, 3) axis
    rad: np.ndarray            # (n,) radius
    kind: str                  # trunk, scaffold, limb, twig, stub, root, aerial
    level: int
    load: int = 1              # shoot sites carried
    cut: tuple = None          # pruning face at the end: (centre, normal, radius, depth)
    fused: int = 0             # leading points that run fused inside the trunk
    parent: int = -1           # branch whose end this one grows from (-1: none)


@dataclass
class Tree:
    seed: int
    branches: list = field(default_factory=list)
    knobs: list = field(default_factory=list)       # (centre, radius, direction, host branch) swellings
    sites: dict = field(default_factory=dict)       # shoot sites
    sprouts: dict = field(default_factory=dict)     # epicormic shoots on wood
    inner: dict = field(default_factory=dict)       # leafy shoots along thin wood
    envelope: object = None
    axis: np.ndarray = None    # trunk centre line
    stats: dict = field(default_factory=dict)


class Waves:
    """Smooth random field on R^3 or on directions: a sum of cosines."""

    def __init__(self, rng, count, lo, hi):
        self.k = unit(rng.normal(size=(count, 3))) * rng.uniform(lo, hi, (count, 1))
        self.phase = rng.uniform(0, 2 * pi, count)
        self.w = rng.uniform(.5, 1., count)
        self.w /= np.sqrt((self.w ** 2).sum() / 2)

    def __call__(self, p):
        return (np.cos(np.asarray(p) @ self.k.T + self.phase) * self.w).sum(-1)


class Envelope:
    """Sheared crown: a superellipsoid with a lumpy surface, a flat
    underside lifted for clearance and an optional cut toward the building."""

    def __init__(self, rng, centre, a, b, under, top, waist, p, q, lumps, street_lift, cut):
        self.cx, self.cy = centre
        self.a, self.b = a, b
        self.under, self.top, self.waist = under, top, waist
        self.p, self.q = p, q
        self.street_lift = street_lift
        self.cut = cut
        self.lumps = lumps
        self.wave = Waves(rng, 9, 2.2, 5.)
        self.fine = Waves(rng, 16, 7., 13.)
        self.knots = rng.uniform(.035, .06)
        self.centre = np.array([self.cx, self.cy, under + .42 * (top - under)])

    def floor(self, y):
        # Lifted over the roadway beyond the curb (street toward -Y).
        over = np.clip((CURB_Y - .1 - y) / .8, 0, 1)
        return self.under + self.street_lift * over

    def field(self, pts):
        x = (pts[..., 0] - self.cx) / self.a
        y = (pts[..., 1] - self.cy) / self.b
        z = pts[..., 2] - self.waist
        z = np.where(z > 0, z / (self.top - self.waist), z / (1.35 * (self.waist - self.under) + .35))
        f = (np.abs(x) ** self.p + np.abs(y) ** self.p) ** (self.q / self.p) + np.abs(z) ** self.q
        d = unit(pts - self.centre)
        bumps = 1 + self.lumps * self.wave(d) + self.knots * self.fine(d)
        return f / bumps ** 2 - 1

    def inside(self, pts):
        ok = self.field(pts) <= 0
        ok &= pts[..., 2] >= self.floor(pts[..., 1])
        if self.cut is not None:
            ok &= pts[..., 1] <= self.cut
        return ok

    def radius(self, dirs):
        """Distance from the centre to the surface along unit directions."""
        lo = np.zeros(len(dirs))
        hi = np.full(len(dirs), 3. * max(self.a, self.b, self.top - self.under))
        for _ in range(40):
            mid = (lo + hi) / 2
            ok = self.inside(self.centre + dirs * mid[:, None])
            lo = np.where(ok, mid, lo)
            hi = np.where(ok, hi, mid)
        return lo

    def normal(self, pts):
        """Outward normal of the surface near the points."""
        e = .02
        g = np.zeros_like(pts)
        for i in range(3):
            o = np.zeros(3)
            o[i] = e
            g[:, i] = self.field(pts + o) - self.field(pts - o)
        n = unit(g)
        floor = pts[:, 2] - self.floor(pts[:, 1]) < .06
        n[floor] = unit(n[floor] * .25 + np.array([0., 0., -1.]))
        if self.cut is not None:
            wall = self.cut - pts[:, 1] < .06
            n[wall] = unit(n[wall] * .3 + np.array([0., 1., 0.]))
        return n


def dbh_inches(rng):
    return float(np.interp(rng.uniform(.01, .98), DBH_PROB, DBH_INCH))


def bend_radius(path):
    """Radius of the circle through each run of three consecutive points."""
    a, b = path[1:-1] - path[:-2], path[2:] - path[1:-1]
    c = path[2:] - path[:-2]
    area2 = np.linalg.norm(np.cross(a, b), axis=1)
    la, lb, lc = (np.linalg.norm(x, axis=1) for x in (a, b, c))
    return la * lb * lc / np.maximum(2 * area2, 1e-12)


def ease_bends(path, least):
    """Relax a path's inner points until no bend is tighter than `least`
    (metres). The ends stay put, so a turn too sharp for the wood moves to
    the fork it starts from, where it reads as a kink."""
    path = path.copy()
    for _ in range(200):
        if len(path) < 3 or bend_radius(path).min() >= least:
            return path
        path[1:-1] = .5 * path[1:-1] + .25 * (path[:-2] + path[2:])
    raise ValueError(f'path of {len(path)} points does not ease to bends of {least:.3f} m')


def smooth_path(p0, t0, p1, t1, n, wobble, rng, waves=(.6, 2.2)):
    """Hermite curve with a slow sinuous lateral wave that vanishes at both ends."""
    u = np.linspace(0, 1, n)[:, None]
    h00, h10 = 2 * u**3 - 3 * u**2 + 1, u**3 - 2 * u**2 + u
    h01, h11 = -2 * u**3 + 3 * u**2, u**3 - u**2
    L = np.linalg.norm(p1 - p0)
    path = h00 * p0 + h10 * t0 * L + h01 * p1 + h11 * t1 * L
    if wobble > 0 and L > .05:
        d = unit(p1 - p0)
        s1 = perpendicular(d)
        s2 = np.cross(d, s1)
        waves = rng.uniform(*waves, 2)
        phase = rng.uniform(0, 2 * pi, 2)
        amp = wobble * L * rng.uniform(.5, 1., 2)
        env = np.sin(pi * u)
        path += env * (amp[0] * np.sin(2 * pi * waves[0] * u + phase[0]) * s1
                       + amp[1] * np.sin(2 * pi * waves[1] * u + phase[1]) * s2)
    return path


def sectors(points, origin, axis, k, rng, unequal=.25):
    """Split points into k angular wedges around an axis; their shares of
    the points differ by a log-normal spread of sigma `unequal`."""
    axis = unit(axis)
    e1 = perpendicular(axis)
    e2 = np.cross(axis, e1)
    v = points - origin
    ang = np.arctan2(v @ e2, v @ e1)
    # Start the wedges at the widest angular gap.
    s = np.sort(ang)
    gaps = np.diff(np.r_[s, s[0] + 2 * pi])
    start = s[(np.argmax(gaps) + 1) % len(s)]
    ang = (ang - start) % (2 * pi)
    order = np.argsort(ang, kind='stable')
    cuts = rng.lognormal(0., unequal, k)
    bounds = np.round(np.cumsum(np.r_[0, cuts]) / cuts.sum() * len(points)).astype(int)
    return [order[bounds[i]:bounds[i + 1]] for i in range(k) if bounds[i + 1] > bounds[i]]


def clusters(points, k, rng, iterations=8):
    """Split points into up to k compact groups (k-means, k-means++ seeds)."""
    n = len(points)
    k = min(k, n)
    centres = [points[int(rng.integers(n))]]
    for _ in range(k - 1):
        d2 = ((points[:, None] - np.array(centres)[None]) ** 2).sum(-1).min(1)
        if d2.sum() <= 0:
            break
        centres.append(points[int(rng.choice(n, p=d2 / d2.sum()))])
    c = np.array(centres)
    for _ in range(iterations):
        label = ((points[:, None] - c[None]) ** 2).sum(-1).argmin(1)
        for j in range(len(c)):
            if (label == j).any():
                c[j] = points[label == j].mean(0)
    label = ((points[:, None] - c[None]) ** 2).sum(-1).argmin(1)
    return [np.flatnonzero(label == j) for j in range(len(c)) if (label == j).any()]


def grow(seed):
    rng = np.random.default_rng(seed)
    pick = rng.uniform
    tree = Tree(seed)

    # --- size and habit from the street inventory ----------------------
    dbh_in = dbh_inches(rng)
    r_trunk = dbh_in * .0254 / 2
    dbh_cm = dbh_in * 2.54
    age = float(np.clip((dbh_in - 4) / 15, 0, 1.3))        # 0 young, 1 mature
    height = (2.9 + .15 * dbh_cm) * pick(.9, 1.1)
    width = (1.6 + .175 * dbh_cm) * pick(.85, 1.15)
    if dbh_in < 6:
        # Planted from a nursery box: staked straight stem, clear to head
        # height, a small tidy crown.
        habit = 'young'
    else:
        habit = str(rng.choice(['standard', 'lifted', 'multi'],
                               p=[.64, .22, .14] if age > .45 else [.86, 0., .14]))
    style = str(rng.choice(['dome', 'flat', 'loose'], p=[.45, .22, .33]))
    if habit == 'young':
        style = 'dome'
        width *= .8
        fork = pick(1.5, 2.0)
        under = fork + pick(.1, .4)
        height = max(height, under + 1.6)
        lean = np.zeros(3)
    else:
        if habit == 'multi':
            # Two or three stems from low on the trunk.
            fork = pick(.3, .8)
            under = max(pick(2.4, 3.2), fork + 1.8) + .5 * min(age, 1) * pick(0, 1)
        elif habit == 'lifted':
            # Crown raised high over the street on long candelabra limbs.
            style = str(rng.choice(['dome', 'flat'], p=[.5, .5]))
            fork = pick(1.4, 2.2)
            under = fork + pick(2.0, 3.4)
        else:
            fork = pick(1.3, 2.2) * (.8 + .2 * min(age, 1))
            under = max(fork + pick(.9, 2.2), 2.4 + .8 * min(age, 1) * pick(.3, 1.))
        height = max(height, under + 2.2) if habit == 'lifted' else max(height, under + 1.8, under / .55)
        lean = unit(np.array([pick(-.5, .5), -pick(.2, 1.), 0.])) * pick(0, .075) * height
    centre = np.array([pick(-.08, .08) * width + lean[0] * .7,
                       -pick(0, .14) * width + lean[1] * .7])
    a = width / 2
    b = width / 2 * pick(.8, 1.)
    if style == 'flat':
        p, q, waist, lumps = pick(2.8, 3.8), pick(3., 5.), under + pick(.35, .55) * (height - under), pick(.03, .06)
    elif style == 'dome':
        p, q, waist, lumps = pick(2., 2.5), pick(1.8, 2.4), under + pick(.15, .35) * (height - under), pick(.04, .08)
    else:
        p, q, waist, lumps = pick(1.9, 2.3), pick(1.7, 2.2), under + pick(.25, .45) * (height - under), pick(.09, .15)
    if habit == 'young':
        lumps *= .5
    street_lift = pick(.5, 1.3) if centre[1] - b < -1.2 and age > .45 else 0.
    cut = None
    if age > .5 and rng.random() < .4:
        cut = centre[1] + b * pick(.55, .8)
    env = Envelope(rng, centre, a, b, under, height, waist, p, q, lumps, street_lift, cut)
    tree.envelope = env

    # --- shell of shoot sites ------------------------------------------
    m = 60000
    dirs = unit(rng.normal(size=(m, 3)))
    R = env.radius(dirs)
    surf = env.centre + dirs * R[:, None]
    n = env.normal(surf)
    w = R ** 2 / np.maximum((n * dirs).sum(1), .2)
    area = float(w.mean() * 4 * pi)
    count = int(area * SHOOT_DENSITY)
    keep = np.flatnonzero(rng.random(m) < w / w.max())
    keep = keep[:count]
    surf, n = surf[keep], n[keep]
    depth = pick(.06, .3, len(surf)) ** 1.0
    sites = surf - n * depth[:, None]
    scale = pick(.75, 1.25, len(sites))
    # New growth escapes the last shearing: lanky shoots stand out of the surface.
    escaped = rng.random(len(sites)) < {'flat': .04, 'dome': .06, 'loose': .16}[style]
    sites[escaped] += n[escaped] * pick(.12, .45, (int(escaped.sum()), 1))
    scale[escaped] *= pick(1.15, 1.5, int(escaped.sum()))
    flush_field = Waves(rng, 8, .6, 2.2)
    flush = np.clip(.5 + .55 * flush_field(sites) + .5 * n[:, 2] - .25, 0, 1) ** 2
    flush[escaped] = np.maximum(flush[escaped], .8)
    tone_field = Waves(rng, 10, 1.2, 4.)
    tone = np.clip(.5 + .32 * tone_field(sites) + pick(-.2, .2, len(sites)), 0, 1)
    tree.sites = dict(pos=sites, normal=n, flush=flush, scale=scale, tone=tone, escaped=escaped)
    N = len(sites)

    # Pipe model from one spray's twig up to the trunk: the exponent is set
    # per tree so both ends hold (it lands between 2.2 and 3).
    pipe = float(np.clip(np.log(N) / np.log(r_trunk / R_TWIG), 2.1, 3.2))

    def radius_of(load):
        return r_trunk * (load / N) ** (1 / pipe)

    def add(pts, rad, kind, level, load=1, cut=None, fused=0, parent=-1):
        tree.branches.append(Branch(np.asarray(pts, float), np.asarray(rad, float), kind, level, load, cut, fused, parent))
        return len(tree.branches) - 1

    knuckle_rate = {'flat': .3, 'dome': .2, 'loose': .08}[style] * (habit != 'young')
    wobble = {'flat': .05, 'dome': .06, 'loose': .08}[style]
    # How this tree divides its wood: each crown has its own habit of
    # throwing laterals, three-way splits and wide or narrow forks.
    lateral_p = pick(.3, .7)
    split3_p = pick(.05, .3)
    fork_spread = pick(.32, .52)
    side_twigs = []
    # Longest run of a limb between forks, by habit (metres, first level).
    reach = {'young': pick(.35, .6), 'standard': pick(.7, 1.3), 'lifted': pick(1.2, 1.8),
             'multi': pick(.8, 1.3)}[habit]

    def limb_path(start, d0, end, r):
        # Limbs run long and fairly straight: at most one slow sway, and no
        # bend tighter than about twice the limb's diameter.
        L = np.linalg.norm(end - start)
        steps = max(4, int(L / np.clip(.04 + 1.2 * r, .04, .1)) + 1)
        t1 = unit(unit(end - start) + UP * pick(.1, .4))
        path = smooth_path(start, d0, end, t1, steps, wobble, rng, waves=(.3, 1.))
        return ease_bends(path, 4.4 * r)

    def leafy_laterals(i, r0):
        """Thin wood branches every few decimetres: short side twigs, each
        ending in a small leafy shoot."""
        br = tree.branches[i]
        if r0 >= .0125:
            return
        seg = np.linalg.norm(np.diff(br.pts, axis=0), axis=1)
        s_ = np.r_[0, np.cumsum(seg)]
        start_at = s_[br.fused] if br.fused else 0.
        at = start_at + pick(.15, .4)
        while at < s_[-1] - .12:
            j = min(int(np.searchsorted(s_, at)), len(br.pts) - 2)
            t_ = unit(br.pts[j + 1] - br.pts[max(j - 1, 0)])
            e1 = perpendicular(t_)
            a_ = pick(0, 2 * pi)
            side = np.cos(a_) * e1 + np.sin(a_) * np.cross(t_, e1)
            d = unit(side + t_ * pick(.4, 1.) + UP * pick(0, .5))
            base = br.pts[j] + side * br.rad[j] * .5
            tip = base + d * pick(.07, .22)
            twig = smooth_path(base, unit(side + t_ * .3), tip, d, 4, .05, rng)
            rt = min(radius_of(1), br.rad[j] * .7)
            add(twig, np.linspace(rt, rt * .8, len(twig)), 'twig', br.level + 1, 1, parent=i)
            side_twigs.append((tip, d))
            at += pick(.2, .5)

    def limb(start, d0, idx, level, prefix=None, prefix_rad=None, run=None, parent=-1):
        """A limb that carries the shoot sites idx: it runs toward them for
        a stretch set by the size of the crown patch it feeds, then forks."""
        pts = sites[idx]
        load = len(idx)
        c = pts.mean(0).copy()
        horiz = np.linalg.norm((c - start)[:2])
        if load > 4 * GROUP:
            # Big limbs don't dive; small ones droop to reach low sprays.
            c[2] = max(c[2], start[2] - .3 * horiz)
        dist = np.linalg.norm(c - start)
        r0 = radius_of(load)
        if load <= GROUP and (load == 1 or np.linalg.norm(pts - c, axis=1).max() < .3):
            # Last twig of a limb: ends short of its sprays, one twig to each.
            end = c - unit(c - start) * min(pick(.1, .2), .5 * dist)
            path = limb_path(start, d0, end, r0)
            rad = np.linspace(r0, r0 * .9, len(path))
            if prefix is not None:
                path, rad = np.vstack([prefix, path[1:]]), np.r_[prefix_rad, rad[1:]]
            me = add(path, rad, 'limb', level, load, fused=0 if prefix is None else len(prefix), parent=parent)
            leafy_laterals(me, r0)
            tip_dir = unit(path[-1] - path[-2])
            rt = radius_of(1)
            for i in idx:
                s = sites[i]
                t0 = unit(tip_dir + unit(s - end) * 1.5)
                twig = smooth_path(end, t0, s, unit(tree.sites['normal'][i] * .6 + unit(s - end)), 5, .06, rng)
                add(twig, np.linspace(rt * 1.05, rt * .85, len(twig)), 'twig', level + 1, 1, parent=me)
            return
        patch = np.sqrt(load / SHOOT_DENSITY / pi)
        # Fork spacing is irregular: every limb draws its own reach.
        cap = (run if run is not None else reach) * .82 ** max(level - 1, 0) * pick(.65, 1.35)
        # Share the way still to go among the forks still to come, so the
        # last twigs start close to their sprays.
        need = (dist - .2) / (np.log2(max(load / GROUP, 1)) + 1)
        seg = max(min(pick(.55, .85) * patch, max(cap, .2)), need, .07)
        seg = min(seg, .8 * dist)
        end = start + unit(c - start) * seg
        path = limb_path(start, d0, end, r0)
        rad = np.linspace(r0, r0 * .9, len(path))
        if prefix is not None:
            path, rad = np.vstack([prefix, path[1:]]), np.r_[prefix_rad, rad[1:]]
        me = add(path, rad, 'scaffold' if level == 1 else 'limb', level, load,
                 fused=0 if prefix is None else len(prefix), parent=parent)
        leafy_laterals(me, r0)
        tip = unit(path[-1] - path[-2])
        near = np.linalg.norm(c - path[-1]) < .9
        if level >= 2 and 3 * GROUP <= load <= 15 * GROUP and near and rng.random() < knuckle_rate:
            # Knuckle at a limb end under the clipped surface: a swollen old
            # heading cut that throws several shoots.
            groups = clusters(pts, int(rng.integers(3, 6)), rng)
            tree.knobs.append((path[-1] + tip * r0 * .1, r0 * pick(1.08, 1.22), tip, me))
            spreads = [.6] * len(groups)
        elif load <= GROUP:
            groups = clusters(pts, 2, rng)
            spreads = [fork_spread] * len(groups)
        elif load > 4 * GROUP and rng.random() < lateral_p:
            # A lateral leaves for the nearest part of the crown; the leader
            # carries on toward the rest.
            parts = clusters(pts, int(rng.integers(3, 5)), rng)
            parts.sort(key=lambda q: np.linalg.norm(sites[idx[q]].mean(0) - path[-1]))
            groups = [parts[0], np.concatenate(parts[1:])] if len(parts) > 1 else parts
            spreads = [.7, .22]
        else:
            groups = clusters(pts, 3 if rng.random() < split3_p else 2, rng)
            spreads = [fork_spread] * len(groups)
        for group, spread in zip(groups, spreads):
            g = idx[group]
            to = unit(sites[g].mean(0) - path[-1])
            d = unit(tip * (1 - spread) + to * spread)
            limb(path[-1], d, g, level + 1, parent=me)

    # --- trunk and the scaffold stems fused inside it -----------------
    if habit == 'young':
        k0 = int(rng.integers(3, 6))
    elif habit == 'multi':
        k0 = int(rng.integers(2, 4))
    elif habit == 'lifted':
        # Many thinner, sinuous uprights.
        k0 = int(np.clip(round(pick(4, 7) + min(age, 1)), 4, 8))
    else:
        # Three to five unequal codominants, a sixth on some old trees.
        k0 = int(np.clip(round(pick(3, 5) + 1.2 * min(age, 1)), 3, 6))
    head = np.array([lean[0], lean[1], fork])
    groups = sectors(sites, head, UP, k0, rng, unequal=pick(.45, .85))
    # Scaffolds leave the trunk at staggered heights, not all at one level.
    stagger = {'young': pick(.1, .3), 'multi': pick(.1, .35), 'lifted': pick(.3, .8),
               'standard': pick(.35, 1.1) * (.5 + .5 * min(age, 1))}[habit]
    depart = fork + np.r_[0., np.sort(pick(0, 1, len(groups) - 1))] * stagger
    depart = depart[rng.permutation(len(groups))]
    top = float(depart.max())
    bend = perpendicular(unit(head + UP * 1e-3)) * pick(-.1, .1) * fork * (habit != 'young')
    zs = np.linspace(-.25, top, max(14, int((top + .25) / .12) + 1))
    t = np.clip(zs / fork, 0, None)
    axis = np.c_[lean[0] * t + bend[0] * np.sin(pi * np.clip(t, 0, 1)),
                 lean[1] * t + bend[1] * np.sin(pi * np.clip(t, 0, 1)), zs]
    twist = pick(-.9, .9)
    fluting = .25 + .55 * min(age, 1)
    taper = np.minimum(1 + .32 * np.exp(-zs / .18), 1.5) + .05 * np.exp(-((zs - fork + .15) / .2) ** 2)
    loads = np.array([len(g) for g in groups])
    remaining = np.array([loads[depart >= z - 1e-6].sum() for z in zs])
    share = np.where(zs > fork, (np.maximum(remaining, 1) / N) ** (1 / pipe), 1.)
    trunk_i = add(axis, r_trunk * (1 - .45 * fluting) * taper * share, 'trunk', 0, N)
    tree.axis = axis
    tree.stats.update(scaffolds=len(groups))
    for g, h in zip(groups, depart):
        rs = radius_of(len(g))
        c = sites[g].mean(0)
        ang = np.arctan2(c[1] - head[1], c[0] - head[0])
        # Each stem's outer edge reaches the trunk's radius; the core fills
        # the valleys between them less on older, more fluted trunks.
        off = max(r_trunk - rs * .97, .15 * rs)
        below = zs < h
        zz = np.r_[zs[below], h]
        ax = np.stack([np.interp(zz, zs, axis[:, i]) for i in range(3)], 1)
        tp = np.interp(zz, zs, taper)
        sz = (zz + .25) / (h + .25)
        th = ang - twist * (1 - sz) + pick(-.25, .25) * (1 - sz)
        ring = np.stack([np.cos(th), np.sin(th), np.zeros_like(th)], 1)
        cord = ax + ring * (off * tp)[:, None]
        # Each fused stem swells and thins along the trunk, so the lobes wander.
        swell = 1 + .13 * fluting * np.sin(2 * pi * pick(.4, 1.1) * zz + pick(0, 2 * pi))
        cord_r = np.maximum(rs * tp * swell * pick(.92, 1.05), .02)
        rise = {'multi': pick(.15, .3), 'lifted': pick(.2, .4)}.get(habit, pick(.35, .6))
        d0 = unit(unit(c - head) * rise + UP)
        # Each scaffold runs its own distance before it first divides.
        run = {'multi': pick(1.4, 2.2)}.get(habit, reach) * pick(.6, 1.5)
        limb(cord[-1], d0, g, 1, prefix=cord[:-1], prefix_rad=cord_r[:-1], run=run, parent=trunk_i)

    # --- base flare and roots ------------------------------------------
    roots = int(rng.integers(5, 10))
    for i in range(roots):
        yaw = 2 * pi * (i + pick(-.3, .3)) / roots
        out = np.array([np.cos(yaw), np.sin(yaw), 0.])
        spread = pick(.45, .9) + .5 * age * (rng.random() < .35)
        u = np.linspace(0, 1, 9)[:, None]
        side = np.cross(UP, out) * pick(-.15, .15)
        rise = r_trunk * pick(1.1, 1.8) * (.6 + .4 * min(age, 1))
        spread = spread * (.8 if habit != 'young' else .35)
        rad = r_trunk * pick(.4, .58) * (1 - .8 * u[:, 0] ** .55) + .015 * (habit != 'young') + .004
        for _ in range(30):
            path = (out * (r_trunk * .1 + spread * u) + side * np.sin(pi * u) * spread
                    + UP * (rise * (1 - u) ** 3.5 - .14 * u ** 1.5 + .01))
            # Follow the leaning trunk so every root leaves it from inside.
            for c in range(2):
                path[:, c] += np.interp(path[:, 2], axis[:, 2], axis[:, c]) * (1 - u[:, 0])
            # Roots stop at the curb: the concrete edge holds them back.
            if (path[:, 1] - rad).min() >= CURB_Y + .04:
                break
            spread *= .85
        else:
            raise ValueError(f'seed {seed}: root {i} cannot be kept behind the curb')
        add(path, rad, 'root', 0, 0)

    # --- pruning stubs: cut faces rimmed with woundwood ----------------
    host = [br for br in tree.branches if br.kind in ('trunk', 'scaffold') and br.rad.max() > .03]
    pos, nrm = [], []
    # Stubs sit on the free wood above the fork: the trunk's own axis and
    # the stems fused inside it lie under the bark, not at its surface.
    wood = [br for br in tree.branches if br.kind in ('scaffold', 'limb') and br.rad[0] > .05
            and len(br.pts) - br.fused > 3]
    stubs = 0 if habit == 'young' or not wood else int(rng.integers(2, 6) + 5 * min(age, 1))
    for _ in range(stubs):
        br = wood[int(rng.integers(len(wood)))]
        j = int(rng.integers(max(br.fused + 1, len(br.pts) // 4), len(br.pts) - 1))
        t_ = unit(br.pts[j + 1] - br.pts[j - 1])
        s_ = perpendicular(t_)
        a_ = pick(0, 2 * pi)
        s_ = unit(np.cos(a_) * s_ + np.sin(a_) * np.cross(t_, s_))
        d = unit(s_ + t_ * pick(.1, .6) + UP * .2)
        rp = br.rad[j]
        # Cuts of removed branches, 5-14 cm across.
        r0 = min(rp * pick(.35, .6), pick(.025, .07))
        L = rp * .2 + r0 * pick(.3, .8) + pick(.02, .06)
        u = np.linspace(0, 1, 6)[:, None]
        path = br.pts[j] + d * rp * .8 + d * L * u
        # Woundwood rolls over the cut edge; the face sinks inside it.
        rad = r0 * (1 + .18 * u[:, 0] ** 4)
        face = (path[-1] - d * r0 * .12, d, r0 * .78, r0 * .1)
        add(path, rad, 'stub', br.level + 1, 0, cut=face)
        if rng.random() < .4:
            # Ficus resprouts readily from the callus around a cut.
            for _ in range(int(rng.integers(1, 3))):
                a_ = pick(0, 2 * pi)
                e1 = perpendicular(d)
                ring = unit(np.cos(a_) * e1 + np.sin(a_) * np.cross(d, e1))
                pos.append(path[-1] + ring * r0 * .95 - d * r0 * .15)
                nrm.append(unit(d + ring * .6 + UP * .4))

    # --- epicormic sprouts on the wood ---------------------------------
    for _ in range(int(rng.integers(1, 9))):
        br = host[int(rng.integers(len(host)))]
        j = int(rng.integers(1, len(br.pts) - 1))
        if br.pts[j, 2] < .4 or br.pts[j, 2] > under + .3:
            continue
        t_ = unit(br.pts[j + 1] - br.pts[j - 1])
        s_ = perpendicular(t_)
        a_ = pick(0, 2 * pi)
        s_ = np.cos(a_) * s_ + np.sin(a_) * np.cross(t_, s_)
        pos.append(br.pts[j] + s_ * br.rad[j] * .92)
        nrm.append(unit(s_ + UP * .5))
    tree.sprouts = dict(pos=np.array(pos).reshape(-1, 3), normal=np.array(nrm).reshape(-1, 3))

    # --- leaves along the thin wood, not only at the tips --------------
    ipos, inrm = [], []
    for br in tree.branches:
        if br.kind not in ('twig', 'limb') or br.rad[0] > R_LEAFY:
            continue
        seg = np.linalg.norm(np.diff(br.pts, axis=0), axis=1)
        s_ = np.r_[0, np.cumsum(seg)]
        stop = s_[-1] - (.1 if br.kind == 'twig' else 0.)
        for at in np.arange(pick(.05, .2), stop, INNER_SPACING):
            if rng.random() > .55:
                continue
            j = min(int(np.searchsorted(s_, at)), len(br.pts) - 1)
            t_ = unit(br.pts[min(j + 1, len(br.pts) - 1)] - br.pts[max(j - 1, 0)])
            e1 = perpendicular(t_)
            a_ = pick(0, 2 * pi)
            side = np.cos(a_) * e1 + np.sin(a_) * np.cross(t_, e1)
            ipos.append(br.pts[j] + side * br.rad[j])
            inrm.append(unit(side + t_ * .6 + UP * .35))
    for tip, d in side_twigs:
        ipos.append(tip)
        inrm.append(unit(d + UP * .35))
    tree.inner = dict(pos=np.array(ipos).reshape(-1, 3), normal=np.array(inrm).reshape(-1, 3))

    # --- aerial roots: rare tufts on the cool SF street form ------------
    tufts = 0
    if age > .55 and rng.random() < .3:
        tufts = int(rng.integers(1, 3))
        for _ in range(tufts):
            br = host[int(rng.integers(len(host)))]
            j = int(rng.integers(len(br.pts) // 2, len(br.pts) - 1))
            base = br.pts[j]
            if base[2] < 1.2:
                continue
            for _ in range(int(rng.integers(4, 11))):
                off = unit(np.r_[rng.normal(size=2), 0.]) * br.rad[j] * pick(.3, .8)
                L = min(pick(.04, .32) * (1 + age), base[2] - .6)
                u = np.linspace(0, 1, 7)[:, None]
                sway = np.r_[rng.normal(0, .03, 2), 0.]
                path = base + off - UP * br.rad[j] * .4 - UP * L * u + sway * np.sin(3 * u) + off * .2 * u
                add(path, np.linspace(pick(.002, .0045), .001, 7), 'aerial', 9, 0)

    tree.stats.update(
        seed=seed, habit=habit, style=style, dbh_in=round(dbh_in, 1), height_m=round(height, 2),
        crown_width_m=round(2 * a, 2), crown_depth_m=round(2 * b, 2), clearance_m=round(under, 2),
        fork_m=round(fork, 2), street_lift_m=round(street_lift, 2),
        building_cut=None if cut is None else round(cut, 2),
        shoots=int(N), inner_shoots=len(tree.inner['pos']), branches=len(tree.branches),
        knobs=len(tree.knobs), stubs=sum(br.kind == 'stub' for br in tree.branches),
        sprouts=len(tree.sprouts['pos']), aerial_tufts=tufts, pipe_exponent=round(pipe, 2),
        crown_surface_m2=round(area, 1))
    return tree


if __name__ == '__main__':
    import sys
    t = grow(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
    print(t.stats)
