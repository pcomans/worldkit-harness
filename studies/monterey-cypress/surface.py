"""Procedural materials for the Monterey cypress and its street. No image
textures; nothing sampled from photographs.

The colours are albedos. The game bakes each material's base colour unlit
(tools/lib/tree_export.py) and lights it itself, so they are set against
photographs as surface colour and against the other species' exported
atlases, not by eye through Blender's view transform: the crown a deep,
dull green, the bark grey to grey-brown.

The bark reads the pattern mesh.py carved into the wood (`fissure`,
`plate`, `bark`), so colour follows the geometry. Foliage takes its tone
from attributes the spray builder stores (`tone` along each cord, `age`,
`sl` along the cord for the scale leaves) and from each instance's vigour,
so the same eight sprays vary across the crown.
"""
import bpy



class Nodes:
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.nt = self.m.node_tree
        self.bsdf = self.nt.nodes.get('Principled BSDF')
        self.out = self.nt.nodes.get('Material Output')

    def node(self, kind, **props):
        n = self.nt.nodes.new(kind if kind.startswith(('ShaderNode', 'Function')) else 'ShaderNode' + kind)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def plug(self, sock, v):
        if hasattr(v, 'is_output'):
            self.nt.links.new(v, sock)
        else:
            sock.default_value = v

    def set(self, node, key, v):
        self.plug(node.inputs[key], v)

    def attr(self, name, kind='GEOMETRY', out='Fac'):
        n = self.node('Attribute', attribute_name=name, attribute_type=kind)
        return n.outputs[out]

    def coord(self, which='Object'):
        return self.node('TexCoord').outputs[which]

    def noise(self, vec, scale, detail=3., rough=.55, out='Fac', dims='3D', w=None):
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

    def ramp(self, fac, stops, interp='LINEAR'):
        n = self.node('ValToRGB')
        n.color_ramp.interpolation = interp
        self.set(n, 0, fac)
        el = n.color_ramp.elements
        for i, (t, c) in enumerate(stops):
            e = el[i] if i < 2 else el.new(t)
            e.position = t
            e.color = (*c, 1) if isinstance(c, tuple) else (c, c, c, 1)
        return n.outputs[0]

    def mix(self, a, b, fac, blend='MIX'):
        n = self.node('Mix', data_type='RGBA', blend_type=blend)
        self.set(n, 'Factor', fac)
        self.plug(n.inputs[6], a)
        self.plug(n.inputs[7], b)
        return n.outputs[2]

    def bump(self, height, strength, distance, normal=None):
        n = self.node('Bump')
        self.set(n, 'Height', height)
        self.set(n, 'Strength', strength)
        self.set(n, 'Distance', distance)
        if normal is not None:
            self.set(n, 'Normal', normal)
        return n.outputs[0]

    def principled(self, color, rough, normal=None, spec=.3):
        b = self.bsdf
        self.set(b, 'Base Color', color)
        self.set(b, 'Roughness', rough)
        self.set(b, 'Specular IOR Level', spec)
        if normal is not None:
            self.set(b, 'Normal', normal)


