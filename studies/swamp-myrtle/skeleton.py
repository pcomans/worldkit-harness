"""Woody skeleton of a San Francisco swamp myrtle (Tristaniopsis laurina).

NumPy only, so the growth can be tested without Blender. Metres, Z up, the
trunk rises from the origin. A seed fixes everything: the size drawn from the
city's street tree inventory, the habit, the crown envelope, the scaffold
limbs and the fine branching grown into the envelope by space colonisation.
"""
from math import pi
import numpy as np

UP = np.array([0., 0., 1.])

# Trunk diameter at breast height in the San Francisco Street Tree List,
# inches, at the 10th, 25th, 50th, 75th and 90th percentiles. The ends are
# extrapolated so a seed can draw the occasional older tree.
DBH_QUANTILES = ([0., .10, .25, .50, .75, .90, 1.], [2.4, 3., 3., 4., 6., 9., 14.])

# One-sided leaf area of the average leafy shoot prototype, m² (shoots.py;
# test_skeleton checks it). Shoot sites are thinned so the crown's leaf area
# index, leaf area over the crown's projected area (crown_area), is that of
# an open-grown broadleaf tree.
SHOOT_LEAF_AREA = .0215
LAI = (4.5, 7.)
# Trunk taper below the crown, relative per metre from breast height.
TAPER = .09

# The street (render.py builds the same one): the tree stands at the origin
# on the sidewalk, the curb runs along y = CURB_Y and the road lies beyond it,
# ROAD_Z below the sidewalk, a parking lane PARKING wide next to the curb.
# The city keeps 8 ft clear over the sidewalk and the parking lane and 14 ft
# over the travel lanes; wood and leaves both stay above.
CURB_Y = -.8
ROAD_Z = -.15
PARKING = 2.4
SIDEWALK_CLEAR = 2.44
ROAD_CLEAR = 4.27
# The largest scale model.py gives a shoot.
SHOOT_SCALE = 1.2


def clearance(x, side=0.):
    """The lowest height allowed at points x for wood or leaves: the
    highest rule of the strips (sidewalk, parking lane, travel lane) that
    anything within `side` metres across the street reaches."""
    x = np.atleast_2d(x)
    lane = x[:, 1] - side < CURB_Y - PARKING
    walk = x[:, 1] + side >= CURB_Y
    return np.where(lane, ROAD_Z + ROAD_CLEAR, np.where(walk, SIDEWALK_CLEAR, ROAD_Z + SIDEWALK_CLEAR))


# How far a stem may stand out from the trunk's foot below the sidewalk
# clearance: trunks lean, but do not hang out over the path.
STEM_OUT = .45


_DROP = []


def spray_drop(dz):
    """How far below its site any leaf of a full-size shoot can hang, for
    shoots pointing along a direction with vertical part dz, over every
    turn about that direction and every prototype. Along any other axis
    the same holds: spray_drop(d[:, 1]) is how far it reaches toward -y."""
    if not _DROP:
        import shoots
        V = np.concatenate([p['verts'] for p in shoots.prototypes(12, bloom=1.)])
        grid = np.linspace(-1, 1, 81)
        rho = np.hypot(V[:, 0], V[:, 1])
        low = [(-(V[:, 2] * z - rho * np.sqrt(1 - z * z))).max() for z in grid]
        # Linear interpolation between grid steps may undershoot a little.
        _DROP.extend([grid, np.maximum(np.array(low), 0) * SHOOT_SCALE + .01])
    return np.interp(dz, *_DROP)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def azimuth(a):
    return np.array([np.cos(a), np.sin(a), 0.])


