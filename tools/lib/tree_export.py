"""Turn one tree study's Blender scene into the game's model of it
(docs/TREE_MODELS.md): run by tools/tree-models.mjs, never by hand.

    python -B tree_export.py <scene.blend> <tree.json> <out.glb> <out.json>
    python -B tree_export.py --unknown <out.glb> <out.json>   (the stand-in, UNKNOWN)

The scene is what a study's render.py saved: the tree, and round it the
street it stands in and a scale figure. Everything drawn whose materials
are all the street's (STREET) is left out; an object mixing street and
tree materials, or with an unnamed material, stops the export.

The tree becomes two meshes, each with its own material:

- bark: every object that is not an instance (the wood, and any leaves
  modelled in place), joined and reduced to WOOD_TRIANGLES with collapse
  decimation, its colour baked from the study's own materials (their base
  colour, unlit) onto a BARK_PX square texture over a smart UV unwrap.
- foliage: every instance not lying on the ground (a spray, shoot, rosette or fruit cluster the
  study scatters) becomes one card, a quad in the plane its prototype is
  flattest in (principal axes of its points), textured from an unlit render
  of that prototype seen square-on; all prototypes share one atlas.

Both carry the wind weights of game/shaders/vegetation_wind.gdshaderinc in
a second UV set (sway: metres at the point, a function of where it is in
the tree, so wood and leaves meeting there move together; flutter: zero on
wood, growing from a card's attachment to its far corner) and foliage the
crown's normals (outward from the crown's centre, blended with the card's),
so a crown is lit as one mass from either side.
"""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

# The street a study stands its tree in: never part of the model.
STREET = {
    "Asphalt", "Basin soil", "Curb", "Distant ground", "Facade", "Fallen leaf",
    "Figure", "Lawn", "Leaf litter", "Needle litter", "Pine duff", "Scale figure", "Sidewalk",
    "Sidewalk concrete", "Tree well mulch", "Tree well soil", "Tree-well soil",
    "Verge",
}
WOOD_TRIANGLES = 40000
# An instance lying wholly below this height (metres) is litter on the ground.
LITTER_M = 0.25
# A loose piece of wood at most this far across (metres) is left out: a twig in the crown, drawn by the cards.
ISLAND_M = 0.6
# A piece of wood with this share of the wood's triangles or more is reduced on its own.
MAJOR_SHARE = 0.02
MIN_PIECE_TRIANGLES = 200
BARK_PX = 1024
CARD_PX = 256
ATLAS_MAX_PX = 4096
# Wind (metres): sway at the top of a tree of height H is SWAY_TOP * H,
# growing with the square of the height above SWAY_FROM_M; a card's far
# corner flutters FLUTTER_M.
SWAY_TOP = 0.012
SWAY_FROM_M = 1.0
FLUTTER_M = 0.05
# How much of a card's normal is the crown's (the rest is its own).
CROWN_NORMAL = 0.75
# The crown's shade (crown_shade): its middle at this light, the outer part
# (beyond SHADE_FROM of the way out) eased up to full.
SHADE_IN = 0.45
SHADE_FROM = 0.3


def base_name(name):
    """A material's name without Blender's .001 suffix."""
    head, dot, tail = name.rpartition(".")
    return head if dot and tail.isdigit() else name


def materials_of(ob):
    return [m for m in ob.data.materials if m is not None] if ob.type == "MESH" else []


def is_street(ob, where):
    mats = materials_of(ob)
    names = {base_name(m.name) for m in mats}
    if not mats:
        if len(ob.data.polygons):
            raise SystemExit(f"{where}: {ob.name} has faces and no material")
        return True
    street = names & STREET
    if street and street != names:
        raise SystemExit(f"{where}: {ob.name} mixes street materials {sorted(street)} with the tree's {sorted(names - street)}")
    return bool(street)


def render_visibility():
    """The viewport shows what a render would (studies hide prototypes from renders only)."""
    for c in bpy.data.collections:
        c.hide_viewport = c.hide_render
    for ob in bpy.data.objects:
        ob.hide_viewport = ob.hide_render
        for m in ob.modifiers:
            m.show_viewport = m.show_render


