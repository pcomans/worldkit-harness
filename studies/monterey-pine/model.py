"""Build one Monterey pine as an editable Blender scene."""
from math import pi

import bpy
import numpy as np

import blend
import cone as cones
import needles
import surface
from growth import grow, stats
from mesh import TubeBuilder, fbm


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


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


def wood(pine, detail=1.):
    """Trunk, limbs, twigs and dead wood as three meshes."""
    mats = dict(bark=surface.bark(), live=surface.wood(False), dead=surface.wood(True))
    carved, live, dead = TubeBuilder(), TubeBuilder(carve=False), TubeBuilder(carve=False)
    roots = [l for l in pine.limbs if l.order == -1]
    lobes = ([np.arctan2(l.pts[-1, 1], l.pts[-1, 0]) for l in roots], .0)
    for i, l in enumerate(pine.limbs):
        big = l.bark > .25 and l.rad.max() > .05 and not l.dead
        if l.dead and l.rad.max() > .05:
            big = True
        target = carved if big else (dead if l.dead else live)
        collar = 0. if l.order <= 0 else (.45 if l.order == 1 else .3)
        target.tube(l.pts, l.rad, bark=l.bark if not l.dead else .45, collar=collar,
                    cap=True, lobes=lobes if i == 0 else None, salt=i, detail=detail)
    obs = []
    for name, b, mat in (('Trunk and limbs', carved, mats['bark']), ('Branches', live, mats['live']),
                         ('Dead wood', dead, mats['dead'])):
        arr = b.arrays()
        if arr is None:
            continue
        V, F, UV, A = arr
        obs.append(blend.mesh(name, V, F, mat, UV, attrs={
            'fissure': ('POINT', A[:, 0]), 'plate': ('POINT', A[:, 1]), 'bark': ('POINT', A[:, 2])}))
    return obs


def foliage(pine, seed):
    rng = np.random.default_rng(np.random.SeedSequence([seed, 2949, 3]))
    mats = [surface.needles(), surface.shoot(), surface.bud(), surface.candle()]
    protos = []
    for i in range(needles.PROTOTYPES):
        V, F, M, T, G = needles.tuft(i)
        protos.append(blend.mesh(f'Tuft {i}', V, F, mats, attrs={
            'tone': ('POINT', T), 'age': ('POINT', G)}, link=False, mat_index=M))
    pos = np.array([t[0] for t in pine.tufts])
    d = np.array([t[1] for t in pine.tufts])
    # Pine shoots bend up towards the light.
    d = unit(d + np.array([0, 0, .55]) + rng.normal(0, .18, d.shape))
    rot = euler(d, random_perp(d, rng))
    scale = 1.2 * np.array([t[2] for t in pine.tufts]) * rng.uniform(.85, 1.15, len(d))
    vig = np.array([t[3] for t in pine.tufts])
    pick = rng.integers(0, needles.PROTOTYPES, len(d)).astype(float)
    ob, coll = blend.instancer('Needle tufts', pos, rot, scale, pick, protos,
                               extra={'vig': np.clip(vig * rng.uniform(.8, 1.1, len(d)), 0, 1.2)})
    return ob, coll


def cone_whorls(pine, seed):
    if not pine.cones:
        return None, None
    rng = np.random.default_rng(np.random.SeedSequence([seed, 2949, 4]))
    mat = surface.cone()
    protos = []
    for i in range(cones.PROTOTYPES):
        V, F, A = cones.cone(i)
        protos.append(blend.mesh(f'Cone {i}', V, F, mat, attrs={k: ('POINT', v) for k, v in A.items()},
                                 link=False))
    pos = np.array([c[0] for c in pine.cones])
    axis = np.array([c[1] for c in pine.cones])
    side = np.array([c[2] for c in pine.cones])
    rot = euler(axis, side)
    size = np.array([c[3] for c in pine.cones])
    weather = np.array([c[4] for c in pine.cones])
    pick = rng.integers(0, cones.PROTOTYPES, len(pos)).astype(float)
    return blend.instancer('Cones', pos, rot, size, pick, protos, extra={'weather': weather})


