"""Seeded skeleton of a New Zealand Christmas tree (Metrosideros excelsa) as it
grows on San Francisco sidewalks. Pure NumPy: no Blender here.

Metres, Z up. The tree stands at the origin in a 1.2 m sidewalk cutout; the
road is toward -Y, parking lane first, travel lane from 2.4 m out from the
curb. A seed picks the size (stepping through the city's trunk-diameter
spread), the form (standard, low fork or stems from the base), the lean and
a lumpy mound envelope whose spread follows the trunk, cut flat at the
city's clearances. Stems rise inside the cutout to the clearance; scaffold
limbs spread from there; repeated decussate forking then fills the
envelope, each branch keeping within a sector of the heading it set out on,
leading shoots keeping their vigour and side shoots staying short. Gaps
left inside the crown are grown into from the nearest wood. Radii follow
the pipe model, scaled so the measured trunk diameter matches the drawn one.
"""
from dataclasses import dataclass, field
from math import cos, sin, pi, sqrt
import numpy as np

UP = np.array([0., 0., 1.])
CURB = -1.25               # the road is at y < CURB
LANE = CURB - 2.4          # the travel lane is at y < LANE; parking between
WELL = .6                  # half-width of the square sidewalk cutout
CLEAR8, CLEAR14 = 2.44, 4.27    # SF clearances: 8 ft, 14 ft


def in_bay(p, r=0.):
    """Over the cutout with room for radius r: the only place wood may be
    lower than the clearance."""
    p = np.asarray(p, float)
    return (np.abs(p[..., 0]) + r <= WELL) & (np.abs(p[..., 1]) + r <= WELL)
TIP_RADIUS = .005          # where a leafy shoot cluster takes over
STEP = .14                  # node spacing along a branch (m)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def radial(a):
    return np.array([cos(a), sin(a), 0.])


@dataclass
class Tree:
    seed: int
    pos: np.ndarray            # (n,3) node positions
    parent: np.ndarray         # (n,) parent index, -1 at the root
    radius: np.ndarray         # (n,) branch radius at the node
    chains: list               # lists of node indices, each one tube
    sites: np.ndarray          # (m,3) leafy shoot clusters
    site_dir: np.ndarray       # (m,3) their axis
    site_size: np.ndarray      # (m,) scale
    site_light: np.ndarray     # (m,) 0 inner shade .. 1 outer crown
    roots: list                # aerial root strands: (k,3) polylines
    root_radius: list          # per strand radius
    stats: dict = field(default_factory=dict)


def _bezier(p0, p1, p2, n):
    t = np.linspace(0, 1, n)[:, None]
    return (1-t)**2*p0 + 2*(1-t)*t*p1 + t**2*p2


def children(par):
    ch = [[] for _ in range(len(par))]
    for i, p in enumerate(par):
        if p >= 0:
            ch[p].append(i)
    return ch