def bark():
    """Old Monterey cypress bark: thin and fibrous, in long narrow strips
    that interlace between shallow furrows, grey to grey-brown, weathering
    silver, red-brown where a strip has peeled, darker brown in the
    furrows. The fine strips and fibres are drawn here in the bark's own
    coordinates (`bp`, wrapped round each limb along its grain); the
    coarse ridges are carved into the wood (`fissure`)."""
    n = Nodes('Cypress bark')
    fis = n.attr('fissure')
    thick = n.attr('bark')
    bp = n.attr('bp', out='Vector')
    p = n.coord('Object')
    strips = n.vmath('MULTIPLY', bp, (1., 1., .09))
    edge = n.voronoi(strips, 55., 'DISTANCE_TO_EDGE')
    cell = n.voronoi(strips, 55., 'F1', 'Color')
    tone = n.node('SeparateColor')
    n.plug(tone.inputs[0], cell)
    sid = tone.outputs[0]
    fibre = n.noise(n.vmath('MULTIPLY', bp, (1., 1., .04)), 260., 3., .55)
    patch = n.noise(p, 1.3, 4., .6)
    crack = n.ramp(edge, [(0., .55), (.035, 0.)])
    v = n.math('ADD', n.math('MULTIPLY', sid, .35), n.math('ADD', n.math('MULTIPLY', fibre, .4),
                                                           n.math('MULTIPLY', patch, .2)))
    ridges = n.ramp(v, [(.3, (.17, .145, .12)), (.5, (.245, .22, .19)), (.7, (.32, .3, .27)),
                        (.9, (.4, .385, .35))])
    # Fresh inner bark where a strip has come away: red-brown, here and there.
    peel = n.ramp(n.math('ADD', n.math('MULTIPLY', sid, .6), n.math('MULTIPLY', n.noise(p, 6., 3.), .5)),
                  [(.84, 0.), (.86, 1.)])
    c = n.mix(ridges, (.12, .066, .04, 1), n.math('MULTIPLY', peel, .6))
    c = n.mix(c, n.mix(c, (.07, .055, .045, 1), .55), crack)
    walls = n.ramp(fis, [(.2, (.17, .135, .105)), (.6, (.115, .088, .068)), (1., (.08, .06, .046))])
    c = n.mix(c, walls, n.ramp(fis, [(.2, 0.), (.6, .9)]))
    # Green algae on the shaded bark, sparse grey-green lichen.
    algae = n.ramp(n.noise(p, 2.2, 5., .7), [(.54, 0.), (.66, .45)])
    c = n.mix(c, (.07, .08, .05, 1), n.math('MULTIPLY', algae, n.math('SUBTRACT', 1., fis)))
    lich = n.ramp(n.noise(p, 18., 3., .6), [(.67, 0.), (.72, .6)])
    c = n.mix(c, (.26, .27, .22, 1), n.math('MULTIPLY', lich, n.math('SUBTRACT', 1., fis)))
    # Young bark, on a young tree and on limbs: smooth, red-brown, finely
    # fibrous, greying in patches as it thickens.
    young = n.ramp(fibre, [(.3, (.12, .056, .034)), (.7, (.2, .105, .065))])
    young = n.mix(young, (.2, .17, .15, 1), n.math('MULTIPLY', n.ramp(patch, [(.45, 0.), (.7, 1.)]),
                                                     n.ramp(thick, [(.1, 0.), (.45, .6)])))
    c = n.mix(young, c, n.ramp(thick, [(.25, 0.), (.6, 1.)]))
    # A cut face inside its callus rim: grey, weathered wood.
    wound = n.math('LESS_THAN', thick, -.5)
    c = n.mix(c, n.ramp(fibre, [(.3, (.13, .11, .085)), (.7, (.24, .21, .17))]), wound)
    h = n.math('ADD', n.math('MULTIPLY', n.math('SUBTRACT', 1., fis), .6),
               n.math('ADD', n.math('MULTIPLY', fibre, .25), n.math('MULTIPLY', crack, -.35)))
    n.principled(c, .9, n.bump(h, .6, .008), .2)
    return n.m


def wood(dead=False):
    """Branches too thin to carve: red-brown to grey-brown fibrous bark, or
    silver dead twigs."""
    n = Nodes('Dead cypress wood' if dead else 'Cypress branch bark')
    p = n.coord('Object')
    st = n.vmath('MULTIPLY', p, (1., 1., .2))
    fine = n.noise(st, 110., 4., .6)
    if dead:
        c = n.ramp(fine, [(.25, (.09, .085, .078)), (.55, (.2, .19, .175)), (.8, (.3, .29, .27))])
        lich = n.ramp(n.noise(p, 7., 4., .7), [(.6, 0.), (.66, .8)])
        c = n.mix(c, (.27, .3, .22, 1), lich)
    else:
        c = n.ramp(fine, [(.25, (.05, .032, .022)), (.5, (.095, .063, .045)), (.8, (.14, .1, .075))])
        grey = n.ramp(n.noise(p, 2.5, 3., .6), [(.45, 0.), (.65, .7)])
        c = n.mix(c, n.mix(c, (.16, .15, .14, 1), .7), grey)
    n.principled(c, .88, n.bump(fine, .6, .004), .15)
    return n.m


