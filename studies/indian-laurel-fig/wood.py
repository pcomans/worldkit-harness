"""Wood meshes for a grown fig, without Blender.

Thick wood (trunk, the scaffold cords fused inside it, limbs, root flare,
callus knobs, pruning stubs) is one signed distance field: round cones joined
by a smooth union, so forks melt together the way fig wood does. Marching
cubes turns it into a mesh, block by block. Thin wood (twigs, aerial roots)
becomes swept tubes that start inside their parent.

Every vertex carries the same bark coordinates: a point in the cross-section
frame of its branch plus the distance along that branch. The bark shader
uses them to lay lenticels and creases across the grain.
"""
import numpy as np
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes

from form import unit, perpendicular, Waves

R_TUBE = .013        # thinner than this is a tube, not part of the field
BLOCK = 40


def frames(pts):
    """Parallel-transport frames along a polyline."""
    t = np.gradient(pts, axis=0)
    t = unit(t + 1e-12)
    n = perpendicular(t[0])
    N, B = [], []
    for d in t:
        n = unit(n - np.dot(n, d) * d)
        N.append(n)
        B.append(np.cross(d, n))
    return t, np.array(N), np.array(B)


def arc(pts):
    return np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]


def round_cone(p, a, b, r1, r2):
    """Signed distance to a cone with spherical caps (after Inigo Quilez)."""
    ba = b - a
    l2 = ba @ ba
    rr = r1 - r2
    a2 = l2 - rr * rr
    il2 = 1. / l2
    pa = p - a
    y = pa @ ba
    z = y - l2
    x2 = ((pa * l2 - y[:, None] * ba) ** 2).sum(1)
    y2 = y * y * l2
    z2 = z * z * l2
    k = np.sign(rr) * rr * rr * x2
    d_end = np.sqrt(x2 + z2) * il2 - r2
    d_start = np.sqrt(x2 + y2) * il2 - r1
    d_side = (np.sqrt(np.maximum(x2 * a2 * il2, 0)) + y * rr) * il2 - r1
    return np.where(np.sign(z) * a2 * z2 > k, d_end, np.where(np.sign(y) * a2 * y2 < k, d_start, d_side))


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * .25


class Prims:
    def __init__(self):
        self.a, self.b, self.ra, self.rb, self.k, self.cut, self.owner = [], [], [], [], [], [], []

    def add(self, a, b, ra, rb, k, owner, cut=None):
        if np.linalg.norm(b - a) < 1e-4:
            b = a + np.array([0, 0, 1e-4])
        self.a.append(a); self.b.append(b); self.ra.append(ra); self.rb.append(rb)
        self.k.append(k); self.cut.append(cut); self.owner.append(owner)

    def arrays(self):
        return (np.array(self.a), np.array(self.b), np.array(self.ra), np.array(self.rb), np.array(self.k))


def blend(r):
    # Small: fig unions are tight V's with a seam of bark, not webbed fillets.
    return float(np.clip(.2 * r, .004, .025))


def split(tree):
    """Divide every branch into its field part and its tube part."""
    field, tubes = [], []
    for i, br in enumerate(tree.branches):
        if br.kind in ('twig', 'aerial'):
            tubes.append((i, 0))
            continue
        thin = np.flatnonzero(br.rad < R_TUBE)
        j = thin[0] if len(thin) else len(br.rad)
        if j >= 2:
            field.append((i, j))
        if j < len(br.rad):
            tubes.append((i, max(j - 2, 0)))
    return field, tubes


