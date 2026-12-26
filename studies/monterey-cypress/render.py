"""Grow one Monterey cypress, save it as an editable .blend and render views.

    python -B -u render.py SEED OUTDIR [--views front side back trunk foliage cones ortho]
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

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import growth  # noqa: E402
import model  # noqa: E402
import scene  # noqa: E402

VIEWS = ['front', 'side', 'back', 'trunk', 'bark', 'foliage', 'cones', 'ortho']


def settings(sc, width, height, samples, gpu):
    sc.render.engine = 'CYCLES'
    if gpu:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.refresh_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    else:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 4
    c = sc.cycles
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = .03
    c.max_bounces = 6
    c.diffuse_bounces = 3
    c.glossy_bounces = 2
    c.transmission_bounces = 4
    c.transparent_max_bounces = 8
    c.use_denoising = True
    c.denoiser = 'OPENIMAGEDENOISE'
    sc.render.resolution_x = width
    sc.render.resolution_y = height
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 92
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Base Contrast'


def aim(cam, eye, target):
    cam.location = Vector(eye)
    cam.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()


def run():
    ap = argparse.ArgumentParser(description='Grow one editable Monterey cypress.')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='New directory for this specimen')
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=96)
    ap.add_argument('--detail', type=float, default=1.)
    ap.add_argument('--cpu', action='store_true')
    ap.add_argument('--no-blend', action='store_true', help='skip the .blend (check renders)')
    ap.add_argument('--ortho-scale', type=float, default=32., help='metres across the ortho view')
    args = ap.parse_args()
    if args.seed < 0:
        ap.error('seed must be >= 0')
    args.output.mkdir(parents=True, exist_ok=False)
    out = args.output.resolve()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    settings(sc, args.width, args.width * 5 // 4, args.samples, not args.cpu)
    sun = scene.lighting(sc)
    tree, info = model.make(args.seed, args.detail)
    scene.street(tree.site)
    scene.litter(tree, args.seed)
    S = np.array([s[0] for s in tree.sprays])
    W = np.vstack([l.pts for l in tree.limbs if l.order >= 0])
    allp = np.vstack([S, W])
    lo, hi = allp.min(0), allp.max(0)
    sc['monterey_cypress_seed'] = args.seed
    # The game picks and scales a model by this: the trunk as built.
    info['dbh_measured_cm'] = growth.measured_dbh(tree)
    info['dbh_cm'] = info['dbh_measured_cm']
    info['dbh_planned_cm'] = round(tree.traits['dbh_m'] * 100, 1)
    info['bounds_m'] = [np.round(lo, 2).tolist(), np.round(hi, 2).tolist()]
    (out / 'tree.json').write_text(json.dumps(info, indent=2) + '\n')
    print(json.dumps(info))
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.name = 'Camera'
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    H = hi[2]
    Wd = max(hi[0] - lo[0], hi[1] - lo[1])
    # The figure stands beside the trunk, on the sidewalk past a cutout.
    fig_x = max(tree.traits['dbh_m'] / 2 + 1.2, tree.site.well + .6)
    fig = scene.figure(fig_x, 0.)

    lights = {}     # a flash for the cone close-up, made after the scene is saved

    def frame(name):
        cam.data.type = 'PERSP'
        cam.data.angle_y = math.radians(38)
        cam.data.clip_start = .1
        if 'flash' in lights:
            lights['flash'].hide_render = True
        sc.render.film_transparent = False
        for ob in bpy.data.objects:
            if ob.get('street') or ob.name in ('Leaf litter', 'Fallen cones'):
                ob.hide_render = name == 'ortho'
        fig.hide_render = name not in ('ortho', 'front', 'side', 'back')
        if name in ('front', 'side', 'back'):
            dist = max(H * 1.75, Wd * 2.05, 9)
            eye = {'front': (cx, cy - dist, 1.7), 'back': (cx, cy + dist, 1.7), 'side': (cx + dist, cy, 1.7)}[name]
            aim(cam, eye, (cx, cy, H * .47))
        elif name == 'trunk':
            r = tree.traits['dbh_m'] / 2
            cam.data.angle_y = math.radians(40)
            aim(cam, (-1.2 - 2 * r, -3.2 - 5 * r, 1.4), (0, 0, 1.5 + 1.5 * r))
        elif name == 'bark':
            # Square on to the bole at breast height, on the street side.
            r = tree.traits['dbh_m'] / 2
            pts = tree.limbs[0].pts
            c = pts[np.argmin(np.abs(pts[:, 2] - 1.4))]
            cam.data.angle_y = math.radians(34)
            aim(cam, (c[0] + .1, c[1] - r - 1.1 - r, 1.45), (c[0], c[1], 1.35))
        elif name in ('foliage', 'cones'):
            cam.data.angle_y = math.radians(28 if name == 'foliage' else 16)
            sun_h = np.array([scene.SUN.x, scene.SUN.y]) / np.hypot(scene.SUN.x, scene.SUN.y)
            stems = np.vstack([l.pts for l in tree.limbs if l.order == 0])

            def lit_clear(p):
                o = p[:2] - [cx, cy]
                return np.dot(o, sun_h) > .3 * np.linalg.norm(o) and \
                    np.min(np.linalg.norm(stems[:, :2] - p[:2], axis=1)) > 1.2

            def eye_for(p, back, dz):
                o = np.r_[p[:2] - [cx, cy], 0]
                return p + o / (np.linalg.norm(o) + 1e-9) * back + np.array([0, 0, dz])
            if name == 'foliage':
                # An outer spray in sun, low in the crown.
                # An outer spray in sun, in the upper crown, seen from outside
                # and a little above.
                cand = [s for s in tree.sprays if H * .45 < s[0][2] < H * .85 and lit_clear(s[0])] or tree.sprays
                p = np.array(max(cand, key=lambda s: np.hypot(*(s[0][:2] - [cx, cy])) + .2 * s[0][2])[0])
                aim(cam, eye_for(p, 1.3, .35), p)
            else:
                if not tree.cones:
                    return False
                # A leafy cluster in sun near the outside of the crown,
                # seen from just outside it: the one with the fewest sprays
                # between it and the sun and in front of it. The shoots more
                # than a quarter metre in front of the cluster are clipped
                # away, as one would hold them aside to look at it.
                sun_d = np.array(tuple(scene.SUN))
                sun_d = sun_d / np.linalg.norm(sun_d)
                C = S + np.array([s[1] for s in tree.sprays]) * .2
                leafy = [c for c in tree.cones if (np.linalg.norm(S - np.array(c[0]), axis=1) < .6).sum() >= 3]
                cand = leafy or tree.cones
                rng = np.random.default_rng(0)
                if len(cand) > 400:
                    cand = [cand[i] for i in rng.choice(len(cand), 400, replace=False)]
                back = 1.

                def blocked(q, d, L):
                    ray = q + d * np.linspace(.12, L, 16)[:, None]
                    near = C[np.abs(C - q).max(1) < L + .4]
                    return int((np.linalg.norm(near[:, None] - ray[None], axis=2) < .3).any(1).sum()) if len(near) else 0

                def score(c):
                    q = np.array(c[0])
                    e = eye_for(q, back, .2)
                    return blocked(q, sun_d, 4.) + blocked(q, (e - q) / np.linalg.norm(e - q), .25)
                p = np.array(min(cand, key=score)[0])
                print(f'cones view: {score((p,))} sprays in the way of sun or camera')
                aim(cam, eye_for(p, back, .2), p)
                cam.data.clip_start = back - .25
                # A flash at the camera, as for a close-up in the shade.
                if 'flash' not in lights:
                    lights['flash'] = bpy.data.objects.new('Flash', bpy.data.lights.new('Flash', 'POINT'))
                    lights['flash'].data.energy = 25.
                    lights['flash'].data.shadow_soft_size = .3
                    sc.collection.objects.link(lights['flash'])
                lights['flash'].location = cam.location
                lights['flash'].hide_render = False
        elif name == 'ortho':
            cam.data.type = 'ORTHO'
            cam.data.ortho_scale = args.ortho_scale * 5 / 4
            sc.render.film_transparent = True
            aim(cam, (0, -80, args.ortho_scale * 5 / 8), (0, 0, args.ortho_scale * 5 / 8))
        sun.rotation_euler = Vector({'side': (.5, -.75, .62), 'back': (.75, .5, .62)}.get(
            name, tuple(scene.SUN))).to_track_quat('Z', 'Y').to_euler()
        return True

    frame('front')
    if not args.no_blend:
        model.archive(sc, out / 'Monterey cypress.blend')
    for name in args.views:
        if frame(name):
            png = name == 'ortho'
            sc.render.filepath = str(out / (f'{name}.png' if png else f'{name}.jpg'))
            sc.render.image_settings.file_format = 'PNG' if png else 'JPEG'
            if png:
                sc.render.image_settings.color_mode = 'RGBA'
            bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    try:
        run()
    except Exception:
        traceback.print_exc()
        os._exit(1)
    sys.stdout.flush()
    os._exit(0)
