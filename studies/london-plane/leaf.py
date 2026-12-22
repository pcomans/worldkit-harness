"""London plane leaf, petiole and seed ball prototypes, plus the vein texture.

Pure NumPy. A leaf lies in its own frame: the petiole leaves the shoot at
the origin along +Y, the blade continues beyond it and faces +Z. Blades are
about one unit long; the tree scales each instance to its size in metres.
"""
from math import pi

import numpy as np

CELL = 512          # pixels per prototype in the texture atlas
COLUMNS = 4


def _smooth_closed(points, passes=2):
    """Chaikin corner cutting of a closed polygon."""
    for _ in range(passes):
        q = np.roll(points, -1, axis=0)
        points = np.stack([.75 * points + .25 * q, .25 * points + .75 * q], 1).reshape(-1, 2)
    return points


def _resample_closed(points, count):
    seg = np.linalg.norm(np.diff(np.vstack([points, points[:1]]), axis=0), axis=1)
    arc = np.r_[0, np.cumsum(seg)]
    t = np.linspace(0, arc[-1], count, endpoint=False)
    closed = np.vstack([points, points[:1]])
    return np.stack([np.interp(t, arc, closed[:, k]) for k in range(2)], 1)


def outline(rng):
    """A palmately 3-5 lobed blade with coarse teeth and rounded sinuses.

    Returns the closed outline (counter-clockwise, starting at the petiole
    sinus), the lobe tips and the base point, all in blade units (the
    central lobe reaches y = 1)."""
    depth = rng.uniform(.28, .45)        # how far the sinuses cut in
    basal = rng.uniform(.34, .55)        # size of the basal lobes
    spread = np.radians(rng.uniform(44, 56))
    half = []
    tips = []
    for side in (1, -1):
        j = lambda a: a + rng.normal(0, .03)
        # angles from +Y, measured towards the side
        a_lat = spread + rng.normal(0, .05)
        a_bas = np.radians(rng.uniform(96, 112))
        r_lat = rng.uniform(.84, .98)
        r_bas = basal * rng.uniform(.85, 1.15)
        a_s1 = (a_lat + 0) / 2 + rng.normal(0, .04)
        a_s2 = (a_lat + a_bas) / 2 + rng.normal(0, .04)
        r_s1 = (1 - depth) * .95 + rng.normal(0, .03)
        r_s2 = r_s1 * rng.uniform(.68, .88)
        base_a = np.radians(rng.uniform(150, 168))
        base_r = rng.uniform(.1, .2)

        def at(a, r):
            return np.array([side * np.sin(a) * r, np.cos(a) * r])
        key = [(0., 1.), (a_s1, r_s1), (a_lat, r_lat), (a_s2, r_s2), (a_bas, r_bas), (base_a, base_r)]
        pts = []
        for (a0, r0), (a1, r1) in zip(key[:-1], key[1:]):
            p0, p1 = at(a0, r0), at(a1, r1)
            # Coarse teeth along each lobe edge, pointing out and towards the tip.
            edge = p1 - p0
            normal = np.array([edge[1], -edge[0]]) * side
            normal /= np.linalg.norm(normal) + 1e-9
            teeth = int(rng.integers(0, 3)) if np.linalg.norm(edge) > .2 else 0
            pts.append(p0)
            for k in range(teeth):
                u = (k + 1) / (teeth + 1) + rng.normal(0, .05)
                size = rng.uniform(.05, .11) * np.linalg.norm(edge)
                toward = p0 if r0 > r1 else p1
                tip_dir = normal + .9 * (toward - (p0 + edge * u)) / (np.linalg.norm(toward - (p0 + edge * u)) + 1e-9)
                tip_dir /= np.linalg.norm(tip_dir)
                pts.append(p0 + edge * (u - .05))
                pts.append(p0 + edge * u + tip_dir * size * 1.6)
                pts.append(p0 + edge * (u + .02))
        pts.append(at(*key[-1]))
        tips.extend([at(a_lat, r_lat), at(a_bas, r_bas)])
        half.append(np.array(pts))
    right, left = half
    # right side runs tip -> base; the outline starts at the petiole sinus
    # and goes counter-clockwise: base -> right side up -> tip -> left side down.
    ring = np.vstack([[0., 0.], right[::-1], left[1:]])
    ring = _smooth_closed(ring, 1)
    tips = [np.array([0., 1.])] + tips
    return _resample_closed(ring, 160), np.array(tips)