def plan(seed, dbh=None):
    """Draw the species-level parameters of one specimen."""
    rng = np.random.default_rng([seed, 1])
    if dbh is None:
        inches = float(np.interp(rng.uniform(.03, .97), *DBH_QUANTILES))
        dbh = inches * .0254
    if not .03 <= dbh <= .6:
        raise ValueError(f"dbh {dbh} m is outside 0.03-0.6 m")
    # Street-grown water gums: about 5 m at 10 cm DBH, 7.5 m at 23 cm.
    height = (1.5 + 3.6 * (dbh / .1) ** .65) * rng.uniform(.9, 1.1)
    # Nursery trees come from a box as a single staked stem. Established
    # trees fork or turn multi-stemmed more often the older they get.
    young = dbh < .095
    lead = float(np.interp(dbh, [.095, .3], [.25, .05]))
    multi = float(np.interp(dbh, [.095, .3], [.25, .42]))
    habit = str(rng.choice(['leader', 'fork', 'multi'],
                           p=[1., 0., 0.] if young else [lead, 1 - lead - multi, multi]))
    narrow = rng.uniform(0, 1) ** 1.6          # 1 reads like the upright 'Elegant'
    if young:
        # A new planting carries a small, round head, its spread set by the
        # trunk, some a little narrower and more upright.
        width = dbh * rng.uniform(26, 36) * (1 - .15 * narrow)
    else:
        spread = np.interp(dbh, [.07, .25], [.58, .74])
        width = height * spread * rng.uniform(.88, 1.15) * (1 - .25 * narrow)
        if habit == 'multi':
            width *= 1.1
    # The crown comes down to the sidewalk clearance or a little above it,
    # so an established crown is more than half the tree's height; a young
    # tree carries its head on a clear stem.
    u = (rng.uniform(.27, .38) - .27) / .11
    base = float(SIDEWALK_CLEAR + u ** 1.5 * max(.15, .42 * height - SIDEWALK_CLEAR))
    height = max(height, base + (1.3 if young else 2.5) * rng.uniform(1, 1.3))
    # Crowns lean out toward the open street, away from the houses (-y);
    # staked nursery stock stands straight.
    lean = azimuth(-pi / 2 + rng.normal(0, .7)) * rng.uniform(0, .16) ** .8 * (.1 if young else 1)
    # Street pruning: the crown is often trimmed back from the house fronts.
    wall = float(rng.uniform(1.5, 2.6)) if rng.random() < .5 else None
    return dict(seed=int(seed), dbh=float(dbh), height=float(height), habit=habit,
                width=float(width), crown_base=float(base), narrow=float(narrow),
                lean=lean, tint=float(np.clip(rng.normal(.55, .2), 0, 1)),
                squareness=float(rng.uniform(1.3, 1.6) if not young else rng.uniform(1.2, 2.2)),
                aspect=float(rng.uniform(.88, 1.12)),
                density=float(rng.uniform(.6, 1.25)), wall=wall,
                # A young tree's small head is as dense as an older crown seen
                # from the street, so it carries more leaf per footprint.
                lai=float(rng.uniform(*LAI) * (1.4 if young else 1)), young=bool(young),
                # Young trees keep a few short temporary shoots on the stem.
                temporary=int(rng.integers(0, 7)) if young else 0)


