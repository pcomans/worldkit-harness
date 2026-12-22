"""A San Francisco sidewalk for one street tree: concrete, curb, asphalt and
a tree well, with fallen leaves, gumnuts and stamens. Plus sky, sun, the
1.75 m figure and cameras. The tree stands at the origin; the curb runs
along X at y = -1.0, the road beyond it."""
from math import pi, radians

import bpy
import numpy as np
from mathutils import Vector

import parts
from architecture import CURB_Y, WALK_W, orient, unit
from model import mesh, collection, scatter



def slab(name, x0, x1, y0, y1, z, mat, coll, step=.25, hole=None):
    """A flat grid; hole=(hx, hy) leaves out a centred tree well."""
    xs = np.linspace(x0, x1, int(round((x1 - x0) / step)) + 1)
    ys = np.linspace(y0, y1, int(round((y1 - y0) / step)) + 1)
    if hole is not None:
        # Grid lines on the well's edges, so it is cut to its size.
        xs = np.union1d(xs[np.abs(np.abs(xs) - hole[0]) > step * .3], (-hole[0], hole[0]))
        ys = np.union1d(ys[np.abs(np.abs(ys) - hole[1]) > step * .3], [y for y in (-hole[1], hole[1]) if y0 < y < y1])
    X, Y = np.meshgrid(xs, ys, indexing='ij')
    v = np.stack((X, Y, np.full_like(X, z)), -1).reshape(-1, 3)
    n = len(ys)
    i = np.arange(len(xs) * n).reshape(len(xs), n)[:-1, :-1].ravel()
    f = np.stack((i, i + n, i + n + 1, i + 1), -1)
    if hole is not None:
        c = v[f].mean(axis=1)
        f = f[~((np.abs(c[:, 0]) < hole[0]) & (np.abs(c[:, 1]) < hole[1]))]
    return mesh(name, v, f, mat, collection=coll)


def box(name, lo, hi, mat, coll):
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    c = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return mesh(name, c, f, mat, collection=coll, smooth=False)


def street(tree, mats, leaves_mat, nut_protos, rng, root):
    c = collection('Street', root)
    wx, wy = tree.plan.well   # tree well half sizes
    L = 40.
    slab('Sidewalk', -L, L, CURB_Y, CURB_Y + WALK_W, .0, mats['concrete'], c, .1, hole=(wx, wy))
    slab('Behind the sidewalk', -L, L, CURB_Y + WALK_W, 30, .0, mats['concrete'], c, 2.)
    box('Curb', (-L, CURB_Y - .16, -.16), (L, CURB_Y, .0), mats['curb'], c)
    slab('Road', -L, L, -30, CURB_Y - .16, -.16, mats['asphalt'], c, 2.)
    # Soil a little below the slab, gently mounded.
    xs, ys = np.linspace(-wx, wx, 40), np.linspace(-wy, wy, 40)
    X, Y = np.meshgrid(xs, ys, indexing='ij')
    Z = -.045 + .03 * (1 - (X / wx) ** 2) * (1 - (Y / wy) ** 2) + .006 * np.sin(31 * X) * np.sin(27 * Y)
    v = np.stack((X, Y, Z), -1).reshape(-1, 3)
    n = len(ys)
    i = np.arange(len(xs) * n).reshape(len(xs), n)[:-1, :-1].ravel()
    mesh('Tree well', v, np.stack((i, i + n, i + n + 1, i + 1), -1), mats['soil'], collection=c)
    litter(tree, leaves_mat, nut_protos, rng, c, wx, wy)
    if tree.plan.staked:
        stakes(tree, mats, c)
    return c


def stakes(tree, mats, coll):
    """A young tree's two nursery stakes along the curb line, 2.4 m tall
    and 5 cm thick, each with two rubber ties: a loop round the trunk and
    a strap back to the stake."""
    r0 = float(tree.radius[0])
    at = tree.pos[tree.chains[0]]
    for side in (-1, 1):
        x = side * (r0 + .22)
        name = 'left' if side < 0 else 'right'
        box(f'Stake {name}', (x - .025, -.025, -.4), (x + .025, .025, 2.4), mats['stake'], coll)
        for z in (1.05, 1.6):
            c = at[np.argmin(np.abs(at[:, 2] - z))]
            ring_r = r0 * 1.05 + .008
            a = np.linspace(0, 2 * pi, 25)
            ring = np.stack((c[0] + ring_r * np.cos(a), c[1] + ring_r * np.sin(a), np.full_like(a, z)), -1)
            near = np.r_[c[0] + side * ring_r, c[1], z]
            strap = near[None] + (np.r_[x - side * .025, 0, z] - near)[None] * np.linspace(0, 1, 8)[:, None]
            for label, path in (('loop', ring), ('strap', strap)):
                v, f = parts.strand(path, np.full(len(path), .006), 6)[:2]
                mesh(f'Tie {name} {z:.2f} {label}', v, f, mats['tie'], collection=coll)


