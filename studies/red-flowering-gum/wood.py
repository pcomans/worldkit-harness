"""Bark tubes for the trunk, limbs and twigs. NumPy geometry only.

Each chain becomes a tube of rings swept along a Hermite curve with
parallel-transport frames. Every vertex carries a 'bark' coordinate: the
point's position on the branch straightened out, (r cos a, r sin a, arc
length). A 3D texture read through it has no seam and its furrows follow the
branch. 'girth' is the local radius, so one bark material can go from the
furrowed trunk to smooth red-brown twigs.
"""
from math import pi

import numpy as np

from architecture import TIP_RADIUS, UP, YOUNG_BELOW, children_lists, unit

SPACING = .0125             # m, target vertex spacing on big wood
UNDERGROUND = .6            # m the trunk tube runs on below ground
TAPER = .2                  # fastest fall of a branch's radius along it, m per m
BEND = 2.5                  # tightest bend of a tube, in its own radii: room
                            # for the flare, lobes and flutes on top of it
FLARE = .15                 # a branch's flare into its parent, in its radii, for a
                            # clearly smaller branch
UNION = (.45, .7)           # limb-to-parent radius ratios over which a branch
                            # collar gives way to a union of near-equal limbs


def hermite(points, radii, spacing):
    """Resample a polyline by arc length on a cubic Hermite curve, its
    tangents taken by arc length so unevenly spaced points make no kinks."""
    p = np.column_stack((points, radii))
    if len(p) == 2:
        p = np.vstack((p[0], (p[0] + p[1]) / 2, p[1]))
    seg = np.maximum(np.linalg.norm(np.diff(p[:, :3], axis=0), axis=1), 1e-9)
    arc = np.r_[0, np.cumsum(seg)]
    d = np.gradient(p, arc, axis=0)
    count = max(2, int(np.ceil(arc[-1] / spacing)) + 1)
    s = np.linspace(0, arc[-1], count)
    i = np.clip(np.searchsorted(arc, s, side='right') - 1, 0, len(p) - 2)
    L = seg[i][:, None]
    t = (s[:, None] - arc[i][:, None]) / L
    h00, h10, h01, h11 = 2*t**3 - 3*t**2 + 1, t**3 - 2*t**2 + t, -2*t**3 + 3*t**2, t**3 - t**2
    q = h00 * p[i] + h10 * d[i] * L + h01 * p[i + 1] + h11 * d[i + 1] * L
    return q[:, :3], q[:, 3]


def relax(points, radii, rounds=60):
    """Ease a chain's centreline where it turns tighter than BEND of its
    radius: a tube swept round a tighter bend folds its inner side into a
    ridge. The ends stay put."""
    p = points.copy()
    for _ in range(rounds):
        d = np.diff(p, axis=0)
        step = np.linalg.norm(d, axis=1)
        t = d / np.maximum(step, 1e-9)[:, None]
        turn = np.arccos(np.clip(np.sum(t[:-1] * t[1:], axis=1), -1, 1))
        # A little past BEND: the swept curve gathers some curvature.
        tight = turn * 1.2 * BEND * radii[1:-1] > (step[:-1] + step[1:]) / 2
        if not tight.any():
            break
        mid = (p[:-2] + p[2:]) / 2
        p[1:-1][tight] += .5 * (mid[tight] - p[1:-1][tight])
    return p


def frames(centers):
    tan = unit(np.gradient(centers, axis=0))
    n = np.array([1., 0, 0]) if abs(tan[0, 0]) < .9 else np.array([0., 1, 0])
    normals = []
    for d in tan:
        n = unit(n - np.dot(n, d) * d)
        normals.append(n)
    normals = np.array(normals)
    return tan, normals, np.cross(tan, normals)