class Envelope:
    """A lumpy superellipsoid that holds the foliage."""

    def __init__(self, p, rng):
        h, b = p['height'], p['crown_base']
        self.bottom, self.top = b, h
        self.cz = b + (h - b) * rng.uniform(.5, .58)
        self.a = p['width'] / 2 * p['aspect']
        self.b = p['width'] / 2 / p['aspect']
        self.c_up = h - self.cz
        self.c_down = (self.cz - b) * 1.35
        self.e = p['squareness']
        self.lean = p['lean']
        self.wall = p['wall']
        self.sh, self.sz = 1., 1.
        # The underside is a shallow inverted bowl: a little hollow under the
        # trunk, the outer sprays hanging lowest at the drip line.
        self.hollow = (h - b) * rng.uniform(.12, .22) * .5
        self.spin = rng.uniform(0, 2 * pi)
        # Broad lobes and smaller tufts make the crown's cumulus outline.
        # Billowing lobes with dark hollows between them, and tufts that
        # stand out of the outline.
        k1, k2 = int(rng.integers(6, 10)), int(rng.integers(16, 28))
        d = rng.normal(size=(k1 + k2, 3))
        d[:, 2] = np.abs(d[:, 2]) * .8 + .05
        self.bumps = unit(d)
        self.amp = np.r_[rng.uniform(.12, .26, k1), rng.uniform(.08, .18, k2)] \
            * rng.choice([1, 1, 1, -.7], k1 + k2)
        self.width = np.r_[rng.uniform(.3, .5, k1), rng.uniform(.1, .18, k2)]
        # Sub-crowns: each main limb carries its own dome, so the outline is
        # a cumulus of domes rather than one ellipsoid.
        k = int(rng.integers(3, 8))
        d = rng.normal(size=(k, 3))
        d[:, 2] = np.abs(d[:, 2]) * .9 - .15
        d = unit(d)
        self.domes = d * np.array([self.a, self.b, (self.c_up + self.c_down) / 2]) * (rng.uniform(.35, .6, (k, 1)) + .12)
        self.dome_r = rng.uniform(.42, .6, (k, 1)) * np.array([self.a, self.b, (self.c_up + self.c_down) / 2])
        # Domes and lobes swell the crown past its planned size: scale the
        # envelope back so the leaves end at the planned height and spread.
        g = np.linspace(-1, 1, 36)
        X, Y, Z = np.meshgrid(g * (self.a * 1.8 + 1), g * (self.b * 1.8 + 1),
                              np.linspace(b - .5, h + self.c_up + 1, 36), indexing='ij')
        X = np.c_[X.ravel(), Y.ravel(), Z.ravel()]
        X[:, :2] += self.lean[None, :2] * X[:, 2:3] * .9
        q = self.local(X)[self.depth(X) < 1]
        self.sz = (h - .35 - self.cz) / q[:, 2].max()
        self.sh = float(np.mean((np.array([self.a, self.b]) - .25) / np.abs(q[:, :2]).max(0)))

    def local(self, x):
        x = np.atleast_2d(x)
        q = x - np.array([0, 0, self.cz]) - self.lean[None, :] * x[:, 2:3] * .9
        c, s = np.cos(self.spin), np.sin(self.spin)
        return np.c_[(c * q[:, 0] + s * q[:, 1]) / self.sh, (-s * q[:, 0] + c * q[:, 1]) / self.sh,
                     np.where(q[:, 2] > 0, q[:, 2] / self.sz, q[:, 2])]

    def depth(self, x):
        """Normalised distance: 0 at the centre, 1 on the lumpy surface."""
        q = self.local(x)
        cz = np.where(q[:, 2] > 0, self.c_up, self.c_down)
        # The lower half is flatter, so the crown's skirt reaches down at its
        # edge instead of curving up into a mushroom.
        e = np.where(q[:, 2] > 0, self.e, max(self.e, 2.2))
        d = (np.abs(q[:, 0] / self.a) ** e + np.abs(q[:, 1] / self.b) ** e
             + np.abs(q[:, 2] / cz) ** e) ** (1 / e) / .88
        for c, r in zip(self.domes, self.dome_r):
            d = np.minimum(d, np.linalg.norm((q - c) / r, axis=1))
        n = unit(q)
        cosang = np.clip(n @ self.bumps.T, -1, 1)
        lump = 1 + (self.amp * np.exp(-(np.arccos(cosang) / self.width) ** 2)).sum(1)
        d = d / lump
        x = np.atleast_2d(x)
        rad = np.hypot(q[:, 0] / self.a, q[:, 1] / self.b)
        floor = self.bottom - .25 + self.hollow * np.clip(1 - rad ** 2, 0, 1)
        d = np.maximum(d, 1 + (floor - x[:, 2]) * 1.5)
        if self.wall is not None:
            # Pruning cuts leave a ragged, not a sheared, face.
            rag = .25 * np.sin(x[:, 0] * 5.1 + x[:, 2] * 3.7) * np.sin(x[:, 2] * 4.3 - x[:, 0] * 2.2)
            d = np.maximum(d, 1 + (x[:, 1] - self.wall + rag) * .7)
        # Lifted to the city's clearance, with a ragged underside. Over the
        # parking lane the underside rises in a slope to the travel lane's
        # clearance rather than in a step.
        rag = .3 * np.clip(np.sin(x[:, 0] * 3.1 + 1.7) * np.sin(x[:, 1] * 2.3 - x[:, 0] * 1.3)
                           + .6 * np.sin(x[:, 0] * 7.9 - x[:, 1] * 6.1), 0, None)
        ramp = float(np.clip(.5 * self.a, .3, 1.5))
        t = np.clip((CURB_Y - PARKING + ramp - x[:, 1]) / ramp, 0, 1)
        floor = SIDEWALK_CLEAR + (ROAD_Z + ROAD_CLEAR - SIDEWALK_CLEAR) * t * t * (3 - 2 * t)
        d = np.maximum(d, 1 + (floor + rag - x[:, 2]) * 1.5)
        return d

    def centre(self, z):
        z = np.asarray(z, float)
        return np.stack([self.lean[0] * z * .9, self.lean[1] * z * .9, z], -1)

    def sample(self, rng, n):
        lo = np.array([-self.a * 1.4 - 1, -self.b * 1.4 - 1, self.bottom - .4])
        hi = np.array([self.a * 1.4 + 1, self.b * 1.4 + 1, self.top + self.c_up * .5 + .3])
        out = []
        while sum(len(o) for o in out) < n:
            x = rng.uniform(lo, hi, (4 * n, 3))
            d = self.depth(x)
            keep = (d < 1) & (rng.random(len(x)) < .1 + .9 * d ** 2.4)
            out.append(x[keep])
        return np.concatenate(out)[:n]


class Graph:
    """Nodes of the woody skeleton. A node's parent always precedes it."""

    def __init__(self):
        self.pos, self.parent, self.kind, self.sprout = [], [], [], []

    def add(self, p, parent, kind, sprout=True):
        self.pos.append(np.asarray(p, float))
        self.parent.append(int(parent))
        self.kind.append(kind)
        self.sprout.append(bool(sprout))
        return len(self.pos) - 1

    def path(self, points, parent, kind, sprout=True):
        ids = []
        for p in points:
            parent = self.add(p, parent, kind, sprout)
            ids.append(parent)
        return ids