def unlit(material, where):
    """A copy of `material` that emits its colour (what the bakes and renders
    read): every shader that has a colour becomes an emission of it, kept
    where it was, so the material's own mixing (its leaves' fronts and
    backs) is kept; translucency is left out; a transparent shader stays
    transparent."""
    m = material.copy()
    m.name = material.name + " (unlit)"
    nt = m.node_tree
    if nt is None:
        raise SystemExit(f"{where}: material {material.name} has no nodes")
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
    if out is None:
        raise SystemExit(f"{where}: material {material.name} has no active output")
    # Light through a leaf (a translucent shader mixed or added with its
    # surface) is not its colour seen from the lit side: the mix gives
    # the surface alone.
    changed = True
    while changed:
        changed = False
        for node in [n for n in nt.nodes if n.type in ("MIX_SHADER", "ADD_SHADER")]:
            ins = [i for i in node.inputs if i.type == "SHADER"]
            through = [i for i in ins if i.is_linked and i.links[0].from_node.type == "BSDF_TRANSLUCENT"]
            other = [i for i in ins if i.is_linked and i not in through]
            if len(through) == 1 and len(other) == 1:
                source = other[0].links[0].from_socket
                for link in list(node.outputs[0].links):
                    nt.links.new(source, link.to_socket)
                nt.nodes.remove(node)
                changed = True
                break
    shaders = [n for n in nt.nodes if n.type.startswith("BSDF_") and n.type != "BSDF_TRANSPARENT"
               or n.type in ("SUBSURFACE_SCATTERING", "EMISSION")]
    if not shaders:
        raise SystemExit(f"{where}: material {material.name}: no shader with a colour")
    for node in shaders:
        socket = node.inputs.get("Base Color") or node.inputs.get("Color")
        if socket is None:
            raise SystemExit(f"{where}: material {material.name}: shader {node.name} ({node.type}) has no colour to read")
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Strength"].default_value = 1.0
        if socket.is_linked:
            nt.links.new(socket.links[0].from_socket, emit.inputs["Color"])
        else:
            emit.inputs["Color"].default_value = socket.default_value
        for link in list(node.outputs[0].links):
            nt.links.new(emit.outputs["Emission"], link.to_socket)
    # An instancer attribute (a leaf's age or tone) at its crown median.
    for node in [n for n in nt.nodes if n.type == "ATTRIBUTE" and n.attribute_type == "INSTANCER"]:
        if not any(o.is_linked for o in node.outputs):
            continue
        if node.attribute_name not in INSTANCER:
            raise SystemExit(f"{where}: material {material.name} reads the instancer attribute {node.attribute_name!r}, which no point cloud of the scene carries above the ground")
        value = nt.nodes.new("ShaderNodeValue")
        value.outputs[0].default_value = INSTANCER[node.attribute_name]
        for out_socket in node.outputs:
            for link in list(out_socket.links):
                nt.links.new(value.outputs[0], link.to_socket)
    if "Displacement" in out.inputs and out.inputs["Displacement"].is_linked:
        nt.links.remove(out.inputs["Displacement"].links[0])
    return m


# Set by main (instancer_attributes) before anything is made unlit.
INSTANCER = {}


def mesh_arrays(me):
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    return co.reshape(-1, 3).astype(np.float64)


def instancer_attributes():
    """Each per-point number the scene's point clouds carry for their
    instances (a leaf's age, its tone): its median over the points standing
    above the ground (the crown's, not the litter's). The atlas renders one
    prototype alone, where an instancer attribute would read 0; it reads
    these instead (unlit)."""
    values = {}
    for ob in bpy.data.objects:
        if ob.type != "MESH" or len(ob.data.polygons) or not len(ob.data.vertices):
            continue
        co = np.empty(len(ob.data.vertices) * 3, dtype=np.float32)
        ob.data.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        z = co @ np.array(ob.matrix_world)[2, :3] + ob.matrix_world[2][3]
        up = z >= LITTER_M
        for a in ob.data.attributes:
            if a.domain != "POINT" or a.name.startswith(".") or a.name == "position" or a.data_type not in ("FLOAT", "INT"):
                continue
            v = np.empty(len(a.data), dtype=np.float32)
            a.data.foreach_get("value", v)
            values.setdefault(a.name, []).append(v[up])
    return {k: float(np.median(np.concatenate(v))) for k, v in values.items() if sum(len(x) for x in v)}


