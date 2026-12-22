"""Brisbane box (Lophostemon confertus) as a San Francisco street tree.

NumPy only, so the structure can be tested without Blender. Metres, Z up, the
trunk rises from the origin and +Y points from the sidewalk to the street.

A seed fixes one specimen: its trunk size (drawn from the city's street tree
inventory), the arborist's clearance pruning, a framework of ascending
scaffold limbs that leave the trunk in a pseudo-whorl, and one continuous
oval to dome crown with a tufted surface. Space colonisation fills the
crown with branches; the pipe model gives every branch its radius. Shoot
sites at the branch tips carry the leaf rosettes (see shoot.py).
"""
from math import atan2, cos, pi, sin, sqrt

import numpy as np

import shoot

UP = np.array([0., 0., 1.])

# Trunk diameter at breast height (inches) of every Brisbane box in the San
# Francisco Street Tree List, at 5 % steps (0, 5, ..., 95 %, then 99 %).
# A third are young trees recorded at 3 in, most of them still staked.
SF_DBH_QUANTILES_IN = [2, 3, 3, 3, 3, 3, 3, 4, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 15, 18, 25]
YOUNG_IN = 4.          # at or below this, a staked young tree
# Consecutive seeds step through the size distribution and the habits by
# low-discrepancy sequences, so any ten seeds show the city's mix.
GOLDEN, SQRT2 = .6180339887, 1.4142135624
CROWD, CROWD_COST = .25, .5   # m; score lost per shoot already in that cell
HANDOFF = 6                    # radii over which a fork's girth passes to its child
FACE_OUT = .9                  # rad: most a level shoot's leaves turn outward

# The street: the sidewalk at z = 0, the curb on +Y, the street a curb
# height lower. San Francisco Public Works wants 8 ft clear over the
# sidewalk and the parking lane and 14 ft over the travel lane; branches
# below 8 ft on a young tree are temporary shoots kept short, at the stem.
FT = .3048
CURB_H = .15
PARKING_W = 2.4        # from the curb face to the travel lane
WALK_CLEAR, LANE_CLEAR = 8 * FT, 14 * FT
# Stems and short shoots this close to the trunk are exempt; on a young
# tree the temporary branches, kept short, reach a little further.
STEM_FREE, TEMP_FREE = .5, .7


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def radial(angle):
    return np.array([cos(angle), sin(angle), 0.])


def cutout(flare_r, rng):
    """The cutout's half sizes along the curb (hx) and across the walk
    (hy), in whole feet as the city cuts them round the root flare, the
    curb behind it, and how far the roots lift the slab."""
    need = flare_r + .18
    hy = next(w for w in (1.5, 2., 2.5, 3., 4.) if w * FT >= need) * FT
    hx = max(hy, next(w for w in (1.5, 2., 2.5, 3., 4., 5.) if w * FT >= need * rng.uniform(1, 1.4)) * FT)
    return dict(hx=hx, hy=hy, curb_back=hy + .16, curb_face=hy + .31,
                heave=float(np.clip((flare_r - .2) * .15, 0, .05)) * rng.uniform(.6, 1.))


def clearance(site, x, y):
    """Lowest height (m above the sidewalk) wood or leaves may reach over
    plan point x, y; 0 over the cutout and close round the trunk."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    z = np.where(y > site['curb_face'] + PARKING_W, LANE_CLEAR - CURB_H,
                 np.where(y > site['curb_face'], WALK_CLEAR - CURB_H, WALK_CLEAR))
    free = ((np.abs(x) < site['hx']) & (np.abs(y) < site['hy'])) | (np.hypot(x, y) < site['free_r'])
    return np.where(free, 0., z)


def drawn_dbh(seed):
    """The seed's trunk diameter (in): consecutive seeds step through the
    city's diameters by a low-discrepancy sequence."""
    rng = np.random.default_rng([seed, 1])
    u = (seed * GOLDEN + rng.uniform(-.02, .02)) % 1
    q = np.r_[np.linspace(0, .95, len(SF_DBH_QUANTILES_IN) - 1), .99]
    return float(np.interp(u, q, SF_DBH_QUANTILES_IN)) + rng.uniform(-.5, .5), rng


def established_index(seed):
    """How many of the seeds up to this one grow an established tree: the
    habit and the street of the k-th established tree follow sequences in
    k, so any run of consecutive seeds shows their whole range."""
    return sum(drawn_dbh(s)[0] > YOUNG_IN for s in range(1, seed + 1))


