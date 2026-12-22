"""Grow the skeleton of one southern magnolia (Magnolia grandiflora).

Pure NumPy, no Blender: the result is a node graph (positions, parents,
radii) plus the shoot tips that carry leaves. Metres, Z up.

The form follows street-grown trees in San Francisco: a single trunk
cleared of branches to about head height. Young trees keep a central
leader with scaffold limbs spiralling up it (pyramidal-oval); most older
ones fork low, at 1.5-2.5 m, into a few stout ascending-spreading limbs
that divide again and run out nearly to the crown's edge (a broad dome,
the limbs seen from the street under it). Space colonization fills a
lumpy crown envelope from that frame, so branches crowd toward the outer
shell where the leaves are, and wood that grew into the walkway or
street space is cut back to a lateral. Radii follow the pipe model,
solved so the trunk matches the specimen's diameter at breast height.
"""
from math import cos, exp, log, pi, sin

import numpy as np

UP = np.array([0., 0., 1.])
BREAST = 1.37
# San Francisco's clearance rule: 8 ft over the sidewalk, 14 ft over the
# street's travel lane. Across the street (y, from the tree; the kerb face
# is at y = -0.7, model.sidewalk): travel lane, parking lane, the sidewalk
# with the tree's well cut into its concrete at the kerb, then the
# property side. Over the well and the property side the crown may hang
# lower, as far as each tree's own pruning took it.
SIDEWALK_CLEAR, STREET_CLEAR = 2.44, 4.27
LANE_Y, PROPERTY_Y = -3.1, 2.9
# The tree well: 1.3 m along the kerb, 1.0 m across (surface.sidewalk).
WELL_X, WELL_Y = .65, (-.55, .45)


def over_well(x, y):
    x, y = np.asarray(x, float), np.asarray(y, float)
    return (np.abs(x) < WELL_X) & (y > WELL_Y[0]) & (y < WELL_Y[1])


def clearance(p, x, y):
    """Lowest leaf height allowed over each point (x along the kerb, y
    across the street)."""
    y = np.asarray(y, float)
    return np.select([y < LANE_Y, over_well(x, y), y < PROPERTY_Y],
                     [STREET_CLEAR, p['well_clear'], SIDEWALK_CLEAR], p['property_clear'])


