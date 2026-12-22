"""Grow one New Zealand Christmas tree, save its editable scene and render views.

python -B -u render.py SEED OUTPUT_DIR [--views front side trunk foliage scale]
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

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import model  # noqa: E402

VIEWS = ['front', 'side', 'bare', 'trunk', 'bark', 'foliage', 'scale']
LINEUP_HEIGHT = 17.      # metres covered by the vertical of every scale view


def setup(sc, width, samples, aspect):
    sc.render.engine = 'CYCLES'
    sc.render.threads_mode = 'FIXED'; sc.render.threads = 4
    c = sc.cycles
    c.samples = samples; c.use_adaptive_sampling = True; c.adaptive_threshold = .05
    c.adaptive_min_samples = min(8, samples)
    c.max_bounces = 4; c.diffuse_bounces = 2; c.glossy_bounces = 1; c.transmission_bounces = 2
    c.use_denoising = True
    sc.render.resolution_x = width; sc.render.resolution_y = int(width*aspect)
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 94
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Base Contrast'


def sky(sc):
    sc.world = bpy.data.worlds.new('Sky'); sc.world.use_nodes = True
    nt = sc.world.node_tree; bg = nt.nodes.get('Background')
    s = nt.nodes.new('ShaderNodeTexSky'); s.sky_type = 'HOSEK_WILKIE'; s.turbidity = 3.2
    s.sun_direction = Vector((-.6, -1, .9)).normalized()
    nt.links.new(s.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = 5.5
    bpy.ops.object.light_add(type='SUN'); sun = bpy.context.object
    sun.name = 'Sun'; sun.data.energy = 5.6; sun.data.angle = .05; sun.data.color = (1, .92, .8)
    sun.rotation_euler = Vector((.6, 1, -.9)).to_track_quat('-Z', 'Y').to_euler()
    return sun


def run():
    ap = argparse.ArgumentParser(description='Grow one editable New Zealand Christmas tree.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='new directory for this specimen')
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=64)
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    ap.add_argument('--bloom', type=float, default=0.,
                    help='share of shoots in flower, 0 (most of the year) to 1 (peak, May-July in SF)')
    a = ap.parse_args()
    if a.seed < 0 or a.width < 16 or a.samples < 1 or not 0 <= a.bloom <= 1:
        ap.error('expected seed >= 0, width >= 16, samples >= 1, 0 <= bloom <= 1')
    a.output.mkdir(parents=True, exist_ok=False)
    os.chdir(a.output)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    setup(sc, a.width, a.samples, .75)
    tree = model.make(a.seed, a.bloom)
    sun = sky(sc)
    sun_to = -Vector((.6, 1, -.9)).normalized()      # toward the sun
    fig = model.figure((-1.35, -.9))
    fig.hide_render = True
    bpy.ops.object.camera_add(); cam = bpy.context.object; cam.name = 'Camera'
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'; cam.data.angle_y = math.radians(38)
    model.organise(sc)

    lo = np.minimum(tree.pos.min(0), tree.sites.min(0)); hi = np.maximum(tree.pos.max(0), tree.sites.max(0))
    stats = dict(tree.stats, bloom=a.bloom)
    stats['bounds_m'] = [lo.round(2).tolist(), hi.round(2).tolist()]
    sc['nzxmas_seed'] = str(a.seed)
    Path('tree.json').write_text(json.dumps(stats, indent=2) + '\n')
    print(stats, flush=True)

    def look(pt, target):
        cam.location = pt
        cam.rotation_euler = (Vector(target) - Vector(pt)).to_track_quat('-Z', 'Y').to_euler()

    def frame(name):
        cam.data.type = 'PERSP'; cam.data.angle_y = math.radians(38)
        fig.hide_render = True
        for ob in bpy.data.collections['Tree foliage'].objects:
            ob.hide_render = name == 'bare'
        sc.render.resolution_y = int(sc.render.resolution_x*.75)
        mid = Vector(((lo[0] + hi[0])/2, (lo[1] + hi[1])/2, hi[2]*.5))
        dist = max(15., 1.75*(hi[2] + .5), 1.3*(hi[0] - lo[0] + 2))
        if name in ('front', 'bare'):
            look((mid.x, -dist, 1.6), (mid.x, 0, hi[2]*.47))
        elif name == 'side':
            look((dist, mid.y, 1.6), (0, mid.y, hi[2]*.47))
        elif name == 'trunk':
            cam.data.angle_y = math.radians(50)
            look((.45, -3.0, 1.05), (0, 0, 1.2))
        elif name == 'bark':
            # The trunk at chest height, close enough to read the bark.
            r = float(np.interp(1.1, tree.pos[tree.chains[0], 2], tree.radius[tree.chains[0]]))
            p = tree.pos[tree.chains[0]][np.argmin(np.abs(tree.pos[tree.chains[0], 2] - 1.1))]
            cam.data.angle_y = math.radians(36)
            look((p[0] + .25, p[1] - r - 1.05, 1.2), (p[0], p[1], 1.05))
        elif name == 'foliage':
            # A sunlit shoot on the crown's outside, seen from outside the
            # crown with the sun to one side, nothing in between.
            S = tree.sites
            ax_ = np.array([(lo[0] + hi[0])/2, (lo[1] + hi[1])/2])
            n = S[:, :2] - ax_
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
            sun_h = np.array(sun_to[:2]); sun_h /= np.linalg.norm(sun_h)
            ok = np.flatnonzero((tree.site_light > .7) & (n@sun_h > .45)
                                & (S[:, 2] > tree.stats['clearance_m'] + .8) & (S[:, 2] < hi[2] - .8))
            if len(ok) == 0:
                raise ValueError('no sunlit outer shoot for the foliage view')
            best, pick_ = None, None
            for j in ok[np.argsort(-tree.site_light[ok])][:400]:
                t = S[j]
                eye = np.r_[t[:2] + n[j]*1.0, t[2] + .2]
                seg = eye - t; L = np.linalg.norm(seg)
                u = np.clip(((S - t)@seg)/L**2, 0, 1)
                d = np.linalg.norm(S - (t + u[:, None]*seg), axis=1)
                block = int(((d < .3) & (u > .3)).sum())
                if best is None or block < best:
                    best, pick_ = block, (eye, t)
                if block == 0:
                    break
            eye, t = pick_
            cam.data.angle_y = math.radians(40)
            look(tuple(eye), (t[0], t[1], t[2] + .08))
        elif name == 'scale':
            fig.hide_render = False
            cam.data.type = 'ORTHO'; cam.data.ortho_scale = LINEUP_HEIGHT
            sc.render.resolution_y = int(sc.render.resolution_x/.8)
            look((0, -80, LINEUP_HEIGHT/2 - .6), (0, 0, LINEUP_HEIGHT/2 - .6))

    frame('front')
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath('NZChristmasTree.blend'), compress=True)
    for name in a.views:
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