def plan(seed, dbh_in=None):
    """The specimen's dimensions and habits, all drawn from the seed."""
    drawn, rng = drawn_dbh(seed)
    if dbh_in is None:
        dbh_in = drawn
    d = dbh_in * 2.54
    young = dbh_in <= YOUNG_IN
    # Street-grown allometry: height and spread from trunk diameter (cm).
    height = (1.9 + .42 * d ** .9) * rng.uniform(.88, 1.12)
    width = (1.1 + .19 * d) * rng.uniform(.82, 1.16) * (.5 if young else 1)
    # Habit: young trees keep the nursery leader; established ones open
    # into a dome of scaffolds, keep a leader, or were left with two or
    # three co-dominant stems.
    k = established_index(seed)
    v = (k * GOLDEN) % 1
    if young:
        habit = 'leader'
    else:
        habit = 'codominant' if v < .3 else 'leader' if v > .78 else 'whorl'
        if habit == 'leader':
            width *= .8      # a kept leader holds a narrower, taller head
    # Where the permanent limbs leave the trunk. On a residential street
    # they part low and arch out over the 8 ft line; on a commercial
    # street (three in ten) the trunk is cleared higher.
    commercial = not young and (k * SQRT2) % 1 < .3
    if young:
        base = rng.uniform(2.2, 2.5)
    elif commercial:
        # (Never more than about half the tree's height: a short tree keeps
        # a crown worth the name.)
        base = min(rng.uniform(3.2, 3.8), max(WALK_CLEAR + .1, .45 * height))
    else:
        base = rng.uniform(1.9, 2.5)
    # The cutout round the root flare (about 1.3 trunk radii at the soil).
    site = cutout(d / 200 * 1.29, np.random.default_rng([seed, 8]))
    site['free_r'] = TEMP_FREE if young else STEM_FREE
    return dict(
        seed=seed, dbh_in=round(dbh_in, 2), dbh_m=d / 100, height=height, width=width,
        habit=habit, young=bool(young), crown_base=base, site=site, commercial=bool(commercial),
        # A tree beside a building facade is cut back on the property side.
        facade=rng.uniform(1.3, 2.4) if rng.random() < .45 and not young else None,
        lean=rng.uniform(.02, .1), lean_dir=rng.uniform(0, 2 * pi),
        sweep=rng.uniform(.04, .12), sweep_phase=rng.uniform(0, 2 * pi),
        # Share of shaggy outer bark: little on young stems, much on old.
        rough=rng.uniform(.15, .35) if young else rng.uniform(.5, .95),
        cuts=0 if young else int(rng.integers(1, 5)),   # old clearance cuts
        density=rng.uniform(1.2, 1.5) if young else rng.uniform(.85, 1.15),
        # Leaf area per unit of crown footprint (one-sided): a dense
        # broadleaf crown holds 3-8; a young nursery tree is see-through.
        lai=rng.uniform(4.5, 4.9) if young else rng.uniform(7.2, 7.9),
    )


class Tree:
    """A graph of nodes: position, parent, kind (0 trunk, 1 scaffold, 2 grown)."""

    def __init__(self):
        self.pos, self.parent, self.kind, self.frozen = [], [], [], []

    def add(self, p, parent, kind, frozen=False):
        self.pos.append(np.asarray(p, float))
        self.parent.append(parent)
        self.kind.append(kind)
        self.frozen.append(frozen)
        return len(self.pos) - 1

    def path(self, start, points, kind, step=.16, frozen_below=-1e9):
        """Resample a polyline to about `step` and hang it from `start`."""
        pts = np.asarray(points, float)
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        s = np.r_[0, np.cumsum(seg)]
        n = max(2, int(np.ceil(s[-1] / step)) + 1)
        t = np.linspace(0, s[-1], n)
        res = np.stack([np.interp(t, s, pts[:, k]) for k in range(3)], 1)
        ids, prev = [], start
        for i, p in enumerate(res):
            if i == 0 and start is not None:
                continue
            prev = self.add(p, prev, kind, p[2] < frozen_below)
            ids.append(prev)
        return ids


