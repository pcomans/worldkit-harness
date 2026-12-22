"""Flowers, buds and seed cones at the ends of shoots. Pure NumPy.

Magnolia grandiflora flowers singly at shoot tips, late spring through
summer: a felted pointed bud, a cup, then an open bowl 20-30 cm across of
nine or so thick creamy tepals around a green cone of carpels ringed with
stamens. After it, the carpels swell into a rusty seed cone.

Prototype space: attached at the origin, the shoot axis is +Z. Parts:
0 tepal, 1 carpels, 1.25 stamens, 2 bud bracts and stalk, 3 seed cone,
4 seeds.
"""
from math import pi

import numpy as np


def _grid(nu, nv):
    idx = np.arange(nu*nv).reshape(nv, nu)
    return np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)


def _revolve(profile, n, part, bump=None):
    """Surface of revolution about +Z from (radius, height) samples."""
    r, z = profile
    a = np.linspace(0, 2*pi, n + 1)
    R = r[:, None] * (np.ones((1, n + 1)) if bump is None else bump(a[None, :], z[:, None]))
    v = np.stack([R*np.cos(a), R*np.sin(a), np.broadcast_to(z[:, None], R.shape)], -1).reshape(-1, 3)
    q = _grid(n + 1, len(r))
    U, V = np.meshgrid(a/(2*pi), np.linspace(0, 1, len(r)))
    return v, q, np.stack([U, V], -1).reshape(-1, 2), np.full(len(v), part, float)


def _tepal(rng, length, width, cup, tilt, yaw, base):
    """One thick spoon-shaped tepal rising at `tilt` from the axis and
    bending outward a little along its length; its inner face is gently
    cupped, the margins never folding in."""
    nu, nv = 9, 12
    u = np.linspace(-1, 1, nu)
    v = np.linspace(0, 1, nv)
    # Obovate: narrow claw, widest two thirds up, round tip.
    half = .5*width*np.sqrt(np.clip(np.sin(pi*np.clip(v*.82 + .1, 0, 1)), 0, 1))*(.35 + .65*np.clip(v/.45, 0, 1))
    t = tilt + .28*v**2                              # angle from the axis
    dl = length/(nv - 1)
    ya = np.r_[0, np.cumsum(np.sin(t[:-1])*dl)] + base
    za = np.r_[0, np.cumsum(np.cos(t[:-1])*dl)]
    nrm = np.stack([np.zeros(nv), -np.cos(t), np.sin(t)], -1)     # inner face
    U = u[None, :]
    x = U*half[:, None]
    lift = cup*np.abs(U)**2*half[:, None]
    p = (np.stack([x, np.broadcast_to(ya[:, None], x.shape), np.broadcast_to(za[:, None], x.shape)], -1)
         + lift[..., None]*nrm[:, None, :]).reshape(-1, 3)
    c, s = np.cos(yaw), np.sin(yaw)
    p = p @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
    UU, VV = np.meshgrid(u, v)
    return p, _grid(nu, nv), np.stack([UU, VV], -1).reshape(-1, 2), np.zeros(len(p))


def _merge(parts):
    V, Q, UV, P, off = [], [], [], [], 0
    for v, q, uv, part in parts:
        V.append(v), Q.append(q + off), UV.append(uv), P.append(part)
        off += len(v)
    return np.concatenate(V), np.concatenate(Q), np.concatenate(UV), np.concatenate(P)


def stalk(h):
    z = np.linspace(-.01, h, 5)
    return _revolve((np.full(5, .006), z), 8, 2)


def flower(rng, openness):
    """openness 0: bud just splitting, .5: cup, 1: open bowl."""
    L = rng.uniform(.11, .14)
    parts = [stalk(.03)]
    for whorl in range(3):
        for k in range(3):
            yaw = 2*pi*k/3 + whorl*pi/3 + rng.normal(0, .12)
            # A bowl: the outer whorl spreads, the inner stands round
            # the cone.
            tilt = np.radians((10 + 18*openness) + (2 - whorl)*(6 + 17*openness)) + rng.normal(0, .05)
            parts.append(_tepal(rng, L*(.88 + .06*whorl)*rng.uniform(.92, 1.05), L*rng.uniform(.58, .7),
                                rng.uniform(.25, .4), tilt, yaw, .012))
    parts = [(v + [0, 0, .03], q, uv, pt) if i else (v, q, uv, pt) for i, (v, q, uv, pt) in enumerate(parts)]
    # Carpel cone over a ring of stamens.
    zc = np.linspace(0, 1, 9)
    parts.append(_revolve((.019*np.sin(pi*np.clip(zc*.95 + .05, 0, 1))**.6 + .002, .03 + .05*zc), 12, 1,
                          lambda a, z: 1 + .08*np.sin(9*a + 40*z)))
    # A ring of stamens round the cone's foot, splaying out.
    zs = np.linspace(0, 1, 4)
    parts.append(_revolve((.022 + .012*zs**1.5, .028 + .016*zs), 24, 1.25,
                          lambda a, z: 1 + .12*np.abs(np.sin(12*a))))
    return _merge(parts)