def grow(seed):
    rng = np.random.default_rng(seed)
    pick = rng.uniform

    # ---- size from the SF inventory's diameter quantiles (inches) ----
    # Consecutive seeds step through the city's spread by the golden ratio,
    # so any run of seeds is a fair sample of street sizes, young to old.
    qs = .02 + .95*((seed*.6180339887498949) % 1.)
    dbh = .0254*np.interp(qs, [0., .1, .25, .5, .75, .9, 1.], [2, 3, 6, 11, 14, 18, 26])
    young = dbh < .1            # a staked nursery standard on a clear stem
    clear = CLEAR8 + pick(.02, .12)
    road_clear = CLEAR14 + pick(.05, .4)
    height = (3. + 12.5*dbh**.8)*pick(.92, 1.08)
    if young:
        height = max(height, clear + pick(1.5, 2.))
    form = 'standard' if young else str(rng.choice(['standard', 'low', 'multi'], p=[.36, .34, .30]))
    # The crown's spread follows the trunk: SF trees carry about 18 times
    # their trunk diameter in crown width, young ones up to half again more.
    spread = dbh*(19.5 + 8.*np.clip((.3 - dbh)/.22, 0, 1))*pick(.9, 1.1)*(1.06 if form == 'low' else 1.)
    width = (spread - .7)/1.16      # the envelope; shoots and lobes reach past it
    if form == 'low':
        height *= pick(.85, .95)
    # Street trees lean toward the road and the light, some steeply; the
    # trunk may lean out over the curb strip, not over the walk.
    lean_dir = -pi/2 + pick(-.45, .45)
    lean = np.radians(pick(0., 3.) if young else 20*pick(0, 1)**1.4)
    lean_v = radial(lean_dir)*sin(lean)
    sz = float(np.clip(width/8, .3, 1.2))       # internodes scale with the crown

    # City clearance pruning: 8 ft over the sidewalk and the parking lane,
    # 14 ft over the travel lane. Crews cut a little above the minimum.
    def floor_at(p):
        return np.where(p[..., 1] < LANE, road_clear, clear)

    def leaf_floor(p):
        # a shoot's leaves reach about 45 cm round it
        return np.maximum(floor_at(p), floor_at(p - np.array([0., .45, 0.])))

    # ---- dome envelope: a full mound with a flat, pruned underside ----
    shift = lean_v*height*.45 + radial(pick(0, 2*pi))*width*pick(0, .06)
    # Widest low down and cut flat at the clearance: the underside is the
    # crews' cut, nearly as wide as the crown.
    zc = clear + (height - clear)*pick(.14, .26)
    az_lo = (zc - clear)/pick(.42, .58)
    az_hi = height - zc
    c = np.array([shift[0], shift[1], zc])
    ax = np.array([width/2, width/2*pick(.85, 1.05), az_hi])
    yaw = pick(0, pi)
    rot = np.array([[cos(yaw), -sin(yaw), 0], [sin(yaw), cos(yaw), 0], [0, 0, 1]])
    PW = 2.4

    def env(p):
        loc = (p - c)@rot
        az = np.where(loc[..., 2] > 0, az_hi, az_lo)
        return ((np.abs(loc[..., 0])/ax[0])**PW + (np.abs(loc[..., 1])/ax[1])**PW
                + (np.abs(loc[..., 2])/az)**PW)**(1/PW)

    nlobes = int(rng.integers(7, 15))
    lobes = []
    for i in range(nlobes):
        az_ = 2*pi*(i + pick(-.35, .35))/nlobes
        el = pick(-.15, 1.25)
        d = np.array([cos(az_)*cos(el), sin(az_)*cos(el), sin(el)])
        lobes.append((c + rot@(ax*np.array([1, 1, 1 if el > 0 else az_lo/az_hi])*d)*.8, width/2*pick(.28, .42)))
    lc = np.array([l[0] for l in lobes]); lr = np.array([l[1] for l in lobes])

    def inside(p):
        s = env(p)
        inl = (np.linalg.norm(p[:, None, :] - lc[None], axis=-1) < lr[None]).any(1)
        ok = (s < .9) | inl
        return ok & (p[:, 2] > floor_at(p) + .08), s

    lo = c - np.r_[ax[:2], az_lo]*1.3 - .3; hi = c + ax*1.3 + .3
    # Foliage gathers in rounded masses (each fed by one branch system):
    # clumps near the envelope surface make the cumulus outline.
    p = lo + (hi - lo)*rng.random((20000, 3))
    ok, s = inside(p)
    shell = p[ok & (s > .62)]
    cr = pick(.55, .85)*(.45 + .07*width)
    centres, radii = [], []
    for q_ in shell[rng.permutation(len(shell))]:
        r_ = cr*pick(.7, 1.3)
        if all(np.linalg.norm(q_ - c_) > .95*(r_ + rc_) for c_, rc_ in zip(centres, radii)):
            centres.append(q_); radii.append(r_)
    centres = np.array(centres); radii = np.array(radii)

    # Sample the crown once on a 6 cm grid; growth queries look it up.
    gs = .06
    g0 = np.minimum(lo, centres.min(0) - radii.max()) - gs
    g1 = np.maximum(hi, centres.max(0) + radii.max()) + gs
    shape = np.ceil((g1 - g0)/gs).astype(int)
    axes = [g0[i] + gs*(np.arange(shape[i]) + .5) for i in range(3)]
    G = np.stack(np.meshgrid(*axes, indexing='ij'), -1)
    ok, s = inside(G.reshape(-1, 3))
    grid = (ok & (s < .78)).reshape(shape)
    for cc, rc in zip(centres, radii):
        a0 = np.maximum(np.floor((cc - rc - g0)/gs).astype(int), 0)
        a1 = np.minimum(np.ceil((cc + rc - g0)/gs).astype(int) + 1, shape)
        sub = G[a0[0]:a1[0], a0[1]:a1[1], a0[2]:a1[2]]
        grid[a0[0]:a1[0], a0[1]:a1[1], a0[2]:a1[2]] |= np.linalg.norm(sub - cc, axis=-1) < rc
    grid &= G[..., 2] > leaf_floor(G)

    def crown(p):
        ix = np.floor((p - g0)/gs).astype(int)
        ok = ((ix >= 0) & (ix < shape)).all(1)
        out = np.zeros(len(p), bool)
        j = ix[ok]
        out[ok] = grid[j[:, 0], j[:, 1], j[:, 2]]
        return out

    def room(p, d):
        """Run from p along d to where it leaves the crown (m); from below
        the crown this includes the way in. Zero if it never enters."""
        t = np.arange(1, 90)*.12
        q = p[None, :] + t[:, None]*d[None, :]
        inn = crown(q)
        if not inn.any():
            return 0.
        i0 = np.argmax(inn)
        after = ~inn[i0:]
        return t[i0 + np.argmax(after)] if after.any() else t[-1]

    # ---- scaffold: trunk(s) and steep scaffold limbs ----
    P = [np.array([0., 0., -.3])]; parent = [-1]; ORD = [-1]; LEAD = [False]
    cur_order = [-1]

    def add(p, par, lead=False):
        P.append(np.asarray(p, float)); parent.append(par); ORD.append(cur_order[0]); LEAD.append(lead)
        return len(P) - 1

    def path(points, start):
        # Lay a polyline as nodes no more than STEP apart.
        cur = start
        prev = P[start]
        for q in points[1:]:
            seg = np.linalg.norm(q - prev)
            k = max(1, int(np.ceil(seg/STEP)))
            for j in range(1, k+1):
                cur = add(prev + (q - prev)*j/k, cur)
            prev = q
        return cur

    wob = radial(lean_dir + pi/2)

    def stem(base_xy, tilt, top):
        zs = np.linspace(0, top, 9)
        bend = pick(-.02, .02) if young else pick(-.04, .04)    # nursery stems grow straight
        return [np.array([base_xy[0], base_xy[1], z]) + tilt*z
                + wob*bend*sin(pi*z/top)*top for z in zs]

    def aim(a, el):
        return unit(np.array([cos(a)*cos(el), sin(a)*cos(el), sin(el)]))

    def flat(v):
        h = np.array([v[0], v[1], 0.])
        n_ = np.linalg.norm(h)
        return h/n_ if n_ > 1e-6 else np.zeros(3)

    # Below the clearance, stems rise steeply inside the cutout; the
    # scaffold limbs spread from about 8 ft, a few, thick and crooked.
    rise = clear + pick(-.15, .2)
    r_est = dbh/2
    # The trunk leans inside the cutout; the crown above carries the rest.
    trunk_tilt = lean_v*min(1., (WELL - .1 - 1.3*r_est)/max(rise*sin(lean), 1e-6))

    def riser(start, a, off, top, r):
        """A stem from `start` up to `top`, ending `off` m out along a, kept
        inside the cutout with room for its radius r."""
        p0 = P[start]
        end_xy = p0[:2] + trunk_tilt[:2]*(top - p0[2]) + radial(a)[:2]*off
        lim = WELL - r - .03
        end_xy = np.clip(end_xy, [-lim, CURB + r + .03], [lim, lim])
        zs = np.linspace(p0[2], top, 8)
        t = (zs - p0[2])/(top - p0[2])
        bend = pick(-.04, .04)
        pts = [np.array([*(p0[:2] + (end_xy - p0[:2])*t_**1.3 + wob[:2]*bend*sin(pi*t_)), z_])
               for t_, z_ in zip(t, zs)]
        return path(pts, start)

    apices = []      # (node, direction)
    if form == 'multi':
        # Several stems from the base, fanning along the sidewalk and away
        # from the street, rising steeply through the clearance.
        nstem = int(rng.integers(2, 5))
        a0 = pick(-.35, .35)
        tops = []
        for i in range(nstem):
            a = a0 + pi*(i + pick(-.15, .15))/(nstem - 1)
            end = riser(0, a, pick(.2, .4), rise*pick(.95, 1.08), r_est/sqrt(nstem)*1.4)
            tops.append(end)
            for k in range(1 if rng.random() < .5 else 2):
                apices.append((end, aim(a + pick(-.6, .6), np.radians(pick(16, 46)))))
        # one stem carries a shoot up the middle, so the stems make one crown
        apices.append((tops[nstem//2], aim(pick(0, 2*pi), np.radians(pick(78, 88)))))
        fork = rise
        trunk_top = .6
    elif form == 'low' and not young:
        # A low fork: two or three stems from knee height, rising steeply.
        fork = pick(.5, 1.1)
        end = path([P[0]] + stem((0, 0), trunk_tilt, fork), 0)
        nstem = int(rng.integers(2, 4))
        a0 = pick(0, 2*pi)
        tops = []
        for i in range(nstem):
            a = a0 + 2*pi*(i + pick(-.15, .15))/nstem
            top = riser(end, a, pick(.18, .35), rise*pick(.95, 1.08), r_est/sqrt(nstem)*1.4)
            tops.append(top)
            for k in range(1 if rng.random() < .4 else 2):
                apices.append((top, aim(a + pick(-.6, .6), np.radians(pick(16, 46)))))
        apices.append((tops[0], aim(pick(0, 2*pi), np.radians(pick(78, 88)))))
        trunk_top = fork
    else:
        fork = clear + pick(-.25, .1) if young else rise + pick(-.35, .05)
        end = path([P[0]] + stem((0, 0), trunk_tilt, fork), 0)
        nlead = int(rng.integers(3, 5))
        a0 = pick(0, 2*pi)
        for i in range(nlead):
            a = a0 + 2*pi*(i + pick(-.2, .2))/nlead
            el = np.radians(pick(40, 60) if young else pick(12, 42))
            apices.append((end, aim(a, el)))
        if young or rng.random() < .75:
            apices.append((end, aim(pick(0, 2*pi), np.radians(pick(76, 88)))))   # a central leader
        trunk_top = fork

    # ---- repeated forking until the crown is full ----
    occ = {}

    cs = .32*float(np.clip(sz/.7, .55, 1.))     # small crowns are twiggier

    def cell(p):
        return tuple(np.floor(p/cs).astype(int))

    def crowded(p):
        return occ.get(cell(p), 0)

    def rotate(v, axis, ang):
        axis = unit(axis)
        return v*cos(ang) + np.cross(axis, v)*sin(ang) + axis*np.dot(axis, v)*(1 - cos(ang))

    # Each branch keeps a home heading, the way it set out: the shoots that
    # carry it on stay within a sector around it, so no branch comes round
    # in a hook or a coil, and none heads back in over the trunk.
    CONE = np.radians(45)

    def wrap(a):
        return (a + pi) % (2*pi) - pi

    def keep_out(v, p, home, order):
        """Turn a shoot's heading back inside its sector: within CONE of
        its home heading, never back in over the trunk, and not diving."""
        hn = np.linalg.norm(v[:2])
        if hn > .2:
            th = np.arctan2(v[1], v[0])
            if np.any(home):
                h0 = np.arctan2(home[1], home[0])
                th = h0 + np.clip(wrap(th - h0), -CONE, CONE)
            if np.linalg.norm(p[:2]) > .6:
                o = np.arctan2(p[1], p[0])
                th = o + np.clip(wrap(th - o), -np.radians(85), np.radians(85))
            v = np.array([hn*cos(th), hn*sin(th), v[2]])
        zmin = -.22 if order < 3 else -.4
        if v[2] < zmin:
            v = np.array([v[0], v[1], zmin])
            v[:2] *= sqrt(1 - zmin**2)/max(np.linalg.norm(v[:2]), 1e-9)
        return unit(v)
    # Scaffold limbs set out leaning with the tree.
    apices = [(n_, unit(d_ + 1.6*lean_v)) for n_, d_ in apices]
    # Each shoot carries a vigour: the leading shoot keeps it, side shoots
    # get less and stay short, so a few long crooked limbs carry the crown.
    queue = [(n_, d_, 0, None, flat(d_), False, 1.) for n_, d_ in apices]
    head = 0
    # Where the first growth left a gap inside the crown, a shoot from the
    # nearest wood grows into it: the crown is one closed mound.
    hv = float(np.clip(.5*sz, .35, .6))
    inner = G[grid & (env(G) < .86)]
    inner = inner[inner[:, 2] > floor_at(inner) + .25]
    vox = np.unique(np.floor(inner/hv).astype(int), axis=0)

    def gaps():
        Pn = np.array(P); On = np.array(ORD)
        have = set(map(tuple, np.floor(Pn/hv).astype(int)))
        empty = [v for v in vox if tuple(v) not in have]
        donors = np.flatnonzero((On >= 0) & (Pn[:, 2] > floor_at(Pn) + .1))
        Pa = np.array(parent)
        heading = np.zeros_like(Pn)
        heading[1:] = unit(Pn[1:] - Pn[Pa[1:]])
        if not len(donors):
            return []
        out_, taken = [], []
        for v in rng.permutation(np.array(empty).reshape(-1, 3)):
            q_ = (v + .5)*hv
            if any(np.linalg.norm(q_ - t_) < 1.6*hv for t_ in taken):
                continue
            # the nearest wood from which the gap lies outward, not back
            # in over the trunk
            vv = q_ - Pn[donors]
            dd = np.linalg.norm(vv, axis=1)
            rad_ = Pn[donors, :2] - c[:2]
            rn = np.linalg.norm(rad_, axis=1)
            outw = (rn < .6) | ((vv[:, :2]*rad_).sum(1) > -.1*rn*dd)
            # and onward from its own heading: a shoot from a tip carries on
            outw &= (vv*heading[donors]).sum(1) > .1*dd
            if not outw.any():
                continue
            dd = np.where(outw, dd, np.inf)
            k_ = donors[dd.argmin()]
            if dd.min() > 3.:
                continue
            d_ = unit(q_ - Pn[k_] + .15*UP)
            taken.append(q_)
            out_.append((int(k_), d_, max(int(On[k_]) + 1, 2), None, flat(d_), False, .45))
        return out_

    for fill_pass in range(3):
        while head < len(queue) and len(P) < 60000:
            node, d, order, plane, home, lead, vig = queue[head]; head += 1
            p = P[node].copy()
            out = p - c; out[2] = 0; out = unit(out) if np.linalg.norm(out) > .3 else np.zeros(3)
            # Upper-crown shoots turn up to the light; long low limbs bow out
            # and down under their weight, their shoots still upright.
            if order == 0:
                up = .04
            elif p[2] > zc:
                up = .1
            else:
                up = -.14*max(float(np.dot(d, out)), 0.)
            d = unit(d + up*UP + .08*out*(np.dot(d, out) > .2))
            r = room(p, d)
            # Scaffold limbs aimed past a narrow crown bend toward it.
            for _ in range(4):
                if order > 1 or r > 0:
                    break
                d = keep_out(unit(d + .5*unit(c - p)), p, home, order)
                r = room(p, d)
            if r < .2 and order > 1:
                continue
            # Internodes shorten toward the periphery: twig masses, not arcs.
            L = float(np.clip(r*pick(.22, .36)*(.55 + .45*vig), (.5 if order < 1 else .15)*sz,
                              (2.4 if order < 2 else max(1.6 - .16*(order - 2), .5))*sz))
            k = max(2, int(np.ceil(L/STEP)))
            cur_order[0] = order
            bend_axis = unit(np.cross(d, rng.normal(0, 1, 3)))
            # Limbs are crooked: a kink where each growth unit starts (the old
            # flowering tips), and a stronger bow along it.
            if order <= 2 and p[2] > clear:
                d = keep_out(unit(rotate(d, bend_axis, rng.normal(0, .3))), p, home, order)
                bend_axis = unit(np.cross(d, rng.normal(0, 1, 3)))
            bend = rng.normal(0, .3 if order <= 2 else .12)
            cur = node; ok = True
            for j in range(k):
                d = unit(rotate(d, bend_axis, bend/k) + rng.normal(0, .02, 3))
                q = p + d*L/k
                # Under the clearance wood stays over the cutout: a scaffold limb
                # climbs until it is clear; anything else is pruned there.
                r_here = r_est*.55 if order == 0 else .035 if order == 1 else .015
                if q[2] < floor_at(q) + .04 + r_here and not in_bay(q, r_here + .03):
                    if order > 0:
                        ok = False
                        break
                    d = unit(d*np.array([.15, .15, 1.]) + .6*UP)
                    q = p + d*L/k
                    if q[2] < floor_at(q) + .04 + r_here and not in_bay(q, r_here + .03):
                        ok = False
                        break
                # Below the crown, wood passes freely on its way in.
                if q[2] > floor_at(q) + .5 and not crown(q[None])[0]:
                    if order > 1:
                        ok = False      # reached the crown surface: end as a tip
                        break
                    # A scaffold limb that runs out of a narrow crown turns up
                    # and in, back into it.
                    inward = np.array([c[0] - q[0], c[1] - q[1], 0.])
                    d = keep_out(unit(d + .35*UP + .25*unit(inward)), q, home, order)
                    q = p + d*L/k
                cur = add(q, cur, lead and j == 0); p = q
                occ[cell(q)] = occ.get(cell(q), 0) + 1
            if not ok or cur == node:
                continue
            if order > 14 or vig < .1 or (order > 1 and (room(p, d) < .3 or crowded(p) > 7)):
                continue          # a tip: a leafy shoot cluster goes here
            nd = 3 if (order < 6 and vig > .5 and rng.random() < .45) else 2
            if plane is None:
                plane = unit(np.cross(d, rng.normal(0, 1, 3)))
            else:
                plane = unit(rotate(plane, d, pi/2 + rng.normal(0, .35)))
            side = unit(np.cross(d, plane))
            dom = int(rng.integers(0, nd))
            flip = 1 if rng.random() < .5 else -1     # no handedness: no helices
            for i in range(nd):
                # Low in the crown the side shoots spread wider: a full skirt.
                ang = np.radians(pick(4, 14) if i == dom else pick(24, 46) + (14 if p[2] < zc else 0))
                sgn = (1 if i % 2 == 0 else -1)*flip
                around = side*sgn if i < 2 else plane
                best, bd = None, None
                for t in range(6):
                    cand = keep_out(unit(rotate(d, unit(np.cross(d, around)), ang*(1 + .12*t))
                                         + rng.normal(0, .1 + .07*t, 3)), p, home, order)
                    score = crowded(p + cand*.45) + .5*crowded(p + cand*.9) - 3*min(room(p, cand), 1.2)
                    if best is None or score < best:
                        best, bd = score, cand
                if i == dom:
                    bd = keep_out(unit(bd + .6*d), p, home, order)   # the leading shoot holds its heading
                    h_new = home
                else:
                    h_new = flat(bd) if np.linalg.norm(bd[:2]) > .2 else home
                v_new = vig*(.97 if i == dom else pick(.4, .6))
                queue.append((cur, bd, order + 1, plane, h_new if np.any(h_new) else flat(bd), i == dom, v_new))
        if fill_pass < 2:
            queue.extend(gaps())

    pos = np.array(P); par = np.array(parent); order_of = np.array(ORD); lead_of = np.array(LEAD)
    # Clearance pruning: crews cut away every branch that carries no shoot
    # above the clearance, so no bare twigs hang below the crown.
    n = len(pos)
    kids = np.bincount(par[par >= 0], minlength=n)
    live = (kids == 0) & (pos[:, 2] > leaf_floor(pos) + .04)
    for i in range(n - 1, 0, -1):
        if live[i]:
            live[par[i]] = True
    live[0] = True
    # ... and every branch that dips under the clearance outside the cutout.
    low = (pos[:, 2] < floor_at(pos)) & ~in_bay(pos, .02)
    low[0] = False
    for i in range(1, n):
        if low[par[i]]:
            low[i] = True
    live &= ~low
    # Nursery and city pruning also take out a weak stem or leader: a few
    # live tips on a long whip among the main stems.
    tc = live & (kids == 0)
    tcount = tc.astype(float)
    for i in range(n - 1, 0, -1):
        tcount[par[i]] += tcount[i]
    junctions = {0} | {node for node, _ in apices}
    base_kids = [i for i in range(1, n) if par[i] in junctions]
    if base_kids:
        big = max(tcount[i] for i in base_kids)
        weak = [i for i in base_kids if tcount[i] < .12*big]
        drop = np.zeros(n, bool)
        for i in weak:
            drop[i] = True
        for i in range(1, n):
            if drop[par[i]]:
                drop[i] = True
        live &= ~drop
    new = np.cumsum(live) - 1
    order_of = order_of[live]; lead_of = lead_of[live]
    pos = pos[live]; par = np.where(par[live] >= 0, new[np.maximum(par[live], 0)], -1)
    n = len(pos)
    kids = np.bincount(par[par >= 0], minlength=n)
    # Persistent branchlets: short twiggy side shoots all along the inner
    # limbs, leafy in the shade, so the crown is closed from inside.
    seg = np.zeros_like(pos)
    seg[1:] = unit(pos[1:] - pos[par[1:]])
    host = np.flatnonzero((kids == 1) & (order_of >= 1) & (pos[:, 2] > floor_at(pos) + .4)
                          & (np.arange(n) > 0))
    host = host[rng.random(len(host)) < .09]
    addp, addpar = [], []
    for h in host:
        side_ = unit(np.cross(seg[h], rng.normal(0, 1, 3)))
        dd = unit(side_ + .6*UP + .3*seg[h])
        m = int(rng.integers(2, 5))
        prev = h
        for j in range(m):
            q = pos[h] + dd*STEP*.85*(j + 1) + rng.normal(0, .015, 3)
            if q[2] < floor_at(q) + .3:
                break
            addp.append(q); addpar.append(prev); prev = n + len(addp) - 1
    if addp:
        pos = np.vstack([pos, addp]); par = np.r_[par, addpar]
        order_of = np.r_[order_of, np.full(len(addp), 9)]; lead_of = np.r_[lead_of, np.zeros(len(addp), bool)]
        n = len(pos)
        kids = np.bincount(par[par >= 0], minlength=n)
    ch = children(par)
    tips = np.flatnonzero(kids == 0)

    # ---- sinuous warp: coherent, grows with height above the trunk ----
    amp = pick(.04, .1)
    ph = pick(0, 2*pi, 6); fr = pick(.7, 1.6, 6)
    w = np.clip((pos[:, 2] - clear - .3)/2.5, 0, 1)[:, None]
    x, y, z = pos.T
    disp = np.stack([np.sin(fr[0]*y + ph[0] + .8*z) + .5*np.sin(fr[3]*z + ph[3]),
                     np.sin(fr[1]*z + ph[1] + .7*x) + .5*np.sin(fr[4]*x + ph[4]),
                     .5*np.sin(fr[2]*x + ph[2] + .6*y)], 1)
    pos = pos + amp*w*disp

    # ---- the main continuation of each node, and smoothing along it ----
    # The continuation is the leading shoot where it survives, else the
    # heavy child that carries on straightest.
    tipcount = np.zeros(n)
    tipcount[tips] = 1
    for i in range(n - 1, 0, -1):
        tipcount[par[i]] += tipcount[i]
    dirs = np.zeros_like(pos)
    dirs[1:] = unit(pos[1:] - pos[par[1:]])
    main = np.full(n, -1)
    side_main = np.full(n, -1)
    best = np.zeros(n); best_side = np.zeros(n)
    heavy = np.zeros(n)
    for i in range(1, n):
        heavy[par[i]] = max(heavy[par[i]], tipcount[i])
    for i in range(1, n):
        p_ = par[i]
        if lead_of[i]:
            main[p_] = i
            continue
        # without its leading shoot an axis carries on only where a side
        # shoot runs straight on; else each side shoot starts afresh
        straight = float(np.dot(dirs[i], dirs[p_])) if p_ > 0 else 1.
        if p_ > 0 and straight < .94:
            continue
        wgt = tipcount[i]*(.25 + .75*((1 + straight)/2)**2)
        if wgt > best_side[p_]:
            best_side[p_] = wgt; side_main[p_] = i
    # A leading shoot cut back to a twig does not carry the axis (the wood
    # would step down to the twig): a straight heavy side shoot carries it
    # on, or the fork's branches all start afresh there.
    for p_ in range(n):
        m = main[p_]
        if m < 0 or tipcount[m] < .25*heavy[p_]:
            main[p_] = side_main[p_]
    idx = np.flatnonzero((par >= 0) & (main >= 0))
    idx = idx[idx > 0]
    for _ in range(4):
        target = .5*(pos[par[idx]] + pos[main[idx]])
        pos[idx] += .5*(target - pos[idx])

    # ---- chains: each follows its main continuation ----
    chains = []
    stack = [0]
    while stack:
        s = stack.pop()
        chain = [int(par[s])] if par[s] >= 0 else []
        cur = s
        while cur >= 0:
            chain.append(int(cur))
            stack.extend(c_ for c_ in ch[cur] if c_ != main[cur])
            cur = main[cur]
        chains.append(chain)

    # ---- radii: pipe model fitted to the drawn DBH ----
    # Diameter is taken at breast height, or below the fork when the tree
    # forks lower; several stems count as one of equal total cross-section.
    reach = np.zeros(n)
    seglen = np.r_[0, np.linalg.norm(pos[1:] - pos[par[1:]], axis=1)]
    for i in range(n - 1, 0, -1):
        reach[par[i]] = max(reach[par[i]], reach[i] + seglen[i])
    h_dbh = min(1.37, (.7 if form == 'multi' else .75)*fork)
    zi, zp = pos[1:, 2], pos[par[1:], 2]
    cross = np.flatnonzero((zp <= h_dbh) & (zi > h_dbh)) + 1
    # Stems taper a little all the way up to the fork, not only at it.
    taper = 1 + .05*np.clip(fork - pos[:, 2], 0, 3)

    def pipe(trunk_r):
        e = float(np.clip(np.log(tipcount[0])/np.log(trunk_r/TIP_RADIUS), 2.0, 2.9))
        r = np.maximum(trunk_r*(tipcount/tipcount[0])**(1/e)*taper, .8*TIP_RADIUS)
        # Twigs also taper with their distance to the farthest tip they feed.
        return np.minimum(r, TIP_RADIUS + .022*reach**1.15), e

    def measured(r):
        return 2*np.sqrt((r[cross]**2).sum())

    trunk_r = dbh/2
    radius, e = pipe(trunk_r)
    for _ in range(3):
        trunk_r *= dbh/measured(radius)
        radius, e = pipe(trunk_r)
    # A fork does not step the wood down at once: thickness changes smoothly
    # along each axis (no rings), and never grows toward the tips.
    kern = np.r_[1:9, 7:0:-1].astype(float); kern /= kern.sum()     # about 2 m
    for ci, chain in enumerate(chains):
        own = chain if ci == 0 else chain[1:]       # the rest start at their junction
        if len(own) < 3 or radius[own[0]] < .012:
            continue
        r = radius[own]
        rs = np.convolve(np.r_[[r[0]]*7, r, [r[-1]]*7], kern, 'valid')
        radius[own] = rs
    for i in range(1, n):
        radius[i] = min(radius[i], radius[par[i]])
    # Root flare: the trunk swells sharply into the cutout, most of it in
    # the lowest half metre.
    radius = radius*(1 + .6*np.exp(-np.maximum(pos[:, 2], 0)/.33))
    for i in range(1, n):
        radius[i] = min(radius[i], radius[par[i]])
    radius = np.maximum(radius*dbh/measured(radius), .8*TIP_RADIUS)
    dbh_measured = measured(radius)

    # ---- foliage sites ----
    loc = (pos - c)@rot
    shellv = env(pos)
    # Leafy shoots only above the pruned clearance (they hang a little).
    cand = np.flatnonzero((tipcount <= 4) & (pos[:, 2] > leaf_floor(pos) + .04))
    cand = cand[rng.random(len(cand)) < np.where(kids[cand] == 0, 1., np.where(tipcount[cand] <= 2, .55, .25))]
    # Each foliage mass is a dome: shoots face out of their own clump, and
    # those on its sunny outer surface are fuller than those underneath.
    dc = np.linalg.norm(pos[cand, None, :] - centres[None], axis=-1)/radii[None]
    k_ = dc.argmin(1)
    rel = pos[cand] - centres[k_]
    local = np.clip(np.linalg.norm(rel, axis=1)/radii[k_], 0, 1.3)
    top = .5 + .5*unit(rel)[:, 2]
    light = np.clip(.45*np.clip((shellv[cand] - .35)/.6, 0, 1) + .35*local + .3*top - .1, 0, 1)
    keep = rng.random(len(cand)) < .3 + .7*light
    cand = cand[keep]; light = light[keep]; rel = rel[keep]
    outward = unit(.6*unit(rel) + .4*unit((loc[cand]/np.r_[ax[:2], az_hi]**2)@rot.T))
    # Shoots lean out of their mass but stay upright: leaves keep their tops
    # to the sky and show their felted undersides to anyone below.
    sdir = unit(dirs[cand]*.2 + outward*.45 + UP + rng.normal(0, .15, (len(cand), 3)))
    size = pick(.85, 1.2, len(cand))*(.7 + .45*light)*float(np.clip(.75 + .05*width, .8, 1.))

    # ---- aerial roots: brooms hanging from the trunk and low limbs ----
    roots, rrad = [], []
    # Only older trees carry them: a quarter-metre trunk and up.
    if rng.random() < np.clip((dbh - .2)/.15, 0, .85):
        ok = np.flatnonzero((radius > max(.035, .25*trunk_r)) & (pos[:, 2] > floor_at(pos) + .45)
                            & (pos[:, 2] < floor_at(pos) + 2.2) & (np.abs(dirs[:, 2]) < .95))
        chosen = []
        for k in rng.permutation(ok):
            if len(chosen) >= int(rng.integers(1, 3 + 2*(dbh > .3))):
                break
            if all(np.linalg.norm(pos[k] - pos[j]) > .9 for j in chosen):
                chosen.append(k)
        for k in chosen:
            p0 = pos[k] - UP*radius[k]*.6
            # Crews trim them to the clearance, wherever they hang: 8 ft
            # over the walk and the parked cars, 14 ft over the traffic.
            reachy = p0[1] - .6
            bottom = float(max(floor_at(p0), floor_at(np.array([0., reachy, 0.])))) + pick(.03, .3)
            drop = p0[2] - bottom
            if drop < .3:
                continue
            along = flat(dirs[k]) if np.linalg.norm(dirs[k, :2]) > .2 else radial(pick(0, 2*pi))
            side = np.cross(along, UP)
            span = pick(.15, .45)
            nlock = int(rng.integers(18, 40))
            lo_ = along[None]*pick(-span, span, (nlock, 1)) + side[None]*rng.normal(0, radius[k]*.45, (nlock, 1))
            fan = unit(rng.normal(0, 1, (nlock, 3))*np.array([1, 1, 0]))*pick(.04, .22, (nlock, 1))*drop**.7
            frac = 1 - .5*rng.random(nlock)**2
            count = int(pick(500, 1100)*(.6 + dbh))
            for s_ in range(count):
                j = int(rng.integers(nlock))
                L = drop*frac[j]*(1 - .35*rng.random()**3)
                m = max(5, int(L/.06))
                t = np.linspace(0, 1, m)[:, None]
                start = p0 + lo_[j] + rng.normal(0, .012, 3)*np.array([1, 1, .3])
                end_off = fan[j] + rng.normal(0, .03, 3)*np.array([1, 1, 0])*(1 + 2*t[-1])
                wave = np.sin(t*pick(2, 6) + pick(0, 2*pi))*rng.normal(0, .012, 3)*np.array([1, 1, 0])
                strand = start - UP*L*t + end_off*t**1.6 + wave + rng.normal(0, .002, (m, 3))*t
                # cut where it would hang below the clearance it is over
                ok_ = strand[:, 2] >= floor_at(strand) + .02
                cut = int(np.argmin(ok_)) if not ok_.all() else len(strand)
                if cut < 3:
                    continue
                roots.append(strand[:cut])
                rrad.append(pick(.0008, .0018) if rng.random() < .9 else pick(.0025, .005))

    sides_y = pos[cand, 1] >= CURB
    stats = dict(seed=int(seed), form=form, young=bool(young), size_quantile=round(float(qs), 3),
                 dbh_cm=round(float(dbh_measured)*100, 1),
                 dbh_height_m=round(float(h_dbh), 2), stems_at_dbh=int(len(cross)),
                 height_m=round(float(pos[:, 2].max()), 2),
                 crown_width_m=round(float(max(np.ptp(pos[cand, 0]), np.ptp(pos[cand, 1])) + .5), 2),
                 crown_base_m=round(float(np.percentile(pos[cand][sides_y, 2], 10)), 2),
                 lean_deg=round(float(np.degrees(lean)), 1),
                 clearance_m=round(float(clear), 2), road_clearance_m=round(float(road_clear), 2),
                 nodes=int(n), tips=int(len(tips)),
                 pipe_exponent=round(e, 2), shoot_clusters=int(len(cand)),
                 aerial_root_strands=len(roots))
    tree = Tree(int(seed), pos, par, radius, chains, pos[cand], sdir, size, light,
                roots, rrad, stats)
    tree.order = order_of        # branching order of each node (-1: stems)
    tree.lead = lead_of          # whether the node is on a leading shoot
    tree.stats['fork_m'] = round(first_fork(tree), 2)
    return tree

def reversals(tree, min_len=1., ends=.3, chains_out=False):
    """Share of branches longer than `min_len` whose last stretch heads the
    opposite horizontal way from their first: hooks, coils and loops. The
    second number counts only branches starting in the upper crown."""
    pos = tree.pos
    zmid = np.median(tree.sites[:, 2])
    n = up = rev = rev_up = 0
    found = []
    for ch in tree.chains:
        p = pos[ch]
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
        if arc[-1] < min_len:
            continue
        a = p[np.searchsorted(arc, ends)] - p[0]
        b = p[-1] - p[np.searchsorted(arc, arc[-1] - ends) - 1]
        ha, hb = a[:2], b[:2]
        if np.linalg.norm(ha) < .25*np.linalg.norm(a) or np.linalg.norm(hb) < .25*np.linalg.norm(b):
            continue            # starts or ends near vertical: no heading
        r = float(np.dot(ha, hb)) < 0
        hi = p[0, 2] > zmid
        n += 1; rev += r; up += hi; rev_up += r and hi
        if r:
            found.append(ch)
    if chains_out:
        return found
    return rev/max(n, 1), rev_up/max(up, 1)


def first_fork(tree):
    """Height of the lowest junction on the trunk where a limb at least a
    quarter as thick as the trunk leaves it; 0 for stems from the base."""
    ch = children(tree.parent)
    r = tree.radius
    for i in tree.chains[0]:
        if len(ch[i]) > 1 and sorted(r[ch[i]])[-2] >= .25*r[i]:
            return max(0., float(tree.pos[i, 2]))
    return float(tree.pos[tree.chains[0][-1], 2])
