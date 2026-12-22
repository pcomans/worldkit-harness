"""Builds one red flowering gum as an editable Blender scene."""
import bpy
import numpy as np
from mathutils import Matrix

import architecture
import parts
import surface
import wood
from architecture import streams
from parts import GROUPS, PROTOTYPES


def mesh(name, verts, faces=None, mat=None, attrs=None, collection=None, smooth=True, slots=None):
    """Quads, with triangles written as quads that repeat their last vertex.
    mat may be a list, with slots giving each face's material index."""
    me = bpy.data.meshes.new(name)
    v = np.asarray(verts, np.float32).reshape(-1, 3)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.ravel())
    if faces is not None and len(faces):
        f = np.asarray(faces, np.int64)
        tri = f[:, 3] == f[:, 2]
        sizes = np.where(tri, 3, 4)
        loops = f[np.arange(4)[None, :] < sizes[:, None]]
        me.loops.add(len(loops))
        me.loops.foreach_set('vertex_index', loops.astype(np.int32))
        me.polygons.add(len(f))
        me.polygons.foreach_set('loop_start', np.r_[0, np.cumsum(sizes)[:-1]].astype(np.int32))
        me.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
        if slots is not None:
            me.polygons.foreach_set('material_index', np.asarray(slots, np.int32))
    for k, a in (attrs or {}).items():
        a = np.asarray(a)
        if a.ndim == 2:
            me.attributes.new(k, 'FLOAT_VECTOR', 'POINT').data.foreach_set('vector', a.astype(np.float32).ravel())
        elif a.dtype.kind in 'iu':
            me.attributes.new(k, 'INT', 'POINT').data.foreach_set('value', a.astype(np.int32))
        else:
            me.attributes.new(k, 'FLOAT', 'POINT').data.foreach_set('value', a.astype(np.float32))
    me.update(calc_edges=True)
    me.validate(clean_customdata=False)
    for m in (mat if isinstance(mat, (list, tuple)) else [mat] if mat is not None else []):
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def collection(name, parent=None, hide=False):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    if hide:
        c.hide_render = True
        c.hide_viewport = True
    return c


def eulers(rot):
    """Euler angles of rotation matrices (n, 3, 3)."""
    return np.array([Matrix(r.tolist()).to_euler() for r in rot], np.float32).reshape(-1, 3)


def scatter(name, protos, pos, rot, sizes, pick, coll):
    """A point cloud that instances one prototype collection on itself,
    each point turned by its rotation matrix."""
    ob = mesh(name, pos, attrs=dict(rot=eulers(rot), size=np.asarray(sizes, np.float32),
                                    proto=np.asarray(pick, np.int32)), collection=coll)
    g = bpy.data.node_groups.new(name, 'GeometryNodeTree')
    g.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    g.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    n, link = g.nodes.new, g.links.new
    gi, go = n('NodeGroupInput'), n('NodeGroupOutput')
    info = n('GeometryNodeCollectionInfo')
    info.inputs['Collection'].default_value = protos
    info.inputs['Separate Children'].default_value = True
    info.inputs['Reset Children'].default_value = True
    ins = n('GeometryNodeInstanceOnPoints')
    ins.inputs['Pick Instance'].default_value = True
    link(gi.outputs[0], ins.inputs['Points'])
    link(info.outputs[0], ins.inputs['Instance'])
    for field, kind, socket in (('rot', 'FLOAT_VECTOR', 'Rotation'), ('size', 'FLOAT', 'Scale'), ('proto', 'INT', 'Instance Index')):
        a = n('GeometryNodeInputNamedAttribute')
        a.data_type = kind
        a.inputs['Name'].default_value = field
        link(a.outputs[0], ins.inputs[socket])
    link(ins.outputs[0], go.inputs[0])
    ob.modifiers.new('Instances', 'NODES').node_group = g
    return ob


def two_part(name, leafy, bloom, mats, coll):
    """A spray: leaves and wood in slot 0, flowers or buds in slot 1."""
    if bloom is None:
        return mesh(name, leafy['v'], leafy['f'], [mats['leaves'], mats['flowers']],
                    {k: leafy[k] for k in parts.LEAF_KEYS}, coll)
    n, m = len(leafy['v']), len(bloom['v'])
    attrs = {}
    for k in set(parts.LEAF_KEYS) | set(parts.BLOOM_KEYS):
        attrs[k] = np.concatenate([leafy[k] if k in leafy else np.zeros(n), bloom[k] if k in bloom else np.zeros(m)])
    return mesh(name, np.vstack((leafy['v'], bloom['v'])), np.vstack((leafy['f'], bloom['f'] + n)),
                [mats['leaves'], mats['flowers']], attrs, coll,
                slots=np.r_[np.zeros(len(leafy['f'])), np.ones(len(bloom['f']))])


def prototypes(mats, root):
    """Species-wide prototypes. Their seeds are fixed, so every tree shares
    the same leaves and flowers; only the stamen colour is per tree.
    Names sort in index order: instancing picks children by that order."""
    lib = collection('Prototypes', root, hide=True)
    made = {}
    for kind, count in PROTOTYPES.items():
        name = GROUPS[kind]
        c = made.get(name) or collection(name, lib)
        made[name] = c
        for i in range(count):
            label = f'{name} {len(c.objects):02d} {kind}'
            a, bloom = parts.prototype(kind, i)
            if kind == 'sprout':
                mesh(label, a['v'], a['f'], mats['leaves'], {k: a[k] for k in parts.LEAF_KEYS}, c)
            elif kind == 'nuts':
                mesh(label, a['v'], a['f'], mats['nuts'], {k: a[k] for k in ('part', 'along', 'ripe', 'rand')}, c)
            else:
                two_part(label, a, bloom, mats, c)
    return made


def make(seed, root=None):
    tree = architecture.grow(seed)
    rng = streams(seed, 9)[7]
    root = root or bpy.context.scene.collection
    mats = dict(bark=surface.bark(), leaves=surface.leaves(),
                flowers=surface.flowers(architecture.COLOURS[tree.plan.colour][1]), nuts=surface.gumnuts())
    protos = prototypes(mats, root)
    tc = collection('Red flowering gum', root)
    v, f, attrs = wood.build(tree, rng)
    held = attrs.pop('over_well')
    mesh('Trunk and limbs', v, f, mats['bark'], attrs, tc)
    crown = collection('Foliage, flowers and fruit', tc)
    for label, name in (('Sprays', 'sprays'), ('Epicormic sprouts', 'sprouts'), ('Gumnuts', 'fruit')):
        S = getattr(tree, name)
        if len(S['pos']):
            scatter(label, protos[architecture.GROUP[name]], S['pos'], S['rot'], S['size'], S['pick'], crown)
    stats = dict(tree.stats, wood_vertices=len(v), **architecture.wood_clearances(v, held, tree.plan.well))
    return tree, stats
