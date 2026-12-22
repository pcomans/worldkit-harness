"""A San Francisco sidewalk for the specimen: a curbside cutout (3 x 3 ft,
widened round an old tree's root flare, where the roots have also lifted
the slab behind it), concrete slabs with scored joints, a curb and the
street. Also the sky, the sun, a 1.75 m scale figure and leaf litter."""
from math import atan2, pi, radians

import bpy
import numpy as np
from mathutils import Vector

import growth
import shoot
import surface
from model import collection, from_builder, instancer, mesh
from tube import Builder, spline, tube, unit

FT = growth.FT
CURB_H = growth.CURB_H
SOIL = -.045
SLAB_EDGE = -3.2      # the scored joint along the walk behind the cutout


def box(b, lo, hi, mat, lift=None):
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    v = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
                  [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], float)
    if lift is not None:
        v[4:, 2] += lift(v[4:, 0], v[4:, 1])
    f = np.array([[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]])
    b.add(v, [f], mat)


def grid(b, x0, x1, y0, y1, z, step, mat, height=None):
    xs = np.arange(x0, x1 + 1e-9, step)
    ys = np.arange(y0, y1 + 1e-9, step)
    X, Y = np.meshgrid(xs, ys)
    Z = np.full_like(X, z) if height is None else height(X, Y)
    v = np.stack([X, Y, Z], -1).reshape(-1, 3)
    nx = len(xs)
    i = (np.arange(len(ys) - 1)[:, None] * nx + np.arange(nx - 1)[None, :]).ravel()
    b.add(v, [np.stack([i, i + 1, i + 1 + nx, i + nx], -1)], mat)


def ground(seed, coll, site, trunk_r):
    rng = np.random.default_rng([seed, 9])
    hx, hy, cb, cf = site['hx'], site['hy'], site['curb_back'], site['curb_face']
    walk, street, dirt = surface.concrete(hx, hy), surface.asphalt(), surface.soil()
    b = Builder()
    X = 30.
    # Sidewalk slabs round the cutout, from the property line to the curb.
    for lo, hi in [((-X, -6, -.2), (-hx, -hy, 0)), ((hx, -6, -.2), (X, -hy, 0)),
                   ((-hx, -6, -.2), (hx, SLAB_EDGE, 0)),
                   ((-X, -hy, -.2), (-hx, cb, 0)), ((hx, -hy, -.2), (X, cb, 0)),
                   ((-hx, hy, -.2), (hx, cb, 0))]:
        box(b, lo, hi, 0)
    # The slab behind the cutout, tilted up toward the trunk by the roots.
    tilt = rng.uniform(-.4, .4)
    box(b, (-hx, SLAB_EDGE, -.2), (hx, -hy, 0), 0,
        lambda x, y: site['heave'] * (y - SLAB_EDGE) / (-hy - SLAB_EDGE) * (1 + tilt * x / hx))
    # Curb, then the street a curb height lower.
    box(b, (-X, cb, -.3), (X, cf, 0), 0)
    box(b, (-X, cf, -.4), (X, 40, -CURB_H), 1)
    # Beyond the block: flat ground out to the horizon.
    box(b, (-X, -60, -.3), (X, -6, 0), 0)
    for lo, hi in [((-400, -400, -.6), (400, -60, -CURB_H)), ((-400, 40, -.6), (400, 400, -CURB_H)),
                   ((-400, -60, -.6), (-X, 40, -CURB_H)), ((X, -60, -.6), (400, 40, -CURB_H))]:
        box(b, lo, hi, 3)

    # Basin soil, mounded a little toward the trunk.
    def h(x, y):
        d = np.hypot(x, y)
        n = .006 * np.sin(x * 37 + y * 11) * np.cos(y * 29 - x * 7)
        return SOIL + .03 * np.exp(-(d / (trunk_r * 2.5 + .1)) ** 2) + n
    grid(b, -hx, hx, -hy, hy, 0, .02, 2, h)
    ob = from_builder('Sidewalk', b, [walk, street, dirt, surface.distance()], coll)
    return ob