def foliage():
    """Scale-leaf foliage: deep, dull green, the newest growth at the cord
    ends a fresher green, the oldest leaves deep in a spray browning.
    The fine bump of the scale leaves in four ranks along each cord."""
    n = Nodes('Cypress foliage')
    tone = n.attr('tone')
    age = n.attr('age')
    sl = n.attr('sl')
    vig = n.attr('vig', 'INSTANCER')
    rnd = n.node('ObjectInfo').outputs['Random']
    v = n.math('ADD', n.math('MULTIPLY', vig, .55), n.math('MULTIPLY', rnd, .35))
    # A deep mid green, varying from shoot to shoot and spray to spray.
    patch = n.noise(n.coord('Object'), 40., 2., .5)
    v = n.math('ADD', v, n.math('MULTIPLY', patch, .3))
    base = n.ramp(v, [(.2, (.03, .052, .018)), (.5, (.046, .078, .025)), (.8, (.062, .1, .03)),
                      (1., (.078, .118, .034))])
    # The newest growth at the tips: fresher, yellower green.
    tips = n.ramp(n.math('SUBTRACT', tone, n.math('MULTIPLY', age, .7)), [(.5, 0.), (.95, 1.)])
    c = n.mix(base, (.13, .17, .04, 1), n.math('MULTIPLY', tips, n.math('ADD', n.math('MULTIPLY', vig, .6), .15)))
    # Old leaves deep in the spray dull and brown before they fall.
    old = n.ramp(n.math('ADD', age, n.math('MULTIPLY', n.noise(n.coord('Object'), 25.), .3)),
                 [(.85, 0.), (1.1, .7)])
    c = n.mix(c, (.05, .04, .02, 1), old)
    # Scale leaves: decussate pairs every 1.5-2 mm along the cord.
    scales = n.math('SINE', n.math('MULTIPLY', sl, 1900.))
    n.principled(c, .55, n.bump(scales, .25, .0004), .35)
    tr = n.node('BsdfTranslucent')
    n.set(tr, 'Color', n.mix(c, (.08, .14, .03, 1), .4))
    mx = n.node('MixShader')
    n.set(mx, 'Fac', .25)
    n.nt.links.new(n.bsdf.outputs[0], mx.inputs[1])
    n.nt.links.new(tr.outputs[0], mx.inputs[2])
    n.nt.links.new(mx.outputs[0], n.out.inputs[0])
    return n.m


def shoot():
    """The woody axis of a spray: thin red-brown bark."""
    n = Nodes('Cypress shoot')
    p = n.coord('Object')
    c = n.ramp(n.noise(n.vmath('MULTIPLY', p, (1., 1., .2)), 400., 3.), [
        (.3, (.045, .026, .016)), (.7, (.1, .06, .036))])
    n.principled(c, .7, None, .3)
    return n.m


def cone():
    """Closed cones: glossy brown, weathering grey; dark seams; the boss on
    each scale a little darker."""
    n = Nodes('Cypress cone')
    seam = n.attr('seam')
    umbo = n.attr('umbo')
    w = n.attr('weather', 'INSTANCER')
    p = n.coord('Object')
    grain = n.noise(p, 120., 4., .6)
    rnd = n.node('ObjectInfo').outputs['Random']
    fresh = n.ramp(n.math('ADD', n.math('MULTIPLY', grain, .5), n.math('MULTIPLY', rnd, .5)), [
        (.2, (.07, .035, .016)), (.5, (.11, .06, .028)), (.8, (.15, .09, .045))])
    old = n.ramp(n.math('ADD', grain, n.math('MULTIPLY', rnd, .3)), [
        (.2, (.08, .075, .068)), (.6, (.14, .13, .12)), (1., (.2, .19, .175))])
    c = n.mix(fresh, old, n.ramp(w, [(.35, 0.), (.85, 1.)]))
    lich = n.ramp(n.noise(p, 30., 3., .7), [(.62, 0.), (.7, .7)])
    c = n.mix(c, (.2, .22, .16, 1), n.math('MULTIPLY', lich, n.ramp(w, [(.5, 0.), (1., 1.)])))
    c = n.mix(c, (.02, .014, .01, 1), n.ramp(seam, [(.3, 0.), (.8, 1.)]))
    c = n.mix(c, n.mix(c, (.03, .02, .012, 1), .6), n.ramp(umbo, [(.3, 0.), (.8, 1.)]))
    rough = n.math('ADD', .35, n.math('MULTIPLY', w, .5))
    n.principled(c, rough, n.bump(n.math('ADD', grain, n.math('MULTIPLY', seam, -2.)), .3, .002), .4)
    return n.m