def litter(tree, leaves_mat, nut_protos, rng, coll, wx, wy):
    """Fallen leaves and gumnuts, thickest in the well and along the curb."""
    p = parts.Leafy()
    R = tree.plan.spread / 2
    cx, cy = tree.envelope.center_xy
    for k in range(int(220 + 260 * R / 5)):
        if k % 3 == 0:
            x, y = rng.uniform(-wx, wx), rng.uniform(-wy, wy)
            z = -.01
        else:
            a, d = rng.uniform(0, 2 * pi), R * np.sqrt(rng.random()) * 1.1
            x, y, z = cx + d * np.cos(a), cy + d * np.sin(a), .003
            if y < CURB_Y - .16:
                y = CURB_Y - .2 - abs(rng.normal(0, .12))          # gathered in the gutter
                z = -.155
        r = np.random.default_rng(rng.integers(1 << 30))
        L, W = r.uniform(.07, .12), r.uniform(.025, .04)
        v, f, uv = parts.leaf_blade(L, W, r)
        a = r.uniform(0, 2 * pi)
        rot = np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
        v = v @ rot.T + [x, y, z + .004]
        parts.put(p, v, f, leaf=1., u=uv[:, 0], w=uv[:, 1], tone=r.uniform(.94, 1.), young=0., along=1.)
    a = p.arrays()
    mesh('Fallen leaves', a['v'], a['f'], leaves_mat, {k: a[k] for k in ('leaf', 'u', 'w', 'tone', 'young', 'along')}, coll)
    n = int(rng.integers(15, 40))
    pos = np.c_[rng.uniform(-wx, wx, n), rng.uniform(-wy, wy, n), np.full(n, -.0)]
    dirs = unit(np.c_[rng.normal(0, 1, (n, 2)), np.full(n, -.2)])
    scatter('Fallen gumnuts', nut_protos, pos, orient(dirs, rng.uniform(-3.1, 3.1, n)), rng.uniform(.9, 1.1, n),
            rng.integers(0, len(nut_protos.objects), n), coll)


def figure(mat, coll, x=1.3, y=-.55):
    """A plain 1.75 m figure for scale."""
    pts = []
    def part(prof, cx, cy, z0):
        v, f, _ = parts.revolve(prof, 20)
        pts.append((v + [cx, cy, z0], f))
    leg = [(.05, 0), (.065, .05), (.06, .45), (.075, .55), (.085, .85), (.0, .86)]
    part(leg, x - .095, y, 0)
    part(leg, x + .095, y, 0)
    torso = [(.0, 0), (.17, .02), (.16, .25), (.2, .5), (.21, .55), (.12, .62), (.06, .64), (.0, .65)]
    part(torso, x, y, .84)
    head = [(r, z) for r, z in zip(.11 * np.sin(np.linspace(0, pi, 12)), .1 + .125 * (1 - np.cos(np.linspace(0, pi, 12))))]
    part([(.05, 0), (.05, .1)] + head[1:], x, y, 1.5)
    arm = [(.0, 0), (.04, .02), (.045, .3), (.04, .62), (.0, .64)]
    for s in (-1, 1):
        v, f, _ = parts.revolve(arm, 12)
        v = v[:, [0, 1, 2]] * [1, 1, -1] + [x + s * .25, y, 1.42]
        pts.append((v, f))
    V, F, n = [], [], 0
    for v, f in pts:
        V.append(v); F.append(f + n); n += len(v)
    return mesh('Figure 1.75 m', np.vstack(V), np.vstack(F), mat, collection=coll)


SUN_AZ, SUN_EL = -2.2, 42.  # rad from +x, degrees: low afternoon sun from the street side


def sun_direction():
    """Unit vector toward the sun."""
    el = radians(SUN_EL)
    return np.array([np.cos(SUN_AZ) * np.cos(el), np.sin(SUN_AZ) * np.cos(el), np.sin(el)])


def sky(scene):
    scene.world = bpy.data.worlds.new('Sky')
    scene.world.use_nodes = True
    nt = scene.world.node_tree
    bg = nt.nodes.get('Background')
    s = nt.nodes.new('ShaderNodeTexSky')
    s.sky_type = 'HOSEK_WILKIE'
    s.turbidity = 2.6
    d = Vector(sun_direction())
    s.sun_direction = d
    nt.links.new(s.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 5.2
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 5.0
    sun.data.angle = radians(1.2)
    sun.data.color = (1, .93, .83)
    sun.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    return sun


def camera(scene, name, loc, target, lens=None, fov=None, ortho=None):
    data = bpy.data.cameras.new(name)
    cam = bpy.data.objects.new(name, data)
    scene.collection.objects.link(cam)
    data.sensor_fit = 'VERTICAL'
    if ortho:
        data.type = 'ORTHO'
        data.ortho_scale = ortho
    elif fov:
        data.angle_y = radians(fov)
    data.clip_start = .02
    data.clip_end = 400
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    return cam