def clearance_near(p, x, y, d=.25):
    """The clearance anywhere within d: a branch near a zone's edge is
    cut to the higher side, so nothing reaches over it low."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    return np.maximum.reduce([clearance(p, x + a, y + b)
                              for a, b in ((0, 0), (-d, 0), (d, 0), (0, -d), (0, d))])


# Diameter at breast height of San Francisco's street magnolias (DataSF
# Street Tree List, n = 6,893): p10/25/50/75/90 = 3/3/4/8/13 in, read as
# a quantile function in cm, ends extrapolated.
DBH_Q = [0, .1, .25, .5, .75, .9, 1]
DBH_CM = [5.5, 7., 8., 10.2, 20.3, 33., 46.]
SEASONS = ('winter', 'spring', 'summer', 'autumn')
# Attraction points per m2 of crown footprint, and the share of them in
# clumps: set so a crown's leaf area is about 5 per unit of footprint
# (measure.py, test_growth.test_dense_and_green).
DENSITY, CLUMPED = 600, .45
# A shoot consumes the attraction points within KILL steps of it.
KILL = 1.35
TRUNK, LIMB, SHOOT, ROOT = 0, 1, 2, 3


def unit(v):
    v = np.asarray(v, float)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def radial(a):
    return np.array([cos(a), sin(a), 0.])


def specimen(seed, dbh_cm=None):
    """Seeded parameters of one tree. Sizes follow urban allometry for the
    species: the diameter decides height and spread, the seed the rest."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
    u = rng.uniform
    if dbh_cm is None:
        # Half of San Francisco's street magnolias are young trees of 10 cm
        # or less; a tenth pass 33 cm.
        dbh_cm = exp(np.interp(u(), DBH_Q, np.log(DBH_CM)))
    d = float(dbh_cm)
    # About one in seven of San Francisco's street magnolias is 'Little
    # Gem': narrow and upright, small-leaved, no taller than about 8 m
    # (RHS: 4-8 x 2.5-4 m). Drawn from its own stream, so the rest of a
    # seed's draws do not depend on it.
    cv = np.random.default_rng(np.random.SeedSequence([seed, 4]))
    gem = cv.random() < .15
    height = 1.15 * d**.6 * u(.88, 1.1)
    if gem:
        height = min(height, cv.uniform(5, 8))
    clear = u(1.4, 2.0) if d > 16 else u(1.2, 1.7)
    clear = min(clear, .38 * height)
    # Young trees keep a leader through the crown; most from about 20 cm
    # (8 in) have forked low into a few ascending-spreading limbs.
    decurrent = rng.random() < np.clip((d - 12) / 10, .05, .85) and not gem
    # Old trees, forked or not, carry a broad dome over their limbs.
    dome = (decurrent or d > 18) and not gem
    if decurrent:
        fork = min(clear + u(.1, .5), 2.5)
        # Under the middle of the crown the limbs show for a metre or two;
        # the skirt hangs down at the rim (droop, below) to the cut line.
        base = fork + u(.8, 1.4) * min(1, d/30)**.5
    elif dome:
        fork, base = None, clear + .15 + u(.8, 1.4) * min(1, d/30)**.5
    else:
        fork, base = None, clear + .15
    base = min(base, (.5 if dome else .4)*height)
    # Young trees are upright-ovate, deeper than wide. Older ones spread
    # into a dome, widest low, its leaves about 0.75-0.95 times as wide
    # as the tree is tall (urban M. grandiflora, mean 0.73) and at most
    # about 1.3 times the crown's depth. Leaves and clumps reach some 30 %
    # past this outline.
    k = u(.85, 1.15)
    young = .4 * d**.72 * k
    old = height * np.interp(d, [12, 22, 40], [.56, .62, .68]) * k
    w = 0 if gem else np.clip((d - 12) / 8, 0, 1)
    width = (1 - w)*young + w*old
    depth = height - min(base, 2.7) if dome else height - base
    width = min(width, (1 - w)*.75*height + w*height, depth * ((1 - w)*u(.55, .7) + w*1.))
    if gem:
        width = height * cv.uniform(.32, .42)
    return dict(
        seed=seed, dbh_cm=round(d, 2), height=height, width=width, clear=clear,
        form='decurrent' if decurrent else 'leader',
        fork=fork, crown_base=base,
        limbs=int(rng.integers(3, 6)),
        phase=u(0, 2*pi),
        lean=u(0, .07), lean_dir=u(0, 2*pi),
        peak=u(.2, .33) if dome else u(.2, .36),
        blunt=u(.85, 1.25) if dome else u(1.1, 1.7),
        lumps=u(.22, .36),
        lump_waves=np.r_[rng.normal(0, 1, (5, 3)) * 2.2, rng.normal(0, 1, (6, 3)) * 5.5],
        lump_gain=np.r_[np.ones(5), np.full(6, .55)],
        lump_phase=u(0, 2*pi, 11),
        shift=u(0, .12) * width, shift_dir=u(0, 2*pi),
        cut=bool(rng.random() < .35), cut_dir=u(0, 2*pi), cut_at=u(.55, .8),
        density=u(.85, 1.15),
        roots=int(rng.integers(3, 7)),
        # The outer skirt sags: the crown's underside drops toward its rim,
        # on forked trees from high over the limbs to near the cut line.
        droop=max(u(.05, .11) * height, base - 2.2 if dome else 0),
        # Open windows in the crown, where sky and inner limbs show.
        voids=[(u(0, 2*pi), u(.15, .8), u(.13, .22) * width, u(.65, .9))
               for _ in range(int(rng.integers(1, 4)))],
        season=SEASONS[int(rng.integers(0, 4))],
        leaf_size=u(.9, 1.06) * (.72 if gem else 1),
        cultivar='Little Gem' if gem else None,
        bark_age=u(.8, 1.25),
        spread=u(.5, 1.1),
        well_clear=u(1.4, 2.1), property_clear=u(1.5, 2.3), cut_wave=u(.1, .5),
        # A big tree that kept its leader has a few stout scaffolds.
        scaffolds=int(np.clip(round(3 + d/4 + u(-1, 1)), 4, 10 if d <= 15 else 6)),
        leader_top=u(.35, .6),
        # Big trees are open inside: leaves on the outer metre or so, the
        # limbs bare in the shade under it.
        open_core=d > 15,
        central=bool(rng.random() < .35),
    )