def tube(centers, radii, sides, phase=0., arc0=0., shape=None, cap=True, start_cap=False):
    """Rings of `sides` vertices. shape(a, s, r) scales the radius. cap
    closes the end with a rounded tip, start_cap the start."""
    tan, nrm, bin_ = frames(centers)
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(centers, axis=0), axis=1))]
    a = phase + np.arange(sides) * 2 * pi / sides
    r = np.broadcast_to(radii[:, None], (len(centers), sides)).copy()
    if shape is not None:
        r *= shape(a[None, :], arc[:, None], radii[:, None])
    ca, sa = np.cos(a)[None, :, None], np.sin(a)[None, :, None]
    v = centers[:, None, :] + r[:, :, None] * (ca * nrm[:, None, :] + sa * bin_[:, None, :])
    k = len(centers)
    idx = np.arange(k * sides).reshape(k, sides)
    nxt = np.roll(idx, -1, axis=1)
    f = np.stack((idx[:-1], nxt[:-1], nxt[1:], idx[1:]), axis=-1).reshape(-1, 4)
    bark = np.stack((r * np.cos(a)[None, :], r * np.sin(a)[None, :],
                     np.broadcast_to(arc0 + arc[:, None], r.shape)), axis=-1).reshape(-1, 3)
    girth = np.broadcast_to(radii[:, None], r.shape).reshape(-1)
    v = v.reshape(-1, 3)
    if cap:
        # A small rounded tip so twig ends are closed.
        tip = centers[-1] + tan[-1] * radii[-1] * .8
        c = len(v)
        v = np.vstack((v, tip))
        last = idx[-1]
        tri = np.stack((last, np.roll(last, -1), np.full(sides, c), np.full(sides, c)), axis=-1)
        f = np.vstack((f, tri))
        bark = np.vstack((bark, [0, 0, arc0 + arc[-1] + radii[-1] * .8]))
        girth = np.r_[girth, radii[-1]]
    if start_cap:
        tip = centers[0] - tan[0] * radii[0] * .6
        c = len(v)
        v = np.vstack((v, tip))
        first = idx[0]
        tri = np.stack((np.roll(first, -1), first, np.full(sides, c), np.full(sides, c)), axis=-1)
        f = np.vstack((f, tri))
        bark = np.vstack((bark, [0, 0, arc0 - radii[0] * .6]))
        girth = np.r_[girth, radii[0]]
    return v, f, bark, girth


