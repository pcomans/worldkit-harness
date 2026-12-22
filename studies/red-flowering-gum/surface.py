"""Procedural materials. Everything here is original node work; no images."""
import bpy


class Nodes:
    """A small builder over one material's node tree."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.nt = self.mat.node_tree
        self.bsdf = self.nt.nodes.get('Principled BSDF')
        self.out = self.nt.nodes.get('Material Output')

    def node(self, kind, **inputs):
        n = self.nt.nodes.new('ShaderNode' + kind)
        for k, v in inputs.items():
            self.set(n.inputs[k], v)
        return n

    def set(self, socket, v):
        if hasattr(v, 'is_output') or hasattr(v, 'links'):
            self.nt.links.new(v, socket)
        else:
            socket.default_value = v

    def attr(self, name, out='Fac'):
        n = self.node('Attribute')
        n.attribute_name = name
        return n.outputs[{'Fac': 2, 'Vector': 1, 'Color': 0}[out]]

    def math(self, op, a, b=0., clamp=False):
        n = self.node('Math')
        n.operation = op
        n.use_clamp = clamp
        self.set(n.inputs[0], a)
        self.set(n.inputs[1], b)
        return n.outputs[0]

    def vmath(self, op, a, b=(0, 0, 0)):
        n = self.node('VectorMath')
        n.operation = op
        self.set(n.inputs[0], a)
        self.set(n.inputs[1], b)
        return n.outputs[0]

    def scale(self, vec, s):
        n = self.node('VectorMath')
        n.operation = 'SCALE'
        self.set(n.inputs[0], vec)
        self.set(n.inputs['Scale'], s)
        return n.outputs[0]

    def equal(self, a, k):
        n = self.node('Math')
        n.operation = 'COMPARE'
        self.set(n.inputs[0], a)
        n.inputs[1].default_value = k
        n.inputs[2].default_value = .5
        return n.outputs[0]

    def noise(self, vec, scale, detail=4., rough=.6, out='Fac', dims='3D', w=0.):
        n = self.node('TexNoise')
        n.noise_dimensions = dims
        self.set(n.inputs['Vector'], vec)
        self.set(n.inputs['Scale'], scale)
        self.set(n.inputs['Detail'], detail)
        self.set(n.inputs['Roughness'], rough)
        if dims == '4D':
            self.set(n.inputs['W'], w)
        return n.outputs[out]

    def voronoi(self, vec, scale, feature='F1', out='Distance', rand=1.):
        n = self.node('TexVoronoi')
        n.feature = feature
        self.set(n.inputs['Vector'], vec)
        self.set(n.inputs['Scale'], scale)
        self.set(n.inputs['Randomness'], rand)
        return n.outputs[out]

    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.node('ValToRGB')
        n.color_ramp.interpolation = interp
        self.set(n.inputs[0], fac)
        el = n.color_ramp.elements
        for i, (t, c) in enumerate(stops):
            e = el[i] if i < 2 else el.new(t)
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def mix(self, a, b, f, blend='MIX'):
        n = self.node('Mix')
        n.data_type = 'RGBA'
        n.blend_type = blend
        self.set(n.inputs[0], f)
        self.set(n.inputs[6], a)
        self.set(n.inputs[7], b)
        return n.outputs[2]

    def mixf(self, a, b, f):
        n = self.node('Mix')
        n.data_type = 'FLOAT'
        self.set(n.inputs[0], f)
        self.set(n.inputs[2], a)
        self.set(n.inputs[3], b)
        return n.outputs[0]

    def smooth(self, x, lo, hi):
        n = self.node('MapRange')
        n.interpolation_type = 'SMOOTHSTEP'
        self.set(n.inputs['Value'], x)
        self.set(n.inputs['From Min'], lo)
        self.set(n.inputs['From Max'], hi)
        return n.outputs[0]

    def rgb(self, label, colour):
        n = self.node('RGB')
        n.label = n.name = label
        n.outputs[0].default_value = (*colour, 1)
        return n.outputs[0]

    def bump(self, height, distance, strength=1., normal=None):
        n = self.node('Bump', Strength=strength, Distance=distance)
        self.set(n.inputs['Height'], height)
        if normal is not None:
            self.set(n.inputs['Normal'], normal)
        return n.outputs[0]

    def p(self, name, v):
        self.set(self.bsdf.inputs[name], v)


def bark():
    """Rough, fibrous bloodwood bark, persistent from the trunk out to the
    small branches (Euclid: rough, fibrous, brown to grey-brown): short
    fibrous plates a few centimetres long, split along the stem by
    furrows and across it by checks into a coarse tessellated surface,
    their edges lifting as flakes; grey-brown, orange-brown where a flake
    has come away, dark in the furrows, with red kino bled from a few
    wounds. Twigs grade from it into finely rough red-brown bark. The
    'bark' attribute is a straightened-branch coordinate in metres,
    'girth' the local radius; where a limb leaves its parent it wears the
    parent's ('bark2', 'girth2') by 'join', so one bark runs across the
    union."""
    m = Nodes('Bloodwood bark')

    def body(q, girth):
        big = m.smooth(girth, .003, .03)            # twig bark grades into rough bark
        old = m.smooth(girth, .03, .2)              # a little deeper on old wood
        warp = m.scale(m.vmath('SUBTRACT', m.noise(m.vmath('MULTIPLY', q, (1, 1, .3)), 6., 2, .5, 'Color'), (.5, .5, .5)), .012)
        qw = m.vmath('ADD', q, warp)
        # Plates 1.5-3 cm across and 3-8 cm along the stem.
        qs = m.vmath('MULTIPLY', qw, (1, 1, .38))
        edge = m.voronoi(qs, 42., 'DISTANCE_TO_EDGE', 'Distance', .9)
        cell = m.voronoi(qs, 42., 'F1', 'Color', .9)
        cell_r = m.vmath('DOT_PRODUCT', cell, (.33, .33, .34))
        # Furrows and checks between plates, of varying width.
        width = m.math('ADD', .05, m.math('MULTIPLY', m.noise(q, 9., 2, .5), .12))
        crack = m.math('SUBTRACT', 1, m.smooth(edge, 0, width))
        # Each plate at its own height, its edges lifting as flakes, its
        # face of short fibres.
        fibre = m.noise(m.vmath('MULTIPLY', qw, (1, 1, .16)), 420, 2, .6)
        strand = m.noise(m.vmath('MULTIPLY', qw, (1, 1, .2)), 150, 2, .55)
        lift = m.math('MULTIPLY', m.smooth(edge, .25, .06), m.smooth(cell_r, .45, .8))
        plate = m.math('ADD', m.math('MULTIPLY', cell_r, .35), m.math('MULTIPLY', lift, .25))
        plate = m.math('ADD', plate, m.math('MULTIPLY', m.math('SUBTRACT', strand, .5), .35))
        plate = m.math('ADD', plate, m.math('MULTIPLY', m.math('SUBTRACT', fibre, .5), .25))
        deep = m.mixf(.6, 1., old)
        h = m.math('SUBTRACT', m.math('ADD', .55, m.math('MULTIPLY', plate, .6)), m.math('MULTIPLY', crack, deep))
        twig_h = m.math('ADD', m.noise(m.vmath('MULTIPLY', q, (1, 1, .1)), 700, 2, .55),
                        m.math('MULTIPLY', m.noise(q, 1600, 1, .5), .4))
        height = m.mixf(m.math('MULTIPLY', twig_h, .5), h, big)

        # Plates grey-brown, each its own tone, a few orange-brown where a
        # flake has come away; fibres a shade darker between.
        tone = m.math('ADD', m.math('MULTIPLY', cell_r, .6), m.math('MULTIPLY', m.noise(q, 2.5, 3, .5), .4))
        face = m.ramp(tone, [(.25, (.085, .074, .063)), (.55, (.13, .115, .098)), (.85, (.17, .152, .13))])
        fresh = m.math('MULTIPLY', m.smooth(m.voronoi(qs, 42., 'F1', 'Distance', .9), .1, .3),
                       m.smooth(m.noise(m.vmath('ADD', cell, (3.1, 1.7, 0)), 3., 1, .5), .62, .7))
        face = m.mix(face, (.2, .105, .052, 1), m.math('MULTIPLY', fresh, .85))
        face = m.mix(face, m.mix(face, (.055, .046, .038, 1), .4), m.smooth(fibre, .42, .25))
        col = m.mix(face, (.06, .045, .034, 1), m.smooth(crack, .25, .7))
        col = m.mix(col, (.03, .023, .017, 1), m.smooth(crack, .7, 1.))
        # Red kino bled from a few wounds, down the furrows.
        kino = m.math('MULTIPLY', m.smooth(m.noise(m.vmath('MULTIPLY', q, (1, 1, .12)), 2.2, 3, .6), .78, .83), old)
        col = m.mix(col, (.16, .02, .01, 1), m.math('MULTIPLY', kino, m.mixf(.4, 1., crack)))
        alg = m.smooth(m.noise(q, 2.1, 6, .7), .64, .8)
        col = m.mix(col, (.1, .11, .07, 1), m.math('MULTIPLY', alg, .25))
        twig_col = m.mix(m.ramp(twig_h, [(.3, (.06, .036, .024)), (.75, (.12, .075, .05))]), (.12, .095, .075, 1),
                         m.smooth(girth, .003, .012))
        return m.mix(twig_col, col, big), height, m.mixf(.75, m.mixf(.92, .5, kino), big)

    girth = m.attr('girth')
    join = m.attr('join')
    col1, h1, r1 = body(m.attr('bark', 'Vector'), girth)
    col2, h2, r2 = body(m.attr('bark2', 'Vector'), m.attr('girth2'))
    height = m.mixf(h1, h2, join)
    girth = m.mixf(girth, m.attr('girth2'), join)
    m.p('Base Color', m.mix(col1, col2, join))
    m.p('Roughness', m.mixf(r1, r2, join))
    m.p('Specular IOR Level', .1)
    m.p('Normal', m.bump(height, .004, 1.))
    disp = m.node('Displacement', Midlevel=.7)
    m.set(disp.inputs['Height'], height)
    m.set(disp.inputs['Scale'], m.math('MINIMUM', m.math('ADD', .002, m.math('MULTIPLY', girth, .08)), .013))
    m.set(m.out.inputs['Displacement'], disp.outputs[0])
    m.mat.displacement_method = 'DISPLACEMENT'
    return m.mat


def leaves():
    """Stiff, discolorous blades: darker and glossier above, paler below,
    dense pinnate venation, an intramarginal vein; bronze-red flush."""
    m = Nodes('Gum leaves')
    leaf = m.attr('leaf')
    u, w = m.attr('u'), m.attr('w')
    tone = m.math('ADD', m.attr('tone'), m.math('MULTIPLY', m.node('ObjectInfo').outputs['Random'], .3))
    young = m.attr('young')
    along = m.attr('along')
    across = m.math('ABSOLUTE', m.math('SUBTRACT', w, .5))
    mid = m.smooth(across, .022, .004)
    # Side veins leave the midrib at a wide angle, very close together.
    phase = m.math('SUBTRACT', m.math('MULTIPLY', u, 62), m.math('MULTIPLY', across, 21))
    vein = m.smooth(m.math('ABSOLUTE', m.math('SINE', phase)), .965, 1.)
    margin = m.smooth(across, .44, .485)
    veins = m.math('MAXIMUM', m.math('MAXIMUM', mid, m.math('MULTIPLY', vein, .5)), m.math('MULTIPLY', margin, .55))
    mottle = m.noise(m.node('TexCoord').outputs['UV'], 9, 3)
    top = m.ramp(m.mixf(tone, mottle, .25), [(.1, (.026, .07, .02)), (.45, (.05, .115, .032)),
                                              (.8, (.088, .155, .046)), (1., (.12, .17, .05))])
    under = m.ramp(tone, [(0, (.1, .135, .07)), (1, (.15, .175, .09))])
    back = m.node('NewGeometry').outputs['Backfacing']
    col = m.mix(top, under, back)
    col = m.mix(col, m.mix((.12, .025, .015, 1), (.07, .035, .015, 1), mottle), young)
    col = m.mix(col, m.mix((.13, .15, .05, 1), (.2, .19, .08, 1), back), m.math('MULTIPLY', veins, .55))
    # Rare old leaves going yellow or red.
    old = m.smooth(m.attr('tone'), .993, .998)
    col = m.mix(col, m.mix(col, (.2, .12, .025, 1), .6), old)
    stem = m.ramp(along, [(0, (.05, .028, .017)), (.6, (.085, .036, .02)), (1, (.075, .07, .03))])
    col = m.mix(stem, col, leaf)
    m.p('Base Color', col)
    m.p('Roughness', m.mixf(.62, m.mixf(.3, .58, back), leaf))
    m.p('Specular IOR Level', .55)
    m.p('Coat Weight', m.mixf(.0, .25, m.math('MULTIPLY', leaf, m.math('SUBTRACT', 1, back))))
    m.p('Coat Roughness', .3)
    m.p('Normal', m.bump(m.math('ADD', m.math('MULTIPLY', veins, -1), m.math('MULTIPLY', mottle, .2)), .0004, .5))
    trans = m.node('BsdfTranslucent')
    m.set(trans.inputs['Color'], m.mix(col, (.12, .2, .02, 1), .35))
    mix = m.node('MixShader')
    m.set(mix.inputs[0], m.math('MULTIPLY', leaf, .28))
    m.set(mix.inputs[1], m.bsdf.outputs[0])
    m.set(mix.inputs[2], trans.outputs[0])
    m.set(m.out.inputs['Surface'], mix.outputs[0])
    return m.mat


def flowers(colour):
    """Stamens in the tree's colour; green-red cups, waxy opercula."""
    m = Nodes('Gum flowers')
    part = m.attr('part')
    along = m.attr('along')
    age = m.attr('age')
    rand = m.attr('rand')
    c = m.rgb('Stamen colour', colour)
    var = m.mix(m.mix(c, (0, 0, 0, 1), .12), m.mix(c, (1, .5, .35, 1), .1), rand)
    anther = m.mix(var, (.8, .3, .08, 1), .1)
    stamen = m.mix(m.mix(m.mix(var, (.2, .04, .02, 1), .3), var, m.smooth(along, 0, .3)), anther, m.smooth(along, .85, .96))
    stamen = m.mix(stamen, m.mix(c, (.12, .05, .02, 1), .6), m.smooth(age, .8, 1.))
    stalk = m.ramp(rand, [(0, (.13, .08, .03)), (1, (.22, .06, .03))])
    cup = m.mix(m.mix((.1, .11, .03, 1), (.26, .06, .03, 1), rand), m.mix(c, (.05, .03, .01, 1), .5), m.smooth(along, .85, 1.))
    cap = m.mix(m.mix((.6, .42, .2, 1), m.mix(c, (1, .8, .7, 1), .3), rand), m.mix(c, (0, 0, 0, 1), .2), m.math('MULTIPLY', age, .6))
    style = m.mix(var, (.9, .8, .6, 1), .3)
    col = stalk
    for k, cc in ((1, cup), (2, stamen), (3, cap), (4, style)):
        col = m.mix(col, cc, m.equal(part, k))
    m.p('Base Color', col)
    is_stamen = m.equal(part, 2)
    m.p('Roughness', m.mixf(.38, .55, is_stamen))
    m.p('Specular IOR Level', .4)
    trans = m.node('BsdfTranslucent')
    m.set(trans.inputs['Color'], col)
    mix = m.node('MixShader')
    m.set(mix.inputs[0], m.math('MULTIPLY', is_stamen, .45))
    m.set(mix.inputs[1], m.bsdf.outputs[0])
    m.set(mix.inputs[2], trans.outputs[0])
    m.set(m.out.inputs['Surface'], mix.outputs[0])
    return m.mat


