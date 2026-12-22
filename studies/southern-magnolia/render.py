"""Grow one editable southern magnolia and optionally render it.

python -B -u render.py SEED OUTPUT_DIR [--dbh CM] [--views front side trunk foliage lineup]
"""
import argparse
import json
import math
import os
import sys
import traceback
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

import model

VIEWS = ['front', 'side', 'trunk', 'bark', 'foliage', 'bloom', 'lineup']


def setup(sc, args):
    sc.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    if args.device == 'GPU':
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    else:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 4
    sc.cycles.samples = args.samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = .03
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 4
    sc.render.resolution_x = args.width
    sc.render.resolution_y = args.width * 3 // 4
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.world = bpy.data.worlds.new('Sky')
    sc.world.use_nodes = True
    nt = sc.world.node_tree
    bg = nt.nodes.get('Background')
    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'HOSEK_WILKIE'
    sky.turbidity = 2.6
    sky.sun_direction = Vector((-.55, -.8, .62)).normalized()
    nt.links.new(sky.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 5.5
    bpy.ops.object.light_add(type='SUN')
    sun = bpy.context.object
    sun.name = 'Sun'
    sun.data.energy = 5.2
    sun.data.angle = math.radians(1.2)
    sun.data.color = (1, .93, .84)
    sun.rotation_euler = (-sky.sun_direction).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    return sun, cam


def run():
    ap = argparse.ArgumentParser(description='Grow one editable southern magnolia.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='New directory for this specimen')
    ap.add_argument('--dbh', type=float, help='Trunk diameter at breast height, cm (default: from the seed)')
    ap.add_argument('--bloom', type=float, default=.03, help='Share of shoots with a bud, flower or cone')
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=96)
    ap.add_argument('--device', choices=['GPU', 'CPU'], default='GPU')
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    args = ap.parse_args()
    if args.seed < 0 or args.width < 16 or args.samples < 1:
        ap.error('Expected seed >= 0, width >= 16 and samples >= 1')
    args.output.mkdir(parents=True, exist_ok=False)
    os.chdir(args.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sun, cam = setup(sc, args)
    tree, placed, stats, fig = model.make(args.seed, args.dbh, args.bloom)
    sc['magnolia_seed'] = args.seed
    sc['magnolia_dbh_cm'] = stats['dbh_cm']
    print(json.dumps(stats))
    Path('tree.json').write_text(json.dumps(stats, indent=2) + '\n')
    lp = placed['pos']
    lo, hi = lp.min(0), lp.max(0)
    p = tree['params']

    def look(at, frm, fov):
        cam.location = Vector(frm)
        cam.rotation_euler = (Vector(at) - Vector(frm)).to_track_quat('-Z', 'Y').to_euler()
        cam.data.type = 'PERSP'
        cam.data.angle_y = math.radians(fov)

    def frame(name):
        fig.hide_render = name != 'lineup'
        # Close-ups into the crown get the exposure the eye would give them.
        sc.view_settings.exposure = .6 if name in ('foliage', 'bloom') else 0.
        sc.render.resolution_x = args.width
        sc.render.resolution_y = args.width * 3 // 4
        top = hi[2]
        span = max(top + .3, (hi[0] - lo[0]) * .75 + .5)
        if name in ('front', 'side'):
            fov = 30
            dist = 1.12 * span / 2 / math.tan(math.radians(fov/2)) + .5*(hi[1]-lo[1])
            mid = top/2 + .1
            if name == 'front':
                look((0, 0, mid), (0, -dist, 1.6), fov)
            else:
                look((0, 0, mid), (dist*.94, -dist*.34, 1.6), fov)
        elif name == 'trunk':
            h = (p['fork'] or p['clear']) + .7
            look((0, 0, h*.47), (-.7, -1.2*h - .5, 1.1), 40)
        elif name == 'bark':
            r = p['dbh_cm']/200
            look((0, 0, 1.15), (-.25, -(r + .6), 1.3), 40)
        elif name == 'foliage':
            # The outer leaves nearest the viewer, low in the crown.
            # Outer leaves on the camera side, at mid crown height.
            band = (lp[:, 2] > lo[2] + .3*(hi[2] - lo[2])) & (lp[:, 2] < lo[2] + .6*(hi[2] - lo[2]))
            near = lp[band & (lp[:, 1] < np.percentile(lp[band, 1], 4))]
            target = near[np.argmin(np.abs(near[:, 0] - np.median(near[:, 0])))]
            look(target + (0, .1, -.05), target + (.3, -1.15, -.25), 34)
        elif name == 'bloom':
            # A flower (else a bud or cone) on the camera side that the
            # camera can see: the first, from the front, with no leaf
            # between.
            if 'Flowers' in bpy.data.objects:
                fl = bpy.data.objects['Flowers'].data
                fp = np.array([v.co for v in fl.vertices])
                kind = np.array([a.value for a in fl.attributes['proto'].data])
                order = np.lexsort((fp[:, 1], ~((kind >= 2) & (kind <= 5))))
            else:
                fp, order = lp, np.argsort(lp[:, 1])
            dg = bpy.context.evaluated_depsgraph_get()
            off = Vector((.2, -.6, .28))
            target = fp[order[0]]
            for i in order[:60]:
                at = Vector(fp[i]) + Vector((0, 0, .03))
                hit, loc, *_ = sc.ray_cast(dg, at + off, -off.normalized(), distance=off.length)
                if not hit or (loc - (at + off)).length > off.length - .12:
                    target = fp[i]
                    break
            look(Vector(target) + Vector((0, 0, .03)), Vector(target) + Vector((0, 0, .03)) + off, 30)
        elif name == 'lineup':
            # One orthographic scale for every seed: 16 m of height.
            sc.render.resolution_x = args.width * 2 // 3
            sc.render.resolution_y = args.width
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = 16.
            cam.location = Vector((0, -60, 7.7))
            cam.rotation_euler = (math.pi/2, 0, 0)
            fig.location = (.75 + .25*min(1, p['dbh_cm']/30), -1.6, 0)
        az = math.atan2(cam.location.y, cam.location.x)
        # Sun behind the camera's left shoulder, high: lit front, soft shade.
        sd = Vector((math.cos(az - .75), math.sin(az - .75), 1.15)).normalized()
        sun.rotation_euler = (-sd).to_track_quat('-Z', 'Y').to_euler()

    frame('front')
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('Magnolia.blend'), compress=True)
    for name in args.views:
        frame(name)
        sc.render.filepath = os.path.abspath(name + '.jpg')
        bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        sys.stdout.flush()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