def ease(centers, radii):
    """Smooth radius steps along a chain over about three radii, keeping
    the ends, so a limb tapers where the pipe model drops it at a fork."""
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(centers, axis=0), axis=1))]
    if len(arc) < 4:
        return radii
    step = max(arc[-1] / (len(arc) - 1), 1e-6)
    k = int(np.clip(3 * radii.mean() / step, 1, len(arc) // 3))
    kernel = np.hanning(2 * k + 3)[1:-1]
    padded = np.r_[np.full(k, radii[0]), radii, np.full(k, radii[-1])]
    out = np.convolve(padded, kernel / kernel.sum(), 'valid')
    return np.maximum(out, radii * .85)


def sides_for(r):
    return int(np.clip(round(2 * pi * r / SPACING), 6, 168))


def first_fork(chain, kids, rad, kind):
    """The root chain's first real fork, on the bole: its index along the
    chain and the children off the chain there of at least a third of the
    chain's radius. Without one, the top of the bole."""
    on = set(chain.tolist())
    top = int(np.flatnonzero(kind[chain] == 0)[-1])
    for j, i in enumerate(chain[:top + 1]):
        side = [k for k in kids[i] if k not in on and kind[k] <= 1 and rad[k] >= .35 * rad[i]]
        if side:
            return j, side
    return top, []


def seam_directions(pos, parent, fork, stems):
    """Where codominant stems press together: across the split for two
    stems, between each pair for three. Unit vectors across the stem."""
    t = unit(pos[fork] - pos[parent[fork]]) if parent[fork] >= 0 else UP
    flat = [unit(d - np.dot(d, t) * t) for d in (unit(pos[k] - pos[fork]) for k in stems)]
    if len(flat) == 2:
        n = unit(np.cross(flat[0] - flat[1], t))
        return [n, -n]
    return [unit(flat[i] + flat[j]) for i in range(len(flat)) for j in range(i + 1, len(flat))]


def build(tree, rng):
    """Returns the wood's vertices, faces and per-vertex attributes: its
    bark coordinate and girth, the parent's (bark2, girth2) and how far a
    limb wears them where it leaves its parent (join), and whether its axis
    stands over the tree well (over_well)."""
    pos, rad, kind, parent = tree.pos, tree.radius, tree.kind, tree.parent
    kids = children_lists(parent)
    V, F, B, G, count = [], [], [], [], 0
    lobes = int(rng.integers(5, 8))
    lobe_phase = rng.uniform(0, 2 * pi, lobes)
    lobe_amp = rng.uniform(.4, 1., lobes)
    # The flared foot and its buttresses; an old trunk's overrun its well.
    flare = rng.uniform(.38, .62)
    hx, hy = tree.plan.well
    bump_phase = rng.uniform(0, 2 * pi, 2)
    bumps = [(rng.uniform(.6, 2.4), rng.uniform(0, 2 * pi)) for _ in range(int(rng.integers(1, 5)))]

    def trunk_shape(fork_s, seams):
        seam_len = rng.uniform(.3, .55)

        def f(a, s, r):
            # Buttress lobes and flare at the foot, fluting and burls above.
            z = s - UNDERGROUND + .03
            foot = np.exp(-np.maximum(z, 0) / .42) * (z > -1)
            lobe = sum(lobe_amp[k] * np.maximum(0, np.cos(a - lobe_phase[k])) ** 6 for k in range(lobes))
            flute = .045 * np.sin(5 * a + 1.3 * s + bump_phase[0]) + .025 * np.sin(9 * a - 2.1 * s + 1) + .02 * np.sin(3 * a + 4.7 * s)
            burls = sum(.09 * np.exp(-((s - bz) / .25) ** 2) * np.maximum(0, np.cos(a - ba)) ** 4 for bz, ba in bumps)
            # Included bark where codominant stems meet: a narrow seam running
            # down from the crotch, with the bark pushed up in a ridge either side.
            seam = 0.
            win = np.clip((s - (fork_s - seam_len)) / .15, 0, 1) * np.clip((fork_s + .12 - s) / .08, 0, 1)
            for al in seams:
                da = np.angle(np.exp(1j * (a - al)))
                seam = seam + win * (-.08 * np.exp(-(da / .06) ** 2)
                                     + .04 * (np.exp(-((da - .15) / .07) ** 2) + np.exp(-((da + .15) / .07) ** 2)))
            return 1 + flare * foot + .38 * foot * lobe + flute + burls + seam
        return f

    def limb_shape(exit, union):
        # A branch flares into its parent where it leaves the parent's
        # surface (at arc `exit`) and narrows from there: no collar stands
        # proud of it. A codominant stem, or a limb of nearly the parent's
        # size, needs no flare.
        amp = FLARE * (1 - union)

        def f(a, s, r):
            inner = np.clip((s - .5 * exit) / (.5 * exit + 1e-6), 0, 1)
            flare = amp * inner * np.exp(-np.maximum(0, s - exit) / (1.2 * r))
            # Fluting on big wood, faded in over the stretch inside the
            # parent, so a union limb as wide as its parent stays within it.
            big = np.clip((r - .03) / .08, 0, 1) * inner
            flute = big * (.03 * np.sin(4 * a + 2.3 * s) + .018 * np.sin(7 * a - 3.1 * s))
            return 1 + flare + flute
        return f

    # Each node's girth as swept, and each chain's swept tube, read by the
    # chains that leave it (a parent chain is swept before its side chains).
    swept, tubes, home = {}, {}, {}
    S, J, G2, B2 = [], [], [], []
    for ci, chain in enumerate(tree.chains):
        pts, r = pos[chain].copy(), rad[chain].copy()
        if not kids[chain[-1]]:
            # A twig tapers to the shoots its sprays carry, not a blunt stub.
            r[-1] = min(r[-1], TIP_RADIUS)
        root = parent[chain[0]] < 0
        rp, union = 0., 0.
        if not root:
            # A side chain grows out of its parent: it starts on the parent's
            # axis, a little back down it, narrower than the parent there,
            # so no edge of it shows outside the parent's bark. A limb of
            # nearly the parent's size, or a codominant stem, is a union:
            # it starts at the fork as wide as the parent and narrows
            # into its own girth at TAPER, so the two part in a crotch
            # instead of the limb rising out of a rim.
            if int(chain[0]) not in swept:
                raise ValueError(f'chain {ci} leaves node {chain[0]} before its parent chain is swept')
            rp = swept[int(chain[0])]
            q = parent[chain[0]]
            back = unit(pos[chain[0]] - pos[q]) if q >= 0 else UP
            codominant = len(chain) > 1 and kind[chain[1]] == 0
            union = 1. if codominant else float(np.clip((r[1] / rad[chain[0]] - UNION[0]) / (UNION[1] - UNION[0]), 0, 1))
            base = min(r[1], .8 * rp)
            inner = base + union * (.95 * rp - base)
            pts = np.vstack((pts[0] - back * rp * (.6 - .3 * union), pts))
            r = np.r_[inner * (.85 + .1 * union), inner, r[1:]]
        fork_s, seam_dirs = 0., []
        if root:
            # Below ground the trunk runs on along its lean: bending a tube
            # as wide as the flared foot would fold its surface.
            pts = np.vstack((pts[0] - unit(pts[1] - pts[0]) * UNDERGROUND, pts))
            r = np.r_[r[0], r]
        # The girth the tube will have, its taper capped as below.
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        pts = relax(pts, np.maximum.accumulate(r + TAPER * arc) - TAPER * arc)
        if root:
            # Arc length to the first fork: the low fork of a multi-stem
            # tree, or where the first big scaffold leaves a single trunk.
            j, side = first_fork(chain, kids, rad, kind)
            fork_s = float(np.linalg.norm(np.diff(pts[:j + 2], axis=0), axis=1).sum())
            codominant = [k for k in side if kind[k] == 0]
            if codominant and j + 1 < len(chain):
                seam_dirs = seam_directions(pos, parent, chain[j], [chain[j + 1]] + codominant)
        rmax = r.max()
        spacing = float(np.clip(2 * pi * rmax / sides_for(rmax), SPACING, .09))
        if rmax < .012:
            spacing = .06
        c, rr = hermite(pts, r, spacing)
        # Even out the curvature the cubic gathers at its knots.
        for _ in range(40):
            c[1:-1] = .25 * c[:-2] + .5 * c[1:-1] + .25 * c[2:]
        if root:
            # The bole keeps its full girth up to the fork, then tapers
            # smoothly over a few radii to the stem or limb it continues as.
            arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
            r_fork = float(np.interp(fork_s, arc, rr))
            w = np.clip((arc - fork_s) / (4 * r_fork), 0, 1)
            w = w * w * (3 - 2 * w)
            rr = np.where(arc <= fork_s, np.maximum(rr, r_fork * (arc <= fork_s)), (1 - w) * r_fork + w * ease(c, rr))
        else:
            # A union keeps its parent's girth up to the fork: easing would
            # draw it in toward the limb's own girth before it leaves.
            arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
            inside = arc <= np.linalg.norm(pts[1] - pts[0]) if union > 0 else np.zeros(len(c), bool)
            rr = np.where(inside, np.maximum(rr, ease(c, rr)), ease(c, rr))
        # Where the pipe model drops the radius at a fork, the wood above
        # tapers into it instead of stepping down: at most TAPER per metre.
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        rr = np.maximum.accumulate(rr + TAPER * arc) - TAPER * arc
        at = np.argmin(np.linalg.norm(c[None, :, :] - pos[chain][:, None, :], axis=2), axis=1)
        swept.update(zip(chain.tolist(), rr[at].tolist()))
        for n in (chain[1:] if not root else chain).tolist():
            home.setdefault(n, ci)
        sides = sides_for(rmax)
        phase = rng.uniform(0, 2 * pi)
        arc0 = rng.uniform(0, 50)
        tan, nrm, bin_ = frames(c)
        tubes[ci] = (c, rr, tan, nrm, bin_, arc0 + np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))])
        exit, window = 0., None
        if not root:
            # The parent's tube about the fork, and where the limb leaves
            # its surface, along the limb.
            pc = tubes[home[int(chain[0])]][0]
            k = int(np.argmin(np.linalg.norm(pc - pos[chain[0]], axis=1)))
            pa = tubes[home[int(chain[0])]][5]
            window = np.flatnonzero(np.abs(pa - pa[k]) < arc[-1] + 4 * rp + .2)
            pc, pr = (x[window] for x in tubes[home[int(chain[0])]][:2])
            near = np.linalg.norm(c[:, None, :] - pc[None, :, :], axis=2)
            j = near.argmin(axis=1)
            out = np.flatnonzero(near[np.arange(len(c)), j] > pr[j])
            exit = float(arc[out[0]]) if len(out) else float(arc[-1])
        if root:
            # The seams' angles in the tube's own frame at the fork.
            _, nrm, bin_ = frames(c)
            k = int(np.argmin(np.abs(np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))] - fork_s)))
            seams = [float(np.arctan2(np.dot(w, bin_[k]), np.dot(w, nrm[k]))) for w in seam_dirs]
            shape = trunk_shape(fork_s, seams)
        else:
            shape = limb_shape(exit, union)
        v, f, b, g = tube(c, rr, sides, phase=phase, arc0=arc0,
                          shape=shape, cap=not root, start_cap=not root)
        # Wood whose axis stands over the tree well, ring by ring: the bole
        # and stems, and limb bases, which the street's clearance lets stand
        # low, their bark outgrowing the well.
        held = (np.abs(c[:, 0]) <= hx) & (np.abs(c[:, 1]) <= hy)
        stem = np.r_[np.repeat(held, sides), np.full(len(v) - len(c) * sides, held[-1])]
        # Where a limb leaves its parent it wears the parent's bark, read in
        # the parent's own frame, fading into its own over a radius or two
        # past the parent's surface: one bark across the union, no seam.
        b2, g2, join = b.copy(), g.copy(), np.zeros(len(v))
        if not root:
            ring_s = np.r_[np.repeat(arc, sides), np.full(len(v) - len(c) * sides, arc[-1] + 1.)]
            w = np.clip(1 - (ring_s - exit) / (1.5 * rr.mean() + .03), 0, 1)
            near = np.flatnonzero(w > 0)
            if len(near):
                pc, pr, pt, pn, pb, pa = (x[window] for x in tubes[home[int(chain[0])]])
                d0 = np.linalg.norm(v[near, None, :] - pc[None, :, :], axis=2)
                j = d0.argmin(axis=1)
                d = v[near] - pc[j]
                b2[near] = np.stack((np.sum(d * pn[j], 1), np.sum(d * pb[j], 1), pa[j] + np.sum(d * pt[j], 1)), -1)
                g2[near] = pr[j]
                join[near] = w[near] ** 2 * (3 - 2 * w[near])
        V.append(v); F.append(f + count); B.append(b); G.append(g); count += len(v)
        S.append(stem); B2.append(b2); G2.append(g2); J.append(join)
    # Surface roots heaving out of the soil of the tree well, on
    # established trees, their tips short of its edge.
    base_r = rad[0] * (1 + flare)
    for k in range(int(rng.integers(3, 7)) if tree.plan.dbh >= YOUNG_BELOW else 0):
        az = rng.uniform(0, 2 * pi)
        dirn = np.array([np.cos(az), np.sin(az), 0])
        edge = min(hx / max(abs(dirn[0]), 1e-9), hy / max(abs(dirn[1]), 1e-9))
        length = min(rng.uniform(.35, .75), edge - .55 * base_r - .08 - .25 * rad[0] * .38)
        if length < .12:
            continue
        u = np.linspace(0, 1, 9)
        side = np.array([-dirn[1], dirn[0], 0])
        # Each root starts well inside the flared foot and heaves out of it.
        c = (dirn[None, :] * (base_r * (.15 + .4 * u[:, None]) + length * u[:, None])
             + side[None, :] * (rng.normal(0, .08) * np.sin(pi * u))[:, None]
             + UP[None, :] * (.3 * (1 - u) ** 2 - .05 - .22 * u ** 1.5)[:, None])
        rr = rad[0] * rng.uniform(.22, .38) * (1 - .75 * u)
        c, rr = hermite(c, rr, .02)
        v, f, b, g = tube(c, rr, sides_for(rr.max()), arc0=rng.uniform(0, 50), start_cap=True)
        V.append(v); F.append(f + count); B.append(b); G.append(g); count += len(v)
        S.append(np.ones(len(v), bool)); B2.append(b); G2.append(g); J.append(np.zeros(len(v)))
    return np.vstack(V), np.vstack(F), dict(bark=np.vstack(B), girth=np.concatenate(G), bark2=np.vstack(B2),
                                            girth2=np.concatenate(G2), join=np.concatenate(J), over_well=np.concatenate(S))
