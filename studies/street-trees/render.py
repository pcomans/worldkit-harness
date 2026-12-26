"""Grow one editable street specimen and save it for the standard game export."""
import argparse
import json
from pathlib import Path

import bpy
from mathutils import Vector

from growth import catalogue, wood
import finish
import model
import sprays
import stage
import surface


def crown(species, seed, tree, bark):
    sk = species.grow(seed)
    model.build_wood(sk, {'bark': bark}, model.collection('Wood', tree))
    hidden = model.collection('Shoot prototypes', tree)
    hidden.hide_render = hidden.hide_viewport = True
    foliage = model.collection('Foliage', tree)
    mats = [finish.leaves(species), surface.twig(), surface.plain('Filaments', (.51, .015, .01))]
    frames = wood.spray_frames(sk.site_dir)
    rots = model.euler(frames)
    for index in range(wood.PROTOTYPES):
        a = sprays.spray(species, index)
        ob = model.mesh(f'Spray {index}', a['verts'], a['faces'], mats, slots=a['slot'],
                        point_attrs={'age': ('FLOAT', a['age']), 'shade': ('FLOAT', a['shade'])},
                        uv=('vein', a['uv']), collection=hidden)
        mask = sk.site_proto == index
        if mask.any():
            model.instancer(f'Shoots {index}', sk.sites[mask], rots[mask], sk.site_size[mask], ob, foliage)
    return sk.traits


def main():
    species = catalogue()
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('seed', type=int)
    ap.add_argument('output', type=Path)
    ap.add_argument('variant', choices=species)
    ap.add_argument('--views', nargs='*', choices=['front', 'side', 'trunk', 'foliage'], default=[])
    ap.add_argument('--width', type=int, default=1600)
    ap.add_argument('--samples', type=int, default=64)
    a = ap.parse_args()
    s = species[a.variant]
    out = a.output.resolve()
    out.mkdir(parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = a.samples
    sc.render.resolution_x = sc.render.resolution_y = a.width
    sc.render.resolution_percentage = 100
    sc['variant'], sc['seed'] = s.variant, str(a.seed)
    tree = model.collection(s.variant)
    bark = finish.bark(s)
    if s.habit in ('tuft', 'palm'):
        from fronds import grow
        traits = grow(s, a.seed, tree, bark)
    else:
        traits = crown(s, a.seed, tree, bark)
    stage.ground(a.seed, traits)
    bpy.data.materials['Dry phyllode'].name = 'Leaf litter'
    stage.figure()
    stage.light(sc)
    bpy.ops.object.camera_add()
    cam = sc.camera = bpy.context.object
    h, w = traits['height_m'], traits['spread_m']
    distance = 2 * max(h, w)
    views = {'front': ((0, -distance, h*.46), (0, 0, h*.49)),
             'side': ((distance, 0, h*.46), (0, 0, h*.49)),
             'trunk': ((1, -3, 1.5), (0, 0, 1.5)),
             'foliage': ((0, -w*.63-1., h*.71), (0, 0, h*.71))}
    for view in ['front', *a.views]:
        eye, target = views[view]
        cam.location = eye
        cam.rotation_euler = (Vector(target)-Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
        if view in a.views:
            sc.render.filepath = str(out / (view+'.png'))
            bpy.ops.render.render(write_still=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out / (s.variant+'.blend')), compress=True)
    (out/'tree.json').write_text(json.dumps(traits, indent=1, default=float)+'\n')


if __name__ == '__main__':
    main()
