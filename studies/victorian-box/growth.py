"""Victorian box (Pittosporum undulatum) skeleton, as grown on San Francisco streets.

Pure NumPy, no Blender. Coordinates in metres, Z up, the stem base at the
origin. The street (curb) lies towards -Y, the building line towards +Y.

Biology the generator follows
-----------------------------
Pittosporum undulatum grows by Leeuwenberg's architectural model: every
shoot ends in a terminal flower cluster and a pseudo-whorl of leaves, and
growth continues sympodially from two to four (sometimes five) equivalent
buds just below it. Repeated forking builds a dense dome of many lumps, each
lump a fan of shoots ending in leaf rosettes, with bare grey wood inside.
Leaves live two to three years, so the last few nodes of each fan carry
older, sparser rosettes. In San Francisco nearly nine in ten of these trees
grow in curb-side sidewalk cutouts maintained by Public Works: the crown
is kept 8 ft above the sidewalk and parking lane and 14 ft above the travel
lane, the stem carries the pruning wounds, and the crown is kept off the
building side.

The trunk diameter comes from the San Francisco Street Tree List (DBH
percentiles 10/25/50/75/90 = 3/6/9/12/16 in). Wood radii follow the pipe
model, with the exponent solved so the stem matches that DBH.
"""
from dataclasses import dataclass, field
from math import cos, sin, pi, radians
import numpy as np

UP = np.array([0., 0., 1.])
# San Francisco DBH quantiles for this species, inches (p05 ... p99).
DBH_Q = np.array([.05, .10, .25, .50, .75, .90, .95, .99])
DBH_IN = np.array([3., 3., 6., 9., 12., 16., 18., 30.])
TIP_RADIUS = .0024   # current-season shoot under a rosette, m
# Clearance over the right of way (the rule every species follows): 8 ft over
# the sidewalk and parking lane, 14 ft over the travel lane, which starts
# 2.4 m out from the curb. Wood may stand lower only inside the tree well's
# column round the stem.
CURB_Y = -.75
CLEAR_WALK, CLEAR_LANE, LANE_FROM_CURB = 2.44, 4.27, 2.4
WELL_COLUMN = .45


def clearance(p):
    """Lowest height wood or leaves may reach over the points p (n x 3)."""
    p = np.atleast_2d(p)
    return np.where(p[:, 1] < CURB_Y - LANE_FROM_CURB, CLEAR_LANE, CLEAR_WALK)


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def perpendicular(d):
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    return unit(np.cross(d, a))


def rotate(v, axis, angle):
    """Rodrigues rotation of v about a unit axis."""
    return v*cos(angle) + np.cross(axis, v)*sin(angle) + axis*np.dot(axis, v)*(1-cos(angle))


@dataclass
class Skeleton:
    """A tree of points. parent[i] is the point i grows from (-1 at the root)."""
    points: list = field(default_factory=list)
    parent: list = field(default_factory=list)
    kind: list = field(default_factory=list)      # 0 wood, 1 root, 2 pruning stub, 3 dead twig
    order: list = field(default_factory=list)     # sympodial order: 0 stem, 1 scaffold, ...
    branch: list = field(default_factory=list)    # polyline id for meshing
    rosettes: list = field(default_factory=list)  # (point, direction, age, fruit)
    stubs: list = field(default_factory=list)     # (point index) cut ends
    rosette_node: list = field(default_factory=list)  # skeleton point under each rosette
    n_branches: int = 0

    def add(self, p, parent, kind, order, branch):
        self.points.append(np.asarray(p, float))
        self.parent.append(parent)
        self.kind.append(kind)
        self.order.append(order)
        self.branch.append(branch)
        return len(self.points) - 1

    def new_branch(self):
        self.n_branches += 1
        return self.n_branches - 1