def collect(where):
    """The tree's solid objects (new meshes in world space) and its instances by prototype."""
    dg = bpy.context.evaluated_depsgraph_get()
    solids, protos = [], {}
    for inst in dg.object_instances:
        ob = inst.object
        if ob.type != "MESH" or not len(ob.data.polygons):
            continue
        if is_street(ob, where):
            continue
        if inst.is_instance:
            # Litter: an instance lying on the ground is the street's, not the tree's.
            if max((inst.matrix_world @ Vector(c)).z for c in ob.bound_box) < LITTER_M:
                continue
            key = (ob.original.name, ob.data.original.name if ob.data.original else ob.data.name)
            p = protos.get(key)
            if p is None:
                me = bpy.data.meshes.new_from_object(ob, depsgraph=dg)
                p = protos[key] = {"mesh": me, "matrices": []}
            p["matrices"].append(inst.matrix_world.copy())
        else:
            me = bpy.data.meshes.new_from_object(ob, depsgraph=dg)
            me.transform(inst.matrix_world)
            solids.append(me)
    return solids, list(protos.values())


def new_object(name, me, coll):
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    return ob


def fresh_scene():
    """The context scene, emptied (every mesh the export needs is already its own copy)."""
    sc = bpy.context.scene
    for ob in list(sc.objects):
        bpy.data.objects.remove(ob)
    for c in list(sc.collection.children):
        sc.collection.children.unlink(c)
    return sc


def cycles(sc, samples):
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = False
    sc.render.film_transparent = True
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    w = bpy.data.worlds.new("black")
    w.color = (0, 0, 0)
    sc.world = w


def card_frames(protos):
    """Per prototype: its centre, axes (u right, v up, n towards the camera) and half sizes in its own space."""
    for p in protos:
        pts = mesh_arrays(p["mesh"])
        c = (pts.min(0) + pts.max(0)) / 2
        d = pts - pts.mean(0)
        w, vecs = np.linalg.eigh(d.T @ d)
        n, v, u = vecs[:, 0], vecs[:, 1], vecs[:, 2]
        # Face the camera the way the prototype's faces do (their summed,
        # area-weighted normals): a material that colours a leaf's back
        # (Backfacing) otherwise gives the atlas its undersides.
        me = p["mesh"]
        normals = np.empty(len(me.polygons) * 3, dtype=np.float32)
        areas = np.empty(len(me.polygons), dtype=np.float32)
        me.polygons.foreach_get("normal", normals)
        me.polygons.foreach_get("area", areas)
        front = (normals.reshape(-1, 3) * areas[:, None]).sum(0)
        if np.dot(front, n) < 0:
            n = -n
        if np.dot(np.cross(u, v), n) < 0:
            u = -u
        # Point v (the card's up) the way the prototype's own +Z leans (a
        # half turn about n, the face kept), so a spray's light side is its top.
        if v[2] < 0:
            v, u = -v, -u
        rel = pts - c
        hu = np.abs(rel @ u).max() * 1.02 + 1e-4
        hv = np.abs(rel @ v).max() * 1.02 + 1e-4
        p.update(centre=c, u=u, v=v, n=n, hu=hu, hv=hv)


