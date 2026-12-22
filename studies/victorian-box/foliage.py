"""Leaf, rosette and capsule geometry for Victorian box. Pure NumPy.

A rosette is the pseudo-whorl of leaves crowded at the end of one season's
shoot. Its local +Z is the shoot direction and its origin the shoot tip, so
an instance sits on the end of a skeleton twig. Prototypes are fixed for the
species (seeded by their index, not by the tree): every tree shares the same
leaves, while each tree places, turns and scales them differently.

Leaf: elliptic to narrowly obovate, 7-14 cm by 2-4 cm, cuneate base, acute tip,
margin in 4-7 strong waves on each side, folded slightly along a pale midrib,
on a 1-1.5 cm petiole. Capsule: globose, 10-13 mm, two valves, on a slender
3-4 cm pedicel, in terminal clusters; in winter many are orange and some
have split to show sticky dark red seeds.
"""
from math import pi, cos, sin, radians
import numpy as np


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def grid_faces(nu, nv, offset=0):
    """Quads for an nu x nv vertex grid, row-major (u outer)."""
    i = np.arange(nu-1)[:, None]*nv + np.arange(nv-1)[None, :]
    i = i.ravel() + offset
    return np.stack((i, i+nv, i+nv+1, i+1), axis=-1)


class Mesh:
    """Accumulates quads with per-corner UVs and per-vertex attributes."""

    def __init__(self):
        self.v, self.f, self.uv, self.attr = [], [], [], {}
        self.n = 0

    def add(self, verts, faces, uv=None, **attrs):
        verts = np.asarray(verts, float).reshape(-1, 3)
        self.v.append(verts)
        self.f.append(np.asarray(faces) + self.n)
        if uv is None:
            uv = np.zeros((len(verts), 2))
        self.uv.append(np.asarray(uv, float).reshape(-1, 2))
        for k, val in attrs.items():
            self.attr.setdefault(k, []).append(np.broadcast_to(np.asarray(val, float), (len(verts),)).copy())
        self.n += len(verts)

    def build(self):
        out = dict(verts=np.concatenate(self.v), faces=np.concatenate(self.f),
                   uv=np.concatenate(self.uv))
        out['attrs'] = {k: np.concatenate(v) for k, v in self.attr.items()}
        for k, v in out['attrs'].items():
            assert len(v) == len(out['verts']), k
        return out


def leaf(rng, length, width, waves, amp, fold, droop, twist, nu=22, nv=9):
    """One leaf in its own frame: base at origin, blade along +X, upper side +Z.

    Returns verts (nu*nv, 3), faces, uv (u along, v across in [-1, 1])."""
    pet = rng.uniform(.10, .14)  # petiole share of total length
    u = np.linspace(0, 1, nu)
    v = np.linspace(-1, 1, nv)
    U, V = np.meshgrid(u, v, indexing='ij')
    # Blade parameter b in [0, 1] past the petiole.
    b = np.clip((U - pet)/(1 - pet), 0, 1)
    # Elliptic to narrowly obovate: widest above the middle (b = .58), a long
    # wedge-shaped base and a drawn-out, acute tip.
    shape = np.sin(pi*b**1.27) * (1 - .38*np.clip((b-.7)/.3, 0, 1)**1.4)
    shape = np.where(U < pet, .07, np.maximum(shape, .07*(1-b)))
    phase = rng.uniform(0, 2*pi, 2)
    side = np.where(V >= 0, 0, 1)
    wave = np.sin(2*pi*waves*b + phase[side])
    edge = np.abs(V)**2.2
    half = width/2*shape*(1 + .03*wave*edge)
    x = U*length
    y = V*half
    # Undulate margin: a vertical wave growing towards the edge, dying out at
    # base and tip; a V fold along the midrib; the blade droops and twists.
    env = np.sin(pi*np.clip(b*1.05, 0, 1))**.7
    z = amp*wave*edge*env + fold*np.abs(y) - droop*length*b**2
    z += .0012*np.sin(2*pi*3*b + phase[0])*(1-edge)  # gentle blade warp
    tw = twist*b
    y2 = y*np.cos(tw) - z*np.sin(tw)
    z2 = y*np.sin(tw) + z*np.cos(tw)
    verts = np.stack((x, y2, z2), axis=-1).reshape(-1, 3)
    uv = np.stack((U, V), axis=-1).reshape(-1, 2)
    return verts, grid_faces(nu, nv), uv, b.ravel()


def frame(d, roll=0.):
    """Rotation matrix whose third column is d."""
    d = unit(np.asarray(d, float))
    a = np.array([1., 0., 0.]) if abs(d[0]) < .9 else np.array([0., 1., 0.])
    x = unit(np.cross(a, d))
    y = np.cross(d, x)
    c, s = cos(roll), sin(roll)
    x, y = c*x + s*y, -s*x + c*y
    return np.stack((x, y, d), axis=1)


