"""Shoots for the broad crowns. Local Z follows the twig, Y faces the sky."""
from math import cos, pi, sin

import numpy as np

from shoots import Mesh, frame, tube, unit
from structure import SPRAY_LEN, SPRAY_RAD

UP = np.array([0., 1., 0.])
AXIS = np.array([0., 0., 1.])


def blade(m, p, d, w, length, width, form, age, rng, slot=0):
    """Petiole to tip, four panels across the blade. The two outer panels
    fold up from the vein. Lobed leaves grow fingers from the base."""
    w = unit(w - d * np.dot(d, w))
    n = np.cross(d, w)
    if n[1] < 0:
        w, n = -w, -n
    shade = rng.random()
    lobes = {'star': 5, 'maple': 5, 'trident': 3, 'fan': 2}.get(form, 1)
    for i in range(lobes):
        offset = (i + .5) / lobes - .5
        angle = offset * (1.58 if form == 'fan' else 2.88)
        axis, side = cos(angle)*d + sin(angle)*w, cos(angle)*w - sin(angle)*d
        t = np.linspace(0, 1, 13)[:, None]
        across = np.linspace(-1, 1, 5)[None, :]
        if form == 'fan':
            edge = t**.8 * (1 + .05*np.sin(19*t))
        elif form == 'coin':
            edge = np.sqrt(4*t*(1-t))
        elif form == 'strap':
            edge = (1 - t**4)**.5
        else:
            edge = np.sin(np.pi*t)**(.9 if form in ('lance', 'brush', 'star') else .67)
            if form in ('oval', 'maple', 'trident', 'bronze'):
                edge *= (1 + .22*t) * np.where(np.arange(len(t))[:, None] % 2, .92, 1.)
        half = width * (.5 if lobes == 1 else (.70 if form == 'star' else .98)/lobes)
        x = half * (.015 + .985*edge) * across
        if form == 'falcate':
            # Sweep the whole midrib sideways, keeping the blade narrow.
            x += length * rng.choice([-1., 1.]) * rng.uniform(.16, .31) * t**2
        z = length * t * (1 - .83*abs(offset))
        if form == 'fan':
            z = z * (1 - .09 * t**4 * (1-abs(across)))
        y = length * (.11*np.sin(pi*t) - rng.uniform(.03, .22)*t**3) + .21*abs(x)
        v = p + z[..., None]*axis + x[..., None]*side + y[..., None]*n
        k = np.arange(60).reshape(12, 5)[:, :-1].ravel()
        uv = np.stack(np.broadcast_arrays(t, .5 + .5*across), axis=-1)
        m.add(v, np.stack((k, k+5, k+6, k+1), -1), slot, age, shade, uv)


def divided(m, p, d, side, length, width, age, rng, bipinnate):
    """Leaves along a rachis. Jacaranda has a second rank of leaflets."""
    spine = p + np.outer(np.linspace(0, length, 9), d)
    tube(m, spine, np.linspace(.0014, .0004, 9), 4, age)
    for k in range(1, 9):
        for sign in (-1, 1):
            pinna = unit(sign * side + d * (.35 + .08*k) + rng.normal(0, .09, 3))
            size = width * (.32 + .25*sin(pi*k/9))
            if not bipinnate:
                blade(m, spine[k], pinna, d, size, .45*size, 'oval', age, rng)
                continue
            end = spine[k] + pinna * size
            tube(m, [spine[k], end], [.0006, .00025], 3, age)
            for u in np.linspace(.1, 1., 10):
                for facing in (-1, 1):
                    blade(m, spine[k] + pinna*size*u, unit(d*facing + .35*pinna),
                          pinna, .011, .004, 'oval', age, rng)


