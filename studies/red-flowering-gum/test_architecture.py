"""Structure checks without Blender."""
import unittest

import numpy as np

import architecture as A
import parts
import wood


class Architecture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.trees = {s: A.grow(s) for s in range(1, 11)}
        # The wood of each, and each tube as wood sweeps it: centreline,
        # radii, sides, and where its vertices sit in the wood's arrays.
        cls.wood, cls.tubes = {}, {}
        sweep = wood.tube

        def record(c, r, sides, *a, **k):
            out = sweep(c, r, sides, *a, **k)
            at = sum(len(x[3]) for x in cls.tubes[s])
            cls.tubes[s].append((c, r, sides, out[0], at))
            return out
        wood.tube = record
        try:
            for s, t in cls.trees.items():
                cls.tubes[s] = []
                v, _, attrs = wood.build(t, A.streams(s, 9)[7])
                cls.wood[s] = (v, attrs)
        finally:
            wood.tube = sweep

    def test_repeatable(self):
        a, b = A.grow(5), A.grow(5)
        np.testing.assert_array_equal(a.pos, b.pos)
        np.testing.assert_array_equal(a.radius, b.radius)
        for k in ('pos', 'dir', 'kind'):
            np.testing.assert_array_equal(a.sprays[k], b.sprays[k])
        self.assertEqual(a.stats, b.stats)

    def test_connected(self):
        for t in self.trees.values():
            self.assertTrue((t.parent < np.arange(len(t.parent))).all())
            self.assertEqual(int((t.parent < 0).sum()), 1)
            step = np.linalg.norm(t.pos[1:] - t.pos[t.parent[1:]], axis=1)
            self.assertTrue((step > .005).all() and (step < .4).all())
            # Every chain after the first starts on a node of an earlier chain.
            seen = set(t.chains[0].tolist())
            for c in t.chains[1:]:
                self.assertIn(int(c[0]), seen)
                seen.update(c.tolist())
            self.assertEqual(len(seen), len(t.pos))

    def test_radii(self):
        for t in self.trees.values():
            self.assertAlmostEqual(t.radius[0] * 2, t.plan.dbh, delta=.02)
            kids = A.children_lists(t.parent)
            for i, k in enumerate(kids):
                if k:
                    self.assertGreaterEqual(t.radius[i] + 1e-9, max(t.radius[k]))

    def test_street_tree_form(self):
        for t in self.trees.values():
            p = t.plan
            self.assertGreater(p.bole, 1.)
            self.assertLess(t.pos[:, 2].max(), p.height + 1.2)
            self.assertGreater(len(t.sprays['pos']), 25 * p.spread ** 2)

    def test_clearance(self):
        # 8 ft over the sidewalk and the parking lane, 14 ft over the travel
        # lane, measured on the placed leaves, flowers, fruit and sprouts,
        # and on the wood's mesh. Only wood whose axis stands over the tree
        # well stands lower, its bark outgrowing the well: the bole and
        # stems, and a limb's base before it rises clear.
        for s, t in self.trees.items():
            P = np.vstack([A.instance_points(t, n, sample=300) for n in ('sprays', 'fruit', 'sprouts')
                           if len(getattr(t, n)['pos'])])
            v, attrs = self.wood[s]
            keep = (v[:, 2] > 0) & ~attrs['over_well']
            v = v[keep]
            stem = t.pos[(t.kind == 0) & (t.pos[:, 2] < A.CLEAR_WALK)]
            with self.subTest(seed=s):
                self.assertTrue((P[:, 2] >= A.clearance(P[:, 1])).all())
                low = v[:, 2] < A.wood_clearance(v[:, 0], v[:, 1], t.plan.well)
                self.assertFalse(low.any(), f'wood at {v[low][np.argmin(v[low, 2])].round(2) if low.any() else None}')
                self.assertTrue((np.abs(stem[:, :2]) <= np.array(t.plan.well) + 1e-9).all(),
                                f'stem axis off the well at {stem[(np.abs(stem[:, :2]) > t.plan.well).any(1)][:1].round(2)}')

    def test_fork_unions(self):
        # Where a limb leaves a parent of 3 cm or more: its built surface
        # flares gently into the parent and only narrows past it, so no
        # collar, ring or hem stands proud; it wears the parent's bark where
        # they meet;
        # and a limb of nearly its parent's size, or a codominant stem,
        # starts as wide as the parent there.
        for s, t in self.trees.items():
            tubes = self.tubes[s][:len(t.chains)]
            _, attrs = self.wood[s]
            home = {}
            for ci, c in enumerate(t.chains):
                for n in c[1:] if t.parent[c[0]] >= 0 else c:
                    home.setdefault(int(n), ci)
            for ci, c in enumerate(t.chains):
                if t.parent[c[0]] < 0 or len(c) < 2:
                    continue
                n, rp = int(c[0]), t.radius[c[0]]
                if rp < .03:
                    continue
                pc, pr = tubes[home[n]][:2]
                lc, lr, sides, lv, at = tubes[ci]
                k = len(lc)
                d = np.linalg.norm(lc[:, None, :] - pc[None, :, :], axis=2)
                j = d.argmin(1)
                out = np.flatnonzero(d[np.arange(k), j] > pr[j])
                if not len(out):
                    continue
                e = out[0]
                ring = np.linalg.norm(lv[:k * sides].reshape(k, sides, 3) - lc[:, None, :], axis=2).mean(1)
                join = attrs['join'][at:at + k * sides].reshape(k, sides)
                with self.subTest(seed=s, chain=ci):
                    rise = ring[e:] - np.minimum.accumulate(ring[e:])
                    self.assertLess(rise.max(), .03 * ring[e] + .002,
                                    f'surface rises {100 * rise.max():.1f} cm past the parent at {lc[e + rise.argmax()].round(2)}')
                    # A gentle flare where it meets the parent, not a collar.
                    self.assertLessEqual(ring[e], 1.2 * lr[e], f'stands {ring[e] / lr[e]:.2f}x its girth out at the parent, {lc[e].round(2)}')
                    self.assertTrue((join[:e + 1] == 1).all(), f'own bark inside the parent at {lc[e].round(2)}')
                    if t.kind[c[1]] == 0 or t.radius[c[1]] >= wood.UNION[1] * rp:
                        parent = pr[np.argmin(np.linalg.norm(pc - t.pos[n], axis=1))]
                        limb = lr[np.linalg.norm(lc - t.pos[n], axis=1) < .1].max()
                        self.assertGreaterEqual(limb, .9 * parent, f'limb {limb:.3f} m, parent {parent:.3f} m')

    def test_crown_follows_plan(self):
        # The built foliage, not just its envelope, keeps the planned size.
        for s, t in self.trees.items():
            P = A.instance_points(t, 'sprays', sample=300)
            spread = np.ptp(P[:, :2], axis=0).max()
            with self.subTest(seed=s):
                self.assertLess(spread, t.plan.spread + .4)
                self.assertGreater(spread, t.plan.spread * .8)
                self.assertLess(P[:, 2].max(), t.plan.height + .3)
                self.assertGreater(P[:, 2].max(), t.plan.height - 1.)

    def test_sizes_follow_inventory(self):
        # SF DBH percentiles 10/25/50/75/90 for this species: 6/12/18/23/30 in.
        dbh = np.array([A.plan(s).dbh for s in range(1, 401)]) / .0254
        for q, want in zip((10, 25, 50, 75, 90), (6, 12, 18, 23, 30)):
            self.assertAlmostEqual(np.percentile(dbh, q), want, delta=1.5)
        # Any ten consecutive seeds include a young tree.
        for start in (1, 11, 37, 200):
            self.assertTrue(any(A.plan(s).dbh < A.YOUNG_BELOW for s in range(start, start + 10)))

    def test_varied(self):
        stems = {t.plan.stems for t in self.trees.values()}
        heights = {round(t.plan.height) for t in self.trees.values()}
        colours = {t.plan.colour for t in self.trees.values()}
        forms = {t.plan.form for t in self.trees.values()}
        self.assertGreaterEqual(len(forms), 2)
        self.assertGreaterEqual(len(heights), 3)
        self.assertGreaterEqual(len(colours), 2)
        self.assertGreaterEqual(len(stems), 2)
        tops = {tuple(np.round(t.pos[t.chains[0][-1]], 2)) for t in self.trees.values()}
        self.assertEqual(len(tops), len(self.trees))

    def test_tubes_do_not_fold(self):
        # A tube swept round a bend tighter than its radius folds its inner
        # side into a ridge: every tube of wood turns no tighter than BEND
        # radii, measured on its swept centreline.
        for s, tubes in self.tubes.items():
            for c, r, *_ in tubes[:len(self.trees[s].chains)]:
                if r.max() < .03 or len(c) < 3:
                    continue
                d = np.diff(c, axis=0)
                step = np.linalg.norm(d, axis=1)
                u = d / step[:, None]
                turn = np.arccos(np.clip(np.sum(u[:-1] * u[1:], axis=1), -1, 1))
                bend = (step[:-1] + step[1:]) / 2 / np.maximum(turn, 1e-9)
                with self.subTest(seed=s):
                    self.assertTrue((bend >= wood.BEND * r[1:-1] * .9).all(), f'bends to {bend.min():.3f} m')

class Parts(unittest.TestCase):
    def test_valid_meshes(self):
        r = np.random.default_rng(4)
        for mode in ('leafy', 'flowering', 'budding'):
            for a in parts.spray(r, mode):
                if a is None:
                    continue
                self.assertTrue(np.isfinite(a['v']).all())
                self.assertLess(a['f'].max(), len(a['v']))
                self.assertGreaterEqual(a['f'].min(), 0)
        n = parts.nut_cluster(r)
        L = np.ptp(n['v'], axis=0).max()
        self.assertGreater(L, .03)

    def test_wood(self):
        t = A.grow(2)
        v, f, attrs = wood.build(t, np.random.default_rng(0))
        self.assertTrue(np.isfinite(v).all())
        for a in attrs.values():
            self.assertEqual(len(v), len(a))
        self.assertLess(f.max(), len(v))

if __name__ == '__main__':
    unittest.main()
