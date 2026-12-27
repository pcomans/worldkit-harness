"""Run as a standalone process with an output directory and shelter dimensions."""

import argparse
from pathlib import Path

import bpy
from mathutils import Vector

from shelter import Shelter, build, finishes, surface


def stage(scene, design):
    group = bpy.data.collections.new("Studio")
    scene.collection.children.link(group)

    def aim(name, data, at, target):
        obj = bpy.data.objects.new(name, data)
        group.objects.link(obj)
        obj.location = at
        obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
        return obj

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.render.resolution_x, scene.render.resolution_y = 1280, 880
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes.get("Background")
    sky.inputs[0].default_value = (0.67, 0.81, 1.0, 1.0)
    sky.inputs[1].default_value = 0.87

    concrete = surface("Paving", "bcb7ae", 0.83, grain=0.32)
    g = bpy.data.meshes.new("Floor")
    g.from_pydata([(-80, -80, 0), (80, -80, 0), (80, 80, 0), (-80, 80, 0)], [], [(0, 1, 2, 3)])
    g.materials.append(concrete)
    group.objects.link(bpy.data.objects.new("Floor", g))
    for name, kind, at, energy, colour, size in [
        ("Sun", "SUN", (-5, -3, 7), 4.1, (1, 0.87, 0.71), 0.075),
        ("Softbox", "AREA", (3, -3, 4.5), 270, (1, 0.94, 0.86), 5),
        ("Edge", "AREA", (-2, 2, 5), 510, (0.84, 0.92, 1), 3),
    ]:
        data = bpy.data.lights.new(name, kind)
        data.energy = energy
        data.color = colour
        if kind == "AREA":
            data.size = size
        else:
            data.angle = size
        aim(name, data, at, (0, 0, 1))

    def camera(name, position, target, lens):
        data = bpy.data.cameras.new(name)
        data.lens = lens
        return aim(name, data, position, target)

    length = design.length
    main = camera("Boarding side", (0.91 * length, -1.69 * length, 3.15), (0, 0.04, 1.37), 48)
    detail = camera(
        "Joinery", (length / 2 + 1.03, -1.6, 2.91), (length / 2 - 0.47, design.depth / 2 - 0.27, 2.23), 65
    )
    return main, detail


def study(design, output, render):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    materials = finishes()
    groups = [build(design, i, materials) for i in range(4)]
    main, detail = stage(scene, design)
    scene.camera = main

    def select(lod):
        for i, group in enumerate(groups):
            group.hide_render = group.hide_viewport = i != lod
        bpy.context.view_layer.update()

    output.mkdir(exist_ok=True, parents=True)
    select(0)
    bpy.ops.wm.save_as_mainfile(filepath=str(output / "shelter.blend"), compress=True)
    if render:
        for i, camera in [(0, main), (0, detail), (1, main), (2, main), (3, main)]:
            select(i)
            scene.camera = camera
            scene.render.filepath = str(output / ("detail.png" if camera == detail else f"lod{i}.png"))
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("output", type=Path)
    p.add_argument("--length", type=float, default=4.0)
    p.add_argument("--depth", type=float, default=1.8)
    p.add_argument("--bays", type=int, default=3)
    p.add_argument("--panel", choices=[-1, 0, 1], type=int, default=-1)
    p.add_argument("--opal", action="store_true")
    p.add_argument("--no-bench", action="store_true")
    p.add_argument("--render", action="store_true")
    a = p.parse_args()
    study(
        Shelter(a.length, a.depth, a.bays, a.panel, not a.no_bench, not a.opal),
        a.output.resolve(),
        a.render,
    )