class Envelope:
    """The crown's outline: a radius for each height and azimuth."""

    def __init__(self, p):
        self.p = p
        self.base = p['crown_base']
        self.top = p['height']
        self.center = radial(p['shift_dir']) * p['shift']

    def radius(self, z, az):
        p = self.p
        t = np.clip((z - self.base) / (self.top - self.base), 0, 1)
        # Widest at t = peak. Below it a broad skirt that rounds in only
        # near the base; above it the top is domed (blunt < 1) or tapers.
        below = np.sin(.5*pi*np.clip(t/p['peak'], 0, 1))**.42
        above = np.clip(1 - ((t - p['peak'])/(1 - p['peak']))**2, 0, 1)**(.5*p['blunt'])
        f = np.where(t < p['peak'], below, above)
        # Billowing lobes: plane waves over the direction from the crown's
        # centre, so lumps are blobs rather than vertical ribs.
        d = np.stack(np.broadcast_arrays(np.cos(az), np.sin(az), 2*t - 1), -1)
        lump = (np.sin(d @ p['lump_waves'].T + p['lump_phase']) * p['lump_gain']).sum(-1) / 2.6
        return .5 * p['width'] * f * (1 + p['lumps']*np.tanh(lump))

    def holes(self):
        """Centres and radii of the crown's open windows."""
        out = []
        for az, t, size, depth in self.p['voids']:
            z = self.base + t*(self.top - self.base)
            r = float(self.radius(np.array([z]), np.array([az]))[0])
            out.append((self.center + radial(az)*r*depth + UP*z, size))
        return out

    def reach(self, pts):
        """Distance out from the axis as a share of the crown's radius at
        that height, or of its widest below that."""
        q = pts[:, :2] - self.center[:2] * np.clip((pts[:, 2:3] - self.base)/(self.top - self.base), 0, 1)
        z = np.maximum(pts[:, 2], self.base + self.p['peak']*(self.top - self.base))
        return np.hypot(q[:, 0], q[:, 1]) / np.maximum(self.radius(z, np.arctan2(q[:, 1], q[:, 0])), 1e-6)

    def inside(self, pts):
        q = pts[:, :2] - self.center[:2] * np.clip((pts[:, 2:3] - self.base)/(self.top - self.base), 0, 1)
        rho = np.hypot(q[:, 0], q[:, 1])
        az = np.arctan2(q[:, 1], q[:, 0])
        # Lift points by the skirt's sag, so the outline drops at the rim.
        z = pts[:, 2] + self.p['droop'] * np.clip(rho / (.5*self.p['width']), 0, 1.3)**2
        r = self.radius(z, az)
        ok = (rho < r) & (z > self.base) & (z < self.top)
        # Street crews keep the walkway and street clear (leaves hang a
        # little below their shoots); the cut line is uneven.
        floor = clearance(self.p, pts[:, 0], pts[:, 1])
        floor = floor + .25 + self.p['cut_wave']*(.5 + .5*np.sin(3*az + self.p['phase']))
        if self.p['open_core']:
            # Under a big crown the leaf masses hang to the cut line and
            # the gaps between them are higher: no flat ceiling.
            ph = self.p['phase']
            floor = floor + .6*np.clip(np.sin(1.6*pts[:, 0] + ph)*np.sin(1.6*pts[:, 1] - ph), 0, 1)
        ok &= pts[:, 2] > floor
        if not hasattr(self, '_holes'):
            self._holes = self.holes()
        for c, size in self._holes:
            ok &= np.linalg.norm(pts - c, axis=1) > size
        if self.p['cut']:
            # Clearance pruning on one side (a building face or the street).
            along = pts[:, :2] @ radial(self.p['cut_dir'])[:2]
            ok &= along < self.p['cut_at'] * .5 * self.p['width']
        return ok, rho / np.maximum(r, 1e-6)


