"""Solitary palms and branching cabbage trees. Live leaf bases spiral
round the apex. Each curved frond carries many independently lit sprays."""
from math import cos, pi, sin

import numpy as np

import finish
import model
import shoots
import sprays
import surface
import wood
from structure import TRUNK, UP, radial, unit


def tuft(s, index):
    rng = np.random.default_rng(128 + index)
    m = shoots.Mesh()
    feather = s.leaf == 'pinnate'
    n = {'strap': 4, 'palmate': 9, 'pinnate': 6}[s.leaf]
    for i in range(n):
        angle = (i - (n-1)/2) * (.077 if s.leaf == 'palmate' else .11)
        if feather:
            # One strip of pinnae along the rachis. Local X follows it.
            base = np.array([.032*(i-2.5), 0., 0.])
            angle += .42
            length = s.width_cm * .005 * rng.uniform(.82, 1.15)
            width = .034
        else:
            base = np.zeros(3)
            length = s.length_cm * .01 * rng.uniform(.83, 1.06)
            width = s.width_cm * (.01 if s.leaf == 'strap' else .00056)
        d = unit(np.array([sin(angle), rng.uniform(-.09, .09), cos(angle)]))
        x = np.array([cos(angle), 0., -sin(angle)])
        # Pleats, staggered tips and individual droop along the blade.
        t = np.linspace(0, 1, 21)[:, None]
        a = np.linspace(-1, 1, 5)[None, :]
        bend = rng.uniform(.5, 1.1) * s.sag * t
        z = length*t*np.cos(bend)
        y = -length*t*np.sin(bend)
        edge = (1 - t**5)**.6
        if s.leaf == 'palmate':
            edge *= .05 + .95*t
        v = base + z[..., None]*d + (.5*width*edge*a)[..., None]*x
        v += (y + abs(a)*edge*width*.22)[..., None]*sprays.UP
        k = np.arange(100).reshape(20, 5)[:, :-1].ravel()
        uv = np.stack(np.broadcast_arrays(t, .5 + .5*a), axis=-1)
        m.add(v, np.stack((k, k+5, k+6, k+1), -1), 0, .84, rng.random(), uv)
    return m.arrays()