def curve(start, d0, end, rng, n, wobble, calm=0.):
    """A smooth limb from start, leaving along d0 and arriving at end. Over
    the first `calm` of its length it does not wander, so stems that leave
    one fork side by side never cross."""
    start, end = np.asarray(start, float), np.asarray(end, float)
    span = np.linalg.norm(end - start)
    c1 = start + unit(d0) * span * .45
    u = np.linspace(0, 1, n)[:, None]
    p = (1 - u) ** 2 * start + 2 * u * (1 - u) * c1 + u ** 2 * end
    side = unit(np.cross(end - start, UP + 1e-3))
    up2 = unit(np.cross(side, end - start))
    f1, f2 = rng.uniform(.8, 2.2, 2)
    ph = rng.uniform(0, 2 * pi, 2)
    s = np.sin(pi * u)
    if calm > 0:
        s = s * np.clip(u / calm, 0, 1) ** 2
    p += side * (wobble * span * s * np.sin(2 * pi * f1 * u + ph[0]))
    p += up2 * (wobble * .6 * span * s * np.sin(2 * pi * f2 * u + ph[1]))
    return p


def scaffold(p, env, rng, g, step):
    """Trunk, leader or co-dominant stems and the main limbs, by habit."""
    h, base, habit = p['height'], p['crown_base'], p['habit']
    lean = p['lean']
    stats = {}
    sprout_from = max(base - .25, SIDEWALK_CLEAR)

    def stem(start_ix, top, wob, d0=None):
        """A stem, or None where it would stand out low over the sidewalk or
        the street."""
        start = g.pos[start_ix]
        n = max(4, int(np.linalg.norm(top - start) / step))
        if d0 is None:
            d0 = top - start + UP * 1.5 * np.linalg.norm(top - start)
        # Stems rise from the fork without wandering until they part.
        calm = float(np.clip((SIDEWALK_CLEAR + .3 - start[2]) / max(top[2] - start[2], .1), 0, .7))
        pts = curve(start, d0, top, rng, n + 1, wob, calm)[1:]
        low = pts[:, 2] < clearance(pts)
        if (np.hypot(pts[low, 0], pts[low, 1]) > STEM_OUT).any():
            return None
        ids = g.path(pts, start_ix, 'stem')
        for i in ids:
            g.sprout[i] = bool(g.pos[i][2] > sprout_from)
        return ids

    # The rooted trunk.
    if habit == 'multi':
        fork = rng.uniform(.15, .6)
    elif habit == 'fork':
        # A young tree forks at its crown base, an old one often lower.
        fork = base * (rng.uniform(.85, 1.) if p['young'] else rng.uniform(.4, .8))
    else:
        fork = base * rng.uniform(.9, 1.15)
    stats['fork_m'] = round(float(fork), 3)
    n = max(5, int(fork / step))
    z = np.linspace(-.25, fork, n + 1)
    sway = azimuth(rng.uniform(0, 2 * pi)) * rng.uniform(.015, .08) * (.25 if p['young'] else 1)
    trunk = np.c_[np.zeros((n + 1, 2)), z] + lean * z[:, None] * .6 \
        + sway * np.sin(pi * np.clip(z / max(fork, .5), 0, 1))[:, None]
    root = g.add(trunk[0], -1, 'trunk', False)
    ids = g.path(trunk[1:], root, 'trunk', False)
    top = ids[-1]
    tops = []

    if habit == 'leader':
        lz = h * rng.uniform(.74, .88)
        # Nursery stock is trained to a straight leader.
        off = lean * lz + azimuth(rng.uniform(0, 2 * pi)) * (.03 if p['young'] else .15)
        wob = .006 if p['young'] else .035
        # A leader leaning out low over the street is trained more upright.
        for k in (1, .6, .3, 0):
            lead = stem(top, np.array([0, 0, lz]) + off * k, wob)
            if lead is not None:
                break
        else:
            raise ValueError(f'seed {p["seed"]}: the leader leans out over the roadway')
        tops.append(lead)
        count = int(rng.integers(3, 6))
        host = [top] + lead[: max(1, int(len(lead) * .55))]
    else:
        # Old trees divide into more stems.
        count = int(rng.integers(2, 4)) if habit == 'fork' else int(rng.integers(2, 5))
        count += int(p['dbh'] > .2)
        phase = rng.uniform(0, 2 * pi)
        for i in range(count):
            a = phase + 2 * pi * (i + rng.uniform(-.15, .15)) / count
            # Co-dominant stems diverge 15-35 degrees and climb most of the way.
            div = rng.uniform(.26, .6) if habit == 'fork' else rng.uniform(.3, .7)
            zt = h * rng.uniform(.68, .88)
            reach = min(np.tan(div) * (zt - g.pos[top][2]) * rng.uniform(.5, .8), env.a * .6)
            # Leave the fork already diverging, as a V, so stems never cross.
            d0 = azimuth(a) * np.sin(div * 1.3) + UP * np.cos(div * 1.3)
            # Low multi-stems wander more than a fork's stems. A stem that
            # would lean out low over the roadway is grown more upright.
            wob = .03 if habit == 'multi' else .035
            for _ in range(6):
                ids = stem(top, np.array([0, 0, zt]) + azimuth(a) * reach + lean * zt, wob, d0)
                if ids is not None:
                    break
                reach *= .6
                d0 = unit(d0 + UP)
            else:
                continue
            tops.append(ids)
        host = [i for t in tops for i in t[: max(1, int(len(t) * .5))] if g.pos[i][2] > sprout_from]
        host = host or [t[0] for t in tops]
        count = int(rng.integers(1, 3)) * count

    # Main limbs: ascending, reaching for the crown's edge.
    phase = rng.uniform(0, 2 * pi)
    made = 0
    for i in range(count):
        ix = host[int(rng.integers(0, len(host)))]
        start = g.pos[ix]
        a = phase + i * 2.4 + rng.uniform(-.3, .3)
        # A limb on an off-centre stem grows away from the tree's middle,
        # never across it.
        off = np.asarray(start)[:2] - (lean * start[2])[:2]
        if np.linalg.norm(off) > .12:
            out_a = np.arctan2(off[1], off[0])
            a = out_a + np.clip(np.angle(np.exp(1j * (a - out_a))), -1.1, 1.1)
        rise = rng.uniform(.35, .95)          # radians above horizontal at the base
        d0 = unit(azimuth(a) * np.cos(rise) + UP * np.sin(rise))
        reach = rng.uniform(.55, .85)
        aim = unit(azimuth(a) + UP * rng.uniform(.5, 1.3))
        cand = start + np.outer(np.linspace(3, .2, 40), aim) * env.a
        dep = env.depth(cand)
        inside = np.flatnonzero(dep < reach)
        # The farthest point deep enough, else the deepest along the ray.
        target = cand[inside[0]] if len(inside) else (cand[dep.argmin()] if dep.min() < .95 else None)
        if target is None or np.linalg.norm(target - start) < .5:
            continue
        n = max(4, int(np.linalg.norm(target - start) / step))
        pts = curve(start, d0, target, rng, n + 1, .05)[1:]
        # Limbs clear the sidewalk and the roadway.
        if (pts[:, 2] < clearance(pts)).any():
            continue
        lim = g.path(pts, ix, 'scaffold')
        tops.append(lim)
        made += 1
    stats['stems'] = len(tops) - made
    stats['limbs'] = made
    return stats


