"""The street around one tree: a concrete sidewalk with the tree in a square
cutout, a curb, the street, sky and sun, cameras and a 1.75 m figure."""
from math import radians, tan

import bpy
import numpy as np
from mathutils import Vector

import materials
from model import make_mesh, collection


def box(name, lo, hi, mat, coll):
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
         (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    ob = make_mesh(name, v, f, None, (mat,), coll=coll)
    ob.data.polygons.foreach_set('use_smooth', np.zeros(6, bool))
    return ob


def grid(name, x, y, z, mat, coll):
    gx, gy = np.meshgrid(x, y)
    v = np.c_[gx.ravel(), gy.ravel(), z(gx, gy).ravel()]
    nx = len(x)
    i = np.arange(len(y) - 1)[:, None] * nx + np.arange(nx - 1)[None]
    f = np.stack([i, i + 1, i + 1 + nx, i + nx], -1).reshape(-1, 4)
    return make_mesh(name, v, list(f), None, (mat,), coll=coll)


def street(rng, well, curb=.75, plaza=False):
    """Sidewalk on y < curb with the tree well at the origin, curb, street
    beyond; or, for a plaza tree, paving all round."""
    coll = collection('Street')
    h = well / 2
    if plaza:
        curb = 400.
    concrete, asphalt, soil, curb_mat = materials.concrete(), materials.asphalt(), materials.soil(), materials.curb()
    flat = lambda x, y: np.zeros_like(x)
    edge = np.r_[-400, -60, -20, -6, -h, h, 6, 20, 60, 400]
    far = [v for v in (6, 20, 60) if v < curb]
    ys = np.r_[-400, -60, -20, -6, -h, h, far, curb]
    grid('Sidewalk', np.r_[-400, -60, -20, -6, -h], ys, flat, concrete, coll)
    grid('Sidewalk ', np.r_[h, 6, 20, 60, 400], ys, flat, concrete, coll)
    grid('Sidewalk  ', np.r_[-h, h], np.r_[-400, -60, -20, -6, -h], flat, concrete, coll)
    grid('Sidewalk   ', np.r_[-h, h], np.r_[h, far, curb], flat, concrete, coll)
    if not plaza:
        box('Curb', (-400, curb, -.16), (400, curb + .15, 0.), curb_mat, coll)
        grid('Street', edge, np.r_[curb + .15, 4, 12, 60, 400], lambda x, y: np.full_like(x, -.15), asphalt, coll)
    # Soil a little below the slab, mounded where the roots lift it.
    xs = np.linspace(-h, h, 40)
    mound = lambda x, y: -.05 + .05 * np.exp(-(x ** 2 + y ** 2) / .12) + .006 * np.sin(31 * x) * np.cos(27 * y)
    grid('Tree well', xs, xs, mound, soil, coll)
    for k, (lo, hi) in enumerate([((-h, -h, -.2), (h, -h + .01, 0)), ((-h, h - .01, -.2), (h, h, 0)),
                                  ((-h, -h, -.2), (-h + .01, h, 0)), ((h - .01, -h, -.2), (h, h, 0))]):
        box('Well edge %d' % k, lo, hi, concrete, coll)
    return well


def figure(location):
    """A plain 1.75 m figure for scale."""
    coll = collection('Scale figure')
    mat = materials.figure()
    x, y = location
    parts = []
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(radius=.068, depth=.86, location=(x + side * .1, y, .43))
        parts.append(bpy.context.object)
        bpy.ops.mesh.primitive_cylinder_add(radius=.042, depth=.62, location=(x + side * .245, y, 1.13))
        parts.append(bpy.context.object)
    bpy.ops.mesh.primitive_cylinder_add(radius=.17, depth=.62, location=(x, y, 1.15))
    parts.append(bpy.context.object)
    parts[-1].scale = (1, .62, 1)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=.105, location=(x, y, 1.645))
    parts.append(bpy.context.object)
    for p in parts:
        p.data.materials.append(mat)
        for c in p.users_collection:
            c.objects.unlink(p)
        coll.objects.link(p)
    return coll


def sky(sc, sun_heading=-50., sun_elevation=42.):
    sc.world = bpy.data.worlds.new('Sky')
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    bg = nt.nodes.get('Background')
    tex = nt.nodes.new('ShaderNodeTexSky')
    tex.sky_type = 'HOSEK_WILKIE'
    tex.turbidity = 2.6
    direction = Vector((np.cos(radians(sun_heading)), np.sin(radians(sun_heading)), np.tan(radians(sun_elevation)))).normalized()
    tex.sun_direction = direction
    nt.links.new(tex.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 6.
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.data.energy = 5.2
    sun.data.angle = radians(.55)
    sun.data.color = (1, .93, .84)
    sun.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()
    return sun


def camera(sc):
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    return cam


def aim(cam, location, target, fov=None, ortho=None):
    cam.location = Vector(location)
    cam.rotation_euler = (Vector(target) - Vector(location)).to_track_quat('-Z', 'Y').to_euler()
    if ortho:
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = ortho
    else:
        cam.data.type = 'PERSP'
        cam.data.angle_y = radians(fov)


def frame_whole(lo, hi, fov, heading):
    """A camera at eye height that fits the whole tree."""
    centre = (lo + hi) / 2
    height = hi[2] - min(lo[2], 0)
    half_v = radians(fov) / 2
    width = max(hi[0] - lo[0], hi[1] - lo[1])
    dist = max(height * .62 / tan(half_v), width * .62 / tan(half_v) * .75 + width / 2, 9.)
    d = np.array([np.sin(radians(heading)), -np.cos(radians(heading)), 0.])
    loc = np.array([centre[0], centre[1], 0.]) + d * dist + np.array([0, 0, 1.6])
    target = np.array([centre[0], centre[1], height * .47])
    return loc, target
