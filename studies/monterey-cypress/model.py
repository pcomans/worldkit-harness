"""Build one Monterey cypress as an editable Blender scene."""
from math import pi

import bpy
import numpy as np

import blend
import cone as cones
import sprays
import surface
from growth import grow, smoothstep, stats
from mesh import TubeBuilder


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def euler(z, x):
    """XYZ Euler angles of frames whose Z axis is z and X axis leans to x."""
    z = unit(np.asarray(z, float))
    x = np.asarray(x, float)
    x = unit(x - (x * z).sum(1)[:, None] * z + 1e-9)
    y = np.cross(z, x)
    M = np.stack([x, y, z], axis=-1)
    b = -np.arcsin(np.clip(M[:, 2, 0], -1, 1))
    a = np.arctan2(M[:, 2, 1], M[:, 2, 2])
    c = np.arctan2(M[:, 1, 0], M[:, 0, 0])
    return np.stack([a, b, c], 1)


def random_perp(d, rng):
    r = rng.normal(0, 1, d.shape)
    return unit(r - (r * d).sum(1)[:, None] * d + 1e-9)


def wood(tree, detail=1.):
    """Trunk and limbs (bark carved), branches, and dead wood as three meshes."""
    mats = dict(bark=surface.bark(), live=surface.wood(False), dead=surface.wood(True))
    carved, live, dead = TubeBuilder(), TubeBuilder(carve=False), TubeBuilder(carve=False)
    roots = [l for l in tree.limbs if l.order == -1]
    lobes = ([np.arctan2(l.pts[-1, 1], l.pts[-1, 0]) for l in roots], .0)
    # Bark ages with the tree: smooth and red-brown on a young one, grey,
    # thick and ridged on an old one.
    age = .2 + .8 * float(smoothstep(6., 30., tree.traits['dbh_in']))
    # The stems a bole parts into, for the swelling of the union.
    parts = [l for l in tree.limbs[1:] if l.order == 0 and l.parent == 0]
    fork = None
    if parts:
        az = [np.arctan2(*(l.pts[min(4, len(l.pts) - 1)] - l.pts[0])[1::-1]) for l in parts]
        bole = tree.limbs[0]
        fork = (az, float(bole.pts[-1, 2]), float(min(1.6, 3. * bole.rad[-1])))
    for i, l in enumerate(tree.limbs):
        # A pruning stub or shed branch is dead but healed over in bark.
        healed = l.dead and l.bark > .5
        big = l.rad.max() > .05 and (l.bark > .25 or l.dead)
        target = carved if big else (dead if l.dead and not healed else live)
        knot = healed and l.broken
        collar = 0. if l.order <= 0 or knot else (.35 if l.order == 1 else .25)
        at = 0.
        if l.parent >= 0 and l.order > 0:
            P = tree.limbs[l.parent]
            at = float(P.rad[np.argmin(np.linalg.norm(P.pts - l.pts[0], axis=1))])
        end = 'dome' if i == 0 and parts else ('flat' if l.broken else 'cone')
        target.tube(l.pts, l.rad, bark=(l.bark if not l.dead or healed else .45) * age, collar=collar,
                    cap=True, lobes=lobes if i == 0 else None, salt=i, detail=detail,
                    end=end, collar_at=at, fork=fork if i == 0 else None)
    obs = []
    for name, b, mat in (('Trunk and limbs', carved, mats['bark']), ('Branches', live, mats['live']),
                         ('Dead wood', dead, mats['dead'])):
        arr = b.arrays()
        if arr is None:
            continue
        V, F, UV, A, P = arr
        obs.append(blend.mesh(name, V, F, mat, UV, attrs={
            'fissure': ('POINT', A[:, 0]), 'plate': ('POINT', A[:, 1]), 'bark': ('POINT', A[:, 2]),
            'bp': ('POINT', P)}))
    return obs


