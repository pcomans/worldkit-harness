"""Structure checks that run without Blender."""
import unittest

import numpy as np
from scipy.spatial import cKDTree

import form


class Form(unittest.TestCase):
    def test_repeatable(self):
        a, b = form.grow(7), form.grow(7)
        self.assertEqual(a.stats, b.stats)
        self.assertEqual(len(a.branches), len(b.branches))
        for p, q in zip(a.branches, b.branches):
            np.testing.assert_array_equal(p.pts, q.pts)
            np.testing.assert_array_equal(p.rad, q.rad)
        np.testing.assert_array_equal(a.sites['pos'], b.sites['pos'])

    def test_connected(self):
        for seed in (1, 4, 9):
            tree = form.grow(seed)
            pts = np.concatenate([b.pts for b in tree.branches])
            rad = np.concatenate([b.rad for b in tree.branches])
            owner = np.concatenate([np.full(len(b.pts), i) for i, b in enumerate(tree.branches)])
            kd = cKDTree(pts)
            for i, b in enumerate(tree.branches):
                self.assertTrue(np.isfinite(b.pts).all())
                self.assertTrue((b.rad > 0).all())
                if b.kind == 'trunk':
                    continue
                near = kd.query_ball_point(b.pts[0], .5)
                gap = min((np.linalg.norm(pts[j] - b.pts[0]) - rad[j] for j in near if owner[j] != i), default=np.inf)
                self.assertLessEqual(gap, b.rad[0] + 1e-6, f'seed {seed} branch {i} ({b.kind}) floats')

    def test_shoots_inside_crown(self):
        tree = form.grow(3)
        env = tree.envelope
        inside = env.inside(tree.sites['pos'])
        # Escaped shoots stand out of the last shearing on purpose.
        self.assertGreater(inside[~tree.sites['escaped']].mean(), .98)
        self.assertLess(inside[tree.sites['escaped']].mean(), .5)
        keep = ~tree.sites['escaped']
        self.assertTrue((tree.sites['pos'][keep, 2] > env.under - .05).all())
        self.assertTrue((tree.sites['pos'][:, 2] > env.under - .5).all())

    def test_varied_and_plausible(self):
        styles, dbh, scaffolds, heights = set(), [], set(), []
        for seed in range(1, 31):
            st = form.grow(seed).stats
            styles.add(st['style'])
            dbh.append(st['dbh_in'])
            scaffolds.add(st['scaffolds'])
            heights.append(st['height_m'])
            self.assertGreater(st['clearance_m'], st['fork_m'])
            self.assertGreater(st['height_m'], st['clearance_m'] + 1.5)
        self.assertEqual(styles, {'dome', 'flat', 'loose'})
        self.assertGreaterEqual(len(scaffolds), 3)
        # The street inventory: median DBH about 13 in, most trees 5 to 19 in.
        self.assertTrue(9 < np.median(dbh) < 17)
        self.assertTrue(3 < min(heights) and max(heights) < 15)


def length(b):
    return float(np.linalg.norm(np.diff(b.pts, axis=0), axis=1).sum())


def bare_runs(tree, kinds=('limb', 'scaffold')):
    """Longest stretch of each branch with nothing growing from it, found
    from the geometry alone: (run in metres, base diameter in mm, kind)."""
    B = tree.branches
    pts, owner, pos, first = [], [], [], []
    for i, b in enumerate(B):
        a = np.r_[0, np.cumsum(np.linalg.norm(np.diff(b.pts, axis=0), axis=1))]
        pts.append(b.pts); owner += [i] * len(b.pts); pos += list(a)
        first += [k == 0 for k in range(len(b.pts))]
    kd = cKDTree(np.vstack(pts))
    owner, pos, first = np.array(owner), np.array(pos), np.array(first)
    kids = {i: [] for i in range(len(B))}
    for i, b in enumerate(B):
        if b.kind == 'trunk':
            continue
        for j in kd.query(b.pts[0], k=80)[1]:
            o = owner[j]
            if o != i and not first[j] and B[o].rad.max() >= b.rad[0] * .99:
                kids[o].append(pos[j])
                break
    out = []
    for i, b in enumerate(B):
        if b.kind not in kinds:
            continue
        a = np.r_[0, np.cumsum(np.linalg.norm(np.diff(b.pts, axis=0), axis=1))]
        start = a[b.fused] if b.fused else 0.
        c = sorted([start] + [x for x in kids[i] if x >= start] + [a[-1]])
        out.append((np.diff(c).max(), b.rad[0] * 2000, b.kind, i, kids[i]))
    return out