def field_mesh(tree, voxel):
    field, _ = split(tree)
    P = Prims()
    for i, j in field:
        br = tree.branches[i]
        pts, rad = br.pts[:j], br.rad[:j]
        for s in range(len(pts) - 1):
            k = blend(min(rad[s], rad[s + 1]))
            cut = br.cut if br.cut is not None and s == len(pts) - 2 else None
            P.add(pts[s], pts[s + 1], rad[s], rad[s + 1], k, i, cut)
    for m, (c, r, d, _) in enumerate(tree.knobs):
        # A swollen collar around the old cut, longer than it is wide.
        P.add(c - d * r * .9, c + d * r * .2, r * .92, r * .85, blend(r) * 2., -1 - m)
    A, B, RA, RB, K = P.arrays()
    # One blend radius per branch, so every block evaluates the same field.
    owners = np.array(P.owner)
    k_owner = {o: float(K[owners == o].max()) for o in np.unique(owners)}
    reach = np.maximum(RA, RB)[:, None] + K[:, None] + 2 * voxel
    lo = np.minimum(A, B) - reach
    hi = np.maximum(A, B) + reach
    origin = lo.min(0) - voxel
    ilo = np.floor((lo - origin) / voxel).astype(int)
    ihi = np.ceil((hi - origin) / voxel).astype(int) + 1
    blocks = {}
    for n in range(len(A)):
        for bx in range(ilo[n, 0] // BLOCK, (ihi[n, 0] - 1) // BLOCK + 1):
            for by in range(ilo[n, 1] // BLOCK, (ihi[n, 1] - 1) // BLOCK + 1):
                for bz in range(ilo[n, 2] // BLOCK, (ihi[n, 2] - 1) // BLOCK + 1):
                    blocks.setdefault((bx, by, bz), []).append(n)
    verts, faces, count = [], [], 0
    g = np.arange(BLOCK + 1)
    for key, members in sorted(blocks.items()):
        base = np.array(key) * BLOCK
        d = np.full((BLOCK + 1,) * 3, 1.)
        # Segments of one branch join with a hard union (no bulge at each
        # joint); different branches melt together with a smooth one.
        groups = {}
        for n in members:
            groups.setdefault(P.owner[n], []).append(n)
        for owner, ns in groups.items():
            s0 = np.clip(np.min(ilo[ns], 0) - base, 0, BLOCK + 1)
            s1 = np.clip(np.max(ihi[ns], 0) - base, 0, BLOCK + 1)
            if (s1 <= s0).any():
                continue
            own = np.full(tuple(s1 - s0), 1.)
            for n in ns:
                a0 = np.clip(ilo[n] - base, s0, s1)
                a1 = np.clip(ihi[n] - base, s0, s1)
                if (a1 <= a0).any():
                    continue
                ix = np.stack(np.meshgrid(g[a0[0]:a1[0]], g[a0[1]:a1[1]], g[a0[2]:a1[2]], indexing='ij'), -1)
                p = origin + (base + ix.reshape(-1, 3)) * voxel
                dn = round_cone(p, A[n], B[n], RA[n], RB[n])
                if P.cut[n] is not None:
                    # Pruning face: a plane, sunk inside a rim of woundwood.
                    c, nrm, hr, depth = P.cut[n]
                    h = (p - c) @ nrm
                    dn = np.maximum(dn, h)
                    radial = np.linalg.norm((p - c) - h[:, None] * nrm, axis=1)
                    dn = np.maximum(dn, -np.maximum(radial - hr, -(h + depth)))
                r0, r1 = a0 - s0, a1 - s0
                sub = own[r0[0]:r1[0], r0[1]:r1[1], r0[2]:r1[2]]
                own[r0[0]:r1[0], r0[1]:r1[1], r0[2]:r1[2]] = np.minimum(sub, dn.reshape(sub.shape))
            sub = d[s0[0]:s1[0], s0[1]:s1[1], s0[2]:s1[2]]
            d[s0[0]:s1[0], s0[1]:s1[1], s0[2]:s1[2]] = smin(sub, own, k_owner[owner])
        if d.min() > 0 or d.max() < 0:
            continue
        v, f, _, _ = marching_cubes(d, 0., allow_degenerate=False)
        verts.append(origin + (base + v) * voxel)
        faces.append(f + count)
        count += len(v)
    v = np.concatenate(verts)
    f = np.concatenate(faces)
    # Weld the seams between blocks.
    key = np.round(v / (voxel * 1e-3)).astype(np.int64)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    v = v[first]
    f = inverse.reshape(-1)[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    v = relax(v, f, 2)
    return v, f


def relax(v, f, iterations):
    """Light Laplacian smoothing to remove voxel steps."""
    n = len(v)
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    e = np.concatenate([e, e[:, ::-1]])
    deg = np.bincount(e[:, 0], minlength=n).astype(float)[:, None]
    for _ in range(iterations):
        acc = np.zeros_like(v)
        np.add.at(acc, e[:, 0], v[e[:, 1]])
        v = v * .5 + .5 * acc / np.maximum(deg, 1)
    return v


def axis_samples(tree, step):
    """Dense samples along every branch axis with bark frames. Where scaffold
    stems run fused inside the trunk they borrow the trunk's centre, frame
    and distance along, so bark coordinates stay continuous across the lobes."""
    rng = np.random.default_rng(tree.seed + 99)
    out = []
    trunk = None
    end_along = {}
    for i, br in enumerate(tree.branches):
        if br.kind in ('twig', 'aerial'):
            # Swept tubes carry their own coordinates; near the trunk their
            # dense samples would crowd out the wood they hang beside.
            continue
        s = arc(br.pts)
        m = max(2, int(s[-1] / step) + 1)
        u = np.linspace(0, s[-1], m)
        p = np.stack([np.interp(u, s, br.pts[:, c]) for c in range(3)], 1)
        r = np.interp(u, s, br.rad)
        _, N, B = frames(p)
        shared = br.kind in ('trunk', 'scaffold') or br.fused
        # A limb carries on its parent's distance along, so the lenticel
        # pattern runs through the fork without a seam.
        along = u + (0. if shared else end_along.get(br.parent, rng.uniform(0, 50)))
        end_along[i] = along[-1]
        centre = p.copy()
        if br.kind == 'trunk':
            trunk = (p, N, B, along)
        elif br.fused and trunk is not None:
            inside = u <= s[min(br.fused, len(s) - 1)]
            tp, tN, tB, ta = trunk
            j = np.abs(tp[:, 2][None] - p[inside, 2][:, None]).argmin(1)
            centre[inside], N[inside], B[inside], along[inside] = tp[j], tN[j], tB[j], ta[j]
        out.append((p, r, N, B, along, np.full(m, i), centre))
    # Knuckles are wood too: without them their swelling would read as a fork.
    for k, (c, rk, d, host) in enumerate(tree.knobs):
        a, b = c - d * rk * .9, c + d * rk * .2
        m = max(2, int(np.linalg.norm(b - a) / step) + 1)
        u = np.linspace(0, 1, m)[:, None]
        p = a + (b - a) * u
        _, N, B = frames(p)
        r = rk * (.92 - .07 * u[:, 0])
        along = u[:, 0] * np.linalg.norm(b - a) + end_along.get(host, 0.) - rk * .9
        out.append((p, r, N, B, along, np.full(m, -1 - k), p.copy()))
    return [np.concatenate(x) for x in zip(*out)]


def attributes(tree, v, samples):
    p, r, N, B, along, ids, centre = samples
    kd = cKDTree(p)
    dist, j = kd.query(v, k=12)
    gap = dist - r[j]
    best = np.argmin(gap, axis=1)
    jj = j[np.arange(len(v)), best]
    q = v - centre[jj]
    bark = np.stack([(q * N[jj]).sum(1), (q * B[jj]).sum(1), along[jj]], 1)
    hard = gap[np.arange(len(v)), best]
    girth = r[jj]
    # The smooth union adds material in forks: there a vertex lies outside
    # every single branch, by more the deeper it sits in the fillet.
    crotch = np.clip(hard / (.6 * girth + .01), 0, 1)
    cut = np.zeros(len(v))
    for br in tree.branches:
        if br.cut is None:
            continue
        c, d, hr, depth = br.cut
        h = (v - c) @ d
        rad = np.linalg.norm((v - c) - h[:, None] * d, axis=1)
        # 1 on the sunken face, .5 on the woundwood rim around it.
        face = (np.abs(h + depth) < .006) & (rad < hr * .97)
        rim = (h > -depth - .02) & (h < .01) & (rad < hr * 1.35) & ~face
        cut = np.maximum(cut, np.where(face, 1., np.where(rim, .5, 0.)))
    return dict(bark=bark, girth=girth, crotch=crotch, cut=cut)


def tube_mesh(tree):
    _, tubes = split(tree)
    rng = np.random.default_rng(tree.seed + 7)
    V, F, bark, girth = [], [], [], []
    count = 0
    for i, j0 in tubes:
        br = tree.branches[i]
        pts, rad = br.pts[j0:], br.rad[j0:]
        if len(pts) < 2:
            continue
        # Catmull-Rom refinement so close-ups stay round.
        s = arc(pts)
        m = max(len(pts), int(s[-1] / .03) + 2)
        u = np.linspace(0, s[-1], m)
        pts = np.stack([np.interp(u, s, pts[:, c]) for c in range(3)], 1)
        if m > 3:
            pts[1:-1] = .25 * pts[:-2] + .5 * pts[1:-1] + .25 * pts[2:]
        rad = np.interp(u, s, rad)
        if j0 > 0:
            rad[0] *= .85
        sides = int(np.clip(round(2 * np.pi * rad.max() / .005), 5, 12))
        _, N, B = frames(pts)
        a = np.arange(sides) * 2 * np.pi / sides
        ring = np.cos(a)[None, :, None] * N[:, None] + np.sin(a)[None, :, None] * B[:, None]
        v = pts[:, None] + ring * rad[:, None, None]
        along = np.broadcast_to((u + rng.uniform(0, 50))[:, None], (m, sides))
        q = ring * rad[:, None, None]
        bark.append(np.stack([(q * N[:, None]).sum(-1), (q * B[:, None]).sum(-1), along], -1).reshape(-1, 3))
        girth.append(np.repeat(rad, sides))
        idx = np.arange((m - 1) * sides)
        nxt = np.where(idx % sides == sides - 1, idx + 1 - sides, idx + 1)
        F.append(np.stack([idx, nxt, nxt + sides, idx + sides], 1) + count)
        V.append(v.reshape(-1, 3))
        count += m * sides
    v = np.concatenate(V)
    return v, np.concatenate(F), dict(bark=np.concatenate(bark), girth=np.concatenate(girth),
                                      crotch=np.zeros(len(v)), cut=np.zeros(len(v)))


def normals(v, f):
    n = np.zeros_like(v)
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for i in range(3):
        np.add.at(n, f[:, i], fn)
    return unit(n + 1e-12)


def lumps(tree, v, f, att):
    """Fig wood is not turned on a lathe: swellings, burls and shallow
    hollows, larger on thicker wood, pushed along the surface normal."""
    rng = np.random.default_rng(tree.seed + 313)
    coarse = Waves(rng, 14, 4., 11.)
    fine = Waves(rng, 18, 18., 45.)
    g = att['girth']
    h = (np.clip(.09 * g, .0008, .014) * coarse(v) + np.clip(.025 * g, .0003, .004) * fine(v)) * .6
    h *= 1 - .7 * att['cut']
    return v + normals(v, f) * h[:, None]


def build(tree, voxel=None):
    r_trunk = tree.stats['dbh_in'] * .0254 / 2
    voxel = voxel or float(np.clip(r_trunk / 17, .0065, .011))
    v, f = field_mesh(tree, voxel)
    att = attributes(tree, v, axis_samples(tree, voxel))
    v = lumps(tree, v, f, att)
    tv, tf, tatt = tube_mesh(tree)
    return dict(field=(v, f, att), tubes=(tv, tf, tatt), voxel=voxel)


if __name__ == '__main__':
    import sys, time, form
    t0 = time.time()
    tree = form.grow(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
    t1 = time.time()
    out = build(tree)
    print('grow', round(t1 - t0, 1), 's  wood', round(time.time() - t1, 1), 's',
          'field', out['field'][0].shape, out['field'][1].shape, 'tubes', out['tubes'][0].shape, 'voxel', out['voxel'])
