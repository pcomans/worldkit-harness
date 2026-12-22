"""Procedural materials for the fig and its street. No image textures.

Colours are linear reflectance. Bark reads the per-vertex attributes written
by wood.py: 'bark' (cross-section x, y and distance along the branch, in
metres), 'girth' (branch radius), 'crotch' (0 to 1 inside forks) and 'cut'
(pruning faces). Leaves read their own 'age' and 'rand' and the instance
attributes 'flush' and 'tone' written on the shoot points.
"""
import bpy


class Graph:
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.t = self.m.node_tree
        self.bsdf = self.t.nodes.get('Principled BSDF')
        self.out = self.t.nodes.get('Material Output')

    def node(self, kind, **props):
        n = self.t.nodes.new('ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def link(self, src, dst):
        if hasattr(src, 'is_output'):
            self.t.links.new(src, dst)
        else:
            size = len(dst.default_value) if hasattr(dst.default_value, '__len__') else 0
            if size == 4 and not hasattr(src, '__len__'):
                src = (src, src, src, 1.)
            elif size == 4 and len(src) == 3:
                src = (*src, 1.)
            dst.default_value = src

    def set(self, n, key, value):
        self.link(value, n.inputs[key])

    def attr(self, name, kind='GEOMETRY', out='Fac'):
        a = self.node('Attribute', attribute_name=name, attribute_type=kind)
        return a.outputs[out]

    def math(self, op, a, b=0., clamp=False):
        n = self.node('Math', operation=op, use_clamp=clamp)
        self.link(a, n.inputs[0])
        self.link(b, n.inputs[1])
        return n.outputs[0]

    def vec(self, op, a, b=(0, 0, 0)):
        n = self.node('VectorMath', operation=op)
        self.link(a, n.inputs[0])
        self.link(b, n.inputs[1])
        return n.outputs[0] if op not in ('LENGTH', 'DOT_PRODUCT') else n.outputs[1]

    def sep(self, v):
        n = self.node('SeparateXYZ')
        self.link(v, n.inputs[0])
        return n.outputs

    def comb(self, x, y, z):
        n = self.node('CombineXYZ')
        self.link(x, n.inputs[0]); self.link(y, n.inputs[1]); self.link(z, n.inputs[2])
        return n.outputs[0]

    def noise(self, vec, scale, detail=3., rough=.55, out='Fac', distortion=0.):
        n = self.node('TexNoise')
        self.link(vec, n.inputs['Vector'])
        self.set(n, 'Scale', scale); self.set(n, 'Detail', detail)
        self.set(n, 'Roughness', rough); self.set(n, 'Distortion', distortion)
        return n.outputs[out]

    def voronoi(self, vec, scale, feature='F1', out='Distance', randomness=1.):
        n = self.node('TexVoronoi', feature=feature, voronoi_dimensions='3D')
        self.link(vec, n.inputs['Vector'])
        self.set(n, 'Scale', scale); self.set(n, 'Randomness', randomness)
        return n.outputs[out]

    def ramp(self, fac, stops):
        n = self.node('ValToRGB')
        self.link(fac, n.inputs[0])
        el = n.color_ramp.elements
        for i, (pos, col) in enumerate(stops):
            e = el[i] if i < 2 else el.new(pos)
            e.position = pos
            e.color = (*col, 1) if isinstance(col, tuple) else (col, col, col, 1)
        return n.outputs[0]

    def mix(self, a, b, fac, blend='MIX'):
        n = self.node('Mix', data_type='RGBA', blend_type=blend)
        self.link(fac, n.inputs[0]); self.link(a, n.inputs[6]); self.link(b, n.inputs[7])
        return n.outputs[2]

    def smooth(self, lo, hi, x):
        n = self.node('MapRange', interpolation_type='SMOOTHSTEP')
        self.link(x, n.inputs['Value'])
        self.set(n, 'From Min', lo); self.set(n, 'From Max', hi)
        return n.outputs[0]

    def bump(self, height, distance, strength=1., normal=None):
        n = self.node('Bump')
        self.link(height, n.inputs['Height'])
        self.set(n, 'Distance', distance); self.set(n, 'Strength', strength)
        if normal is not None:
            self.link(normal, n.inputs['Normal'])
        return n.outputs[0]


def bark():
    """Smooth pale grey fig bark: horizontal lenticels, fine creases that
    crowd into forks, darker mottling, soil splash at the foot and brown
    young twigs."""
    g = Graph('Fig bark')
    b = g.attr('bark', out='Vector')
    x, y, along = g.sep(b)
    girth = g.attr('girth')
    crotch = g.attr('crotch')
    cut = g.attr('cut')
    obj = g.node('TexCoord').outputs['Object']
    z = g.sep(obj)[2]

    # Lenticels: short raised dashes across the grain (the cell is squeezed
    # along the branch, so each one is wider around than it is tall).
    lent_co = g.comb(x, y, g.math('MULTIPLY', along, 4.5))
    lent_d = g.voronoi(lent_co, 95.)
    lent_r = g.voronoi(lent_co, 95., out='Color')
    lent_keep = g.math('GREATER_THAN', g.sep(lent_r)[0], .45)
    lent = g.math('MULTIPLY', g.smooth(.24, .08, lent_d), lent_keep)
    # They gather in loose horizontal rows around the stem.
    row = g.math('SINE', g.math('ADD', g.math('MULTIPLY', along, 55.), g.math('MULTIPLY', g.noise(b, 6., 2.), 4.)))
    lent = g.math('MULTIPLY', lent, g.math('ADD', .35, g.math('MULTIPLY', g.smooth(.1, .7, row), .65)))
    # Creases: short wrinkles across the grain. Noise squeezed along the
    # branch gives streaks that run around it; a ridge transform thins them.
    streak_co = g.comb(x, y, g.math('MULTIPLY', along, 7.))
    ridge = g.math('SUBTRACT', 1., g.math('ABSOLUTE', g.math('SUBTRACT', g.math('MULTIPLY', g.noise(streak_co, 14., 3., .5), 2.), 1.)))
    crease = g.smooth(.94, .99, ridge)
    crease_mask = g.math('ADD', g.smooth(.66, .8, g.noise(b, 2.2, 2.)), g.math('MULTIPLY', crotch, .8), clamp=True)
    crease_mask = g.math('MULTIPLY', crease_mask, g.smooth(.012, .05, girth))
    crease = g.math('MULTIPLY', crease, crease_mask)
    # Elephant-skin folds in the forks: coarser, deeper wrinkles.
    fold_co = g.comb(x, y, g.math('MULTIPLY', along, 4.))
    fridge = g.math('SUBTRACT', 1., g.math('ABSOLUTE', g.math('SUBTRACT', g.math('MULTIPLY', g.noise(fold_co, 6., 3., .55), 2.), 1.)))
    fold = g.math('MULTIPLY', g.smooth(.86, .98, fridge), g.math('POWER', crotch, 1.5))

    # Mottling in object space.
    mott = g.noise(obj, 2.4, 4., .6)
    mott2 = g.noise(obj, 11., 3., .5)
    grain = g.noise(b, 420., 2., .6)
    base = g.ramp(g.math('ADD', g.math('MULTIPLY', mott, .6), g.math('MULTIPLY', mott2, .4)),
                  [(.30, (.115, .107, .093)), (.42, (.19, .178, .157)), (.55, (.25, .235, .207)), (.68, (.30, .283, .25))])
    base = g.mix(base, g.ramp(grain, [(.3, (.26, .245, .217)), (.7, (.36, .34, .30))]), .22)
    # Small dark flecks of grime and lichen.
    fleck = g.smooth(.6, .7, g.noise(obj, 26., 3., .6))
    base = g.mix(base, (.12, .115, .105), g.math('MULTIPLY', fleck, .55))
    # Brown-grey patches where the outer bark has weathered.
    patch = g.smooth(.55, .7, g.noise(obj, 4.5, 5., .7, distortion=.4))
    base = g.mix(base, (.17, .15, .125), g.math('MULTIPLY', patch, .8))
    # Grey blotches where the smooth outer bark is older and rougher.
    blotch = g.smooth(.5, .64, g.noise(obj, 7.5, 4., .65, distortion=.3))
    base = g.mix(base, (.15, .145, .132), g.math('MULTIPLY', blotch, .55))
    # Pale patches where the smooth outer bark is freshest.
    pale = g.smooth(.5, .72, g.noise(obj, 3.2, 3., .55, distortion=.3))
    base = g.mix(base, (.37, .355, .32), g.math('MULTIPLY', pale, .5))
    # Old trunks: small, slightly scaly, darker rough patches, mostly low.
    # Fig bark never crazes into a network of cracks: the roughness is a
    # fine scurf of scales, wider around the stem than they are tall.
    patch_on = g.smooth(.53, .63, g.noise(obj, 6., 4., .65, distortion=.6))
    patch_on = g.math('MULTIPLY', patch_on, g.smooth(.06, .15, girth))
    patch_on = g.math('MULTIPLY', patch_on, g.smooth(3., 1., z))
    scale_co = g.comb(x, y, g.math('MULTIPLY', along, 2.5))
    scale = g.noise(scale_co, 90., 4., .7)
    scaly = g.math('MULTIPLY', g.smooth(.45, .65, scale), patch_on)
    base = g.mix(base, (.17, .14, .1), g.math('MULTIPLY', patch_on, .6))
    base = g.mix(base, (.11, .085, .06), g.math('MULTIPLY', scaly, .55))
    # Algae and grime: greenish on the upper side of forks, dark in the crotch.
    base = g.mix(base, (.17, .17, .14), g.math('MULTIPLY', crotch, .3))
    base = g.mix(base, (.11, .105, .095), g.math('MULTIPLY', g.math('POWER', crotch, 3.), .25))
    # Soil splash at the foot.
    base = g.mix(base, (.13, .11, .085), g.smooth(.45, .02, z))
    # Young wood: olive-tan only on the thinnest twigs; fig wood wears its
    # pale grey bark from about a centimetre across.
    young = g.ramp(girth, [(.0, (.12, .12, .06)), (.003, (.17, .155, .11)), (.006, (.24, .23, .2)), (.012, (.30, .29, .26))])
    base = g.mix(young, base, g.smooth(.006, .02, girth))
    lent_col = g.mix(base, (.36, .33, .27), .7)
    col = g.mix(base, lent_col, g.math('MULTIPLY', lent, .7))
    col = g.mix(col, (.09, .085, .078), g.math('MULTIPLY', crease, .35))
    col = g.mix(col, (.13, .125, .11), g.math('MULTIPLY', fold, .2))
    # Branch-shed scars: sparse dark eyes, wider than tall, with a pale rim.
    eye_co = g.comb(x, y, g.math('MULTIPLY', along, 1.8))
    eye_d = g.voronoi(eye_co, 7.)
    eye_keep = g.math('GREATER_THAN', g.sep(g.voronoi(eye_co, 7., out='Color'))[1], .8)
    eye_keep = g.math('MULTIPLY', eye_keep, g.smooth(.03, .08, girth))
    eye = g.math('MULTIPLY', g.smooth(.075, .035, eye_d), eye_keep)
    rim = g.math('MULTIPLY', g.math('SUBTRACT', g.smooth(.12, .06, eye_d), g.smooth(.075, .035, eye_d)), eye_keep)
    col = g.mix(col, (.42, .40, .36), g.math('MULTIPLY', rim, .5))
    col = g.mix(col, (.06, .05, .045), g.math('MULTIPLY', eye, .85))
    # Pruning faces: dry, cracked grey-brown heartwood inside a rolled rim of
    # smooth, slightly greener woundwood.
    wood = g.ramp(g.noise(obj, 60., 3.), [(.3, (.16, .11, .07)), (.7, (.27, .2, .13))])
    col = g.mix(col, (.30, .30, .25), g.math('MULTIPLY', g.smooth(.3, .5, cut), g.smooth(.7, .55, cut)))
    col = g.mix(col, wood, g.smooth(.75, .95, cut))
    g.link(col, g.bsdf.inputs['Base Color'])
    rough = g.math('ADD', .62, g.math('ADD', g.math('MULTIPLY', lent, .15), g.math('MULTIPLY', patch_on, .15)))
    g.link(rough, g.bsdf.inputs['Roughness'])
    g.set(g.bsdf, 'Specular IOR Level', .32)
    h = g.math('ADD', g.math('MULTIPLY', lent, .9), g.math('MULTIPLY', crease, -.3))
    h = g.math('ADD', h, g.math('MULTIPLY', fold, -.5))
    h = g.math('ADD', h, g.math('MULTIPLY', eye, -.8))
    h = g.math('ADD', h, g.math('MULTIPLY', rim, .5))
    h = g.math('ADD', h, g.math('MULTIPLY', grain, .25))
    h = g.math('ADD', h, g.math('MULTIPLY', mott2, .4))
    h = g.math('ADD', h, g.math('MULTIPLY', patch_on, .25))
    h = g.math('ADD', h, g.math('MULTIPLY', scaly, .6))
    g.link(g.bump(h, .0012, .7), g.bsdf.inputs['Normal'])
    return g.m


def leaf():
    """Glossy, leathery leaf: dark above, paler and matte below, a pale
    midrib, faint parallel laterals, lime new growth."""
    g = Graph('Fig leaf')
    uv = g.node('UVMap').outputs[0]
    u, v, _ = g.sep(uv)
    au = g.math('ABSOLUTE', u)
    age = g.attr('age')
    rand = g.attr('rand')
    flush = g.attr('flush', 'INSTANCER')
    tone = g.attr('tone', 'INSTANCER')
    # Newest leaves are lime; the flush field picks where a crown is pushing growth.
    newness = g.math('MULTIPLY', g.smooth(.28, .0, age), g.math('ADD', .25, g.math('MULTIPLY', flush, .75)), clamp=True)
    jitter = g.math('ADD', g.math('MULTIPLY', rand, .6), g.math('MULTIPLY', tone, .4))
    mature = g.ramp(jitter, [(0., (.038, .068, .017)), (.45, (.055, .09, .022)), (.8, (.075, .115, .028)), (1., (.1, .14, .034))])
    lime = g.ramp(rand, [(0., (.2, .3, .04)), (1., (.32, .4, .07))])
    top = g.mix(mature, lime, newness)
    # A few old leaves yellow before they drop.
    old = g.math('MULTIPLY', g.math('GREATER_THAN', rand, .975), g.smooth(.7, 1., age))
    top = g.mix(top, (.30, .24, .04), old)
    mid = g.smooth(.035, .012, g.math('DIVIDE', au, g.math('ADD', .3, g.math('MULTIPLY', g.math('SUBTRACT', 1., v), .9))))
    lat = g.math('SINE', g.math('SUBTRACT', g.math('MULTIPLY', v, 95.), g.math('MULTIPLY', au, 38.)))
    lat = g.math('MULTIPLY', g.smooth(.9, 1., lat), g.smooth(.92, .2, au))
    veins = g.math('MAXIMUM', mid, g.math('MULTIPLY', lat, .25))
    top = g.mix(top, g.mix(top, (.14, .2, .05), .8), g.math('MULTIPLY', veins, .55))
    under = g.mix(g.mix(top, (.10, .15, .06), .65), (.2, .26, .1), g.math('MULTIPLY', veins, .4))
    back = g.node('NewGeometry').outputs['Backfacing']
    col = g.mix(top, under, back)
    g.link(col, g.bsdf.inputs['Base Color'])
    g.link(g.mix(.32, .55, back), g.bsdf.inputs['Roughness'])
    g.set(g.bsdf, 'Specular IOR Level', .42)
    g.set(g.bsdf, 'Coat Weight', .1)
    g.set(g.bsdf, 'Coat Roughness', .18)
    h = g.math('ADD', g.math('MULTIPLY', veins, -.5), g.math('MULTIPLY', g.noise(uv, 40., 2.), .2))
    g.link(g.bump(h, .0004, .5), g.bsdf.inputs['Normal'])
    trans = g.node('BsdfTranslucent')
    g.link(g.mix(col, (.2, .32, .04), .35), trans.inputs['Color'])
    mixer = g.node('MixShader')
    g.set(mixer, 0, .22)
    g.link(g.bsdf.outputs[0], mixer.inputs[1])
    g.link(trans.outputs[0], mixer.inputs[2])
    g.link(mixer.outputs[0], g.out.inputs['Surface'])
    return g.m


def litter():
    g = Graph('Fallen leaf')
    rand = g.attr('rand', 'INSTANCER')
    col = g.ramp(rand, [(0., (.16, .11, .04)), (.35, (.28, .21, .07)), (.6, (.32, .27, .06)), (.85, (.12, .10, .06)), (1., (.05, .07, .02))])
    g.link(col, g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .6)
    return g.m


def stem():
    g = Graph('Young stem')
    age = g.attr('age')
    col = g.ramp(age, [(0., (.10, .16, .04)), (.5, (.12, .13, .05)), (1., (.16, .13, .08))])
    g.link(col, g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .5)
    return g.m


def sheath():
    g = Graph('Stipule sheath')
    rand = g.attr('rand')
    g.link(g.ramp(rand, [(0., (.22, .26, .1)), (1., (.35, .27, .12))]), g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .45)
    return g.m


def fig():
    """Axillary figs ripen green, cream, pink, then purple-black."""
    g = Graph('Fig fruit')
    age = g.attr('age')
    col = g.ramp(age, [(0., (.10, .16, .04)), (.45, (.22, .26, .08)), (.62, (.38, .30, .10)), (.78, (.40, .12, .08)), (.9, (.07, .02, .03))])
    obj = g.node('TexCoord').outputs['Object']
    speck = g.smooth(.06, .02, g.voronoi(obj, 900.))
    col = g.mix(col, (.45, .45, .3), g.math('MULTIPLY', speck, .5))
    g.link(col, g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .35)
    return g.m


def concrete():
    """Sidewalk: scored squares, wear and stains."""
    g = Graph('Sidewalk')
    obj = g.node('TexCoord').outputs['Object']
    x, y, z = g.sep(obj)
    period = 1.52
    jx = g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', g.math('DIVIDE', g.math('ADD', x, .76), period)), .5))
    jy = g.math('ABSOLUTE', g.math('SUBTRACT', g.math('FRACT', g.math('DIVIDE', g.math('ADD', y, .13), period)), .5))
    joint = g.math('MAXIMUM', g.smooth(.494, .4985, jx), g.smooth(.494, .4985, jy))
    n1 = g.noise(obj, 1.2, 4.)
    n2 = g.noise(obj, 30., 3.)
    col = g.ramp(g.math('ADD', g.math('MULTIPLY', n1, .7), g.math('MULTIPLY', n2, .3)),
                 [(.3, (.28, .27, .25)), (.55, (.36, .35, .33)), (.75, (.42, .41, .39))])
    stain = g.smooth(.62, .7, g.noise(obj, .8, 3., distortion=.6))
    col = g.mix(col, (.2, .19, .17), g.math('MULTIPLY', stain, .4))
    col = g.mix(col, (.12, .115, .11), g.math('MULTIPLY', joint, .8))
    g.link(col, g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .85)
    g.link(g.bump(g.math('ADD', g.math('MULTIPLY', joint, -1.), g.math('MULTIPLY', n2, .3)), .002, .6), g.bsdf.inputs['Normal'])
    return g.m


def asphalt():
    g = Graph('Asphalt')
    obj = g.node('TexCoord').outputs['Object']
    n = g.noise(obj, 90., 3.)
    col = g.ramp(g.math('ADD', g.math('MULTIPLY', n, .5), g.math('MULTIPLY', g.noise(obj, 1.5, 3.), .5)),
                 [(.3, (.045, .045, .045)), (.6, (.08, .078, .075)), (.8, (.12, .118, .11))])
    g.link(col, g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .9)
    g.link(g.bump(n, .002, .5), g.bsdf.inputs['Normal'])
    return g.m


def soil():
    """Tree basin: dark soil with bark mulch."""
    g = Graph('Basin soil')
    obj = g.node('TexCoord').outputs['Object']
    chips = g.voronoi(obj, 45., out='Distance')
    chip_col = g.voronoi(obj, 45., out='Color')
    n = g.noise(obj, 8., 4.)
    col = g.ramp(n, [(.3, (.035, .025, .018)), (.7, (.07, .05, .035))])
    col = g.mix(col, g.ramp(g.sep(chip_col)[0], [(0., (.09, .06, .04)), (1., (.16, .11, .07))]),
                g.math('MULTIPLY', g.smooth(.25, .12, chips), .7))
    g.link(col, g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .95)
    g.link(g.bump(g.math('ADD', g.smooth(.3, .05, chips), g.math('MULTIPLY', n, .4)), .01, .8), g.bsdf.inputs['Normal'])
    return g.m


def stake():
    """Weathered pine nursery stake."""
    g = Graph('Nursery stake')
    obj = g.node('TexCoord').outputs['Object']
    x, y, z = g.sep(obj)
    grain = g.noise(g.comb(g.math('MULTIPLY', x, 40.), g.math('MULTIPLY', y, 40.), g.math('MULTIPLY', z, 2.)), 6., 4.)
    g.link(g.ramp(grain, [(.3, (.18, .14, .09)), (.7, (.3, .25, .17))]), g.bsdf.inputs['Base Color'])
    g.set(g.bsdf, 'Roughness', .8)
    return g.m


def tie():
    g = Graph('Rubber tree tie')
    g.set(g.bsdf, 'Base Color', (.02, .02, .02, 1))
    g.set(g.bsdf, 'Roughness', .6)
    return g.m


def clay():
    g = Graph('Scale figure')
    g.set(g.bsdf, 'Base Color', (.25, .26, .28, 1))
    g.set(g.bsdf, 'Roughness', .7)
    return g.m