def ground(radius=60.):
    n = 160
    g = np.concatenate([-np.geomspace(radius, .5, n // 2), np.linspace(-.5, .5, 21)[1:-1],
                        np.geomspace(.5, radius, n // 2)])
    x, y = np.meshgrid(g, g)
    p = np.stack([x.ravel(), y.ravel(), np.zeros(x.size)], 1)
    z = fbm(p * .08, 4, 3) * .35 * np.clip(np.hypot(x, y).ravel() / 8, 0, 1) + fbm(p * 1.3, 3, 4) * .02
    v = np.c_[p[:, :2], z - .03]
    m = len(g)
    i = np.arange(m * m).reshape(m, m)[:-1, :-1].ravel()
    f = np.stack([i, i + 1, i + 1 + m, i + m], -1)
    return blend.mesh('Ground', v, f, surface.ground())


def litter(pine, seed, conemat=None):
    """Fallen needles and cones under the crown, densest near the trunk."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 2949, 6]))
    reach = max(3., min(9., .5 * stats(pine)['crown_width_m']))
    b = needles.Builder()
    n = 26000
    r = reach * np.sqrt(rng.uniform(0, 1, n)) ** 1.6 + pine.traits['dbh'] * .45
    a = rng.uniform(0, 2 * pi, n)
    for i in range(n):
        x, y = r[i] * np.cos(a[i]), r[i] * np.sin(a[i])
        d = np.array([np.cos(a[i] * 7.3 + i), np.sin(a[i] * 7.3 + i), rng.uniform(-.05, .05)])
        L = rng.uniform(.08, .14)
        seg = np.linspace(0, 1, 4)
        bend = np.array([-d[1], d[0], 0]) * rng.uniform(-.15, .15)
        pts = np.array([x, y, .004 + rng.uniform(0, .012)]) + (d[None] * seg[:, None] + bend * (seg ** 2)[:, None]) * L
        b.strand(pts, np.full(4, .0006), 3, 0, seg, rng.uniform(.3, 1.))
    V, F, M, T, G = b.arrays()
    mat = surface.litter()
    blend.mesh('Needle litter', V, F, mat, attrs={'age': ('POINT', G)})
    k = int(30 + 260 * pine.traits['cones'])
    rr = reach * .8 * np.sqrt(rng.uniform(0, 1, k)) + pine.traits['dbh'] * .6
    aa = rng.uniform(0, 2 * pi, k)
    pos = np.stack([rr * np.cos(aa), rr * np.sin(aa), np.full(k, .03)], 1)
    axis = unit(np.c_[rng.normal(0, 1, (k, 2)), rng.uniform(-.25, .1, k)])
    side = np.tile([0., 0., 1.], (k, 1)) + rng.normal(0, .3, (k, 3))
    protos = [o for o in bpy.data.objects if o.name.startswith('Cone ')]
    if protos:
        blend.instancer('Fallen cones', pos, euler(axis, side), rng.uniform(.09, .13, k),
                        rng.integers(0, len(protos), k).astype(float), protos[:],
                        extra={'weather': rng.uniform(.4, 1., k)})


def figure(x, y):
    """A plain 1.75 m figure for scale."""
    mat = surface.figure()
    parts = []
    for loc, scale in (((0, 0, 1.62), (.11, .12, .13)), ((0, 0, 1.18), (.2, .13, .3)),
                       ((-.09, 0, .45), (.075, .075, .45)), ((.09, 0, .45), (.075, .075, .45)),
                       ((-.26, 0, 1.15), (.055, .055, .3)), ((.26, 0, 1.15), (.055, .055, .3))):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, location=(x + loc[0], y + loc[1], loc[2]))
        ob = bpy.context.object
        ob.scale = scale
        ob.data.materials.append(mat)
        parts.append(ob)
    for ob in parts:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = 'Scale figure 1.75 m'
    return ob


def stakes(pine):
    """A newly planted street tree: two nursery stakes either side of the
    trunk, each tied to it with a rubber strap."""
    t = pine.traits
    trunk = pine.limbs[0]
    side = np.array([1., 0., 0.])          # stakes stand along the curb
    h = min(2.4, .55 * t['height'])
    mat, tie_mat = surface.stake(), surface.tie()
    for k in (-1, 1):
        x = side * k * (t['dbh'] / 2 + .28)
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=.025, depth=h + .4,
                                            location=(x[0], x[1], h / 2 - .2))
        ob = bpy.context.object
        ob.name = 'Nursery stake'
        ob.data.materials.append(mat)
        for z in (.55 * h, .9 * h):
            r = float(np.interp(z, trunk.pts[:, 2], trunk.rad))
            c = np.interp(z, trunk.pts[:, 2], trunk.pts[:, 0]), np.interp(z, trunk.pts[:, 2], trunk.pts[:, 1])
            # A strap from the stake round the trunk: a short loop.
            a = np.linspace(-.6 * pi, .6 * pi, 24) + (pi if k > 0 else 0)
            ring = np.c_[c[0] + (r + .006) * np.cos(a), c[1] + (r + .006) * np.sin(a), np.full(24, z)]
            path = np.vstack([np.r_[x[0], x[1] + .012, z], ring, np.r_[x[0], x[1] - .012, z]])
            b = TubeBuilder(carve=False)
            b.tube(path, np.full(len(path), .006))
            V, F = b.arrays()[:2]
            blend.mesh('Tree tie', V, F, tie_mat)


def make(seed, detail=1.):
    pine = grow(seed)
    info = stats(pine)
    wood(pine, detail)
    foliage(pine, seed)
    cone_whorls(pine, seed)
    if pine.traits.get('nursery'):
        stakes(pine)
    return pine, info


def archive(sc, path):
    """Group the scene into collections and save it."""
    groups = {'Ground': 'Ground', 'Needle litter': 'Ground', 'Fallen cones': 'Ground',
              'Needle tufts': 'Foliage', 'Cones': 'Cones'}
    for ob in list(sc.collection.objects):
        if ob.type != 'MESH':
            continue
        name = groups.get(ob.name, 'Scale' if ob.name.startswith('Scale') else
                          'Stakes' if ob.name.startswith(('Nursery stake', 'Tree tie')) else 'Wood')
        blend.move(ob, blend.collection(name))
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
