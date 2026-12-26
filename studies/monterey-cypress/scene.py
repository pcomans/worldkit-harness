"""The street round one tree: road, curb, sidewalk and the planted ground
the tree stands in (a curb cutout, a lawn strip behind the sidewalk, or a
median), shed sprigs and cones on the ground, a 1.75 m figure, sky and sun.
Every material here is one the export leaves out (STREET in
tools/lib/tree_export.py)."""
from math import pi, radians

import bpy
import numpy as np
from mathutils import Vector

import blend
import cone as cones
import surface
from model import euler, unit

FAR = 120.


def _grid(name, xs, ys, z, mat):
    gx, gy = np.meshgrid(xs, ys)
    v = np.c_[gx.ravel(), gy.ravel(), z(gx, gy).ravel()]
    nx = len(xs)
    i = np.arange(len(ys) - 1)[:, None] * nx + np.arange(nx - 1)[None]
    f = np.stack([i, i + 1, i + 1 + nx, i + nx], -1).reshape(-1, 4)
    ob = blend.mesh(name, v, f, mat)
    ob['street'] = True
    return ob


def _box(name, lo, hi, mat):
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
         (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    ob = blend.mesh(name, v, np.array(f), mat, smooth=False)
    ob['street'] = True
    return ob


def street(site):
    """Bands across y: road, curb, verge, sidewalk, lawn; a cutout at the
    origin for a curb-side tree."""
    mats = dict(walk=surface.concrete(), curb=surface.curb(), road=surface.asphalt(),
                lawn=surface.lawn(), soil=surface.soil())
    xs = np.r_[-FAR, -40, -15, -6, -2, 2, 6, 15, 40, FAR]
    flat = lambda x, y: np.zeros_like(x)
    lawn = lambda x, y: .006 * np.sin(1.7 * x + .3 * y) * np.cos(1.3 * y) - .004
    road = lambda x, y: np.full_like(x, -.15)
    lo = site.curb
    _grid('Road', xs, np.r_[-FAR, -40, -15, lo - 3, lo], road, mats['road'])
    _box('Curb', (-FAR, lo, -.15), (FAR, lo + .15, 0.), mats['curb'])
    hi = FAR
    if site.far_curb is not None:
        hi = site.far_curb
        _grid('Road', xs, np.r_[hi, hi + 3, 15, 40, FAR], road, mats['road'])
        _box('Curb', (-FAR, hi - .15, -.15), (FAR, hi, 0.), mats['curb'])
        hi -= .15
    y = lo + .15
    if site.walk is not None:
        w0, w1 = max(site.walk[0], y), site.walk[1]
        if w0 > y + .01:
            _grid('Lawn', xs, np.r_[y, w0], lawn, mats['lawn'])
        if site.kind == 'cutout':
            h = site.well
            _grid('Sidewalk', xs[xs <= -h].tolist() + [-h], np.r_[w0, w1], flat, mats['walk'])
            _grid('Sidewalk', [h] + xs[xs >= h].tolist(), np.r_[w0, w1], flat, mats['walk'])
            _grid('Sidewalk', np.r_[-h, h], np.r_[w0, -h], flat, mats['walk'])
            _grid('Sidewalk', np.r_[-h, h], np.r_[h, w1], flat, mats['walk'])
            g = np.linspace(-h, h, 24)
            _grid('Tree well', g, g, lambda x, y: -.04 + .04 * np.exp(-(x ** 2 + y ** 2) / .15), mats['soil'])
        else:
            _grid('Sidewalk', xs, np.r_[w0, w1], flat, mats['walk'])
        y = w1
    # The planted ground: fine round the trunk, coarse further off.
    g = np.r_[-FAR, -40, -15, np.linspace(-6, 6, 49), 15, 40, FAR]
    ys = g[(g > y) & (g < hi)]
    _grid('Lawn', g, np.r_[y, ys, hi], lawn, mats['lawn'])


def litter(tree, seed):
    """Shed sprigs under the crown, densest near the trunk, and fallen cones."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1167, 40]))
    reach = max(1.5, min(8., .45 * stats_width(tree)))
    n = int(3000 + 9000 * tree.traits['mature'])
    r = reach * np.sqrt(rng.uniform(0, 1, n)) ** 1.4 + tree.traits['dbh_m'] * .55
    a = rng.uniform(0, 2 * pi, n)
    V, F, G = [], [], []
    k = 0
    for i in range(n):
        x, y = r[i] * np.cos(a[i]), r[i] * np.sin(a[i])
        if tree.site.zone(np.array([y]))[0] == 'road':
            continue
        d = rng.uniform(0, 2 * pi)
        L = rng.uniform(.02, .07)
        w = .0012
        dx, dy = np.cos(d), np.sin(d)
        z = .004 + rng.uniform(0, .01)
        V += [(x - dx * L / 2 - dy * w, y - dy * L / 2 + dx * w, z), (x + dx * L / 2 - dy * w, y + dy * L / 2 + dx * w, z),
              (x + dx * L / 2 + dy * w, y + dy * L / 2 - dx * w, z + .001), (x - dx * L / 2 + dy * w, y - dy * L / 2 - dx * w, z + .001)]
        F.append((k, k + 1, k + 2, k + 3))
        G += [rng.uniform()] * 4
        k += 4
    ob = blend.mesh('Leaf litter', np.array(V), np.array(F), surface.litter(), attrs={'age': ('POINT', np.array(G))})
    ob['street'] = True
    m = int(10 + 120 * tree.traits['cones'])
    rr = reach * .8 * np.sqrt(rng.uniform(0, 1, m)) + tree.traits['dbh_m'] * .6
    aa = rng.uniform(0, 2 * pi, m)
    pos = np.stack([rr * np.cos(aa), rr * np.sin(aa), np.full(m, -.008)], 1)
    keep = tree.site.zone(pos[:, 1]) != 'road'
    pos = pos[keep]
    if not len(pos):
        return
    axis = unit(np.c_[rng.normal(0, 1, (len(pos), 2)), rng.uniform(-.3, .3, len(pos))])
    side = np.tile([0., 0., 1.], (len(pos), 1)) + rng.normal(0, .3, (len(pos), 3))
    protos = [o for o in bpy.data.objects if o.name.startswith('Cone ')]
    if protos:
        ob, _ = blend.instancer('Fallen cones', pos, euler(axis, side), rng.uniform(.026, .034, len(pos)),
                                rng.integers(0, len(protos), len(pos)).astype(float), protos,
                                extra={'weather': rng.uniform(.5, 1., len(pos))})
        ob['street'] = True


def stats_width(tree):
    S = np.array([s[0] for s in tree.sprays])
    return float(np.ptp(S[:, 0]) + np.ptp(S[:, 1])) / 2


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
    bpy.ops.object.select_all(action='DESELECT')
    for ob in parts:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = 'Scale figure 1.75 m'
    return ob


SUN = Vector((-.75, -.5, .62)).normalized()     # towards the sun: from the street side, behind the camera


def lighting(sc):
    world = bpy.data.worlds.new('Coastal sky')
    sc.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 3.2
    sky.sun_direction = SUN
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 3.6
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 5.5
    sun.data.angle = radians(1.)
    sun.data.color = (1, .94, .86)
    sun.rotation_euler = SUN.to_track_quat('Z', 'Y').to_euler()
    return sun