def colonise(g, env, rng, attractors, step, influence, kill, up_weight, iterations=400):
    """Space colonisation from the sprouting nodes toward the attractors."""
    A = attractors
    alive = np.ones(len(A), bool)
    best_d = np.full(len(A), np.inf)
    best_i = np.full(len(A), -1)

    def update(lo):
        nonlocal best_d, best_i
        ok = np.array(g.sprout[lo:])
        if not ok.any():
            return
        idx = np.flatnonzero(ok) + lo
        Q = np.array(g.pos[lo:])[ok]
        for s in range(0, len(Q), 512):
            d = np.linalg.norm(A[:, None, :] - Q[None, s:s + 512, :], axis=2)
            j = d.argmin(1)
            dj = d[np.arange(len(A)), j]
            better = dj < best_d
            best_d = np.where(better, dj, best_d)
            best_i = np.where(better, idx[s + j], best_i)

    update(0)
    children = [0] * len(g.pos)
    for q in g.parent:
        if q >= 0:
            children[q] += 1
    it = 0
    for it in range(iterations):
        alive &= best_d > kill
        act = alive & (best_d < influence)
        if not act.any():
            break
        P = np.array(g.pos)
        nodes = best_i[act]
        vec = unit(A[act] - P[nodes])
        order = np.argsort(nodes, kind='stable')
        nodes, vec = nodes[order], vec[order]
        uniq, start = np.unique(nodes, return_index=True)
        sums = np.add.reduceat(vec, start, axis=0)
        counts = np.diff(np.r_[start, len(nodes)])
        lo = len(g.pos)
        for n, s, c in zip(uniq, sums, counts):
            norm = np.linalg.norm(s)
            if norm < .2 * c or children[n] >= 3:
                continue
            d = unit(s / norm + up_weight * UP + rng.normal(0, .07, 3))
            q = P[n] + d * step
            # Twigs stay above the city's clearance like everything else.
            if q[2] < clearance(q)[0] + .05:
                continue
            g.add(q, int(n), 'twig')
            children[n] += 1
            children.append(0)
        if len(g.pos) == lo:
            break
        update(lo)
    return it