def grow(s, seed, tree, bark):
    rng = np.random.default_rng([seed, int.from_bytes(s.variant.encode(), 'little')])
    traits = s.plan(rng, seed)
    radius, h = traits['dbh_m']/2, traits['height_m']
    cabbage = s.leaf == 'strap'
    fan = s.leaf == 'palmate'
    queen = s.variant == 'queen_palm'
    length = s.length_cm * .01 * min(1., .66 + .34*traits['q'])
    top = max(3.85, h - .82*length)
    lean = radial(rng.uniform(0, 2*pi)) * rng.uniform(.013, .065)
    forks = 1 + int(traits['q']*5) if cabbage else 1
    parts = []

    def stem(path, radii, trunk=False):
        parts.append(wood.tube(path, radii, rng, kind=TRUNK if trunk else None, cap=.22))

    z = np.linspace(-.25, top if forks == 1 else top*.63, 64)
    axis = np.outer(z, UP) + np.outer(z*(1-.4*z/top), lean)
    radii = radius*(1 + .38*np.exp(-np.maximum(z, 0)*4) - .1*z/top)
    if not cabbage:
        # Persistent leaf bases swell into a collar below a palm's crown.
        radii += radius*(.42 if queen else .67)*np.exp(-((z-top+.4)/.53)**2)
    stem(axis, radii, True)
    sites, frames, sizes = [], [], []

    def insert(p, d, x, size):
        d = unit(d)
        x = unit(x - np.dot(x, d)*d)
        sites.append(p)
        frames.append(np.stack([x, np.cross(d, x), d], axis=1))
        sizes.append(size)

    for fork in range(forks):
        apex = axis[-1]
        if forks > 1:
            u = np.linspace(0, 1, 12)
            reach = radial(fork*2.4)*rng.uniform(.55, 1.45)
            height = (top-z[-1])*rng.uniform(.71, 1.07)
            path = apex + np.outer(u**.75, reach) + np.outer(u, UP*height)
            stem(path, radius*np.linspace(.72, .33, len(u)))
            apex = path[-1]
        count = 54 if cabbage else (44 if fan else (22 if queen else 76))
        for j in range(count):
            age = (j+.5)/count
            theta = 2.4*j + fork + rng.uniform(-.12, .12)
            out = radial(theta)
            side = np.cross(UP, out)
            tilt = .08 + age*(2.55 if cabbage else 1.96)
            if fan:
                tilt += rng.uniform(-.22, .22)
            base = apex - UP*(.18 if cabbage else .72)*age
            size = rng.uniform(.83, 1.09) * min(1., .70 + .30*traits['q'])
            if cabbage:
                insert(base, UP*cos(tilt) + out*sin(tilt), side, size)
                continue
            # The rachis bows continuously. A fan bears folded segments at
            # the end of its petiole, a feather palm pairs them along it.
            steps = 10 if fan else round(length/.18)
            t = np.linspace(0, 1, steps+1)
            pitch = tilt + (1.12 if queen else .7)*t*age
            dirs = np.outer(np.cos(pitch), UP) + np.outer(np.sin(pitch), out)
            span = (1.16*size if fan else length) * rng.uniform(.89, 1.04)
            path = base + np.vstack([np.zeros(3), np.cumsum(dirs[1:]*span/steps, axis=0)])
            stem(path, np.linspace(.039 if fan or queen else .066, .008, len(path)))
            if fan:
                # The costa continues through the blade. Its two sides
                # fold down, and the blade twists on the petiole. A flat
                # fan would all but disappear when viewed edge on.
                normal = np.cross(dirs[-1], side)
                roll = rng.uniform(-.85, .85)
                across = side*cos(roll) + normal*sin(roll)
                normal = np.cross(dirs[-1], across)
                fold = rng.uniform(.32, .66)
                for sector in range(-2, 3):
                    a = sector * .59
                    d = dirs[-1]*cos(a) + across*sin(a) - normal*fold*sin(a)**2
                    x = across*cos(a) - dirs[-1]*sin(a) - normal*fold*sin(2*a)
                    insert(path[-1], d, x, size)
            else:
                for k in range(max(2, steps//6), steps+1):
                    up = np.cross(dirs[k], side)
                    for sign in (-1, 1):
                        d = side*sign + dirs[k]*(.22 + .44*t[k]) + up*rng.uniform(-.52, .16 if queen else .41)
                        insert(path[k], d, sign*dirs[k], size*(.52+.55*sin(pi*t[k])))
    off = np.cumsum([0]+[len(p[0]) for p in parts[:-1]])
    attrs = {key: (typ, np.concatenate([p[i] for p in parts])) for i, key, typ in
             [(2, 'bark', 'FLOAT_VECTOR'), (3, 'girth', 'FLOAT'), (4, 'cut', 'FLOAT')]}
    model.mesh('Stem and leaf bases', np.concatenate([p[0] for p in parts]),
               np.concatenate([p[1]+k for p,k in zip(parts,off)]), [bark], point_attrs=attrs, collection=tree)
    hidden = model.collection('Blade prototypes', tree)
    hidden.hide_render = hidden.hide_viewport = True
    mat = finish.leaves(s)
    angles = model.euler(np.array(frames))
    for i in range(9):
        a = tuft(s, i)
        ob = model.mesh(f'Blades {i}', a['verts'], a['faces'], [mat],
                        point_attrs={'age': ('FLOAT', a['age']), 'shade': ('FLOAT', a['shade'])},
                        uv=('vein', a['uv']), collection=hidden)
        model.instancer(f'Fronds {i}', np.array(sites)[i::9], angles[i::9], np.array(sizes)[i::9], ob, tree)
    traits.update(seed=seed, forks=forks, sprays=len(sites))
    return traits
