"""Grow several seeds side by side at one scale, with a 1.75 m figure."""
import argparse
import math
import os
import sys
import traceback
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

import model
import surface


def figure(x, mat):
    """A plain 1.75 m standing figure, feet at the origin of x."""
    parts = []

    def add(op, loc, **kw):
        op(location=loc, **kw)
        ob = bpy.context.object
        ob.data.materials.append(mat)
        parts.append(ob)
        return ob

    for s in (-1, 1):
        add(bpy.ops.mesh.primitive_cylinder_add, (x + s * .09, 0, .43), radius=.065, depth=.86)
        add(bpy.ops.mesh.primitive_cylinder_add, (x + s * .23, 0, 1.12), radius=.042, depth=.62)
    torso = add(bpy.ops.mesh.primitive_cylinder_add, (x, 0, 1.15), radius=.17, depth=.6)
    torso.scale = (1, .62, 1)
    add(bpy.ops.mesh.primitive_cylinder_add, (x, 0, 1.5), radius=.05, depth=.1)
    add(bpy.ops.mesh.primitive_uv_sphere_add, (x, 0, 1.645), radius=.105)
    for ob in parts:
        bpy.ops.object.select_all(action='DESELECT')
    return parts


def run():
    ap = argparse.ArgumentParser(description='Seeds side by side at one scale.')
    ap.add_argument('output', type=Path, help='JPEG to write')
    ap.add_argument('--seeds', type=int, nargs='+', default=list(range(1, 11)))
    ap.add_argument('--width', type=int, default=2800)
    ap.add_argument('--samples', type=int, default=48)
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    if a.gpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.cycles.samples = a.samples
    sc.cycles.use_denoising = True
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94

    x = 0.
    placed = []
    gap = .6
    fig_mat = surface.figure()
    for i, seed in enumerate(a.seeds):
        before = set(bpy.data.objects)
        tree, stats = model.make(seed)
        pos = tree['shoots']['pos']
        P = np.array(tree['graph'].pos)
        lo = min(P[:, 0].min(), pos[:, 0].min())
        hi = max(P[:, 0].max(), pos[:, 0].max())
        if i == 1:
            figure(x + .35, fig_mat)
            x += .7 + gap
        shift = x - lo
        for ob in set(bpy.data.objects) - before:
            if ob.users_collection and ob.users_collection[0].name.startswith('Swamp myrtle'):
                ob.location.x += shift
        # Frame to the real top: shoots reach a spray's length above the last site.
        placed.append((seed, x + (hi - lo) / 2, max(P[:, 2].max(), pos[:, 2].max()) + .3))
        x += hi - lo + gap
    total = x - gap
    ground = model.mesh('Ground', [(-50, -50, 0), (total + 50, -50, 0), (total + 50, 50, 0), (-50, 50, 0)],
                        [(0, 1, 2, 3)], [surface.concrete()])
    sc.world = bpy.data.worlds.new('Sky')
    nt = sc.world.node_tree if sc.world.node_tree else None
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 2.6
    sun_dir = Vector((-.55, -1, .95)).normalized()
    sky.sun_direction = sun_dir
    nt.links.new(sky.outputs[0], nt.nodes.get('Background').inputs[0])
    nt.nodes.get('Background').inputs[1].default_value = 5.5
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.data.energy = 5.2
    sun.data.angle = math.radians(1.2)
    sun.rotation_euler = (-sun_dir).to_track_quat('-Z', 'Y').to_euler()
    top = max(h for _, _, h in placed) + .4
    bpy.ops.object.camera_add(location=(total / 2, -200, top / 2 - .2), rotation=(math.pi / 2, 0, 0))
    cam = bpy.context.object
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = total + 1.0
    sc.camera = cam
    sc.render.resolution_x = a.width
    sc.render.resolution_y = int(a.width * (top + .2) / (total + 1.0))
    sc.render.filepath = str(a.output.resolve())
    bpy.ops.wm.save_as_mainfile(filepath=str(a.output.with_suffix('.blend').resolve()), compress=True)
    bpy.ops.render.render(write_still=True)
    print('placed', placed)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        sys.stdout.flush()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