def gumnuts():
    """Woody urn capsules, matte and finely wrinkled: green-brown when
    young, dark grey-brown and woody over the years they stay on the tree,
    some weathered greyer."""
    m = Nodes('Gumnuts')
    part = m.attr('part')
    along = m.attr('along')
    ripe = m.attr('ripe')
    pos = m.node('TexCoord').outputs['Object']
    grain = m.noise(m.vmath('MULTIPLY', pos, (1, 1, .3)), 220, 3, .55)
    blotch = m.noise(pos, 40, 3, .5)
    rand = m.attr('rand')
    young = m.mix((.07, .075, .04, 1), (.11, .105, .06, 1), blotch)
    # Old capsules dark grey-brown and woody, each its own shade, some
    # weathered greyer.
    old = m.mix((.045, .036, .028, 1), (.085, .07, .056, 1), m.mixf(blotch, rand, .5))
    old = m.mix(old, m.mix(old, (.12, .115, .108, 1), .5), m.smooth(rand, .7, .95))
    body = m.mix(young, old, m.smooth(ripe, .3, .7))
    # The rim darker and worn.
    rim = m.smooth(along, .9, .96)
    body = m.mix(body, m.mix((.09, .07, .05, 1), (.02, .015, .01, 1), m.smooth(along, .97, 1.)), rim)
    stalk = m.mix((.1, .07, .045, 1), (.07, .075, .035, 1), m.math('SUBTRACT', 1, ripe))
    is_nut = m.equal(part, 1)
    m.p('Base Color', m.mix(stalk, body, is_nut))
    m.p('Roughness', .82)
    m.p('Specular IOR Level', .2)
    m.p('Normal', m.bump(m.math('ADD', m.math('MULTIPLY', grain, .6), m.math('MULTIPLY', blotch, .4)), .0005, .6))
    return m.mat