def tube(points, radii, sides=6):
    points = np.asarray(points, float)
    t = np.gradient(points, axis=0)
    t = unit(t)
    n0 = unit(np.cross(t[0], [1., 0, 0]) if abs(t[0][0]) < .9 else np.cross(t[0], [0, 1., 0]))
    ring = []
    n = n0
    for i in range(len(points)):
        n = unit(n - np.dot(n, t[i])*t[i])
        b = np.cross(t[i], n)
        a = np.linspace(0, 2*pi, sides, endpoint=False)
        ring.append(points[i] + radii[i]*(np.cos(a)[:, None]*n + np.sin(a)[:, None]*b))
    verts = np.concatenate(ring)
    k = len(points)
    i = (np.arange(k-1)[:, None]*sides + np.arange(sides)[None, :]).ravel()
    j = np.where(i % sides == sides-1, i+1-sides, i+1)
    faces = np.stack((i, i+sides, j+sides, j), axis=-1)
    uv = np.stack((np.tile(np.arange(sides)/sides, k), np.repeat(np.linspace(0, 1, k), sides)), axis=-1)
    return verts, faces, uv


def capsule(rng, open_):
    """A globose two-valved capsule, ~12 mm, hanging from its tip at origin along -Z.

    Returns (verts, faces, uv, part): part 0 pericarp, 1 inner valve, 2 seed."""
    r = rng.uniform(.0052, .0066)
    nl, na = 12, 16
    th = np.linspace(0, pi, nl)          # from the stalk end (0) to the far end
    ph = np.linspace(0, 2*pi, na, endpoint=False)
    T, P = np.meshgrid(th, ph, indexing='ij')
    # Slightly ovoid, a shallow groove along the two sutures, a tiny beak.
    rr = r*(1 + .06*np.cos(T) - .07*np.exp(-((np.sin(P))**2)/.012)*np.sin(T))
    rr += r*.18*np.exp(-(T-pi)**2/.03)
    if open_:
        # The valves gape along the sutures: open the far end into two lips.
        gape = np.clip((T - 1.2)/1.9, 0, 1)**1.3*.9
        rr *= 1 + .25*gape*np.abs(np.cos(P))
        sx = np.sin(T)*np.cos(P)*(1 + .5*gape*np.sign(np.cos(P)))
    else:
        sx = np.sin(T)*np.cos(P)
    x = rr*sx
    y = rr*np.sin(T)*np.sin(P)*(1 - (.55*np.clip((T - 1.2)/1.9, 0, 1) if open_ else 0))
    z = -r*1.05 - rr*np.cos(T)*1.08 + r*1.05
    verts = np.stack((x, y, z - r*1.1), axis=-1).reshape(-1, 3)
    i = (np.arange(nl-1)[:, None]*na + np.arange(na)[None, :]).ravel()
    j = np.where(i % na == na-1, i+1-na, i+1)
    faces = np.stack((j, j+na, i+na, i), axis=-1)  # outward normals
    uv = np.stack((P/(2*pi), T/pi), axis=-1).reshape(-1, 2)
    part = np.zeros(len(verts))
    out = [(verts, faces, uv, part)]
    if open_:
        # Sticky seeds packed in the opened capsule.
        for k in range(int(rng.integers(5, 9))):
            c = np.array([rng.normal(0, r*.25), rng.normal(0, r*.2), -r*2.1 + rng.normal(0, r*.3)])
            s = r*rng.uniform(.28, .36)
            a, b = np.meshgrid(np.linspace(0, pi, 6), np.linspace(0, 2*pi, 8, endpoint=False), indexing='ij')
            sv = c + s*np.stack((np.sin(a)*np.cos(b), np.sin(a)*np.sin(b)*.8, np.cos(a)), -1).reshape(-1, 3)
            ii = (np.arange(5)[:, None]*8 + np.arange(8)[None, :]).ravel()
            jj = np.where(ii % 8 == 7, ii+1-8, ii+1)
            out.append((sv, np.stack((jj, jj+8, ii+8, ii), -1), np.zeros((len(sv), 2)), np.full(len(sv), 2.)))
    return out


