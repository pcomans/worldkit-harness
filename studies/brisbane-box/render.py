"""Grow one editable Brisbane box and optionally render it.

    python -B -u render.py SEED OUTPUT_DIR [--dbh INCHES] [--views ...]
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
import measure  # noqa: E402
import model  # noqa: E402
import scene  # noqa: E402

VIEWS = ['front', 'lineup', 'trunk', 'foliage', 'crown']
LINEUP_HEIGHT = 19.0   # metres shown top to bottom in every lineup tile


def look(cam, at, frm):
    cam.location = Vector(frm)
    cam.rotation_euler = (Vector(at) - Vector(frm)).to_track_quat('-Z', 'Y').to_euler()


def measure_dbh(g):
    """Diameter at 1.37 m as a tape reads it: the perimeter of the convex
    hull of the finished trunk (bark relief included, branches not), over pi."""
    dg = bpy.context.evaluated_depsgraph_get()
    ob = bpy.data.objects['Wood'].evaluated_get(dg)
    me = ob.to_mesh()
    V = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', V)
    ob.to_mesh_clear()
    # The stem alone: a temporary branch at breast height is not trunk.
    a, b = bpy.data.objects['Wood']['stem_verts']
    V = V.reshape(-1, 3)[a:b]
    P, r = g['P'], g['r']
    i = min(g['paths'][0], key=lambda k: abs(P[k][2] - 1.37))
    near = (np.abs(V[:, 2] - 1.37) < .025) & (np.hypot(V[:, 0] - P[i][0], V[:, 1] - P[i][1]) < r[i] * 2 + .05)
    pts = sorted(map(tuple, V[near, :2].astype(float)))

    def half(seq):
        h = []
        for p in seq:
            while len(h) > 1 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0:
                h.pop()
            h.append(p)
        return h[:-1]
    hull = np.array(half(pts) + half(pts[::-1]))
    return float(np.linalg.norm(np.diff(np.vstack([hull, hull[:1]]), axis=0), axis=1).sum() / np.pi)


def run():
    ap = argparse.ArgumentParser(description='Grow one editable Brisbane box (Lophostemon confertus).')
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path, help='new directory for this specimen')
    ap.add_argument('--dbh', type=float, help='trunk diameter at breast height, inches (default: drawn from the seed)')
    ap.add_argument('--width', type=int, default=1200)
    ap.add_argument('--samples', type=int, default=64)
    ap.add_argument('--views', nargs='*', choices=VIEWS, default=[])
    ap.add_argument('--device', choices=['CPU', 'GPU'], default='CPU')
    a = ap.parse_args()
    if a.seed < 0 or a.width < 16 or a.samples < 1:
        ap.error('expected seed >= 0, width >= 16 and samples >= 1')
    a.output.mkdir(parents=True, exist_ok=False)
    out = a.output.resolve()

    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = 'METRIC'
    g, mats, protos = model.make(a.seed, a.dbh)
    spec, st = g['spec'], g['stats']
    env = bpy.data.collections.new('Sidewalk')
    sc.collection.children.link(env)
    trunk_r = float(g['r'][g['paths'][0][3]])
    site = spec['site']
    scene.ground(a.seed, env, site, trunk_r)
    scene.litter(a.seed, env, mats, spec['width'] / 2, site)
    fig = scene.figure(env)
    fig.location = (-min(spec['width'] / 2 + .6, 6.5), -site['hy'] - .8, 0)
    fig.rotation_euler = (0, 0, math.radians(-90))
    sun_dir = (-.5, .62, .78)
    sun = scene.sky(sc, sun_dir)

    sc.render.engine = 'CYCLES'
    cy = sc.cycles
    if a.device == 'GPU':
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'METAL'
        cy.device = 'GPU'
    else:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = 4
    cy.samples = a.samples
    cy.use_adaptive_sampling = True
    cy.adaptive_threshold = .03
    cy.use_denoising = True
    cy.max_bounces = 6
    cy.diffuse_bounces = 3
    cy.glossy_bounces = 2
    cy.transmission_bounces = 4
    cy.transparent_max_bounces = 8
    sc.render.use_persistent_data = True
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Base Contrast'
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 94

    cam_data = bpy.data.cameras.new('Camera')
    cam = bpy.data.objects.new('Camera', cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam_data.sensor_fit = 'VERTICAL'
    H, W = spec['height'], spec['width']
    sites = g['sites']['pos']
    lo, hi = sites.min(0), sites.max(0)
    top = float(hi[2])

    def frame(view):
        fig.hide_render = view != 'lineup'
        # Close-ups inside the crown's shade are exposed for the leaves.
        sc.view_settings.exposure = {'foliage': .85, 'crown': 1.3, 'trunk': .3}.get(view, .45)
        cam_data.type = 'PERSP'
        cam_data.clip_start = .02
        sc.render.resolution_x, sc.render.resolution_y = a.width, a.width * 4 // 3
        if view == 'front':
            cam_data.angle_y = math.radians(38)
            span = max(top + .6, (hi[0] - lo[0] + 1.5) * 4 / 3)
            d = span / 2 / math.tan(math.radians(19)) * 1.06
            look(cam, (0, 0, span / 2 - .25), (-d * .18, d, 1.7))
            look(cam, (0, 0, span * .5 - .25 + (span * .5 - 1.7) * .0), (-d * .18, d, 1.7))
        elif view == 'lineup':
            cam_data.type = 'ORTHO'
            cam_data.ortho_scale = LINEUP_HEIGHT
            cam.location = (-1.0, 80, LINEUP_HEIGHT / 2 - .4)
            cam.rotation_euler = (math.radians(90), 0, math.radians(180))
        elif view == 'trunk':
            cam_data.angle_y = math.radians(40)
            d = 1.2 + 2.6 * spec['dbh_m']
            look(cam, (0, 0, .95), (-d * .3, d * .95, 1.05))
            sc.render.resolution_x, sc.render.resolution_y = a.width * 4 // 3, a.width
        elif view == 'foliage':
            # A sunlit outer shoot on the street side, seen from outside the crown.
            mid = spec['crown_base'] + (top - spec['crown_base']) * .4
            score = sites[:, 1] - np.abs(sites[:, 2] - mid) * .35 - np.abs(sites[:, 0]) * .6
            p = sites[int(score.argmax())]
            cam_data.angle_y = math.radians(34)
            look(cam, p + np.array([0, -.1, .1]), p + np.array([-.2, 1.05, .05]))
            sc.render.resolution_x, sc.render.resolution_y = a.width * 4 // 3, a.width
        elif view == 'crown':
            cam_data.angle_y = math.radians(64)
            look(cam, (0, 0, spec['crown_base'] + 2.6), (.6, .85, 1.6))
            sc.render.resolution_x, sc.render.resolution_y = a.width, a.width * 4 // 3

    frame('front')
    sc['brisbane_box_seed'] = a.seed
    st.update(sites_bounds_m=[lo.round(3).tolist(), hi.round(3).tolist()], trunk_radius_base_m=round(trunk_r, 3))
    st['dbh_measured_in'] = round(measure_dbh(g) / .0254, 2)
    side = measure._side(g)
    st['side_sky'] = measure.side_gap(g, side)
    st['outline'] = measure.outline(g, side)
    st['clearance_m'] = measure.clearance(g)
    st['cutout_ft'] = [round(2 * site['hx'] / scene.FT, 1), round(2 * site['hy'] / scene.FT, 1)]
    (out / 'tree.json').write_text(json.dumps(st, indent=2, default=float) + '\n')
    print(json.dumps(st, default=float))
    os.chdir(out)
    scene.archive(sc, out / 'BrisbaneBox.blend')
    for v in a.views:
        frame(v)
        sc.render.filepath = str(out / (v + '.jpg'))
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