def render_atlas(protos, where, out_png):
    """One unlit render of every prototype, each square-on in its own atlas cell; sets p['uv'] (u0, v0, u1, v1)."""
    k = math.ceil(math.sqrt(len(protos)))
    px = min(ATLAS_MAX_PX, k * CARD_PX)
    sc = fresh_scene()
    cycles(sc, 32)
    sc.render.resolution_x = sc.render.resolution_y = px
    sc.render.resolution_percentage = 100
    coll = bpy.data.collections.new("atlas")
    sc.collection.children.link(coll)
    swap = {}
    for i, p in enumerate(protos):
        row, col = divmod(i, k)
        s = 1.0 / (2 * max(p["hu"], p["hv"]))  # fits the card in a unit cell
        me = p["mesh"].copy()
        for slot, m in enumerate(me.materials):
            if m is not None:
                if m.name not in swap:
                    swap[m.name] = unlit(m, where)
                me.materials[slot] = swap[m.name]
        # Local -> atlas: the card's (u, v, n) onto (x, y, z), centred in the cell.
        R = Matrix([list(p["u"]), list(p["v"]), list(p["n"])])
        M = Matrix.Translation(Vector((col + 0.5, -(row + 0.5), 0))) @ Matrix.Diagonal((s, s, s, 1)) @ R.to_4x4() @ Matrix.Translation(Vector(-p["centre"]))
        ob = new_object(f"proto {i}", me, coll)
        ob.matrix_world = M
        cx, cy = col + 0.5, row + 0.5
        p["uv"] = ((cx - p["hu"] * s) / k, 1 - (cy + p["hv"] * s) / k, (cx + p["hu"] * s) / k, 1 - (cy - p["hv"] * s) / k)
    cam = bpy.data.cameras.new("atlas")
    cam.type = "ORTHO"
    cam.ortho_scale = k
    cam.clip_start, cam.clip_end = 0.01, 100
    co = new_object("atlas camera", cam, coll)
    co.location = (k / 2, -k / 2, 10)
    sc.camera = co
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)
    return px


def plain_png(path):
    """Rewrite the PNG at `path` without its text and time chunks (Blender
    stamps the scene's file path, the date and the machine into them; the
    glTF export embeds the file's own bytes)."""
    import struct
    import zlib
    data = Path(path).read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise SystemExit(f"{path}: not a PNG")
    out, i = [data[:8]], 8
    while i < len(data):
        n = struct.unpack(">I", data[i:i + 4])[0]
        kind = data[i + 4:i + 8]
        chunk = data[i:i + 12 + n]
        if zlib.crc32(chunk[4:8 + n]) != struct.unpack(">I", chunk[8 + n:12 + n])[0]:
            raise SystemExit(f"{path}: a {kind!r} chunk fails its CRC")
        if kind not in (b"tEXt", b"zTXt", b"iTXt", b"tIME", b"eXIf"):
            out.append(chunk)
        i += 12 + n
    Path(path).write_bytes(b"".join(out))