def rosette(index, age, fruit, flush):
    """A prototype pseudo-whorl.

    age 0: this season's whorl, 7-12 leaves, the upper ones ascending.
    age 1-2: older whorls lower on the shoot, fewer, darker, spreading wider.
    fruit: a cluster of capsules on pedicels from the shoot tip.
    flush: a burst of soft yellow-green new leaves above the whorl."""
    rng = np.random.default_rng(9100 + index)
    m = Mesh()
    n = int(rng.integers(7, 13)) if age == 0 else int(rng.integers(3, 7))
    golden = radians(137.5)
    base_len = rng.uniform(.095, .13)
    # Shoot under the whorl (the skeleton twig ends at the origin).
    sv, sf, su = tube(np.array([[0, 0, -.05], [0, 0, -.02], [0, 0, .004]]), [.0024, .0021, .0014], 6)
    m.add(sv, sf, su, part=3., age=float(age), shade=0., rand=rng.random())
    phase = rng.uniform(0, 2*pi)
    for k in range(n):
        t = k/(n-1)                       # 0 lowest (oldest), 1 topmost
        az = phase + k*golden + rng.normal(0, .3)
        z0 = -.038*(1-t)**1.3 + .002*rng.normal()
        if age == 0:
            elev = radians(84 - 48*t**.9 + rng.normal(0, 11))  # angle from the shoot axis
        else:
            elev = radians(rng.uniform(70, 112))
        L = base_len*rng.uniform(.75, 1.18)*(1 - .25*t if age == 0 else 1.)
        W = L*rng.uniform(.27, .36)
        # The wavy margin that names the species: crimps of several millimetres.
        verts, faces, uv, b = leaf(rng, L, W, waves=rng.uniform(4, 6.5), amp=rng.uniform(.0028, .005),
                                   fold=rng.uniform(.10, .3), droop=rng.uniform(.1, .3) + (.08 if age else 0),
                                   twist=rng.normal(0, .25))
        # Orient: blade direction leaves the axis at elev, at azimuth az.
        d = np.array([sin(elev)*cos(az), sin(elev)*sin(az), cos(elev)])
        side = np.array([-sin(az), cos(az), 0.])
        up = np.cross(d, side)
        # Leaves turn their upper face towards the shoot tip (and the light).
        roll = rng.normal(0, .3)
        up2 = up*cos(roll) + side*sin(roll)
        side2 = np.cross(up2, d)
        R = np.stack((d, side2, up2), axis=1)
        verts = verts @ R.T + np.array([0, 0, z0])
        leaf_rand = rng.random()
        # Leaves near the shoot axis (inner, upper) get less light in the whorl.
        m.add(verts, faces, uv, part=0., age=float(age) + .25*(1-t), shade=1-b*.6, rand=leaf_rand)
    if flush:
        for k in range(int(rng.integers(3, 7))):
            az = phase + .7 + k*golden
            elev = radians(rng.uniform(8, 35))
            L = base_len*rng.uniform(.35, .7)
            verts, faces, uv, b = leaf(rng, L, L*rng.uniform(.25, .32), waves=rng.uniform(3, 5),
                                       amp=rng.uniform(.0008, .0016), fold=rng.uniform(.3, .55),
                                       droop=-.02, twist=rng.normal(0, .3), nu=14, nv=7)
            d = np.array([sin(elev)*cos(az), sin(elev)*sin(az), cos(elev)])
            side = np.array([-sin(az), cos(az), 0.])
            R = np.stack((d, np.cross(np.cross(d, side), d), np.cross(d, side)), axis=1)
            verts = verts @ R.T + np.array([0, 0, .012])
            m.add(verts, faces, uv, part=1., age=-1., shade=0., rand=rng.random())
        sv, sf, su = tube(np.array([[0, 0, 0], [0, 0, .014]]), [.0013, .0009], 5)
        m.add(sv, sf, su, part=1., age=-1., shade=0., rand=0.)
    if fruit:
        count = int(rng.integers(6, 16))
        for k in range(count):
            az = rng.uniform(0, 2*pi)
            # Pedicels leave the tip, arch out and hang under the capsule's weight.
            Lp = rng.uniform(.025, .042)
            out = np.array([cos(az), sin(az), 0.])
            a = np.linspace(0, 1, 6)[:, None]
            path = np.array([0, 0, .002]) + out*Lp*.75*np.sin(a*pi/2) + np.array([0, 0, 1.])*Lp*(.35*a - .9*a**2)
            pv, pf, pu = tube(path, np.linspace(.0008, .0006, 6), 5)
            m.add(pv, pf, pu, part=3., age=0., shade=0., rand=0.)
            open_ = rng.random() < .3
            hang = unit(path[-1] - path[-2] + np.array([0, 0, -.6]))
            R = frame(-hang, rng.uniform(0, 2*pi))
            for verts, faces, uv, part in capsule(rng, open_):
                verts = verts @ R.T + path[-1]
                m.add(verts, faces, uv, part=4. + part, age=0., shade=0., rand=rng.random())
    return m.build()


def prototypes():
    """The species' fixed set: (age, fruit, flush) for each prototype index."""
    kinds = []
    for i in range(10):
        kinds.append((0, False, i in (2, 7)))
    for i in range(6):
        kinds.append((0, True, False))
    for i in range(6):
        kinds.append((1 + i % 2, False, False))
    return kinds