# ---- the street (STREET in tools/lib/tree_export.py: never in the model) ----

def concrete():
    n = Nodes('Sidewalk')
    p = n.coord('Object')
    big = n.noise(p, .6, 4., .6)
    fine = n.noise(p, 90., 3., .6)
    c = n.ramp(n.math('ADD', n.math('MULTIPLY', big, .6), n.math('MULTIPLY', fine, .4)), [
        (.3, (.24, .235, .22)), (.7, (.34, .33, .31))])
    # Scored joints every 5 ft along the walk.
    xyz = n.node('SeparateXYZ')
    n.plug(xyz.inputs[0], p)
    jx = n.math('FRACT', n.math('MULTIPLY', xyz.outputs[0], 1 / 1.524))
    joint = n.ramp(jx, [(0., 1.), (.006, 0.), (.994, 0.), (1., 1.)])
    c = n.mix(c, (.12, .115, .11, 1), joint)
    n.principled(c, .85, n.bump(n.math('SUBTRACT', fine, joint), .2, .002), .2)
    return n.m


def curb():
    n = Nodes('Curb')
    p = n.coord('Object')
    c = n.ramp(n.noise(p, 20., 3.), [(.3, (.28, .27, .25)), (.7, (.38, .37, .35))])
    n.principled(c, .8, None, .2)
    return n.m


def asphalt():
    n = Nodes('Asphalt')
    p = n.coord('Object')
    c = n.ramp(n.noise(p, 60., 4., .7), [(.3, (.035, .035, .036)), (.7, (.07, .07, .07))])
    n.principled(c, .9, n.bump(n.noise(p, 300., 3.), .3, .002), .2)
    return n.m


def lawn():
    """A city lawn strip: patchy green, browner where it is dry or shaded."""
    n = Nodes('Lawn')
    p = n.coord('Object')
    big = n.noise(p, .4, 5., .6)
    fine = n.noise(p, 60., 4., .7)
    c = n.ramp(n.math('ADD', n.math('MULTIPLY', big, .6), n.math('MULTIPLY', fine, .4)), [
        (.3, (.05, .055, .02)), (.5, (.06, .085, .025)), (.7, (.085, .11, .03))])
    dry = n.ramp(n.noise(p, 1.1, 4., .6), [(.55, 0.), (.7, .7)])
    c = n.mix(c, (.12, .1, .05, 1), dry)
    n.principled(c, .95, n.bump(fine, .5, .01), .15)
    return n.m


def soil():
    n = Nodes('Tree well soil')
    p = n.coord('Object')
    c = n.ramp(n.noise(p, 12., 4., .6), [(.3, (.035, .025, .018)), (.7, (.09, .065, .045))])
    n.principled(c, .95, n.bump(n.noise(p, 80., 3.), .4, .005), .1)
    return n.m


def litter():
    """Shed cypress sprigs: red-brown to grey."""
    n = Nodes('Leaf litter')
    age = n.attr('age')
    c = n.ramp(n.math('ADD', age, n.math('MULTIPLY', n.noise(n.coord('Object'), 3.), .3)), [
        (.3, (.16, .085, .04)), (.6, (.1, .06, .035)), (1., (.08, .07, .06))])
    n.principled(c, .8, None, .25)
    return n.m


def figure():
    n = Nodes('Scale figure')
    n.principled((.33, .34, .36, 1), .6)
    return n.m


def stake():
    """A weathered lodgepole nursery stake."""
    n = Nodes('Tree stake')
    p = n.coord('Object')
    g = n.noise(n.vmath('MULTIPLY', p, (1., 1., .08)), 40., 4., .6)
    n.principled(n.ramp(g, [(.3, (.11, .085, .06)), (.7, (.2, .16, .115))]), .85, n.bump(g, .3, .003), .2)
    return n.m


def tie():
    n = Nodes('Tree tie')
    n.principled((.012, .012, .012, 1), .55, None, .35)
    return n.m