def bleed(png_in, png_out):
    """Spread the opaque texels' colour into every transparent one, the nearest first.

    Every texel, not a margin: a far leaf is drawn from a small mip, which
    averages a leaf's edge with the gaps round it, and the shader raises the
    alpha there to keep the leaf whole (vegetation_foliage.gdshader); a gap
    left dark (the bake's background) then darkened far crowns by up to half
    (tree_far_levels_test)."""
    img = bpy.data.images.load(str(png_in))
    w, h = img.size
    a = np.array(img.pixels[:], np.float32).reshape(h, w, 4)
    rgb, alpha = a[..., :3].copy(), a[..., 3]
    # Unpremultiply where partly covered.
    cover = alpha > 1e-3
    rgb[cover] /= alpha[cover, None]
    filled = alpha > 0.5
    if not filled.any():
        raise SystemExit(f"{png_in}: no opaque texel to spread")
    while not filled.all():
        acc = np.zeros_like(rgb)
        cnt = np.zeros(alpha.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(filled, (dy, dx), (0, 1))
            acc += np.roll(rgb, (dy, dx), (0, 1)) * sh[..., None]
            cnt += sh
        grow = (~filled) & (cnt > 0)
        rgb[grow] = acc[grow] / cnt[grow, None]
        filled = filled | grow
    out = np.concatenate([np.clip(rgb, 0, 1), alpha[..., None]], -1)
    img.pixels[:] = out.ravel()
    img.filepath_raw = str(png_out)
    img.file_format = "PNG"
    img.save()
    plain_png(png_out)
    img.reload()
    return img


def sway(p, height):
    """The sway weight (metres) at world point(s) p: grows with the square of the height above SWAY_FROM_M."""
    z = np.maximum(0.0, p[..., 2] - SWAY_FROM_M) / max(height - SWAY_FROM_M, 0.5)
    return SWAY_TOP * height * z * z


def crown_shade(point, centre, half):
    """A card's light inside the crown (its vertex colour, which the game's
    foliage shader multiplies in): SHADE_IN at the crown's middle up to 1 at
    its outside (the crown an ellipsoid: `centre`, half sizes `half`), the
    self-shadowing the studies' renders get from their light."""
    r = Vector(((point[0] - centre[0]) / half[0], (point[1] - centre[1]) / half[1], (point[2] - centre[2]) / half[2])).length
    t = min(1.0, max(0.0, (r - SHADE_FROM) / (1.0 - SHADE_FROM)))
    return SHADE_IN + (1.0 - SHADE_IN) * t * t * (3 - 2 * t)


def build_foliage(protos, height, centre, half, atlas_img):
    verts, uvs, wind, normals, quads, shades = [], [], [], [], [], []
    for p in protos:
        c, u, v, n = (Vector(p[k]) for k in ("centre", "u", "v", "n"))
        corners = [c - u * p["hu"] - v * p["hv"], c + u * p["hu"] - v * p["hv"], c + u * p["hu"] + v * p["hv"], c - u * p["hu"] + v * p["hv"]]
        u0, v0, u1, v1 = p["uv"]
        cuv = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        for M in p["matrices"]:
            base = len(verts)
            world = [M @ q for q in corners]
            origin = M.translation
            reach = max((w - origin).length for w in world) or 1.0
            nn = (M.to_3x3() @ n).normalized()
            shade = crown_shade(sum(world, Vector()) / 4, centre, half)
            for w, uv in zip(world, cuv):
                shades.append(shade)
                verts.append(tuple(w))
                uvs.append(uv)
                crown = Vector(((w.x - centre[0]) / half[0], (w.y - centre[1]) / half[1], (w.z - centre[2]) / half[2])).normalized()
                facing = nn if nn.dot(crown) >= 0 else -nn
                normals.append(tuple((crown * CROWN_NORMAL + facing * (1 - CROWN_NORMAL)).normalized()))
                wind.append((0.0, FLUTTER_M * (w - origin).length / reach))
            quads.append((base, base + 1, base + 2, base + 3))
    P = np.array(verts)
    s = sway(P, height)
    wind = [(float(sv), fl) for sv, (_, fl) in zip(s, wind)]
    me = bpy.data.meshes.new("foliage")
    me.from_pydata(verts, [], quads)
    loops_uv(me, "UVMap", uvs)
    wind_uv(me, wind)
    me.normals_split_custom_set_from_vertices(normals)
    col = me.color_attributes.new("shade", "FLOAT_COLOR", "POINT")
    rgba = np.ones((len(shades), 4), dtype=np.float32)
    rgba[:, :3] = np.array(shades, dtype=np.float32)[:, None]
    col.data.foreach_set("color", rgba.ravel())
    me.color_attributes.active_color = col
    mat = bpy.data.materials.new("foliage")
    image_material(mat, atlas_img, alpha=True)
    me.materials.append(mat)
    return me, len(quads)


def loops_uv(me, name, per_vertex):
    layer = me.uv_layers.new(name=name)
    idx = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", idx)
    arr = np.asarray(per_vertex, np.float32)[idx]
    layer.data.foreach_set("uv", arr.ravel())


def wind_uv(me, weights):
    """The wind layer: per-vertex (sway, flutter) in metres, as the GLB is to
    hold them. The glTF exporter writes Blender's v as 1 - v (glTF's origin
    is the top left), which a texture's coordinates want and these weights
    do not: flutter is stored as 1 - flutter, so the file holds it."""
    w = np.asarray(weights, np.float32).copy()
    w[:, 1] = 1.0 - w[:, 1]
    loops_uv(me, "wind", w)


def image_material(mat, img, alpha):
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = "UVMap"
    nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.9
    if alpha:
        nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
        mat.surface_render_method = "DITHERED"
    return tex


def islands(n, tri):
    """A label per vertex: vertices joined by triangle edges share one."""
    lab = np.arange(n)
    a = np.concatenate([tri[:, 0], tri[:, 1], tri[:, 2]])
    b = np.concatenate([tri[:, 1], tri[:, 2], tri[:, 0]])
    while True:
        m = np.minimum(lab[a], lab[b])
        before = lab.copy()
        np.minimum.at(lab, a, m)
        np.minimum.at(lab, b, m)
        while True:
            nxt = lab[lab]
            if np.array_equal(nxt, lab):
                break
            lab = nxt
        if np.array_equal(lab, before):
            return lab


def kept_wood(solids):
    """The wood's triangles (world space) without its small loose pieces (ISLAND_M across at most:
    twigs inside the crown, which the foliage cards draw): (vertices, triangles, each vertex's piece,
    triangles dropped)."""
    vs, ts, labs, dropped, base = [], [], [], 0, 0
    for me in solids:
        me.calc_loop_triangles()
        co = mesh_arrays(me)
        tri = np.empty(len(me.loop_triangles) * 3, np.int32)
        me.loop_triangles.foreach_get("vertices", tri)
        tri = tri.astype(np.int64)
        tri = tri.reshape(-1, 3)
        lab = islands(len(co), tri)
        lo = np.full((len(co), 3), np.inf)
        hi = np.full((len(co), 3), -np.inf)
        np.minimum.at(lo, lab, co)
        np.maximum.at(hi, lab, co)
        size = np.linalg.norm(hi - lo, axis=1)
        keep_v = size[lab] > ISLAND_M
        keep_t = keep_v[tri[:, 0]]
        dropped += int((~keep_t).sum())
        tri = tri[keep_t]
        used = np.unique(tri)
        remap = np.full(len(co), -1)
        remap[used] = np.arange(len(used)) + base
        vs.append(co[used])
        ts.append(remap[tri])
        labs.append(lab[used] + base)
        base += len(used)
    return np.concatenate(vs), np.concatenate(ts), np.concatenate(labs), dropped


def mesh_from(verts, faces, name):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts))
    me.vertices.foreach_set("co", np.asarray(verts, np.float32).ravel())
    me.loops.add(faces.size)
    me.loops.foreach_set("vertex_index", np.asarray(faces, np.int32).ravel())
    me.polygons.add(len(faces))
    me.polygons.foreach_set("loop_start", np.arange(0, faces.size, 3, dtype=np.int32))
    me.update()
    me.validate()
    return me