def bud(rng):
    z = np.linspace(0, 1, 12)
    h = rng.uniform(.06, .085)
    r = .022*np.sin(pi*np.clip(z*.92 + .03, 0, 1))**.75*(1 - .25*z)
    return _merge([stalk(.02), _revolve((r + .004, .02 + h*z), 12, 2, lambda a, z: 1 + .05*np.sin(3*a))])


def cone(rng):
    """An aggregate of follicles, 7-10 cm, knobbly and rusty-felted, a
    few split open with scarlet seeds hanging out."""
    z = np.linspace(0, 1, 24)
    h = rng.uniform(.07, .1)
    r = .028*np.sin(pi*np.clip(z*.94 + .03, 0, 1))**.7
    r[-1] = 0.                                       # closed at the tip
    # Follicles in a loose spiral: a knob each.
    knobs = lambda a, z: 1 + .22*np.clip(np.sin(7*a + 9*z)*np.sin(52*z + 2.3*a), 0, 1)**.7
    parts = [stalk(.03), _revolve((r + .002, .03 + h*z), 28, 3, knobs)]
    zz = np.linspace(0, 1, 6)
    for _ in range(int(rng.integers(3, 9))):
        t = rng.uniform(.2, .8)
        a = rng.uniform(0, 2*pi)
        rr = float(np.interp(t, z, r)) + .003
        v, q, uv, part = _revolve((.0055*np.sin(pi*np.clip(zz*.96 + .02, 0, 1))**.6, .011*zz), 8, 4)
        # The seed sits on the cone's surface, pointing out and a little down.
        tilt = np.array([[1, 0, 0], [0, .3, -.95], [0, .95, .3]])
        c, s = np.cos(a), np.sin(a)
        spin = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        v = (v @ tilt.T) @ spin.T + [rr*c, rr*s, .03 + h*t]
        parts.append((v, q, uv, part))
    return _merge(parts)


def prototypes():
    rng = np.random.default_rng(np.random.SeedSequence([7041, 5]))
    return [('Bud', bud(rng)), ('Bud', bud(rng)), ('Opening flower', flower(rng, .25)),
            ('Cup flower', flower(rng, .55)), ('Open flower', flower(rng, 1.)),
            ('Open flower', flower(rng, .9)), ('Seed cone', cone(rng))]


# By season, the share of the bloom setting and the mix of prototypes:
# bud, bud, opening, cup, open, open, seed cone. Buds swell in spring,
# flowers peak in early summer and trail off, cones ripen in autumn and a
# few old ones hang on through winter.
SEASON = {
    'spring': (1., [.34, .28, .16, .1, .07, .05, 0]),
    'summer': (1., [.06, .06, .1, .16, .27, .25, .1]),
    'autumn': (.45, [0, 0, 0, .04, .05, .03, .88]),
    'winter': (.12, [0, 0, 0, 0, 0, 0, 1.]),
}


def place(tree, shoots, rng, bloom):
    """Pick shoot tips to flower, by the tree's season: buds, flowers or
    old cones."""
    tips, a, ext = shoots
    n = len(tips)
    share, mix = SEASON[tree['params'].get('season', 'summer')]
    pick = np.flatnonzero(rng.random(n) < bloom*share)
    axis = a[pick] + np.array([0, 0, .6])
    axis /= np.linalg.norm(axis, axis=1, keepdims=True)
    pos = tips[pick] + a[pick]*(ext[pick, None] + .02)
    kind = rng.choice(7, len(pick), p=mix)
    yaw = rng.uniform(0, 2*pi, len(pick))
    # Rotation taking +Z to axis, then spun about it.
    from leaves import basis, euler_xyz
    b1, b2 = basis(axis)
    c, s = np.cos(yaw)[:, None], np.sin(yaw)[:, None]
    x = c*b1 + s*b2
    y = np.cross(axis, x)
    rot = euler_xyz(np.stack([x, y, axis], -1))
    return dict(pos=pos, rot=rot, scale=rng.uniform(.85, 1.15, len(pick)), proto=kind,
                age=rng.random(len(pick)), tone=rng.random(len(pick)))