def litter(seed, coll, mats, crown_r, site):
    """Fallen leaves and a few capsules in the cutout and along the sidewalk."""
    rng = np.random.default_rng([seed, 10])
    protos = bpy.data.collections.new('Litter prototypes')
    for k in range(8):
        from_builder('Litter %02d' % k, shoot.litter_leaf(np.random.default_rng([77, k])), mats, protos)
    pts, proto, rot, scale = [], [], [], []
    n_basin = int(40 + 50 * rng.random())
    hx, hy, cb, cf = site['hx'], site['hy'], site['curb_back'], site['curb_face']
    for i in range(n_basin + int(220 * min(1.5, crown_r / 3))):
        if i < n_basin:
            x, y = rng.uniform(-hx + .02, hx - .02), rng.uniform(-hy + .02, hy - .02)
            z = SOIL + .02
        else:
            rr = crown_r * np.sqrt(rng.random()) * 1.2
            a = rng.uniform(0, 2 * pi)
            x, y = rr * np.cos(a), rr * np.sin(a)
            if abs(x) < hx and abs(y) < hy:
                continue
            if y > cf + .05:
                z = -CURB_H + .004
            elif y > cb - .01:
                if rng.random() < .7:
                    continue
                z = .004
            else:
                z = .004
            # The wind piles leaves into the gutter and along the curb.
            if rng.random() < .25:
                y = cf + rng.uniform(.02, .25)
                z = -CURB_H + .004
        pts.append((x, y, z))
        proto.append(int(rng.integers(0, 8)))
        rot.append((rng.normal(0, .12), rng.normal(0, .12), rng.uniform(0, 2 * pi)))
        scale.append(rng.uniform(.85, 1.1))
    return instancer('Leaf litter', pts, dict(proto=proto, rot=rot, scale=scale), protos, coll), protos


def figure(coll):
    """A plain 1.75 m standing figure for scale."""
    b = Builder()
    m = surface.figure()

    def limb(pts, rad):
        c, r = spline(np.array(pts, float), np.array(rad, float), .03)
        t = tube(c, r, 16, cap=True)
        b.add(t['verts'], [t['quads'], t['tris']], 0)
    for s in (-1, 1):
        limb([[0, s * .1, 0], [0, s * .1, .05], [0, s * .1, .48], [0, s * .1, .92]], [.05, .055, .055, .075])
        limb([[0, s * .2, 1.42], [0, s * .24, 1.14], [0, s * .25, .82]], [.045, .04, .035])
    limb([[0, 0, .88], [0, 0, 1.1], [0, 0, 1.42], [0, 0, 1.5]], [.15, .14, .17, .07])
    limb([[0, 0, 1.49], [0, 0, 1.56]], [.05, .05])
    u, v = np.meshgrid(np.linspace(0, pi, 12), np.linspace(0, 2 * pi, 18))
    sph = np.stack([.085 * np.sin(u) * np.cos(v), .085 * np.sin(u) * np.sin(v), 1.65 + .1 * np.cos(u)], -1)
    sph = sph.transpose(1, 0, 2).reshape(-1, 3)
    i = (np.arange(11)[:, None] * 18 + np.arange(17)[None, :]).ravel()
    b.add(sph, [np.stack([i, i + 1, i + 19, i + 18], -1)], 0)
    ob = from_builder('Scale figure 1.75 m', b, [m], coll)
    return ob


def sky(sc, sun_dir):
    sc.world = bpy.data.worlds.new('Sky')
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    bg = nt.nodes['Background']
    tex = nt.nodes.new('ShaderNodeTexSky')
    tex.sky_type = 'HOSEK_WILKIE'
    tex.turbidity = 4.5
    tex.sun_direction = Vector(sun_dir).normalized()
    nt.links.new(tex.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 1.3
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 4.8
    sun.data.angle = radians(.9)
    sun.data.color = (1, .93, .84)
    sun.rotation_euler = (-Vector(sun_dir)).to_track_quat('-Z', 'Y').to_euler()
    return sun


def archive(sc, path):
    for area in getattr(bpy.context.screen, 'areas', []):
        if area.type == 'VIEW_3D':
            area.spaces.active.region_3d.view_perspective = 'CAMERA'
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
