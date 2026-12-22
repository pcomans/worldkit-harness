"""Small helpers to put NumPy geometry into Blender."""
import bpy
import numpy as np


def mesh(name, verts, faces, mat=None, uv=None, attrs=None, link=True, smooth=True, mat_index=None):
    """faces: (F, k) int array of k-gons, or None for a point cloud."""
    me = bpy.data.meshes.new(name)
    v = np.asarray(verts, np.float32).reshape(-1, 3)
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.ravel())
    if faces is not None and len(faces):
        f = np.asarray(faces, np.int32)
        k = f.shape[1]
        me.loops.add(f.size)
        me.loops.foreach_set('vertex_index', f.ravel())
        me.polygons.add(len(f))
        me.polygons.foreach_set('loop_start', np.arange(0, f.size, k, dtype=np.int32))
        me.polygons.foreach_set('use_smooth', np.full(len(f), smooth))
        if uv is not None:
            me.uv_layers.new(name='UVMap').data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    for key, (domain, data) in (attrs or {}).items():
        data = np.asarray(data, np.float32)
        kind = 'FLOAT' if data.ndim == 1 else 'FLOAT_VECTOR'
        at = me.attributes.new(key, kind, domain)
        at.data.foreach_set('value' if kind == 'FLOAT' else 'vector', data.ravel())
    me.update(calc_edges=True)
    me.validate(clean_customdata=False)
    for m in (mat if isinstance(mat, (list, tuple)) else [mat] if mat is not None else []):
        me.materials.append(m)
    if mat_index is not None:
        me.polygons.foreach_set('material_index', np.asarray(mat_index, np.int32))
    ob = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(ob)
    return ob


def collection(name, parent=None):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in (parent or bpy.context.scene.collection).children:
        (parent or bpy.context.scene.collection).children.link(c)
    return c


def move(ob, coll):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    coll.objects.link(ob)


def instancer(name, points, rotations, scales, index, prototypes, extra=None):
    """A point cloud that instances one of the prototype objects at each
    point (picked by `index`), via Geometry Nodes. Stays instanced."""
    attrs = {'rot': ('POINT', rotations), 'scale': ('POINT', scales), 'pick': ('POINT', index)}
    attrs.update({k: ('POINT', v) for k, v in (extra or {}).items()})
    ob = mesh(name, points, None, attrs=attrs)
    group = bpy.data.node_groups.new(name + ' instancing', 'GeometryNodeTree')
    group.interface.new_socket(name='Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    group.interface.new_socket(name='Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    new, link = group.nodes.new, group.links.new
    gin, gout = new('NodeGroupInput'), new('NodeGroupOutput')
    coll = bpy.data.collections.new(name + ' prototypes')
    for p in prototypes:
        coll.objects.link(p)
    ci = new('GeometryNodeCollectionInfo')
    ci.inputs['Collection'].default_value = coll
    ci.inputs['Separate Children'].default_value = True
    ci.inputs['Reset Children'].default_value = True
    ci.transform_space = 'ORIGINAL'
    ins = new('GeometryNodeInstanceOnPoints')
    link(gin.outputs[0], ins.inputs['Points'])
    link(ci.outputs[0], ins.inputs['Instance'])
    ins.inputs['Pick Instance'].default_value = True
    for field, dtype, sock in (('rot', 'FLOAT_VECTOR', 'Rotation'), ('scale', 'FLOAT', 'Scale'),
                               ('pick', 'FLOAT', 'Instance Index')):
        a = new('GeometryNodeInputNamedAttribute')
        a.data_type = dtype
        a.inputs['Name'].default_value = field
        if sock == 'Instance Index':
            conv = new('FunctionNodeFloatToInt')
            link(a.outputs[0], conv.inputs[0])
            link(conv.outputs[0], ins.inputs[sock])
        else:
            link(a.outputs[0], ins.inputs[sock])
    link(ins.outputs[0], gout.inputs[0])
    ob.modifiers.new('Instances', 'NODES').node_group = group
    return ob, coll