class Graph:
    def __init__(self):
        self.pos, self.parent, self.kind = [], [], []

    def add(self, p, parent, kind):
        self.pos.append(np.asarray(p, float))
        self.parent.append(parent)
        self.kind.append(kind)
        return len(self.pos) - 1

    def chain(self, points, parent, kind):
        ids = []
        for p in points:
            parent = self.add(p, parent, kind)
            ids.append(parent)
        return ids


def regulated(x, y):
    """Over the sidewalk's concrete and the street, where the clearance
    rule holds."""
    return ~over_well(x, y) & (np.asarray(y, float) < PROPERTY_Y)


def frame(p, g, env, rng, step):
    """Trunk, leader or scaffold limbs, and surface roots."""
    u = rng.uniform
    lean = radial(p['lean_dir']) * p['lean']
    wob = [(u(.03, .07), u(.5, 1.4), u(0, 2*pi), u(0, 2*pi)) for _ in range(2)]

    def stem(z):
        off = lean * z
        for amp, freq, ph, az in wob:
            off = off + radial(az) * amp * sin(freq*z + ph) * min(1, z/1.2)
        return off + UP*z

    def limb(base, az, el, length, rise, turn):
        """A limb leaving steeply sideways and turning upward. Crews train
        limbs over the walkway and street up out of the clearance space
        (steeper), and limbs end inside the crown, not past it."""
        for _ in range(12):
            d = unit(cos(el)*radial(az) + sin(el)*UP)
            pts, q = [], base.copy()
            n = max(3, int(length / (step*1.5)))
            for j in range(n):
                s = (j + 1) / n
                q = q + unit(d + UP*(rise*s**1.5) + radial(az + pi/2)*turn*s) * length/n
                pts.append(q.copy())
            pts = np.array(pts)
            x, y = pts[:, 0], pts[:, 1]
            reg = regulated(x, y) | regulated(x + .1, y) | regulated(x - .1, y) \
                | regulated(x, y + .1) | regulated(x, y - .1)
            low = reg & (pts[:, 2] < clearance_near(p, x, y, .1) + .15)
            if not low.any() or el > np.radians(80):
                break
            el += np.radians(5)
        # A big crown's limbs end a little further in, under the foliage
        # of their own branches.
        out = (pts[:, 2] > env.top - .3) | (env.reach(pts) > (.82 if p['open_core'] else .92))
        stop = int(np.argmax(out)) if out.any() else len(pts)
        return pts[:max(3, stop)]

    # The trunk ends where its limbs have all left it. A forked trunk
    # sends three to five off over a short stretch; a leader carries 4-10
    # scaffold limbs up through the lower crown, spiralling, and runs on
    # as the topmost limb.
    if p['form'] == 'decurrent':
        lo, k = p['fork'], p['limbs']
        top = lo + .4*p['spread']
    else:
        lo = p['crown_base'] - .1
        top = lo + p['leader_top'] * (p['height'] - lo)
        k = p['scaffolds']
    zs = np.arange(step*1.5, top, step*1.5)
    zs = np.r_[-.25, 0., zs[zs < top - .5*step], top]      # no sliver below the top
    trunk = g.chain([stem(z) for z in zs], -1, TRUNK)
    span = p['height'] - lo

    def attach(zi):
        return trunk[int(np.argmin([abs(g.pos[t][2] - zi) for t in trunk]))]

    def divide(pts, ids, az, el, rise):
        # Secondary limbs fork off a third to just over half way out, to
        # either side, spreading a little wider.
        side = rng.choice([-1, 1])
        for j in range(int(rng.integers(1, 3))):
            f = int(len(ids) * u(.3, .55))
            if f < 1 or f > len(ids) - 2:
                continue
            left = np.linalg.norm(pts[-1] - pts[f]) * u(.75, 1.)
            el2 = max(np.radians(25), el - np.radians(u(5, 15)))
            sub = limb(g.pos[ids[f]], az + side*u(.45, .8), el2, left, rise, u(-.3, .3))
            g.chain(sub, ids[f], LIMB)
            side = -side

    if p['form'] == 'leader':
        for i in range(k):
            az = p['phase'] + 2.39996*i + u(-.35, .35)
            el = np.radians(u(35, 58))
            # Lower scaffolds reach furthest, out about to the crown's
            # edge, so their own shoots fill it; a big tree's few
            # scaffolds run right out to it and divide on the way.
            f = u(.55, .85) * (1.1 - .45*i/max(1, k - 1))
            length = .5*p['width'] * (1.6 if p['open_core'] else f) / cos(el)
            # Limb i leaves the trunk at its own height between lo and top.
            at = attach(top - (top - lo) * i / max(1, k - 1) if k > 1 else top)
            if i == 0:
                # The leader runs on up the middle: an ovoid crown.
                el = np.radians(u(76, 86))
                length = (p['height'] - g.pos[at][2]) * u(.7, .85)
            pts = limb(g.pos[at], az, el, length, .55, u(-.35, .35))
            ids = g.chain(pts, at, LIMB)
            if p['open_core'] and i > 0:
                divide(pts, ids, az, el, .55)
        return trunk
    # Forked: stout limbs ascending and spreading out to the crown's
    # edge, each dividing again once or twice on the way, so the crown is
    # a broad dome of separate leaf masses over a few big limbs. One may
    # run up the middle, but no single pole.
    for i in range(k):
        az = p['phase'] + 2*pi*i/k + u(-.35, .35)
        at = attach(top - (top - lo) * i / max(1, k - 1) if k > 1 else top)
        if i == 0 and p['central']:
            el, length, rise = np.radians(u(66, 78)), span * u(.6, .75), .3
        else:
            # Ascending, then spreading out under the weight of foliage,
            # out to the crown's edge (limb() ends it there).
            el, length, rise = np.radians(u(42, 64)), span * u(.9, 1.1), -.25
        turn = u(-.3, .3)
        pts = limb(g.pos[at], az, el, length, rise, turn)
        divide(pts, g.chain(pts, at, LIMB), az, el, rise)
    return trunk


