"""Procedural materials: bark, leaves, buds, ground. Blender shader nodes.

All patterns are built from noise and Voronoi nodes here; no image files.
"""
import bpy

from growth import WELL_X, WELL_Y


class Nodes:
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.out = self.nt.nodes.get('Material Output')
        self.bsdf = self.nt.nodes.get('Principled BSDF')

    def node(self, kind, **props):
        n = self.nt.nodes.new('ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def put(self, socket, value):
        if hasattr(value, 'is_output'):
            self.nt.links.new(value, socket)
        else:
            socket.default_value = value

    def set(self, node, key, value):
        self.put(node.inputs[key], value)

    # Small vocabulary of nodes.
    def coord(self, kind='Object'):
        return self.node('TexCoord').outputs[kind]

    def attr(self, name, kind='GEOMETRY', out='Fac'):
        n = self.node('Attribute', attribute_name=name, attribute_type=kind)
        return n.outputs[out]

    def noise(self, vec, scale, detail=3., rough=.6, out='Fac', dims='3D', w=None):
        n = self.node('TexNoise', noise_dimensions=dims)
        self.set(n, 'Vector', vec)
        self.set(n, 'Scale', scale)
        self.set(n, 'Detail', detail)
        self.set(n, 'Roughness', rough)
        return n.outputs[out]

    def voronoi(self, vec, scale, feature='F1', out='Distance', rand=1.):
        n = self.node('TexVoronoi', feature=feature)
        self.set(n, 'Vector', vec)
        self.set(n, 'Scale', scale)
        self.set(n, 'Randomness', rand)
        return n.outputs[out]

    def math(self, op, a, b=0., clamp=False):
        n = self.node('Math', operation=op, use_clamp=clamp)
        self.set(n, 0, a)
        self.set(n, 1, b)
        return n.outputs[0]

    def vmath(self, op, a, b):
        n = self.node('VectorMath', operation=op)
        self.set(n, 0, a)
        self.set(n, 1, b)
        return n.outputs[0]

    def sep(self, vec):
        n = self.node('SeparateXYZ')
        self.set(n, 0, vec)
        return n.outputs

    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.node('ValToRGB')
        n.color_ramp.interpolation = interp
        self.set(n, 0, fac)
        el = n.color_ramp.elements
        while len(el) < len(stops):
            el.new(0.5)
        for e, (t, c) in zip(el, stops):
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def mix(self, a, b, fac, blend='MIX'):
        n = self.node('Mix', data_type='RGBA', blend_type=blend)
        self.put(n.inputs[0], fac)
        self.put(n.inputs[6], a if hasattr(a, 'is_output') else (*a, 1))
        self.put(n.inputs[7], b if hasattr(b, 'is_output') else (*b, 1))
        return n.outputs[2]

    def smooth(self, x, lo, hi):
        n = self.node('MapRange', interpolation_type='SMOOTHSTEP')
        self.set(n, 'Value', x)
        self.set(n, 'From Min', lo)
        self.set(n, 'From Max', hi)
        return n.outputs[0]

    def bump(self, height, distance, strength=1., normal=None):
        n = self.node('Bump')
        self.set(n, 'Height', height)
        self.set(n, 'Distance', distance)
        self.set(n, 'Strength', strength)
        if normal is not None:
            self.set(n, 'Normal', normal)
        return n.outputs[0]


def bark():
    """Magnolia bark: smooth grey-brown with lenticels on young wood; with
    girth it breaks into small thin scales, a couple of centimetres across
    and taller than wide, each tilted out from the trunk at its lower edge
    so the bark has relief and a shadow under every lifted edge; scales
    differ a little in tone, freshly exposed ones paler and warmer, with
    short shallow fissures between, and pale lichen in patches. Current
    shoots are olive-brown. Wound faces show darker weathered wood."""
    s = Nodes('Magnolia bark')
    b = s.bsdf
    r = s.attr('girth')
    # Scales come in from about 10 cm across and close up by 35 cm;
    # bark_age (on the object, per seed) shifts that a little.
    age = s.math('MULTIPLY', r, s.attr('bark_age', 'OBJECT'))
    mature = s.smooth(age, .05, .17)
    young = s.smooth(r, .008, .0045)       # current shoots
    p = s.coord('Object')
    # Plates are wider than tall in places, taller in others: warp the
    # Voronoi space at two scales so cells are irregular, never a tiling.
    warp = s.vmath('ADD', p, s.vmath('MULTIPLY', s.noise(p, 4., 4, out='Color'), (.03, .03, .05)))
    warp = s.vmath('ADD', warp, s.vmath('MULTIPLY', s.noise(p, 30., 3, out='Color'), (.012, .012, .016)))
    q = s.vmath('MULTIPLY', warp, (1, 1, .5))
    vor = s.node('TexVoronoi', feature='F1')
    s.set(vor, 'Vector', q)
    s.set(vor, 'Scale', 60)
    s.set(vor, 'Randomness', 1.)
    cell = s.sep(vor.outputs['Color'])[0]
    tint = s.sep(vor.outputs['Color'])[1]
    # Ragged plate margins: the distance to the cell edge, roughened.
    edge = s.math('ADD', s.voronoi(q, 60, 'DISTANCE_TO_EDGE'),
                  s.math('MULTIPLY', s.math('SUBTRACT', s.noise(p, 90, 4, .7), .5), .12))
    # Not every cell is a plate: patches of smooth skin stay between them.
    patch = s.noise(p, 3., 4, .6)
    cover = s.math('MULTIPLY', s.smooth(patch, .2, .55), mature)
    plate = s.math('LESS_THAN', cell, s.math('MULTIPLY', cover, .95))
    groove = s.math('MULTIPLY', plate, s.smooth(edge, .0, .035))   # 0 in the fissure
    # Each scale rises from its upper edge to its lifted lower edge.
    below = s.sep(s.vmath('SUBTRACT', q, vor.outputs['Position']))[2]
    flake = s.math('SUBTRACT', .5, s.math('MULTIPLY', below, 60), True)
    lip = s.math('MULTIPLY', plate, s.math('MULTIPLY', s.smooth(flake, .75, .95),
                                           s.math('SUBTRACT', 1, s.smooth(edge, .02, .1))))
    # Skin: warm grey-brown, mottled.
    skin = s.ramp(s.noise(p, 7, 5, .62), [(.25, (.1, .093, .082)), (.55, (.128, .12, .106)),
                                          (.85, (.16, .152, .136))])
    col = s.mix(skin, s.ramp(s.noise(p, 45, 3), [(.3, (.85, .85, .85)), (.7, (1.08, 1.06, 1.03))]), 1., 'MULTIPLY')
    # Plates: each its own tone, greyer on top, browner where freshly shed.
    plate_col = s.ramp(s.math('ADD', s.math('MULTIPLY', tint, .6), s.math('MULTIPLY', s.noise(p, 25, 3), .4)),
                       [(.2, (.13, .115, .095)), (.5, (.16, .145, .122)), (.75, (.19, .175, .15)),
                        (.92, (.23, .205, .17))])
    col = s.mix(col, plate_col, s.math('MULTIPLY', groove, .7))
    # Short shallow fissures that run on and fade out, and a shadow under
    # each lifted lower edge.
    crack = s.math('MULTIPLY', plate, s.math('SUBTRACT', 1, groove))
    fade = s.smooth(s.noise(p, 9, 2, .5), .44, .56)
    crack = s.math('MULTIPLY', crack, fade)
    col = s.mix(col, (.08, .071, .06), s.math('MULTIPLY', crack, .22))
    col = s.mix(col, (.075, .066, .056), s.math('MULTIPLY', lip, .3))
    fine = s.noise(p, 260, 4, .7)
    col = s.mix(col, s.mix(col, (1.08, 1.07, 1.06), 1, 'MULTIPLY'), s.math('MULTIPLY', fine, .4))
    # Lenticels on smooth wood: small pale dashes across the stem.
    lent = s.math('LESS_THAN', s.voronoi(s.vmath('MULTIPLY', p, (1, 1, 2.8)), 75, 'F1'), .1)
    lent = s.math('MULTIPLY', lent, s.math('SUBTRACT', 1, s.math('MULTIPLY', mature, .85)))
    col = s.mix(col, (.27, .25, .21), s.math('MULTIPLY', lent, .75))
    # Lichen: pale crusty speckle in patches, a little green.
    lpatch = s.smooth(s.noise(p, 1.8, 5, .65), .52, .64)
    speck = s.smooth(s.noise(p, 55, 4, .7), .55, .62)
    lichen = s.math('MULTIPLY', lpatch, speck, True)
    col = s.mix(col, (.22, .22, .2), s.math('MULTIPLY', lichen, .25))
    col = s.mix(col, (.16, .18, .11), s.math('MULTIPLY', s.smooth(s.noise(p, 2.6, 4), .64, .72), .3))
    twig = s.ramp(s.noise(p, 60, 3), [(.3, (.075, .065, .04)), (.7, (.12, .1, .06))])
    col = s.mix(col, twig, young)
    # Wound faces: darker weathered wood, uneven.
    cut = s.attr('cut')
    wound = s.ramp(s.noise(p, 90, 3), [(.3, (.085, .075, .062)), (.7, (.115, .104, .088))])
    col = s.mix(col, wound, s.smooth(cut, .25, .6))
    s.set(b, 'Base Color', col)
    s.set(b, 'Roughness', .85)
    s.set(b, 'Specular IOR Level', .25)
    # Relief: plates stand proud of the skin, each at its own height.
    flakes = s.math('MULTIPLY', groove, s.math('ADD', s.math('MULTIPLY', flake, .7), s.math('MULTIPLY', tint, .3)))
    h = s.math('ADD', s.math('ADD', flakes, s.math('MULTIPLY', s.math('SUBTRACT', 1, plate), .35)),
               s.math('MULTIPLY', fine, .12))
    s.set(b, 'Normal', s.bump(h, .006, 1.))
    return s.m


def leaf():
    """Two-faced leaf: glossy dark green above, rust felt below."""
    s = Nodes('Magnolia leaf')
    b = s.bsdf
    age = s.attr('age', 'INSTANCER')
    tone = s.attr('tone', 'INSTANCER')
    part = s.attr('part')
    uv = s.sep(s.node('UVMap', uv_map='UVMap').outputs[0])
    across, along = uv[0], uv[1]
    a = s.math('ABSOLUTE', across)
    # Upper face: young flush yellow-green, mature deep green, a few going
    # yellow before they drop.
    top = s.ramp(age, [(.0, (.085, .13, .026)), (.3, (.03, .056, .016)), (.6, (.022, .042, .014)),
                       (1., (.024, .038, .015))])
    jit = s.ramp(tone, [(0, (.8, .8, .8)), (.5, (1, 1, 1)), (.94, (1.15, 1.12, 1.0)), (1, (1.2, 1.2, 1.1))])
    top = s.mix(top, jit, 1., 'MULTIPLY')
    sen = s.math('MULTIPLY', s.math('GREATER_THAN', tone, .965), s.math('GREATER_THAN', age, .55))
    yellow = s.ramp(s.math('MULTIPLY', s.math('SUBTRACT', tone, .965), 28.), [(0, (.42, .3, .03)), (1, (.36, .12, .02))])
    patch = s.smooth(s.noise(s.coord('UV'), 4, 3), .35, .6)
    top = s.mix(top, yellow, s.math('MULTIPLY', sen, s.math('ADD', .45, s.math('MULTIPLY', patch, .55))))
    # Pale midrib, faint pinnate veins.
    mid = s.smooth(a, .035, .0)
    mid = s.math('MULTIPLY', mid, s.smooth(along, .97, .7))
    # Lateral veins arc out from the midrib toward the margin.
    vein_coord = s.math('ADD', s.math('MULTIPLY', along, 17), s.math('MULTIPLY', s.math('POWER', a, .65), -5.5))
    vein_coord = s.math('ADD', vein_coord, s.math('MULTIPLY', s.noise(s.coord('UV'), 3, 2), 1.2))
    vein = s.math('PINGPONG', vein_coord, .5)
    vein = s.math('MULTIPLY', s.smooth(vein, .05, .0), s.smooth(a, .9, .15))
    top = s.mix(top, s.mix(top, (.17, .2, .07), 1), s.math('MULTIPLY', mid, .8))
    top = s.mix(top, s.mix(top, (.06, .085, .03), 1), s.math('MULTIPLY', vein, .12))
    blot = s.noise(s.coord('UV'), 9, 4)
    top = s.mix(top, s.mix(top, (.6, .6, .55), 1, 'MULTIPLY'), s.math('MULTIPLY', s.smooth(blot, .45, .75), .5))
    # Under face: rust felt, brighter on young leaves, olive-bronze on old.
    under = s.ramp(s.math('ADD', s.math('MULTIPLY', age, .7), s.math('MULTIPLY', tone, .3)),
                   [(0, (.16, .065, .02)), (.45, (.12, .062, .026)), (1, (.085, .065, .035))])
    felt = s.noise(s.coord('UV'), 120, 3)
    under = s.mix(under, s.mix(under, (1.3, 1.2, 1.1), 1, 'MULTIPLY'), s.math('MULTIPLY', felt, .5))
    under = s.mix(under, (.2, .15, .08), s.math('MULTIPLY', mid, .7))
    petiole = (.12, .06, .02)
    geom = s.node('NewGeometry')
    back = geom.outputs['Backfacing']
    # Fallen leaves on the ground: dry brown both sides.
    dry = s.math('GREATER_THAN', age, 1.5)
    dry_col = s.ramp(tone, [(0, (.12, .07, .035)), (.6, (.2, .12, .06)), (1, (.08, .055, .035))])

    upper = s.node('BsdfPrincipled')
    s.set(upper, 'Base Color', s.mix(s.mix(top, petiole, part), dry_col, dry))
    s.set(upper, 'Roughness', s.math('ADD', .22, s.math('MULTIPLY', age, .12)))
    s.set(upper, 'Specular IOR Level', .55)
    s.set(upper, 'Coat Weight', s.math('SUBTRACT', .4, s.math('MULTIPLY', dry, .38)))
    s.set(upper, 'Coat Roughness', .12)
    s.set(upper, 'Normal', s.bump(s.math('ADD', mid, s.math('MULTIPLY', vein, .25)), .0008, .3))
    lower = b
    s.set(lower, 'Base Color', s.mix(s.mix(under, petiole, part), dry_col, dry))
    s.set(lower, 'Roughness', .85)
    s.set(lower, 'Specular IOR Level', .2)
    s.set(lower, 'Sheen Weight', .35)
    s.set(lower, 'Sheen Tint', (.9, .55, .3, 1))
    trans = s.node('BsdfTranslucent')
    s.set(trans, 'Color', s.mix(top, (1.6, 1.8, .6), 1, 'MULTIPLY'))
    front = s.node('MixShader')
    s.set(front, 0, .07)
    s.nt.links.new(upper.outputs[0], front.inputs[1])
    s.nt.links.new(trans.outputs[0], front.inputs[2])
    sides = s.node('MixShader')
    s.nt.links.new(back, sides.inputs[0])
    s.nt.links.new(front.outputs[0], sides.inputs[1])
    s.nt.links.new(lower.outputs[0], sides.inputs[2])
    s.nt.links.new(sides.outputs[0], s.out.inputs['Surface'])
    return s.m


def flower():
    """Creamy tepals, a green carpel cone ringed with stamens, felted bud
    bracts and a rusty seed cone, by the mesh's part attribute."""
    s = Nodes('Magnolia flower')
    b = s.bsdf
    part = s.attr('part')
    age = s.attr('age', 'INSTANCER')
    uv = s.sep(s.node('UVMap', uv_map='UVMap').outputs[0])
    edge = s.math('ABSOLUTE', uv[0])
    cream = s.ramp(s.math('ADD', uv[1], s.math('MULTIPLY', s.noise(s.coord('UV'), 6, 3), .3)),
                   [(0, (.55, .55, .4)), (.3, (.78, .76, .64)), (1, (.86, .84, .74))])
    # Older flowers bruise brown from the margins in.
    bruise = s.math('MULTIPLY', s.smooth(age, .7, 1.), s.smooth(s.math('ADD', edge, s.math('MULTIPLY', uv[1], .6)), .9, 1.4))
    cream = s.mix(cream, (.3, .2, .1), bruise)
    centre = s.ramp(uv[1], [(0, (.35, .3, .15)), (.4, (.5, .48, .25)), (1, (.4, .45, .18))])
    bract = s.ramp(s.noise(s.coord('UV'), 30, 3), [(.3, (.1, .07, .035)), (.7, (.17, .11, .05))])
    seed = s.ramp(s.noise(s.coord('UV'), 25, 3), [(.3, (.22, .08, .05)), (.7, (.36, .15, .08))])
    stamens = s.ramp(s.noise(s.coord('UV'), 40, 2), [(.3, (.55, .42, .25)), (.7, (.7, .56, .36))])
    col = s.mix(cream, centre, s.math('GREATER_THAN', part, .5))
    col = s.mix(col, stamens, s.math('MULTIPLY', s.math('GREATER_THAN', part, 1.1),
                                     s.math('LESS_THAN', part, 1.5)))
    col = s.mix(col, bract, s.math('GREATER_THAN', part, 1.5))
    col = s.mix(col, seed, s.math('GREATER_THAN', part, 2.5))
    col = s.mix(col, (.55, .03, .02), s.math('GREATER_THAN', part, 3.5))      # scarlet seeds
    s.set(b, 'Base Color', col)
    # Tepals waxy and smooth, seeds glossy, the rest matte and felted.
    s.set(b, 'Roughness', s.math('ADD', .28, s.math('MULTIPLY', s.math('GREATER_THAN', part, .5), .3)))
    tepal = s.math('LESS_THAN', part, .5)
    s.set(b, 'Subsurface Weight', s.math('MULTIPLY', tepal, .6))
    s.set(b, 'Subsurface Radius', (.02, .02, .015))
    s.set(b, 'Subsurface Scale', .2)
    felt = s.math('MULTIPLY', s.math('GREATER_THAN', part, 1.5), s.math('LESS_THAN', part, 3.5))
    s.set(b, 'Sheen Weight', s.math('MULTIPLY', felt, .7))
    trans = s.node('BsdfTranslucent')
    s.set(trans, 'Color', (.6, .58, .45, 1))
    mix = s.node('MixShader')
    s.put(mix.inputs[0], s.math('MULTIPLY', tepal, .25))
    s.nt.links.new(b.outputs[0], mix.inputs[1])
    s.nt.links.new(trans.outputs[0], mix.inputs[2])
    s.nt.links.new(mix.outputs[0], s.out.inputs['Surface'])
    return s.m


def ground():
    """A San Francisco sidewalk: scored concrete slabs, kerb-side tree
    well of dark soil and mulch, and asphalt beyond the kerb."""
    s = Nodes('Sidewalk')
    b = s.bsdf
    p = s.coord('Object')
    xyz = s.sep(p)
    x, y, z = xyz[0], xyz[1], xyz[2]
    # Tree well, cut into the concrete at the kerb (growth.WELL_X, WELL_Y).
    mid, half = .5*(WELL_Y[0] + WELL_Y[1]), .5*(WELL_Y[1] - WELL_Y[0])
    well = s.math('MULTIPLY', s.math('LESS_THAN', s.math('ABSOLUTE', x), WELL_X),
                  s.math('LESS_THAN', s.math('ABSOLUTE', s.math('SUBTRACT', y, mid)), half))
    street = s.math('MULTIPLY', s.math('LESS_THAN', y, -.69), s.math('LESS_THAN', z, -.14))
    # Concrete with score lines every 1.5 m and stains.
    gx = s.math('PINGPONG', s.math('ADD', x, .75), .75)
    gy = s.math('PINGPONG', s.math('ADD', y, .75), .75)
    joint = s.math('MINIMUM', s.smooth(gx, .004, .012), s.smooth(gy, .004, .012))
    conc = s.ramp(s.noise(p, 1.3, 6, .6), [(.3, (.27, .26, .245)), (.7, (.38, .37, .35))])
    conc = s.mix(conc, s.mix(conc, (.7, .68, .66), 1, 'MULTIPLY'), s.math('MULTIPLY', s.smooth(s.noise(p, .4, 3), .55, .7), .6))
    grit = s.noise(p, 180, 2)
    conc = s.mix(conc, (.5, .49, .47), s.math('MULTIPLY', grit, .25))
    conc = s.mix((.09, .088, .085), conc, joint)
    soil = s.ramp(s.noise(p, 22, 6, .7), [(.3, (.025, .016, .01)), (.55, (.06, .04, .025)), (.8, (.11, .075, .045))])
    chips = s.voronoi(s.vmath('MULTIPLY', p, (1, 2.2, 1)), 30, 'F1', 'Color')
    soil = s.mix(soil, s.mix(soil, chips, .45, 'MULTIPLY'), .5)
    asph = s.ramp(s.noise(p, 70, 4), [(.3, (.035, .035, .037)), (.7, (.07, .07, .072))])
    col = s.mix(s.mix(conc, soil, well), asph, street)
    s.set(b, 'Base Color', col)
    s.set(b, 'Roughness', .9)
    h = s.math('ADD', s.math('MULTIPLY', joint, .5), s.math('MULTIPLY', grit, .2))
    s.set(b, 'Normal', s.bump(h, .004, .5))
    return s.m


def stake():
    """Weathered lodgepole: pale grey-brown wood, darker at the foot."""
    s = Nodes('Tree stake')
    p = s.coord('Object')
    grain = s.noise(s.vmath('MULTIPLY', p, (8, 8, .6)), 6, 4, .6)
    col = s.ramp(grain, [(.3, (.2, .17, .13)), (.7, (.3, .26, .2))])
    foot = s.smooth(s.sep(p)[2], .35, .0)
    col = s.mix(col, (.08, .065, .05), s.math('MULTIPLY', foot, .7))
    s.set(s.bsdf, 'Base Color', col)
    s.set(s.bsdf, 'Roughness', .85)
    return s.m


def tie():
    s = Nodes('Rubber tie')
    s.set(s.bsdf, 'Base Color', (.025, .025, .025, 1))
    s.set(s.bsdf, 'Roughness', .55)
    return s.m


def figure():
    s = Nodes('Scale figure')
    s.set(s.bsdf, 'Base Color', (.33, .3, .27, 1))
    s.set(s.bsdf, 'Roughness', .6)
    return s.m
