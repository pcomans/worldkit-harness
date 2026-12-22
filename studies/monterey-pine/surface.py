"""Procedural materials for the Monterey pine. No image textures.

The bark reads the furrow pattern that mesh.py carved into the trunk
(`fissure`, `plate`, `bark`), so colour follows geometry: weathered grey
plates, rust-brown fissure walls, near-black depths, and green-grey algae
and pale lichen on the shaded side. Needles take their tone from attributes
the tuft builder stores (`tone` along each needle, `age` along the shoot)
and from each instance's vigour, so the same eight tufts vary across the
crown.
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
    """Old Monterey pine bark."""
    n = Nodes('Monterey pine bark')
    fis = n.attr('fissure')
    plate = n.attr('plate')
    thick = n.attr('bark')
    p = n.coord('Object')
    stretch = n.vmath('MULTIPLY', p, (1., 1., .3))
    grain = n.noise(n.vmath('MULTIPLY', p, (1., 1., .12)), 60., 4., .6)
    fine = n.noise(p, 160., 3., .6)
    flakes = n.voronoi(stretch, 34., 'DISTANCE_TO_EDGE')
    # Plate surfaces: weathered grey with brown and ash variations.
    plates = n.ramp(n.math('ADD', n.math('MULTIPLY', plate, .7), n.math('MULTIPLY', grain, .5)), [
        (.15, (.022, .019, .016)), (.38, (.036, .031, .026)), (.6, (.052, .045, .038)),
        (.82, (.07, .061, .052)), (1., (.09, .08, .069))])
    # Where a scale has flaked off, small patches of fresh red-brown bark.
    fresh = n.ramp(n.math('MULTIPLY', n.noise(stretch, 24., 3., .6),
                          n.math('MULTIPLY', n.math('SUBTRACT', 1., flakes), n.math('SUBTRACT', 1., fis))),
                   [(.52, 0.), (.56, 1.)])
    flaked = n.mix(plates, (.085, .036, .018, 1), n.math('MULTIPLY', fresh, .8))
    # Furrows near-black all the way down.
    walls = n.ramp(fis, [(.3, (.016, .013, .011)), (.6, (.011, .008, .006)), (1., (.006, .004, .003))])
    c = n.mix(flaked, walls, n.ramp(fis, [(.3, 0.), (.6, 1.)]))
    # Algae and lichen: patchy, on plate tops.
    patch = n.noise(p, 1.6, 5., .7)
    algae = n.ramp(n.math('ADD', patch, n.math('MULTIPLY', n.coord('Normal'), .0)), [(.5, 0.), (.62, .55)])
    c = n.mix(c, (.07, .078, .055, 1), n.math('MULTIPLY', n.math('MULTIPLY', algae, .5), n.math('SUBTRACT', 1., fis)))
    spots = n.ramp(n.noise(p, 22., 3., .6), [(.64, 0.), (.7, .75)])
    c = n.mix(c, (.2, .21, .17, 1), n.math('MULTIPLY', n.math('MULTIPLY', spots, n.math('SUBTRACT', 1., fis)),
                                             n.ramp(patch, [(.4, .15), (.6, 1.)])))
    # Thinner bark on limbs: dark, in small scales.
    young = n.mix((.035, .022, .016, 1), (.07, .045, .032, 1), n.noise(p, 40., 3.))
    c = n.mix(young, c, n.ramp(thick, [(.15, 0.), (.45, 1.)]))
    h = n.math('ADD', n.math('MULTIPLY', n.math('SUBTRACT', 1., fis), .6),
               n.math('ADD', n.math('MULTIPLY', fine, .25), n.math('MULTIPLY', flakes, .3)))
    n.principled(c, .88, n.bump(h, .5, .012), .22)
    return n.m


def wood(dead=False):
    """Branches too thin to carve: young scaly bark, or silver dead wood."""
    n = Nodes('Dead pine wood' if dead else 'Pine branch bark')
    p = n.coord('Object')
    st = n.vmath('MULTIPLY', p, (1., 1., .25))
    fine = n.noise(st, 90., 4., .6)
    scale = n.voronoi(st, 60., 'DISTANCE_TO_EDGE')
    if dead:
        c = n.ramp(n.math('ADD', fine, n.math('MULTIPLY', scale, .4)), [
            (.25, (.06, .055, .05)), (.5, (.19, .18, .165)), (.75, (.31, .30, .28))])
        lich = n.ramp(n.noise(p, 7., 4., .7), [(.6, 0.), (.66, .9)])
        c = n.mix(c, (.30, .34, .24, 1), lich)
    else:
        c = n.ramp(n.math('ADD', fine, n.math('MULTIPLY', scale, .5)), [
            (.25, (.018, .011, .008)), (.5, (.05, .026, .015)), (.8, (.085, .05, .032))])
        # Older branch wood greys; lichen on the grey.
        grey = n.ramp(n.noise(p, 2.5, 3., .6), [(.45, 0.), (.65, .7)])
        c = n.mix(c, n.mix(c, (.08, .075, .07, 1), .7), grey)
        lich = n.ramp(n.noise(p, 5., 4., .7), [(.6, 0.), (.68, .7)])
        c = n.mix(c, (.16, .18, .13, 1), lich)
    n.principled(c, .9, n.bump(n.math('ADD', fine, scale), .9, .006), .15)
    return n.m


def needles():
    """Pine needles: deep green, waxy, translucent at the edges of light."""
    n = Nodes('Monterey pine needles')
    tone = n.attr('tone')
    age = n.attr('age')
    vig = n.attr('vig', 'INSTANCER')
    rnd = n.node('ObjectInfo').outputs['Random']
    v = n.math('ADD', n.math('MULTIPLY', vig, .55), n.math('MULTIPLY', rnd, .3))
    base = n.ramp(v, [(.1, (.065, .115, .022)), (.45, (.11, .195, .036)), (.75, (.15, .26, .048)),
                      (1., (.2, .32, .06))])
    # Needles are paler at the base where the sheath was, and the oldest
    # ones dull and yellow before they drop.
    c = n.mix(base, (.07, .09, .035, 1), n.ramp(tone, [(0., .45), (.12, 0.)]))
    c = n.mix(c, (.09, .085, .03, 1), n.ramp(n.math('MULTIPLY', age, n.noise(n.coord('Object'), 30.)),
                                              [(.55, 0.), (.75, .6)]))
    c = n.mix(c, (.16, .2, .07, 1), n.ramp(age, [(-.5, 1.), (-.05, 0.)]))
    n.principled(c, .42, None, .45)
    tr = n.node('BsdfTranslucent')
    n.set(tr, 'Color', n.mix(c, (.26, .42, .05, 1), .5))
    mx = n.node('MixShader')
    n.set(mx, 'Fac', .4)
    n.nt.links.new(n.bsdf.outputs[0], mx.inputs[1])
    n.nt.links.new(tr.outputs[0], mx.inputs[2])
    n.nt.links.new(mx.outputs[0], n.out.inputs[0])
    return n.m


def shoot():
    n = Nodes('Pine shoot')
    p = n.coord('Object')
    c = n.ramp(n.noise(n.vmath('MULTIPLY', p, (1., 1., .2)), 400., 3.), [
        (.3, (.05, .028, .014)), (.7, (.13, .075, .035))])
    n.principled(c, .7, None, .3)
    return n.m


def bud():
    n = Nodes('Pine bud')
    p = n.coord('Object')
    sc = n.voronoi(p, 900., 'DISTANCE_TO_EDGE')
    c = n.ramp(sc, [(.0, (.03, .012, .006)), (.15, (.16, .065, .03)), (.4, (.32, .2, .12))])
    n.principled(c, .35, n.bump(sc, .4, .001), .5)
    return n.m


def candle():
    n = Nodes('Pine candle')
    p = n.coord('Object')
    sc = n.voronoi(p, 700., 'DISTANCE_TO_EDGE')
    c = n.ramp(sc, [(.0, (.12, .09, .05)), (.2, (.38, .33, .2)), (.5, (.5, .46, .32))])
    n.principled(c, .5, n.bump(sc, .3, .001), .3)
    return n.m


def cone():
    """Closed cones: glossy chestnut when young, weathering grey with lichen."""
    n = Nodes('Monterey pine cone')
    seam = n.attr('seam')
    umbo = n.attr('umbo')
    knob = n.attr('knob')
    w = n.attr('weather', 'INSTANCER')
    p = n.coord('Object')
    grain = n.noise(p, 90., 4., .6)
    rnd = n.node('ObjectInfo').outputs['Random']
    fresh = n.ramp(n.math('ADD', knob, n.math('MULTIPLY', grain, .35)), [
        (.1, (.025, .011, .006)), (.4, (.07, .032, .014)), (.75, (.12, .062, .028))])
    # Each cone its own shade, from dark chestnut to yellow-brown.
    fresh = n.mix(fresh, n.mix(fresh, (.2, .14, .07, 1), .5, 'MULTIPLY'),
                  n.ramp(rnd, [(0., 0.), (1., .8)]), 'MIX')
    fresh = n.mix(fresh, (.21, .14, .07, 1), n.ramp(rnd, [(.7, 0.), (1., .35)]))
    old = n.ramp(n.math('ADD', knob, n.math('MULTIPLY', grain, .4)), [
        (.1, (.03, .028, .026)), (.45, (.07, .066, .06)), (.8, (.11, .105, .097))])
    c = n.mix(fresh, old, n.ramp(w, [(.3, 0.), (.8, 1.)]))
    lich = n.ramp(n.noise(p, 14., 4., .7), [(.52, 0.), (.6, 1.)])
    c = n.mix(c, (.17, .2, .14, 1), n.math('MULTIPLY', lich, n.ramp(w, [(.5, 0.), (1., .8)])))
    c = n.mix(c, (.03, .02, .015, 1), n.ramp(seam, [(.45, 0.), (.9, 1.)]))
    c = n.mix(c, (.09, .07, .06, 1), n.ramp(umbo, [(.45, 0.), (.8, .9)]))
    rough = n.math('ADD', .38, n.math('MULTIPLY', w, .45))
    n.principled(c, rough, n.bump(n.math('ADD', grain, n.math('MULTIPLY', seam, -1.)), .25, .002), .4)
    return n.m


def ground():
    """Pine duff over sandy soil, the floor under an old Monterey pine."""
    n = Nodes('Pine duff')
    p = n.coord('Object')
    big = n.noise(p, .35, 5., .6)
    mid = n.noise(p, 3.5, 4., .6)
    fine = n.noise(n.vmath('MULTIPLY', p, (1., 3., 1.)), 140., 3., .7)
    c = n.ramp(n.math('ADD', n.math('MULTIPLY', big, .6), n.math('MULTIPLY', mid, .4)), [
        (.3, (.05, .035, .022)), (.5, (.13, .09, .055)), (.7, (.2, .15, .1))])
    c = n.mix(c, (.07, .045, .025, 1), n.math('MULTIPLY', fine, .5))
    grass = n.ramp(n.noise(p, .9, 5., .65), [(.55, 0.), (.7, .85)])
    c = n.mix(c, (.08, .1, .035, 1), grass)
    n.principled(c, .95, n.bump(n.math('ADD', mid, fine), .35, .02), .15)
    return n.m


def litter():
    """Shed needles: tan when freshly fallen, grey-brown when old."""
    n = Nodes('Needle litter')
    age = n.attr('age')
    rnd = n.noise(n.coord('Object'), 3., 3.)
    c = n.ramp(n.math('ADD', age, n.math('MULTIPLY', rnd, .3)), [
        (.3, (.32, .19, .085)), (.6, (.19, .11, .055)), (1., (.11, .085, .065))])
    n.principled(c, .7, None, .3)
    return n.m


def figure():
    n = Nodes('Scale figure')
    n.principled((.33, .34, .36, 1), .6)
    return n.m


def stake():
    """A weathered pine nursery stake."""
    n = Nodes('Tree stake')
    p = n.coord('Object')
    g = n.noise(n.vmath('MULTIPLY', p, (1., 1., .08)), 40., 4., .6)
    n.principled(n.ramp(g, [(.3, (.11, .085, .06)), (.7, (.2, .16, .115))]), .85, n.bump(g, .3, .003), .2)
    return n.m


def tie():
    """Black rubber tree tie."""
    n = Nodes('Tree tie')
    n.principled((.012, .012, .012, 1), .55, None, .35)
    return n.m