def roots(p, g, rng, trunk_id):
    u = rng.uniform
    for i in range(p['roots']):
        az = p['phase'] + 2*pi*(i + u(-.3, .3))/p['roots']
        L = u(.3, .6) * (p['dbh_cm']/30)**.5
        pts = [radial(az)*L*s + UP*(.03 - .16*s**.8) for s in (.3, .6, 1.)]
        g.chain(pts, trunk_id, ROOT)


def colonize(p, g, env, rng, step):
    """Space colonization (Runions et al. 2007) from the frame."""
    u = rng.uniform
    lo = np.array([-.75*p['width'], -.75*p['width'], env.base - p['droop']])
    hi = np.array([.75*p['width'], .75*p['width'], env.top])
    a, c = .5*p['width'], .5*(env.top - env.base)
    shell = 4*pi*((2*(a*c)**1.6 + a**3.2)/3)**(1/1.6)   # ellipsoid area
    # Leaf area goes with the footprint: a crown about 5 deep in leaf.
    want = int(DENSITY * p['density'] * pi * a**2)

    def sample(count, accept):
        out = []
        while sum(len(o) for o in out) < count:
            q = lo + (hi - lo)*rng.random((count, 3))
            ok, rel = env.inside(q)
            out.append(q[ok & (rng.random(count) < accept(rel, q))])
        return np.concatenate(out)[:count]

    # Over half the foliage hangs in clumps, the leafy ends of separate
    # branch systems as flattened pads, which make the outline billow. The
    # rest fills the crown evenly, thicker toward the shell: the crown is
    # close to opaque.
    clumps = sample(int(shell/4) + 5, lambda rel, q: rel > .55)
    size = u(.35, 1., len(clumps))**1.3 * (p['width']/6)**.4 * 1.2
    clumped = CLUMPED
    if p['open_core']:
        # A big crown is the separate leaf masses its limbs carry, with
        # dark gaps between them where limbs show: most foliage in a big
        # mass round each limb's end, the rest in small pads and filling.
        kinds = np.array(g.kind)
        par = np.array(g.parent)
        ends = [i for i in np.flatnonzero(kinds == LIMB) if not np.any((par == i) & (kinds == LIMB))]
        cen = np.array([g.pos[i] for i in ends])
        # Each mass sits a little out and over its limb's end.
        out = cen.copy()
        out[:, :2] *= 1.08
        out[:, 2] += .1*p['width']
        big = .12*p['width']*u(.8, 1.15, len(ends))
        clumps = np.r_[out, clumps]
        size = np.r_[big, size*.45]
        clumped = .85
    share = size**2 / (size**2).sum()
    pts = []
    for cpos, s, k in zip(clumps, size, rng.multinomial(int(clumped*want), share)):
        q = cpos + rng.normal(0, 1, (k, 3)) * s * np.array([1, 1, .55])
        # Clumps may bulge past the outline: that is what breaks it up.
        ok, rel = env.inside(q / np.array([1.2, 1.2, 1.06]))
        pts.append(q[ok])
    fill = lambda rel, q: .3 + .7*rel**1.5
    if p['open_core']:
        # Little foliage deep inside a big crown's lower half: there the
        # limbs show from below, between the leaf masses.
        def fill(rel, q):
            low = (q[:, 2] - env.base) / (env.top - env.base) < .6
            return (.3 + .7*rel**1.5) * np.where(low, np.clip((env.reach(q) - .3)/.3, .06, 1), 1)
    pts.append(sample(want - sum(len(q) for q in pts), fill))
    attract = np.concatenate(pts)
    pos = np.array(g.pos)
    # Shoots grow from the limbs and from each other, not straight off the
    # trunk: no herringbone of thin laterals up a bare pole. In a big
    # crown not off the inner, lower part of the limbs either: they carry
    # their branches out where the light is.
    kinds = np.array(g.kind)
    grow_ok = (pos[:, 2] > p['crown_base'] - .7) & np.isin(kinds, [LIMB, SHOOT])
    if p['open_core']:
        t = (pos[:, 2] - env.base) / (env.top - env.base)
        last = np.r_[np.array(g.parent[1:]) != np.arange(len(pos) - 1), True]
        grow_ok &= (kinds != LIMB) | (env.reach(pos) > .45) | (t > .5) | last
    children = [[] for _ in pos]
    for i, par in enumerate(g.parent):
        if par >= 0:
            children[par].append(i)

    influence = max(1.2, .3*p['width'])
    kill = KILL*step
    alive = np.ones(len(attract), bool)
    near = np.full(len(attract), -1)
    neard = np.full(len(attract), np.inf)

    def update(new_ids):
        P = pos[new_ids]
        a = np.flatnonzero(alive)
        for s in range(0, len(new_ids), 512):
            ids = new_ids[s:s+512]
            d = np.linalg.norm(attract[a, None, :] - P[None, s:s+512, :], axis=2)
            d[:, ~grow_ok[ids]] = np.inf
            j = d.argmin(1)
            dm = d[np.arange(len(a)), j]
            better = dm < neard[a]
            neard[a[better]] = dm[better]
            near[a[better]] = ids[j[better]]

    update(np.arange(len(pos)))
    max_children = 3
    for it in range(600):
        a = np.flatnonzero(alive & (neard < influence))
        if len(a) == 0:
            break
        owners = near[a]
        vec = unit(attract[a] - pos[owners])
        order = np.argsort(owners)
        owners, vec = owners[order], vec[order]
        uniq, start = np.unique(owners, return_index=True)
        sums = np.add.reduceat(vec, start, axis=0)
        new = []
        for n, s in zip(uniq, sums):
            if np.linalg.norm(s) < 1e-6 or len(children[n]) >= max_children:
                continue
            d = unit(s)
            par = g.parent[n]
            z = pos[n, 2]
            t = np.clip((z - env.base)/(env.top - env.base), 0, 1)
            # Ascending habit, with outer low shoots arching over.
            _, rel = env.inside(pos[n:n+1] + 1e-3)
            tropism = .42 - 1.1*max(0, rel[0] - .55)*(1 - t)
            d = unit(d + UP*tropism + rng.normal(0, .12, 3))
            if par >= 0:
                pd = unit(pos[n] - pos[par])
                c = d @ pd
                lim = cos(np.radians(65))
                if c < lim:
                    perp = unit(d - c*pd)
                    d = lim*pd + sin(np.radians(65))*perp
            if any(unit(pos[ch] - pos[n]) @ d > cos(np.radians(25)) for ch in children[n]):
                continue
            q = pos[n] + d*step*u(.85, 1.15)
            idx = g.add(q, n, SHOOT)
            children[n].append(idx)
            children.append([])
            new.append(idx)
        if not new:
            break
        new = np.array(new)
        pos = np.vstack([pos, np.array([g.pos[i] for i in new])])
        grow_ok = np.r_[grow_ok, np.ones(len(new), bool)]
        a = np.flatnonzero(alive)
        d = np.linalg.norm(attract[a, None, :] - pos[None, new, :], axis=2).min(1)
        alive[a[d < kill]] = False
        update(new)
    return it