class Skeleton(unittest.TestCase):
    """Measurements a reviewing arborist takes from the grown skeleton."""

    @classmethod
    def setUpClass(cls):
        cls.trees = {seed: form.grow(seed) for seed in (3, 7, 10)}

    def test_thin_wood_branches_often(self):
        # Thin fig wood carries a side shoot every few decimetres; no bare
        # rods run through the crown.
        for seed, tree in self.trees.items():
            runs = np.array([(r, d) for r, d, *_ in bare_runs(tree)])
            thin = runs[runs[:, 1] < 25, 0]
            self.assertLess(np.percentile(thin, 99), .8, f'seed {seed}')
            self.assertLess(thin.max(), 1.2, f'seed {seed}')

    def test_scaffolds_are_unequal_and_irregular(self):
        # Codominants differ in size and fork at their own distances.
        for seed, tree in self.trees.items():
            if tree.stats['habit'] == 'young':
                continue
            runs = bare_runs(tree, ('scaffold',))
            d = np.array([tree.branches[i].rad[tree.branches[i].fused] for *_, i, _ in runs])
            a = [np.r_[0, np.cumsum(np.linalg.norm(np.diff(tree.branches[i].pts, axis=0), axis=1))] for *_, i, _ in runs]
            free = np.array([min([x for x in k if x > ai[tree.branches[i].fused] + .05], default=ai[-1])
                             - ai[tree.branches[i].fused] for (*_, i, k), ai in zip(runs, a)])
            self.assertGreater(d.max() / d.min(), 1.25, f'seed {seed}')
            self.assertGreater(np.ptp(free), .2, f'seed {seed}')

    def test_knuckles_at_limb_ends(self):
        # Knuckles sit under the clipped surface, close to the sprays they feed.
        for seed, tree in self.trees.items():
            if not tree.knobs:
                continue
            kd = cKDTree(tree.sites['pos'])
            near = kd.query(np.array([k[0] for k in tree.knobs]))[0]
            self.assertLess(near.max(), 1.0, f'seed {seed}')

    def test_limbs_bend_gently(self):
        # Thick limbs run long and fairly straight; no corkscrew waves. A
        # bend is never tighter than about one and a half limb diameters.
        for seed in (6, 9):
            tree = form.grow(seed)
            for b in tree.branches:
                if b.kind not in ('limb', 'scaffold'):
                    continue
                p, r = b.pts[b.fused:], b.rad[b.fused:]
                a = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
                if len(p) < 5 or 2 * r[0] < .06 or a[-1] < .8:
                    continue
                s = np.arange(0, a[-1], .05)
                q = np.stack([np.interp(s, a, p[:, i]) for i in range(3)], 1)
                d1 = np.gradient(q, .05, axis=0)
                d2 = np.gradient(d1, .05, axis=0)
                k = np.linalg.norm(np.cross(d1, d2), axis=1) / np.linalg.norm(d1, axis=1) ** 3
                bend = 1 / np.maximum(k[2:-2], 1e-6) / (2 * np.interp(s, a, r)[2:-2])
                self.assertGreater(bend.min(), 1.5, f'seed {seed}')
                self.assertLess(a[-1] / np.linalg.norm(p[-1] - p[0]), 1.08, f'seed {seed}')

    def test_roots_stop_at_the_curb(self):
        # No root crosses the curb to lie on the roadway.
        for seed in (4, 5, 9):
            for b in form.grow(seed).branches:
                if b.kind == 'root':
                    self.assertGreater((b.pts[:, 1] - b.rad).min(), form.CURB_Y, f'seed {seed}')

    def test_twigs_are_short(self):
        # A spray hangs on a short twig off a branched limb, not on a rod
        # from a distant fork.
        for seed, tree in self.trees.items():
            tl = np.array([length(b) for b in tree.branches if b.kind == 'twig'])
            self.assertLess(np.percentile(tl, 90), .4, f'seed {seed}')
            self.assertLess(tl.max(), .9, f'seed {seed}')

    def test_twig_thickness_does_not_follow_trunk(self):
        # A one-spray twig is as thick on a big tree as on a small one.
        base = [np.median([b.rad[0] for b in t.branches if b.kind == 'twig']) for t in self.trees.values()]
        self.assertLess(max(base) * 2, .011)
        self.assertLess(max(base) / min(base), 1.25)

    def test_limbs_fork_often(self):
        # Limbs above the trunk branch every half metre to metre and a half.
        for seed, tree in self.trees.items():
            top = tree.axis[-1, 2]
            for b in tree.branches:
                if b.kind not in ('scaffold', 'limb') or b.level > 3:
                    continue
                free = b.pts[b.pts[:, 2] > top - 1e-6] if b.kind == 'scaffold' else b.pts
                if len(free) > 1:
                    L = float(np.linalg.norm(np.diff(free, axis=0), axis=1).sum())
                    self.assertLess(L, 2.3, f'seed {seed} level {b.level}')


class Habit(unittest.TestCase):
    def test_inventory_and_forms(self):
        stats = [form.grow(seed).stats for seed in range(1, 41)]
        dbh = np.array([s['dbh_in'] for s in stats])
        # About a tenth of SF trees are under 5 in: young boxed trees.
        self.assertTrue(.03 < (dbh < 5).mean() < .25)
        habits = {s['habit'] for s in stats}
        self.assertTrue({'young', 'standard', 'lifted', 'multi'} <= habits, habits)
        under = [s['clearance_m'] for s in stats]
        self.assertGreater(max(under) - min(under), 2.)


