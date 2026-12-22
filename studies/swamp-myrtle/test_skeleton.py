"""Growth checks that run without Blender."""
import unittest

import numpy as np

import shoots
import skeleton


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = skeleton.grow(7), skeleton.grow(7)
        self.assertEqual(a['stats'], b['stats'])
        np.testing.assert_array_equal(np.array(a['graph'].pos), np.array(b['graph'].pos))
        np.testing.assert_array_equal(a['shoots']['pos'], b['shoots']['pos'])

    def test_connected(self):
        for seed in range(1, 11):
            t = skeleton.grow(seed)
            P = np.array(t['graph'].pos)
            parent = np.array(t['graph'].parent)
            self.assertEqual(parent[0], -1)
            self.assertTrue((parent[1:] < np.arange(1, len(parent))).all())
            self.assertTrue(np.isfinite(P).all())
            self.assertTrue((t['radius'] > 0).all())
            # Each limb after the first starts on the node it branches from.
            for L in t['limbs'][1:]:
                self.assertTrue(L['child'])
                self.assertEqual(parent[L['ids'][1]], L['ids'][0])
            # Breast height matches the requested trunk diameter.
            trunk = [i for i, k in enumerate(t['graph'].kind) if k == 'trunk']
            j = trunk[int(np.argmin(np.abs(P[trunk, 2] - 1.37)))]
            self.assertAlmostEqual(2 * t['radius'][j] / (1 + skeleton.TAPER * (1.37 - P[j, 2]))
                                   / (1 + .6 * np.exp(-P[j, 2] / .16)), t['plan']['dbh'], places=4)
            self.assertGreater(t['stats']['shoots'], 150)

    def test_leaf_area(self):
        # The thinning constant matches the shoot prototypes...
        protos = shoots.prototypes()
        mean = np.mean([p['leaf_area'] for p in protos])
        self.assertAlmostEqual(mean, skeleton.SHOOT_LEAF_AREA, delta=.1 * mean)
        # ...and crowns carry the leaf area of an open-grown broadleaf tree,
        # leaf area over the crown's projected area about 3-8.
        for seed in range(1, 11):
            t = skeleton.grow(seed)
            lai = len(t['shoots']['pos']) * mean / skeleton.crown_area(t['env'])
            self.assertTrue(2.5 < lai < 8, (seed, lai))

    def test_clearance(self):
        """Leaves and wood clear 8 ft over the sidewalk and the parking lane
        and 14 ft over the travel lanes; only a young tree's short temporary
        shoots sit lower, on its stem, and trunks and stems below 8 ft stand
        close over the tree's foot. The crown ends at the planned height."""
        S = skeleton
        protos = shoots.prototypes(12, bloom=1.)
        # spray_drop bounds how far a turned, full-size shoot hangs.
        rng = np.random.default_rng(0)
        for _ in range(300):
            z = S.unit(rng.normal(size=3))
            x = S.unit(np.cross(z, rng.normal(size=3)))
            R = np.stack([x, np.cross(z, x), z], 1)
            V = protos[int(rng.integers(0, 12))]['verts'] * S.SHOOT_SCALE
            self.assertLessEqual(-(V @ R.T)[:, 2].min(), S.spray_drop(z[2]))
        for seed in range(1, 11):
            t = S.grow(seed)
            sh = t['shoots']
            crown = ~sh['temporary']
            pos = sh['pos'][crown]
            self.assertTrue((sh['scale'][crown] <= 1).all())
            d = sh['dirs'][crown]
            low = pos[:, 2] - S.spray_drop(d[:, 2]) - S.clearance(pos, S.spray_drop(d[:, 1]))
            self.assertGreaterEqual(low.min(), 0, (seed, 'leaves', pos[low.argmin()]))
            self.assertLess(pos[:, 2].max(), t['plan']['height'], (seed, 'top'))
            P, kind, r = np.array(t['graph'].pos), t['graph'].kind, t['radius']
            stem = P[[i for i, k in enumerate(kind) if k == 'trunk']]
            for q in sh['pos'][sh['temporary']]:
                self.assertLess(np.linalg.norm(stem - q, axis=1).min(), .12, seed)
            self.assertTrue((sh['scale'][sh['temporary']] <= .6).all(), seed)
            for L in t['limbs']:
                ids = L['ids'][1:] if L['child'] else L['ids']
                for i in ids:
                    q = P[i] - [0, 0, r[i]]
                    if kind[i] in ('trunk', 'stem'):
                        if q[2] < S.clearance(q)[0]:
                            self.assertLessEqual(np.hypot(*P[i, :2]) + r[i], S.STEM_OUT + .1, (seed, kind[i], P[i]))
                        continue
                    self.assertGreaterEqual(q[2], S.clearance(q)[0], (seed, kind[i], q))

    def test_young_trees_single_stem(self):
        young = [skeleton.plan(s) for s in range(200)]
        young = [p for p in young if p['dbh'] < .095]
        self.assertFalse(any(p['habit'] == 'multi' for p in young))
        self.assertLess(sum(p['habit'] != 'leader' for p in young), .35 * len(young))

    def test_varied(self):
        stats = [skeleton.grow(s)['stats'] for s in range(1, 21)]
        self.assertGreaterEqual(len({s['habit'] for s in stats}), 3)
        self.assertGreaterEqual(len({round(s['height_m']) for s in stats}), 4)
        self.assertGreaterEqual(len({s['limbs'] for s in stats}), 3)

    def test_dbh_override(self):
        t = skeleton.grow(3, dbh=.2)
        self.assertEqual(t['stats']['dbh_m'], .2)
        with self.assertRaises(ValueError):
            skeleton.grow(3, dbh=2)

    def test_shoots(self):
        bloom = shoots.prototypes(bloom=1.)
        self.assertTrue(any((p['material'] == 2).any() for p in bloom))
        self.assertFalse(any((p['material'] == 2).any() for p in shoots.prototypes()))
        for p in shoots.prototypes() + bloom:
            self.assertGreater(p['leaves'], 10)
            self.assertEqual(len(p['faces']), len(p['material']))
            self.assertEqual(sum(len(f) for f in p['faces']), len(p['uv']))
            self.assertTrue(np.isfinite(p['verts']).all())
            # A spray fits in roughly half a metre.
            self.assertLess(np.abs(p['verts']).max(), .7)


if __name__ == '__main__':
    unittest.main()