def cut_back(pos, parent, kind, p, margin=.15):
    """Clearance pruning: a shoot that grew into the walkway or street
    space (or below this tree's cut line over the strip and the property
    side) is cut back to the lateral it grew from, the whole unbranched
    run, as a crew does. Returns the kept nodes, renumbered."""
    ch = children_of(parent)
    low = (kind == SHOOT) & (pos[:, 2] < clearance_near(p, pos[:, 0], pos[:, 1]) + margin)
    cut = np.zeros(len(pos), bool)
    for i in np.flatnonzero(low):
        c = i
        while kind[parent[c]] == SHOOT and len(ch[parent[c]]) == 1:
            c = parent[c]
        cut[c] = True
    gone = np.zeros(len(pos), bool)
    for i in range(len(pos)):          # parents come before children
        gone[i] = cut[i] or (parent[i] >= 0 and gone[parent[i]])
    keep = np.flatnonzero(~gone)
    new = np.full(len(pos), -1)
    new[keep] = np.arange(len(keep))
    par = parent[keep]
    return pos[keep], np.where(par >= 0, new[np.maximum(par, 0)], -1), kind[keep]


def children_of(parent):
    ch = [[] for _ in parent]
    for i, par in enumerate(parent):
        if par >= 0:
            ch[par].append(i)
    return ch