def triangles_of(me):
    me.calc_loop_triangles()
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", tri)
    return mesh_arrays(me), tri.reshape(-1, 3).astype(np.int64)


def reduce_wood(verts, faces, lab, coll):
    """The wood within WOOD_TRIANGLES: each piece holding MAJOR_SHARE of it or more (a trunk with its
    limbs) reduced on its own, the rest together, each to its share (decimated as one, a trunk's
    shape gives way to thousands of small pieces')."""
    total = len(faces)
    if total <= WOOD_TRIANGLES:
        return verts, faces
    tri_lab = lab[faces[:, 0]]
    ids, counts = np.unique(tri_lab, return_counts=True)
    major = ids[counts >= MAJOR_SHARE * total]
    groups = [np.array([m]) for m in major] + [ids[counts < MAJOR_SHARE * total]]
    out_v, out_t, base = [], [], 0
    for g in groups:
        if not len(g):
            continue
        f = faces[np.isin(tri_lab, g)]
        used = np.unique(f)
        remap = np.full(len(verts), -1)
        remap[used] = np.arange(len(used))
        me = mesh_from(verts[used], remap[f], "wood piece")
        target = max(MIN_PIECE_TRIANGLES, int(WOOD_TRIANGLES * len(f) / total))
        if len(f) > target:
            ob = new_object("wood piece", me, coll)
            mod = ob.modifiers.new("decimate", "DECIMATE")
            mod.ratio = target / len(f)
            dg = bpy.context.evaluated_depsgraph_get()
            me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
            bpy.data.objects.remove(ob)
        co, tri = triangles_of(me)
        out_v.append(co)
        out_t.append(tri + base)
        base += len(co)
    return np.concatenate(out_v), np.concatenate(out_t)


