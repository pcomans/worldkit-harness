"""A San Francisco sidewalk for the specimen: street, curb, a concrete
sidewalk with a square cutout of soil around the trunk, coastal light, and
a 1.75 m figure for scale. Fallen phyllodes lie in the cutout."""
from math import pi, radians

import bpy
import numpy as np
from mathutils import Vector

import shoots
import surface
from model import collection, mesh

from structure import CURB_Y, CURB_H   # curb face and sidewalk height
WALK_W = 3.4           # sidewalk width, curb to property line
WELL = .9              # square cutout, about 3 ft


def box(name, lo, hi, mat, coll, lift=None):
    """An axis-aligned box; `lift(x, y)` raises its top, for heaved slabs."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    c = np.array([[x, y, z] for z in (lo[2], hi[2]) for y in (lo[1], hi[1]) for x in (lo[0], hi[0])])
    if lift is not None:
        c[4:, 2] += [lift(x, y) for x, y, _ in c[4:]]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return mesh(name, c, f, [mat], collection=coll)


def grid(name, x0, x1, y0, y1, step, mat, coll, height=None):
    xs = np.arange(x0, x1 + 1e-6, step)
    ys = np.arange(y0, y1 + 1e-6, step)
    X, Y = np.meshgrid(xs, ys)
    Z = np.zeros_like(X) if height is None else height(X, Y)
    v = np.stack([X, Y, Z], -1).reshape(-1, 3)
    nx = len(xs)
    i = (np.arange(len(ys) - 1)[:, None] * nx + np.arange(nx - 1)[None]).ravel()
    f = np.stack([i, i + 1, i + 1 + nx, i + nx], -1)
    return mesh(name, v, f, [mat], collection=coll)


def ground(seed, t=None):
    """Street, curb and sidewalk. A big trunk gets a cutout widened by the
    city and slabs heaved by its roots; a young tree is staked."""
    t = t or {}
    coll = collection('Street')
    dbh = t.get('dbh_m', .3)
    conc, asph, dirt = surface.concrete(), surface.asphalt(), surface.soil()
    y_curb, y_back, h = CURB_Y, CURB_Y + WALK_W, CURB_H
    box('Street', (-80, -40, -.2), (80, y_curb - .15, 0), asph, coll)
    box('Gutter', (-80, y_curb - .15, -.2), (80, y_curb, .0), conc, coll)
    box('Curb', (-80, y_curb, -.2), (80, y_curb + .15, h), conc, coll)
    w = float(np.clip(WELL + 1.4 * max(0, dbh - .3), WELL, 1.5)) / 2
    rng0 = np.random.default_rng(seed + 31)
    heave = .07 * np.clip((dbh - .35) / .3, 0, 1)
    side = 1 if rng0.random() < .5 else -1
    # Sidewalk slabs around the cutout; on one side a root has lifted the
    # slab next to the well.
    box('Sidewalk', (-80, y_curb + .15, -.2), (-w - 1.2 * (side < 0), y_back, h), conc, coll)
    box('Sidewalk', (w + 1.2 * (side > 0), y_curb + .15, -.2), (80, y_back, h), conc, coll)
    x0 = w if side > 0 else -w - 1.2
    box('Heaved slab', (x0, y_curb + .15, -.2), (x0 + 1.2, y_back, h), conc, coll,
        lift=lambda x, y: heave * np.clip(1 - abs(x - side * w) / 1.2, 0, 1) * np.clip(1 - abs(y) / 2.2, .2, 1))
    box('Sidewalk', (-w, y_curb + .15, -.2), (w, -w, h), conc, coll)
    box('Sidewalk', (-w, w, -.2), (w, y_back, h), conc, coll)
    box('Driveways', (-80, y_back, -.2), (80, 40, h), conc, coll)
    rng = np.random.default_rng(seed + 77)

    def soil_h(X, Y):
        return h - .04 + .02 * np.sin(X * 9 + 1) * np.cos(Y * 7) + .012 * rng.standard_normal(X.shape) * 0
    grid('Tree well', -w, w, -w, w, .02, dirt, coll, soil_h)
    # Leaf litter: fallen phyllodes in the cutout and along the curb.
    dry = surface.phyllode(dry=True)
    m = shoots.Mesh()
    for i in range(420):
        if i < 260:
            p = np.array([rng.uniform(-w, w), rng.uniform(-w, w), h - .02])
        else:
            p = np.array([rng.uniform(-4, 4), y_curb - rng.uniform(.0, .12), .003])
        a = rng.uniform(0, 2 * pi)
        d = np.array([np.cos(a), np.sin(a), 0])
        shoots.phyllode(m, p, d, np.array([-d[1], d[0], 0]), rng.uniform(.05, .095), rng.uniform(.008, .014),
                        rng.uniform(-.12, .12), 1., rng.random(), rng)
    a = m.arrays()
    a['verts'][:, 2] = np.maximum(a['verts'][:, 2], np.where(a['verts'][:, 2] > .05, h - .035, .002))
    mesh('Leaf litter', a['verts'], a['faces'], [dry], point_attrs={'age': ('FLOAT', a['age']), 'shade': ('FLOAT', a['shade'])},
         uv=('vein', a['uv']), collection=coll)
    if t.get('staked'):
        stakes(t, coll)
    return coll


def stakes(t, coll):
    """Two lodgepole stakes either side of a young trunk, with rubber ties."""
    wood = surface.plain('Stake', (.2, .15, .09), .85)
    tie = surface.plain('Tree tie', (.02, .02, .02), .5)
    r = t['dbh_m'] / 2
    for sx in (-1, 1):
        x = sx * (r + .2)
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=.03, depth=2.5, location=(x, 0, 2.5 / 2 - .25))
        ob = bpy.context.object
        ob.name = 'Stake'
        ob.data.materials.append(wood)
        for c in ob.users_collection:
            c.objects.unlink(ob)
        coll.objects.link(ob)
        for z in (1.25, 1.85):
            box('Tree tie', (min(x, sx * r * .8), -.012, z), (max(x, sx * r * .8), .012, z + .035), tie, coll)


def figure(location=(1.6, .6, CURB_H), coll=None):
    """A plain 1.75 m mannequin."""
    coll = coll or collection('Scale figure')
    mat = surface.plain('Figure', (.32, .3, .28), .7)
    x, y, z0 = location
    parts = [((x - .09, y, z0 + .45), .075, .9, 'leg'), ((x + .09, y, z0 + .45), .075, .9, 'leg'),
             ((x, y, z0 + 1.2), .17, .62, 'torso'), ((x - .24, y, z0 + 1.15), .05, .62, 'arm'),
             ((x + .24, y, z0 + 1.15), .05, .62, 'arm')]
    for loc, r, length, name in parts:
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=r, depth=length, location=loc)
        ob = bpy.context.object
        ob.name = 'Figure ' + name
        ob.data.materials.append(mat)
        bpy.ops.object.shade_smooth()
        for c in ob.users_collection:
            c.objects.unlink(ob)
        coll.objects.link(ob)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=.11, location=(x, y, z0 + 1.75 - .11))
    ob = bpy.context.object
    ob.name = 'Figure head'
    ob.data.materials.append(mat)
    for c in ob.users_collection:
        c.objects.unlink(ob)
    coll.objects.link(ob)
    return coll


def light(sc):
    sc.world = bpy.data.worlds.new('Coastal sky')
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 3.4
    sky.sun_direction = Vector((-.55, -.75, .62)).normalized()
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 4.6
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 6.0
    sun.data.angle = radians(1.2)
    sun.data.color = (1, .92, .8)
    sun.rotation_euler = Vector((-.55, -.75, .62)).to_track_quat('Z', 'Y').to_euler()
    return sun