def smooth(pos, parent, kind, passes=3):
    ch = children_of(parent)
    pos = pos.copy()
    for _ in range(passes):
        new = pos.copy()
        for i in range(len(pos)):
            if kind[i] != SHOOT or len(ch[i]) != 1:
                continue
            new[i] = .5*pos[i] + .25*(pos[parent[i]] + pos[ch[i][0]])
        pos = new
    return pos


def pipe_radii(pos, parent, kind, target, tip=.0042, taper=.0035):
    """Pipe model: r_parent^e = sum r_child^e, plus a slow taper along
    unbranched wood. Solves e so the radius at breast height is target."""
    n = len(pos)
    ch = children_of(parent)
    seg = np.r_[0, np.linalg.norm(pos[1:] - pos[np.maximum(parent[1:], 0)], axis=1)]

    def solve(e):
        r = np.zeros(n)
        for i in range(n - 1, -1, -1):
            if kind[i] == ROOT:
                continue
            kids = [c for c in ch[i] if kind[c] != ROOT]
            if not kids:
                r[i] = tip
            else:
                r[i] = sum(r[c]**e for c in kids)**(1/e) + taper*max(seg[c] for c in kids)
        return r

    trunk = [i for i in range(n) if kind[i] == TRUNK]
    bh = min(trunk, key=lambda i: abs(pos[i, 2] - BREAST))
    lo, hi = 1.4, 5.
    for _ in range(40):
        e = .5*(lo + hi)
        if solve(e)[bh] > target:
            lo = e
        else:
            hi = e
    r = solve(e)
    for i in range(n):
        if kind[i] == ROOT:
            # Roots taper from the trunk base outward.
            j, k = i, 0
            while kind[j] == ROOT:
                j, k = parent[j], k + 1
            r[i] = r[j]*.5*(1 - .25*k)
    return r, e