def radii(g, dbh, tip=.0042, union=False):
    parent = np.array(g.parent)
    n = len(parent)
    weight = np.zeros(n)
    kids = np.zeros(n, int)
    np.add.at(kids, parent[1:], 1)
    weight[kids == 0] = 1
    for i in range(n - 1, 0, -1):
        weight[parent[i]] += weight[i]
    P = np.array(g.pos)
    trunk = [i for i in range(n) if g.kind[i] == 'trunk']
    breast = trunk[int(np.argmin(np.abs(P[trunk, 2] - 1.37)))]
    if weight[breast] < 4:
        raise ValueError('no crown grew above breast height')
    e = np.log(dbh / 2 / tip) / np.log(weight[breast])
    r = tip * weight ** e
    # Below the crown the trunk tapers a little to breast height and flares at
    # the ground, where buttress roots take over.
    z = P[:, 2]
    is_trunk = np.array([k == 'trunk' for k in g.kind])
    r = np.where(is_trunk, r * (1 + TAPER * (1.37 - z)), r)
    if union:
        # The trunk swells a little into a fork's union instead of pinching.
        top = z[is_trunk].max()
        r = np.where(is_trunk & (z > 1.45), r * (1 + .12 * np.exp(-(top - z) / .15)), r)
    r = np.where(is_trunk, r * (1 + .6 * np.exp(-np.maximum(z, 0) / .16)), r)
    return r, weight, e


def smooth(g, rounds=4):
    P = np.array(g.pos)
    parent = np.array(g.parent)
    n = len(P)
    main = np.full(n, -1)
    for i in range(1, n):
        if main[parent[i]] < 0:
            main[parent[i]] = i
    fixed = np.array([k != 'twig' for k in g.kind])
    has = (main >= 0) & (parent >= 0) & ~fixed
    for _ in range(rounds):
        Q = P.copy()
        Q[has] = P[has] + .5 * ((P[parent[has]] + P[main[has]]) / 2 - P[has])
        P = Q
    g.pos = list(P)


def zigzag(g, r, rng, amp=.028):
    """Shoots grow in flushes, each from a bud just below the last leaf
    cluster, so thin branchlets kink at every node instead of running
    straight."""
    P = np.array(g.pos)
    parent = np.array(g.parent)
    n = len(P)
    hop = np.zeros(n, int)
    for i in range(1, n):
        hop[i] = hop[parent[i]] + 1
    thin = np.array([k == 'twig' for k in g.kind]) & (r < .014)
    ids = np.flatnonzero(thin)
    d = unit(P[ids] - P[parent[ids]])
    # Alternate sides in a plane that turns slowly along the branchlet.
    ref = np.zeros((n, 3))
    fresh = rng.normal(size=(n, 3))
    turn = rng.normal(0, .35, (n, 3))
    for k, i in enumerate(ids):
        q = ref[parent[i]] if thin[parent[i]] else fresh[i]
        q = q + turn[i]
        ref[i] = unit(q - np.dot(q, d[k]) * d[k])
    a = amp * np.clip((.014 - r[ids]) / .008, .35, 1) * rng.uniform(.6, 1.2, len(ids))
    sign = np.where(hop[ids] % 2 == 0, 1., -1.)
    P[ids] += (sign * a)[:, None] * ref[ids]
    g.pos = list(P)


def chains(g, r, weight):
    """Split the graph into limbs. Each limb follows its heaviest child; the
    other children start new limbs at the parent's node."""
    parent = np.array(g.parent)
    n = len(parent)
    kids = [[] for _ in range(n)]
    for i in range(1, n):
        kids[parent[i]].append(i)
    P = np.array(g.pos)
    out = []
    stack = [(0, -1, 0)]
    while stack:
        i, from_, level = stack.pop()
        ids = [from_] if from_ >= 0 else []
        while True:
            ids.append(i)
            ks = sorted(kids[i], key=lambda k: -weight[k])
            if not ks:
                break
            for k in ks[1:]:
                stack.append((k, i, level + 1))
            i = ks[0]
        ids = np.array(ids)
        rad = r[ids].copy()
        if from_ >= 0:
            rad[0] = rad[1]
        out.append(dict(ids=ids, points=P[ids], radii=rad, level=level,
                        child=from_ >= 0, kind=g.kind[ids[-1]]))
    return out


def roots(rng, dbh):
    """Short buttress roots: the trunk's flare into the tree well."""
    count = int(rng.integers(7, 11))
    phase = rng.uniform(0, 2 * pi)
    out = []
    for i in range(count):
        a = phase + 2 * pi * (i + rng.uniform(-.25, .25)) / count
        length = dbh * rng.uniform(.6, 1.1) + .03
        u = np.linspace(0, 1, 6)
        bend = rng.uniform(-.2, .2)
        pts = np.array([azimuth(a + bend * t) * length * t for t in u])
        # Broad, rounded swellings that dive under the mulch, not toes.
        pts[:, 2] = dbh * .25 - (dbh * .8 + .1) * u ** .7
        rad = dbh / 2 * rng.uniform(.45, .6) * (1 - .25 * u)
        out.append(dict(points=pts, radii=rad))
    return out


