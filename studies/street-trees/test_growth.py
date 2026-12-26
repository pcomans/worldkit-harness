"""Shape, clearance and size checks on the same shoots Blender instances."""
import unittest

import numpy as np

from growth import catalogue, wood
from sprays import spray


class StreetTrees(unittest.TestCase):
    def test_sizes(self):
        for s in catalogue().values():
            with self.subTest(variant=s.variant):
                plans = [s.plan(np.random.default_rng(i), i) for i in range(1, 4)]
                for key in ('dbh_m', 'height_m', 'spread_m'):
                    a, b, c = [t[key] for t in plans]
                    self.assertTrue(0 < a < b < c, (key, a, b, c))

    def test_spray_envelope(self):
        # The clearance rule uses the entire shoot, including the leaf tips.
        for s in catalogue().values():
            if s.habit in ('palm', 'tuft'):
                continue
            with self.subTest(variant=s.variant):
                for i in range(wood.PROTOTYPES):
                    a = spray(s, i)
                    v = a['verts']
                    self.assertTrue(np.isfinite(v).all())
                    self.assertLessEqual(v[:, 2].max(), wood.SPRAY_LEN)
                    self.assertGreaterEqual(v[:, 2].min()*1.4, -.04)
                    self.assertLessEqual(np.hypot(v[:, 0], v[:, 1]).max(), wood.SPRAY_RAD)
                    self.assertTrue(0 <= a['faces'].min() <= a['faces'].max() < len(v))

    def test_connected(self):
        for s in catalogue().values():
            if s.habit in ('palm', 'tuft'):
                continue
            with self.subTest(variant=s.variant):
                sk = s.grow(2)
                self.assertTrue(np.isfinite(sk.pos).all())
                self.assertTrue((sk.radius > 0).all())
                self.assertEqual(sk.parent[0], -1)
                self.assertTrue((sk.parent[1:] >= 0).all())
                self.assertTrue((sk.parent[1:] < np.arange(1, len(sk.pos))).all())
                trunk = np.flatnonzero(sk.kind == wood.TRUNK)
                k = trunk[np.argmin(abs(sk.pos[trunk, 2] - wood.BREAST))]
                self.assertAlmostEqual(200*sk.radius[k], s.medium_cm, delta=.02*s.medium_cm+.2)
                np.testing.assert_array_equal(sk.pos[sk.site_node], sk.sites)
                floor = wood.floor_under(sk.sites, sk.site_size)
                self.assertTrue((wood.spray_low(sk.sites, sk.site_dir, sk.site_size) > floor).all())