def blade(rng, rings=7):
    """Vertices, faces, UVs (blade units) and the lobe tips of one blade."""
    ring, tips = outline(rng)
    centre = np.array([0., .3])
    n = len(ring)
    t = np.linspace(0, 1, rings + 1)[1:]
    flat = centre[None, None] + (ring[None] - centre[None, None]) * t[:, None, None]
    flat = np.vstack([centre[None], flat.reshape(-1, 2)])
    faces = []
    for i in range(n):
        faces.append((0, 1 + i, 1 + (i + 1) % n))
    for k in range(rings - 1):
        a, b = 1 + k * n, 1 + (k + 1) * n
        for i in range(n):
            j = (i + 1) % n
            faces.append((a + i, b + i, b + j, a + j))
    # Relief: lobes droop towards their tips, the blade is gently corrugated
    # between the main veins and the margin waves.
    x, y = flat[:, 0], flat[:, 1]
    rad = np.hypot(x, y - .02)
    ang = np.arctan2(x, y - .02)
    vein_angles = np.arctan2(tips[:, 0], tips[:, 1])
    near = np.min(abs(((ang[:, None] - vein_angles[None]) + pi) % (2 * pi) - pi), axis=1)
    # Each blade has its own set: some cupped, some with the lobes curled
    # under, some folded along the midrib or twisted on the petiole.
    droop = rng.uniform(.06, .3)
    cup = rng.uniform(-.08, .13)
    fold = rng.uniform(-.03, .16)
    twist = rng.uniform(-.12, .12)
    wave = rng.uniform(.01, .035)
    z = (-droop * rad ** 2 + cup * x ** 2 + fold * abs(x) + twist * x * (y - .3)
         + .05 * near * rad + wave * rad ** 2 * np.sin(11 * ang + rng.uniform(0, 6)))
    verts = np.c_[x, y, z]
    return verts, faces, flat, tips, ring


