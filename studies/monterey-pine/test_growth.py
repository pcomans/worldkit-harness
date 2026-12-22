"""Structure checks without Blender: repeatable, connected, varied."""
import unittest

import numpy as np

import growth
from growth import grow, specimen_traits


def seg_distance(p, pts):
    a, b = pts[:-1], pts[1:]
    ab = b - a
    t = np.clip(((p - a) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-12), 0, 1)
    return np.linalg.norm(a + ab * t[:, None] - p, axis=1).min()


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = grow(7), grow(7)
        self.assertEqual(len(a.limbs), len(b.limbs))
        for x, y in zip(a.limbs, b.limbs):
            np.testing.assert_array_equal(x.pts, y.pts)
            np.testing.assert_array_equal(x.rad, y.rad)
        self.assertEqual(len(a.tufts), len(b.tufts))
        self.assertEqual(len(a.cones), len(b.cones))

    def test_connected(self):
        for seed in (1, 4, 10):
            pine = grow(seed)
            for l in pine.limbs:
                self.assertTrue(np.isfinite(l.pts).all())
                self.assertTrue((l.rad > 0).all())
                if l.parent < 0:
                    continue
                parent = pine.limbs[l.parent]
                d = seg_distance(l.pts[0], parent.pts)
                self.assertLessEqual(d, parent.rad.max() + 1e-6, f'seed {seed} order {l.order}')

    def test_varied(self):
        heights, stems, bases = set(), set(), set()
        for seed in range(1, 41):
            t = specimen_traits(seed)
            heights.add(round(t['height']))
            stems.add(t['stems'])
            bases.add(round(t['crown_base'], 1))
        self.assertGreaterEqual(len(heights), 10)
        self.assertEqual(stems, {1, 2, 3})
        self.assertGreaterEqual(len(bases), 4)


    def test_street_tree_pruning(self):
        for seed in (2, 5, 7):
            pine = grow(seed)
            sites = np.array([t[0] for t in pine.tufts])
            # Foliage keeps 8 ft over the sidewalk and 14 ft over the road.
            need = np.where(sites[:, 1] < growth.CURB_Y, 14 * .3048, 8 * .3048)
            self.assertTrue((sites[:, 2] >= need).all(), f'seed {seed}')
            for l in pine.limbs:
                if l.order < 1:
                    continue
                parent = pine.limbs[l.parent]
                out = np.linalg.norm(l.pts - parent.pts[np.argmin(np.abs(parent.pts[:, 2] - l.pts[0, 2]))], axis=1)
                if l.dead and l.pts[0, 2] < 4.:
                    # Low dead wood is cut flush: nothing sticks out.
                    self.assertLess(out.max() - parent.rad.max(), .06, f'seed {seed}')
                if not l.dead:
                    need = np.where(l.pts[:, 1] < growth.CURB_Y, 14 * .3048, 8 * .3048)
                    self.assertTrue((l.pts[:, 2] >= need - .05).all(), f'seed {seed}')

    def test_no_bare_poles(self):
        """The crown's edge is foliage: no live stem or limb runs on bare past
        it, sideways or up. A point on a live limb's outer half more than
        1 m from any tuft must have foliage further out from the axis in
        its sector (+-20 deg, +-1.5 m height) and foliage above it within
        2 m across. A dead top (a snag) is not live wood."""
        for seed in (2, 3, 8):
            pine = grow(seed)
            T = np.array([t[0] for t in pine.tufts])
            ta, tr = np.arctan2(T[:, 1], T[:, 0]), np.hypot(T[:, 0], T[:, 1])
            for l in pine.limbs:
                if l.dead or l.order not in (0, 1) or l.parent < 0:
                    continue
                arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(l.pts, axis=0), axis=1))]
                for q in l.pts[arc > arc[-1] / 2]:
                    if np.linalg.norm(T - q, axis=1).min() <= 1.:
                        continue
                    a, r = np.arctan2(q[1], q[0]), np.hypot(q[0], q[1])
                    beyond = (np.abs(np.angle(np.exp(1j * (ta - a)))) < .35) & \
                        (np.abs(T[:, 2] - q[2]) < 1.5) & (tr > r)
                    above = (np.hypot(*(T[:, :2] - q[:2]).T) < 2.) & (T[:, 2] > q[2])
                    self.assertTrue(beyond.any() and above.any(),
                                    f'seed {seed}: bare live wood beyond the foliage at {q.round(1)}')


if __name__ == '__main__':
    unittest.main()
