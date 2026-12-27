"""Check the evaluated meshes, including modifiers."""

import itertools

import bpy

from shelter import Shelter, build


def check(design):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    counts = []
    for lod in range(4):
        group = build(design, lod)
        bpy.context.view_layer.update()
        graph = bpy.context.evaluated_depsgraph_get()
        triangles = 0
        for obj in group.objects:
            evaluated = obj.evaluated_get(graph)
            mesh = evaluated.to_mesh()
            assert mesh.materials and mesh.polygons, obj.name
            for v in mesh.vertices:
                x, y, z = evaluated.matrix_world @ v.co
                assert abs(x) <= design.length / 2 + 1e-5, (obj.name, x)
                assert abs(y) <= design.depth / 2 + 1e-5, (obj.name, y)
                assert z >= -1e-5, (obj.name, z)
            triangles += len(mesh.loop_triangles)
            evaluated.to_mesh_clear()
        posts = [o for o in group.objects if o.name.startswith("Post ")]
        assert len(posts) == design.bays + 1
        assert any(o.name.startswith("Seat") for o in group.objects) == design.bench
        assert any(o.name.startswith("Case") for o in group.objects) == bool(design.panel)
        assert any(o.name.startswith("Canopy") for o in group.objects)
        counts.append(triangles)
    print(design, counts, flush=True)
    assert all(a > b > 0 for a, b in itertools.pairwise(counts))


if __name__ == "__main__":
    for design in (
        Shelter(4, 2, 3),
        Shelter(5.5, 1.3, 4, panel=0, red=False),
        Shelter(3.4, 1.5, 2, panel=1, bench=False),
    ):
        check(design)
    for bad in ({"length": -1}, {"depth": 0}, {"bays": 0}, {"panel": 2}):
        try:
            build(Shelter(**bad), 0)
        except ValueError:
            continue
        raise AssertionError(bad)