def bend(rng, a, b, lift, wobble, n=9):
    """A limb from a to b that bows upward and wanders a little."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    L = np.linalg.norm(d)
    side = unit(np.cross(d, UP) + 1e-9)
    t = np.linspace(0, 1, n)
    ph = rng.uniform(0, 2 * pi, 2)
    pts = (a + t[:, None] * d
           - UP * lift * L * np.sin(pi * t)[:, None] * .5 * (1 - t)[:, None]
           + side * (wobble * L * np.sin(2.3 * pi * t + ph[0]) * np.sin(pi * t))[:, None]
           + UP * (wobble * .6 * L * np.sin(3.1 * pi * t + ph[1]) * np.sin(pi * t))[:, None])
    return pts


def crown_domes(spec, rng, trunk_point, clear):
    """An established crown: billows the size of whole limbs, laid over
    the crown's oval (none under its lifted base), each to be held up by
    its own limb, with gaps between them into the interior."""
    H, W, base = spec['height'], spec['width'], spec['crown_base']
    R = W / 2
    ch = H - base
    K = int(np.clip(round(1.1 * R * ch), 7, 16))
    M = int(np.ceil(K / .9)) + 1
    i = np.arange(M) + .5
    uz = 1 - 2 * i / M
    ring = np.sqrt(1 - uz ** 2)
    th = pi * (1 + 5 ** .5) * i + rng.uniform(0, 2 * pi)
    dirs = np.c_[ring * np.cos(th), ring * np.sin(th), uz][uz > -.85][:K]
    centre = trunk_point(base) + UP * ch * .45
    lobes = []
    for u in dirs:
        f = rng.uniform(.55, .75)
        # Domes low on the crown sit further in, so its underside rounds
        # up toward the edge.
        g = f * (1 + 1.1 * min(u[2], 0))
        c = centre + np.r_[u[0] * R * g, u[1] * R * g, u[2] * ch * (.55 if u[2] > 0 else .45) * f]
        # (A small crown's few limbs crowd closer: their domes overlap more.)
        rh = R * rng.uniform(.34, .46) * (1 - .2 * max(u[2], 0)) * (1 + .6 * max(0., 1 - R / 2.4))
        rv = rh * rng.uniform(.75, .9)
        lobes.append([c, rh, rv])
    # The crown comes down to its underside: just over the 8 ft line on a
    # residential street, over the taller clear trunk on a commercial one.
    lo = min(c[2] - rv for c, rh, rv in lobes)
    under = max(base, WALK_CLEAR) + rng.uniform(-.05, .35)
    hi = max(c[2] + rv for c, rh, rv in lobes)
    for L in lobes:
        c, rh, rv = L
        c[2] = hi - (hi - c[2]) * (hi - under) / (hi - lo)
        # Each dome's skirt hangs to its own height above the clearance
        # line, so the underside is uneven.
        c[2] = max(c[2], clear(c) + .05 + rv + .5 * rng.uniform(0, 1) ** 3)
        if spec['facade'] is not None:
            c[1] = max(c[1], -spec['facade'] + rh * .5)
    return [tuple(L) for L in lobes]


def nursery_domes(spec, rng, trunk_point, clear):
    """A nursery head: narrow, upright and deeper than wide, rounded to
    pyramidal, widest a third of the way up, from just over the 8 ft line
    to the top of the leader, built of overlapping domes round it."""
    H, R = spec['height'], spec['width'] / 2
    z0 = WALK_CLEAR + rng.uniform(0, .15)
    K = int(np.clip(round(2.6 * (H - z0)), 5, 9))
    t = (np.arange(K) + rng.uniform(.2, .8, K)) / K
    phase = rng.uniform(0, 2 * pi)
    lobes = []
    for j, tj in enumerate(t):
        w = R * sqrt(max(0., 1 - ((tj - .32) / (.68 if tj > .32 else .45)) ** 2))
        rh = max(.25, w * rng.uniform(.8, 1.))
        rv = rh * rng.uniform(.85, 1.05)
        z = z0 + tj * (H - z0)
        c = trunk_point(z) + radial(phase + j * 2.4) * w * rng.uniform(.1, .25)
        c[2] = min(max(z, clear(c) + .05 + rv), H - rv * .6)
        lobes.append((c, rh, rv))
    return lobes


def framework(spec, rng):
    """Trunk and scaffold limbs, the dome of foliage each limb ends in, and
    the old clearance cuts on the trunk."""
    tree = Tree()
    H, W, base = spec['height'], spec['width'], spec['crown_base']
    site = spec['site']
    lean = radial(spec['lean_dir']) * spec['lean']
    side = radial(spec['lean_dir'] + 1.7)

    def trunk_point(z):
        # Lean, and a sweep that starts straight at the ground.
        return (np.array([0, 0, z]) + lean * z
                + side * spec['sweep'] * (sin(z * 1.1 + spec['sweep_phase']) - sin(spec['sweep_phase'])))

    def clear(p):
        return float(clearance(site, p[:1], p[1:2])[0])

    habit = spec['habit']
    # (A nursery leader runs up through its head.)
    top = .9 if spec['young'] else {'leader': .82, 'whorl': .55, 'codominant': .5}[habit]
    fork = base + rng.uniform(.05, .3)
    if habit == 'codominant':
        # The stems part low, in plain view (above breast height, where
        # the trunk is measured).
        fork = max(1.5, min(base - .2, rng.uniform(1.5, 2.2)))
    zs = np.r_[-.35, np.arange(0, fork if habit != 'leader' else H * top, .14)]
    stem = tree.path(None, [trunk_point(z) for z in zs], 0, step=.14, frozen_below=base)
    P = lambda i: tree.pos[i]
    lobes = []

    def node_at(ids, z):
        return min(ids, key=lambda i: abs(P(i)[2] - z))

    R = W / 2
    ch = H - base
    if spec['young']:
        lobes = nursery_domes(spec, rng, trunk_point, clear)
    else:
        lobes = crown_domes(spec, rng, trunk_point, clear)

    ends = {stem[-1]}

    def limb(start, c, rh):
        """A limb from a node into a dome: it leaves the stem steeply,
        arches out over the clearance and ends inside the dome."""
        a = P(start)
        d = c - a
        az = atan2(d[1], d[0])
        # It ends low in its dome: the branches it carries grow up and out
        # from there, and its lowest shoots hang to the dome's skirt.
        end = c - unit(d) * rh * .35 - UP * rh * .3
        pts = [a]
        pa = tree.parent[start]
        if pa is not None and start in ends:
            # From the end of a stem the limb carries the stem on before it
            # turns: no stub with a limb out of its side.
            pd = unit(a - P(pa))
            if pd @ unit(d) < .5:
                a = a + pd * .45
                pts.append(a)
                d = c - a
                az = atan2(d[1], d[0])
        if np.hypot(*d[:2]) > .3:
            k = a + radial(az) * min(.45, np.hypot(*d[:2]) * .3)
            beyond = a + radial(az) * (site['free_r'] + .15)
            k[2] = max(a[2] + .3, clear(beyond) + .25)
            end[2] = max(end[2], k[2] + .25)
            pts.append(k)
        pts = np.vstack(pts[:-1] + [bend(rng, pts[-1], end, rng.uniform(-.25, 0), rng.uniform(.01, .035))])
        return tree.path(start, pts, 1)

    order = sorted(range(len(lobes)), key=lambda j: lobes[j][0][2])
    if habit == 'leader':
        # A persistent leader with its laterals rising to the domes.
        for j in order:
            c, rh, rv = lobes[j]
            hor = np.hypot(*(c[:2] - P(stem[-1])[:2]))
            z = np.clip(c[2] - hor * rng.uniform(.4, .9), fork, P(stem[-1])[2])
            limb(node_at(stem, z), c, rh)
    else:
        stems = [stem]
        if habit == 'codominant':
            k = int(rng.integers(2, 4))
            stems = []
            phase = rng.uniform(0, 2 * pi)
            for i in range(k):
                az = phase + 2 * pi * i / k + rng.uniform(-.3, .3)
                a = P(stem[-1])
                rise = H * .62 - a[2]
                # Each stem leans out 20-27 degrees, so the fork reads.
                b = a + radial(az) * min(R * .5, max(R * rng.uniform(.3, .45), rise * rng.uniform(.36, .5))) + UP * rise * rng.uniform(.85, 1.05)
                stems.append(tree.path(stem[-1], bend(rng, a, b, -.1, .02), 1))
                ends.add(stems[-1][-1])
            # Each dome hangs from the stem on its side.
            for j in order:
                c, rh, rv = lobes[j]
                s = min(stems, key=lambda s: np.hypot(*(c[:2] - P(s[-1])[:2])))
                hor = np.hypot(*(c[:2] - P(s[-1])[:2]))
                z = np.clip(c[2] - hor * rng.uniform(.5, 1.), P(s[0])[2], P(s[-1])[2])
                limb(node_at(s, z), c, rh)
        else:
            # A pseudo-whorl of scaffolds from the top of the trunk; each
            # carries the domes on its side, the first at its end, the
            # others on side limbs; the central domes on a short leader.
            k = int(rng.integers(3, 6))
            phase = rng.uniform(0, 2 * pi)
            groups = [[] for _ in range(k + 1)]
            for j in order:
                c = lobes[j][0]
                off = c[:2] - P(stem[-1])[:2]
                if np.hypot(*off) < .3 * R:
                    groups[k].append(j)
                else:
                    az = (atan2(off[1], off[0]) - phase) % (2 * pi)
                    groups[int(round(az / (2 * pi / k))) % k].append(j)
            for gi, grp in enumerate(groups):
                if not grp:
                    continue
                if len(grp) == 1:
                    limb(stem[-1], lobes[grp[0]][0], lobes[grp[0]][1])
                    continue
                # The scaffold heads for the middle of its domes and fans
                # out into them.
                a = P(stem[-1])
                m = np.mean([lobes[j][0] for j in grp], 0)
                main = limb(stem[-1], a + (m - a) * rng.uniform(.5, .65), 0.)
                for j in grp:
                    limb(main[int(len(main) * rng.uniform(.65, .99))], lobes[j][0], lobes[j][1])

    # Old clearance cuts: short stubs on the clear trunk, healed over.
    cuts = []
    for i in range(spec['cuts']):
        z = rng.uniform(.9, base - .1) if base > 1.2 else None
        if z is None:
            break
        p = trunk_point(z)
        az = rng.uniform(0, 2 * pi)
        cuts.append((p, unit(radial(az) + UP * rng.uniform(.2, .9)), rng.uniform(.25, .6)))
    return tree, cuts, stem, lobes


def envelope(spec, lobes):
    """Depth inside the crown (metres, negative outside) and an inside test.

    The crown is the union of the domes the limbs end in, each an ellipsoid
    with a gently tufted surface, so it billows limb by limb, with gaps
    between the domes."""
    C = np.array([c for c, _, _ in lobes])
    RH = np.array([r for _, r, _ in lobes])
    RV = np.array([r for _, _, r in lobes])
    w = np.random.default_rng([spec['seed'], 4])

    def waves(n, k0, k1, a0, a1):
        k = w.normal(0, 1, (n, 3))
        k = k / np.linalg.norm(k, axis=1, keepdims=True) * w.uniform(k0, k1, (n, 1))
        return k, w.uniform(0, 2 * pi, n), w.uniform(a0, a1, n)
    clump = waves(6, 1.4, 2.6, .02, .04)      # clumps of branches
    tuft = waves(9, 3., 6.5, .012, .025)      # the tufted surface

    def depth(p):
        p = np.asarray(p, float)
        out = np.empty(len(p))
        for s in range(0, len(p), 8192):
            q = p[s:s + 8192]
            d = q[:, None, :] - C[None]
            e = np.sqrt((d[..., 0] ** 2 + d[..., 1] ** 2) / RH ** 2 + d[..., 2] ** 2 / RV ** 2)
            for k, ph, amp in (clump, tuft):
                e = e - (np.sin(q @ k.T + ph) * amp).sum(1)[:, None]
            out[s:s + 8192] = ((1 - e) * np.minimum(RH, RV)).max(1)
        return out, out > 0

    lo = (C - np.c_[RH, RH, RV]).min(0)
    hi = (C + np.c_[RH, RH, RV]).max(0)
    return depth, (lo, hi)


def attractors(spec, lobes, rng, count):
    depth, (lo, hi) = envelope(spec, lobes)
    pts = []
    while sum(len(p) for p in pts) < count:
        p = rng.uniform(lo, hi, (count * 3, 3))
        dep, inside = depth(p)
        keep = inside & (p[:, 2] > spec['crown_base'] + .1)
        keep &= p[:, 2] > clearance(spec["site"], p[:, 0], p[:, 1]) + .05
        if spec['facade'] is not None:
            keep &= p[:, 1] > -spec['facade']
        # Branches gather in the outer shell; the shaded core is sparser.
        keep &= rng.random(len(p)) < np.clip(1.15 - dep / 1.2, .3, 1)
        pts.append(p[keep])
    return np.concatenate(pts)[:count]


def colonise(tree, A, rng, step=.13, influence=.95, kill=.22, iterations=160, up=.38, cone=-.1):
    P = np.array(tree.pos)
    grow = ~np.array(tree.frozen)
    nodes = list(range(len(P)))
    pos = list(P)
    alive = np.ones(len(A), bool)
    near = np.full(len(A), -1)
    near_d = np.full(len(A), np.inf)
    kids = np.zeros(len(P) + 100000, int)
    for k, par in enumerate(tree.parent):
        if par is not None:
            kids[par] += 1

    def update(ids):
        if not len(ids):
            return
        Q = np.array([pos[i] for i in ids])
        for s in range(0, len(A), 4096):
            d = np.linalg.norm(A[s:s + 4096, None, :] - Q[None], axis=2)
            j = d.argmin(1)
            dj = d[np.arange(len(j)), j]
            better = dj < near_d[s:s + 4096]
            near_d[s:s + 4096][better] = dj[better]
            near[s:s + 4096][better] = np.asarray(ids)[j[better]]

    update([i for i in nodes if grow[i]])
    for it in range(iterations):
        act = alive & (near_d < influence) & (near >= 0)
        if not act.any():
            break
        idx = near[act]
        vec = unit(A[act] - np.array([pos[i] for i in idx]))
        # A bud perceives only what lies ahead of it, not behind.
        heading = np.array([unit(pos[i] - pos[tree.parent[i]]) if tree.parent[i] is not None else UP for i in idx])
        ahead = (vec * heading).sum(1) > cone
        idx, vec = idx[ahead], vec[ahead]
        if not len(idx):
            break
        uniq, inv = np.unique(idx, return_inverse=True)
        acc = np.zeros((len(uniq), 3))
        np.add.at(acc, inv, vec)
        cnt = np.bincount(inv)
        new = []
        for u, v, c in zip(uniq, acc, cnt):
            if kids[u] >= 3:
                continue
            n = np.linalg.norm(v)
            if n / c < .12:
                continue
            par = tree.parent[u]
            prev = unit(pos[u] - pos[par]) if par is not None else UP
            d = unit(v / n + up * UP + .55 * prev + rng.normal(0, .1, 3))
            q = pos[u] + d * step
            i = tree.add(q, int(u), 2)
            pos.append(q)
            kids[u] += 1
            new.append(i)
        if not new:
            break
        Q = np.array([pos[i] for i in new])
        ai = np.flatnonzero(alive)
        for s in range(0, len(ai), 4096):
            sl = ai[s:s + 4096]
            d = np.linalg.norm(A[sl, None, :] - Q[None], axis=2).min(1)
            alive[sl[d < kill]] = False
        near_d[~alive] = np.inf
        update(new)
    return tree


def radii(tree, tip, exponent):
    n = len(tree.pos)
    par = tree.parent
    acc = np.zeros(n)
    leaf = np.ones(n, bool)
    for i in range(n):
        if par[i] is not None:
            leaf[par[i]] = False
    r = np.zeros(n)
    for i in range(n - 1, -1, -1):
        if leaf[i]:
            acc[i] += tip ** exponent
        r[i] = acc[i] ** (1 / exponent)
        if par[i] is not None:
            acc[par[i]] += acc[i]
    return r, leaf


def chains(tree, r):
    """Split the graph into branches: each continues through its thickest
    child, weighed by how straight on it goes (a limb that turns sharply
    off is a side branch, though it be thicker than the leader's tip)."""
    n = len(tree.pos)
    children = [[] for _ in range(n)]
    for i, p in enumerate(tree.parent):
        if p is not None:
            children[p].append(i)
    out = []
    starts = [0]
    while starts:
        s = starts.pop()
        path = [tree.parent[s]] if tree.parent[s] is not None else []
        i = s
        while True:
            path.append(i)
            p = tree.parent[i]
            d = unit(np.asarray(tree.pos[i]) - tree.pos[p]) if p is not None else UP
            ch = sorted(children[i], key=lambda c: -r[c] * (.5 + .5 * max(0., d @ unit(np.asarray(tree.pos[c]) - tree.pos[i]))))
            if not ch:
                break
            starts.extend(ch[1:])
            i = ch[0]
        out.append(path)
    return out, children


def tube_radii(g, path):
    """Radii along one chain as model.py sweeps it. A side branch starts
    at its own girth (its collar is added there). Where a chain passes a
    fork into its thickest child, the parent hands its girth on: it tapers
    into the child's over a few of its radii instead of stepping down, so
    a trunk does not end in a cap with its limbs out of the shoulders."""
    P, r, par = g['P'], g['r'], g['parent']
    ids = list(path)
    rad = r[ids].astype(float)
    if len(ids) > 1 and par[ids[1]] == ids[0] and par[ids[-1]] >= 0:
        rad[0] = rad[1]
    seg = np.linalg.norm(np.diff(P[ids], axis=0), axis=1)
    for k in range(1, len(rad)):
        rad[k] = max(rad[k], rad[k - 1] * np.exp(-seg[k - 1] / (HANDOFF * rad[k - 1])))
    return rad


def swept_radii(g):
    """Each node's radius as the tubes are swept (tube_radii), and the
    radius each segment starts at: its parent's on the chain it
    continues, its own where a side branch leaves."""
    par = g['parent']
    node = g['r'].astype(float).copy()
    start = node.copy()
    for path in g['paths']:
        ids = list(path)
        if len(ids) < 2:
            continue
        rad = tube_radii(g, ids)
        for k in range(1, len(ids)):
            node[ids[k]] = rad[k]
            start[ids[k]] = rad[k - 1]
    return node, start


def bark_lift(r, rough):
    """Outward offset of the bark relief's crests on wood of radius r (m)
    where a tape rests, for a given share of rough outer bark; it follows
    surface.relief()'s amplitude and was fitted on measured trunks."""
    t = np.clip((r - .01) / .11, 0, 1)
    return .022 * t * t * (3 - 2 * t) * .63 * min(1., 2 * rough)


def trunk_swell(z, spec):
    """How much thicker the trunk is at height z than the pipe model makes
    it: it swells toward the ground below the crown; a nursery stem
    tapers markedly over its whole clear length."""
    base = spec['crown_base']
    if spec['young']:
        return 1 + .3 * np.clip((base - z) / base, 0, 1)
    return 1 + .1 * np.clip((base - z) / 2, 0, 1)


def footprint(points, cell=.25):
    """Plan area (m2) the points cover, counted on a grid."""
    return len(np.unique(np.floor(np.asarray(points)[:, :2] / cell).astype(int), axis=0)) * cell * cell


def euler(rot):
    """Rotation matrices of Blender's XYZ Euler angles, one per row."""
    x, y, z = np.asarray(rot, float).T
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    return np.stack([np.stack([cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx], -1),
                     np.stack([sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx], -1),
                     np.stack([-sy, cy * sx, cy * cx], -1)], 1)


def instances(pos, dirs, weight, rng, tips=False):
    """Which shoot prototype stands at each site, turned and scaled how:
    a shoot system for its tilt, or (tips) a single leaf whorl."""
    d = unit(dirs + UP * .35)     # fresh growth turns toward the light
    tilt = np.arccos(np.clip(d[:, 2], -1, 1))
    ti = np.abs(np.array(shoot.TILTS)[None, :] - tilt[:, None]).argmin(1)
    n = len(pos)
    if tips:
        proto = shoot.TIP_FIRST + rng.integers(0, shoot.TIP_VARIANTS, n)
    else:
        proto = ti * shoot.VARIANTS + rng.integers(0, shoot.VARIANTS, n)
    # A shoot on the side of the crown turns its leaves out to the light
    # that comes from that side: the more level the shoot, the more its
    # whorls face outward.
    face = np.hypot(d[:, 0], d[:, 1]) * rng.uniform(FACE_OUT * .6, FACE_OUT, n)
    rot = np.c_[rng.normal(0, .08, n), face + rng.normal(0, .08, n), np.arctan2(d[:, 1], d[:, 0]) + rng.normal(0, .15, n)]
    return dict(pos=np.asarray(pos, float), dir=np.asarray(dirs, float), proto=proto, rot=rot,
                scale=weight * rng.uniform(.85, 1.15, n))


def shoot_points(sites, which='all', every=1):
    """World positions of the instanced prototypes' vertices ('leaf' or
    'all'), as (points, site index) in chunks per prototype."""
    M = shoot.meshes()
    R = euler(sites['rot']) * sites['scale'][:, None, None]
    for k in np.unique(sites['proto']):
        m = M[k]
        V = m['V'] if which == 'all' else m['V'][m['leafv']]
        V = V[::every]
        idx = np.flatnonzero(sites['proto'] == k)
        for c in range(0, len(idx), 256):
            j = idx[c:c + 256]
            yield (np.einsum('nij,vj->nvi', R[j], V) + sites['pos'][j, None, :]).reshape(-1, 3), np.repeat(j, len(V))


def clear_of_traffic(site, sites):
    """Whether each instanced shoot keeps the street's clearance."""
    ok = np.ones(len(sites['pos']), bool)
    for Q, j in shoot_points(sites, 'all', 3):
        bad = Q[:, 2] < clearance(site, Q[:, 0], Q[:, 1]) + .04
        ok[np.unique(j[bad])] = False
    return ok


def thin(spec, depth, sites, fixed, rng):
    """Keep the shoot sites that give the crown its leaf area, favouring
    the outer shell over the shaded interior."""
    P = sites['pos']
    area = np.array([m['area'] for m in shoot.meshes()])[sites['proto']] * sites['scale'] ** 2
    depth = depth(P)[0]
    score = 1.6 * np.exp(-np.maximum(depth, 0) / .6) + rng.normal(0, .4, len(P))
    # Shoots crowd each other out: each further shoot in the same small
    # volume is worth less, so the foliage spreads through the crown
    # rather than clumping on a few twigs.
    cell = np.floor(P / CROWD).astype(int)
    _, cid = np.unique(cell, axis=0, return_inverse=True)
    by = np.lexsort((-score, cid.ravel()))
    rank = np.empty(len(P), int)
    start = np.r_[0, np.flatnonzero(np.diff(cid.ravel()[by])) + 1]
    rank[by] = np.arange(len(P)) - np.repeat(start, np.diff(np.r_[start, len(P)]))
    score = score - CROWD_COST * rank
    score[fixed] = np.inf
    order = np.argsort(-score)
    # Leaf area over the crown's footprint, the plan area the kept shoots
    # cover (found by a few rounds from all the sites the branches offer).
    cum = np.cumsum(area[order])
    fp = footprint(P[~fixed], .5)
    for _ in range(4):
        n = int(np.searchsorted(cum, spec['lai'] * fp)) + 1
        fp = footprint(P[order[:n]], .5)
    keep = np.zeros(len(P), bool)
    keep[order[:n]] = True
    return keep


def prune(parent, keep_node):
    """Keep the marked nodes and everything on their way to the root.
    Returns the kept node indices (parents first) and the new parent of each."""
    alive = keep_node.copy()
    for i in range(len(parent) - 1, 0, -1):
        if alive[i] and parent[i] >= 0:
            alive[parent[i]] = True
    idx = np.flatnonzero(alive)
    new = np.full(len(parent), -1)
    new[idx] = np.arange(len(idx))
    par = np.where(parent[idx] >= 0, new[np.maximum(parent[idx], 0)], -1)
    return idx, par


class Graph:
    def __init__(self, P, par):
        self.pos = list(P)
        self.parent = [None if q < 0 else int(q) for q in par]


def calibrate(spec, tree, i137):
    """Pipe-model radii with the exponent that gives the drawn DBH."""
    tip = .0042
    # The trunk swells toward the ground below the crown (applied after the
    # pipe model) and the bark relief stands on top of the wood: take both
    # off the target so a tape round the finished trunk reads the DBH.
    # model.py's out-of-round lobes and the root flare's tail add about 4 %.
    swell = trunk_swell(1.37, spec) * 1.04
    target = (spec['dbh_m'] / 2 - bark_lift(spec['dbh_m'] / 2, spec['rough'])) / swell
    lo, hi = 1.8, 3.4
    for _ in range(30):
        e = (lo + hi) / 2
        r, leaf = radii(tree, tip, e)
        if r[i137] > target:
            lo = e
        else:
            hi = e
    r, leaf = radii(tree, tip, (lo + hi) / 2)
    return r, leaf, (lo + hi) / 2


def grow(seed, dbh_in=None):
    """Everything the Blender side needs for one specimen."""
    spec = plan(seed, dbh_in)
    site = spec['site']
    rng = np.random.default_rng([seed, 2])
    tree, cuts, stem, lobes = framework(spec, rng)
    depth_of, _ = envelope(spec, lobes)
    count = int(spec['density'] * 2600 * (spec['width'] / 2) ** 2 * max(1, (spec['height'] - spec['crown_base'])) / 4)
    count = int(np.clip(count, 1200, 30000))
    A = attractors(spec, lobes, rng, count)
    # Branching as fine in a small crown as in a big one is too coarse to
    # fill it: below 7 m of spread the growth steps shrink with the crown.
    f = float(np.clip(spec['width'] / 7, .7, 1))
    colonise(tree, A, rng, step=.13 * f, influence=.95 * f, kill=.22 * f)
    temp = []
    if spec['young']:
        # Temporary branches on the nursery stem: a few short woody
        # laterals, level to ascending, each ending in a leaf whorl.
        for z in rng.uniform(.6, spec['crown_base'] - .15, int(rng.integers(4, 11))):
            j = min(stem, key=lambda k: abs(tree.pos[k][2] - z))
            a = tree.pos[j]
            d = unit(radial(rng.uniform(0, 2 * pi)) + UP * rng.uniform(.1, .8))
            L = rng.uniform(.2, .45)
            ids = tree.path(j, [a, a + d * L * .5 + UP * .015, a + d * L], 2, step=.1)
            temp.append(ids[-1])

    P = np.array(tree.pos)
    par = np.array([-1 if p is None else p for p in tree.parent])
    kind = np.array(tree.kind)
    i137 = min(stem, key=lambda k: abs(P[k][2] - 1.37))
    r, leaf, _ = calibrate(spec, tree, i137)
    paths, children = chains(tree, r)
    main = np.full(len(P), -1)
    for path in paths:
        for a, b in zip(path[:-1], path[1:]):
            if tree.parent[b] == a:
                main[a] = b
    for _ in range(3):
        Q = P.copy()
        m = (kind == 2) & (main >= 0) & (par >= 0)
        Q[m] = .5 * P[m] + .25 * (P[par[m]] + P[main[m]])
        P = Q

    # Shoot systems at the branch tips and along the thin outer branches.
    pos, dirs, weight, owner = [], [], [], []
    for i in np.flatnonzero(leaf):
        if i in temp:
            continue
        p = par[i]
        pos.append(P[i]); dirs.append(unit(P[i] - P[p]) if p >= 0 else UP); weight.append(1.); owner.append(i)
    depth = depth_of(P)[0]
    for i in range(len(P)):
        if kind[i] == 2 and not leaf[i] and r[i] < .025 and -.3 < depth[i] < 1.6:
            p = par[i]
            d = unit(P[i] - P[p]) if p >= 0 else UP
            side = unit(np.cross(d, rng.normal(size=3)))
            for sgn in (1, -1):     # a pair, on either side of the branch
                pos.append(P[i]); dirs.append(unit(d + sgn * side * rng.uniform(.8, 1.4) + UP * .3))
                weight.append(rng.uniform(.8, .95)); owner.append(i)
    sites = instances(np.array(pos), np.array(dirs), np.array(weight), rng)
    fixed = np.zeros(len(pos), bool)
    if temp:
        tip = instances(P[temp], unit(P[temp] - P[par[temp]]), rng.uniform(.9, 1.1, len(temp)), rng, tips=True)
        sites = {k: np.concatenate([sites[k], tip[k]]) for k in sites}
        owner += temp
        fixed = np.r_[fixed, np.ones(len(temp), bool)]
    owner = np.array(owner)
    candidates = len(owner)
    ok = clear_of_traffic(site, sites)
    keep = np.zeros(candidates, bool)
    keep[ok] = thin(spec, depth_of, {k: v[ok] for k, v in sites.items()}, fixed[ok], rng)

    # Wood that would hang into the clearance is cut off with all it bears.
    cut = np.zeros(len(P), bool)
    pp = np.maximum(par, 0)
    for t in np.linspace(0, 1, 9)[1:]:
        q = P[pp] + (P - P[pp]) * t
        clr = clearance(site, q[:, 0], q[:, 1])
        cut |= (par >= 0) & (clr > 0) & (q[:, 2] - (r[pp] * (1 - t) + r * t) < clr)
    for i in range(1, len(P)):
        cut[i] |= cut[par[i]] if par[i] >= 0 else False
    keep &= ~cut[owner]
    sites = {k: v[keep] for k, v in sites.items()}
    # Limbs and twigs that hold no foliage are gone; the clear stem stays.
    holds = np.zeros(len(P), bool)
    holds[owner[keep]] = True
    holds |= (kind == 0) & (P[:, 2] < spec['crown_base'])
    idx, par = prune(par, holds & ~cut)
    new = np.full(len(P), -1)
    new[idx] = np.arange(len(idx))
    P, kind = P[idx], kind[idx]
    sites['node'] = new[owner[keep]]     # the branch node each shoot stands on
    graph = Graph(P, par)
    r, leaf, exponent = calibrate(spec, graph, int(new[i137]))
    t = kind == 0
    r[t] *= trunk_swell(P[t, 2], spec)
    paths, children = chains(graph, r)

    # Height and spread as built (the plan's are targets for the limbs).
    Q = np.concatenate([q for q, _ in shoot_points(sites, 'leaf', 9)])
    spec['planned'] = dict(height=spec['height'], width=spec['width'])
    spec['height'] = float(Q[:, 2].max())
    spec['width'] = float(max(np.ptp(Q[:, 0]), np.ptp(Q[:, 1])))
    stats = dict(spec)
    stats.update(nodes=len(P), tips=int(leaf.sum()), sites=int(keep.sum()), candidate_sites=candidates,
                 attractors=len(A), lobes=len(lobes), exponent=round(exponent, 3),
                 height=round(spec['height'], 2), width=round(spec['width'], 2),
                 crown_base=round(spec['crown_base'], 2))
    return dict(spec=spec, P=P, parent=par, r=r, kind=kind, paths=paths, sites=sites,
                cuts=cuts, stats=stats)


if __name__ == '__main__':
    import sys, time
    for s in map(int, sys.argv[1:]):
        t = time.time()
        g = grow(s)
        print(s, {k: (round(v, 3) if isinstance(v, float) else v) for k, v in g['stats'].items()},
              round(time.time() - t, 1), 's')