def texture(tips, ring, rng, size=CELL):
    """RGB masks in blade units: R main and second-order veins, G a fine
    tertiary net, B distance into the blade from its margin."""
    lo = np.array([-.75, -.25])
    span = 1.5
    u = (np.arange(size) + .5) / size
    gx, gy = np.meshgrid(lo[0] + u * span, lo[1] + u * span)
    p = np.stack([gx.ravel(), gy.ravel()], 1)
    segments, widths = [], []
    base = np.array([0., .02])
    for k, tip in enumerate(tips):
        # A main vein bows slightly on its way out to each lobe tip.
        bend = np.array([-tip[1], tip[0]]) * rng.uniform(-.05, .05)
        pts = [base + (tip - base) * s + bend * np.sin(pi * s) for s in np.linspace(0, 1, 9)]
        w0 = .016 if k == 0 else .013 if k < 3 else .009
        for s, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
            segments.append((a, b))
            widths.append(w0 * (1 - .75 * s / 8))
        # Second-order veins run out to the margin, alternate, angled forward.
        direction = (tip - base) / np.linalg.norm(tip - base)
        for s in np.arange(rng.uniform(.13, .2), .9, rng.uniform(.12, .17)):
            origin = base + (tip - base) * s
            for side in (1, -1):
                if rng.random() < .15:
                    continue
                normal = np.array([-direction[1], direction[0]]) * side
                d = direction * .75 + normal * .9
                d /= np.linalg.norm(d)
                length = rng.uniform(.18, .34) * (1 - .5 * s)
                bend2 = direction * .12 * length
                q = [origin + d * length * t + bend2 * t * t for t in np.linspace(0, 1, 4)]
                for a, b in zip(q[:-1], q[1:]):
                    segments.append((a, b))
                    widths.append(.0045 * (1 - .4 * np.linalg.norm(a - origin) / max(length, 1e-3)))
    seg = np.array(segments)
    wid = np.array(widths)
    vein = np.zeros(len(p))
    for chunk in range(0, len(p), 16384):
        q = p[chunk:chunk + 16384]
        a, b = seg[None, :, 0], seg[None, :, 1]
        ab = b - a
        t = np.clip(np.sum((q[:, None] - a) * ab, -1) / np.maximum(np.sum(ab * ab, -1), 1e-12), 0, 1)
        d = np.linalg.norm(q[:, None] - (a + ab * t[..., None]), axis=-1)
        vein[chunk:chunk + 16384] = np.max(np.clip(1 - d / wid[None], 0, 1) ** .7, axis=1)
    # Tertiary net: distance to the edges of a jittered cell pattern.
    pitch = .045
    g = p / pitch
    base_cell = np.floor(g)
    best = np.full((len(p), 2), 9.)
    jitter = rng.uniform(0, 1, (64, 64, 2))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            c = base_cell + [dx, dy]
            j = jitter[c[:, 0].astype(int) % 64, c[:, 1].astype(int) % 64]
            d = np.linalg.norm(g - (c + j), axis=1)
            lower = d < best[:, 0]
            best[:, 1] = np.where(lower, best[:, 0], np.minimum(best[:, 1], d))
            best[:, 0] = np.where(lower, d, best[:, 0])
    net = np.clip(1 - (best[:, 1] - best[:, 0]) * pitch / .006, 0, 1)
    # Margin distance (positive inside, by winding).
    closed = np.vstack([ring, ring[:1]])
    margin = np.full(len(p), 9.)
    for chunk in range(0, len(p), 16384):
        q = p[chunk:chunk + 16384]
        a, b = closed[None, :-1], closed[None, 1:]
        ab = b - a
        t = np.clip(np.sum((q[:, None] - a) * ab, -1) / np.maximum(np.sum(ab * ab, -1), 1e-12), 0, 1)
        margin[chunk:chunk + 16384] = np.min(np.linalg.norm(q[:, None] - (a + ab * t[..., None]), axis=-1), 1)
    # Inside by crossings of a ray towards +x.
    a, b = closed[:-1], closed[1:]
    crosses = ((a[None, :, 1] > p[:, None, 1]) != (b[None, :, 1] > p[:, None, 1]))
    xcross = a[None, :, 0] + (p[:, None, 1] - a[None, :, 1]) * (b[None, :, 0] - a[None, :, 0]) / (b[None, :, 1] - a[None, :, 1] + 1e-12)
    inside = np.sum(crosses & (p[:, None, 0] < xcross), 1) % 2 == 1
    margin = np.where(inside, margin, 0.)
    img = np.stack([vein, net, np.clip(margin / .12, 0, 1)], 1).reshape(size, size, 3)
    return img, lo, span


def petiole(length, rng, sides=7, count=12):
    """A curved stalk from the shoot (origin) to the blade base, its foot
    swollen into the hood that covers next year's bud."""
    t = np.linspace(0, 1, count)
    lift = rng.uniform(.15, .35) * length
    centre = np.c_[np.zeros(count), t * length, lift * np.sin(pi * t * .9) - .02 * length * t]
    radius = .0105 * (1 + 1.4 * np.exp(-t / .08)) * (1 - .35 * t)
    return centre, radius