def build_bark(solids, where, height, out_png):
    sc = fresh_scene()
    cycles(sc, 4)
    coll = bpy.data.collections.new("bark")
    sc.collection.children.link(coll)
    swap = {}
    for me in solids:
        for slot, m in enumerate(me.materials):
            if m is not None:
                if m.name not in swap:
                    swap[m.name] = unlit(m, where)
                me.materials[slot] = swap[m.name]
    his = [new_object(f"hi {i}", me, coll) for i, me in enumerate(solids)]
    tris = sum(len(p.vertices) - 2 for me in solids for p in me.polygons)
    verts, faces, lab, dropped = kept_wood(solids)
    verts, faces = reduce_wood(verts, faces, lab, coll)
    lo = new_object("bark", mesh_from(verts, faces, "bark"), coll)
    lo.data.materials.clear()
    for uv in list(lo.data.uv_layers):
        lo.data.uv_layers.remove(uv)
    lo.data.uv_layers.new(name="UVMap")
    vl = bpy.context.view_layer
    for ob in sc.objects:
        ob.select_set(False)
    vl.objects.active = lo
    lo.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    img = bpy.data.images.new("bark", BARK_PX, BARK_PX, alpha=False)
    mat = bpy.data.materials.new("bark")
    tex = image_material(mat, img, alpha=False)
    lo.data.materials.append(mat)
    mat.node_tree.nodes.active = tex
    sc.render.bake.use_selected_to_active = True
    sc.render.bake.cage_extrusion = 0.05
    sc.render.bake.max_ray_distance = 0.2
    sc.render.bake.margin = 8
    for ob in his:
        ob.select_set(True)
    lo.select_set(True)
    vl.objects.active = lo
    bpy.ops.object.bake(type="EMIT")
    img.filepath_raw = str(out_png)
    img.file_format = "PNG"
    img.save()
    plain_png(out_png)
    img.reload()
    me = lo.data
    P = mesh_arrays(me)
    s = sway(P, height)
    wind_uv(me, np.stack([s, np.zeros_like(s)], -1))
    return lo.data, tris, dropped


def main(blend, tree_json, out_glb, out_json):
    where = Path(blend).name
    bpy.ops.wm.open_mainfile(filepath=str(blend))
    render_visibility()
    INSTANCER.update(instancer_attributes())
    solids, protos = collect(where)
    if not solids:
        raise SystemExit(f"{where}: no wood (no tree object that is not an instance)")
    if not protos:
        raise SystemExit(f"{where}: no foliage (no instances)")
    pts = np.concatenate([mesh_arrays(me) for me in solids] + [np.array([tuple(M.translation) for M in p["matrices"]]) for p in protos])
    # A wood object reaching far past the crown is a scene's ground or
    # backdrop under a material STREET does not name: stop, naming it.
    leaves = np.concatenate([np.array([tuple(M.translation) for M in p["matrices"]]) for p in protos])
    reach = float(np.hypot(leaves[:, 0], leaves[:, 1]).max())
    for me in solids:
        co = mesh_arrays(me)
        far = float(np.hypot(co[:, 0], co[:, 1]).max())
        if far > 2 * reach + 2:
            names = sorted({m.name for m in me.materials if m})
            raise SystemExit(f"{where}: wood of {names} reaches {far:.0f} m from the trunk, the crown {reach:.1f} m: the street's? (tree_export.py STREET)")
    lo, hi_ = pts.min(0), pts.max(0)
    height = float(hi_[2])
    centre = (lo + hi_) / 2
    crown = pts[pts[:, 2] > height * 0.3]
    half = np.maximum((crown.max(0) - crown.min(0)) / 2, 0.3)
    centre_c = (crown.max(0) + crown.min(0)) / 2
    out = Path(out_glb)
    tmp = out.with_suffix("")
    tmp.mkdir(parents=True, exist_ok=True)
    card_frames(protos)
    render_atlas(protos, where, tmp / "atlas-raw.png")
    atlas = bleed(tmp / "atlas-raw.png", tmp / "atlas.png")
    bark, wood_tris_in, wood_dropped = build_bark(solids, where, height, tmp / "bark.png")
    foliage_me, cards = build_foliage(protos, height, centre_c, half, atlas)
    sc = fresh_scene()
    coll = bpy.data.collections.new("model")
    sc.collection.children.link(coll)
    b = new_object("bark", bark, coll)
    f = new_object("foliage", foliage_me, coll)
    b.select_set(True)
    f.select_set(True)
    export_glb(out)
    spec = json.loads(Path(tree_json).read_text())
    rad = np.hypot(pts[:, 0], pts[:, 1])
    info = {
        "height_m": round(height, 2),
        "crown_radius_m": round(float(rad.max()), 2),
        "bark_triangles": sum(len(p.vertices) - 2 for p in bark.polygons),
        "wood_triangles_in": wood_tris_in,
        "wood_triangles_dropped": wood_dropped,
        "cards": cards,
        "prototypes": len(protos),
        "bytes": out.stat().st_size,
        "study": {k: v for k, v in spec.items() if isinstance(v, (int, float, str, bool)) or v is None},
    }
    Path(out_json).write_text(json.dumps(info, indent=1) + "\n")
    print(json.dumps({k: v for k, v in info.items() if k != "study"}))