def scars(g, p, rng, r):
    """Healed pruning wounds on the clear trunk below the crown."""
    P = np.array(g.pos)
    hi = p['crown_base'] - .1 if p['habit'] != 'multi' else .9
    trunk = [i for i, k in enumerate(g.kind) if k == 'trunk' and .5 < P[i, 2] < hi]
    out = []
    for _ in range(int(rng.integers(0, 3))):
        if not trunk:
            break
        i = trunk[int(rng.integers(0, len(trunk)))]
        # Wound wood closes over a cut as an upright, eye-shaped callus; some
        # are still open in the middle, some fully healed over.
        out.append(dict(node=int(i), position=P[i].tolist(), azimuth=float(rng.uniform(0, 2 * pi)),
                        size=float(r[i] * rng.uniform(.25, .5)), stretch=float(rng.uniform(1.6, 2.8)),
                        tilt=float(rng.normal(0, .15)), open=float(rng.uniform(.3, .75))))
    return out


def tufts(pos, dep, rng, radius):
    """How close each site lies to the centre of a tuft: tuft centres are
    spread over the crown's surface about two radii apart."""
    outer = np.flatnonzero(dep > .85)
    centres = []
    for i in rng.permutation(outer):
        if not centres or np.min(np.linalg.norm(np.array(centres) - pos[i], axis=1)) > 2.1 * radius:
            centres.append(pos[i])
    if not centres:
        return np.zeros(len(pos))
    C = np.array(centres)
    near = np.full(len(pos), np.inf)
    for s in range(0, len(C), 256):
        near = np.minimum(near, np.linalg.norm(pos[:, None, :] - C[None, s:s + 256], axis=2).min(1))
    return np.exp(-(near / radius) ** 2)


def sites(g, env, r, rng, target, tuft):
    """Where leafy shoots attach: twig tips and some lateral buds near tips."""
    P = np.array(g.pos)
    parent = np.array(g.parent)
    n = len(P)
    kids = np.zeros(n, int)
    np.add.at(kids, parent[1:], 1)
    depth = env.depth(P)
    # A small crown has few twigs: its buds break more sprays each.
    per = int(np.clip(np.ceil(1.6 * target / max((r[1:] <= .013).sum(), 1)), 3, 10))
    pos, dirs, dep, node = [], [], [], []
    for i in range(1, n):
        if r[i] > .013:
            continue
        seg = P[i] - P[parent[i]]
        d = unit(seg)
        sites_here = []
        if kids[i] == 0:
            sites_here.append((d, 1.))
        # Lateral sprays from buds spaced along the young wood.
        lat = per if r[i] < .007 else per - 1
        for _ in range(lat):
            if rng.random() < .75:
                side = unit(np.cross(d, rng.normal(size=3)))
                sites_here.append((unit(d + side * rng.uniform(.6, 1.5)), rng.uniform(.1, .95)))
        for d2, u in sites_here:
            # Shaded interior shoots are sparse.
            if depth[i] < .62 and rng.random() > (depth[i] / .62) ** 3:
                continue
            pos.append(P[i] - seg * (1 - u)), dirs.append(d2), dep.append(depth[i]), node.append(i)
    pos, dirs, dep, node = np.array(pos), np.array(dirs), np.array(dep), np.array(node)
    # Shoots turn toward the light at the crown's surface; at the edge and
    # under the crown many sprays hang under the weight of their leaves.
    outward = unit(pos - env.centre(pos[:, 2] * 0 + env.cz))
    low = np.clip((env.cz - pos[:, 2]) / max(env.c_down, .3) + .3, 0, 1)
    droop = rng.uniform(0, 1, len(pos)) ** 1.4 * np.clip((dep - .6) / .4, 0, 1) * (.45 + .55 * low)
    dirs = unit(dirs + outward * (.5 * dep + .5 * droop)[:, None] + UP[None, :] * (.3 - 1.4 * droop)[:, None])
    # Every spray clears the sidewalk and the roadway.
    ok = pos[:, 2] - spray_drop(dirs[:, 2]) >= clearance(pos, spray_drop(dirs[:, 1]))
    pos, dirs, dep, node = pos[ok], dirs[ok], dep[ok], node[ok]
    # The foliage bunches into tufts at the crown's surface with dark,
    # recessed gaps between them: near a tuft's centre the outermost sprays
    # are kept, between tufts the sprays a little deeper in.
    T = tufts(pos, dep, rng, tuft)
    shell = np.clip((dep - .55) / .4, 0, 1)
    recess = np.exp(-((dep - .72) / .1) ** 2)
    score = 3 * shell * T + 2.2 * recess * (1 - T) + .6 * shell + rng.normal(0, .3, len(pos))
    keep = np.sort(np.argsort(-score)[:max(1, int(target))])
    return pos[keep], dirs[keep], dep[keep], node[keep]