def ground_materials():
    out = {}
    # Sidewalk concrete with expansion joints every 1.5 m.
    m = Nodes('Sidewalk concrete')
    pos = m.node('TexCoord').outputs['Object']
    sep = m.node('SeparateXYZ')
    m.set(sep.inputs[0], pos)
    def joint(c):
        f = m.math('FRACT', m.math('DIVIDE', c, 1.5))
        return m.smooth(m.math('ABSOLUTE', m.math('SUBTRACT', f, .5)), .497, .4995)
    j = m.math('MAXIMUM', joint(sep.outputs[0]), joint(sep.outputs[1]))
    blotch = m.noise(pos, .7, 5, .6)
    grit = m.noise(pos, 140, 3, .6)
    col = m.ramp(m.mixf(blotch, grit, .3), [(.3, (.2, .19, .17)), (.7, (.34, .32, .29))])
    col = m.mix(col, (.06, .055, .05, 1), j)
    m.p('Base Color', col)
    m.p('Roughness', .88)
    m.p('Normal', m.bump(m.math('SUBTRACT', grit, j), .002, .4))
    out['concrete'] = m.mat
    m = Nodes('Asphalt')
    pos = m.node('TexCoord').outputs['Object']
    g = m.noise(pos, 220, 3, .7)
    b = m.noise(pos, .5, 4, .6)
    m.p('Base Color', m.ramp(m.mixf(g, b, .4), [(.3, (.025, .025, .027)), (.75, (.075, .073, .07))]))
    m.p('Roughness', .93)
    m.p('Normal', m.bump(g, .002, .5))
    out['asphalt'] = m.mat
    m = Nodes('Tree well soil')
    pos = m.node('TexCoord').outputs['Object']
    g = m.noise(pos, 60, 5, .65)
    b = m.noise(pos, 3, 4, .6)
    m.p('Base Color', m.ramp(m.mixf(g, b, .5), [(.3, (.03, .02, .013)), (.7, (.11, .075, .05))]))
    m.p('Roughness', .95)
    m.p('Normal', m.bump(g, .006, .8))
    out['soil'] = m.mat
    m = Nodes('Curb')
    pos = m.node('TexCoord').outputs['Object']
    g = m.noise(pos, 80, 3, .6)
    m.p('Base Color', m.ramp(g, [(.3, (.26, .25, .23)), (.7, (.38, .36, .33))]))
    m.p('Roughness', .85)
    out['curb'] = m.mat
    m = Nodes('Figure')
    m.p('Base Color', (.33, .34, .36, 1))
    m.p('Roughness', .6)
    out['figure'] = m.mat
    # Nursery stakes: weathered pine poles, and black rubber ties.
    m = Nodes('Tree stake')
    pos = m.node('TexCoord').outputs['Object']
    grain = m.noise(m.vmath('MULTIPLY', pos, (6, 6, .4)), 30, 3, .6)
    m.p('Base Color', m.ramp(grain, [(.3, (.2, .16, .11)), (.7, (.32, .27, .2))]))
    m.p('Roughness', .85)
    m.p('Normal', m.bump(grain, .001, .4))
    out['stake'] = m.mat
    m = Nodes('Tree tie')
    m.p('Base Color', (.018, .018, .018, 1))
    m.p('Roughness', .55)
    out['tie'] = m.mat
    return out
