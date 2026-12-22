"""Build one blackwood acacia as editable Blender objects.

The wood is one mesh per kind (trunk and roots, limbs, crown wood) so each
stays editable. Foliage is instanced: a points object holds the spray
sites with rotation and scale attributes, and a geometry-node modifier puts
one of the shoot prototypes on each. Keep it instanced; realised, a large
tree carries tens of millions of faces.
"""
import bpy
import numpy as np
from mathutils import Matrix

import shoots
import structure
import surface
import wood

from shoots import PROTOTYPES, JUVENILE


def mesh(name, verts, faces, materials, slots=None, point_attrs=None, uv=None, collection=None):
    verts = np.asarray(verts, np.float32)
    faces = np.asarray(faces, np.int64)
    tri = faces[:, 2] == faces[:, 3]
    sizes = np.where(tri, 3, 4)
    loops = np.concatenate([f[:s] for f, s in zip(faces, sizes)]) if len(faces) < 2000 else \
        faces.ravel()[np.repeat(~tri, 4) | np.tile([True, True, True, False], len(faces))]
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set('co', verts.ravel())
    me.loops.add(len(loops))
    me.loops.foreach_set('vertex_index', loops.astype(np.int32))
    me.polygons.add(len(faces))
    starts = np.r_[0, np.cumsum(sizes)[:-1]].astype(np.int32)
    me.polygons.foreach_set('loop_start', starts)
    me.polygons.foreach_set('use_smooth', np.ones(len(faces), bool))
    if slots is not None:
        me.polygons.foreach_set('material_index', np.asarray(slots, np.int32))
    for k, (dtype, vals) in (point_attrs or {}).items():
        a = me.attributes.new(k, dtype, 'POINT')
        a.data.foreach_set('vector' if dtype == 'FLOAT_VECTOR' else 'value', np.asarray(vals, np.float32).ravel())
    if uv is not None:
        name_uv, per_vertex = uv
        layer = me.uv_layers.new(name=name_uv)
        layer.data.foreach_set('uv', np.asarray(per_vertex, np.float32)[loops].ravel())
    me.validate(clean_customdata=False)
    me.update()
    for m in materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def collection(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    return c


def build_wood(sk, mats, coll):
    rng = np.random.default_rng(int(sk.traits['seed']) * 7 + 1)
    kind = sk.kind
    groups = {'Trunk & roots': [], 'Limbs': [], 'Crown wood': []}
    cut_nodes = {k for k, _ in sk.cuts}
    for ci, c in enumerate(sk.chains):
        if len(c) < 2:
            continue
        pts, rad = sk.pos[c], sk.radius[c].copy()
        base_kind = kind[c[1]]
        side = ci > 0          # chains[0] is the trunk from the root up
        if side:
            # A side branch starts inside its parent at its own size; a
            # stem of an even fork starts at the full girth of the stem it
            # continues, so together they close over its end.
            rad[0] = sk.radius[c[0]] if rad[1] > .55 * sk.radius[c[0]] else rad[1]
        parent_r = sk.radius[c[0]] if side and base_kind != structure.ROOT else 0.
        stub = c[-1] in cut_nodes
        # A chain that ends at a fork closes flat inside the stems above it.
        forked = bool(np.any(sk.parent == c[-1]))
        v, f, bark, girth, cut = wood.tube(pts, rad, rng, kind=base_kind, cut=stub, collar=parent_r,
                                           cap=.15 if forked else 1.5)
        if stub:
            # A short stub wears the bark of the stem it grows from, so it
            # does not show as a patch of different bark on the trunk.
            girth = np.full_like(girth, sk.radius[c[0]])
        if base_kind in (structure.TRUNK, structure.ROOT):
            g = 'Trunk & roots'
        elif rad.max() > .03:
            g = 'Limbs'
        else:
            g = 'Crown wood'
        groups[g].append((v, f, bark, girth, cut))
    obs = []
    for name, parts in groups.items():
        if not parts:
            continue
        off = np.cumsum([0] + [len(p[0]) for p in parts[:-1]])
        V = np.concatenate([p[0] for p in parts])
        F = np.concatenate([p[1] + o for p, o in zip(parts, off)])
        attrs = {'bark': ('FLOAT_VECTOR', np.concatenate([p[2] for p in parts])),
                 'girth': ('FLOAT', np.concatenate([p[3] for p in parts])),
                 'cut': ('FLOAT', np.concatenate([p[4] for p in parts]))}
        obs.append(mesh(name, V, F, [mats['bark']], point_attrs=attrs, collection=coll))
    return obs


def prototypes(mats, coll):
    hidden = collection('Shoot prototypes', coll)
    hidden.hide_render = True
    hidden.hide_viewport = True
    out = []
    for i in range(PROTOTYPES + JUVENILE):
        juvenile = i >= PROTOTYPES
        a = shoots.spray(i - PROTOTYPES if juvenile else i, juvenile)
        ob = mesh(('Juvenile shoot ' if juvenile else 'Shoot ') + str(i), a['verts'], a['faces'],
                  [mats['leaf'], mats['twig'], mats['pod'], mats['seed'], mats['funicle']], slots=a['slot'],
                  point_attrs={'age': ('FLOAT', a['age']), 'shade': ('FLOAT', a['shade'])},
                  uv=('vein', a['uv']), collection=hidden)
        out.append(ob)
    return out


def instancer(name, points, rot, scale, proto, coll, material=None):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(points))
    me.vertices.foreach_set('co', np.asarray(points, np.float32).ravel())
    me.attributes.new('rot', 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', np.asarray(rot, np.float32).ravel())
    me.attributes.new('size', 'FLOAT', 'POINT').data.foreach_set('value', np.asarray(scale, np.float32))
    me.update()
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    g = bpy.data.node_groups.new(name + ' instancing', 'GeometryNodeTree')
    g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    n, link = g.nodes.new, g.links.new
    inp, out = n('NodeGroupInput'), n('NodeGroupOutput')
    info = n('GeometryNodeObjectInfo')
    info.inputs['Object'].default_value = proto
    inst = n('GeometryNodeInstanceOnPoints')
    link(inp.outputs[0], inst.inputs['Points'])
    link(info.outputs['Geometry'], inst.inputs['Instance'])
    for field, dtype, sock in (('rot', 'FLOAT_VECTOR', 'Rotation'), ('size', 'FLOAT', 'Scale')):
        a = n('GeometryNodeInputNamedAttribute')
        a.data_type = dtype
        a.inputs['Name'].default_value = field
        link(a.outputs[0], inst.inputs[sock])
    link(inst.outputs[0], out.inputs[0])
    ob.modifiers.new('Shoots', 'NODES').node_group = g
    return ob


def euler(frames):
    return np.array([tuple(Matrix(f.tolist()).to_euler()) for f in frames])


def build_foliage(sk, protos, coll, seed):
    adult = protos[:PROTOTYPES]
    juv = protos[PROTOTYPES:]
    pick = sk.site_proto
    # Prototype, axis and frame all come final from the skeleton, which
    # keeps them clear of the sidewalk and street.
    rots = euler(structure.spray_frames(sk.site_dir))
    obs = []
    for k in range(PROTOTYPES):
        m = pick == k
        if m.any():
            obs.append(instancer('Shoots %d' % k, sk.sites[m], rots[m], sk.site_size[m], adult[k], coll))
    # Juvenile sprays sit on the epicormic sprouts.
    sprout_tips = [c[-1] for c in sk.chains if sk.kind[c[-1]] == structure.SPROUT]
    if sprout_tips:
        pts = sk.pos[sprout_tips]
        dirs = np.array([structure.unit(sk.pos[c[-1]] - sk.pos[c[-2]])
                         for c in sk.chains if sk.kind[c[-1]] == structure.SPROUT])
        obs.append(instancer('Juvenile sprouts', pts, euler(structure.spray_frames(dirs)),
                             np.full(len(pts), .8), juv[0], coll))
    return obs


def make(seed):
    """Grow the skeleton and build the tree in the current scene."""
    sk = structure.grow(seed)
    sk.traits['seed'] = seed
    mats = dict(bark=surface.bark(), leaf=surface.phyllode(), twig=surface.twig(), pod=surface.pod(),
                seed=surface.seed(), funicle=surface.funicle())
    tree = collection('Blackwood acacia %d' % seed)
    build_wood(sk, mats, collection('Wood', tree))
    protos = prototypes(mats, tree)
    build_foliage(sk, protos, collection('Foliage', tree), seed)
    bpy.context.scene['blackwood_seed'] = str(seed)
    return sk