# The stand-in for a tree the harness has no model for (docs/TREE_MODELS.md):
# magenta, the unknown's colour, a trunk and an egg of a crown.
UNKNOWN_RGB = (1.0, 0.0, 1.0)
UNKNOWN = {"height_m": 7.0, "trunk_radius_m": 0.15, "crown_radius_m": 2.5, "crown_base_m": 2.6}


def flat_image(name, rgb):
    img = bpy.data.images.new(name, 4, 4, alpha=True)
    img.pixels[:] = [*rgb, 1.0] * 16
    return img


def unknown(out_glb, out_json):
    import bmesh
    sc = fresh_scene()
    coll = bpy.data.collections.new("model")
    sc.collection.children.link(coll)
    u = UNKNOWN
    parts = {}
    for name in ("bark", "foliage"):
        bm = bmesh.new()
        if name == "bark":
            bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=u["trunk_radius_m"], radius2=u["trunk_radius_m"] * 0.7,
                                  depth=u["crown_base_m"] + 1.0, matrix=Matrix.Translation((0, 0, (u["crown_base_m"] + 1.0) / 2)))
        else:
            r_v = (u["height_m"] - u["crown_base_m"]) / 2
            bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0,
                                      matrix=Matrix.Translation((0, 0, u["crown_base_m"] + r_v)) @ Matrix.Diagonal((u["crown_radius_m"], u["crown_radius_m"], r_v, 1)))
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        loops_uv(me, "UVMap", np.full((len(me.vertices), 2), 0.5))
        P = mesh_arrays(me)
        s = sway(P, u["height_m"])
        wind_uv(me, np.stack([s, np.zeros_like(s)], -1))
        mat = bpy.data.materials.new(name)
        image_material(mat, flat_image(f"{name} unknown", UNKNOWN_RGB), alpha=name == "foliage")
        me.materials.append(mat)
        parts[name] = new_object(name, me, coll)
    for ob in parts.values():
        ob.select_set(True)
    export_glb(out_glb)
    info = {"height_m": u["height_m"], "crown_radius_m": u["crown_radius_m"], "trunk_radius_m": u["trunk_radius_m"],
            "bark_triangles": len(parts["bark"].data.polygons), "cards": 0, "bytes": Path(out_glb).stat().st_size}
    Path(out_json).write_text(json.dumps(info, indent=1) + "\n")
    print(json.dumps(info))


def export_glb(path):
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True, export_texcoords=True,
                              export_normals=True, export_materials="EXPORT", export_yup=True, export_apply=False,
                              export_image_format="AUTO", export_vertex_color="ACTIVE", export_extras=False, export_cameras=False, export_lights=False)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    if argv[:1] == ["--unknown"] and len(argv) == 3:
        unknown(*argv[1:])
    elif len(argv) == 4:
        main(*argv)
    else:
        raise SystemExit(__doc__)