def grow(seed, dbh_cm=None):
    p = specimen(seed, dbh_cm)
    rng = np.random.default_rng(np.random.SeedSequence([seed, 2]))
    step = float(np.clip(.075*p['width']**.45, .09, .17))
    g = Graph()
    env = Envelope(p)
    trunk = frame(p, g, env, rng, step)
    iterations = colonize(p, g, env, rng, step)
    roots(p, g, rng, trunk[1])
    pos = np.array(g.pos)
    parent = np.array(g.parent)
    kind = np.array(g.kind)
    pos = smooth(pos, parent, kind)
    pos, parent, kind = cut_back(pos, parent, kind, p)
    radius, exponent = pipe_radii(pos, parent, kind, p['dbh_cm']/200)
    radius = taper(pos, kind, radius, p)
    ch = children_of(parent)
    tips = np.array([i for i in range(len(pos)) if not ch[i] and kind[i] == SHOOT])
    p.update(step=step, iterations=iterations, pipe_exponent=round(exponent, 3))
    return dict(params=p, pos=pos, parent=parent, kind=kind, radius=radius, tips=tips,
                scars=scars(p, pos, kind, radius, rng))


def taper(pos, kind, radius, p, rate=.13):
    """Below the crown the pipe model leaves the trunk a uniform pole.
    Taper it from breast height (unchanged) to the first limbs, about 13 %
    per metre, and hold that reduction above."""
    top = min(p['crown_base'], p['fork'] or 9e9)
    z = np.clip(pos[:, 2], BREAST, max(BREAST, top))
    f = 1 / (1 + rate*(z - BREAST))
    return np.where(kind == TRUNK, radius*f, radius)


def scars(p, pos, kind, radius, rng):
    """Pruning wounds where street crews took off low branches: small,
    nearly closed over, on the cleared trunk; old big wounds have long
    since grown in. (height, azimuth, wound radius, trunk radius there,
    trunk axis point)."""
    trunk = np.flatnonzero(kind == TRUNK)
    top = min(p['crown_base'], p['fork'] or 9e9) - .15
    out = []
    for _ in range(int(rng.integers(0, 3))):
        z = rng.uniform(.9, max(1., top))
        i = trunk[np.argmin(np.abs(pos[trunk, 2] - z))]
        size = min(rng.uniform(.1, .2) * radius[i], .022)
        out.append((z, rng.uniform(0, 2*pi), size, radius[i], pos[i]))
    return out


def chains(tree):
    """Split the graph into branches. Each node continues into its thickest
    child; the others start branches whose first point is that node."""
    parent, radius = tree['parent'], tree['radius']
    ch = children_of(parent)
    out = []
    starts = [0]
    while starts:
        s = starts.pop()
        path = [parent[s], s] if parent[s] >= 0 else [s]
        i = s
        while ch[i]:
            kids = sorted(ch[i], key=lambda c: -radius[c])
            starts.extend(kids[1:])
            i = kids[0]
            path.append(i)
        out.append(np.array(path))
    return out