class Crown:
    """The lobed dome the shoots grow towards. rho is 1 on its surface.

    A Victorian box crown is a cauliflower of rounded lumps, one or more per
    major limb, sometimes with a vigorous shoot standing above the rest. Its
    underside is an inverted bowl: the skirt hangs lower at the rim than
    over the stem, where the inner shoots have died back in the shade. A
    building-side cut leaves a flat wall of foliage."""

    def __init__(self, rng, base, top, rx, ry, offset, bulges, ripples, lift, wall, bays=()):
        self.cz = base + .36*(top-base)
        self.rz_top = top - self.cz
        self.rz_bot = self.cz - base
        self.rx, self.ry, self.off = rx, ry, np.asarray(offset, float)
        self.bulges = bulges          # (direction, amplitude, angular width)
        self.bays = bays              # recesses between the lumps, same form
        self.ripples = ripples        # (amplitude, frequency)
        self.phase = rng.uniform(0, 2*pi, (len(ripples), 2))
        self.dirs = unit(rng.normal(size=(len(ripples), 3)))
        self.lift = lift              # how far the underside rises over the stem
        self.wall = wall              # y of the building-side cut, or None

    def rho(self, p):
        p = np.atleast_2d(p)
        d = p - np.array([self.off[0], self.off[1], self.cz])
        h2 = (d[:, 0]/self.rx)**2 + (d[:, 1]/self.ry)**2
        dz = np.where(d[:, 2] > 0, d[:, 2], d[:, 2] - self.lift*np.clip(1 - h2, 0, 1))
        rz = np.where(dz > 0, self.rz_top, self.rz_bot)
        ez = np.where(dz > 0, 1.9, 2.4)
        r = (np.abs(d[:, 0]/self.rx)**2.05 + np.abs(d[:, 1]/self.ry)**2.05
             + np.abs(dz/rz)**ez)
        n = unit(d*np.array([1/self.rx, 1/self.ry, 1/self.rz_top]) + 1e-9)
        grow = np.ones(len(p))
        for c, amp, width in self.bulges:
            grow += amp*np.exp(-(1 - n @ c)/(width*width))
        for c, amp, width in self.bays:
            grow -= amp*np.exp(-(1 - n @ c)/(width*width))
        for (amp, freq), ph, dv in zip(self.ripples, self.phase, self.dirs):
            grow += amp*np.sin(freq*(n @ dv) + ph[0])*np.cos(.7*freq*n[:, 0]*n[:, 1] + ph[1])
        rho = r**(1/2.2)/np.maximum(grow, .3)
        if self.wall is not None:
            rho = np.maximum(rho, 1 + (p[:, 1] - self.wall)*4)
        return rho

    def reach(self, p, d, limit=12.):
        """Distance from p along d to where the ray leaves the crown.

        A ray that starts below the crown (on the cleared stem) first enters
        it; one that never enters has no room (0)."""
        ts = np.linspace(0, limit, 161)
        inside = self.rho(p + ts[:, None]*d) < 1
        first = np.flatnonzero(inside)
        if not len(first):
            return 0.
        out = np.flatnonzero(~inside[first[0]:])
        return ts[first[0] + out[0]] if len(out) else limit

    def outward(self, p):
        d = np.asarray(p, float) - np.array([self.off[0], self.off[1], self.cz])
        d[2] *= .35
        return unit(d + np.array([0, 0, 1e-6]))


def sample_dbh(u):
    """Inverse of the San Francisco DBH distribution, in inches."""
    return float(np.interp(u, DBH_Q, DBH_IN))


