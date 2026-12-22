"""Procedural materials for the swamp myrtle and its street. No image files."""
import bpy


class Graph:
    """A small helper for building shader node trees."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.nt = self.mat.node_tree
        self.bsdf = self.nt.nodes.get('Principled BSDF')
        self.out = self.nt.nodes.get('Material Output')

    def node(self, kind, **props):
        n = self.nt.nodes.new('ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def set(self, sock, v):
        if hasattr(v, 'is_output'):
            self.nt.links.new(v, sock)
        else:
            sock.default_value = v

    def put(self, n, key, v):
        self.set(n.inputs[key], v)

    def coord(self, kind='Object'):
        return self.node('TexCoord').outputs[kind]

    def attr(self, name, out='Fac'):
        n = self.node('Attribute')
        n.attribute_name = name
        return n.outputs[out]

    def vmath(self, op, a, b=None, out=0):
        n = self.node('VectorMath', operation=op)
        self.put(n, 0, a)
        if b is not None:
            self.put(n, 1, b)
        return n.outputs[out]

    def math(self, op, a, b=0., clamp=False):
        n = self.node('Math', operation=op, use_clamp=clamp)
        self.put(n, 0, a)
        self.put(n, 1, b)
        return n.outputs[0]

    def noise(self, q, scale, detail=3., rough=.55, out='Fac', dims='3D', w=0.):
        n = self.node('TexNoise', noise_dimensions=dims)
        self.put(n, 'Vector', q)
        self.put(n, 'Scale', scale)
        self.put(n, 'Detail', detail)
        self.put(n, 'Roughness', rough)
        if dims == '4D':
            self.put(n, 'W', w)
        return n.outputs[out]

    def voronoi(self, q, scale, feature='F1', out='Distance', rand=1., dims='3D'):
        n = self.node('TexVoronoi', feature=feature, voronoi_dimensions=dims)
        self.put(n, 'Vector', q)
        self.put(n, 'Scale', scale)
        self.put(n, 'Randomness', rand)
        return n.outputs[out]

    def ramp(self, f, stops, interp='LINEAR'):
        n = self.node('ValToRGB')
        n.color_ramp.interpolation = interp
        self.put(n, 0, f)
        el = n.color_ramp.elements
        for i, (t, c) in enumerate(stops):
            e = el[i] if i < 2 else el.new(t)
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def mix(self, a, b, f, blend='MIX'):
        n = self.node('Mix', data_type='RGBA', blend_type=blend)
        self.put(n, 0, f)
        self.put(n, 6, a)
        self.put(n, 7, b)
        return n.outputs[2]

    def mapf(self, v, a, b, c, d, clamp=True):
        n = self.node('MapRange', clamp=clamp)
        self.put(n, 'Value', v)
        for k, x in zip(('From Min', 'From Max', 'To Min', 'To Max'), (a, b, c, d)):
            self.put(n, k, x)
        return n.outputs[0]

    def bump(self, h, distance, strength=1., normal=None):
        n = self.node('Bump')
        self.put(n, 'Height', h)
        self.put(n, 'Distance', distance)
        self.put(n, 'Strength', strength)
        if normal is not None:
            self.put(n, 'Normal', normal)
        return n.outputs[0]


def bark():
    """Smooth, pale cream to buff-white bark shedding in soft-edged blotches
    and strips that expose tan, cinnamon and fresh pink-orange bark, with
    dark smudges and a fine reticulate grain; young stems are nearly
    unmarked. Old, thick trunks turn scaly low down: weathered grey-buff
    plates with curled edges over cinnamon. Limbs stay pale down to about
    1 cm; only the thinnest twigs are brown to reddish."""
    g = Graph('Swamp myrtle bark')
    b = g.bsdf
    q0 = g.vmath('MULTIPLY', g.coord(), (1., 1., .6))
    warp = g.noise(q0, 5.5, 4, .55, 'Color')
    q = g.vmath('ADD', q0, g.vmath('MULTIPLY', g.vmath('SUBTRACT', warp, (.5, .5, .5)), (.07, .07, .07)))
    q = g.vmath('ADD', q, g.vmath('MULTIPLY', g.vmath('SUBTRACT', g.noise(q, 19, 3, .6, 'Color'), (.5, .5, .5)), (.022, .022, .022)))
    q2 = g.vmath('ADD', q, g.vmath('MULTIPLY', g.noise(q, 55, 3, .6, 'Color'), (.006, .006, .006)))
    radius = g.attr('girth')
    # Shed bark: the outer layer peels in patches with crisp, scalloped
    # edges, exposing tan, cinnamon or red-brown fresh bark; elsewhere old
    # grey-tan bark waits to shed. Young stems are nearly unmarked.
    qs_ = g.vmath('MULTIPLY', q2, (1, 1, .7))
    age = g.mapf(radius, .015, .06, .3, 1)
    peel = g.noise(qs_, 5, 7, .64)
    shed = g.math('MULTIPLY', g.mapf(peel, .515, .527, 0, 1), age)
    rim = g.math('MULTIPLY', g.mapf(g.math('ABSOLUTE', g.math('SUBTRACT', peel, .52)), 0, .007, 1, 0), age)
    fresh = g.ramp(g.noise(qs_, 11, 3, .55), [
        (.35, (.32, .25, .17)),    # tan
        (.5, (.29, .19, .12)),     # cinnamon
        (.65, (.23, .13, .08)),    # red brown
    ])
    old_peel = g.noise(g.vmath('ADD', qs_, (3.1, 7.3, 1.7)), 4, 7, .64)
    grey = g.math('MULTIPLY', g.mapf(old_peel, .48, .468, 0, 1), age)
    greytan = g.ramp(g.noise(qs_, 17, 3, .5), [(.35, (.19, .17, .14)), (.65, (.25, .22, .18))])
    base = g.ramp(g.noise(q, 1.3, 4, .55), [(.3, (.29, .26, .2)), (.7, (.42, .37, .29))])
    col = g.mix(base, greytan, grey)
    col = g.mix(col, fresh, shed)
    col = g.mix(col, (.13, .1, .07, 1), g.math('MULTIPLY', rim, .55))
    within = g.noise(q2, 22, 4, .6)
    col = g.mix(col, g.vmath('MULTIPLY', col, (.8, .78, .75)), g.math('MULTIPLY', within, .6))
    # A granular, slightly scurfy grey-buff surface.
    grain = g.noise(q2, 240, 3, .7)
    col = g.mix(col, g.vmath('MULTIPLY', col, (.72, .71, .7)), g.math('MULTIPLY', g.mapf(grain, .45, .7, 0, 1), g.math('MULTIPLY', age, .55)))
    blot = g.mapf(g.noise(q2, 70, 3, .65), .45, .75, 0, 1)
    col = g.mix(col, g.vmath('MULTIPLY', col, (.75, .72, .69)), g.math('MULTIPLY', blot, .25))
    pale = g.mapf(g.noise(q2, 9, 3, .6), .55, .75, 0, 1)
    col = g.mix(col, g.vmath('MULTIPLY', col, (1.25, 1.23, 1.18)), g.math('MULTIPLY', pale, .4))
    # Dark smudges: soft grey-brown stains, more on older bark.
    smudge = g.mapf(g.noise(g.vmath('MULTIPLY', q2, (1, 1, .6)), 4.5, 4, .6), .58, .72, 0, 1)
    col = g.mix(col, g.vmath('MULTIPLY', col, (.72, .66, .6)), g.math('MULTIPLY', smudge, g.math('MULTIPLY', age, .5)))
    # Fine reticulate grain.
    net = g.voronoi(g.vmath('MULTIPLY', q2, (1, 1, .6)), 650, feature='DISTANCE_TO_EDGE')
    crack = g.math('MULTIPLY', g.mapf(net, 0, .12, 1, 0), g.noise(q, 8, 2))
    col = g.mix(col, g.vmath('MULTIPLY', col, (.7, .68, .65)), g.math('MULTIPLY', crack, .3))
    fibre = g.noise(g.vmath('MULTIPLY', q2, (60, 60, 6)), 1, 3, .5)
    col = g.mix(col, g.vmath('MULTIPLY', col, (.82, .8, .78)), g.math('MULTIPLY', fibre, .45))
    # Small dark spots: lenticels and old twig scars.
    dots_d = g.voronoi(g.vmath('MULTIPLY', q, (1, 1, .55)), 20, out='Distance')
    dots_c = g.node('SeparateColor')
    g.put(dots_c, 0, g.voronoi(g.vmath('MULTIPLY', q, (1, 1, .55)), 20, out='Color'))
    dot = g.math('MULTIPLY', g.mapf(dots_d, .06, .17, 1, 0), g.math('GREATER_THAN', dots_c.outputs[0], .55))
    col = g.mix(col, (.05, .04, .03, 1), g.math('MULTIPLY', dot, .85))
    # Dark callus spots: healed bud and twig scars, a few per hand span.
    eye_d = g.voronoi(g.vmath('MULTIPLY', q, (1, 1, .7)), 5.5, out='Distance')
    eye_c = g.node('SeparateColor')
    g.put(eye_c, 0, g.voronoi(g.vmath('MULTIPLY', q, (1, 1, .7)), 5.5, out='Color'))
    eye = g.math('MULTIPLY', g.mapf(eye_d, .06, .2, 1, 0), g.math('GREATER_THAN', eye_c.outputs[0], .6))
    eye = g.math('MULTIPLY', eye, g.mapf(radius, .012, .03, 0, 1))
    col = g.mix(col, g.mix((.07, .055, .04, 1), (.16, .12, .08, 1), g.noise(q2, 120, 2)), g.math('MULTIPLY', eye, .8))
    # Old trunks: raised, flaking plates low on the stem, curled at the edges.
    old = g.mapf(radius, .1, .2, 0, .6)
    qs = g.vmath('MULTIPLY', q2, (1, 1, .6))
    plate_e = g.voronoi(qs, 20, feature='DISTANCE_TO_EDGE')
    plate_c = g.node('SeparateColor')
    g.put(plate_c, 0, g.voronoi(qs, 20, out='Color'))
    plate = g.ramp(plate_c.outputs[0], [(0, (.19, .17, .13)), (.5, (.26, .23, .18)), (1, (.33, .29, .22))])
    plate = g.mix(plate, g.vmath('MULTIPLY', plate, (.75, .72, .7)), g.noise(qs, 60, 4, .6))
    # Not every plate edge has opened: some plates are still fused.
    opened = g.mapf(g.noise(qs, 9, 3, .6), .5, .64, 0, 1)
    gap = g.math('MULTIPLY', g.mapf(plate_e, 0, .03, 1, 0), opened)
    plate = g.mix(plate, (.12, .1, .08, 1), g.math('MULTIPLY', gap, .8))
    curl = g.math('MULTIPLY', g.mapf(plate_e, .015, .05, 1, 0), opened)
    plate = g.mix(plate, g.vmath('MULTIPLY', plate, (1.25, 1.22, 1.18)), g.math('MULTIPLY', curl, .5))
    cover = g.math('MULTIPLY', old, g.mapf(g.noise(q, 3.5, 3, .5), .3, .5, 0, 1))
    col = g.mix(col, plate, cover)
    # Young wood is smooth and grey brown, twigs reddish.
    young = g.mapf(radius, .003, .009, 1, 0)
    twig = g.ramp(g.mapf(radius, .003, .012, 0, 1), [(0, (.15, .07, .04)), (1, (.3, .25, .2))])
    twig = g.mix(twig, g.vmath('MULTIPLY', twig, (1.25, 1.2, 1.15)), g.noise(q, 14, 3))
    col = g.mix(col, twig, young)
    # Pruning wounds: a dark woody eye inside a raised callus roll.
    scar = g.attr('scar')
    face = g.ramp(g.noise(q2, 70, 4), [(.3, (.13, .1, .07)), (.7, (.24, .19, .14))])
    callus = g.math('MULTIPLY', g.mapf(scar, .15, .5, 0, 1), g.mapf(scar, .5, .8, 1, 0))
    col = g.mix(col, g.vmath('MULTIPLY', col, (1.08, 1.05, 1.)), g.math('MULTIPLY', callus, .5))
    col = g.mix(col, face, g.mapf(scar, .64, .74, 0, .8))
    # Grime splashes low on the trunk.
    sep_z = g.node('SeparateXYZ')
    g.put(sep_z, 0, g.coord())
    grime = g.math('MULTIPLY', g.mapf(sep_z.outputs[2], 0, .5, .55, 0), g.noise(q, 6, 3))
    col = g.mix(col, (.07, .06, .05, 1), grime)
    ao = g.node('AmbientOcclusion', samples=8)
    g.put(ao, 'Distance', .1)
    col = g.mix(col, g.vmath('MULTIPLY', col, (.4, .38, .36)), g.mapf(ao.outputs['AO'], .35, 1, 1, 0))
    g.set(b.inputs['Base Color'], col)
    # Relief: a faint step where layers are shed, grain, dots and the wound.
    # The peeled layer's edge is a crisp step; the old bark stands proud.
    height = g.math('SUBTRACT', g.math('MULTIPLY', grey, .15), g.math('MULTIPLY', shed, .3))
    height = g.math('ADD', height, g.math('MULTIPLY', crack, -.15))
    height = g.math('ADD', height, g.math('MULTIPLY', within, .3))
    height = g.math('ADD', height, g.math('MULTIPLY', g.noise(q2, 420, 2, .6), .18))
    height = g.math('ADD', height, g.math('MULTIPLY', grain, .25))
    height = g.math('SUBTRACT', height, g.math('MULTIPLY', eye, .3))
    height = g.math('SUBTRACT', height, g.math('MULTIPLY', g.mapf(scar, .66, .74, 0, 1), .5))
    height = g.math('ADD', height, g.math('MULTIPLY', g.noise(q2, 300, 2), g.mapf(scar, .66, .74, 0, .8)))
    scales = g.math('SUBTRACT', g.math('MULTIPLY', curl, 2.2), g.math('MULTIPLY', gap, 1.5))
    height = g.math('ADD', height, g.math('MULTIPLY', scales, cover))
    nrm = g.bump(height, .0015, g.mapf(radius, .004, .025, .2, .85))
    g.set(b.inputs['Normal'], nrm)
    g.set(b.inputs['Roughness'], g.mapf(crack, 0, 1, .8, .95))
    g.set(b.inputs['Specular IOR Level'], .2)
    return g.mat


def stem():
    """Young shoot: reddish brown with a green flush near the leaves."""
    g = Graph('Swamp myrtle shoot')
    along = g.attr('along')
    n = g.noise(g.coord(), 80, 3)
    col = g.ramp(along, [(0, (.13, .06, .035)), (.7, (.17, .09, .04)), (1, (.16, .17, .06))])
    col = g.mix(col, g.vmath('MULTIPLY', col, (.6, .6, .6)), n)
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .55)
    return g.mat


def leaf(tint=.5):
    """Leathery, glossy, deep green upper side with sharp sun glints, which
    is what a crown shows from outside; a paler, greyish green, finely
    hairy, matte underside, seen from below; a pale midrib. Age drives
    bronze new flushes and the odd yellow or red old leaf. Tint runs from a
    deep green tree (0) to a fresher mid-green one (1).

    The colours are albedos: the game model bakes them unlit (the exporter
    keeps each shader's Base Color) and lights them itself, so they are set
    against the leaves of the other studies' exported atlases, not by eye
    through a view transform."""
    g = Graph('Swamp myrtle leaf')
    b = g.bsdf
    uv = g.node('UVMap')
    sep = g.node('SeparateXYZ')
    g.put(sep, 0, uv.outputs[0])
    u, v = sep.outputs[0], sep.outputs[1]
    age = g.attr('age')
    rnd = g.attr('leaf')
    inst = g.node('ObjectInfo').outputs['Random']
    back = g.node('NewGeometry').outputs['Backfacing']
    var = g.math('ADD', g.math('MULTIPLY', rnd, .7), g.math('MULTIPLY', inst, .3))
    deep = g.ramp(var, [(0, (.016, .034, .012)), (.45, (.025, .052, .018)), (.8, (.034, .066, .023)), (1, (.045, .082, .029))])
    yellow = g.ramp(var, [(0, (.026, .047, .014)), (.45, (.04, .067, .02)), (.8, (.052, .081, .024)), (1, (.064, .094, .028))])
    tv = g.node('Value')
    tv.label = 'Crown tint'
    tv.outputs[0].default_value = tint
    top = g.mix(deep, yellow, tv.outputs[0])
    under = g.ramp(var, [(0, (.04, .064, .032)), (.6, (.052, .078, .04)), (1, (.066, .092, .05))])
    young = g.ramp(var, [(0, (.09, .038, .018)), (.5, (.115, .07, .026)), (1, (.13, .12, .04))])
    old = g.ramp(var, [(0, (.3, .21, .025)), (.6, (.33, .12, .022)), (1, (.24, .036, .015))])
    col = g.mix(top, young, g.mapf(age, .3, .1, 0, 1))
    col = g.mix(col, old, g.mapf(age, .8, .9, 0, 1))
    # Lighter toward the base and along the margins of the blade.
    col = g.mix(col, g.vmath('MULTIPLY', col, (1.35, 1.3, 1.1)), g.math('MULTIPLY', g.mapf(v, .3, 0, 0, 1), .6))
    blotch = g.noise(g.vmath('MULTIPLY', uv.outputs[0], (3, 12, 1)), 2, 3)
    col = g.mix(col, g.vmath('MULTIPLY', col, (1.2, 1.15, .9)), g.math('MULTIPLY', blotch, .35))
    side = g.mix(col, g.mix(under, old, g.mapf(age, .8, .9, 0, .7)), back)
    mid = g.math('ABSOLUTE', g.math('SUBTRACT', u, .5))
    rib = g.mapf(mid, .012, .028, 1, 0)
    rib = g.math('MULTIPLY', rib, g.mapf(v, .97, .6, 0, 1))
    side = g.mix(side, g.vmath('MULTIPLY', side, (2.2, 2.1, 1.4)), g.math('MULTIPLY', rib, .8))
    g.set(b.inputs['Base Color'], side)
    g.set(b.inputs['Roughness'], g.mapf(back, 0, 1, .3, .75))
    g.set(b.inputs['Specular IOR Level'], g.mapf(back, 0, 1, .3, .3))
    # A waxy cuticle on top; fine hairs beneath catch a soft sheen.
    g.set(b.inputs['Coat Weight'], g.mapf(back, 0, 1, .1, 0))
    g.set(b.inputs['Coat Roughness'], .07)
    g.set(b.inputs['Sheen Weight'], g.mapf(back, 0, 1, 0, .15))
    g.set(b.inputs['Sheen Roughness'], .45)
    g.set(b.inputs['Sheen Tint'], (.85, .87, .8, 1))
    # Faint lateral veins in the relief.
    veins = g.noise(g.vmath('MULTIPLY', uv.outputs[0], (1, 1, 1)), 30, 2, .4)
    g.set(b.inputs['Normal'], g.bump(g.math('ADD', g.math('MULTIPLY', rib, -.6), g.math('MULTIPLY', veins, .15)), .0008, .5))
    trans = g.node('BsdfTranslucent')
    g.set(trans.inputs['Color'], g.vmath('MULTIPLY', side, (2.1, 1.9, .5)))
    mix = g.node('MixShader')
    g.put(mix, 0, .16)
    g.nt.links.new(b.outputs[0], mix.inputs[1])
    g.nt.links.new(trans.outputs[0], mix.inputs[2])
    g.nt.links.new(mix.outputs[0], g.out.inputs[0])
    return g.mat


def flower():
    """Small yellow flowers with deeper-yellow stamens; green-yellow buds."""
    g = Graph('Swamp myrtle flower')
    f = g.attr('flower')
    col = g.ramp(f, [(.25, (.25, .3, .04)), (.45, (.45, .38, .03)), (.6, (.62, .33, .01)), (.8, (.8, .56, .02)), (1, (.85, .62, .03))])
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .5)
    trans = g.node('BsdfTranslucent')
    g.set(trans.inputs['Color'], col)
    mix = g.node('MixShader')
    g.put(mix, 0, .3)
    g.nt.links.new(g.bsdf.outputs[0], mix.inputs[1])
    g.nt.links.new(trans.outputs[0], mix.inputs[2])
    g.nt.links.new(mix.outputs[0], g.out.inputs[0])
    return g.mat


def concrete():
    g = Graph('Sidewalk concrete')
    q = g.coord()
    a = g.noise(q, 2.2, 5, .6)
    b = g.noise(q, 90, 3, .7)
    c = g.mix(a, b, .5)
    col = g.ramp(c, [(.3, (.24, .23, .21)), (.55, (.33, .32, .3)), (.75, (.4, .39, .36))])
    # Expansion joints on a 1.5 m grid.
    sep = g.node('SeparateXYZ')
    g.put(sep, 0, q)
    jx = g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', g.math('DIVIDE', sep.outputs[0], 1.5)), .5))
    jy = g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', g.math('DIVIDE', sep.outputs[1], 1.5)), .5))
    joint = g.math('MAXIMUM', g.mapf(jx, .494, .4985, 0, 1), g.mapf(jy, .494, .4985, 0, 1))
    col = g.mix(col, (.07, .065, .06, 1), joint)
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .9)
    g.set(g.bsdf.inputs['Normal'], g.bump(g.math('SUBTRACT', b, g.math('MULTIPLY', joint, 2)), .002, .6))
    return g.mat


def asphalt():
    g = Graph('Asphalt')
    q = g.coord()
    c = g.mix(g.noise(q, 1.5, 4), g.noise(q, 220, 2, .8), .6)
    g.set(g.bsdf.inputs['Base Color'], g.ramp(c, [(.35, (.025, .025, .025)), (.7, (.075, .072, .07))]))
    g.set(g.bsdf.inputs['Roughness'], .92)
    g.set(g.bsdf.inputs['Normal'], g.bump(g.noise(q, 300, 2), .001, .5))
    return g.mat


def soil():
    """Tree well: dark soil with bark mulch chips and fallen leaves."""
    g = Graph('Tree well mulch')
    q = g.coord()
    chips = g.voronoi(q, 38, out='Color')
    edge = g.voronoi(q, 38, feature='DISTANCE_TO_EDGE')
    sep = g.node('SeparateColor')
    g.put(sep, 0, chips)
    col = g.ramp(sep.outputs[0], [(0, (.035, .022, .014)), (.5, (.09, .055, .03)), (.8, (.16, .1, .055)), (1, (.06, .04, .025))])
    col = g.mix(col, (.02, .014, .01, 1), g.mapf(edge, 0, .06, 1, 0))
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .95)
    g.set(g.bsdf.inputs['Normal'], g.bump(g.math('ADD', g.mapf(edge, 0, .08, 0, 1), g.math('MULTIPLY', sep.outputs[1], .5)), .006, .9))
    return g.mat


def stake():
    """A weathered lodgepole stake: grey-tan wood with long grain and streaks."""
    g = Graph('Weathered stake')
    q = g.vmath('MULTIPLY', g.coord(), (90, 90, 2.5))
    grain = g.noise(q, 2, 5, .65)
    streak = g.mapf(g.noise(g.vmath('MULTIPLY', g.coord(), (40, 40, .8)), 3, 3), .5, .7, 0, 1)
    col = g.ramp(grain, [(.3, (.2, .16, .11)), (.55, (.3, .25, .18)), (.75, (.38, .33, .25))])
    col = g.mix(col, g.vmath('MULTIPLY', col, (.55, .5, .45)), g.math('MULTIPLY', streak, .6))
    g.set(g.bsdf.inputs['Base Color'], col)
    g.set(g.bsdf.inputs['Roughness'], .92)
    g.set(g.bsdf.inputs['Specular IOR Level'], .2)
    g.set(g.bsdf.inputs['Normal'], g.bump(grain, .0015, .8))
    return g.mat


def tie():
    g = Graph('Rubber tie')
    g.set(g.bsdf.inputs['Base Color'], (.02, .02, .02, 1))
    g.set(g.bsdf.inputs['Roughness'], .6)
    return g.mat


def figure():
    g = Graph('Scale figure')
    g.set(g.bsdf.inputs['Base Color'], (.32, .3, .28, 1))
    g.set(g.bsdf.inputs['Roughness'], .7)
    return g.mat