class Leaf(unittest.TestCase):
    def test_blade_proportions(self):
        import leaf
        rng = np.random.default_rng(0)
        L, W = np.array([leaf.leaf_size(rng, p) for p in rng.uniform(0, .75, 400)]).T
        # Mature blades 5-8 cm, elliptic: L/W about 1.9-2.4. Rounder reads
        # as Pittosporum or Clusia; much narrower drifts to F. benjamina.
        self.assertTrue(.045 < np.median(L) < .075)
        self.assertTrue((L / W > 1.85).all() and (L / W < 2.45).all())
        v, _, _ = leaf.blade(.07, .04, 0., 0., 0., rng)
        self.assertAlmostEqual(np.ptp(v[:, 0]), .04, delta=.002)
        # Widest near the middle, tapering to an acute tip.
        y, x = v[:, 1] / .07, np.abs(v[:, 0])
        ys = np.unique(np.round(y, 6))
        width = np.array([x[np.isclose(y, t)].max() for t in ys])
        self.assertTrue(.42 < ys[width.argmax()] < .58)
        self.assertLess(np.interp(.95, ys, width) / width.max(), .3)
        self.assertLess(np.interp(.85, ys, width) / width.max(), .6)
        self.assertLessEqual(2000 * max(leaf.FIG_RADIUS), 10)


class Wood(unittest.TestCase):
    def test_trunk_tapes_its_dbh(self):
        # A diameter tape around the meshed trunk at 1.37 m reads the drawn DBH.
        import wood
        from scipy.spatial import ConvexHull
        tree = form.grow(7)
        v, f = wood.field_mesh(tree, .012)
        e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
        a, b = v[e[:, 0]], v[e[:, 1]]
        cross = (a[:, 2] - 1.37) * (b[:, 2] - 1.37) < 0
        a, b = a[cross], b[cross]
        p = (a + (b - a) * ((1.37 - a[:, 2]) / (b[:, 2] - a[:, 2]))[:, None])[:, :2]
        c = [np.interp(1.37, tree.axis[:, 2], tree.axis[:, i]) for i in range(2)]
        dbh = tree.stats['dbh_in'] * .0254
        p = p[np.linalg.norm(p - c, axis=1) < 1.2 * dbh]
        tape = ConvexHull(p).area / np.pi
        self.assertAlmostEqual(tape / dbh, 1., delta=.1)

    def test_cut_faces_stay_on_stubs(self):
        # Heartwood and woundwood colour belong to the pruning cuts only.
        import wood
        tree = form.grow(7)
        v, f = wood.field_mesh(tree, .012)
        att = wood.attributes(tree, v, wood.axis_samples(tree, .012))
        ends = np.array([b.cut[0] for b in tree.branches if b.cut is not None])
        marked = v[att['cut'] > 0]
        self.assertGreater(len(marked), 0)
        near = np.linalg.norm(marked[:, None] - ends[None], axis=2).min(1)
        self.assertLess(near.max(), .15)

    def test_stubs_keep_to_their_cut(self):
        # A stub's bark covers the stub and its collar, not a stripe down
        # the trunk it leaves from.
        import wood
        tree = form.grow(5)
        v, f = wood.field_mesh(tree, .012)
        p, r, N, B, along, ids, centre = wood.axis_samples(tree, .012)
        dist, j = cKDTree(p).query(v, k=12)
        own = ids[j[np.arange(len(v)), (dist - r[j]).argmin(1)]]
        # Cuts of removed branches are 5-14 cm across, not limb-sized bulbs.
        self.assertLessEqual(max(b.rad[0] for b in tree.branches if b.kind == 'stub'), .07 * 1.2)
        for k in np.unique(own[own >= 0]):
            br = tree.branches[k]
            if br.kind == 'stub':
                reach = np.linalg.norm(v[own == k] - br.cut[0], axis=1).max()
                self.assertLess(reach, 4 * br.rad[0] + .03, f'stub {k}')

    def test_crotch_only_in_forks(self):
        # Knuckles swell the wood but are not forks: little of the trunk and
        # scaffold surface reads as crotch.
        import wood
        tree = form.grow(1)
        v, f = wood.field_mesh(tree, .012)
        att = wood.attributes(tree, v, wood.axis_samples(tree, .012))
        low = (v[:, 2] > .6) & (v[:, 2] < 1.8)
        self.assertLess((att['crotch'][low] > .5).mean(), .03)

    def test_field_mesh_is_closed(self):
        import wood
        tree = form.grow(2)
        v, f = wood.field_mesh(tree, .012)
        e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
        _, count = np.unique(e, axis=0, return_counts=True)
        # Seams between marching-cubes blocks would leave open edges.
        self.assertLess((count == 1).sum(), 1e-4 * len(count))
        self.assertEqual((count > 2).sum(), 0)


if __name__ == '__main__':
    unittest.main()