def victorian_box(seed):
    rng = np.random.default_rng(seed)
    pick = rng.uniform
    sk = Skeleton()

    # ---- Size and form, drawn per seed -------------------------------------
    # p15..p97 of the street population: saplings tied to stakes are left out.
    dbh_in = sample_dbh(pick(.15, .97)) * pick(.92, 1.08)
    dbh = dbh_in * .0254
    height = (1.5 + 7.2*(1-np.exp(-dbh_in/10.))) * pick(.9, 1.1)
    # Crown width follows the trunk: about 20-26 times the DBH once the
    # bulges are on (open-grown street trees), so a young tree has a young crown.
    spread = float(np.clip(dbh*pick(15, 20), 2.2, 9.))
    vigour = pick(.85, 1.15)
    clear = CLEAR_WALK + pick(0, .35)                        # crown base, drawn from 8 ft up
    fork = clear + pick(-.1, .3)
    form = rng.choice(['single', 'codominant', 'shrubby'], p=[.65, .23, .12])
    codominant = form != 'single'
    if form == 'codominant':                                # low fork into 2-3 stems
        fork = min(fork, pick(1.0, 1.6))
    elif form == 'shrubby':                                 # 3-4 stems from near the ground
        fork = pick(.7, 1.0)
    # Many trees lean and wander: a few degrees for most, up to 14 for some.
    lean_dir = pick(0, 2*pi)
    lean = radians(pick(0, 5) if rng.random() < .6 else pick(5, 14))
    wobble = pick(.02, .09)
    # Building shade and Public Works clearance push the crown towards the street.
    street_push = pick(0, .22)*spread
    rx, ry = spread/2*pick(.82, 1.18), spread/2*pick(.78, 1.)
    oy = -street_push*.5
    lean_v = np.array([cos(lean_dir), sin(lean_dir), 0])*np.tan(lean)
    # Lumps of the cauliflower: several broad ones round the sides and top.
    bulges = []
    for _ in range(int(rng.integers(6, 12))):
        az, el = pick(0, 2*pi), pick(-.2, 1.1)
        c = np.array([cos(az)*cos(el), sin(az)*cos(el), sin(el)])
        bulges.append((c, pick(.1, .24), pick(.24, .42)))
    # Now and then one vigorous shoot system stands above the dome.
    emergent = int(rng.choice([0, 0, 1, 1, 2]))
    for _ in range(emergent):
        az = pick(0, 2*pi)
        c = unit(np.array([cos(az)*.35, sin(az)*.35, 1.]))
        bulges.append((c, pick(.14, .26), pick(.16, .24)))
    # Bays between the lumps: deep recesses that break the dome into billows.
    bays = []
    for _ in range(int(rng.integers(2, 5))):
        az, el = pick(0, 2*pi), pick(-.3, .7)
        bays.append((np.array([cos(az)*cos(el), sin(az)*cos(el), sin(el)]), pick(.22, .4), pick(.22, .36)))
    wall = oy + ry*pick(.45, .8) if rng.random() < .45 else None
    # The crown sits over the lean, and lopsided: one side reaches further.
    off = lean_v[:2]*height*.55 + pick(-.18, .18, 2)*spread*np.array([1., .4])
    # The envelope starts under the line so the outer sprays hang down to it;
    # the targets and the clearance pruning keep everything above it.
    crown = Crown(rng, base=clear - pick(.25, .55), top=height,
                  rx=rx, ry=ry, offset=(off[0], oy + off[1]), bulges=bulges,
                  ripples=[(pick(.03, .06), pick(4, 8)) for _ in range(3)],
                  lift=pick(.5, 1.)*(height-clear)*.5, wall=wall, bays=bays)

    # ---- Stem ----------------------------------------------------------------
    wob = pick(0, 2*pi, 2)
    zs = np.r_[np.linspace(-.18, .5, 6), np.linspace(.62, fork, max(4, int(fork/.18)))]
    stem_branch = sk.new_branch()
    prev = -1
    for z in zs:
        off = lean_v*max(z, 0) + wobble*np.array([sin(2.1*z+wob[0]), cos(1.7*z+wob[1]), 0])*min(1, max(z, 0))
        prev = sk.add((off[0], off[1], z), prev, 0, 0, stem_branch)
    stem_top = prev

    # ---- Sympodial growth ----------------------------------------------------
    def module(start, d, length, order, branch, droop):
        """One growth unit: a gently curving shoot. Returns its last point."""
        steps = max(2, int(np.ceil(length/.09)))
        h = length/steps
        p = sk.points[start].copy()
        prev = start
        bend = perpendicular(d)*pick(-.25, .25) + rng.normal(0, .08, 3)
        for k in range(steps):
            # Young shoots are orthotropic; long older units sag outward a little.
            d = unit(d + h*(.35*UP*(1-droop) - droop*.55*UP + bend*.6))
            p = p + d*h
            prev = sk.add(p, prev, 0, order, branch)
        return prev, d

    def fan(node, d, order, branch, depth, length):
        """Terminal shoot system: the last few flushes, ending in leaf rosettes."""
        if depth == 0:
            fruit = rng.random() < fruiting
            sk.rosettes.append((sk.points[node].copy(), d.copy(), 0, fruit))
            sk.rosette_node.append(node)
            return
        # Older leaves persist on the node below a young whorl.
        if depth <= 2 and rng.random() < .45:
            sk.rosettes.append((sk.points[node].copy(), d.copy(), 3-depth, False))
            sk.rosette_node.append(node)
        k = rng.choice([2, 3, 4], p=[.5, .38, .12])
        out = crown.outward(sk.points[node])
        phase = pick(0, 2*pi)
        for j in range(k):
            a = phase + 2*pi*j/k + pick(-.4, .4)
            spread_angle = radians(pick(24, 48))
            axis = unit(np.cos(a)*perpendicular(d) + np.sin(a)*np.cross(d, perpendicular(d)))
            c = unit(rotate(d, axis, spread_angle) + .5*out + .25*UP)
            L = length*pick(.75, 1.15)
            b = branch if j == 0 else sk.new_branch()
            end, cd = module(node, c, L, order+1, b, droop=.1)
            fan(end, cd, order+1, b, depth-1, length*pick(.7, .92))

    def steer(start, d, target, length, order, branch):
        """A growth unit that turns towards its target as it extends."""
        steps = max(2, int(np.ceil(length/.08)))
        h = length/steps
        p = sk.points[start].copy()
        prev = start
        sinuous = order <= 2
        wander = rng.normal(0, .12 if sinuous else .05, 3)
        for k in range(steps):
            want = unit(target - p)
            d = unit(d + (.14 if sinuous else .22)*(want - d) + h*(.25*UP + wander)
                     + rng.normal(0, .045 if sinuous else .02, 3))
            p = p + d*h
            prev = sk.add(p, prev, 0, order, branch)
        return prev, d

    def dead_twig(node, d, order):
        a = pick(0, 2*pi)
        axis = unit(np.cos(a)*perpendicular(d) + np.sin(a)*np.cross(d, perpendicular(d)))
        c = unit(rotate(d, axis, radians(pick(35, 75))))
        b = sk.new_branch()
        q = node
        for t in range(int(rng.integers(2, 6))):
            q = sk.add(sk.points[q] + c*pick(.05, .09), q, 3, order+1, b)
            c = unit(c + rng.normal(0, .3, 3) - .1*UP)

    def groups(p, T, k):
        """Spherical k-means of target directions seen from p."""
        V = unit(T - p)
        k = min(k, len(T))
        C = V[rng.choice(len(T), k, replace=False)]
        for _ in range(8):
            lab = np.argmax(V @ C.T, axis=1)
            C = np.array([unit(V[lab == j].mean(0)) if np.any(lab == j) else C[j] for j in range(k)])
        lab = np.argmax(V @ C.T, axis=1)
        return [T[lab == j] for j in range(k) if np.any(lab == j)]

    def split(node, d, T, order, branch):
        """Sympodial fork: the shoot ends, two to four buds share its targets."""
        p = sk.points[node]
        if len(T) == 1:
            t = T[0]
            n = unit(crown.outward(t) + .55*UP)
            stop = t - n*pick(.1, .22)
            dist = np.linalg.norm(stop - p)
            end, d = (steer(node, d, stop, dist, order, branch) if dist > .12 else (node, d))
            fan(end, unit(d + 1.2*n), order, branch, int(rng.choice([2, 2, 3])), pick(.07, .13)*vigour)
            return
        c = T.mean(0)
        v = c - p
        L = float(np.clip(pick(.35, .6)*np.linalg.norm(v), .18, 1.5))
        end, d = steer(node, d, c, L, order, branch)
        G = groups(sk.points[end], T, int(rng.choice([2, 3, 3, 4], p=[.36, .38, .14, .12])))
        # The bud best aligned with the old heading carries the branch on.
        G.sort(key=lambda g: -np.dot(unit(g.mean(0) - sk.points[end]), d))
        for j, g in enumerate(G):
            w = unit(g.mean(0) - sk.points[end])
            # Buds leave at 20-60 degrees; the shoot then bends towards its targets.
            ang = np.arccos(np.clip(np.dot(w, d), -1, 1))
            lim = radians(pick(20, 60))
            if ang > lim:
                axis = unit(np.cross(d, w))
                cdir = rotate(d, axis, lim)
            else:
                cdir = w
            split(end, unit(cdir), g, order+1, branch if j == 0 else sk.new_branch())
        if order >= 2 and rng.random() < .3:
            dead_twig(end, d, order)

    fruiting = pick(0, .45)  # winter capsules: some trees bear heavily, some none

    # ---- Leaf lumps spread over the crown shell ------------------------------
    # Lumps far enough apart that the outer layer has gaps (leaf area index
    # about 5-7, a dense urban evergreen), not a closed shell.
    lump = pick(.27, .35)
    # Sample the crown's whole reach: a fixed box round the plain dome cut
    # off the bulges and emergent shoots, and left the tops flat.
    centre = np.array([crown.off[0], crown.off[1], crown.cz])
    k = np.arange(800) + .5
    el, az = np.arcsin(1 - 2*k/800), pi*(1 + 5**.5)*k
    dirs = np.stack((np.cos(el)*np.cos(az), np.cos(el)*np.sin(az), np.sin(el)), 1)
    ends = centre + np.array([crown.reach(centre, d, 20.) for d in dirs])[:, None]*dirs
    lo, hi = ends.min(0) - .15, ends.max(0) + .15
    # As many candidates per cubic metre as the old 60,000 in the plain box.
    plain = 2.6*crown.rx * 2.6*crown.ry * (1.1*crown.rz_bot + 1.2*crown.rz_top)
    cand = lo + rng.random((int(60000*np.prod(hi-lo)/plain), 3))*(hi-lo)
    rho = crown.rho(cand)
    keep = (rho < 1) & (rho > .62) & (rng.random(len(cand)) < np.clip((rho-.62)/.38, 0, 1)**1.2)
    under = np.clip((crown.cz - cand[:, 2])/max(crown.rz_bot, .1), 0, 1)
    inner = np.clip(1 - np.hypot((cand[:, 0]-crown.off[0])/crown.rx, (cand[:, 1]-crown.off[1])/crown.ry), 0, 1)
    keep &= rng.random(len(cand)) > .85*under*inner**.5
    keep &= cand[:, 2] > clearance(cand) + .2
    cand = cand[keep]
    cell = {}
    targets = []
    for q in cand:
        key = tuple((q // lump).astype(int))
        near = [t for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)
                for t in cell.get((key[0]+dx, key[1]+dy, key[2]+dz), [])]
        if all(np.sum((t-q)**2) > lump*lump for t in near):
            cell.setdefault(key, []).append(q)
            targets.append(q)
    targets = np.array(targets)

    if form == 'shrubby':
        stems = int(rng.choice([3, 4], p=[.6, .4]))
    elif codominant:
        stems = int(rng.choice([2, 3], p=[.65, .35]))
    else:
        stems = 1
    scaffolds = int(rng.choice([3, 4, 4, 5, 5, 6]))
    top = sk.points[stem_top]
    if stems == 1:
        # The whorl at the top of the cleared stem becomes the scaffold limbs.
        G = groups(top, targets, scaffolds)
    else:
        G = groups(top, targets, stems)
    for j, g in enumerate(G):
        w = unit(g.mean(0) - top)
        # Scaffolds leave the stem steeply, then open out (vase form).
        cdir = unit(w + UP*pick(.6, 1.2))
        if stems > 1:
            br = stem_branch if j == 0 else sk.new_branch()
            # Below 8 ft the stems of a low fork rise steeply inside the tree
            # well's column, then spread.
            p0 = sk.points[stem_top]
            rise = max(clear + .1 - p0[2], 0.)
            wh = unit(np.array([w[0], w[1], 0.]) + 1e-9)
            mid = p0 + lean_v*rise + wh*min(.28, .25*rise) + UP*rise
            q = stem_top
            steps = max(2, int(np.ceil(np.linalg.norm(mid - p0)/.08)))
            for t in np.linspace(0, 1, steps + 1)[1:]:
                q = sk.add(p0 + (mid - p0)*t, q, 0, 1, br)
            end, dd = steer(q, unit(mid - p0 + 1e-9), g.mean(0), pick(.7, 1.3), 1, br)
            for i, h in enumerate(groups(sk.points[end], g, int(rng.choice([2, 3, 3, 4])))):
                split(end, unit(dd + .5*unit(h.mean(0) - sk.points[end])), h, 2, br if i == 0 else sk.new_branch())
        else:
            split(stem_top, cdir, g, 1, stem_branch if j == 0 else sk.new_branch())

    # ---- Pruning history on the cleared stem ---------------------------------
    n_cuts = int(rng.integers(1, 5)) if fork > 1.2 else int(rng.integers(0, 2))
    stem_pts = [i for i in range(len(sk.points)) if sk.branch[i] == stem_branch and .7 < sk.points[i][2] < fork - .15]
    for _ in range(n_cuts):
        if not stem_pts:
            break
        i = int(rng.choice(stem_pts))
        az = pick(0, 2*pi)
        d = unit(np.array([cos(az), sin(az), pick(.3, .9)]))
        b = sk.new_branch()
        q = sk.add(sk.points[i] + d*.03, i, 2, 1, b)
        q = sk.add(sk.points[q] + d*pick(.03, .08), q, 2, 1, b)
        sk.stubs.append(q)

    # ---- Root flare: buttresses that dive under the soil of the tree well ----
    roots = int(rng.integers(4, 7))
    rph = pick(0, 2*pi)
    base = [i for i in range(len(sk.points)) if sk.branch[i] == stem_branch][3]
    for j in range(roots):
        az = rph + 2*pi*j/roots + pick(-.3, .3)
        out = np.array([cos(az), sin(az), 0.])
        b = sk.new_branch()
        q = base
        L = pick(.18, .32)*(.5 + 2.4*dbh)
        z0 = sk.points[base][2]
        for t in np.linspace(.25, 1, 4):
            q = sk.add(out*L*t + UP*(z0*(1-t)**1.5 - .1*t**1.3), q, 1, 1, b)

    pruned = prune_clearance(sk, lean_v)
    return finish(sk, rng, dict(seed=seed, dbh_in=round(dbh_in, 1), height_m=round(height, 2),
                                spread_m=round(spread, 2), clear_m=round(clear, 2), fork_m=round(fork, 2),
                                stems=stems, form=str(form), lean_deg=round(float(np.degrees(lean)), 1),
                                scaffolds=scaffolds if stems == 1 else None, crown_lumps=len(bulges), bays=len(bays),
                                emergent=emergent, building_cut=wall is not None,
                                pruning_cuts=n_cuts, roots=roots, fruiting=round(fruiting, 2),
                                lumps=len(targets), clearance_cuts=pruned), dbh)


def prune_clearance(sk, lean_v):
    """Public Works clearance pruning: cut back wood below the line outside
    the tree well's column, with everything beyond the cut, and drop leaf
    whorls whose leaves would hang below the line. Returns the cuts made."""
    P = np.array(sk.points)
    par = np.array(sk.parent)
    kind = np.array(sk.kind)
    axis = lean_v[None, :2]*np.maximum(P[:, 2:3], 0)
    outside = np.hypot(*(P[:, :2] - axis).T) > WELL_COLUMN
    low = (P[:, 2] < clearance(P) + .04) & outside & ((kind == 0) | (kind == 3))
    cut = np.zeros(len(P), bool)
    cuts = 0
    for i in range(len(P)):
        if par[i] >= 0 and cut[par[i]]:
            cut[i] = True
        elif low[i]:
            cut[i] = True
            cuts += 1
    keep = np.flatnonzero(~cut)
    new = np.full(len(P), -1)
    new[keep] = np.arange(len(keep))
    sk.points = [sk.points[i] for i in keep]
    sk.parent = [int(new[par[i]]) if par[i] >= 0 else -1 for i in keep]
    sk.kind = [sk.kind[i] for i in keep]
    sk.order = [sk.order[i] for i in keep]
    sk.branch = [sk.branch[i] for i in keep]
    sk.stubs = [int(new[i]) for i in sk.stubs if not cut[i]]
    R = np.array([p for p, *_ in sk.rosettes])
    ok = ~cut[np.array(sk.rosette_node)] & (R[:, 2] > clearance(R) + .12)
    sk.rosettes = [r for r, k in zip(sk.rosettes, ok) if k]
    sk.rosette_node = [int(new[n]) for n, k in zip(sk.rosette_node, ok) if k]
    return cuts


def finish(sk, rng, stats, dbh):
    P = np.array(sk.points)
    par = np.array(sk.parent)
    kind = np.array(sk.kind)
    n = len(P)
    children = [[] for _ in range(n)]
    for i, p in enumerate(par):
        if p >= 0:
            children[p].append(i)
    # Topological order: parents before children (points are appended that way).
    seg = np.zeros(n)
    seg[par >= 0] = np.linalg.norm(P[par >= 0] - P[par[par >= 0]], axis=1)

    # Hop depth from the root; parents come before children.
    depth = np.zeros(n, int)
    for i in range(1, n):
        depth[i] = depth[par[i]] + 1 if par[i] >= 0 else 0
    pipe_pts = kind != 1                       # roots get their size afterwards
    has_child = np.zeros(n, bool)
    has_child[par[(par >= 0) & pipe_pts]] = True
    levels = [np.flatnonzero((depth == d) & pipe_pts) for d in range(depth.max()+1)]

    def pipe(e):
        """r^e of a point is the sum over its children (Leonardo's rule).

        Tips carry a current-season shoot (dead twigs a little more); shoots
        thicken a little along their length (leaf-trace taper)."""
        acc = np.zeros(n)
        r = np.zeros(n)
        tip = np.where(kind == 0, TIP_RADIUS**e, .004**e)
        for idx in reversed(levels):
            s = np.where(has_child[idx], acc[idx] + seg[idx]*.04*TIP_RADIUS**e, tip[idx])
            r[idx] = s**(1/e)
            q = par[idx]
            ok = q >= 0
            np.add.at(acc, q[ok], s[ok])
        return r

    stem = np.flatnonzero(np.array(sk.branch) == 0)
    # DBH at 1.37 m, or just below a fork lower than that: measured on one
    # stem above a low fork, the solver made that stem as thick as the trunk
    # and blew the base up into a bulb.
    at = min(1.37, stats['fork_m'] - .12)
    breast = stem[np.argmin(np.abs(P[stem, 2] - at))]
    # The clear stem tapers about 9% per metre up to the fork; the pipe model
    # alone keeps it a column, since nothing leaves it below the crown.
    taper = np.ones(n)
    low = stem[P[stem, 2] <= stats['fork_m']]
    taper[low] = 1 + .09*np.maximum(stats['fork_m'] - P[low, 2], 0)
    lo, hi = 1.6, 3.4
    for _ in range(26):
        e = (lo+hi)/2
        if pipe(e)[breast]*taper[breast]*2 > dbh:
            lo = e
        else:
            hi = e
    r = pipe(e)*taper
    # Butt swell: the lowest metre of the stem flares into the roots.
    for i in stem:
        z = P[i, 2]
        r[i] *= 1 + .38*np.exp(-max(z, 0)/.28) + .05*np.exp(-max(z, 0)/.8)
    # Pruning stubs: the callus roll is as wide as the cut.
    for i in range(n):
        if kind[i] == 2:
            r[i] = r[par[i]] * .3 if kind[par[i]] != 2 else r[par[i]]
            r[i] = max(min(r[i], r[stem].min()*.55), .022)
    for i in range(n):
        if kind[i] == 2 and kind[par[i]] == 2:
            r[i] = r[par[i]]
        if kind[i] == 3:
            r[i] = max(.0035, .7*r[par[i]] if kind[par[i]] == 3 else .0045)
    # Roots taper from the butt into the pavement.
    for i in range(n):
        if kind[i] == 1:
            k, j = 0, i
            while kind[par[j]] == 1:
                k, j = k+1, par[j]
            r[i] = r[stem[2]]*(.5 - .085*k)
    stats['pipe_exponent'] = round(float(e), 3)
    stats['rosettes'] = len(sk.rosettes)
    # Measured, not planned: the top leaf and the widest reach of the crown.
    R = np.array([p for p, *_ in sk.rosettes])
    stats['height_m'] = round(float(R[:, 2].max()) + .1, 2)
    stats['spread_m'] = round(float(max(np.ptp(R[:, 0]), np.ptp(R[:, 1]))) + .2, 2)
    stats['points'] = n
    return dict(points=P, parent=par, radius=r, kind=kind, order=np.array(sk.order),
                branch=np.array(sk.branch), rosettes=sk.rosettes, stubs=sk.stubs, stats=stats)


if __name__ == '__main__':
    import sys
    for s in map(int, sys.argv[1:] or range(1, 11)):
        t = victorian_box(s)
        print(t['stats'])