def spray(s, index):
    rng = np.random.default_rng([int.from_bytes(s.variant.encode(), 'little'), index])
    m = Mesh()
    length, width = s.length_cm/100, s.width_cm/100
    # A branching flush. Large leaves need fewer shoots to close a crown.
    compound = s.leaf in ('compound', 'fern')
    small = s.leaf == 'scale'
    count = int(np.clip(.18/(length*width), 14, 230))
    if s.leaf == 'awl':
        # Dense ranks of short side shoots carry the tiny pointed leaves.
        count = 150
    if s.leaf == 'fern':
        count = 4
    branches = min(11, 2 + count//12)
    stem = rng.uniform(.27, .37) - min(.12, length*.42)
    main = np.outer(np.linspace(0, stem, 13), AXIS)
    main[:, 0] += .012*np.sin(np.arange(13)*1.3)
    main[:, 1] -= s.sag * .13 * np.linspace(0, 1, 13)**2
    tube(m, main, np.linspace(.004, .001, 13), 6, .9)
    for j in range(branches):
        az = j * 2.4 + index
        lateral = np.array([cos(az), .55*sin(az), 0.])
        base = main[1 + int(j*9/branches)]
        d = unit(AXIS * .68 + lateral)
        span = rng.uniform(.12, .20) * (1 - .42*j/branches)
        steps = max(2, round(count/branches))
        u = np.linspace(0, 1, steps+1)
        path = base + np.outer(u*span, d) - np.outer(u**2*s.sag*span, UP)
        tube(m, path, np.linspace(.0019, .00055, len(path)), 4, .8)
        x, y = frame(d)
        for k, pos in enumerate(path[1:]):
            angle = az + k * (pi if s.variant in ('olive', 'glossy_privet', 'brush_cherry') else 2.4)
            out = cos(angle)*x + sin(angle)*y
            ld = unit(d*.65 + out*.87 + UP*rng.uniform(-.2, .35))
            if s.leaf == 'falcate':
                ld = unit(ld + .25*AXIS - .55*UP)
            side = unit(np.cross(UP, ld) + .24 * rng.normal(size=3))
            l = length * rng.uniform(.74, 1.03)
            age = float(np.clip(1.3 - .6*u[k+1] - .55*j/branches, 0, 1))
            if s.leaf == 'awl':
                end = pos + ld*.045
                tube(m, [pos, end], [.0009, .00028], 4, age)
                a, b = frame(ld)
                for rank in range(11):
                    azimuth = rank*2.4 + angle
                    radial = cos(azimuth)*a + sin(azimuth)*b
                    point = pos + (end-pos)*(.1+.09*rank)
                    blade(m, point, unit(ld*.8+radial), np.cross(ld, radial),
                          l, width, 'lance', age, rng)
            elif compound:
                divided(m, pos, ld, side, l, width, age, rng, s.leaf == 'fern')
            else:
                petiole = min(.018, .13*l)
                tube(m, [pos, pos+ld*petiole], [.0007, .00045], 3, age)
                blade(m, pos+ld*petiole, ld, side, l, width, s.leaf, age, rng)
                if small:
                    # Appressed foliage on a branching spray.
                    for sign in (-1, 1):
                        blade(m, pos, unit(ld + side*.54*sign), side, .85*l, width, 'lance', age, rng)
        if s.leaf == 'brush' and index % 4 == 0 and j == 1:
            # Radial red filaments along a short terminal cylinder.
            for k in range(185):
                ray = cos(k*2.4)*x + sin(k*2.4)*y
                foot = path[-1] - d*.065*(k/185)
                tube(m, [foot, foot + .025*ray + .006*d], [.001, .00048], 3, .5, slot=2)
    # Long compound leaves can span the whole shoot. Keep each branching
    # unit intact when fitting it to the pruning envelope.
    a = m.arrays()
    v = a['verts']
    stretch = max(v[:, 2].max()/SPRAY_LEN, np.hypot(v[:, 0], v[:, 1]).max()/SPRAY_RAD)
    if stretch > 1:
        v *= .999 / stretch
    return a