def foliage(tree, seed):
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1167, 30]))
    mats = [surface.foliage(), surface.shoot()]
    protos = []
    for i in range(sprays.PROTOTYPES):
        V, F, M, T, G, S = sprays.prototype(i)
        protos.append(blend.mesh(f'Spray {i}', V, F, mats, attrs={
            'tone': ('POINT', T), 'age': ('POINT', G), 'sl': ('POINT', S)}, link=False, mat_index=M))
    pos = np.array([s[0] for s in tree.sprays])
    d = np.array([s[1] for s in tree.sprays])
    # Sprays turn up and out towards the light.
    d = unit(d + np.array([0, 0, .3]) + rng.normal(0, .25, d.shape))
    rot = euler(d, random_perp(d, rng))
    scale = np.array([s[2] for s in tree.sprays]) * rng.uniform(.94, 1.06, len(d))
    vig = np.array([s[3] for s in tree.sprays])
    # A big crown's masses are branchlets of several sprays.
    big = np.array([s[4] for s in tree.sprays], bool)
    pick = np.where(big, sprays.SINGLE + rng.integers(0, sprays.COMPOUND, len(d)),
                    rng.integers(0, sprays.SINGLE, len(d))).astype(float)
    return blend.instancer('Foliage sprays', pos, rot, scale, pick, protos,
                           extra={'vig': np.clip(vig * rng.uniform(.85, 1.1, len(d)), 0, 1.2)})


def cone_clusters(tree, seed):
    if not tree.cones:
        return None, None
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1167, 31]))
    mat = surface.cone()
    protos = []
    for i in range(cones.PROTOTYPES):
        V, F, A = cones.cone(i)
        protos.append(blend.mesh(f'Cone {i}', V, F, mat, attrs={k: ('POINT', v) for k, v in A.items()},
                                 link=False))
    pos = np.array([c[0] for c in tree.cones])
    axis = np.array([c[1] for c in tree.cones])
    side = random_perp(axis, rng)
    size = np.array([c[3] for c in tree.cones])
    weather = np.array([c[4] for c in tree.cones])
    pick = rng.integers(0, cones.PROTOTYPES, len(pos)).astype(float)
    return blend.instancer('Cones', pos, euler(axis, side), size, pick, protos, extra={'weather': weather})


def stakes(tree):
    """A newly planted tree: two nursery stakes either side of the trunk,
    each tied to it with a rubber strap."""
    t = tree.traits
    trunk = tree.limbs[0]
    side = np.array([1., 0., 0.])          # along the street
    h = min(2.2, .55 * t['height'])
    mat, tie_mat = surface.stake(), surface.tie()
    for k in (-1, 1):
        x = side * k * (t['dbh_m'] / 2 + .25)
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=.025, depth=h + .4,
                                            location=(x[0], x[1], h / 2 - .2))
        ob = bpy.context.object
        ob.name = 'Nursery stake'
        ob.data.materials.append(mat)
        for z in (.55 * h, .9 * h):
            r = float(np.interp(z, trunk.pts[:, 2], trunk.rad))
            c = np.interp(z, trunk.pts[:, 2], trunk.pts[:, 0]), np.interp(z, trunk.pts[:, 2], trunk.pts[:, 1])
            a = np.linspace(-.6 * pi, .6 * pi, 24) + (pi if k > 0 else 0)
            ring = np.c_[c[0] + (r + .006) * np.cos(a), c[1] + (r + .006) * np.sin(a), np.full(24, z)]
            path = np.vstack([np.r_[x[0], x[1] + .012, z], ring, np.r_[x[0], x[1] - .012, z]])
            b = TubeBuilder(carve=False)
            b.tube(path, np.full(len(path), .006))
            V, F = b.arrays()[:2]
            blend.mesh('Tree tie', V, F, tie_mat)


def make(seed, detail=1.):
    tree = grow(seed)
    info = stats(tree)
    wood(tree, detail)
    foliage(tree, seed)
    cone_clusters(tree, seed)
    if tree.traits.get('nursery'):
        stakes(tree)
    return tree, info


def archive(sc, path):
    """Group the scene into collections and save it."""
    street = {'Street', 'Leaf litter', 'Fallen cones'}
    for ob in list(sc.collection.objects):
        if ob.type != 'MESH':
            continue
        name = ('Street' if ob.name.split('.')[0] in street or ob.get('street') else
                'Foliage' if ob.name == 'Foliage sprays' else 'Cones' if ob.name == 'Cones' else
                'Scale' if ob.name.startswith('Scale') else
                'Stakes' if ob.name.startswith(('Nursery stake', 'Tree tie')) else 'Wood')
        blend.move(ob, blend.collection(name))
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