def prune(limbs, leafy):
    """Drop thin end limbs that carry no foliage, repeatedly: a crown's
    shaded interior twigs die back."""
    limbs = list(limbs)
    while True:
        starts = {int(L['ids'][0]) for L in limbs if L['child']}
        drop = [j for j, L in enumerate(limbs)
                if L['child'] and L['radii'].max() < .012
                and not leafy[L['ids'][1:]].any()
                and not starts.intersection(int(i) for i in L['ids'][1:])]
        if not drop:
            return limbs
        drop = set(drop)
        limbs = [L for j, L in enumerate(limbs) if j not in drop]


def crown_area(env):
    """The crown's larger projected area, from above or from the side. A
    narrow, upright crown is lit from the side and carries more leaf than
    its footprint alone would hold."""
    return pi * max(env.a * env.b, max(env.a, env.b) * (env.top - env.bottom) / 2)


def grow(seed, dbh=None):
    p = plan(seed, dbh)
    rng = np.random.default_rng([seed, 2])
    env = Envelope(p, rng)
    step = .1                       # twig internode scale, independent of size
    g = Graph()
    stats = scaffold(p, env, rng, g, step)
    volume = 4 / 3 * pi * env.a * env.b * (env.c_up + env.c_down) / 2
    count = int(np.clip(volume * 320 * p["density"], 2500, 24000))
    A = env.sample(rng, count)
    iters = colonise(g, env, rng, A, step, influence=float(np.clip(.34 * env.a, .55, 1.4)),
                     kill=step * 1.8, up_weight=.16)
    # Fill the outer shell: shoots break from the nearest twigs into any
    # gap left in the crown's surface, so the crown reads dense from outside.
    B = env.sample(rng, 8 * count)
    B = B[env.depth(B) > .84][:count]
    iters += colonise(g, env, rng, B, step, influence=float(np.clip(.5 * env.a, .7, 2.)),
                      kill=step * 1.3, up_weight=.05)
    smooth(g)
    r, weight, e = radii(g, p['dbh'], union=p['habit'] != 'leader')
    zigzag(g, r, rng)
    limbs = chains(g, r, weight)
    footprint = pi * env.a * env.b
    area = crown_area(env)
    target = p['lai'] * area / SHOOT_LEAF_AREA
    tuft = .22 if p['young'] else float(np.clip(.12 * p['width'], .3, .55))
    pos, dirs, dep, node = sites(g, env, r, rng, target, tuft)
    leafy = np.zeros(len(g.pos), bool)
    leafy[node] = True
    limbs = prune(limbs, leafy)
    scale = np.ones(len(pos))
    temporary = np.zeros(len(pos), bool)
    if p['temporary']:
        # A young tree's temporary shoots: a few buds' worth of leaves
        # straight off the stem below the crown, kept short.
        P = np.array(g.pos)
        stem_ix = [i for i, k in enumerate(g.kind) if k == 'trunk' and 1. < P[i, 2] < p['crown_base'] - .5]
        if stem_ix:
            ix = rng.choice(stem_ix, p['temporary'])
            a = rng.uniform(0, 2 * pi, len(ix))
            out = np.stack([np.cos(a), np.sin(a), np.zeros(len(a))], 1)
            tp = P[ix] + out * r[ix, None]
            td = unit(out + UP * rng.uniform(.3, .9, (len(ix), 1)))
            pos, dirs = np.vstack([pos, tp]), np.vstack([dirs, td])
            dep = np.r_[dep, np.full(len(ix), .5)]
            scale = np.r_[scale, rng.uniform(.45, .6, len(ix))]
            temporary = np.r_[temporary, np.ones(len(ix), bool)]
    stats.update(seed=int(seed), dbh_m=round(p['dbh'], 4), dbh_in=round(p['dbh'] / .0254, 1),
                 height_m=round(p['height'], 2), habit=p['habit'],
                 crown_width_m=round(p['width'], 2), crown_base_m=round(p['crown_base'], 2),
                 nodes=len(g.pos), branches=len(limbs), shoots=len(pos),
                lai=round(scale @ scale * SHOOT_LEAF_AREA / area, 2),
                lai_ground=round(scale @ scale * SHOOT_LEAF_AREA / footprint, 2),
                 attractors=count, iterations=int(iters), pipe_exponent=round(float(e), 3))
    return dict(plan=p, env=env, graph=g, radius=r, limbs=limbs, roots=roots(rng, p['dbh']),
                scars=scars(g, p, rng, r),
                shoots=dict(pos=pos, dirs=dirs, depth=dep, scale=scale, temporary=temporary), stats=stats)


if __name__ == '__main__':
    import sys
    import time
    for s in map(int, sys.argv[1:] or ['1']):
        t = time.time()
        tree = grow(s)
        print(tree['stats'], f'{time.time() - t:.1f}s')