def tube(centre, radius, sides):
    tan = np.gradient(centre, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    ref = np.array([1., 0., 0.])
    verts = []
    for c, d, r in zip(centre, tan, radius):
        n = ref - np.dot(ref, d) * d
        n /= np.linalg.norm(n)
        b = np.cross(d, n)
        a = np.linspace(0, 2 * pi, sides, endpoint=False)
        verts.append(c + r * (np.cos(a)[:, None] * n + np.sin(a)[:, None] * b))
    verts = np.vstack(verts)
    faces = []
    for k in range(len(centre) - 1):
        for i in range(sides):
            j = (i + 1) % sides
            faces.append((k * sides + i, k * sides + j, (k + 1) * sides + j, (k + 1) * sides + i))
    return verts, faces


def prototype(index):
    """One leaf: petiole plus blade, in leaf units (the blade about 1 long).
    Returns verts, faces, per-face material (0 blade, 1 petiole), per-loop
    UVs in the texture atlas, and the texture cell."""
    rng = np.random.default_rng(np.random.SeedSequence([index, 2203]))
    bv, bf, flat, tips, ring = blade(rng)
    plen = rng.uniform(.32, .5)
    pc, pr = petiole(plen, rng)
    # The blade sits at the petiole tip, tilted down from it a little.
    tilt = np.radians(rng.uniform(5, 25))
    c, s = np.cos(tilt), np.sin(tilt)
    y, z = bv[:, 1], bv[:, 2]
    bv = np.c_[bv[:, 0], y * c + z * s, -y * s + z * c] + pc[-1]
    pv, pf = tube(pc, pr, 7)
    img, lo, span = texture(tips, ring, rng)
    cell = (index % COLUMNS, index // COLUMNS)
    verts = np.vstack([bv, pv])
    faces = [tuple(f) for f in bf] + [tuple(np.array(f) + len(bv)) for f in pf]
    mats = [0] * len(bf) + [1] * len(pf)
    uv_vert = (flat - lo) / span
    uv_vert = (uv_vert + np.array(cell)) / np.array([COLUMNS, 2])
    uv = []
    for f in bf:
        uv.extend(uv_vert[list(f)])
    for f in pf:
        uv.extend([[0., 0.]] * len(f))
    return verts, faces, mats, np.array(uv), img, cell


def atlas(count=8):
    rows = (count + COLUMNS - 1) // COLUMNS
    image = np.zeros((rows * CELL, COLUMNS * CELL, 3), np.float32)
    protos = []
    for i in range(count):
        v, f, m, uv, img, (cx, cy) = prototype(i)
        image[cy * CELL:(cy + 1) * CELL, cx * CELL:(cx + 1) * CELL] = img
        protos.append((v, f, m, uv))
    return protos, image


def seed_ball(rng, radius=.013, subdivisions=4):
    """A plane fruit: a ball of tightly packed achenes, each ending in a
    short point. Unit sphere refined, then raised into a pyramid per achene."""
    t = (1 + 5 ** .5) / 2
    v = np.array([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
                  [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]], float)
    f = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4),
         (11, 10, 2), (10, 7, 6), (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8),
         (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    v = list(v / np.linalg.norm(v, axis=1, keepdims=True))
    for _ in range(subdivisions):
        cache, nf = {}, []
        def mid(a, b):
            key = (min(a, b), max(a, b))
            if key not in cache:
                m = v[a] + v[b]
                v.append(m / np.linalg.norm(m))
                cache[key] = len(v) - 1
            return cache[key]
        for a, b, c in f:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            nf += [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
        f = nf
    v = np.array(v)
    n = 420
    k = np.arange(n) + .5
    phi = np.arccos(1 - 2 * k / n)
    theta = pi * (1 + 5 ** .5) * k
    centres = np.c_[np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)]
    centres += rng.normal(0, .02, centres.shape)
    d = np.sort(np.linalg.norm(v[:, None] - centres[None], axis=-1), axis=1)
    cell = np.clip(1 - d[:, 0] / (d[:, 1] + 1e-9), 0, 1)       # 1 at an achene centre
    height = .1 * cell ** 2.2 + .03 * (cell > .45)
    verts = v * radius * (1 + height[:, None])
    return verts, f, cell


def fruit(count, rng):
    """Seed balls on a long thin stalk hanging from the shoot at the origin
    (down is -Z). Returns verts, faces, per-face material (0 ball, 1 stalk)
    and a per-vertex achene grade."""
    length = rng.uniform(.07, .13)
    sway = rng.normal(0, .02, 2)
    t = np.linspace(0, 1, 14)
    centre = np.c_[sway[0] * np.sin(pi * t / 2) + .015 * t, sway[1] * np.sin(pi * t / 2),
                   -length * t + .01 * np.sin(pi * t)]
    sv, sf = tube(centre, np.full(len(t), .0011) * (1 + .4 * (1 - t)), 6)
    verts, faces, mats, grade = [sv], [tuple(x) for x in sf], [1] * len(sf), [np.zeros(len(sv))]
    offset = len(sv)
    for k in range(count):
        s = 1 - k * rng.uniform(.25, .4)
        i = int(np.clip(s * (len(t) - 1), 1, len(t) - 1))
        bv, bf, cell = seed_ball(rng, radius=rng.uniform(.011, .015))
        bv = bv + centre[i] + np.array([0, 0, -.009])
        verts.append(bv)
        faces += [tuple(np.array(x) + offset) for x in bf]
        mats += [0] * len(bf)
        grade.append(cell)
        offset += len(bv)
    return np.vstack(verts), faces, mats, np.concatenate(grade)
